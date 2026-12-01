/**
 * OpenRouter's live model list, so a model released there today can be routed
 * and run without a package upgrade or a code change.
 *
 * The Pi runtime ships a static OpenRouter catalog. Here the public list
 * (https://openrouter.ai/api/v1/models, no key needed) is fetched, cached for
 * an hour and merged in two places: the routing catalog (model-catalog.ts) and
 * every model runtime (createConfiguredModelRuntime), so a pinned or scored
 * model resolves when a run starts. Built-in entries are kept as they are:
 * they carry the transport (Anthropic models talk to OpenRouter over the
 * Messages API) and thinking map. A new model borrows those from a built-in
 * model of the same vendor, else uses OpenRouter's OpenAI-compatible API.
 * When the fetch fails the static catalog is used unchanged.
 */

import { log } from './logger'

const liveLog = log.child({ mod: 'openrouter-live' })

export const OPENROUTER_MODELS_URL = process.env.OPENROUTER_MODELS_URL || 'https://openrouter.ai/api/v1/models'
const TTL_MS = 60 * 60_000
const FAILURE_RETRY_MS = 5 * 60_000

/** One entry of OpenRouter's /models response (the fields used here). */
export interface OpenRouterApiModel {
  id: string
  name?: string
  context_length?: number
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  pricing?: { prompt?: string; completion?: string; input_cache_read?: string; input_cache_write?: string }
  top_provider?: { context_length?: number; max_completion_tokens?: number | null }
  supported_parameters?: string[]
}

/** The shape Pi's ModelRuntime.registerProvider accepts per model. */
export interface PiModelInput {
  id: string
  name: string
  api?: string
  baseUrl?: string
  reasoning: boolean
  thinkingLevelMap?: unknown
  input: Array<'text' | 'image'>
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number }
  contextWindow: number
  maxTokens: number
  headers?: Record<string, string>
  compat?: unknown
}

const perMillion = (v: string | undefined) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1e6 * 10_000) / 10_000 : 0
}

/**
 * Agent-capable chat models only: text in and out, tool calling, a real price
 * (free and variable-priced routers such as openrouter/auto are left out).
 */
export function toPiModel(m: OpenRouterApiModel): PiModelInput | undefined {
  // "~vendor/…-latest" ids are floating aliases of another listed model.
  if (!m.id || m.id.startsWith('~')) return undefined
  const inputs = m.architecture?.input_modalities ?? ['text']
  const outputs = m.architecture?.output_modalities ?? ['text']
  if (!inputs.includes('text') || !outputs.includes('text')) return undefined
  if (m.supported_parameters && !m.supported_parameters.includes('tools')) return undefined
  const input = perMillion(m.pricing?.prompt)
  const output = perMillion(m.pricing?.completion)
  if (input <= 0 && output <= 0) return undefined
  const contextWindow = m.top_provider?.context_length ?? m.context_length ?? 0
  return {
    id: m.id,
    name: (m.name ?? m.id).trim(),
    reasoning: Boolean(m.supported_parameters?.includes('reasoning')),
    input: inputs.includes('image') ? ['text', 'image'] : ['text'],
    cost: { input, output, cacheRead: perMillion(m.pricing?.input_cache_read), cacheWrite: perMillion(m.pricing?.input_cache_write) },
    contextWindow,
    maxTokens: m.top_provider?.max_completion_tokens ?? Math.min(32_000, contextWindow || 32_000),
  }
}

let cache: { at: number; models: PiModelInput[] } | undefined
let inflight: Promise<PiModelInput[]> | undefined
let lastFailureAt = 0

/** The live list, cached for an hour; the last good list (or none) when OpenRouter is unreachable. */
export async function loadOpenRouterLiveModels(fetchImpl: typeof fetch = fetch): Promise<PiModelInput[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.models
  if (Date.now() - lastFailureAt < FAILURE_RETRY_MS) return cache?.models ?? []
  if (!inflight) {
    inflight = (async () => {
      try {
        const res = await fetchImpl(OPENROUTER_MODELS_URL, { signal: AbortSignal.timeout(10_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body = (await res.json()) as { data?: OpenRouterApiModel[] }
        const models = (body.data ?? []).map(toPiModel).filter((m): m is PiModelInput => Boolean(m))
        if (!models.length) throw new Error('empty model list')
        cache = { at: Date.now(), models }
        liveLog.debug('OpenRouter live models loaded', { models: models.length })
        return models
      } catch (error) {
        lastFailureAt = Date.now()
        liveLog.warn('OpenRouter model list unavailable; using the built-in catalog', { error: error instanceof Error ? error.message : String(error) })
        return cache?.models ?? []
      } finally {
        inflight = undefined
      }
    })()
  }
  return inflight
}

/** Test hook. */
export function resetOpenRouterLiveCache(): void {
  cache = undefined
  inflight = undefined
  lastFailureAt = 0
}

/**
 * Built-in models unchanged, live prices and limits are not applied to them
 * (their transport settings are tuned); live models the runtime does not know
 * are added with the transport of the newest built-in model of their vendor.
 */
export function mergeOpenRouterModels<T extends { id: string; api?: string; baseUrl?: string; compat?: unknown; thinkingLevelMap?: unknown; headers?: Record<string, string> }>(builtin: readonly T[], live: readonly PiModelInput[]): Array<T | PiModelInput> {
  const known = new Set(builtin.map((m) => m.id))
  const templateFor = (id: string) => {
    const vendor = id.split('/')[0]
    const same = builtin.filter((b) => b.id.startsWith(`${vendor}/`) && !b.id.includes(':'))
    return same[same.length - 1]
  }
  const added = live.filter((m) => !known.has(m.id)).map((m) => {
    const t = templateFor(m.id)
    if (!t) return m
    return {
      ...m,
      ...(t.api ? { api: t.api } : {}),
      ...(t.baseUrl ? { baseUrl: t.baseUrl } : {}),
      ...(t.compat ? { compat: t.compat } : {}),
      ...(t.headers ? { headers: t.headers } : {}),
      ...(m.reasoning && t.thinkingLevelMap ? { thinkingLevelMap: t.thinkingLevelMap } : {}),
    }
  })
  return [...builtin, ...added]
}

/** Minimal slice of Pi's ModelRuntime used here. */
interface RuntimeLike {
  getModels(providerId?: string): readonly unknown[]
  registerProvider(providerId: string, config: { models?: unknown[] }): void
}

/** Teach a runtime the live OpenRouter models it does not ship with. */
export async function registerOpenRouterLiveModels(runtime: RuntimeLike, live?: PiModelInput[]): Promise<number> {
  const models = live ?? (await loadOpenRouterLiveModels())
  if (!models.length) return 0
  const builtin = runtime.getModels('openrouter') as ReadonlyArray<{ id: string }>
  const merged = mergeOpenRouterModels(builtin, models)
  const added = merged.length - builtin.length
  if (added > 0) runtime.registerProvider('openrouter', { models: merged.map((m) => ({ ...m })) })
  return added
}
