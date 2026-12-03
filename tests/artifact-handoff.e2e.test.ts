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

  test('TC-E2E-004: a team owner bulk-assigns selected missing owners', async () => {
    const sql = getDb()
    const docs = [
      { path: 'bulk-one.md', label: 'Bulk one' },
      { path: 'bulk-two.md', label: 'Bulk two' },
    ]
    for (const doc of docs) {
      const version = await fx.addDocument(doc.path, `# ${doc.label}\n`)
      await sql`
        INSERT INTO artifact_ownership
          (ownership_id, project_id, org_id, intent_id, artifact_kind, artifact_path,
           artifact_version, artifact_label, owner_user_id, source, state, resolved_at, updated_at)
        VALUES
          (${randomUUID()}, ${fx.projectId}, ${fx.orgId}, ${fx.intentId}, 'document', ${doc.path},
           ${version}, ${doc.label}, NULL, NULL, 'repair_needed', NULL, now())
        ON CONFLICT (intent_id, artifact_kind, artifact_path) WHERE intent_id IS NOT NULL DO UPDATE
          SET owner_user_id = NULL, source = NULL, state = 'repair_needed', resolved_at = NULL, updated_at = now()`
    }

    const ownerToken = (await createSession(fx.users.owner, new Request('http://127.0.0.1/api/me'), fx.teamId)).token
    const ownerContext = await browser.newContext()
    await ownerContext.addCookies([{ name: SESSION_COOKIE, value: ownerToken, url: server.baseUrl }])
    const page = await ownerContext.newPage()
    try {
      await page.goto(`${server.baseUrl}/spaces/${encodeURIComponent(fx.projectCode ?? fx.projectSlug)}`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!document.querySelector('.project-page'), null, { timeout: 60_000 })
      const panel = page.locator('.owner-attention')
      await panel.waitFor({ state: 'visible', timeout: 60_000 })
      await panel.locator('.owner-attention-toggle').evaluate((element) => (element as HTMLElement).click())
      await panel.locator('.owner-attention-panel').waitFor({ state: 'visible', timeout: 30_000 })
      for (const [index, label] of ['Bulk one', 'Bulk two'].entries()) {
        const row = panel.locator('.owner-attention-row').filter({ hasText: label })
        await row.locator('input[type=checkbox]').evaluate((element) => (element as HTMLInputElement).click())
        await page.waitForFunction((expected) => document.querySelector('.owner-bulk-count')?.textContent === `${expected} selected`, index + 1)
      }
      expect(await panel.locator('.owner-bulk-count').textContent()).toBe('2 selected')
      await panel.locator('.owner-bulk-assign').evaluate((element) => (element as HTMLElement).click())

      const dialog = page.locator('.owner-assign')
      await dialog.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await dialog.locator('#owner-assign-title').textContent()).toContain('2 artifacts')
      await dialog.locator('.owner-assign-member').filter({ hasText: 'Product Owner' }).click()
      await dialog.getByRole('button', { name: /Set owner for 2/ }).click()
      await dialog.waitFor({ state: 'detached', timeout: 30_000 })
      await page.waitForFunction(() => {
        const rows = [...document.querySelectorAll('.owner-attention-row')].map((row) => row.textContent ?? '')
        return !rows.some((text) => text.includes('Bulk one') || text.includes('Bulk two'))
      }, null, { timeout: 30_000 })

      const rows = await sql<Array<{ state: string; source: string; ownerUserId: string }>>`
        SELECT state, source, owner_user_id AS "ownerUserId" FROM artifact_ownership
         WHERE project_id = ${fx.projectId} AND artifact_path IN ('bulk-one.md', 'bulk-two.md')`
      expect(rows.length).toBe(2)
      expect(rows.every((row) => row.state === 'owned' && row.source === 'explicit' && row.ownerUserId === fx.users.productOwner)).toBe(true)
      const [{ count }] = await sql<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM artifact_handoff_events e
          JOIN artifact_ownership o ON o.ownership_id = e.ownership_id
         WHERE o.project_id = ${fx.projectId} AND o.artifact_path IN ('bulk-one.md', 'bulk-two.md')
           AND e.action = 'reassigned' AND e.actor_user_id = ${fx.users.owner}`
      expect(count).toBe(2)
    } finally {
      await page.close()
      await ownerContext.close()
    }
  })

  test('TC-E2E-005: select-all follows the filter and skips stale ownership metadata', async () => {
    const sql = getDb()
    const docs = [
      { path: 'filter-alpha.md', label: 'Filter Alpha' },
      { path: 'filter-beta.md', label: 'Filter Beta' },
    ]
    for (const doc of docs) {
      const version = await fx.addDocument(doc.path, `# ${doc.label}\n`)
      await sql`
        INSERT INTO artifact_ownership
          (ownership_id, project_id, org_id, intent_id, artifact_kind, artifact_path,
           artifact_version, artifact_label, owner_user_id, source, state, resolved_at, updated_at)
        VALUES
          (${randomUUID()}, ${fx.projectId}, ${fx.orgId}, ${fx.intentId}, 'document', ${doc.path},
           ${version}, ${doc.label}, NULL, NULL, 'repair_needed', NULL, now())
        ON CONFLICT (intent_id, artifact_kind, artifact_path) WHERE intent_id IS NOT NULL DO UPDATE
          SET owner_user_id = NULL, source = NULL, state = 'repair_needed', resolved_at = NULL, updated_at = now()`
    }

    const ownerToken = (await createSession(fx.users.owner, new Request('http://127.0.0.1/api/me'), fx.teamId)).token
    const ownerContext = await browser.newContext()
    await ownerContext.addCookies([{ name: SESSION_COOKIE, value: ownerToken, url: server.baseUrl }])
    const page = await ownerContext.newPage()
    try {
      // Simulate a repair response cached across a deploy: one row has no
      // ownership id. It must stay visible but must not enter a selection.
      await page.route('**/api/projects/*/artifacts/repair-needed', async (route) => {
        const response = await route.fetch()
        const body = await response.json() as { items: Array<{ artifactPath: string; ownershipId?: string }> }
        const stale = body.items.find((item) => item.artifactPath === 'filter-beta.md')
        if (stale) delete stale.ownershipId
        await route.fulfill({ response, json: body })
      })
      await page.goto(`${server.baseUrl}/spaces/${encodeURIComponent(fx.projectCode ?? fx.projectSlug)}`, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !!document.querySelector('.project-page'), null, { timeout: 60_000 })
      const panel = page.locator('.owner-attention')
      await panel.waitFor({ state: 'visible', timeout: 60_000 })
      await panel.locator('.owner-attention-toggle').evaluate((element) => (element as HTMLElement).click())
      await panel.locator('.owner-attention-panel').waitFor({ state: 'visible', timeout: 30_000 })

      const betaRow = panel.locator('.owner-attention-row').filter({ hasText: 'Filter Beta' })
      expect(await betaRow.locator('input[type=checkbox]').isDisabled()).toBe(true)
      expect(await betaRow.locator('input[type=checkbox]').getAttribute('title')).toContain('Refresh')

      // Filtering narrows the selection: selecting all takes only the one
      // visible, valid row, never the stale or filtered-out row.
      await panel.locator('.owner-attention-search').fill('Filter Alpha')
      await page.waitForFunction(() => document.querySelectorAll('.owner-attention-groups .owner-attention-row').length === 1)
      await panel.locator('.owner-bulk-select input').evaluate((element) => (element as HTMLInputElement).click())
      await page.waitForFunction(() => document.querySelector('.owner-bulk-count')?.textContent === '1 selected')

      // Changing the filter clears the old selection; the stale row remains
      // visible but disabled, so it cannot trigger the old error.
      await panel.locator('.owner-attention-search').fill('')
      await page.waitForFunction(() => document.querySelector('.owner-bulk-count')?.textContent?.includes('0 selected') === true)
      expect(await betaRow.locator('input[type=checkbox]').isChecked()).toBe(false)
      expect((await panel.locator('.owner-bulk-count').textContent()) ?? '').toContain('1 needs refresh')

      // The master checkbox lines up with the row checkboxes and is not pushed
      // down by the global label margin.
      const masterBox = await panel.locator('.owner-bulk-select input').boundingBox()
      const rowBox = await panel.locator('.owner-row-check').first().boundingBox()
      expect(masterBox).toBeTruthy()
      expect(rowBox).toBeTruthy()
      expect(Math.abs(masterBox!.x - rowBox!.x)).toBeLessThanOrEqual(1)
      expect(await panel.locator('.owner-bulk-select').evaluate((element) => getComputedStyle(element).marginBottom)).toBe('0px')

      // Once fresh metadata arrives, the same select-all action includes both
      // filtered rows and the dialog opens with both ownership ids.
      await page.unroute('**/api/projects/*/artifacts/repair-needed')
      await panel.locator('.owner-attention-head-actions button').first().evaluate((element) => (element as HTMLElement).click())
      await page.waitForFunction(() => {
        const row = [...document.querySelectorAll('.owner-attention-row')].find((entry) => entry.textContent?.includes('Filter Beta'))
        return row?.querySelector('input')?.disabled === false
      }, null, { timeout: 30_000 })
      await panel.locator('.owner-attention-search').fill('Filter')
      await page.waitForFunction(() => document.querySelectorAll('.owner-attention-groups .owner-attention-row').length === 2)
      await panel.locator('.owner-bulk-select input').evaluate((element) => (element as HTMLInputElement).click())
      await page.waitForFunction(() => document.querySelector('.owner-bulk-count')?.textContent === '2 selected')
      await panel.locator('.owner-bulk-assign').evaluate((element) => (element as HTMLElement).click())
      const dialog = page.locator('.owner-assign')
      await dialog.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await dialog.locator('#owner-assign-title').textContent()).toContain('2 artifacts')
      await dialog.locator('.owner-assign-close').click()
    } finally {
      await page.close()
      await ownerContext.close()
      // Keep the fixture's later needs-owner count independent of this test.
      await sql`DELETE FROM artifact_handoff_events WHERE ownership_id IN (
        SELECT ownership_id FROM artifact_ownership
         WHERE project_id = ${fx.projectId} AND artifact_path IN ('filter-alpha.md', 'filter-beta.md'))`
      await sql`DELETE FROM artifact_ownership
        WHERE project_id = ${fx.projectId} AND artifact_path IN ('filter-alpha.md', 'filter-beta.md')`
      await sql`DELETE FROM intent_documents
        WHERE intent_id = ${fx.intentId} AND path IN ('filter-alpha.md', 'filter-beta.md')`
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
