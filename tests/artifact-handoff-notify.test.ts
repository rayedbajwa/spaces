import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { getDb } from '../src/lib/db'
import { upsertAppIntegration, disconnectAppIntegration } from '../src/lib/app-integrations'
import { deliverArtifactHandoffs, notifyHandoffDecision, renotifyOwnership, type HandoffNotifyTarget } from '../src/lib/artifact-handoff-notify'
import { getHandoff, listArtifactHandoffsForRun, listArtifactOwnership, recordStageHandoffs, reResolveHandoffsForOwner } from '../src/lib/artifact-handoff-store'
import { resolveArtifactOwner, type ArtifactInput } from '../src/lib/artifact-ownership'
import { saveGuardPolicy } from '../src/lib/guardrails-policy'
import { deliverApprovalRequestsForGate } from '../src/lib/approval-notify'
import { openGate } from '../src/lib/run-store'
import { createHandoffFixture } from './helpers/handoff-fixture'

/**
 * Hand-off delivery (FR-005/FR-006, SC-003; test-plan TC-NOT-001…006). Slack
 * and Resend are stubbed at the fetch boundary; no live credential is used.
 * The test asserts channel precedence, one delivery per hand-off, the
 * undeliverable fallback, guardrail masking and that nothing ever throws.
 */

const fixture = await createHandoffFixture()
await fixture.assign('product-owner', [fixture.users.productOwner])
await fixture.addDocument('spec.md', '# Spec')

const spec: ArtifactInput = { kind: 'document', path: 'spec.md', version: 'v1', label: 'Spec' }
const records = await recordStageHandoffs({
  runId: fixture.runId, projectId: fixture.projectId, stage: 'specify', stepId: 's', feature: fixture.dirId,
  artifacts: [spec], owner: await resolveArtifactOwner(fixture.projectId, 'specify'),
  summary: 'Please review. Contact secret-owner@acme-corp.com for context.',
})

const target: HandoffNotifyTarget = {
  project: { projectId: fixture.projectId, name: 'Hand-off Project', code: fixture.projectCode, slug: fixture.projectSlug },
  summary: 'Please review. Contact secret-owner@acme-corp.com for context.',
  origin: 'https://spaces.example.com',
}

const realFetch = globalThis.fetch
const calls: Array<{ url: string; body: string }> = []
let throwOnSlack = false

function slackResponse(method: string): unknown {
  if (method === 'users.lookupByEmail') {
    return fixture.users.productOwner ? { ok: true, user: { id: 'U1' } } : { ok: false, error: 'users_not_found' }
  }
  if (method === 'conversations.open') return { ok: true, channel: { id: 'D1' } }
  return { ok: true, ts: '1.2' }
}

beforeEach(async () => {
  calls.length = 0
  throwOnSlack = false
  await getDb()`DELETE FROM artifact_handoff_deliveries WHERE handoff_id = ${records[0]!.handoffId}`
  await disconnectAppIntegration(fixture.orgId, 'slack').catch(() => undefined)
  await disconnectAppIntegration(fixture.orgId, 'email').catch(() => undefined)
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body ? String(init.body) : ''
    if (url.startsWith('https://slack.com/api/')) {
      calls.push({ url, body })
      if (throwOnSlack) throw new Error('network down')
      const method = url.split('/').pop()!
      return new Response(JSON.stringify(slackResponse(method)), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url.startsWith('https://api.resend.com/')) {
      calls.push({ url, body })
      return new Response(JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    calls.push({ url, body })
    return realFetch(input as never, init)
  }) as typeof fetch
})

afterEach(() => { globalThis.fetch = realFetch })
afterAll(async () => { await fixture.cleanup() })

async function pendingHandoffs() {
  const rows = await listArtifactHandoffsForRun(fixture.runId)
  return rows.filter((h) => h.state === 'pending')
}

async function deliveryRows() {
  return await getDb()<Array<{ channel: string; outcome: string; failure: string | null }>>`
    SELECT channel, outcome, failure FROM artifact_handoff_deliveries WHERE handoff_id = ${records[0]!.handoffId} ORDER BY attempted_at`
}

describe('channel precedence', () => {
  test('TC-NOT-001: a Slack DM is preferred when connected and the recipient matches', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    const results = await deliverArtifactHandoffs(await pendingHandoffs(), target)
    expect(results[0]).toMatchObject({ channel: 'slack', outcome: 'delivered' })
    expect(calls.some((c) => c.url.endsWith('chat.postMessage'))).toBe(true)
    const rows = await deliveryRows()
    expect(rows).toEqual([{ channel: 'slack', outcome: 'delivered', failure: null }])
  })

  test('TC-NOT-001: a second call does not deliver again (one delivery per hand-off)', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    await deliverArtifactHandoffs(await pendingHandoffs(), target)
    const before = calls.length
    await deliverArtifactHandoffs(await pendingHandoffs(), target)
    expect(calls.length).toBe(before)
    expect((await deliveryRows()).filter((r) => r.outcome === 'delivered')).toHaveLength(1)
  })

  test('TC-NOT-002: email is the fallback when Slack is not connected', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'email', status: 'connected', displayName: 'Email', credentials: { api_key: 're_test' }, config: { fromAddress: 'handoff@spacesos.dev', fromName: 'Spaces' } })
    const results = await deliverArtifactHandoffs(await pendingHandoffs(), target)
    expect(results[0]).toMatchObject({ channel: 'email', outcome: 'delivered' })
    expect(calls.some((c) => c.url.startsWith('https://api.resend.com/'))).toBe(true)
    expect((await deliveryRows()).some((r) => r.channel === 'email' && r.outcome === 'delivered')).toBe(true)
  })

  test('TC-NOT-003: with no channel the hand-off is undeliverable and stays actionable', async () => {
    const results = await deliverArtifactHandoffs(await pendingHandoffs(), target)
    expect(results[0]).toMatchObject({ channel: null, outcome: 'undeliverable' })
    expect((await getHandoff(records[0]!.handoffId))?.state).toBe('pending')
  })

  test('TC-NOT-004: a delivery exception never throws into the caller', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    throwOnSlack = true
    const results = await deliverArtifactHandoffs(await pendingHandoffs(), target)
    expect(results[0]!.outcome).toBe('undeliverable')
    expect((await getHandoff(records[0]!.handoffId))?.state).toBe('pending')
  })
})

describe('guardrail masking', () => {
  test('TC-NOT-006: outbound content is masked before it leaves the app', async () => {
    await saveGuardPolicy(fixture.orgId, { mode: 'mask', allow: [] })
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    await deliverArtifactHandoffs(await pendingHandoffs(), target)
    const posted = calls.filter((c) => c.url.endsWith('chat.postMessage')).map((c) => c.body).join('\n')
    expect(posted).not.toContain('secret-owner@acme-corp.com')
    expect(posted).toContain('[email]')
  })
})

describe('reassignment and the action link', () => {
  test('FR-005/T042: a reassigned owner is notified even after the previous owner was delivered', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    await deliverArtifactHandoffs(await pendingHandoffs(), target)
    expect((await deliveryRows()).filter((r) => r.outcome === 'delivered')).toHaveLength(1)
    const [ownership] = await listArtifactOwnership(fixture.projectId, fixture.intentId)
    // Simulate the reassignment's re-point (reassignArtifactOwner also fires a renotify).
    await getDb()`UPDATE artifact_ownership SET owner_user_id = ${fixture.users.leadEngineer} WHERE ownership_id = ${ownership!.ownershipId}`
    await getDb()`UPDATE artifact_handoffs SET owner_user_id = ${fixture.users.leadEngineer} WHERE ownership_id = ${ownership!.ownershipId} AND state = 'pending'`
    await renotifyOwnership(fixture.projectId, ownership!.ownershipId)
    const delivered = (await deliveryRows()).filter((r) => r.outcome === 'delivered')
    expect(delivered).toHaveLength(2)
    const rows = await getDb()<Array<{ recipientUserId: string | null }>>`
      SELECT recipient_user_id AS "recipientUserId" FROM artifact_handoff_deliveries WHERE handoff_id = ${records[0]!.handoffId} AND outcome = 'delivered'`
    expect(rows.map((r) => r.recipientUserId)).toContain(fixture.users.leadEngineer)
  })

  test('FR-005: the action link uses the project code, not the slug', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    await deliverArtifactHandoffs(await pendingHandoffs(), target)
    const posted = calls.filter((c) => c.url.endsWith('chat.postMessage')).map((c) => c.body).join('\n')
    expect(fixture.projectCode).toBeTruthy()
    expect(posted).toContain(`/spaces/${encodeURIComponent(fixture.projectCode!)}/intents/`)
    expect(posted).not.toContain(`/spaces/${encodeURIComponent(fixture.projectSlug)}/intents/`)
  })
})

describe('decision confirmation', () => {
  test('the recorded outcome is confirmed over Slack, and skipped without a channel', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    const [handoff] = await pendingHandoffs()
    await notifyHandoffDecision({ handoff: handoff!, project: { name: 'Hand-off Project', code: fixture.projectCode, slug: fixture.projectSlug }, outcome: 'approve_with_notes', feedback: 'looks good', decidedByName: 'Product Owner' })
    expect(calls.some((c) => c.url.endsWith('chat.postMessage'))).toBe(true)
    await disconnectAppIntegration(fixture.orgId, 'slack').catch(() => undefined)
    calls.length = 0
    await notifyHandoffDecision({ handoff: handoff!, project: { name: 'Hand-off Project', code: fixture.projectCode, slug: fixture.projectSlug }, outcome: 'request_changes', feedback: 'please redo' })
    expect(calls.length).toBe(0)
  })
})

describe('gated notification (FR-017)', () => {
  test('TC-NOT-005: the approval delivery carries the stage artifacts and one action link', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    const gateId = await openGate({ runId: fixture.runId, stepIndex: 0, kind: 'review', prompt: 'review' })
    await recordStageHandoffs({
      runId: fixture.runId, projectId: fixture.projectId, stage: 'review', stepId: 'r-gate', feature: fixture.dirId,
      artifacts: [{ kind: 'document', path: 'code-review.md', version: 'gate-v1', label: 'Code review' }], gateId,
      owner: await resolveArtifactOwner(fixture.projectId, 'review'),
    })
    await getDb()`UPDATE pipeline_runs SET status = 'paused', pause_kind = 'review', current_stage = 'review' WHERE run_id = ${fixture.runId}`
    await deliverApprovalRequestsForGate(fixture.runId, fixture.projectId, 'review', 'review', 'Review the artifact.')
    const posted = calls.filter((c) => c.url.endsWith('chat.postMessage')).map((c) => c.body).join('\n')
    expect(posted).toContain('Code review')
    expect(posted).toContain('/approvals/')
  })
})

describe('re-resolution notification (FR-005/FR-014)', () => {
  test('the replacement owner is notified after an ineligible owner is re-resolved', async () => {
    await upsertAppIntegration({ orgId: fixture.orgId, kind: 'slack', status: 'connected', displayName: 'Slack', credentials: { access_token: 'xoxb-test' } })
    // Earlier tests intentionally move this artifact to another owner; put it
    // back so this test starts from the product owner.
    await getDb()`UPDATE artifact_ownership SET owner_user_id = ${fixture.users.productOwner} WHERE project_id = ${fixture.projectId} AND artifact_path = 'spec.md'`
    await getDb()`UPDATE artifact_handoffs SET owner_user_id = ${fixture.users.productOwner} WHERE handoff_id = ${records[0]!.handoffId}`
    const specHandoff = (await getHandoff(records[0]!.handoffId))!
    await deliverArtifactHandoffs([specHandoff], target)
    const before = calls.length

    await getDb()`DELETE FROM team_members WHERE team_id = ${fixture.teamId} AND user_id = ${fixture.users.productOwner}`
    const changed = await reResolveHandoffsForOwner({ projectId: fixture.projectId, userId: fixture.users.productOwner })
    expect(changed).toBeGreaterThanOrEqual(1)

    const ownership = (await listArtifactOwnership(fixture.projectId, fixture.intentId)).find((o) => o.artifactPath === 'spec.md')!
    expect(ownership.ownerUserId).toBe(fixture.users.owner)
    expect(calls.length).toBeGreaterThan(before)
    const recipients = await getDb()<Array<{ recipientUserId: string | null }>>`
      SELECT recipient_user_id AS "recipientUserId" FROM artifact_handoff_deliveries
       WHERE handoff_id = ${records[0]!.handoffId} AND outcome = 'delivered'`
    expect(recipients.map((r) => r.recipientUserId)).toContain(fixture.users.owner)
  })
})
