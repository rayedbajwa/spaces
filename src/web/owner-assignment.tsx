import { useEffect, useMemo, useState } from 'react'
import { json } from './auth'

/**
 * Owner assignment for one artifact or a selected set of artifacts
 * (016-owner-fallback UI, including delivery-feedback bulk assignment).
 *
 * The dialog lists active members of the project's owning team, searches them,
 * and records an optional reason with the change. Authorization is unchanged —
 * the server still requires a team owner/admin for the write and refuses
 * everyone else; the dialog simply explains that before offering the form.
 */

export interface OwnerCandidate {
  userId: string
  name: string
  email: string
  role: string
}

export interface OwnerAssignmentTarget {
  ownershipId?: string
  intentId?: string | null
  path: string
  label?: string | null
}

interface CandidateResponse {
  teamId: string | null
  canManage: boolean
  members: OwnerCandidate[]
}

interface DialogCoreProps {
  projectNamespace: string
  mode: 'single' | 'bulk'
  targets: OwnerAssignmentTarget[]
  currentOwnerName?: string | null
  onClose: () => void
  onDone: () => void
}

function OwnerAssignmentDialog(input: DialogCoreProps) {
  const [members, setMembers] = useState<OwnerCandidate[]>([])
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    json<CandidateResponse>(`/api/projects/${input.projectNamespace}/artifacts/owner-candidates`)
      .then((result) => {
        if (cancelled) return
        setMembers(result.members)
        setCanManage(result.canManage)
      })
      .catch((e) => { if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [input.projectNamespace])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return members
    return members.filter((member) =>
      member.name.toLowerCase().includes(needle) || member.email.toLowerCase().includes(needle) || member.role.includes(needle))
  }, [members, query])

  const single = input.mode === 'single' ? input.targets[0] : null
  const title = single ? (single.label?.trim() || single.path) : `${input.targets.length} artifacts`
  const pathSummary = single
    ? single.path
    : `${input.targets.slice(0, 3).map((target) => target.path).join(', ')}${input.targets.length > 3 ? `, +${input.targets.length - 3} more` : ''}`

  const submit = async () => {
    if (!selected) return
    setBusy(true); setError('')
    try {
      if (input.mode === 'bulk') {
        const ownershipIds = input.targets.map((target) => target.ownershipId)
        if (ownershipIds.length === 0 || ownershipIds.some((id) => !id)) {
          throw new Error('The selected artifacts are missing their ownership identifiers. Refresh and try again.')
        }
        await json(`/api/projects/${input.projectNamespace}/artifacts/owners/bulk`, {
          method: 'POST',
          body: JSON.stringify({ ownershipIds, userId: selected, reason: reason.trim() || undefined }),
        })
      } else {
        const target = input.targets[0]
        if (!target?.intentId) throw new Error('This artifact has no intent to assign.')
        await json(`/api/projects/${input.projectNamespace}/artifacts/${encodeURIComponent(target.intentId)}/owner`, {
          method: 'POST',
          body: JSON.stringify({ path: target.path, userId: selected, reason: reason.trim() || undefined }),
        })
      }
      input.onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay owner-assign-overlay" role="presentation" onClick={input.onClose}>
      <div
        className="modal-shell owner-assign"
        role="dialog"
        aria-modal="true"
        aria-labelledby="owner-assign-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="owner-assign-head">
          <div>
            <p className="owner-assign-eyebrow">{input.mode === 'bulk' ? 'Bulk artifact ownership' : 'Artifact ownership'}</p>
            <h2 id="owner-assign-title">Set an owner for {title}</h2>
            <p className="owner-assign-path">{pathSummary}</p>
          </div>
          <button type="button" className="ghost-button owner-assign-close" aria-label="Close" onClick={input.onClose}>✕</button>
        </header>

        <p className="owner-assign-note">
          The owner is the person accountable for {input.mode === 'bulk' ? 'these artifacts' : 'this artifact'}. Pick an active member of the project&rsquo;s team.
          Assigning an owner does not grant project access, and the change is recorded in the audit history.
          {input.currentOwnerName ? <> Current owner: <strong>{input.currentOwnerName}</strong>.</> : null}
        </p>

        {loading && <p className="text-subtle">Loading team members…</p>}
        {loadError && <p className="handoff-error">{loadError}</p>}

        {!loading && !loadError && !canManage && (
          <p className="owner-assign-locked">
            Only a team owner or admin can change an artifact&rsquo;s owner. Ask one of them to set it for you.
          </p>
        )}

        {!loading && !loadError && canManage && (
          <>
            <input
              className="owner-assign-search"
              type="search"
              autoFocus
              placeholder="Search the team…"
              aria-label="Search team members"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="owner-assign-members" role="listbox" aria-label="Eligible team members">
              {visible.map((member) => (
                <button
                  key={member.userId}
                  type="button"
                  role="option"
                  aria-selected={selected === member.userId}
                  className={`owner-assign-member${selected === member.userId ? ' selected' : ''}`}
                  onClick={() => setSelected(member.userId)}
                >
                  <span className="owner-avatar" aria-hidden="true">{(member.name || member.email).slice(0, 1).toUpperCase()}</span>
                  <span className="owner-member-text">
                    <strong>{member.name || member.email}</strong>
                    <small>{member.email}</small>
                  </span>
                  <span className="owner-member-role">{member.role}</span>
                </button>
              ))}
              {visible.length === 0 && <p className="text-subtle owner-assign-empty">No team member matches that search.</p>}
            </div>
            <label className="owner-assign-reason">
              <span>Reason <small className="text-subtle">(optional, kept in the audit history)</small></span>
              <input
                type="text"
                value={reason}
                maxLength={200}
                placeholder="For example: takes over the design review"
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          </>
        )}

        {error && <p className="handoff-error">{error}</p>}

        <footer className="owner-assign-actions">
          <button type="button" className="ghost-button" onClick={input.onClose} disabled={busy}>Cancel</button>
          {canManage && (
            <button type="button" className="primary-button" onClick={() => void submit()} disabled={!selected || busy}>
              {busy ? 'Saving…' : input.mode === 'bulk' ? `Set owner for ${input.targets.length}` : 'Set owner'}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}

export function OwnerAssignDialog(input: {
  projectNamespace: string
  intentId: string
  path: string
  label?: string | null
  currentOwnerName?: string | null
  onClose: () => void
  onDone: () => void
}) {
  return (
    <OwnerAssignmentDialog
      projectNamespace={input.projectNamespace}
      mode="single"
      targets={[{ intentId: input.intentId, path: input.path, label: input.label }]}
      currentOwnerName={input.currentOwnerName}
      onClose={input.onClose}
      onDone={input.onDone}
    />
  )
}

export function BulkOwnerAssignDialog(input: {
  projectNamespace: string
  targets: Array<OwnerAssignmentTarget & { ownershipId: string }>
  onClose: () => void
  onDone: () => void
}) {
  return (
    <OwnerAssignmentDialog
      projectNamespace={input.projectNamespace}
      mode="bulk"
      targets={input.targets}
      onClose={input.onClose}
      onDone={input.onDone}
    />
  )
}