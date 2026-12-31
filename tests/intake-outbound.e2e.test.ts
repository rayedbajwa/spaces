import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { chromium, type Browser, type BrowserContext } from 'playwright'
import { getDb } from '../src/lib/db'
import { upsertIntakeItem } from '../src/lib/intake-store'
import { upsertSubscription } from '../src/lib/outbound-store'
import { linkSlackIdentity } from '../src/lib/slack-identity'
import { createApprovalFixture } from './helpers/approval-fixture'

// Prefer the machine's bundled Chromium when present; on CI `bun run setup:browsers`
// installs it into Playwright's default cache.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('/ms-playwright')) process.env.PLAYWRIGHT_BROWSERS_PATH = '/ms-playwright'

setDefaultTimeout(60_000)

/**
 * Browser coverage for the 012 surfaces that have UI tasks (US1/US2 Intake
 * queue, US4 outbound configuration, US3 Slack identity confirmation). External
 * HTTP (Slack, Datadog, issue trackers) is never called; the fixture starts the
 * real server on its own port and seeds the data through the store APIs.
 *
 * `bun run build:web` must have run so `public/` carries these routes (CI builds
 * before tests; the quickstart runs it in step 1).
 */
const fixture = await createApprovalFixture({ port: 3371 })
const { baseUrl, orgA, users, teamA } = fixture

const suffix = randomUUID().slice(0, 8)
const sourceLabel = `E2E Jira ${suffix}`
const item = await upsertIntakeItem({
  orgId: orgA,
  source: 'datadog',
  externalRef: `alert-${suffix}`,
  title: `E2E CPU saturation ${suffix}`,
  summary: 'CPU above 95% for 10 minutes',
  priority: 'urgent',
})
const subscription = await upsertSubscription({
  orgId: orgA,
  eventKind: 'run_failed',
  targetKind: 'slack',
  action: 'post_message',
  targetConfig: { channel: '#spaces-e2e' },
})
const pending = await linkSlackIdentity({ orgId: orgA, slackTeamId: `T-${suffix}`, slackUserId: `U-${suffix}`, email: null })
const slackToken = pending.token!

let browser: Browser
let context: BrowserContext

beforeAll(async () => {
  browser = await chromium.launch()
  context = await browser.newContext()
  await context.addCookies([{ name: 'spaces_session', value: await fixture.sessionTokenFor(users.ownerA, teamA), url: baseUrl }])
})

afterAll(async () => {
  await browser?.close().catch(() => undefined)
  await getDb()`DELETE FROM intake_items WHERE intake_id = ${item.intakeId}`.catch(() => undefined)
  await getDb()`DELETE FROM intake_sources WHERE org_id = ${orgA} AND label = ${sourceLabel}`.catch(() => undefined)
  await getDb()`DELETE FROM outbound_subscriptions WHERE subscription_id = ${subscription.subscriptionId}`.catch(() => undefined)
  await getDb()`DELETE FROM slack_identity_links WHERE link_id = ${pending.link.linkId}`.catch(() => undefined)
  await fixture.stop()
})

describe('intake queue', () => {
  test('renders the prioritized item with its source health and triage controls', async () => {
    const page = await context.newPage()
    await page.goto(`${baseUrl}/integrations/intake`, { waitUntil: 'domcontentloaded' })
    await page.getByText(`E2E CPU saturation ${suffix}`).first().waitFor({ timeout: 60_000 })
    expect(await page.locator('.intake-sources').count()).toBe(1)
    // It is a sub-page of Integrations, inside the app shell (header + nav).
    expect(await page.locator('.topstrip').count()).toBe(1)
    expect(await page.locator('.sidebar-nav').count()).toBe(1)
    expect(await page.locator('.intake-item.priority-urgent').count()).toBeGreaterThanOrEqual(1)
    // The triage controls for the queued item (US2) are present.
    expect(await page.getByRole('button', { name: 'Dismiss' }).count()).toBeGreaterThanOrEqual(1)
    expect(await page.getByLabel('Convert to').count()).toBeGreaterThanOrEqual(1)
    await page.close()
  })

  test('an admin can add a watched source through the UI and it appears with health', async () => {
    const page = await context.newPage()
    await page.goto(`${baseUrl}/integrations/intake`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add source' }).click()
    const form = page.locator('.intake-sources .intake-source-form')
    await form.locator('select').selectOption('jira')
    await form.locator('input').nth(0).fill(sourceLabel)
    await form.locator('input').nth(1).fill(`OPS-${suffix}`)
    await page.getByRole('button', { name: 'Add watched scope' }).click()
    await page.getByText(sourceLabel).first().waitFor({ timeout: 60_000 })
    const [row] = await getDb()<Array<{ kind: string; scopeKey: string; enabled: boolean }>>`
      SELECT kind, scope_key AS "scopeKey", enabled FROM intake_sources WHERE org_id = ${orgA} AND label = ${sourceLabel}
    `
    expect(row?.kind).toBe('jira')
    expect(row?.scopeKey).toBe(`OPS-${suffix}`)
    expect(row?.enabled).toBe(true)
    // Edit it: the form opens filled in, and the same source changes.
    await page.getByRole('button', { name: `Edit ${sourceLabel}` }).click()
    expect(await form.locator('input').nth(1).inputValue()).toBe(`OPS-${suffix}`)
    await form.locator('input').nth(1).fill(`OPS-${suffix}, ENG`)
    if (process.env.FLOW_SHOT) await page.screenshot({ path: `${process.env.FLOW_SHOT}-edit.png` })
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Jira source saved').waitFor()
    const edited = await getDb()`SELECT config_json AS config FROM intake_sources WHERE org_id = ${orgA} AND label = ${sourceLabel}`
    expect(edited.map((r) => r.config)).toEqual([{ projects: [`OPS-${suffix}`, 'ENG'] }])
    // Disable it from the row and confirm the state persists.
    await page.getByRole('button', { name: 'Disable' }).first().click()
    await page.getByText('disabled').first().waitFor({ timeout: 60_000 })
    await page.close()
  })
})

describe('automation', () => {
  test('an admin switches it on and off, and sees what it decided', async () => {
    const page = await context.newPage()
    try {
      await getDb()`UPDATE intake_items SET autopilot_json = ${getDb().json({ action: 'ask', projectId: null, workKind: 'bugfix', priority: 'urgent', reason: 'No project clearly fits.' })} WHERE intake_id = ${item.intakeId}`
      await page.goto(`${baseUrl}/integrations/intake`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Needs you').waitFor()
      const toggle = page.getByRole('switch', { name: 'Work the inbox automatically' })
      expect(await toggle.getAttribute('aria-checked')).toBe('false')
      await toggle.click()
      await page.getByText('of up to 5 in the last 24 hours').waitFor()
      if (process.env.FLOW_SHOT) await page.screenshot({ path: `${process.env.FLOW_SHOT}-auto.png`, fullPage: true })
      expect((await getDb()`SELECT enabled, start_work FROM intake_autopilot WHERE org_id = ${orgA}`)[0]).toMatchObject({ enabled: true, start_work: true })
      await toggle.click()
      await page.getByText('AI picks the project').waitFor()
      expect((await getDb()`SELECT enabled FROM intake_autopilot WHERE org_id = ${orgA}`)[0]!.enabled).toBe(false)
    } finally {
      await getDb()`DELETE FROM intake_autopilot WHERE org_id = ${orgA}`
      await page.close()
    }
  })
})

describe('flows', () => {
  test('an admin creates a flow that starts work by itself, then turns it off', async () => {
    const page = await context.newPage()
    const name = `E2E flow ${suffix}`
    const saved = async () => (await getDb()`SELECT * FROM intake_routing_rules WHERE org_id = ${orgA} AND label = ${name}`)[0]
    try {
      await page.goto(`${baseUrl}/integrations/intake`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: 'New flow' }).click()
      const form = page.locator('.intake-flows form')
      await form.getByLabel('Name').fill(name)
      await form.getByLabel('When a ticket arrives from').selectOption('github')
      await form.getByLabel('In repo').fill('acme/web')
      await form.getByLabel('With label').fill('agent-idea, ready')
      await form.getByLabel('Send it to').selectOption(fixture.projectA.projectId)
      await form.locator('select[name=start]').selectOption('auto')
      await form.getByLabel('Most it may start a day').fill('2')
      if (process.env.FLOW_SHOT) await page.screenshot({ path: `${process.env.FLOW_SHOT}-form.png` })
      await form.getByRole('button', { name: 'Save flow' }).click()
      const row = page.locator('.intake-flow', { hasText: name })
      await row.waitFor()
      if (process.env.FLOW_SHOT) await page.screenshot({ path: `${process.env.FLOW_SHOT}-list.png` })
      expect(await row.innerText()).toContain('acme/web, label agent-idea or ready')
      expect(await saved()).toMatchObject({ enabled: true, auto_start: true, work_kind: 'auto', daily_limit: 2, target_project_id: fixture.projectA.projectId, match_json: { source: ['github'], scope: ['acme/web'], labels: ['agent-idea', 'ready'] } })
      await row.getByRole('button', { name: 'Turn off' }).click()
      await row.getByRole('button', { name: 'Turn on' }).waitFor()
      expect(await saved()).toMatchObject({ enabled: false, auto_start: true })
    } finally {
      await getDb()`DELETE FROM intake_routing_rules WHERE org_id = ${orgA} AND label = ${name}`
      await page.close()
    }
  })
})

describe('outbound configuration', () => {
  test('shows the saved subscription and exposes the add form', async () => {
    const page = await context.newPage()
    await page.goto(`${baseUrl}/integrations/outbound`, { waitUntil: 'domcontentloaded' })
    await page.getByText('#spaces-e2e').first().waitFor({ timeout: 60_000 })
    expect(await page.locator('.outbound-row').count()).toBeGreaterThanOrEqual(1)
    expect(await page.getByRole('button', { name: 'Save' }).count()).toBe(1)
    // It is a sub-page of Integrations, inside the app shell (header + nav).
    expect(await page.locator('.topstrip').count()).toBe(1)
    expect(await page.locator('.sidebar-nav').count()).toBe(1)
    await page.close()
  })
})

describe('workflow surfaces live under Integrations', () => {
  test('Integrations guides setup and links Work inbox and Outbound updates', async () => {
    const page = await context.newPage()
    await page.goto(`${baseUrl}/organization?section=integrations`, { waitUntil: 'domcontentloaded' })
    const surfaces = page.locator('.work-surfaces')
    await surfaces.waitFor({ timeout: 60_000 })
    expect(await surfaces.getByRole('heading', { name: 'Work inbox' }).count()).toBe(1)
    expect(await surfaces.getByRole('heading', { name: 'Outbound updates' }).count()).toBe(1)
    expect(await surfaces.getByText(/Connect a source under Project Management/).count()).toBe(1)
    // They are sub-pages of Integrations, not top-level navigation entries.
    const navText = await page.locator('.sidebar-nav').innerText()
    expect(navText).not.toContain('Intake')
    expect(navText).not.toContain('Outbound')
    await surfaces.getByRole('button', { name: 'Open work inbox' }).click()
    await page.locator('.intake-sources').waitFor({ timeout: 60_000 })
    expect(new URL(page.url()).pathname).toBe('/integrations/intake')
    expect(await page.locator('.topstrip').count()).toBe(1)
    expect(await page.locator('.sidebar-nav').count()).toBe(1)
    await page.close()
  })
})

describe('datadog connection panel', () => {
  test('the monitoring category exposes a Datadog connect dialog', async () => {
    const page = await context.newPage()
    await page.goto(`${baseUrl}/organization?section=integrations`, { waitUntil: 'domcontentloaded' })
    const card = page.locator('.integration', { hasText: 'Datadog' }).first()
    await card.waitFor({ timeout: 60_000 })
    await card.getByRole('button', { name: 'Connect' }).click()
    await page.getByRole('heading', { name: 'Connect Datadog' }).waitFor({ timeout: 60_000 })
    expect(await page.getByPlaceholder('Datadog API key').count()).toBe(1)
    expect(await page.getByPlaceholder('Datadog application key').count()).toBe(1)
    await page.close()
  })
})

describe('slack identity confirmation', () => {
  test('a signed-in member confirms a pending link once', async () => {
    const page = await context.newPage()
    await page.goto(`${baseUrl}/slack-link/${encodeURIComponent(slackToken)}`, { waitUntil: 'domcontentloaded' })
    const verify = page.getByRole('button', { name: 'Verify my identity' })
    await verify.waitFor({ timeout: 60_000 })
    await verify.click()
    await page.getByText(/Your Slack identity is verified/).waitFor({ timeout: 60_000 })
    const [row] = await getDb()<Array<{ state: string; userId: string | null }>>`
      SELECT state, user_id AS "userId" FROM slack_identity_links WHERE link_id = ${pending.link.linkId}
    `
    expect(row?.state).toBe('verified')
    expect(row?.userId).toBe(users.ownerA)
    await page.close()
  })
})
