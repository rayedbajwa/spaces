/**
 * Owner fallback for historical artifacts whose producing stage was already
 * decided by an owner (016-fix-needs-owner-fallback).
 *
 * Documents created before per-artifact ownership existed used to be recorded
 * unconditionally as `repair_needed`, which made the **Needs an owner** list
 * enormous for existing projects. This module replaces that unconditional
 * backfill with one reconcile pass: an artifact whose stage has a recorded owner
 * decision for its own intent is attributed to the current eligible project
 * Owner as `source = 'owner-fallback'`; everything else stays `repair_needed`.
 *
 * The pass never changes a recorded decision, never grants access and never
 * creates a hand-off or a notification. Every automatic attribution writes one
 * `owner-fallback-attributed` audit event. Repeat passes are no-ops.
 */

import { randomUUID } from 'node:crypto'
import { getDb } from './db'
import { orgIdForProject } from './orgs'
import { artifactLabelFor, artifactStageFor, resolveOwnerFallback, type ArtifactKind } from './artifact-ownership'
import { writeHandoffEvent } from './artifact-handoff-store'

export { ARTIFACT_STAGE_FALLBACK } from './artifact-ownership'

/** A recorded owner decision for one stage of one intent. */
interface DecidedStage {
  source: 'gate' | 'handoff'
  decisionId: string
  stage: string
  decidedAt: string | null
  at: number
}

/** One artifact that is missing an owner, before the decision check. */
interface OwnerCandidate {
  intentId: string
  artifactKind: ArtifactKind
  artifactPath: string
  artifactVersion: string
  artifactLabel: string
  ownershipId: string | null
  beforeState: 'missing' | 'repair_needed'
}

/** Only the zero-candidate result is cached, so a decision is never delayed. */
const ZERO_CANDIDATE_TTL_MS = 5_000
const zeroCandidateCache = new Map<string, number>()

/** Force the next reconcile of a project to run a fresh candidate read (tests). */
export function clearOwnerFallbackCache(): void {
  zeroCandidateCache.clear()
}

/**
 * Reconcile the ownership of a project's (or one intent's) historical
 * artifacts. Returns the number of rows created or attributed; `0` when nothing
 * needed work. Never throws.
 */
export async function reconcileLegacyArtifactOwnership(projectId: string, intentId?: string | null): Promise<number> {
  try {
    if (!intentId) {
      const cachedAt = zeroCandidateCache.get(projectId)
      if (cachedAt !== undefined && Date.now() - cachedAt < ZERO_CANDIDATE_TTL_MS) return 0
    }

    const candidates = await ownerCandidates(projectId, intentId ?? null)
    if (candidates.length === 0) {
      if (!intentId) zeroCandidateCache.set(projectId, Date.now())
      return 0
    }
    zeroCandidateCache.delete(projectId)

    // No eligible active Owner means no attribution: every candidate stays
    // listed, and no owner is invented (FR-003). Missing rows are still
    // surfaced as repair_needed so no artifact is silently unowned.
    const resolvedOwner = await resolveOwnerFallback(projectId)
    const owner = resolvedOwner.repairNeeded || !resolvedOwner.ownerUserId ? null : resolvedOwner
    const orgId = await orgIdForProject(projectId)
    const decidedStages = owner ? await decidedStagesFor(projectId, intentId ?? null) : new Map<string, Map<string, DecidedStage>>()
    let changed = 0

    await getDb().begin(async (tx) => {
      for (const candidate of candidates) {
        const decision = owner && decidedStages.get(candidate.intentId)?.get(artifactStageFor(candidate.artifactPath))
        if (!owner || !decision) {
          // Undecided stage or no eligible Owner: keep it visible as a genuine
          // gap, creating a repair_needed row only when none exists (FR-009).
          if (candidate.ownershipId) continue
          const [created] = await tx<Array<{ ownershipId: string }>>`
            INSERT INTO artifact_ownership
              (ownership_id, project_id, org_id, intent_id, artifact_kind, artifact_path, artifact_version,
               artifact_label, owner_user_id, responsibility_id, responsibility_key, source, state, resolved_at, updated_at)
            VALUES
              (${randomUUID()}, ${projectId}, ${orgId}, ${candidate.intentId}, ${candidate.artifactKind}, ${candidate.artifactPath},
               ${candidate.artifactVersion}, ${candidate.artifactLabel}, NULL, NULL, NULL, NULL, 'repair_needed', now(), now())
            ON CONFLICT (intent_id, artifact_kind, artifact_path) WHERE intent_id IS NOT NULL DO NOTHING
            RETURNING ownership_id AS "ownershipId"`
          if (created) changed += 1
          continue
        }

        // The update is conditional on the row still being an unresolved
        // repair_needed row: a manual reassignment is never overwritten and a
        // concurrent pass cannot duplicate work.
        const [row] = await tx<Array<{ ownershipId: string }>>`
          INSERT INTO artifact_ownership
            (ownership_id, project_id, org_id, intent_id, artifact_kind, artifact_path, artifact_version,
             artifact_label, owner_user_id, responsibility_id, responsibility_key, source, state, resolved_at, updated_at)
          VALUES
            (${randomUUID()}, ${projectId}, ${orgId}, ${candidate.intentId}, ${candidate.artifactKind}, ${candidate.artifactPath},
             ${candidate.artifactVersion}, ${candidate.artifactLabel}, ${owner.ownerUserId}, ${owner.responsibilityId},
             ${'owner'}, ${'owner-fallback'}, ${'owned'}, now(), now())
          ON CONFLICT (intent_id, artifact_kind, artifact_path) WHERE intent_id IS NOT NULL DO UPDATE
            SET owner_user_id = EXCLUDED.owner_user_id,
                responsibility_id = EXCLUDED.responsibility_id,
                responsibility_key = EXCLUDED.responsibility_key,
                source = EXCLUDED.source,
                state = EXCLUDED.state,
                artifact_version = EXCLUDED.artifact_version,
                artifact_label = EXCLUDED.artifact_label,
                resolved_at = now(),
                updated_at = now()
            WHERE artifact_ownership.state = 'repair_needed' AND artifact_ownership.owner_user_id IS NULL
          RETURNING ownership_id AS "ownershipId"`
        if (!row) continue
        changed += 1
        await writeHandoffEvent(tx, {
          projectId,
          ownershipId: row.ownershipId,
          actorUserId: null,
          actorLabel: 'system:owner-fallback-backfill',
          action: 'owner-fallback-attributed',
          before: { ownerUserId: null, state: candidate.beforeState },
          after: {
            ownerUserId: owner.ownerUserId,
            state: 'owned',
            source: 'owner-fallback',
            responsibilityKey: 'owner',
            reason: 'owner-decision-recorded',
            artifactPath: candidate.artifactPath,
            decision: {
              source: decision.source, decisionId: decision.decisionId, stage: decision.stage, decidedAt: decision.decidedAt,
            },
          },
        })
      }
    })

    return changed
  } catch (error) {
    const { log } = await import('./logger').catch(() => ({ log: { warn: () => undefined } } as never))
    void log.warn?.('owner fallback reconcile failed', {
      projectId, intentId: intentId ?? null, error: error instanceof Error ? error.message : String(error),
    })
    return 0
  }
}

/**
 * Documents with no ownership row plus recorded rows still `repair_needed` with
 * no owner. A `repair_needed` document whose document row is gone is dropped; a
 * change-set row (no document behind it) is kept as-is.
 */
async function ownerCandidates(projectId: string, intentId: string | null): Promise<OwnerCandidate[]> {
  const rows = await getDb()<Array<{
    intentId: string
    artifactKind: ArtifactKind
    artifactPath: string
    sha256: string | null
    existingVersion: string | null
    existingLabel: string | null
    ownershipId: string | null
  }>>`
    SELECT d.intent_id AS "intentId", 'document'::text AS "artifactKind", d.path AS "artifactPath",
           d.sha256, NULL::text AS "existingVersion", NULL::text AS "existingLabel", NULL::uuid AS "ownershipId"
      FROM intent_documents d
      JOIN intents i ON i.intent_id = d.intent_id
     WHERE i.project_id = ${projectId} AND i.deleted_at IS NULL
       AND (${intentId}::uuid IS NULL OR d.intent_id = ${intentId}::uuid)
       AND NOT EXISTS (
         SELECT 1 FROM artifact_ownership o
          WHERE o.intent_id = d.intent_id AND o.artifact_kind = 'document' AND o.artifact_path = d.path
       )
    UNION ALL
    SELECT o.intent_id AS "intentId", o.artifact_kind AS "artifactKind", o.artifact_path AS "artifactPath",
           d.sha256, o.artifact_version AS "existingVersion", o.artifact_label AS "existingLabel",
           o.ownership_id AS "ownershipId"
      FROM artifact_ownership o
      JOIN intents i ON i.intent_id = o.intent_id
      LEFT JOIN intent_documents d
        ON d.intent_id = o.intent_id AND o.artifact_kind = 'document' AND d.path = o.artifact_path
     WHERE o.project_id = ${projectId} AND o.state = 'repair_needed' AND o.owner_user_id IS NULL
       AND i.deleted_at IS NULL
       AND (${intentId}::uuid IS NULL OR o.intent_id = ${intentId}::uuid)
       AND (o.artifact_kind = 'change-set' OR d.path IS NOT NULL)`

  return rows.map((row) => {
    // A document follows its current content version (the version the Owner is
    // accountable for); a change set keeps its recorded branch version.
    const version = row.artifactKind === 'document'
      ? row.sha256 ?? row.existingVersion ?? ''
      : row.existingVersion ?? ''
    return {
      intentId: row.intentId,
      artifactKind: row.artifactKind as ArtifactKind,
      artifactPath: row.artifactPath,
      artifactVersion: version,
      artifactLabel: row.existingLabel ?? artifactLabelFor(row.artifactPath),
      ownershipId: row.ownershipId,
      beforeState: row.ownershipId ? 'repair_needed' : 'missing',
    }
  })
}

/**
 * The stages each intent has a recorded owner decision for, from both decision
 * paths. All outcomes qualify, and superseded hand-off decisions count. A gate
 * decision qualifies only when its run is attributable to the intent (project
 * plus `feature = intents.dir_id`); a hand-off decision qualifies through the
 * ownership row's intent.
 */
async function decidedStagesFor(projectId: string, intentId: string | null): Promise<Map<string, Map<string, DecidedStage>>> {
  const db = getDb()
  const gateRows = await db<Array<{ intentId: string; stage: string | null; decisionId: string; decidedAt: Date | null }>>`
    SELECT i.intent_id AS "intentId",
           -- The worker stores the stage name as the gate's prompt; its step_index
           -- was always 0 before this was fixed, so the name wins when it is a step.
           CASE WHEN r.template_json->'steps' @> jsonb_build_array(jsonb_build_object('stage', g.prompt))
                THEN g.prompt
                ELSE (r.template_json->'steps'->g.step_index)->>'stage' END AS stage,
           d.decision_id AS "decisionId", d.decided_at AS "decidedAt"
      FROM approval_decisions d
      JOIN pipeline_gates g ON g.gate_id = d.gate_id
      JOIN pipeline_runs r ON r.run_id = g.run_id
      JOIN intents i ON i.project_id = r.project_id AND i.dir_id = r.feature
     WHERE r.project_id = ${projectId}
       AND g.kind = 'review'
       AND r.feature IS NOT NULL
       AND i.deleted_at IS NULL
       AND (${intentId}::uuid IS NULL OR i.intent_id = ${intentId}::uuid)`

  const handoffRows = await db<Array<{ intentId: string; stage: string; decisionId: string; decidedAt: Date | null }>>`
    SELECT o.intent_id AS "intentId", h.stage, d.decision_id AS "decisionId", d.decided_at AS "decidedAt"
      FROM artifact_handoff_decisions d
      JOIN artifact_handoffs h ON h.handoff_id = d.handoff_id
      JOIN artifact_ownership o ON o.ownership_id = h.ownership_id
     WHERE h.project_id = ${projectId}
       AND o.intent_id IS NOT NULL
       AND (${intentId}::uuid IS NULL OR o.intent_id = ${intentId}::uuid)`

  const decided = new Map<string, Map<string, DecidedStage>>()
  const remember = (intent: string, stage: string, decision: Omit<DecidedStage, 'at'>) => {
    const byStage = decided.get(intent) ?? new Map<string, DecidedStage>()
    const current = byStage.get(stage)
    const at = decision.decidedAt ? new Date(decision.decidedAt).getTime() : 0
    if (!current || at >= current.at) byStage.set(stage, { ...decision, at })
    decided.set(intent, byStage)
  }

  for (const row of gateRows) {
    if (!row.stage) continue
    remember(row.intentId, row.stage, {
      source: 'gate', decisionId: row.decisionId, stage: row.stage,
      decidedAt: row.decidedAt ? new Date(row.decidedAt).toISOString() : null,
    })
  }
  for (const row of handoffRows) {
    if (!row.stage) continue
    remember(row.intentId, row.stage, {
      source: 'handoff', decisionId: row.decisionId, stage: row.stage,
      decidedAt: row.decidedAt ? new Date(row.decidedAt).toISOString() : null,
    })
  }
  return decided
}