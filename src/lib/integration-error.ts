/**
 * Integration errors, made readable. Imports and catalog lookups against
 * Confluence, Jira, Linear, GitHub and Figma used to surface the raw reply
 * (`Confluence API 404: {"timestamp":…,"path":"/ex/confluence/<cloudId>/…"}`).
 * This turns one into a title, a sentence on what it means and what to do, and
 * whether reconnecting the integration is the fix, so the UI can offer a
 * Connect button. Pure, shared by the server and the web app, so errors stored
 * before this existed display well too.
 */

export type IntegrationProvider = 'atlassian' | 'linear' | 'github' | 'figma'

export interface IntegrationErrorView {
  /** Product the error came from, e.g. "Confluence". */
  product: string
  title: string
  message: string
  /** Set when connecting (again) is the fix: the OAuth provider to connect. */
  reconnect?: IntegrationProvider
  /** Label for that button, e.g. "Reconnect Atlassian". */
  reconnectLabel?: string
}

const PRODUCTS: Array<{ re: RegExp; product: string; provider: IntegrationProvider; account: string }> = [
  { re: /\bconfluence\b/i, product: 'Confluence', provider: 'atlassian', account: 'Atlassian' },
  { re: /\bjira\b/i, product: 'Jira', provider: 'atlassian', account: 'Atlassian' },
  { re: /\blinear\b/i, product: 'Linear', provider: 'linear', account: 'Linear' },
  { re: /\bgithub\b/i, product: 'GitHub', provider: 'github', account: 'GitHub' },
  { re: /\bfigma\b/i, product: 'Figma', provider: 'figma', account: 'Figma' },
]

/** Product named in the error, else the one the caller knows (a source's kind). */
function productOf(raw: string, hint?: string) {
  const lead = raw.match(/^\s*(?:Error:\s*)?(Confluence|Jira|Linear|GitHub|Figma)\b/i)?.[1]
  const name = lead ?? hint ?? raw
  return PRODUCTS.find((p) => p.re.test(name)) ?? (hint ? PRODUCTS.find((p) => p.re.test(raw)) : undefined)
}

/** The provider's own message out of a JSON body, when it says something useful. */
function providerMessage(raw: string): string | undefined {
  const start = raw.indexOf('{')
  if (start < 0) return undefined
  const body = raw.slice(start)
  let parsed: Record<string, unknown> | undefined
  try { parsed = JSON.parse(body) as Record<string, unknown> } catch { /* truncated */ }
  const candidates = [
    parsed?.message,
    (parsed?.errorMessages as unknown[] | undefined)?.[0],
    (parsed?.error as { message?: unknown } | undefined)?.message,
    typeof parsed?.error === 'string' ? parsed.error : undefined,
    body.match(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1],
  ]
  const text = candidates.find((c): c is string => typeof c === 'string' && c.trim().length > 0)?.trim()
  if (!text || /^(no message available|not found|unauthorized|forbidden|bad request)$/i.test(text)) return undefined
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

/**
 * A readable view of an integration error, or undefined when the text is not
 * one (it is then shown as is). `kindHint` is the source kind or integration
 * the caller knows ("confluence", "github_repo" …) for errors that do not name it.
 */
export function describeIntegrationError(raw: string | null | undefined, kindHint?: string): IntegrationErrorView | undefined {
  if (!raw?.trim()) return undefined
  const text = raw.trim()
  const p = productOf(text, kindHint?.replace(/_.*/, ''))
  if (!p) return undefined
  const status = Number(text.match(/\bAPI\s+(\d{3})\b/)?.[1] ?? text.match(/\bHTTP\s+(\d{3})\b/)?.[1]) || undefined
  const reconnect = { reconnect: p.provider, reconnectLabel: `Reconnect ${p.account}` }
  const connect = { reconnect: p.provider, reconnectLabel: `Connect ${p.account}` }

  if (/is not connected|integration is not connected/i.test(text)) {
    return { product: p.product, title: `${p.product} isn't connected`, message: `Connect ${p.account} to import from ${p.product}.`, ...connect }
  }
  // Atlassian: the site the stored token was tied to is gone or lost Confluence/Jira.
  if ((status === 404 && /\/ex\/(confluence|jira)\//i.test(text)) || /couldn.t find (your|the) Atlassian site/i.test(text)) {
    return {
      product: p.product,
      title: `${p.product} can't find your Atlassian site`,
      message: `The Atlassian site Spaces is connected to wasn't found. It may have been renamed or removed, ${p.product} may not be enabled on it, or the connected account lost access. Reconnect Atlassian and pick the site to use.`,
      ...reconnect,
    }
  }
  if (/lacks a required scope|scope does not match/i.test(text)) {
    return { product: p.product, title: `${p.product} needs more permissions`, message: text.replace(/^.*?refused the request because /i, 'The '), ...reconnect }
  }
  if (status === 401 || status === 403 || /no refresh token|invalid_grant|token (has )?(expired|been revoked)|revoked|unauthori[sz]ed|bad credentials/i.test(text)) {
    return {
      product: p.product,
      title: `${p.product} rejected Spaces' connection`,
      message: `The stored ${p.account} sign-in has expired, was revoked, or no longer has access. Reconnect ${p.account} to continue.`,
      ...reconnect,
    }
  }
  if (status === 429) {
    return { product: p.product, title: `${p.product} is rate limiting requests`, message: `Too many requests to ${p.product} right now. Try the import again in a few minutes.` }
  }
  if (status && status >= 500) {
    return { product: p.product, title: `${p.product} is unavailable`, message: `${p.product} answered with a server error (${status}). This is usually temporary; try again later.` }
  }
  if (status === 404) {
    const said = providerMessage(text)
    return {
      product: p.product,
      title: `${p.product} couldn't find what was requested`,
      message: `${said ? `${p.product} said: “${said}”. ` : ''}The item may have been deleted or moved, or the connected ${p.account} account can no longer see it. If it still exists, reconnect ${p.account}.`,
      ...reconnect,
    }
  }
  if (status) {
    const said = providerMessage(text)
    return { product: p.product, title: `${p.product} returned an error`, message: said ? `${p.product} said: “${said}” (${status}).` : `${p.product} answered with status ${status}.` }
  }
  return undefined
}
