import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { closeDb, getDb } from '../src/lib/db'
import { createOrganization } from '../src/lib/orgs'
import { createProject } from '../src/lib/project-registry'
import { createSession, createUser, SESSION_COOKIE } from '../src/lib/auth'
import { replaceAssignments, seedProjectResponsibilities } from '../src/lib/project-responsibilities'
import { createRun, openGate } from '../src/lib/run-store'
import { recordStageHandoffs, attachGateToStageHandoffs } from '../src/lib/artifact-handoff-store'
import { resolveArtifactOwner } from '../src/lib/artifact-ownership'
import type { FlowOptions } from '../src/lib/aidlc'
import type { PipelineTemplate } from '../src/lib/pipeline-template'

const ROOT = path.resolve(import.meta.dir, '..')

interface Fixture {
  baseUrl: string
  projectA: { projectId: string; slug: string }
  projectB: { projectId: string; slug: string }
  projectC: { projectId: string; slug: string; dirId: string; runId: string }
  dirId: string
  runId: string
  users: { owner: string; admin: string; productOwner: string; outsider: string }
  cookieFor: (userId: string, teamId: string) => Promise<string>
  stop: () => Promise<void>
}

async function waitForServer(baseUrl: string, timeoutMs = 60_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/auth/status`, { signal: AbortSignal.timeout(2_000) })
      if (res.ok) return true
    } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

async function startServer(): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  const provided = process.env.ARTIFACT_BASE_URL
  if (provided) {
    if (!(await waitForServer(provided))) throw new Error(`No artifact server at ${provided}`)
    return { baseUrl: provided, stop: async () => {} }
  }
  const port = Number(process.env.ARTIFACT_PORT ?? '3131')
  const baseUrl = `http://127.0.0.1:${port}`
  const env: Record<string, string> = { ...(process.env as Record<string, string>) }
  delete env.AUTH_DISABLED
  env.PORT = String(port)
  env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'artifact-test-dummy-key'
  const proc = Bun.spawn(['bun', 'run', 'src/server.ts'], { cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe' })
  if (!(await waitForServer(baseUrl))) { proc.kill(); throw new Error('artifact server failed to start') }
  return { baseUrl, stop: async () => { proc.kill(); await proc.exited.catch(() => undefined) } }
}

let fx: Fixture

beforeAll(async () => {
  const { baseUrl, stop } = await startServer()
  const sql = getDb()
  const suffix = randomUUID().slice(0, 8)
  const owner = await createUser({ email: `art-owner-${suffix}@example.test`, name: 'Art Owner', password: suffix })
  const admin = await createUser({ email: `art-admin-${suffix}@example.test`, name: 'Art Admin', password: suffix })
  const productOwner = await createUser({ email: `art-po-${suffix}@example.test`, name: 'Art Product Owner', password: suffix })
  const outsider = await createUser({ email: `art-out-${suffix}@example.test`, name: 'Other Org', password: suffix })
  const orgA = (await createOrganization({ name: `Art A ${suffix}`, createdBy: owner.userId })).orgId
  const orgB = (await createOrganization({ name: `Art B ${suffix}`, createdBy: outsider.userId })).orgId
  const teamA = randomUUID()
  const teamB = randomUUID()
  await sql`INSERT INTO teams (team_id, org_id, name, slug, created_by) VALUES
    (${teamA}, ${orgA}, ${`Art A ${suffix}`}, ${`art-a-${suffix}`}, ${owner.userId}),
    (${teamB}, ${orgB}, ${`Art B ${suffix}`}, ${`art-b-${suffix}`}, ${outsider.userId})`
  await sql`INSERT INTO team_members (team_id, user_id, role) VALUES
    (${teamA}, ${owner.userId}, 'owner'), (${teamA}, ${admin.userId}, 'admin'),
    (${teamA}, ${productOwner.userId}, 'member'), (${teamB}, ${outsider.userId}, 'owner')`
  const projectA = await createProject({ name: `Art Project A ${suffix}`, slug: `art-project-a-${suffix}`, teamId: teamA, createdBy: owner.userId })
  const projectB = await createProject({ name: `Art Project B ${suffix}`, slug: `art-project-b-${suffix}`, teamId: teamB, createdBy: outsider.userId })
  await seedProjectResponsibilities(projectA.projectId, owner.userId)
  const [po] = await sql<Array<{ responsibilityId: string }>>`SELECT responsibility_id AS "responsibilityId" FROM project_responsibilities WHERE project_id = ${projectA.projectId} AND standard_key = 'product-owner'`
  if (po) await replaceAssignments(projectA.projectId, po.responsibilityId, [productOwner.userId], owner.userId)

  // A project the running server has never reconciled, so the zero-candidate
  // cache cannot hide the documents this test adds (research R7).
  const projectC = await createProject({ name: `Art Project C ${suffix}`, slug: `art-project-c-${suffix}`, teamId: teamA, createdBy: owner.userId })
  await seedProjectResponsibilities(projectC.projectId, owner.userId)
  const dirC = `016-owner-fallback-${suffix}`
  const intentC = randomUUID()
  await sql`INSERT INTO intents (intent_id, project_id, dir_id, title, status, active)
    VALUES (${intentC}, ${projectC.projectId}, ${dirC}, 'Owner fallback intent', 'specified', true)`
  for (const [p, kind, c] of [['delivery-report.md', 'delivery', '# Delivery\n'], ['quickstart.md', 'plan', '# Quickstart\n']] as const) {
    await sql`INSERT INTO intent_documents (intent_id, path, kind, content, sha256, bytes, updated_by)
      VALUES (${intentC}, ${p}, ${kind}, ${c}, ${randomUUID()}, ${c.length}, 'agent')`
  }
  const runC = await createRun({ projectNamespace: projectC.slug, projectLabel: projectC.name, projectPath: '/tmp/art-api-c', pipelineName: 'test', feature: dirC, options: {} as FlowOptions, template: { stages: [] } as unknown as PipelineTemplate, projectId: projectC.projectId })
  await sql`UPDATE pipeline_runs SET template_json = ${sql.json({ steps: [{ id: 'gate-0', stage: 'deliver', role: 'owner' }] } as never)} WHERE run_id = ${runC.runId}`
  const gateC = await openGate({ runId: runC.runId, stepIndex: 0, kind: 'review', prompt: 'deliver review' })
  await sql`INSERT INTO approval_decisions (decision_id, gate_id, run_id, outcome, feedback, decided_by)
    VALUES (${randomUUID()}, ${gateC}, ${runC.runId}, 'approve', NULL, ${owner.userId})`

  const dirId = `015-art-api-${suffix}`
  const intentId = randomUUID()
  await sql`INSERT INTO intents (intent_id, project_id, dir_id, title, status, active) VALUES (${intentId}, ${projectA.projectId}, ${dirId}, 'Art API intent', 'specified', true)`
  for (const [p, c] of [['spec.md', '# spec'], ['plan.md', '# plan']] as const) {
    await sql`INSERT INTO intent_documents (intent_id, path, kind, content, sha256, bytes, updated_by) VALUES (${intentId}, ${p}, ${p.split('.')[0]}, ${c}, ${randomUUID()}, ${c.length}, 'agent')`
  }
  const run = await createRun({ projectNamespace: projectA.slug, projectLabel: projectA.name, projectPath: '/tmp/art-api', pipelineName: 'test', feature: dirId, options: {} as FlowOptions, template: { stages: [] } as unknown as PipelineTemplate, projectId: projectA.projectId })
  await recordStageHandoffs({ runId: run.runId, projectId: projectA.projectId, stage: 'specify', stepId: 's', feature: dirId, artifacts: [{ kind: 'document', path: 'spec.md', version: 'v1', label: 'Spec' }], owner: await resolveArtifactOwner(projectA.projectId, 'specify') })
  await recordStageHandoffs({ runId: run.runId, projectId: projectA.projectId, stage: 'plan', stepId: 'p', feature: dirId, artifacts: [{ kind: 'document', path: 'plan.md', version: 'p1', label: 'Plan' }], owner: await resolveArtifactOwner(projectA.projectId, 'plan') })

  const tokenCache = new Map<string, string>()
  const cookieFor = async (userId: string, teamId?: string) => {
    const key = `${userId}:${teamId ?? ''}`
    const cached = tokenCache.get(key)
    if (cached) return cached
    const { token } = await createSession(userId, new Request('http://127.0.0.1/api/me'), teamId || undefined)
    const header = `${SESSION_COOKIE}=${encodeURIComponent(token)}`
    tokenCache.set(key, header)
    return header
  }
  fx = {
    baseUrl,
    projectA: { projectId: projectA.projectId, slug: projectA.slug },
    projectB: { projectId: projectB.projectId, slug: projectB.slug },
    projectC: { projectId: projectC.projectId, slug: projectC.slug, dirId: dirC, runId: runC.runId },
    dirId, runId: run.runId,
    users: { owner: owner.userId, admin: admin.userId, productOwner: productOwner.userId, outsider: outsider.userId },
    cookieFor,
    stop: async () => {
      try {
        await sql`DELETE FROM artifact_handoff_events WHERE project_id IN (${projectA.projectId}, ${projectC.projectId})`
        await sql`DELETE FROM pipeline_runs WHERE project_id IN (${projectA.projectId}, ${projectB.projectId}, ${projectC.projectId})`
        await sql`DELETE FROM projects WHERE project_id IN (${projectA.projectId}, ${projectB.projectId}, ${projectC.projectId})`
        await sql`DELETE FROM teams WHERE team_id IN (${teamA}, ${teamB})`
        await sql`DELETE FROM organizations WHERE org_id IN (${orgA}, ${orgB})`
        await sql`DELETE FROM auth_sessions WHERE user_id IN ${sql([owner.userId, admin.userId, productOwner.userId, outsider.userId])}`
        await sql`DELETE FROM users WHERE user_id IN ${sql([owner.userId, admin.userId, productOwner.userId, outsider.userId])}`
      } finally { await stop(); await closeDb() }
    },
  }
})

afterAll(async () => { await fx.stop() })

async function get(pathname: string, cookie: string) {
  return fetch(`${fx.baseUrl}${pathname}`, { headers: { cookie } })
}
async function post(pathname: string, cookie: string, body: unknown) {
  return fetch(`${fx.baseUrl}${pathname}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

describe('artifact ownership API', () => {
  test('TC-VIS-001: the intent detail carries per-document ownership and hand-offs', async () => {
    const res = await get(`/api/projects/${fx.projectA.slug}/features/${fx.dirId}`, await fx.cookieFor(fx.users.productOwner, ''))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { documents: Array<{ path: string; ownership: { owner: { userId: string } | null; state: string } | null; handoffs: unknown[] }> }
    const spec = body.documents.find((d) => d.path === 'spec.md')!
    expect(spec.ownership?.state).toBe('owned')
    expect(spec.ownership?.owner?.userId).toBe(fx.users.productOwner)
    expect(spec.handoffs.length).toBeGreaterThan(0)
  })

  test('TC-VIS-008: /artifacts/handoffs is not shadowed by the exact /artifact route', async () => {
    const res = await get(`/api/projects/${fx.projectA.slug}/artifacts/handoffs`, await fx.cookieFor(fx.users.productOwner, ''))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { items: unknown[] }
    expect(Array.isArray(body.items)).toBe(true)
    expect(body.items.length).toBeGreaterThanOrEqual(1)
  })

  test('TC-VIS-002: repair-needed lists unowned artifacts', async () => {
    const res = await get(`/api/projects/${fx.projectA.slug}/artifacts/repair-needed`, await fx.cookieFor(fx.users.owner, ''))
    expect(res.status).toBe(200)
    expect(Array.isArray(((await res.json()) as { items: unknown[] }).items)).toBe(true)
  })

  test('TC-DEC-001/TC-SEC-005: the owner decides once; a non-owner is refused', async () => {
    const queue = (await (await get(`/api/projects/${fx.projectA.slug}/artifacts/handoffs`, await fx.cookieFor(fx.users.productOwner, ''))).json()) as { items: Array<{ handoffId: string }> }
    const handoffId = queue.items[0]!.handoffId

    const refused = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/handoffs/${handoffId}/decision`, await fx.cookieFor(fx.users.admin, ''), { outcome: 'approve', feedback: '' })
    expect(refused.status).toBe(403)

    const ok = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/handoffs/${handoffId}/decision`, await fx.cookieFor(fx.users.productOwner, ''), { outcome: 'approve', feedback: '' })
    expect(ok.status).toBe(200)

    const repeat = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/handoffs/${handoffId}/decision`, await fx.cookieFor(fx.users.productOwner, ''), { outcome: 'request_changes', feedback: 'no' })
    expect(repeat.status).toBe(409)
  })

  test('TC-DEC-003: request-changes feedback reaches the producing agent verbatim', async () => {
    const sql = getDb()
    const [record] = await recordStageHandoffs({
      runId: fx.runId, projectId: fx.projectA.projectId, stage: 'tasks', stepId: 't-feedback', feature: fx.dirId,
      artifacts: [{ kind: 'document', path: 'tasks.md', version: 't1', label: 'Tasks' }],
      owner: await resolveArtifactOwner(fx.projectA.projectId, 'specify'),
    })
    expect(record).toBeDefined()
    const feedback = 'Please split the acceptance tests by story and name the reviewer for each task.'
    const res = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/handoffs/${record!.handoffId}/decision`, await fx.cookieFor(fx.users.productOwner, ''), { outcome: 'request_changes', feedback })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { decision: { outcome: string; feedback: string } }
    expect(body.decision.outcome).toBe('request_changes')
    expect(body.decision.feedback).toBe(feedback)

    const [event] = await sql<Array<{ feedback: string; stage: string; artifactPath: string }>>`
      SELECT payload->>'feedback' AS feedback, payload->>'stage' AS stage, payload->>'artifactPath' AS "artifactPath"
        FROM pipeline_events
       WHERE run_id = ${fx.runId} AND kind = 'handoff_feedback' AND payload->>'handoffId' = ${record!.handoffId}`
    expect(event?.feedback).toBe(feedback)
    expect(event?.stage).toBe('tasks')
    expect(event?.artifactPath).toBe('tasks.md')

    const [run] = await sql<Array<{ notes: Array<{ stage: string; note: string }> }>>`
      SELECT options_json->'reviewerNotes' AS notes FROM pipeline_runs WHERE run_id = ${fx.runId}`
    expect(run?.notes?.some((note) => note.stage === 'tasks' && note.note === feedback)).toBe(true)
  })

  test('TC-GAT-002: a gated hand-off is refused on the hand-off route (use_gate)', async () => {
    const sql = getDb()
    const gateId = await openGate({ runId: fx.runId, stepIndex: 0, kind: 'review', prompt: 'review' })
    await recordStageHandoffs({ runId: fx.runId, projectId: fx.projectA.projectId, stage: 'review', stepId: 'r', feature: fx.dirId, artifacts: [{ kind: 'document', path: 'code-review.md', version: 'r1', label: 'Code review' }], gateId, owner: await resolveArtifactOwner(fx.projectA.projectId, 'review') })
    await attachGateToStageHandoffs(fx.runId, 'review', gateId)
    const [row] = await sql<Array<{ handoffId: string }>>`SELECT handoff_id AS "handoffId" FROM artifact_handoffs WHERE gate_id = ${gateId} LIMIT 1`
    const res = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/handoffs/${row!.handoffId}/decision`, await fx.cookieFor(fx.users.productOwner, ''), { outcome: 'approve', feedback: '' })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('use_gate')
  })

  test('TC-VIS-003/TC-VIS-004/TC-VIS-005/TC-SEC-004: reassignment is admin-only, eligibility-checked and grants no membership', async () => {
    const sql = getDb()
    const [ownership] = await sql<Array<{ ownershipId: string }>>`SELECT ownership_id AS "ownershipId" FROM artifact_ownership WHERE project_id = ${fx.projectA.projectId} AND artifact_path = 'spec.md'`
    const [before] = await sql<Array<{ count: number; adminRole: string | null }>>`
      SELECT count(*)::int AS count, max(CASE WHEN tm.user_id = ${fx.users.admin} THEN tm.role END) AS "adminRole"
        FROM team_members tm JOIN projects p ON p.team_id = tm.team_id
       WHERE p.project_id = ${fx.projectA.projectId}`
    expect(before!.count).toBe(3)
    const member = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/owner`, await fx.cookieFor(fx.users.productOwner, ''), { path: 'spec.md', userId: fx.users.admin })
    expect(member.status).toBe(403)
    const ineligible = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/owner`, await fx.cookieFor(fx.users.owner, ''), { path: 'spec.md', userId: fx.users.outsider })
    expect(ineligible.status).toBe(400)
    const ok = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/owner`, await fx.cookieFor(fx.users.owner, ''), { path: 'spec.md', userId: fx.users.admin })
    expect(ok.status).toBe(200)

    // The new owner is accountable for the artifact, not added to the team and
    // not given a different team role by the reassignment.
    const [after] = await sql<Array<{ count: number; adminRole: string | null }>>`
      SELECT count(*)::int AS count, max(CASE WHEN tm.user_id = ${fx.users.admin} THEN tm.role END) AS "adminRole"
        FROM team_members tm JOIN projects p ON p.team_id = tm.team_id
       WHERE p.project_id = ${fx.projectA.projectId}`
    expect(after!.count).toBe(before!.count)
    expect(after!.adminRole).toBe('admin')
    void ownership
  })

  test('TC-SEC-003: another organization cannot read the intent or its hand-offs', async () => {
    const res = await get(`/api/projects/${fx.projectA.slug}/features/${fx.dirId}`, await fx.cookieFor(fx.users.outsider, ''))
    expect([403, 404]).toContain(res.status)
  })

  test('TC-GAT-001: an in-app review answer projects the decision onto the hand-offs', async () => {
    const sql = getDb()
    const gateId = await openGate({ runId: fx.runId, stepIndex: 0, kind: 'review', prompt: 'review' })
    await recordStageHandoffs({
      runId: fx.runId, projectId: fx.projectA.projectId, stage: 'review', stepId: 'r-app', feature: fx.dirId,
      artifacts: [{ kind: 'document', path: 'code-review.md', version: 'app-v1', label: 'Code review' }], gateId,
      owner: await resolveArtifactOwner(fx.projectA.projectId, 'review'),
    })
    await attachGateToStageHandoffs(fx.runId, 'review', gateId)
    await sql`UPDATE pipeline_runs SET status = 'paused', pause_kind = 'review', current_stage = 'review', owning_worker_id = NULL WHERE run_id = ${fx.runId}`
    const [row] = await sql<Array<{ handoffId: string }>>`SELECT handoff_id AS "handoffId" FROM artifact_handoffs WHERE gate_id = ${gateId} LIMIT 1`
    const res = await post(`/api/runs/${fx.runId}/answer`, await fx.cookieFor(fx.users.owner, ''), { answer: 'approve' })
    expect(res.status).toBe(202)
    const [handoff] = await sql<Array<{ state: string }>>`SELECT state FROM artifact_handoffs WHERE handoff_id = ${row!.handoffId}`
    expect(handoff!.state).toBe('decided')
    const [decision] = await sql<Array<{ approvalDecisionId: string | null }>>`SELECT approval_decision_id AS "approvalDecisionId" FROM artifact_handoff_decisions WHERE handoff_id = ${row!.handoffId}`
    expect(decision?.approvalDecisionId).not.toBeNull()
  })

  test('TC-FBK-020/021/022/023: the reconciled surfaces agree and access is unchanged', async () => {
    // Project C has never been reconciled by the running server, so a cold read is
    // guaranteed without reaching into the server process cache (research R7).
    const repairRes = await get(`/api/projects/${fx.projectC.slug}/artifacts/repair-needed`, await fx.cookieFor(fx.users.owner, ''))
    expect(repairRes.status).toBe(200)
    const repair = (await repairRes.json()) as { items: Array<{ artifactPath: string; stage: string }> }
    const paths = repair.items.map((item) => item.artifactPath)
    expect(paths).not.toContain('delivery-report.md')
    expect(paths).toContain('quickstart.md')
    expect(repair.items.find((item) => item.artifactPath === 'quickstart.md')?.stage).toBe('plan')

    const detailRes = await get(`/api/projects/${fx.projectC.slug}/features/${fx.projectC.dirId}`, await fx.cookieFor(fx.users.productOwner, ''))
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as { documents: Array<{ path: string; ownership: { state: string; source: string | null; responsibilityKey: string | null; needsRepair: boolean; owner: { userId: string } | null } | null }> }
    const deliveredDoc = detail.documents.find((doc) => doc.path === 'delivery-report.md')!
    expect(deliveredDoc.ownership).toMatchObject({
      state: 'owned', source: 'owner-fallback', responsibilityKey: 'owner', needsRepair: false,
    })
    expect(deliveredDoc.ownership?.owner?.userId).toBe(fx.users.owner)
    const gapDoc = detail.documents.find((doc) => doc.path === 'quickstart.md')!
    expect(gapDoc.ownership).toMatchObject({ state: 'repair_needed', needsRepair: true, owner: null })

    const snapshotRes = await get(`/api/runs/${fx.projectC.runId}`, await fx.cookieFor(fx.users.owner, ''))
    expect(snapshotRes.status).toBe(200)
    const snapshot = (await snapshotRes.json()) as { artifactsNeedingOwner: number }
    expect(snapshot.artifactsNeedingOwner).toBe(repair.items.length)

    // Access is unchanged: attribution grants nothing and non-members read nothing.
    const outsiderRepair = await get(`/api/projects/${fx.projectC.slug}/artifacts/repair-needed`, await fx.cookieFor(fx.users.outsider, ''))
    expect(outsiderRepair.status).toBe(403)
    const outsiderRun = await get(`/api/runs/${fx.projectC.runId}`, await fx.cookieFor(fx.users.outsider, ''))
    expect([403, 404]).toContain(outsiderRun.status)
  })

  test('TC-FBK-024: needs-owner items carry their intent and the owner-candidates endpoint lists the team', async () => {
    const repairRes = await get(`/api/projects/${fx.projectC.slug}/artifacts/repair-needed`, await fx.cookieFor(fx.users.owner, ''))
    const repair = (await repairRes.json()) as { items: Array<{ artifactPath: string; intentId: string | null; teamId: string | null }> }
    const item = repair.items.find((entry) => entry.artifactPath === 'quickstart.md')!
    expect(item.intentId).toBe(fx.projectC.dirId)
    expect(item.teamId).toBeTruthy()

    const ownerRes = await get(`/api/projects/${fx.projectC.slug}/artifacts/owner-candidates`, await fx.cookieFor(fx.users.owner, ''))
    expect(ownerRes.status).toBe(200)
    const candidates = (await ownerRes.json()) as { teamId: string | null; canManage: boolean; members: Array<{ userId: string; role: string }> }
    expect(candidates.canManage).toBe(true)
    expect(candidates.teamId).toBeTruthy()
    expect(candidates.members.map((member) => member.userId)).toContain(fx.users.owner)
    expect(candidates.members.map((member) => member.userId)).not.toContain(fx.users.outsider)

    // A plain member can read the roster but may not change an owner.
    const memberRes = await get(`/api/projects/${fx.projectC.slug}/artifacts/owner-candidates`, await fx.cookieFor(fx.users.productOwner, ''))
    expect(memberRes.status).toBe(200)
    expect(((await memberRes.json()) as { canManage: boolean }).canManage).toBe(false)

    // Another organization sees nothing.
    const outsiderRes = await get(`/api/projects/${fx.projectC.slug}/artifacts/owner-candidates`, await fx.cookieFor(fx.users.outsider, ''))
    expect(outsiderRes.status).toBe(403)
  })

  test('TC-FBK-025: bulk assignment is authorized, atomic and audited', async () => {
    const sql = getDb()
    for (const [path, label] of [['research.md', 'Research'], ['data-model.md', 'Data model']] as const) {
      const content = `# ${label}\n`
      await sql`
        INSERT INTO intent_documents (intent_id, path, kind, content, sha256, bytes, updated_by)
        SELECT intent_id, ${path}, 'plan', ${content}, ${randomUUID()}, ${content.length}, 'agent'
          FROM intents WHERE project_id = ${fx.projectC.projectId} AND dir_id = ${fx.projectC.dirId}
        ON CONFLICT (intent_id, path) DO UPDATE SET content = EXCLUDED.content, updated_at = now()`
    }

    const ownerCookie = await fx.cookieFor(fx.users.owner, '')
    const repairRes = await get(`/api/projects/${fx.projectC.slug}/artifacts/repair-needed`, ownerCookie)
    expect(repairRes.status).toBe(200)
    const repair = (await repairRes.json()) as { items: Array<{ ownershipId: string; artifactPath: string }> }
    const paths = ['research.md', 'data-model.md']
    const selected = repair.items.filter((item) => paths.includes(item.artifactPath))
    expect(selected.map((item) => item.artifactPath).sort()).toEqual(paths.sort())
    const ownershipIds = selected.map((item) => item.ownershipId)
    expect(ownershipIds.every((id) => typeof id === 'string' && id.length > 0)).toBe(true)

    // A plain member and a cross-org caller cannot write, even with valid ids.
    const member = await post(`/api/projects/${fx.projectC.slug}/artifacts/owners/bulk`, await fx.cookieFor(fx.users.productOwner, ''), {
      ownershipIds, userId: fx.users.admin, reason: 'member attempt',
    })
    expect(member.status).toBe(403)
    const outsider = await post(`/api/projects/${fx.projectC.slug}/artifacts/owners/bulk`, await fx.cookieFor(fx.users.outsider, ''), {
      ownershipIds, userId: fx.users.admin,
    })
    expect(outsider.status).toBe(403)
    const ineligible = await post(`/api/projects/${fx.projectC.slug}/artifacts/owners/bulk`, ownerCookie, {
      ownershipIds, userId: fx.users.outsider,
    })
    expect(ineligible.status).toBe(400)

    // A mixed fresh/stale selection changes nothing.
    const [alreadyOwned] = await sql<Array<{ ownershipId: string }>>`
      SELECT ownership_id AS "ownershipId" FROM artifact_ownership
       WHERE project_id = ${fx.projectC.projectId} AND artifact_path = 'delivery-report.md'`
    const mixed = await post(`/api/projects/${fx.projectC.slug}/artifacts/owners/bulk`, ownerCookie, {
      ownershipIds: [ownershipIds[0]!, alreadyOwned!.ownershipId], userId: fx.users.admin,
    })
    expect(mixed.status).toBe(409)
    expect(((await mixed.json()) as { error: string }).error).toBe('selection_changed')
    const [unchanged] = await sql<Array<{ state: string; ownerUserId: string | null }>>`
      SELECT state, owner_user_id AS "ownerUserId" FROM artifact_ownership WHERE ownership_id = ${ownershipIds[0]}`
    expect(unchanged).toMatchObject({ state: 'repair_needed', ownerUserId: null })

    const ok = await post(`/api/projects/${fx.projectC.slug}/artifacts/owners/bulk`, ownerCookie, {
      ownershipIds, userId: fx.users.admin, reason: 'bulk API coverage',
    })
    expect(ok.status).toBe(200)
    const body = (await ok.json()) as { count: number; ownership: Array<{ state: string; source: string; ownerUserId: string }> }
    expect(body.count).toBe(2)
    expect(body.ownership.every((row) => row.state === 'owned' && row.source === 'explicit' && row.ownerUserId === fx.users.admin)).toBe(true)

    const events = await sql<Array<{ action: string; actor: string; reason: string; bulk: string }>>`
      SELECT action, actor_user_id AS actor, after_json->>'reason' AS reason, after_json->>'bulk' AS bulk
        FROM artifact_handoff_events WHERE ownership_id IN ${sql(ownershipIds)} ORDER BY created_at`
    expect(events.length).toBe(2)
    expect(events.every((event) => event.action === 'reassigned' && event.actor === fx.users.owner && event.reason === 'bulk API coverage' && event.bulk === 'true')).toBe(true)

    const afterRes = await get(`/api/projects/${fx.projectC.slug}/artifacts/repair-needed`, ownerCookie)
    const after = (await afterRes.json()) as { items: Array<{ artifactPath: string }> }
    expect(after.items.map((item) => item.artifactPath)).not.toContain('research.md')
    expect(after.items.map((item) => item.artifactPath)).not.toContain('data-model.md')

    // Repeating a stale selection is refused and writes no second audit row.
    const repeat = await post(`/api/projects/${fx.projectC.slug}/artifacts/owners/bulk`, ownerCookie, {
      ownershipIds, userId: fx.users.admin,
    })
    expect(repeat.status).toBe(409)
    const [{ count }] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM artifact_handoff_events WHERE ownership_id IN ${sql(ownershipIds)}`
    expect(count).toBe(2)
  })

  test('N1: a malformed hand-off id is a 404, not a 500', async () => {
    const res = await post(`/api/projects/${fx.projectA.slug}/artifacts/${fx.dirId}/handoffs/not-a-uuid/decision`, await fx.cookieFor(fx.users.productOwner, ''), { outcome: 'approve', feedback: '' })
    expect(res.status).toBe(404)
  })

  test('TC-DEC-004: an in-app request-changes answer without feedback is refused', async () => {
    const sql = getDb()
    const gateId = await openGate({ runId: fx.runId, stepIndex: 0, kind: 'review', prompt: 'review' })
    await recordStageHandoffs({
      runId: fx.runId, projectId: fx.projectA.projectId, stage: 'review', stepId: 'r-app2', feature: fx.dirId,
      artifacts: [{ kind: 'document', path: 'verification-report.md', version: 'app-v2', label: 'Verification report' }], gateId,
      owner: await resolveArtifactOwner(fx.projectA.projectId, 'review'),
    })
    await attachGateToStageHandoffs(fx.runId, 'review', gateId)
    await sql`UPDATE pipeline_runs SET status = 'paused', pause_kind = 'review', current_stage = 'review', owning_worker_id = NULL WHERE run_id = ${fx.runId}`
    // A request-changes decision is the answer text, so an empty answer is
    // refused before a `request_changes` with no feedback can be recorded.
    const res = await post(`/api/runs/${fx.runId}/answer`, await fx.cookieFor(fx.users.owner, ''), { answer: '   ' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error?: string }).error).toBe('Answer is required.')
  })
})
