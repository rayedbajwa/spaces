import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { chromium, type Browser, type Page } from 'playwright'
import { getDb } from '../src/lib/db'
import { addRepo, createProject } from '../src/lib/project-registry'
import { loadProjectSetups, markInterruptedSetups, recordProjectSetup, stayAwake } from '../src/lib/project-setup'
import { startProjectOnboarding } from '../src/lib/project-onboarding'
import { SESSION_COOKIE } from '../src/lib/auth'
import { createGuardrailsPageFixture } from './helpers/guardrails-page'

setDefaultTimeout(60_000)

if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('/ms-playwright')) process.env.PLAYWRIGHT_BROWSERS_PATH = '/ms-playwright'

/** A project whose setup failed offers setup, not specify, as its first step. */
let fixture: Awaited<ReturnType<typeof createGuardrailsPageFixture>>
let browser: Browser
let page: Page
let workDir: string
let cookie: string
let project: Awaited<ReturnType<typeof createProject>>
const errors: string[] = []

type Card = { projectNamespace: string; status: string; settingUp?: boolean; recommendedAction?: { step: string; label: string; reason: string } }
async function card(): Promise<Card> {
  const board = await (await fetch(`${fixture.baseUrl}/api/board`, { headers: { cookie } })).json() as { columns: Array<{ cards: Card[] }> }
  return board.columns.flatMap((c) => c.cards).find((c) => c.projectNamespace === project.slug)!
}

beforeAll(async () => {
  fixture = await createGuardrailsPageFixture()
  cookie = await fixture.cookieFor(fixture.users.owner, fixture.teamId)
  workDir = mkdtempSync(path.join(tmpdir(), 'project-setup-'))
  mkdirSync(path.join(workDir, '.specify'))
  const suffix = randomUUID().slice(0, 8)
  project = await createProject({ name: `Setup ${suffix}`, slug: `setup-${suffix}`, teamId: fixture.teamId, createdBy: fixture.users.owner })
  await addRepo({ projectId: project.projectId, label: 'app', kind: 'local', localPath: workDir, isPrimary: true })
  browser = await chromium.launch({ channel: process.env.E2E_CHROME_CHANNEL })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addCookies([{ name: SESSION_COOKIE, value: await fixture.sessionTokenFor(fixture.users.owner, fixture.teamId), url: fixture.baseUrl }])
  page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
})

afterAll(async () => {
  await browser?.close()
  if (project) await getDb()`DELETE FROM projects WHERE project_id = ${project.projectId}`
  if (workDir) rmSync(workDir, { recursive: true, force: true })
  await fixture?.stop()
})

describe('a setup that failed', () => {
  test('is the first step until it worked', async () => {
    expect((await card()).recommendedAction?.step).not.toBe('setup')
    await recordProjectSetup(project.projectId, { status: 'error', failed: ['Learning more about the project'], error: 'API key expired.' })
    const failed = await card()
    expect(failed.status).toBe('backlog')
    expect(failed.recommendedAction).toMatchObject({ step: 'setup', label: 'Rerun setup' })
    expect(failed.recommendedAction!.reason).toContain('API key expired')
    await recordProjectSetup(project.projectId, { status: 'running' })
    const running = await card()
    expect(running.settingUp).toBe(true)
    expect(running.recommendedAction).toBeUndefined()
    await recordProjectSetup(project.projectId, { status: 'ready' })
    const ready = await card()
    expect(ready.settingUp).toBeUndefined()
    expect(ready.recommendedAction?.step).not.toBe('setup')
  })

  test('counts as interrupted when the process running it stopped', async () => {
    await recordProjectSetup(project.projectId, { status: 'running' })
    expect(await markInterruptedSetups(project.projectId)).toBe(1)
    expect((await loadProjectSetups([project.projectId])).get(project.projectId)?.status).toBe('interrupted')
    expect((await card()).recommendedAction!.reason).toContain('interrupted')
  })

  test('is recorded when the setup itself stops', async () => {
    const empty = await createProject({ name: 'No code', slug: `no-code-${randomUUID().slice(0, 8)}`, teamId: fixture.teamId, createdBy: fixture.users.owner })
    try {
      await startProjectOnboarding(empty)
      const setup = (await loadProjectSetups([empty.projectId])).get(empty.projectId)
      expect(setup).toMatchObject({ status: 'error', error: 'No repository with a local path to onboard.' })
    } finally {
      await getDb()`DELETE FROM projects WHERE project_id = ${empty.projectId}`
    }
  })

  test('keeps its worker awake while it runs, and not after', async () => {
    const sql = getDb()
    const seen = async () => Date.parse(String((await sql<Array<{ at: Date }>>`SELECT last_seen_at AS at FROM project_workers WHERE project_id = ${project.projectId}`)[0]!.at))
    await sql`INSERT INTO project_workers (project_id, last_seen_at) VALUES (${project.projectId}, now() - interval '1 hour') ON CONFLICT (project_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at`
    const old = await seen()
    const stop = stayAwake(project.projectId, 1_000)
    await Bun.sleep(300)
    const first = await seen()
    expect(first).toBeGreaterThan(old)
    await Bun.sleep(2_000)
    const second = await seen()
    expect(second).toBeGreaterThan(first)
    stop()
    await Bun.sleep(100)
    const last = await seen()
    await Bun.sleep(1_500)
    expect(await seen()).toBe(last)
    await sql`DELETE FROM project_workers WHERE project_id = ${project.projectId}`
  })

  test('a long intent takes two lines on the board, not the whole page', async () => {
    const long = `Make "Create an account" visible on the sign-in screen **Problem** ${'Every call to action points at the sign-in page. '.repeat(60)}`
    await page.route('**/api/board', async (route) => {
      const response = await route.fetch()
      const board = await response.json() as { columns: Array<{ cards: Array<{ projectNamespace: string; feature?: string }> }> }
      for (const c of board.columns.flatMap((col) => col.cards)) if (c.projectNamespace === project.slug) c.feature = long
      await route.fulfill({ response, json: board })
    })
    await page.goto(fixture.baseUrl)
    for (const view of ['List', 'Board']) {
      await page.getByRole('tab', { name: view, exact: true }).first().click({ timeout: 8_000 })
      const headline = page.locator('.intent-headline').first()
      await headline.waitFor({ timeout: 8_000 })
      expect(await headline.innerText()).toBe('Make "Create an account" visible on the sign-in screen')
      expect((await headline.boundingBox())!.height).toBeLessThan(50)
      if (process.env.SETUP_SHOTS) await page.screenshot({ path: path.join(process.env.SETUP_SHOTS, `intent-${view}.png`) })
    }
    await page.unroute('**/api/board')
  })

  test('reruns from the project page', async () => {
    await recordProjectSetup(project.projectId, { status: 'error', failed: ['Learning more about the project'], error: 'API key expired.' })
    // The setup itself needs a model: answer for it, the way the server does.
    let posts = 0
    await page.route('**/api/projects/*/onboarding', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      posts += 1
      expect(route.request().url()).toContain(project.projectId)
      await recordProjectSetup(project.projectId, { status: 'running' })
      await route.fulfill({ status: 202, json: { projectId: project.projectId, status: 'running', steps: [], runnable: false } })
    })
    await page.goto(`${fixture.baseUrl}/spaces/${project.code}`)
    const banner = page.locator('.recommended-banner')
    await banner.getByText('Next step: Rerun setup').waitFor()
    if (process.env.SETUP_SHOTS) await page.screenshot({ path: path.join(process.env.SETUP_SHOTS, 'setup-failed.png') })
    await banner.getByRole('button', { name: 'Rerun setup' }).click()
    await banner.getByText('Setting up the project').waitFor()
    if (process.env.SETUP_SHOTS) await page.screenshot({ path: path.join(process.env.SETUP_SHOTS, 'setup-running.png') })
    expect(posts).toBe(1)
    expect(errors).toEqual([])
  })
})
