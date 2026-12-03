import path from 'node:path'
import os from 'node:os'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { closeDb, getDb } from '../../src/lib/db'
import { createOrganization } from '../../src/lib/orgs'
import { createProject } from '../../src/lib/project-registry'
import { createUser } from '../../src/lib/auth'
import { replaceAssignments, seedProjectResponsibilities, type StandardResponsibilityKey } from '../../src/lib/project-responsibilities'
import { createRun, openGate } from '../../src/lib/run-store'
import type { FlowOptions } from '../../src/lib/aidlc'
import type { PipelineTemplate } from '../../src/lib/pipeline-template'
import type { HandoffOutcome } from '../../src/lib/artifact-handoff-store'

const ROOT = path.resolve(import.meta.dir, '..', '..')

export interface GateDecisionInput {
  stage: string
  outcome?: HandoffOutcome
  decidedBy?: string
  decidedAt?: Date
}

export interface HandoffFixture {
  orgId: string
  teamId: string
  projectId: string
  projectSlug: string
  projectCode: string | null
  dirId: string
  intentId: string
  runId: string
  projectRoot: string
  users: { owner: string; productOwner: string; leadEngineer: string; qa: string; outsider: string }
  assign: (key: StandardResponsibilityKey, userIds: string[]) => Promise<void>
  addDocument: (relativePath: string, content: string) => Promise<string>
  openReviewGate: () => Promise<string>
  /** Record a closed review-gate decision for `stage` on the fixture run (the pre-015 path). */
  recordGateDecision: (input: GateDecisionInput) => Promise<{ gateId: string; decisionId: string }>
  cleanup: () => Promise<void>
}

/**
 * A DB fixture for artifact ownership and hand-offs: a team with an owner,
 * mapped role assignees, a project, and one intent with documents. No HTTP
 * server, so store tests stay fast.
 */
export async function createHandoffFixture(): Promise<HandoffFixture> {
  const sql = getDb()
  const suffix = randomUUID().slice(0, 8)
  const password = `handoff-${suffix}`

  const owner = await createUser({ email: `handoff-owner-${suffix}@example.test`, name: 'Handoff Owner', password })
  const productOwner = await createUser({ email: `handoff-po-${suffix}@example.test`, name: 'Product Owner', password })
  const leadEngineer = await createUser({ email: `handoff-lead-${suffix}@example.test`, name: 'Lead Engineer', password })
  const qa = await createUser({ email: `handoff-qa-${suffix}@example.test`, name: 'QA Person', password })
  const outsider = await createUser({ email: `handoff-out-${suffix}@example.test`, name: 'Outsider', password })

  const orgId = (await createOrganization({ name: `Handoff Org ${suffix}`, createdBy: owner.userId })).orgId
  const teamId = randomUUID()
  await sql`INSERT INTO teams (team_id, org_id, name, slug, created_by) VALUES (${teamId}, ${orgId}, ${`Handoff Team ${suffix}`}, ${`handoff-${suffix}`}, ${owner.userId})`
  await sql`INSERT INTO team_members (team_id, user_id, role) VALUES
    (${teamId}, ${owner.userId}, 'owner'),
    (${teamId}, ${productOwner.userId}, 'member'),
    (${teamId}, ${leadEngineer.userId}, 'member'),
    (${teamId}, ${qa.userId}, 'member')`

  const project = await createProject({ name: `Handoff Project ${suffix}`, slug: `handoff-project-${suffix}`, teamId, createdBy: owner.userId })
  await seedProjectResponsibilities(project.projectId, owner.userId)

  const dirId = `015-handoff-${suffix}`
  const intentId = randomUUID()
  await sql`INSERT INTO intents (intent_id, project_id, dir_id, title, status, active) VALUES (${intentId}, ${project.projectId}, ${dirId}, 'Hand-off test intent', 'specified', true)`

  // A runnable local repository, so the project page and intent list resolve
  // (the features API reads project metadata from a repo on disk).
  const projectRoot = path.join(os.tmpdir(), `handoff-fixture-${suffix}`)
  await mkdir(path.join(projectRoot, 'specs', dirId), { recursive: true })
  await writeFile(path.join(projectRoot, 'specs', dirId, 'spec.md'), '# Spec\n')
  await sql`INSERT INTO project_repos (repo_id, project_id, label, kind, local_path, is_primary, clone_status)
    VALUES (${randomUUID()}, ${project.projectId}, 'spaces', 'local', ${projectRoot}, true, 'ready')`

  const run = await createRun({
    projectNamespace: project.slug, projectLabel: project.name, projectPath: '/tmp/handoff-test',
    pipelineName: 'test', feature: dirId, options: {} as FlowOptions, template: { stages: [] } as unknown as PipelineTemplate,
    projectId: project.projectId,
  })
  const openReviewGate = () => openGate({ runId: run.runId, stepIndex: 0, kind: 'review', prompt: 'review' })

  // The run's template is built up as gate decisions are recorded, so the gate's
  // `step_index` maps to the stage the decision was made for (a gate decision is
  // attributed through `template_json.steps[step_index].stage`).
  const gateSteps: Array<{ id: string; stage: string; role: string }> = []
  const recordGateDecision = async (input: GateDecisionInput) => {
    const stepIndex = gateSteps.length
    gateSteps.push({ id: `gate-${stepIndex}`, stage: input.stage, role: 'owner' })
    await sql`UPDATE pipeline_runs SET template_json = ${sql.json({ steps: gateSteps })}, status = 'paused', pause_kind = 'review', current_stage = ${input.stage} WHERE run_id = ${run.runId}`
    const gateId = await openGate({ runId: run.runId, stepIndex, kind: 'review', prompt: `${input.stage} review` })
    const decisionId = randomUUID()
    await sql`INSERT INTO approval_decisions (decision_id, gate_id, run_id, outcome, feedback, decided_by, decided_at)
      VALUES (${decisionId}, ${gateId}, ${run.runId}, ${input.outcome ?? 'approve'}, NULL,
              ${input.decidedBy ?? owner.userId}, ${input.decidedAt ?? new Date()})`
    return { gateId, decisionId }
  }

  const responsibilities = new Map<string, string>()
  for (const row of await sql<Array<{ responsibilityId: string; standardKey: string | null }>>`
    SELECT responsibility_id AS "responsibilityId", standard_key AS "standardKey"
      FROM project_responsibilities WHERE project_id = ${project.projectId}`) {
    if (row.standardKey) responsibilities.set(row.standardKey, row.responsibilityId)
  }

  const assign = async (key: StandardResponsibilityKey, userIds: string[]) => {
    const responsibilityId = responsibilities.get(key)
    if (!responsibilityId) throw new Error(`responsibility ${key} not seeded`)
    await replaceAssignments(project.projectId, responsibilityId, userIds, owner.userId)
  }

  const addDocument = async (relativePath: string, content: string) => {
    const { sha256, documentKind } = await import('../../src/lib/intent-store')
    const hash = sha256(content)
    await sql`
      INSERT INTO intent_documents (intent_id, path, kind, content, sha256, bytes, updated_by)
      VALUES (${intentId}, ${relativePath}, ${documentKind(relativePath)}, ${content}, ${hash}, ${Buffer.byteLength(content)}, 'agent')
      ON CONFLICT (intent_id, path) DO UPDATE SET content = EXCLUDED.content, sha256 = EXCLUDED.sha256, updated_at = now()`
    return hash
  }

  const userIds = [owner.userId, productOwner.userId, leadEngineer.userId, qa.userId, outsider.userId]
  const cleanup = async () => {
    try {
      await sql`DELETE FROM artifact_handoff_events WHERE project_id = ${project.projectId}`
      // Runs are orphaned by the project delete (project_id is ON DELETE SET NULL),
      // so remove this fixture's runs (including a run whose project was nulled).
      await sql`DELETE FROM pipeline_runs WHERE project_id = ${project.projectId} OR project_namespace = ${project.slug}`
      await sql`DELETE FROM projects WHERE project_id = ${project.projectId}`
      await sql`DELETE FROM teams WHERE team_id = ${teamId}`
      await sql`DELETE FROM organizations WHERE org_id = ${orgId}`
      await sql`DELETE FROM auth_sessions WHERE user_id IN ${sql(userIds)}`
      await sql`DELETE FROM users WHERE user_id IN ${sql(userIds)}`
    } finally {
      await rm(projectRoot, { recursive: true, force: true }).catch(() => undefined)
      await closeDb()
    }
  }

  return {
    orgId, teamId, projectId: project.projectId, projectSlug: project.slug, projectCode: project.code ?? null,
    dirId, intentId, runId: run.runId, projectRoot,
    users: { owner: owner.userId, productOwner: productOwner.userId, leadEngineer: leadEngineer.userId, qa: qa.userId, outsider: outsider.userId },
    assign, addDocument, openReviewGate, recordGateDecision, cleanup,
  }
}

export { ROOT }
