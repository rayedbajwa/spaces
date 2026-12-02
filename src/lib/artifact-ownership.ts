/**
 * Artifact ownership: which stage produced a document, which persona ran that
 * stage and who receives its output, and who is the one accountable person for
 * an artifact (015-artifact-owner-handoff).
 *
 * This module is deliberately free of persistence: it maps paths to stages,
 * derives the producing/receiving personas from a pipeline template, resolves
 * the accountable person from the existing project responsibility model, and
 * derives implementation change sets from local git state. The store
 * (`artifact-handoff-store.ts`) is what writes the result down.
 */

import { currentBranch } from './pull-requests'
import type { PipelineTemplate } from './pipeline-template'
import {
  ResponsibilityError,
  STANDARD_RESPONSIBILITIES,
  resolveResponsibility,
  responsibilityKeyForStage,
  seedProjectResponsibilities,
  type StandardResponsibilityKey,
} from './project-responsibilities'

export type ArtifactKind = 'document' | 'change-set'
export type OwnershipSource = 'explicit' | 'owner-fallback' | 'unresolved'

/** The stage an unrecognised artifact path is attributed and displayed as. */
export const ARTIFACT_STAGE_FALLBACK = 'implement'

/** One artifact a stage produced, ready to be owned and handed off. */
export interface ArtifactInput {
  kind: ArtifactKind
  /** Document path relative to the intent directory, or `<repo>@<branch>` for a change set. */
  path: string
  /** `intent_documents.sha256` for a document, or the branch ref for a change set. */
  version: string
  label: string
}

/** A resolved accountable person (or an explicit repair flag). */
export interface ResolvedArtifactOwner {
  ownerUserId: string | null
  name: string | null
  email: string | null
  responsibilityId: string | null
  responsibilityKey: string
  roleName: string
  source: OwnershipSource
  repairNeeded: boolean
}

export interface PersonaPair {
  producerRole: string | null
  receiverRole: string
}

/** A repository a run may have produced a change set in. */
export interface RepoTarget {
  label: string
  localPath?: string | null
  githubRepo?: string | null
  branch?: string | null
}

export interface ChangeSetRef {
  repo: string
  branch: string
  path: string
  label: string
  version: string
}

/** Known document basenames → the stage that produces them (plan §1). */
const STAGE_BY_BASENAME: Record<string, string> = {
  'spec.md': 'specify',
  'plan.md': 'plan',
  'data-model.md': 'plan',
  'quickstart.md': 'plan',
  'research.md': 'research',
  'clarifications.md': 'clarify',
  'tasks.md': 'tasks',
  'test-plan.md': 'testplan',
  'parallel-workstreams.md': 'parallelize',
  'merge-orchestrator.md': 'implement',
  'code-review.md': 'review',
  'verification-report.md': 'verify',
  'delivery-report.md': 'deliver',
  'delivery-status.md': 'deliver',
  'change.yaml': 'implement',
  'change.yml': 'implement',
}

const LABELS: Record<string, string> = {
  'spec.md': 'Spec',
  'plan.md': 'Plan',
  'data-model.md': 'Data model',
  'quickstart.md': 'Quickstart',
  'research.md': 'Research',
  'clarifications.md': 'Clarifications',
  'tasks.md': 'Tasks',
  'test-plan.md': 'Test plan',
  'parallel-workstreams.md': 'Workstreams',
  'merge-orchestrator.md': 'Orchestration',
  'code-review.md': 'Code review',
  'verification-report.md': 'Verification report',
  'delivery-report.md': 'Delivery report',
  'delivery-status.md': 'Delivery status',
  'change.yaml': 'Change plan',
}

function pathParts(relativePath: string): string[] {
  const parts = relativePath.replace(/\\/g, '/').replace(/^\.?\//, '').split('/').filter(Boolean)
  // A full path (`specs/015-name/spec.md`) is accepted as well as the stored,
  // intent-relative path; drop the workspace prefix when present.
  if (parts[0] === 'specs' && parts.length >= 3) parts.splice(0, 2)
  return parts
}

/**
 * The stage that produces a document. Unknown paths fall back to the run's
 * current stage, so a new document is never left unowned.
 */
export function artifactStageFor(relativePath: string, fallbackStage: string = ARTIFACT_STAGE_FALLBACK): string {
  const parts = pathParts(relativePath)
  const lower = parts.join('/').toLowerCase()
  const base = parts[parts.length - 1]?.toLowerCase() ?? ''
  if (lower.startsWith('contracts/')) return 'plan'
  if (lower.startsWith('subagents/')) return 'implement'
  return STAGE_BY_BASENAME[base] ?? fallbackStage
}

/** A human label for an artifact path. */
export function artifactLabelFor(relativePath: string): string {
  const parts = pathParts(relativePath)
  const base = (parts[parts.length - 1] ?? relativePath).toLowerCase()
  if (LABELS[base]) return LABELS[base]
  const name = base.replace(/\.(md|json|ya?ml|txt)$/i, '').replace(/[-_]+/g, ' ')
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** Loop targets, from every step's branch rules: a loop-back invents no receiver. */
function loopTargets(template: PipelineTemplate): Set<string> {
  const targets = new Set<string>()
  for (const step of template.steps) {
    for (const rule of step.onComplete?.branch ?? []) if (rule.goto) targets.add(rule.goto)
  }
  return targets
}

/**
 * The producing role (the stage's step) and the receiving role (the next
 * non-parallel step), or `end of work` for the last step or a loop target.
 */
export function personasForStage(template: PipelineTemplate, stage: string): PersonaPair {
  const steps = template.steps ?? []
  const index = steps.findIndex((step) => step.stage === stage)
  const producer = index >= 0 ? steps[index]?.role ?? null : null
  if (index < 0) return { producerRole: producer, receiverRole: 'end of work' }
  const targets = loopTargets(template)
  for (let i = index + 1; i < steps.length; i += 1) {
    const next = steps[i]!
    if (next.parallel) continue
    if (targets.has(next.id)) return { producerRole: producer, receiverRole: 'end of work' }
    return { producerRole: producer, receiverRole: next.role ?? 'end of work' }
  }
  return { producerRole: producer, receiverRole: 'end of work' }
}

function roleName(key: StandardResponsibilityKey): string {
  return STANDARD_RESPONSIBILITIES.find((item) => item.key === key)?.name ?? 'Owner'
}

function unresolved(key: StandardResponsibilityKey, responsibilityId: string | null = null): ResolvedArtifactOwner {
  return {
    ownerUserId: null,
    name: null,
    email: null,
    responsibilityId,
    responsibilityKey: key,
    roleName: roleName(key),
    source: 'unresolved',
    repairNeeded: true,
  }
}

/**
 * Resolve the one accountable person for a stage's artifacts from the existing
 * responsibility model: the explicit assignee of the mapped role, else the
 * project Owners (flagged), else `repair_needed`. Never guesses and never
 * propagates an unseeded-project error into a run.
 */
export async function resolveArtifactOwner(projectId: string, stage: string): Promise<ResolvedArtifactOwner> {
  const key = responsibilityKeyForStage(stage)
  let resolution
  try {
    resolution = await resolveResponsibility(projectId, key)
  } catch (error) {
    if (error instanceof ResponsibilityError && error.code === 'not_found') {
      // Legacy project whose standard responsibilities were never seeded: repair
      // it once, then resolve; a failure to repair is surfaced, not thrown.
      try {
        await seedProjectResponsibilities(projectId)
        resolution = await resolveResponsibility(projectId, key)
      } catch {
        return unresolved(key)
      }
    } else {
      return unresolved(key)
    }
  }
  const primary = resolution.assignees.find((item) => item.primary) ?? resolution.assignees[0]
  if (resolution.status === 'unresolved' || resolution.repairNeeded || !primary) return unresolved(key, resolution.responsibilityId ?? null)
  return {
    ownerUserId: primary.userId,
    name: primary.name,
    email: primary.email,
    responsibilityId: resolution.responsibilityId ?? null,
    responsibilityKey: resolution.responsibilityKey ?? key,
    roleName: roleName((resolution.responsibilityKey as StandardResponsibilityKey) ?? key),
    source: resolution.status === 'owner-fallback' ? 'owner-fallback' : 'explicit',
    repairNeeded: false,
  }
}

/**
 * The project Owner as an automatic attribution (016-owner-fallback): the
 * eligible Owner resolved through the existing seed-and-retry path, labelled
 * `owner-fallback` because the attribution is automatic. An unresolved Owner
 * stays repair-needed; no owner is invented.
 */
export async function resolveOwnerFallback(projectId: string): Promise<ResolvedArtifactOwner> {
  const resolved = await resolveArtifactOwner(projectId, 'owner')
  if (resolved.repairNeeded || !resolved.ownerUserId) return resolved
  return { ...resolved, responsibilityKey: 'owner', roleName: roleName('owner'), source: 'owner-fallback' }
}

/**
 * The implementation change sets for a stage, one per targeted repository,
 * keyed `<repo>@<branch>`. Local git state is optional: when it is unavailable
 * the change set is skipped, never failed (FR-001/006).
 */
export async function changeSetRefs(input: { repoTargets?: RepoTarget[] }): Promise<ChangeSetRef[]> {
  const refs: ChangeSetRef[] = []
  for (const target of input.repoTargets ?? []) {
    let branch = target.branch?.trim() ?? ''
    if (!branch && target.localPath) {
      branch = await currentBranch(target.localPath).catch(() => '')
    }
    if (!branch) continue
    const repo = target.label || target.githubRepo || target.localPath || 'repo'
    refs.push({ repo, branch, path: `${repo}@${branch}`, label: `${repo} @ ${branch}`, version: branch })
  }
  return refs
}
