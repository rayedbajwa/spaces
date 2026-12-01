import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { applySchema, getDb } from '../src/lib/db'
import {
  backfillRepairNeededOwnership,
  closeHandoffsForRun, decideHandoff, getHandoff, getHandoffHistory, listArtifactHandoffsForRun,
  listArtifactOwnership, listIntentHandoffs, listOwnerQueue, listRepairNeededArtifacts,
  reassignArtifactOwner, recordStageHandoffs, reResolveHandoffsForOwner, reResolveHandoffsForProject,
} from '../src/lib/artifact-handoff-store'
import { resolveArtifactOwner, type ArtifactInput } from '../src/lib/artifact-ownership'
import { deactivateAssignmentsForMember } from '../src/lib/project-responsibilities'
import { createHandoffFixture, type HandoffFixture } from './helpers/handoff-fixture'

let fx: HandoffFixture
beforeEach(async () => { fx = await createHandoffFixture() })
afterEach(async () => { await fx.cleanup() })

const spec = (version: string): ArtifactInput => ({ kind: 'document', path: 'spec.md', version, label: 'Spec' })
const plan = (version: string): ArtifactInput => ({ kind: 'document', path: 'plan.md', version, label: 'Plan' })

async function record(artifacts: ArtifactInput[], stage = 'specify') {
  return recordStageHandoffs({
    runId: fx.runId, projectId: fx.projectId, stage, stepId: `${stage}-1`, feature: fx.dirId, artifacts,
    owner: await resolveArtifactOwner(fx.projectId, stage),
  })
}

describe('migration and schema', () => {
  test('TC-MIG-001: applying the schema twice is idempotent and creates the five tables', async () => {
    await applySchema()
    await applySchema()
    const rows = await getDb()<Array<{ tableName: string }>>`
      SELECT table_name AS "tableName" FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name LIKE 'artifact_%' ORDER BY table_name`
    expect(rows.map((r) => r.tableName)).toEqual([
      'artifact_handoff_decisions', 'artifact_handoff_deliveries', 'artifact_handoff_events', 'artifact_handoffs', 'artifact_ownership',
    ])
  })

  test('TC-MIG-002: re-applying the schema does not alter an existing table', async () => {
    const columns = async () => (await getDb()<Array<{ columnName: string }>>`
      SELECT column_name AS "columnName" FROM information_schema.columns WHERE table_name = 'intents' ORDER BY column_name`).map((r) => r.columnName)
    const before = await columns()
    await applySchema()
    expect(await columns()).toEqual(before)
  })
})

describe('ownership persistence', () => {
  test('TC-OWN-007: records exactly one current ownership row per artifact and upserts in place', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    await record([spec('v2')])
    const ownership = await listArtifactOwnership(fx.projectId, fx.intentId)
    expect(ownership).toHaveLength(1)
    expect(ownership[0]!.artifactVersion).toBe('v2')
    expect(ownership[0]!.ownerUserId).toBe(fx.users.productOwner)
  })

  test('TC-VIS-006: writes an ordered audit event for the resolution', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [created] = await record([spec('v1')])
    const events = await getHandoffHistory(created!.handoffId)
    expect(events.some((e) => e.action === 'resolved')).toBe(true)
    expect(events.some((e) => e.action === 'handoff-created')).toBe(true)
  })

  test('TC-OWN-003: an unresolved owner is recorded repair_needed and listed', async () => {
    await getDb()`UPDATE responsibility_assignments SET is_active = false WHERE user_id = ${fx.users.owner} AND is_active`
    await record([spec('v1')], 'verify')
    const ownership = await listArtifactOwnership(fx.projectId, fx.intentId)
    expect(ownership[0]!.state).toBe('repair_needed')
    expect(ownership[0]!.ownerUserId).toBeNull()
    const repair = await listRepairNeededArtifacts(fx.projectId)
    expect(repair.some((o) => o.artifactPath === 'spec.md')).toBe(true)
  })
})

describe('hand-off lifecycle', () => {
  test('TC-HOF-001/TC-HOF-002/TC-HOF-003: one hand-off per artifact/version, personas recorded, idempotent', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const first = await record([spec('v1'), plan('p1')])
    expect(first).toHaveLength(2)
    const repeat = await record([spec('v1'), plan('p1')])
    expect(repeat.map((r) => r.handoffId).sort()).toEqual(first.map((r) => r.handoffId).sort())
    const handoffs = await listIntentHandoffs(fx.projectId, fx.intentId)
    expect(handoffs).toHaveLength(2)
  })

  test('TC-HOF-007: a stage that produced nothing creates no hand-off', async () => {
    const records = await record([])
    expect(records).toEqual([])
    expect(await listIntentHandoffs(fx.projectId, fx.intentId)).toHaveLength(0)
  })

  test('TC-HOF-004/TC-HOF-005: a new version supersedes the prior decision; each artifact is independent', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [v1] = await record([spec('v1')])
    await decideHandoff({ handoffId: v1!.handoffId, outcome: 'approve', feedback: null, actorUserId: fx.users.productOwner })
    await record([spec('v2')])
    const handoffs = await listIntentHandoffs(fx.projectId, fx.intentId)
    const old = handoffs.find((h) => h.artifactVersion === 'v1')!
    const next = handoffs.find((h) => h.artifactVersion === 'v2')!
    expect(old.state).toBe('superseded')
    expect(next.state).toBe('pending')
    const queue = await listOwnerQueue(fx.projectId, fx.users.productOwner)
    expect(queue).toHaveLength(1)
    expect(queue[0]!.artifactVersion).toBe('v2')
  })

  test('TC-HOF-006: cancelling a run closes outstanding hand-offs', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [created] = await record([spec('v1')])
    await closeHandoffsForRun(fx.runId, 'project archived')
    expect((await getHandoff(created!.handoffId))!.state).toBe('closed')
  })

  test('TC-VIS-007: a run lists its hand-offs with owner and state', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    const runHandoffs = await listArtifactHandoffsForRun(fx.runId)
    expect(runHandoffs).toHaveLength(1)
    expect(runHandoffs[0]!.ownerUserId).toBe(fx.users.productOwner)
    expect(runHandoffs[0]!.state).toBe('pending')
  })
})

describe('decisions', () => {
  test('TC-DEC-001/TC-DEC-002/TC-DEC-003: records the actor, outcome, feedback and version', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [created] = await record([spec('v1')])
    const result = await decideHandoff({ handoffId: created!.handoffId, outcome: 'approve_with_notes', feedback: 'tighten the intro', actorUserId: fx.users.productOwner })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.decision.outcome).toBe('approve_with_notes')
      expect(result.decision.feedback).toBe('tighten the intro')
      expect(result.decision.artifactVersion).toBe('v1')
      expect(result.decision.decidedBy).toBe(fx.users.productOwner)
    }
  })

  test('TC-DEC-004/TC-DEC-005: feedback is required and capped', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [created] = await record([spec('v1')])
    const missing = await decideHandoff({ handoffId: created!.handoffId, outcome: 'request_changes', feedback: '   ', actorUserId: fx.users.productOwner })
    expect(missing).toEqual({ ok: false, reason: 'feedback_required' })
    const long = await decideHandoff({ handoffId: created!.handoffId, outcome: 'request_changes', feedback: 'x'.repeat(4001), actorUserId: fx.users.productOwner })
    expect(long).toEqual({ ok: false, reason: 'feedback_too_long' })
  })

  test('TC-DEC-006: only one decision is recorded; a repeat shows the winner', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [created] = await record([spec('v1')])
    const first = await decideHandoff({ handoffId: created!.handoffId, outcome: 'approve', feedback: null, actorUserId: fx.users.productOwner })
    expect(first.ok).toBe(true)
    const second = await decideHandoff({ handoffId: created!.handoffId, outcome: 'request_changes', feedback: 'no', actorUserId: fx.users.productOwner })
    expect(second.ok).toBe(false)
    if (!second.ok) {
      expect(second.reason).toBe('already_decided')
      expect(second.decision?.outcome).toBe('approve')
    }
  })

  test('TC-DEC-007: deciding a closed hand-off is not actionable', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [created] = await record([spec('v1')])
    await closeHandoffsForRun(fx.runId, 'cancelled')
    const result = await decideHandoff({ handoffId: created!.handoffId, outcome: 'approve', feedback: null, actorUserId: fx.users.productOwner })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('not_actionable')
  })
})

describe('reassignment and re-resolution', () => {
  test('TC-VIS-003/TC-VIS-004: reassigns to an eligible member, refuses an outsider, and audits', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    const [ownership] = await listArtifactOwnership(fx.projectId, fx.intentId)
    const refused = await reassignArtifactOwner({ projectId: fx.projectId, ownershipId: ownership!.ownershipId, newOwnerUserId: fx.users.outsider, actorUserId: fx.users.owner })
    expect(refused).toEqual({ ok: false, reason: 'ineligible_owner' })
    const ok = await reassignArtifactOwner({ projectId: fx.projectId, ownershipId: ownership!.ownershipId, newOwnerUserId: fx.users.leadEngineer, actorUserId: fx.users.owner, reason: 'cover' })
    expect(ok.ok).toBe(true)
    const refreshed = (await listArtifactOwnership(fx.projectId, fx.intentId))[0]!
    expect(refreshed.ownerUserId).toBe(fx.users.leadEngineer)
    const [created] = await record([spec('v1')])
    const events = await getHandoffHistory(created!.handoffId)
    expect(events.some((e) => e.action === 'reassigned')).toBe(true)
  })

  test('TC-SEC-001: an owner who loses access is re-resolved, never left ineligible', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    await getDb()`DELETE FROM team_members WHERE team_id = ${fx.teamId} AND user_id = ${fx.users.productOwner}`
    const changed = await reResolveHandoffsForOwner({ projectId: fx.projectId, userId: fx.users.productOwner })
    expect(changed).toBe(1)
    const ownership = (await listArtifactOwnership(fx.projectId, fx.intentId))[0]!
    expect(ownership.ownerUserId).not.toBe(fx.users.productOwner)
    expect(ownership.ownerUserId).toBe(fx.users.owner)
  })

  test('TC-SEC-001: removing a manually reassigned owner re-resolves their hand-off', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    const [ownership] = await listArtifactOwnership(fx.projectId, fx.intentId)
    const reassigned = await reassignArtifactOwner({
      projectId: fx.projectId, ownershipId: ownership!.ownershipId,
      newOwnerUserId: fx.users.leadEngineer, actorUserId: fx.users.owner,
    })
    expect(reassigned.ok).toBe(true)
    await getDb()`DELETE FROM team_members WHERE team_id = ${fx.teamId} AND user_id = ${fx.users.leadEngineer}`
    // The actual member-removal hook, not the store helper directly.
    await deactivateAssignmentsForMember(fx.teamId, fx.users.leadEngineer, fx.users.owner)
    const after = (await listArtifactOwnership(fx.projectId, fx.intentId))[0]!
    expect(after.ownerUserId).not.toBe(fx.users.leadEngineer)
    expect(after.ownerUserId).toBe(fx.users.productOwner)
  })
})

describe('code-review regressions', () => {
  test('M3: re-recording the same version keeps a reassigned owner', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    const [ownership] = await listArtifactOwnership(fx.projectId, fx.intentId)
    await reassignArtifactOwner({ projectId: fx.projectId, ownershipId: ownership!.ownershipId, newOwnerUserId: fx.users.leadEngineer, actorUserId: fx.users.owner })
    // A re-run of the same stage/version must not revert the reassignment.
    await record([spec('v1')])
    const after = (await listArtifactOwnership(fx.projectId, fx.intentId))[0]!
    expect(after.ownerUserId).toBe(fx.users.leadEngineer)
    const pending = (await listIntentHandoffs(fx.projectId, fx.intentId)).filter((h) => h.state === 'pending')
    expect(pending.every((h) => h.ownerUserId === fx.users.leadEngineer)).toBe(true)
  })

  test('TC-MIG-003: a document with no ownership row is surfaced as repair_needed', async () => {
    await fx.addDocument('plan.md', '# Plan')
    expect((await listRepairNeededArtifacts(fx.projectId)).some((o) => o.artifactPath === 'plan.md')).toBe(false)
    expect(await backfillRepairNeededOwnership(fx.projectId, fx.intentId)).toBeGreaterThanOrEqual(1)
    const row = (await listRepairNeededArtifacts(fx.projectId)).find((o) => o.artifactPath === 'plan.md')
    expect(row?.state).toBe('repair_needed')
    expect(row?.ownerUserId).toBeNull()
    expect(await backfillRepairNeededOwnership(fx.projectId, fx.intentId)).toBe(0)
  })

  test('TC-SEC-002: a project moved to another team re-resolves ineligible hand-offs', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    const newTeam = randomUUID()
    await getDb()`INSERT INTO teams (team_id, org_id, name, slug, created_by) VALUES (${newTeam}, ${fx.orgId}, 'Moved team', ${`moved-${newTeam}`}, ${fx.users.owner})`
    await getDb()`INSERT INTO team_members (team_id, user_id, role) VALUES (${newTeam}, ${fx.users.owner}, 'owner')`
    try {
      await getDb()`UPDATE projects SET team_id = ${newTeam} WHERE project_id = ${fx.projectId}`
      expect(await reResolveHandoffsForProject(fx.projectId)).toBeGreaterThanOrEqual(1)
      const ownership = (await listArtifactOwnership(fx.projectId, fx.intentId))[0]!
      expect(ownership.ownerUserId).not.toBe(fx.users.productOwner)
      expect(ownership.ownerUserId).toBe(fx.users.owner)
    } finally {
      await getDb()`DELETE FROM team_members WHERE team_id = ${newTeam}`
      await getDb()`DELETE FROM teams WHERE team_id = ${newTeam}`
    }
  })
})
