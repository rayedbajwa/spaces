import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { getDb } from '../src/lib/db'
import { clearOwnerFallbackCache, reconcileLegacyArtifactOwnership } from '../src/lib/artifact-owner-fallback'
import {
  decideHandoff, getHandoff, listArtifactOwnership, listRepairNeededArtifacts, reassignArtifactOwner,
  recordStageHandoffs, type HandoffOutcome,
} from '../src/lib/artifact-handoff-store'
import { ARTIFACT_STAGE_FALLBACK, artifactStageFor, type ResolvedArtifactOwner } from '../src/lib/artifact-ownership'
import { enqueueJob, forceKillJob } from '../src/lib/dispatcher'
import { createRun, openGate } from '../src/lib/run-store'
import type { FlowOptions } from '../src/lib/aidlc'
import type { PipelineTemplate } from '../src/lib/pipeline-template'
import { createHandoffFixture, type HandoffFixture } from './helpers/handoff-fixture'

let fx: HandoffFixture

beforeEach(async () => {
  clearOwnerFallbackCache()
  fx = await createHandoffFixture()
})

afterEach(async () => {
  await fx.cleanup()
  clearOwnerFallbackCache()
})

/** An unresolved owner: recorded as repair_needed without inventing a person. */
function unresolvedOwner(): ResolvedArtifactOwner {
  return {
    ownerUserId: null, name: null, email: null, responsibilityId: null,
    responsibilityKey: 'owner', roleName: 'Owner', source: 'unresolved', repairNeeded: true,
  }
}

async function repairNeededDocument(path: string, stage: string, version = `${path}-v1`) {
  const [record] = await recordStageHandoffs({
    runId: fx.runId, projectId: fx.projectId, stage, stepId: `${stage}-${path}`,
    feature: fx.dirId, artifacts: [{ kind: 'document', path, version, label: path }],
    owner: unresolvedOwner(),
  })
  return record!
}

async function repairNeededChangeSet(stage: string, path: string, version: string) {
  const [record] = await recordStageHandoffs({
    runId: fx.runId, projectId: fx.projectId, stage, stepId: `${stage}-change-set`,
    feature: fx.dirId, artifacts: [{ kind: 'change-set', path, version, label: 'spaces @ feature' }],
    owner: unresolvedOwner(),
  })
  return record!
}

async function decide(handoffId: string, outcome: HandoffOutcome = 'approve') {
  const result = await decideHandoff({
    handoffId, outcome,
    feedback: outcome === 'approve' ? null : 'please tighten this',
    actorUserId: fx.users.productOwner,
  })
  expect(result.ok).toBe(true)
  return result
}

async function ownershipOf(path: string) {
  return (await listArtifactOwnership(fx.projectId, fx.intentId)).find((row) => row.artifactPath === path)
}

async function listedNeedsOwner(): Promise<string[]> {
  return (await listRepairNeededArtifacts(fx.projectId)).map((row) => row.artifactPath).sort()
}

/** A second run for the fixture project; optionally for another intent (feature). */
async function secondRun(feature: string | null) {
  return createRun({
    projectNamespace: fx.projectSlug, projectLabel: 'Owner fallback fixture run',
    projectPath: '/tmp/owner-fallback-test', pipelineName: 'test',
    feature: feature ?? undefined, options: {} as FlowOptions,
    template: { stages: [] } as unknown as PipelineTemplate, projectId: fx.projectId,
  })
}

/** Record one closed review-gate decision on `runId` for `stage` (the pre-015 path). */
async function gateDecisionOnRun(runId: string, stage: string, outcome: HandoffOutcome = 'approve') {
  const sql = getDb()
  await sql`UPDATE pipeline_runs SET template_json = ${sql.json({ steps: [{ id: 'gate-0', stage, role: 'owner' }] } as never)} WHERE run_id = ${runId}`
  const gateId = await openGate({ runId, stepIndex: 0, kind: 'review', prompt: `${stage} review` })
  const decisionId = randomUUID()
  await sql`INSERT INTO approval_decisions (decision_id, gate_id, run_id, outcome, feedback, decided_by)
    VALUES (${decisionId}, ${gateId}, ${runId}, ${outcome}, NULL, ${fx.users.owner})`
  return { gateId, decisionId }
}

async function attributionEvents(ownershipId?: string) {
  const sql = getDb()
  if (ownershipId) {
    return await sql<Array<{ action: string; actorLabel: string | null; before: Record<string, unknown>; after: Record<string, unknown> }>>`
      SELECT action, actor_label AS "actorLabel", before_json AS "before", after_json AS "after"
        FROM artifact_handoff_events
       WHERE project_id = ${fx.projectId} AND action = 'owner-fallback-attributed' AND ownership_id = ${ownershipId}
       ORDER BY created_at ASC`
  }
  return await sql<Array<{ action: string; actorLabel: string | null; before: Record<string, unknown>; after: Record<string, unknown> }>>`
    SELECT action, actor_label AS "actorLabel", before_json AS "before", after_json AS "after"
      FROM artifact_handoff_events
     WHERE project_id = ${fx.projectId} AND action = 'owner-fallback-attributed'
     ORDER BY created_at ASC`
}

describe('decided-stage attribution (TC-FBK-001..005)', () => {
  test('REG-OWNER-FALLBACK-001: decided work resolves to the Owner fallback, undecided work stays listed, and a repeat pass is a no-op', async () => {
    const decidedVersion = await fx.addDocument('spec.md', '# Spec\n')
    await fx.addDocument('plan.md', '# Plan\n')
    const { decisionId } = await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    expect(await listedNeedsOwner()).toEqual([])

    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(2)

    const spec = await ownershipOf('spec.md')
    expect(spec).toMatchObject({
      state: 'owned', source: 'owner-fallback', responsibilityKey: 'owner',
      ownerUserId: fx.users.owner, artifactVersion: decidedVersion,
    })
    const plan = await ownershipOf('plan.md')
    expect(plan).toMatchObject({ state: 'repair_needed', ownerUserId: null, source: null })
    expect(await listedNeedsOwner()).toEqual(['plan.md'])

    const events = await attributionEvents(spec!.ownershipId)
    expect(events).toHaveLength(1)
    expect((events[0]!.after.decision as Record<string, unknown>).decisionId).toBe(decisionId)

    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(0)
    expect(await listedNeedsOwner()).toEqual(['plan.md'])
    expect(await attributionEvents(spec!.ownershipId)).toHaveLength(1)
    expect(await ownershipOf('spec.md')).toEqual(spec)
  })

  test('TC-FBK-001: approve, approve_with_notes and request_changes all qualify a decided stage', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.addDocument('plan.md', '# Plan\n')
    await fx.addDocument('code-review.md', '# Review\n')
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    await fx.recordGateDecision({ stage: 'plan', outcome: 'approve_with_notes' })
    await fx.recordGateDecision({ stage: 'review', outcome: 'request_changes' })

    await reconcileLegacyArtifactOwnership(fx.projectId)
    for (const path of ['spec.md', 'plan.md', 'code-review.md']) {
      expect(await ownershipOf(path)).toMatchObject({
        state: 'owned', source: 'owner-fallback', ownerUserId: fx.users.owner,
      })
    }
    expect(await listedNeedsOwner()).toEqual([])
  })

  test('TC-FBK-002: a hand-off decision qualifies, including a superseded decision', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.addDocument('plan.md', '# Plan\n')
    const current = await repairNeededDocument('spec.md', 'specify', 'v1')
    await decide(current.handoffId, 'approve_with_notes')

    const superseded = await repairNeededDocument('plan.md', 'plan', 'p1')
    await decide(superseded.handoffId, 'request_changes')
    await repairNeededDocument('plan.md', 'plan', 'p2')
    const sql = getDb()
    const [decision] = await sql<Array<{ supersededBy: string | null }>>`
      SELECT superseded_by AS "supersededBy" FROM artifact_handoff_decisions WHERE handoff_id = ${superseded.handoffId}`
    expect(decision?.supersededBy).not.toBeNull()

    await reconcileLegacyArtifactOwnership(fx.projectId)
    expect(await ownershipOf('spec.md')).toMatchObject({ state: 'owned', source: 'owner-fallback', ownerUserId: fx.users.owner })
    expect(await ownershipOf('plan.md')).toMatchObject({ state: 'owned', source: 'owner-fallback', ownerUserId: fx.users.owner })
  })

  test('TC-FBK-003: an artifact revised after its decision still qualifies and the decision is not replayed', async () => {
    await fx.addDocument('spec.md', '# Spec v1\n')
    const { gateId } = await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    const sql = getDb()
    const [before] = await sql<Array<{ outcome: string; decidedAt: Date }>>`
      SELECT outcome, decided_at AS "decidedAt" FROM approval_decisions WHERE gate_id = ${gateId}`
    const revisedVersion = await fx.addDocument('spec.md', '# Spec v2\n')

    await reconcileLegacyArtifactOwnership(fx.projectId)
    expect(await ownershipOf('spec.md')).toMatchObject({
      state: 'owned', source: 'owner-fallback', artifactVersion: revisedVersion,
    })
    const [after] = await sql<Array<{ outcome: string; decidedAt: Date }>>`
      SELECT outcome, decided_at AS "decidedAt" FROM approval_decisions WHERE gate_id = ${gateId}`
    expect(after).toEqual(before!)
  })

  test('TC-FBK-004: a stage decided on an earlier run of the same intent qualifies', async () => {
    const run = await secondRun(fx.dirId)
    await gateDecisionOnRun(run.runId, 'specify')
    await fx.addDocument('spec.md', '# Spec\n')
    await reconcileLegacyArtifactOwnership(fx.projectId, fx.intentId)
    expect(await ownershipOf('spec.md')).toMatchObject({ state: 'owned', source: 'owner-fallback' })
  })

  test('TC-FBK-005: multiple decisions for one stage produce one attribution and one audit row', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    await fx.recordGateDecision({ stage: 'specify', outcome: 'request_changes' })
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(1)
    const [ownership] = await listArtifactOwnership(fx.projectId, fx.intentId)
    expect(ownership?.state).toBe('owned')
    expect(await attributionEvents(ownership!.ownershipId)).toHaveLength(1)
    const rows = await getDb()<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM artifact_ownership WHERE intent_id = ${fx.intentId} AND artifact_path = 'spec.md'`
    expect(rows[0]!.n).toBe(1)
  })
})

describe('fail closed (TC-FBK-010..013)', () => {
  test('TC-FBK-010: a stage with no recorded decision stays repair_needed, readable and listed', async () => {
    await fx.addDocument('plan.md', '# Plan\n')
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    await fx.addDocument('spec.md', '# Spec\n')
    await reconcileLegacyArtifactOwnership(fx.projectId)
    expect(await ownershipOf('plan.md')).toMatchObject({ state: 'repair_needed', ownerUserId: null })
    expect(await listedNeedsOwner()).toEqual(['plan.md'])
  })

  test('TC-FBK-011: no eligible Owner leaves the artifact listed and invents no owner', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    const sql = getDb()
    await sql`UPDATE responsibility_assignments SET is_active = false WHERE user_id = ${fx.users.owner} AND is_active`
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(1)

    expect(await ownershipOf('spec.md')).toMatchObject({ state: 'repair_needed', ownerUserId: null, source: null })
    expect(await listedNeedsOwner()).toEqual(['spec.md'])
    const events = await attributionEvents()
    expect(events).toHaveLength(0)
  })

  test('TC-FBK-012: a decision on another intent\'s run does not qualify, and an unattributable run does not either', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    const otherDir = `016-other-${randomUUID().slice(0, 8)}`
    const sql = getDb()
    const otherIntent = randomUUID()
    await sql`INSERT INTO intents (intent_id, project_id, dir_id, title, status, active)
      VALUES (${otherIntent}, ${fx.projectId}, ${otherDir}, 'Other intent', 'specified', false)`
    const otherRun = await secondRun(otherDir)
    await gateDecisionOnRun(otherRun.runId, 'specify')

    // A run of the same intent whose project/feature attribution is missing.
    const unattributable = await secondRun(fx.dirId)
    await gateDecisionOnRun(unattributable.runId, 'specify')
    await sql`UPDATE pipeline_runs SET feature = NULL WHERE run_id = ${unattributable.runId}`

    await reconcileLegacyArtifactOwnership(fx.projectId, fx.intentId)
    expect(await ownershipOf('spec.md')).toMatchObject({ state: 'repair_needed', ownerUserId: null })
    expect(await listedNeedsOwner()).toEqual(['spec.md'])
  })

  test('TC-FBK-013: an unrecognised document path uses the shared stage fallback and is never dropped', async () => {
    expect(artifactStageFor('notes.txt')).toBe(ARTIFACT_STAGE_FALLBACK)
    await fx.addDocument('notes.txt', 'unknown artifact\n')
    await fx.recordGateDecision({ stage: ARTIFACT_STAGE_FALLBACK, outcome: 'approve' })
    await reconcileLegacyArtifactOwnership(fx.projectId)
    expect(await ownershipOf('notes.txt')).toMatchObject({ state: 'owned', source: 'owner-fallback' })
  })
})

describe('idempotency and manual ownership (TC-FBK-030..031)', () => {
  test('TC-FBK-030: repeated reconcile changes nothing, duplicates nothing and adds no audit row', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(1)
    const first = await ownershipOf('spec.md')
    const eventsBefore = await attributionEvents()
    expect(eventsBefore).toHaveLength(1)

    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(0)
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(0)
    expect(await ownershipOf('spec.md')).toEqual(first)
    expect(await attributionEvents()).toHaveLength(1)
    const rows = await getDb()<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM artifact_ownership WHERE intent_id = ${fx.intentId} AND artifact_path = 'spec.md'`
    expect(rows[0]!.n).toBe(1)
  })

  test('TC-FBK-030: the zero-candidate cache only delays a fresh pass until it is cleared', async () => {
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(0)
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    await fx.addDocument('spec.md', '# Spec\n')
    // A clean project is cached for the polling window, so a document added
    // inside it is picked up after the cache is cleared (or the TTL expires).
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(0)
    clearOwnerFallbackCache()
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(1)
    expect(await ownershipOf('spec.md')).toMatchObject({ state: 'owned', source: 'owner-fallback' })
  })

  test('TC-FBK-031: a manually reassigned artifact is never overwritten', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    await reconcileLegacyArtifactOwnership(fx.projectId)
    const ownership = await ownershipOf('spec.md')
    const reassigned = await reassignArtifactOwner({
      projectId: fx.projectId, ownershipId: ownership!.ownershipId,
      newOwnerUserId: fx.users.leadEngineer, actorUserId: fx.users.owner, reason: 'cover',
    })
    expect(reassigned.ok).toBe(true)

    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(0)
    expect(await ownershipOf('spec.md')).toMatchObject({
      ownerUserId: fx.users.leadEngineer, source: 'explicit', state: 'owned',
    })
  })
})

describe('legacy repair and audit (TC-FBK-040..042)', () => {
  test('TC-FBK-040: a row recorded repair_needed by the old backfill is corrected on access', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    const preexisting = await repairNeededDocument('spec.md', 'specify', 'legacy-v1')
    await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })

    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(1)
    const corrected = await ownershipOf('spec.md')
    expect(corrected).toMatchObject({
      ownershipId: preexisting.ownershipId, state: 'owned', source: 'owner-fallback', ownerUserId: fx.users.owner,
    })
    const events = await attributionEvents(corrected!.ownershipId)
    expect(events).toHaveLength(1)
    expect(events[0]!.before.state).toBe('repair_needed')
    expect(await listedNeedsOwner()).toEqual([])
  })

  test('TC-FBK-041: a decided-stage change set is attributed and keeps its branch version', async () => {
    await fx.recordGateDecision({ stage: 'implement', outcome: 'approve' })
    await repairNeededChangeSet('implement', 'spaces@feature-branch', 'feature-branch')
    expect(await reconcileLegacyArtifactOwnership(fx.projectId)).toBe(1)
    expect(await ownershipOf('spaces@feature-branch')).toMatchObject({
      state: 'owned', source: 'owner-fallback', artifactVersion: 'feature-branch', artifactKind: 'change-set',
    })
  })

  test('TC-FBK-042: one audit event per attribution with actor, reason and before/after; the decision row is untouched', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    const { gateId, decisionId } = await fx.recordGateDecision({ stage: 'specify', outcome: 'approve' })
    const sql = getDb()
    const [decisionBefore] = await sql<Array<{ outcome: string; decidedBy: string; decidedAt: Date }>>`
      SELECT outcome, decided_by AS "decidedBy", decided_at AS "decidedAt" FROM approval_decisions WHERE gate_id = ${gateId}`

    await reconcileLegacyArtifactOwnership(fx.projectId)
    const ownership = await ownershipOf('spec.md')
    const [event] = await attributionEvents(ownership!.ownershipId)
    expect(event).toMatchObject({
      action: 'owner-fallback-attributed',
      actorLabel: 'system:owner-fallback-backfill',
    })
    expect(event!.before).toMatchObject({ ownerUserId: null, state: 'missing' })
    expect(event!.after).toMatchObject({
      ownerUserId: fx.users.owner, state: 'owned', source: 'owner-fallback',
      responsibilityKey: 'owner', reason: 'owner-decision-recorded', artifactPath: 'spec.md',
    })
    expect(event!.after.decision).toMatchObject({ source: 'gate', decisionId, stage: 'specify' })

    const [decisionAfter] = await sql<Array<{ outcome: string; decidedBy: string; decidedAt: Date }>>`
      SELECT outcome, decided_by AS "decidedBy", decided_at AS "decidedAt" FROM approval_decisions WHERE gate_id = ${gateId}`
    expect(decisionAfter).toEqual(decisionBefore!)
    expect(await reconciliationWroteNothingElse(ownership!.ownershipId)).toBe(true)
  })
})

/** A historical attribution records ownership and audit only: no hand-off, no delivery. */
async function reconciliationWroteNothingElse(ownershipId: string): Promise<boolean> {
  const sql = getDb()
  const [handoffs] = await sql<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM artifact_handoffs WHERE ownership_id = ${ownershipId}`
  const [deliveries] = await sql<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM artifact_handoff_deliveries d JOIN artifact_handoffs h ON h.handoff_id = d.handoff_id
     WHERE h.ownership_id = ${ownershipId}`
  return handoffs!.n === 0 && deliveries!.n === 0
}
describe('gates as the worker records them', () => {
  test('a decision counts for the stage the gate names, not for the first step', async () => {
    await fx.addDocument('spec.md', '# Spec\n')
    await fx.addDocument('plan.md', '# Plan\n')
    const sql = getDb()
    await sql`UPDATE pipeline_runs SET template_json = ${sql.json({ steps: [{ id: 's', stage: 'specify' }, { id: 'p', stage: 'plan' }] } as never)} WHERE run_id = ${fx.runId}`
    // Gates stored before the worker recorded the real step: index 0, stage name as the prompt.
    const gateId = await openGate({ runId: fx.runId, stepIndex: 0, kind: 'review', prompt: 'plan' })
    await sql`INSERT INTO approval_decisions (decision_id, gate_id, run_id, outcome, decided_by) VALUES (${randomUUID()}, ${gateId}, ${fx.runId}, 'approve', ${fx.users.owner})`
    await reconcileLegacyArtifactOwnership(fx.projectId)
    expect(await ownershipOf('plan.md')).toMatchObject({ state: 'owned', source: 'owner-fallback' })
    expect(await listedNeedsOwner()).toEqual(['spec.md'])
  })
})

describe('force kill', () => {
  test("closes the run's hand-offs, as cancelling does", async () => {
    const record = await repairNeededDocument('spec.md', 'specify')
    const job = await enqueueJob({ projectId: fx.projectId, kind: 'pipeline_run', triggerSource: 'api', payload: { runId: fx.runId }, runId: fx.runId })
    await forceKillJob(fx.projectId, job.jobId, 'sam@acme.io')
    expect((await getHandoff(record.handoffId))?.state).toBe('closed')
  })

  test('leaves the hand-offs of a run that had already finished', async () => {
    const record = await repairNeededDocument('spec.md', 'specify')
    const job = await enqueueJob({ projectId: fx.projectId, kind: 'pipeline_run', triggerSource: 'api', payload: { runId: fx.runId }, runId: fx.runId })
    await getDb()`UPDATE pipeline_runs SET status = 'completed' WHERE run_id = ${fx.runId}`
    await forceKillJob(fx.projectId, job.jobId, 'sam@acme.io')
    expect((await getHandoff(record.handoffId))?.state).toBe('pending')
  })
})
