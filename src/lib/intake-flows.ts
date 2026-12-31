/**
 * Intake flows: routing rules that start the work themselves.
 *
 * A ticket from any source (GitHub, Jira, Linear, Slack, Datadog) that matched
 * an enabled `autoStart` rule becomes project work without a click. It goes
 * through the same conversion as the button, so it starts at `specify`, whose
 * gate still needs a person before anything is built.
 *
 * A project takes one ticket at a time: while it is busy, tickets wait here in
 * priority order. Each rule has a daily limit, so a long backlog or a flood of
 * tickets cannot start unlimited runs.
 */

import { getDb } from './db'
import { log } from './logger'
import { pushIntakeSourceUpdate } from './intake-connectors'
import { convertIntakeItem, markSourceUpdate, type IntakeItem } from './intake-store'
import type { WorkKind } from './intake-types'

const flowLog = log.child({ mod: 'intake-flows' })
/** Held while work is started, by flows and by inbox automation. */
export const FLOW_LOCK = 7_012_001

interface WaitingItem {
  intakeId: string
  orgId: string
  ruleId: string
  projectId: string
  workKind: WorkKind | 'auto'
  raw: IntakeItem['raw']
}

/** A ticket typed or labelled as a bug is a bugfix; anything else is a feature. */
export function workKindOf(raw: unknown): WorkKind {
  const { labels, type } = (raw ?? {}) as { labels?: unknown; type?: unknown }
  const words = [type, ...(Array.isArray(labels) ? labels : [])].filter((word): word is string => typeof word === 'string')
  return words.some((word) => /\b(bug|bugfix|defect|fix|regression)\b/i.test(word)) ? 'bugfix' : 'feature'
}

/** Start waiting tickets, at most one per project. Never throws for one ticket; returns the ids it started. */
export async function runIntakeFlows(): Promise<string[]> {
  return getDb().begin(async (tx) => {
    // One runner at a time, or two servers could both pass the daily limit.
    const [lock] = await tx<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(${FLOW_LOCK}) AS ok`
    if (!lock?.ok) return []
    // The best waiting ticket of each project. One that was started before and
    // then restored is left for a person.
    const waiting = await tx<WaitingItem[]>`
      SELECT DISTINCT ON (r.target_project_id)
             i.intake_id AS "intakeId", i.org_id AS "orgId", r.rule_id AS "ruleId",
             r.target_project_id AS "projectId", r.work_kind AS "workKind", i.raw_json AS raw
        FROM intake_items i
        JOIN intake_routing_rules r ON r.rule_id = i.matched_rule_id AND r.org_id = i.org_id
       WHERE i.state = 'new' AND NOT i.rule_overridden
         AND r.enabled AND r.auto_start AND r.target_project_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM intake_work_links w WHERE w.intake_id = i.intake_id)
         AND r.daily_limit > (
           SELECT count(*) FROM intake_transitions t JOIN intake_items s ON s.intake_id = t.intake_id
            WHERE s.matched_rule_id = r.rule_id AND t.action = 'converted' AND t.actor_surface = 'system'
              AND t.created_at > now() - interval '24 hours')
       ORDER BY r.target_project_id,
                CASE COALESCE(i.suggested_priority, i.priority) WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                i.first_seen_at
    `
    const started: string[] = []
    for (const ticket of waiting) {
      const error = await startTicket({ ...ticket, workKind: ticket.workKind === 'auto' ? workKindOf(ticket.raw) : ticket.workKind })
      if (error === undefined) started.push(ticket.intakeId)
      await tx`UPDATE intake_routing_rules SET last_error = ${error ?? null} WHERE rule_id = ${ticket.ruleId} AND last_error IS DISTINCT FROM ${error ?? null}`
    }
    return started
  }) as Promise<string[]>
}

/** Convert one ticket. Returns why it could not start, null when it only has to wait, undefined when it started. */
export async function startTicket(ticket: { orgId: string; intakeId: string; projectId: string; workKind: WorkKind }): Promise<string | null | undefined> {
  const { workKind } = ticket
  try {
    const result = await convertIntakeItem({ orgId: ticket.orgId, intakeId: ticket.intakeId, projectId: ticket.projectId, workKind, actorSurface: 'system' })
    if ('error' in result) return result.status === 409 ? null : result.error
    flowLog.info('started a ticket', { intakeId: ticket.intakeId, projectId: ticket.projectId, workKind })
    // Best effort, as for a manual conversion: a failure never undoes the work.
    const pushed = await pushIntakeSourceUpdate({ intakeId: ticket.intakeId, workKind }, result.item)
      .catch((error: unknown) => ({ state: 'failed' as const, error: error instanceof Error ? error.message : String(error) }))
    await markSourceUpdate({ intakeId: ticket.intakeId, state: pushed.state, error: pushed.error ?? null })
    return undefined
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    flowLog.warn('could not start a ticket', { intakeId: ticket.intakeId, error: message })
    return message.slice(0, 300)
  }
}
