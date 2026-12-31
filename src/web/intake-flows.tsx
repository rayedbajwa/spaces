import { useCallback, useEffect, useState } from 'react'
import { json } from './auth'

/**
 * Flows: "when a ticket like this arrives, do that". The same form serves every
 * source; each flow is one intake routing rule.
 */

interface Flow {
  ruleId?: string
  label: string
  enabled: boolean
  priorityOrder: number
  match: { source?: string[]; scope?: string[]; labels?: string[]; severityMin?: string; keywords?: string[] }
  targetProjectId: string | null
  targetTeamId: string | null
  targetPriority: string | null
  autoStart: boolean
  workKind: 'auto' | 'feature' | 'bugfix'
  dailyLimit: number
  lastError?: string | null
}

const SCOPE: Record<string, { label: string; hint: string }> = {
  github: { label: 'In repo', hint: 'e.g. acme/web' },
  jira: { label: 'With status', hint: 'e.g. Ready' },
  linear: { label: 'In team', hint: 'e.g. ENG' },
  datadog: { label: 'For service', hint: 'e.g. web' },
}

const list = (value: string): string[] | undefined => {
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean)
  return parts.length ? parts : undefined
}

function describe(flow: Flow, sourceLabel: Record<string, string>, projectName: (id: string | null) => string): string {
  const { source, scope, labels, severityMin, keywords } = flow.match
  const when = [
    source?.length ? source.map((s) => sourceLabel[s] ?? s).join(' or ') : 'Any source',
    scope?.length && scope.join(' or '),
    labels?.length && `label ${labels.join(' or ')}`,
    severityMin && `${severityMin} priority or above`,
    keywords?.length && `mentions ${keywords.join(' or ')}`,
  ].filter(Boolean).join(', ')
  const kind = flow.workKind === 'auto' ? 'work' : flow.workKind === 'bugfix' ? 'a bugfix' : 'a feature'
  return flow.autoStart
    ? `${when} → start ${kind} in ${projectName(flow.targetProjectId)}, up to ${flow.dailyLimit} a day`
    : `${when} → suggest ${projectName(flow.targetProjectId)} and wait for a person`
}

export function IntakeFlows({ projects, sourceLabel, isAdmin }: {
  projects: Array<{ projectId: string; name: string }>
  sourceLabel: Record<string, string>
  isAdmin: boolean
}) {
  const [flows, setFlows] = useState<Flow[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState('')

  const load = useCallback(async () => {
    try { setFlows((await json<{ rules: Flow[] }>('/api/intake/routing-rules')).rules) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [])
  useEffect(() => { void load() }, [load])

  /** Apply one change to the newest list, since saving replaces the whole set. */
  const save = async (change: (current: Flow[]) => Flow[]): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      const { rules: current } = await json<{ rules: Flow[] }>('/api/intake/routing-rules')
      const { rules } = await json<{ rules: Flow[] }>('/api/intake/routing-rules', { method: 'PUT', body: JSON.stringify({ rules: change(current) }) })
      setFlows(rules)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const add = async (form: HTMLFormElement): Promise<void> => {
    const data = new FormData(form)
    const get = (name: string): string => String(data.get(name) ?? '').trim()
    const match: Flow['match'] = {
      source: source ? [source] : undefined,
      scope: list(get('scope')),
      labels: list(get('labels')),
      severityMin: get('severityMin') || undefined,
      keywords: list(get('keywords')),
    }
    if (!Object.values(match).some(Boolean)) { setError('Choose a source or add at least one condition.'); return }
    const flow: Flow = {
      label: get('name'), enabled: true, priorityOrder: 0, match,
      targetProjectId: get('project'), targetTeamId: null, targetPriority: null,
      autoStart: get('start') === 'auto', workKind: get('workKind') as Flow['workKind'], dailyLimit: Number(get('dailyLimit')) || 3,
    }
    if (await save((current) => [...current, flow])) { setOpen(false); setSource('') }
  }

  const scope = SCOPE[source]
  const projectName = (id: string | null): string => projects.find((p) => p.projectId === id)?.name ?? 'no project'

  return (
    <section className="panel card intake-flows" aria-label="Flows">
      <div className="intake-sources-head">
        <h2 className="section-title">Flows</h2>
        {isAdmin && <button type="button" className="secondary-button" onClick={() => { setOpen((value) => !value); setError(null) }}>{open ? 'Cancel' : 'New flow'}</button>}
      </div>
      <p className="panel-subtitle">Decide which tickets become work, from any source. A flow applies to tickets that arrive or change after you create it.</p>
      {error && <p className="intake-source-error" role="alert">{error}</p>}
      {isAdmin && open && (
        <form className="intake-source-form" onSubmit={(e) => { e.preventDefault(); void add(e.currentTarget) }}>
          <label className="intake-action grow">Name<input name="name" required maxLength={80} placeholder="e.g. Ideas for the web app" /></label>
          <label className="intake-action">When a ticket arrives from
            <select value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Any source</option>
              {Object.entries(sourceLabel).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
            </select>
          </label>
          {scope && <label className="intake-action">{scope.label}<input key={source} name="scope" placeholder={`${scope.hint} (optional)`} /></label>}
          <label className="intake-action">With label<input name="labels" placeholder="e.g. ready (optional)" /></label>
          <label className="intake-action">Mentioning<input name="keywords" placeholder="e.g. checkout (optional)" /></label>
          <label className="intake-action">Priority
            <select name="severityMin" defaultValue=""><option value="">Any</option><option value="urgent">Urgent</option><option value="high">High or above</option><option value="normal">Normal or above</option></select>
          </label>
          <label className="intake-action">Send it to
            <select name="project" required defaultValue=""><option value="" disabled>Choose project…</option>{projects.map((p) => <option key={p.projectId} value={p.projectId}>{p.name}</option>)}</select>
          </label>
          <label className="intake-action">As
            <select name="workKind" defaultValue="auto"><option value="auto">Bugfix or feature, from the ticket</option><option value="feature">Feature</option><option value="bugfix">Bugfix</option></select>
          </label>
          <label className="intake-action">And
            <select name="start" defaultValue="ask"><option value="ask">Wait for a person to start it</option><option value="auto">Start by itself</option></select>
          </label>
          <label className="intake-action">Most it may start a day<input name="dailyLimit" type="number" min={1} max={50} defaultValue={3} /></label>
          <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save flow'}</button>
          <p className="muted intake-flow-note">Started work begins with the spec, which a person still approves before anything is built. A project takes one ticket at a time. If strangers can open tickets at the source, require a label that only your team can add.</p>
        </form>
      )}
      {flows.length === 0 && !open && <p className="muted">No flows yet. Tickets wait below for a person, or for Automation when it is on.</p>}
      <div className="intake-flow-list">
        {flows.map((flow) => (
          <div key={flow.ruleId} className={`intake-flow ${flow.enabled ? '' : 'disabled'}`}>
            <div>
              <strong>{flow.label}</strong>
              <p className="muted">{describe(flow, sourceLabel, projectName)}</p>
              {flow.lastError && <p className="intake-source-error">Could not start the last ticket: {flow.lastError}</p>}
            </div>
            {isAdmin && (
              <span className="intake-source-actions">
                <button type="button" className="link-button" disabled={busy} onClick={() => void save((current) => current.map((f) => (f.ruleId === flow.ruleId ? { ...f, enabled: !flow.enabled } : f)))}>{flow.enabled ? 'Turn off' : 'Turn on'}</button>
                <button type="button" className="link-button" disabled={busy} onClick={() => { if (window.confirm(`Remove the flow "${flow.label}"? Work it already started continues.`)) void save((current) => current.filter((f) => f.ruleId !== flow.ruleId)) }}>Remove</button>
              </span>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
