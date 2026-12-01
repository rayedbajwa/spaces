/**
 * Delivery of artifact hand-off notifications and decision confirmations
 * (015-artifact-owner-handoff).
 *
 * One delivery per hand-off over exactly one channel, reusing the existing
 * Slack DM → organization email → platform fallback selection. Every attempt is
 * recorded in `artifact_handoff_deliveries`. Nothing here throws, blocks or
 * fails a run: an undeliverable hand-off stays actionable in the app.
 *
 * Gated stages are notified by the existing owner approval delivery instead
 * (see `worker.ts`), so this module only sees ungated hand-offs.
 */

import { getDb } from './db'
import { emailConfigured, emailSender, sendEmail } from './email'
import { loadGuardPolicy } from './guardrails-policy'
import { maskOutputDeep } from './guardrails'
import { log } from './logger'
import { orgIdForProject } from './orgs'
import { postDirectMessage, slackText } from './slack'
import type { ArtifactHandoffRow, HandoffOutcome } from './artifact-handoff-store'

const notifyLog = log.child({ mod: 'artifact-handoff-notify' })

export interface HandoffNotifyTarget {
  project: { projectId: string; name: string; code: string | null; slug: string }
  origin?: string
  summary?: string | null
}

export interface HandoffNotificationResult {
  handoffId: string
  channel: 'slack' | 'email' | null
  outcome: 'delivered' | 'undeliverable'
}

/**
 * Whether a stage will open a gate, in which case its approval delivery is the
 * single hand-off notification and the worker must not also send one
 * (FR-005/FR-017). Exported so the worker's gate-aware condition is unit-tested
 * (TC-GAT-005).
 */
export function willOpenStageGate(input: { willPauseForQuestion?: boolean; autonomousMode?: boolean; humanGate?: boolean }): boolean {
  return Boolean(input.willPauseForQuestion) || (!input.autonomousMode && Boolean(input.humanGate))
}

/** Absolute in-app link that opens the intent viewer focused on a hand-off. */
export function handoffLinkUrl(input: { namespace: string; intentId: string | null; handoffId: string; origin?: string }): string {
  const base = (input.origin ?? process.env.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
  const intentPath = input.intentId ? `/spaces/${encodeURIComponent(input.namespace)}/intents/${encodeURIComponent(input.intentId)}` : `/spaces/${encodeURIComponent(input.namespace)}`
  return `${base}${intentPath}?handoff=${encodeURIComponent(input.handoffId)}`
}

async function recordDelivery(input: {
  handoffId: string
  channel: 'slack' | 'email'
  outcome: 'delivered' | 'failed' | 'skipped'
  failure?: string | null
  recipientUserId: string | null
}): Promise<void> {
  await getDb()`
    INSERT INTO artifact_handoff_deliveries (delivery_id, handoff_id, channel, outcome, failure, recipient_user_id, attempted_at)
    VALUES (gen_random_uuid(), ${input.handoffId}, ${input.channel}, ${input.outcome}, ${input.failure ?? null}, ${input.recipientUserId}, now())
  `.catch(() => undefined as never)
}

/** A hand-off plus the intent directory it belongs to, resolved for the action link. */
async function contextFor(handoff: ArtifactHandoffRow): Promise<{ intentDirId: string | null; orgId: string; email: string | null; roleKey: string | null }> {
  const db = getDb()
  const [ownership] = await db<Array<{ dirId: string | null }>>`
    SELECT i.dir_id AS "dirId" FROM artifact_ownership o JOIN intents i ON i.intent_id = o.intent_id
     WHERE o.ownership_id = ${handoff.ownershipId}`
  const orgId = await orgIdForProject(handoff.projectId)
  const [user] = handoff.ownerUserId
    ? await db<Array<{ email: string }>>`SELECT email FROM users WHERE user_id = ${handoff.ownerUserId}`
    : []
  return { intentDirId: ownership?.dirId ?? null, orgId, email: user?.email ?? null, roleKey: handoff.responsibilityKey }
}

/**
 * Deliver each hand-off over one channel. The caller passes only ungated
 * hand-offs (a gated stage uses the approval delivery). Never throws.
 */
export async function deliverArtifactHandoffs(handoffs: ArtifactHandoffRow[], target: HandoffNotifyTarget): Promise<HandoffNotificationResult[]> {
  const results: HandoffNotificationResult[] = []
  for (const handoff of handoffs) {
    try {
      results.push(await deliverOne(handoff, target))
    } catch (error) {
      notifyLog.warn('hand-off delivery threw; leaving it actionable', { handoffId: handoff.handoffId, error: error instanceof Error ? error.message : String(error) })
      results.push({ handoffId: handoff.handoffId, channel: null, outcome: 'undeliverable' })
    }
  }
  return results
}

async function deliverOne(handoff: ArtifactHandoffRow, target: HandoffNotifyTarget): Promise<HandoffNotificationResult> {
  const context = await contextFor(handoff)
  if (!handoff.ownerUserId || !context.email) {
    notifyLog.warn('hand-off has no reachable owner; left actionable', { handoffId: handoff.handoffId })
    return { handoffId: handoff.handoffId, channel: null, outcome: 'undeliverable' }
  }
  // One delivery per hand-off per recipient: a re-run or resume must not send a
  // second message, but a reassignment must reach the new owner (FR-005, T042).
  const [prior] = await getDb()<Array<{ channel: 'slack' | 'email' }>>`
    SELECT channel FROM artifact_handoff_deliveries
     WHERE handoff_id = ${handoff.handoffId} AND recipient_user_id = ${handoff.ownerUserId} AND outcome = 'delivered'
     ORDER BY attempted_at DESC LIMIT 1`
  if (prior) {
    notifyLog.info('hand-off already delivered to this recipient; skipping a duplicate', { handoffId: handoff.handoffId, channel: prior.channel })
    return { handoffId: handoff.handoffId, channel: prior.channel, outcome: 'delivered' }
  }
  const policy = await loadGuardPolicy(context.orgId).catch(() => undefined)
  // The project page is addressed by its readable code (`/spaces/<code>`), so
  // the action link must use the code, falling back to the slug (FR-005).
  const link = handoffLinkUrl({ namespace: target.project.code ?? target.project.slug, intentId: context.intentDirId, handoffId: handoff.handoffId, origin: target.origin })
  const label = `${target.project.code ? `${target.project.code} · ` : ''}${target.project.name}`
  const role = handoff.fallback ? `${handoff.responsibilityKey ?? 'Owner'} (Owner fallback)` : (handoff.responsibilityKey ?? 'Owner')
  const summary = target.summary ?? handoff.summary
  const text = [
    `Hand-off for ${label}`,
    ``,
    `Stage: ${handoff.stage}`,
    `Artifact: ${handoff.artifactLabel ?? handoff.artifactPath} (${handoff.artifactPath})`,
    `Accountable role: ${role}`,
    summary ? `\n${summary}` : '',
    ``,
    `Review it here: ${link}`,
  ].filter(Boolean).join('\n')
  const masked = policy ? maskOutputDeep(text, policy) : text

  const slack = await postDirectMessage({ orgId: context.orgId, email: context.email, text: `Hand-off: ${label} · ${handoff.stage}`, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: slackText(masked) } }] })
  if (slack.ok) {
    await recordDelivery({ handoffId: handoff.handoffId, channel: 'slack', outcome: 'delivered', recipientUserId: handoff.ownerUserId })
    await writeNotifiedEvent(handoff)
    notifyLog.info('hand-off delivered by Slack DM', { handoffId: handoff.handoffId, stage: handoff.stage })
    return { handoffId: handoff.handoffId, channel: 'slack', outcome: 'delivered' }
  }
  if (slack.reason === 'slack_error') await recordDelivery({ handoffId: handoff.handoffId, channel: 'slack', outcome: 'failed', failure: slack.message, recipientUserId: handoff.ownerUserId })
  else await recordDelivery({ handoffId: handoff.handoffId, channel: 'slack', outcome: 'skipped', failure: slack.reason, recipientUserId: handoff.ownerUserId })

  if (await emailConfigured(context.orgId)) {
    const { from } = await emailSender(context.orgId)
    const sent = await sendEmail({ orgId: context.orgId, to: context.email, subject: `Hand-off: ${target.project.name} · ${handoff.stage}`, text: masked, html: `<p>${slackText(masked).replace(/\n/g, '<br>')}</p>` })
    if (sent.ok) {
      await recordDelivery({ handoffId: handoff.handoffId, channel: 'email', outcome: 'delivered', recipientUserId: handoff.ownerUserId })
      await writeNotifiedEvent(handoff)
      notifyLog.info('hand-off delivered by email', { handoffId: handoff.handoffId, from, stage: handoff.stage })
      return { handoffId: handoff.handoffId, channel: 'email', outcome: 'delivered' }
    }
    await recordDelivery({ handoffId: handoff.handoffId, channel: 'email', outcome: 'failed', failure: sent.message ?? sent.reason, recipientUserId: handoff.ownerUserId })
  } else {
    await recordDelivery({ handoffId: handoff.handoffId, channel: 'email', outcome: 'skipped', failure: 'not_configured', recipientUserId: handoff.ownerUserId })
  }
  notifyLog.warn('hand-off undeliverable; left actionable in the app', { handoffId: handoff.handoffId, stage: handoff.stage })
  return { handoffId: handoff.handoffId, channel: null, outcome: 'undeliverable' }
}

async function writeNotifiedEvent(handoff: ArtifactHandoffRow): Promise<void> {
  await getDb()`
    INSERT INTO artifact_handoff_events (event_id, project_id, ownership_id, handoff_id, actor_label, action, before_json, after_json)
    VALUES (gen_random_uuid(), ${handoff.projectId}, ${handoff.ownershipId}, ${handoff.handoffId}, 'system', 'notified', '{}'::jsonb, '{}'::jsonb)
  `.catch(() => undefined as never)
}

/** Re-deliver pending hand-offs for one ownership row (after a reassignment). */
export async function renotifyOwnership(projectId: string, ownershipId: string): Promise<void> {
  const db = getDb()
  const [project] = await db<Array<{ name: string; code: string | null; slug: string }>>`
    SELECT name, code, slug FROM projects WHERE project_id = ${projectId}`
  if (!project) return
  const handoffs = await db<ArtifactHandoffRow[]>`
    SELECT h.handoff_id AS "handoffId", h.ownership_id AS "ownershipId", h.project_id AS "projectId",
           h.run_id AS "runId", h.step_id AS "stepId", h.stage, h.artifact_kind AS "artifactKind",
           h.artifact_path AS "artifactPath", h.artifact_version AS "artifactVersion", h.artifact_label AS "artifactLabel",
           h.producer_role AS "producerRole", h.receiver_role AS "receiverRole", h.owner_user_id AS "ownerUserId",
           h.responsibility_key AS "responsibilityKey", h.fallback, h.gate_id AS "gateId", h.summary, h.state,
           h.created_at AS "createdAt", h.decided_at AS "decidedAt"
      FROM artifact_handoffs h WHERE h.ownership_id = ${ownershipId} AND h.state = 'pending'`
  await deliverArtifactHandoffs(handoffs, { project: { ...project, projectId }, origin: process.env.PUBLIC_URL })
}

/**
 * Confirm a recorded decision to its owner over the same channel when possible.
 * Best effort: a failure here never affects the run, which has already resumed.
 */
export async function notifyHandoffDecision(input: {
  handoff: ArtifactHandoffRow
  project: { name: string; code: string | null; slug: string }
  outcome: HandoffOutcome
  feedback?: string | null
  decidedByName?: string | null
  origin?: string
}): Promise<void> {
  try {
    const context = await contextFor(input.handoff)
    if (!context.email) return
    const policy = await loadGuardPolicy(context.orgId).catch(() => undefined)
    const label = `${input.project.code ? `${input.project.code} · ` : ''}${input.project.name}`
    const decision = input.outcome === 'approve' ? 'Approved' : input.outcome === 'approve_with_notes' ? 'Approved with notes' : 'Changes requested'
    const verbatim = input.feedback?.trim() ?? ''
    const text = [
      `Decision recorded: ${decision} — ${label} · ${input.handoff.stage}`,
      `Artifact: ${input.handoff.artifactLabel ?? input.handoff.artifactPath}`,
      input.decidedByName ? `Decided by: ${input.decidedByName}` : '',
      verbatim ? `\n${verbatim}` : '',
    ].filter(Boolean).join('\n')
    const masked = policy ? maskOutputDeep(text, policy) : text
    const slack = await postDirectMessage({ orgId: context.orgId, email: context.email, text: `Decision recorded: ${label} · ${input.handoff.stage}`, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: slackText(masked) } }] })
    if (slack.ok) return
    if (!(await emailConfigured(context.orgId))) return
    await sendEmail({ orgId: context.orgId, to: context.email, subject: `Decision recorded: ${input.project.name} · ${input.handoff.stage}`, text: masked }).catch(() => undefined)
  } catch (error) {
    notifyLog.warn('decision confirmation failed', { handoffId: input.handoff.handoffId, error: error instanceof Error ? error.message : String(error) })
  }
}
