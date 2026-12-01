import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { getDb } from '../src/lib/db'
import { applyGateDecisionToHandoffs, closeGateHandoffsTx, decideHandoff, getCurrentDecision, listIntentHandoffs, recordStageHandoffs, attachGateToStageHandoffs } from '../src/lib/artifact-handoff-store'
import { resolveArtifactOwner, type ArtifactInput } from '../src/lib/artifact-ownership'
import { willOpenStageGate } from '../src/lib/artifact-handoff-notify'
import { QUESTION_PATTERN } from '../src/lib/aidlc'
import { answerPausedRun } from '../src/lib/run-store'
import { createHandoffFixture, type HandoffFixture } from './helpers/handoff-fixture'

let fx: HandoffFixture
beforeEach(async () => { fx = await createHandoffFixture() })
afterEach(async () => { await fx.cleanup() })

const spec = (version: string): ArtifactInput => ({ kind: 'document', path: 'spec.md', version, label: 'Spec' })
const plan = (version: string): ArtifactInput => ({ kind: 'document', path: 'plan.md', version, label: 'Plan' })

async function record(artifacts: ArtifactInput[], stage = 'specify', gateId?: string) {
  return recordStageHandoffs({
    runId: fx.runId, projectId: fx.projectId, stage, stepId: `${stage}-1`, feature: fx.dirId, artifacts, gateId,
    owner: await resolveArtifactOwner(fx.projectId, stage),
  })
}

describe('hand-off ↔ gate projection', () => {
  test('TC-GAT-001: one canonical decision projects onto every hand-off of the stage', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1'), plan('p1')])
    const gateId = await fx.openReviewGate()
    await attachGateToStageHandoffs(fx.runId, 'specify', gateId)

    const approvalDecisionId = randomUUID()
    await getDb()`
      INSERT INTO approval_decisions (decision_id, request_id, gate_id, run_id, link_id, outcome, feedback, summary_shown, decided_by)
      VALUES (${approvalDecisionId}, NULL, ${gateId}, ${fx.runId}, NULL, 'approve', NULL, NULL, ${fx.users.productOwner})`
    await getDb().begin((tx) => applyGateDecisionToHandoffs(tx, gateId, {
      approvalDecisionId, outcome: 'approve', feedback: null, summaryShown: null, decidedBy: fx.users.productOwner,
    }))

    const handoffs = await listIntentHandoffs(fx.projectId, fx.intentId)
    expect(handoffs).toHaveLength(2)
    for (const handoff of handoffs) {
      expect(handoff.state).toBe('decided')
      const decision = await getCurrentDecision(handoff.handoffId)
      expect(decision?.approvalDecisionId).toBe(approvalDecisionId)
    }
  })

  test('TC-HOF-004/FR-016: a gate decision does not revive a superseded hand-off', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const gateId = await fx.openReviewGate()
    const [v1] = await record([spec('v1')], 'specify', gateId)
    await record([spec('v2')], 'specify', gateId)
    expect((await listIntentHandoffs(fx.projectId, fx.intentId)).find((h) => h.handoffId === v1!.handoffId)!.state).toBe('superseded')

    const approvalDecisionId = randomUUID()
    await getDb()`
      INSERT INTO approval_decisions (decision_id, request_id, gate_id, run_id, link_id, outcome, feedback, summary_shown, decided_by)
      VALUES (${approvalDecisionId}, NULL, ${gateId}, ${fx.runId}, NULL, 'approve', NULL, NULL, ${fx.users.productOwner})`
    await getDb().begin((tx) => applyGateDecisionToHandoffs(tx, gateId, {
      approvalDecisionId, outcome: 'approve', feedback: null, summaryShown: null, decidedBy: fx.users.productOwner,
    }))

    const old = (await listIntentHandoffs(fx.projectId, fx.intentId)).find((h) => h.handoffId === v1!.handoffId)!
    expect(old.state).toBe('superseded')
    expect(await getCurrentDecision(v1!.handoffId)).toBeUndefined()
  })

  test('TC-GAT-002: the hand-off route refuses a gated hand-off (use_gate)', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    const [created] = await record([spec('v1')])
    const gateId = await fx.openReviewGate()
    await attachGateToStageHandoffs(fx.runId, 'specify', gateId)
    const result = await decideHandoff({ handoffId: created!.handoffId, outcome: 'approve', feedback: null, actorUserId: fx.users.productOwner })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('use_gate')
  })

  test('TC-GAT-003: a gate resolved by another path closes its open hand-offs', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await record([spec('v1')])
    const gateId = await fx.openReviewGate()
    await attachGateToStageHandoffs(fx.runId, 'specify', gateId)
    await getDb().begin((tx) => closeGateHandoffsTx(tx, gateId, 'resolved elsewhere'))
    const handoffs = await listIntentHandoffs(fx.projectId, fx.intentId)
    expect(handoffs.every((h) => h.state === 'closed')).toBe(true)
  })

  test('TC-GAT-001: answerPausedRun projects its decision onto the stage hand-offs in one transaction', async () => {
    await fx.assign('product-owner', [fx.users.productOwner])
    await getDb()`UPDATE pipeline_runs SET status = 'paused', pause_kind = 'review', current_stage = 'specify' WHERE run_id = ${fx.runId}`
    await record([spec('v1')])
    const gateId = await fx.openReviewGate()
    await attachGateToStageHandoffs(fx.runId, 'specify', gateId)
    const result = await answerPausedRun({
      runId: fx.runId, projectId: fx.projectId, answer: 'approved',
      decision: { requestId: null, linkId: null, gateId, outcome: 'approve', feedback: null, summaryShown: null, decidedBy: fx.users.productOwner, via: 'link' },
    })
    expect(result.ok).toBe(true)
    const [handoff] = await listIntentHandoffs(fx.projectId, fx.intentId)
    expect(handoff!.state).toBe('decided')
    const decision = await getCurrentDecision(handoff!.handoffId)
    expect(decision).not.toBeNull()
    expect(decision!.approvalDecisionId).not.toBeNull()
  })

  test('TC-GAT-004: the engine pause pattern matches a stage-ending question', () => {
    expect(QUESTION_PATTERN.test('## Question 1: which database?')).toBe(true)
    expect(QUESTION_PATTERN.test('Your choice: A or B')).toBe(true)
    expect(QUESTION_PATTERN.test('The spec is complete.')).toBe(false)
  })

  test('TC-GAT-005: a stage is notified independently only when no gate will open', () => {
    // Ungated, non-autonomous: no gate → the worker sends its own notification.
    expect(willOpenStageGate({ willPauseForQuestion: false, autonomousMode: false, humanGate: false })).toBe(false)
    // Autonomous and no question: still no gate.
    expect(willOpenStageGate({ willPauseForQuestion: false, autonomousMode: true, humanGate: false })).toBe(false)
    // A question pauses even in autonomous mode → the approval delivery is the notification.
    expect(willOpenStageGate({ willPauseForQuestion: true, autonomousMode: true, humanGate: false })).toBe(true)
    // A configured human gate pauses in non-autonomous mode → the approval delivery is the notification.
    expect(willOpenStageGate({ willPauseForQuestion: false, autonomousMode: false, humanGate: true })).toBe(true)
  })
})
