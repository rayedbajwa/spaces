import { beforeEach, describe, expect, test } from 'bun:test'
import { loadOpenRouterLiveModels, mergeOpenRouterModels, registerOpenRouterLiveModels, resetOpenRouterLiveCache, toPiModel, type OpenRouterApiModel } from '../src/lib/openrouter-live'
import { describeCatalogModel, mergeLiveOpenRouter } from '../src/lib/model-catalog'

const api = (id: string, extra: Partial<OpenRouterApiModel> = {}): OpenRouterApiModel => ({
  id,
  name: id,
  context_length: 200_000,
  architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
  pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003' },
  top_provider: { context_length: 200_000, max_completion_tokens: 64_000 },
  supported_parameters: ['tools', 'reasoning'],
  ...extra,
})

const okFetch = (data: OpenRouterApiModel[]) => (async () => new Response(JSON.stringify({ data }))) as unknown as typeof fetch

beforeEach(() => resetOpenRouterLiveCache())

describe('OpenRouter live models', () => {
  test('prices are per million tokens; reasoning and image input are read from the listing', () => {
    expect(toPiModel(api('anthropic/claude-sonnet-9'))).toEqual({
      id: 'anthropic/claude-sonnet-9', name: 'anthropic/claude-sonnet-9', reasoning: true, input: ['text', 'image'],
      cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 0 }, contextWindow: 200_000, maxTokens: 64_000,
    })
  })

  test('models an agent cannot use are left out: no tools, no text output, no price', () => {
    expect(toPiModel(api('x/no-tools', { supported_parameters: ['reasoning'] }))).toBeUndefined()
    expect(toPiModel(api('x/image-out', { architecture: { input_modalities: ['text'], output_modalities: ['image'] } }))).toBeUndefined()
    expect(toPiModel(api('openrouter/auto', { pricing: { prompt: '-1', completion: '-1' } }))).toBeUndefined()
    expect(toPiModel(api('x/free', { pricing: { prompt: '0', completion: '0' } }))).toBeUndefined()
    expect(toPiModel(api('~google/gemini-latest'))).toBeUndefined()
  })

  test('the list is fetched once and cached', async () => {
    let calls = 0
    const f = (async () => { calls++; return new Response(JSON.stringify({ data: [api('a/one')] })) }) as unknown as typeof fetch
    expect((await loadOpenRouterLiveModels(f)).map((m) => m.id)).toEqual(['a/one'])
    await loadOpenRouterLiveModels(f)
    expect(calls).toBe(1)
  })

  test('an unreachable OpenRouter yields no live models instead of an error', async () => {
    const f = (async () => new Response('down', { status: 503 })) as unknown as typeof fetch
    expect(await loadOpenRouterLiveModels(f)).toEqual([])
  })

  test('new models borrow the transport of a built-in model of the same vendor; built-ins stay as they are', () => {
    const builtin = [
      { id: 'anthropic/claude-sonnet-5', api: 'anthropic-messages', baseUrl: 'https://openrouter.ai/api', compat: { forceAdaptiveThinking: true }, thinkingLevelMap: { high: 'high' } },
      { id: 'openai/gpt-5.5', api: 'openai-completions', baseUrl: 'https://openrouter.ai/api/v1' },
    ]
    const live = [toPiModel(api('anthropic/claude-sonnet-5'))!, toPiModel(api('anthropic/claude-sonnet-9'))!, toPiModel(api('newco/model-1'))!]
    const merged = mergeOpenRouterModels(builtin, live)
    expect(merged).toHaveLength(4)
    expect(merged[0]).toBe(builtin[0])
    expect(merged[2]).toMatchObject({ id: 'anthropic/claude-sonnet-9', api: 'anthropic-messages', baseUrl: 'https://openrouter.ai/api', compat: { forceAdaptiveThinking: true }, thinkingLevelMap: { high: 'high' } })
    expect(merged[3]).toMatchObject({ id: 'newco/model-1' })
    expect((merged[3] as { api?: string }).api).toBeUndefined()
  })

  test('a runtime learns only the models it lacks, and keeps its own', async () => {
    let registered: Array<{ id: string }> | undefined
    const runtime = {
      getModels: () => [{ id: 'anthropic/claude-sonnet-5', api: 'anthropic-messages' }],
      registerProvider: (_: string, config: { models?: unknown[] }) => { registered = config.models as Array<{ id: string }> },
    }
    const added = await registerOpenRouterLiveModels(runtime, [toPiModel(api('anthropic/claude-sonnet-5'))!, toPiModel(api('anthropic/claude-sonnet-9'))!])
    expect(added).toBe(1)
    expect(registered!.map((m) => m.id)).toEqual(['anthropic/claude-sonnet-5', 'anthropic/claude-sonnet-9'])
    registered = undefined
    expect(await registerOpenRouterLiveModels(runtime, [toPiModel(api('anthropic/claude-sonnet-5'))!])).toBe(0)
    expect(registered).toBeUndefined()
  })

  test('the routing catalog gains live OpenRouter models it does not ship with', () => {
    const base = [describeCatalogModel({ provider: 'openrouter', id: 'anthropic/claude-sonnet-5', name: 's5', reasoning: true, cost: { input: 2, output: 10 }, contextWindow: 1, maxTokens: 1 })]
    const merged = mergeLiveOpenRouter(base, [toPiModel(api('anthropic/claude-sonnet-5'))!, toPiModel(api('anthropic/claude-sonnet-9'))!])
    expect(merged.map((m) => m.spec)).toEqual(['openrouter/anthropic/claude-sonnet-5', 'openrouter/anthropic/claude-sonnet-9'])
    expect(merged[1]).toMatchObject({ provider: 'openrouter', inputCost: 3, generation: 9 })
  })
})
