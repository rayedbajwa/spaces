/**
 * What crawlers, link previews and AI assistants read about Spaces. The
 * landing page is a React app, so its HTML body was an empty `#root`; for a
 * signed-out visit to `/` the server now puts the page's own words there
 * (React replaces them on load) with JSON-LD, and serves robots.txt,
 * sitemap.xml and llms.txt.
 */

import { DOCS_URL, FEATURES, LEDE, REPO_URL, STATIONS, SUMMARY, TAGLINE } from './landing-content'

// App pages are behind sign-in; only the landing page is for search.
const PRIVATE_PATHS = ['/api/', '/spaces/', '/teams/', '/approvals/', '/invite/', '/join/', '/slack-link/', '/integrations/', '/intake', '/outbound', '/organization', '/login']

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function robotsTxt(origin: string): string {
  return ['User-agent: *', 'Allow: /', ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`), '', `Sitemap: ${origin}/sitemap.xml`, ''].join('\n')
}

/** The landing page and the blog (posts as built into public/blog/posts.json). */
export function sitemapXml(origin: string, posts: Array<{ slug: string; date: string }> = []): string {
  const o = escapeHtml(origin)
  const blog = posts.length
    ? `\n  <url><loc>${o}/blog</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>${posts.map((p) => `\n  <url><loc>${o}/blog/${escapeHtml(p.slug)}</loc>${p.date ? `<lastmod>${escapeHtml(p.date)}</lastmod>` : ''}<priority>0.7</priority></url>`).join('')}`
    : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${o}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>${o}/privacy</loc><priority>0.3</priority></url>${blog}
</urlset>
`
}

/** A plain summary for AI assistants, in the llms.txt format (https://llmstxt.org). */
export function llmsTxt(origin: string): string {
  return `# Spaces

> ${TAGLINE} ${LEDE}

${SUMMARY} Built on GitHub Spec Kit and the Pi Coding Agent SDK, following AWS's AI-Driven Development Life Cycle (AIDLC). Source-available, free for personal use; self-host with Bun and Postgres, or use the hosted app at ${origin} (invitation-only, with a waitlist).

## The assembly line

${STATIONS.map((s) => `- ${s.name}${s.gate ? ' (human approval gate)' : ''}: ${s.does}`).join('\n')}

## Features

${FEATURES.map((f) => `- ${f.title}: ${f.body}`).join('\n')}

## Links

- [Source code and README](${REPO_URL})
- [Documentation](${DOCS_URL})
- [Getting started and self-hosting](${DOCS_URL}getting-started/)
- [License](${REPO_URL}/blob/main/LICENSE)
`
}

/**
 * Asks visitors of the public pages about Google Analytics (web/consent.js).
 * Off without GA_MEASUREMENT_ID. On `/`, which can also show the app, it waits
 * (manual) until the landing page is on screen.
 */
export function withAnalytics(html: string, manual = false, id = process.env.GA_MEASUREMENT_ID ?? ''): string {
  if (!/^G-[A-Z0-9]{4,20}$/.test(id)) return html
  // First in the head, so it has run by the time the app starts it (manual).
  return html.replace('<head>', () => `<head><script defer src="/consent.js" data-id="${id}" data-privacy="/privacy"${manual ? ' data-manual' : ''}></script>`)
}

/** Screens by the first part of their address. Invites and approval links are left out, so they are not counted. */
const SCREENS = { '': 'board', spaces: 'project', teams: 'team', organization: 'organization', integrations: 'integrations', intake: 'intake', outbound: 'outbound' }

/** The page that counts the app's screens. It has to be at another address, so that Google's script can't read a workspace. */
function counterUrl(app: string, counter: string): string {
  try {
    const url = new URL(counter)
    return url.protocol === 'https:' && url.origin !== app && !/["'<>]/.test(url.href) ? url.href : ''
  } catch { return '' }
}

/** Asks a signed-in person whether their screens may be counted, by name only. */
export function withScreenCounts(html: string, app: string, counter = process.env.ANALYTICS_COUNTER ?? ''): string {
  const url = counterUrl(app, counter)
  if (!url) return html
  return html.replace('<head>', () => `<head><script defer src="/consent.js" data-frame="${url}" data-privacy="/privacy" data-screens='${JSON.stringify(SCREENS)}'></script>`)
}

/** The hidden page behind ANALYTICS_COUNTER, which only `app` may embed. */
export function counterPage(app: string, id = process.env.GA_MEASUREMENT_ID ?? '', counter = process.env.ANALYTICS_COUNTER ?? ''): Response {
  if (!counterUrl(app, counter) || !/^G-[A-Z0-9]{4,20}$/.test(id)) return new Response('Not found', { status: 404 })
  return new Response(`<!doctype html><meta name="robots" content="noindex"><title>Visit counter</title><script src="/count.js" data-id="${id}" data-app="${app}"></script>`, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'referrer-policy': 'no-referrer',
      'content-security-policy': `default-src 'none'; script-src 'self' https://www.googletagmanager.com; connect-src https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com; img-src https://*.google-analytics.com https://www.googletagmanager.com; base-uri 'none'; form-action 'none'; frame-ancestors ${app}`,
    },
  })
}

function jsonLd(origin: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Spaces',
    description: `${TAGLINE} ${LEDE}`,
    url: `${origin}/`,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web, Linux, macOS',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    license: `${REPO_URL}/blob/main/LICENSE`,
    sameAs: [REPO_URL, DOCS_URL],
  }
  // `</` would end the script element early.
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`
}

function landingMarkup(): string {
  const stations = STATIONS.map((s) => `<li><h3>${escapeHtml(s.name)}${s.gate ? ' <small>Human gate</small>' : ''}</h3><p>${escapeHtml(s.does)}</p></li>`).join('')
  const features = FEATURES.map((f) => `<li><h3>${escapeHtml(f.title)}</h3><p>${escapeHtml(f.body)}</p></li>`).join('')
  return `<main class="landing-static">
<p class="eyebrow">AI software factory</p>
<h1>${escapeHtml(TAGLINE)}</h1>
<p class="landing-static-lede">${escapeHtml(LEDE)}</p>
<p>${escapeHtml(SUMMARY)}</p>
<p><a href="${REPO_URL}">GitHub</a> · <a href="${DOCS_URL}">Documentation</a> · <a href="${DOCS_URL}getting-started/">Self-host it</a></p>
<h2>From ticket to merged pull request</h2>
<ol>${stations}</ol>
<h2>Built to run like a factory floor</h2>
<ul>${features}</ul>
</main>`
}

/** The landing page as crawlers should see it: the page's text in `#root`, and JSON-LD. */
export function landingHtml(shell: string, origin: string): string {
  return shell
    .replace('</head>', `    ${jsonLd(origin)}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${landingMarkup()}</div>`)
}
