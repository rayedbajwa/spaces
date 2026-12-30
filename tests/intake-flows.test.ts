import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { getDb } from '../src/lib/db'
import { runIntakeFlows, workKindOf } from '../src/lib/intake-flows'
import { listRoutingRules, replaceRoutingRules } from '../src/lib/intake-routing'
import { getIntakeItem, markRuleOverride, restoreIntakeItem, upsertIntakeItem } from '../src/lib/intake-store'
import { addRepo, removeRepo } from '../src/lib/project-registry'
import { createApprovalFixture } from './helpers/approval-fixture'

/** Flows start matching tickets from any source, one at a time per project, within a daily limit. */
const fixture = await createApprovalFixture({ withServer: false })
const { orgA, projectA, users } = fixture
const sql = getDb()
const repo = await addRepo({ projectId: projectA.projectId, label: 'flows-repo', kind: 'local', localPath: await mkdtemp(path.join(os.tmpdir(), 'intake-flows-')), isPrimary: true })
const made: string[] = []

const finishWork = async () => { await sql`DELETE FROM project_jobs WHERE project_id = ${projectA.projectId}` }
const ticket = async (over: Record<string, unknown> = {}) => {
  const item = await upsertIntakeItem({ orgId: orgA, source: 'linear', externalRef: `FLOW-${randomUUID().slice(0, 8)}`, title: `Flow ${randomUUID().slice(0, 6)}`, raw: { labels: ['ready'] }, ...over } as never)
  if (!made.includes(item.intakeId)) made.push(item.intakeId)
  return item
}
const flow = (over: Record<string, unknown> = {}) => replaceRoutingRules(orgA, [{ label: 'Ready', match: { labels: ['ready'] }, targetProjectId: projectA.projectId, autoStart: true, ...over }])
const state = async (id: string) => (await getIntakeItem(orgA, id))!.state

afterEach(async () => {
  const runs = await sql<Array<{ runId: string }>>`SELECT run_id AS "runId" FROM intake_work_links WHERE intake_id = ANY(${made}::uuid[]) AND run_id IS NOT NULL`
  await finishWork()
  await sql`DELETE FROM intake_items WHERE intake_id = ANY(${made}::uuid[])`
  if (runs.length) await sql`DELETE FROM pipeline_runs WHERE run_id = ANY(${runs.map((r) => r.runId)}::uuid[])`
  made.length = 0
  await replaceRoutingRules(orgA, [])
})
afterAll(async () => { await removeRepo(repo.repoId).catch(() => undefined); await fixture.stop() })

describe('intake flows', () => {
  test('starts tickets from different sources one at a time, most urgent first', async () => {
    await flow()
    const low = await ticket({ source: 'jira', priority: 'low' })
    const urgent = await ticket({ source: 'github', priority: 'urgent', raw: { labels: ['ready', 'bug'] } })
    const other = await ticket({ raw: { labels: ['later'] } })
    expect(await runIntakeFlows()).toEqual([urgent.intakeId])
    const [link] = await sql`SELECT work_kind, created_by FROM intake_work_links WHERE intake_id = ${urgent.intakeId}`
    expect(link).toMatchObject({ work_kind: 'bugfix', created_by: null })
    // The project is busy, which is waiting and not an error.
    expect(await runIntakeFlows()).toEqual([])
    expect((await listRoutingRules(orgA))[0]!.lastError).toBeNull()
    await finishWork()
    expect(await runIntakeFlows()).toEqual([low.intakeId])
    await finishWork()
    expect(await runIntakeFlows()).toEqual([])
    expect(await state(other.intakeId)).toBe('new')
  })

  test('stops at the daily limit', async () => {
    await flow({ dailyLimit: 1 })
    await ticket(); await ticket()
    expect(await runIntakeFlows()).toHaveLength(1)
    await finishWork()
    expect(await runIntakeFlows()).toEqual([])
  })

  test('leaves suggesting, switched off, overridden and restored tickets to a person', async () => {
    await flow({ autoStart: false })
    const item = await ticket()
    expect(await runIntakeFlows()).toEqual([])
    const [rule] = await listRoutingRules(orgA)
    await flow({ ruleId: rule!.ruleId, enabled: false })
    expect(await runIntakeFlows()).toEqual([])
    await flow({ ruleId: rule!.ruleId })
    const manual = await ticket({ priority: 'urgent' })
    await markRuleOverride({ orgId: orgA, intakeId: manual.intakeId, actorUserId: users.ownerA })
    expect(await runIntakeFlows()).toEqual([item.intakeId])
    await finishWork()
    await sql`UPDATE intake_items SET state = 'dismissed' WHERE intake_id = ${item.intakeId}`
    await restoreIntakeItem({ orgId: orgA, intakeId: item.intakeId })
    expect(await state(item.intakeId)).toBe('new')
    expect(await runIntakeFlows()).toEqual([])
  })

  test('picks a ticket up when its label is added later', async () => {
    await flow()
    const first = await ticket({ raw: { labels: [] } })
    expect(await runIntakeFlows()).toEqual([])
    await ticket({ externalRef: first.externalRef })
    expect(await runIntakeFlows()).toEqual([first.intakeId])
  })

  test('reads the kind of work from the ticket', () => {
    expect(workKindOf({ type: 'Bug' })).toBe('bugfix')
    expect(workKindOf({ labels: ['idea: fix'] })).toBe('bugfix')
    expect(workKindOf({ labels: ['debugging-tools', 'prefix'], type: 'Story' })).toBe('feature')
    expect(workKindOf(null)).toBe('feature')
  })

  // Last, because it takes the project's only repo away.
  test('says why a ticket could not start', async () => {
    await removeRepo(repo.repoId)
    await flow()
    const item = await ticket()
    expect(await runIntakeFlows()).toEqual([])
    expect(await state(item.intakeId)).toBe('new')
    expect((await listRoutingRules(orgA))[0]!.lastError).toBeTruthy()
  })
})
