import { describe, expect, test } from 'bun:test'
import { describeCatalogModel, generationOf, sizeHintOf, type CatalogModel } from '../src/lib/model-catalog'
import { DEFAULT_POLICY, computeTierRouting, normalizePolicy } from '../src/lib/model-policy'

// A fake OpenAI-like catalog: two generations, small/mid/large variants and a premium "pro".
function fake(provider: string, id: string, input: number, output: number, extra: Partial<Parameters<typeof describeCatalogModel>[0]> = {}): CatalogModel {
  return describeCatalogModel({ provider, id, name: id, reasoning: true, cost: { input, output, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200_000, maxTokens: 32_000, input: ['text'], ...extra })
}

const catalog: CatalogModel[] = [
  fake('openai', 'gpt-5.4-nano', 0.1, 0.4),
  fake('openai', 'gpt-5.4-mini', 0.4, 1.6),
  fake('openai', 'gpt-5.4', 2.5, 15),
  fake('openai', 'gpt-5.5', 3, 18),
  fake('openai', 'gpt-5.5-pro', 30, 120),
  fake('openai', 'gpt-4.1', 2, 8), // previous generation → excluded
  fake('openai', 'text-embedding-3-small', 0.02, 0), // not a chat model
  fake('openai', 'gpt-5.4-2026-01-01', 2.5, 15), // dated snapshot
  fake('anthropic', 'claude-haiku-4-5', 1, 5),
  fake('anthropic', 'claude-sonnet-4-5', 3, 15),
  fake('anthropic', 'claude-opus-4-7', 5, 25),
]

const openRouterCatalog: CatalogModel[] = [
  fake('openrouter', 'anthropic/claude-haiku-4.5', 1, 5),
  fake('openrouter', 'anthropic/claude-haiku-4.5:batch', 0.5, 2.5),
  fake('openrouter', 'anthropic/claude-sonnet-4.6', 3, 15),
  fake('openrouter', 'anthropic/claude-sonnet-5', 2, 10),
  fake('openrouter', 'anthropic/claude-opus-5', 5, 25),
  fake('openrouter', 'openai/gpt-5.5-mini', 0.4, 1.6),
  fake('openrouter', 'openai/gpt-5.5', 3, 18),
  fake('openrouter', 'qwen/qwen3-coder', 0.2, 0.8),
  fake('openrouter', 'openrouter/auto', 1, 1),
]

describe('catalog hints', () => {
  test('generation and size are parsed from ids', () => {
    expect(generationOf('gpt-5.4-mini')).toBe(5.4)
    expect(generationOf('claude-opus-4-7')).toBe(4.7)
    expect(generationOf('anthropic/claude-sonnet-4.5')).toBe(4.5)
    expect(generationOf('gpt-5')).toBe(5)
    expect(sizeHintOf('gpt-5.4-nano')).toBe('small')
    expect(sizeHintOf('claude-opus-4-7')).toBe('large')
    expect(sizeHintOf('claude-fable-5-1')).toBe('large')
    expect(sizeHintOf('gpt-5.5-pro')).toBe('large')
    expect(sizeHintOf('gpt-5.4')).toBeUndefined()
  })

  test('non-chat, snapshot and legacy models are excluded from routing', () => {
    const byId = Object.fromEntries(catalog.map((m) => [m.id, m.excluded]))
    expect(byId['text-embedding-3-small']).toBeDefined()
    expect(byId['gpt-5.4-2026-01-01']).toBeDefined()
    expect(byId['gpt-4.1']).toBeDefined()
    expect(byId['gpt-5.4']).toBeUndefined()
  })
})

describe('computeTierRouting', () => {
  test('balanced OpenAI: cheapest / mid / most capable non-premium', () => {
    const r = computeTierRouting(catalog, DEFAULT_POLICY, ['openai'])
    expect(r.provider).toBe('openai')
    expect(r.tiers.small).toBe('openai/gpt-5.4-nano')
    expect(r.tiers.medium).toBe('openai/gpt-5.5') // the base model of the newest line
    expect(r.tiers.large).toBe('openai/gpt-5.5')  // nothing non-premium above it
    expect(r.candidates.some((c) => c.id === 'gpt-4.1')).toBe(false)
  })

  test('cost preference collapses large onto medium and never picks premium', () => {
    const r = computeTierRouting(catalog, { ...DEFAULT_POLICY, preference: 'cost', allowPremium: true }, ['openai'])
    expect(r.tiers.small).toBe('openai/gpt-5.4-nano')
    expect(r.tiers.medium).toBe('openai/gpt-5.4') // cheapest base overall
    expect(r.tiers.large).toBe(r.tiers.medium)
    expect(r.tiers.large).not.toContain('pro')
  })

  test('quality preference with premium allowed reaches the pro model', () => {
    const r = computeTierRouting(catalog, { ...DEFAULT_POLICY, preference: 'quality', allowPremium: true }, ['openai'])
    expect(r.tiers.large).toBe('openai/gpt-5.5-pro')
    expect(r.tiers.medium).toBe('openai/gpt-5.5')
    expect(r.tiers.small).toBe('openai/gpt-5.5') // quality lifts small to a base model
  })

  test('provider order picks the first configured provider', () => {
    const r = computeTierRouting(catalog, DEFAULT_POLICY, ['openai', 'anthropic'])
    expect(r.provider).toBe('anthropic')
    expect(r.tiers).toEqual({ small: 'anthropic/claude-haiku-4-5', medium: 'anthropic/claude-sonnet-4-5', large: 'anthropic/claude-opus-4-7' })
  })

  test('OpenRouter tiers are concrete models from one vendor, never its auto-router', () => {
    const r = computeTierRouting(openRouterCatalog, { ...DEFAULT_POLICY, providerOrder: ['openrouter', 'anthropic', 'openai'] }, ['openrouter', 'openai'])
    expect(r.provider).toBe('openrouter')
    expect(r.tiers).toEqual({ small: 'openrouter/anthropic/claude-haiku-4.5', medium: 'openrouter/anthropic/claude-sonnet-5', large: 'openrouter/anthropic/claude-opus-5' })
    expect(r.candidates.every((c) => c.id.startsWith('anthropic/') && !c.id.endsWith(':batch'))).toBe(true)
  })

  test('OpenRouter follows the provider order to pick the vendor', () => {
    const r = computeTierRouting(openRouterCatalog, { ...DEFAULT_POLICY, providerOrder: ['openrouter', 'openai', 'anthropic'] }, ['openrouter'])
    expect(r.tiers).toEqual({ small: 'openrouter/openai/gpt-5.5-mini', medium: 'openrouter/openai/gpt-5.5', large: 'openrouter/openai/gpt-5.5' })
  })

  test('a chosen OpenRouter vendor wins over the provider order', () => {
    const r = computeTierRouting(openRouterCatalog, { ...DEFAULT_POLICY, providerOrder: ['openrouter', 'anthropic', 'openai'], openRouterVendor: 'openai' }, ['openrouter'])
    expect(r.vendor).toBe('openai')
    expect(r.tiers.medium).toBe('openrouter/openai/gpt-5.5')
  })

  test('OpenRouter routing lists its vendors and lets a tier pin any of its models', () => {
    const r = computeTierRouting(openRouterCatalog, { ...DEFAULT_POLICY, providerOrder: ['openrouter', 'anthropic', 'openai'] }, ['openrouter'])
    expect(r.vendors).toEqual([{ id: 'anthropic', models: 4 }, { id: 'openai', models: 2 }, { id: 'qwen', models: 1 }])
    const pins = r.pinOptions.map((p) => p.spec)
    expect(pins).toContain('openrouter/qwen/qwen3-coder')
    expect(pins).toContain('openrouter/openai/gpt-5.5')
    expect(pins).not.toContain('openrouter/anthropic/claude-haiku-4.5:batch')
  })

  test('normalizePolicy keeps a sane vendor id and drops junk', () => {
    expect(normalizePolicy({ openRouterVendor: ' Google ' }).openRouterVendor).toBe('google')
    expect(normalizePolicy({ openRouterVendor: '../etc' }).openRouterVendor).toBeUndefined()
    expect(normalizePolicy({}).openRouterVendor).toBeUndefined()
  })

  test('OpenRouter ids are excluded by their model name, not the vendor prefix', () => {
    expect(fake('openrouter', 'openai/o3', 2, 8).excluded).toBe('previous generation')
    expect(fake('openrouter', 'openai/gpt-5.5:batch', 1.5, 9).excluded).toContain('OpenRouter variant')
  })

  test('overrides pin a tier and are reported as such', () => {
    const r = computeTierRouting(catalog, { ...DEFAULT_POLICY, overrides: { large: 'openai/gpt-5.5-pro' } }, ['openai'])
    expect(r.tiers.large).toBe('openai/gpt-5.5-pro')
    expect(r.reasons.large).toContain('pinned')
  })

  test('no provider key → empty tiers with a reason', () => {
    const r = computeTierRouting(catalog, DEFAULT_POLICY, [])
    expect(r.provider).toBeNull()
    expect(r.reasons.medium).toContain('no provider key')
  })

  test('normalizePolicy fills defaults and drops junk', () => {
    const p = normalizePolicy({ preference: 'weird' as never, providerOrder: ['openai', 'bogus' as never], overrides: { small: '  ', medium: 'x/y' } })
    expect(p.preference).toBe('balanced')
    expect(p.providerOrder).toEqual(['openai', 'anthropic', 'openrouter'])
    expect(p.overrides).toEqual({ medium: 'x/y' })
  })
})
