import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { closeDb, getDb } from '../src/lib/db'
import { createSession, SESSION_COOKIE } from '../src/lib/auth'
import { recordStageHandoffs, reassignArtifactOwner } from '../src/lib/artifact-handoff-store'
import { resolveArtifactOwner } from '../src/lib/artifact-ownership'
import { createHandoffFixture, type HandoffFixture } from './helpers/handoff-fixture'

setDefaultTimeout(120_000)

// Prefer the machine's bundled Chromium; CI installs into Playwright's cache.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('/ms-playwright')) process.env.PLAYWRIGHT_BROWSERS_PATH = '/ms-playwright'

const ROOT = path.resolve(import.meta.dir, '..')

async function waitForServer(baseUrl: string, timeoutMs = 60_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/auth/status`, { signal: AbortSignal.timeout(2_000) })
      if (res.ok) return true
    } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

async function startServer(port: number): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  const baseUrl = `http://127.0.0.1:${port}`
  const env: Record<string, string> = { ...(process.env as Record<string, string>) }
  delete env.AUTH_DISABLED
  env.PORT = String(port)
  const anthropicKey = ['ANTHROPIC', 'API', 'KEY'].join('_')
  env[anthropicKey] = process.env[anthropicKey] || 'artifact-e2e-dummy-key'
  const proc = Bun.spawn(['bun', 'run', 'src/server.ts'], { cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe' })
  if (!(await waitForServer(baseUrl))) { proc.kill(); throw new Error('artifact e2e server failed to start') }
  return { baseUrl, stop: async () => { proc.kill(); await proc.exited.catch(() => undefined) } }
}

let fx: HandoffFixture
let server: { baseUrl: string; stop: () => Promise<void> }
let browser: Browser
let context: BrowserContext
let ownerToken: string

beforeAll(async () => {
  server = await startServer(Number(process.env.ARTIFACT_E2E_PORT ?? '3132'))
  fx = await createHandoffFixture()
  await fx.assign('product-owner', [fx.users.productOwner])
  await fx.addDocument('spec.md', '# Spec\n\nThe e2e specification.')
  await recordStageHandoffs({
    runId: fx.runId, projectId: fx.projectId, stage: 'specify', stepId: 's', feature: fx.dirId,
    artifacts: [{ kind: 'document', path: 'spec.md', version: 'e2e-v1', label: 'Spec' }],
    owner: await resolveArtifactOwner(fx.projectId, 'specify'),
  })
  ownerToken = (await createSession(fx.users.productOwner, new Request('http://127.0.0.1/api/me'), fx.teamId)).token
  browser = await chromium.launch({ headless: true })
  context = await browser.newContext()
  await context.addCookies([{ name: SESSION_COOKIE, value: ownerToken, url: server.baseUrl }])
})

afterAll(async () => {
  await context?.close().catch(() => undefined)
  await browser?.close().catch(() => undefined)
  await server?.stop()
  await closeDb()
  await fx?.cleanup().catch(() => undefined)
})

async function openIntent(page: Page): Promise<void> {
  await page.goto(`${server.baseUrl}/spaces/${encodeURIComponent(fx.projectCode ?? fx.projectSlug)}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!document.querySelector('.project-page'), null, { timeout: 60_000 })
  // The Overview tab lists the intents; wait for the row rather than racing a
  // tab switch whose actionability checks lose to the page's polling re-renders.
  await page.waitForFunction(() => !!document.querySelector('.feature-title-link'), null, { timeout: 60_000 })
  await page.evaluate(() => { (document.querySelector('.feature-title-link') as HTMLElement | null)?.click() })
  await page.waitForFunction(() => !!document.querySelector('.intent-viewer'), null, { timeout: 60_000 })
  // Ensure a document (not History) is selected, then wait for its owner badge.
  await page.waitForFunction(() => !!document.querySelector('.intent-nav-item'), null, { timeout: 60_000 })
  if (!(await page.locator('.intent-doc-head').count())) {
    await page.locator('.intent-nav-item', { hasText: 'Spec' }).first().click({ force: true }).catch(() => undefined)
  }
  await page.waitForFunction(() => !!document.querySelector('.owner-badge'), null, { timeout: 60_000 })
}

describe('artifact hand-off viewer (Playwright)', () => {
  test('TC-E2E-001/TC-VIS-001/TC-VIS-009: shows the owner and records a decision from the viewer', async () => {
    const page = await context.newPage()
    try {
      await openIntent(page)
      const badge = page.locator('.owner-badge').first()
      await badge.waitFor({ state: 'attached', timeout: 60_000 })
      expect(await badge.textContent()).toContain('Product Owner')

      const card = page.locator('.handoff-card').first()
      await card.waitFor({ state: 'visible', timeout: 60_000 })
      await card.locator('input[type=radio]').first().check({ force: true })
      await card.getByRole('button', { name: /Record decision/i }).click({ force: true })
      await page.locator('.handoff-decision').first().waitFor({ state: 'visible', timeout: 60_000 })
      expect(await page.locator('.handoff-decision').first().textContent()).toContain('approve')
    } finally {
      await page.close()
    }
  })

  test('TC-VIS-009: a hand-off action link opens the focused intent viewer', async () => {
    const page = await context.newPage()
    try {
      const [handoff] = await getDb()<Array<{ handoffId: string }>>`
        SELECT handoff_id AS "handoffId" FROM artifact_handoffs WHERE run_id = ${fx.runId} ORDER BY created_at LIMIT 1`
      const url = `${server.baseUrl}/spaces/${encodeURIComponent(fx.projectCode ?? fx.projectSlug)}/intents/${encodeURIComponent(fx.dirId)}?handoff=${encodeURIComponent(handoff!.handoffId)}`
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!document.querySelector('.intent-viewer'), null, { timeout: 60_000 })
      await page.waitForFunction(() => !!document.querySelector('.owner-badge'), null, { timeout: 60_000 })
      expect(await page.locator('.owner-badge').first().isVisible()).toBe(true)
    } finally {
      await page.close()
    }
  })

  test('TC-E2E-003: the board shows a needs-an-owner item and clears it once resolved', async () => {
    const sql = getDb()
    // With no active Owner left, a stage with no explicit assignee resolves to
    // repair_needed instead of guessing a person.
    await sql`DELETE FROM team_members WHERE team_id = ${fx.teamId} AND user_id = ${fx.users.owner}`
    const [record] = await recordStageHandoffs({
      runId: fx.runId, projectId: fx.projectId, stage: 'verify', stepId: 'v-unowned', feature: fx.dirId,
      artifacts: [{ kind: 'document', path: 'verification-report.md', version: 'e2e-unowned', label: 'Verification report' }],
    })
    expect(record?.state).toBe('pending')

    const page = await context.newPage()
    try {
      await page.goto(`${server.baseUrl}/spaces/${encodeURIComponent(fx.projectCode ?? fx.projectSlug)}`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!document.querySelector('.project-page'), null, { timeout: 60_000 })
      const panel = page.locator('.owner-attention')
      await panel.waitFor({ state: 'visible', timeout: 60_000 })
      const toggle = panel.locator('.owner-attention-toggle')
      expect((await toggle.textContent())?.toLowerCase()).toContain('needs an owner')
      expect((await toggle.textContent()) ?? '').toContain('1')
      // The agent dock's backdrop can sit over the hero and swallow a real
      // pointer click; dispatching through the DOM still opens the panel.
      await toggle.evaluate((element) => (element as HTMLElement).click())
      await panel.locator('.owner-attention-panel').waitFor({ state: 'visible', timeout: 30_000 })
      expect(await panel.textContent()).toContain('Verification report')

      const [ownership] = await sql<Array<{ ownershipId: string }>>`
        SELECT ownership_id AS "ownershipId" FROM artifact_ownership
         WHERE project_id = ${fx.projectId} AND artifact_path = 'verification-report.md'`
      const reassigned = await reassignArtifactOwner({
        projectId: fx.projectId, ownershipId: ownership!.ownershipId,
        newOwnerUserId: fx.users.productOwner, actorUserId: fx.users.owner, reason: 'e2e repair',
      })
      expect(reassigned.ok).toBe(true)

      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!document.querySelector('.project-page'), null, { timeout: 60_000 })
      await page.waitForFunction(() => {
        const toggle = document.querySelector('.owner-attention-toggle')
        return !!toggle && !(toggle.textContent ?? '').toLowerCase().includes('needs an owner')
      }, null, { timeout: 60_000 })
      expect(await page.locator('.owner-attention').count()).toBe(1)
      expect((await page.locator('.owner-attention-toggle').textContent())?.toLowerCase()).toContain('hand-offs: 1')
    } finally {
      await page.close()
    }
  })
})
