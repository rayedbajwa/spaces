import { describe, expect, test } from 'bun:test'
import { ModelRuntime, createAgentSession, SessionManager } from '@earendil-works/pi-coding-agent'
import { letOpenRouterChooseEffort } from '../src/lib/openrouter-effort'

/** The body Pi would send to OpenRouter for one prompt on openrouter/auto. */
async function requestBody(patched: boolean, thinkingLevel?: 'high'): Promise<Record<string, unknown>> {
  const rt = await ModelRuntime.create()
  await rt.setRuntimeApiKey('openrouter', 'test-key')
  if (patched) letOpenRouterChooseEffort(rt)
  const sent: Array<Record<string, unknown>> = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (String(url).includes('openrouter.ai')) {
      sent.push(JSON.parse(String(init?.body)))
      return new Response('{"error":{"message":"stop"}}', { status: 400 })
    }
    return realFetch(url as never, init)
  }) as typeof fetch
  try {
    const { session } = await createAgentSession({ model: rt.getModel('openrouter', 'auto')!, thinkingLevel, modelRuntime: rt, sessionManager: SessionManager.inMemory() } as never)
    await session.prompt('hi').catch(() => {})
  } finally {
    globalThis.fetch = realFetch
  }
  return sent[0] ?? {}
}

describe('OpenRouter Auto Router chooses the reasoning effort', () => {
  test('unpatched, Pi pins an effort (the reason this exists)', async () => {
    expect((await requestBody(false)).reasoning).toEqual({ effort: 'medium' })
  })

  test('patched, no reasoning field is sent, whatever level Spaces routed', async () => {
    expect((await requestBody(true)).reasoning).toBeUndefined()
    const body = await requestBody(true, 'high')
    expect(body.reasoning).toBeUndefined()
    expect(Array.isArray(body.tools)).toBe(true)
  })

  test('other OpenRouter models keep their reasoning support', async () => {
    const rt = await ModelRuntime.create()
    const before = rt.getModels('openrouter').length
    letOpenRouterChooseEffort(rt)
    expect(rt.getModels('openrouter').length).toBe(before)
    expect(rt.getModel('openrouter', 'auto')?.reasoning).toBe(false)
    expect(rt.getModel('openrouter', 'anthropic/claude-sonnet-5')?.reasoning).toBe(true)
  })
})
