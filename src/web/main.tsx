import { intentHeadline } from './intent-text'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthRoot, json, navigate, useAuth } from './auth'
import { AppSidebar, PageHead, SearchBox, TopStrip, type ArchivedCardSummary } from './shell'
import { NewRepoCard, type NewRepositoryProposal } from './new-repo'
import { ProjectUsagePanel, UsageChip, formatUsd, type UsageSummary } from './usage'
import { TeamPage } from './team-page'
import { OrgPage } from './org-page'
import { IntegrationsPanel } from './integrations'
import { ApprovalPage } from './approval'
import { IntakePage } from './intake'
import { OutboundPage } from './outbound'
import { SlackLinkPage } from './slack-link'
import { stepForColumn, isEligibleDrop } from '../lib/board-drop'
import { featureDescriptionProblem } from '../lib/feature-description'
import { AUTO_SCOPE, INTENT_SCOPES, normalizeScope, scopeLabel } from '../lib/intent-scope'
import { jobLooksStuck } from '../lib/job-stuck'
import { LoadingBlock, SkeletonRows, SkeletonTiles, Spinner } from './loading'
import { renderMarkdown } from './markdown'
import { IntentViewer } from './intent-viewer'

/** 016-owner-fallback: the board's artifact-ownership panel — needs-owner list, hand-offs and assignment. */
type HandoffQueueItem = { handoffId: string; stage: string; artifactPath: string; artifactLabel: string | null; state: string }
type RepairItem = { ownershipId: string; artifactPath: string; label: string; stage: string; intentId?: string | null; teamId?: string | null }

// The server supplies this for every repair row. Treat a missing value as
// non-selectable stale metadata (for example a response cached across a
// deploy) instead of submitting it and failing the whole bulk request.
function isSelectableRepairItem(item: RepairItem): boolean {
  return typeof item.ownershipId === 'string' && item.ownershipId.length > 0
}

function ArtifactHandoffPanel({ namespace, onOpenIntent }: { namespace: string; onOpenIntent?: (intentId: string) => void }) {
  const [queue, setQueue] = useState<HandoffQueueItem[]>([])
  const [repair, setRepair] = useState<RepairItem[]>([])
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [stageFilter, setStageFilter] = useState('all')
  const [assigning, setAssigning] = useState<RepairItem | null>(null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [bulkAssigning, setBulkAssigning] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    const [q, r] = await Promise.all([
      getJson<{ items: HandoffQueueItem[] }>(`/api/projects/${namespace}/artifacts/handoffs`).catch(() => ({ items: [] })),
      getJson<{ items: RepairItem[] }>(`/api/projects/${namespace}/artifacts/repair-needed`, { cache: 'no-store' }).catch(() => ({ items: [] })),
    ])
    setQueue(q.items)
    setRepair(r.items)
  }, [namespace])

  useEffect(() => { void load() }, [load])

  // Drop selections for artifacts that were assigned or disappeared after a
  // refresh; never leave a hidden row selected.
  useEffect(() => {
    const available = new Set(repair.filter(isSelectableRepairItem).map((item) => item.ownershipId))
    setSelected((current) => {
      const next = new Set([...current].filter((id) => available.has(id)))
      return next.size === current.size ? current : next
    })
  }, [repair])

  // A selection belongs to the filter that produced it. Changing the filter
  // clears hidden selections so "select all" and assignment only ever act on
  // the rows the user can currently see.
  useEffect(() => { setSelected(new Set()) }, [query, stageFilter])

  const refresh = async () => {
    setRefreshing(true)
    try { await load() } finally { setRefreshing(false) }
  }

  const stageCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of repair) counts.set(item.stage, (counts.get(item.stage) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [repair])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return repair.filter((item) =>
      (stageFilter === 'all' || item.stage === stageFilter)
      && (!needle || item.label.toLowerCase().includes(needle) || item.artifactPath.toLowerCase().includes(needle) || item.stage.toLowerCase().includes(needle)))
  }, [repair, query, stageFilter])

  const grouped = useMemo(() => {
    const groups = new Map<string, RepairItem[]>()
    for (const item of filtered) groups.set(item.stage, [...(groups.get(item.stage) ?? []), item])
    return [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  }, [filtered])

  const selectableFiltered = filtered.filter(isSelectableRepairItem)
  const unavailableFiltered = filtered.length - selectableFiltered.length
  const allFilteredSelected = selectableFiltered.length > 0 && selectableFiltered.every((item) => selected.has(item.ownershipId))
  const selectedTargets = repair.filter((item) => isSelectableRepairItem(item) && selected.has(item.ownershipId))

  const toggleSelected = (ownershipId: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(ownershipId)) next.delete(ownershipId)
      else next.add(ownershipId)
      return next
    })
  }

  const toggleFiltered = () => {
    setSelected((current) => {
      const next = new Set(current)
      for (const item of selectableFiltered) {
        if (allFilteredSelected) next.delete(item.ownershipId)
        else next.add(item.ownershipId)
      }
      return next
    })
  }

  if (queue.length === 0 && repair.length === 0) return null

  return (
    <div className="owner-attention">
      <button
        type="button"
        className={`chip attention chip-button owner-attention-toggle${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="owner-attention-dot" aria-hidden="true" />
        {repair.length > 0 ? <>Needs an owner: <strong>{repair.length}</strong></> : <>Hand-offs: <strong>{queue.length}</strong></>}
        {repair.length > 0 && queue.length > 0 && <span className="owner-attention-sub">· {queue.length} hand-off{queue.length === 1 ? '' : 's'}</span>}
        <span className="owner-attention-caret" aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>

      {open && (
        <section className="owner-attention-panel" role="dialog" aria-label="Artifacts and hand-offs">
          <header className="owner-attention-head">
            <div>
              <h3>Needs an owner</h3>
              <p>
                Artifacts from a stage the Owner already decided are attributed automatically and labelled
                <em> Owner fallback</em>. Only stages with no decision, or no eligible Owner, stay in this list.
              </p>
            </div>
            <div className="owner-attention-head-actions">
              <button type="button" className="ghost-button" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh'}</button>
              <button type="button" className="ghost-button owner-attention-close" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
            </div>
          </header>

          {repair.length > 0 ? (
            <>
              <div className="owner-attention-tools">
                <input
                  type="search"
                  className="owner-attention-search"
                  placeholder="Filter by name, path or stage…"
                  aria-label="Filter artifacts"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <select aria-label="Filter by stage" value={stageFilter} onChange={(event) => setStageFilter(event.target.value)}>
                  <option value="all">All stages ({repair.length})</option>
                  {stageCounts.map(([stage, count]) => <option key={stage} value={stage}>{stage} ({count})</option>)}
                </select>
              </div>

              <div className="owner-attention-bulk">
                <label className="owner-bulk-select">
                  <input
                    type="checkbox"
                    aria-label="Select all filtered artifacts"
                    checked={allFilteredSelected}
                    disabled={selectableFiltered.length === 0}
                    onChange={toggleFiltered}
                  />
                  Select all filtered{selectableFiltered.length !== repair.length ? ` (${selectableFiltered.length})` : ''}
                </label>
                <span className="owner-bulk-count" aria-live="polite">
                  {selected.size} selected{unavailableFiltered > 0 ? ` · ${unavailableFiltered} ${unavailableFiltered === 1 ? 'needs' : 'need'} refresh` : ''}
                </span>
                <button
                  type="button"
                  className="secondary-button owner-bulk-assign"
                  disabled={selectedTargets.length === 0}
                  onClick={() => setBulkAssigning(true)}
                >
                  Assign owner{selected.size > 0 ? ` (${selected.size})` : ''}
                </button>
              </div>

              <div className="owner-attention-groups">
                {grouped.map(([stage, items]) => (
                  <div className="owner-attention-group" key={stage}>
                    <h4><span className="owner-stage-pill">{stage}</span><span className="owner-group-count">{items.length}</span></h4>
                    {items.map((item) => (
                      <div className="owner-attention-row" key={`${item.intentId ?? ''}-${item.artifactPath}`}>
                        <input
                          type="checkbox"
                          className="owner-row-check"
                          aria-label={`Select ${item.label}`}
                          title={isSelectableRepairItem(item) ? undefined : 'Refresh this list to load assignment metadata'}
                          disabled={!isSelectableRepairItem(item)}
                          checked={isSelectableRepairItem(item) && selected.has(item.ownershipId)}
                          onChange={() => { if (isSelectableRepairItem(item)) toggleSelected(item.ownershipId) }}
                        />
                        <div className="owner-row-main">
                          <strong title={item.label}>{item.label}</strong>
                          <small title={item.artifactPath}>{item.artifactPath}</small>
                        </div>
                        <button
                          type="button"
                          className="ghost-button owner-row-open"
                          disabled={!item.intentId}
                          title={item.intentId ? 'Open this intent' : 'This artifact has no intent to open'}
                          onClick={() => { if (item.intentId) { onOpenIntent?.(item.intentId); setOpen(false) } }}
                        >
                          Open
                        </button>
                        <button type="button" className="secondary-button owner-row-assign" disabled={!item.intentId} onClick={() => setAssigning(item)}>Set owner</button>
                      </div>
                    ))}
                  </div>
                ))}
                {filtered.length === 0 && <p className="text-subtle owner-attention-empty">No artifact matches that filter.</p>}
              </div>
            </>
          ) : (
            <p className="owner-attention-clear">Every artifact has an owner.</p>
          )}

          {queue.length > 0 && (
            <div className="owner-attention-handoffs">
              <h4>Your hand-offs <span className="owner-group-count">{queue.length}</span></h4>
              {queue.map((handoff) => (
                <div className="owner-attention-row" key={handoff.handoffId}>
                  <div className="owner-row-main">
                    <strong title={handoff.artifactLabel ?? handoff.artifactPath}>{handoff.artifactLabel ?? handoff.artifactPath}</strong>
                    <small>{handoff.stage} · {handoff.state}</small>
                  </div>
                  <span className="owner-handoff-hint">Decide in the intent</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {assigning?.intentId && (
        <OwnerAssignDialog
          projectNamespace={namespace}
          intentId={assigning.intentId}
          path={assigning.artifactPath}
          label={assigning.label}
          onClose={() => setAssigning(null)}
          onDone={() => { setAssigning(null); void load() }}
        />
      )}

      {bulkAssigning && selectedTargets.length > 0 && (
        <BulkOwnerAssignDialog
          projectNamespace={namespace}
          targets={selectedTargets.map((item) => ({ ownershipId: item.ownershipId, path: item.artifactPath, label: item.label }))}
          onClose={() => setBulkAssigning(false)}
          onDone={() => { setBulkAssigning(false); setSelected(new Set()); void load() }}
        />
      )}
    </div>
  )
}

import { LogText } from './log-text'
import { BulkOwnerAssignDialog, OwnerAssignDialog } from './owner-assignment'
import { RunErrorDetail, runErrorLine, runErrorMarkdown } from './provider-error-view'
import { composeChoiceAnswer, composeRecommendationList, parseAgentQuestion, parseRecommendations } from './agent-choices'
import { AgentChoicePicker, OTHER_CHOICE, RecommendationChecklist } from './agent-choice-picker'
import './styles.css'

/** Human-readable tab names (the tab ids double as URL/state keys). */
const TAB_LABELS: Record<string, string> = {
  overview: 'Overview',
  specs: 'Specs',
  testplan: 'Test plan',
  implementation: 'Implementation',
  qa: 'QA',
  releasing: 'Releasing',
  assistant: 'Assistant',
  context: 'Context',
  memory: 'Memory',
  promotions: 'Lessons',
  tracker: 'Tracker',
}

/** Messages that report a failure get the red toast treatment. */
function isErrorMessage(message: string): boolean {
  return /^(could not|cannot|can't|error|failed|.*failed:|wizard failed|clone retry failed|disconnect failed)/i.test(message.trim())
}

type RunStatus = 'running' | 'paused' | 'completed' | 'error' | 'cancelled'
type PauseKind = 'clarification' | 'review' | 'user'
type TimelineStatus = 'running' | 'paused' | 'completed' | 'error'
type TimelineKind = 'run' | 'stage' | 'review' | 'input'
type BoardStatus = 'backlog' | 'initialized' | 'specified' | 'planned' | 'tasked' | 'implementing' | 'releasing' | 'done'
type ProjectModalTab = 'overview' | 'specs' | 'testplan' | 'implementation' | 'qa' | 'releasing' | 'assistant' | 'context' | 'memory' | 'promotions' | 'tracker'

type TimelineEntry = {
  id: string
  kind: TimelineKind
  stage?: string
  title: string
  detail?: string
  status: TimelineStatus
  createdAt: string
}

type RunSnapshot = {
  runId: string
  projectNamespace: string
  projectLabel: string
  projectPath: string
  feature?: string
  pipeline?: string
  stages: string[]
  reviewHarness: boolean
  humanInLoop: boolean
  status: RunStatus
  stage?: string
  pauseKind?: PauseKind
  log: string
  usage?: UsageSummary
  /** Checked-off tasks of the feature being implemented. */
  tasks?: { done: number; total: number; remaining: number }
  executiveSummary?: string
  timeline: TimelineEntry[]
  sessionFile?: string
  resumable?: boolean
  error?: string
  interrupted?: boolean
  queued?: boolean
  rerunnable?: boolean
  retryCount?: number
  createdAt: string
  updatedAt: string
}

type DryRunResponse = {
  status: 'dry-run'
  plan: unknown
}

type CreateRunResponse = RunSnapshot | DryRunResponse | { error: string }

type BoardArtifactLink = {
  label: string
  stepLabel: string
  href: string
  relativePath: string
  contentHash?: string
}

type ArtifactDiffEntry = {
  id: string
  relativePath: string
  label: string
  stepLabel: string
  change: 'added' | 'updated' | 'removed'
  previousHash?: string
  currentHash?: string
  createdAt: string
}

/** A feature of the project (a numbered directory under specs/); the first is the current one. */
type FeatureSummary = {
  id: string
  relativePath: string
  title: string
  /** What kind of work it is (bugfix, feature, mvp, …). */
  scope?: string
  current: boolean
  status: 'specified' | 'planned' | 'tasked' | 'implementing' | 'verified' | 'accepted' | 'delivering' | 'delivered'
  codeReview?: 'approved' | 'changes_requested'
  verification?: 'pass' | 'partial' | 'fail'
  delivery?: 'merged' | 'partial' | 'blocked'
  documents: Array<{ label: string; path: string }>
  /** Set when this intent was converted from an Intake item (012, US2). */
  intakeId?: string
}

type ProjectJob = { jobId: string; kind: string; status: string; displayStatus: string; runStage?: string; runPauseKind?: string; runError?: string; runPipeline?: string; triggerSource: string; runId?: string; createdAt: string; lastActivityAt?: string; workerHeartbeatAt?: string }

type OpenPullRequestLink = { githubRepo: string; number: number; url: string; title: string; draft: boolean }

type BoardCard = {
  projectId?: string
  projectNamespace: string
  projectLabel: string
  projectPath: string
  status: BoardStatus
  verificationStatus: 'pass' | 'partial' | 'fail' | 'missing'
  /** Set when someone accepted the feature although verification did not pass. */
  accepted?: { verificationStatus: string; acceptedBy: string; acceptedAt: string; note?: string }
  currentAgent: string
  estimate: string
  gateReadiness: GateReadiness[]
  usage?: UsageSummary
  /** Open pull requests of the feature being implemented or released. */
  pullRequests?: OpenPullRequestLink[]
  automationState?: {
    state: 'idle' | 'running' | 'needs_approval' | 'needs_clarification' | 'error' | 'blocked' | 'completed'
    message: string
    currentStage?: string
    assistantPrompt?: string
    actionLabel?: string
    updatedAt: string
  }
  updatedAt: string
  feature?: string
  featureScope?: string
  latestRun?: {
    runId: string
    status: RunStatus
    stage?: string
    /** The run's stages, and the feature description it was started with. */
    stages?: string[]
    feature?: string
  }
  recommendedAction?: {
    step: string
    label: string
    tab: ProjectModalTab
    reason: string
    /** Checks only a person can run; the acceptance note starts with them. */
    checklist?: string[]
  }
  /** Setup is running; the first step comes after it. */
  settingUp?: boolean
  artifactLinks: BoardArtifactLink[]
  archivedAt?: string
  pausedAt?: string
  /** Readable code (PLAT-12); also the page URL /spaces/PLAT-12. */
  code?: string
  artifactDiffs: ArtifactDiffEntry[]
  statusOverride?: BoardStatus
}

type BoardColumn = {
  id: BoardStatus
  title: string
  cards: BoardCard[]
}

type BoardResponse = {
  columns: BoardColumn[]
  archivedCount?: number
}

type ProjectMemoryResponse = {
  namespace: string
  projectLabel: string
  text: string
  manualText: string
  autoSummary: string
  updatedAt?: string
}

type ContextBundle = {
  projectNamespace: string
  projectPath: string
  org: Record<string, string>
  project: {
    memory: string
    manualMemory: string
    autoSummary: string
    sources: Array<{ source: string; title: string; fetchedAt: string }>
  }
  featureArtifacts: Array<{ label: string; path: string; content: string }>
  sourceSnapshots: Array<{ source: string; title: string; entityType: string; fetchedAt: string; content: string }>
  promptBundle: string
}

type PromotionProposal = {
  id: string
  projectNamespace: string
  title: string
  content: string
  targetFile: string
  status: 'pending' | 'approved' | 'rejected'
  createdAt: string
  decidedAt?: string
  decisionNotes?: string
}

type QAArtifactPreview = {
  label: string
  path: string
  exists: boolean
  content?: string
}

type SubAgentResult = {
  workstream: string
  outputFile: string
  summary: string
  log: string
  runtimeMs: number
  estimatedTokens: number
}

type SubagentWorkstreamStatus = {
  workstream: string
  status: 'running' | 'completed' | 'error'
  summary?: string
  log?: string
  outputFile?: string
  runtimeMs?: number
  estimatedTokens?: number
  branch?: string
  baseBranch?: string
  pullRequestUrl?: string
}

type SubagentJobSnapshot = {
  projectNamespace: string
  status: 'idle' | 'running' | 'completed' | 'error'
  featureDir?: string
  workstreams: SubagentWorkstreamStatus[]
  startedAt?: string
  completedAt?: string
  updatedAt: string
  error?: string
}

type QAOverview = {
  featureDir?: string
  verificationPassed: boolean
  verificationStatus: 'pass' | 'partial' | 'fail' | 'missing'
  artifacts: QAArtifactPreview[]
  /** Code review, delivery status and delivery report. */
  releaseArtifacts?: QAArtifactPreview[]
  codeReviewStatus?: 'approved' | 'changes_requested'
  deliveryStatus?: 'merged' | 'partial' | 'blocked'
  subagents: SubAgentResult[]
  currentJob: SubagentJobSnapshot
  jobHistory: SubagentJobSnapshot[]
}

type ProjectBootstrapResponse = {
  projectNamespace: string
  projectLabel: string
  projectPath: string
  created: boolean
  initializedGit: boolean
}

type WizardRepoDraft = {
  id: string
  label: string
  kind: 'local' | 'github'
  localPath: string
  githubRepo: string
  isPrimary: boolean
}

type RepoCloneStatus = 'pending' | 'cloning' | 'ready' | 'error'

type ProjectRepoRecord = {
  repoId: string
  label: string
  kind: 'local' | 'github'
  localPath?: string
  githubRepo?: string
  isPrimary: boolean
  cloneStatus?: RepoCloneStatus
  cloneError?: string
}

type DeletionPreview = {
  allowed: boolean
  archived: boolean
  confirmPhrase: string
  activity: { active: boolean; reasons: string[] }
  runs: number
  jobs: number
  snapshots: number
  repos: Array<{ label: string; kind: string; localPath: string | null; githubRepo: string | null; action: 'delete-clone' | 'delete-workspace' | 'keep-shared' | 'keep-local' | 'none' }>
}

type ResponsibilityView = {
  responsibilityId: string
  name: string
  standardKey?: string | null
  active: boolean
  assignments: Array<{ userId: string; name: string; email: string; active: boolean; primary: boolean; ordinal: number }>
  resolution: { status: 'explicit' | 'owner-fallback' | 'unresolved'; repairNeeded: boolean; assignees: Array<{ userId: string; name: string; email: string; primary: boolean }> }
}

type ProjectResponsibilities = { projectId: string; repairNeeded: boolean; responsibilities: ResponsibilityView[] }
type ResponsibilityMember = { userId: string; name: string; email: string; role: string }

type ProjectDetailRecord = {
  projectId: string
  slug: string
  name: string
  repos: ProjectRepoRecord[]
  code?: string | null
  archivedAt?: string | null
  pausedAt?: string | null
  integrations: Array<{ integrationId: string; kind: string; status: string; displayName?: string }>
  suggestionsJson?: {
    generatedAt: string
    basis: 'project' | 'plan'
    repositories: Array<{ fullName: string; reason: string; confidence: string; role: string; registered: boolean }>
    workAreas: Array<{ name: string; description: string; repositories: string[]; paths: string[]; risks?: string }>
    notes?: string
    newRepository?: NewRepositoryProposal
  } | null
}

type KnowledgeHit = {
  source: 'jira' | 'linear' | 'confluence' | 'github'
  id: string
  title: string
  url?: string
  snippet?: string
  type?: string
  status?: string
  updatedAt?: string
}

const KNOWLEDGE_SOURCE_LABEL: Record<KnowledgeHit['source'], string> = { jira: 'Jira', linear: 'Linear', confluence: 'Confluence', github: 'GitHub' }

type GitHubRepoOption = {
  fullName: string
  description?: string
  private: boolean
  defaultBranch?: string
}

type OnboardingStep = {
  id: 'clone' | 'init' | 'sync' | 'learn' | 'memory' | 'suggest' | 'setup'
  label: string
  hints: string[]
  status: 'pending' | 'active' | 'done' | 'skipped' | 'error'
  detail?: string
}

type OnboardingSnapshot = {
  projectId: string
  status: 'idle' | 'running' | 'ready' | 'error'
  steps: OnboardingStep[]
  runnable: boolean
  error?: string
}

const CLONE_STATUS_LABEL: Record<RepoCloneStatus, string> = {
  pending: 'clone queued',
  cloning: 'cloning…',
  ready: 'cloned',
  error: 'clone failed',
}

type WizardIntegrationDraft = {
  kind: 'github' | 'jira' | 'confluence'
  enabled: boolean
  displayName: string
}

type WizardState = {
  step: 1 | 2 | 3
  name: string
  description: string
  repos: WizardRepoDraft[]
  integrations: WizardIntegrationDraft[]
  firstFeature: string
  planContext: string
  model: string
  thinking: string
  pipelineName: string
}

type ChatEntry = {
  role: 'user' | 'assistant'
  content: string
  createdAt?: string
  kind?: 'chat' | 'input' | 'review' | 'agent'
  runId?: string
  sessionFile?: string
  relatedStages?: string[]
  relatedArtifacts?: Array<{ label: string; path: string; excerpt?: string }>
}

type TaskTrackerItem = {
  id: string
  parallel: boolean
  story?: string
  description: string
  raw: string
  group: string
  checked: boolean
  status: 'todo' | 'in_progress' | 'done' | 'blocked'
  note?: string
  lastRunReport?: string
  updatedAt: string
}

type GateReadiness = {
  stage: string
  tab: ProjectModalTab | 'qa' | 'assistant' | 'specs' | 'testplan' | 'implementation'
  color: 'green' | 'yellow' | 'red'
  reason: string
}

function newRepoDraft(isPrimary = false): WizardRepoDraft {
  return {
    id: `repo-${Math.random().toString(36).slice(2, 9)}`,
    label: '',
    kind: 'local',
    localPath: '',
    githubRepo: '',
    isPrimary,
  }
}

const INTEGRATION_KINDS = ['github', 'jira', 'confluence', 'slack', 'linear'] as const

const defaultWizard: WizardState = {
  step: 1,
  name: '',
  description: '',
  repos: [newRepoDraft(true)],
  integrations: [
    { kind: 'github', enabled: false, displayName: '' },
    { kind: 'jira', enabled: false, displayName: '' },
    { kind: 'confluence', enabled: false, displayName: '' },
  ],
  firstFeature: '',
  planContext: '',
  model: '', // empty = the server's default model (DEFAULT_MODEL / first configured provider)
  thinking: '',
  pipelineName: 'aidlc-classic',
}

function App() {
  const { me, refresh: refreshMe } = useAuth()
  // Undefined (older payload) counts as ready so the UI never blocks by mistake; the server still refuses.
  const modelsReady = me?.modelsReady !== false
  const serverDefaultModel = me?.defaultModel ? `auto: ${me.defaultModel}` : 'auto (organization routing)'
  const [board, setBoard] = useState<BoardResponse>({ columns: [] })
  // Which loads are in flight, a key per loader. A panel shows its skeleton
  // while its first load runs and it has nothing yet; background refreshes and
  // polls never replace real content with a skeleton.
  const [loadingKeys, setLoadingKeys] = useState<ReadonlySet<string>>(() => new Set(['board']))
  /** The step whose run is being started (its buttons show a spinner until the request answers). */
  const [startingStep, setStartingStep] = useState<string | null>(null)
  async function track<T>(key: string, task: () => Promise<T>): Promise<T> {
    setLoadingKeys((current) => (current.has(key) ? current : new Set(current).add(key)))
    try {
      return await task()
    } finally {
      setLoadingKeys((current) => { if (!current.has(key)) return current; const next = new Set(current); next.delete(key); return next })
    }
  }
  const isLoading = (key: string) => loadingKeys.has(key)
  const [selectedCard, setSelectedCard] = useState<BoardCard | null>(null)
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false)
  const [activeProjectTab, setActiveProjectTab] = useState<ProjectModalTab>('overview')
  // The open project's open pull requests, looked up on GitHub when it opens.
  const [projectPullRequests, setProjectPullRequests] = useState<OpenPullRequestLink[] | null>(null)
  // The open project's features, newest (current) first.
  const [projectFeatures, setProjectFeatures] = useState<FeatureSummary[]>([])
  // The intent open in the viewer (its documents and history), by directory id.
  const [viewingIntent, setViewingIntent] = useState<string | null>(null)
  // The hand-off a deep link (`/spaces/:code/intents/:id?handoff=…`) opened the viewer for.
  const [viewingHandoff, setViewingHandoff] = useState<string | null>(null)
  // Themed modal for stage-input prompts (feature/constitution/checklistDomain).
  // Set to a request object with a resolver Promise; the modal renders and
  // calls resolve(value|null) on submit/cancel. Replaces window.prompt().
  const [stageInputPrompt, setStageInputPrompt] = useState<{
    title: string
    label: string
    placeholder: string
    /** Ask for the intent's scope too (New intent). */
    withScope?: boolean
    resolve: (value: string | null, scope?: string) => void
  } | null>(null)

  function promptForStageInput(field: 'feature' | 'constitution' | 'checklistDomain'): Promise<string | null> {
    const config = {
      feature: {
        title: 'Intent to specify',
        label: 'Describe the intent the AI should specify.',
        placeholder: 'e.g. "Add reusable signing templates so users can share configs across projects."',
      },
      constitution: {
        title: 'Constitution statement',
        label: 'The guiding principles for this project.',
        placeholder: 'e.g. "Every change must ship with a test. No breaking changes without a migration path."',
      },
      checklistDomain: {
        title: 'Checklist domain',
        label: 'Which area should the checklist cover?',
        placeholder: 'e.g. "auth", "billing", "release readiness"',
      },
    }[field]
    return new Promise((resolve) => {
      setStageInputPrompt({ ...config, resolve })
    })
  }

  /** The New intent dialog: a description and a scope ('auto' lets the agent decide). */
  function promptForIntent(): Promise<{ description: string; scope: string } | null> {
    return new Promise((resolve) => {
      setStageInputPrompt({
        title: 'New intent',
        label: 'Describe the intent the AI should specify, and what kind of work it is.',
        placeholder: 'e.g. "Add reusable signing templates so users can share configs across projects."',
        withScope: true,
        resolve: (value, scope) => resolve(value ? { description: value, scope: scope ?? AUTO_SCOPE } : null),
      })
    })
  }
  const [wizard, setWizard] = useState<WizardState>(defaultWizard)
  const [isWizardOpen, setIsWizardOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  // Team settings page (/teams/<slug>) replaces the board while open.
  const [teamPageSlug, setTeamPageSlug] = useState<string | null>(null)
  const [orgPageOpen, setOrgPageOpen] = useState(false)
  // Work inbox / Outbound updates are sub-pages of Integrations, rendered in
  // the shell (header + navigation) rather than as standalone pages.
  const [workSurface, setWorkSurface] = useState<'intake' | 'outbound' | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [boardQuery, setBoardQuery] = useState('')
  const archivedCardsRef = useRef<BoardCard[]>([])
  // Archived projects live in a dropdown, never on the board itself.
  const [boardView, setBoardView] = useState<'board' | 'list'>(() => {
    try { return window.localStorage.getItem('spaces:boardView') === 'list' ? 'list' : 'board' } catch { return 'board' }
  })
  useEffect(() => { try { window.localStorage.setItem('spaces:boardView', boardView) } catch { /* ignore */ } }, [boardView])
  // Non-error status messages fade out on their own; errors stay until dismissed.
  useEffect(() => {
    if (!statusMessage || isErrorMessage(statusMessage)) return
    const timer = window.setTimeout(() => setStatusMessage(''), 7000)
    return () => window.clearTimeout(timer)
  }, [statusMessage])
  const [currentRun, setCurrentRun] = useState<RunSnapshot | null>(null)
  const [projectMemory, setProjectMemory] = useState('')
  const [autoMemorySummary, setAutoMemorySummary] = useState('')
  const [memoryStatus, setMemoryStatus] = useState('No project selected.')
  const [sharedContext, setSharedContext] = useState<ContextBundle | null>(null)
  const [qaOverview, setQaOverview] = useState<QAOverview | null>(null)
  const [promotions, setPromotions] = useState<PromotionProposal[]>([])
  const [promotionTitle, setPromotionTitle] = useState('')
  const [promotionContent, setPromotionContent] = useState('')
  const [estimateInput, setEstimateInput] = useState('')
  const [chatInput, setChatInput] = useState('')
  const [chatEntries, setChatEntries] = useState<ChatEntry[]>([])
  const [chatSearch, setChatSearch] = useState('')
  const [chatKindFilter, setChatKindFilter] = useState<'all' | 'chat' | 'input' | 'review' | 'agent'>('all')
  const [clarification, setClarification] = useState('')
  const [taskTrackerItems, setTaskTrackerItems] = useState<TaskTrackerItem[]>([])
  const [taskGraph, setTaskGraph] = useState<{ nodes: Array<{ id: string; label: string; phase: string; story?: string; parallel: boolean; status: string }>; edges: Array<{ from: string; to: string }> }>({ nodes: [], edges: [] })
  const [orchestrator, setOrchestrator] = useState<{ autonomousMode: boolean; maxConcurrent: number; speedMode?: 'fast' | 'balanced' | 'quality' } | null>(null)
  const [projectJobs, setProjectJobs] = useState<ProjectJob[]>([])

  /** Force kill a stuck job: its run is cancelled and the worker holding it killed. */
  async function forceKillJob(job: ProjectJob) {
    if (!selectedProjectNamespace) return
    if (!window.confirm(`Force kill ${job.runPipeline ?? job.kind}${job.runId ? ` (run ${job.runId.slice(0, 8)})` : ''}? The run is cancelled and the worker holding it is killed; start it again afterwards if it should continue.`)) return
    try {
      const data = await json<{ jobs: ProjectJob[] }>(`/api/projects/${selectedProjectNamespace}/jobs/${encodeURIComponent(job.jobId)}/kill`, { method: 'POST' })
      setProjectJobs(data.jobs)
      setStatusMessage('Job force killed: its run is cancelled and its worker stopped.')
      await refreshBoard()
    } catch (error) {
      setStatusMessage(`Could not force kill the job: ${toMessage(error)}`)
    }
  }
  const [projectAgents, setProjectAgents] = useState<Array<{ agentId: string; role: string; status: string; lastUsedAt?: string }>>([])
  const [inspectedRun, setInspectedRun] = useState<RunSnapshot | null>(null)
  const [projectDetail, setProjectDetail] = useState<ProjectDetailRecord | null>(null)
  const [responsibilities, setResponsibilities] = useState<ProjectResponsibilities | null>(null)
  const [responsibilityMembers, setResponsibilityMembers] = useState<ResponsibilityMember[]>([])
  const [editingResponsibility, setEditingResponsibility] = useState<string | null>(null)
  const [responsibilityDraft, setResponsibilityDraft] = useState<string[]>([])
  const [responsibilitiesBusy, setResponsibilitiesBusy] = useState(false)
  // Delete-project flow: preview of what goes, then a typed "delete" confirmation.
  const [deletion, setDeletion] = useState<{ open: boolean; loading: boolean; preview: DeletionPreview | null; confirm: string; busy: boolean; error: string }>({ open: false, loading: false, preview: null, confirm: '', busy: false, error: '' })
  const [githubRepos, setGithubRepos] = useState<GitHubRepoOption[] | null>(null)
  const [githubReposNote, setGithubReposNote] = useState('')
  const [onboarding, setOnboarding] = useState<{ projectName: string; snapshot: OnboardingSnapshot } | null>(null)
  const [onboardingHintIndex, setOnboardingHintIndex] = useState(0)
  // After onboarding: suggested repositories/work areas to review before the first run.
  type WizardSuggestions = NonNullable<ProjectDetailRecord['suggestionsJson']>
  const [onboardingReview, setOnboardingReview] = useState<{ projectId: string; suggestions: WizardSuggestions; adding: string[]; resolve: () => void } | null>(null)

  /** Register a suggested repo on the just-created project (clone starts in the background). */
  async function addSuggestedRepo(projectId: string, fullName: string) {
    setOnboardingReview((c) => c ? { ...c, adding: [...c.adding, fullName] } : c)
    try {
      await postJson(`/api/projects/${projectId}/repos`, { label: fullName.split('/')[1] ?? fullName, kind: 'github', githubRepo: fullName, isPrimary: false })
      setOnboardingReview((c) => c ? { ...c, suggestions: { ...c.suggestions, repositories: c.suggestions.repositories.map((r) => r.fullName === fullName ? { ...r, registered: true } : r) } } : c)
    } catch (error) {
      setStatusMessage(`Could not add ${fullName}: ${toMessage(error)}`)
    } finally {
      setOnboardingReview((c) => c ? { ...c, adding: c.adding.filter((n) => n !== fullName) } : c)
    }
  }
  // "Import from Jira / Linear" in the wizard: search state + items to attach after creation.
  const [importSearch, setImportSearch] = useState<{ source: 'jira' | 'linear' | 'confluence' | 'github'; query: string; results: KnowledgeHit[]; loading: boolean; note: string }>({ source: 'linear', query: '', results: [], loading: false, note: '' })
  const [importedItems, setImportedItems] = useState<Array<{ source: 'jira' | 'linear' | 'confluence' | 'github'; id: string; title: string; url?: string }>>([])
  const [knowledgeSources, setKnowledgeSources] = useState<string[]>([])

  // Per-project knowledge scope (Context tab): which integrations/repos this project's agents may query.
  const [knowledgeScope, setKnowledgeScope] = useState<{
    config: { sources?: KnowledgeHit['source'][]; jira?: { projects?: string[] }; linear?: { teams?: string[]; projects?: string[] }; confluence?: { spaces?: string[] }; github?: { repos?: string[] } }
    connected: KnowledgeHit['source'][]
    registeredRepos: string[]
    effective?: { sources: string[] }
  } | null>(null)
  const [knowledgeScopeBusy, setKnowledgeScopeBusy] = useState(false)
  // Worker serving the open project (per-project supervisor or the shared worker).
  const [projectWorker, setProjectWorker] = useState<{ state: 'hot' | 'warm' | 'stale' | 'shared' | 'none'; sharedWorkers: number; worker: { workerId: string; pid?: number; activeJobs: number; pausedRuns: number; lastHeartbeatAt: string } | null } | null>(null)

  // Repositories the current plan says the feature touches (from plan.md "## Repositories"),
  // matched against registered repos so missing ones can be added in one click.
  type PlanRepo = { name: string; note: string; flaggedUnregistered: boolean; githubRepo?: string; registered: boolean; repoId?: string; cloneStatus?: string }
  const [planRepos, setPlanRepos] = useState<PlanRepo[]>([])
  const [repoForm, setRepoForm] = useState<{ open: boolean; kind: 'github' | 'local'; label: string; githubRepo: string; localPath: string; busy: boolean; note: string }>({ open: false, kind: 'github', label: '', githubRepo: '', localPath: '', busy: false, note: '' })

  async function loadPlanRepos(namespace: string) {
    return track('plan-repos', async () => {
      try {
        const payload = await getJson<{ repositories: PlanRepo[] }>(`/api/projects/${namespace}/plan-repos`)
        setPlanRepos(payload.repositories ?? [])
      } catch { setPlanRepos([]) }
    })
  }

  async function loadResponsibilities(projectId: string) {
    return track('responsibilities', async () => {
      try {
        const data = await getJson<ProjectResponsibilities>(`/api/projects/${projectId}/responsibilities`)
        setResponsibilities(data)
      } catch {
        setResponsibilities(null)
      }
      // Team membership is only needed for the editor; a failure to load it must
      // not hide the read-only responsibility status.
      if (me?.activeTeam?.teamId) {
        try {
          const team = await getJson<{ members: ResponsibilityMember[] }>(`/api/teams/${me.activeTeam.teamId}`)
          setResponsibilityMembers(team.members)
        } catch {
          setResponsibilityMembers([])
        }
      }
    })
  }

  async function startResponsibilityEdit(item: ResponsibilityView) {
    setEditingResponsibility(item.responsibilityId)
    setResponsibilityDraft(item.assignments.filter((assignment) => assignment.active).sort((a, b) => a.ordinal - b.ordinal).map((assignment) => assignment.userId))
    // The member list may not have been available when the project first opened
    // (for example on a direct /spaces/<code> visit before /api/me resolved).
    if (responsibilityMembers.length === 0 && me?.activeTeam?.teamId) {
      try {
        const team = await getJson<{ members: ResponsibilityMember[] }>(`/api/teams/${me.activeTeam.teamId}`)
        setResponsibilityMembers(team.members)
      } catch {
        // the editor still renders; saving a draft remains possible
      }
    }
  }

  function moveResponsibilityAssignee(userId: string, direction: -1 | 1) {
    setResponsibilityDraft((current) => {
      const from = current.indexOf(userId)
      const to = from + direction
      if (from < 0 || to < 0 || to >= current.length) return current
      const next = [...current]
      ;[next[from], next[to]] = [next[to]!, next[from]!]
      return next
    })
  }

  async function saveResponsibilityAssignments(item: ResponsibilityView) {
    if (!projectDetail) return
    setResponsibilitiesBusy(true)
    try {
      const updated = await putJson<ResponsibilityView>(`/api/projects/${projectDetail.projectId}/responsibilities/${item.responsibilityId}/assignments`, { userIds: responsibilityDraft })
      setResponsibilities((current) => current ? { ...current, responsibilities: current.responsibilities.map((entry) => entry.responsibilityId === updated.responsibilityId ? updated : entry) } : current)
      setEditingResponsibility(null)
      setStatusMessage(`${item.name} assignments saved.`)
    } catch (error) {
      setStatusMessage(`Could not save ${item.name}: ${toMessage(error)}`)
    } finally {
      setResponsibilitiesBusy(false)
    }
  }

  async function repairResponsibilities() {
    if (!projectDetail) return
    setResponsibilitiesBusy(true)
    try {
      setResponsibilities(await postJson<ProjectResponsibilities>(`/api/projects/${projectDetail.projectId}/responsibilities/migrate`, {}))
      setStatusMessage('Project responsibilities repaired.')
    } catch (error) {
      setStatusMessage(`Could not repair responsibilities: ${toMessage(error)}`)
    } finally {
      setResponsibilitiesBusy(false)
    }
  }

  async function refreshProjectRepos() {
    return track('repos', async () => {
      if (!projectDetail) return
      try {
        const detail = await getJson<ProjectDetailRecord>(`/api/projects/${projectDetail.projectId}`)
        setProjectDetail(detail)
      } catch { /* keep current */ }
      if (selectedProjectNamespace) await loadPlanRepos(selectedProjectNamespace)
    })
  }

  /** Register a repo on the open project; GitHub repos start cloning immediately. */
  async function addProjectRepo(input: { kind: 'github' | 'local'; label: string; githubRepo?: string; localPath?: string }) {
    if (!projectDetail) return
    setRepoForm((c) => ({ ...c, busy: true, note: '' }))
    try {
      await postJson(`/api/projects/${projectDetail.projectId}/repos`, {
        label: input.label.trim() || (input.githubRepo?.split('/')[1] ?? input.localPath?.split('/').pop() ?? 'repo'),
        kind: input.kind,
        githubRepo: input.kind === 'github' ? input.githubRepo?.trim() : undefined,
        localPath: input.kind === 'local' ? input.localPath?.trim() : undefined,
        isPrimary: false,
      })
      setRepoForm({ open: false, kind: 'github', label: '', githubRepo: '', localPath: '', busy: false, note: '' })
      setStatusMessage(`Added repository ${input.githubRepo ?? input.localPath}${input.kind === 'github' ? ' — cloning in the background.' : '.'}`)
      await refreshProjectRepos()
    } catch (error) {
      setRepoForm((c) => ({ ...c, busy: false, note: `Could not add repository: ${toMessage(error)}` }))
    }
  }

  async function updateProjectRepo(repo: ProjectRepoRecord, patch: { label?: string; githubRepo?: string; localPath?: string; isPrimary?: boolean }) {
    if (!projectDetail) return
    try {
      await fetch(`/api/projects/${projectDetail.projectId}/repos/${repo.repoId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
      await refreshProjectRepos()
    } catch (error) {
      setStatusMessage(`Could not update repository: ${toMessage(error)}`)
    }
  }

  async function loadProjectWorker(projectId: string) {
    return track('worker', async () => {
      try {
        setProjectWorker(await getJson<NonNullable<typeof projectWorker>>(`/api/projects/${projectId}/worker`))
      } catch { setProjectWorker(null) }
    })
  }
  const [knowledgeScopeNote, setKnowledgeScopeNote] = useState('')

  async function loadProjectKnowledge(projectId: string) {
    return track('knowledge-scope', async () => {
      try {
        setKnowledgeScope(await getJson<NonNullable<typeof knowledgeScope>>(`/api/projects/${projectId}/knowledge`))
      } catch { setKnowledgeScope(null) }
    })
  }

  async function saveProjectKnowledge() {
    if (!projectDetail || !knowledgeScope) return
    setKnowledgeScopeBusy(true)
    try {
      const response = await fetch(`/api/projects/${projectDetail.projectId}/knowledge`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(knowledgeScope.config),
      })
      const payload = await response.json() as { config: NonNullable<typeof knowledgeScope>['config']; effective: { sources: string[] }; error?: string }
      if (payload.error) throw new Error(payload.error)
      setKnowledgeScope((c) => c ? { ...c, config: payload.config, effective: payload.effective } : c)
      setKnowledgeScopeNote(`Saved. Agents on this project can now query: ${payload.effective.sources.length ? payload.effective.sources.map((s) => KNOWLEDGE_SOURCE_LABEL[s as KnowledgeHit['source']]).join(', ') : 'nothing (no sources selected)'}.`)
      if (selectedProjectNamespace) void loadProjectContext(selectedProjectNamespace)
    } catch (error) {
      setKnowledgeScopeNote(`Could not save: ${toMessage(error)}`)
    } finally {
      setKnowledgeScopeBusy(false)
    }
  }

  function setScopeList(path: 'jira.projects' | 'linear.teams' | 'linear.projects' | 'confluence.spaces' | 'github.repos', raw: string) {
    const list = raw.split(',').map((v) => v.trim()).filter(Boolean)
    setKnowledgeScope((c) => {
      if (!c) return c
      const [group, key] = path.split('.') as ['jira' | 'linear' | 'confluence' | 'github', string]
      return { ...c, config: { ...c.config, [group]: { ...(c.config[group] ?? {}), [key]: list } } }
    })
  }

  async function loadKnowledgeSources() {
    return track('knowledge-sources', async () => {
      try {
        const payload = await getJson<{ sources: string[] }>('/api/knowledge/sources')
        setKnowledgeSources(payload.sources)
      } catch { setKnowledgeSources([]) }
    })
  }

  async function runImportSearch() {
    const query = importSearch.query.trim()
    if (!query) return
    setImportSearch((c) => ({ ...c, loading: true, note: '' }))
    try {
      const response = await fetch(`/api/knowledge/search?source=${importSearch.source}&q=${encodeURIComponent(query)}&limit=10`)
      const payload = await response.json() as { hits: KnowledgeHit[]; error?: string }
      setImportSearch((c) => ({ ...c, loading: false, results: payload.hits ?? [], note: payload.error ?? (payload.hits?.length ? '' : 'No matches.') }))
    } catch (error) {
      setImportSearch((c) => ({ ...c, loading: false, results: [], note: toMessage(error) }))
    }
  }

  /** Pull one ticket/doc into the wizard: fills name/description/first feature and queues it as a project source. */
  async function useImportedItem(hit: KnowledgeHit) {
    setImportSearch((c) => ({ ...c, loading: true }))
    try {
      const response = await fetch(`/api/knowledge/item?source=${hit.source}&id=${encodeURIComponent(hit.id)}`)
      const doc = await response.json() as { title: string; content: string; url?: string; error?: string }
      if (doc.error) throw new Error(doc.error)
      const body = doc.content.replace(/^# .*\n/, '').trim()
      setWizard((c) => ({
        ...c,
        name: c.name.trim() || doc.title,
        description: c.description.trim() || body.slice(0, 1500),
        firstFeature: c.firstFeature.trim() || `${hit.id}: ${doc.title}\n\n${body.slice(0, 2500)}`,
      }))
      setImportedItems((c) => c.some((i) => i.source === hit.source && i.id === hit.id) ? c : [...c, { source: hit.source, id: hit.id, title: doc.title, url: doc.url }])
      setImportSearch((c) => ({ ...c, loading: false, note: `Imported ${hit.id}. It will be attached to the project as a knowledge source.` }))
    } catch (error) {
      setImportSearch((c) => ({ ...c, loading: false, note: `Import failed: ${toMessage(error)}` }))
    }
  }

  // Rotate the active onboarding step's sub-messages while it runs.
  useEffect(() => {
    if (!onboarding || onboarding.snapshot.status !== 'running') return
    const timer = setInterval(() => setOnboardingHintIndex((i) => i + 1), 2200)
    return () => clearInterval(timer)
  }, [onboarding?.snapshot.status])
  const [appIntegrations, setAppIntegrations] = useState<Array<{ kind: string; status: string; displayName?: string; updatedAt: string; credentialsOk?: boolean }>>([])
  const [isIntegrationsModalOpen, setIsIntegrationsModalOpen] = useState(false)
  const connectedIntegrationCount = INTEGRATION_KINDS.reduce(
    (n, kind) => n + (appIntegrations.some((i) => i.kind === kind && i.status === 'connected') ? 1 : 0),
    0,
  )
  const allIntegrationsConnected = connectedIntegrationCount === INTEGRATION_KINDS.length
  const [clarifyForm, setClarifyForm] = useState({ boardItem: '', repoPath: '', runtime: '', storage: '', notification: '', testFramework: '', extra: '' })
  const [draggedProjectNamespace, setDraggedProjectNamespace] = useState('')
  // Full card of the currently-dragged project so drop targets can inspect
  // its recommendedAction to decide whether this lane is a legal destination.
  // Cleared on dragEnd regardless of whether the drop was accepted.
  const [draggedCard, setDraggedCard] = useState<BoardCard | null>(null)
  const [memoryBusy, setMemoryBusy] = useState(false)
  const [qaBusy, setQaBusy] = useState(false)
  const [promotionBusy, setPromotionBusy] = useState(false)
  const runEventSourceRef = useRef<EventSource | null>(null)
  // Tracks which runId the SSE is currently subscribed to. Used to detect
  // when we switch projects/runs so we can close the old stream — without
  // this, opening a project that has no active run leaves the previous
  // project's live SSE writing into currentRun (cross-project log leak).
  const connectedRunIdRef = useRef<string | null>(null)
  const subagentEventSourceRef = useRef<EventSource | null>(null)
  // A dropped live log (a deploy restarting the web service, a network blip)
  // reconnects on its own with backoff; before, it closed for good and the run
  // looked empty until the page was reloaded.
  const runReconnectRef = useRef<{ timer?: ReturnType<typeof setTimeout>; attempt: number }>({ attempt: 0 })

  function disconnectRunEvents(): void {
    if (runReconnectRef.current.timer) clearTimeout(runReconnectRef.current.timer)
    runReconnectRef.current = { attempt: 0 }
    runEventSourceRef.current?.close()
    runEventSourceRef.current = null
    connectedRunIdRef.current = null
  }

  const selectedProjectNamespace = selectedCard?.projectNamespace
  // The open project, readable from callbacks that finish later (a slow
  // latest-run answer, a live log still streaming): what they bring for another
  // project is dropped instead of replacing this project's run with one the
  // agent bar then hides ("no run" until the next poll).
  const openNamespaceRef = useRef<string | undefined>(selectedProjectNamespace)
  openNamespaceRef.current = selectedProjectNamespace
  useEffect(() => {
    setProjectPullRequests(null)
    if (!selectedProjectNamespace) return
    let cancelled = false
    getJson<{ pullRequests: OpenPullRequestLink[] }>(`/api/projects/${selectedProjectNamespace}/pull-requests`)
      .then((data) => { if (!cancelled) setProjectPullRequests(data.pullRequests) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [selectedProjectNamespace])
  // A run paused by a person has no question to answer; the dock offers Resume instead.
  const canAnswer = currentRun?.status === 'paused' && currentRun?.resumable !== false && currentRun?.pauseKind !== 'user'

  useEffect(() => {
    void refreshBoard()
    void loadAppIntegrations()
    return () => {
      disconnectRunEvents()
      subagentEventSourceRef.current?.close()
    }
  }, [])

  // Auto-refresh the board every 10s while the tab is visible. Skips when
  // hidden (e.g. background tab) to avoid wasted requests, and refreshes
  // immediately on visibility-change so re-focusing catches up quickly.
  useEffect(() => {
    const REFRESH_MS = 10_000
    let interval: ReturnType<typeof setInterval> | undefined
    function start() {
      if (interval) return
      interval = setInterval(() => { void refreshBoard() }, REFRESH_MS)
    }
    function stop() {
      if (interval) { clearInterval(interval); interval = undefined }
    }
    function onVisibility() {
      if (document.hidden) {
        stop()
      } else {
        void refreshBoard()
        start()
      }
    }
    if (!document.hidden) start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [])

  // Auto-poll latest-run + jobs every 10s while a project modal is open.
  // Catches missed SSE updates, discovers externally-triggered runs, and
  // clears stale currentRun stubs when the actual run moves on.
  useEffect(() => {
    if (!isProjectModalOpen || !selectedProjectNamespace) return
    const namespace = selectedProjectNamespace
    const interval = setInterval(() => {
      void loadLatestRun(namespace)
      void loadProjectJobs(namespace)
    }, 10_000)
    return () => clearInterval(interval)
  }, [isProjectModalOpen, selectedProjectNamespace])

  const selectedCardFresh = useMemo(() => {
    if (!selectedProjectNamespace) return selectedCard
    for (const column of board.columns) {
      const match = column.cards.find((card) => card.projectNamespace === selectedProjectNamespace)
      if (match) return match
    }
    return selectedCard
  }, [board, selectedCard, selectedProjectNamespace])
  // Features change when a new one starts or the current one moves on: refetch with the lane and feature.
  useEffect(() => {
    if (!selectedProjectNamespace) { setProjectFeatures([]); return }
    let cancelled = false
    void track('features', () => getJson<{ features: FeatureSummary[] }>(`/api/projects/${selectedProjectNamespace}/features`))
      .then((data) => { if (!cancelled) setProjectFeatures(data.features) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [selectedProjectNamespace, selectedCardFresh?.status, selectedCardFresh?.feature])

  /**
   * Start the project's next feature: specify asks what it is and opens a new
   * numbered feature. A current feature that is not finished is parked (it
   * stays in the Features list); the person confirms that first.
   */
  /** Continue an earlier, unfinished feature: it becomes the active one (and its branch is checked out where safe). */
  async function activateFeature(feature: FeatureSummary) {
    if (!selectedProjectNamespace) return
    if (!window.confirm(`Continue "${feature.title}"? It becomes the active intent: the board, next steps and runs work on it, and each repository switches to its branch ${feature.id} where that is safe.`)) return
    try {
      const result = await postJson<{ features: FeatureSummary[]; branches: Array<{ repo: string; switched: boolean; reason?: string }> }>(`/api/projects/${selectedProjectNamespace}/features/${encodeURIComponent(feature.id)}/activate`, {})
      setProjectFeatures(result.features)
      const skipped = result.branches.filter((b) => !b.switched && b.reason !== 'already on it' && b.reason !== 'no branch for this intent here')
      setStatusMessage(`${feature.title} is the active intent.${skipped.length ? ` Left as they are: ${skipped.map((b) => `${b.repo} (${b.reason})`).join('; ')}.` : ''}`)
      await refreshBoard()
    } catch (error) {
      setStatusMessage(toMessage(error))
    }
  }

  /** Rename a feature: rewrites its spec's title (the directory and branch keep their names). */
  async function renameFeatureTitle(feature: FeatureSummary) {
    if (!selectedProjectNamespace) return
    const title = window.prompt(`New title for ${feature.id}`, feature.title)
    if (title === null || !title.trim() || title.trim() === feature.title) return
    try {
      const response = await fetch(`/api/projects/${selectedProjectNamespace}/features/${encodeURIComponent(feature.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: title.trim() }),
      })
      const data = (await response.json().catch(() => ({}))) as { features?: FeatureSummary[]; error?: string }
      if (!response.ok) throw new Error(data.error ?? `${response.status}`)
      setProjectFeatures(data.features ?? [])
      setStatusMessage(`Renamed ${feature.id} to "${title.trim()}".`)
      await refreshBoard()
    } catch (error) {
      setStatusMessage(toMessage(error))
    }
  }

  /** Delete a feature that was never delivered: its spec, plan, tasks and reports are removed. */
  async function deleteFeature(feature: FeatureSummary) {
    if (!selectedProjectNamespace) return
    if (!window.confirm(`Delete "${feature.title}" (${feature.id})? Its spec, plan, tasks and reports are removed from the project. Git branches and pull requests on GitHub are left as they are. This cannot be undone.`)) return
    try {
      const response = await fetch(`/api/projects/${selectedProjectNamespace}/features/${encodeURIComponent(feature.id)}`, { method: 'DELETE' })
      const data = (await response.json().catch(() => ({}))) as { features?: FeatureSummary[]; error?: string }
      if (!response.ok) throw new Error(data.error ?? `${response.status}`)
      setProjectFeatures(data.features ?? [])
      setStatusMessage(`Deleted ${feature.title}.`)
      await refreshBoard()
    } catch (error) {
      setStatusMessage(toMessage(error))
    }
  }

  async function startNewFeature() {
    const current = projectFeatures[0]
    // Finished as the server counts it: verification passed, accepted, or merged.
    // A delivery report alone (partial, blocked) is not.
    const unfinished = Boolean(current && !(current.verification === 'pass' || current.status === 'accepted' || current.delivery === 'merged'))
    if (unfinished && !window.confirm(`"${current!.title}" is not finished (${current!.status}). Start a new intent anyway? It stays in the Intents list, and the project moves on to the new one.`)) return
    // Always forced: this is an explicit request for a new feature, so neither the
    // duplicate check nor the engine's unfinished-feature guard may turn it into a continuation.
    await executeStep('specify', 'specs', undefined, { force: true })
  }

  async function refreshBoard() {
    return track('board', async () => {
      try {
        const nextBoard = await getJson<BoardResponse>('/api/board')
        setBoard(nextBoard)
        if (selectedProjectNamespace) {
          for (const column of nextBoard.columns) {
            const match = column.cards.find((card) => card.projectNamespace === selectedProjectNamespace)
            if (match) {
              setSelectedCard(match)
              break
            }
          }
        }
      } catch (error) {
        setStatusMessage(`Could not load board: ${toMessage(error)}`)
      }
    })
  }

  /** Leave the project page: back to the board, URL reset to /. */
  function closeProject() {
    setIsProjectModalOpen(false)
    document.title = 'Spaces'
    if (window.location.pathname.startsWith('/spaces/')) window.history.pushState({}, '', '/')
  }

  /** Open a project from its readable code (the /spaces/<code> URL). */
  async function openProjectByCode(code: string, viaUrl = true) {
    try {
      const detail = await getJson<{ slug: string }>(`/api/projects/by-code/${encodeURIComponent(code)}`)
      await openProjectBySlug(detail.slug, viaUrl)
    } catch (error) {
      setStatusMessage(`Could not open project ${code.toUpperCase()}: ${toMessage(error)}`)
      if (viaUrl) window.history.replaceState({}, '', '/')
    }
  }

  /** Open a project by slug, wherever its card lives (board or archived). */
  async function openProjectBySlug(slug: string, viaUrl = false, preferredTab?: ProjectModalTab) {
    const everything = await getJson<BoardResponse>('/api/board?archived=1')
    const card = everything.columns.flatMap((c) => c.cards).find((c) => c.projectNamespace === slug)
    if (!card) { setStatusMessage('That project is not visible in your current team.'); if (viaUrl) window.history.replaceState({}, '', '/'); return }
    await openProject(card, preferredTab, viaUrl)
  }

  async function openProject(card: BoardCard, preferredTab?: ProjectModalTab, viaUrl = false) {
    // The project is a page with its own URL, so links and refreshes land on it.
    const path = `/spaces/${encodeURIComponent(card.code ?? card.projectNamespace)}`
    if (window.location.pathname !== path) {
      if (viaUrl) window.history.replaceState({}, '', path)
      else window.history.pushState({}, '', path)
    }
    document.title = `${card.code ? `${card.code} · ` : ''}${card.projectLabel} · Spaces`
    // Tear down any previously-connected run SSE before switching projects.
    // loadLatestRun() below will re-open one if the new project has an active
    // run; if it doesn't, the stream stays closed. Without this, the previous
    // project's live log keeps overwriting currentRun during the switch.
    disconnectRunEvents()
    openNamespaceRef.current = card.projectNamespace
    setSelectedCard(card)
    setEstimateInput(card.estimate.replace(/ \((user|ai)\)$/,'').replace(/ \(ai-est\)$/,''))
    setIsProjectModalOpen(true)
    const defaultTab: ProjectModalTab = card.automationState?.state === 'needs_approval' || card.automationState?.state === 'needs_clarification'
      ? 'assistant'
      : 'overview'
    setActiveProjectTab(preferredTab ?? defaultTab)
    setChatEntries([])
    setChatInput('')
    setCurrentRun(null)
    await Promise.all([
      loadProjectMemory(card.projectNamespace),
      loadProjectContext(card.projectNamespace),
      loadProjectQA(card.projectNamespace),
      loadPromotions(),
      loadAssistantHistory(card.projectNamespace),
      loadLatestRun(card.projectNamespace),
      loadTaskTracker(card.projectNamespace),
      loadOrchestrator(card.projectNamespace),
      loadProjectJobs(card.projectNamespace),
    ])
  }

  async function loadOrchestrator(namespace: string) {
    return track('orchestrator', async () => {
      try {
        setOrchestrator(await getJson<{ autonomousMode: boolean; maxConcurrent: number; speedMode?: 'fast' | 'balanced' | 'quality' }>(`/api/projects/${namespace}/orchestrator`))
      } catch {
        setOrchestrator(null)
      }
      // Resolve the DB projectId + integrations by looking up project by slug.
      try {
        const projects = await getJson<Array<{ projectId: string; slug: string }>>('/api/projects')
        const proj = projects.find((p) => p.slug === namespace)
        if (proj) {
          const detail = await getJson<ProjectDetailRecord>(`/api/projects/${proj.projectId}`)
          setProjectDetail(detail)
          void loadResponsibilities(detail.projectId)
          void loadProjectKnowledge(detail.projectId)
          void loadProjectWorker(detail.projectId)
          void loadPlanRepos(namespace)
        } else {
          setProjectDetail(null)
        }
      } catch {
        setProjectDetail(null)
      }
    })
  }

  async function openDeletion() {
    if (!projectDetail) return
    setDeletion({ open: true, loading: true, preview: null, confirm: '', busy: false, error: '' })
    try {
      const preview = await getJson<DeletionPreview>(`/api/projects/${projectDetail.projectId}/deletion-check`)
      setDeletion((d) => ({ ...d, loading: false, preview }))
    } catch (error) {
      setDeletion((d) => ({ ...d, loading: false, error: error instanceof Error ? error.message : String(error) }))
    }
  }

  /** Archived projects for the sidebar menu (newest archived first). */
  async function loadArchivedCards(): Promise<BoardCard[]> {
    const archivedBoard = await getJson<BoardResponse>('/api/board?archived=1')
    const cards = archivedBoard.columns.flatMap((c) => c.cards).filter((c) => c.archivedAt).sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''))
    archivedCardsRef.current = cards
    return cards
  }
  function openArchived(summary: ArchivedCardSummary) {
    const card = archivedCardsRef.current.find((c) => c.projectNamespace === summary.projectNamespace)
    if (card) void openProject(card)
  }

  async function setPaused(pause: boolean) {
    if (!projectDetail) return
    setDeletion((d) => ({ ...d, busy: true, error: '' }))
    try {
      const response = await fetch(`/api/projects/${projectDetail.projectId}/${pause ? 'pause' : 'resume'}`, { method: 'POST' })
      const payload = (await response.json().catch(() => ({}))) as { error?: string; pausedAt?: string | null; pausingRuns?: number; heldJobs?: number; resumedRuns?: number }
      if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`)
      setProjectDetail((d) => (d ? { ...d, pausedAt: payload.pausedAt ?? null } : d))
      setDeletion((d) => ({ ...d, busy: false }))
      setStatusMessage(pause
        ? `${projectDetail.name} paused.${payload.pausingRuns ? ` ${payload.pausingRuns} running run(s) will stop at the next stage boundary.` : ''}${payload.heldJobs ? ` ${payload.heldJobs} queued job(s) are held.` : ''}`
        : `${projectDetail.name} resumed.${payload.resumedRuns ? ` ${payload.resumedRuns} paused run(s) re-queued.` : ''}`)
      await refreshBoard()
    } catch (error) {
      setDeletion((d) => ({ ...d, busy: false, error: error instanceof Error ? error.message : String(error) }))
    }
  }

  async function setArchived(archive: boolean) {
    if (!projectDetail) return
    const busy = selectedCardFresh?.automationState && !['idle', 'completed'].includes(selectedCardFresh.automationState.state)
    if (archive && !window.confirm(`Archive ${projectDetail.name}?${busy ? ' Its queued, running or paused work will be cancelled.' : ''} Nothing is deleted; you can unarchive later.`)) return
    setDeletion((d) => ({ ...d, busy: true, error: '' }))
    try {
      const response = await fetch(`/api/projects/${projectDetail.projectId}/${archive ? 'archive' : 'unarchive'}`, { method: 'POST' })
      const payload = (await response.json().catch(() => ({}))) as { error?: string; archivedAt?: string | null; cancelled?: { jobsCancelled: number; runsCancelled: number } }
      if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`)
      setProjectDetail((d) => (d ? { ...d, archivedAt: payload.archivedAt ?? null } : d))
      setDeletion({ open: false, loading: false, preview: null, confirm: '', busy: false, error: '' })
      const cancelledNote = payload.cancelled && (payload.cancelled.runsCancelled || payload.cancelled.jobsCancelled) ? ` Cancelled ${payload.cancelled.runsCancelled} run(s) and ${payload.cancelled.jobsCancelled} job(s).` : ''
      setStatusMessage(archive ? `${projectDetail.name} archived.${cancelledNote} Find it under Archived above the board; unarchive any time.` : `${projectDetail.name} unarchived.`)
      if (archive) { closeProject(); setSelectedCard(null); setCurrentRun(null) }
      await refreshBoard()
    } catch (error) {
      setDeletion((d) => ({ ...d, busy: false, error: error instanceof Error ? error.message : String(error) }))
    }
  }

  async function confirmDeletion() {
    if (!projectDetail) return
    setDeletion((d) => ({ ...d, busy: true, error: '' }))
    try {
      const response = await fetch(`/api/projects/${projectDetail.projectId}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: deletion.confirm }) })
      const payload = (await response.json().catch(() => ({}))) as { error?: string; runsDeleted?: number; removedPaths?: string[] }
      if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`)
      setDeletion({ open: false, loading: false, preview: null, confirm: '', busy: false, error: '' })
      closeProject()
      setSelectedCard(null)
      setCurrentRun(null)
      setProjectDetail(null)
      setStatusMessage(`Project deleted: ${payload.runsDeleted ?? 0} runs and ${payload.removedPaths?.length ?? 0} workspace paths removed.`)
      await refreshBoard()
    } catch (error) {
      setDeletion((d) => ({ ...d, busy: false, error: error instanceof Error ? error.message : String(error) }))
    }
  }

  async function loadAppIntegrations() {
    return track('integrations', async () => {
      try {
        setAppIntegrations(await getJson<Array<{ kind: string; status: string; displayName?: string; updatedAt: string; credentialsOk?: boolean }>>('/api/integrations'))
      } catch { setAppIntegrations([]) }
    })
  }

  const githubConnected = appIntegrations.some((i) => i.kind === 'github' && i.status === 'connected')

  /** Repos visible to the connected GitHub account, for the wizard autocomplete. Loaded once per open. */
  async function loadGitHubRepos(force = false) {
    if (githubRepos && !force) return
    if (!githubConnected) {
      setGithubRepos([])
      setGithubReposNote('Connect GitHub under Integrations to pick from your repositories.')
      return
    }
    try {
      const response = await fetch('/api/github/repos')
      const payload = await response.json() as { repos: GitHubRepoOption[]; workspaceRoot?: string; error?: string }
      setGithubRepos(payload.repos ?? [])
      setGithubReposNote(
        payload.error
          ? payload.error
          : `${payload.repos.length} repositories available. Selected repos are cloned to ${payload.workspaceRoot ?? 'the local workspace'} when the project is created.`,
      )
    } catch (error) {
      setGithubRepos([])
      setGithubReposNote(`Could not load GitHub repositories: ${toMessage(error)}`)
    }
  }

  async function retryRepoClone(repo: ProjectRepoRecord) {
    if (!projectDetail) return
    try {
      await postJson(`/api/projects/${projectDetail.projectId}/repos/${repo.repoId}/clone`, {})
      setStatusMessage(`Re-cloning ${repo.githubRepo ?? repo.label}…`)
      // Poll the detail a few times so the status flips without a manual refresh.
      for (let i = 0; i < 40; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        const detail = await getJson<ProjectDetailRecord>(`/api/projects/${projectDetail.projectId}`)
        setProjectDetail(detail)
        const current = detail.repos.find((r) => r.repoId === repo.repoId)
        if (!current || current.cloneStatus === 'ready' || current.cloneStatus === 'error') break
      }
    } catch (error) {
      setStatusMessage(`Clone retry failed: ${toMessage(error)}`)
    }
  }



  async function loadProjectJobs(namespace: string) {
    return track('jobs', async () => {
      try {
        setProjectJobs(await getJson<typeof projectJobs>(`/api/projects/${namespace}/jobs`))
      } catch {
        setProjectJobs([])
      }
      try {
        setProjectAgents(await getJson<Array<{ agentId: string; role: string; status: string; lastUsedAt?: string }>>(`/api/projects/${namespace}/agents`))
      } catch {
        setProjectAgents([])
      }
    })
  }

  async function loadRunLog(runId: string) {
    return track('run-log', async () => {
      try {
        const snap = await getJson<RunSnapshot>(`/api/runs/${runId}`)
        setInspectedRun(snap)
      } catch (error) {
        setStatusMessage(`Could not load run ${runId.slice(0, 8)}: ${toMessage(error)}`)
      }
    })
  }

  async function toggleAutonomousMode() {
    if (!selectedProjectNamespace || !orchestrator) return
    try {
      const updated = await fetch(`/api/projects/${selectedProjectNamespace}/orchestrator`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ autonomousMode: !orchestrator.autonomousMode }),
      }).then((r) => r.json())
      setOrchestrator(updated)
    } catch (error) {
      setStatusMessage(`Failed to toggle autonomous mode: ${toMessage(error)}`)
    }
  }

  async function setSpeedMode(mode: 'fast' | 'balanced' | 'quality') {
    if (!selectedProjectNamespace || !orchestrator) return
    try {
      const updated = await fetch(`/api/projects/${selectedProjectNamespace}/orchestrator`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ speedMode: mode }),
      }).then((r) => r.json())
      setOrchestrator(updated)
      setStatusMessage(`Speed mode set to ${mode}. Next run will use ${mode === 'fast' ? 'Haiku across most stages' : mode === 'quality' ? 'Sonnet+extended-thinking (Opus for merges)' : 'per-stage defaults'}.`)
    } catch (error) {
      setStatusMessage(`Failed to set speed mode: ${toMessage(error)}`)
    }
  }

  async function loadProjectMemory(namespace: string) {
    return track('memory', async () => {
      setMemoryBusy(true)
      try {
        const memory = await getJson<ProjectMemoryResponse>(`/api/projects/${namespace}/memory`)
        setProjectMemory(memory.manualText)
        setAutoMemorySummary(memory.autoSummary)
        setMemoryStatus(memory.updatedAt ? `Updated ${formatTimestamp(memory.updatedAt)}` : 'No project memory yet.')
      } catch (error) {
        setProjectMemory('')
        setAutoMemorySummary('')
        setMemoryStatus(`Could not load memory: ${toMessage(error)}`)
      } finally {
        setMemoryBusy(false)
      }
    })
  }

  async function loadProjectContext(namespace: string) {
    return track('context', async () => {
      try {
        setSharedContext(await getJson<ContextBundle>(`/api/projects/${namespace}/context`))
      } catch {
        setSharedContext(null)
      }
    })
  }

  async function loadProjectQA(namespace: string) {
    return track('qa', async () => {
      setQaBusy(true)
      try {
        const qa = await getJson<QAOverview>(`/api/projects/${namespace}/qa`)
        setQaOverview(qa)
        if (qa.currentJob.status === 'running') {
          connectSubagentEvents(namespace)
        }
      } catch {
        setQaOverview(null)
      } finally {
        setQaBusy(false)
      }
    })
  }

  async function loadPromotions() {
    return track('promotions', async () => {
      try {
        setPromotions(await getJson<PromotionProposal[]>('/api/org/promotions'))
      } catch {
        setPromotions([])
      }
    })
  }

  async function loadAssistantHistory(namespace: string) {
    return track('assistant', async () => {
      // The server keeps the conversation per project (in memory) so the
      // assistant has continuity; reload it when the project opens.
      try {
        const payload = await getJson<{ history: ChatEntry[] }>(`/api/projects/${namespace}/assistant/history`)
        setChatEntries(payload.history ?? [])
      } catch {
        setChatEntries([])
      }
    })
  }

  async function loadLatestRun(namespace: string) {
    return track('latest-run', async () => {
      try {
        const snap = await getJson<RunSnapshot | null>(`/api/projects/${namespace}/latest-run`)
        if (openNamespaceRef.current !== namespace) return
        setCurrentRun(snap)
        // Wire up SSE only for active runs. If there's no active run, we MUST
        // still tear down any pre-existing SSE (from a previous project) —
        // otherwise its stream keeps writing into currentRun, showing another
        // project's logs in this one's modal.
        if (snap && (snap.status === 'running' || snap.status === 'paused')) {
          connectRunEvents(snap.runId)
        } else {
          disconnectRunEvents()
        }
      } catch {
        if (openNamespaceRef.current !== namespace) return
        setCurrentRun(null)
        disconnectRunEvents()
      }
    })
  }

  async function loadTaskTracker(namespace: string) {
    return track('tasks', async () => {
      // Server parses tasks.md from the project's primary local repo and returns
      // grouped items. No persistence — checkbox/status changes are display-only
      // (see updateTaskTracker no-op below).
      try {
        const response = await getJson<{ featureDir?: string; items: TaskTrackerItem[]; graph?: { nodes: Array<{ id: string; label: string; phase: string; story?: string; parallel: boolean; status: string }>; edges: Array<{ from: string; to: string }> } }>(`/api/projects/${namespace}/task-tracker`)
        setTaskTrackerItems(response.items ?? [])
        setTaskGraph(response.graph ?? { nodes: [], edges: [] })
      } catch {
        setTaskTrackerItems([])
        setTaskGraph({ nodes: [], edges: [] })
      }
    })
  }

  async function saveProjectMemory() {
    if (!selectedProjectNamespace) return
    setMemoryBusy(true)
    try {
      const memory = await postJson<ProjectMemoryResponse>(`/api/projects/${selectedProjectNamespace}/memory`, { text: projectMemory })
      setProjectMemory(memory.manualText)
      setAutoMemorySummary(memory.autoSummary)
      setMemoryStatus(`Saved ${formatTimestamp(memory.updatedAt ?? new Date().toISOString())}`)
      await loadProjectContext(selectedProjectNamespace)
    } catch (error) {
      setMemoryStatus(`Save failed: ${toMessage(error)}`)
    } finally {
      setMemoryBusy(false)
    }
  }

  function validateWizardStep(step: number): string | null {
    if (step === 1) {
      if (!wizard.name.trim()) return 'Project name is required.'
    }
    if (step === 2) {
      // Repos are optional: the project gets a governing workspace for specs and
      // memory, and the plan stage names the code repositories, which are then
      // cloned on demand from the synced GitHub catalog.
      const filled = wizard.repos.filter((r) => r.label.trim() || r.localPath.trim() || r.githubRepo.trim())
      for (const r of filled) {
        if (!r.label.trim()) return `Every repo needs a label.`
        if (r.kind === 'local' && !r.localPath.trim()) return `Local repo "${r.label}" needs a path.`
        if (r.kind === 'github' && !r.githubRepo.trim()) return `GitHub repo "${r.label}" needs an owner/name.`
      }
    }
    return null
  }

  function goToStep(next: 1 | 2 | 3) {
    const validation = validateWizardStep(wizard.step)
    if (validation && next > wizard.step) {
      setStatusMessage(validation)
      return
    }
    setStatusMessage('')
    setWizard((c) => ({ ...c, step: next }))
  }

  async function submitWizard(runAidlc: boolean) {
    for (const step of [1, 2, 3] as const) {
      const err = validateWizardStep(step)
      if (err) { setStatusMessage(err); setWizard((c) => ({ ...c, step })); return }
    }

    setBusy(true)
    try {
      const createBody = {
        name: wizard.name.trim(),
        description: wizard.description.trim() || undefined,
        // Empty drafts are dropped; the server adds the governing workspace as primary.
        repos: wizard.repos
          .filter((r) => r.label.trim() || r.localPath.trim() || r.githubRepo.trim())
          .map((r) => ({
            label: r.label.trim() || (r.kind === 'github' ? r.githubRepo.trim().split('/')[1] ?? 'repo' : r.localPath.trim().split('/').pop() ?? 'repo'),
            kind: r.kind,
            localPath: r.kind === 'local' ? r.localPath.trim() : undefined,
            githubRepo: r.kind === 'github' ? r.githubRepo.trim() : undefined,
            isPrimary: false,
          })),
        // Integrations moved to app level; no per-project slots created.
        integrations: [],
      }
      const project = await postJson<{ projectId: string; slug: string; name: string; repos: Array<{ repoId: string; isPrimary: boolean; kind: string }>; onboarding?: OnboardingSnapshot }>('/api/projects', { ...createBody, model: wizard.model || undefined, feature: wizard.firstFeature.trim() || undefined })
      setStatusMessage(`Created project "${project.name}".`)

      // Attach imported tickets/docs as project knowledge before onboarding reads them.
      for (const item of importedItems) {
        try {
          await postJson(`/api/projects/${project.projectId}/sources/import`, { source: item.source, id: item.id })
        } catch (error) {
          setStatusMessage(`Project created; attaching ${item.id} failed: ${toMessage(error)}`)
        }
      }

      // Onboarding runs server-side: clone remote repos first, inventory the code,
      // let an agent learn it, and store project memory. Wait for it here (with
      // live progress in the wizard) so the first run starts with real context.
      const snapshot = await waitForOnboarding(project.projectId, project.name, project.onboarding)

      // Suggested repositories / work areas: let the user add repos before the
      // first run starts, so implementation lands in real checkouts.
      try {
        const payload = await getJson<{ suggestions: WizardSuggestions | null }>(`/api/projects/${project.projectId}/suggestions`)
        const suggestions = payload.suggestions
        if (suggestions && (suggestions.repositories.some((r) => !r.registered) || suggestions.workAreas.length > 0 || suggestions.newRepository)) {
          await new Promise<void>((resolve) => setOnboardingReview({ projectId: project.projectId, suggestions, adding: [], resolve }))
          setOnboardingReview(null)
        }
      } catch {
        // suggestions are optional
      }

      if (runAidlc && wizard.firstFeature.trim()) {
        if (!snapshot.runnable) {
          setStatusMessage(`Project "${project.name}" created, but it can't be run yet: ${snapshot.error ?? 'no repository is available locally.'}`)
        } else {
          try {
            const response = await postJson<CreateRunResponse>('/api/runs', {
              projectId: project.projectId,
              pipeline: wizard.pipelineName,
              feature: wizard.firstFeature.trim(),
              constitution: wizard.description || wizard.name,
              planContext: wizard.planContext || 'Use AIDLC governance defaults, include test cases in specify, and include test planning in the implementation plan.',
              model: wizard.model || undefined,
              thinking: wizard.thinking || undefined,
            })
            if ('error' in response) {
              setStatusMessage(`Project created but run failed: ${response.error}`)
            } else if ('runId' in response) {
              setCurrentRun(response)
              connectRunEvents(response.runId)
              setStatusMessage(`Started ${wizard.pipelineName} on "${wizard.name}".`)
            }
          } catch (error) {
            // The project exists either way; never leave the wizard stuck open on a run error.
            setStatusMessage(`Project created but run failed: ${toMessage(error)}`)
          }
        }
      } else if (snapshot.status === 'error' && snapshot.error) {
        setStatusMessage(`Project "${project.name}" created. Onboarding had problems: ${snapshot.error}`)
      }

      setIsWizardOpen(false)
      setOnboarding(null)
      setImportedItems([])
      setImportSearch((c) => ({ ...c, query: '', results: [], note: '' }))
      setWizard(defaultWizard)
      await refreshBoard()
      await openProjectBySlug(project.slug).catch(() => undefined)
    } catch (error) {
      setOnboarding(null)
      setStatusMessage(`Wizard failed: ${toMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  /** Poll onboarding until it settles, mirroring progress into the wizard panel. */
  async function waitForOnboarding(projectId: string, projectName: string, initial?: OnboardingSnapshot): Promise<OnboardingSnapshot> {
    let snapshot = initial ?? await getJson<OnboardingSnapshot>(`/api/projects/${projectId}/onboarding`)
    setOnboarding({ projectName, snapshot })
    const deadline = Date.now() + 30 * 60_000
    while (snapshot.status === 'running' || snapshot.status === 'idle') {
      if (Date.now() > deadline) break
      await new Promise((resolve) => setTimeout(resolve, 1500))
      try {
        snapshot = await getJson<OnboardingSnapshot>(`/api/projects/${projectId}/onboarding`)
        setOnboarding({ projectName, snapshot })
      } catch {
        // transient fetch failure — keep polling
      }
    }
    return snapshot
  }

  function connectRunEvents(runId: string) {
    // Idempotent — if we're already subscribed to this exact run, do nothing.
    if (connectedRunIdRef.current === runId && runEventSourceRef.current) return
    disconnectRunEvents()
    const eventSource = new EventSource(`/api/runs/${runId}/events`)
    runEventSourceRef.current = eventSource
    connectedRunIdRef.current = runId

    eventSource.onmessage = (event) => {
      runReconnectRef.current.attempt = 0
      const next = JSON.parse(event.data) as RunSnapshot
      if (next.projectNamespace && openNamespaceRef.current && next.projectNamespace !== openNamespaceRef.current) {
        // Another project's run: this stream outlived a project switch.
        if (runEventSourceRef.current === eventSource) disconnectRunEvents()
        else eventSource.close()
        return
      }
      setCurrentRun(next)
      if (next.status === 'completed') {
        setStatusMessage('AI completed the configured AIDLC flow.')
        void Promise.all([
          refreshBoard(),
          next.projectNamespace ? loadProjectQA(next.projectNamespace) : Promise.resolve(),
          next.projectNamespace ? loadProjectContext(next.projectNamespace) : Promise.resolve(),
        ])
        eventSource.close()
      } else if (next.status === 'error') {
        setStatusMessage(`Error: ${runErrorLine(next.error)}`)
        void refreshBoard()
        eventSource.close()
      } else if (next.status === 'paused') {
        setStatusMessage(next.pauseKind === 'review' ? `Waiting for review on ${next.stage}.` : `Clarification needed on ${next.stage}.`)
      } else {
        setStatusMessage(`AI is working on ${next.stage ?? 'the project'}...`)
      }
    }

    eventSource.onerror = () => {
      eventSource.close()
      // Still the run on screen: reconnect (2 s, 4 s, 8 s … up to 30 s). The first
      // message after reconnecting is the run's full current state.
      if (connectedRunIdRef.current !== runId || runEventSourceRef.current !== eventSource) return
      runEventSourceRef.current = null
      const attempt = runReconnectRef.current.attempt + 1
      const delay = Math.min(30_000, 1_000 * 2 ** attempt)
      runReconnectRef.current = {
        attempt,
        timer: setTimeout(() => {
          if (connectedRunIdRef.current === runId && !runEventSourceRef.current) {
            connectedRunIdRef.current = null
            connectRunEvents(runId)
            runReconnectRef.current.attempt = attempt
          }
        }, delay),
      }
    }
  }

  function connectSubagentEvents(namespace: string) {
    subagentEventSourceRef.current?.close()
    const eventSource = new EventSource(`/api/projects/${namespace}/subagents/events`)
    subagentEventSourceRef.current = eventSource
    eventSource.onmessage = (event) => {
      const snapshot = JSON.parse(event.data) as SubagentJobSnapshot
      setQaOverview((current) => current ? { ...current, currentJob: snapshot } : current)
      if (snapshot.status === 'completed' || snapshot.status === 'error') {
        eventSource.close()
        void loadProjectQA(namespace)
      }
    }
    eventSource.onerror = () => {
      eventSource.close()
      // Reconnect while it is still the stream on screen (a restart dropped it).
      setTimeout(() => {
        if (subagentEventSourceRef.current === eventSource) connectSubagentEvents(namespace)
      }, 3_000)
    }
  }

  async function runParallelSubAgents() {
    if (!selectedProjectNamespace) return
    setQaBusy(true)
    try {
      const snapshot = await postJson<SubagentJobSnapshot>(`/api/projects/${selectedProjectNamespace}/subagents/run`, { maxAgents: 4 })
      setQaOverview((current) => current ? { ...current, currentJob: snapshot } : current)
      connectSubagentEvents(selectedProjectNamespace)
      setStatusMessage('Started parallel sub-agents.')
    } catch (error) {
      setStatusMessage(`Could not run sub-agents: ${toMessage(error)}`)
    } finally {
      setQaBusy(false)
    }
  }

  /** Rerun a failed/interrupted/finished run from the stage it stopped at, or from an explicit stage. */
  async function rerunRun(fromStage?: string, extraBody: Record<string, string> = {}) {
    if (!currentRun) return
    setBusy(true)
    try {
      const body = { ...(fromStage ? { fromStage } : {}), ...extraBody }
      const raw = await fetch(`/api/runs/${currentRun.runId}/rerun`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await raw.json() as Partial<RunSnapshot> & { error?: string; field?: 'feature' | 'constitution' | 'checklistDomain' }
      if (raw.status === 400 && data.field) {
        // Server tells us which required input is missing. Prompt for it and
        // retry with the value. Prevents the confusing "specify requires
        // --feature" loop where clicking Rerun just fails identically.
        const value = await promptForStageInput(data.field)
        if (!value) {
          setStatusMessage(`Cancelled — rerun still needs a ${data.field}.`)
          return
        }
        // Recurse once with the supplied value merged in.
        await rerunRun(fromStage, { ...extraBody, [data.field]: value })
        return
      }
      if (!raw.ok) throw new Error(data.error ?? `HTTP ${raw.status}`)
      const response = data as RunSnapshot
      setCurrentRun(response)
      connectRunEvents(response.runId)
      setStatusMessage(fromStage && fromStage !== 'start' ? `Re-running from stage ${fromStage}.` : 'Re-running from the start.')
      if (response.projectNamespace) await loadProjectJobs(response.projectNamespace)
    } catch (error) {
      setStatusMessage(`Could not rerun: ${toMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  /** Pause (at the next stage boundary), resume a user pause, or cancel the current run. */
  async function controlRun(action: 'pause' | 'resume' | 'cancel') {
    if (!currentRun) return
    if (action === 'cancel' && !window.confirm(`Cancel this run${currentRun.stage ? ` at stage ${currentRun.stage}` : ''}? Finished stages keep their artifacts; the run itself ends as cancelled.`)) return
    setBusy(true)
    try {
      const response = await postJson<RunSnapshot>(`/api/runs/${currentRun.runId}/${action}`, {})
      setCurrentRun(response)
      if (action === 'cancel') disconnectRunEvents()
      else connectRunEvents(response.runId)
      setStatusMessage(action === 'pause' ? (response.status === 'paused' ? 'Run paused.' : 'Pause requested — the run stops when the current stage finishes.') : action === 'resume' ? 'Run resumed.' : 'Run cancelled.')
      await refreshBoard()
    } catch (error) {
      setStatusMessage(`Could not ${action} the run: ${toMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  /** Interrupt the running agent with feedback; it reads it after its current step. */
  async function sendFeedback(message: string): Promise<boolean> {
    if (!currentRun || !message.trim()) return false
    try {
      await postJson<{ ok: boolean }>(`/api/runs/${currentRun.runId}/feedback`, { message })
      setStatusMessage('Feedback sent — the agent reads it after its current step (or with the next stage).')
      return true
    } catch (error) {
      setStatusMessage(`Could not send feedback: ${toMessage(error)}`)
      return false
    }
  }

  async function sendAnswer(answer: string) {
    if (!currentRun || !answer.trim()) return
    setBusy(true)
    try {
      const response = await postJson<RunSnapshot>(`/api/runs/${currentRun.runId}/answer`, { answer })
      setCurrentRun(response)
      connectRunEvents(response.runId)
      if (response.projectNamespace) {
        await loadAssistantHistory(response.projectNamespace)
      }
      setClarification('')
    } catch (error) {
      if (selectedProjectNamespace) {
        await loadLatestRun(selectedProjectNamespace)
      }
      setStatusMessage(`Could not continue run: ${toMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  async function submitGuidedClarification() {
    const parts = [
      clarifyForm.boardItem && `Board item: ${clarifyForm.boardItem}`,
      clarifyForm.repoPath && `Implementation repository/path: ${clarifyForm.repoPath}`,
      clarifyForm.runtime && `Language/runtime: ${clarifyForm.runtime}`,
      clarifyForm.storage && `Storage: ${clarifyForm.storage}`,
      clarifyForm.notification && `Notification channel: ${clarifyForm.notification}`,
      clarifyForm.testFramework && `Test framework: ${clarifyForm.testFramework}`,
      clarifyForm.extra && `Extra notes: ${clarifyForm.extra}`,
    ].filter(Boolean)

    await sendAnswer(parts.join('\n'))
  }

  async function sendChat() {
    if (!selectedProjectNamespace || !chatInput.trim()) return
    const message = chatInput.trim()
    setChatEntries((current) => [...current, { role: 'user', content: message }])
    setChatInput('')
    setBusy(true)
    try {
      const response = await postJson<{ answer: string; history: ChatEntry[]; actions?: string[]; focusRunId?: string }>(`/api/projects/${selectedProjectNamespace}/chat`, { message })
      const actionNote = response.actions?.length ? `\n\n_Actions taken: ${response.actions.join('; ')}_` : ''
      if (response.history?.length) {
        setChatEntries(response.history.map((entry, index, all) => index === all.length - 1 && entry.role === 'assistant' ? { ...entry, content: `${entry.content}${actionNote}` } : entry))
      } else {
        setChatEntries((current) => [...current, { role: 'assistant', content: `${response.answer}${actionNote}` }])
      }
      // The assistant may have re-run, approved or started something: refresh what it touched.
      if (response.actions?.length) {
        await Promise.all([loadLatestRun(selectedProjectNamespace), loadProjectJobs(selectedProjectNamespace), refreshBoard()])
      }
    } catch (error) {
      setChatEntries((current) => [...current, { role: 'assistant', content: runErrorMarkdown(toMessage(error)) }])
    } finally {
      setBusy(false)
    }
  }

  async function createPromotion() {
    if (!selectedProjectNamespace || !promotionTitle.trim() || !promotionContent.trim()) return
    setPromotionBusy(true)
    try {
      await postJson(`/api/projects/${selectedProjectNamespace}/promotions`, {
        title: promotionTitle,
        content: promotionContent,
        targetFile: 'principles.md',
      })
      setPromotionTitle('')
      setPromotionContent('')
      await loadPromotions()
      setStatusMessage('Promotion proposal submitted.')
    } catch (error) {
      setStatusMessage(`Could not submit promotion: ${toMessage(error)}`)
    } finally {
      setPromotionBusy(false)
    }
  }

  async function decidePromotion(proposalId: string, decision: 'approved' | 'rejected') {
    setPromotionBusy(true)
    try {
      await postJson(`/api/org/promotions/${proposalId}/decision`, { decision })
      await loadPromotions()
      if (selectedProjectNamespace) {
        await Promise.all([loadProjectContext(selectedProjectNamespace), loadProjectMemory(selectedProjectNamespace)])
      }
      setStatusMessage(`Promotion ${decision}.`)
    } catch (error) {
      setStatusMessage(`Could not update promotion: ${toMessage(error)}`)
    } finally {
      setPromotionBusy(false)
    }
  }

  // stepForColumn + isEligibleDrop moved to src/lib/board-drop.ts so they can
  // be unit-tested without a DOM. Both are pure functions imported at the top.

  /** Accept a feature whose verification did not pass, then offer its next step (review if not yet approved, else deliver). */
  const [accepting, setAccepting] = useState(false)
  async function acceptFeature(card: BoardCard, presetNote?: string) {
    const note = presetNote ?? window.prompt(
      `Accept ${card.projectLabel} with verification "${card.verificationStatus}"?\n\nSay why — it is recorded with your name in the intent's acceptance record.`,
      acceptanceChecklistNote(card.recommendedAction?.checklist),
    )
    if (note === null || accepting) return
    setAccepting(true)
    setStatusMessage(`Accepting ${card.projectLabel}…`)
    try {
      const { nextStep } = await postJson<{ nextStep?: { step: string; label: string; tab: ProjectModalTab; reason: string } }>(`/api/projects/${card.projectNamespace}/accept`, { note })
      setStatusMessage(`${card.projectLabel} accepted at ${card.verificationStatus} verification.`)
      await refreshBoard()
      // Next is review when the code has not been approved yet, otherwise deliver.
      if (nextStep && nextStep.step !== 'accept' && window.confirm(`${nextStep.reason}\n\n${nextStep.label} for ${card.projectLabel} now?`)) {
        await executeStep(nextStep.step, nextStep.tab, card)
      }
    } catch (error) {
      // A worker restarting (a deploy) or the network dropping: say so, so the click is not lost silently.
      const message = error instanceof Error ? error.message : String(error)
      setStatusMessage(`Could not accept ${card.projectLabel}: ${/fetch|network|json|unexpected/i.test(message) ? 'the project\'s worker did not answer (it may be restarting)' : message}. Try again in a moment.`)
      window.alert(`Accepting ${card.projectLabel} did not go through.\n\n${message}\n\nNothing was recorded; try again in a moment.`)
    } finally {
      setAccepting(false)
    }
  }

  /**
   * The other answer to "Accept and finish": not good enough yet. Implement
   * runs again with the person's notes as the changes to make, then loops
   * through review and verify as usual.
   */
  async function requestChanges(card: BoardCard, notes: string) {
    if (!notes.trim()) return
    await executeStep('implement', 'implementation', card, { changeRequest: notes.trim() })
  }

  async function handleBoardDrop(card: BoardCard, targetLane: BoardStatus) {
    setDraggedProjectNamespace('')
    // Dropping a feature whose verification came back short onto Releasing is a
    // person saying "this is good enough": record that instead of re-running QA.
    if (targetLane === 'releasing' && !card.accepted && ['partial', 'fail'].includes(card.verificationStatus)) {
      await acceptFeature(card)
      return
    }
    if (!isEligibleDrop(card, targetLane)) {
      setStatusMessage(`Can't move ${card.projectLabel} to ${targetLane} — that's not the next eligible step for this project.`)
      return
    }
    const rec = card.recommendedAction!
    const proceed = window.confirm(`Run "${rec.label}" for ${card.projectLabel}?\n\n${rec.reason}`)
    if (!proceed) return
    await executeStep(rec.step, rec.tab, card)
  }

  /** Clone, learn and prepare the project again after its setup failed. */
  async function rerunSetup(card: BoardCard) {
    setBusy(true)
    setStartingStep('setup')
    try {
      await postJson(`/api/projects/${card.projectId}/onboarding`, {})
      setStatusMessage(`Setting up ${card.projectLabel} again. This takes a few minutes.`)
      await refreshBoard()
    } catch (error) {
      setStatusMessage(`Could not rerun setup: ${toMessage(error)}`)
    } finally {
      setBusy(false)
      setStartingStep(null)
    }
  }

  /**
   * Kick off a pipeline step. Normally scoped to the currently-open project
   * (via selectedProjectNamespace). Pass `targetCard` to run against a
   * different project without opening its modal first — used by board drag+drop
   * so a card dropped onto its next-eligible lane triggers the action inline.
   */
  async function executeStep(step: string, preferredTab?: ProjectModalTab, targetCard?: BoardCard, options: { force?: boolean; changeRequest?: string } = {}) {
    const namespace = targetCard?.projectNamespace ?? selectedProjectNamespace
    if (!namespace) return
    // "Accept and finish" is a recommended next step but not a pipeline stage:
    // it records the person's decision instead of starting a run.
    if (step === 'accept') {
      const card = targetCard ?? board.columns.flatMap((column) => column.cards).find((c) => c.projectNamespace === namespace)
      if (card) await acceptFeature(card)
      return
    }
    // Setup is not a pipeline stage either: it runs on its own, without a run.
    if (step === 'setup') {
      const card = targetCard ?? board.columns.flatMap((column) => column.cards).find((c) => c.projectNamespace === namespace)
      if (card) await rerunSetup(card)
      return
    }
    // If we're running for a different project than the one currently open,
    // switch the modal over so the user sees the log stream + status for the
    // right project.
    if (targetCard && targetCard.projectNamespace !== selectedProjectNamespace) {
      await openProject(targetCard, preferredTab)
    }
    // Stage-specific required inputs — prompt the user before hitting the API
    // instead of round-tripping a 400. Matches the validation in
    // src/server.ts /api/.../execute-step.
    const extraBody: Record<string, string> = {}
    if (step === 'specify') {
      const intent = await promptForIntent()
      if (!intent) {
        setStatusMessage('Cancelled — the specify stage needs an intent description.')
        return
      }
      const problem = featureDescriptionProblem(intent.description)
      if (problem) {
        setStatusMessage(problem)
        return
      }
      extraBody.feature = intent.description
      extraBody.scope = intent.scope
    } else if (step === 'constitution') {
      const value = await promptForStageInput('constitution')
      if (!value) {
        setStatusMessage('Cancelled — the constitution stage needs a statement.')
        return
      }
      extraBody.constitution = value
    } else if (step === 'checklist') {
      const value = await promptForStageInput('checklistDomain')
      if (!value) {
        setStatusMessage('Cancelled — the checklist stage needs a domain.')
        return
      }
      extraBody.checklistDomain = value
    }
    setBusy(true)
    setStartingStep(step)
    try {
      const raw = await fetch(`/api/projects/${namespace}/execute-step`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ step, ...extraBody, ...(options.force ? { force: true } : {}), ...(options.changeRequest ? { changeRequest: options.changeRequest } : {}) }),
      })
      if (raw.status === 404) {
        // Stale project card — refresh the board and close the modal so the
        // user isn't stuck on a project that no longer exists in the DB.
        setStatusMessage('This project no longer exists in the database. Refreshing…')
        await refreshBoard()
        closeProject()
        setSelectedCard(null)
        setCurrentRun(null)
        return
      }
      let result = (await raw.json()) as { ok: boolean; message: string; state?: string; runId?: string; error?: string; hint?: string }
      if (raw.status === 409 && /already produced its artifact/.test(result.error ?? '') && window.confirm(`${result.error}\n\nRun ${step} again anyway? Its artifact will be regenerated.`)) {
        const again = await fetch(`/api/projects/${namespace}/execute-step`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ step, ...extraBody, force: true }) })
        result = (await again.json()) as typeof result
        if (again.status >= 400) { setStatusMessage(`Could not execute ${step}: ${result.error ?? 'unknown error'}`); return }
      } else if (raw.status >= 400) {
        setStatusMessage(`Could not execute ${step}: ${result.error ?? 'unknown error'}`)
        return
      }
      setStatusMessage(result.message)
      // Open SSE for the newly enqueued run so the log streams live in the
      // AI agent output bar. Without this, the bar shows status but no log.
      if (result.runId) {
        setCurrentRun({
          runId: result.runId,
          projectNamespace: namespace,
          projectLabel: '',
          projectPath: '',
          pipeline: `adhoc-${step}`,
          stages: [step],
          reviewHarness: true,
          humanInLoop: true,
          status: 'running',
          stage: step,
          log: '',
          executiveSummary: `Queued ${step}...`,
          timeline: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } as RunSnapshot)
        connectRunEvents(result.runId)
      }
      await Promise.all([refreshBoard(), loadProjectQA(namespace), loadProjectContext(namespace), loadTaskTracker(namespace)])
      if (preferredTab) setActiveProjectTab(preferredTab)
      if (result.state === 'needs_approval' || result.state === 'needs_clarification') {
        setActiveProjectTab('assistant')
      }
    } catch (error) {
      setStatusMessage(`Could not execute ${step}: ${toMessage(error)}`)
    } finally {
      setBusy(false)
      setStartingStep(null)
    }
  }

  async function saveEstimate() {
    // Estimate persistence retired in the legacy cleanup — the board now derives
    // estimate state from the latest run. UI kept as a display-only text box.
    setStatusMessage('Estimate persistence is retired; the board shows a derived estimate from the latest run.')
  }

  async function updateTaskTracker(_taskId: string, _update: Partial<Pick<TaskTrackerItem, 'checked' | 'status' | 'note' | 'lastRunReport'>>) {
    // Task-tracker persistence retired in the legacy cleanup. Tasks are read
    // straight from tasks.md via the artifact endpoint; no per-item state kept.
    setStatusMessage('Task tracker persistence is retired; edit tasks.md directly.')
  }

  async function runSpecificTask(taskId: string) {
    if (!selectedProjectNamespace) return
    setBusy(true)
    try {
      await postJson(`/api/projects/${selectedProjectNamespace}/tasks/${encodeURIComponent(taskId)}/run`, {})
      await Promise.all([loadTaskTracker(selectedProjectNamespace), loadProjectQA(selectedProjectNamespace), refreshBoard()])
      setActiveProjectTab('implementation')
      setStatusMessage(`Started task ${taskId}.`)
    } catch (error) {
      setStatusMessage(`Could not run task ${taskId}: ${toMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  async function runSpecificWorkstream(taskId: string) {
    if (!selectedProjectNamespace) return
    setBusy(true)
    try {
      await postJson(`/api/projects/${selectedProjectNamespace}/workstreams/run`, { taskId })
      await Promise.all([loadTaskTracker(selectedProjectNamespace), loadProjectQA(selectedProjectNamespace), refreshBoard()])
      setActiveProjectTab('implementation')
      setStatusMessage(`Started workstream for ${taskId}.`)
    } catch (error) {
      setStatusMessage(`Could not run workstream for ${taskId}: ${toMessage(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const filteredPromotions = promotions.filter((item) => !selectedProjectNamespace || item.projectNamespace === selectedProjectNamespace)
  const specArtifacts = (selectedCardFresh?.artifactLinks ?? []).filter((artifact) => ['Specified', 'Planned'].includes(artifact.stepLabel))
  const testArtifacts = (selectedCardFresh?.artifactLinks ?? []).filter((artifact) => ['Test Plan', 'Parallelize', 'Verify', 'Orchestrate'].includes(artifact.stepLabel))
  const gateReadiness = selectedCardFresh?.gateReadiness ?? []

  const runInFlight = currentRun?.status === 'running' || currentRun?.status === 'paused'
  const hasArtifact = (label: string) => (selectedCardFresh?.artifactLinks ?? []).some((a) => a.stepLabel === label)
  function stepEligibility(step: string): { ok: boolean; reason?: string } {
    if (runInFlight) {
      return {
        ok: false,
        reason: currentRun?.queued
          ? `A ${currentRun.stages?.join(' → ') || 'run'} run is queued and waiting for a worker slot. It starts as soon as the worker is free.`
          : `A run is currently ${currentRun?.status}. Wait or resolve it before starting another.`,
      }
    }
    switch (step) {
      case 'init': return { ok: true }
      case 'research': return { ok: true }
      case 'specify': return { ok: true }
      case 'clarify': return hasArtifact('Specified') ? { ok: true } : { ok: false, reason: 'Needs a spec first (run specify).' }
      case 'plan': return hasArtifact('Specified') ? { ok: true } : { ok: false, reason: 'Needs a spec first (run specify).' }
      case 'tasks': return hasArtifact('Planned') ? { ok: true } : { ok: false, reason: 'Needs a plan first (run plan).' }
      case 'testplan': return hasArtifact('Tasked') ? { ok: true } : { ok: false, reason: 'Needs tasks first (run tasks).' }
      case 'parallelize': return hasArtifact('Tasked') ? { ok: true } : { ok: false, reason: 'Needs tasks first (run tasks).' }
      case 'analyze':
        return hasArtifact('Specified') && hasArtifact('Planned') && hasArtifact('Tasked')
          ? { ok: true }
          : { ok: false, reason: 'Analyze requires spec, plan, and tasks.' }
      case 'implement':
        return hasArtifact('Tasked') && hasArtifact('Test Plan') && hasArtifact('Parallelize')
          ? { ok: true }
          : { ok: false, reason: 'Implementation needs tasks, a test plan, and a parallel workstream breakdown.' }
      case 'orchestrate':
        return hasArtifact('Parallelize')
          ? { ok: true }
          : { ok: false, reason: 'Orchestrate needs a parallel workstream breakdown.' }
      case 'verify':
        return hasArtifact('Tasked')
          ? { ok: true }
          : { ok: false, reason: 'Cannot verify before tasks exist.' }
      // Delivery merges and deploys, so it waits for an approved review and passed (or accepted) QA.
      case 'deliver':
        return selectedCardFresh && (selectedCardFresh.status === 'releasing' || selectedCardFresh.status === 'done')
          ? { ok: true }
          : { ok: false, reason: 'Deliver starts once the code review approves the intent and verification passes or is accepted (QA tab).' }
      default: return { ok: true }
    }
  }
  const groupedTasks = taskTrackerItems.reduce<Array<{ group: string; items: TaskTrackerItem[] }>>((groups, item) => {
    const existing = groups.find((group) => group.group === item.group)
    if (existing) {
      existing.items.push(item)
    } else {
      groups.push({ group: item.group, items: [item] })
    }
    return groups
  }, [])
  const filteredChatEntries = chatEntries.filter((entry) => {
    if (chatKindFilter !== 'all' && (entry.kind ?? 'chat') !== chatKindFilter) {
      return false
    }
    if (!chatSearch.trim()) {
      return true
    }
    const haystack = [
      entry.content,
      entry.runId ?? '',
      entry.sessionFile ?? '',
      ...(entry.relatedStages ?? []),
      ...(entry.relatedArtifacts ?? []).map((artifact) => `${artifact.label} ${artifact.path} ${artifact.excerpt ?? ''}`),
    ].join(' ').toLowerCase()
    return haystack.includes(chatSearch.toLowerCase())
  })

  const groupedChatEntries = filteredChatEntries.reduce<Array<{ key: string; label: string; entries: ChatEntry[] }>>((groups, entry) => {
    const key = entry.runId ?? entry.sessionFile ?? 'general'
    const label = entry.runId
      ? `Run ${entry.runId.slice(0, 8)}`
      : entry.sessionFile
        ? `Session ${entry.sessionFile.split('/').pop()}`
        : 'General assistant history'
    const existing = groups.find((group) => group.key === key)
    if (existing) {
      existing.entries.push(entry)
    } else {
      groups.push({ key, label, entries: [entry] })
    }
    return groups
  }, [])

  // URL ↔ project page: /spaces/<code> opens that project; Back returns to the board.
  useEffect(() => {
    const fromPath = () => {
      // Work inbox and Outbound updates live under Integrations. The old
      // top-level URLs redirect in place so existing links keep working.
      if (window.location.pathname === '/intake') window.history.replaceState({}, '', '/integrations/intake')
      if (window.location.pathname === '/outbound') window.history.replaceState({}, '', '/integrations/outbound')
      const surface = window.location.pathname.startsWith('/integrations/intake')
        ? 'intake'
        : window.location.pathname.startsWith('/integrations/outbound')
          ? 'outbound'
          : null
      setWorkSurface(surface)
      if (surface) {
        setOrgPageOpen(false)
        setTeamPageSlug(null)
        setIsProjectModalOpen(false)
        document.title = surface === 'intake' ? 'Work inbox · Spaces' : 'Outbound updates · Spaces'
        return
      }
      const isOrg = window.location.pathname === '/organization'
      setOrgPageOpen(isOrg)
      if (isOrg) setIsIntegrationsModalOpen(false)
      if (isOrg) { setTeamPageSlug(null); setIsProjectModalOpen(false); return }
      const teamMatch = /^\/teams\/([^/]+)/.exec(window.location.pathname)
      if (teamMatch) { setTeamPageSlug(decodeURIComponent(teamMatch[1]!)); setIsProjectModalOpen(false); return }
      setTeamPageSlug(null)
      const intentMatch = /^\/spaces\/([^/]+)\/intents\/([^/]+)/.exec(window.location.pathname)
      const focusedHandoff = new URLSearchParams(window.location.search).get('handoff')
      const match = /^\/spaces\/([^/]+)/.exec(window.location.pathname)
      if (match) {
        void openProjectByCode(decodeURIComponent(match[1]!), true)
        // A hand-off's action link opens the intent viewer focused on the
        // artifact, not just the project page (FR-005, TC-VIS-009).
        if (intentMatch) { setViewingIntent(decodeURIComponent(intentMatch[2]!)); setViewingHandoff(focusedHandoff) }
      } else { setIsProjectModalOpen(false); document.title = 'Spaces'; void refreshMe() }
    }
    fromPath()
    window.addEventListener('popstate', fromPath)
    return () => window.removeEventListener('popstate', fromPath)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Escape closes the top-most overlay (the stage-input prompt handles its own).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || stageInputPrompt || viewingIntent) return
      if (inspectedRun) setInspectedRun(null)
      else if (isIntegrationsModalOpen) setIsIntegrationsModalOpen(false)
      else if (isWizardOpen && !onboarding) setIsWizardOpen(false)
      else if (isProjectModalOpen) closeProject()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [stageInputPrompt, viewingIntent, inspectedRun, isIntegrationsModalOpen, isWizardOpen, onboarding, isProjectModalOpen])

  const allCards = board.columns.flatMap((column) => column.cards.map((card) => ({ card, column })))
  const boardQ = boardQuery.trim().toLowerCase()
  const cardMatches = (card: BoardCard) => !boardQ || [card.projectLabel, card.code ?? '', card.projectNamespace, card.feature ?? ''].some((v) => String(v).toLowerCase().includes(boardQ))
  const visibleCards = allCards.filter(({ card }) => cardMatches(card))
  const boardHasProjects = allCards.length > 0
  const attentionCount = allCards.filter(({ card }) => card.automationState && ['needs_approval', 'needs_clarification', 'error', 'blocked'].includes(card.automationState.state)).length
  const openWizard = () => {
    if (!modelsReady) { setStatusMessage('Add a model provider key under Models before creating a project.'); navigate('/organization?section=models'); return }
    setWizard(defaultWizard); setImportedItems([]); setGithubRepos(null); void loadKnowledgeSources(); setIsWizardOpen(true)
  }

  // An approval link renders its own focused page instead of the board shell.
  if (window.location.pathname.startsWith('/approvals/')) return <ApprovalPage />
  if (window.location.pathname.startsWith('/slack-link/')) return <SlackLinkPage />

  return (
    <main className="app-shell">
      <TopStrip
        integrationsConnected={connectedIntegrationCount}
        integrationsTotal={INTEGRATION_KINDS.length}
        onIntegrations={() => { void loadAppIntegrations(); setIsIntegrationsModalOpen(true) }}
        attentionCount={attentionCount}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
      />
      <div className="shell-body">
        <AppSidebar
          open={sidebarOpen}
          onNavigate={() => setSidebarOpen(false)}
          archivedCount={board.archivedCount ?? 0}
          loadArchived={loadArchivedCards}
          onOpenArchived={openArchived}
        />
        <section className="main-panel">

      {statusMessage && (
        <div className={`toast ${isErrorMessage(statusMessage) ? 'toast-error' : ''}`} role="status">
          <span>{statusMessage}</span>
          <button className="ghost-button toast-close" onClick={() => setStatusMessage('')} type="button" aria-label="Dismiss">×</button>
        </div>
      )}

      {orgPageOpen && <OrgPage />}
      {teamPageSlug && <TeamPage slug={teamPageSlug} teams={me?.teams ?? []} />}
      {workSurface === 'intake' && <IntakePage />}
      {workSurface === 'outbound' && <OutboundPage />}

      {!isProjectModalOpen && !teamPageSlug && !orgPageOpen && !workSurface && (<>
      <PageHead title="Projects" count={boardHasProjects ? `${allCards.length}` : undefined}>
        {boardHasProjects && <SearchBox value={boardQuery} onChange={setBoardQuery} placeholder="Search projects…" />}
        <button className={modelsReady ? 'primary-button' : 'secondary-button'} onClick={openWizard} type="button" title={modelsReady ? undefined : 'Add a model provider key first'}>+ New project</button>
      </PageHead>
      {!modelsReady && (
        <div className="setup-banner" role="status">
          <div className="setup-banner-text">
            <strong>Add a model key to start creating projects.</strong>
            <span>Spaces runs its agents on your own Anthropic, OpenAI or OpenRouter key. Keys are stored encrypted and verified when saved.</span>
          </div>
          <button type="button" className="primary-button" onClick={() => navigate('/organization?section=models')}>Open Models</button>
        </div>
      )}
      {isLoading('board') && board.columns.length === 0 ? (
        // First load: the board's shape with shimmering placeholders, never the
        // "nothing here yet" welcome, which would be untrue until it answers.
        <section className="board-panel card panel" aria-busy="true" aria-label="Loading projects…">
          <div className="board-toolbar">
            <div className="board-summary"><span className="skeleton-line" style={{ width: 280 }} /></div>
            <div className="segmented" role="tablist" aria-label="View">
              <button className={boardView === 'board' ? 'active' : ''} onClick={() => setBoardView('board')} type="button" role="tab" aria-selected={boardView === 'board'}>Board</button>
              <button className={boardView === 'list' ? 'active' : ''} onClick={() => setBoardView('list')} type="button" role="tab" aria-selected={boardView === 'list'}>List</button>
            </div>
          </div>
          {boardView === 'board' ? (
            <div className="board-columns board-skeleton">
              {['Backlog', 'Initialized', 'Specified', 'Planned', 'Tasked', 'Implementing', 'Releasing', 'Done'].map((title, i) => (
                <section key={title} className="board-column">
                  <div className="board-column-header"><h3>{title}</h3></div>
                  <div className="skeleton-cards">
                    {Array.from({ length: [2, 1, 1, 2, 1, 3, 1, 2][i]! }, (_, k) => (
                      <div key={k} className="skeleton-card">
                        <span className="skeleton-line short" style={{ width: '40%' }} />
                        <span className="skeleton-line" style={{ width: `${60 + ((i + k) * 13) % 30}%` }} />
                        <span className="skeleton-line short" style={{ width: '55%' }} />
                        <span className="skeleton-line short" style={{ width: '35%' }} />
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <SkeletonRows count={6} label="Loading projects…" />
          )}
        </section>
      ) : !boardHasProjects ? (
        <section className="card welcome-panel">
          <div className="welcome-copy">
            <p className="eyebrow">{(board.archivedCount ?? 0) > 0 ? 'Nothing active' : 'Nothing here yet'}</p>
            <h2>{(board.archivedCount ?? 0) > 0 ? `All ${board.archivedCount} project${board.archivedCount === 1 ? ' is' : 's are'} archived` : 'Start your first project in this team'}</h2>
            {(board.archivedCount ?? 0) > 0 && <p className="hero-copy">Open them from <strong>Archived</strong> in the sidebar, where you can unarchive or delete them. Or start something new.</p>}
            <p className="hero-copy">
              Describe what you want to build, or import a Jira / Linear ticket. Onboarding clones your repositories, learns them,
              initialises the Spec Kit workspace and runs the AIDLC pipeline while you watch.
            </p>
            <div className="button-row">
              <button className="primary-button" onClick={openWizard} type="button" disabled={!modelsReady} title={modelsReady ? undefined : 'Add a model provider key first'}>New project</button>
              {!allIntegrationsConnected && (
                <button className="secondary-button" onClick={() => { void loadAppIntegrations(); setIsIntegrationsModalOpen(true) }} type="button">Connect integrations</button>
              )}
            </div>
          </div>
          <ol className="welcome-steps">
            <li><strong>Describe</strong><span>Name the project and its first intent. Repositories are optional; the plan names them from your GitHub catalog, and if nothing matches, discovery proposes a new one to create.</span></li>
            <li><strong>Onboard</strong><span>Repos are cloned and learned, memory and the governing workspace are built, dev environments set up.</span></li>
            <li><strong>Run</strong><span>Specify → plan → tasks → implement → review → deliver, with approval gates you control.</span></li>
          </ol>
        </section>
      ) : (
      <section className="board-panel card panel">
        <div className="board-toolbar">
          <div className="board-summary">
            {boardQ && <strong>{visibleCards.length} of {allCards.length} match</strong>}
            {attentionCount > 0 && (
              <span className="mini-badge paused">{attentionCount} need{attentionCount === 1 ? 's' : ''} attention</span>
            )}
            <span className="board-hint">Open a card to inspect it. Drag a card to its next lane to run that step.</span>
          </div>
          <div className="segmented" role="tablist" aria-label="View">
            <button className={boardView === 'board' ? 'active' : ''} onClick={() => setBoardView('board')} type="button" role="tab" aria-selected={boardView === 'board'}>Board</button>
            <button className={boardView === 'list' ? 'active' : ''} onClick={() => setBoardView('list')} type="button" role="tab" aria-selected={boardView === 'list'}>List</button>
          </div>
        </div>

        {boardView === 'list' && (
          <div className="table-wrap">
            <table className="project-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Stage</th>
                  <th>Intent</th>
                  <th>Status</th>
                  <th>Verify</th>
                  <th>Gates</th>
                  <th>Next action</th>
                </tr>
              </thead>
              <tbody>
                {visibleCards.map(({ card, column }) => (
                  <tr key={card.projectNamespace} onClick={() => void openProject(card)}>
                    <td>
                      <strong>{card.code && <span className="code-badge">{card.code}</span>} {card.projectLabel}</strong>
                      <small>{card.projectNamespace}</small>
                    </td>
                    <td><span className="mini-badge idle">{column.title}</span></td>
                    <td className="cell-feature">{card.featureScope && <span className={`scope-badge scope-${card.featureScope}`}>{scopeLabel(card.featureScope)}</span>}{card.feature ? <span className="intent-headline" title={card.feature.slice(0, 600)}>{intentHeadline(card.feature)}</span> : <span className="text-subtle">No active intent</span>}</td>
                    <td>
                      <span className={`mini-badge ${card.latestRun?.status ?? 'idle'}`}>{card.status}</span>
                      {card.automationState && card.automationState.state !== 'idle' && card.automationState.state !== 'completed' && (
                        <button
                          className={`automation-badge ${card.automationState.state}`}
                          onClick={(event) => { event.stopPropagation(); void openProject(card, 'assistant') }}
                          type="button"
                        >
                          {card.automationState.state.replace('_', ' ')}
                        </button>
                      )}
                    </td>
                    <td><span className={`mini-badge ${card.verificationStatus === 'pass' ? 'completed' : card.verificationStatus === 'fail' ? 'error' : 'idle'}`}>{card.verificationStatus}</span></td>
                    <td>
                      <div className="compact-gates" style={{ marginTop: 0 }}>
                        {card.gateReadiness.map((gate) => (
                          <button
                            key={`${card.projectNamespace}-${gate.stage}`}
                            className={`compact-gate ${gate.color}`}
                            title={`${gate.stage}: ${gate.reason}`}
                            onClick={(event) => { event.stopPropagation(); void openProject(card, gate.tab as ProjectModalTab) }}
                            type="button"
                          >
                            {gate.stage.slice(0, 2)}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td>
                      {card.recommendedAction ? (
                        <button
                          className="secondary-button small-button"
                          onClick={(event) => { event.stopPropagation(); void openProject(card, card.recommendedAction!.tab) }}
                          type="button"
                          title={card.recommendedAction.reason}
                        >
                          {card.recommendedAction.label}
                        </button>
                      ) : <span className="text-subtle">{card.settingUp ? 'Setting up…' : '—'}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {boardView === 'board' && (
        <div className="board-columns">
          {board.columns.map((column) => {
            const dragging = !!draggedCard
            const eligible = dragging && isEligibleDrop(draggedCard, column.id)
            const disabled = dragging && !eligible
            const columnStep = stepForColumn(column.id)
            // Every lane keeps its full share of the width, empty or not, so the
            // board always reads as the whole pipeline.
            const collapsed = false
            if (collapsed) {
              return (
                <section
                  key={column.id}
                  className={`board-column board-column-collapsed ${disabled ? 'board-column-disabled' : ''}`}
                  title={`${column.title}: no projects`}
                  onDragOver={(event) => { if (eligible) event.preventDefault() }}
                >
                  <span className="collapsed-title">{column.title}</span>
                  <span className="column-count">0</span>
                </section>
              )
            }
            return (
            <section
              key={column.id}
              className={`board-column ${eligible ? 'board-column-droppable' : ''} ${disabled ? 'board-column-disabled' : ''}`}
              // Only preventDefault on eligible drop targets — that's the HTML5
              // drag-and-drop convention for signaling "yes, drop here". On
              // disabled columns the browser shows the not-allowed cursor.
              onDragOver={(event) => { if (eligible) event.preventDefault() }}
              onDrop={(event) => {
                event.preventDefault()
                if (draggedCard && eligible) void handleBoardDrop(draggedCard, column.id)
              }}
              title={dragging
                ? (eligible
                  ? `Drop here to run "${draggedCard!.recommendedAction!.label}" for ${draggedCard!.projectLabel}`
                  : `${draggedCard!.projectLabel}'s next eligible step is ${draggedCard!.recommendedAction?.label ?? '(none)'} — not this lane`)
                : undefined}
            >
              <div className="board-column-header">
                <h3>{column.title}</h3>
                <span className="column-count">{column.cards.length}</span>
              </div>
              {columnStep && dragging && !eligible && (
                <p className="empty-state" style={{ fontSize: 11, opacity: 0.6, margin: 0, padding: '4px 6px 8px' }}>
                  {draggedCard!.recommendedAction ? `Next for ${draggedCard!.projectLabel} is ${draggedCard!.recommendedAction.label.replace(/^Run /, '')}` : `Nothing to run for ${draggedCard!.projectLabel}`}
                </p>
              )}
              {columnStep && dragging && eligible && (
                <p className="empty-state" style={{ fontSize: 11, opacity: 0.8, margin: 0, padding: '4px 6px 8px' }}>
                  Drop to run {draggedCard!.recommendedAction!.label.replace(/^Run /, '')}
                </p>
              )}
              <div className="board-stack">
                {column.cards.filter(cardMatches).length === 0 && !dragging && <p className="empty-state">{boardQ ? 'No matches' : 'No projects'}</p>}
                {column.cards.filter(cardMatches).map((card) => (
                  <article
                    key={card.projectNamespace}
                    className="board-card board-summary-card"
                    // Only draggable if there's actually a next-step action to
                    // trigger. Projects sitting in 'done' with no follow-up
                    // step shouldn't be draggable at all — nothing to trigger.
                    draggable={!!card.recommendedAction}
                    onDragStart={() => { setDraggedProjectNamespace(card.projectNamespace); setDraggedCard(card) }}
                    onDragEnd={() => { setDraggedProjectNamespace(''); setDraggedCard(null) }}
                    onClick={() => void openProject(card)}
                  >
                    <div className="board-card-top">
                      <strong>{card.code && <span className="code-badge">{card.code}</span>} {card.projectLabel}</strong>
                      <span className={`mini-badge ${card.latestRun?.status ?? 'idle'}`}>{card.status}</span>
                      {card.archivedAt && <span className="mini-badge archived">archived</span>}
                      {card.pausedAt && !card.archivedAt && <span className="mini-badge paused">paused</span>}
                    </div>
                    <p className="board-card-copy">{card.featureScope && <span className={`scope-badge scope-${card.featureScope}`}>{scopeLabel(card.featureScope)}</span>}{card.feature ? <span className="intent-headline" title={card.feature.slice(0, 600)}>{intentHeadline(card.feature)}</span> : 'No active intent yet'}</p>
                    <div className="summary-grid">
                      <div><span>Project</span><strong>{card.projectNamespace}</strong></div>
                      <div><span>Agent</span><strong>{card.currentAgent}</strong></div>
                      <div><span>Estimate</span><strong>{card.estimate}</strong></div>
                      <div><span>Verify</span><strong>{card.verificationStatus}</strong></div>
                      {card.usage && card.usage.calls > 0 && <div><span>Spend</span><strong>{formatUsd(card.usage.costUsd)}</strong></div>}
                    </div>
                    <PullRequestLinks pullRequests={card.pullRequests} />
                    {card.automationState && card.automationState.state !== 'idle' && card.automationState.state !== 'completed' && (
                      <button
                        className={`automation-badge ${card.automationState.state}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          void openProject(card, 'assistant')
                        }}
                        type="button"
                      >
                        {card.automationState.state.replace('_', ' ')}
                      </button>
                    )}
                    <div className="compact-gates">
                      {card.gateReadiness.map((gate) => (
                        <button
                          key={`${card.projectNamespace}-${gate.stage}`}
                          className={`compact-gate ${gate.color}`}
                          title={`${gate.stage}: ${gate.reason}`}
                          onClick={(event) => {
                            event.stopPropagation()
                            void openProject(card, gate.tab as ProjectModalTab)
                          }}
                          type="button"
                        >
                          {gate.stage.slice(0, 2)}
                        </button>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )})}
        </div>
        )}
      </section>
      )}
      </>)}

      {isProjectModalOpen && !teamPageSlug && !orgPageOpen && selectedCardFresh && (
        <section className="project-page" aria-label={selectedCardFresh.projectLabel}>
          <div className="project-page-shell">
            <header className="project-hero">
              <div className="project-hero-main">
                <div className="project-tile" aria-hidden="true">{(selectedCardFresh.code ?? selectedCardFresh.projectLabel).split('-')[0].slice(0, 4)}</div>
                <div className="project-hero-text">
                  <div className="breadcrumb">
                    <button type="button" className="ghost-button" onClick={() => closeProject()} title="Back to the board (Esc)">← Board</button>
                    {selectedCardFresh.code && (
                      <button type="button" className="code-badge code-badge-button" title="Copy project link" onClick={() => { void navigator.clipboard?.writeText(`${window.location.origin}/spaces/${selectedCardFresh.code}`); setStatusMessage(`Link to ${selectedCardFresh.code} copied.`) }}>
                        {selectedCardFresh.code}
                      </button>
                    )}
                    {projectDetail?.archivedAt && <span className="mini-badge archived">archived</span>}
                    {projectDetail?.pausedAt && !projectDetail.archivedAt && <span className="mini-badge paused">paused</span>}
                  </div>
                  <h1 className="project-title">{selectedCardFresh.projectLabel}</h1>
                  <p className="project-feature">{selectedCardFresh.featureScope && <span className={`scope-badge scope-${selectedCardFresh.featureScope}`}>{scopeLabel(selectedCardFresh.featureScope)}</span>}{selectedCardFresh.feature ? <span title={selectedCardFresh.feature.slice(0, 600)}>{intentHeadline(selectedCardFresh.feature)}</span> : 'No active intent yet'}</p>
                  <div className="team-chips">
                    <span className={`chip lane ${selectedCardFresh.status}`}><strong>{selectedCardFresh.status}</strong> lane</span>
                    <span className={`chip run ${selectedCardFresh.latestRun?.status ?? 'idle'}`}>
                      {selectedCardFresh.latestRun ? <>run <strong>{selectedCardFresh.latestRun.status}</strong>{selectedCardFresh.latestRun.stage ? ` · ${selectedCardFresh.latestRun.stage}` : ''}</> : 'no runs yet'}
                    </span>
                    <span className={`chip verify ${selectedCardFresh.verificationStatus}`}>verify <strong>{selectedCardFresh.verificationStatus}</strong></span>
                    <UsageChip usage={selectedCardFresh.usage} label="spend" />
                    <PullRequestLinks pullRequests={projectPullRequests ?? selectedCardFresh.pullRequests} />
                    <button className="chip chip-button new-feature" disabled={busy || runInFlight} onClick={() => void startNewFeature()} title="Start the project's next intent: pulls the latest code, refreshes memory and context, then writes a new spec" type="button">＋ New intent</button>
                    {projectDetail && <span className="chip"><strong>{projectDetail.repos.filter((r) => r.label !== 'governance').length}</strong> repositor{projectDetail.repos.filter((r) => r.label !== 'governance').length === 1 ? 'y' : 'ies'}</span>}
                    <ArtifactHandoffPanel namespace={selectedCardFresh.projectNamespace} onOpenIntent={(intentId) => setViewingIntent(intentId)} />
                    {selectedCardFresh.automationState && selectedCardFresh.automationState.state !== 'idle' && selectedCardFresh.automationState.state !== 'completed' && (
                      <button className={`chip attention chip-button`} onClick={() => setActiveProjectTab('assistant')} type="button">{selectedCardFresh.automationState.state.replace('_', ' ')} →</button>
                    )}
                  </div>
                </div>
              </div>
            </header>

            <div className="tab-row project-tabs" role="tablist">
              {(['overview', 'specs', 'testplan', 'implementation', 'qa', 'releasing', 'assistant', 'context', 'memory', 'promotions'] as ProjectModalTab[]).map((tab) => {
                const needsAttention = tab === 'assistant' && selectedCardFresh.automationState && ['needs_approval', 'needs_clarification', 'error', 'blocked'].includes(selectedCardFresh.automationState.state)
                return (
                  <button
                    key={tab}
                    className={`tab-button ${activeProjectTab === tab ? 'active' : ''}`}
                    onClick={() => setActiveProjectTab(tab)}
                    type="button"
                    role="tab"
                    aria-selected={activeProjectTab === tab}
                  >
                    {TAB_LABELS[tab] ?? tab}
                    {needsAttention && <span className="tab-dot" aria-label="needs attention" />}
                  </button>
                )
              })}
            </div>

            <div className="modal-body">

            {selectedCardFresh.settingUp && (
              <div className="recommended-banner" role="status">
                <div>
                  <strong><Spinner /> Setting up the project</strong>
                  <p>Cloning, learning the code and preparing it for development. This takes a few minutes; the first step appears here when it is done.</p>
                </div>
              </div>
            )}
            {selectedCardFresh.recommendedAction && (
              <div className="recommended-banner">
                <div>
                  <strong>Next step: {selectedCardFresh.recommendedAction.label}</strong>
                  <p>{selectedCardFresh.recommendedAction.reason}</p>
                </div>
                {selectedCardFresh.recommendedAction.step === 'accept' ? (
                  <AcceptDecision
                    busy={busy || accepting}
                    accepting={accepting}
                    checklist={selectedCardFresh.recommendedAction.checklist}
                    onAccept={(note) => void acceptFeature(selectedCardFresh, note)}
                    onRequestChanges={(notes) => void requestChanges(selectedCardFresh, notes)}
                  />
                ) : (
                <div className="button-row">
                  <button
                    className="primary-button"
                    disabled={busy}
                    onClick={() => void executeStep(selectedCardFresh.recommendedAction!.step, selectedCardFresh.recommendedAction!.tab)}
                    type="button"
                  >
                    {startingStep === selectedCardFresh.recommendedAction.step && <Spinner />}
                    {selectedCardFresh.recommendedAction.label}
                  </button>
                  <button className="secondary-button" onClick={() => setActiveProjectTab(selectedCardFresh.recommendedAction!.tab)} type="button">
                    Open {TAB_LABELS[selectedCardFresh.recommendedAction.tab] ?? selectedCardFresh.recommendedAction.tab}
                  </button>
                </div>
                )}
              </div>
            )}


            <div className="gate-strip">
              {gateReadiness.map((gate) => (
                <button
                  key={gate.stage}
                  className={`gate-pill ${gate.color}`}
                  title={gate.reason}
                  onClick={() => setActiveProjectTab(gate.tab as ProjectModalTab)}
                  type="button"
                >
                  <strong>{gate.stage}</strong>
                  <span>{gate.reason}</span>
                </button>
              ))}
            </div>

            {activeProjectTab === 'overview' && (
              <div className="modal-grid project-overview">
                <div className="stat-grid project-stats">
                  <div className="stat card"><span className="stat-label">Lane</span><strong className="stat-value stat-text">{selectedCardFresh.status}</strong><span className="stat-sub">{selectedCardFresh.currentAgent ? `agent: ${selectedCardFresh.currentAgent}` : 'no agent active'}</span></div>
                  <div className="stat card"><span className="stat-label">Run</span><strong className="stat-value stat-text">{selectedCardFresh.latestRun?.status ?? '—'}</strong><span className="stat-sub">{selectedCardFresh.latestRun?.stage ? `stage ${selectedCardFresh.latestRun.stage}` : 'no run yet'}</span></div>
                  <div className="stat card"><span className="stat-label">Verification</span><strong className="stat-value stat-text">{selectedCardFresh.verificationStatus}</strong><span className="stat-sub">{selectedCardFresh.estimate}</span></div>
                  <div className="stat card"><span className="stat-label">Jobs</span><strong className="stat-value">{projectJobs.filter((j) => ['running', 'queued', 'claimed'].includes(j.displayStatus)).length}</strong><span className="stat-sub">{projectJobs.filter((j) => j.displayStatus === 'paused').length} paused · {projectJobs.length} recent</span></div>
                </div>
                <section className="card panel slim-panel overview-section overview-features">
                  <div className="panel-heading-row">
                    <div><h3>Intents</h3><p className="panel-subtitle">What this project has built and is building, newest first.</p></div>
                    <div className="button-row">
                      <button className="secondary-button" onClick={() => setActiveProjectTab('specs')} type="button">Open in Specs</button>
                      <button className="primary-button" disabled={busy || runInFlight} onClick={() => void startNewFeature()} type="button">＋ New intent</button>
                    </div>
                  </div>
                  {projectFeatures.length === 0 && isLoading('features') && <SkeletonRows count={2} label="Loading intents…" />}
                  {projectFeatures.length === 0 && !isLoading('features') && (
                    // A New feature run can end without a spec (the agent will not invent one from
                    // a vague description): say so instead of a bare "no features".
                    selectedCardFresh.latestRun && selectedCardFresh.latestRun.stages?.includes('specify') && ['completed', 'error'].includes(selectedCardFresh.latestRun.status)
                      ? <p className="empty-state">The last New intent run{selectedCardFresh.latestRun.feature ? <> (<q>{intentHeadline(selectedCardFresh.latestRun.feature)}</q>)</> : null} ended without a spec. The agent needs a real description to write one: who does what, and how you'll know it works. Check its reasoning in the Assistant tab, then start again with ＋ New intent.</p>
                      : <p className="empty-state">No intents yet. Start one to write its spec.</p>
                  )}
                  <div className="feature-rows">
                    {projectFeatures.map((feature) => {
                      // Six milestones: spec, plan, tasks, build, QA, delivered.
                      const done = ({ specified: 1, planned: 2, tasked: 3, implementing: 4, verified: 5, accepted: 5, delivering: 5, delivered: 6 } as const)[feature.status]
                      return (
                        <div key={feature.id} className={`feature-row ${feature.current ? 'current' : ''}`}>
                          <div className="feature-row-main">
                            <code>{feature.id}</code>
                            <button type="button" className="link-button feature-title-link" title="Review everything this intent produced, and its history" onClick={() => setViewingIntent(feature.id)}><strong>{feature.title}</strong></button>
                            {feature.intakeId && <button type="button" className="link-button feature-intake-link" title="This work was converted from a Work inbox item" onClick={() => navigate('/integrations/intake')}>Work inbox</button>}
                            {feature.scope && <span className={`scope-badge scope-${feature.scope}`} title="Scope">{scopeLabel(feature.scope)}</span>}
                            <span className={`mini-badge ${feature.status === 'delivered' ? 'completed' : ['accepted', 'verified', 'delivering'].includes(feature.status) ? 'paused' : 'idle'}`}>{feature.status}</span>
                            {feature.current && <span className="mini-badge running">current</span>}
                            <span className="feature-row-meta">{[feature.codeReview && `review ${feature.codeReview.replace('_', ' ')}`, feature.verification && `verification ${feature.verification}`].filter(Boolean).join(' · ')}</span>
                          </div>
                          <div className="feature-row-side">
                            <div className="feature-steps" title={`${done} of 6: spec, plan, tasks, build, QA, delivered`} role="progressbar" aria-label="Milestones: spec, plan, tasks, build, QA, delivered" aria-valuemin={0} aria-valuemax={6} aria-valuenow={done} aria-valuetext={`${done} of 6 milestones`}>
                              {Array.from({ length: 6 }, (_, i) => <span key={i} className={i < done ? 'done' : ''} />)}
                            </div>
                            <div className="feature-row-actions">
                              {!feature.current && feature.status !== 'delivered' && (
                                <button className="ghost-button" disabled={busy || runInFlight} title={runInFlight ? 'Wait for the current run to finish' : 'Make this the active intent and continue it'} onClick={() => void activateFeature(feature)} type="button">Continue</button>
                              )}
                              {feature.documents.some((d) => d.label === 'Spec') && (
                                <button className="ghost-button" disabled={busy} onClick={() => void renameFeatureTitle(feature)} type="button">Rename</button>
                              )}
                              {!['delivered', 'delivering'].includes(feature.status) && (
                                <button className="ghost-button danger-text" disabled={busy || runInFlight} title={runInFlight ? 'Wait for the current run to finish' : 'Delete this unfinished intent'} onClick={() => void deleteFeature(feature)} type="button">Delete</button>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>
                <DeploymentSuggestionCard namespace={selectedProjectNamespace} context="setup" />
                <section className="card panel slim-panel overview-section overview-repos">
                  <h3>Repositories</h3>
                  {projectDetail?.suggestionsJson?.newRepository && !projectDetail.repos.some((r) => r.kind === 'github' && r.githubRepo?.split('/')[1]?.toLowerCase() === projectDetail.suggestionsJson!.newRepository!.name.toLowerCase()) && (
                    <NewRepoCard
                      projectId={projectDetail.projectId}
                      proposal={projectDetail.suggestionsJson.newRepository}
                      onAttached={async (fullName) => { setStatusMessage(`Attached ${fullName} — cloning in the background.`); await refreshProjectRepos() }}
                    />
                  )}
                  {projectDetail?.suggestionsJson && (projectDetail.suggestionsJson.repositories.length > 0 || projectDetail.suggestionsJson.workAreas.length > 0) && (
                    <div className="repo-row" style={{ borderColor: 'rgba(94, 106, 210, 0.45)' }}>
                      <div className="repo-row-main">
                        <strong>Suggested from the {projectDetail.suggestionsJson.basis === 'plan' ? 'plan' : 'project description and your GitHub catalog'}</strong>
                        <span className="repo-row-source">{formatTimestamp(projectDetail.suggestionsJson.generatedAt)}</span>
                        <button
                          className="ghost-button"
                          type="button"
                          style={{ marginLeft: 'auto', padding: '0 6px', fontSize: 11 }}
                          onClick={() => projectDetail && void postJson(`/api/projects/${projectDetail.projectId}/suggestions`, { basis: hasArtifact('Planned') ? 'plan' : 'project' }).then(() => refreshProjectRepos()).catch((error) => setStatusMessage(`Could not refresh suggestions: ${toMessage(error)}`))}
                        >refresh</button>
                      </div>
                      {projectDetail.suggestionsJson.repositories.filter((s) => !s.registered).map((s) => (
                        <div key={s.fullName} className="repo-row-main">
                          <code>{s.fullName}</code>
                          <span className="mini-badge idle">{s.confidence}</span>
                          {s.role && <span className="mini-badge idle">{s.role}</span>}
                          <span className="repo-row-source">{s.reason}</span>
                          <button className="secondary-button" type="button" style={{ marginLeft: 'auto' }} disabled={repoForm.busy} onClick={() => void addProjectRepo({ kind: 'github', label: s.fullName.split('/')[1] ?? s.fullName, githubRepo: s.fullName })}>
                            Add &amp; clone
                          </button>
                        </div>
                      ))}
                      {projectDetail.suggestionsJson.repositories.filter((s) => s.registered).length > 0 && (
                        <span className="repo-row-source">Already on the project: {projectDetail.suggestionsJson.repositories.filter((s) => s.registered).map((s) => s.fullName).join(', ')}</span>
                      )}
                      {projectDetail.suggestionsJson.workAreas.length > 0 && (
                        <div style={{ marginTop: 6 }}>
                          <strong style={{ fontSize: 12 }}>Work areas</strong>
                          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                            {projectDetail.suggestionsJson.workAreas.map((w) => (
                              <li key={w.name} style={{ fontSize: 12, marginBottom: 4 }}>
                                <strong>{w.name}</strong> — {w.description}
                                {w.repositories.length > 0 && <span className="repo-row-source"> · repos: {w.repositories.join(', ')}</span>}
                                {w.paths.length > 0 && <span className="repo-row-source"> · paths: {w.paths.join(', ')}</span>}
                                {w.risks && <span className="repo-row-source"> · risk: {w.risks}</span>}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {projectDetail.suggestionsJson.notes && <span className="field-hint">{projectDetail.suggestionsJson.notes}</span>}
                    </div>
                  )}
                  {planRepos.some((r) => !r.registered) && (
                    <div className="repo-row" style={{ borderColor: 'rgba(245, 158, 11, 0.4)' }}>
                      <strong>The plan depends on repositories not on this project</strong>
                      <span className="repo-row-source">From plan.md “## Repositories”. Add them so implementation and QA can run in the right checkouts.</span>
                      {planRepos.filter((r) => !r.registered).map((r) => (
                        <div key={r.name} className="repo-row-main">
                          <code>{r.name}</code>
                          {r.note && <span className="repo-row-source">{r.note}</span>}
                          {r.githubRepo ? (
                            <button className="secondary-button" type="button" style={{ marginLeft: 'auto' }} disabled={repoForm.busy} onClick={() => void addProjectRepo({ kind: 'github', label: r.githubRepo!.split('/')[1] ?? r.name, githubRepo: r.githubRepo })}>
                              Add &amp; clone
                            </button>
                          ) : (
                            <button className="ghost-button" type="button" style={{ marginLeft: 'auto' }} onClick={() => setRepoForm((c) => ({ ...c, open: true, label: r.name, kind: githubConnected ? 'github' : 'local' }))}>
                              Add…
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="repo-list">
                    {!projectDetail && <SkeletonRows count={2} label="Loading repositories…" />}
                    {projectDetail && projectDetail.repos.length === 0 && <p className="empty-state">No repositories registered.</p>}
                    {(projectDetail?.repos ?? []).map((repo) => (
                      <div key={repo.repoId} className="repo-row">
                        <div className="repo-row-main">
                          <strong>{repo.label}</strong>
                          <span className="repo-row-source">{repo.kind === 'github' ? repo.githubRepo : repo.localPath}</span>
                          {repo.isPrimary
                            ? <span className="mini-badge">primary</span>
                            : <button className="ghost-button" type="button" style={{ padding: '0 6px', fontSize: 11 }} title="Make this the primary repo (Spec Kit artifacts live there)" onClick={() => void updateProjectRepo(repo, { isPrimary: true })}>make primary</button>}
                          {planRepos.some((r) => r.registered && r.repoId === repo.repoId) && <span className="mini-badge idle" title="Referenced by the current plan">in plan</span>}
                          <button
                            className="ghost-button"
                            type="button"
                            style={{ padding: '0 6px', fontSize: 11, marginLeft: 'auto' }}
                            onClick={() => {
                              const next = window.prompt(repo.kind === 'github' ? 'GitHub repo (owner/name)' : 'Local path', repo.kind === 'github' ? repo.githubRepo ?? '' : repo.localPath ?? '')
                              if (next && next.trim()) void updateProjectRepo(repo, repo.kind === 'github' ? { githubRepo: next.trim() } : { localPath: next.trim() })
                            }}
                          >edit</button>
                          {repo.localPath && (
                            <button
                              className="ghost-button"
                              type="button"
                              style={{ padding: '0 6px', fontSize: 11 }}
                              title="Re-read this repository and refresh project memory/context"
                              onClick={() => projectDetail && void postJson(`/api/projects/${projectDetail.projectId}/repos/${repo.repoId}/learn`, {}).then(() => setStatusMessage(`Re-learning ${repo.label}; project memory will update shortly.`)).catch((error) => setStatusMessage(`Could not re-learn: ${toMessage(error)}`))}
                            >relearn</button>
                          )}
                          {repo.kind === 'github' && repo.cloneStatus && (
                            <span className={`mini-badge ${repo.cloneStatus === 'error' ? 'error' : repo.cloneStatus === 'ready' ? 'success' : 'pending'}`}>
                              {CLONE_STATUS_LABEL[repo.cloneStatus]}
                            </span>
                          )}
                        </div>
                        {repo.kind === 'github' && repo.localPath && <span className="repo-row-path">{repo.localPath}</span>}
                        {repo.kind === 'github' && repo.cloneStatus === 'error' && (
                          <div className="repo-row-error">
                            <span className="error-text">{repo.cloneError}</span>
                            <button className="ghost-button" type="button" onClick={() => void retryRepoClone(repo)}>Retry clone</button>
                          </div>
                        )}
                      </div>
                    ))}
                    {!repoForm.open ? (
                      <div className="button-row">
                        <button className="secondary-button" type="button" onClick={() => setRepoForm((c) => ({ ...c, open: true, kind: githubConnected ? 'github' : 'local' }))}>+ Add repository</button>
                      </div>
                    ) : (
                      <div className="repo-row">
                        <div className="repo-row-main">
                          <select value={repoForm.kind} onChange={(event) => setRepoForm((c) => ({ ...c, kind: event.target.value as 'github' | 'local' }))}>
                            <option value="github">GitHub (owner/name)</option>
                            <option value="local">Local path</option>
                          </select>
                          <input placeholder="Label" value={repoForm.label} onChange={(event) => setRepoForm((c) => ({ ...c, label: event.target.value }))} />
                          {repoForm.kind === 'github' ? (
                            <input
                              list="github-repo-options"
                              placeholder="owner/name"
                              value={repoForm.githubRepo}
                              onFocus={() => void loadGitHubRepos()}
                              onChange={(event) => setRepoForm((c) => ({ ...c, githubRepo: event.target.value, label: c.label || event.target.value.split('/')[1] || '' }))}
                              autoComplete="off"
                            />
                          ) : (
                            <input placeholder="/absolute/path" value={repoForm.localPath} onChange={(event) => setRepoForm((c) => ({ ...c, localPath: event.target.value }))} />
                          )}
                        </div>
                        <div className="button-row">
                          <button
                            className="primary-button"
                            type="button"
                            disabled={repoForm.busy || (repoForm.kind === 'github' ? !/^[\w.-]+\/[\w.-]+$/.test(repoForm.githubRepo.trim()) : !repoForm.localPath.trim())}
                            onClick={() => void addProjectRepo({ kind: repoForm.kind, label: repoForm.label, githubRepo: repoForm.githubRepo, localPath: repoForm.localPath })}
                          >{repoForm.busy ? 'Adding…' : repoForm.kind === 'github' ? 'Add & clone' : 'Add'}</button>
                          <button className="ghost-button" type="button" onClick={() => setRepoForm((c) => ({ ...c, open: false, note: '' }))}>Cancel</button>
                          {repoForm.note && <span className="error-text" style={{ margin: 0 }}>{repoForm.note}</span>}
                        </div>
                        <datalist id="github-repo-options">
                          {(githubRepos ?? []).map((option) => <option key={option.fullName} value={option.fullName}>{option.description?.slice(0, 80) ?? option.fullName}</option>)}
                        </datalist>
                      </div>
                    )}
                  </div>
                </section>
                <section className="card panel slim-panel overview-section overview-orchestrator">
                  <h3>Orchestrator</h3>
                  {projectDetail && !projectDetail.archivedAt && (
                    <div className="button-row" style={{ marginBottom: 8 }}>
                      {projectDetail.pausedAt
                        ? <button type="button" className="primary-button" disabled={deletion.busy} onClick={() => void setPaused(false)}>Resume project</button>
                        : <button type="button" className="secondary-button" disabled={deletion.busy} onClick={() => void setPaused(true)}>Pause project</button>}
                      <span className="panel-subtitle">
                        {projectDetail.pausedAt
                          ? `Paused ${new Date(projectDetail.pausedAt).toLocaleString()}. Queued jobs are held and runs stopped at a stage boundary; resuming picks them up where they left off.`
                          : 'Holds queued jobs and lets running runs finish their current stage, then stops. Nothing is lost; resume any time.'}
                      </span>
                    </div>
                  )}
                  {projectWorker && (
                    <p className="panel-subtitle" style={{ margin: '0 0 8px' }}>
                      Worker:{' '}
                      <span className={`mini-badge ${projectWorker.state === 'hot' ? 'running' : projectWorker.state === 'warm' || projectWorker.state === 'shared' ? 'completed' : 'idle'}`}>
                        {projectWorker.state === 'hot' && `● hot — ${projectWorker.worker?.activeJobs ?? 0} job${(projectWorker.worker?.activeJobs ?? 0) === 1 ? '' : 's'} running`}
                        {projectWorker.state === 'warm' && `○ warm — idle${(projectWorker.worker?.pausedRuns ?? 0) > 0 ? `, holding ${projectWorker.worker?.pausedRuns} paused run(s)` : ''}`}
                        {projectWorker.state === 'shared' && `shared worker (${projectWorker.sharedWorkers} online)`}
                        {projectWorker.state === 'stale' && 'stale — heartbeat missed'}
                        {projectWorker.state === 'none' && 'none — spawns when work is queued'}
                      </span>
                      {projectWorker.worker?.pid && <span style={{ marginLeft: 8 }}>pid {projectWorker.worker.pid}</span>}
                    </p>
                  )}
                  <p className="panel-subtitle">
                    Project-scoped run queue. One run in-flight per project by default; verify-loop
                    fixes and re-runs are serialized. Autonomous mode auto-approves human gates
                    (use only when you trust the pipeline to run unattended).
                  </p>
                  <div className="summary-grid details-grid">
                    <div>
                      <span>Autonomous mode</span>
                      <strong>
                        <button type="button" className={orchestrator?.autonomousMode ? 'primary-button' : 'ghost-button'} onClick={() => void toggleAutonomousMode()}>
                          {orchestrator?.autonomousMode ? 'ON' : 'OFF'}
                        </button>
                      </strong>
                    </div>
                    <div><span>Max concurrent</span><strong>{orchestrator?.maxConcurrent ?? '—'}</strong></div>
                    <div>
                      <span>Speed mode</span>
                      <strong>
                        <select
                          value={orchestrator?.speedMode ?? 'balanced'}
                          onChange={(e) => void setSpeedMode(e.target.value as 'fast' | 'balanced' | 'quality')}
                          style={{ width: 'auto', marginTop: 0, padding: '4px 8px', fontSize: 12 }}
                          title="Fast = Haiku across most stages (cheap, quick). Balanced = per-stage defaults. Quality = Sonnet + extended thinking (Opus for merges)."
                        >
                          <option value="fast">Fast</option>
                          <option value="balanced">Balanced</option>
                          <option value="quality">Quality</option>
                        </select>
                      </strong>
                    </div>
                    {/* Queue mechanics (what max_concurrent limits): count the jobs' own states, not their runs'. */}
                    <div><span>In-flight jobs</span><strong>{projectJobs.filter((j) => j.status === 'running' || j.status === 'claimed').length}</strong></div>
                    <div><span>Paused runs</span><strong>{projectJobs.filter((j) => j.displayStatus === 'paused').length}</strong></div>
                    <div><span>Queued</span><strong>{projectJobs.filter((j) => j.status === 'queued').length}</strong></div>
                    <div>
                      <span>Warm agents</span>
                      <strong>
                        {projectAgents.length === 0 ? '—' : projectAgents.map((a) => `${a.role}:${a.status}`).join(', ')}
                      </strong>
                    </div>
                  </div>
                  <h3 style={{ marginTop: 12 }}>Recent jobs</h3>
                  <p className="panel-subtitle" style={{ marginTop: 0 }}>Click a job to open its log in a modal.</p>
                  <div className="diff-group">
                    {projectJobs.length === 0 && (isLoading('jobs') ? <SkeletonTiles count={4} minWidth={340} label="Loading jobs…" /> : <p className="empty-state">No jobs yet.</p>)}
                    {projectJobs.slice(0, 8).map((j) => (
                      <button
                        key={j.jobId}
                        type="button"
                        className="diff-chip"
                        style={{ cursor: j.runId ? 'pointer' : 'default', background: 'transparent', border: '1px solid var(--border)', textAlign: 'left', width: '100%' }}
                        disabled={!j.runId}
                        title={j.runId ? `Load log for run ${j.runId.slice(0, 8)}…` : 'This job has no run to inspect.'}
                        onClick={() => j.runId && void loadRunLog(j.runId)}
                      >
                        <span
                          className={`mini-badge ${j.displayStatus === 'completed' ? 'completed' : j.displayStatus === 'error' ? 'error' : j.displayStatus === 'paused' ? 'paused' : j.displayStatus === 'queued' || j.displayStatus === 'superseded' || j.displayStatus === 'cancelled' ? 'idle' : 'running'}`}
                          title={j.displayStatus === 'superseded' ? 'An earlier attempt replaced by a later job for the same run (worker restart or rerun).' : j.runError ? j.runError : j.status !== j.displayStatus ? `Queue job state: ${j.status}; run state: ${j.displayStatus}` : undefined}
                        >
                          {j.displayStatus}{j.displayStatus === 'paused' && j.runPauseKind ? ` · ${j.runPauseKind}` : ''}
                        </span>
                        <strong>{j.runPipeline ?? j.kind}</strong>
                        {j.runStage && <small style={{ marginLeft: 8 }}>stage {j.runStage}</small>}
                        <small style={{ marginLeft: 8 }}>{j.triggerSource}</small>
                        {j.runId && <small style={{ marginLeft: 8, color: 'var(--text-muted)' }}>run {j.runId.slice(0, 8)}</small>}
                        {jobLooksStuck(j) && (
                          <span
                            role="button"
                            tabIndex={0}
                            className="job-kill"
                            title={`No activity for ${Math.round((Date.now() - Date.parse(j.lastActivityAt ?? j.createdAt)) / 60000)} min. Cancel the run and kill the worker holding it.`}
                            onClick={(e) => { e.stopPropagation(); void forceKillJob(j) }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); void forceKillJob(j) } }}
                          >Force kill</span>
                        )}
                      </button>
                    ))}
                  </div>
                </section>
                <section className="card panel slim-panel overview-section overview-responsibilities">
                  <div className="panel-heading-row">
                    <div><h3>Responsibilities</h3><p className="panel-subtitle">Project accountability is separate from team access roles.</p></div>
                    {responsibilities?.repairNeeded && (me?.activeTeam?.role === 'owner' || me?.activeTeam?.role === 'admin') && <button className="secondary-button" type="button" disabled={responsibilitiesBusy} onClick={() => void repairResponsibilities()}>{responsibilitiesBusy ? 'Repairing…' : 'Repair Owner assignments'}</button>}
                  </div>
                  {responsibilities?.responsibilities.map((item) => {
                    const resolution = item.resolution
                    const canManageResponsibilities = me?.activeTeam?.role === 'owner' || me?.activeTeam?.role === 'admin'
                    const editing = editingResponsibility === item.responsibilityId
                    return <div key={item.responsibilityId} className="repo-row">
                      <div className="repo-row-main"><strong>{item.name}</strong><span className={`mini-badge ${resolution.status === 'unresolved' ? 'error' : resolution.status === 'owner-fallback' ? 'pending' : 'success'}`}>{resolution.status === 'owner-fallback' ? 'Owner fallback' : resolution.status}</span>{canManageResponsibilities && !editing && <button className="text-button" type="button" onClick={() => startResponsibilityEdit(item)}>Edit</button>}</div>
                      {resolution.repairNeeded && <span className="error-text">Owner assignment needs repair.</span>}
                      {!resolution.repairNeeded && resolution.assignees.length === 0 && <span className="repo-row-source">Unassigned</span>}
                      {resolution.assignees.map((person) => <span key={person.userId} className="repo-row-source">{person.name}{person.primary ? ' · primary' : ''}</span>)}
                      {editing && <div className="responsibility-editor" aria-label={`Edit ${item.name} assignments`}>
                        <p className="panel-subtitle">Select active team members. Listed order controls primary and backups.</p>
                        {responsibilityMembers.map((member) => {
                          const selected = responsibilityDraft.includes(member.userId)
                          const position = responsibilityDraft.indexOf(member.userId)
                          return <div className="responsibility-editor-row" key={member.userId}>
                            <label className="toggle"><input type="checkbox" checked={selected} onChange={() => setResponsibilityDraft((current) => selected ? current.filter((id) => id !== member.userId) : [...current, member.userId])} />{member.name} <span className="muted">{member.email}</span></label>
                            {selected && <span><button className="text-button" type="button" disabled={position === 0} onClick={() => moveResponsibilityAssignee(member.userId, -1)}>↑</button><button className="text-button" type="button" disabled={position === responsibilityDraft.length - 1} onClick={() => moveResponsibilityAssignee(member.userId, 1)}>↓</button>{position === 0 && <span className="repo-row-source">primary</span>}</span>}
                          </div>
                        })}
                        <div className="button-row"><button className="primary-button" type="button" disabled={responsibilitiesBusy} onClick={() => void saveResponsibilityAssignments(item)}>Save assignments</button><button className="secondary-button" type="button" disabled={responsibilitiesBusy} onClick={() => setEditingResponsibility(null)}>Cancel</button></div>
                      </div>}
                    </div>
                  })}
                  {!responsibilities && (isLoading('responsibilities') ? <SkeletonTiles count={6} minWidth={280} label="Loading responsibilities…" /> : <p className="empty-state">Responsibility data is unavailable.</p>)}
                </section>
                <section className="card panel slim-panel overview-section overview-summary">
                  <h3>Summary</h3>
                  <div className="auto-memory-box compact-box">
                    <pre>{currentRun?.executiveSummary || 'No executive summary yet — it appears once a run completes a stage.'}</pre>
                  </div>
                  <label>
                    Estimate
                    <input value={estimateInput} onChange={(event) => setEstimateInput(event.target.value)} placeholder="e.g. 1-2 weeks" />
                  </label>
                  <div className="button-row">
                    <button className="secondary-button" onClick={() => void saveEstimate()} disabled={busy || !estimateInput.trim()} type="button">Save estimate</button>
                  </div>
                </section>
                <ProjectUsagePanel projectNamespace={selectedCardFresh.projectNamespace} live={selectedCardFresh.latestRun?.status === 'running' || selectedCardFresh.latestRun?.status === 'paused'} />
                <section className="card panel slim-panel overview-section overview-artifacts">
                  <h3>Artifacts</h3>
                  <div className="artifact-group">
                    {selectedCardFresh.artifactLinks.map((artifact) => (
                      <a key={artifact.relativePath} className="artifact-link" href={artifact.href} target="_blank" rel="noreferrer">
                        <span>{artifact.stepLabel}</span>
                        <strong>{artifact.label}</strong>
                      </a>
                    ))}
                  </div>
                  <h3>Recent changes</h3>
                  <div className="diff-group">
                    {selectedCardFresh.artifactDiffs.length === 0 && <p className="empty-state">No artifact diffs yet.</p>}
                    {selectedCardFresh.artifactDiffs.map((diff) => (
                      <div key={diff.id} className="diff-chip"><span>{diff.change}</span><strong>{diff.label}</strong></div>
                    ))}
                  </div>
                </section>
                {projectDetail && (
                  <section className="card panel slim-panel danger-zone">
                    <h3>{projectDetail.archivedAt ? 'Danger zone · archived project' : 'Danger zone'}</h3>
                    {projectDetail.archivedAt && (
                      <p className="panel-subtitle" style={{ margin: '0 0 8px' }}>Archived {new Date(projectDetail.archivedAt).toLocaleString()}. Hidden from the board; runs and jobs are refused until it is unarchived. Nothing has been removed.</p>
                    )}
                    {deletion.error && !deletion.open && <p className="error-text">{deletion.error}</p>}
                    {!deletion.open && !projectDetail.archivedAt && (
                      <div className="button-row">
                        <button type="button" className="secondary-button" disabled={deletion.busy} onClick={() => void setArchived(true)}>Archive project</button>
                        <span className="panel-subtitle">Recommended. Cancels anything queued, running or paused, keeps every run, artifact and memory, and moves the project to the Archived menu above the board. Reversible. Deletion is only offered for archived projects.</span>
                      </div>
                    )}
                    {!deletion.open && projectDetail.archivedAt && (
                      <div className="button-row">
                        <button type="button" className="secondary-button" disabled={deletion.busy} onClick={() => void setArchived(false)}>Unarchive</button>
                        <button type="button" className="danger-button" disabled={deletion.busy} onClick={() => void openDeletion()}>Delete permanently…</button>
                        <span className="panel-subtitle">Deleting cannot be undone: runs, memory, snapshots, the governing workspace and clones only this project uses are removed.</span>
                      </div>
                    )}
                    {deletion.open && (
                      <div className="knowledge-inline-form">
                        {deletion.loading && <span className="panel-subtitle">Checking what would be removed…</span>}
                        {deletion.error && <p className="error-text">{deletion.error}</p>}
                        {deletion.preview && !deletion.preview.allowed && <p className="error-text">Only owners or admins of this project's team can delete it.</p>}
                        {deletion.preview && !deletion.preview.archived && <p className="error-text">Archive the project first. Deletion is permanent; archiving keeps everything and can be undone.</p>}
                        {deletion.preview?.activity.active && (
                          <p className="error-text">Still active: {deletion.preview.activity.reasons.join('; ')}. Finish or cancel that work first.</p>
                        )}
                        {deletion.preview && !deletion.preview.activity.active && (
                          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                            <li>{deletion.preview.runs} run{deletion.preview.runs === 1 ? '' : 's'}, {deletion.preview.jobs} job{deletion.preview.jobs === 1 ? '' : 's'}, {deletion.preview.snapshots} imported snapshot{deletion.preview.snapshots === 1 ? '' : 's'}, memory, agents and orchestrator settings</li>
                            {deletion.preview.repos.map((r) => (
                              <li key={`${r.label}-${r.localPath ?? r.githubRepo ?? ''}`}>
                                <strong>{r.label}</strong>{' '}
                                {r.action === 'delete-workspace' && <>— governing workspace <code>{r.localPath}</code> will be removed</>}
                                {r.action === 'delete-clone' && <>— clone <code>{r.localPath ?? r.githubRepo}</code> will be removed</>}
                                {r.action === 'keep-shared' && <>— kept, another project also uses it</>}
                                {r.action === 'keep-local' && <>— your local checkout <code>{r.localPath}</code> is kept (only its worktrees are removed)</>}
                                {r.action === 'none' && <>— nothing on disk</>}
                              </li>
                            ))}
                          </ul>
                        )}
                        {deletion.preview && deletion.preview.allowed && deletion.preview.archived && !deletion.preview.activity.active && (
                          <div className="knowledge-inline-form">
                            <p className="error-text" style={{ margin: 0 }}>This cannot be undone. There is no trash and no restore.</p>
                            <div className="confirm-phrase">
                              <span className="panel-subtitle" style={{ margin: 0 }}>Type this to confirm:</span>
                              <code className="confirm-phrase-text" onClick={() => { void navigator.clipboard?.writeText(deletion.preview!.confirmPhrase); setStatusMessage('Confirmation phrase copied.') }} title="Click to copy">{deletion.preview.confirmPhrase}</code>
                              <button type="button" className="ghost-button" onClick={() => { void navigator.clipboard?.writeText(deletion.preview!.confirmPhrase); setStatusMessage('Confirmation phrase copied.') }}>Copy</button>
                            </div>
                            <div className="button-row">
                              <input value={deletion.confirm} onChange={(e) => setDeletion((d) => ({ ...d, confirm: e.target.value }))} placeholder={deletion.preview.confirmPhrase} autoFocus style={{ flex: 1 }} />
                              <button type="button" className="danger-button" disabled={deletion.busy || deletion.confirm.trim().toLowerCase().replace(/\s+/g, ' ') !== deletion.preview.confirmPhrase} onClick={() => void confirmDeletion()}>{deletion.busy ? 'Deleting…' : 'Delete permanently'}</button>
                            </div>
                          </div>
                        )}
                        <div className="button-row">
                          <button type="button" className="ghost-button" disabled={deletion.busy} onClick={() => setDeletion({ open: false, loading: false, preview: null, confirm: '', busy: false, error: '' })}>Cancel</button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {activeProjectTab === 'specs' && (
              <section className="card panel slim-panel">
                <div className="section-header-row">
                  <h3>Specification workspace</h3>
                  <div className="button-row">
                    <button className="secondary-button" disabled={busy || !stepEligibility('specify').ok} title={stepEligibility('specify').reason} onClick={() => void executeStep('specify', 'specs')} type="button">{startingStep === 'specify' && <Spinner />}Run specify</button>
                    <button className="primary-button" disabled={busy || !stepEligibility('plan').ok} title={stepEligibility('plan').reason} onClick={() => void executeStep('plan', 'specs')} type="button">{startingStep === 'plan' && <Spinner />}Run plan</button>
                  </div>
                </div>
                <div className="artifact-group">
                  {specArtifacts.length === 0 && <p className="empty-state">No spec or planning artifacts yet.</p>}
                  {specArtifacts.map((artifact) => (
                    <a key={artifact.relativePath} className="artifact-link" href={artifact.href} target="_blank" rel="noreferrer">
                      <span>{artifact.stepLabel}</span>
                      <strong>{artifact.label}</strong>
                    </a>
                  ))}
                </div>
              </section>
            )}

            {activeProjectTab === 'testplan' && (
              <section className="card panel slim-panel">
                <div className="section-header-row">
                  <h3>Test planning workspace</h3>
                  <div className="button-row">
                    <button className="primary-button" disabled={busy || !stepEligibility('testplan').ok} title={stepEligibility('testplan').reason} onClick={() => void executeStep('testplan', 'testplan')} type="button">{startingStep === 'testplan' && <Spinner />}Run test plan</button>
                  </div>
                </div>
                <div className="artifact-group">
                  {testArtifacts.filter((artifact) => artifact.stepLabel === 'Test Plan').length === 0 && <p className="empty-state">No test plan artifact yet.</p>}
                  {testArtifacts.filter((artifact) => artifact.stepLabel === 'Test Plan').map((artifact) => (
                    <a key={artifact.relativePath} className="artifact-link" href={artifact.href} target="_blank" rel="noreferrer">
                      <span>{artifact.stepLabel}</span>
                      <strong>{artifact.label}</strong>
                    </a>
                  ))}
                </div>
              </section>
            )}

            {activeProjectTab === 'implementation' && (
              <div className="modal-grid triple-grid">
                <section className="card panel slim-panel" style={{ gridColumn: '1 / -1' }}>
                  <div className="section-header-row">
                    <div>
                      <h3>Task dependency graph</h3>
                      <p className="panel-subtitle">Derived from tasks.md — [P] tasks are dashed, phases flow left → right, colored by status (green=done, yellow=in progress, red=blocked, gray=todo).</p>
                    </div>
                    <div className="entry-links">
                      <span className="mini-badge idle">{taskGraph.nodes.length} nodes</span>
                      <span className="mini-badge idle">{taskGraph.edges.length} edges</span>
                    </div>
                  </div>
                  <TaskDependencyGraph graph={taskGraph} />
                </section>
                <section className="card panel slim-panel">
                  <div className="section-header-row">
                    <div>
                      <h3>Task tracker</h3>
                      <p className="panel-subtitle">Read-only view of tasks.md, grouped by story/phase.</p>
                    </div>
                    <div className="button-row">
                      <button className="secondary-button" disabled={busy || !stepEligibility('tasks').ok} title={stepEligibility('tasks').reason} onClick={() => void executeStep('tasks', 'implementation')} type="button">{startingStep === 'tasks' && <Spinner />}Run tasks</button>
                      <button className="secondary-button" disabled={busy || !stepEligibility('parallelize').ok} title={stepEligibility('parallelize').reason} onClick={() => void executeStep('parallelize', 'implementation')} type="button">{startingStep === 'parallelize' && <Spinner />}Run parallelize</button>
                    </div>
                  </div>
                  <div className="tracker-list">
                    {groupedTasks.length === 0 && (isLoading('tasks') ? <SkeletonRows count={4} label="Loading tasks…" /> : <p className="empty-state">No tasks parsed from tasks.md yet.</p>)}
                    {groupedTasks.map((group) => (
                      <section key={group.group} className="tracker-group">
                        <div className="tracker-group-header">
                          <strong>{group.group}</strong>
                          <span>{group.items.length} tasks</span>
                        </div>
                        {group.items.map((task) => (
                          <article key={task.id} className="tracker-item">
                            <div className="tracker-item-top">
                              <label className="tracker-checkbox" title="Status is read from tasks.md ([X] vs [ ]). Edit tasks.md to change.">
                                <input checked={task.checked} readOnly type="checkbox" />
                                <strong>{task.id}</strong>
                              </label>
                              <div className="entry-links">
                                <span className={`mini-badge ${task.status === 'done' ? 'completed' : task.status === 'in_progress' ? 'running' : task.status === 'blocked' ? 'error' : 'idle'}`}>{task.status}</span>
                                {task.parallel && <span className="mini-badge completed">parallel</span>}
                                {task.story && <span className="mini-badge idle">{task.story}</span>}
                              </div>
                            </div>
                            <p>{task.description}</p>
                            <small>{task.raw}</small>
                            {task.lastRunReport && <a className="artifact-link inline-link compact-link" href={`/api/projects/${selectedProjectNamespace}/artifact?path=${encodeURIComponent(task.lastRunReport)}`} target="_blank" rel="noreferrer"><strong>Last run report</strong></a>}
                            <div className="button-row">
                              {/* Status is derived from tasks.md ([X] vs [ ]). Manual mark buttons removed
                                  when persistence was retired in the legacy cleanup — edit tasks.md to change state. */}
                              {task.status === 'done' ? (
                                <span className="mini-badge completed" title="Task marked complete in tasks.md">done — no action needed</span>
                              ) : task.status === 'blocked' ? (
                                <span className="mini-badge error" title="Task marked blocked in tasks.md">blocked</span>
                              ) : (
                                <>
                                  <button
                                    className="primary-button"
                                    disabled={busy || runInFlight || !hasArtifact('Test Plan')}
                                    title={
                                      !hasArtifact('Test Plan') ? 'Cannot run tasks before a test plan exists. Run testplan first.'
                                      : runInFlight ? `A run is currently ${currentRun?.status}. Wait or resolve it first.`
                                      : undefined
                                    }
                                    onClick={() => void runSpecificTask(task.id)}
                                    type="button"
                                  >Run task</button>
                                  {task.parallel && (
                                    <button
                                      className="secondary-button"
                                      disabled={busy || runInFlight || !hasArtifact('Test Plan')}
                                      title={
                                        !hasArtifact('Test Plan') ? 'Cannot run workstreams before a test plan exists.'
                                        : runInFlight ? `A run is currently ${currentRun?.status}. Wait or resolve it first.`
                                        : undefined
                                      }
                                      onClick={() => void runSpecificWorkstream(task.id)}
                                      type="button"
                                    >Run workstream</button>
                                  )}
                                </>
                              )}
                            </div>
                          </article>
                        ))}
                      </section>
                    ))}
                  </div>
                </section>
                <section className="card panel slim-panel">
                  <div className="section-header-row">
                    <h3>Implementation workstreams</h3>
                    <div className="button-row">
                      <button className="primary-button" disabled={busy || !stepEligibility('implement').ok} title={stepEligibility('implement').reason} onClick={() => void executeStep('implement', 'implementation')} type="button">{startingStep === 'implement' && <Spinner />}Run implementation</button>
                      <button className="secondary-button" disabled={busy || !stepEligibility('orchestrate').ok} title={stepEligibility('orchestrate').reason} onClick={() => void executeStep('orchestrate', 'implementation')} type="button">{startingStep === 'orchestrate' && <Spinner />}Run orchestrate</button>
                    </div>
                  </div>
                  <div className="artifact-group">
                    {testArtifacts.filter((artifact) => ['Parallelize', 'Orchestrate'].includes(artifact.stepLabel)).length === 0 && <p className="empty-state">No implementation workstream artifacts yet.</p>}
                    {testArtifacts.filter((artifact) => ['Parallelize', 'Orchestrate'].includes(artifact.stepLabel)).map((artifact) => (
                      <a key={artifact.relativePath} className="artifact-link" href={artifact.href} target="_blank" rel="noreferrer">
                        <span>{artifact.stepLabel}</span>
                        <strong>{artifact.label}</strong>
                      </a>
                    ))}
                  </div>
                  <div className="button-row">
                    <button className="primary-button" disabled={qaBusy} onClick={() => void runParallelSubAgents()} type="button">Run implementation agents</button>
                    <button className="secondary-button" disabled={qaBusy || !selectedProjectNamespace} onClick={() => selectedProjectNamespace && void postJson(`/api/projects/${selectedProjectNamespace}/subagents/cancel`, {})} type="button">Cancel</button>
                    <button className="secondary-button" disabled={qaBusy || !selectedProjectNamespace} onClick={() => selectedProjectNamespace && void postJson(`/api/projects/${selectedProjectNamespace}/subagents/retry`, { maxAgents: 4 }).then(() => loadProjectQA(selectedProjectNamespace))} type="button">Retry</button>
                  </div>
                </section>
                <section className="card panel slim-panel">
                  <h3>Implementation progress</h3>
                  {qaOverview?.currentJob.status === 'error' && qaOverview.currentJob.error && (
                    <p className="error-text">Sub-agent job failed: {qaOverview.currentJob.error}</p>
                  )}
                  {(qaOverview?.currentJob.workstreams ?? []).length === 0 && (!qaOverview && isLoading('qa') ? <SkeletonRows count={2} label="Loading workstreams…" /> : <p className="empty-state">No active implementation workstreams.</p>)}
                  {(qaOverview?.currentJob.workstreams ?? []).map((item) => (
                    <details key={`${item.workstream}-${item.outputFile ?? ''}`} className="qa-artifact" open={item.status === 'running' || item.status === 'error'}>
                      <summary>{item.workstream} • {item.status}</summary>
                      <p className="panel-subtitle">runtime: {formatDuration(item.runtimeMs)} • tokens: {item.estimatedTokens ?? 0}</p>
                      {(item.branch || item.pullRequestUrl) && (
                        <p className="panel-subtitle">
                          {item.branch && <>branch <code>{item.branch}</code>{item.baseBranch ? <> → <code>{item.baseBranch}</code></> : null}</>}
                          {item.pullRequestUrl && <> • <a href={item.pullRequestUrl} target="_blank" rel="noreferrer">Pull request</a></>}
                        </p>
                      )}
                      <pre className="context-preview small-preview">{item.log ? <LogText text={item.log} /> : item.summary || 'Waiting for updates...'}</pre>
                    </details>
                  ))}
                  {currentRun && ['tasks', 'parallelize', 'implement', 'orchestrate'].includes(currentRun.stage ?? '') && (
                    <>
                      <h3>Latest implementation agent output</h3>
                      <pre className="context-preview small-preview"><LogText text={currentRun.log} /></pre>
                    </>
                  )}
                </section>
              </div>
            )}

            {activeProjectTab === 'qa' && (
              <div className="modal-grid">
                <section className="card panel slim-panel">
                  <div className="section-header-row">
                    <div className="context-stats">
                      <span className={`mini-badge ${qaOverview?.codeReviewStatus === 'approved' ? 'completed' : qaOverview?.codeReviewStatus === 'changes_requested' ? 'error' : 'idle'}`}>review: {qaOverview?.codeReviewStatus?.replace('_', ' ') ?? 'not run'}</span>
                      <span className={`mini-badge ${qaOverview?.verificationStatus === 'pass' ? 'completed' : qaOverview?.verificationStatus === 'fail' ? 'error' : qaOverview?.verificationStatus === 'partial' ? 'paused' : 'idle'}`}>verification: {qaOverview?.verificationStatus ?? 'missing'}</span>
                      <span className="mini-badge idle">reports: {qaOverview?.subagents.length ?? 0}</span>
                    </div>
                    <div className="button-row">
                      {/* Code review comes first, then verification; implement loops through both on its own. */}
                      <button className={selectedCardFresh?.recommendedAction?.step === 'review' ? 'primary-button' : 'secondary-button'} disabled={busy || !stepEligibility('review').ok} title={stepEligibility('review').reason ?? 'Code-review the implementation against spec/plan/tests and CI state; posts the review on the PR and requests changes or approves.'} onClick={() => void executeStep('review', 'qa')} type="button">{startingStep === 'review' && <Spinner />}Run review</button>
                      <button className={selectedCardFresh?.recommendedAction?.step === 'review' ? 'secondary-button' : 'primary-button'} disabled={busy || !stepEligibility('verify').ok} title={stepEligibility('verify').reason} onClick={() => void executeStep('verify', 'qa')} type="button">{startingStep === 'verify' && <Spinner />}Run verify</button>
                      {selectedCardFresh && !selectedCardFresh.accepted && ['partial', 'fail'].includes(selectedCardFresh.verificationStatus) && (
                        <button
                          className={selectedCardFresh.recommendedAction?.step === 'accept' ? 'primary-button' : 'secondary-button'}
                          disabled={busy}
                          title={`Record that you accept this intent with ${selectedCardFresh.verificationStatus} verification; once the code review approves it, it moves on to releasing`}
                          onClick={() => void acceptFeature(selectedCardFresh)}
                          type="button"
                        >Accept and finish</button>
                      )}
                      <button className="secondary-button" disabled={qaBusy || !selectedProjectNamespace} onClick={() => selectedProjectNamespace && void loadProjectQA(selectedProjectNamespace)} type="button">Refresh QA</button>
                    </div>
                  </div>
                  <h3>Review and verification</h3>
                  <p className="panel-subtitle">
                    {qaOverview?.codeReviewStatus === 'changes_requested' ? 'The code review requested changes. Run implement: it works through the findings, then reviews and verifies again. '
                      : !qaOverview?.codeReviewStatus ? 'The code has not been reviewed yet; review comes before release. '
                      : ''}
                    {selectedCardFresh?.accepted
                      ? `Accepted by ${selectedCardFresh.accepted.acceptedBy} at ${selectedCardFresh.accepted.verificationStatus} verification${selectedCardFresh.accepted.note ? `: ${selectedCardFresh.accepted.note}` : '.'}${qaOverview?.codeReviewStatus === 'approved' ? ' Reviewed and accepted: ready to deliver.' : ''}`
                      : qaOverview?.verificationStatus === 'pass' ? `Verification passed.${qaOverview?.codeReviewStatus === 'approved' ? ' Reviewed and verified: ready to deliver.' : ''}`
                      : qaOverview?.verificationStatus === 'partial' ? 'Verification is partial. Add the missing evidence, or accept it as it stands and finish.'
                      : qaOverview?.verificationStatus === 'fail' ? 'Verification failed and requires fixes.'
                      : 'Verification has not been completed yet.'}
                  </p>
                  <h3>Job history</h3>
                  {(qaOverview?.jobHistory ?? []).length === 0 && (!qaOverview && isLoading('qa') ? <SkeletonRows count={2} label="Loading job history…" /> : <p className="empty-state">No sub-agent job history yet.</p>)}
                  {(qaOverview?.jobHistory ?? []).map((job, index) => (
                    <details key={`${job.startedAt ?? 'job'}-${index}`} className="qa-artifact">
                      <summary>{job.startedAt ? formatTimestamp(job.startedAt) : 'Job'} • {job.status}</summary>
                      <pre className="context-preview small-preview">{JSON.stringify(job, null, 2)}</pre>
                    </details>
                  ))}
                </section>
                <section className="card panel slim-panel">
                  <h3>Specs & planning artifacts</h3>
                  {(qaOverview?.artifacts ?? []).map((artifact) => (
                    <details key={artifact.path} className="qa-artifact">
                      <summary>{artifact.label} {artifact.exists ? '' : '(missing)'}</summary>
                      <a className="artifact-link inline-link" href={`/api/projects/${selectedProjectNamespace}/artifact?path=${encodeURIComponent(artifact.path)}`} target="_blank" rel="noreferrer">Open artifact</a>
                      <pre className="context-preview small-preview">{artifact.content || 'No content available.'}</pre>
                    </details>
                  ))}
                  <h3>Completed sub-agent reports</h3>
                  {(qaOverview?.subagents ?? []).map((agent) => (
                    <details key={agent.outputFile} className="qa-artifact">
                      <summary>{agent.workstream}</summary>
                      <p className="panel-subtitle">runtime: {formatDuration(agent.runtimeMs)} • tokens: {agent.estimatedTokens}</p>
                      <a className="artifact-link inline-link" href={`/api/projects/${selectedProjectNamespace}/artifact?path=${encodeURIComponent(agent.outputFile)}`} target="_blank" rel="noreferrer">Open report</a>
                      <pre className="context-preview small-preview">{agent.log ? <LogText text={agent.log} /> : agent.summary}</pre>
                    </details>
                  ))}
                </section>
              </div>
            )}

            {activeProjectTab === 'releasing' && (
              <section className="card panel slim-panel">
                <div className="section-header-row">
                  <div className="context-stats">
                    <span className={`mini-badge ${qaOverview?.deliveryStatus === 'merged' ? 'completed' : qaOverview?.deliveryStatus === 'blocked' ? 'error' : qaOverview?.deliveryStatus === 'partial' ? 'paused' : 'idle'}`}>
                      delivery: {qaOverview?.deliveryStatus ?? 'not run'}
                    </span>
                  </div>
                  <div className="button-row">
                    <button className={selectedCardFresh.recommendedAction?.step === 'deliver' ? 'primary-button' : 'secondary-button'} disabled={busy || !stepEligibility('deliver').ok} title={stepEligibility('deliver').reason ?? 'Track PRs through review, merge (in stack order), deploy and UAT; pauses for approval before merging or deploying.'} onClick={() => void executeStep('deliver', 'releasing')} type="button">{startingStep === 'deliver' && <Spinner />}Run deliver</button>
                    <button className="secondary-button" disabled={qaBusy || !selectedProjectNamespace} onClick={() => selectedProjectNamespace && void loadProjectQA(selectedProjectNamespace)} type="button">Refresh</button>
                  </div>
                </div>
                <p className="panel-subtitle">
                  {qaOverview?.deliveryStatus === 'merged' ? 'Delivered and merged. The intent is done.'
                    : selectedCardFresh.status === 'releasing' ? `${selectedCardFresh.accepted ? `Reviewed, and accepted at ${selectedCardFresh.accepted.verificationStatus} verification by ${selectedCardFresh.accepted.acceptedBy}.` : 'Reviewed and verified.'} Deliver merges the pull requests in order, confirms the deployment and runs UAT, asking before anything irreversible.`
                    : 'Releasing starts once the code review approves the intent and verification passes (or you accept it). Both happen in the QA tab.'}
                </p>
                {(projectPullRequests ?? selectedCardFresh.pullRequests ?? []).length > 0 && (
                  <>
                    <h3>Open pull requests</h3>
                    <PullRequestLinks pullRequests={projectPullRequests ?? selectedCardFresh.pullRequests} />
                  </>
                )}
                <ProjectDeploymentSection namespace={selectedProjectNamespace} canManage={me?.activeTeam?.role === 'owner' || me?.activeTeam?.role === 'admin'} />
                <h3>Release artifacts</h3>
                {(qaOverview?.releaseArtifacts ?? []).length === 0 && (!qaOverview && isLoading('qa') ? <SkeletonRows count={3} label="Loading release documents…" /> : <p className="empty-state">No intent yet.</p>)}
                {(qaOverview?.releaseArtifacts ?? []).map((artifact) => (
                  <details key={artifact.path} className="qa-artifact" open={artifact.exists && artifact.label === 'Delivery report'}>
                    <summary>{artifact.label} {artifact.exists ? '' : '(not written yet)'}</summary>
                    {artifact.exists && <a className="artifact-link inline-link" href={`/api/projects/${selectedProjectNamespace}/artifact?path=${encodeURIComponent(artifact.path)}`} target="_blank" rel="noreferrer">Open artifact</a>}
                    <pre className="context-preview small-preview">{artifact.content || (artifact.label === 'Delivery status' ? 'Refreshed from GitHub before review and deliver run.' : 'Written by the deliver step.')}</pre>
                  </details>
                ))}
              </section>
            )}

            {activeProjectTab === 'context' && (
              <section className="card panel slim-panel">
                <h3>Knowledge base</h3>
                <p className="panel-subtitle">
                  Pick which connected integrations and repositories this project's agents may query. Narrow each source so searches stay relevant and cheap; leave a scope blank for "everything in that source".
                </p>
                {!knowledgeScope && <SkeletonRows count={3} label="Loading knowledge scope…" />}
                {knowledgeScope && knowledgeScope.connected.length === 0 && (
                  <p className="empty-state">No knowledge integrations are connected. Connect Jira, Linear, Confluence or GitHub under Integrations.</p>
                )}
                {knowledgeScope && knowledgeScope.connected.length > 0 && (
                  <div className="repo-list">
                    {knowledgeScope.connected.map((source) => {
                      const selected = !knowledgeScope.config.sources || knowledgeScope.config.sources.includes(source)
                      const toggle = () => setKnowledgeScope((c) => {
                        if (!c) return c
                        const current = c.config.sources ?? c.connected
                        const next = current.includes(source) ? current.filter((s) => s !== source) : [...current, source]
                        return { ...c, config: { ...c.config, sources: next } }
                      })
                      return (
                        <div key={source} className="repo-row">
                          <label className="toggle" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <input type="checkbox" checked={selected} onChange={toggle} />
                            <strong>{KNOWLEDGE_SOURCE_LABEL[source]}</strong>
                          </label>
                          {selected && source === 'jira' && (
                            <label className="field-hint">Jira project keys (comma-separated)
                              <input value={(knowledgeScope.config.jira?.projects ?? []).join(', ')} onChange={(event) => setScopeList('jira.projects', event.target.value)} placeholder="PROJ, PLAT" />
                            </label>
                          )}
                          {selected && source === 'linear' && (
                            <>
                              <label className="field-hint">Linear team keys (comma-separated)
                                <input value={(knowledgeScope.config.linear?.teams ?? []).join(', ')} onChange={(event) => setScopeList('linear.teams', event.target.value)} placeholder="ENG, DES" />
                              </label>
                              <label className="field-hint">Linear project names (comma-separated)
                                <input value={(knowledgeScope.config.linear?.projects ?? []).join(', ')} onChange={(event) => setScopeList('linear.projects', event.target.value)} placeholder="Checkout revamp" />
                              </label>
                            </>
                          )}
                          {selected && source === 'confluence' && (
                            <label className="field-hint">Confluence space keys (comma-separated)
                              <input value={(knowledgeScope.config.confluence?.spaces ?? []).join(', ')} onChange={(event) => setScopeList('confluence.spaces', event.target.value)} placeholder="DOCS, ARCH" />
                            </label>
                          )}
                          {selected && source === 'github' && (
                            <div className="field-hint">
                              Repositories in scope
                              <div className="repo-list" style={{ marginTop: 4 }}>
                                {knowledgeScope.registeredRepos.length === 0 && <span>No GitHub repos registered on this project; add owner/name below.</span>}
                                {knowledgeScope.registeredRepos.map((repo) => {
                                  const chosen = knowledgeScope.config.github?.repos?.length ? knowledgeScope.config.github.repos.includes(repo) : true
                                  return (
                                    <label key={repo} className="toggle" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                      <input type="checkbox" checked={chosen} onChange={() => {
                                        const current = knowledgeScope.config.github?.repos?.length ? knowledgeScope.config.github.repos : knowledgeScope.registeredRepos
                                        const next = current.includes(repo) ? current.filter((r) => r !== repo) : [...current, repo]
                                        setScopeList('github.repos', next.join(','))
                                      }} />
                                      {repo}
                                    </label>
                                  )
                                })}
                              </div>
                              <input style={{ marginTop: 4 }} value={(knowledgeScope.config.github?.repos ?? []).filter((r) => !knowledgeScope.registeredRepos.includes(r)).join(', ')} onChange={(event) => {
                                const extra = event.target.value.split(',').map((v) => v.trim()).filter(Boolean)
                                const kept = (knowledgeScope.config.github?.repos ?? knowledgeScope.registeredRepos).filter((r) => knowledgeScope.registeredRepos.includes(r))
                                setScopeList('github.repos', [...kept, ...extra].join(','))
                              }} placeholder="Extra repos: owner/name, owner/other" />
                            </div>
                          )}
                        </div>
                      )
                    })}
                    <div className="button-row">
                      <button className="primary-button" type="button" disabled={knowledgeScopeBusy} onClick={() => void saveProjectKnowledge()}>Save knowledge scope</button>
                      {knowledgeScope.effective && <span className="field-hint">Effective sources: {knowledgeScope.effective.sources.length ? knowledgeScope.effective.sources.map((s) => KNOWLEDGE_SOURCE_LABEL[s as KnowledgeHit['source']]).join(', ') : 'none'}</span>}
                    </div>
                    {knowledgeScopeNote && <p className="field-hint">{knowledgeScopeNote}</p>}
                  </div>
                )}
                <h3>Shared context bundle</h3>
                <div className="context-stats">
                  <span className="mini-badge idle">Org docs: {sharedContext ? Object.keys(sharedContext.org).length : 0}</span>
                  <span className="mini-badge idle">Artifacts: {sharedContext?.featureArtifacts.length ?? 0}</span>
                  <span className="mini-badge idle">Sources: {sharedContext?.sourceSnapshots.length ?? 0}</span>
                </div>
                <pre className="context-preview modal-preview">{sharedContext?.promptBundle || 'No shared context yet.'}</pre>
              </section>
            )}

            {activeProjectTab === 'memory' && (
              <section className="card panel slim-panel">
                {isLoading('memory') && !projectMemory && !autoMemorySummary && <LoadingBlock label="Loading project memory…" />}
                <textarea className="memory-editor" value={projectMemory} onChange={(event) => setProjectMemory(event.target.value)} placeholder="Capture durable product context, conventions, reviewer preferences, architecture decisions, and rollout rules here." />
                <div className="auto-memory-box">
                  <h3>Auto summary</h3>
                  <pre>{autoMemorySummary || 'AI will summarize completed reviews, runs, and artifact changes here.'}</pre>
                </div>
                <div className="button-row">
                  <button className="primary-button" disabled={memoryBusy} onClick={() => void saveProjectMemory()} type="button">Save memory</button>
                  <button className="secondary-button" disabled={memoryBusy || !selectedProjectNamespace} onClick={() => selectedProjectNamespace && void loadProjectMemory(selectedProjectNamespace)} type="button">Reload memory</button>
                  <button
                    className="secondary-button"
                    disabled={memoryBusy || !selectedProjectNamespace}
                    title="Read every registered repository that has no brief yet and recompose the auto summary (repository map, per-repo briefs, inventories)."
                    onClick={() => selectedProjectNamespace && void postJson<{ learning: string[]; repos: number }>(`/api/projects/${selectedProjectNamespace}/memory/rebuild`, {})
                      .then((r) => setMemoryStatus(r.learning.length ? `Learning ${r.learning.join(', ')}… reload in a minute or two.` : `Recomposed memory from ${r.repos} repositor${r.repos === 1 ? 'y' : 'ies'}.`))
                      .catch((error) => setMemoryStatus(`Rebuild failed: ${toMessage(error)}`))}
                    type="button"
                  >Rebuild from code</button>
                </div>
                <p className="panel-subtitle">{memoryStatus}</p>
              </section>
            )}

            {activeProjectTab === 'assistant' && (
              <section className="card panel slim-panel">
                {/* Executive summary + live log now live in the always-visible bar above the tabs. */}
                {selectedCardFresh.automationState?.assistantPrompt && (
                  <div className="auto-memory-box compact-box prompt-box">
                    <h3>{selectedCardFresh.automationState.state === 'needs_approval' ? 'Approval needed' : selectedCardFresh.automationState.state === 'needs_clarification' ? 'Clarification needed' : 'Automation note'}</h3>
                    <pre>{selectedCardFresh.automationState.assistantPrompt}</pre>
                  </div>
                )}
                {canAnswer && (
                  <div className="clarify-box">
                    {selectedCardFresh.automationState?.state === 'needs_clarification' ? (
                      <div className="guided-form">
                        <label>
                          Board item link / ID
                          <input value={clarifyForm.boardItem} onChange={(event) => setClarifyForm((current) => ({ ...current, boardItem: event.target.value }))} placeholder="AIDLC-123 or board link" />
                        </label>
                        <label>
                          Implementation repository / path
                          <input value={clarifyForm.repoPath} onChange={(event) => setClarifyForm((current) => ({ ...current, repoPath: event.target.value }))} placeholder="repo URL or local path" />
                        </label>
                        <div className="input-grid wizard-inline-grid">
                          <label>
                            Language / runtime
                            <input value={clarifyForm.runtime} onChange={(event) => setClarifyForm((current) => ({ ...current, runtime: event.target.value }))} placeholder="TypeScript / Node" />
                          </label>
                          <label>
                            Storage
                            <input value={clarifyForm.storage} onChange={(event) => setClarifyForm((current) => ({ ...current, storage: event.target.value }))} placeholder="Postgres / Supabase" />
                          </label>
                          <label>
                            Notification channel
                            <input value={clarifyForm.notification} onChange={(event) => setClarifyForm((current) => ({ ...current, notification: event.target.value }))} placeholder="Email / Slack / SMS" />
                          </label>
                          <label>
                            Test framework
                            <input value={clarifyForm.testFramework} onChange={(event) => setClarifyForm((current) => ({ ...current, testFramework: event.target.value }))} placeholder="Vitest / Playwright" />
                          </label>
                        </div>
                        <label>
                          Extra notes
                          <textarea value={clarifyForm.extra} onChange={(event) => setClarifyForm((current) => ({ ...current, extra: event.target.value }))} placeholder="Anything else the agent should know" />
                        </label>
                        <div className="button-row">
                          <button className="primary-button" onClick={() => void submitGuidedClarification()} disabled={busy || !clarifyForm.boardItem.trim() || !clarifyForm.repoPath.trim()} type="button">Answer unblock template</button>
                        </div>
                      </div>
                    ) : (
                      <p className="panel-subtitle" style={{ margin: 0 }}>
                        This run is paused. Use the <strong>AI agent output</strong> bar above (or the buttons there) to approve, continue, or send clarification. This tab is only used for structured unblock templates.
                      </p>
                    )}
                  </div>
                )}
                <h3>Ask AI</h3>
                <div className="chat-toolbar">
                  <input value={chatSearch} onChange={(event) => setChatSearch(event.target.value)} placeholder="Search chat, stages, or artifacts" />
                  <select value={chatKindFilter} onChange={(event) => setChatKindFilter(event.target.value as typeof chatKindFilter)}>
                    <option value="all">All</option>
                    <option value="chat">Chat</option>
                    <option value="input">Input</option>
                    <option value="review">Review</option>
                    <option value="agent">Agent</option>
                  </select>
                </div>
                <div className="chat-log modal-chat-log grouped-chat-log">
                  {groupedChatEntries.length === 0 && (isLoading('assistant') ? <SkeletonRows count={3} label="Loading conversation…" /> : <p className="empty-state">Ask AI to explain artifacts, failures, or next steps.</p>)}
                  {groupedChatEntries.map((group) => (
                    <section key={group.key} className="chat-group">
                      <div className="chat-group-header">
                        <strong>{group.label}</strong>
                        <span>{group.entries.length} entries</span>
                      </div>
                      {group.entries.map((entry, index) => (
                        <div key={`${entry.role}-${index}-${entry.createdAt ?? index}`} className={`chat-entry ${entry.role}`}>
                          <strong>{entry.role === 'user' ? 'You' : 'AI'}</strong>
                          <small>{entry.kind ?? 'chat'}{entry.createdAt ? ` • ${formatTimestamp(entry.createdAt)}` : ''}</small>
                          {entry.role === 'user'
                            ? <p>{entry.content}</p>
                            : <div className="markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(entry.content) }} />}
                          {((entry.relatedStages?.length ?? 0) > 0 || (entry.relatedArtifacts?.length ?? 0) > 0) && (
                            <div className="entry-links">
                              {(entry.relatedStages ?? []).map((stage) => (
                                <button
                                  key={stage}
                                  className="mini-badge idle stage-link"
                                  onClick={() => setActiveProjectTab(mapStageToTab(stage))}
                                  type="button"
                                >
                                  stage: {stage}
                                </button>
                              ))}
                              {(entry.relatedArtifacts ?? []).map((artifact) => (
                                <a key={`${artifact.path}-${artifact.label}`} className="artifact-link inline-link compact-link" href={`/api/projects/${selectedProjectNamespace}/artifact?path=${encodeURIComponent(artifact.path)}`} target="_blank" rel="noreferrer">
                                  <strong>{artifact.label}</strong>
                                  {artifact.excerpt && <span>{artifact.excerpt}</span>}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </section>
                  ))}
                </div>
                <textarea
                  value={chatInput}
                  onChange={(event) => setChatInput(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && chatInput.trim() && !busy) { event.preventDefault(); void sendChat() } }}
                  placeholder="Ask about this project, its runs and logs, or tell the assistant what to do (it can run steps, answer gates, add repos)."
                />
                <div className="button-row" style={{ alignItems: 'center' }}>
                  <button className="primary-button" disabled={busy || !chatInput.trim()} onClick={() => void sendChat()} type="button">{busy ? 'Thinking…' : 'Send'}</button>
                  <span className="field-hint" style={{ margin: 0 }}>⌘/Ctrl + Enter to send</span>
                </div>
              </section>
            )}

            {activeProjectTab === 'promotions' && (
              <section className="card panel slim-panel">
                <label>
                  Lesson title
                  <input value={promotionTitle} onChange={(event) => setPromotionTitle(event.target.value)} placeholder="Explicit approval states" />
                </label>
                <label>
                  Lesson content
                  <textarea value={promotionContent} onChange={(event) => setPromotionContent(event.target.value)} placeholder="Describe the reusable principle or guideline." />
                </label>
                <div className="button-row">
                  <button className="primary-button" disabled={promotionBusy || !selectedProjectNamespace} onClick={() => void createPromotion()} type="button">Submit proposal</button>
                </div>
                <div className="promotion-list">
                  {filteredPromotions.length === 0 && (isLoading('promotions') ? <SkeletonRows count={2} label="Loading lessons…" /> : <p className="empty-state">No proposals for this project.</p>)}
                  {filteredPromotions.map((proposal) => (
                    <article key={proposal.id} className="promotion-item">
                      <div className="review-card-header">
                        <strong>{proposal.title}</strong>
                        <span className={`mini-badge ${proposal.status === 'pending' ? 'paused' : proposal.status === 'approved' ? 'completed' : 'error'}`}>{proposal.status}</span>
                      </div>
                      <p>{proposal.content}</p>
                      <small>{formatTimestamp(proposal.createdAt)}</small>
                      {proposal.status === 'pending' && (
                        <div className="button-row">
                          <button className="primary-button" disabled={promotionBusy} onClick={() => void decidePromotion(proposal.id, 'approved')} type="button">Approve</button>
                          <button className="secondary-button" disabled={promotionBusy} onClick={() => void decidePromotion(proposal.id, 'rejected')} type="button">Reject</button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )}
            </div>
            {/* Always-visible AI agent output — persists across every tab.
                Only surface currentRun if it belongs to the currently-open
                project — protects the log from cross-project leaks caused by
                stale SSE subscriptions or overlapping loads. */}
            <AiAgentOutputBar
              currentRun={
                currentRun && (!currentRun.projectNamespace || currentRun.projectNamespace === selectedProjectNamespace)
                  ? currentRun
                  : null
              }
              runInFlight={runInFlight}
              parallelJob={qaOverview?.currentJob}
              nextStep={(() => {
                // Derive the next actionable step from artifact state (highest-milestone rule).
                if (!selectedCardFresh || selectedCardFresh.settingUp) return undefined
                if (selectedCardFresh.recommendedAction?.step === 'setup') {
                  return { step: 'setup', label: 'Set the project up again.', reason: selectedCardFresh.recommendedAction.reason }
                }
                if (!hasArtifact('Initialized')) return { step: 'init', label: 'Initialize the project scaffolding.', reason: 'No .specify/ or AGENTS.md yet.' }
                if (!hasArtifact('Specified')) return { step: 'specify', label: 'Write the intent’s specification.', reason: 'No spec.md found.' }
                if (!hasArtifact('Planned')) return { step: 'plan', label: 'Design the implementation plan.', reason: 'Spec exists but no plan.md.' }
                if (!hasArtifact('Tasked')) return { step: 'tasks', label: 'Break the plan into implementable tasks.', reason: 'Plan exists but no tasks.md.' }
                if (!hasArtifact('Test Plan')) return { step: 'testplan', label: 'Draft the test plan.', reason: 'Tasks exist but no test-plan.md.' }
                if (!hasArtifact('Parallelize')) return { step: 'parallelize', label: 'Group tasks into parallel workstreams.', reason: 'No parallel-workstreams.md yet.' }
                // Past planning, the server's recommendation decides: implement (which
                // loops through review and QA), review, verify, accept or deliver.
                const rec = selectedCardFresh.recommendedAction
                if (!rec) return undefined // a run is in flight; the bar shows it
                // Delivered: the next step is a new feature (specify asks what it is), never implement again.
                if (rec.step === 'specify' && selectedCardFresh.status === 'done') {
                  return { step: 'specify', label: 'Start a new intent.', reason: `${rec.reason} Describe the next intent; it gets its own spec, plan, tasks and pull requests.` }
                }
                return { step: rec.step, label: `${rec.label}.`, reason: rec.reason, checklist: rec.checklist }
              })()}
              onRunNext={(step) => void executeStep(step, mapStageToTab(step))}
              onAccept={(note) => void acceptFeature(selectedCardFresh!, note)}
              onRequestChanges={(notes) => void requestChanges(selectedCardFresh!, notes)}
              canAnswer={canAnswer}
              onSendAnswer={(a) => void sendAnswer(a)}
              onRerun={(fromStage) => void rerunRun(fromStage)}
              onPause={() => void controlRun('pause')}
              onResume={() => void controlRun('resume')}
              onCancel={() => void controlRun('cancel')}
              onSendFeedback={sendFeedback}
              projectPaused={Boolean(projectDetail?.pausedAt)}
              busy={busy || accepting}
            />
          </div>
        </section>
      )}

      {isIntegrationsModalOpen && (
        <div className="modal-overlay" onClick={() => { setIsIntegrationsModalOpen(false); void loadAppIntegrations() }}>
          <div className="modal-shell modal-sticky" style={{ maxWidth: 900, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2 style={{ margin: 0 }}>Integrations</h2>
                <p className="panel-subtitle" style={{ marginTop: 4 }}>What is connected for the whole organization.</p>
              </div>
              <button type="button" className="ghost-button" onClick={() => { setIsIntegrationsModalOpen(false); void loadAppIntegrations() }}>Close</button>
            </div>
            <div className="modal-body">
              <IntegrationsPanel readOnly />
            </div>
          </div>
        </div>
      )}

      {!inspectedRun && isLoading('run-log') && (
        <div className="modal-overlay">
          <div className="modal-shell" style={{ maxWidth: 900, width: '90vw' }}>
            <LoadingBlock label="Loading the run's log…" />
          </div>
        </div>
      )}
      {inspectedRun && (
        <div className="modal-overlay" onClick={() => setInspectedRun(null)}>
          <div className="modal-shell" style={{ maxWidth: 900, width: '90vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2 style={{ margin: 0 }}>Run {inspectedRun.runId.slice(0, 8)} — {inspectedRun.pipeline ?? '(no pipeline)'}</h2>
                <div className="entry-links" style={{ marginTop: 6 }}>
                  <span className={`mini-badge ${inspectedRun.status === 'completed' ? 'completed' : inspectedRun.status === 'paused' ? 'paused' : inspectedRun.status === 'error' ? 'error' : 'running'}`}>{inspectedRun.status}</span>
                  {inspectedRun.stage && <span className="mini-badge idle">stage: {inspectedRun.stage}</span>}
                  {inspectedRun.pauseKind && <span className="mini-badge paused">{inspectedRun.pauseKind}</span>}
                  <span className="mini-badge idle">{new Date(inspectedRun.createdAt).toLocaleString()}</span>
                </div>
              </div>
              <button type="button" className="ghost-button" onClick={() => setInspectedRun(null)}>Close</button>
            </div>
            {inspectedRun.feature && (
              <p className="panel-subtitle" style={{ marginTop: 8 }}>
                <strong>Intent:</strong> {inspectedRun.feature}
              </p>
            )}
            {inspectedRun.executiveSummary && (
              <div className="auto-memory-box compact-box" style={{ marginTop: 8 }}>
                <strong>Executive summary</strong>
                <pre style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{inspectedRun.executiveSummary}</pre>
              </div>
            )}
            {inspectedRun.error && (
              <div className="notice notice-error" style={{ marginTop: 8 }}>
                <div className="notice-title"><strong>Error</strong></div>
                <RunErrorDetail error={inspectedRun.error} />
              </div>
            )}
            <h3 style={{ marginTop: 12 }}>Log ({(inspectedRun.log ?? '').length.toLocaleString()} chars)</h3>
            <pre
              style={{ maxHeight: '55vh', overflow: 'auto', fontSize: 12, background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 6, whiteSpace: 'pre-wrap' }}
            >{inspectedRun.log ? <LogText text={inspectedRun.log} /> : '(no log recorded)'}</pre>
            <div className="button-row" style={{ marginTop: 8 }}>
              <button type="button" className="ghost-button" onClick={() => setInspectedRun(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {viewingIntent && selectedProjectNamespace && (
        <IntentViewer projectNamespace={selectedProjectNamespace} intentId={viewingIntent} focusHandoff={viewingHandoff} onClose={() => { setViewingIntent(null); setViewingHandoff(null) }} />
      )}

      {stageInputPrompt && (
        <StageInputPromptModal
          title={stageInputPrompt.title}
          label={stageInputPrompt.label}
          placeholder={stageInputPrompt.placeholder}
          withScope={stageInputPrompt.withScope}
          onSubmit={(v, scope) => { stageInputPrompt.resolve(v, scope); setStageInputPrompt(null) }}
          onCancel={() => { stageInputPrompt.resolve(null); setStageInputPrompt(null) }}
        />
      )}

      {isWizardOpen && (
        <div className="modal-overlay" onClick={() => setIsWizardOpen(false)}>
          <div className="modal-shell wizard-shell modal-sticky" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="New project">
            <div className="modal-header">
              <div className="modal-title">
                <h2>New project</h2>
                <p className="panel-subtitle">
                  {wizard.step === 1 && 'Name your project and describe what it does.'}
                  {wizard.step === 2 && 'Repositories are optional. Specs and memory live in a governing workspace; the plan names the code repositories from your GitHub catalog and they are cloned on demand. If nothing matches, discovery proposes a new repository to create.'}
                  {wizard.step === 3 && 'Review, then optionally kick off the first AIDLC run.'}
                </p>
              </div>
              {!onboarding && <button className="ghost-button icon-button" onClick={() => setIsWizardOpen(false)} type="button" aria-label="Close" title="Close (Esc)">×</button>}
            </div>
            <ol className="stepper" aria-label="Steps">
              {([[1, 'Basics'], [2, 'Repositories'], [3, 'First intent']] as Array<[1 | 2 | 3, string]>).map(([s, label]) => (
                <li key={s} className={wizard.step === s ? 'active' : wizard.step > s ? 'done' : ''}>
                  <button type="button" onClick={() => goToStep(s)} disabled={busy || !!onboarding}>
                    <span className="stepper-index">{wizard.step > s ? '✓' : s}</span>
                    <span>{label}</span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="modal-body">

            {wizard.step === 1 && (
              <>
                <label>
                  Project name
                  <input value={wizard.name} onChange={(event) => setWizard((c) => ({ ...c, name: event.target.value }))} placeholder="ContractFlow" />
                </label>
                <label>
                  Description
                  <textarea value={wizard.description} onChange={(event) => setWizard((c) => ({ ...c, description: event.target.value }))} placeholder="What the product is, who it serves, and what constraints AI should respect." />
                </label>
                <div className="card" style={{ padding: 12, marginTop: 8 }}>
                  <strong>Import from Jira / Linear</strong>
                  <p className="panel-subtitle" style={{ margin: '4px 0 8px' }}>
                    Start from an existing ticket, epic or doc. It fills in the name, description and first intent, and is attached to the project so agents can cite it.
                    {knowledgeSources.length === 0 && ' Connect Jira, Linear, Confluence or GitHub under Integrations to enable this.'}
                  </p>
                  <div className="button-row" style={{ alignItems: 'stretch' }}>
                    <select value={importSearch.source} onChange={(event) => setImportSearch((c) => ({ ...c, source: event.target.value as KnowledgeHit['source'], results: [] }))} disabled={knowledgeSources.length === 0}>
                      {(['linear', 'jira', 'confluence', 'github'] as const).map((source) => (
                        <option key={source} value={source} disabled={!knowledgeSources.includes(source)}>
                          {KNOWLEDGE_SOURCE_LABEL[source]}{knowledgeSources.includes(source) ? '' : ' (not connected)'}
                        </option>
                      ))}
                    </select>
                    <input
                      style={{ flex: 1 }}
                      value={importSearch.query}
                      onChange={(event) => setImportSearch((c) => ({ ...c, query: event.target.value }))}
                      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void runImportSearch() } }}
                      placeholder={importSearch.source === 'jira' ? 'PROJ-123 or search text (JQL works too)' : importSearch.source === 'linear' ? 'ENG-123 or search text' : importSearch.source === 'confluence' ? 'Page title or CQL' : 'Issue/PR search'}
                      disabled={knowledgeSources.length === 0}
                    />
                    <button className="secondary-button" type="button" disabled={importSearch.loading || !importSearch.query.trim() || knowledgeSources.length === 0} onClick={() => void runImportSearch()}>
                      {importSearch.loading ? 'Searching…' : 'Search'}
                    </button>
                  </div>
                  {importSearch.note && <p className="field-hint">{importSearch.note}</p>}
                  {importSearch.results.length > 0 && (
                    <div className="repo-list" style={{ marginTop: 8 }}>
                      {importSearch.results.map((hit) => (
                        <div key={`${hit.source}-${hit.id}`} className="repo-row">
                          <div className="repo-row-main">
                            <strong>{hit.id}</strong>
                            <span>{hit.title}</span>
                            {hit.status && <span className="mini-badge idle">{hit.status}</span>}
                            <button className="ghost-button" type="button" style={{ marginLeft: 'auto' }} disabled={importSearch.loading} onClick={() => void useImportedItem(hit)}>Use</button>
                          </div>
                          {hit.snippet && <span className="repo-row-source">{hit.snippet}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                  {importedItems.length > 0 && (
                    <p className="field-hint">Attached: {importedItems.map((item) => `${KNOWLEDGE_SOURCE_LABEL[item.source]} ${item.id}`).join(', ')}</p>
                  )}
                </div>
              </>
            )}

            {wizard.step === 2 && (
              <>
                <div className="card" style={{ padding: 12, marginBottom: 10 }}>
                  <strong>How repositories work here</strong>
                  <p className="panel-subtitle" style={{ margin: '4px 0 0' }}>
                    Every project gets a <em>governing workspace</em> (a local git repo) that owns the Spec Kit workspace, specs, plans, tasks, reports and memory.
                    Code repositories are optional now: {githubConnected
                      ? 'GitHub is connected, so all repositories you can see are indexed with their use cases; onboarding suggests the relevant ones and the plan names the ones each intent touches — they are cloned, learned and set up automatically.'
                      : 'connect GitHub under Integrations to have your repositories indexed and suggested automatically, or add them here by owner/name or local path.'}
                  </p>
                </div>
                {wizard.repos.map((repo, idx) => (
                  <div key={repo.id} className="card" style={{ padding: 12, marginBottom: 8 }}>
                    <div className="input-grid wizard-inline-grid">
                      <label>
                        Label
                        <input value={repo.label} onChange={(event) => setWizard((c) => ({ ...c, repos: c.repos.map((r, i) => i === idx ? { ...r, label: event.target.value } : r) }))} placeholder="api" />
                      </label>
                      <label>
                        Kind
                        <select value={repo.kind} onChange={(event) => setWizard((c) => ({ ...c, repos: c.repos.map((r, i) => i === idx ? { ...r, kind: event.target.value as 'local' | 'github' } : r) }))}>
                          <option value="local">Local path</option>
                          <option value="github">GitHub (owner/name)</option>
                        </select>
                      </label>
                    </div>
                    {repo.kind === 'local' ? (
                      <label>
                        Local path
                        <input value={repo.localPath} onChange={(event) => setWizard((c) => ({ ...c, repos: c.repos.map((r, i) => i === idx ? { ...r, localPath: event.target.value } : r) }))} placeholder="/absolute/path/to/repo" />
                      </label>
                    ) : (
                      <label>
                        GitHub repo
                        <input
                          list="github-repo-options"
                          value={repo.githubRepo}
                          onFocus={() => void loadGitHubRepos()}
                          onChange={(event) => {
                            const value = event.target.value
                            setWizard((c) => ({
                              ...c,
                              repos: c.repos.map((r, i) => i === idx
                                ? { ...r, githubRepo: value, label: r.label || value.split('/')[1] || '' }
                                : r),
                            }))
                          }}
                          placeholder={githubConnected ? 'Start typing to search your GitHub repos…' : 'acme/api-server'}
                          autoComplete="off"
                        />
                        <datalist id="github-repo-options">
                          {(githubRepos ?? []).map((option) => (
                            <option key={option.fullName} value={option.fullName}>
                              {option.private ? '🔒 ' : ''}{option.description ? option.description.slice(0, 80) : option.fullName}
                            </option>
                          ))}
                        </datalist>
                        <span className="field-hint">
                          {githubReposNote || (githubConnected ? 'Pick a repository; it will be cloned locally when the project is created.' : 'Connect GitHub under Integrations to pick from your repositories, or type owner/name.')}
                        </span>
                      </label>
                    )}
                    <div className="button-row" style={{ marginTop: 8 }}>
                      <label className="toggle">
                        <input type="radio" name="primary-repo" checked={repo.isPrimary} onChange={() => setWizard((c) => ({ ...c, repos: c.repos.map((r, i) => ({ ...r, isPrimary: i === idx })) }))} />
                        Primary (runs target this by default)
                      </label>
                      {wizard.repos.length > 1 && (
                        <button className="ghost-button" type="button" onClick={() => setWizard((c) => ({ ...c, repos: c.repos.filter((_, i) => i !== idx) }))}>Remove</button>
                      )}
                    </div>
                  </div>
                ))}
                <div className="button-row">
                  <button className="secondary-button" type="button" onClick={() => setWizard((c) => ({ ...c, repos: [...c.repos, newRepoDraft(false)] }))}>+ Add another repo</button>
                </div>
              </>
            )}


            {onboarding && (
              <div className="wizard-onboarding-panel" aria-live="polite">
                <div className="onboarding-heading">
                  <span className={`onboarding-orb ${onboarding.snapshot.status}`} />
                  <div>
                    <strong>
                      {onboarding.snapshot.status === 'running' && `Setting up “${onboarding.projectName}”`}
                      {onboarding.snapshot.status === 'ready' && `“${onboarding.projectName}” is ready`}
                      {onboarding.snapshot.status === 'error' && `“${onboarding.projectName}” needs attention`}
                      {onboarding.snapshot.status === 'idle' && `Preparing “${onboarding.projectName}”`}
                    </strong>
                    <p className="panel-subtitle">
                      {onboarding.snapshot.status === 'running' && 'Cloning, reading and remembering your codebase so the first run starts informed.'}
                      {onboarding.snapshot.status === 'ready' && 'Repositories are local and project memory is built.'}
                      {onboarding.snapshot.status === 'error' && (onboarding.snapshot.error ?? 'Something went wrong during onboarding.')}
                      {onboarding.snapshot.status === 'idle' && 'Starting…'}
                    </p>
                  </div>
                </div>
                <ol className="onboarding-steps">
                  {onboarding.snapshot.steps.map((step) => (
                    <li key={step.id} className={`onboarding-step ${step.status}`}>
                      <span className="onboarding-step-icon">
                        {step.status === 'done' && '✓'}
                        {step.status === 'error' && '!'}
                        {step.status === 'skipped' && '–'}
                        {step.status === 'active' && <span className="onboarding-spinner" />}
                        {step.status === 'pending' && ''}
                      </span>
                      <div className="onboarding-step-body">
                        <span className="onboarding-step-label">{step.label}</span>
                        <span className="onboarding-step-detail">
                          {step.status === 'active' && (step.hints[onboardingHintIndex % Math.max(1, step.hints.length)] ?? '')}
                          {step.status !== 'active' && (step.detail ?? (step.status === 'skipped' ? 'Skipped' : ''))}
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
                {onboardingReview && (
                  <div className="card" style={{ padding: 12, marginTop: 14 }}>
                    <strong>Suggested repositories &amp; work areas</strong>
                    <p className="panel-subtitle" style={{ margin: '4px 0 8px' }}>
                      Based on {onboardingReview.suggestions.basis === 'plan' ? 'the plan' : 'your description and GitHub catalog'}. Add the repositories the work needs now, or continue and let the plan add them later.
                    </p>
                    {onboardingReview.suggestions.newRepository && (
                      <NewRepoCard
                        compact
                        projectId={onboardingReview.projectId}
                        proposal={onboardingReview.suggestions.newRepository}
                        onAttached={(fullName) => { setOnboardingReview((c) => c ? { ...c, suggestions: { ...c.suggestions, newRepository: undefined, repositories: [...c.suggestions.repositories, { fullName, reason: 'Attached during discovery.', confidence: 'high', role: 'primary code', registered: true }] } } : c) }}
                      />
                    )}
                    {onboardingReview.suggestions.repositories.length > 0 && (
                      <div className="repo-list">
                        {onboardingReview.suggestions.repositories.map((r) => (
                          <div key={r.fullName} className="repo-row">
                            <div className="repo-row-main">
                              <code>{r.fullName}</code>
                              <span className="mini-badge idle">{r.confidence}</span>
                              {r.role && <span className="mini-badge idle">{r.role}</span>}
                              {r.registered
                                ? <span className="mini-badge success">on project</span>
                                : (
                                  <button className="secondary-button" type="button" style={{ marginLeft: 'auto' }} disabled={onboardingReview.adding.includes(r.fullName)} onClick={() => void addSuggestedRepo(onboardingReview.projectId, r.fullName)}>
                                    {onboardingReview.adding.includes(r.fullName) ? 'Adding…' : 'Add & clone'}
                                  </button>
                                )}
                            </div>
                            <span className="repo-row-source">{r.reason}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {onboardingReview.suggestions.workAreas.length > 0 && (
                      <>
                        <strong style={{ fontSize: 12 }}>Work areas</strong>
                        <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
                          {onboardingReview.suggestions.workAreas.map((w) => (
                            <li key={w.name} style={{ fontSize: 12, marginBottom: 4 }}>
                              <strong>{w.name}</strong> — {w.description}
                              {w.repositories.length > 0 && <span className="repo-row-source"> · {w.repositories.join(', ')}</span>}
                              {w.paths.length > 0 && <span className="repo-row-source"> · {w.paths.join(', ')}</span>}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    {onboardingReview.suggestions.notes && <p className="field-hint">{onboardingReview.suggestions.notes}</p>}
                    <div className="button-row">
                      <button className="primary-button" type="button" disabled={onboardingReview.adding.length > 0} onClick={() => onboardingReview.resolve()}>
                        Continue{wizard.firstFeature.trim() ? ' and start the first run' : ''}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {!onboarding && wizard.step === 3 && (
              <>
                <div className="card" style={{ padding: 12, marginBottom: 8 }}>
                  <strong>{wizard.name}</strong>
                  {wizard.description && <p style={{ margin: '4px 0' }}>{wizard.description}</p>}
                  <p style={{ margin: '4px 0', fontSize: 13 }}>
                    {(() => {
                      const filled = wizard.repos.filter((r) => r.label.trim() || r.localPath.trim() || r.githubRepo.trim()).length
                      return filled === 0
                        ? 'No code repositories yet — a governing workspace is created for specs and memory; onboarding will suggest repositories and the plan adds the ones each intent needs.'
                        : `${filled} code repo${filled === 1 ? '' : 's'} + a governing workspace for specs and memory`
                    })()}
                  </p>
                </div>
                <label>
                  First intent (optional — leave blank to just create the project)
                  <textarea value={wizard.firstFeature} onChange={(event) => setWizard((c) => ({ ...c, firstFeature: event.target.value }))} placeholder="Add an approval lane before documents can be sent for signature" />
                </label>
                <label>
                  Planning context (optional)
                  <textarea value={wizard.planContext} onChange={(event) => setWizard((c) => ({ ...c, planContext: event.target.value }))} placeholder="Extra implementation constraints or delivery expectations." />
                </label>
                <div className="input-grid wizard-inline-grid">
                  <label>
                    AI-DLC Scope
                    <select value={wizard.pipelineName} onChange={(event) => setWizard((c) => ({ ...c, pipelineName: event.target.value }))}>
                      <optgroup label="Adaptive lifecycles">
                        <option value="aidlc-classic">aidlc-classic — v1 default, no ideation</option>
                        <option value="aidlc-mvp">aidlc-mvp — skip operations, ship the core</option>
                        <option value="aidlc-feature">aidlc-feature — full lifecycle at practical depth</option>
                        <option value="aidlc-enterprise">aidlc-enterprise — full audit trail, strict change control</option>
                      </optgroup>
                      <optgroup label="Incremental">
                        <option value="aidlc-bugfix">aidlc-bugfix — fix a specific bug</option>
                        <option value="aidlc-refactor">aidlc-refactor — clean up existing code</option>
                        <option value="aidlc-security-patch">aidlc-security-patch — CVE / vulnerability response</option>
                      </optgroup>
                      <optgroup label="Focused">
                        <option value="aidlc-poc">aidlc-poc — prove feasibility fast</option>
                        <option value="aidlc-infra">aidlc-infra — infrastructure changes</option>
                        <option value="aidlc-workshop">aidlc-workshop — facilitated group session</option>
                        <option value="aidlc-express">aidlc-express — lightest run, no reviewers</option>
                      </optgroup>
                      <optgroup label="Demo / test">
                        <option value="aidlc-verify-loop">aidlc-verify-loop — demo loop-back branching</option>
                        <option value="test-minimal">test-minimal — 2-stage smoke test</option>
                      </optgroup>
                    </select>
                  </label>
                  <label>
                    Model
                    <input value={wizard.model} onChange={(event) => setWizard((c) => ({ ...c, model: event.target.value }))} placeholder={serverDefaultModel} title="Leave empty for automatic routing (Organization → Models)" />
                  </label>
                </div>
              </>
            )}

            <div className="button-row wizard-actions">
              {wizard.step > 1 && (
                <button className="ghost-button" disabled={busy} onClick={() => goToStep((wizard.step - 1) as 1 | 2 | 3)} type="button">Back</button>
              )}
              {wizard.step < 3 && (
                <button className="primary-button" disabled={busy} onClick={() => goToStep((wizard.step + 1) as 1 | 2 | 3)} type="button">Next</button>
              )}
              {wizard.step === 3 && !onboarding && (
                <>
                  <button className="secondary-button" disabled={busy} onClick={() => void submitWizard(false)} type="button">Create project only</button>
                  <button className="primary-button" disabled={busy || !wizard.firstFeature.trim()} onClick={() => void submitWizard(true)} type="button">Create + run AIDLC</button>
                </>
              )}
            </div>
            </div>
          </div>
        </div>
      )}
        </section>
      </div>
    </main>
  )
}

/**
 * Themed input modal for stage-required inputs (feature, constitution,
 * checklistDomain). Reuses the same modal-overlay/modal-shell classes as
 * every other modal in the app so it inherits the Linear-style theme,
 * blur overlay, and slide-up animation. Replaces the jarring window.prompt().
 * Submit on ⌘/Ctrl+Enter or the button; Esc or clicking the overlay cancels.
 */
function StageInputPromptModal({
  title, label, placeholder, withScope, onSubmit, onCancel,
}: {
  title: string
  label: string
  placeholder: string
  withScope?: boolean
  onSubmit: (value: string, scope?: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState('')
  const [scope, setScope] = useState(AUTO_SCOPE)
  const [customScope, setCustomScope] = useState('')
  const chosenScope = scope === 'custom' ? (normalizeScope(customScope) ?? AUTO_SCOPE) : scope
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Autofocus on open + Esc to cancel.
  useEffect(() => {
    textareaRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  function submit() {
    const trimmed = value.trim()
    if (!trimmed) return
    onSubmit(trimmed, withScope ? chosenScope : undefined)
  }

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal-shell" style={{ maxWidth: 560, width: '90vw' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 style={{ margin: 0 }}>{title}</h2>
            <p className="panel-subtitle" style={{ marginTop: 4 }}>{label}</p>
          </div>
          <button type="button" className="ghost-button" onClick={onCancel}>Cancel</button>
        </div>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          rows={4}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              submit()
            }
          }}
        />
        {withScope && (
          <div className="scope-picker" role="radiogroup" aria-label="Scope">
            <span className="scope-picker-label">Scope</span>
            {[{ id: AUTO_SCOPE, label: 'Auto' }, ...INTENT_SCOPES, { id: 'custom', label: 'Other…' }].map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={scope === option.id}
                className={`chip chip-button scope-option${scope === option.id ? ' selected' : ''}`}
                title={option.id === AUTO_SCOPE ? 'The agent decides from the description' : 'guidance' in option ? option.guidance : 'A scope of your own'}
                onClick={() => setScope(option.id)}
              >{option.label}</button>
            ))}
            {scope === 'custom' && (
              <input className="scope-custom" value={customScope} onChange={(e) => setCustomScope(e.target.value)} placeholder="e.g. security, performance" maxLength={30} autoFocus />
            )}
            <p className="panel-subtitle scope-hint">
              {scope === AUTO_SCOPE
                ? 'The agent picks the scope from your description and sizes the spec to it.'
                : scope === 'custom'
                  ? 'A scope of your own; the agent sizes the spec to that kind of work.'
                  : INTENT_SCOPES.find((o) => o.id === scope)?.guidance}
            </p>
          </div>
        )}
        <div className="button-row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
          <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary-button" disabled={!value.trim()} onClick={submit}>
            Continue
          </button>
        </div>
        <p className="panel-subtitle" style={{ marginTop: 8, fontSize: 11 }}>
          ⌘/Ctrl+Enter to submit · Esc to cancel
        </p>
      </div>
    </div>
  )
}

function findBoardCardByNamespace(board: BoardResponse, namespace: string): BoardCard | null {
  for (const column of board.columns) {
    const match = column.cards.find((card) => card.projectNamespace === namespace)
    if (match) return match
  }
  return null
}

/**
 * True once streamed output has stopped arriving for a moment.
 *
 * A run pauses server-side as soon as its stage returns, but the tail of that
 * stage's output is still on its way to the browser. Asking for approval then
 * covers text the reviewer has not seen, so the decision waits for the stream
 * to fall quiet. Anything that is not waiting for input counts as settled.
 */
function useStreamSettled(log: string | undefined, waiting: boolean, quietMs = 900): boolean {
  const [settled, setSettled] = useState(!waiting)
  useEffect(() => {
    if (!waiting) { setSettled(true); return }
    setSettled(false)
    const timer = window.setTimeout(() => setSettled(true), quietMs)
    return () => window.clearTimeout(timer)
  }, [log, waiting, quietMs])
  return settled
}

/** The acceptance note for checks only a person can run: one unticked box each. */
function acceptanceChecklistNote(checklist?: string[]): string {
  return checklist?.length ? `Accepted with these checks left for a person:\n${checklist.map((item) => `- [ ] ${item}`).join('\n')}` : ''
}

/**
 * "Accept and finish" as a decision: accept the intent as it stands (the note
 * is recorded with the acceptance), or request changes (the notes go to
 * implement, which then reviews and verifies again).
 */
function AcceptDecision({ busy, accepting, checklist, onAccept, onRequestChanges }: { busy?: boolean; accepting?: boolean; checklist?: string[]; onAccept: (note: string) => void; onRequestChanges: (notes: string) => void }) {
  // What only a person can check starts the note, so accepting records it as their to-do list.
  const [notes, setNotes] = useState(() => acceptanceChecklistNote(checklist))
  return (
    <div className="accept-decision">
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Notes: why it is good enough, or what still needs to change"
        // Tall enough to show the checklist it starts with, up to a point.
        rows={Math.min(10, Math.max(3, notes.split('\n').length + 1))}
        maxLength={4000}
        aria-label="Notes"
      />
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy} onClick={() => onAccept(notes.trim())} title="Accept the intent as it stands; your notes are recorded with the acceptance">{accepting ? <><Spinner /> Accepting…</> : 'Accept'}</button>
        <button type="button" className="secondary-button" disabled={busy || !notes.trim()} onClick={() => onRequestChanges(notes)} title={notes.trim() ? 'Run implement with these notes as the changes to make, then review and verify again' : 'Write the changes you want first'}>Request changes</button>
      </div>
    </div>
  )
}

/** Steps a person can run instead of the recommended one (the Skip menu). */
const SKIP_CHOICES: Array<{ step: string; label: string; detail: string }> = [
  { step: 'review', label: 'Run review', detail: 'Review the code as it is now; open tasks stay open.' },
  { step: 'verify', label: 'Run verify', detail: 'Test the feature as it is now and write a fresh verification report.' },
  { step: 'accept', label: 'Accept and finish', detail: 'Accept it as it stands and move on to delivery; what is left becomes your checklist.' },
  { step: 'implement', label: 'Run implement', detail: 'Go back to implement for another pass.' },
]

function AiAgentOutputBar({
  currentRun,
  parallelJob,
  nextStep,
  onRunNext,
  onAccept,
  onRequestChanges,
  runInFlight,
  canAnswer,
  onSendAnswer,
  onRerun,
  onPause,
  onResume,
  onCancel,
  onSendFeedback,
  projectPaused,
  busy,
}: {
  currentRun: RunSnapshot | null
  nextStep?: { step: string; label: string; reason?: string; checklist?: string[] }
  onRunNext?: (step: string) => void
  /** Implementation sub-agents running side by side (the parallel workstreams job). */
  parallelJob?: SubagentJobSnapshot | null
  /** Next step is "Accept and finish": accept with a note, or send notes back to implement. */
  onAccept?: (note: string) => void
  onRequestChanges?: (notes: string) => void
  runInFlight?: boolean
  canAnswer?: boolean
  onSendAnswer?: (answer: string) => void
  onRerun?: (fromStage?: string) => void
  onPause?: () => void
  onResume?: () => void
  onCancel?: () => void
  /** Interrupt a running agent with feedback; resolves true once sent. */
  onSendFeedback?: (message: string) => Promise<boolean>
  projectPaused?: boolean
  busy?: boolean
}) {
  const [answerDraft, setAnswerDraft] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackDraft, setFeedbackDraft] = useState('')
  const [sendingFeedback, setSendingFeedback] = useState(false)
  const canInterrupt = currentRun?.status === 'running' && Boolean(onSendFeedback)
  useEffect(() => { if (!canInterrupt) setFeedbackOpen(false) }, [canInterrupt])
  const submitFeedback = async () => {
    if (!onSendFeedback || !feedbackDraft.trim() || sendingFeedback) return
    setSendingFeedback(true)
    const sent = await onSendFeedback(feedbackDraft.trim()).finally(() => setSendingFeedback(false))
    if (sent) { setFeedbackDraft(''); setFeedbackOpen(false) }
  }
  const logRef = useRef<HTMLPreElement>(null)
  const isActive = currentRun?.status === 'running' || currentRun?.status === 'paused'
  const needsInput = currentRun?.status === 'paused'
  // null = follow the run (open while active or waiting); true/false = the user's choice.
  const [openChoice, setOpenChoice] = useState<boolean | null>(null)
  // Parallel implementation agents: shown while they run and for a while after.
  const parallel = parallelJob && parallelJob.workstreams.length > 0
    && (parallelJob.status === 'running' || Date.now() - Date.parse(parallelJob.completedAt ?? parallelJob.updatedAt) < 60 * 60_000)
    ? parallelJob : undefined
  const parallelActive = parallel?.status === 'running'
  const agentCounts = parallel ? {
    total: parallel.workstreams.length,
    running: parallel.workstreams.filter((w) => w.status === 'running').length,
    done: parallel.workstreams.filter((w) => w.status === 'completed').length,
    failed: parallel.workstreams.filter((w) => w.status === 'error').length,
  } : undefined
  const agentsLabel = agentCounts
    ? `${agentCounts.total} agent${agentCounts.total === 1 ? '' : 's'}${parallelActive ? ' in parallel' : ''} · ${agentCounts.done} done${agentCounts.failed ? ` · ${agentCounts.failed} failed` : ''}`
    : ''
  // Which output the log shows: the run's, or one parallel agent's.
  const [logView, setLogView] = useState<string>('run')
  const viewedAgent = parallel?.workstreams.find((w) => w.workstream === logView)
  useEffect(() => {
    // No run to show: start on the first agent; a vanished agent falls back to the run.
    if (!parallel) { if (logView !== 'run') setLogView('run'); return }
    if (logView === 'run' && !currentRun) setLogView(parallel.workstreams[0]!.workstream)
    else if (logView !== 'run' && !viewedAgent) setLogView(currentRun ? 'run' : parallel.workstreams[0]!.workstream)
  }, [parallel, logView, viewedAgent, currentRun])
  const shownLog = viewedAgent ? (viewedAgent.log || viewedAgent.summary || '') : (currentRun?.log ?? '')
  const expanded = openChoice ?? (isActive || needsInput || parallelActive)
  const dockRef = useRef<HTMLElement>(null)
  // Clicking anywhere outside the dock collapses it so it never blocks the page.
  useEffect(() => {
    if (!expanded) return
    const onDown = (e: MouseEvent) => { if (dockRef.current && !dockRef.current.contains(e.target as Node)) setOpenChoice(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [expanded])
  // A new question or review request re-opens the dock even after it was dismissed.
  useEffect(() => { if (needsInput) setOpenChoice(null) }, [needsInput, currentRun?.runId])
  const stages = currentRun?.stages ?? []
  const stageIndex = currentRun?.stage ? stages.indexOf(currentRun.stage) : -1
  const canPause = currentRun?.status === 'running' && !currentRun.queued
  const canPauseQueued = currentRun?.status === 'running' && !!currentRun.queued
  const canResume = currentRun?.status === 'paused' && currentRun.pauseKind === 'user' && !projectPaused
  const canCancel = !!currentRun && ['running', 'paused'].includes(currentRun.status)

  // A pause reaches the browser before the last of the streamed output does, so
  // the review box would cover text that is still arriving. Wait for the stream
  // to go quiet before asking for a decision.
  const streamSettled = useStreamSettled(currentRun?.log, needsInput)

  // The agent's options, offered as choices. On a review, Approve and Request
  // changes already are the yes and the no, so only real options show there.
  const answering = needsInput && currentRun?.pauseKind !== 'user' && streamSettled
  const agentQuestion = useMemo(() => (answering ? parseAgentQuestion(currentRun?.log) : undefined), [answering, currentRun?.log])
  // A review's recommended changes, as a checklist of what to apply.
  const recommendations = useMemo(() => (answering && currentRun?.pauseKind === 'review' ? parseRecommendations(currentRun?.log) : undefined), [answering, currentRun?.pauseKind, currentRun?.log])
  const showChoices = Boolean(agentQuestion && agentQuestion.choices.length > 0 && !recommendations && !(currentRun?.pauseKind === 'review' && agentQuestion.yesNo))
  const recKey = `${currentRun?.runId}:${recommendations?.title ?? ''}:${recommendations?.items.map((i) => i.key).join('')}`
  const [tickedRecs, setTickedRecs] = useState<Set<string>>(new Set())
  useEffect(() => { setTickedRecs(new Set(recommendations?.items.map((i) => i.key))) }, [recKey])
  const toggleRec = (key: string) => setTickedRecs((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const recList = recommendations ? composeRecommendationList(recommendations.items.filter((i) => tickedRecs.has(i.key))) : ''
  const questionKey = `${currentRun?.runId}:${agentQuestion?.title ?? ''}:${agentQuestion?.choices.map((c) => c.key).join('')}`
  const [pickedChoice, setPickedChoice] = useState<string | null>(null)
  useEffect(() => {
    setPickedChoice(agentQuestion?.choices.find((c) => c.recommended)?.key ?? null)
  }, [questionKey])
  const pickedOption = agentQuestion?.choices.find((c) => c.key === pickedChoice)
  // What goes to the agent: the picked option plus any details, or the box alone.
  const composedAnswer = recList
    ? [recList, answerDraft.trim() && `Additional details: ${answerDraft.trim()}`].filter(Boolean).join('\n\n')
    : showChoices && pickedOption ? composeChoiceAnswer(pickedOption, answerDraft, agentQuestion?.yesNo) : answerDraft.trim()
  const changeCount = recList ? tickedRecs.size : 0
  const changesLabel = `${changeCount} change${changeCount === 1 ? '' : 's'}`
  const sendComposed = (prefix?: 'approve') => {
    if (!onSendAnswer) return
    onSendAnswer(prefix ? (composedAnswer ? `${prefix}: ${composedAnswer}` : prefix) : composedAnswer)
    setAnswerDraft('')
  }

  // Follow the stream only while the reader is at the bottom; scrolling up to
  // read pauses following until they return (or press the arrow).
  const [followLog, setFollowLog] = useState(true)
  useEffect(() => {
    if ((isActive || parallelActive) && followLog && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [shownLog, isActive, parallelActive, followLog])
  // Revealing the dock (or switching to another run) must show the newest
  // output, whatever the run state: reset follow-to-bottom and mark that the
  // first paint with content should pin the buffer. A ref, not state, so the
  // pin itself never re-renders.
  const pendingBottomPin = useRef(false)
  useLayoutEffect(() => {
    if (!expanded) return
    setFollowLog(true)
    pendingBottomPin.current = true
  }, [expanded, currentRun?.runId, logView])
  // Pin before the browser paints, so the dock never flashes the top of the
  // buffer. `instant`, because `.agent-dock.open .run-log` sets smooth scrolling
  // and the ↑/↓ controls keep that behaviour for themselves.
  useLayoutEffect(() => {
    if (!expanded || !pendingBottomPin.current) return
    const el = logRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
    pendingBottomPin.current = false
  }, [expanded, shownLog])
  const onLogScroll = () => {
    const el = logRef.current
    if (!el) return
    setFollowLog(el.scrollHeight - el.scrollTop - el.clientHeight < 40)
  }
  // Overriding the recommendation: when the suggested step keeps going nowhere
  // (implement re-running on tasks only a person can close), run another.
  const [skipOpen, setSkipOpen] = useState(false)
  const [skipTo, setSkipTo] = useState<'accept' | null>(null)
  useEffect(() => { setSkipOpen(false); setSkipTo(null) }, [nextStep?.step, currentRun?.runId])
  const skipChoices = nextStep && ['implement', 'review', 'verify'].includes(nextStep.step)
    ? SKIP_CHOICES.filter((c) => c.step !== nextStep.step && (c.step !== 'accept' || Boolean(onAccept)))
    : []
  const scrollLog = (where: 'top' | 'bottom') => {
    const el = logRef.current
    if (!el) return
    el.scrollTo({ top: where === 'top' ? 0 : el.scrollHeight, behavior: 'smooth' })
    setFollowLog(where === 'bottom')
  }

  return (
    <>
    {expanded && <div className="dock-backdrop" aria-hidden="true" />}
    <section ref={dockRef} className={`card panel slim-panel agent-dock ${expanded ? 'open' : 'collapsed'} ${needsInput && currentRun?.pauseKind !== 'user' ? 'needs-input' : ''} ${currentRun?.status === 'error' ? 'failed' : ''}`} aria-label="AI agent output">
      {(() => {
        const total = stages.length
        const done = currentRun?.status === 'completed' ? total : Math.max(0, stageIndex)
        const failed = currentRun?.status === 'error'
        const statusKey = !currentRun ? (parallelActive ? 'running' : 'idle') : currentRun.status === 'completed' ? 'completed' : currentRun.status === 'paused' ? 'paused' : failed ? (currentRun!.interrupted ? 'paused' : 'error') : currentRun.status === 'cancelled' ? 'idle' : 'running'
        const statusText = !currentRun ? (parallelActive ? 'implementing' : 'no run')
          : currentRun.status === 'running' ? (currentRun.queued ? 'queued' : 'running')
          : failed ? (currentRun.interrupted ? 'interrupted' : 'failed')
          : currentRun.status
        const retryStage = failed ? currentRun?.stage : undefined
        const controls = currentRun && (
          <span className="dock-controls" onClick={(e) => e.stopPropagation()}>
            {failed && onRerun && <button type="button" className="dock-icon accent" disabled={busy || runInFlight} onClick={() => onRerun(retryStage)} title={retryStage ? `Retry from stage ${retryStage}` : 'Retry from the start'} aria-label="Retry">↻</button>}
            {(canPause || canPauseQueued) && onPause && <button type="button" className="dock-icon" disabled={busy} onClick={onPause} title={canPauseQueued ? 'Hold this run before it starts' : 'Finish the current stage, then pause'} aria-label="Pause">❙❙</button>}
            {canResume && onResume && <button type="button" className="dock-icon accent" disabled={busy} onClick={onResume} title="Resume from the paused stage" aria-label="Resume">▶</button>}
            {canCancel && onCancel && <button type="button" className="dock-icon danger" disabled={busy} onClick={onCancel} title="Cancel this run" aria-label="Cancel">✕</button>}
          </span>
        )
        if (!expanded) {
          return (
            <div className="dock-mini" onClick={() => setOpenChoice(true)} role="button" aria-expanded={false} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenChoice(true) } }} title="Open the agent output">
              <span className={`dock-dot ${statusKey}`} aria-hidden="true" />
              <span className="dock-mini-title">Agent</span>
              <span className="dock-mini-status">{statusText}{currentRun?.stage ? ` · ${currentRun.stage}` : ''}{currentRun?.usage?.calls ? ` · ${formatUsd(currentRun.usage.costUsd)}` : ''}</span>
              {needsInput && currentRun?.pauseKind !== 'user' && <span className="dock-pill-badge attention">{currentRun?.pauseKind === 'review' ? 'approval needed' : 'answer needed'}</span>}
              {failed && <span className="dock-pill-badge danger">{currentRun?.interrupted ? 'worker restarted' : 'agent failed'}</span>}
              {agentCounts && <span className={`dock-pill-badge agents ${parallelActive ? 'running' : ''}`} title="Implementation agents working side by side">{agentsLabel}</span>}
              {total > 0 && (
                <span className="dock-mini-progress" title={`${done} of ${total} stages complete`}>
                  <span className="dock-bar"><span style={{ width: `${Math.round((done / total) * 100)}%` }} /></span>
                  <span className="dock-mini-count">{done}/{total}</span>
                </span>
              )}
              {controls}
              <span className="dock-chevron" aria-hidden="true">▴</span>
            </div>
          )
        }
        return (
          <div className="section-header-row dock-header" onClick={() => setOpenChoice(false)} role="button" aria-expanded tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenChoice(false) } }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h3 style={{ margin: 0 }}>
                <span className={`dock-dot ${statusKey}`} aria-hidden="true" /> Agent output
                <span className={`mini-badge ${statusKey}`}>{statusText}</span>
                <UsageChip usage={currentRun?.usage} className="dock-usage" />
                {total > 0 && <span className="mini-badge idle" title="Stages complete">{done}/{total} stages</span>}
                {currentRun?.stage && <span className="mini-badge idle">{currentRun.stage}</span>}
                {currentRun?.pauseKind && currentRun.pauseKind !== 'user' && <span className="mini-badge paused">{currentRun.pauseKind}</span>}
                {needsInput && currentRun?.pauseKind !== 'user' && <span className="mini-badge paused">needs you</span>}
              </h3>
              <p className="panel-subtitle dock-summary" style={{ margin: '4px 0 0' }}>
                {failed
                  ? (currentRun?.interrupted ? `The worker restarted during ${currentRun.stage ?? 'the run'}; retry continues from that stage.` : `Failed${currentRun?.stage ? ` at ${currentRun.stage}` : ''}: ${currentRun?.error?.split('\n')[0]?.slice(0, 160) ?? 'no error detail recorded'}`)
                  : currentRun?.executiveSummary || (currentRun ? `${currentRun.pipeline ?? 'pipeline'} · ${currentRun.feature ? intentHeadline(currentRun.feature) : 'no intent'}` : 'No active or loaded run yet.')}
              </p>
              {currentRun?.tasks && currentRun.tasks.total > 0 && (
                <div className="dock-tasks" title={`${currentRun.tasks.done} of ${currentRun.tasks.total} tasks ticked off in tasks.md`}>
                  <div className="dock-tasks-bar" aria-hidden="true">
                    <span style={{ width: `${Math.round((currentRun.tasks.done / currentRun.tasks.total) * 100)}%` }} />
                  </div>
                  <span className="text-subtle">
                    {currentRun.tasks.done} of {currentRun.tasks.total} tasks done
                    {currentRun.status === 'running' && currentRun.tasks.remaining > 0 ? ` · ${currentRun.tasks.remaining} to go` : ''}
                  </span>
                </div>
              )}
              {total > 0 && (
                <ol className="dock-progress" aria-label="Stage progress">
                  {stages.map((stage, i) => (
                    <li key={`${stage}-${i}`} className={i < stageIndex || currentRun?.status === 'completed' ? 'done' : i === stageIndex ? (currentRun?.status === 'paused' ? 'paused' : currentRun?.status === 'running' ? 'active' : currentRun?.status === 'error' ? 'error' : 'current') : ''} title={stage}>
                      <span />{stage}
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div className="entry-links" onClick={(e) => e.stopPropagation()}>
              {canInterrupt && <button type="button" className="secondary-button dock-button" disabled={busy} onClick={() => { setOpenChoice(true); setFeedbackOpen((v) => !v) }} title="Tell the agent something while it works: it reads it after its current step, without stopping the stage" aria-expanded={feedbackOpen}>Interrupt</button>}
              {(canPause || canPauseQueued) && onPause && <button type="button" className="secondary-button dock-button" disabled={busy} onClick={onPause} title={canPauseQueued ? 'Hold this run before it starts' : 'Finish the current stage, then pause'}>Pause</button>}
              {canResume && onResume && <button type="button" className="primary-button dock-button" disabled={busy} onClick={onResume}>Resume</button>}
              {canCancel && onCancel && <button type="button" className="danger-button dock-button" disabled={busy} onClick={onCancel}>Cancel</button>}
              {failed && onRerun && <button type="button" className="primary-button dock-button" disabled={busy || runInFlight} onClick={() => onRerun(retryStage)}>{retryStage ? `Retry from ${retryStage}` : 'Retry'}</button>}
              <button type="button" className="dock-icon" onClick={() => setOpenChoice(false)} title="Collapse" aria-label="Collapse">▾</button>
            </div>
          </div>
        )
      })()}
      <div className="dock-body">
      {expanded && parallel && agentCounts && (
        <div className="dock-agents">
          <div className="dock-agents-row" role="tablist" aria-label="Parallel agents">
            <span className="dock-agents-title">{agentsLabel}</span>
            {currentRun && (
              <button type="button" role="tab" aria-selected={logView === 'run'} className={`dock-agent ${logView === 'run' ? 'selected' : ''}`} onClick={() => setLogView('run')}>
                Run output
              </button>
            )}
            {parallel.workstreams.map((w) => (
              <button
                key={w.workstream}
                type="button"
                role="tab"
                aria-selected={logView === w.workstream}
                className={`dock-agent ${logView === w.workstream ? 'selected' : ''}`}
                onClick={() => setLogView(w.workstream)}
                title={w.summary ?? w.workstream}
              >
                <span className={`dock-dot ${w.status}`} aria-hidden="true" />
                <span className="dock-agent-name">{w.workstream}</span>
                <span className="dock-agent-meta">{w.status === 'completed' ? 'done' : w.status === 'error' ? 'failed' : 'running'}{w.runtimeMs ? ` · ${formatDuration(w.runtimeMs)}` : ''}</span>
              </button>
            ))}
          </div>
          {viewedAgent && (viewedAgent.branch || viewedAgent.pullRequestUrl) && (
            <div className="dock-agent-detail">
              {viewedAgent.branch && <>branch <code>{viewedAgent.branch}</code>{viewedAgent.baseBranch ? <> → <code>{viewedAgent.baseBranch}</code></> : null}</>}
              {viewedAgent.pullRequestUrl && <> · <a href={viewedAgent.pullRequestUrl} target="_blank" rel="noreferrer">Pull request ↗</a></>}
            </div>
          )}
        </div>
      )}
      {expanded && (
        <div className="dock-log-wrap">
          <pre
            ref={logRef}
            className="context-preview modal-preview run-log"
            onScroll={onLogScroll}
          >
            {viewedAgent ? (shownLog ? <LogText text={shownLog} /> : 'Waiting for this agent’s first output…') : currentRun?.log ? <LogText text={currentRun.log} /> : (isActive ? '⏳ Warming up… the agent should start streaming any moment. (If nothing appears within ~30s, check the worker log — the run may have hit a provider error.)' : '(no log yet)')}
          </pre>
          <div className="dock-scrollers" aria-label="Scroll the log">
            <button type="button" className="dock-icon" onClick={() => scrollLog('top')} title="Scroll to top" aria-label="Scroll to top">↑</button>
            <button type="button" className={`dock-icon ${followLog ? 'accent' : ''}`} onClick={() => scrollLog('bottom')} title={followLog ? 'Following the live output' : 'Scroll to bottom and follow'} aria-label="Scroll to bottom">↓</button>
          </div>
          {(isActive || parallelActive) && !followLog && <button type="button" className="dock-new-output" onClick={() => scrollLog('bottom')}>New output below ↓</button>}
        </div>
      )}
      {/* Paused-run answer UI — moved here from the Assistant tab so users don't have
          to navigate to answer. Shows when currentRun is paused and resumable. */}
      {expanded && currentRun?.status === 'paused' && currentRun.pauseKind === 'user' && (
        <div className="notice notice-warning">
          <div className="notice-title">
            <strong>Paused</strong>
            <span className="mini-badge paused">next stage: {currentRun.stage ?? 'unknown'}</span>
          </div>
          <p style={{ margin: '6px 0 0' }}>
            {projectPaused ? 'The whole project is paused. Resume it from the Overview tab; this run continues from the stage shown.' : 'This run is paused. Resume to continue from the stage shown, or cancel it.'}
          </p>
          {!projectPaused && onResume && <div className="button-row" style={{ marginTop: 8 }}><button type="button" className="primary-button" disabled={busy} onClick={onResume}>Resume run</button></div>}
        </div>
      )}
      {expanded && canInterrupt && feedbackOpen && (
        <div className="notice dock-feedback">
          <div className="notice-title">
            <strong>Interrupt with feedback</strong>
            <span className="mini-badge running">stage: {currentRun?.stage ?? 'running'}</span>
          </div>
          <p className="text-subtle" style={{ margin: '2px 0 6px' }}>
            The agent reads this after the step it is on and adjusts; the stage keeps going. Use Pause or Cancel to stop it instead.
          </p>
          <textarea
            autoFocus
            value={feedbackDraft}
            onChange={(e) => setFeedbackDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submitFeedback() }
              if (e.key === 'Escape') { e.stopPropagation(); setFeedbackOpen(false) }
            }}
            maxLength={4000}
            placeholder='e.g. "Don’t touch the billing module — the fix belongs in api/src/search.ts." or "Skip the Docker build; CI covers it."'
            style={{ minHeight: 60 }}
          />
          <div className="button-row" style={{ marginTop: 8 }}>
            <button type="button" className="primary-button" disabled={!feedbackDraft.trim() || sendingFeedback} onClick={() => void submitFeedback()}>{sendingFeedback ? 'Sending…' : 'Send feedback'}</button>
            <button type="button" className="secondary-button" onClick={() => setFeedbackOpen(false)}>Close</button>
            <span className="text-subtle" style={{ fontSize: 11 }}>⌘/Ctrl+Enter to send</span>
          </div>
        </div>
      )}
      {expanded && canAnswer && currentRun?.status === 'paused' && currentRun.pauseKind !== 'user' && onSendAnswer && !streamSettled && (
        <div className="notice">
          <div className="notice-title">
            <strong>Finishing the stage…</strong>
            <span className="text-subtle">the review box opens when the output stops</span>
          </div>
        </div>
      )}
      {expanded && canAnswer && currentRun?.status === 'paused' && currentRun.pauseKind !== 'user' && onSendAnswer && streamSettled && (
        <div className="notice notice-warning">
          <div className="notice-title">
            <strong>{currentRun.pauseKind === 'review' ? 'Waiting for your review' : 'The agent has a question'}</strong>
            <span className="mini-badge paused">stage: {currentRun.stage ?? 'unknown'}</span>
          </div>
          {currentRun.pauseKind === 'review' && (
            <p className="text-subtle" style={{ margin: '2px 0 6px' }}>
              Approve to continue as it stands, approve with notes to have them applied first, or describe what to change and it goes back for another pass.
            </p>
          )}
          {currentRun.stage === 'deliver' && <DeploymentSuggestionCard namespace={currentRun.projectNamespace} context="deliver" />}
          {showChoices && agentQuestion && (
            <AgentChoicePicker question={agentQuestion} picked={pickedChoice} onPick={setPickedChoice} name={`choice-${currentRun.runId}`} />
          )}
          {recommendations && (
            <RecommendationChecklist
              recommendations={recommendations}
              ticked={tickedRecs}
              onToggle={toggleRec}
              onAll={(all) => setTickedRecs(new Set(all ? recommendations.items.map((i) => i.key) : []))}
            />
          )}
          {recommendations && <label className="agent-choices-details-label" htmlFor="dock-answer">Additional information (optional)</label>}
          {showChoices && <label className="agent-choices-details-label" htmlFor="dock-answer">{pickedChoice === OTHER_CHOICE ? 'Your answer' : 'Additional information (optional)'}</label>}
          <textarea
            id="dock-answer"
            className={showChoices || recommendations ? 'agent-choices-details' : undefined}
            autoFocus={!showChoices || pickedChoice === OTHER_CHOICE}
            value={answerDraft}
            onChange={(e) => setAnswerDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && composedAnswer) { e.preventDefault(); sendComposed() } }}
            placeholder={recommendations
              ? 'Anything else to change or keep in mind, applied along with the ticked changes…'
              : showChoices
              ? (pickedChoice === OTHER_CHOICE ? 'Write your own answer…' : 'Anything the agent should know with this choice: constraints, context, exceptions…')
              : currentRun.pauseKind === 'review' ? 'Optional notes — applied to this stage before the run moves on when you approve. Or describe changes to request another pass.' : 'Answer the agent, or press Continue if nothing was actually asked…'}
            style={{ minHeight: 60 }}
          />
          <div className="button-row" style={{ marginTop: 8 }}>
            {currentRun.pauseKind === 'review' && (
              <button
                type="button"
                className="primary-button"
                onClick={() => sendComposed('approve')}
                title={composedAnswer ? 'Approve; your choice and notes are applied to this stage first, then the run continues' : 'Approve and continue to the next stage'}
              >{composedAnswer ? (changeCount ? `Approve with ${changesLabel}` : showChoices && pickedOption ? `Approve with ${pickedOption.key}` : 'Approve with notes') : 'Approve and continue'}</button>
            )}
            {currentRun.pauseKind === 'review' && changeCount > 0 && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => { onSendAnswer(answerDraft.trim() ? `approve: ${answerDraft.trim()}` : 'approve'); setAnswerDraft('') }}
                title="Approve without the ticked changes and continue to the next stage"
              >Approve as-is</button>
            )}
            {currentRun.pauseKind !== 'review' && showChoices && (
              <button
                type="button"
                className="primary-button"
                disabled={!composedAnswer}
                onClick={() => sendComposed()}
                title="Send the picked option, with any additional information, to the agent"
              >{pickedOption ? `Send ${agentQuestion?.yesNo ? pickedOption.label.split(',')[0] : pickedOption.key}` : 'Send answer'}{composedAnswer ? '' : pickedChoice === OTHER_CHOICE ? ' (type something first)' : ' (pick one first)'}</button>
            )}
            {currentRun.pauseKind !== 'review' && (
              <button
                type="button"
                className={showChoices ? 'secondary-button' : 'primary-button'}
                onClick={() => { onSendAnswer(answerDraft.trim() ? `continue: ${answerDraft.trim()}` : 'continue'); setAnswerDraft('') }}
                title="Send 'continue' — useful when the pause was a false-positive and no real question was asked."
              >Continue</button>
            )}
            {(currentRun.pauseKind === 'review' || !showChoices) && (
              <button
                type="button"
                className="secondary-button"
                disabled={!composedAnswer}
                title={currentRun.pauseKind === 'review' ? 'Send it back for another pass with these changes' : 'Send this answer to the agent'}
                onClick={() => sendComposed()}
              >{currentRun.pauseKind === 'review' ? (changeCount ? `Send back with ${changesLabel}` : 'Request changes') : 'Send'}{composedAnswer ? '' : ' (type something first)'}</button>
            )}
            {currentRun.pauseKind !== 'review' && <span className="text-subtle" style={{ fontSize: 11 }}>⌘/Ctrl+Enter to send</span>}
          </div>
        </div>
      )}
      {/* Failed or interrupted run: explain what happened and offer a rerun. */}
      {expanded && currentRun && currentRun.status === 'error' && onRerun && (
        <div className={`notice ${currentRun.interrupted ? 'notice-warning' : 'notice-error'}`}>
          <div className="notice-title">
            <strong>
              {currentRun.interrupted ? 'Run interrupted' : 'Run failed'}
              {currentRun.stage ? ` at stage ${currentRun.stage}` : ''}
            </strong>
          </div>
          {currentRun.interrupted
            ? <p className="notice-body">The worker process restarted while this run was in progress. Nothing else went wrong; earlier stages’ artifacts are intact.</p>
            : <RunErrorDetail error={currentRun.error} />}
          <div className="button-row">
            {currentRun.stage && (
              <button type="button" className="primary-button" disabled={busy || runInFlight} onClick={() => onRerun(currentRun.stage)}>
                Rerun from {currentRun.stage}
              </button>
            )}
            <button type="button" className="secondary-button" disabled={busy || runInFlight} onClick={() => onRerun('start')}>
              Rerun from start
            </button>
          </div>
        </div>
      )}
      {/* Paused run whose worker restarted: answering restarts the stage; say so. */}
      {expanded && currentRun && currentRun.status === 'paused' && currentRun.interrupted && (
        <p style={{ marginTop: 8, fontSize: 12, color: 'var(--amber)' }}>
          ⚠ The worker that paused this run has restarted. Approving continues to the next stage on a fresh worker; any other answer re-runs stage {currentRun.stage ?? '?'} with your answer recorded in the timeline.
        </p>
      )}
      {expanded && nextStep && !isActive && !canAnswer && (
        <div className="next-step-banner">
          <div style={{ flex: 1 }}>
            <strong>Next up:</strong>{' '}
            <span className="next-step-label">{nextStep.label}</span>
            {nextStep.reason && <div className="next-step-reason">{nextStep.reason}</div>}
          </div>
          {nextStep.step !== 'accept' && skipTo !== 'accept' && onRunNext && (
            <button
              type="button"
              className="primary-button"
              disabled={runInFlight}
              onClick={() => onRunNext(nextStep.step)}
              title={runInFlight ? 'A run is already in progress.' : `Run ${nextStep.step}`}
            >
              Run {nextStep.step}
            </button>
          )}
          {skipChoices.length > 0 && onRunNext && (
            <div className="skip-step">
              <button type="button" className="secondary-button" disabled={runInFlight} aria-expanded={skipOpen} onClick={() => setSkipOpen((v) => !v)} title="The recommended step is going nowhere? Run another one instead.">
                Skip ▾
              </button>
              {skipOpen && (
                <div className="skip-step-menu" role="menu">
                  <div className="skip-step-hint">Instead of {nextStep.step}:</div>
                  {skipChoices.map((choice) => (
                    <button
                      key={choice.step}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setSkipOpen(false)
                        if (choice.step === 'accept') { setSkipTo('accept'); return }
                        if (window.confirm(`Skip ${nextStep.step} and run ${choice.step} instead?\n\n${choice.detail}`)) onRunNext(choice.step)
                      }}
                    >
                      <strong>{choice.label}</strong>
                      <span>{choice.detail}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {expanded && (nextStep?.step === 'accept' || skipTo === 'accept') && !isActive && !canAnswer && onAccept && onRequestChanges && (
        <>
          {skipTo === 'accept' && nextStep?.step !== 'accept' && (
            <p className="skip-step-note">
              Accepting skips {nextStep?.step}: the feature moves on to delivery as it stands, and the open items stay on your checklist.{' '}
              <button type="button" className="link-button" onClick={() => setSkipTo(null)}>Cancel</button>
            </p>
          )}
          <AcceptDecision busy={busy || runInFlight} checklist={nextStep?.checklist} onAccept={onAccept} onRequestChanges={onRequestChanges} />
        </>
      )}
      </div>
    </section>
    </>
  )
}

interface DepGraph {
  nodes: Array<{ id: string; label: string; phase: string; story?: string; parallel: boolean; status: string }>
  edges: Array<{ from: string; to: string }>
}

function TaskDependencyGraph({ graph }: { graph: DepGraph }) {
  if (graph.nodes.length === 0) {
    return <p className="empty-state">Dependency graph appears once tasks.md exists.</p>
  }

  // Layout: columns = distinct phases, rows = tasks stacked within each phase.
  const phaseOrder: string[] = []
  const byPhase = new Map<string, typeof graph.nodes>()
  for (const n of graph.nodes) {
    if (!byPhase.has(n.phase)) { byPhase.set(n.phase, []); phaseOrder.push(n.phase) }
    byPhase.get(n.phase)!.push(n)
  }

  const nodeW = 100
  const nodeH = 34
  const colGap = 60
  const rowGap = 14
  const padding = 16

  // Compute positions
  const positions = new Map<string, { x: number; y: number; w: number; h: number }>()
  let x = padding
  let maxColHeight = 0
  for (const phase of phaseOrder) {
    const nodes = byPhase.get(phase)!
    let y = padding + 22 // room for phase label
    for (const n of nodes) {
      positions.set(n.id, { x, y, w: nodeW, h: nodeH })
      y += nodeH + rowGap
    }
    maxColHeight = Math.max(maxColHeight, y)
    x += nodeW + colGap
  }
  const width = x - colGap + padding
  const height = maxColHeight + padding

  const colorFor = (status: string) => {
    if (status === 'done') return 'var(--green)'
    if (status === 'in_progress') return 'var(--amber)'
    if (status === 'blocked') return 'var(--red)'
    return 'var(--text-muted)'
  }

  return (
    <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 6, background: 'var(--bg-elevated)' }}>
      <svg width={width} height={height} style={{ display: 'block' }}>
        {/* Phase labels */}
        {phaseOrder.map((phase, i) => {
          const px = padding + i * (nodeW + colGap)
          return (
            <text key={phase} x={px} y={14} fontSize={11} fontWeight={600} style={{ fill: 'var(--text-muted)' }}>
              {phase.length > 22 ? phase.slice(0, 20) + '…' : phase}
            </text>
          )
        })}
        {/* Edges */}
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" style={{ fill: 'var(--text-subtle)' }} />
          </marker>
        </defs>
        {graph.edges.map((e, i) => {
          const a = positions.get(e.from)
          const b = positions.get(e.to)
          if (!a || !b) return null
          const x1 = a.x + a.w
          const y1 = a.y + a.h / 2
          const x2 = b.x
          const y2 = b.y + b.h / 2
          const midX = (x1 + x2) / 2
          return (
            <path
              key={i}
              d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
              style={{ stroke: 'var(--text-subtle)' }}
              strokeWidth={1}
              fill="none"
              markerEnd="url(#arrow)"
            />
          )
        })}
        {/* Nodes */}
        {graph.nodes.map((n) => {
          const p = positions.get(n.id)!
          return (
            <g key={n.id}>
              <rect
                x={p.x} y={p.y} width={p.w} height={p.h}
                rx={4}
                style={{ fill: 'var(--bg-elevated-2)', stroke: colorFor(n.status) }}
                strokeWidth={n.parallel ? 2 : 1}
                strokeDasharray={n.parallel ? '4 2' : undefined}
              />
              <text x={p.x + 8} y={p.y + 14} fontSize={11} fontWeight={600} style={{ fill: 'var(--text-strong)' }}>{n.label}</text>
              <text x={p.x + 8} y={p.y + 27} fontSize={9} style={{ fill: colorFor(n.status) }}>
                {n.status}{n.story ? ` · ${n.story}` : ''}{n.parallel ? ' · P' : ''}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function parseTaskTracker(markdown?: string): TaskTrackerItem[] {
  if (!markdown) {
    return []
  }

  return markdown
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^- \[ \] T\d+/i.test(line))
    .map((line) => {
      const id = line.match(/T\d+/i)?.[0] ?? 'TASK'
      const parallel = line.includes('[P]')
      const story = line.match(/\[US\d+\]/i)?.[0]
      const description = line
        .replace(/^- \[ \] /, '')
        .replace(/T\d+/i, '')
        .replace(/\[P\]/g, '')
        .replace(/\[US\d+\]/gi, '')
        .trim()
      return {
        id,
        parallel,
        story,
        description,
        raw: line,
        group: story ?? 'General',
        checked: false,
        status: 'todo' as const,
        updatedAt: new Date(0).toISOString(),
      }
    })
}

/** Links to a feature's open pull requests on GitHub; repository names appear when there is more than one. */
function PullRequestLinks({ pullRequests }: { pullRequests?: OpenPullRequestLink[] }) {
  if (!pullRequests?.length) return null
  const manyRepos = new Set(pullRequests.map((pr) => pr.githubRepo)).size > 1
  return (
    <div className="pr-links">
      {pullRequests.map((pr) => (
        <a
          key={`${pr.githubRepo}#${pr.number}`}
          className="chip pr-link"
          href={pr.url}
          target="_blank"
          rel="noreferrer"
          draggable={false}
          onClick={(event) => event.stopPropagation()}
          title={`${pr.githubRepo}#${pr.number}: ${pr.title}`}
        >
          {manyRepos ? `${pr.githubRepo.split('/')[1]}#${pr.number}` : `PR #${pr.number}`}{pr.draft ? ' · draft' : ''} ↗
        </a>
      ))}
    </div>
  )
}

function mapStageToTab(stage: string): ProjectModalTab {
  switch (stage) {
    case 'research':
    case 'specify':
    case 'plan':
      return 'specs'
    case 'tasks':
      return 'tracker'
    case 'testplan':
      return 'testplan'
    case 'parallelize':
    case 'orchestrate':
    case 'implement':
      return 'implementation'
    case 'review':
    case 'verify':
      return 'qa'
    case 'deliver':
      return 'releasing'
    default:
      return 'overview'
  }
}

function buildGateReadiness(card: BoardCard, qaOverview: QAOverview | null): GateReadiness[] {
  const hasStep = (label: string) => card.artifactLinks.some((artifact) => artifact.stepLabel === label)
  const implementing = card.status === 'implementing' || card.currentAgent === 'implement' || card.currentAgent === 'parallel-subagents'

  return [
    {
      stage: 'specify',
      tab: 'specs',
      color: hasStep('Specified') ? 'green' : card.currentAgent === 'specify' ? 'yellow' : 'red',
      reason: hasStep('Specified') ? 'spec ready' : card.currentAgent === 'specify' ? 'in progress' : 'missing spec',
    },
    {
      stage: 'plan',
      tab: 'specs',
      color: hasStep('Planned') ? 'green' : card.currentAgent === 'plan' ? 'yellow' : 'red',
      reason: hasStep('Planned') ? 'plan ready' : card.currentAgent === 'plan' ? 'in progress' : 'missing plan',
    },
    {
      stage: 'tasks',
      tab: 'tracker',
      color: hasStep('Tasked') ? 'green' : card.currentAgent === 'tasks' ? 'yellow' : 'red',
      reason: hasStep('Tasked') ? 'tasks ready' : card.currentAgent === 'tasks' ? 'in progress' : 'missing tasks',
    },
    {
      stage: 'test',
      tab: 'testplan',
      color: hasStep('Test Plan') ? 'green' : card.currentAgent === 'testplan' ? 'yellow' : 'red',
      reason: hasStep('Test Plan') ? 'test plan ready' : card.currentAgent === 'testplan' ? 'in progress' : 'missing test plan',
    },
    {
      stage: 'parallel',
      tab: 'qa',
      color: hasStep('Parallelize') ? 'green' : card.currentAgent === 'parallelize' || qaOverview?.currentJob.status === 'running' ? 'yellow' : 'red',
      reason: hasStep('Parallelize') ? 'workstreams ready' : card.currentAgent === 'parallelize' || qaOverview?.currentJob.status === 'running' ? 'in progress' : 'missing workstreams',
    },
    {
      stage: 'implement',
      tab: 'assistant',
      color: implementing ? 'yellow' : (qaOverview?.subagents.length ?? 0) > 0 ? 'green' : 'red',
      reason: implementing ? 'implementation in progress' : (qaOverview?.subagents.length ?? 0) > 0 ? 'implementation reports available' : 'not implemented',
    },
    {
      stage: 'verify',
      tab: 'qa',
      color: card.verificationStatus === 'pass' ? 'green' : card.verificationStatus === 'partial' || card.currentAgent === 'verify' ? 'yellow' : 'red',
      reason: card.verificationStatus === 'pass' ? 'verification passed' : card.verificationStatus === 'partial' || card.currentAgent === 'verify' ? 'verification pending' : 'verification failed or missing',
    },
  ]
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (response.status === 401) window.dispatchEvent(new Event('spaces:unauthenticated'))
  const data = (await response.json()) as T | { error: string }
  if (!response.ok && typeof data === 'object' && data && 'error' in data) {
    throw new Error(data.error)
  }
  return data as T
}

async function putJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (response.status === 401) window.dispatchEvent(new Event('spaces:unauthenticated'))
  const data = (await response.json()) as T | { error: string }
  if (!response.ok && typeof data === 'object' && data && 'error' in data) throw new Error(data.error)
  return data as T
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (response.status === 401) window.dispatchEvent(new Event('spaces:unauthenticated'))
  const data = (await response.json()) as T | { error: string }
  if (!response.ok && typeof data === 'object' && data && 'error' in data) {
    throw new Error(data.error)
  }
  return data as T
}

function formatTimestamp(value: string): string {
  return new Date(value).toLocaleString()
}

function formatDuration(value?: number): string {
  if (!value || value < 1000) {
    return value ? `${value}ms` : 'n/a'
  }
  return `${(value / 1000).toFixed(1)}s`
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

createRoot(document.getElementById('root')!).render(<AuthRoot><App /></AuthRoot>)

interface DeploymentTargetResponse {
  targetId: string
  serviceName: string
  environmentName: string
  railwayProjectName: string
  linkState: 'valid' | 'invalid'
  linkError?: string | null
}
interface DeploymentView {
  connection: { status: string; reconnectNeeded: boolean; workspaceName?: string; authType?: 'oauth' | 'token' }
  target?: DeploymentTargetResponse
  status?: { state: string; railwayStatus: string | null; serviceUrl: string | null; lastDeployedAt: string | null; deploymentUrl: string | null; linkState: 'valid' | 'invalid'; message?: string; stale?: boolean; lastCheckedAt?: string | null; error?: string | null }
  history: Array<{ deploymentId: string; status: string; railwayStatus: string | null; deploymentUrl: string | null; error: string | null; completedAt: string | null; createdAt: string }>
  canManage?: boolean
}
interface DeploymentTargets {
  workspaces: Array<{ id: string; name: string; projects: Array<{ id: string; name: string; services: Array<{ id: string; name: string; repo?: string | null }>; environments: Array<{ id: string; name: string }> }> }>
}

interface DeploymentSuggestion {
  linked: boolean
  mergeOnly: boolean
  connected: boolean
  candidates: number
  canManage: boolean
  suggestion?: { workspaceId: string; workspaceName: string; railwayProjectId: string; railwayProjectName: string; serviceId: string; serviceName: string; environmentId: string; environmentName: string; repo: string }
}

/**
 * Offers the Railway service that deploys the project's repository as its
 * deployment target: on the project overview, in Releasing, and while the
 * Deliver step waits, so a release is not merge-only by accident. Shown only
 * to people who may link a target, and never once one is linked or the
 * project chose merge-only delivery.
 */
function DeploymentSuggestionCard({ namespace, context, onChanged, onChooseAnother }: {
  namespace?: string
  context: 'setup' | 'release' | 'deliver'
  onChanged?: () => void
  onChooseAnother?: () => void
}) {
  const [data, setData] = useState<DeploymentSuggestion | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dismissKey = `spaces.deploymentSuggestion.notNow.${namespace ?? ''}`
  const [notNow, setNotNow] = useState(false)
  useEffect(() => {
    setData(null); setError('')
    setNotNow(Boolean(namespace && sessionStorage.getItem(dismissKey)))
    if (!namespace) return
    getJson<DeploymentSuggestion>(`/api/projects/${namespace}/deployment/suggestion`).then(setData).catch(() => setData(null))
  }, [namespace])

  const target = data?.suggestion
  // "Not now" quiets the setup prompt for this session; delivery still asks.
  if (!namespace || !data?.canManage || data.linked || data.mergeOnly || !target || (notNow && context === 'setup')) return null

  const link = async () => {
    setBusy(true); setError('')
    try {
      await postJson(`/api/projects/${namespace}/deployment/target`, { workspaceId: target.workspaceId, railwayProjectId: target.railwayProjectId, serviceId: target.serviceId, environmentId: target.environmentId })
      setData({ ...data, linked: true }); onChanged?.()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const mergeOnly = async () => {
    setBusy(true); setError('')
    try {
      await postJson(`/api/projects/${namespace}/deployment/merge-only`, { mergeOnly: true })
      setData({ ...data, mergeOnly: true }); onChanged?.()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  return (
    <div className={`deployment-suggestion${context === 'setup' ? ' deployment-suggestion-setup' : ''}`}>
      <strong>{context === 'deliver' ? 'Link a deployment target before releasing?' : 'Link a deployment target for releases?'}</strong>
      <p>
        Railway service <strong>{target.serviceName}</strong> @ <em>{target.environmentName}</em> in {target.railwayProjectName} deploys <code>{target.repo}</code>.{' '}
        {context === 'deliver'
          ? 'Link it and approving this delivery releases there; otherwise the delivery is merge only.'
          : 'Link it and each approved delivery releases there.'}
      </p>
      {data.candidates > 1 && <p className="text-subtle">{data.candidates} Railway services deploy this project's repositories. Check this is the right one.</p>}
      {error && <p className="error-text">{error}</p>}
      <div className="button-row">
        <button className="primary-button" type="button" disabled={busy} onClick={() => void link()}>Link {target.serviceName} @ {target.environmentName}</button>
        {onChooseAnother && <button className="secondary-button" type="button" disabled={busy} onClick={onChooseAnother}>Choose another…</button>}
        <button className="ghost-button" type="button" disabled={busy} onClick={() => void mergeOnly()} title="Deliver this project by merging only. You won't be asked again; link a target any time in Releasing.">Merge only</button>
        {context === 'setup' && <button className="ghost-button" type="button" disabled={busy} onClick={() => { sessionStorage.setItem(dismissKey, '1'); setNotNow(true) }}>Not now</button>}
      </div>
    </div>
  )
}

const DEPLOYMENT_BADGE: Record<string, string> = { success: 'completed', failed: 'error', unconfirmed: 'error', building: 'paused', deploying: 'paused', queued: 'paused', in_progress: 'paused', sleeping: 'idle', unknown: 'idle' }

/** Railway refusing the stored credential, in any of the ways it is reported. */
const RAILWAY_CREDENTIAL_PROBLEM = /rejected the credential|credential can no longer be read|needs reconnecting|reconnect railway/i

/**
 * Railway refused the organization's credential. OAuth connections reconnect
 * in a popup; token connections (the only kind that can release) get their
 * token replaced on the Integrations page, so a reconnect never silently
 * downgrades a release-capable token to view-only OAuth.
 */
function RailwayReconnectNotice({ authType, canManage, onReconnected }: { authType?: 'oauth' | 'token'; canManage: boolean; onReconnected: () => void }) {
  const [waiting, setWaiting] = useState(false)
  const integrationsHref = '/organization?section=integrations'
  const reconnect = () => {
    const w = window.open('/api/oauth/railway/authorize', 'oauth-railway', 'width=720,height=820')
    if (!w) { window.location.href = integrationsHref; return }
    setWaiting(true)
    const timer = window.setInterval(() => { if (w.closed) { window.clearInterval(timer); setWaiting(false); onReconnected() } }, 800)
  }
  return (
    <div className="deployment-reconnect" role="alert">
      <strong>Railway rejected Spaces’ connection</strong>
      <p>The saved Railway {authType === 'token' ? 'token' : 'sign-in'} has expired, was revoked, or lost access, so Spaces can’t check or release this deployment. {authType === 'token' ? 'Paste a new workspace or project token to continue.' : 'Reconnect Railway to continue.'}</p>
      {canManage ? (
        <div className="button-row">
          {authType === 'token'
            ? <a className="primary-button" href={integrationsHref}>Update Railway token</a>
            : <button type="button" className="primary-button" disabled={waiting} onClick={reconnect}>{waiting ? 'Waiting for sign-in…' : 'Reconnect Railway'}</button>}
          {authType !== 'token' && <a className="ghost-button" href={integrationsHref}>Integrations</a>}
        </div>
      ) : (
        <span className="text-subtle">Ask an organization owner or admin to reconnect Railway.</span>
      )}
    </div>
  )
}

/** The project's Railway deployment: link one service + environment, see live status. */
function ProjectDeploymentSection({ namespace, canManage }: { namespace: string | undefined; canManage: boolean }) {
  const [view, setView] = useState<DeploymentView | null>(null)
  const [targets, setTargets] = useState<DeploymentTargets['workspaces']>([])
  const [showPicker, setShowPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [serviceId, setServiceId] = useState('')
  const [environmentId, setEnvironmentId] = useState('')
  const [suggested, setSuggested] = useState<DeploymentSuggestion | null>(null)
  const [cardKey, setCardKey] = useState(0)

  const load = async () => {
    if (!namespace) return
    try {
      setView(await getJson<DeploymentView>(`/api/projects/${namespace}/deployment`))
      setSuggested(await getJson<DeploymentSuggestion>(`/api/projects/${namespace}/deployment/suggestion`).catch(() => null))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  useEffect(() => { void load() }, [namespace])
  useEffect(() => {
    if (!showPicker || !namespace) return
    setError('')
    getJson<DeploymentTargets>(`/api/projects/${namespace}/deployment/targets`)
      .then((data) => {
        setTargets(data.workspaces)
        // Open on the suggested target (the service deploying this project's repository) when there is one.
        const pick = suggested?.suggestion
        const ws = (pick && data.workspaces.find((w) => w.id === pick.workspaceId)) || data.workspaces[0]
        const proj = (pick && ws?.projects.find((p) => p.id === pick.railwayProjectId)) || ws?.projects[0]
        setWorkspaceId(ws?.id ?? '')
        setProjectId(proj?.id ?? '')
        setServiceId((pick && proj?.services.find((x) => x.id === pick.serviceId)?.id) || proj?.services[0]?.id || '')
        setEnvironmentId((pick && proj?.environments.find((x) => x.id === pick.environmentId)?.id) || proj?.environments[0]?.id || '')
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [showPicker, namespace])

  if (!namespace) return null

  const refresh = async () => {
    setBusy(true); setError('')
    try { await postJson(`/api/projects/${namespace}/deployment/refresh`, {}); await load() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const link = async () => {
    setBusy(true); setError('')
    try {
      await postJson(`/api/projects/${namespace}/deployment/target`, { workspaceId, railwayProjectId: projectId, serviceId, environmentId })
      setShowPicker(false); await load()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const unlink = async () => {
    if (!window.confirm('Unlink this deployment target? The project returns to merge-based delivery; deployment history is kept.')) return
    setBusy(true); setError('')
    try { await json(`/api/projects/${namespace}/deployment/target`, { method: 'DELETE' }); await load() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  const workspace = targets.find((w) => w.id === workspaceId)
  const project = workspace?.projects.find((p) => p.id === projectId)
  const status = view?.status
  // The server decides who may link/refresh; the team-role prop is only a fallback.
  const canManageTarget = view?.canManage ?? canManage

  // The same Railway failure can arrive as the link error, the refresh error and
  // the status message; a rejected credential is shown once, as a reconnect prompt.
  const rawProblems: Array<{ text: string; tone: 'error' | 'note' }> = []
  if (view?.target?.linkState === 'invalid') rawProblems.push({ text: view.target.linkError ?? 'The linked target is no longer reachable. Re-link it.', tone: 'error' })
  if (status?.stale && status.error) rawProblems.push({ text: `Last refresh could not reach Railway: ${status.error}. The state shown is the last known one.`, tone: 'error' })
  if (status?.message && status.state !== 'success') rawProblems.push({ text: status.message, tone: 'note' })
  const isCredentialProblem = (text: string) => RAILWAY_CREDENTIAL_PROBLEM.test(text)
  const credentialProblem = Boolean(view?.connection.reconnectNeeded) || rawProblems.some((p) => isCredentialProblem(p.text))
  const seen = new Set<string>()
  const deploymentProblems = rawProblems.filter((p) => {
    if (isCredentialProblem(p.text) || seen.has(p.text)) return false
    seen.add(p.text)
    return true
  })

  return (
    <section className="deployment-section">
      <div className="section-header-row">
        <h3>Deployment (Railway)</h3>
        <div className="button-row">
          {view?.target && canManageTarget && <button className="secondary-button" type="button" disabled={busy} onClick={() => void refresh()}>Refresh</button>}
          {view?.target && canManageTarget && <button className="ghost-button" type="button" disabled={busy} onClick={() => void unlink()}>Unlink</button>}
          {!view?.target && canManageTarget && <button className="secondary-button" type="button" disabled={busy} onClick={() => setShowPicker((v) => !v)}>{showPicker ? 'Cancel' : 'Link target'}</button>}
        </div>
      </div>
      {error && !isCredentialProblem(error) && <p className="error-text">{error}</p>}
      {(credentialProblem || (error && isCredentialProblem(error))) && view?.connection.status === 'connected' && (
        <RailwayReconnectNotice authType={view.connection.authType} canManage={canManageTarget} onReconnected={() => { setError(''); void (view?.target ? refresh() : load()) }} />
      )}
      {view?.connection.status !== 'connected' && (
        <p className="empty-state">Railway is not connected for this organization. Connect it under Organization → Integrations to link a target.</p>
      )}
      {view?.connection.status === 'connected' && !view.target && !showPicker && (
        <p className="empty-state">{suggested?.mergeOnly
          ? 'This project delivers by merge only, as chosen. Link a target to release on each approved delivery.'
          : 'No deployment target linked. This project delivers by merge only.'}</p>
      )}
      {view?.connection.status === 'connected' && !view.target && !showPicker && canManageTarget && (
        <DeploymentSuggestionCard key={cardKey} namespace={namespace} context="release" onChanged={() => { setCardKey((k) => k + 1); void load() }} onChooseAnother={() => setShowPicker(true)} />
      )}
      {view?.target && (
        <div className="deployment-status">
          <p>
            <strong>{view.target.serviceName}</strong> @ <em>{view.target.environmentName}</em> · Railway project {view.target.railwayProjectName}
          </p>
          {status && (
            <p>
              <span className={`mini-badge ${DEPLOYMENT_BADGE[status.state] ?? 'idle'}`}>{status.state}</span>
              {status.stale ? <span className="mini-badge paused">stale</span> : null}
              {status.serviceUrl ? <> · <a href={status.serviceUrl} target="_blank" rel="noreferrer">service URL ↗</a></> : null}
              {status.lastDeployedAt ? <> · last deployed {new Date(status.lastDeployedAt).toLocaleString()}</> : null}
              {status.deploymentUrl ? <> · <a href={status.deploymentUrl} target="_blank" rel="noreferrer">deployment ↗</a></> : null}
            </p>
          )}
          {deploymentProblems.map((problem) => <p key={problem.text} className={problem.tone === 'error' ? 'error-text' : 'panel-subtitle'}>{problem.text}</p>)}
          {view.history.length > 0 && (
            <ul className="deployment-history">
              {view.history.slice(0, 5).map((record) => (
                <li key={record.deploymentId}>
                  <span className={`mini-badge ${DEPLOYMENT_BADGE[record.status] ?? 'idle'}`}>{record.status}</span>
                  <span className="text-subtle">{new Date(record.completedAt ?? record.createdAt).toLocaleString()}</span>
                  {record.error && <span className="text-subtle">{record.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!view?.target && showPicker && (
        <div className="deployment-picker">
          <p className="panel-subtitle">Link one Railway service and environment. The release triggers on the delivery approval gate; Spaces never reconfigures Railway.</p>
          <label>Workspace
            <select value={workspaceId} onChange={(e) => { const ws = targets.find((w) => w.id === e.target.value); setWorkspaceId(e.target.value); setProjectId(ws?.projects[0]?.id ?? ''); setServiceId(ws?.projects[0]?.services[0]?.id ?? ''); setEnvironmentId(ws?.projects[0]?.environments[0]?.id ?? '') }}>
              {targets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label>Project
            <select value={projectId} onChange={(e) => { const p = workspace?.projects.find((x) => x.id === e.target.value); setProjectId(e.target.value); setServiceId(p?.services[0]?.id ?? ''); setEnvironmentId(p?.environments[0]?.id ?? '') }}>
              {(workspace?.projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Service
            <select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              {(project?.services ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.repo ? ` — ${s.repo}` : ''}</option>)}
            </select>
            {suggested?.suggestion?.serviceId === serviceId && <span className="text-subtle">Suggested: deploys {suggested.suggestion.repo}</span>}
          </label>
          <label>Environment
            <select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}>
              {(project?.environments ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
          <div className="button-row">
            <button className="primary-button" type="button" disabled={busy || !serviceId || !environmentId} onClick={() => void link()}>Link target</button>
          </div>
        </div>
      )}
    </section>
  )
}
