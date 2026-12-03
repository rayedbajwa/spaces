/**
 * Artifact ownership and hand-off persistence (015-artifact-owner-handoff).
 *
 * Five additive tables back the feature: `artifact_ownership` (the current
 * owner of one artifact), `artifact_handoffs` (one transfer of one artifact
 * version), `artifact_handoff_decisions` (the owner's immutable action),
 * `artifact_handoff_deliveries` (notification attempts) and
 * `artifact_handoff_events` (the audit log).
 *
 * Everything here is tenant-scoped through the project, best-effort, and
 * additive. Nothing throws into a run: callers wrap or the functions themselves
 * record the failure. Ownership never grants access — eligibility is always
 * checked against `team_members`.
 */

import { randomUUID } from 'node:crypto'
import type { TransactionSql } from 'postgres'
import { getDb } from './db'
import { orgIdForProject } from './orgs'
import {
  artifactLabelFor,
  artifactStageFor,
  changeSetRefs,
  personasForStage,
  resolveArtifactOwner,
  type ArtifactInput,
  type ArtifactKind,
  type RepoTarget,
  type ResolvedArtifactOwner,
} from './artifact-ownership'
import type { PipelineTemplate } from './pipeline-template'

export type OwnershipState = 'owned' | 'repair_needed'
export type HandoffState = 'pending' | 'decided' | 'superseded' | 'closed'
export type HandoffOutcome = 'approve' | 'approve_with_notes' | 'request_changes'
export type HandoffChannel = 'slack' | 'email'
export type HandoffDeliveryOutcome = 'delivered' | 'failed' | 'skipped'

export type HandoffAction =
  | 'resolved'
  | 'owner-fallback'
  | 'repair-needed'
  | 'reassigned'
  | 're-resolved'
  | 'handoff-created'
  | 'notified'
  | 'decided'
  | 'superseded'
  | 'closed'
  | 'owner-fallback-attributed'

export interface ArtifactOwnershipRow {
  ownershipId: string
  projectId: string
  orgId: string
  intentId: string | null
  artifactKind: ArtifactKind
  artifactPath: string
  artifactVersion: string
  artifactLabel: string | null
  ownerUserId: string | null
  ownerName?: string | null
  responsibilityId: string | null
  responsibilityKey: string | null
  responsibilityName?: string | null
  source: 'explicit' | 'owner-fallback' | null
  state: OwnershipState
  resolvedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ArtifactHandoffRow {
  handoffId: string
  ownershipId: string
  projectId: string
  runId: string | null
  stepId: string | null
  stage: string
  artifactKind: ArtifactKind
  artifactPath: string
  artifactVersion: string
  artifactLabel: string | null
  producerRole: string | null
  receiverRole: string | null
  ownerUserId: string | null
  ownerName?: string | null
  responsibilityKey: string | null
  fallback: boolean
  gateId: string | null
  summary: string | null
  state: HandoffState
  createdAt: string
  decidedAt: string | null
}

export interface ArtifactHandoffDecisionRow {
  decisionId: string
  handoffId: string
  approvalDecisionId: string | null
  outcome: HandoffOutcome
  feedback: string | null
  summaryShown: string | null
  artifactVersion: string
  decidedBy: string
  decidedByName?: string | null
  decidedAt: string
  supersededBy: string | null
}

export interface ArtifactHandoffDeliveryRow {
  deliveryId: string
  handoffId: string
  channel: HandoffChannel
  outcome: HandoffDeliveryOutcome
  failure: string | null
  recipientUserId: string | null
  attemptedAt: string
}

export interface ArtifactHandoffEventRow {
  eventId: string
  projectId: string
  ownershipId: string | null
  handoffId: string | null
  actorUserId: string | null
  actorLabel: string | null
  action: HandoffAction
  beforeJson: unknown
  afterJson: unknown
  createdAt: string
}

export interface StageHandoffRecord {
  ownershipId: string
  handoffId: string
  artifactKind: ArtifactKind
  artifactPath: string
  artifactVersion: string
  artifactLabel: string
  state: HandoffState
  ownerUserId: string | null
  fallback: boolean
}

const OWNERSHIP_COLS = `
  o.ownership_id AS "ownershipId", o.project_id AS "projectId", o.org_id AS "orgId",
  o.intent_id AS "intentId", o.artifact_kind AS "artifactKind", o.artifact_path AS "artifactPath",
  o.artifact_version AS "artifactVersion", o.artifact_label AS "artifactLabel",
  o.owner_user_id AS "ownerUserId", u.name AS "ownerName", o.responsibility_id AS "responsibilityId",
  o.responsibility_key AS "responsibilityKey", o.source, o.state,
  o.resolved_at AS "resolvedAt", o.created_at AS "createdAt", o.updated_at AS "updatedAt"`

const HANDOFF_COLS = `
  h.handoff_id AS "handoffId", h.ownership_id AS "ownershipId", h.project_id AS "projectId",
  h.run_id AS "runId", h.step_id AS "stepId", h.stage, h.artifact_kind AS "artifactKind",
  h.artifact_path AS "artifactPath", h.artifact_version AS "artifactVersion",
  h.artifact_label AS "artifactLabel", h.producer_role AS "producerRole", h.receiver_role AS "receiverRole",
  h.owner_user_id AS "ownerUserId", u.name AS "ownerName", h.responsibility_key AS "responsibilityKey",
  h.fallback, h.gate_id AS "gateId", h.summary, h.state, h.created_at AS "createdAt", h.decided_at AS "decidedAt"`

const DECISION_COLS = `
  d.decision_id AS "decisionId", d.handoff_id AS "handoffId", d.approval_decision_id AS "approvalDecisionId",
  d.outcome, d.feedback, d.summary_shown AS "summaryShown", d.artifact_version AS "artifactVersion",
  d.decided_by AS "decidedBy", du.name AS "decidedByName", d.decided_at AS "decidedAt", d.superseded_by AS "supersededBy"`

const CODE_STAGES = new Set(['implement', 'orchestrate'])

/** Write one audit row. Safe to call inside a transaction (pass `tx`). */
export async function writeHandoffEvent(tx: any, input: {
  projectId: string
  ownershipId?: string | null
  handoffId?: string | null
  actorUserId?: string | null
  actorLabel?: string | null
  action: HandoffAction
  before?: unknown
  after?: unknown
}): Promise<void> {
  const db = tx ?? getDb()
  await db`
    INSERT INTO artifact_handoff_events
      (event_id, project_id, ownership_id, handoff_id, actor_user_id, actor_label, action, before_json, after_json)
    VALUES
      (${randomUUID()}, ${input.projectId}, ${input.ownershipId ?? null}, ${input.handoffId ?? null},
       ${input.actorUserId ?? null}, ${input.actorLabel ?? 'system'}, ${input.action},
       ${db.json((input.before ?? {}) as never)}, ${db.json((input.after ?? {}) as never)})
  `
}

/** The intent a run's artifacts belong to: its feature directory, else the active intent. */
async function resolveIntentId(projectId: string, feature?: string | null): Promise<string | null> {
  const db = getDb()
  if (feature) {
    const [row] = await db<Array<{ intentId: string }>>`
      SELECT intent_id AS "intentId" FROM intents
       WHERE project_id = ${projectId} AND dir_id = ${feature} AND deleted_at IS NULL`
    if (row) return row.intentId
  }
  const [active] = await db<Array<{ intentId: string }>>`
    SELECT intent_id AS "intentId" FROM intents
     WHERE project_id = ${projectId} AND deleted_at IS NULL
     ORDER BY active DESC, dir_id DESC LIMIT 1`
  return active?.intentId ?? null
}

/** Documents of an intent that map to `stage`, plus change sets for code stages. */
export async function collectStageArtifacts(input: {
  projectId: string
  intentId: string | null
  stage: string
  repoTargets?: RepoTarget[]
}): Promise<ArtifactInput[]> {
  const artifacts: ArtifactInput[] = []
  if (input.intentId) {
    const { listIntentDocumentVersions } = await import('./intent-store')
    const rows = await listIntentDocumentVersions(input.intentId)
    for (const row of rows) {
      if (artifactStageFor(row.path, input.stage) !== input.stage) continue
      artifacts.push({ kind: 'document', path: row.path, version: row.sha256, label: artifactLabelFor(row.path) })
    }
  }
  if (CODE_STAGES.has(input.stage)) {
    for (const ref of await changeSetRefs({ repoTargets: input.repoTargets })) {
      artifacts.push({ kind: 'change-set', path: ref.path, version: ref.version, label: ref.label })
    }
  }
  return artifacts
}

async function upsertOwnership(tx: any, input: {
  projectId: string
  orgId: string
  intentId: string
  artifact: ArtifactInput
  owner: ResolvedArtifactOwner
  actorLabel?: string
}): Promise<{ row: ArtifactOwnershipRow; created: boolean; ownerChanged: boolean }> {
  const { artifact, owner } = input
  const [existing] = await tx<Array<ArtifactOwnershipRow>>`
    SELECT ${tx.unsafe(OWNERSHIP_COLS)} FROM artifact_ownership o
      LEFT JOIN users u ON u.user_id = o.owner_user_id
     WHERE o.intent_id = ${input.intentId} AND o.artifact_kind = ${artifact.kind} AND o.artifact_path = ${artifact.path}
     FOR UPDATE OF o`
  const state: OwnershipState = owner.repairNeeded ? 'repair_needed' : 'owned'
  const [row] = await tx<Array<ArtifactOwnershipRow>>`
    INSERT INTO artifact_ownership
      (ownership_id, project_id, org_id, intent_id, artifact_kind, artifact_path, artifact_version,
       artifact_label, owner_user_id, responsibility_id, responsibility_key, source, state, resolved_at, updated_at)
    VALUES
      (${randomUUID()}, ${input.projectId}, ${input.orgId}, ${input.intentId}, ${artifact.kind}, ${artifact.path},
       ${artifact.version}, ${artifact.label}, ${owner.ownerUserId}, ${owner.responsibilityId},
       ${owner.responsibilityKey}, ${owner.repairNeeded ? null : owner.source},
       ${state}, now(), now())
    ON CONFLICT (intent_id, artifact_kind, artifact_path) WHERE intent_id IS NOT NULL DO UPDATE
      SET artifact_label = EXCLUDED.artifact_label,
          -- The same version is the same artifact: keep an explicit owner (a
          -- reassignment) rather than reverting it to the role assignee.
          owner_user_id = CASE WHEN artifact_ownership.artifact_version = EXCLUDED.artifact_version
            THEN artifact_ownership.owner_user_id ELSE EXCLUDED.owner_user_id END,
          responsibility_id = CASE WHEN artifact_ownership.artifact_version = EXCLUDED.artifact_version
            THEN artifact_ownership.responsibility_id ELSE EXCLUDED.responsibility_id END,
          responsibility_key = CASE WHEN artifact_ownership.artifact_version = EXCLUDED.artifact_version
            THEN artifact_ownership.responsibility_key ELSE EXCLUDED.responsibility_key END,
          source = CASE WHEN artifact_ownership.artifact_version = EXCLUDED.artifact_version
            THEN artifact_ownership.source ELSE EXCLUDED.source END,
          state = CASE WHEN artifact_ownership.artifact_version = EXCLUDED.artifact_version
            THEN artifact_ownership.state ELSE EXCLUDED.state END,
          artifact_version = EXCLUDED.artifact_version,
          resolved_at = CASE WHEN artifact_ownership.artifact_version = EXCLUDED.artifact_version
            THEN artifact_ownership.resolved_at ELSE now() END,
          updated_at = now()
    RETURNING ownership_id AS "ownershipId", project_id AS "projectId", org_id AS "orgId",
      intent_id AS "intentId", artifact_kind AS "artifactKind", artifact_path AS "artifactPath",
      artifact_version AS "artifactVersion", artifact_label AS "artifactLabel", owner_user_id AS "ownerUserId",
      responsibility_id AS "responsibilityId", responsibility_key AS "responsibilityKey", source, state,
      resolved_at AS "resolvedAt", created_at AS "createdAt", updated_at AS "updatedAt"`
  const created = !existing
  const ownerChanged = Boolean(existing) && existing!.ownerUserId !== row!.ownerUserId
  const action: HandoffAction = row!.state === 'repair_needed' ? 'repair-needed' : (row!.source === 'owner-fallback' ? 'owner-fallback' : 'resolved')
  if (created || ownerChanged || (existing && existing!.artifactVersion !== artifact.version)) {
    await writeHandoffEvent(tx, {
      projectId: input.projectId,
      ownershipId: row!.ownershipId,
      actorLabel: input.actorLabel ?? 'agent',
      action,
      before: existing ? { ownerUserId: existing.ownerUserId, state: existing.state } : {},
      after: { ownerUserId: row!.ownerUserId, state: row!.state, source: row!.source, artifactPath: artifact.path, artifactVersion: artifact.version },
    })
  }
  return { row: row!, created, ownerChanged }
}

/**
 * Record ownership and one hand-off per artifact version for a completed stage.
 * Idempotent per `(artifact, version)`; a new version supersedes the previous
 * current hand-off and decision. Never throws.
 */
export async function recordStageHandoffs(input: {
  runId: string
  projectId: string
  stage: string
  stepId: string
  template?: PipelineTemplate
  gateId?: string | null
  summary?: string | null
  feature?: string | null
  repoTargets?: RepoTarget[]
  artifacts?: ArtifactInput[]
  owner?: ResolvedArtifactOwner
}): Promise<StageHandoffRecord[]> {
  try {
    const intentId = await resolveIntentId(input.projectId, input.feature)
    const artifacts = input.artifacts ?? await collectStageArtifacts({
      projectId: input.projectId, intentId, stage: input.stage, repoTargets: input.repoTargets,
    })
    if (artifacts.length === 0) return []
    const orgId = await orgIdForProject(input.projectId)
    const owner = input.owner ?? await resolveArtifactOwner(input.projectId, input.stage)
    const personas = input.template ? personasForStage(input.template, input.stage) : { producerRole: null, receiverRole: 'end of work' }
    const records: StageHandoffRecord[] = []
    await getDb().begin(async (tx) => {
      for (const artifact of artifacts) {
        const { row: ownership } = await upsertOwnership(tx, { projectId: input.projectId, orgId, intentId: intentId!, artifact, owner })
        // One hand-off per version: a repeat is a no-op.
        const [inserted] = await tx<Array<ArtifactHandoffRow>>`
          INSERT INTO artifact_handoffs
            (handoff_id, ownership_id, project_id, run_id, step_id, stage, artifact_kind, artifact_path,
             artifact_version, artifact_label, producer_role, receiver_role, owner_user_id, responsibility_key,
             fallback, gate_id, summary, state, created_at)
          VALUES
            (${randomUUID()}, ${ownership.ownershipId}, ${input.projectId}, ${input.runId}, ${input.stepId}, ${input.stage},
             ${artifact.kind}, ${artifact.path}, ${artifact.version}, ${artifact.label}, ${personas.producerRole},
             ${personas.receiverRole}, ${ownership.ownerUserId}, ${ownership.responsibilityKey}, ${ownership.source === 'owner-fallback'},
             ${input.gateId ?? null}, ${input.summary ?? null}, 'pending', now())
          ON CONFLICT (ownership_id, artifact_version) DO NOTHING
          RETURNING handoff_id AS "handoffId", ownership_id AS "ownershipId", project_id AS "projectId",
            run_id AS "runId", step_id AS "stepId", stage, artifact_kind AS "artifactKind",
            artifact_path AS "artifactPath", artifact_version AS "artifactVersion", artifact_label AS "artifactLabel",
            producer_role AS "producerRole", receiver_role AS "receiverRole", owner_user_id AS "ownerUserId",
            responsibility_key AS "responsibilityKey", fallback, gate_id AS "gateId", summary, state,
            created_at AS "createdAt", decided_at AS "decidedAt"`
        let handoff = inserted
        if (!handoff) {
          const [current] = await tx<Array<ArtifactHandoffRow>>`
            SELECT ${tx.unsafe(HANDOFF_COLS)} FROM artifact_handoffs h LEFT JOIN users u ON u.user_id = h.owner_user_id
             WHERE h.ownership_id = ${ownership.ownershipId} AND h.artifact_version = ${artifact.version}`
          handoff = current
          // A pending hand-off can gain the gate it later pauses at; a decided
          // one keeps its decision.
          if (handoff && input.gateId && !handoff.gateId) {
            await tx`UPDATE artifact_handoffs SET gate_id = ${input.gateId} WHERE handoff_id = ${handoff.handoffId}`
            handoff = { ...handoff, gateId: input.gateId }
          }
        } else {
          // A revised artifact supersedes the prior version's hand-off/decision.
          const superseded = await tx<Array<{ handoffId: string; approvalDecisionId: string | null }>>`
            UPDATE artifact_handoffs
               SET state = 'superseded', decided_at = COALESCE(decided_at, now())
             WHERE ownership_id = ${ownership.ownershipId} AND artifact_version <> ${artifact.version}
               AND state IN ('pending','decided')
             RETURNING handoff_id AS "handoffId",
               (SELECT approval_decision_id FROM artifact_handoff_decisions d WHERE d.handoff_id = artifact_handoffs.handoff_id) AS "approvalDecisionId"`
          for (const old of superseded) {
            await tx`UPDATE artifact_handoff_decisions SET superseded_by = ${handoff.handoffId} WHERE handoff_id = ${old.handoffId}`
            await writeHandoffEvent(tx, {
              projectId: input.projectId, ownershipId: ownership.ownershipId, handoffId: old.handoffId,
              actorLabel: 'agent', action: 'superseded', before: {}, after: { supersededBy: handoff.handoffId, artifactVersion: artifact.version },
            })
          }
          await writeHandoffEvent(tx, {
            projectId: input.projectId, ownershipId: ownership.ownershipId, handoffId: handoff.handoffId,
            actorLabel: 'agent', action: 'handoff-created',
            after: { stage: input.stage, artifactPath: artifact.path, artifactVersion: artifact.version, producerRole: personas.producerRole, receiverRole: personas.receiverRole },
          })
        }
        if (handoff) records.push({
          ownershipId: ownership.ownershipId, handoffId: handoff.handoffId, artifactKind: artifact.kind,
          artifactPath: artifact.path, artifactVersion: artifact.version, artifactLabel: artifact.label,
          state: handoff.state, ownerUserId: handoff.ownerUserId, fallback: handoff.fallback,
        })
      }
    })
    return records
  } catch (error) {
    const { log } = await import('./logger').catch(() => ({ log: { warn: () => undefined } } as never))
    void log.warn?.('recording stage handoffs failed', { runId: input.runId, stage: input.stage, error: error instanceof Error ? error.message : String(error) })
    return []
  }
}

/** Bind a stage's open gate to its hand-offs so the gate decision is the hand-off decision. */
export async function attachGateToStageHandoffs(runId: string, stage: string, gateId: string): Promise<void> {
  await getDb()`
    UPDATE artifact_handoffs SET gate_id = ${gateId}
     WHERE run_id = ${runId} AND stage = ${stage} AND gate_id IS NULL
  `.catch(() => undefined as never)
}

export type DecideHandoffResult =
  | { ok: true; handoff: ArtifactHandoffRow; decision: ArtifactHandoffDecisionRow }
  | { ok: false; reason: 'not_found' | 'already_decided' | 'not_actionable' | 'use_gate' | 'invalid_outcome' | 'feedback_required' | 'feedback_too_long'; decision?: ArtifactHandoffDecisionRow }

const VALID_OUTCOMES: HandoffOutcome[] = ['approve', 'approve_with_notes', 'request_changes']
const MAX_FEEDBACK = 4000

/** Record one owner decision on an ungated hand-off; at most one current decision. */
export async function decideHandoff(input: {
  handoffId: string
  outcome: HandoffOutcome
  feedback?: string | null
  actorUserId: string
  summaryShown?: string | null
}): Promise<DecideHandoffResult> {
  if (!VALID_OUTCOMES.includes(input.outcome)) return { ok: false, reason: 'invalid_outcome' }
  const feedback = input.feedback?.trim() ?? ''
  if (input.outcome !== 'approve' && !feedback) return { ok: false, reason: 'feedback_required' }
  if (feedback.length > MAX_FEEDBACK) return { ok: false, reason: 'feedback_too_long' }
  const db = getDb()
  return await db.begin(async (tx) => {
    const [handoff] = await tx<Array<ArtifactHandoffRow>>`
      SELECT ${tx.unsafe(HANDOFF_COLS)} FROM artifact_handoffs h LEFT JOIN users u ON u.user_id = h.owner_user_id
       WHERE h.handoff_id = ${input.handoffId} FOR UPDATE OF h`
    if (!handoff) return { ok: false as const, reason: 'not_found' as const }
    if (handoff.gateId) return { ok: false as const, reason: 'use_gate' as const }
    if (handoff.state === 'superseded' || handoff.state === 'closed') return { ok: false as const, reason: 'not_actionable' as const }
    const [existing] = await tx<Array<ArtifactHandoffDecisionRow>>`
      SELECT ${tx.unsafe(DECISION_COLS)} FROM artifact_handoff_decisions d LEFT JOIN users du ON du.user_id = d.decided_by
       WHERE d.handoff_id = ${input.handoffId}`
    if (existing) return { ok: false as const, reason: 'already_decided' as const, decision: existing }
    if (handoff.state !== 'pending') return { ok: false as const, reason: 'not_actionable' as const }
    const decisionId = randomUUID()
    const [inserted] = await tx<Array<ArtifactHandoffDecisionRow>>`
      INSERT INTO artifact_handoff_decisions
        (decision_id, handoff_id, approval_decision_id, outcome, feedback, summary_shown, artifact_version, decided_by, decided_at)
      VALUES
        (${decisionId}, ${input.handoffId}, NULL, ${input.outcome}, ${feedback || null}, ${input.summaryShown ?? null},
         ${handoff.artifactVersion}, ${input.actorUserId}, now())
      ON CONFLICT (handoff_id) DO NOTHING
      RETURNING decision_id AS "decisionId", handoff_id AS "handoffId", approval_decision_id AS "approvalDecisionId",
        outcome, feedback, summary_shown AS "summaryShown", artifact_version AS "artifactVersion",
        decided_by AS "decidedBy", decided_at AS "decidedAt", superseded_by AS "supersededBy"`
    if (!inserted) {
      const [winner] = await tx<Array<ArtifactHandoffDecisionRow>>`
        SELECT ${tx.unsafe(DECISION_COLS)} FROM artifact_handoff_decisions d LEFT JOIN users du ON du.user_id = d.decided_by
         WHERE d.handoff_id = ${input.handoffId}`
      return { ok: false as const, reason: 'already_decided' as const, decision: winner }
    }
    await tx`UPDATE artifact_handoffs SET state = 'decided', decided_at = now() WHERE handoff_id = ${input.handoffId}`
    await writeHandoffEvent(tx, {
      projectId: handoff.projectId, ownershipId: handoff.ownershipId, handoffId: handoff.handoffId,
      actorUserId: input.actorUserId, actorLabel: `person:${input.actorUserId}`, action: 'decided',
      after: { outcome: input.outcome, feedback: feedback || null, artifactVersion: handoff.artifactVersion },
    })
    return { ok: true as const, handoff: { ...handoff, state: 'decided' as const }, decision: inserted }
  })
}

/** Project the gate's canonical decision onto every hand-off of the stage (same transaction as the gate). */
export async function applyGateDecisionToHandoffs(tx: any, gateId: string, decision: {
  approvalDecisionId: string
  outcome: HandoffOutcome
  feedback: string | null
  summaryShown: string | null
  decidedBy: string
}): Promise<void> {
  const handoffs = await tx<Array<{ handoffId: string; projectId: string; ownershipId: string; artifactVersion: string }>>`
    SELECT handoff_id AS "handoffId", project_id AS "projectId", ownership_id AS "ownershipId",
           artifact_version AS "artifactVersion"
      FROM artifact_handoffs WHERE gate_id = ${gateId} AND state = 'pending'`
  for (const handoff of handoffs) {
    const [inserted] = await tx<Array<{ decisionId: string }>>`
      INSERT INTO artifact_handoff_decisions
        (decision_id, handoff_id, approval_decision_id, outcome, feedback, summary_shown, artifact_version, decided_by, decided_at)
      VALUES
        (${randomUUID()}, ${handoff.handoffId}, ${decision.approvalDecisionId}, ${decision.outcome},
         ${decision.feedback}, ${decision.summaryShown}, ${handoff.artifactVersion}, ${decision.decidedBy}, now())
      ON CONFLICT (handoff_id) DO NOTHING
      RETURNING decision_id AS "decisionId"`
    await tx`UPDATE artifact_handoffs SET state = 'decided', decided_at = COALESCE(decided_at, now()) WHERE handoff_id = ${handoff.handoffId}`
    if (inserted) {
      await writeHandoffEvent(tx, {
        projectId: handoff.projectId, ownershipId: handoff.ownershipId, handoffId: handoff.handoffId,
        actorUserId: decision.decidedBy, actorLabel: `person:${decision.decidedBy}`, action: 'decided',
        after: { outcome: decision.outcome, via: 'gate', approvalDecisionId: decision.approvalDecisionId },
      })
    }
  }
}

function ownershipStage(path: string): string {
  return artifactStageFor(path, 'implement')
}

/** Reassign an artifact's owner to an eligible active member of the owning team. */
export async function reassignArtifactOwner(input: {
  projectId: string
  ownershipId: string
  newOwnerUserId: string
  actorUserId: string
  reason?: string | null
}): Promise<{ ok: true; ownership: ArtifactOwnershipRow } | { ok: false; reason: 'not_found' | 'ineligible_owner' }> {
  const db = getDb()
  const result = await db.begin(async (tx) => {
    const [ownership] = await tx<Array<ArtifactOwnershipRow & { teamId: string | null }>>`
      SELECT ${tx.unsafe(OWNERSHIP_COLS)}, p.team_id AS "teamId"
        FROM artifact_ownership o LEFT JOIN users u ON u.user_id = o.owner_user_id
        JOIN projects p ON p.project_id = o.project_id
       WHERE o.ownership_id = ${input.ownershipId} AND o.project_id = ${input.projectId}
       FOR UPDATE OF o`
    if (!ownership) return { ok: false as const, reason: 'not_found' as const }
    if (!ownership.teamId) return { ok: false as const, reason: 'ineligible_owner' as const }
    const [member] = await tx<Array<{ userId: string }>>`
      SELECT user_id AS "userId" FROM team_members WHERE team_id = ${ownership.teamId} AND user_id = ${input.newOwnerUserId}`
    if (!member) return { ok: false as const, reason: 'ineligible_owner' as const }
    const [updated] = await tx<Array<ArtifactOwnershipRow>>`
      UPDATE artifact_ownership
         SET owner_user_id = ${input.newOwnerUserId}, state = 'owned', source = 'explicit', resolved_at = now(), updated_at = now()
       WHERE ownership_id = ${input.ownershipId}
       RETURNING ownership_id AS "ownershipId", project_id AS "projectId", org_id AS "orgId", intent_id AS "intentId",
         artifact_kind AS "artifactKind", artifact_path AS "artifactPath", artifact_version AS "artifactVersion",
         artifact_label AS "artifactLabel", owner_user_id AS "ownerUserId", responsibility_id AS "responsibilityId",
         responsibility_key AS "responsibilityKey", source, state, resolved_at AS "resolvedAt",
         created_at AS "createdAt", updated_at AS "updatedAt"`
    await tx`
      UPDATE artifact_handoffs SET owner_user_id = ${input.newOwnerUserId}, fallback = false
       WHERE ownership_id = ${input.ownershipId} AND state = 'pending'`
    await writeHandoffEvent(tx, {
      projectId: input.projectId, ownershipId: input.ownershipId,
      actorUserId: input.actorUserId, actorLabel: `person:${input.actorUserId}`, action: 'reassigned',
      before: { ownerUserId: ownership.ownerUserId }, after: { ownerUserId: input.newOwnerUserId, reason: input.reason ?? null },
    })
    return { ok: true as const, ownership: updated! }
  })
  if (result.ok) {
    // Re-notify the new owner (best effort, never blocking).
    void (await import('./artifact-handoff-notify')).renotifyOwnership(input.projectId, input.ownershipId).catch(() => undefined)
  }
  return result
}

/**
 * Assign several missing-owner artifacts to one eligible team member in a
 * single transaction. The selection must still be entirely `repair_needed`;
 * a stale or mixed selection changes nothing. One audit event is written per
 * artifact, matching the single-artifact reassignment contract.
 */
export async function bulkReassignArtifactOwners(input: {
  projectId: string
  ownershipIds: string[]
  newOwnerUserId: string
  actorUserId: string
  reason?: string | null
}): Promise<
  | { ok: true; ownership: ArtifactOwnershipRow[] }
  | { ok: false; reason: 'not_found' | 'not_missing_owner' | 'ineligible_owner' }
> {
  const ownershipIds = [...new Set(input.ownershipIds)]
  if (ownershipIds.length === 0) return { ok: false, reason: 'not_found' }
  const db = getDb()
  const result = await db.begin(async (tx) => {
    const rows = await tx<Array<ArtifactOwnershipRow & { teamId: string | null }>>`
      SELECT ${tx.unsafe(OWNERSHIP_COLS)}, p.team_id AS "teamId"
        FROM artifact_ownership o
        LEFT JOIN users u ON u.user_id = o.owner_user_id
        JOIN projects p ON p.project_id = o.project_id
       WHERE o.project_id = ${input.projectId}
         AND o.ownership_id IN ${tx(ownershipIds)}
       ORDER BY o.ownership_id
       FOR UPDATE OF o`
    if (rows.length !== ownershipIds.length) return { ok: false as const, reason: 'not_found' as const }
    if (rows.some((row) => row.state !== 'repair_needed')) {
      return { ok: false as const, reason: 'not_missing_owner' as const }
    }
    const teamId = rows[0]?.teamId
    if (!teamId) return { ok: false as const, reason: 'ineligible_owner' as const }
    const [member] = await tx<Array<{ userId: string }>>`
      SELECT user_id AS "userId" FROM team_members
       WHERE team_id = ${teamId} AND user_id = ${input.newOwnerUserId}`
    if (!member) return { ok: false as const, reason: 'ineligible_owner' as const }

    await tx`
      UPDATE artifact_ownership
         SET owner_user_id = ${input.newOwnerUserId}, state = 'owned', source = 'explicit',
             resolved_at = now(), updated_at = now()
       WHERE project_id = ${input.projectId} AND ownership_id IN ${tx(ownershipIds)}`
    await tx`
      UPDATE artifact_handoffs SET owner_user_id = ${input.newOwnerUserId}, fallback = false
       WHERE ownership_id IN ${tx(ownershipIds)} AND state = 'pending'`
    for (const row of rows) {
      await writeHandoffEvent(tx, {
        projectId: input.projectId, ownershipId: row.ownershipId,
        actorUserId: input.actorUserId, actorLabel: `person:${input.actorUserId}`, action: 'reassigned',
        before: { ownerUserId: row.ownerUserId, state: row.state },
        after: { ownerUserId: input.newOwnerUserId, reason: input.reason ?? null, bulk: true },
      })
    }
    const ownership = await tx<Array<ArtifactOwnershipRow>>`
      SELECT ${tx.unsafe(OWNERSHIP_COLS)}
        FROM artifact_ownership o LEFT JOIN users u ON u.user_id = o.owner_user_id
       WHERE o.project_id = ${input.projectId} AND o.ownership_id IN ${tx(ownershipIds)}
       ORDER BY o.ownership_id`
    return { ok: true as const, ownership }
  })
  if (result.ok) {
    const { renotifyOwnership } = await import('./artifact-handoff-notify')
    await Promise.all(result.ownership.map((row) =>
      renotifyOwnership(input.projectId, row.ownershipId).catch(() => undefined)))
  }
  return result
}

/** Re-resolve outstanding hand-offs whose owner lost eligibility; never leave an ineligible owner. */
export async function reResolveHandoffsForOwner(input: { projectId: string; userId: string }): Promise<number> {
  return reResolveIneligible(input.projectId, input.userId)
}

export async function reResolveHandoffsForProject(projectId: string): Promise<number> {
  return reResolveIneligible(projectId, null)
}

async function reResolveIneligible(projectId: string, userId: string | null): Promise<number> {
  const db = getDb()
  const rows = await db<Array<{ ownershipId: string; artifactPath: string; teamId: string | null }>>`
    SELECT o.ownership_id AS "ownershipId", o.artifact_path AS "artifactPath", p.team_id AS "teamId"
      FROM artifact_ownership o JOIN projects p ON p.project_id = o.project_id
     WHERE o.project_id = ${projectId} AND o.state = 'owned'
       AND (${userId}::uuid IS NULL OR o.owner_user_id = ${userId}::uuid)
       AND NOT EXISTS (
         SELECT 1 FROM team_members m
          WHERE m.team_id = p.team_id AND m.user_id = o.owner_user_id
       )`
  let changed = 0
  for (const row of rows) {
    const owner = await resolveArtifactOwner(projectId, ownershipStage(row.artifactPath))
    await db.begin(async (tx) => {
      const state = owner.repairNeeded ? 'repair_needed' : 'owned'
      await tx`
        UPDATE artifact_ownership SET owner_user_id = ${owner.ownerUserId}, responsibility_id = ${owner.responsibilityId},
          responsibility_key = ${owner.responsibilityKey}, source = ${owner.repairNeeded ? null : owner.source},
          state = ${state}, resolved_at = now(), updated_at = now()
         WHERE ownership_id = ${row.ownershipId}`
      await tx`
        UPDATE artifact_handoffs SET owner_user_id = ${owner.ownerUserId}, fallback = ${owner.source === 'owner-fallback'}
         WHERE ownership_id = ${row.ownershipId} AND state = 'pending'`
      await writeHandoffEvent(tx, {
        projectId, ownershipId: row.ownershipId, actorLabel: 'system',
        action: owner.repairNeeded ? 'repair-needed' : 're-resolved',
        after: { ownerUserId: owner.ownerUserId, source: owner.source },
      })
    })
    // Changing the owner is a notification event (FR-005): the replacement owner
    // must hear about the hand-off they now hold. Best effort, never blocking.
    if (!owner.repairNeeded && owner.ownerUserId) {
      await import('./artifact-handoff-notify')
        .then((m) => m.renotifyOwnership(projectId, row.ownershipId))
        .catch(() => undefined)
    }
    changed += 1
  }
  return changed
}

/** Re-resolve hand-offs owned by a member of a team, including manual reassignments. */
export async function reResolveHandoffsForMemberInTeam(input: { teamId: string; userId: string }): Promise<number> {
  const rows = await getDb()<Array<{ projectId: string }>>`
    SELECT DISTINCT o.project_id AS "projectId"
      FROM artifact_ownership o JOIN projects p ON p.project_id = o.project_id
     WHERE p.team_id = ${input.teamId} AND o.owner_user_id = ${input.userId}`
  let changed = 0
  for (const row of rows) changed += await reResolveIneligible(row.projectId, input.userId)
  return changed
}

/** Close outstanding pending hand-offs bound to a gate that was resolved by another path. */
export async function closeGateHandoffsTx(tx: any, gateId: string, reason: string): Promise<number> {
  const rows = await tx<Array<{ handoffId: string; projectId: string; ownershipId: string }>>`
    UPDATE artifact_handoffs SET state = 'closed', decided_at = COALESCE(decided_at, now())
     WHERE gate_id = ${gateId} AND state = 'pending'
     RETURNING handoff_id AS "handoffId", project_id AS "projectId", ownership_id AS "ownershipId"`
  for (const row of rows) {
    await writeHandoffEvent(tx, {
      projectId: row.projectId, ownershipId: row.ownershipId, handoffId: row.handoffId,
      actorLabel: 'system', action: 'closed', after: { reason, gateId },
    })
  }
  return rows.length
}

/** Close outstanding undecided hand-offs for a cancelled run. */
export async function closeHandoffsForRunTx(tx: any, runId: string, reason: string): Promise<number> {
  const rows = await tx<Array<{ handoffId: string; projectId: string; ownershipId: string }>>`
    UPDATE artifact_handoffs SET state = 'closed', decided_at = COALESCE(decided_at, now())
     WHERE run_id = ${runId} AND state = 'pending'
     RETURNING handoff_id AS "handoffId", project_id AS "projectId", ownership_id AS "ownershipId"`
  for (const row of rows) {
    await writeHandoffEvent(tx, {
      projectId: row.projectId, ownershipId: row.ownershipId, handoffId: row.handoffId,
      actorLabel: 'system', action: 'closed', after: { reason },
    })
  }
  return rows.length
}

export async function closeHandoffsForRun(runId: string, reason: string): Promise<number> {
  const db = getDb()
  return await db.begin((tx) => closeHandoffsForRunTx(tx, runId, reason))
}

/** The signed-in user's actionable (pending) hand-offs across a project. */
export async function listOwnerQueue(projectId: string, userId: string): Promise<ArtifactHandoffRow[]> {
  return await getDb()<ArtifactHandoffRow[]>`
    SELECT ${getDb().unsafe(HANDOFF_COLS)} FROM artifact_handoffs h LEFT JOIN users u ON u.user_id = h.owner_user_id
     WHERE h.project_id = ${projectId} AND h.owner_user_id = ${userId} AND h.state = 'pending'
     ORDER BY h.created_at ASC`
}

/** Pending hand-offs for one run/stage, for the ungated notification path. */
export async function listPendingStageHandoffs(runId: string, stage: string): Promise<ArtifactHandoffRow[]> {
  return await getDb()<ArtifactHandoffRow[]>`
    SELECT ${getDb().unsafe(HANDOFF_COLS)} FROM artifact_handoffs h LEFT JOIN users u ON u.user_id = h.owner_user_id
     WHERE h.run_id = ${runId} AND h.stage = ${stage} AND h.state = 'pending'
     ORDER BY h.created_at ASC`
}

/** Every hand-off of a run, with owner and current decision state. */
export async function listArtifactHandoffsForRun(runId: string): Promise<ArtifactHandoffRow[]> {
  return await getDb()<ArtifactHandoffRow[]>`
    SELECT ${getDb().unsafe(HANDOFF_COLS)} FROM artifact_handoffs h LEFT JOIN users u ON u.user_id = h.owner_user_id
     WHERE h.run_id = ${runId} ORDER BY h.created_at ASC`
}

/** Artifacts with no resolved owner, oldest first (SC-009). */
export async function listRepairNeededArtifacts(projectId: string): Promise<ArtifactOwnershipRow[]> {
  return await getDb()<ArtifactOwnershipRow[]>`
    SELECT ${getDb().unsafe(OWNERSHIP_COLS)} FROM artifact_ownership o LEFT JOIN users u ON u.user_id = o.owner_user_id
     WHERE o.project_id = ${projectId} AND o.state = 'repair_needed' ORDER BY o.created_at ASC`
}

/** The current ownership rows for one intent, keyed by artifact path. */
export async function listArtifactOwnership(projectId: string, intentId: string): Promise<ArtifactOwnershipRow[]> {
  return await getDb()<ArtifactOwnershipRow[]>`
    SELECT ${getDb().unsafe(OWNERSHIP_COLS)} FROM artifact_ownership o LEFT JOIN users u ON u.user_id = o.owner_user_id
     WHERE o.project_id = ${projectId} AND o.intent_id = ${intentId} ORDER BY o.artifact_path ASC`
}

/** The hand-offs recorded against one intent (current and historical). */
export async function listIntentHandoffs(projectId: string, intentId: string): Promise<ArtifactHandoffRow[]> {
  return await getDb()<ArtifactHandoffRow[]>`
    SELECT ${getDb().unsafe(HANDOFF_COLS)} FROM artifact_handoffs h
      LEFT JOIN users u ON u.user_id = h.owner_user_id
      JOIN artifact_ownership o ON o.ownership_id = h.ownership_id
     WHERE h.project_id = ${projectId} AND o.intent_id = ${intentId}
     ORDER BY h.artifact_path ASC, h.created_at DESC`
}

export async function getHandoff(handoffId: string): Promise<ArtifactHandoffRow | undefined> {
  const [row] = await getDb()<ArtifactHandoffRow[]>`
    SELECT ${getDb().unsafe(HANDOFF_COLS)} FROM artifact_handoffs h LEFT JOIN users u ON u.user_id = h.owner_user_id
     WHERE h.handoff_id = ${handoffId}`
  return row
}

export async function getCurrentDecision(handoffId: string): Promise<ArtifactHandoffDecisionRow | undefined> {
  const [row] = await getDb()<ArtifactHandoffDecisionRow[]>`
    SELECT ${getDb().unsafe(DECISION_COLS)} FROM artifact_handoff_decisions d LEFT JOIN users du ON du.user_id = d.decided_by
     WHERE d.handoff_id = ${handoffId}`
  return row
}

/** Current decisions for many hand-offs in one query, keyed by hand-off id. */
export async function listDecisionsForHandoffs(handoffIds: string[]): Promise<Map<string, ArtifactHandoffDecisionRow>> {
  const map = new Map<string, ArtifactHandoffDecisionRow>()
  if (handoffIds.length === 0) return map
  const rows = await getDb()<ArtifactHandoffDecisionRow[]>`
    SELECT ${getDb().unsafe(DECISION_COLS)} FROM artifact_handoff_decisions d LEFT JOIN users du ON du.user_id = d.decided_by
     WHERE d.handoff_id = ANY(${handoffIds}::uuid[])`
  for (const row of rows) map.set(row.handoffId, row)
  return map
}

/** Ordered audit history for a hand-off (and its ownership), for the artifact surface. */
export async function getHandoffHistory(handoffId: string): Promise<ArtifactHandoffEventRow[]> {
  const db = getDb()
  const [handoff] = await db<Array<{ ownershipId: string }>>`SELECT ownership_id AS "ownershipId" FROM artifact_handoffs WHERE handoff_id = ${handoffId}`
  if (!handoff) return []
  return await db<ArtifactHandoffEventRow[]>`
    SELECT event_id AS "eventId", project_id AS "projectId", ownership_id AS "ownershipId", handoff_id AS "handoffId",
           actor_user_id AS "actorUserId", actor_label AS "actorLabel", action, before_json AS "beforeJson",
           after_json AS "afterJson", created_at AS "createdAt"
      FROM artifact_handoff_events
     WHERE handoff_id = ${handoffId} OR ownership_id = ${handoff.ownershipId}
     ORDER BY created_at ASC, event_id ASC`
}

/**
 * Return request-changes feedback to the producing agent verbatim through the
 * existing event/answer path, and keep it on the run as a reviewer note.
 */
export async function emitHandoffFeedback(input: {
  handoffId: string
  outcome: HandoffOutcome
  feedback: string | null
}): Promise<void> {
  if (!input.feedback) return
  const handoff = await getHandoff(input.handoffId)
  if (!handoff?.runId) return
  await getDb()`
    INSERT INTO pipeline_events (run_id, kind, payload)
    VALUES (${handoff.runId}, 'handoff_feedback', ${getDb().json({
      handoffId: input.handoffId, stage: handoff.stage, artifactPath: handoff.artifactPath,
      outcome: input.outcome, feedback: input.feedback,
    } as never)})`.catch(() => undefined as never)
  const { appendReviewerNote } = await import('./run-store')
  await appendReviewerNote(handoff.runId, handoff.stage, input.feedback).catch(() => undefined)
}

/** Back the notification module: the org + project context for a hand-off. */
export async function handoffContext(handoff: ArtifactHandoffRow): Promise<{
  orgId: string
  recipientEmail: string | null
  recipientUserId: string | null
}> {
  const db = getDb()
  const orgId = await orgIdForProject(handoff.projectId)
  if (!handoff.ownerUserId) return { orgId, recipientEmail: null, recipientUserId: null }
  const [user] = await db<Array<{ email: string }>>`SELECT email FROM users WHERE user_id = ${handoff.ownerUserId}`
  return { orgId, recipientEmail: user?.email ?? null, recipientUserId: handoff.ownerUserId }
}

export type { ArtifactKind, ResolvedArtifactOwner, RepoTarget }
