import { useCallback, useEffect, useState } from 'react'
import { json } from './auth'

/** The inbox switch: sort waiting tickets, and start the clear ones, without a click. */

interface Status { enabled: boolean; startWork: boolean; dailyLimit: number; lastError: string | null; unsorted: number; startedToday: number }

const REFRESH_MS = 15_000

export function IntakeAutopilot({ isAdmin, onProgress }: { isAdmin: boolean; onProgress: () => void }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setStatus(await json<Status>('/api/intake/autopilot')) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [])
  useEffect(() => { void load() }, [load])

  // While it is on, tickets move by themselves, so the page follows along.
  const enabled = status?.enabled ?? false
  useEffect(() => {
    if (!enabled) return
    const timer = setInterval(() => { if (!document.hidden) { void load(); onProgress() } }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [enabled, load, onProgress])

  const save = async (patch: Partial<Pick<Status, 'enabled' | 'startWork' | 'dailyLimit'>>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await json<Status>('/api/intake/autopilot', { method: 'PUT', body: JSON.stringify(patch) }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (!status) return error ? <p className="intake-source-error" role="alert">{error}</p> : null
  const tickets = (n: number): string => `${n} ticket${n === 1 ? '' : 's'}`
  const problem = error ?? (status.enabled ? status.lastError : null)
  return (
    <section className="panel card intake-autopilot" aria-label="Automation">
      <div className="intake-sources-head">
        <h2 className="section-title">Automation</h2>
        <button type="button" role="switch" aria-checked={status.enabled} aria-label="Work the inbox automatically" className="intake-switch" disabled={!isAdmin || busy} onClick={() => void save({ enabled: !status.enabled })}>
          <span className="intake-switch-track" aria-hidden="true" />
          {status.enabled ? 'On' : 'Off'}
        </button>
      </div>
      <p className="panel-subtitle">
        {status.enabled
          ? `${status.unsorted ? `${tickets(status.unsorted)} left to sort. ` : 'Every ticket is sorted. '}${status.startWork ? `Started ${status.startedToday} of up to ${status.dailyLimit} in the last 24 hours.` : 'Ready tickets wait for you to start them.'}`
          : `AI picks the project, type and priority of each waiting ticket, and can start the clear ones.${status.unsorted ? ` Turning it on begins with the ${tickets(status.unsorted)} waiting now.` : ''}`}
      </p>
      {problem && <p className="intake-source-error" role="alert">{problem}</p>}
      {isAdmin && (
        <div className="intake-source-form">
          <label className="intake-action">When a ticket is clear
            <select value={status.startWork ? 'start' : 'sort'} disabled={busy} onChange={(e) => void save({ startWork: e.target.value === 'start' })}>
              <option value="start">Start the work</option>
              <option value="sort">Sort it and wait for a person</option>
            </select>
          </label>
          {status.startWork && (
            <label className="intake-action">Most it may start a day
              <input key={status.dailyLimit} type="number" min={1} max={50} defaultValue={status.dailyLimit} disabled={busy}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                onBlur={(e) => { const value = Number(e.target.value); if (value !== status.dailyLimit) void save({ dailyLimit: value }) }} />
            </label>
          )}
          <p className="muted intake-flow-note">Started work begins with the spec, which a person still approves before anything is built. A project takes one ticket at a time. Unclear tickets, and GitHub issues from people outside your team, wait for you. Flows below go first.</p>
        </div>
      )}
    </section>
  )
}
