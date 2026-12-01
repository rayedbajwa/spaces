import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { getDb } from '../src/lib/db'
import { artifactLabelFor, artifactStageFor, changeSetRefs, personasForStage, resolveArtifactOwner } from '../src/lib/artifact-ownership'
import type { PipelineTemplate } from '../src/lib/pipeline-template'
import { createHandoffFixture, type HandoffFixture } from './helpers/handoff-fixture'

function template(steps: PipelineTemplate['steps']): PipelineTemplate {
  return { name: 'test', version: 1, steps }
}

describe('artifact → stage mapping', () => {
  test('TC-OWN: maps each document to its producing stage', () => {
    expect(artifactStageFor('spec.md', 'implement')).toBe('specify')
    expect(artifactStageFor('plan.md', 'implement')).toBe('plan')
    expect(artifactStageFor('data-model.md', 'implement')).toBe('plan')
    expect(artifactStageFor('quickstart.md', 'implement')).toBe('plan')
    expect(artifactStageFor('contracts/api.md', 'implement')).toBe('plan')
    expect(artifactStageFor('research.md', 'implement')).toBe('research')
    expect(artifactStageFor('clarifications.md', 'implement')).toBe('clarify')
    expect(artifactStageFor('tasks.md', 'implement')).toBe('tasks')
    expect(artifactStageFor('test-plan.md', 'implement')).toBe('testplan')
    expect(artifactStageFor('parallel-workstreams.md', 'implement')).toBe('parallelize')
    expect(artifactStageFor('subagents/ws-1.md', 'implement')).toBe('implement')
    expect(artifactStageFor('code-review.md', 'implement')).toBe('review')
    expect(artifactStageFor('verification-report.md', 'implement')).toBe('verify')
    expect(artifactStageFor('delivery-report.md', 'implement')).toBe('deliver')
    expect(artifactStageFor('delivery-status.md', 'implement')).toBe('deliver')
  })

  test('TC-OWN-005: an unknown path falls back to the run stage, deterministically', () => {
    expect(artifactStageFor('notes.txt', 'implement')).toBe('implement')
    expect(artifactStageFor('weird/deep/file.md', 'plan')).toBe('plan')
  })

  test('TC-OWN-005: a full workspace path is normalized', () => {
    expect(artifactStageFor('specs/015-artifact-owner-handoff/spec.md', 'implement')).toBe('specify')
    expect(artifactStageFor('specs/015-artifact-owner-handoff/contracts/api.md', 'implement')).toBe('plan')
  })

  test('labels a document for the UI', () => {
    expect(artifactLabelFor('spec.md')).toBe('Spec')
    expect(artifactLabelFor('contracts/api.md')).toBe('Api')
    expect(artifactLabelFor('custom-thing.md')).toBe('Custom thing')
  })
})

describe('personas for a stage', () => {
  test('TC-HOF-002: records the producer and the next non-parallel receiver', () => {
    const t = template([
      { id: 's', stage: 'specify', role: 'product' },
      { id: 'p', stage: 'plan', role: 'architect' },
      { id: 'i', stage: 'implement', role: 'developer' },
    ])
    expect(personasForStage(t, 'specify')).toEqual({ producerRole: 'product', receiverRole: 'architect' })
    expect(personasForStage(t, 'plan')).toEqual({ producerRole: 'architect', receiverRole: 'developer' })
    expect(personasForStage(t, 'implement')).toEqual({ producerRole: 'developer', receiverRole: 'end of work' })
  })

  test('skips parallel steps when finding the receiver', () => {
    const t = template([
      { id: 's', stage: 'specify', role: 'product' },
      { id: 'par', stage: 'implement', role: 'developer', parallel: { source: 'parallel-workstreams.md' } },
      { id: 'r', stage: 'review', role: 'quality' },
    ])
    expect(personasForStage(t, 'specify').receiverRole).toBe('quality')
  })

  test('a successor that is a loop target ends the work rather than inventing a receiver', () => {
    const t = template([
      { id: 'plan', stage: 'plan', role: 'architect' },
      { id: 'impl', stage: 'implement', role: 'developer' },
      { id: 'rev', stage: 'review', role: 'quality', onComplete: { branch: [{ when: 'changes', goto: 'impl' }] } },
    ])
    expect(personasForStage(t, 'plan').receiverRole).toBe('end of work')
  })
})

describe('change-set refs', () => {
  test('TC-OWN-006: derives a `<repo>@<branch>` ref from an explicit branch', async () => {
    const refs = await changeSetRefs({ repoTargets: [{ label: 'spaces', branch: 'feat/x' }] })
    expect(refs).toEqual([{ repo: 'spaces', branch: 'feat/x', path: 'spaces@feat/x', label: 'spaces @ feat/x', version: 'feat/x' }])
  })

  test('skips, never fails, when no branch can be resolved', async () => {
    expect(await changeSetRefs({})).toEqual([])
    expect(await changeSetRefs({ repoTargets: [{ label: 'gone', localPath: '/nonexistent/path/xyz' }] })).toEqual([])
  })
})

describe('owner resolution', () => {
  let fixture: HandoffFixture
  beforeAll(async () => { fixture = await createHandoffFixture() })
  afterAll(async () => { await fixture.cleanup() })

  test('TC-OWN-001: resolves the explicit assignee of the mapped role', async () => {
    await fixture.assign('product-owner', [fixture.users.productOwner])
    const owner = await resolveArtifactOwner(fixture.projectId, 'specify')
    expect(owner.ownerUserId).toBe(fixture.users.productOwner)
    expect(owner.responsibilityKey).toBe('product-owner')
    expect(owner.source).toBe('explicit')
    expect(owner.repairNeeded).toBe(false)
  })

  test('TC-OWN-002/TC-OWN-004: an unassigned role falls back to the Owner, flagged', async () => {
    const owner = await resolveArtifactOwner(fixture.projectId, 'verify')
    expect(owner.source).toBe('owner-fallback')
    expect(owner.ownerUserId).toBe(fixture.users.owner)
    expect(owner.repairNeeded).toBe(false)
  })

  test('TC-OWN-003: no eligible Owner resolves to repair_needed with no guessed person', async () => {
    const deactivated = await getDb()`UPDATE responsibility_assignments SET is_active = false WHERE user_id = ${fixture.users.owner} AND is_active`
    void deactivated
    const owner = await resolveArtifactOwner(fixture.projectId, 'verify')
    expect(owner.repairNeeded).toBe(true)
    expect(owner.ownerUserId).toBeNull()
    expect(owner.source).toBe('unresolved')
  })
})
