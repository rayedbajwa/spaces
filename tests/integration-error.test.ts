import { describe, expect, test } from 'bun:test'
import { describeIntegrationError } from '../src/lib/integration-error'

const CONFLUENCE_404 = 'Confluence API 404: {"timestamp":"2026-12-01T06:01:08.411819005Z","status":404,"error":"Not Found","message":"No message available","path":"/ex/confluence/ed1463c6-30f8-405f-a51a-27ecba0d12fc/wiki/rest/api/search"}'

describe('describeIntegrationError', () => {
  test('a stale Atlassian site becomes a reconnect prompt, without the raw JSON', () => {
    const v = describeIntegrationError(CONFLUENCE_404)!
    expect(v.title).toBe("Confluence can't find your Atlassian site")
    expect(v.message).not.toContain('{')
    expect(v.message).not.toContain('No message available')
    expect(v.reconnect).toBe('atlassian')
    expect(v.reconnectLabel).toBe('Reconnect Atlassian')
  })

  test('the server-side message for the same case is recognised too', () => {
    const v = describeIntegrationError("Confluence couldn't find your Atlassian site: the site Spaces is connected to was not found…")!
    expect(v.reconnect).toBe('atlassian')
    expect(v.title).toContain("can't find your Atlassian site")
  })

  test('not connected offers Connect', () => {
    const v = describeIntegrationError('Linear is not connected. Connect it under Integrations first.')!
    expect(v.title).toBe("Linear isn't connected")
    expect(v.reconnect).toBe('linear')
    expect(v.reconnectLabel).toBe('Connect Linear')
  })

  test('rejected credentials offer Reconnect', () => {
    expect(describeIntegrationError('GitHub API 401: {"message":"Bad credentials"}')).toMatchObject({ reconnect: 'github', title: "GitHub rejected Spaces' connection" })
    expect(describeIntegrationError('jira has no refresh token; reconnect it under Integrations.', 'jira')).toMatchObject({ reconnect: 'atlassian', product: 'Jira' })
    expect(describeIntegrationError('HTTP 403', 'figma')).toMatchObject({ reconnect: 'figma', product: 'Figma' })
  })

  test('outages and rate limits do not ask to reconnect', () => {
    expect(describeIntegrationError('Linear API 503: upstream down')).toMatchObject({ title: 'Linear is unavailable' })
    expect(describeIntegrationError('Linear API 503: upstream down')!.reconnect).toBeUndefined()
    expect(describeIntegrationError('GitHub API 429: slow down')!.reconnect).toBeUndefined()
  })

  test("a plain 404 keeps the provider's message when it says something", () => {
    const v = describeIntegrationError('Jira API 404: {"errorMessages":["Project ABC does not exist"]}')!
    expect(v.message).toContain('Project ABC does not exist')
    expect(v.reconnect).toBe('atlassian')
  })

  test('the source kind names the product when the text does not', () => {
    expect(describeIntegrationError('HTTP 401', 'github_repo')).toMatchObject({ product: 'GitHub', reconnect: 'github' })
  })

  test('anything else is left alone', () => {
    expect(describeIntegrationError('Embedding model unavailable')).toBeUndefined()
    expect(describeIntegrationError('')).toBeUndefined()
    expect(describeIntegrationError('Confluence page "123" not found or not visible to the connected account.')).toBeUndefined()
  })
})
