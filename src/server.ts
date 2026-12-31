import { execFileSync } from 'node:child_process'
import { landingHtml, llmsTxt, robotsTxt, sitemapXml, withAnalytics, withScreenCounts, counterPage } from './lib/seo'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, normalize, resolve as resolvePath, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import packageMetadata from '../package.json'
import { marked } from 'marked'
import { ensureFrontendBuilt } from './build-web'
import { buildContextBundle } from './lib/context-builder'
import { createPromotionProposal, decidePromotionProposal, listPromotionProposals } from './lib/org-governance'
import { normalizeThinkingLevel, QUESTION_PATTERN, resolveCwd, runAIDLCAssistantChat, runAIDLCMergeOrchestrator, runAIDLCParallelSubAgents, runAIDLCSpecificTask, runAIDLCSpecificWorkstream, STAGE_DEFINITIONS, type FlowOptions, type ParallelSubAgentResult, type PauseKind, type StageName, parseApprovalAnswer } from './lib/aidlc'
import { PipelineEngine } from './lib/pipeline-engine'
import { getTemplate, listTemplates } from './lib/pipeline-loader'
import type { PipelineTemplate } from './lib/pipeline-template'
import type { ProjectRow } from './lib/project-registry'
import { closeDb, getDb, ignoreShutdownDbErrors } from './lib/db'
import { enqueueJob, forceKillJob, getOrchestrator, listJobsForProject, upsertOrchestrator } from './lib/dispatcher'
import { assertEnvOrExit, intakeSyncIntervalMs, outboundDrainIntervalMs } from './lib/env'
import { beginAuthorization, consumeState, exchangeCode, resolveGitHubLoginProvider, resolveProvider } from './lib/oauth'
import { deleteOAuthApp, isOAuthProviderId, listOAuthApps, recordGitHubInstallation, saveGitHubAppFromManifest, saveOAuthApp } from './lib/oauth-apps'
import { consumeManifestState, convertGitHubAppManifest, githubAppManifestPage } from './lib/github-app'
import { withExpiry } from './lib/integration-token'
import { configuredProvidersFor, deleteProviderKey, importProviderKeysFromEnv, isProviderId, listenProviderKeys, listProviderKeys, reverifyProviderKey, saveProviderKey, scrubProviderKeysFromEnv } from './lib/provider-keys'
import { createOrganization, getDefaultOrgId, getOrganization, listOrganizations, orgIdForProject, orgIdForProjectSlug } from './lib/orgs'
import { disconnectAppIntegration, forgetAppIntegrationConfig, getAppIntegration, getAppIntegrationCredentials, listAppIntegrations, upsertAppIntegration, type AppIntegrationKind } from './lib/app-integrations'
import { verifyRailwayCredential, type RailwayTokenType } from './lib/railway'
import { DeploymentTargetError, clearCredentialLinkErrors, getDeploymentSuggestion, getDeploymentTarget, getProjectDeployment, getProjectDeployments, linkDeploymentTarget, listAccessibleTargets, refreshDeploymentStatus, releaseAuthorityFor, setMergeOnlyDelivery, unlinkDeploymentTarget, type ProjectDeploymentView } from './lib/deployment'
import { releaseAtDeliverGate } from './lib/release-gate'
import { listLiveWorkers } from './lib/worker-registry'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AssistantChatTurn } from './lib/aidlc'
import { checkProviderKeys } from './lib/provider-check'
import { defaultModel, getModelPolicy, getTierRouting, updateModelPolicy, warmModelRouting, type ModelPolicy } from './lib/model-policy'
import {
  createKnowledgeSource, deleteKnowledgeDocument, deleteKnowledgeSource, getKnowledgeSource, getKnowledgeStatus,
  indexKnowledgeDocument, KNOWLEDGE_SOURCE_KINDS, listKnowledgeDocuments, listKnowledgeSources, resetKnowledgeSourceCursor,
  searchOrgKnowledge, updateKnowledgeSource, type KnowledgeSourceKind,
} from './lib/knowledge-store'
import { importQueueSnapshot, queueKnowledgeImport, recoverInterruptedImports } from './lib/knowledge-import'
import { listImportCatalog, validateSourceConfig, type CatalogIntegration } from './lib/knowledge-connectors'
import { confirmPhraseFor, deleteProjectCompletely, previewProjectDeletion, ProjectBusyError, ProjectNotArchivedError } from './lib/project-delete'
import { cancelProjectWork } from './lib/project-cancel'
import { invalidateApprovalRequestsForRunTx, submitApprovalDecision, verifyApprovalLink, type ApprovalOutcome } from './lib/approval-store'
import { domainVerified, verifyEmailCredential } from './lib/email'
import { notifyApprovalDecision, reResolveRevokedRecipient } from './lib/approval-notify'
import { ResponsibilityError, STANDARD_RESPONSIBILITIES, migrateProjectResponsibilities, replaceAssignments } from './lib/project-responsibilities'
import { ensureGovernanceWorkspace, exportProjectState, governanceEnabled, listRepoCatalog, syncGitHubRepoCatalog } from './lib/governance'
import { suggestRepositoriesAndWorkAreas } from './lib/suggestions'
import {
  acceptInvite,
  authDisabled,
  authenticate,
  clearSessionCookie,
  countUsers,
  isSuperAdmin,
  createInvite,
  createSession,
  createTeam,
  createUser,
  deleteSession,
  getInviteByToken,
  getMembership,
  getOrgMemory,
  getTeam,
  getTeamMemory,
  getUserByEmail,
  getUserByGitHubLogin,
  linkGitHub,
  listInvites,
  listMembers,
  listTeamsForUser,
  readCookie,
  removeMember,
  renameTeam,
  revokeInvite,
  roleAtLeast,
  SESSION_COOKIE,
  sessionCookie,
  setActiveTeam,
  setMemberRole,
  updateOrgMemory,
  updateTeamKnowledge,
  updateTeamMemory,
  verifyPassword,
  bootstrapOrganization,
  type AuthContext,
  type InviteRole,
  type TeamRole,
} from './lib/auth'
import { findLatestFeatureDirAbsolute, parsePlanRepositories } from './lib/aidlc'
import { findOpenPullRequests, type OpenPullRequestLink } from './lib/delivery'
import { featureTitle, listFeatures, retitleSpec } from './lib/features'
import { IntentActionRefused, changeIntentDocuments, getIntentDetail, currentIntentDirId, ensureIntentsSynced, getIntentDocument, hasIntentRecords, isIntentDeleted, listDocumentIndex, listIntentSummaries, listIntents, markIntentDeleted, projectActiveIntent, readIntentDocument, setActiveIntent } from './lib/intent-store'
import {
  closeHandoffsForRunTx, decideHandoff, emitHandoffFeedback, getHandoff, getHandoffHistory, listArtifactHandoffsForRun,
  listArtifactOwnership, listDecisionsForHandoffs, listIntentHandoffs, listOwnerQueue,
  listRepairNeededArtifacts, reassignArtifactOwner, bulkReassignArtifactOwners,
} from './lib/artifact-handoff-store'
import { notifyHandoffDecision } from './lib/artifact-handoff-notify'
import { reconcileLegacyArtifactOwnership } from './lib/artifact-owner-fallback'
import { ARTIFACT_STAGE_FALLBACK, artifactStageFor } from './lib/artifact-ownership'

/** A route parameter that must be a UUID before it reaches a `uuid` column. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
import { activeFeatureId, featureDirNames, isFeatureId, removeFeatureDir } from './lib/active-feature'
import { featureDescriptionProblem } from './lib/feature-description'
import { normalizeScope, parseScope, setScopeInSpec } from './lib/intent-scope'
import { implementLoopTemplate } from './lib/implement-loop'
import { createRun as dbCreateRun, getLatestRunForProject as dbGetLatestRunForProject, getRun as dbGetRun, listAllRuns as dbListAllRuns, listEvents as dbListEvents, requeueRunFromStage as dbRequeueRunFromStage, listRunsForProject as dbListRunsForProject, listBoardRuns, appendEvent as dbAppendEvent, resolveOpenGate as dbResolveOpenGate, updateRunStatus as dbUpdateRunStatus, type EventRow, type RunRow, appendReviewerNote, answerPausedRun } from './lib/run-store'
import {
  addRepo as projAddRepo,
  createProject as projCreate,
  getProject as projGet,
  getProjectDetail as projGetDetail,
  getRepo as projGetRepo,
  updateRepo as projUpdateRepo,
  listProjects as projList,
  setProjectArchived as projSetArchived,
  setProjectPaused as projSetPaused,
  ensureProjectCodes,
  getProjectByCode as projGetByCode,
  getIntegration as projGetIntegration,
  removeIntegration as projRemoveIntegration,
  removeRepo as projRemoveRepo,
  updateProject as projUpdate,
  upsertIntegration as projUpsertIntegration,
  type IntegrationKind,
  type RepoKind,
  pickRunnableRepo,
  primaryStillCloning,
  describeUnrunnableRepos,
  updateProjectKnowledge as projUpdateKnowledge,
  type ProjectKnowledgeConfig,
  type RepoRow,
  getProjectBySlug,
} from './lib/project-registry'
import { GitHubNotConnectedError, listGitHubRepos, scheduleRepoClone, workspaceRoot } from './lib/github'
import { conventional, currentBranch as gitCurrentBranch, defaultBranch as gitDefaultBranch, ensureIgnored, publishBranchAsPullRequest, pullRequestBody, switchToFeatureBranch } from './lib/pull-requests'
import { getOnboardingSnapshot, refreshRepositoryKnowledge, startProjectOnboarding } from './lib/project-onboarding'
import { loadProjectSetups, markInterruptedSetups, recordProjectSetup, setupFailure, setupState } from './lib/project-setup'
import {
  getKnowledgeItem,
  KnowledgeSourceNotConnectedError,
  listConnectedKnowledgeSources,
  saveKnowledgeSnapshot,
  searchKnowledge,
  type KnowledgeSource,
} from './lib/integration-sources'
import { log } from './lib/logger'
import { hasInternalToken, isProjectRole, isWebRole, roleConfigProblem, spacesRole, workerProjectId } from './lib/role'
import { callProjectWorker, forgetRemoteProject, forwardTarget, forwardToProject, isRemoteProject, resolveForwardProject } from './lib/project-forward'
import { archiveStream, failInterruptedMigrations, manifestFor, migrationInProgress, moveProjectBack, moveProjectToWorker, projectPaths, pullProject } from './lib/project-migration'
import { capWaiting, awakeProjects, isProjectWorkerAwake, maxAwakeWorkers, startWakeScheduler } from './lib/worker-wake'
import { reportWorkerVersion, startRolloutLoop } from './lib/worker-rollout'
import { runningVersion } from './lib/worker-platform'
import { checkProvisioner, getProjectWorker, listProjectWorkers, provisionProjectWorker, recordWorkerBootstrap, removeProjectWorker, takeWorkerBootstrap, workerPlatform, workerPlatformProblem } from './lib/worker-provisioner'
import { publicOrigin } from './lib/public-url'
import {
  convertIntakeItem,
  dismissIntakeItem,
  getIntakeItem,
  listIntake,
  listIntakeSources,
  markRuleOverride,
  markSourceUpdate,
  mergeIntakeItems,
  restoreIntakeItem,
  setIntakePriority,
  updateIntakeSource,
  upsertIntakeSource,
  deleteIntakeSource,
} from './lib/intake-store'
import { pushIntakeSourceUpdate } from './lib/intake-connectors'
import { listRoutingRules, replaceRoutingRules } from './lib/intake-routing'
import { autopilotStatus, runIntakeAutopilot, setAutopilot } from './lib/intake-autopilot'
import { deleteSubscription, listDeliveries, listSubscriptions, upsertSubscription, OUTBOUND_ACTIONS, OUTBOUND_EVENT_KINDS, OUTBOUND_TARGET_KINDS, type OutboundAction, type OutboundEventKind, type OutboundTargetKind } from './lib/outbound-store'
import { verifyDatadog } from './lib/datadog'
import { authenticateSlackRequest, handleSlackCommand, handleSlackEvent, handleSlackInteraction, parseSlackBody } from './lib/slack-interactions'
import { confirmSlackIdentity, verifySlackIdentityToken } from './lib/slack-identity'
import { getSlackSigningSecret, saveSlackSigningSecret } from './lib/oauth-apps'
import { INTAKE_PRIORITIES, INTAKE_SOURCES, INTAKE_STATES, type IntakePriority, type IntakeState, type IntakeSource, type WorkKind } from './lib/intake-types'
import { createSignupLimiter, getWaitlistInvite, inviteFromWaitlist, joinWaitlist, listWaitlist, markWaitlistJoined, parseWaitlistInput, removeFromWaitlist } from './lib/waitlist'

const waitlistLimiter = createSignupLimiter()
import { EMPTY_USAGE, summarizeOrgUsage, summarizeProjectUsage, summarizeRunUsage, summarizeUsageForProjects, type UsageSummary } from './lib/run-usage'
import { implementationTaskProgress, readTaskProgress } from './lib/run-resume'
import { isProjectStateFresh, loadProjectStates, markProjectStateStale, saveProjectState } from './lib/project-state'
import { laneForProject } from './lib/board-drop'
import { ACCEPTANCE_FILE, readAcceptance, renderAcceptance, type Acceptance } from './lib/acceptance'
import { acceptanceBasis, describeSummary, summarizeWithProgress, type VerificationSummary } from './lib/verification-summary'
import { IMPLEMENT_RESULT_FILE } from './lib/implement-progress'
import { reapAbandonedJobs, reapStrandedRuns } from './lib/job-reaper'
import { describeGitHubActor, forgetGitHubAppState, githubAppAlive } from './lib/github-app-auth'
import { resolveVersionMetadata } from './lib/version-metadata'

const serverLog = log.child({ mod: 'server' })

assertEnvOrExit('web server')
{
  const problem = roleConfigProblem()
  if (problem) { serverLog.error(problem); process.exit(1) }
  if (spacesRole() !== 'all') serverLog.info('spaces role', { role: spacesRole(), project: workerProjectId() })
}

const srcDir = dirname(fileURLToPath(import.meta.url))
const webDir = join(srcDir, 'web')
const publicDir = join(srcDir, '..', 'public')
const port = Number(process.env.PORT ?? '3000')
const subagentJobs = new Map<string, SubAgentJobRecord>()
// Keep the database schema in step with the code on every boot (idempotent DDL),
// so a new column never surfaces as "column ... does not exist" in the UI.
try {
  await import('./lib/db').then((m) => m.applySchema())
} catch (error) {
  serverLog.error(
    'schema apply failed (continuing; run `bun run db:migrate` manually)',
    error instanceof Error ? error : new Error(String(error)),
  )
}
await ensureFrontendBuilt()
const versionMetadata = resolveVersionMetadata({ packageMetadata })
// Provider keys live in the database, per organization: keys left in the
// environment are imported once into the default organization and scrubbed so
// no tenant inherits them from the process. Routing is warmed per organization.
const bootOrgId = await getDefaultOrgId()
// A project's worker holds no other organization's data: no key import into the default org.
if (!isProjectRole()) await importProviderKeysFromEnv(bootOrgId).catch((error) => serverLog.warn('provider key import failed', { error: error instanceof Error ? error.message : String(error) }))
scrubProviderKeysFromEnv()
// A project worker holds no open LISTEN connection: its traffic would keep the
// platform from putting an idle worker to sleep. Cached keys expire on their own.
if (!isProjectRole()) await listenProviderKeys((orgId) => { void warmModelRouting(orgId, serverLog).catch(() => undefined) }).catch(() => undefined)
// A project's worker checks only its own organization's keys.
void (async () => checkProviderKeys(serverLog, isProjectRole() ? [await orgIdForProject(workerProjectId()!)] : undefined))()
// What each tenant holds after the schema migrated, so an upgraded deployment
// can be checked from its logs without reading the database by hand. Not on a
// project's worker: it reports on its own project only.
if (!isProjectRole()) void (async () => {
  const sql = getDb()
  const rows = await sql<Array<{ slug: string; name: string; teams: number; projects: number; keys: number; integrations: number; oauthApps: number; githubApp: string | null; knowledgeSources: number; users: number }>>`
    SELECT o.slug, o.name,
           (SELECT count(*)::int FROM teams t WHERE t.org_id = o.org_id) AS teams,
           (SELECT count(*)::int FROM projects p JOIN teams t ON t.team_id = p.team_id WHERE t.org_id = o.org_id) AS projects,
           (SELECT count(*)::int FROM provider_keys k WHERE k.org_id = o.org_id) AS keys,
           (SELECT count(*)::int FROM app_integrations a WHERE a.org_id = o.org_id AND a.status = 'connected') AS integrations,
           (SELECT count(*)::int FROM oauth_apps a WHERE a.org_id = o.org_id) AS "oauthApps",
           (SELECT a.config_json->>'appSlug' FROM oauth_apps a WHERE a.org_id = o.org_id AND a.provider = 'github') AS "githubApp",
           (SELECT count(*)::int FROM knowledge_sources s WHERE s.org_id = o.org_id) AS "knowledgeSources",
           (SELECT count(DISTINCT m.user_id)::int FROM team_members m JOIN teams t ON t.team_id = m.team_id WHERE t.org_id = o.org_id) AS users
      FROM organizations o ORDER BY o.created_at ASC
  `
  for (const row of rows) serverLog.info('tenant', { org: row.slug, name: row.name, users: row.users, teams: row.teams, projects: row.projects, providerKeys: row.keys, integrations: row.integrations, appCredentials: row.oauthApps, githubApp: row.githubApp ?? undefined, knowledgeSources: row.knowledgeSources })
  if (!authDisabled()) {
    serverLog.info(resolveGitHubLoginProvider()
      ? 'sign in with GitHub is available for this deployment'
      : 'sign in with GitHub is not set up; people sign in with email and password')
  }
  const [orphans] = await sql<Array<{ projects: number }>>`SELECT count(*)::int AS projects FROM projects WHERE team_id IS NULL`
  if (orphans?.projects) serverLog.warn('projects belong to no team and are unreachable while sign-in is on', { count: orphans.projects })
})().catch((error) => serverLog.warn('tenant report failed', { error: error instanceof Error ? error.message : String(error) }))
// The workspace volume fills with clones, dependencies and worktrees that
// nothing reclaims, and a full volume kills runs mid-stage. Sweep at boot and
// hourly, and say how much room is left.
{
  const housekeeping = async () => {
    const { diskUsage, ensureDiskSpace, formatBytes } = await import('./lib/disk-housekeeping')
    const { workspaceRoot } = await import('./lib/github')
    const root = workspaceRoot()
    const usage = (await ensureDiskSpace(root)) ?? (await diskUsage(root))
    if (usage) serverLog.info('workspace volume', { free: formatBytes(usage.freeBytes), total: formatBytes(usage.totalBytes), used: `${Math.round((1 - usage.freeRatio) * 100)}%` })
  }
  // The web role has no workspace disk; each project worker sweeps its own.
  if (!isWebRole()) {
    void housekeeping().catch((error) => serverLog.warn('workspace housekeeping failed', { error: error instanceof Error ? error.message : String(error) }))
    setInterval(() => { void housekeeping().catch(() => undefined) }, 60 * 60_000)
  }
}
// A worker killed mid-flight leaves its job claimed for ever, which blocks the
// whole project. Workers sweep for those, but a project whose worker never
// spawned has nobody to sweep for it, so the server sweeps too.
{
  const sweep = () => reapAbandonedJobs().then(() => reapStrandedRuns())
    .catch((error) => serverLog.warn('abandoned job sweep failed', { error: error instanceof Error ? error.message : String(error) }))
  // A release outlives the run that approved it; Railway is asked until it settles.
  const releases = () => import('./lib/deployment').then((m) => m.reconcileInFlightDeployments())
    .catch((error) => serverLog.warn('release reconciliation failed', { error: error instanceof Error ? error.message : String(error) }))
  if (!isProjectRole()) {
    void sweep()
    setInterval(() => { void sweep(); void releases() }, 60_000)
  }
}
// Older projects get their readable code (TEAM-N) on first boot after the upgrade.
if (!isProjectRole()) void ensureProjectCodes().then((n) => { if (n > 0) serverLog.info('assigned project codes', { count: n }) }).catch((error) => serverLog.warn('project code backfill failed', { error: error instanceof Error ? error.message : String(error) }))
// Intents live in the database; the first boot with it imports every project's
// intent directories (later syncs happen after each stage and each action).
void (async () => {
  const { listProjects, listRepos, pickRunnableRepo } = await import('./lib/project-registry')
  const { syncProjectIntentsQuietly } = await import('./lib/intent-store')
  // The files live with the project's worker: the web role imports nothing, a
  // project worker imports only its own project.
  if (isWebRole()) return
  const own = isProjectRole() ? await projGet(workerProjectId()!) : undefined
  for (const project of isProjectRole() ? (own ? [own] : []) : await listProjects()) {
    const primary = pickRunnableRepo(await listRepos(project.projectId))
    await syncProjectIntentsQuietly(project.projectId, primary?.localPath, 'import')
  }
})().catch((error) => serverLog.warn('intent import failed', { error: error instanceof Error ? error.message : String(error) }))
// Knowledge imports run inside this process; ones cut off by the last restart
// must not look like they are still running.
// Intake sync and outbound delivery (012) are organization-wide, so they run in
// this always-up service, never in a project's worker (specs/014-project-workers).
if (!isProjectRole()) {
  setInterval(() => {
    void import('./lib/intake-connectors').then((m) => m.runIntakeSync())
      .then(() => import('./lib/intake-flows')).then((m) => m.runIntakeFlows())
      .then(() => runIntakeAutopilot())
      .catch((error) => serverLog.warn('intake sync failed', { error: error instanceof Error ? error.message : String(error) }))
  }, intakeSyncIntervalMs())
  setInterval(() => {
    void import('./lib/outbound-deliver').then((m) => m.drainOutbound())
      .catch((error) => serverLog.warn('outbound drain failed', { error: error instanceof Error ? error.message : String(error) }))
  }, outboundDrainIntervalMs())
}
// The web role wakes each project's worker as its work is queued (phase 3).
if (isWebRole() || (!isProjectRole() && workerPlatform())) void startWakeScheduler().catch((error) => serverLog.warn('wake scheduler failed to start', { error: error instanceof Error ? error.message : String(error) }))
// ...and moves idle workers to its own version (phase 4); a worker reports its version as it starts.
if (isWebRole() || (!isProjectRole() && workerPlatform())) startRolloutLoop()
// ...and, where the platform does not sleep idle services itself (Kubernetes), stops idle workers.
if (isWebRole() || (!isProjectRole() && workerPlatform())) void import('./lib/worker-sleep').then((m) => m.startSleepLoop())
// Arize Phoenix on Railway, when PHOENIX_AUTO_PROVISION=1 (lib/phoenix-provision.ts).
if (!isProjectRole()) {
  void import('./lib/phoenix-provision').then((m) => m.ensurePhoenix())
    // Then the annotation configs Spaces writes (run status, cost, people's decisions).
    .then(() => import('./lib/phoenix-annotations')).then((m) => m.ensureAnnotationConfigs())
}
// Moves run in this process: any left in progress were cut off by the restart.
if (!isProjectRole()) void failInterruptedMigrations().catch((error) => serverLog.warn('clearing interrupted moves failed', { error: error instanceof Error ? error.message : String(error) }))
if (isProjectRole()) void reportWorkerVersion(workerProjectId()!).catch((error) => serverLog.warn('reporting the worker version failed', { error: error instanceof Error ? error.message : String(error) }))
// A new project's worker runs the wizard's bootstrap (governing workspace and
// onboarding) once, the first time it starts.
if (isProjectRole()) {
  void (async () => {
    const projectId = workerProjectId()!
    const bootstrap = await takeWorkerBootstrap(projectId)
    if (!bootstrap) {
      await markInterruptedSetups(projectId)
      return
    }
    const project = await projGet(projectId)
    if (project) await bootstrapProjectWorkspace(project, bootstrap)
    serverLog.info('project worker bootstrapped', { projectId })
  })().catch((error) => serverLog.warn('project worker bootstrap failed', { error: error instanceof Error ? error.message : String(error) }))
}
if (spacesRole() === 'all') void markInterruptedSetups().catch(() => undefined)
if (!isProjectRole()) void recoverInterruptedImports().then((n) => { if (n > 0) serverLog.warn('marked interrupted knowledge imports as failed', { count: n }) }).catch(() => undefined)
// Keep the GitHub repository catalog fresh (on boot when connected, then every 6h).
{
  const syncCatalog = async () => {
    for (const org of await listOrganizations().catch(() => [])) {
      await syncGitHubRepoCatalog(org.orgId).catch((error) => {
        if (!(error instanceof GitHubNotConnectedError)) serverLog.warn('GitHub catalog sync failed', { org: org.slug, error: error instanceof Error ? error.message : String(error) })
      })
    }
  }
  if (!isProjectRole()) {
    void syncCatalog()
    setInterval(() => { void syncCatalog() }, 6 * 60 * 60_000)
  }
}

// Queries still in flight when the pool closes are part of shutting down, not a crash.
ignoreShutdownDbErrors((reason) => serverLog.error('unhandled rejection', reason instanceof Error ? reason : new Error(String(reason))))

const server = Bun.serve({
  port,
  // A project worker is reached over Railway's private network: HOST=:: listens on IPv6 too.
  ...(process.env.HOST?.trim() ? { hostname: process.env.HOST.trim() } : {}),
  idleTimeout: 0,
  async fetch(req) {
    try {
      return await route(req)
    } catch (error) {
      return sendJson(500, {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },
})

serverLog.info('spaces web UI running', { url: `http://localhost:${server.port}`, port: server.port })
serverLog.info('serving frontend assets', { publicDir })

let shuttingDown = false
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  serverLog.info('shutdown signal received', { signal })
  try {
    server.stop(true)
    await import('./lib/tracing').then((m) => m.flushTracing())
    await closeDb()
    serverLog.info('shutdown complete')
    process.exit(0)
  } catch (err) {
    serverLog.error('shutdown error', err instanceof Error ? err : new Error(String(err)))
    process.exit(1)
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

async function route(req: Request): Promise<Response> {
  const method = req.method ?? 'GET'
  const url = new URL(req.url)
  // Behind a TLS-terminating proxy the public scheme/host differ from req.url.
  const origin = publicOrigin(req, url)

  if (method === 'GET' && url.pathname === '/') {
    const html = await readFile(join(webDir, 'index.html'), 'utf8')
    // Signed-out visits (and crawlers) get the landing page's text in the HTML;
    // signed-in ones go straight to the app without it flashing first.
    return sendHtml(200, readCookie(req, SESSION_COOKIE) ? withScreenCounts(html, origin) : withAnalytics(landingHtml(html, origin), true))
  }

  if (method === 'GET' && url.pathname === '/count') return counterPage(origin)

  if (method === 'GET' && url.pathname === '/privacy') return sendHtml(200, withAnalytics(await readFile(join(webDir, 'privacy.html'), 'utf8')))

  // The blog: post pages built from docs/blog (lib/blog.ts); the index and RSS
  // list only posts whose date has come, so scheduled posts appear on their day.
  if (method === 'GET' && (url.pathname === '/blog/rss.xml' || /^\/blog(\/[a-z0-9-]*)?\/?$/.test(url.pathname))) {
    const blog = await import('./lib/blog')
    const posts = blog.publishedPosts(await Bun.file(join(publicDir, 'blog', 'posts.json')).json().catch(() => []) as import('./lib/blog').PostSummary[])
    const cache = { 'cache-control': 'public, max-age=300' }
    if (url.pathname === '/blog/rss.xml') return new Response(blog.renderRss(posts), { headers: { 'content-type': 'application/rss+xml; charset=utf-8', ...cache } })
    const slug = url.pathname.replace(/^\/blog\/?/, '').replace(/\/$/, '')
    if (!slug) return new Response(withAnalytics(blog.renderIndex(posts)), { headers: { 'content-type': 'text/html; charset=utf-8', ...cache } })
    const file = Bun.file(join(publicDir, 'blog', `${slug}.html`))
    if (posts.some((p) => p.slug === slug) && await file.exists()) return new Response(withAnalytics(await file.text()), { headers: { 'content-type': 'text/html; charset=utf-8', ...cache } })
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  }

  if (method === 'GET' && (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml' || url.pathname === '/llms.txt')) {
    const posts = url.pathname === '/sitemap.xml' ? (await import('./lib/blog')).publishedPosts(await Bun.file(join(publicDir, 'blog', 'posts.json')).json().catch(() => []) as Array<{ slug: string; date: string }>) : []
    const body = url.pathname === '/robots.txt' ? robotsTxt(origin) : url.pathname === '/sitemap.xml' ? sitemapXml(origin, posts) : llmsTxt(origin)
    const type = url.pathname === '/sitemap.xml' ? 'application/xml' : 'text/plain'
    return new Response(body, { status: 200, headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'public, max-age=3600' } })
  }

  if (method === 'GET' && url.pathname === '/health') {
    return sendJson(200, { ok: true })
  }

  // A project worker answers only the web service (internal token), and only
  // for its own project. It has no public domain; this is defence in depth.
  if (isProjectRole()) {
    if (!hasInternalToken(req)) return sendJson(404, { error: 'Not found.' })
    if (url.pathname.startsWith('/internal/')) return internalRoute(req, method, url)
    // Only its own project's work: the web service forwards project routes and
    // runs here; organization-level routes (keys, knowledge, intake, admin) are
    // never served by a project's worker.
    if (!/^\/api\/(projects\/[^/]+(\/|$)|runs(\/|$))/.test(url.pathname) || /^\/api\/projects\/by-code\//.test(url.pathname)) {
      return sendJson(404, { error: "Not found: this worker serves only its project." })
    }
  }
  // Moving a project (phase 5): the shared service serves its copy of a project
  // to that project's worker, on the private network, with the internal token.
  if (url.pathname.startsWith('/internal/migrate/')) {
    if (!hasInternalToken(req)) return sendJson(404, { error: 'Not found.' })
    return migrateExportRoute(method, url) ?? sendJson(404, { error: 'Not found.' })
  }

  if (method === 'GET' && url.pathname === '/api/version') {
    return sendJson(200, versionMetadata)
  }

  // ---- Slack inbound (signature-authenticated; no session) ----
  // The raw body is verified against the org's sealed signing secret before any
  // side effect. A missing secret means Slack inbound is not configured and the
  // endpoints fail closed.
  if (method === 'POST' && (url.pathname === '/api/slack/events' || url.pathname === '/api/slack/interactions' || url.pathname === '/api/slack/commands')) {
    const body = await req.text().catch(() => '')
    const authResult = await authenticateSlackRequest({ timestamp: req.headers.get('x-slack-request-timestamp'), signature: req.headers.get('x-slack-signature'), body })
    if (!authResult.ok || !authResult.orgId) {
      serverLog.warn('slack inbound refused', { path: url.pathname, reason: authResult.reason })
      return sendJson(authResult.reason === 'not_configured' ? 503 : 401, { error: authResult.reason ?? 'bad_signature', code: authResult.reason ?? 'bad_signature' })
    }
    const payload = parseSlackBody(body, req.headers.get('content-type'))
    if (!payload) return sendJson(400, { error: 'Malformed Slack payload.' })
    if (url.pathname === '/api/slack/events') {
      const result = await handleSlackEvent(authResult.orgId, payload)
      return sendJson(result.status, result.body)
    }
    if (url.pathname === '/api/slack/commands') {
      const result = await handleSlackCommand(authResult.orgId, payload)
      return sendJson(result.status, result.body)
    }
    const result = await handleSlackInteraction(authResult.orgId, payload)
    return sendJson(result.status, result.body)
  }

  // Older project links used /p/<code>; send them to /spaces/<code>.
  if (method === 'GET' && url.pathname.startsWith('/p/')) {
    return Response.redirect(`${origin}/spaces/${url.pathname.slice('/p/'.length)}${url.search}`, 301)
  }

  // Client-side routes (sign-in page, invite acceptance, project pages, approval links) load the SPA shell.
  if (method === 'GET' && (url.pathname === '/login' || url.pathname.startsWith('/invite/') || url.pathname.startsWith('/join/') || url.pathname.startsWith('/spaces/') || url.pathname.startsWith('/teams/') || url.pathname.startsWith('/approvals/') || url.pathname.startsWith('/integrations/') || url.pathname.startsWith('/intake') || url.pathname.startsWith('/outbound') || url.pathname.startsWith('/slack-link/') || url.pathname === '/organization')) {
    const html = await readFile(join(webDir, 'index.html'), 'utf8')
    return sendHtml(200, readCookie(req, SESSION_COOKIE) ? withScreenCounts(html, origin) : html)
  }

  // ---- Authentication -------------------------------------------------------
  // Sessions are HttpOnly cookies; only their hash is stored. AUTH_DISABLED=1
  // keeps the old open behaviour for single-user local development.

  const isApi = url.pathname.startsWith('/api/')
  let auth: AuthContext | undefined = isApi || url.pathname.startsWith('/api') ? await authenticate(req).catch(() => undefined) : undefined

  /**
   * Endpoints a browser reaches without a session: starting GitHub sign-in and
   * every provider callback, which arrives straight from the provider. Both
   * carry a one-time state, and the callback takes the organization from that
   * state rather than from the caller.
   */
  const isPublicOAuth = method === 'GET' && (
    /^\/api\/oauth\/[^/]+\/callback$/.test(url.pathname) ||
    (url.pathname === '/api/oauth/github/authorize' && url.searchParams.get('mode') === 'login')
  )

  // An account that belongs to no team has no tenant: nothing beyond its own
  // session, team creation and invites is visible until it joins or creates one.
  if (auth && auth.teams.length === 0 && isApi && !isPublicOAuth && !/^\/api\/(auth|me|teams|invites)(\/|$)/.test(url.pathname)) {
    return sendJson(403, { error: 'You are not in a team yet. Create one or accept an invite first.', code: 'no_team' })
  }
  /** The caller's organization (tenant): the active team's, or the default one when sign-in is disabled. */
  const orgIdOf = async (): Promise<string> => auth?.orgId ?? (await getDefaultOrgId())
  /** The deployment's super admin runs it: the waitlist is theirs (lib/auth.ts isSuperAdmin). */
  const isSiteAdmin = async (): Promise<boolean> => {
    if (authDisabled()) return true
    if (!auth) return false
    return isSuperAdmin(auth.user)
  }

  if (method === 'GET' && url.pathname === '/api/auth/status') {
    const statusOrg = await getDefaultOrgId()
    // Sign-in belongs to the deployment, not to a tenant: it has its own GitHub app.
    const githubLogin = Boolean(resolveGitHubLoginProvider())
    return sendJson(200, { authEnabled: !authDisabled(), needsBootstrap: (await countUsers()) === 0, githubLogin, openRegistration: process.env.OPEN_REGISTRATION === '1', defaultModel: await defaultModel(statusOrg), modelsReady: (await configuredProvidersFor(statusOrg)).length > 0 })
  }

  if (method === 'POST' && url.pathname === '/api/auth/register') {
    const body = await readJson<{ email?: string; password?: string; name?: string; inviteToken?: string; waitlistToken?: string; organizationName?: string }>(req)
    const email = body.email?.trim()
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendJson(400, { error: 'A valid email is required.' })
    if (!body.password || body.password.length < 10) return sendJson(400, { error: 'Password must be at least 10 characters.' })
    if (await getUserByEmail(email)) return sendJson(409, { error: 'An account with this email already exists. Sign in instead.' })
    const first = (await countUsers()) === 0
    const invite = body.inviteToken ? await getInviteByToken(body.inviteToken) : undefined
    // A join link from the waitlist: registers that email into its own organization.
    const waitlisted = !invite && body.waitlistToken ? await getWaitlistInvite(body.waitlistToken) : undefined
    if (body.waitlistToken && !invite && !waitlisted) return sendJson(403, { error: 'This join link is invalid, expired or already used.' })
    if (waitlisted && waitlisted.email !== email.toLowerCase()) {
      return sendJson(400, { error: `This join link was issued to ${waitlisted.email}; register with that address.` })
    }
    // Registration is open only for the very first user, with a valid invite or join link, or when OPEN_REGISTRATION=1.
    if (!first && !invite && !waitlisted && process.env.OPEN_REGISTRATION !== '1') {
      return sendJson(403, { error: body.inviteToken ? 'This invite link is invalid, expired or already used.' : 'Registration is by invitation. Join the waitlist on the home page, or ask a team owner or admin for an invite link.' })
    }
    // Check the invite before creating anything, so a mismatched email does not leave a stray account.
    if (invite && invite.email.toLowerCase() !== email.toLowerCase()) {
      return sendJson(400, { error: `This invite was issued to ${invite.email}; register with that address to accept it.` })
    }
    const user = await createUser({ email, name: body.name?.trim() || email.split('@')[0]!, password: body.password })
    let teamId: string | undefined
    if (invite) teamId = (await acceptInvite(body.inviteToken!, user)).teamId
    // Without an invite the account starts its own organization (the first one adopts anything from before tenancy).
    else teamId = (await bootstrapOrganization(user, { organizationName: body.organizationName, adoptLegacy: first })).team.teamId
    if (waitlisted) await markWaitlistJoined(waitlisted.entryId)
    const { token } = await createSession(user.userId, req, teamId)
    return new Response(JSON.stringify({ ok: true, user, bootstrapped: first }), { status: 201, headers: { 'content-type': 'application/json', 'set-cookie': sessionCookie(token, req) } })
  }

  if (method === 'POST' && url.pathname === '/api/auth/login') {
    const body = await readJson<{ email?: string; password?: string; inviteToken?: string }>(req)
    if (!body.email || !body.password) return sendJson(400, { error: 'Email and password are required.' })
    const user = await verifyPassword(body.email, body.password)
    if (!user) return sendJson(401, { error: 'Invalid email or password.' })
    let teamId: string | undefined
    if (body.inviteToken) {
      try { teamId = (await acceptInvite(body.inviteToken, user)).teamId } catch (error) { return sendJson(400, { error: error instanceof Error ? error.message : String(error) }) }
    }
    const { token } = await createSession(user.userId, req, teamId)
    return new Response(JSON.stringify({ ok: true, user }), { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': sessionCookie(token, req) } })
  }

  if (method === 'POST' && url.pathname === '/api/auth/logout') {
    const token = readCookie(req, SESSION_COOKIE)
    if (token) await deleteSession(token).catch(() => undefined)
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': clearSessionCookie() } })
  }

  // Waitlist signup from the landing page: public, rate-limited per IP, and the
  // answer is the same whether or not the email was already on the list.
  if (method === 'POST' && url.pathname === '/api/waitlist') {
    const body = await readJson<Record<string, unknown>>(req)
    // A field people never see: a bot that fills it in gets a quiet "thanks".
    if (typeof body.website === 'string' && body.website.trim()) return sendJson(200, { ok: true })
    const parsed = parseWaitlistInput(body)
    if (!parsed.ok) return sendJson(400, { error: parsed.error })
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || server.requestIP(req)?.address || 'unknown'
    if (!waitlistLimiter(ip)) return sendJson(429, { error: 'Too many signups from here. Try again in a few minutes.' })
    const { created, entry } = await joinWaitlist(parsed.input)
    if (created) {
      serverLog.info('waitlist signup', { entryId: entry.entryId })
      void import('./lib/slack').then((m) => m.notifyWaitlistSignup(entry)).catch(() => undefined)
    }
    return sendJson(200, { ok: true })
  }

  // Join-link preview (public: the person is not signed in yet).
  if (method === 'GET' && /^\/api\/waitlist\/join\/[^/]+$/.test(url.pathname)) {
    const entry = await getWaitlistInvite(decodeURIComponent(url.pathname.split('/')[4]!))
    if (!entry) return sendJson(404, { error: 'This join link is invalid, expired or already used.' })
    return sendJson(200, { email: entry.email, name: entry.name, company: entry.company })
  }

  // Invite preview is public (the invitee is not signed in yet); acceptance needs a session.
  if (method === 'GET' && /^\/api\/invites\/[^/]+$/.test(url.pathname)) {
    const invite = await getInviteByToken(decodeURIComponent(url.pathname.split('/')[3]!))
    if (!invite) return sendJson(404, { error: 'This invite link is invalid, expired or already used.' })
    return sendJson(200, { email: invite.email, role: invite.role, teamName: invite.teamName, teamSlug: invite.teamSlug, expiresAt: invite.expiresAt })
  }

  const isApprovalApi = /^\/api\/approvals\/[^/]+$/.test(url.pathname)
  if (isApi && !authDisabled() && !auth && !isPublicOAuth && !isApprovalApi) {
    // An artifact link opened from a pull request, Slack or Jira: sign in, then come back to it.
    if (method === 'GET' && /^\/api\/projects\/[^/]+\/artifact$/.test(url.pathname) && (req.headers.get('accept') ?? '').includes('text/html')) {
      return new Response(null, { status: 302, headers: { location: `/login?return=${encodeURIComponent(url.pathname + url.search)}` } })
    }
    return sendJson(401, { error: 'Sign in required.', code: 'unauthenticated' })
  }

  if (method === 'GET' && url.pathname === '/api/me') {
    const meOrg = await orgIdOf()
    const modelsReady = (await configuredProvidersFor(meOrg)).length > 0
    const organization = await getOrganization(meOrg).catch(() => undefined)
    if (!auth) return sendJson(200, { authEnabled: false, user: null, teams: [], activeTeam: null, organization: organization ?? null, org: await getOrgMemory(meOrg), defaultModel: await defaultModel(meOrg), modelsReady, siteAdmin: await isSiteAdmin() })
    return sendJson(200, { authEnabled: true, user: auth.user, teams: auth.teams, activeTeam: auth.activeTeam ?? null, organization: organization ?? null, org: await getOrgMemory(meOrg), defaultModel: await defaultModel(meOrg), modelsReady, siteAdmin: await isSiteAdmin() })
  }

  // ---- Waitlist (the deployment's; managed by its super admin) ----

  if (url.pathname === '/api/admin/waitlist' || url.pathname.startsWith('/api/admin/waitlist/')) {
    if (!(await isSiteAdmin())) return sendJson(403, { error: 'Only the deployment\'s super admin manages the waitlist.' })
    if (method === 'GET' && url.pathname === '/api/admin/waitlist') return sendJson(200, { entries: await listWaitlist() })
    const invitePath = /^\/api\/admin\/waitlist\/([^/]+)\/invite$/.exec(url.pathname)
    if (method === 'POST' && invitePath) {
      const issued = await inviteFromWaitlist(decodeURIComponent(invitePath[1]!), auth?.user.userId ?? null)
      if (!issued) return sendJson(404, { error: 'Not on the waitlist, or already joined.' })
      serverLog.info('waitlist invite issued', { entryId: issued.entry.entryId, by: auth?.user.email })
      return sendJson(200, { entry: issued.entry, link: `${origin}/join/${issued.token}` })
    }
    const entryPath = /^\/api\/admin\/waitlist\/([^/]+)$/.exec(url.pathname)
    if (method === 'DELETE' && entryPath) {
      return (await removeFromWaitlist(decodeURIComponent(entryPath[1]!))) ? sendJson(200, { ok: true }) : sendJson(404, { error: 'Not on the waitlist.' })
    }
    return sendJson(404, { error: 'Not found.' })
  }

  // ---- Project workers (specs/014-project-workers; the deployment's super admin) ----
  if (url.pathname === '/api/admin/workers' || url.pathname.startsWith('/api/admin/workers/')) {
    if (!(await isSiteAdmin())) return sendJson(403, { error: "Only the deployment's super admin manages project workers." })
    if (method === 'GET' && url.pathname === '/api/admin/workers') {
      return sendJson(200, { role: spacesRole(), platform: workerPlatform()?.kind ?? null, problem: workerPlatformProblem() ?? null, workers: await listProjectWorkers(), projects: await getDb()<Array<{ projectId: string; name: string; code: string | null }>>`SELECT project_id AS "projectId", name, code FROM projects WHERE archived_at IS NULL ORDER BY name`, version: runningVersion(), awake: await awakeProjects(), maxAwake: maxAwakeWorkers(), waiting: await capWaiting() })
    }
    if (method === 'POST' && url.pathname === '/api/admin/workers/check') {
      const body = await readJson<{ probe?: boolean }>(req).catch(() => ({} as { probe?: boolean }))
      const result = await checkProvisioner({ probe: body.probe === true })
      serverLog.info('provisioner check', { by: auth?.user.email, probe: body.probe === true, canRead: result.canRead, canCreate: result.canCreate })
      return sendJson(200, result)
    }
    const provisionPath = /^\/api\/admin\/workers\/([0-9a-f-]{36})\/provision$/.exec(url.pathname)
    if (method === 'POST' && provisionPath) {
      if (!workerPlatform()) return sendJson(409, { error: workerPlatformProblem() ?? 'Project workers are not set up.' })
      try {
        return sendJson(200, await provisionProjectWorker(provisionPath[1]!))
      } catch (error) {
        return sendJson(502, { error: error instanceof Error ? error.message : String(error) })
      }
    }
    // Moving existing projects (phase 5): a copy (dry run), the move, and back.
    const movePath = /^\/api\/admin\/workers\/([0-9a-f-]{36})\/(copy|move|move-back)$/.exec(url.pathname)
    if (method === 'POST' && movePath) {
      if (isProjectRole()) return sendJson(409, { error: 'Projects are moved from the shared service.' })
      if (!workerPlatform()) return sendJson(409, { error: workerPlatformProblem() ?? 'Project workers are not set up.' })
      const projectId = movePath[1]!
      const action = movePath[2]!
      if (await migrationInProgress(projectId)) return sendJson(409, { error: 'A copy or move is already running for this project. Wait for it to finish.' })
      // It takes minutes: answer now, and let the page follow migration_state.
      const work = action === 'move-back' ? moveProjectBack(projectId) : moveProjectToWorker(projectId, { activate: action === 'move' })
      void work.then(() => forgetRemoteProject(projectId)).catch((error) => serverLog.warn('moving the project failed', { projectId, action, error: error instanceof Error ? error.message : String(error) }))
      serverLog.info('project move started', { projectId, action, by: auth?.user.email })
      return sendJson(202, { ok: true, action })
    }
    const workerPath = /^\/api\/admin\/workers\/([0-9a-f-]{36})$/.exec(url.pathname)
    if (method === 'DELETE' && workerPath) {
      const worker = await getProjectWorker(workerPath[1]!)
      if (!worker) return sendJson(404, { error: 'This project has no worker.' })
      await removeProjectWorker(worker)
      return sendJson(200, { ok: true })
    }
    return sendJson(404, { error: 'Not found.' })
  }

  if (method === 'POST' && url.pathname === '/api/me/team' && auth) {
    const body = await readJson<{ teamId?: string }>(req)
    const team = auth.teams.find((t) => t.teamId === body.teamId)
    if (!team) return sendJson(404, { error: 'You are not a member of that team.' })
    await setActiveTeam(auth.sessionId, team.teamId)
    return sendJson(200, { activeTeam: team })
  }

  if (method === 'POST' && /^\/api\/invites\/[^/]+\/accept$/.test(url.pathname) && auth) {
    try {
      const team = await acceptInvite(decodeURIComponent(url.pathname.split('/')[3]!), auth.user)
      await setActiveTeam(auth.sessionId, team.teamId)
      return sendJson(200, { team, teams: await listTeamsForUser(auth.user.userId) })
    } catch (error) {
      return sendJson(400, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  // ---- Teams ("spaces"): each owns projects, memory and knowledge defaults ----

  const teamRole = (teamId: string): TeamRole | undefined => auth?.teams.find((t) => t.teamId === teamId)?.role
  const requireOrgAdmin = (message: string) => {
    if (authDisabled()) return null
    return !auth || !auth.teams.some((t) => t.orgId === auth.orgId && roleAtLeast(t.role, 'admin')) ? sendJson(403, { error: message }) : null
  }
  const requireProjectRole = (project: { teamId?: string | null } | undefined, needed: TeamRole, message: string) => {
    if (!auth || !project?.teamId) return null
    const role = teamRole(project.teamId)
    // Not a member of the owning team at all: nothing about the project is visible.
    if (!role) return sendJson(403, { error: 'This project belongs to a team you are not a member of.' })
    return roleAtLeast(role, needed) ? null : sendJson(403, { error: message })
  }
  /** Runs are reachable only through their project's team. */
  const requireRunAccess = async (row: RunRow, needed: TeamRole, message: string) => {
    if (!auth) return null
    const project = row.projectId ? await projGet(row.projectId) : await import('./lib/project-registry').then((m) => m.getProjectBySlug(row.projectNamespace))
    if (!project) return sendJson(403, { error: 'This run belongs to a project you cannot access.' })
    return requireProjectRole(project, needed, message)
  }

  if (method === 'GET' && url.pathname === '/api/teams' && auth) {
    return sendJson(200, { teams: auth.teams, activeTeam: auth.activeTeam ?? null })
  }

  if (method === 'POST' && url.pathname === '/api/teams' && auth) {
    const body = await readJson<{ name?: string }>(req)
    if (!body.name?.trim()) return sendJson(400, { error: 'Team name is required.' })
    // A new team joins the caller's organization; an account without one starts its own.
    const orgId = auth.orgId ?? (await createOrganization({ name: `${auth.user.name.split(' ')[0] || auth.user.email.split('@')[0]}'s organization`, createdBy: auth.user.userId })).orgId
    const team = await createTeam({ name: body.name, createdBy: auth.user.userId, orgId })
    await setActiveTeam(auth.sessionId, team.teamId)
    return sendJson(201, { team, teams: await listTeamsForUser(auth.user.userId) })
  }

  if (/^\/api\/teams\/[0-9a-f-]{36}(\/|$)/.test(url.pathname) && auth) {
    const teamId = url.pathname.split('/')[3]!
    const role = teamRole(teamId)
    if (!role) return sendJson(403, { error: 'You are not a member of this team.' })
    const rest = url.pathname.slice(`/api/teams/${teamId}`.length)
    const requireRole = (needed: TeamRole) => (roleAtLeast(role, needed) ? null : sendJson(403, { error: `This action needs the ${needed} role.` }))

    if (method === 'GET' && rest === '') {
      const team = await getTeam(teamId)
      return sendJson(200, { team, role, members: await listMembers(teamId), invites: roleAtLeast(role, 'admin') ? await listInvites(teamId) : [], memory: await getTeamMemory(teamId) })
    }
    if (method === 'PATCH' && rest === '') {
      const denied = requireRole('admin'); if (denied) return denied
      const body = await readJson<{ name?: string }>(req)
      if (body.name?.trim()) await renameTeam(teamId, body.name)
      return sendJson(200, { team: await getTeam(teamId) })
    }
    if (method === 'GET' && rest === '/members') return sendJson(200, { members: await listMembers(teamId) })
    // Every project of the team, archived ones included, for the team page.
    if (method === 'GET' && rest === '/projects') return sendJson(200, { projects: await projList(teamId) })
    if (method === 'PATCH' && /^\/members\/[0-9a-f-]{36}$/.test(rest)) {
      const denied = requireRole('admin'); if (denied) return denied
      const userId = rest.split('/')[2]!
      const body = await readJson<{ role?: TeamRole }>(req)
      if (!body.role || !['owner', 'admin', 'member', 'viewer'].includes(body.role)) return sendJson(400, { error: 'role must be owner, admin, member or viewer.' })
      if (body.role === 'owner' && role !== 'owner') return sendJson(403, { error: 'Only an owner can make someone an owner.' })
      try { await setMemberRole(teamId, userId, body.role) } catch (error) { return sendJson(409, { error: error instanceof Error ? error.message : String(error) }) }
      return sendJson(200, { members: await listMembers(teamId) })
    }
    if (method === 'DELETE' && /^\/members\/[0-9a-f-]{36}$/.test(rest)) {
      const userId = rest.split('/')[2]!
      if (userId !== auth.user.userId) { const denied = requireRole('admin'); if (denied) return denied }
      try { await removeMember(teamId, userId, auth.user.userId) } catch (error) { return sendJson(409, { error: error instanceof Error ? error.message : String(error) }) }
      return sendJson(200, { members: await listMembers(teamId) })
    }
    if (method === 'GET' && rest === '/invites') {
      const denied = requireRole('admin'); if (denied) return denied
      return sendJson(200, { invites: await listInvites(teamId) })
    }
    if (method === 'POST' && rest === '/invites') {
      const denied = requireRole('admin'); if (denied) return denied
      const body = await readJson<{ email?: string; role?: InviteRole }>(req)
      if (!body.email?.trim()) return sendJson(400, { error: 'email is required.' })
      const inviteRole: InviteRole = body.role && ['admin', 'member', 'viewer'].includes(body.role) ? body.role : 'member'
      const { invite, token } = await createInvite({ teamId, email: body.email, role: inviteRole, invitedBy: auth.user.userId })
      // No mail server: the inviter shares this link. It only works for the invited email.
      return sendJson(201, { invite, link: `${origin}/invite/${token}`, invites: await listInvites(teamId) })
    }
    if (method === 'DELETE' && /^\/invites\/[0-9a-f-]{36}$/.test(rest)) {
      const denied = requireRole('admin'); if (denied) return denied
      await revokeInvite(teamId, rest.split('/')[2]!)
      return sendJson(200, { invites: await listInvites(teamId) })
    }
    if (method === 'GET' && rest === '/memory') return sendJson(200, await getTeamMemory(teamId))
    if (method === 'PUT' && rest === '/memory') {
      const denied = requireRole('member'); if (denied) return denied
      const body = await readJson<{ text?: string; manualText?: string }>(req)
      await updateTeamMemory(teamId, body.manualText ?? body.text ?? '')
      return sendJson(200, await getTeamMemory(teamId))
    }
    if (method === 'GET' && rest === '/knowledge') return sendJson(200, { config: (await getTeam(teamId))?.knowledgeJson ?? {} })
    if (method === 'PUT' && rest === '/knowledge') {
      const denied = requireRole('admin'); if (denied) return denied
      const body = await readJson<Record<string, unknown>>(req)
      await updateTeamKnowledge(teamId, body)
      return sendJson(200, { config: body })
    }
    return sendJson(404, { error: 'Not found.' })
  }

  // ---- Organization: memory shared by every team (owners/admins edit) ----

  if (method === 'GET' && url.pathname === '/api/org/memory') {
    return sendJson(200, await getOrgMemory(await orgIdOf()))
  }
  if (method === 'PUT' && url.pathname === '/api/org/memory') {
    const denied = requireOrgAdmin('Only team owners or admins can edit organization memory.'); if (denied) return denied
    const body = await readJson<{ name?: string; text?: string; manualText?: string }>(req)
    await updateOrgMemory(await orgIdOf(), { name: body.name?.trim() || undefined, manualText: body.manualText ?? body.text })
    return sendJson(200, await getOrgMemory(await orgIdOf()))
  }

  // ---- Organization: AI data guardrails (owners/admins change them) ----

  if (method === 'GET' && url.pathname === '/api/org/guardrails') {
    const { loadGuardPolicy } = await import('./lib/guardrails-policy')
    return sendJson(200, { policy: await loadGuardPolicy(await orgIdOf()) })
  }
  if (method === 'PUT' && url.pathname === '/api/org/guardrails') {
    const denied = requireOrgAdmin('Only team owners or admins can change the AI data guardrails.'); if (denied) return denied
    const body = await readJson<{ mode?: string; allow?: string[] }>(req)
    const { GUARD_MODES } = await import('./lib/guardrails')
    if (body.mode !== undefined && !GUARD_MODES.includes(body.mode as never)) return sendJson(400, { error: `mode must be one of ${GUARD_MODES.join(', ')}.` })
    const { loadGuardPolicy, saveGuardPolicy } = await import('./lib/guardrails-policy')
    const orgId = await orgIdOf()
    const current = await loadGuardPolicy(orgId)
    const policy = await saveGuardPolicy(orgId, { mode: body.mode ?? current.mode, allow: body.allow ?? current.allow })
    serverLog.info('AI data guardrails changed', { orgId, mode: policy.mode, allow: policy.allow.length, by: auth?.user.email ?? 'local' })
    return sendJson(200, { policy })
  }

  // ---- LLM provider keys (organization-level, encrypted) ----

  if (method === 'GET' && url.pathname === '/api/org/provider-keys') {
    const denied = requireOrgAdmin('Only team owners or admins can view provider keys.'); if (denied) return denied
    return sendJson(200, { keys: await listProviderKeys(await orgIdOf()) })
  }
  if (/^\/api\/org\/provider-keys\/[a-z]+(\/verify)?$/.test(url.pathname) && (method === 'PUT' || method === 'DELETE' || method === 'POST')) {
    const parts = url.pathname.split('/')
    const provider = parts[4]!
    if (!isProviderId(provider)) return sendJson(404, { error: `Unknown provider "${provider}".` })
    const denied = requireOrgAdmin('Only team owners or admins can manage provider keys.'); if (denied) return denied
    const orgId = await orgIdOf()
    try {
      if (method === 'DELETE') {
        await deleteProviderKey(orgId, provider)
        serverLog.info('provider key removed', { provider, by: auth?.user.email ?? 'local' })
      } else if (method === 'POST' && parts[5] === 'verify') {
        const result = await reverifyProviderKey(orgId, provider)
        return sendJson(200, { result, keys: await listProviderKeys(orgId) })
      } else if (method === 'PUT') {
        const body = await readJson<{ key?: string }>(req)
        const result = await saveProviderKey(orgId, provider, body.key ?? '', auth?.user.userId ?? null)
        serverLog.info('provider key saved', { provider, by: auth?.user.email ?? 'local', status: result.status })
        await warmModelRouting(orgId, serverLog).catch(() => undefined)
        return sendJson(200, { result, keys: await listProviderKeys(orgId), routing: await getTierRouting(orgId, true) })
      } else {
        return sendJson(405, { error: 'Method not allowed.' })
      }
    } catch (error) {
      return sendJson(400, { error: error instanceof Error ? error.message : String(error) })
    }
    return sendJson(200, { keys: await listProviderKeys(orgId), routing: await getTierRouting(orgId, true) })
  }

  // ---- Organization model routing: automatic per provider, tuned by policy ----

  if (method === 'GET' && url.pathname === '/api/org/models') {
    const routing = await getTierRouting(await orgIdOf(), url.searchParams.get('refresh') === '1')
    return sendJson(200, routing)
  }
  if (method === 'PUT' && url.pathname === '/api/org/models') {
    const denied = requireOrgAdmin('Only team owners or admins can change model routing.'); if (denied) return denied
    const body = await readJson<Partial<ModelPolicy>>(req)
    await updateModelPolicy(await orgIdOf(), body)
    const routing = await getTierRouting(await orgIdOf(), true)
    serverLog.info('model policy updated', { by: auth?.user.email ?? 'local', preference: routing.policy.preference, provider: routing.provider, ...routing.tiers })
    return sendJson(200, routing)
  }

  // ---- Organization knowledge base (RAG): import from integrations, search ----
  // Sources belong to the organization (every team sees them) or to one team.
  // Owners/admins of a team import for that team; any owner/admin may import
  // for the organization. Everyone signed in can search what they can see.

  if (url.pathname === '/api/org/knowledge' || url.pathname.startsWith('/api/org/knowledge/')) {
    const rest = url.pathname.slice('/api/org/knowledge'.length)
    const knowledgeOrg = await orgIdOf()
    const myTeamIds: string[] | 'all' = auth ? auth.teams.filter((t) => t.orgId === knowledgeOrg).map((t) => t.teamId) : 'all'
    const scope = { orgId: knowledgeOrg, teamIds: myTeamIds }
    const canEditOrg = !auth || auth.teams.some((t) => t.orgId === knowledgeOrg && roleAtLeast(t.role, 'admin'))
    const canEditScope = (teamId: string | null) => !auth || (teamId ? roleAtLeast(teamRole(teamId) ?? 'viewer', 'admin') : canEditOrg)
    const visible = (teamId: string | null) => myTeamIds === 'all' || teamId === null || myTeamIds.includes(teamId)
    const forbidden = () => sendJson(403, { error: 'Only team owners or admins can change the knowledge base.' })

    if (method === 'GET' && rest === '/status') return sendJson(200, await getKnowledgeStatus(scope))

    // What a connected integration offers to import: spaces, projects, teams, initiatives, repositories.
    if (method === 'GET' && rest === '/catalog') {
      const integration = url.searchParams.get('integration') as CatalogIntegration | null
      if (!integration || !['confluence', 'jira', 'linear', 'github'].includes(integration)) return sendJson(400, { error: 'integration must be confluence, jira, linear or github.' })
      try {
        return sendJson(200, { integration, entries: await listImportCatalog(knowledgeOrg, integration) })
      } catch (error) {
        if (error instanceof KnowledgeSourceNotConnectedError) return sendJson(409, { error: error.message, entries: [] })
        return sendJson(502, { error: error instanceof Error ? error.message : String(error), entries: [] })
      }
    }

    if (method === 'GET' && rest === '/sources') {
      return sendJson(200, { sources: await listKnowledgeSources(scope), importing: importQueueSnapshot() })
    }

    if (method === 'POST' && rest === '/sources') {
      const body = await readJson<{ kind?: KnowledgeSourceKind; label?: string; config?: Record<string, unknown>; teamId?: string | null }>(req)
      if (!body.kind || !KNOWLEDGE_SOURCE_KINDS.includes(body.kind)) return sendJson(400, { error: `kind must be one of ${KNOWLEDGE_SOURCE_KINDS.join(', ')}.` })
      const teamId = body.teamId?.trim() || null
      if (teamId && auth && !auth.teams.some((t) => t.teamId === teamId)) return sendJson(403, { error: 'You are not a member of that team.' })
      if (!canEditScope(teamId)) return forbidden()
      const config = body.config && typeof body.config === 'object' ? body.config : {}
      const problem = validateSourceConfig(body.kind, config)
      if (problem) return sendJson(400, { error: problem })
      if (!body.label?.trim()) return sendJson(400, { error: 'label is required.' })
      const source = await createKnowledgeSource({ orgId: knowledgeOrg, kind: body.kind, label: body.label, config, teamId, createdBy: auth?.user.userId ?? null })
      if (source.kind !== 'manual') queueKnowledgeImport(source.sourceId)
      return sendJson(201, { source })
    }

    // Notes (misc): free text added straight to a "Notes" source of the chosen scope.
    if (method === 'POST' && rest === '/notes') {
      const body = await readJson<{ title?: string; content?: string; url?: string; teamId?: string | null }>(req)
      const teamId = body.teamId?.trim() || null
      if (teamId && auth && !auth.teams.some((t) => t.teamId === teamId)) return sendJson(403, { error: 'You are not a member of that team.' })
      if (!canEditScope(teamId)) return forbidden()
      if (!body.title?.trim() || !body.content?.trim()) return sendJson(400, { error: 'title and content are required.' })
      const existing = (await listKnowledgeSources({ orgId: knowledgeOrg, teamIds: teamId ? [teamId] : [] })).find((s) => s.kind === 'manual' && s.teamId === teamId)
      const source = existing ?? await createKnowledgeSource({ orgId: knowledgeOrg, kind: 'manual', label: 'Notes', teamId, createdBy: auth?.user.userId ?? null })
      const result = await indexKnowledgeDocument(source, { externalId: `note:${crypto.randomUUID()}`, title: body.title, content: body.content, url: body.url?.trim() || undefined, metadata: { addedBy: auth?.user.email ?? 'local' } })
      return sendJson(201, { source: await getKnowledgeSource(source.sourceId), result })
    }

    if (method === 'GET' && rest === '/search') {
      const query = url.searchParams.get('q')?.trim() ?? ''
      if (!query) return sendJson(400, { error: 'q is required.' })
      const limit = Number(url.searchParams.get('limit') ?? '8')
      const sourceIds = (url.searchParams.get('sources') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      const result = await searchOrgKnowledge({ query, scope: { orgId: knowledgeOrg, teamIds: myTeamIds, sourceIds: sourceIds.length ? sourceIds : undefined }, limit, perDocument: url.searchParams.get('perDocument') !== '0' })
      return sendJson(200, result)
    }

    const sourceMatch = /^\/sources\/([0-9a-f-]{36})(\/.*)?$/.exec(rest)
    if (sourceMatch) {
      const sourceId = sourceMatch[1]!
      const sub = sourceMatch[2] ?? ''
      const source = await getKnowledgeSource(sourceId)
      // An organization-level source has no team, so team membership alone would
      // make it readable from any tenant that knows its id.
      if (!source || source.orgId !== knowledgeOrg || !visible(source.teamId)) return sendJson(404, { error: 'Knowledge source not found.' })

      if (method === 'GET' && sub === '') return sendJson(200, { source, documents: await listKnowledgeDocuments(sourceId, Number(url.searchParams.get('limit') ?? '100')) })
      if (method === 'PATCH' && sub === '') {
        if (!canEditScope(source.teamId)) return forbidden()
        const body = await readJson<{ label?: string; config?: Record<string, unknown>; enabled?: boolean }>(req)
        if (body.config) {
          const problem = validateSourceConfig(source.kind, body.config)
          if (problem) return sendJson(400, { error: problem })
        }
        const updated = await updateKnowledgeSource(sourceId, { label: body.label, config: body.config, enabled: body.enabled })
        if (body.config && source.kind !== 'manual') queueKnowledgeImport(sourceId)
        return sendJson(200, { source: updated })
      }
      if (method === 'DELETE' && sub === '') {
        if (!canEditScope(source.teamId)) return forbidden()
        await deleteKnowledgeSource(sourceId)
        return sendJson(200, { ok: true })
      }
      if (method === 'POST' && sub === '/import') {
        if (!canEditScope(source.teamId)) return forbidden()
        if (source.kind === 'manual') return sendJson(400, { error: 'Notes have nothing to import; add notes instead.' })
        const body = await readJson<{ full?: boolean }>(req)
        if (body.full) await resetKnowledgeSourceCursor(sourceId)
        const queued = queueKnowledgeImport(sourceId)
        return sendJson(202, { queued, source: await getKnowledgeSource(sourceId), importing: importQueueSnapshot() })
      }
      if (method === 'POST' && sub === '/documents') {
        if (!canEditScope(source.teamId)) return forbidden()
        const body = await readJson<{ externalId?: string; title?: string; content?: string; url?: string }>(req)
        if (!body.title?.trim() || !body.content?.trim()) return sendJson(400, { error: 'title and content are required.' })
        const result = await indexKnowledgeDocument(source, { externalId: body.externalId?.trim() || `note:${crypto.randomUUID()}`, title: body.title, content: body.content, url: body.url?.trim() || undefined, metadata: { addedBy: auth?.user.email ?? 'local' } })
        return sendJson(201, { result, source: await getKnowledgeSource(sourceId) })
      }
      const docMatch = /^\/documents\/([0-9a-f-]{36})$/.exec(sub)
      if (method === 'DELETE' && docMatch) {
        if (!canEditScope(source.teamId)) return forbidden()
        return sendJson(200, { ok: await deleteKnowledgeDocument(docMatch[1]!) })
      }
    }
    return sendJson(404, { error: 'Unknown knowledge endpoint.' })
  }

  // ---- Authorization: viewers read only; projects belong to teams ----

  if (auth && isApi && method !== 'GET') {
    const active = auth.activeTeam
    // `/api/approvals` is exempt: the personal single-use link is the
    // authorization, and any active assignee may decide regardless of team role
    // (FR-013). An approval POST resolves only the bound gate.
    const readOnlyPath = /^\/api\/(me|auth|invites|projects\/[^/]+\/chat|approvals)(\/|$)/.test(url.pathname)
    if (active && active.role === 'viewer' && !readOnlyPath) {
      return sendJson(403, { error: 'Viewers cannot change anything. Ask a team admin for the member role.' })
    }
  }

  if (auth) {
    const match = /^\/api\/projects\/([^/]+)(\/|$)/.exec(url.pathname)
    if (match) {
      const idOrSlug = decodeURIComponent(match[1]!)
      const project = /^[0-9a-f-]{36}$/.test(idOrSlug)
        ? await projGet(idOrSlug)
        : await import('./lib/project-registry').then((m) => m.getProjectBySlug(idOrSlug))
      // Fails closed: a project whose team the caller is not in is invisible, and so
      // is a project with no team at all (nothing to authorize against).
      if (project && (!project.teamId || !auth.teams.some((t) => t.teamId === project.teamId))) {
        return sendJson(403, { error: 'This project belongs to a team you are not a member of.' })
      }
    }
  }

  if (isProjectRole()) {
    const match = /^\/api\/projects\/([^/]+)(\/|$)/.exec(url.pathname)
    if (match && match[1] !== 'by-code') {
      const idOrSlug = decodeURIComponent(match[1]!)
      const project = /^[0-9a-f-]{36}$/.test(idOrSlug)
        ? await projGet(idOrSlug)
        : await import('./lib/project-registry').then((m) => m.getProjectBySlug(idOrSlug))
      if (project && project.projectId !== workerProjectId()) return sendJson(403, { error: 'This worker serves another project.' })
    }
  }

  // Project work runs on the project's worker: always in the web role (no
  // workspace disk), and in the shared role for projects already moved to one.
  const forwardTo = isProjectRole() ? undefined : forwardTarget(method, url.pathname)
  if (forwardTo) {
    const target = forwardTo
    let parsed: unknown
    if (target.kind === 'run-create') parsed = await req.clone().json().catch(() => undefined)
    const projectId = await resolveForwardProject(target, parsed)
    if (isWebRole() && !projectId) return sendJson(404, { error: target.kind === 'run' ? 'Run not found.' : 'Project not found.' })
    if (projectId && await isRemoteProject(projectId)) {
      const body = method === 'GET' || method === 'HEAD' ? undefined : await req.arrayBuffer()
      // Deleting a project deletes its row (and the worker record with it) on the
      // worker: keep the Railway ids to remove the service and volume afterwards.
      const deleting = method === 'DELETE' && target.kind === 'project' && /^\/api\/projects\/[^/]+$/.test(url.pathname)
      const worker = deleting ? await getProjectWorker(projectId) : undefined
      const response = await forwardToProject(req, projectId, body)
      if (deleting && worker && response.ok) {
        forgetRemoteProject(projectId)
        void removeProjectWorker(worker).catch((error) => serverLog.warn('removing the project worker failed', { projectId, error: error instanceof Error ? error.message : String(error) }))
      }
      return response
    }
  }

  if (method === 'GET' && url.pathname === '/api/history') {
    const history = await listHistory()
    if (!auth) return sendJson(200, history)
    if (!auth.activeTeam) return sendJson(200, { ...history, projects: [], runs: [] })
    // Team scope: only this team's projects and their runs.
    const slugs = new Set((await projList(auth.activeTeam.teamId)).map((p) => p.slug))
    return sendJson(200, {
      ...history,
      projects: history.projects.filter((p) => slugs.has(p.namespace)),
      runs: history.runs.filter((r) => slugs.has(r.projectNamespace)),
    })
  }

  // ---- Project registry (Phase 4A) ----

  if (method === 'GET' && url.pathname === '/api/projects') {
    // Scoped to the active team ("space"); unscoped only when auth is disabled.
    if (auth && !auth.activeTeam) return sendJson(200, [])
    return sendJson(200, await projList(auth?.activeTeam?.teamId))
  }

  if (method === 'POST' && url.pathname === '/api/projects') {
    const body = await readJson<{
      name?: string
      description?: string
      repos?: Array<{ label: string; kind: RepoKind; localPath?: string; githubRepo?: string; isPrimary?: boolean }>
      integrations?: Array<{ kind: IntegrationKind; displayName?: string; config?: Record<string, unknown> }>
      /** Model used by the onboarding "learn the codebase" agent. */
      model?: string
      /** First feature description; feeds repository/work-area suggestions. */
      feature?: string
    }>(req)
    if (!body.name?.trim()) return sendJson(400, { error: 'name is required' })
    if (auth && !auth.activeTeam) return sendJson(400, { error: 'Create or join a team before creating a project.' })
    // Onboarding and every stage need a model: refuse rather than create a project that cannot run.
    if ((await configuredProvidersFor(await orgIdOf())).length === 0) return sendJson(409, { error: 'No model provider key is set. Add an Anthropic, OpenAI or OpenRouter key under Organization → Models first.', code: 'no_provider_key' })
    const project = await projCreate({ name: body.name.trim(), description: body.description?.trim(), teamId: auth?.activeTeam?.teamId ?? null, createdBy: auth?.user.userId ?? null })
    for (const r of body.repos ?? []) {
      await projAddRepo({ projectId: project.projectId, ...r })
    }
    // Its Slack channel, when the organization has Slack connected (never blocks creating the project).
    void import('./lib/slack').then((m) => m.ensureProjectChannel(project.projectId)).catch(() => undefined)
    for (const i of body.integrations ?? []) {
      await projUpsertIntegration({ projectId: project.projectId, ...i })
    }
    // Onboarding runs in the background: clone remote repos FIRST, then inventory
    // the codebase, have an agent learn it, and store the result as project memory.
    // The wizard polls GET /api/projects/:id/onboarding and waits before the first run.
    // Governing workspace: the project's primary "repo" for specs, memory and
    // reports, so no code repository has to be selected up front.
    const onboardingInput = { model: body.model?.trim() || await defaultModel(await orgIdOf()), feature: body.feature?.trim() || undefined }
    // The web role has no disk: the project's worker makes the governing
    // workspace and runs onboarding next to it.
    if (isWebRole() && workerPlatform()) {
      // The worker does not exist yet: it runs this bootstrap once it is up.
      await recordWorkerBootstrap(project.projectId, onboardingInput)
      await recordProjectSetup(project.projectId, { status: 'running' })
      void provisionProjectWorker(project.projectId).catch(() => undefined)
      const detail = await projGetDetail(project.projectId)
      return sendJson(201, { ...detail, onboarding: getOnboardingSnapshot(project.projectId), worker: 'provisioning' })
    }
    if (isWebRole()) {
      const started = await callProjectWorker<{ onboarding: ReturnType<typeof getOnboardingSnapshot> }>(project.projectId, '/internal/bootstrap', { method: 'POST', body: onboardingInput, timeoutMs: 15_000, wakeTimeoutMs: 60_000 })
      if (!started) serverLog.warn('project worker did not take onboarding', { slug: project.slug })
      const detail = await projGetDetail(project.projectId)
      return sendJson(201, { ...detail, onboarding: started?.onboarding ?? getOnboardingSnapshot(project.projectId) })
    }
    await bootstrapProjectWorkspace(project, onboardingInput)
    const detail = await projGetDetail(project.projectId)
    return sendJson(201, { ...detail, onboarding: getOnboardingSnapshot(project.projectId) })
  }

  // Project responsibilities: accountability data is visible to owning-team members;
  // mutations and repair are restricted to team owners/admins.
  if (/^\/api\/projects\/[0-9a-f-]{36}\/responsibilities(?:\/.*)?$/.test(url.pathname)) {
    const parts = url.pathname.split('/')
    const projectId = parts[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    // A project with no owning team has no eligibility boundary. Refuse rather
    // than exposing accountability data to every authenticated account (FR-019).
    if (!authDisabled() && !project.teamId) return sendJson(403, { error: 'This project has no owning team; adopt it into a team before managing responsibilities.' })
    const denied = requireProjectRole(project, method === 'GET' ? 'member' : 'admin', method === 'GET' ? 'Only team members can view project responsibilities.' : 'Only team owners or admins can manage project responsibilities.')
    if (denied) return denied
    try {
      if (method === 'GET' && parts.length === 5) {
        // Accessing responsibility state triggers an idempotent repair: missing
        // standard definitions are seeded and an eligible Owner selected (FR-002).
        const result = await migrateProjectResponsibilities(projectId, auth?.user.userId)
        return sendJson(200, { projectId, repairNeeded: result.repairNeeded, responsibilities: result.responsibilities })
      }
      if (method === 'POST' && parts.length === 6 && parts[4] === 'responsibilities' && parts[5] === 'migrate') {
        const result = await migrateProjectResponsibilities(projectId, auth?.user.userId)
        return sendJson(200, { projectId, ...result })
      }
      if (method === 'PUT' && parts.length === 7 && parts[4] === 'responsibilities' && parts[6] === 'assignments') {
        const responsibilityId = parts[5]!
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(responsibilityId)) return sendJson(400, { error: 'responsibilityId must be a UUID string.' })
        const body = await readJson<{ userIds?: unknown }>(req)
        if (!Array.isArray(body.userIds) || body.userIds.some((id) => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) return sendJson(400, { error: 'userIds must be an array of UUID strings.' })
        const updated = await replaceAssignments(projectId, responsibilityId, body.userIds, auth?.user.userId)
        return sendJson(200, updated)
      }
      return sendJson(404, { error: 'Unknown responsibility endpoint.' })
    } catch (error) {
      if (error instanceof ResponsibilityError) {
        const status = error.code === 'not_found' ? 404 : error.code === 'conflict' ? 409 : error.code === 'ineligible' || error.code === 'invalid' ? 400 : 500
        return sendJson(status, { error: error.message, code: error.code })
      }
      if (error instanceof SyntaxError) return sendJson(400, { error: 'Request body must be valid JSON.' })
      throw error
    }
  }

  if (method === 'GET' && /^\/api\/projects\/[0-9a-f-]{36}\/onboarding$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    return sendJson(200, getOnboardingSnapshot(projectId))
  }

  // Re-run onboarding (e.g. after fixing the GitHub connection or adding a repo).
  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/onboarding$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can re-run onboarding.'); if (denied) return denied
    if (project.archivedAt) return sendJson(409, { error: 'This project is archived. Unarchive it before re-running onboarding.' })
    if ((await configuredProvidersFor(await orgIdOf())).length === 0) return sendJson(409, { error: 'No model provider key is set. Add an Anthropic, OpenAI or OpenRouter key under Organization → Models first.', code: 'no_provider_key' })
    const body = await readJson<{ model?: string }>(req)
    const model = body.model?.trim() || await defaultModel(await orgIdOf())
    // Before answering, so the board's next read no longer offers the rerun.
    await recordProjectSetup(projectId, { status: 'running' })
    void startProjectOnboarding(project, { model })
    return sendJson(202, getOnboardingSnapshot(projectId))
  }

  // Project page by readable code (PLAT-12): detail plus the board card fields the page needs.
  if (method === 'GET' && /^\/api\/projects\/by-code\/[A-Za-z0-9-]+$/.test(url.pathname)) {
    const code = decodeURIComponent(url.pathname.split('/').pop()!)
    const project = await projGetByCode(code)
    if (!project) return sendJson(404, { error: `No project with code ${code.toUpperCase()}.` })
    if (auth && project.teamId && !teamRole(project.teamId)) return sendJson(403, { error: 'This project belongs to a team you are not a member of.' })
    const detail = await projGetDetail(project.projectId)
    return sendJson(200, { ...detail, code: project.code, slug: project.slug })
  }

  if (method === 'GET' && /^\/api\/projects\/[0-9a-f-]{36}$/.test(url.pathname)) {
    const projectId = url.pathname.split('/').pop()!
    const detail = await projGetDetail(projectId)
    if (!detail) return sendJson(404, { error: 'Project not found.' })
    return sendJson(200, detail)
  }

  if (method === 'PATCH' && /^\/api\/projects\/[0-9a-f-]{36}$/.test(url.pathname)) {
    const projectId = url.pathname.split('/').pop()!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can edit project details.'); if (denied) return denied
    const body = await readJson<{ name?: string; description?: string }>(req)
    const updated = await projUpdate(projectId, body)
    if (!updated) return sendJson(404, { error: 'Project not found.' })
    return sendJson(200, updated)
  }

  // What deleting the project would remove, and whether it is allowed right now.
  if (method === 'GET' && /^\/api\/projects\/[0-9a-f-]{36}\/deletion-check$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const role = project.teamId ? teamRole(project.teamId) : undefined
    const allowed = !auth || !project.teamId || roleAtLeast(role ?? 'viewer', 'admin')
    return sendJson(200, { ...(await previewProjectDeletion(project)), allowed })
  }

  // Pause (reversible): queued jobs wait and running runs stop before their next
  // stage. Resume lets jobs dispatch again and re-queues the runs that paused.
  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/(pause|resume)$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const pause = url.pathname.endsWith('/pause')
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    if (auth && project.teamId && !roleAtLeast(teamRole(project.teamId) ?? 'viewer', 'admin')) return sendJson(403, { error: `Only team owners or admins can ${pause ? 'pause' : 'resume'} a project.` })
    if (project.archivedAt) return sendJson(409, { error: 'This project is archived. Unarchive it first.' })
    const { getDb } = await import('./lib/db')
    const sql = getDb()
    if (pause) {
      const updated = await projSetPaused(projectId, true)
      const running = await sql<Array<{ runId: string }>>`SELECT run_id AS "runId" FROM pipeline_runs WHERE (project_namespace = ${project.slug} OR project_id = ${projectId}) AND status = 'running'`
      for (const { runId } of running) await sql`SELECT pg_notify('run_pause', ${runId})`
      const [held] = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM project_jobs WHERE project_id = ${projectId} AND status = 'queued'`
      serverLog.info('project paused', { slug: project.slug, by: auth?.user.email ?? 'local', pausingRuns: running.length, heldJobs: held?.n ?? 0 })
      return sendJson(200, { ...updated, pausingRuns: running.length, heldJobs: held?.n ?? 0 })
    }
    const updated = await projSetPaused(projectId, false)
    const { requeueRunFromStage } = await import('./lib/run-store')
    const pausedRuns = await sql<Array<{ runId: string; currentStage: StageName | null }>>`
      SELECT run_id AS "runId", current_stage AS "currentStage" FROM pipeline_runs
      WHERE (project_namespace = ${project.slug} OR project_id = ${projectId}) AND status = 'paused' AND pause_kind = 'user'
    `
    for (const { runId, currentStage } of pausedRuns) {
      await requeueRunFromStage(runId, currentStage, 'Resumed by a user.')
      await enqueueJob({ projectId, kind: 'pipeline_run', triggerSource: 'user', payload: { runId, ...(currentStage ? { fromStage: currentStage } : {}) }, runId })
    }
    // Runs still finishing the stage they were asked to pause after: withdraw the
    // request, or they would stop at the boundary of a project that is running.
    const stillRunning = await sql<Array<{ runId: string }>>`SELECT run_id AS "runId" FROM pipeline_runs WHERE (project_namespace = ${project.slug} OR project_id = ${projectId}) AND status = 'running'`
    for (const { runId } of stillRunning) await sql`SELECT pg_notify('run_unpause', ${runId})`
    // Held jobs need no re-insert; wake the dispatchers so they claim them now.
    await sql`SELECT pg_notify('project_job', ${projectId})`
    serverLog.info('project resumed', { slug: project.slug, by: auth?.user.email ?? 'local', resumedRuns: pausedRuns.length })
    return sendJson(200, { ...updated, resumedRuns: pausedRuns.length })
  }

  // Archive (reversible): hidden from the board, no new runs or jobs, everything kept.
  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/(archive|unarchive)$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const archive = url.pathname.endsWith('/archive')
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    if (auth && project.teamId && !roleAtLeast(teamRole(project.teamId) ?? 'viewer', 'admin')) return sendJson(403, { error: `Only team owners or admins can ${archive ? 'archive' : 'unarchive'} a project.` })
    // Archiving stops the project: anything queued, running or paused is cancelled first.
    const cancelled = archive ? await cancelProjectWork(project, 'Cancelled: project archived') : { jobsCancelled: 0, runsCancelled: 0, runIds: [] }
    const updated = await projSetArchived(projectId, archive)
    serverLog.info(archive ? 'project archived' : 'project unarchived', { slug: project.slug, by: auth?.user.email ?? 'local', ...cancelled })
    return sendJson(200, { ...updated, cancelled })
  }

  // Delete a project and everything it owns. Permanent, so it takes friction:
  // the project must be archived, the caller an owner/admin of its team, no
  // work in progress, and the body must carry "delete <slug>".
  if (method === 'DELETE' && /^\/api\/projects\/[0-9a-f-]{36}$/.test(url.pathname)) {
    const projectId = url.pathname.split('/').pop()!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    if (auth && project.teamId && !roleAtLeast(teamRole(project.teamId) ?? 'viewer', 'admin')) return sendJson(403, { error: 'Only team owners or admins can delete a project.' })
    const body = await readJson<{ confirm?: string }>(req)
    if (!project.archivedAt) return sendJson(409, { error: new ProjectNotArchivedError().message, code: 'not_archived' })
    if ((body.confirm ?? '').trim().toLowerCase().replace(/\s+/g, ' ') !== confirmPhraseFor(project)) return sendJson(400, { error: `Type "${confirmPhraseFor(project)}" to confirm.` })
    try {
      const report = await deleteProjectCompletely(project, body.confirm!)
      serverLog.info('project deleted', { slug: project.slug, by: auth?.user.email ?? 'local', runs: report.runsDeleted, removed: report.removedPaths.length })
      return sendJson(200, report)
    } catch (error) {
      if (error instanceof ProjectBusyError) return sendJson(409, { error: `This project is still active: ${error.activity.reasons.join('; ')}. Finish or cancel that work first.`, activity: error.activity })
      if (error instanceof ProjectNotArchivedError) return sendJson(409, { error: error.message, code: 'not_archived' })
      return sendJson(500, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/repos$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can add repositories.'); if (denied) return denied
    const body = await readJson<{ label?: string; kind?: RepoKind; localPath?: string; githubRepo?: string; isPrimary?: boolean; primaryIfFirst?: boolean }>(req)
    if (!body.label?.trim() || !body.kind) return sendJson(400, { error: 'label and kind are required' })
    if (body.kind === 'local' && !body.localPath) return sendJson(400, { error: 'localPath required for kind=local' })
    if (body.kind === 'github' && !body.githubRepo) return sendJson(400, { error: 'githubRepo required for kind=github' })
    // primaryIfFirst: the project's first code repository (beside the governing workspace) becomes primary.
    const repo = await projAddRepo({ projectId, label: body.label.trim(), kind: body.kind, localPath: body.localPath, githubRepo: body.githubRepo, isPrimary: body.isPrimary, primaryIfFirst: body.primaryIfFirst })
    // Once the checkout exists, learn it and recompose project memory so agents
    // (and tasks blocked on this repo) can use it.
    if (repo.kind === 'github') {
      void scheduleRepoClone(repo).then(() => refreshRepositoryKnowledge(projectId, repo.repoId)).catch(() => undefined)
    } else {
      void refreshRepositoryKnowledge(projectId, repo.repoId).catch(() => undefined)
    }
    return sendJson(201, repo)
  }

  // Re-learn one repository (inventory + brief) and recompose project memory.
  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/repos\/[0-9a-f-]{36}\/learn$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const repoId = url.pathname.split('/')[5]!
    const repo = await projGetRepo(repoId)
    if (!repo) return sendJson(404, { error: 'Repo not found.' })
    if (repo.projectId !== projectId) return sendJson(404, { error: 'Repo not found in this project.' })
    const project = await projGet(projectId)
    const denied = requireProjectRole(project, 'member', 'Only team members can learn repositories.'); if (denied) return denied
    if (!repo.localPath) return sendJson(409, { error: 'Repository has no local checkout yet; clone it first.' })
    void refreshRepositoryKnowledge(projectId, repoId).catch(() => undefined)
    return sendJson(202, { ok: true, repoId, status: 'learning' })
  }

  // Edit a registered repo (label, path, owner/name, primary). Changing the
  // GitHub owner/name re-queues a clone.
  if (method === 'PATCH' && /^\/api\/projects\/[0-9a-f-]{36}\/repos\/[0-9a-f-]{36}$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const repoId = url.pathname.split('/')[5]!
    const existing = await projGetRepo(repoId)
    if (!existing) return sendJson(404, { error: 'Repo not found.' })
    if (existing.projectId !== projectId) return sendJson(404, { error: 'Repo not found in this project.' })
    const project = await projGet(projectId)
    const denied = requireProjectRole(project, 'member', 'Only team members can edit repositories.'); if (denied) return denied
    const body = await readJson<{ label?: string; localPath?: string; githubRepo?: string; isPrimary?: boolean }>(req)
    const updated = await projUpdateRepo(repoId, {
      label: body.label?.trim() || undefined,
      localPath: body.localPath?.trim() || undefined,
      githubRepo: body.githubRepo?.trim() || undefined,
      isPrimary: body.isPrimary,
    })
    if (updated?.kind === 'github' && body.githubRepo?.trim() && body.githubRepo.trim() !== existing.githubRepo) {
      void scheduleRepoClone(updated).then(() => refreshRepositoryKnowledge(updated.projectId, updated.repoId)).catch(() => undefined)
    } else if (updated && body.localPath?.trim() && body.localPath.trim() !== existing.localPath) {
      void refreshRepositoryKnowledge(updated.projectId, updated.repoId).catch(() => undefined)
    } else if (updated) {
      // Label/primary changes: recompose the repository map without re-learning.
      void import('./lib/project-onboarding').then((m) => m.composeProjectMemory(updated.projectId)).catch(() => undefined)
    }
    return sendJson(200, updated ?? existing)
  }

  // Repositories the current plan says this feature touches, matched against the
  // project's registered repos, so missing ones can be added before implementation.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/plan-repos$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const repos = await import('./lib/project-registry').then((m) => m.listRepos(project.projectId))
    const primary = pickRunnableRepo(repos)
    if (!primary?.localPath) return sendJson(200, { featureDir: null, repositories: [] })
    const featureDir = await findLatestFeatureDirAbsolute(primary.localPath)
    if (!featureDir) return sendJson(200, { featureDir: null, repositories: [] })
    let plan = ''
    try { plan = await readFile(join(featureDir, 'plan.md'), 'utf8') } catch { return sendJson(200, { featureDir, repositories: [] }) }
    const norm = (v: string) => v.trim().toLowerCase().replace(/\.git$/, '')
    const matches = (name: string, repo: RepoRow) =>
      norm(name) === norm(repo.label)
      || (repo.githubRepo ? norm(name) === norm(repo.githubRepo) || norm(name) === norm(repo.githubRepo.split('/')[1] ?? '') : false)
      || (repo.localPath ? norm(name) === norm(basename(repo.localPath)) : false)
    const repositories = parsePlanRepositories(plan).map((ref) => {
      const registered = /^primary$/i.test(ref.name)
        ? repos.find((r) => r.isPrimary) ?? primary
        : repos.find((r) => matches(ref.name, r))
      return { ...ref, registered: Boolean(registered), repoId: registered?.repoId, cloneStatus: registered?.cloneStatus }
    })
    return sendJson(200, { featureDir: featureDir.replace(`${primary.localPath}/`, ''), repositories })
  }

  // (Re)clone a GitHub repo into the local workspace. Idempotent: an in-flight
  // clone is shared, a finished clone is fetched rather than re-cloned.
  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/repos\/[0-9a-f-]{36}\/clone$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const repoId = url.pathname.split('/')[5]!
    const repo = await projGetRepo(repoId)
    if (!repo) return sendJson(404, { error: 'Repo not found.' })
    if (repo.projectId !== projectId) return sendJson(404, { error: 'Repo not found in this project.' })
    const project = await projGet(projectId)
    const denied = requireProjectRole(project, 'member', 'Only team members can clone repositories.'); if (denied) return denied
    if (repo.kind !== 'github' || !repo.githubRepo) return sendJson(400, { error: 'Only GitHub repos can be cloned.' })
    void scheduleRepoClone(repo).then(() => refreshRepositoryKnowledge(repo.projectId, repo.repoId)).catch(() => undefined)
    const refreshed = await projGetRepo(repoId)
    return sendJson(202, refreshed ?? repo)
  }

  // ---- Workers (shared or per-project via src/supervisor.ts) ----

  if (method === 'GET' && url.pathname === '/api/workers') {
    const workers = await listLiveWorkers()
    if (!auth) return sendJson(200, { workers })
    // A per-project worker names the project it serves, so only that project's
    // team sees it; shared workers belong to no tenant.
    const mine = new Set((await Promise.all(auth.teams.map((t) => projList(t.teamId)))).flat().map((p) => p.projectId))
    return sendJson(200, { workers: workers.filter((w) => !w.projectId || mine.has(w.projectId)) })
  }

  // The worker serving one project: hot (running jobs), warm (alive, idle or
  // holding paused runs), stale (missed heartbeats) or none (spawns on demand).
  if (method === 'GET' && /^\/api\/projects\/[0-9a-f-]{36}\/worker$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const workers = await listLiveWorkers()
    const dedicated = workers.find((w) => w.projectId === projectId && w.state !== 'stale')
      ?? workers.find((w) => w.projectId === projectId)
    const shared = workers.filter((w) => !w.projectId && w.state !== 'stale')
    return sendJson(200, {
      worker: dedicated ?? null,
      sharedWorkers: shared.length,
      state: dedicated ? dedicated.state : shared.length > 0 ? 'shared' : 'none',
    })
  }

  // ---- Integrations as knowledge (Jira / Linear / Confluence / GitHub) ----

  if (method === 'GET' && url.pathname === '/api/knowledge/sources') {
    return sendJson(200, { sources: await listConnectedKnowledgeSources(await orgIdOf()) })
  }

  // Per-project knowledge scope: which integrations/repos this project's agents may query.
  if (method === 'GET' && /^\/api\/projects\/[0-9a-f-]{36}\/knowledge$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const { resolveKnowledgeScope } = await import('./lib/integration-sources')
    const projectOrg = await orgIdForProject(projectId)
    const scope = await resolveKnowledgeScope(projectOrg, projectId)
    const connected = await listConnectedKnowledgeSources(projectOrg)
    const repos = (await import('./lib/project-registry').then((m) => m.listRepos(projectId)))
      .map((r) => r.githubRepo).filter((r): r is string => Boolean(r))
    return sendJson(200, { config: project.knowledgeJson ?? {}, effective: scope, connected, registeredRepos: repos })
  }

  if (method === 'PUT' && /^\/api\/projects\/[0-9a-f-]{36}\/knowledge$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can update project knowledge scope.'); if (denied) return denied
    const body = await readJson<ProjectKnowledgeConfig>(req)
    const clean = (list?: unknown): string[] | undefined => Array.isArray(list)
      ? list.map((v) => String(v).trim()).filter(Boolean)
      : undefined
    const allowedSources = ['jira', 'linear', 'confluence', 'github'] as const
    const config: ProjectKnowledgeConfig = {
      ...(body.sources ? { sources: body.sources.filter((s) => (allowedSources as readonly string[]).includes(s)) } : {}),
      ...(body.jira ? { jira: { projects: clean(body.jira.projects) } } : {}),
      ...(body.linear ? { linear: { teams: clean(body.linear.teams), projects: clean(body.linear.projects) } } : {}),
      ...(body.confluence ? { confluence: { spaces: clean(body.confluence.spaces) } } : {}),
      ...(body.github ? { github: { repos: clean(body.github.repos) } } : {}),
    }
    const updated = await projUpdateKnowledge(projectId, config)
    const { resolveKnowledgeScope } = await import('./lib/integration-sources')
    return sendJson(200, { config: updated?.knowledgeJson ?? config, effective: await resolveKnowledgeScope(projectId) })
  }

  // Search a connected source. Powers "Import from Jira/Linear" and ad-hoc lookups.
  if (method === 'GET' && url.pathname === '/api/knowledge/search') {
    const source = url.searchParams.get('source') as KnowledgeSource | null
    const query = url.searchParams.get('q')?.trim() ?? ''
    const limit = Number(url.searchParams.get('limit') ?? '10')
    const repos = (url.searchParams.get('repos') ?? '').split(',').map((r) => r.trim()).filter(Boolean)
    if (!source || !['jira', 'linear', 'confluence', 'github'].includes(source)) return sendJson(400, { error: 'source must be jira, linear, confluence or github.' })
    if (!query) return sendJson(400, { error: 'q is required.' })
    try {
      return sendJson(200, { hits: await searchKnowledge(await orgIdOf(), { source, query, limit, repos }) })
    } catch (error) {
      if (error instanceof KnowledgeSourceNotConnectedError) return sendJson(409, { error: error.message, hits: [] })
      return sendJson(502, { error: error instanceof Error ? error.message : String(error), hits: [] })
    }
  }

  if (method === 'GET' && url.pathname === '/api/knowledge/item') {
    const source = url.searchParams.get('source') as KnowledgeSource | null
    const id = url.searchParams.get('id')?.trim() ?? ''
    const repos = (url.searchParams.get('repos') ?? '').split(',').map((r) => r.trim()).filter(Boolean)
    if (!source || !['jira', 'linear', 'confluence', 'github'].includes(source)) return sendJson(400, { error: 'source must be jira, linear, confluence or github.' })
    if (!id) return sendJson(400, { error: 'id is required.' })
    try {
      return sendJson(200, await getKnowledgeItem(await orgIdOf(), { source, id, repos }))
    } catch (error) {
      if (error instanceof KnowledgeSourceNotConnectedError) return sendJson(409, { error: error.message })
      return sendJson(502, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  // Import a ticket/doc into a project as a source snapshot: it then appears in the
  // shared context bundle for every stage and agent working on that project.
  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/sources\/import$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can import project sources.'); if (denied) return denied
    const body = await readJson<{ source?: KnowledgeSource; id?: string; scope?: string }>(req)
    if (!body.source || !body.id?.trim()) return sendJson(400, { error: 'source and id are required.' })
    const repos = (await import('./lib/project-registry').then((m) => m.listRepos(projectId)))
      .map((r) => r.githubRepo).filter((r): r is string => Boolean(r))
    try {
      const doc = await getKnowledgeItem(await orgIdForProject(projectId), { source: body.source, id: body.id.trim(), repos })
      await saveKnowledgeSnapshot(projectId, doc, body.scope)
      return sendJson(201, doc)
    } catch (error) {
      if (error instanceof KnowledgeSourceNotConnectedError) return sendJson(409, { error: error.message })
      return sendJson(502, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  // Repositories and work areas suggested for a project (after onboarding / after plan).
  if (method === 'GET' && /^\/api\/projects\/[0-9a-f-]{36}\/suggestions$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    return sendJson(200, { suggestions: project.suggestionsJson ?? null })
  }

  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/suggestions$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can generate project suggestions.'); if (denied) return denied
    const body = await readJson<{ basis?: 'project' | 'plan'; feature?: string; model?: string }>(req).catch(() => ({} as { basis?: 'project' | 'plan'; feature?: string; model?: string }))
    try {
      const suggestions = await suggestRepositoriesAndWorkAreas(projectId, { basis: body.basis ?? 'project', feature: body.feature, model: body.model })
      if (!suggestions) return sendJson(409, { error: 'Nothing to base suggestions on yet: connect GitHub so the repository catalog syncs, or add a description/plan.' })
      return sendJson(200, { suggestions })
    } catch (error) {
      return sendJson(502, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  // Synced GitHub repository catalog (name, language, topics, README use case).
  if (method === 'GET' && url.pathname === '/api/github/catalog') {
    return sendJson(200, { repositories: await listRepoCatalog(await orgIdOf(), Number(url.searchParams.get('limit') ?? '200')) })
  }

  if (method === 'POST' && url.pathname === '/api/github/catalog/sync') {
    try {
      return sendJson(200, await syncGitHubRepoCatalog(await orgIdOf()))
    } catch (error) {
      if (error instanceof GitHubNotConnectedError) return sendJson(409, { error: error.message })
      return sendJson(502, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  // Export the project's durable state (memory, knowledge, manifest) into its
  // governing workspace and commit (the workspace's git history is the archive).
  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/export$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can export project state.'); if (denied) return denied
    if (governanceEnabled()) await ensureGovernanceWorkspace(project).catch(() => undefined)
    const result = await exportProjectState(projectId, 'manual export')
    if (!result) return sendJson(409, { error: 'Project has no governing workspace.' })
    return sendJson(200, result)
  }

  // Repos visible to the connected GitHub account — powers the wizard autocomplete.
  if (method === 'GET' && url.pathname === '/api/github/repos') {
    try {
      const repos = await listGitHubRepos(await orgIdOf())
      return sendJson(200, { workspaceRoot: workspaceRoot(), repos })
    } catch (error) {
      if (error instanceof GitHubNotConnectedError) return sendJson(409, { error: error.message, repos: [] })
      return sendJson(502, { error: error instanceof Error ? error.message : String(error), repos: [] })
    }
  }

  if (method === 'DELETE' && /^\/api\/projects\/[0-9a-f-]{36}\/repos\/[0-9a-f-]{36}$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const repoId = url.pathname.split('/').pop()!
    const existing = await projGetRepo(repoId)
    if (!existing) return sendJson(404, { error: 'Repo not found.' })
    if (existing.projectId !== projectId) return sendJson(404, { error: 'Repo not found in this project.' })
    const project = await projGet(projectId)
    const denied = requireProjectRole(project, 'member', 'Only team members can remove repositories.'); if (denied) return denied
    await projRemoveRepo(repoId)
    // Keep agents' picture consistent: drop the repo's brief, recompose memory,
    // and prune it from the project's knowledge scope.
    void (async () => {
      const sql = getDb()
      await sql`DELETE FROM project_source_snapshots WHERE project_id = ${projectId} AND source = 'codebase' AND entity_id = ${repoId}`
      const project = await projGet(projectId)
      if (project?.knowledgeJson?.github?.repos?.length && existing?.githubRepo) {
        const repos = project.knowledgeJson.github.repos.filter((r) => r !== existing.githubRepo)
        await projUpdateKnowledge(projectId, { ...project.knowledgeJson, github: { ...project.knowledgeJson.github, repos } })
      }
      const { composeProjectMemory } = await import('./lib/project-onboarding')
      await composeProjectMemory(projectId)
    })().catch((error) => serverLog.warn('post-remove repo cleanup failed', { repoId, error: error instanceof Error ? error.message : String(error) }))
    return sendJson(204, {})
  }

  if (method === 'POST' && /^\/api\/projects\/[0-9a-f-]{36}\/integrations$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can manage project integrations.'); if (denied) return denied
    const body = await readJson<{ kind?: IntegrationKind; displayName?: string; config?: Record<string, unknown> }>(req)
    if (!body.kind) return sendJson(400, { error: 'kind is required' })
    const integration = await projUpsertIntegration({ projectId, kind: body.kind, displayName: body.displayName, config: body.config })
    return sendJson(201, integration)
  }

  if (method === 'DELETE' && /^\/api\/projects\/[0-9a-f-]{36}\/integrations\/[0-9a-f-]{36}$/.test(url.pathname)) {
    const projectId = url.pathname.split('/')[3]!
    const integrationId = url.pathname.split('/').pop()!
    const project = await projGet(projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can manage project integrations.'); if (denied) return denied
    const integration = await projGetIntegration(integrationId)
    if (!integration || integration.projectId !== projectId) return sendJson(404, { error: 'Integration not found in this project.' })
    await projRemoveIntegration(integrationId)
    return sendJson(204, {})
  }

  /** A project named in a query parameter is only honoured for its own team's members. */
  const visibleProjectNamespace = async (slug: string | null): Promise<string | undefined> => {
    if (!slug) return undefined
    if (!auth) return slug
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project?.teamId || !auth.teams.some((t) => t.teamId === project.teamId)) return undefined
    return slug
  }

  if (method === 'GET' && url.pathname === '/api/pipelines') {
    const projectNamespace = await visibleProjectNamespace(url.searchParams.get('project'))
    return sendJson(200, await listTemplates(projectNamespace))
  }

  if (method === 'GET' && /^\/api\/pipelines\/[^/]+$/.test(url.pathname)) {
    const name = url.pathname.split('/').filter(Boolean)[2]!
    const projectNamespace = await visibleProjectNamespace(url.searchParams.get('project'))
    try {
      const { template, source, path } = await getTemplate(name, projectNamespace)
      return sendJson(200, { template, source, path, plan: PipelineEngine.describePlan(template) })
    } catch (error) {
      return sendJson(404, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  if (method === 'GET' && url.pathname === '/api/board') {
    // Only the caller's team, and archived projects only when ?archived=1 asks for them (marked as such).
    const projects = auth && !auth.activeTeam ? [] : await projList(auth?.activeTeam?.teamId)
    const archivedBySlug = new Map(projects.filter((p) => p.archivedAt).map((p) => [p.slug, p.archivedAt!]))
    const pausedBySlug = new Map(projects.filter((p) => p.pausedAt).map((p) => [p.slug, p.pausedAt!]))
    const codeBySlug = new Map(projects.filter((p) => p.code).map((p) => [p.slug, p.code!]))
    const showArchived = url.searchParams.get('archived') === '1'
    const board = await buildBoard(projects.filter((p) => showArchived || !p.archivedAt))
    const slugs = auth ? new Set(projects.map((p) => p.slug)) : undefined
    const columns = board.columns.map((c) => ({
      ...c,
      cards: c.cards
        .filter((card) => (!slugs || slugs.has(card.projectNamespace)) && (showArchived || !archivedBySlug.has(card.projectNamespace)))
        .map((card) => ({
          ...card,
          ...(codeBySlug.has(card.projectNamespace) ? { code: codeBySlug.get(card.projectNamespace) } : {}),
          ...(archivedBySlug.has(card.projectNamespace) ? { archivedAt: archivedBySlug.get(card.projectNamespace) } : {}),
          ...(pausedBySlug.has(card.projectNamespace) ? { pausedAt: pausedBySlug.get(card.projectNamespace) } : {}),
        })),
    }))
    const visibleArchived = [...archivedBySlug.keys()].filter((slug) => !slugs || slugs.has(slug)).length
    return sendJson(200, { ...board, columns, archivedCount: visibleArchived })
  }

  if (method === 'GET' && url.pathname === '/api/org/promotions') {
    return sendJson(200, await listPromotionProposals(await orgIdOf()))
  }

  if (method === 'POST' && /^\/api\/org\/promotions\/[^/]+\/decision$/.test(url.pathname)) {
    const parts = url.pathname.split('/').filter(Boolean)
    const proposalId = parts[3]
    const body = await readJson<{ decision: 'approved' | 'rejected'; notes?: string }>(req)
    const denied = requireOrgAdmin('Only team owners or admins can decide promotions.'); if (denied) return denied
    return sendJson(200, await decidePromotionProposal({ orgId: await orgIdOf(), proposalId, decision: body.decision, notes: body.notes }))
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/context$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    // The bundle carries project and team memory and imported sources: members of the owning team only.
    const contextProject = await getProjectBySlug(projectNamespace)
    const deniedContext = requireProjectRole(contextProject, 'viewer', 'Only team members can view the agent context of this project.'); if (deniedContext) return deniedContext
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }
    return sendJson(200, await projectContextBundle(contextProject, projectNamespace, projectMeta.path))
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/latest-run$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const snapshot = await readLatestRunSnapshot(projectNamespace)
    return sendJson(200, snapshot ? { ...snapshot, resumable: await isRunResumable(snapshot.runId) } : null)
  }

  // Tokens and cost: per project (totals, by stage, by model, by run) and organization-wide.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/usage$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    return sendJson(200, await summarizeProjectUsage(projectNamespace))
  }
  if (method === 'GET' && url.pathname === '/api/org/usage') {
    const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days') ?? '30') || 30))
    const usageOrg = await orgIdOf()
    return sendJson(200, { days, ...(await summarizeOrgUsage(usageOrg, days)), actor: await describeGitHubActor(usageOrg).catch(() => null) })
  }

  // Every feature of the project, newest (current) first, with status and documents.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/features$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace!))
    const denied = requireProjectRole(project, 'member', 'Only team members can view this project\'s intents.'); if (denied) return denied
    const projectMeta = await readProjectMeta(projectNamespace!)
    if (!projectMeta) return sendJson(404, { error: 'Project namespace not found.' })
    if (!project) return sendJson(404, { error: 'Project not found.' })
    return sendJson(200, { features: await listIntentSummaries(project.projectId, projectMeta.path) })
  }

  // One intent for review: its record, every document it has (content is
  // fetched per document from the artifact route) and its status history.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/features\/[^/]+$/.test(url.pathname)) {
    const parts = url.pathname.split('/')
    const projectNamespace = parts[3]!
    const featureId = decodeURIComponent(parts[5]!)
    if (!isFeatureId(featureId)) return sendJson(400, { error: 'Invalid intent id.' })
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can view this project\'s intents.'); if (denied) return denied
    const projectMeta = await readProjectMeta(projectNamespace)
    if (projectMeta) await ensureIntentsSynced(project.projectId, projectMeta.path).catch(() => undefined)
    const detail = await getIntentDetail(project.projectId, featureId)
    if (!detail) return sendJson(404, { error: `Intent ${featureId} does not exist.` })
    // Documents recorded before ownership existed (or whose ownership write
    // failed) are reconciled: decided stages attribute to the Owner fallback,
    // genuine gaps stay repair_needed (FR-001/FR-007, SC-009).
    await reconcileLegacyArtifactOwnership(project.projectId, detail.intent.intentId).catch(() => 0)
    const [ownershipRows, handoffRows] = await Promise.all([
      listArtifactOwnership(project.projectId, detail.intent.intentId),
      listIntentHandoffs(project.projectId, detail.intent.intentId),
    ])
    const ownerIds = [...new Set(ownershipRows.map((o) => o.ownerUserId).filter((id): id is string => Boolean(id)))]
    const ownerEmails = new Map<string, string>()
    if (ownerIds.length) {
      for (const row of await getDb()<Array<{ userId: string; email: string }>>`SELECT user_id AS "userId", email FROM users WHERE user_id = ANY(${ownerIds}::uuid[])`) ownerEmails.set(row.userId, row.email)
    }
    const decisions = await listDecisionsForHandoffs(handoffRows.map((h) => h.handoffId))
    const ownershipByPath = new Map(ownershipRows.map((o) => [o.artifactPath, o]))
    const handoffsByPath = new Map<string, typeof handoffRows>()
    for (const h of handoffRows) handoffsByPath.set(h.artifactPath, [...(handoffsByPath.get(h.artifactPath) ?? []), h])
    const documents = detail.documents.map((doc) => {
      const o = ownershipByPath.get(doc.path)
      const hs = handoffsByPath.get(doc.path) ?? []
      return {
        ...doc,
        ownership: o ? {
          artifactPath: o.artifactPath, state: o.state, source: o.source, responsibilityKey: o.responsibilityKey,
          needsRepair: o.state === 'repair_needed',
          owner: o.ownerUserId ? { userId: o.ownerUserId, name: o.ownerName ?? null, email: ownerEmails.get(o.ownerUserId) ?? null } : null,
        } : null,
        handoffs: hs.map((h) => {
          const d = decisions.get(h.handoffId)
          return {
            handoffId: h.handoffId, stage: h.stage, producerRole: h.producerRole, receiverRole: h.receiverRole,
            state: h.state, artifactVersion: h.artifactVersion, gateId: h.gateId, fallback: h.fallback,
            decision: d ? { outcome: d.outcome, feedback: d.feedback, decidedBy: d.decidedBy, decidedByName: d.decidedByName, decidedAt: d.decidedAt, artifactVersion: d.artifactVersion } : null,
          }
        }),
      }
    })
    return sendJson(200, { ...detail, documents })
  }

  // ---- Artifact ownership and hand-offs (015-artifact-owner-handoff) ----

  // The signed-in user's actionable hand-offs across the project.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/artifacts\/handoffs$/.test(url.pathname)) {
    const projectNamespace = url.pathname.split('/')[3]!
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'viewer', 'Only team members can view this project\'s hand-offs.'); if (denied) return denied
    if (!auth) return sendJson(200, { items: [] })
    const rows = await listOwnerQueue(project.projectId, auth.user.userId)
    const decisions = await listDecisionsForHandoffs(rows.map((h) => h.handoffId))
    return sendJson(200, { items: rows.map((h) => ({
      handoffId: h.handoffId, stage: h.stage, artifactPath: h.artifactPath, artifactLabel: h.artifactLabel,
      state: h.state, gateId: h.gateId,
      decision: decisions.get(h.handoffId)
        ? { outcome: decisions.get(h.handoffId)!.outcome, feedback: decisions.get(h.handoffId)!.feedback, decidedAt: decisions.get(h.handoffId)!.decidedAt }
        : null,
    })) })
  }

  // Artifacts whose owner could not be resolved, oldest first. Each item carries
  // the intent it belongs to and the owning team, so the board panel can open
  // the artifact and offer owner assignment without a second lookup.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/artifacts\/repair-needed$/.test(url.pathname)) {
    const projectNamespace = url.pathname.split('/')[3]!
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'viewer', 'Only team members can view this project\'s artifacts.'); if (denied) return denied
    await reconcileLegacyArtifactOwnership(project.projectId).catch(() => 0)
    const rows = await listRepairNeededArtifacts(project.projectId)
    const intentDirs = new Map<string, string>()
    if (rows.length > 0) {
      for (const row of await getDb()<Array<{ intentId: string; dirId: string }>>`
        SELECT intent_id AS "intentId", dir_id AS "dirId" FROM intents WHERE project_id = ${project.projectId}`) {
        intentDirs.set(row.intentId, row.dirId)
      }
    }
    return sendJson(200, { items: rows.map((o) => ({
      ownershipId: o.ownershipId,
      artifactPath: o.artifactPath, label: o.artifactLabel ?? o.artifactPath,
      stage: artifactStageFor(o.artifactPath, ARTIFACT_STAGE_FALLBACK), reason: 'no eligible owner', createdAt: o.createdAt,
      intentId: o.intentId ? intentDirs.get(o.intentId) ?? null : null,
      teamId: project.teamId ?? null,
    })) })
  }

  // Active members of the owning team an artifact may be assigned to, and
  // whether the caller may make the change (owner/admin). Reads only; the
  // reassignment endpoint below still enforces authorization.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/artifacts\/owner-candidates$/.test(url.pathname)) {
    const projectNamespace = url.pathname.split('/')[3]!
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'viewer', 'Only team members can view this project\'s artifacts.'); if (denied) return denied
    const members = project.teamId ? await listMembers(project.teamId) : []
    const role = project.teamId && auth ? teamRole(project.teamId) : undefined
    const canManage = Boolean(auth && role && roleAtLeast(role, 'admin'))
    return sendJson(200, {
      teamId: project.teamId ?? null,
      canManage,
      members: members.map((m) => ({ userId: m.userId, name: m.name, email: m.email, role: m.role })),
    })
  }

  // Reassign an artifact's owner (team owner/admin only).
  if (method === 'POST' && /^\/api\/projects\/[^/]+\/artifacts\/[^/]+\/owner$/.test(url.pathname)) {
    const parts = url.pathname.split('/').filter(Boolean)
    const projectNamespace = parts[2]!
    const intentId = decodeURIComponent(parts[4]!)
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'admin', 'Only team owners or admins can reassign an artifact owner.'); if (denied) return denied
    if (!auth) return sendJson(403, { error: 'not_authorized' })
    const body = await readJson<{ path?: string; userId?: string; reason?: string }>(req)
    if (!body.path?.trim() || !body.userId?.trim()) return sendJson(400, { error: 'A path and userId are required.' })
    if (!UUID_RE.test(body.userId)) return sendJson(400, { error: 'ineligible_owner' })
    const [intentRow] = await getDb()<Array<{ intentId: string }>>`
      SELECT intent_id AS "intentId" FROM intents WHERE project_id = ${project.projectId} AND dir_id = ${intentId} AND deleted_at IS NULL`
    if (!intentRow) return sendJson(404, { error: 'Artifact not found.' })
    const ownership = (await listArtifactOwnership(project.projectId, intentRow.intentId)).find((o) => o.artifactPath === body.path)
    if (!ownership) return sendJson(404, { error: 'Artifact not found.' })
    const result = await reassignArtifactOwner({ projectId: project.projectId, ownershipId: ownership.ownershipId, newOwnerUserId: body.userId, actorUserId: auth.user.userId, reason: body.reason ?? null })
    if (!result.ok) return sendJson(result.reason === 'ineligible_owner' ? 400 : 404, { error: result.reason })
    return sendJson(200, { ownership: result.ownership })
  }

  // Assign one eligible owner to several missing-owner artifacts atomically
  // (team owner/admin only). The client sends ownership ids from the
  // repair-needed list; all ids must still be repair_needed or nothing changes.
  if (method === 'POST' && /^\/api\/projects\/[^/]+\/artifacts\/owners\/bulk$/.test(url.pathname)) {
    const projectNamespace = url.pathname.split('/')[3]!
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'admin', 'Only team owners or admins can reassign artifact owners.'); if (denied) return denied
    if (!auth) return sendJson(403, { error: 'not_authorized' })
    const body = await readJson<{ ownershipIds?: string[]; userId?: string; reason?: string }>(req)
    if (!Array.isArray(body.ownershipIds) || body.ownershipIds.length === 0 || !body.userId?.trim()) {
      return sendJson(400, { error: 'ownershipIds and userId are required.' })
    }
    if (!UUID_RE.test(body.userId) || body.ownershipIds.some((id) => typeof id !== 'string' || !UUID_RE.test(id))) {
      return sendJson(400, { error: 'ineligible_owner' })
    }
    const result = await bulkReassignArtifactOwners({
      projectId: project.projectId,
      ownershipIds: body.ownershipIds,
      newOwnerUserId: body.userId,
      actorUserId: auth.user.userId,
      reason: body.reason ?? null,
    })
    if (!result.ok) {
      if (result.reason === 'ineligible_owner') return sendJson(400, { error: result.reason })
      return sendJson(409, {
        error: 'selection_changed',
        message: 'One or more selected artifacts are no longer missing an owner. Refresh the list and try again.',
      })
    }
    return sendJson(200, { count: result.ownership.length, ownership: result.ownership })
  }

  // The ordered audit history of one hand-off.
  if (method === 'GET' && /^\/api\/projects\/[^/]+\/artifacts\/handoffs\/[^/]+$/.test(url.pathname)) {
    const parts = url.pathname.split('/').filter(Boolean)
    const projectNamespace = parts[2]!
    const handoffId = decodeURIComponent(parts[4]!)
    if (!UUID_RE.test(handoffId)) return sendJson(404, { error: 'Hand-off not found.' })
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'viewer', 'Only team members can view this hand-off.'); if (denied) return denied
    const handoff = await getHandoff(handoffId)
    if (!handoff || handoff.projectId !== project.projectId) return sendJson(404, { error: 'Hand-off not found.' })
    return sendJson(200, { handoff, history: await getHandoffHistory(handoffId) })
  }

  // Decide an ungated hand-off: approve, approve with notes, or request changes.
  if (method === 'POST' && /^\/api\/projects\/[^/]+\/artifacts\/[^/]+\/handoffs\/[^/]+\/decision$/.test(url.pathname)) {
    const parts = url.pathname.split('/').filter(Boolean)
    const projectNamespace = parts[2]!
    const intentId = decodeURIComponent(parts[4]!)
    const handoffId = decodeURIComponent(parts[6]!)
    if (!UUID_RE.test(handoffId)) return sendJson(404, { error: 'not_found' })
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can decide a hand-off.'); if (denied) return denied
    if (!auth) return sendJson(403, { error: 'not_authorized' })
    const body = await readJson<{ outcome?: 'approve' | 'approve_with_notes' | 'request_changes'; feedback?: string }>(req)
    if (!body.outcome) return sendJson(400, { error: 'invalid_outcome' })
    const handoff = await getHandoff(handoffId)
    if (!handoff || handoff.projectId !== project.projectId) return sendJson(404, { error: 'not_found' })
    const [intentRow] = await getDb()<Array<{ intentId: string }>>`
      SELECT intent_id AS "intentId" FROM intents WHERE project_id = ${project.projectId} AND dir_id = ${intentId} AND deleted_at IS NULL`
    if (!intentRow) return sendJson(404, { error: 'not_found' })
    const ownership = (await listArtifactOwnership(project.projectId, intentRow.intentId)).find((o) => o.ownershipId === handoff.ownershipId)
    if (!ownership) return sendJson(404, { error: 'not_found' })
    if (handoff.ownerUserId !== auth.user.userId) return sendJson(403, { error: 'not_authorized' })
    const result = await decideHandoff({ handoffId, outcome: body.outcome, feedback: body.feedback ?? null, actorUserId: auth.user.userId })
    if (!result.ok) {
      if (result.reason === 'already_decided') return sendJson(409, { error: 'already_decided', decision: result.decision ?? null })
      if (result.reason === 'not_actionable') return sendJson(409, { error: 'not_actionable' })
      if (result.reason === 'use_gate') return sendJson(409, { error: 'use_gate' })
      if (result.reason === 'not_found') return sendJson(404, { error: 'not_found' })
      return sendJson(400, { error: result.reason })
    }
    if (result.decision.outcome !== 'approve') await emitHandoffFeedback({ handoffId, outcome: result.decision.outcome, feedback: result.decision.feedback })
    void notifyHandoffDecision({ handoff: result.handoff, project: { name: project.name, code: project.code ?? null, slug: project.slug }, outcome: result.decision.outcome, feedback: result.decision.feedback, decidedByName: auth.user.name, origin: process.env.PUBLIC_URL })
    return sendJson(200, { state: result.handoff.state, decision: result.decision })
  }

  // Continue an earlier feature (make it active), or delete one that is not delivered.
  if ((method === 'POST' || method === 'DELETE' || method === 'PATCH') && /^\/api\/projects\/[^/]+\/features\/[^/]+(\/activate)?$/.test(url.pathname)) {
    const parts = url.pathname.split('/')
    const projectNamespace = parts[3]!
    const featureId = decodeURIComponent(parts[5]!)
    const activating = parts[6] === 'activate'
    if ((method === 'POST') !== activating) return sendJson(405, { error: 'Method not allowed.' })
    const renaming = method === 'PATCH'
    const registry = await import('./lib/project-registry')
    const project = await registry.getProjectBySlug(projectNamespace)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', activating ? 'Only team members can switch intents.' : renaming ? 'Only team members can rename intents.' : 'Only team members can delete intents.'); if (denied) return denied
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) return sendJson(404, { error: 'Project namespace not found.' })
    // Renaming or changing the scope only rewrites a line of the spec (its
    // title, its **Scope** line): no need to wait for runs.
    if (renaming) {
      const body = await readJson<{ title?: string; scope?: string }>(req)
      if (body.title === undefined && body.scope === undefined) return sendJson(400, { error: 'Nothing to change: send a title or a scope.' })
      const scope = body.scope === undefined ? undefined : normalizeScope(body.scope)
      if (body.scope !== undefined && !scope) return sendJson(400, { error: 'A scope is required, e.g. bugfix, feature or mvp.' })
      try {
        await changeIntentDocuments({
          projectId: project.projectId, projectRoot: projectMeta.path, dirId: featureId,
          // From the spec as locked with the record, so two edits cannot undo each other.
          changes: (_current, documents) => {
            let spec = documents.get('spec.md')
            if (spec === undefined) throw new IntentActionRefused(`Intent ${featureId} has no spec.md to change.`, 400)
            if (body.title !== undefined) spec = retitleSpec(spec, body.title)
            if (scope) spec = setScopeInSpec(spec, scope)
            return new Map([['spec.md', spec]])
          },
          by: `person:${auth?.user.name || auth?.user.email || 'local user'}`,
        })
      } catch (error) {
        return sendJson(error instanceof IntentActionRefused ? error.status : 400, { error: error instanceof Error ? error.message : String(error) })
      }
      await markProjectStateStale(project.projectId).catch(() => undefined)
      void import('./lib/project-onboarding').then((m) => m.composeProjectMemory(project.projectId)).catch(() => undefined)
      return sendJson(200, { features: await listIntentSummaries(project.projectId, projectMeta.path) })
    }
    // Switching or deleting under a live run would pull its feature away from it.
    const [live] = await getDb()<Array<{ status: string; stage: string | null }>>`
      SELECT status, current_stage AS stage FROM pipeline_runs
       WHERE project_namespace = ${projectNamespace} AND status IN ('queued', 'running', 'paused') ORDER BY created_at DESC LIMIT 1
    `
    if (live) return sendJson(409, { error: `A run is ${live.status}${live.stage ? ` (${live.stage})` : ''}. Let it finish, or cancel it, before ${activating ? 'switching intents' : 'deleting an intent'}.`, code: 'project_busy' })
    const feature = (await listIntentSummaries(project.projectId, projectMeta.path)).find((f) => f.id === featureId)
    if (!feature) return sendJson(404, { error: `Intent ${featureId} does not exist.` })

    if (!activating) {
      if (feature.status === 'delivered' || feature.status === 'delivering') {
        return sendJson(409, { error: `${feature.title} has been delivered${feature.status === 'delivering' ? ' in part' : ''}; its record stays as project history and cannot be deleted.`, code: 'delivered' })
      }
      // The record goes first (kept with its history): if it cannot be written,
      // nothing is deleted, so a branch copy cannot come back through a later sync.
      try {
        await markIntentDeleted(project.projectId, featureId, `person:${auth?.user.name || auth?.user.email || 'local user'}`, feature.title)
      } catch (error) {
        serverLog.error('intent delete not recorded', { project: projectNamespace, feature: featureId, error: error instanceof Error ? error.message : String(error) })
        return sendJson(500, { error: `${feature.title} was not deleted: its record could not be updated. Try again.` })
      }
      // Then the working directory.
      await removeFeatureDir(projectMeta.path, featureId).catch((error) =>
        serverLog.warn('intent directory not removed', { project: projectNamespace, feature: featureId, error: error instanceof Error ? error.message : String(error) }))
      await projectActiveIntent(project.projectId, projectMeta.path).catch(() => undefined)
      await markProjectStateStale(project.projectId).catch(() => undefined)
      void import('./lib/project-onboarding').then((m) => m.composeProjectMemory(project.projectId)).catch(() => undefined)
      serverLog.info('feature deleted', { project: projectNamespace, feature: featureId, by: auth?.user.email ?? 'local' })
      return sendJson(200, { features: await listIntentSummaries(project.projectId, projectMeta.path) })
    }

    if (feature.status === 'delivered') return sendJson(409, { error: `${feature.title} is delivered. Start a new intent instead.`, code: 'delivered' })
    // Continue on the feature's own branch where it exists (Spec Kit finds the
    // feature from the branch), never over uncommitted work.
    const orgId = await orgIdForProject(project.projectId)
    const branches: Array<{ repo: string; switched: boolean; reason?: string }> = []
    for (const repo of await registry.listRepos(project.projectId)) {
      if (!repo.localPath) {
        branches.push({ repo: repo.githubRepo ?? repo.label, switched: false, reason: 'no local checkout' })
        continue
      }
      await ensureIgnored(repo.localPath, 'specs/.active-feature')
      const result = await switchToFeatureBranch(repo.localPath, featureId, repo.githubRepo ? orgId : undefined)
        .catch((error) => ({ switched: false, reason: error instanceof Error ? error.message.split('\n')[0] : String(error) }))
      branches.push({ repo: repo.githubRepo ?? repo.label, ...result })
    }
    if (!featureDirNames(projectMeta.path).includes(featureId)) {
      return sendJson(409, { error: `Switched branches, but ${featureId} is not on disk in the project workspace.`, branches })
    }
    await setActiveIntent(project.projectId, projectMeta.path, featureId, `person:${auth?.user.name || auth?.user.email || 'local user'}`)
    await markProjectStateStale(project.projectId).catch(() => undefined)
    serverLog.info('feature made active', { project: projectNamespace, feature: featureId, by: auth?.user.email ?? 'local' })
    return sendJson(200, { features: await listIntentSummaries(project.projectId, projectMeta.path), branches })
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/pull-requests$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    return sendJson(200, { pullRequests: await openPullRequestsForProject(projectNamespace!) })
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/qa$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }
    return sendJson(200, await buildQAOverview(projectNamespace, projectMeta.path))
  }

  /**
   * Accept a feature whose verification came back partial (or failed) and
   * finish it. The decision belongs to a person, so it is recorded with their
   * name, the verification status at the time and their reason, and the board
   * treats the feature as done from then on. Merging and deploying stay with
   * the ordinary deliver step, which the response points at.
   */
  if (method === 'POST' && /^\/api\/projects\/[^/]+\/accept$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can accept an intent.'); if (denied) return denied
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) return sendJson(404, { error: 'Project namespace not found.' })

    const body = await readJson<{ note?: string }>(req)
    // The intent is resolved once, and the verification checked on the same
    // locked record the acceptance is written to: switching intents meanwhile
    // cannot put one intent's verification into another's acceptance.
    const dirId = await currentIntentDirId(project.projectId, projectMeta.path)
    if (!dirId) return sendJson(409, { error: 'This project has no intent to accept.' })
    const acceptedBy = auth?.user.name || auth?.user.email || 'local user'
    let acceptance: Acceptance | undefined
    try {
      await changeIntentDocuments({
        projectId: project.projectId, projectRoot: projectMeta.path, dirId,
        changes: (current, documents) => {
          const status = documents.get('verification-report.md')?.trim() ? current.verificationStatus : null
          if (!status) throw new IntentActionRefused('There is nothing to accept yet: this intent has no verification report. Run verify first.', 409, 'not_verified')
          if (status === 'pass') throw new IntentActionRefused('Verification already passed, so there is nothing to accept. The intent is releasing: review, then deliver.', 409, 'already_passed')
          acceptance = { verificationStatus: status, acceptedBy, acceptedAt: new Date().toISOString(), note: body.note?.trim() || undefined }
          return new Map([[ACCEPTANCE_FILE, renderAcceptance(acceptance, dirId)]])
        },
        by: `person:${acceptedBy}`,
      })
    } catch (error) {
      if (error instanceof IntentActionRefused) return sendJson(error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) })
      throw error
    }
    const recorded = { acceptance: acceptance! }
    await markProjectStateStale(project.projectId).catch(() => undefined)
    serverLog.info('feature accepted despite verification', { project: projectNamespace, intent: dirId, status: recorded.acceptance.verificationStatus, by: recorded.acceptance.acceptedBy })

    // The caller runs the final step itself through the ordinary execute-step
    // route, so merging and deploying keep their own guards and approvals.
    return sendJson(200, {
      acceptance: recorded.acceptance,
      nextStep: nextStepFor(await collectProjectArtifacts(projectNamespace, projectMeta.path)),
    })
  }

  /** Undo an acceptance: the feature goes back to whatever its verification says. */
  if (method === 'DELETE' && /^\/api\/projects\/[^/]+\/accept$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can withdraw an acceptance.'); if (denied) return denied
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) return sendJson(404, { error: 'Project namespace not found.' })
    const dirId = await currentIntentDirId(project.projectId, projectMeta.path)
    const withdrawn = Boolean(dirId && await readIntentDocument(project.projectId, projectMeta.path, dirId, ACCEPTANCE_FILE))
    if (dirId && withdrawn) {
      try {
        await changeIntentDocuments({
          projectId: project.projectId, projectRoot: projectMeta.path, dirId,
          changes: new Map([[ACCEPTANCE_FILE, null]]),
          by: `person:${auth?.user.name || auth?.user.email || 'local user'}`,
        })
      } catch (error) {
        if (error instanceof IntentActionRefused) return sendJson(error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) })
        throw error
      }
    }
    await markProjectStateStale(project.projectId).catch(() => undefined)
    return sendJson(200, { withdrawn })
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/tasks\/[^/]+\/run$/.test(url.pathname)) {
    const parts = url.pathname.split('/').filter(Boolean)
    const projectNamespace = parts[2]
    const taskId = decodeURIComponent(parts[4])
    // The bundle carries project and team memory and imported sources: members of the owning team only.
    const contextProject = await getProjectBySlug(projectNamespace)
    const deniedContext = requireProjectRole(contextProject, 'member', 'Only team members can run tasks.'); if (deniedContext) return deniedContext
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }
    // Test plan is required before individual task runs — enforces the "don't
    // work on tasks without a test plan" rule.
    const artifacts = await collectProjectArtifacts(projectNamespace, projectMeta.path)
    const hasTestPlan = artifacts.links.some((l) => l.stepLabel === 'Test Plan')
    if (!hasTestPlan) {
      return sendJson(409, { error: 'Cannot run individual tasks before a test plan exists. Run the `testplan` stage first.' })
    }
    const contextBundle = await projectContextBundle(contextProject, projectNamespace, projectMeta.path)
    const result = await runAIDLCSpecificTask({ cwd: projectMeta.path, orgId: await orgIdForProjectSlug(projectNamespace), taskId, sharedContextPrompt: contextBundle.promptBundle })
    return sendJson(200, result)
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/workstreams\/run$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    // The bundle carries project and team memory and imported sources: members of the owning team only.
    const contextProject = await getProjectBySlug(projectNamespace)
    const deniedContext = requireProjectRole(contextProject, 'member', 'Only team members can run workstreams.'); if (deniedContext) return deniedContext
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }
    const artifacts = await collectProjectArtifacts(projectNamespace, projectMeta.path)
    const hasTestPlan = artifacts.links.some((l) => l.stepLabel === 'Test Plan')
    if (!hasTestPlan) {
      return sendJson(409, { error: 'Cannot run a workstream before a test plan exists. Run the `testplan` stage first.' })
    }
    const body = await readJson<{ taskId?: string; workstreamTitle?: string }>(req)
    const contextBundle = await projectContextBundle(contextProject, projectNamespace, projectMeta.path)
    const result = await runAIDLCSpecificWorkstream({
      cwd: projectMeta.path,
      orgId: await orgIdForProjectSlug(projectNamespace),
      taskId: body.taskId,
      workstreamTitle: body.workstreamTitle,
      sharedContextPrompt: contextBundle.promptBundle,
    })
    return sendJson(200, result)
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/subagents$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    return sendJson(200, subagentJobs.get(projectNamespace)?.snapshot ?? createIdleSubagentSnapshot(projectNamespace))
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/subagents\/events$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const job = ensureSubagentJob(projectNamespace)
    return attachSubagentEventStream(req, job)
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/subagents\/cancel$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const job = ensureSubagentJob(projectNamespace)
    for (const session of job.activeSessions.values()) {
      void session.abort()
    }
    job.snapshot.status = 'error'
    job.snapshot.error = 'Cancelled by user.'
    job.snapshot.updatedAt = new Date().toISOString()
    emitSubagentJob(job)
    return sendJson(200, job.snapshot)
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/subagents\/retry$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    // The bundle carries project and team memory and imported sources: members of the owning team only.
    const contextProject = await getProjectBySlug(projectNamespace)
    const deniedContext = requireProjectRole(contextProject, 'member', 'Only team members can run sub-agents.'); if (deniedContext) return deniedContext
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }
    const body = await readJson<{ maxAgents?: number; model?: string }>(req)
    const contextBundle = await projectContextBundle(contextProject, projectNamespace, projectMeta.path)
    const model = await resolveSubagentModel(projectNamespace, body.model)
    const { projectId: subagentProjectId, targets: repoTargets } = await subagentRepoTargets(projectNamespace)
    const job = ensureSubagentJob(projectNamespace)
    job.snapshot = createIdleSubagentSnapshot(projectNamespace)
    emitSubagentJob(job)
    void startSubagentJob(job, projectMeta.path, contextBundle.promptBundle, body.maxAgents, model, repoTargets, subagentProjectId)
    return sendJson(202, job.snapshot)
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/subagents\/run$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    // The bundle carries project and team memory and imported sources: members of the owning team only.
    const contextProject = await getProjectBySlug(projectNamespace)
    const deniedContext = requireProjectRole(contextProject, 'member', 'Only team members can run sub-agents.'); if (deniedContext) return deniedContext
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }
    const body = await readJson<{ maxAgents?: number; model?: string }>(req)
    const contextBundle = await projectContextBundle(contextProject, projectNamespace, projectMeta.path)
    const job = ensureSubagentJob(projectNamespace)
    if (job.snapshot.status === 'running') {
      return sendJson(409, { error: 'Sub-agent job already running.' })
    }

    const model = await resolveSubagentModel(projectNamespace, body.model)
    const { projectId: subagentProjectId, targets: repoTargets } = await subagentRepoTargets(projectNamespace)
    void startSubagentJob(job, projectMeta.path, contextBundle.promptBundle, body.maxAgents, model, repoTargets, subagentProjectId)
    return sendJson(202, job.snapshot)
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/promotions$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const body = await readJson<{ title: string; content: string; targetFile?: string }>(req)
    return sendJson(200, await createPromotionProposal({
      orgId: await orgIdForProjectSlug(projectNamespace),
      projectNamespace,
      title: body.title,
      content: body.content,
      targetFile: body.targetFile,
    }))
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/chat$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }

    const body = await readJson<{ message?: string; model?: string }>(req)
    if (!body.message?.trim()) {
      return sendJson(400, { error: 'Message is required.' })
    }

    // Full context: the shared bundle WITH the project id (memory, imported
    // tickets, knowledge scope), a live operations snapshot (runs, timelines,
    // log tails, jobs, workers, repos, onboarding), the conversation so far,
    // and action tools so the assistant can act, not just advise.
    const ops = await buildAssistantOperationsContext(projectNamespace, projectMeta.path)
    const contextBundle = await buildContextBundle({ projectId: ops.projectId, projectSlug: projectNamespace, projectPath: projectMeta.path })
    const history = assistantHistory.get(projectNamespace) ?? []
    const actions: string[] = []
    const model = await resolveSubagentModel(projectNamespace, body.model)
    try {
      const answer = await runAIDLCAssistantChat({
        cwd: projectMeta.path,
        orgId: await orgIdForProjectSlug(projectNamespace),
        message: body.message,
        sharedContextPrompt: contextBundle.promptBundle,
        operationsContext: ops.markdown,
        history,
        projectId: ops.projectId,
        actionTools: buildAssistantActionTools(projectNamespace, ops.projectId, (line) => actions.push(line)),
        model,
      })
      if (!answer) {
        return sendJson(502, {
          error: 'The assistant returned no output. Check server logs and your LLM provider status/quota.',
        })
      }
      rememberAssistantTurn(projectNamespace, { role: 'user', content: body.message })
      rememberAssistantTurn(projectNamespace, { role: 'assistant', content: answer })
      const entries = (assistantHistory.get(projectNamespace) ?? []).map((turn) => ({ role: turn.role, content: turn.content, kind: 'chat' as const }))
      return sendJson(200, { answer, history: entries, actions, focusRunId: ops.latestRunId })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return sendJson(502, { error: message })
    }
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/assistant\/history$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const entries = (assistantHistory.get(projectNamespace) ?? []).map((turn) => ({ role: turn.role, content: turn.content, kind: 'chat' as const }))
    return sendJson(200, { history: entries })
  }

  if (method === 'DELETE' && /^\/api\/projects\/[^/]+\/assistant\/history$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    assistantHistory.delete(projectNamespace)
    return sendJson(200, { history: [] })
  }

  // ---- Project orchestrator config + jobs queue ----

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/orchestrator$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const orch = await getOrchestrator(project.projectId)
    // Surface speedMode from configJson so the UI can render + edit it directly
    // without needing to reach into the JSON bag.
    const rawSpeed = (orch.configJson as Record<string, unknown> | undefined)?.speed_mode
    const speedMode = rawSpeed === 'fast' || rawSpeed === 'balanced' || rawSpeed === 'quality' ? rawSpeed : 'balanced'
    return sendJson(200, { ...orch, speedMode })
  }

  if (method === 'PATCH' && /^\/api\/projects\/[^/]+\/orchestrator$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const body = await readJson<{
      autonomousMode?: boolean
      maxConcurrent?: number
      speedMode?: 'fast' | 'balanced' | 'quality'
      config?: Record<string, unknown>
    }>(req)
    // speedMode is stored inside config_json.speed_mode (shallow-merged in
    // upsertOrchestrator via `||`), so the worker can read it when building
    // engine options for a new run.
    const config = {
      ...(body.config ?? {}),
      ...(body.speedMode ? { speed_mode: body.speedMode } : {}),
    }
    const updated = await upsertOrchestrator({
      projectId: project.projectId,
      autonomousMode: body.autonomousMode,
      maxConcurrent: body.maxConcurrent,
      config: Object.keys(config).length > 0 ? config : undefined,
    })
    const rawSpeed = (updated.configJson as Record<string, unknown> | undefined)?.speed_mode
    const speedMode = rawSpeed === 'fast' || rawSpeed === 'balanced' || rawSpeed === 'quality' ? rawSpeed : 'balanced'
    return sendJson(200, { ...updated, speedMode })
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/jobs$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    return sendJson(200, await listJobsForProject(project.projectId))
  }

  // Force kill a job that is stuck: its run is cancelled (as Cancel does) and
  // the worker holding it is killed outright — for when the worker is hung or
  // gone and a polite cancel would never be acted on. The supervisor running
  // that worker kills it (SIGKILL) and starts a fresh one when there is work.
  if (method === 'POST' && /^\/api\/projects\/[^/]+\/jobs\/[^/]+\/kill$/.test(url.pathname)) {
    const parts = url.pathname.split('/')
    const slug = parts[3]!
    const jobId = decodeURIComponent(parts[5]!)
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const denied = requireProjectRole(project, 'member', 'Only team members can stop jobs.'); if (denied) return denied
    const by = auth?.user.email ?? 'local'
    const killed = await forceKillJob(project.projectId, jobId, by)
    if (!killed) return sendJson(404, { error: 'Job not found in this project.' })
    const { runId, claimants } = killed
    serverLog.warn('job force killed', { project: slug, jobId, runId, workers: claimants, by })
    return sendJson(200, { ok: true, jobs: await listJobsForProject(project.projectId) })
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/agents$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const sql = getDb()
    const agents = await sql<Array<{ agentId: string; role: string; status: string; sessionFile?: string; lastUsedAt?: string; warmedAt?: string }>>`
      SELECT agent_id AS "agentId", role, status, session_file AS "sessionFile", last_used_at AS "lastUsedAt", warmed_at AS "warmedAt"
        FROM project_agents WHERE project_id = ${project.projectId}
        ORDER BY warmed_at DESC
    `
    return sendJson(200, agents)
  }

  // ---- Read-only task tracker (parses tasks.md from the latest feature dir) ----

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/task-tracker$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const repos = await import('./lib/project-registry').then((m) => m.listRepos(project.projectId))
    const primary = pickRunnableRepo(repos)
    if (!primary?.localPath) return sendJson(200, { featureDir: undefined, items: [] })
    const tracker = await buildTaskTrackerRead(primary.localPath)
    return sendJson(200, tracker)
  }

  // ---- OAuth app credentials (organization-level, required before connecting) ----

  if (method === 'GET' && url.pathname === '/api/oauth-apps') {
    const denied = requireOrgAdmin('Only team owners or admins can view app credentials.'); if (denied) return denied
    return sendJson(200, await listOAuthApps(await orgIdOf(), origin))
  }

  // The Slack app signing secret is captured here (Slack's Basic Information →
  // App Credentials) and sealed; without it all Slack inbound fails closed.
  if (method === 'PUT' && url.pathname === '/api/oauth-apps/slack/signing-secret') {
    const denied = requireOrgAdmin('Only team owners or admins can set the Slack signing secret.'); if (denied) return denied
    const body = await readJson<{ signingSecret?: string }>(req)
    if (!body.signingSecret?.trim()) return sendJson(400, { error: 'A signing secret is required.' })
    try {
      await saveSlackSigningSecret(await orgIdOf(), body.signingSecret, auth?.user.userId ?? null)
      return sendJson(200, { ok: true, configured: true })
    } catch (error) {
      return sendJson(400, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  // GitHub App, created for the user through the manifest flow: this page
  // posts the manifest to GitHub, the user confirms there, GitHub redirects to
  // the manifest callback with a one-hour code that we convert into the app's
  // credentials. Installing the app then lands on /installed, which starts
  // the ordinary authorize flow to obtain the user token.
  if (method === 'GET' && url.pathname === '/api/oauth-apps/github/manifest') {
    const denied = requireOrgAdmin('Only team owners or admins can create the GitHub App.'); if (denied) return denied
    const organization = url.searchParams.get('org')?.trim() || undefined
    if (organization && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(organization)) return sendJson(400, { error: 'That is not a valid GitHub organization name.' })
    const { html } = githubAppManifestPage(origin, { organization, orgId: await orgIdOf() })
    return sendHtml(200, html)
  }
  if (method === 'GET' && url.pathname === '/api/oauth-apps/github/manifest/callback') {
    const back = (query: string) => new Response(null, { status: 302, headers: { location: `/organization?section=integrations&${query}` } })
    const code = url.searchParams.get('code')
    const manifestState = consumeManifestState(url.searchParams.get('state'))
    if (!code || !manifestState) return back(`error=${encodeURIComponent('The GitHub App setup link expired or was already used. Start again from Integrations.')}`)
    try {
      const app = await convertGitHubAppManifest(code)
      await saveGitHubAppFromManifest(manifestState.orgId, app, auth?.user.userId ?? null)
      forgetGitHubAppState(manifestState.orgId)
      serverLog.info('github app created from manifest', { slug: app.slug, owner: app.owner?.login, by: auth?.user.email ?? 'local' })
      return back('setup=github')
    } catch (error) {
      serverLog.warn('github app manifest conversion failed', { error: error instanceof Error ? error.message : String(error) })
      return back(`error=${encodeURIComponent(error instanceof Error ? error.message : String(error))}`)
    }
  }
  if (method === 'GET' && url.pathname === '/api/oauth-apps/github/installed') {
    const installationId = Number(url.searchParams.get('installation_id'))
    if (Number.isFinite(installationId) && installationId > 0) await recordGitHubInstallation(await orgIdOf(), installationId).catch(() => undefined)
    const returnTo = '/organization?section=integrations&connected=github'
    if (!(await resolveProvider(await orgIdOf(), 'github'))) return new Response(null, { status: 302, headers: { location: returnTo.replace('connected=github', `error=${encodeURIComponent('GitHub has no app credentials in Spaces; create the GitHub App first.')}`) } })
    return new Response(null, { status: 302, headers: { location: `/api/oauth/github/authorize?return=${encodeURIComponent(returnTo)}` } })
  }
  if ((method === 'PUT' || method === 'DELETE') && /^\/api\/oauth-apps\/[a-z]+$/.test(url.pathname)) {
    const provider = url.pathname.split('/').pop()!
    if (!isOAuthProviderId(provider)) return sendJson(404, { error: `Unknown provider "${provider}".` })
    const denied = requireOrgAdmin('Only team owners or admins can manage app credentials.'); if (denied) return denied
    if (method === 'DELETE') {
      await deleteOAuthApp(await orgIdOf(), provider)
      if (provider === 'github') forgetGitHubAppState(await orgIdOf())
      serverLog.info('oauth app credentials removed', { provider, by: auth?.user.email ?? 'local' })
      return sendJson(200, { ok: true, apps: await listOAuthApps(await orgIdOf(), origin) })
    }
    const body = await readJson<{ clientId?: string; clientSecret?: string }>(req)
    try {
      await saveOAuthApp(await orgIdOf(), provider, { clientId: body.clientId ?? '', clientSecret: body.clientSecret, updatedBy: auth?.user.userId ?? null })
      if (provider === 'github') forgetGitHubAppState(await orgIdOf())
    } catch (error) {
      return sendJson(400, { error: error instanceof Error ? error.message : String(error) })
    }
    serverLog.info('oauth app credentials saved', { provider, by: auth?.user.email ?? 'local' })
    return sendJson(200, { ok: true, apps: await listOAuthApps(await orgIdOf(), origin) })
  }

  // ---- App-level integrations ----

  if (method === 'GET' && url.pathname === '/api/integrations') {
    const denied = requireOrgAdmin('Only team owners or admins can view app integrations.'); if (denied) return denied
    return sendJson(200, await listAppIntegrations(await orgIdOf()))
  }

  if (method === 'DELETE' && /^\/api\/integrations\/[a-z]+$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can disconnect app integrations.'); if (denied) return denied
    const kind = url.pathname.split('/').pop() as AppIntegrationKind
    await disconnectAppIntegration(await orgIdOf(), kind)
    return sendJson(200, { ok: true })
  }

  if (method === 'POST' && url.pathname === '/api/integrations/figma/verify') {
    const denied = requireOrgAdmin('Only team owners or admins can verify Figma credentials.'); if (denied) return denied
    const body = (await req.json().catch(() => ({}))) as { token?: string }
    let token = body.token?.trim()
    let isPat: boolean | undefined
    const orgId = await orgIdOf()
    if (!token) {
      const creds = await getAppIntegrationCredentials(orgId, 'figma')
      if (typeof creds?.access_token === 'string') {
        token = creds.access_token
        isPat = creds.isPat !== false
      }
    }
    if (!token) {
      return sendJson(400, { ok: false, error: 'No Figma credentials found. Provide a token or connect Figma first.' })
    }
    const { verifyFigmaToken } = await import('./lib/figma-tools')
    const result = await verifyFigmaToken(token, isPat)
    if (!result.ok) {
      return sendJson(400, result)
    }
    const existing = await getAppIntegration(orgId, 'figma')
    if (existing && existing.status === 'connected') {
      await upsertAppIntegration({ orgId, kind: 'figma', status: 'connected' })
    }
    return sendJson(200, result)
  }

  if (method === 'POST' && url.pathname === '/api/integrations/figma/token') {
    const denied = requireOrgAdmin('Only team owners or admins can connect Figma via token.'); if (denied) return denied
    const body = (await req.json().catch(() => ({}))) as { token?: string; displayName?: string }
    const token = body.token?.trim()
    if (!token) return sendJson(400, { ok: false, error: 'Token is required.' })

    const { verifyFigmaToken } = await import('./lib/figma-tools')
    const verification = await verifyFigmaToken(token, true)
    if (!verification.ok) {
      return sendJson(400, { ok: false, error: verification.error || 'Failed to verify Figma personal access token.' })
    }

    const orgId = await orgIdOf()
    const user = verification.user
    const autoName = user?.email ? `Figma (${user.email})` : user?.handle ? `Figma (${user.handle})` : 'Figma (PAT)'
    const displayName = body.displayName?.trim() || autoName

    const row = await upsertAppIntegration({
      orgId,
      kind: 'figma',
      status: 'connected',
      displayName,
      config: {
        authType: 'pat',
        userId: user?.id,
        userHandle: user?.handle || user?.email,
      },
      credentials: {
        access_token: token,
        token_type: 'bearer',
        isPat: true,
      },
    })

    return sendJson(200, {
      ok: true,
      integration: {
        kind: 'figma',
        status: 'connected',
        displayName: row.displayName,
        credentialsOk: true,
        lastSyncedAt: new Date().toISOString(),
      },
    })
  }

  if (method === 'POST' && url.pathname === '/api/integrations/railway/verify') {
    const denied = requireOrgAdmin('Only team owners or admins can verify Railway credentials.'); if (denied) return denied
    const body = (await req.json().catch(() => ({}))) as { token?: string; tokenType?: RailwayTokenType }
    const orgId = await orgIdOf()
    let token = body.token?.trim()
    let tokenType = body.tokenType ?? 'workspace'
    if (!token) {
      const creds = await getAppIntegrationCredentials(orgId, 'railway')
      if (typeof creds?.access_token === 'string') {
        token = creds.access_token
        tokenType = (creds.tokenType as RailwayTokenType | undefined) ?? tokenType
      }
    }
    if (!token) return sendJson(400, { ok: false, error: 'No Railway credentials found. Provide a token or connect Railway first.' })
    const result = await verifyRailwayCredential(token, tokenType)
    return sendJson(result.ok ? 200 : 400, result)
  }

  if (method === 'POST' && url.pathname === '/api/integrations/railway/token') {
    const denied = requireOrgAdmin('Only team owners or admins can connect Railway via token.'); if (denied) return denied
    const body = (await req.json().catch(() => ({}))) as { token?: string; tokenType?: RailwayTokenType; displayName?: string }
    const token = body.token?.trim()
    if (!token) return sendJson(400, { ok: false, error: 'Token is required.' })
    const tokenType: RailwayTokenType = body.tokenType === 'account' || body.tokenType === 'project' ? body.tokenType : 'workspace'
    const verification = await verifyRailwayCredential(token, tokenType)
    if (!verification.ok) return sendJson(400, { ok: false, error: verification.error || 'Failed to verify the Railway credential.' })

    const orgId = await orgIdOf()
    const identity = verification.identity
    const scopeName = identity?.workspaceName ?? identity?.accountName
    const autoName = scopeName ? `Railway (${scopeName})` : 'Railway'
    const displayName = body.displayName?.trim() || autoName
    const row = await upsertAppIntegration({
      orgId,
      kind: 'railway',
      status: 'connected',
      displayName,
      config: {
        authType: 'token',
        tokenType,
        workspaceId: identity?.workspaceId,
        workspaceName: identity?.workspaceName,
        accountName: identity?.accountName,
      },
      credentials: { access_token: token, isPat: true, tokenType },
    })
    await clearCredentialLinkErrors(orgId).catch(() => 0)
    return sendJson(200, {
      ok: true,
      integration: { kind: 'railway', status: 'connected', displayName: row.displayName, credentialsOk: true, lastSyncedAt: new Date().toISOString() },
    })
  }

  // Email (Resend) is an org-scoped token integration like Figma/Railway: the API
  // key is verified against Resend, sealed with ENCRYPTION_KEY and never returned.
  if (method === 'POST' && url.pathname === '/api/integrations/email/verify') {
    const denied = requireOrgAdmin('Only team owners or admins can verify email credentials.'); if (denied) return denied
    const body = (await req.json().catch(() => ({}))) as { apiKey?: string }
    let apiKey = body.apiKey?.trim()
    if (!apiKey) {
      const creds = await getAppIntegrationCredentials(await orgIdOf(), 'email')
      if (typeof creds?.api_key === 'string') apiKey = creds.api_key
    }
    if (!apiKey) return sendJson(400, { ok: false, error: 'An API key is required.' })
    const result = await verifyEmailCredential(apiKey)
    return sendJson(result.ok ? 200 : 400, result)
  }

  if (method === 'POST' && url.pathname === '/api/integrations/email/token') {
    const denied = requireOrgAdmin('Only team owners or admins can connect email.'); if (denied) return denied
    const body = (await req.json().catch(() => ({}))) as { apiKey?: string; fromAddress?: string; fromName?: string; displayName?: string }
    const apiKey = body.apiKey?.trim()
    const fromAddress = body.fromAddress?.trim()
    if (!apiKey) return sendJson(400, { ok: false, error: 'An API key is required.' })
    if (!fromAddress || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fromAddress)) return sendJson(400, { ok: false, error: 'A valid from address is required.' })
    const verification = await verifyEmailCredential(apiKey)
    if (!verification.ok) return sendJson(400, { ok: false, error: verification.message })
    if (!domainVerified(fromAddress, verification.domains)) {
      return sendJson(400, { ok: false, error: `The domain in ${fromAddress} is not verified in this Resend account. Verify it there first.` })
    }
    const orgId = await orgIdOf()
    const row = await upsertAppIntegration({
      orgId,
      kind: 'email',
      status: 'connected',
      displayName: body.displayName?.trim() || 'Resend',
      config: { fromAddress, fromName: body.fromName?.trim() || undefined },
      credentials: { api_key: apiKey },
    })
    return sendJson(200, {
      ok: true,
      integration: { kind: 'email', status: 'connected', displayName: row.displayName, credentialsOk: true, lastSyncedAt: new Date().toISOString() },
    })
  }

  // ---- Inbound work intake (012-inbound-outbound-slack) ----
  // Datadog is a token integration like Figma/Railway: API + application key are
  // verified, sealed and never returned. Intake routes are org-scoped.

  if (method === 'POST' && url.pathname === '/api/integrations/datadog/verify') {
    const denied = requireOrgAdmin('Only team owners or admins can verify Datadog credentials.'); if (denied) return denied
    const body = await readJson<{ apiKey?: string; appKey?: string; site?: string }>(req)
    const orgId = await orgIdOf()
    let apiKey = body.apiKey?.trim()
    let appKey = body.appKey?.trim()
    let site = body.site?.trim()
    if (!apiKey || !appKey) {
      const creds = await import('./lib/app-integrations').then((m) => m.getAppIntegrationCredentials(orgId, 'datadog'))
      if (typeof creds?.api_key === 'string') apiKey = apiKey || creds.api_key
      if (typeof creds?.app_key === 'string') appKey = appKey || creds.app_key
      if (!site && typeof creds?.site === 'string') site = creds.site
    }
    if (!apiKey || !appKey) return sendJson(400, { ok: false, error: 'Both the API key and the application key are required.' })
    const result = await verifyDatadog({ apiKey, appKey, site })
    return sendJson(result.ok ? 200 : 400, result)
  }

  if (method === 'POST' && url.pathname === '/api/integrations/datadog/token') {
    const denied = requireOrgAdmin('Only team owners or admins can connect Datadog.'); if (denied) return denied
    const body = await readJson<{ apiKey?: string; appKey?: string; site?: string; displayName?: string }>(req)
    const apiKey = body.apiKey?.trim()
    const appKey = body.appKey?.trim()
    const site = body.site?.trim() || 'datadoghq.com'
    if (!apiKey || !appKey) return sendJson(400, { ok: false, error: 'Both the API key and the application key are required.' })
    const verification = await verifyDatadog({ apiKey, appKey, site })
    if (!verification.ok) return sendJson(400, { ok: false, error: verification.error || 'Failed to verify the Datadog credentials.' })
    const orgId = await orgIdOf()
    const { upsertAppIntegration } = await import('./lib/app-integrations')
    const row = await upsertAppIntegration({
      orgId, kind: 'datadog', status: 'connected',
      displayName: body.displayName?.trim() || `Datadog (${site})`,
      config: { site },
      credentials: { api_key: apiKey, app_key: appKey, site },
    })
    return sendJson(200, { ok: true, integration: { kind: 'datadog', status: 'connected', displayName: row.displayName, credentialsOk: true } })
  }

  if (method === 'GET' && url.pathname === '/api/intake') {
    const orgId = await orgIdOf()
    const stateParam = url.searchParams.get('state')
    const sourceParam = url.searchParams.get('source')
    const priorityParam = url.searchParams.get('priority')
    const result = await listIntake(orgId, {
      state: stateParam && (INTAKE_STATES as readonly string[]).includes(stateParam) ? (stateParam as IntakeState) : 'new',
      source: sourceParam && (INTAKE_SOURCES as readonly string[]).includes(sourceParam) ? (sourceParam as IntakeSource) : undefined,
      priority: priorityParam && (INTAKE_PRIORITIES as readonly string[]).includes(priorityParam) ? (priorityParam as IntakePriority) : undefined,
      limit: Number(url.searchParams.get('limit')) || undefined,
      cursor: url.searchParams.get('cursor') ?? undefined,
    })
    return sendJson(200, result)
  }

  if (method === 'GET' && url.pathname === '/api/intake/sources') {
    return sendJson(200, { sources: await listIntakeSources(await orgIdOf()) })
  }

  if (method === 'PUT' && url.pathname === '/api/intake/sources') {
    const denied = requireOrgAdmin('Only team owners or admins can configure intake sources.'); if (denied) return denied
    const body = await readJson<{ kind?: IntakeSource; label?: string; scopeKey?: string; config?: Record<string, unknown>; enabled?: boolean; syncIntervalMinutes?: number }>(req)
    if (!body.kind || !(INTAKE_SOURCES as readonly string[]).includes(body.kind)) return sendJson(400, { error: `kind must be one of ${INTAKE_SOURCES.join(', ')}.` })
    if (!body.label?.trim() || !body.scopeKey?.trim()) return sendJson(400, { error: 'label and scopeKey are required.' })
    const source = await upsertIntakeSource({ orgId: await orgIdOf(), kind: body.kind, label: body.label.trim(), scopeKey: body.scopeKey.trim(), config: body.config, enabled: body.enabled, syncIntervalMinutes: body.syncIntervalMinutes })
    return sendJson(200, { source })
  }

  if (method === 'PATCH' && /^\/api\/intake\/sources\/[^/]+$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can configure intake sources.'); if (denied) return denied
    const body = await readJson<{ label?: string; scopeKey?: string; config?: Record<string, unknown>; enabled?: boolean }>(req)
    if ([body.label, body.scopeKey].some((value) => value !== undefined && (typeof value !== 'string' || !value.trim()))) return sendJson(400, { error: 'label and scopeKey cannot be empty.' })
    if (body.config !== undefined && (typeof body.config !== 'object' || body.config === null || Array.isArray(body.config))) return sendJson(400, { error: 'config must be an object.' })
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return sendJson(400, { error: 'enabled must be true or false.' })
    const sourceId = url.pathname.split('/')[4]!
    const orgId = await orgIdOf()
    if (!(await listIntakeSources(orgId)).some((source) => source.sourceId === sourceId)) return sendJson(404, { error: 'Source not found.' })
    const source = await updateIntakeSource(orgId, sourceId, { label: body.label?.trim(), scopeKey: body.scopeKey?.trim(), config: body.config, enabled: body.enabled })
    if (source === 'taken') return sendJson(409, { error: 'Another source already watches that. Edit or remove that one instead.' })
    return source ? sendJson(200, { source }) : sendJson(404, { error: 'Source not found.' })
  }

  if (method === 'DELETE' && /^\/api\/intake\/sources\/[^/]+$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can configure intake sources.'); if (denied) return denied
    const sourceId = url.pathname.split('/')[4]!
    const ok = await deleteIntakeSource(await orgIdOf(), sourceId)
    return ok ? sendJson(200, { ok: true }) : sendJson(404, { error: 'Source not found.' })
  }

  if (method === 'GET' && url.pathname === '/api/intake/autopilot') {
    return sendJson(200, await autopilotStatus(await orgIdOf()))
  }

  if (method === 'PUT' && url.pathname === '/api/intake/autopilot') {
    const denied = requireOrgAdmin('Only team owners or admins can change inbox automation.'); if (denied) return denied
    const body = await readJson<{ enabled?: unknown; startWork?: unknown; dailyLimit?: unknown }>(req)
    const { enabled, startWork, dailyLimit } = body
    if ([enabled, startWork].some((value) => value !== undefined && typeof value !== 'boolean')) return sendJson(400, { error: 'enabled and startWork must be true or false.' })
    if (dailyLimit !== undefined && !(Number.isInteger(dailyLimit) && Number(dailyLimit) >= 1 && Number(dailyLimit) <= 50)) return sendJson(400, { error: 'The daily limit must be a whole number from 1 to 50.' })
    const status = await setAutopilot(await orgIdOf(), {
      ...(enabled === undefined ? {} : { enabled: enabled as boolean }),
      ...(startWork === undefined ? {} : { startWork: startWork as boolean }),
      ...(dailyLimit === undefined ? {} : { dailyLimit: dailyLimit as number }),
    }, auth?.user.userId ?? null)
    // Begin right away instead of at the next sync.
    if (status.enabled) void runIntakeAutopilot().catch((error) => serverLog.warn('inbox automation failed', { error: error instanceof Error ? error.message : String(error) }))
    return sendJson(200, status)
  }

  if (method === 'GET' && url.pathname === '/api/intake/routing-rules') {
    return sendJson(200, { rules: await listRoutingRules(await orgIdOf()) })
  }

  if (method === 'PUT' && url.pathname === '/api/intake/routing-rules') {
    const denied = requireOrgAdmin('Only team owners or admins can configure routing rules.'); if (denied) return denied
    const body = await readJson<{ rules?: Array<Record<string, unknown>> }>(req)
    if (!Array.isArray(body.rules)) return sendJson(400, { error: 'rules must be an array.' })
    try {
      const rules = body.rules.map((rule, index) => {
        if (!rule.label || typeof rule.label !== 'string') throw new Error(`Rule ${index + 1} needs a label.`)
        if (rule.autoStart === true && !rule.targetProjectId) throw new Error(`"${rule.label}" needs a project before it can start work by itself.`)
        const workKind = rule.workKind === 'feature' || rule.workKind === 'bugfix' ? rule.workKind : ('auto' as const)
        return {
          ruleId: typeof rule.ruleId === 'string' ? rule.ruleId : undefined,
          label: rule.label,
          enabled: rule.enabled !== false,
          priorityOrder: Number(rule.priorityOrder) || 0,
          match: (rule.match ?? {}) as Record<string, never>,
          targetProjectId: (rule.targetProjectId as string | null) ?? null,
          targetTeamId: (rule.targetTeamId as string | null) ?? null,
          targetPriority: (rule.targetPriority as IntakePriority | null) ?? null,
          autoStart: rule.autoStart === true,
          workKind,
          dailyLimit: Math.min(50, Math.max(1, Math.round(Number(rule.dailyLimit)) || 3)),
        }
      })
      return sendJson(200, { rules: await replaceRoutingRules(await orgIdOf(), rules as never, auth?.user.userId ?? null) })
    } catch (error) {
      return sendJson(400, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  if (method === 'PATCH' && /^\/api\/intake\/[^/]+$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can triage intake items.'); if (denied) return denied
    const orgId = await orgIdOf()
    const intakeId = url.pathname.split('/')[3]!
    if (!(await getIntakeItem(orgId, intakeId))) return sendJson(404, { error: 'Intake item not found.' })
    const body = await readJson<{ priority?: IntakePriority; suggestedProjectId?: string; ruleOverride?: boolean }>(req)
    let item
    if (body.priority !== undefined) {
      if (!(INTAKE_PRIORITIES as readonly string[]).includes(body.priority)) return sendJson(400, { error: `priority must be one of ${INTAKE_PRIORITIES.join(', ')}.` })
      item = await setIntakePriority({ orgId, intakeId, priority: body.priority, actorUserId: auth?.user.userId ?? null, actorSurface: 'app' })
    }
    if (body.suggestedProjectId !== undefined || body.ruleOverride) {
      item = await markRuleOverride({ orgId, intakeId, actorUserId: auth?.user.userId ?? null, actorSurface: 'app', projectId: body.suggestedProjectId ?? null, priority: body.priority })
    }
    return sendJson(200, { item: item ?? (await getIntakeItem(orgId, intakeId)) })
  }

  if (method === 'POST' && /^\/api\/intake\/[^/]+\/convert$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can convert intake items.'); if (denied) return denied
    const orgId = await orgIdOf()
    const intakeId = url.pathname.split('/')[3]!
    const body = await readJson<{ projectId?: string; workKind?: WorkKind }>(req)
    if (!body.projectId) return sendJson(400, { error: 'projectId is required.' })
    if (body.workKind !== 'feature' && body.workKind !== 'bugfix') return sendJson(400, { error: 'workKind must be feature or bugfix.' })
    const result = await convertIntakeItem({ orgId, intakeId, projectId: body.projectId, workKind: body.workKind, actorUserId: auth?.user.userId ?? null, actorSurface: 'app' })
    if ('error' in result) return sendJson(result.status, { error: result.error })
    // Best-effort source update; a failure is recorded and never undoes the conversion (FR-008).
    try {
      const pushed = await pushIntakeSourceUpdate({ intakeId, workKind: body.workKind }, result.item)
      await markSourceUpdate({ intakeId, state: pushed.state, error: pushed.error ?? null })
    } catch (error) {
      await markSourceUpdate({ intakeId, state: 'failed', error: error instanceof Error ? error.message : String(error) })
    }
    return sendJson(200, { intakeId, state: 'converted', link: result.link })
  }

  if (method === 'POST' && /^\/api\/intake\/[^/]+\/dismiss$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can triage intake items.'); if (denied) return denied
    const orgId = await orgIdOf()
    const intakeId = url.pathname.split('/')[3]!
    const body = await readJson<{ reason?: string }>(req)
    if (!body.reason?.trim()) return sendJson(400, { error: 'A reason is required to dismiss an item.' })
    const item = await dismissIntakeItem({ orgId, intakeId, reason: body.reason.trim(), actorUserId: auth?.user.userId ?? null, actorSurface: 'app' })
    return item ? sendJson(200, { item }) : sendJson(404, { error: 'Intake item not found.' })
  }

  if (method === 'POST' && /^\/api\/intake\/[^/]+\/restore$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can triage intake items.'); if (denied) return denied
    const orgId = await orgIdOf()
    const intakeId = url.pathname.split('/')[3]!
    const item = await restoreIntakeItem({ orgId, intakeId, actorUserId: auth?.user.userId ?? null, actorSurface: 'app' })
    return item ? sendJson(200, { item }) : sendJson(404, { error: 'Intake item not found.' })
  }

  if (method === 'POST' && /^\/api\/intake\/[^/]+\/merge$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can triage intake items.'); if (denied) return denied
    const orgId = await orgIdOf()
    const intakeId = url.pathname.split('/')[3]!
    const body = await readJson<{ intoId?: string; reason?: string }>(req)
    if (!body.intoId) return sendJson(400, { error: 'intoId is required.' })
    const item = await mergeIntakeItems({ orgId, intakeId, intoId: body.intoId, reason: body.reason ?? null, actorUserId: auth?.user.userId ?? null, actorSurface: 'app' })
    return item ? sendJson(200, { item }) : sendJson(404, { error: 'Intake item not found.' })
  }

  // ---- Outbound subscriptions (012-inbound-outbound-slack, US4) ----

  if (method === 'GET' && url.pathname === '/api/outbound/subscriptions') {
    const orgId = await orgIdOf()
    const projectId = url.searchParams.get('projectId')
    return sendJson(200, { subscriptions: await listSubscriptions(orgId, projectId ?? undefined), deliveries: await listDeliveries(orgId, 50) })
  }

  if (method === 'PUT' && url.pathname === '/api/outbound/subscriptions') {
    const denied = requireOrgAdmin('Only team owners or admins can configure outbound triggers.'); if (denied) return denied
    const body = await readJson<{ subscriptionId?: string; projectId?: string | null; eventKind?: OutboundEventKind; targetKind?: OutboundTargetKind; action?: OutboundAction; targetConfig?: Record<string, unknown>; enabled?: boolean }>(req)
    if (!body.eventKind || !(OUTBOUND_EVENT_KINDS as readonly string[]).includes(body.eventKind)) return sendJson(400, { error: `eventKind must be one of ${OUTBOUND_EVENT_KINDS.join(', ')}.` })
    if (!body.targetKind || !(OUTBOUND_TARGET_KINDS as readonly string[]).includes(body.targetKind)) return sendJson(400, { error: `targetKind must be one of ${OUTBOUND_TARGET_KINDS.join(', ')}.` })
    if (!body.action || !(OUTBOUND_ACTIONS as readonly string[]).includes(body.action)) return sendJson(400, { error: `action must be one of ${OUTBOUND_ACTIONS.join(', ')}.` })
    const subscription = await upsertSubscription({
      orgId: await orgIdOf(), subscriptionId: body.subscriptionId, projectId: body.projectId ?? null,
      eventKind: body.eventKind, targetKind: body.targetKind, action: body.action,
      targetConfig: body.targetConfig, enabled: body.enabled, createdBy: auth?.user.userId ?? null,
    })
    return sendJson(200, { subscription })
  }

  if (method === 'DELETE' && /^\/api\/outbound\/subscriptions\/[^/]+$/.test(url.pathname)) {
    const denied = requireOrgAdmin('Only team owners or admins can configure outbound triggers.'); if (denied) return denied
    const subscriptionId = url.pathname.split('/')[4]!
    const ok = await deleteSubscription(await orgIdOf(), subscriptionId)
    return ok ? sendJson(200, { ok: true }) : sendJson(404, { error: 'Subscription not found.' })
  }

  // ---- Slack identity verification (session-authenticated) ----
  if (method === 'GET' && /^\/api\/slack\/identity\/[^/]+$/.test(url.pathname)) {
    const token = decodeURIComponent(url.pathname.split('/')[4]!)
    const verified = await verifySlackIdentityToken(token)
    if (verified.verdict === 'invalid') return sendJson(404, { error: 'This verification link is invalid.' })
    if (verified.verdict === 'revoked') return sendJson(409, { error: 'This verification link was revoked.' })
    if (verified.verdict === 'expired') return sendJson(409, { error: 'This verification link has expired. Ask for a new one in Slack.' })
    return sendJson(200, { state: verified.verdict === 'consumed' ? 'verified' : 'pending', member: verified.link ? { userId: verified.link.userId, email: verified.link.email } : null })
  }

  if (method === 'POST' && /^\/api\/slack\/identity\/[^/]+\/confirm$/.test(url.pathname)) {
    if (!auth) return sendJson(401, { error: 'Sign in required.', code: 'unauthenticated' })
    const token = decodeURIComponent(url.pathname.split('/')[4]!)
    const result = await confirmSlackIdentity(token, auth.user.userId)
    if (result.ok) return sendJson(200, { ok: true, link: result.link })
    if (result.reason === 'wrong_recipient') return sendJson(403, { error: 'This link belongs to another person.' })
    return sendJson(409, { error: result.reason === 'consumed' ? 'This link was already used.' : 'This verification link is invalid or expired.' })
  }

  // ---- OAuth authorize + callback (app-level, no projectId) ----

  if (method === 'GET' && /^\/api\/oauth\/[^/]+\/authorize$/.test(url.pathname)) {
    const provider = url.pathname.split('/')[3]!
    // mode=login (GitHub only) signs a user in instead of storing an app-level token.
    const loginMode = provider === 'github' && url.searchParams.get('mode') === 'login'
    // Signing in uses the deployment's own GitHub app and never an organization's
    // integration credentials; connecting an integration always uses the caller's own.
    const cfg = loginMode ? resolveGitHubLoginProvider() : await resolveProvider(await orgIdOf(), provider)
    const authorizeOrg = loginMode ? undefined : await orgIdOf()
    if (!cfg) {
      const message = loginMode
        ? 'Signing in with GitHub is not set up for this site. Sign in with your email and password instead.'
        : `Provider "${provider}" has no app credentials yet. Set it up under Organization → Integrations.`
      return loginMode
        ? sendHtml(409, `<!doctype html><html><body style="font-family:system-ui;padding:40px;text-align:center"><h1>GitHub sign-in unavailable</h1><p>${message}</p><p><a href="/">Back to sign in</a></p></body></html>`)
        : sendJson(400, { error: message })
    }
    // A GitHub App deleted on GitHub would send the browser to a GitHub 404; say so instead.
    if (authorizeOrg && provider === 'github' && (await githubAppAlive(authorizeOrg).catch(() => undefined)) === false) {
      return sendJson(409, { error: 'This GitHub App no longer exists on GitHub. Create it again under Organization → Integrations.', code: 'github_app_missing' })
    }
    const callbackUrl = `${origin}/api/oauth/${provider}/callback`
    // projectId is legacy: keep it optional in state so old links don't 500.
    if (!loginMode) {
      const denied = requireOrgAdmin('Only team owners or admins can connect organization integrations.'); if (denied) return denied
    }
    const projectIdOrEmpty = loginMode ? `__login__:${url.searchParams.get('invite') ?? ''}` : (url.searchParams.get('projectId') ?? '')
    // Optional same-tab flows (GitHub App install) come back to a page in the app instead of a "close this window" notice.
    const wantedReturn = url.searchParams.get('return') ?? ''
    const returnTo = wantedReturn.startsWith('/') && !wantedReturn.startsWith('//') ? wantedReturn : undefined
    const { redirectUrl } = beginAuthorization(cfg, projectIdOrEmpty, callbackUrl, returnTo, authorizeOrg)
    return new Response(null, { status: 302, headers: { location: redirectUrl } })
  }

  if (method === 'GET' && /^\/api\/oauth\/[^/]+\/callback$/.test(url.pathname)) {
    const provider = url.pathname.split('/')[3]!
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    if (!code || !state) return sendJson(400, { error: 'Missing code or state.' })
    const pending = consumeState(state)
    if (!pending || pending.provider !== provider) return sendJson(400, { error: 'Invalid or expired OAuth state.' })
    // A sign-in comes back to the deployment's own app; an integration comes back
    // to the organization pinned in the state, so its token lands with that tenant.
    const signingIn = provider === 'github' && pending.projectId.startsWith('__login__')
    const callbackOrg = pending.orgId ?? (await getDefaultOrgId())
    const cfg = signingIn ? resolveGitHubLoginProvider() : await resolveProvider(callbackOrg, provider)
    if (!cfg) return sendJson(400, { error: signingIn ? 'Signing in with GitHub is not set up for this site.' : `Provider "${provider}" no longer has app credentials.` })

    const callbackUrl = `${origin}/api/oauth/${provider}/callback`
    try {
      const tokens = await exchangeCode(cfg, code, callbackUrl)

      // GitHub sign-in: find or create the user from the GitHub identity and
      // start a session (the token is used once, never stored as an integration).
      if (provider === 'github' && pending.projectId.startsWith('__login__')) {
        const inviteToken = pending.projectId.slice('__login__:'.length) || undefined
        const ghHeaders = { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'pi-speckit-pdlc' }
        const ghUser = (await (await fetch('https://api.github.com/user', { headers: ghHeaders })).json()) as { login: string; name?: string | null; email?: string | null; avatar_url?: string }
        let email = ghUser.email ?? undefined
        if (!email) {
          const emails = (await (await fetch('https://api.github.com/user/emails', { headers: ghHeaders })).json().catch(() => [])) as Array<{ email: string; primary: boolean; verified: boolean }>
          email = emails.find((e) => e.primary && e.verified)?.email ?? emails.find((e) => e.verified)?.email
        }
        if (!ghUser.login) return sendJson(502, { error: 'GitHub did not return a user.' })
        let user = await getUserByGitHubLogin(ghUser.login) ?? (email ? await getUserByEmail(email) : undefined)
        const first = (await countUsers()) === 0
        const invite = inviteToken ? await getInviteByToken(inviteToken) : undefined
        if (!user) {
          if (!first && !invite && process.env.OPEN_REGISTRATION !== '1') {
            return sendHtml(403, `<!doctype html><html><body style="font-family:system-ui;padding:40px;text-align:center"><h1>Invitation required</h1><p>No account exists for GitHub user <b>${ghUser.login}</b>. Ask a team owner or admin for an invite link, then sign in from it.</p></body></html>`)
          }
          if (!email) return sendHtml(400, `<!doctype html><html><body style="font-family:system-ui;padding:40px;text-align:center"><h1>No verified email</h1><p>Your GitHub account has no verified email we can use. Add one on GitHub and try again.</p></body></html>`)
          user = await createUser({ email, name: ghUser.name?.trim() || ghUser.login, githubLogin: ghUser.login, avatarUrl: ghUser.avatar_url })
        } else if (!user.githubLogin) {
          await linkGitHub(user.userId, ghUser.login, ghUser.avatar_url)
        }
        let teamId: string | undefined
        if (invite) { try { teamId = (await acceptInvite(inviteToken!, user)).teamId } catch { /* shown on the invite page later */ } }
        else if ((await listTeamsForUser(user.userId)).length === 0) teamId = (await bootstrapOrganization(user, { adoptLegacy: first })).team.teamId
        const { token: session } = await createSession(user.userId, req, teamId)
        return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': sessionCookie(session, req) } })
      }

      // Atlassian OAuth grants access to both Jira and Confluence — record both slots.
      const kinds: AppIntegrationKind[] = provider === 'atlassian' ? ['jira', 'confluence'] : [provider as AppIntegrationKind]
      // expires_at lets token lookups refresh before expiry (GitHub App user tokens, Atlassian).
      const credentials = withExpiry(tokens as unknown as Record<string, unknown>)
      // Railway OAuth is observation-only; a failed identity probe stores the
      // connection as `error` so the UI asks for a reconnect.
      let railwayOauthStatus: 'connected' | 'error' = 'connected'
      for (const kind of kinds) {
        let displayName: string | undefined
        let config: Record<string, unknown> | undefined
        if (kind === 'figma') {
          try {
            const { verifyFigmaToken } = await import('./lib/figma-tools')
            const info = await verifyFigmaToken(tokens.access_token, false)
            if (info.ok && info.user) {
              displayName = info.user.email ? `Figma (${info.user.email})` : info.user.handle ? `Figma (${info.user.handle})` : 'Figma'
              config = { authType: 'oauth', userId: info.user.id, userHandle: info.user.email || info.user.handle }
            }
          } catch {
            displayName = 'Figma'
          }
        }
        if (kind === 'railway') {
          // OAuth is observation-only. Persist that fact even when the identity
          // probe fails, so `decideRelease` fails closed with reconnect guidance
          // instead of treating a failed connection as release-capable.
          config = { authType: 'oauth', tokenType: 'workspace' }
          try {
            const info = await verifyRailwayCredential(tokens.access_token, 'workspace')
            if (info.ok && info.identity) {
              const scopeName = info.identity.workspaceName ?? info.identity.accountName
              displayName = scopeName ? `Railway (${scopeName})` : 'Railway'
              config = {
                authType: 'oauth',
                tokenType: 'workspace',
                workspaceId: info.identity.workspaceId,
                workspaceName: info.identity.workspaceName,
                accountName: info.identity.accountName,
              }
            } else {
              railwayOauthStatus = 'error'
              displayName = 'Railway (reconnect needed)'
            }
          } catch {
            railwayOauthStatus = 'error'
            displayName = 'Railway (reconnect needed)'
          }
        }
        await upsertAppIntegration({ orgId: callbackOrg, kind, status: kind === 'railway' ? railwayOauthStatus : 'connected', displayName, config, credentials })
        if (kind === 'railway' && railwayOauthStatus === 'connected') await clearCredentialLinkErrors(callbackOrg).catch(() => 0)
        // A reconnect may pick another Atlassian site: look the site up again on next use.
        if (kind === 'jira' || kind === 'confluence') await forgetAppIntegrationConfig(callbackOrg, kind, ['cloudId', 'siteUrl'])
      }
      // GitHub connected → index every visible repository (name, language,
      // topics, README use case) so plans can name repos without upfront selection.
      if (provider === 'github') {
        void syncGitHubRepoCatalog(callbackOrg).catch((error) => serverLog.warn('GitHub catalog sync failed', { error: error instanceof Error ? error.message : String(error) }))
      }
      // Slack connected → a channel for every project of the organization.
      if (provider === 'slack') {
        void import('./lib/slack').then((m) => m.ensureChannelsForOrg(callbackOrg))
          .then((n) => serverLog.info('Slack project channels ready', { org: callbackOrg, channels: n }))
          .catch((error) => serverLog.warn('creating Slack project channels failed', { error: error instanceof Error ? error.message : String(error) }))
      }
      if (pending.returnTo) return new Response(null, { status: 302, headers: { location: pending.returnTo } })
      return sendHtml(200, `<!doctype html><html><body style="font-family:system-ui;padding:40px;text-align:center"><h1>✅ ${provider} connected</h1><p>App-level integration stored. You can close this window and return to the app.</p><p><a href="/organization?section=integrations">Back to Spaces</a></p><script>window.close()</script></body></html>`)
    } catch (error) {
      return sendJson(500, { error: `OAuth token exchange failed: ${error instanceof Error ? error.message : String(error)}` })
    }
  }

  // ---- Project deployment (Railway) ----
  const deploymentRoute = /^\/api\/projects\/([^/]+)\/deployment(?:\/(targets|target|refresh|suggestion|merge-only))?$/.exec(url.pathname)
  if (deploymentRoute) {
    const slug = deploymentRoute[1]!
    const action = deploymentRoute[2]
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const canManageDeployment = async (): Promise<boolean> => {
      if (authDisabled()) return true
      const role = project.teamId ? teamRole(project.teamId) : undefined
      if (role && roleAtLeast(role, 'admin')) return true
      return (await releaseAuthorityFor(project.projectId, auth?.user.userId)).allowed
    }

    if (method === 'GET' && !action) {
      const denied = requireProjectRole(project, 'viewer', 'Only team members can view the project deployment.'); if (denied) return denied
      // FR-012/SC-003: a participant's view refreshes the status from Railway
      // (read-only). Managers additionally get the explicit refresh action; the
      // view must never present stored state as current for a plain member.
      await refreshDeploymentStatus(project.projectId).catch(() => undefined)
      return sendJson(200, { ...(await getProjectDeployment(project.projectId)), canManage: await canManageDeployment() })
    }

    if (method === 'GET' && action === 'targets') {
      const denied = requireProjectRole(project, 'viewer', 'Only team members can view Railway targets.'); if (denied) return denied
      if (!(await canManageDeployment())) return sendJson(403, { error: 'Only a team admin or the project\'s Release Manager/Owner can choose a deployment target.' })
      const orgId = await orgIdForProject(project.projectId)
      try {
        return sendJson(200, { workspaces: await listAccessibleTargets(orgId) })
      } catch (error) {
        return sendJson(409, { error: error instanceof Error ? error.message : 'Railway is not available.' })
      }
    }

    if (method === 'POST' && action === 'target') {
      const denied = requireProjectRole(project, 'viewer', 'Only team members can link a deployment target.'); if (denied) return denied
      if (!(await canManageDeployment())) return sendJson(403, { error: 'Only a team admin or the project\'s Release Manager/Owner can link a deployment target.' })
      const body = (await req.json().catch(() => ({}))) as { workspaceId?: string; railwayProjectId?: string; serviceId?: string; environmentId?: string }
      if (!body.workspaceId || !body.railwayProjectId || !body.serviceId || !body.environmentId) {
        return sendJson(400, { error: 'workspaceId, railwayProjectId, serviceId and environmentId are required.' })
      }
      const orgId = await orgIdForProject(project.projectId)
      try {
        const target = await linkDeploymentTarget({ projectId: project.projectId, orgId, workspaceId: body.workspaceId, railwayProjectId: body.railwayProjectId, serviceId: body.serviceId, environmentId: body.environmentId, actorUserId: auth?.user.userId ?? null })
        return sendJson(200, { ok: true, target, status: (await getProjectDeployment(project.projectId)).status })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not link the deployment target.'
        return sendJson(error instanceof DeploymentTargetError && error.code === 'inaccessible' ? 400 : 409, { error: message })
      }
    }

    if (method === 'DELETE' && action === 'target') {
      const denied = requireProjectRole(project, 'viewer', 'Only team members can unlink a deployment target.'); if (denied) return denied
      if (!(await canManageDeployment())) return sendJson(403, { error: 'Only a team admin or the project\'s Release Manager/Owner can unlink a deployment target.' })
      await unlinkDeploymentTarget(project.projectId)
      return sendJson(200, { ok: true })
    }

    // The Railway target Spaces suggests (a service deploying the project's
    // repository), offered during setup and at delivery to people who may link one.
    if (method === 'GET' && action === 'suggestion') {
      const denied = requireProjectRole(project, 'viewer', 'Only team members can view the project deployment.'); if (denied) return denied
      if (!(await canManageDeployment())) return sendJson(200, { linked: Boolean(await getDeploymentTarget(project.projectId)), mergeOnly: false, connected: false, candidates: 0, canManage: false })
      return sendJson(200, { ...(await getDeploymentSuggestion(project.projectId)), canManage: true })
    }

    if (method === 'POST' && action === 'merge-only') {
      const denied = requireProjectRole(project, 'viewer', 'Only team members can change how the project delivers.'); if (denied) return denied
      if (!(await canManageDeployment())) return sendJson(403, { error: 'Only a team admin or the project\'s Release Manager/Owner can change how the project delivers.' })
      const body = (await req.json().catch(() => ({}))) as { mergeOnly?: unknown }
      if (typeof body.mergeOnly !== 'boolean') return sendJson(400, { error: 'mergeOnly must be true or false.' })
      if (body.mergeOnly && await getDeploymentTarget(project.projectId)) return sendJson(409, { error: 'Unlink the deployment target first.' })
      await setMergeOnlyDelivery(project.projectId, body.mergeOnly)
      return sendJson(200, { ok: true, mergeOnly: body.mergeOnly })
    }

    if (method === 'POST' && action === 'refresh') {
      const denied = requireProjectRole(project, 'viewer', 'Only team members can refresh the project deployment.'); if (denied) return denied
      if (!(await canManageDeployment())) return sendJson(403, { error: 'Only a team admin or the project\'s Release Manager/Owner can refresh the project deployment.' })
      const snapshot = await refreshDeploymentStatus(project.projectId)
      return sendJson(200, { ok: true, status: snapshot.status })
    }
  }

  // ---- Ad-hoc single-stage runs (DB-backed successor to legacy execute-step) ----

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/execute-step$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })

    const body = await readJson<{
      step?: StageName
      role?: string
      force?: boolean
      feature?: string
      /** The new intent's scope for specify; unset or 'auto' lets the agent decide. */
      scope?: string
      constitution?: string
      checklistDomain?: string
      /** "Request changes" instead of accepting: notes implement works through first. */
      changeRequest?: string
    }>(req)
    if (!body.step || !(body.step in STAGE_DEFINITIONS)) {
      return sendJson(400, { error: `Step is required and must be one of ${Object.keys(STAGE_DEFINITIONS).join(', ')}` })
    }

    // Validate stage-specific required inputs before we create a run/job.
    // Without this, the run gets created, the worker picks it up, the
    // PipelineEngine constructor throws, and the UI shows a confusing
    // "adhoc-specify errored" instead of "specify needs a feature".
    const featureProblem = body.step === 'specify' ? featureDescriptionProblem(body.feature) : undefined
    if (featureProblem) {
      return sendJson(400, {
        error: body.feature?.trim() ? featureProblem : `${featureProblem} Provide { "feature": "..." } in the request body.`,
        field: 'feature',
      })
    }
    if (body.step === 'constitution' && !body.constitution?.trim()) {
      return sendJson(400, {
        error: 'The constitution stage requires a constitution statement. Provide { "constitution": "..." } in the request body.',
        field: 'constitution',
      })
    }
    const changeRequest = body.changeRequest?.trim() ?? ''
    if (changeRequest && body.step !== 'implement') {
      return sendJson(400, { error: 'Requested changes go to implement; send them with { "step": "implement" }.', field: 'changeRequest' })
    }
    if (changeRequest.length > 4000) return sendJson(400, { error: 'Keep the requested changes under 4,000 characters.', field: 'changeRequest' })
    if (body.step === 'checklist' && !body.checklistDomain?.trim()) {
      return sendJson(400, {
        error: 'The checklist stage requires a checklist domain. Provide { "checklistDomain": "..." } in the request body.',
        field: 'checklistDomain',
      })
    }

    const repos = await import('./lib/project-registry').then((m) => m.listRepos(project.projectId))
    const cloning = primaryStillCloning(repos)
    if (cloning) return sendJson(409, { error: `${cloning.githubRepo ?? cloning.label} is still being cloned. The run starts in it once the clone finishes; try again in a moment.`, code: 'primary_cloning' })
    const repo = pickRunnableRepo(repos)
    if (!repo?.localPath) return sendJson(400, { error: describeUnrunnableRepos(repos) })

    // Guard 1: don't accept a duplicate for a step whose artifact already exists,
    // unless caller explicitly passes force:true. Prevents accidental double-runs.
    if (!body.force) {
      const projectArtifacts = await collectProjectArtifacts(project.slug, resolveCwd(repo.localPath))
      const alreadyDone: Partial<Record<StageName, boolean>> = {
        init: projectArtifacts.initialized,
        specify: projectArtifacts.specified,
        plan: projectArtifacts.planned,
        tasks: projectArtifacts.tasked,
        verify: projectArtifacts.verifiedPass,
      }
      // A verified, accepted or delivered feature is finished work: running specify
      // again starts the next feature in a new numbered directory, so it is never a duplicate.
      const startsNextFeature = body.step === 'specify'
        && (projectArtifacts.verifiedPass || Boolean(projectArtifacts.accepted) || projectArtifacts.deliveryStatus === 'merged')
      // Delivery merges and deploys: only a reviewed feature whose QA passed or was accepted may start it.
      if (body.step === 'deliver' && !(projectArtifacts.codeReviewStatus === 'approved' && !projectArtifacts.codeReviewStale && (projectArtifacts.verifiedPass || projectArtifacts.accepted))) {
        return sendJson(409, {
          error: 'This intent is not ready to deliver: the code review must approve it and verification must pass (or be accepted) first.',
          code: 'not_ready_for_release',
          hint: 'Run review and verify from the QA tab, or call again with {"force": true} to deliver anyway.',
        })
      }
      if (alreadyDone[body.step] && !startsNextFeature) {
        return sendJson(409, {
          error: `${body.step} already produced its artifact for this project.`,
          hint: `Call again with {"force": true} to re-run anyway.`,
          currentState: alreadyDone,
        })
      }
    }

    // Guard 2: don't stack on top of in-flight work for this project. The
    // refusal names what is in the way — a run that is executing, one queued
    // behind a busy worker, or one waiting for a human — because "1 job queued
    // or running" tells nobody what to do about it.
    const sql = getDb()
    const inflight = await sql<Array<{ jobId: string; status: string; kind: string; createdAt: string; claimedBy: string | null; runId: string | null; runStatus: string | null; runStage: string | null; pauseKind: string | null }>>`
      SELECT j.job_id AS "jobId", j.status, j.kind, j.created_at AS "createdAt", j.claimed_by AS "claimedBy",
             j.run_id AS "runId", r.status AS "runStatus", r.current_stage AS "runStage", r.pause_kind AS "pauseKind"
        FROM project_jobs j
        LEFT JOIN pipeline_runs r ON r.run_id = j.run_id
       WHERE j.project_id = ${project.projectId} AND j.status IN ('queued','claimed','running')
       ORDER BY j.created_at ASC
    `
    if (inflight.length > 0 && !body.force) {
      const blocking = inflight[0]!
      const waitingMinutes = Math.round((Date.now() - Date.parse(blocking.createdAt)) / 60_000)
      const age = waitingMinutes >= 1 ? ` for ${waitingMinutes} minute${waitingMinutes === 1 ? '' : 's'}` : ''
      const error = blocking.runStatus === 'paused' && blocking.pauseKind && blocking.pauseKind !== 'user'
        ? `This project's run is waiting for you on ${blocking.runStage ?? 'a stage'}. Answer or approve it, then run ${body.step}.`
        : blocking.status === 'queued'
          ? `A ${blocking.kind.replace('_', ' ')} has been queued${age} and is waiting for a free worker. It starts on its own; ${body.step} can run once it finishes.`
          : `A ${blocking.kind.replace('_', ' ')} is running${blocking.runStage ? ` (stage ${blocking.runStage})` : ''}${age}. Wait for it to finish, or cancel the run first.`
      return sendJson(409, {
        error,
        code: 'project_busy',
        inFlight: inflight.map((job) => ({ jobId: job.jobId, kind: job.kind, status: job.status, runId: job.runId, runStatus: job.runStatus, stage: job.runStage, pauseKind: job.pauseKind, since: job.createdAt })),
        hint: 'Cancel the run from the project page to clear it, or send {"force": true} to queue this step behind it.',
      })
    }

    const template: PipelineTemplate = body.step === 'implement'
      ? implementLoopTemplate(body.role)
      : {
          name: `adhoc-${body.step}`,
          version: 1,
          description: `Ad-hoc single-step run of ${body.step} triggered from project detail UI.`,
          steps: [{
            id: body.step,
            stage: body.step,
            review: true,
            humanGate: true,
            ...(body.role ? { role: body.role as never } : {}),
          }],
        }

    const cwd = resolveCwd(repo.localPath)
    const contextBundle = await buildContextBundle({ projectId: project.projectId, projectSlug: project.slug, projectPath: cwd })

    // Model resolution: prefer the model from the project's most recent run so
    // one-off Run <step> clicks stay on the model the project has been using;
    // otherwise the deployment default (DEFAULT_MODEL / first configured provider).
    const latest = await dbGetLatestRunForProject(project.slug)
    const inheritedModel = latest?.optionsJson?.model
    const model = inheritedModel && inheritedModel.trim() ? inheritedModel.trim() : await defaultModel(await orgIdForProject(project.projectId))

    const row = await dbCreateRun({
      projectNamespace: project.slug,
      projectLabel: project.name,
      projectPath: cwd,
      pipelineName: template.name,
      options: {
        cwd,
        model,
        projectId: project.projectId,
        ...(repo.githubRepo ? { pullRequests: { githubRepo: repo.githubRepo } } : {}),
        repoTargets: (await subagentRepoTargets(project.slug)).targets,
        projectMemory: contextBundle.project.memory,
        sharedContextPrompt: changeRequest
          ? `${contextBundle.runPromptBundle}\n\n${changeRequestSection(changeRequest, auth?.user.name || auth?.user.email || 'local user')}`
          : contextBundle.runPromptBundle,
        persistSession: true,
        nonInteractive: false,
        verbose: false,
        // "force" is how the caller says they meant it: it is also what allows
        // specify to open a new feature while the last one is unfinished.
        ...(body.force ? { allowNewFeature: true } : {}),
        // Stage-specific inputs required by validateStageInputs. The endpoint
        // above rejects requests missing these when the step needs them.
        ...(body.feature ? { feature: body.feature } : {}),
        ...(body.step === 'specify' && normalizeScope(body.scope) ? { intentScope: normalizeScope(body.scope) } : {}),
        ...(body.constitution ? { constitution: body.constitution } : {}),
        ...(body.checklistDomain ? { checklistDomain: body.checklistDomain } : {}),
      },
      template,
      projectId: project.projectId,
      repoId: repo.repoId,
    })
    if (changeRequest) {
      await dbAppendEvent({ runId: row.runId, kind: 'changes_requested', payload: { notes: changeRequest, by: auth?.user.name || auth?.user.email || 'local user' } }).catch(() => undefined)
    }
    await enqueueJob({ projectId: project.projectId, kind: 'task_run', triggerSource: 'user', payload: { runId: row.runId }, runId: row.runId })
    return sendJson(200, { ok: true, message: `Queued ${body.step} with model ${model}.`, runId: row.runId })
  }

  // ---- Project memory (DB-backed, Phase 4A cleanup) ----

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/memory$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const memory = await import('./lib/context-builder').then((m) => m.getProjectMemory(project.projectId))
    return sendJson(200, { projectId: project.projectId, slug, ...memory })
  }

  if (method === 'POST' && /^\/api\/projects\/[^/]+\/memory$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    // The UI sends `text`; older callers sent `manualText`. Accept both — the
    // mismatch used to make "Save memory" write nothing.
    const body = await readJson<{ manualText?: string; text?: string }>(req)
    const manualText = body.manualText ?? body.text
    if (typeof manualText !== 'string') return sendJson(400, { error: 'text is required.' })
    const memory = await import('./lib/context-builder').then((m) => m.upsertProjectMemory(project.projectId, { manualText }))
    if (!memory) return sendJson(404, { error: 'Project not found.' })
    return sendJson(200, { projectId: project.projectId, slug, ...memory })
  }

  // Rebuild the auto-summary from the registered repositories: learn every
  // checkout that has no brief yet (or all, with force) and recompose memory.
  if (method === 'POST' && /^\/api\/projects\/[^/]+\/memory\/rebuild$/.test(url.pathname)) {
    const [, , , slug] = url.pathname.split('/')
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(slug))
    if (!project) return sendJson(404, { error: 'Project not found.' })
    const body = await readJson<{ force?: boolean }>(req).catch(() => ({ force: false }))
    const repos = (await import('./lib/project-registry').then((m) => m.listRepos(project.projectId))).filter((r) => Boolean(r.localPath))
    const sql = getDb()
    const learned = new Set((await sql<Array<{ entityId: string }>>`SELECT entity_id AS "entityId" FROM project_source_snapshots WHERE project_id = ${project.projectId} AND source = 'codebase'`).map((r) => r.entityId))
    const targets = repos.filter((r) => body.force || !learned.has(r.repoId))
    void (async () => {
      for (const repo of targets) await refreshRepositoryKnowledge(project.projectId, repo.repoId)
      if (targets.length === 0) {
        const { composeProjectMemory } = await import('./lib/project-onboarding')
        await composeProjectMemory(project.projectId)
      }
    })().catch((error) => serverLog.warn('memory rebuild failed', { slug, error: error instanceof Error ? error.message : String(error) }))
    return sendJson(202, { learning: targets.map((r) => r.label), repos: repos.length })
  }

  if (method === 'GET' && /^\/api\/projects\/[^/]+\/artifact$/.test(url.pathname)) {
    const [, , , projectNamespace] = url.pathname.split('/')
    const relativePath = url.searchParams.get('path')
    if (!relativePath) {
      return sendJson(400, { error: 'Artifact path is required.' })
    }

    const projectMeta = await readProjectMeta(projectNamespace)
    if (!projectMeta) {
      return sendJson(404, { error: 'Project namespace not found.' })
    }

    const filePath = resolveArtifactPath(projectMeta.path, relativePath)
    if (!filePath) {
      return sendJson(400, { error: 'Invalid artifact path.' })
    }

    // An intent's document is served from the database, the record; the file
    // (a working copy that may be on another branch, or gone) is the fallback.
    const intentPath = /^specs\/([^/]+)\/(.+)$/.exec(normalize(relativePath).split(sep).join('/'))
    if (intentPath) {
      const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
      const recorded = project ? await getIntentDocument(project.projectId, intentPath[1]!, intentPath[2]!).catch(() => undefined) : undefined
      if (recorded) {
        if (relativePath.endsWith('.md') && url.searchParams.get('raw') !== '1') {
          return sendHtml(200, renderMarkdownPreview({ title: relativePath, markdown: recorded.content, rawHref: `${url.pathname}?path=${encodeURIComponent(relativePath)}&raw=1` }))
        }
        return new Response(recorded.content, { headers: { 'content-type': `${getContentType(relativePath)}; charset=utf-8` } })
      }
      // Deleted by a person: a copy of the directory on some branch is not served.
      if (project && await isIntentDeleted(project.projectId, intentPath[1]!).catch(() => false)) {
        return sendJson(404, { error: 'This intent was deleted.' })
      }
    }

    try {
      if (extname(filePath) === '.md' && url.searchParams.get('raw') !== '1') {
        const markdown = await readFile(filePath, 'utf8')
        return sendHtml(200, renderMarkdownPreview({
          title: relativePath,
          markdown,
          rawHref: `${url.pathname}?path=${encodeURIComponent(relativePath)}&raw=1`,
        }))
      }

      const file = Bun.file(filePath)
      return new Response(file, {
        headers: { 'content-type': getContentType(filePath) },
      })
    } catch {
      return sendJson(404, { error: 'Artifact not found.' })
    }
  }

  if (method === 'GET' && url.pathname.startsWith('/api/runs/')) {
    const parts = url.pathname.split('/').filter(Boolean)
    const runId = parts[2]
    const action = parts[3]

    if (!runId) {
      return sendJson(404, { error: 'Run not found.' })
    }

    const row = await dbGetRun(runId)
    if (!row) {
      return sendJson(404, { error: 'Run not found.' })
    }
    const denied = await requireRunAccess(row, 'viewer', 'You cannot view this run.'); if (denied) return denied

    if (action === 'events') {
      return attachDbEventStream(req, runId)
    }

    return sendJson(200, await snapshotFromRow(row))
  }

  if (method === 'POST' && url.pathname === '/api/runs') {
    const body = await readJson<CreateRunRequest>(req)

    if (!body.projectId) {
      return sendJson(400, { error: 'projectId is required.' })
    }
    const project = await projGet(body.projectId)
    if (!project) return sendJson(404, { error: 'Project not found.' })
    // A run is started through its project, so the project's team decides who may start it.
    const deniedRun = requireProjectRole(project, 'member', 'Only team members can start runs on this project.'); if (deniedRun) return deniedRun
    if (auth && !project.teamId) return sendJson(403, { error: 'This project belongs to a team you are not a member of.' })

    const repos = await import('./lib/project-registry').then((m) => m.listRepos(project.projectId))
    const cloning = body.targetRepoId ? undefined : primaryStillCloning(repos)
    if (cloning) return sendJson(409, { error: `${cloning.githubRepo ?? cloning.label} is still being cloned. The run starts in it once the clone finishes; try again in a moment.`, code: 'primary_cloning' })
    const repo = body.targetRepoId
      ? repos.find((r) => r.repoId === body.targetRepoId)
      : pickRunnableRepo(repos)
    if (!repo) return sendJson(400, { error: describeUnrunnableRepos(repos) })
    if (!repo.localPath) {
      return sendJson(400, { error: describeUnrunnableRepos([repo]) })
    }

    const projectId = project.projectId
    const repoId = repo.repoId
    const projectLabel = project.name
    const projectNamespace = project.slug
    const cwd = resolveCwd(repo.localPath)
    if (project.archivedAt) return sendJson(409, { error: 'This project is archived. Unarchive it before starting a run.' })
    // Model resolution: prefer explicit body.model → inherit from latest run →
    // the deployment default. Never leave it to Pi's global default provider.
    const latest = await dbGetLatestRunForProject(project.slug)
    const inheritedModel = latest?.optionsJson?.model
    const resolvedModel = body.model?.trim() || (inheritedModel?.trim() ? inheritedModel.trim() : await defaultModel(await orgIdForProject(project.projectId)))
    const baseOptions = toFlowOptions(body)
    const options: FlowOptions = {
      ...baseOptions,
      cwd,
      model: resolvedModel,
      projectId: project.projectId,
      // GitHub-hosted repo → implement/orchestrate/verify publish the feature branch as a PR.
      ...(repo.githubRepo ? { pullRequests: { githubRepo: repo.githubRepo } } : {}),
      // All checkouts (primary + secondary) so code stages set up every repo for development.
      repoTargets: (await subagentRepoTargets(projectNamespace)).targets,
    }
    const templateName = body.pipeline?.trim() || DEFAULT_PIPELINE_NAME
    const { template } = await getTemplate(templateName, projectNamespace)

    if (body.dryRun) {
      return sendJson(200, {
        status: 'dry-run',
        plan: PipelineEngine.describePlan(template),
      })
    }

    const contextBundle = await buildContextBundle({ projectId, projectSlug: projectNamespace, projectPath: cwd })
    const orchestrator = await getOrchestrator(projectId)
    const row = await dbCreateRun({
      projectNamespace,
      projectLabel,
      projectPath: cwd,
      pipelineName: template.name,
      feature: options.feature,
      options: {
        ...options,
        projectMemory: contextBundle.project.memory,
        sharedContextPrompt: contextBundle.runPromptBundle,
        autonomousMode: orchestrator.autonomousMode,
      },
      template,
      projectId,
      repoId,
    })
    await enqueueJob({ projectId, kind: 'pipeline_run', triggerSource: 'user', payload: { runId: row.runId }, runId: row.runId })

    return sendJson(202, await snapshotFromRow(row))
  }

  if (method === 'POST' && /^\/api\/runs\/[^/]+\/answer$/.test(url.pathname)) {
    const parts = url.pathname.split('/').filter(Boolean)
    const runId = parts[2]

    if (!runId) {
      return sendJson(404, { error: 'Run not found.' })
    }

    const row = await dbGetRun(runId)
    if (!row) {
      return sendJson(404, { error: 'Run not found.' })
    }

    const deniedAnswer = await requireRunAccess(row, 'member', 'Only team members can answer or approve runs.'); if (deniedAnswer) return deniedAnswer
    if (row.status !== 'paused') {
      return sendJson(409, { error: 'Run is not waiting for input.' })
    }

    const body = await readJson<AnswerRunRequest>(req)
    const answer = body.answer?.trim()
    if (!answer) {
      return sendJson(400, { error: 'Answer is required.' })
    }

    // No worker holds the paused run: the answer becomes a job any worker can
    // take, which reopens the paused conversation at this gate and continues it.
    // Leaving 'paused', resolving the gate and queuing the job happen together.
    if (!row.projectId) return sendJson(409, { error: 'This run is not attached to a project, so it cannot be resumed.' })
    // Paused by a person (Pause, or an Interrupt that stopped at the stage
    // boundary): there is no gate to answer, so the answer resumes the run from
    // the stage it stopped at. Anything beyond a bare "approve" / "continue" is
    // kept as a reviewer note the restarted stage applies.
    // Paused with no kind (left by an older worker restart): the open gate, if
    // any, says what it waits for; with no gate there is nothing to answer, so
    // the run resumes like a person's pause.
    if (!row.pauseKind) {
      const sql = getDb()
      const [gate] = await sql<Array<{ kind: string }>>`SELECT kind FROM pipeline_gates WHERE run_id = ${runId} AND status = 'open' ORDER BY opened_at DESC LIMIT 1`
      if (gate?.kind === 'review' || gate?.kind === 'clarification') {
        await sql`UPDATE pipeline_runs SET pause_kind = ${gate.kind} WHERE run_id = ${runId} AND status = 'paused' AND pause_kind IS NULL`
        row.pauseKind = gate.kind
      }
    }
    if (row.pauseKind === 'user' || !row.pauseKind) {
      const parsed = parseApprovalAnswer(answer)
      const note = parsed.approved ? parsed.note : answer
      if (note) await appendReviewerNote(runId, row.currentStage ?? null, note)
      const requeued = await requeueRun(row, (row.currentStage as StageName | null) ?? undefined, 'Resumed by a user\'s answer.', 'user')
      if (!requeued.ok) return sendJson(409, { error: requeued.error })
      await dbAppendEvent({ runId, kind: 'resumed', payload: { by: auth?.user.email ?? 'local', fromStage: row.currentStage, ...(note ? { note } : {}) } })
      const resumed = await dbGetRun(runId)
      return sendJson(200, await snapshotFromRow(resumed ?? row))
    }
    if (row.pauseKind !== 'review' && row.pauseKind !== 'clarification') {
      return sendJson(409, { error: 'This run is paused but not waiting for an answer. Resume it instead.', code: 'resume_instead' })
    }
    // A release is authorized before the delivery gate is resolved, so an
    // unauthorized approval never advances the run or writes a swallowed event.
    const deliverGate = row.pauseKind === 'review' && row.currentStage === 'deliver'
    const gateApproved = parseApprovalAnswer(answer).approved
    if (deliverGate) {
      const target = await getDeploymentTarget(row.projectId).catch(() => undefined)
      if (target) {
        const authority = await releaseAuthorityFor(row.projectId, auth?.user.userId ?? null)
        if (!authority.allowed) {
          return sendJson(403, { error: authority.reason ?? 'You are not authorized to approve a release.', code: 'not_authorized' })
        }
      }
    }
    // A review gate answered in the app is a real decision: record the
    // canonical `approval_decisions` row (via answerPausedRun) so the gate
    // decision is projected onto the stage's hand-offs, exactly as link and
    // Slack answers are (FR-017, TC-GAT-001). A clarification is not an
    // approval, so it keeps the plain answer path.
    const [openGateRow] = row.pauseKind === 'review'
      ? await getDb()<Array<{ gateId: string }>>`
          SELECT gate_id AS "gateId" FROM pipeline_gates WHERE run_id = ${runId} AND status = 'open' ORDER BY opened_at DESC LIMIT 1`
      : []
    const parsedAnswer = row.pauseKind === 'review' ? parseApprovalAnswer(answer) : undefined
    const decision = parsedAnswer && auth?.user.userId && openGateRow
      ? {
          requestId: null as string | null,
          linkId: null as string | null,
          gateId: openGateRow.gateId,
          outcome: parsedAnswer.approved
            ? ((parsedAnswer.note?.trim() ? 'approve_with_notes' : 'approve') as 'approve' | 'approve_with_notes')
            : ('request_changes' as const),
          feedback: parsedAnswer.note?.trim() || (parsedAnswer.approved ? null : answer.trim() || null),
          summaryShown: null,
          decidedBy: auth.user.userId,
          via: 'app' as const,
        }
      : undefined
    const answered = await answerPausedRun({ runId, projectId: row.projectId, answer, answeredBy: auth?.user.email ?? null, decision })
    if (!answered.ok) {
      return sendJson(409, { error: answered.reason === 'archived' ? 'This project is archived. Unarchive it before continuing the run.' : 'Run is not waiting for input.' })
    }
    // The delivery step's existing human gate is the release approval
    // (lib/release-gate.ts). A run with no gate decision (autonomous mode,
    // unlinked project) never reaches Railway.
    await releaseAtDeliverGate({ runId, projectId: row.projectId, stage: answered.stage, pauseKind: answered.pauseKind, approved: gateApproved, reason: answer, actorUserId: auth?.user.userId ?? null })
    const refreshed = await dbGetRun(runId)
    return sendJson(202, await snapshotFromRow(refreshed ?? row))
  }

  // ---- Owner approval links (011-owner-approval-link) -----------------------
  // The link token plus a matching session is the only authorization, and it
  // grants no project membership, role or access. These routes read and resolve
  // exactly one gate; no project-access middleware is applied.

  if (method === 'GET' && /^\/api\/approvals\/[^/]+$/.test(url.pathname)) {
    if (!authDisabled() && !auth) return sendJson(401, { error: 'Sign in to view this approval.', code: 'sign_in_required' })
    const token = decodeURIComponent(url.pathname.split('/')[3]!)
    const verified = await verifyApprovalLink(token, auth?.user.userId)
    if (verified.verdict === 'invalid') return sendJson(404, { error: 'This approval link is no longer valid.', code: 'invalid_link' })
    if (verified.verdict === 'wrong_recipient') return sendJson(403, { error: 'This approval link belongs to someone else.', code: 'wrong_recipient' })
    if (verified.verdict === 'revoked') {
      if (verified.request) void reResolveRevokedRecipient(verified.request)
      return sendJson(403, { error: 'You are no longer the accountable recipient for this approval.', code: 'recipient_revoked' })
    }
    const request = verified.request!
    const project = await projGet(request.projectId).catch(() => undefined)
    const decision = verified.decision
    if (verified.verdict === 'gate_resolved' && !decision) {
      return sendJson(409, { error: 'This gate is no longer waiting for a decision.', code: 'gate_resolved' })
    }
    const state = decision ? 'decided' : verified.verdict === 'expired' ? 'expired' : verified.verdict === 'consumed' ? 'invalidated' : request.state
    const context = project ? await approvalContext(project.projectId, project.slug, request.stage).catch(() => undefined) : undefined
    return sendJson(200, {
      ...(context ? { context } : {}),
      project: { name: project?.name ?? 'Project', code: project?.code ?? null },
      stage: request.stage,
      kind: request.kind,
      summary: request.summary,
      state,
      fallback: request.fallback,
      expiresAt: verified.link?.expiresAt,
      ...(decision ? { decision: { outcome: decision.outcome, feedback: decision.feedback, decidedBy: decision.decidedByName ?? null, decidedAt: decision.decidedAt, summary: decision.summaryShown } } : {}),
    })
  }

  if (method === 'POST' && /^\/api\/approvals\/[^/]+$/.test(url.pathname)) {
    if (!authDisabled() && !auth) return sendJson(401, { error: 'Sign in to view this approval.', code: 'sign_in_required' })
    const token = decodeURIComponent(url.pathname.split('/')[3]!)
    const body = await readJson<{ outcome?: string; feedback?: string }>(req)
    const outcome = body.outcome
    if (outcome !== 'approve' && outcome !== 'approve_with_notes' && outcome !== 'request_changes') {
      return sendJson(400, { error: 'Choose approve, approve with notes or request changes.', code: 'invalid_outcome' })
    }
    if (body.feedback !== undefined && body.feedback !== null && typeof body.feedback !== 'string') {
      return sendJson(400, { error: 'Feedback must be text.', code: 'invalid_feedback' })
    }
    const result = await submitApprovalDecision({ token, actorUserId: auth?.user.userId, outcome: outcome as ApprovalOutcome, feedback: body.feedback ?? null })
    if (!result.ok) {
      const winning = result.decision ? { outcome: result.decision.outcome, feedback: result.decision.feedback, decidedBy: result.decision.decidedByName ?? null, decidedAt: result.decision.decidedAt, summary: result.decision.summaryShown } : undefined
      switch (result.reason) {
        case 'invalid': return sendJson(404, { error: 'This approval link is no longer valid.', code: 'invalid_link' })
        case 'wrong_recipient': return sendJson(403, { error: 'This approval link belongs to someone else.', code: 'wrong_recipient' })
        case 'revoked':
          if (result.request) void reResolveRevokedRecipient(result.request)
          return sendJson(403, { error: 'You are no longer the accountable recipient for this approval.', code: 'recipient_revoked' })
        case 'feedback_required': return sendJson(400, { error: 'Feedback is required.', code: 'feedback_required' })
        case 'feedback_too_long': return sendJson(400, { error: 'Feedback must be 4000 characters or fewer.', code: 'feedback_too_long' })
        case 'expired': return sendJson(409, { error: 'This approval link has expired.', code: 'expired', ...(winning ? { decision: winning } : {}) })
        default: return sendJson(409, { error: 'This gate has already been decided.', code: 'already_decided', ...(winning ? { decision: winning } : {}) })
      }
    }
    const decision = result.decision
    const request = result.request
    const project = await projGet(request.projectId).catch(() => undefined)
    // Confirmation to the owner over the same channel: best effort, never blocks.
    void notifyApprovalDecision({
      request,
      project: { name: project?.name ?? 'Project', code: project?.code ?? null, slug: project?.slug ?? '' },
      stage: request.stage,
      outcome: decision.outcome,
      feedback: decision.feedback,
      decidedByName: decision.decidedByName ?? null,
    }).catch((error) => serverLog.warn('decision confirmation failed', { error: error instanceof Error ? error.message : String(error) }))
    return sendJson(200, {
      state: 'decided',
      decision: { outcome: decision.outcome, feedback: decision.feedback, decidedBy: decision.decidedByName ?? null, decidedAt: decision.decidedAt, summary: decision.summaryShown },
    })
  }

  // Run controls from the agent output dock: pause at the next stage boundary
  // (or before start), resume a user pause, or cancel outright.
  // Interrupt a running run with feedback: stored as the run's 'feedback'
  // event, then the worker holding it steers it into the agent (mid-stage) or
  // gives it to the next stage. Only a running run: a paused one is answered.
  if (method === 'POST' && /^\/api\/runs\/[^/]+\/feedback$/.test(url.pathname)) {
    const runId = url.pathname.split('/')[3]!
    const row = await dbGetRun(runId)
    if (!row) return sendJson(404, { error: 'Run not found.' })
    const denied = await requireRunAccess(row, 'member', 'Only team members can give a run feedback.'); if (denied) return denied
    if (row.status !== 'running') return sendJson(409, { error: row.status === 'paused' ? 'This run is waiting for you: answer it instead.' : `Only a running run takes feedback (this one is ${row.status}).` })
    const body = await readJson<{ message?: string }>(req)
    const message = body.message?.trim() ?? ''
    if (!message) return sendJson(400, { error: 'Write the feedback first.' })
    if (message.length > 4000) return sendJson(400, { error: 'Keep the feedback under 4,000 characters.' })
    const by = auth?.user.name || auth?.user.email || 'local user'
    const sql = getDb()
    const [event] = await sql<Array<{ eventId: number }>>`
      INSERT INTO pipeline_events (run_id, kind, payload) VALUES (${runId}, 'feedback', ${sql.json({ message, by, stage: row.currentStage } as never)})
      RETURNING event_id AS "eventId"
    `
    await sql`SELECT pg_notify('run_steer', ${`${runId}:${event!.eventId}`})`
    serverLog.info('run feedback sent', { runId, by, stage: row.currentStage })
    return sendJson(200, { ok: true, eventId: event!.eventId })
  }

  if (method === 'POST' && /^\/api\/runs\/[^/]+\/(pause|resume|cancel)$/.test(url.pathname)) {
    const parts = url.pathname.split('/')
    const runId = parts[3]!
    const action = parts[4] as 'pause' | 'resume' | 'cancel'
    const row = await dbGetRun(runId)
    if (!row) return sendJson(404, { error: 'Run not found.' })
    const deniedControl = await requireRunAccess(row, 'member', 'Only team members can control runs.'); if (deniedControl) return deniedControl
    const { getDb } = await import('./lib/db')
    const sql = getDb()
    const by = auth?.user.email ?? 'local'
    if (action === 'pause') {
      if (row.status === 'running') {
        // The worker finishes the current stage, then records the run as paused (kind 'user').
        await sql`SELECT pg_notify('run_pause', ${runId})`
        await dbAppendEvent({ runId, kind: 'pause_requested', payload: { by, note: 'Pausing at the next stage boundary.' } })
      } else if (row.status === 'queued') {
        await sql`UPDATE project_jobs SET status = 'cancelled', ended_at = now(), error_message = 'Paused by a user before start' WHERE run_id = ${runId} AND status IN ('queued', 'claimed')`
        const firstStage = (row.templateJson?.steps ?? [])[0]?.stage as StageName | undefined
        await dbUpdateRunStatus(runId, { status: 'paused', pauseKind: 'user', currentStage: (row.currentStage as StageName | null) ?? firstStage ?? null, errorMessage: null })
        await dbAppendEvent({ runId, kind: 'paused', payload: { pauseKind: 'user', by, stage: row.currentStage ?? firstStage } })
      } else {
        return sendJson(409, { error: `Only a queued or running run can be paused (this one is ${row.status}).` })
      }
    } else if (action === 'resume') {
      if (row.status !== 'paused' || (row.pauseKind && row.pauseKind !== 'user')) return sendJson(409, { error: 'Only a run paused by a user can be resumed here; answer or approve other pauses instead.' })
      const requeued = await requeueRun(row, (row.currentStage as StageName | null) ?? undefined, 'Resumed by a user.', 'user')
      if (!requeued.ok) return sendJson(409, { error: requeued.error })
      await dbAppendEvent({ runId, kind: 'resumed', payload: { by, fromStage: row.currentStage } })
    } else {
      if (!['queued', 'running', 'paused'].includes(row.status)) return sendJson(409, { error: `This run already finished (${row.status}).` })
      await sql.begin(async (tx) => {
        await tx`UPDATE project_jobs SET status = 'cancelled', ended_at = now(), error_message = 'Cancelled by a user' WHERE run_id = ${runId} AND status IN ('queued', 'claimed', 'running')`
        await tx`UPDATE pipeline_runs SET status = 'cancelled', error_message = 'Cancelled by a user', pause_kind = NULL, owning_worker_id = NULL, updated_at = now() WHERE run_id = ${runId}`
        await tx`UPDATE pipeline_gates SET status = 'resolved', response = 'cancelled', resolved_at = now() WHERE run_id = ${runId} AND status = 'open'`
        await tx`INSERT INTO pipeline_events (run_id, kind, payload) VALUES (${runId}, 'cancelled', ${tx.json({ by, reason: 'Cancelled by a user' } as never)})`
        // FR-012: cancelling a run invalidates every outstanding approval link
        // so a stale personal link can never resolve the gate afterwards.
        await invalidateApprovalRequestsForRunTx(tx, runId)
        await closeHandoffsForRunTx(tx, runId, 'Cancelled by a user')
      })
      await sql`SELECT pg_notify('run_cancel', ${runId})`
    }
    serverLog.info(`run ${action}`, { runId, by })
    const refreshed = await dbGetRun(runId)
    return sendJson(200, await snapshotFromRow(refreshed ?? row))
  }

  // Rerun a failed, interrupted, or completed run — from the stage where it stopped
  // (default) or from an explicit stage. Reuses the same run row so the timeline
  // stays continuous; retry_count records the attempt.
  if (method === 'POST' && /^\/api\/runs\/[^/]+\/rerun$/.test(url.pathname)) {
    const runId = url.pathname.split('/')[3]!
    const row = await dbGetRun(runId)
    if (!row) return sendJson(404, { error: 'Run not found.' })
    const deniedRerun = await requireRunAccess(row, 'member', 'Only team members can rerun runs.'); if (deniedRerun) return deniedRerun
    if (row.status === 'running' || row.status === 'queued') {
      return sendJson(409, { error: 'Run is already in progress.' })
    }
    const body = await readJson<{
      fromStage?: StageName | 'start'
      feature?: string
      constitution?: string
      checklistDomain?: string
    }>(req)
    const stages = (row.templateJson?.steps ?? []).map((s) => s.stage as StageName)
    let fromStage: StageName | null
    if (body.fromStage === 'start') {
      fromStage = null
    } else if (body.fromStage) {
      if (!stages.includes(body.fromStage)) return sendJson(400, { error: `Stage "${body.fromStage}" is not part of this run (${stages.join(' → ')}).` })
      fromStage = body.fromStage
    } else {
      fromStage = row.currentStage && stages.includes(row.currentStage) ? row.currentStage : null
    }

    // Merge stage-input overrides from the request into the stored options.
    // The first attempt may have been missing a required input (e.g. specify
    // without --feature); this lets the client supply it on retry without
    // creating a brand-new run row.
    const mergedOptions = {
      ...row.optionsJson,
      ...(body.feature ? { feature: body.feature } : {}),
      ...(body.constitution ? { constitution: body.constitution } : {}),
      ...(body.checklistDomain ? { checklistDomain: body.checklistDomain } : {}),
    }

    // Validate stage-required inputs before we requeue. Returns a structured
    // 400 the client can react to (prompt for the missing field + retry).
    if (stages.includes('specify') && !mergedOptions.feature) {
      return sendJson(400, {
        error: 'This run includes the specify stage but no intent was described. Rerun with { "feature": "..." } to describe one.',
        field: 'feature',
      })
    }
    if (stages.includes('constitution') && !mergedOptions.constitution) {
      return sendJson(400, {
        error: 'This run includes the constitution stage but no constitution was provided. Rerun with { "constitution": "..." }.',
        field: 'constitution',
      })
    }
    if (stages.includes('checklist') && !mergedOptions.checklistDomain) {
      return sendJson(400, {
        error: 'This run includes the checklist stage but no checklist domain was provided. Rerun with { "checklistDomain": "..." }.',
        field: 'checklistDomain',
      })
    }

    if (row.status === 'paused') {
      await dbResolveOpenGate(runId, 'rerun requested')
    }
    // If the caller supplied new stage inputs, persist them onto the run so
    // the worker sees them when it re-materializes the flow.
    if (body.feature || body.constitution || body.checklistDomain) {
      const sql = getDb()
      await sql`
        UPDATE pipeline_runs SET options_json = ${sql.json(mergedOptions as never)}
         WHERE run_id = ${runId}
      `
    }
    const note = `Rerun requested${fromStage ? ` from stage ${fromStage}` : ' from the start'} (attempt ${row.retryCount + 2}).`
    const requeued = await requeueRun({ ...row, optionsJson: mergedOptions }, fromStage ?? undefined, note, 'user')
    if (!requeued.ok) return sendJson(409, { error: requeued.error })
    const refreshed = await dbGetRun(runId)
    return sendJson(202, await snapshotFromRow(refreshed ?? row))
  }

  if (method === 'GET') {
    const served = await tryServeStaticAsset(url.pathname, req.headers.get('range'))
    if (served) {
      return served
    }
  }

  return sendJson(404, { error: 'Not found.' })
}

// ---------------------------------------------------------------------------
// Project assistant: conversation memory, live operations snapshot, action tools
// ---------------------------------------------------------------------------

/** Per-project chat memory (in-process; last 40 turns). */
const assistantHistory = new Map<string, AssistantChatTurn[]>()

function rememberAssistantTurn(projectNamespace: string, turn: AssistantChatTurn): void {
  const list = assistantHistory.get(projectNamespace) ?? []
  list.push(turn)
  assistantHistory.set(projectNamespace, list.slice(-40))
}

function shortId(id: string): string {
  return id.slice(0, 8)
}

/**
 * Everything the assistant should know about the project right now, as
 * Markdown: identity + repos + knowledge scope, onboarding, worker, recent runs
 * (with the in-flight/latest run's timeline, open question and log tail), the
 * job queue, sub-agent workstreams, task tracker, and artifacts on disk.
 */
async function buildAssistantOperationsContext(projectNamespace: string, projectPath: string): Promise<{ markdown: string; projectId?: string; latestRunId?: string }> {
  const registry = await import('./lib/project-registry')
  const project = await registry.getProjectBySlug(projectNamespace)
  const sections: string[] = []

  if (project) {
    const repos = await registry.listRepos(project.projectId)
    const onboarding = getOnboardingSnapshot(project.projectId)
    const { resolveKnowledgeScope } = await import('./lib/integration-sources')
    const scope = await resolveKnowledgeScope(project.projectId).catch(() => undefined)
    const workers = await listLiveWorkers().catch(() => [])
    const worker = workers.find((w) => w.projectId === project.projectId && w.state !== 'stale')
    sections.push([
      `### Project`,
      `- Name: ${project.name} (slug ${project.slug}, id ${project.projectId})`,
      project.description ? `- Description: ${project.description}` : '',
      `- Repositories:`,
      ...repos.map((r) => `  - ${r.label} — ${r.kind === 'github' ? `GitHub ${r.githubRepo} (clone: ${r.cloneStatus ?? 'n/a'}${r.cloneError ? `, error: ${r.cloneError}` : ''})` : 'local'} → ${r.localPath ?? '(no local path)'}${r.isPrimary ? ' [primary]' : ''} (repoId ${r.repoId})`),
      `- Knowledge sources in scope: ${scope?.sources.length ? scope.sources.join(', ') : 'none connected/selected'}`,
      `- Onboarding: ${onboarding.status}${onboarding.error ? ` — ${onboarding.error}` : ''}; steps: ${onboarding.steps.map((s) => `${s.id}=${s.status}`).join(', ')}`,
      `- Worker: ${worker ? `${worker.state} (${worker.workerId}, ${worker.activeJobs} active job(s))` : workers.some((w) => !w.projectId && w.state !== 'stale') ? 'shared worker online' : 'none online (a per-project worker spawns when work is queued)'}`,
    ].filter(Boolean).join('\n'))
  }

  const runs = await dbListRunsForProject(projectNamespace, 6).catch(() => [])
  const focus = runs.find((r) => r.status === 'running' || r.status === 'paused' || r.status === 'queued') ?? runs[0]
  if (runs.length) {
    sections.push([
      `### Recent runs (newest first)`,
      ...runs.map((r) => `- ${shortId(r.runId)} · ${r.pipelineName} · **${r.status}**${r.currentStage ? ` at ${r.currentStage}` : ''}${r.pauseKind ? ` (waiting for ${r.pauseKind})` : ''}${r.retryCount ? ` · attempt ${r.retryCount + 1}` : ''} · updated ${r.updatedAt}${r.errorMessage ? `\n  error: ${r.errorMessage.slice(0, 300)}` : ''}${r.feature ? `\n  feature: ${r.feature.slice(0, 160)}` : ''}`),
    ].join('\n'))
  } else {
    sections.push('### Recent runs\n- none yet')
  }

  if (focus) {
    const events = await dbListEvents(focus.runId).catch(() => [])
    const timeline = events
      .filter((e) => e.kind !== 'log')
      .slice(-14)
      .map((e) => {
        const payload = e.payload as Record<string, unknown> | null
        const detail = payload ? Object.entries(payload).filter(([k]) => !['tailBytes'].includes(k)).map(([k, v]) => `${k}=${typeof v === 'string' ? v.slice(0, 140) : JSON.stringify(v)}`).join(', ') : ''
        return `- ${e.createdAt} ${e.kind}${detail ? ` — ${detail}` : ''}`
      })
    const log = events.filter((e) => e.kind === 'log').map((e) => ((e.payload as { chunk?: string } | null)?.chunk ?? '')).join('')
    const tail = log.trim().slice(-6000)
    sections.push([
      `### Focus run ${shortId(focus.runId)} (${focus.status}${focus.currentStage ? ` at ${focus.currentStage}` : ''}) — full id ${focus.runId}`,
      `Stages: ${(focus.templateJson?.steps ?? []).map((s) => s.stage).join(' → ') || '(none)'}`,
      focus.status === 'paused' ? `This run is waiting for ${focus.pauseKind ?? 'input'}; the question/request is at the end of the log tail. The user can answer with the answer box, or you can use answer_run.` : '',
      `Timeline (last ${timeline.length} events):`,
      ...timeline,
      `Log tail (last ${tail.length} chars):`,
      '```',
      tail || '(no log yet)',
      '```',
    ].filter(Boolean).join('\n'))
  }

  if (project) {
    const jobs = await listJobsForProject(project.projectId, 8).catch(() => [])
    if (jobs.length) {
      sections.push([
        `### Job queue (newest first)`,
        ...jobs.map((j) => `- ${shortId(j.jobId)} · ${j.runPipeline ?? j.kind} · ${j.displayStatus}${j.runStage ? ` at ${j.runStage}` : ''} · queue state ${j.status} · by ${j.triggerSource}${j.claimedBy ? ` · worker ${j.claimedBy}` : ''}${j.runId ? ` · run ${shortId(j.runId)}` : ''}${j.errorMessage ? `\n  ${j.errorMessage.slice(0, 160)}` : ''}`),
      ].join('\n'))
    }
  }

  const subagents = subagentJobs.get(projectNamespace)?.snapshot
  if (subagents && subagents.status !== 'idle') {
    sections.push([
      `### Implementation sub-agents (${subagents.status}${subagents.error ? ` — ${subagents.error}` : ''})`,
      ...subagents.workstreams.map((w) => `- ${w.workstream}: ${w.status}${w.branch ? ` · branch ${w.branch}` : ''}${w.pullRequestUrl ? ` · PR ${w.pullRequestUrl}` : ''}${w.summary ? ` — ${w.summary.slice(0, 200)}` : ''}`),
    ].join('\n'))
  }

  try {
    const tracker = await buildTaskTrackerRead(projectPath)
    const items = tracker.items ?? []
    if (items.length) {
      const counts = items.reduce<Record<string, number>>((acc, item) => { acc[item.status] = (acc[item.status] ?? 0) + 1; return acc }, {})
      const blocked = items.filter((i) => i.status === 'blocked').slice(0, 5)
      sections.push([
        `### Task tracker (${tracker.featureDir ?? 'active feature'})`,
        `- ${items.length} tasks: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}`,
        ...blocked.map((b) => `- blocked: ${b.id} ${b.description.slice(0, 120)}${b.dependencies.length ? ` — depends on ${b.dependencies.join(', ')}` : ''}`),
      ].join('\n'))
    }
  } catch {
    // no tracker yet
  }

  try {
    const artifacts = await collectProjectArtifacts(projectNamespace, projectPath)
    if (artifacts.links.length) {
      sections.push(`### Artifacts on disk\n${artifacts.links.map((a) => `- ${a.stepLabel}: ${a.relativePath}`).join('\n')}\nVerification: ${artifacts.verificationStatus}; scope: ${artifacts.scope.requirements} requirements, ${artifacts.scope.tasks} tasks, ${artifacts.scope.workstreams} workstreams.`)
    }
  } catch {
    // ignore
  }

  sections.push([
    `### Things the user can do from the UI`,
    `- Paused run: "Approve and continue" / "Continue" / type an answer (or answer_run).`,
    `- Failed/interrupted run: "Rerun from <stage>" or "Rerun from start" (or rerun_run).`,
    `- Steps: Run specify/plan/tasks/testplan/parallelize/implement/orchestrate/verify buttons (or run_step). "Run implementation agents" starts parallel workstreams (or run_implementation_agents).`,
    `- Repos: Retry clone on the overview (or retry_clone); knowledge scope in the Context tab; integrations via the Integrations chip.`,
  ].join('\n'))

  return { markdown: sections.join('\n\n'), projectId: project?.projectId, latestRunId: focus?.runId }
}

/**
 * State-changing tools for the assistant. Each one calls this server's own
 * HTTP API so validation and side effects stay in one place.
 */
function buildAssistantActionTools(projectNamespace: string, projectId: string | undefined, onAction: (line: string) => void): ToolDefinition[] {
  const base = `http://127.0.0.1:${port}`
  const call = async (method: 'POST' | 'GET', path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: unknown }> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    let data: unknown = null
    try { data = await response.json() } catch { /* no body */ }
    return { ok: response.ok, status: response.status, data }
  }
  const result = (text: string, details: unknown = {}) => ({ content: [{ type: 'text' as const, text }], details })
  const describe = (r: { ok: boolean; status: number; data: unknown }) => {
    const d = r.data as { error?: string; status?: string; stage?: string; runId?: string } | null
    if (!r.ok) return `Failed (${r.status}): ${d?.error ?? JSON.stringify(r.data)}`
    return `OK${d?.runId ? ` — run ${shortId(d.runId)}` : ''}${d?.status ? ` is now ${d.status}` : ''}${d?.stage ? ` at ${d.stage}` : ''}.`
  }
  const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required } as unknown as ToolDefinition['parameters'])

  const tools: ToolDefinition[] = [
    {
      name: 'rerun_run',
      label: 'Rerun a run',
      description: 'Re-run a failed, interrupted or finished run from the stage it stopped at (default), from an explicit stage, or from the start. Use the full run id from the snapshot.',
      parameters: obj({ runId: { type: 'string' }, fromStage: { type: 'string', description: 'Stage name, or "start". Omit to resume from the stage the run stopped at.' } }, ['runId']),
      async execute(_id, params) {
        const p = params as { runId: string; fromStage?: string }
        onAction(`rerun_run ${shortId(p.runId)}${p.fromStage ? ` from ${p.fromStage}` : ''}`)
        return result(describe(await call('POST', `/api/runs/${encodeURIComponent(p.runId)}/rerun`, p.fromStage ? { fromStage: p.fromStage } : {})))
      },
    },
    {
      name: 'answer_run',
      label: 'Answer or approve a paused run',
      description: 'Send an answer to a run that is paused for clarification or review. Use "approve" to approve a review gate, "continue" to unblock a false-positive clarification, or the user\'s actual answer text.',
      parameters: obj({ runId: { type: 'string' }, answer: { type: 'string' } }, ['runId', 'answer']),
      async execute(_id, params) {
        const p = params as { runId: string; answer: string }
        onAction(`answer_run ${shortId(p.runId)}: ${p.answer.slice(0, 60)}`)
        return result(describe(await call('POST', `/api/runs/${encodeURIComponent(p.runId)}/answer`, { answer: p.answer })))
      },
    },
    {
      name: 'run_step',
      label: 'Run a pipeline step',
      description: 'Start a single stage for this project (init, specify, clarify, plan, tasks, testplan, parallelize, analyze, implement, orchestrate, verify). Fails if a run is already in flight or the stage\'s prerequisites are missing; set force=true to redo a stage whose artifact already exists.',
      parameters: obj({ step: { type: 'string' }, force: { type: 'boolean' }, feature: { type: 'string', description: 'Feature description; required for specify.' } }, ['step']),
      async execute(_id, params) {
        const p = params as { step: string; force?: boolean; feature?: string }
        onAction(`run_step ${p.step}`)
        return result(describe(await call('POST', `/api/projects/${projectNamespace}/execute-step`, { step: p.step, force: p.force, feature: p.feature })))
      },
    },
    {
      name: 'run_implementation_agents',
      label: 'Run parallel implementation sub-agents',
      description: 'Start the parallel workstream sub-agents (needs parallel-workstreams.md). Optional maxAgents (default 4).',
      parameters: obj({ maxAgents: { type: 'integer', minimum: 1, maximum: 8 } }, []),
      async execute(_id, params) {
        const p = params as { maxAgents?: number }
        onAction(`run_implementation_agents (${p.maxAgents ?? 4})`)
        return result(describe(await call('POST', `/api/projects/${projectNamespace}/subagents/run`, { maxAgents: p.maxAgents ?? 4 })))
      },
    },
  ]
  if (projectId) {
    tools.push(
      {
        name: 'open_pull_request',
        label: 'Commit, push and open a pull request',
        description: 'For a GitHub-hosted repo on this project: commit any uncommitted changes on the current branch of its checkout, push, and open (or update) the pull request against the default branch. repoId from the snapshot (defaults to the primary repo). Do this only when the user asked for a PR/MR.',
        parameters: obj({ repoId: { type: 'string' }, title: { type: 'string' }, summary: { type: 'string', description: 'What the change does; becomes the PR body.' } }, []),
        async execute(_id, params) {
          const p = params as { repoId?: string; title?: string; summary?: string }
          onAction(`open_pull_request ${p.repoId ? shortId(p.repoId) : 'primary'}`)
          try {
            const registry = await import('./lib/project-registry')
            const repos = await registry.listRepos(projectId)
            const repo = p.repoId ? repos.find((r) => r.repoId === p.repoId) : (repos.find((r) => r.isPrimary && r.githubRepo) ?? repos.find((r) => r.githubRepo))
            if (!repo?.githubRepo || !repo.localPath) return result('Failed: no GitHub-hosted repository with a local checkout on this project.', { error: true })
            const branch = await gitCurrentBranch(repo.localPath)
            const actionOrg = await orgIdForProject(projectId)
            const base = await gitDefaultBranch(actionOrg, repo.localPath, repo.githubRepo)
            if (branch === base) return result(`Failed: the checkout is on the default branch (${base}); create or check out a feature branch first.`, { error: true })
            const ref = await publishBranchAsPullRequest({
              orgId: actionOrg,
              cwd: repo.localPath,
              githubRepo: repo.githubRepo,
              branch,
              base,
              // Conventional Commits, scoped to the branch; a user-supplied title is normalised too.
              scope: branch,
              commitMessage: p.title ?? conventional('feat', branch, p.summary?.split('\n')[0] ?? `changes on ${branch}`),
              title: p.title ?? conventional('feat', branch, p.summary?.split('\n')[0] ?? `changes on ${branch}`),
              body: pullRequestBody({ summary: p.summary ?? `Changes on \`${branch}\`, opened via the project assistant.` }),
            })
            return ref
              ? result(`${ref.created ? 'Opened' : 'Updated'} PR #${ref.number}: ${ref.url} (${branch} → ${base}).`, { url: ref.url })
              : result(`Nothing to publish: ${branch} has no commits ahead of ${base}.`, {})
          } catch (error) {
            return result(`Failed: ${error instanceof Error ? error.message : String(error)}`, { error: true })
          }
        },
      },
      {
        name: 'retry_clone',
        label: 'Retry cloning a GitHub repo',
        description: 'Re-run the clone of a GitHub-hosted repo registered on this project (repoId from the snapshot).',
        parameters: obj({ repoId: { type: 'string' } }, ['repoId']),
        async execute(_id, params) {
          const p = params as { repoId: string }
          onAction(`retry_clone ${shortId(p.repoId)}`)
          return result(describe(await call('POST', `/api/projects/${projectId}/repos/${encodeURIComponent(p.repoId)}/clone`, {})))
        },
      },
      {
        name: 'restart_onboarding',
        label: 'Restart project onboarding',
        description: 'Re-run onboarding: clone remote repos, initialize Spec Kit, inventory and learn the codebase, refresh project memory.',
        parameters: obj({}, []),
        async execute() {
          onAction('restart_onboarding')
          return result(describe(await call('POST', `/api/projects/${projectId}/onboarding`, {})))
        },
      },
    )
  }
  return tools
}

/** Worker restarts stamp this wording; the UI shows such runs as interrupted, not failed. */
function isInterruptedRun(row: Pick<RunRow, 'errorMessage'>): boolean {
  return /worker (shutting down|restarted)|interrupted by a worker restart|re-queued/i.test(row.errorMessage ?? '')
}

/**
 * Put a run back on the queue at `fromStage` (undefined → from the start) and
 * hand it to the dispatcher. Shared by the rerun route and the answer fallback.
 */
async function requeueRun(
  row: RunRow,
  fromStage: StageName | undefined,
  note: string,
  triggerSource: 'user' | 'api',
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!row.projectId) {
    return { ok: false, error: 'This run is not attached to a project, so it cannot be re-queued. Start a new run instead.' }
  }
  await dbRequeueRunFromStage(row.runId, fromStage ?? null, note)
  await dbAppendEvent({ runId: row.runId, kind: 'requeued', payload: { fromStage: fromStage ?? null, reason: note } })
  await enqueueJob({
    projectId: row.projectId,
    kind: 'pipeline_run',
    triggerSource,
    payload: { runId: row.runId, ...(fromStage ? { fromStage } : {}) },
    runId: row.runId,
  })
  return { ok: true }
}

/**
 * Task counts for a run's feature, cached briefly: every event on a busy run
 * rebuilds the snapshot, and the implement stage ticks tasks off slowly.
 */
const taskProgressCache = new Map<string, { at: number; value: RunSnapshot['tasks'] }>()
async function runTaskProgress(row: RunRow): Promise<RunSnapshot['tasks']> {
  if (!row.projectPath || isWebRole()) return undefined
  const cached = taskProgressCache.get(row.projectPath)
  if (cached && Date.now() - cached.at < 3_000) return cached.value
  const progress = await readTaskProgress(row.projectPath).catch(() => undefined)
  const value = progress ? { done: progress.done, total: progress.total, remaining: progress.remaining.length } : undefined
  taskProgressCache.set(row.projectPath, { at: Date.now(), value })
  return value
}

async function snapshotFromRow(row: RunRow): Promise<RunSnapshot> {
  const events = await dbListEvents(row.runId)
  const log = events
    .filter((e) => e.kind === 'log')
    .map((e) => {
      const payload = e.payload as { chunk?: string } | null
      return payload?.chunk ?? ''
    })
    .join('')
  const stages = (row.templateJson?.steps ?? []).map((s) => s.stage as StageName)
  // Every surface reports the same resolved state: the snapshotted count runs
  // the same reconcile the needs-owner list and intent detail do (throttled
  // for a project with no candidates).
  if (row.projectId) await reconcileLegacyArtifactOwnership(row.projectId).catch(() => 0)
  const artifactHandoffs = row.projectId ? await listArtifactHandoffsForRun(row.runId) : []
  const artifactsNeedingOwner = row.projectId ? (await listRepairNeededArtifacts(row.projectId)).length : 0
  return {
    runId: row.runId,
    projectNamespace: row.projectNamespace,
    projectLabel: row.projectLabel,
    projectPath: row.projectPath,
    feature: row.feature,
    pipeline: row.pipelineName,
    stages,
    reviewHarness: (row.templateJson?.steps ?? []).some((s) => s.review),
    humanInLoop: (row.templateJson?.steps ?? []).some((s) => s.humanGate),
    status: row.status === 'queued' ? 'running' : row.status,
    stage: row.currentStage,
    pauseKind: row.pauseKind,
    log,
    executiveSummary: buildExecutiveSummary(row),
    timeline: buildTimelineFromEvents(events),
    sessionFile: row.sessionFile,
    error: row.errorMessage,
    interrupted: isInterruptedRun(row),
    queued: row.status === 'queued',
    rerunnable: row.status === 'error' || row.status === 'completed' || row.status === 'paused',
    retryCount: row.retryCount,
    usage: await summarizeRunUsage(row.runId),
    tasks: await runTaskProgress(row),
    artifactHandoffs: artifactHandoffs.map((h) => ({
      handoffId: h.handoffId, artifactPath: h.artifactPath, artifactLabel: h.artifactLabel, stage: h.stage,
      state: h.state, gateId: h.gateId,
      owner: h.ownerUserId ? { userId: h.ownerUserId, name: h.ownerName ?? null, role: h.responsibilityKey, fallback: h.fallback } : null,
      decision: null,
    })),
    artifactsNeedingOwner,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function buildExecutiveSummary(row: RunRow): string {
  switch (row.status) {
    case 'queued':    return row.errorMessage?.trim()
      ? `Queued: ${row.errorMessage.trim()}`
      : `Queued for pipeline ${row.pipelineName}.`
    case 'running':   return `Running ${row.pipelineName}${row.currentStage ? ` at stage ${row.currentStage}` : ''}.`
    case 'paused':    return row.errorMessage?.trim()
      ? `Paused for ${row.pauseKind ?? 'input'} at ${row.currentStage ?? 'current stage'}. ${row.errorMessage.trim()}`
      : `Paused for ${row.pauseKind ?? 'input'} at ${row.currentStage ?? 'current stage'}.`
    case 'completed': return `Completed ${row.pipelineName}.`
    case 'error':     return isInterruptedRun(row)
      ? `Interrupted${row.currentStage ? ` during stage ${row.currentStage}` : ''}: ${row.errorMessage}. Rerun to continue from that stage.`
      : `Failed${row.currentStage ? ` at stage ${row.currentStage}` : ''}: ${row.errorMessage ?? 'unknown error'}. Rerun to try again.`
    default:          return row.pipelineName
  }
}

function buildTimelineFromEvents(events: EventRow[]): TimelineEntry[] {
  return events
    .filter((e) => e.kind !== 'log')
    .map((e) => {
      const payload = (e.payload ?? {}) as Record<string, unknown>
      return {
        id: String(e.eventId),
        kind: eventKindToTimelineKind(e.kind),
        stage: (payload.stage as StageName | undefined) ?? undefined,
        title: eventKindToTitle(e.kind, payload),
        detail: typeof payload.message === 'string' ? payload.message : undefined,
        status: eventKindToStatus(e.kind),
        createdAt: e.createdAt,
      }
    })
}

function eventKindToTimelineKind(kind: string): TimelineEntry['kind'] {
  if (kind.startsWith('gate') || kind === 'paused') return 'review'
  if (kind === 'run_started' || kind === 'run_completed' || kind === 'error') return 'run'
  return 'stage'
}

function eventKindToTitle(kind: string, payload: Record<string, unknown>): string {
  switch (kind) {
    case 'run_started':   return 'Run started'
    case 'run_completed': return 'Run completed'
    case 'paused':        return `Paused for ${(payload.pauseKind as string) ?? 'input'}`
    case 'gate_resolved': return 'Human response applied'
    case 'deployment_outcome': {
      const decision = typeof payload.decision === 'string' ? payload.decision : 'release'
      const status = typeof payload.status === 'string' ? payload.status : 'unknown'
      return `Deployment ${decision}: ${status}`
    }
    case 'error':         return typeof payload.message === 'string' ? `Error: ${payload.message}` : 'Error'
    default:              return kind
  }
}

function eventKindToStatus(kind: string): TimelineEntry['status'] {
  if (kind === 'error') return 'error'
  if (kind === 'paused') return 'paused'
  if (kind === 'run_completed') return 'completed'
  return 'running'
}

function attachDbEventStream(req: Request, runId: string): Response {
  const encoder = new TextEncoder()
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let closed = false
  let listenSql: ReturnType<typeof getDb> | undefined

  const stream = new ReadableStream({
    async start(controller) {
      const push = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          cleanup()
        }
      }

      const emitSnapshot = async () => {
        const row = await dbGetRun(runId)
        if (!row) return
        const snapshot = await snapshotFromRow(row)
        push(`data: ${JSON.stringify(snapshot)}\n\n`)
      }

      await emitSnapshot()

      // Dedicated connection for LISTEN — postgres.js needs a reserved conn.
      listenSql = getDb()
      await listenSql.listen('pipeline_event', async (payload) => {
        if (payload === runId) {
          await emitSnapshot()
        }
      })

      heartbeat = setInterval(() => {
        push(': keep-alive\n\n')
      }, 15000)

      req.signal.addEventListener('abort', cleanup)
    },
    cancel: cleanup,
  })

  function cleanup(): void {
    closed = true
    if (heartbeat) {
      clearInterval(heartbeat)
      heartbeat = undefined
    }
    // postgres.js LISTEN handle isn't easily unlistened per-caller in this simple wrapper;
    // the shared connection stays subscribed and no-ops for other runIds. Acceptable
    // for Phase 2 MVP — Phase 3 will move to a per-stream connection pool.
  }

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}

/**
 * A person's "Request changes" at the accept step, as run context: every stage
 * of the implement loop (implement, review, verify) sees it in the session's
 * system prompt.
 */
function changeRequestSection(notes: string, by: string): string {
  return [
    `## Changes requested by ${by}`,
    'Verification came back short and, instead of accepting the intent as it stands, a person asked for these changes.',
    'Work through them first, alongside the findings in the verification report; review and verify check them as acceptance criteria.',
    '',
    notes,
  ].join('\n')
}

async function isRunResumable(runId: string): Promise<boolean> {
  const row = await dbGetRun(runId)
  return row?.status === 'paused'
}

async function tryServeStaticAsset(pathname: string, range?: string | null): Promise<Response | null> {
  const relativePath = pathname.replace(/^\/+/, '')
  if (!relativePath) return null

  const normalizedPath = normalize(relativePath)
  if (!normalizedPath || normalizedPath.startsWith('..') || normalizedPath.includes('..')) return null
  // Blog files go through the blog route, which keeps scheduled posts hidden until their day.
  if (normalizedPath === 'blog' || normalizedPath.startsWith('blog/')) return null

  const filePath = join(publicDir, normalizedPath)
  const file = Bun.file(filePath)
  if (!(await file.exists())) return null
  const type = getContentType(filePath)
  // Video players (Safari above all) fetch byte ranges to play and seek.
  const wanted = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null
  if (wanted && (wanted[1] || wanted[2])) {
    const size = file.size
    const start = wanted[1] ? Number(wanted[1]) : Math.max(0, size - Number(wanted[2]))
    const end = wanted[1] && wanted[2] ? Math.min(Number(wanted[2]), size - 1) : size - 1
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    return new Response(file.slice(start, end + 1), { status: 206, headers: { 'content-type': type, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'content-length': String(end - start + 1) } })
  }
  return new Response(file, { headers: { 'content-type': type, 'accept-ranges': 'bytes' } })
}

function toHistoryRun(row: RunRow): HistoryRunSummary {
  return {
    runId: row.runId,
    projectNamespace: row.projectNamespace,
    projectLabel: row.projectLabel,
    projectPath: row.projectPath,
    feature: row.feature,
    stages: (row.templateJson?.steps ?? []).map((s) => s.stage as StageName),
    status: row.status === 'queued' ? 'running' : row.status,
    stage: row.currentStage,
    pauseKind: row.pauseKind,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function listHistory(): Promise<HistoryResponse> {
  const [dbProjects, dbRuns] = await Promise.all([
    import('./lib/project-registry').then((m) => m.listProjects()),
    dbListAllRuns(200),
  ])

  const primaryPaths = new Map<string, string>()
  await Promise.all(dbProjects.map(async (p) => {
    const repos = await import('./lib/project-registry').then((m) => m.listRepos(p.projectId))
    const primary = pickRunnableRepo(repos)
    if (primary?.localPath) primaryPaths.set(p.projectId, primary.localPath)
  }))

  const projects: HistoryProjectSummary[] = dbProjects.map((p) => ({
    namespace: p.slug,
    label: p.name,
    path: primaryPaths.get(p.projectId) ?? '',
    lastUpdated: p.updatedAt,
  }))

  const runs: HistoryRunSummary[] = dbRuns.map(toHistoryRun)

  projects.sort((a, b) => b.lastUpdated.localeCompare(a.lastUpdated))
  runs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return { projects, runs }
}

/**
 * The feature's open pull requests, for linking to them from the board and the
 * project page. Looked up on GitHub by head branch and kept for a minute. The
 * board never waits on GitHub: it shows what is cached and refreshes in the
 * background, so a link appears on the next poll.
 */
const OPEN_PR_TTL_MS = 60_000
const openPullRequestCache = new Map<string, { at: number; prs: OpenPullRequestLink[] }>()
const openPullRequestLookups = new Map<string, Promise<OpenPullRequestLink[]>>()

async function openPullRequestsForProject(projectNamespace: string): Promise<OpenPullRequestLink[]> {
  const cached = openPullRequestCache.get(projectNamespace)
  if (cached && Date.now() - cached.at < OPEN_PR_TTL_MS) return cached.prs
  const inflight = openPullRequestLookups.get(projectNamespace)
  if (inflight) return inflight
  const lookup = (async () => {
    const registry = await import('./lib/project-registry')
    const project = await registry.getProjectBySlug(projectNamespace)
    if (project && await isRemoteProject(project.projectId)) {
      // The branches are read from the workspace, which the project's worker has.
      const prs = project ? await callProjectWorker<OpenPullRequestLink[]>(project.projectId, '/internal/open-pull-requests', { timeoutMs: 5_000 }) : undefined
      if (prs) openPullRequestCache.set(projectNamespace, { at: Date.now(), prs })
      return prs ?? openPullRequestCache.get(projectNamespace)?.prs ?? []
    }
    const projectMeta = await readProjectMeta(projectNamespace)
    if (!project || !projectMeta) return []
    const repos = (await registry.listRepos(project.projectId)).map((r) => ({ githubRepo: r.githubRepo, localPath: r.localPath }))
    const featureDir = repos.some((r) => r.githubRepo) ? await findLatestFeatureDirAbsolute(projectMeta.path).catch(() => null) : null
    const prs = featureDir ? await findOpenPullRequests(await orgIdForProject(project.projectId), featureDir, repos) : []
    openPullRequestCache.set(projectNamespace, { at: Date.now(), prs })
    return prs
  })()
    .catch((error) => {
      serverLog.warn('open pull request lookup failed', { project: projectNamespace, error: error instanceof Error ? error.message : String(error) })
      return openPullRequestCache.get(projectNamespace)?.prs ?? []
    })
    .finally(() => openPullRequestLookups.delete(projectNamespace))
  openPullRequestLookups.set(projectNamespace, lookup)
  return lookup
}

function cachedOpenPullRequests(projectNamespace: string, projectId?: string): OpenPullRequestLink[] {
  const cached = openPullRequestCache.get(projectNamespace)
  if (!cached || Date.now() - cached.at >= OPEN_PR_TTL_MS) void refreshOpenPullRequestsQuietly(projectNamespace, projectId)
  return cached?.prs ?? []
}

/** The board's refresh: a project on a worker is looked up only while that worker is awake (looking would wake it). */
async function refreshOpenPullRequestsQuietly(projectNamespace: string, projectId?: string): Promise<void> {
  if (projectId && await isRemoteProject(projectId) && !(await isProjectWorkerAwake(projectId))) return
  await openPullRequestsForProject(projectNamespace)
}

/**
 * The board for a set of projects (the caller's team). Each project's run comes
 * from one query, its repositories from another, and its file-derived artifacts
 * from project_state, recomputed only when they can have changed
 * (lib/project-state.ts) — never a scan of every project's files per request.
 */
/** A new project's workspace: the governing workspace, then onboarding in the background. */
async function bootstrapProjectWorkspace(project: ProjectRow, input: { model: string; feature?: string }): Promise<void> {
  if (governanceEnabled()) {
    await ensureGovernanceWorkspace(project).catch((error) => serverLog.warn('governance workspace creation failed', { slug: project.slug, error: error instanceof Error ? error.message : String(error) }))
  }
  void startProjectOnboarding(project, input)
}

/** What a project worker computes from its files for the web service's board. */
async function computeProjectState(projectRow: ProjectRow): Promise<{ artifacts: ProjectArtifacts; tasksDone: number }> {
  const registry = await import('./lib/project-registry')
  const path = registry.pickRunnableRepo(await registry.listRepos(projectRow.projectId))?.localPath ?? ''
  const computedAt = new Date(Date.now() - 5_000)
  const artifacts = await collectProjectArtifacts(projectRow.slug, path)
  const tasksDone = artifacts.tasksDone ?? (await readTaskProgress(path).catch(() => undefined))?.done ?? 0
  await saveProjectState(projectRow.projectId, path, artifacts, tasksDone, computedAt)
    .catch((error) => serverLog.warn('storing project state failed', { project: projectRow.slug, error: error instanceof Error ? error.message : String(error) }))
  return { artifacts, tasksDone }
}

/** A project's files for the other side of a move: its manifest, or a tar stream of them. */
function migrateExportRoute(method: string, url: URL, onlyProject?: string): Promise<Response> | undefined {
  const match = /^\/internal\/migrate\/([0-9a-f-]{36})\/(manifest|archive)$/.exec(url.pathname)
  if (method !== 'GET' || !match) return undefined
  const projectId = match[1]!
  if (onlyProject && projectId !== onlyProject) return Promise.resolve(sendJson(403, { error: 'This worker serves another project.' }))
  return (async () => {
    const paths = await projectPaths(projectId)
    if (match[2] === 'manifest') return sendJson(200, await manifestFor(paths))
    if (paths.length === 0) return sendJson(404, { error: 'This project has no files here.' })
    return new Response(archiveStream(paths), { headers: { 'content-type': 'application/gzip' } })
  })()
}

/**
 * The project worker's internal API (project role, internal token checked by
 * the caller): what the web service asks of the project's disk directly.
 */
async function internalRoute(req: Request, method: string, url: URL): Promise<Response> {
  const projectId = workerProjectId()!
  if (method === 'POST' && url.pathname === '/internal/wake') {
    // The job worker exits when idle so the service can sleep; ask the launcher
    // (src/standalone.ts) to start it again for the queued work.
    if (process.env.SPACES_STANDALONE_CHILD === '1') process.kill(process.ppid, 'SIGUSR2')
    return sendJson(200, { ok: true, projectId })
  }
  const project = await projGet(projectId)
  if (!project) return sendJson(404, { error: 'Project not found.' })
  if (method === 'POST' && url.pathname === '/internal/bootstrap') {
    const body = await readJson<{ model?: string; feature?: string }>(req)
    await bootstrapProjectWorkspace(project, { model: body.model?.trim() || await defaultModel(await orgIdForProject(projectId)), feature: body.feature?.trim() || undefined })
    return sendJson(200, { onboarding: getOnboardingSnapshot(projectId) })
  }
  // Moving: this worker pulls its project's files from the shared service, or
  // (moving back) serves them.
  if (method === 'POST' && url.pathname === '/internal/migrate/pull') {
    const body = await readJson<{ sourceUrl?: string }>(req)
    if (!body.sourceUrl) return sendJson(400, { error: 'sourceUrl is required.' })
    return sendJson(200, await pullProject(projectId, body.sourceUrl))
  }
  if (url.pathname.startsWith('/internal/migrate/')) return migrateExportRoute(method, url, projectId) ?? sendJson(404, { error: 'Not found.' })
  if (method === 'GET' && url.pathname === '/internal/project-state') {
    return sendJson(200, await computeProjectState(project))
  }
  if (method === 'GET' && url.pathname === '/internal/open-pull-requests') {
    return sendJson(200, await openPullRequestsForProject(project.slug))
  }
  return sendJson(404, { error: 'Not found.' })
}

async function buildBoard(projectRows: ProjectRow[]): Promise<BoardResponse> {
  const registry = await import('./lib/project-registry')
  const [reposByProject, boardRuns, usageByProject, states, deployments, setups] = await Promise.all([
    registry.listReposForProjects(projectRows.map((p) => p.projectId)),
    listBoardRuns(projectRows.map((p) => p.slug)),
    summarizeUsageForProjects(projectRows.map((p) => p.slug)),
    loadProjectStates<ProjectArtifacts>(projectRows.map((p) => p.projectId)),
    getProjectDeployments(projectRows.map((p) => p.projectId)).catch(() => new Map()),
    loadProjectSetups(projectRows.map((p) => p.projectId)),
  ])
  const runBySlug = new Map(boardRuns.map((row) => [row.projectNamespace, row]))
  const cards: BoardCard[] = []

  for (const row of projectRows) {
    const project = {
      namespace: row.slug,
      label: row.name,
      path: registry.pickRunnableRepo(reposByProject.get(row.projectId) ?? [])?.localPath ?? '',
      lastUpdated: row.updatedAt,
    }
    // A run in flight always speaks for the project. Otherwise the most recently
    // started one does — not the most recently *touched*, which let a reaper
    // bumping an old failed run paint a healthy project red.
    const runRow = runBySlug.get(row.slug)
    const latestRun = runRow ? toHistoryRun(runRow) : undefined

    let artifacts: ProjectArtifacts
    let tasksDone: number
    const stored = states.get(row.projectId)
    const fresh = stored && isProjectStateFresh(stored, project.path, runRow?.updatedAt)
    // The web role reads no files: the project's worker recomputes the state.
    // A worker that does not answer quickly (asleep) leaves the last stored state.
    const remote = !fresh && await isRemoteProject(row.projectId)
    // Only an awake worker is asked: asking wakes it, and the board refreshes
    // every 10 s. A sleeping worker's files have not changed since it last
    // stored them (it stays up for minutes after its last job and refreshes
    // them then), so its stored state stands. With nothing stored, ask anyway.
    const ask = remote && (!stored || await isProjectWorkerAwake(row.projectId))
    const fromWorker = ask
      ? await callProjectWorker<{ artifacts: ProjectArtifacts; tasksDone: number }>(row.projectId, '/internal/project-state', { timeoutMs: stored ? 3_000 : 20_000 })
      : undefined
    if (fresh || (remote && stored && !fromWorker)) {
      artifacts = stored!.artifacts
      tasksDone = stored!.tasksDone
    } else if (fromWorker) {
      artifacts = fromWorker.artifacts
      tasksDone = fromWorker.tasksDone
    } else {
      // Taken before reading, so a run that moves on meanwhile still reads as newer.
      const computedAt = new Date(Date.now() - 5_000)
      artifacts = await collectProjectArtifacts(project.namespace, project.path)
      // The lane follows what the project has produced, not the state of a run
      // process: a finished run records no current stage, so keying on that left a
      // project that had implemented and verified sitting in "Tasked".
      // The database's count when the intent is recorded there: tasks.md may be
      // on another branch, or gone, while the record still holds the progress.
      tasksDone = artifacts.tasksDone ?? (await readTaskProgress(project.path).catch(() => undefined))?.done ?? 0
      await saveProjectState(row.projectId, project.path, artifacts, tasksDone, computedAt)
        .catch((error) => serverLog.warn('storing project state failed', { project: row.slug, error: error instanceof Error ? error.message : String(error) }))
    }
    const hasLaterArtifact = artifacts.links.some((link) =>
      ['Orchestrate', 'Verify', 'Review', 'Deliver'].includes(link.stepLabel))
    // For a linked project the board claims Done only on a confirmed deployment,
    // so every card carries the latest deployment outcome alongside its artifacts.
    const deployment = deployments.get(row.projectId)
    artifacts.deploymentLinked = Boolean(deployment?.target)
    artifacts.deploymentStatus = deploymentLaneStatus(deployment)
    const runInFlight = Boolean(latestRun && (latestRun.status === 'running' || latestRun.status === 'paused'))
    // Setup comes before everything else: until it worked, a project without a
    // spec stays in the first lane. Later it no longer holds the work back.
    const setup = setups.get(row.projectId)
    const setupNow = artifacts.specified || runInFlight ? 'none' : setupState(setup)
    const status = laneForProject({
      initialized: artifacts.initialized && setupNow === 'none',
      specified: artifacts.specified,
      planned: artifacts.planned,
      tasked: artifacts.tasked,
      verificationStatus: artifacts.verifiedPass ? 'pass' : artifacts.verificationStatus,
      accepted: Boolean(artifacts.accepted),
      deliveryStatus: artifacts.deliveryStatus,
      deploymentLinked: artifacts.deploymentLinked,
      deploymentStatus: artifacts.deploymentStatus,
      codeReviewStatus: artifacts.codeReviewStatus === 'changes_requested' || artifacts.codeReviewStale ? 'changes_requested' : artifacts.codeReviewStatus,
      implementationArtifacts: hasLaterArtifact,
      tasksDone,
      activeStage: latestRun && ['running', 'paused'].includes(latestRun.status) ? latestRun.stage ?? null : null,
    })

    cards.push({
      projectId: row.projectId,
      projectNamespace: project.namespace,
      projectLabel: project.label,
      projectPath: project.path,
      status,
      verificationStatus: artifacts.verifiedPass ? 'pass' : artifacts.verificationStatus,
      accepted: artifacts.accepted,
      estimate: latestRun?.status === 'completed' ? 'complete' : 'in-progress',
      currentAgent: latestRun?.stage ?? (latestRun?.status === 'running' ? 'running' : ''),
      gateReadiness: [],
      automationState: {
        state: latestRun?.status === 'paused' ? 'needs_approval' : latestRun?.status === 'running' ? 'running' : 'idle',
        message: latestRun?.status ?? 'no runs yet',
        updatedAt: latestRun?.updatedAt ?? project.lastUpdated,
      },
      // The next step the project can take, from its artifacts; nothing while a
      // run is in flight (the agent bar owns that moment).
      recommendedAction: runInFlight || setupNow === 'running' ? undefined
        : setupNow === 'failed' ? { step: 'setup', label: 'Rerun setup', tab: 'specs', reason: setupFailure(setup!) }
          : nextStepFor(artifacts),
      ...(setupNow === 'running' ? { settingUp: true } : {}),
      updatedAt: latestRun?.updatedAt ?? project.lastUpdated,
      // The feature the project is on, by its spec's title; the run's description until a spec exists.
      feature: artifacts.currentFeature?.title ?? latestRun?.feature,
      ...(artifacts.currentFeature?.scope ? { featureScope: artifacts.currentFeature.scope } : {}),
      latestRun,
      artifactLinks: artifacts.links,
      artifactDiffs: artifacts.diffs,
      usage: usageByProject.get(project.namespace) ?? EMPTY_USAGE,
      ...(status === 'implementing' || status === 'releasing' ? { pullRequests: cachedOpenPullRequests(project.namespace, row.projectId) } : {}),
    })
  }

  cards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return {
    columns: BOARD_COLUMNS.map((column) => ({
      id: column,
      title: BOARD_TITLES[column],
      cards: cards.filter((card) => card.status === column),
    })),
  }
}

/** The board's view of a project's latest deployment outcome. */
function deploymentLaneStatus(view: ProjectDeploymentView | undefined): ProjectArtifacts['deploymentStatus'] {
  if (!view?.target) return 'no_target'
  const latest = view.history.find((r) => r.status !== 'rejected')
  if (!latest) return 'unknown'
  switch (latest.status) {
    case 'success': return 'success'
    case 'failed': return 'failed'
    case 'unconfirmed': return 'unconfirmed'
    case 'in_progress':
    case 'pending_approval': return 'in_progress'
    default: return 'unknown'
  }
}

/** Highest-milestone rule: the first stage whose artifact is missing is the next step. */
function nextStepFor(artifacts: ProjectArtifacts): BoardCard['recommendedAction'] {
  const has = (stepLabel: string) => artifacts.links.some((l) => l.stepLabel === stepLabel)
  if (!artifacts.initialized) return { step: 'init', label: 'Run init', tab: 'specs', reason: 'No Spec Kit workspace yet (.specify/).' }
  if (!artifacts.specified) return { step: 'specify', label: 'Run specify', tab: 'specs', reason: 'No spec.md yet. Research runs first when the template has it.' }
  if (!artifacts.planned) return { step: 'plan', label: 'Run plan', tab: 'specs', reason: 'Spec exists but no plan.md.' }
  if (!artifacts.tasked) return { step: 'tasks', label: 'Run tasks', tab: 'tracker', reason: 'Plan exists but no tasks.md.' }
  if (!has('Test Plan')) return { step: 'testplan', label: 'Run testplan', tab: 'testplan', reason: 'Tasks exist but no test-plan.md.' }
  if (!has('Parallelize')) return { step: 'parallelize', label: 'Run parallelize', tab: 'implementation', reason: 'No parallel-workstreams.md yet.' }
  if (artifacts.deliveryStatus === 'merged') {
    if (artifacts.deploymentLinked && artifacts.deploymentStatus !== 'success') {
      return { step: 'deliver', label: 'Run deliver', tab: 'releasing', reason: `Merged, but the deployment is ${artifacts.deploymentStatus ?? 'unconfirmed'}. Run deliver to observe the approved release before the project is Done.` }
    }
    return { step: 'specify', label: 'Start a new intent', tab: 'specs', reason: 'Delivered and merged. The next specify run starts a new intent.' }
  }
  // Building the feature: implement, code review, then QA. Running implement
  // loops through all three on its own (lib/implement-loop.ts); these are the
  // steps to run when a loop stopped short, or to run one of them by hand.
  const qaDone = artifacts.verifiedPass || Boolean(artifacts.accepted)
  const implementation = artifacts.implementationTasks
  // Tasks outside the Delivery group still open. A task list with only Delivery
  // tasks (or none) leaves nothing for implement to do.
  const implementationLeft = Boolean(implementation && implementation.total > 0 && implementation.done < implementation.total)
  if (artifacts.codeReviewStatus === 'changes_requested') {
    return artifacts.codeReviewStale
      ? { step: 'review', label: 'Run review', tab: 'qa', reason: 'The requested changes were implemented after the last review. Review again.' }
      : { step: 'implement', label: 'Run implement', tab: 'implementation', reason: 'The code review requested changes. Implement works through the findings, then reviews and verifies again.' }
  }
  // Implementation tasks still open come before review and QA. Once QA passed or
  // a person accepted the feature, an unticked box no longer holds it back.
  if (implementationLeft && !qaDone) {
    const left = ` ${implementation!.total - implementation!.done} of ${implementation!.total} implementation tasks left.`
    // Deadlock: the open tasks are ones an agent cannot close (owner sign-off,
    // device checks), so implement would run again and change nothing. Suggest
    // accepting instead; the open items become the person's checklist.
    const stuck = artifacts.codeReviewStatus === 'approved' ? acceptanceBasis(artifacts.verificationStatus, artifacts.verificationSummary) : undefined
    if (stuck === 'stalled' || stuck === 'nothing_for_agent') {
      const summary = artifacts.verificationSummary!
      const why = stuck === 'stalled' ? 'the last implement changed no code, so another run would land in the same place' : 'nothing in the verification report is left for an agent to fix'
      return { step: 'accept', label: 'Accept and finish', tab: 'qa', reason: `${left.trim()} But ${why}: what remains needs a person. Verification ${artifacts.verificationStatus}: ${describeSummary(summary)}. Accept it as it stands, or request changes with directions.`, ...(summary.ownerChecks?.length ? { checklist: summary.ownerChecks } : {}) }
    }
    return { step: 'implement', label: 'Run implement', tab: 'implementation', reason: `Ready to code.${left} Implement loops through code review and QA until both are nearly done.` }
  }
  if (!artifacts.codeReviewStatus) {
    if (!qaDone && artifacts.verificationStatus === 'missing' && !implementation) {
      return { step: 'implement', label: 'Run implement', tab: 'implementation', reason: 'Ready to code. Implement loops through code review and QA until both are nearly done.' }
    }
    return { step: 'review', label: 'Run review', tab: 'qa', reason: qaDone ? 'QA is done but the code has not been reviewed. Review it before releasing.' : 'Implementation is done. Review the code before QA.' }
  }
  // Review approved: QA decides.
  if (!qaDone) {
    // Close enough that another verify run would land in the same place: suggest
    // the person accepts it. Accepting stays their decision and records why.
    const basis = acceptanceBasis(artifacts.verificationStatus, artifacts.verificationSummary)
    if (basis) {
      const summary = artifacts.verificationSummary!
      const owner = summary.ownerChecks?.length ? ` ${summary.ownerChecks.length} check${summary.ownerChecks.length === 1 ? '' : 's'} only a person can run: they are your checklist when you accept.` : ''
      const why = basis === 'stalled'
        ? 'The last implement changed no code for this report, so running it again would land in the same place. Accept it as it stands, or request changes with directions.'
        : basis === 'nothing_for_agent'
          ? 'Nothing is left for an agent to fix: what remains needs a person.'
          : 'Accept it as it stands, or run verify again.'
      return { step: 'accept', label: 'Accept and finish', tab: 'qa', reason: `Verification ${artifacts.verificationStatus}: ${describeSummary(summary)}. ${why}${owner}`, ...(summary.ownerChecks?.length ? { checklist: summary.ownerChecks } : {}) }
    }
    if (artifacts.verificationStatus === 'missing') return { step: 'verify', label: 'Run verify', tab: 'qa', reason: 'Code review approved. QA comes next.' }
    return { step: 'implement', label: 'Run implement', tab: 'implementation', reason: `Verification ${artifacts.verificationStatus}${artifacts.verificationSummary ? ` (${describeSummary(artifacts.verificationSummary)})` : ''}. Implement fixes what it flagged, then reviews and verifies again.` }
  }
  return releaseStepFor(artifacts)
}

/**
 * Releasing a reviewed, verified (or accepted) feature: delivery — merge,
 * deploy and UAT. Done once delivery reports MERGED.
 */
function releaseStepFor(artifacts: ProjectArtifacts): BoardCard['recommendedAction'] {
  const basis = artifacts.verifiedPass
    ? 'Reviewed and verified'
    : `Reviewed, and accepted by ${artifacts.accepted!.acceptedBy} at ${artifacts.accepted!.verificationStatus} verification`
  if (artifacts.deliveryStatus) {
    return { step: 'deliver', label: 'Run deliver', tab: 'releasing', reason: `Delivery is ${artifacts.deliveryStatus}: re-check the pull requests, then merge and deploy.` }
  }
  if (artifacts.deploymentLinked) {
    return { step: 'deliver', label: 'Run deliver', tab: 'releasing', reason: `${basis}. Merge, then approve the release at the delivery gate; the deployment is observed from Railway.` }
  }
  return { step: 'deliver', label: 'Run deliver', tab: 'releasing', reason: `${basis}. Merge, deploy and run UAT.` }
}

/** Where each intent document appears among a card's artifacts: [stage label, name]. */
const INTENT_ARTIFACTS: Array<[string, string, string]> = [
  ['spec.md', 'Specified', 'spec'],
  ['plan.md', 'Planned', 'plan'],
  ['tasks.md', 'Tasked', 'tasks'],
  ['test-plan.md', 'Test Plan', 'test plan'],
  ['parallel-workstreams.md', 'Parallelize', 'parallel workstreams'],
  ['merge-orchestrator.md', 'Orchestrate', 'merge orchestrator'],
  ['verification-report.md', 'Verify', 'verification report'],
  ['code-review.md', 'Review', 'code review'],
  ['delivery-report.md', 'Deliver', 'delivery report'],
  ['delivery-status.md', 'Deliver', 'delivery status'],
  ['research.md', 'Planned', 'research'],
  ['data-model.md', 'Planned', 'data model'],
  ['quickstart.md', 'Planned', 'quickstart'],
]

/**
 * A project's artifacts from the database: the active intent's row gives the
 * statuses, its documents the links. Only the project-level Spec Kit files
 * (constitution, hooks, agent context) are still looked up on disk. Undefined
 * when the project has no intents in the database, so the caller reads files.
 */
async function collectProjectArtifactsFromDb(projectNamespace: string, projectRoot: string): Promise<ProjectArtifacts | undefined> {
  const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
  if (!project) return undefined
  await ensureIntentsSynced(project.projectId, projectRoot)
  const intents = await listIntents(project.projectId)
  const intent = intents.find((i) => i.active) ?? intents[0]
  if (!intent) {
    // Never seen: the caller reads files. Every intent deleted: the database
    // still decides, so a deleted directory left on disk stays off the board.
    if (!(await hasIntentRecords(project.projectId))) return undefined
    return emptyProjectArtifacts(projectNamespace, projectRoot)
  }
  const docs = (await listDocumentIndex([intent.intentId])).get(intent.intentId) ?? []
  const docAt = new Map(docs.map((d) => [d.path, d.updatedAt]))
  const links: BoardArtifactLink[] = []
  const initialized = await pathExists(join(projectRoot, '.specify'))
  if (initialized) {
    await pushArtifactIfExists(links, projectNamespace, projectRoot, '.specify/memory/constitution.md', 'Initialized', 'Constitution')
    await pushArtifactIfExists(links, projectNamespace, projectRoot, '.specify/hooks.yml', 'Initialized', 'Hooks config')
    await pushArtifactIfExists(links, projectNamespace, projectRoot, 'AGENTS.md', 'Initialized', 'Agent context')
  }
  const prefix = `Intent ${intent.dirId}`
  const link = (rel: string, stepLabel: string, label: string) => links.push({
    label: `${prefix} ${label}`,
    stepLabel,
    href: `/api/projects/${projectNamespace}/artifact?path=${encodeURIComponent(`specs/${intent.dirId}/${rel}`)}`,
    relativePath: `specs/${intent.dirId}/${rel}`,
  } as BoardArtifactLink)
  for (const [rel, stepLabel, label] of INTENT_ARTIFACTS) if (docAt.has(rel)) link(rel, stepLabel, label)
  const contracts = docs.filter((d) => d.path.startsWith('contracts/'))
  for (const d of contracts) link(d.path, 'Planned', `contract: ${d.path.slice('contracts/'.length)}`)
  const hasVerification = docAt.has('verification-report.md')
  const verificationStatus = hasVerification ? (intent.verificationStatus ?? 'missing') : 'missing'
  // Findings implemented after the review: tasks.md changed after code-review.md.
  const reviewedAt = docAt.get('code-review.md')
  const tasksAt = docAt.get('tasks.md')
  return {
    initialized,
    specified: docAt.has('spec.md'),
    planned: docAt.has('plan.md'),
    tasked: docAt.has('tasks.md'),
    verifiedPass: verificationStatus === 'pass',
    verificationStatus,
    accepted: intent.acceptedBy ? { verificationStatus: (intent.acceptedVerification ?? 'partial') as Acceptance['verificationStatus'], acceptedBy: intent.acceptedBy, acceptedAt: intent.acceptedAt ?? '', ...(intent.acceptedNote ? { note: intent.acceptedNote } : {}) } : undefined,
    verificationSummary: intent.verificationSummary ?? undefined,
    codeReviewStatus: intent.codeReviewStatus ?? undefined,
    codeReviewStale: intent.codeReviewStatus === 'changes_requested' && Boolean(reviewedAt && tasksAt && tasksAt > reviewedAt),
    implementationTasks: docAt.has('tasks.md') ? { done: intent.implementationDone, total: intent.implementationTotal } : undefined,
    tasksDone: intent.tasksDone,
    currentFeature: { id: intent.dirId, title: intent.title, ...(intent.scope ? { scope: intent.scope } : {}) },
    deliveryStatus: intent.deliveryStatus ?? undefined,
    scope: { requirements: 0, tasks: 0, contracts: contracts.length, workstreams: 0 },
    links,
    diffs: [],
  }
}

/** A project with no live intent: only the project-level Spec Kit files. */
async function emptyProjectArtifacts(projectNamespace: string, projectRoot: string): Promise<ProjectArtifacts> {
  const links: BoardArtifactLink[] = []
  const initialized = await pathExists(join(projectRoot, '.specify'))
  if (initialized) {
    await pushArtifactIfExists(links, projectNamespace, projectRoot, '.specify/memory/constitution.md', 'Initialized', 'Constitution')
    await pushArtifactIfExists(links, projectNamespace, projectRoot, '.specify/hooks.yml', 'Initialized', 'Hooks config')
    await pushArtifactIfExists(links, projectNamespace, projectRoot, 'AGENTS.md', 'Initialized', 'Agent context')
  }
  return {
    initialized, specified: false, planned: false, tasked: false, verifiedPass: false, verificationStatus: 'missing',
    tasksDone: 0, scope: { requirements: 0, tasks: 0, contracts: 0, workstreams: 0 }, links, diffs: [],
  }
}

async function collectProjectArtifacts(projectNamespace: string, projectRoot: string): Promise<ProjectArtifacts> {
  // The database is the record; files are read only for a project it has not seen yet.
  const recorded = await collectProjectArtifactsFromDb(projectNamespace, projectRoot).catch((error) => {
    serverLog.warn('reading intents from the database failed; reading files', { project: projectNamespace, error: error instanceof Error ? error.message : String(error) })
    return undefined
  })
  if (recorded) return recorded
  const links: BoardArtifactLink[] = []
  const flags = {
    initialized: false,
    specified: false,
    planned: false,
    tasked: false,
    verifiedPass: false,
    verificationStatus: 'missing' as 'pass' | 'partial' | 'fail' | 'missing',
    accepted: await readAcceptance(projectRoot).catch(() => undefined) as Acceptance | undefined,
    verificationSummary: undefined as VerificationSummary | undefined,
    codeReviewStatus: undefined as 'approved' | 'changes_requested' | undefined,
    codeReviewStale: false,
    implementationTasks: undefined as { done: number; total: number } | undefined,
    currentFeature: undefined as { id: string; title: string; scope?: string } | undefined,
    deliveryStatus: undefined as 'merged' | 'partial' | 'blocked' | undefined,
    scope: {
      requirements: 0,
      tasks: 0,
      contracts: 0,
      workstreams: 0,
    },
  }

  if (await pathExists(join(projectRoot, '.specify'))) {
    flags.initialized = true
    await pushArtifactIfExists(links, projectNamespace, projectRoot, '.specify/memory/constitution.md', 'Initialized', 'Constitution')
    await pushArtifactIfExists(links, projectNamespace, projectRoot, '.specify/hooks.yml', 'Initialized', 'Hooks config')
    await pushArtifactIfExists(links, projectNamespace, projectRoot, 'AGENTS.md', 'Initialized', 'Agent context')
  }

  const latestFeature = await getLatestFeatureDir(projectRoot)
  if (!latestFeature) {
    const artifactState = { diffs: [] as ArtifactDiffEntry[] }
    return { ...flags, links, diffs: artifactState.diffs.slice(0, 8) }
  }

  const featurePrefix = `Intent ${latestFeature.featureId}`
  const latestSpec = await readTextIfExists(join(projectRoot, `${latestFeature.relativePath}/spec.md`))
  const latestScope = parseScope(latestSpec)
  flags.currentFeature = { id: latestFeature.featureId, title: featureTitle(latestSpec, latestFeature.featureId), ...(latestScope ? { scope: latestScope } : {}) }
  const specPath = join(projectRoot, `${latestFeature.relativePath}/spec.md`)
  const tasksPath = join(projectRoot, `${latestFeature.relativePath}/tasks.md`)
  const parallelPath = join(projectRoot, `${latestFeature.relativePath}/parallel-workstreams.md`)

  if (await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/spec.md`, 'Specified', `${featurePrefix} spec`)) {
    flags.specified = true
  }
  if (await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/plan.md`, 'Planned', `${featurePrefix} plan`)) {
    flags.planned = true
  }
  if (await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/tasks.md`, 'Tasked', `${featurePrefix} tasks`)) {
    flags.tasked = true
    const progress = implementationTaskProgress(await readTextIfExists(join(projectRoot, `${latestFeature.relativePath}/tasks.md`)))
    flags.implementationTasks = { done: progress.done, total: progress.total }
  }

  await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/test-plan.md`, 'Test Plan', `${featurePrefix} test plan`)
  await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/parallel-workstreams.md`, 'Parallelize', `${featurePrefix} parallel workstreams`)
  await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/merge-orchestrator.md`, 'Orchestrate', `${featurePrefix} merge orchestrator`)
  if (await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/verification-report.md`, 'Verify', `${featurePrefix} verification report`)) {
    const reportPath = join(projectRoot, `${latestFeature.relativePath}/verification-report.md`)
    flags.verificationStatus = await getVerificationStatus(reportPath)
    flags.verifiedPass = flags.verificationStatus === 'pass'
    flags.verificationSummary = summarizeWithProgress(await readTextIfExists(reportPath), await readTextIfExists(join(projectRoot, `${latestFeature.relativePath}/${IMPLEMENT_RESULT_FILE}`)))
  }
  // Releasing: the code review and the delivery each leave a report with a status line.
  if (await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/code-review.md`, 'Review', `${featurePrefix} code review`)) {
    const review = /Code Review Status:\s*\**\s*(APPROVED|CHANGES[_ ]REQUESTED)/i.exec(await readTextIfExists(join(projectRoot, `${latestFeature.relativePath}/code-review.md`)))?.[1]
    flags.codeReviewStatus = review ? (/^approved$/i.test(review) ? 'approved' : 'changes_requested') : undefined
    // Implementing the findings updates tasks.md but leaves the review as it was,
    // so a newer tasks.md means the requested changes are in and need reviewing.
    if (flags.codeReviewStatus === 'changes_requested') {
      const [reviewed, tasked] = await Promise.all([
        stat(join(projectRoot, `${latestFeature.relativePath}/code-review.md`)).catch(() => undefined),
        stat(join(projectRoot, `${latestFeature.relativePath}/tasks.md`)).catch(() => undefined),
      ])
      flags.codeReviewStale = Boolean(reviewed && tasked && tasked.mtimeMs > reviewed.mtimeMs)
    }
  }
  if (await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/delivery-report.md`, 'Deliver', `${featurePrefix} delivery report`)) {
    const delivery = /Delivery Status:\s*\**\s*(MERGED|PARTIAL|BLOCKED)/i.exec(await readTextIfExists(join(projectRoot, `${latestFeature.relativePath}/delivery-report.md`)))?.[1]
    flags.deliveryStatus = delivery ? (delivery.toLowerCase() as 'merged' | 'partial' | 'blocked') : undefined
  }
  await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/delivery-status.md`, 'Deliver', `${featurePrefix} delivery status`)
  await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/research.md`, 'Planned', `${featurePrefix} research`)
  await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/data-model.md`, 'Planned', `${featurePrefix} data model`)
  await pushArtifactIfExists(links, projectNamespace, projectRoot, `${latestFeature.relativePath}/quickstart.md`, 'Planned', `${featurePrefix} quickstart`)

  const contractDir = join(projectRoot, latestFeature.relativePath, 'contracts')
  for (const file of await safeReadDir(contractDir)) {
    if (file.startsWith('.')) {
      continue
    }

    const relativePath = `${latestFeature.relativePath}/contracts/${file}`
    if (await pushArtifactIfExists(links, projectNamespace, projectRoot, relativePath, 'Planned', `${featurePrefix} contract: ${file}`)) {
      flags.scope.contracts += 1
    }
  }

  const artifactState = { diffs: [] as ArtifactDiffEntry[] }
  return { ...flags, links, diffs: artifactState.diffs.slice(0, 8) }
}

/** The active feature (the newest, unless a person made an earlier one active): lib/active-feature.ts. */
async function getLatestFeatureDir(projectRoot: string): Promise<{ featureId: string; relativePath: string } | null> {
  const id = activeFeatureId(projectRoot)
  return id ? { featureId: id, relativePath: `specs/${id}` } : null
}

async function pushArtifactIfExists(
  links: BoardArtifactLink[],
  projectNamespace: string,
  projectRoot: string,
  relativePath: string,
  stepLabel: string,
  label: string,
): Promise<boolean> {
  const filePath = join(projectRoot, relativePath)
  if (!(await pathExists(filePath))) {
    return false
  }

  links.push({
    label,
    stepLabel,
    href: `/api/projects/${projectNamespace}/artifact?path=${encodeURIComponent(relativePath)}`,
    relativePath,
    contentHash: await hashFile(filePath),
  })
  return true
}






























async function buildQAOverview(projectNamespace: string, projectRoot: string): Promise<QAOverview> {
  // The current intent as the database has it (the working copy only for a
  // project the database has not seen), and its recorded verification.
  const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace)).catch(() => undefined)
  const currentId = project ? await currentIntentDirId(project.projectId, projectRoot).catch(() => activeFeatureId(projectRoot)) : activeFeatureId(projectRoot)
  const record = project && currentId ? (await listIntents(project.projectId).catch(() => [])).find((i) => i.dirId === currentId) : undefined
  const latestFeature = currentId ? { featureId: currentId, relativePath: `specs/${currentId}` } : null
  if (!latestFeature) {
    return {
      verificationPassed: false,
      verificationStatus: 'missing',
      artifacts: [],
      releaseArtifacts: [],
      subagents: [],
      currentJob: subagentJobs.get(projectNamespace)?.snapshot ?? createIdleSubagentSnapshot(projectNamespace),
      jobHistory: [],
    }
  }

  const featureDir = latestFeature.relativePath
  const artifactPaths = [
    { label: 'Test plan', path: `${featureDir}/test-plan.md` },
    { label: 'Parallel workstreams', path: `${featureDir}/parallel-workstreams.md` },
    { label: 'Code review', path: `${featureDir}/code-review.md` },
    { label: 'Verification report', path: `${featureDir}/verification-report.md` },
  ]

  const artifacts = await Promise.all(artifactPaths.map(async (artifact) => ({
    label: artifact.label,
    path: artifact.path,
    ...(await readIntentPreview(projectNamespace, projectRoot, artifact.path)),
  })))

  const verificationReport = artifacts.find((a) => a.label === 'Verification report')
  const verificationStatus: 'pass' | 'partial' | 'fail' | 'missing' = record
    ? (verificationReport?.exists ? record.verificationStatus ?? 'missing' : 'missing')
    : await getVerificationStatus(join(projectRoot, `${featureDir}/verification-report.md`))

  // Releasing is delivery: the PR/CI/deploy state refreshed from GitHub, and the delivery report.
  const releaseArtifacts = await Promise.all([
    { label: 'Delivery status', path: `${featureDir}/delivery-status.md` },
    { label: 'Delivery report', path: `${featureDir}/delivery-report.md` },
  ].map(async (artifact) => ({
    label: artifact.label,
    path: artifact.path,
    ...(await readIntentPreview(projectNamespace, projectRoot, artifact.path)),
  })))
  const codeReview = /Code Review Status:\s*\**\s*(APPROVED|CHANGES[_ ]REQUESTED)/i.exec(artifacts.find((a) => a.label === 'Code review')?.content ?? '')?.[1]
  const delivery = /Delivery Status:\s*\**\s*(MERGED|PARTIAL|BLOCKED)/i.exec(releaseArtifacts[1]!.content ?? '')?.[1]

  return {
    featureDir,
    verificationPassed: verificationStatus === 'pass',
    verificationStatus,
    artifacts,
    releaseArtifacts,
    ...(codeReview ? { codeReviewStatus: /^approved$/i.test(codeReview) ? 'approved' as const : 'changes_requested' as const } : {}),
    ...(delivery ? { deliveryStatus: delivery.toLowerCase() as 'merged' | 'partial' | 'blocked' } : {}),
    subagents: await readSubagentReports(projectRoot, featureDir),
    currentJob: subagentJobs.get(projectNamespace)?.snapshot ?? createIdleSubagentSnapshot(projectNamespace),
    jobHistory: await readSubagentJobHistory(projectRoot, featureDir),
  }
}


async function readLatestRunSnapshot(projectNamespace: string): Promise<RunSnapshot | null> {
  const dbRow = await dbGetLatestRunForProject(projectNamespace)
  return dbRow ? await snapshotFromRow(dbRow) : null
}













async function readProjectMeta(namespace: string): Promise<HistoryProjectSummary | null> {
  const dbProject = await import('./lib/project-registry').then((m) => m.getProjectBySlug(namespace))
  if (!dbProject) return null

  const repos = await import('./lib/project-registry').then((m) => m.listRepos(dbProject.projectId))
  const primary = pickRunnableRepo(repos)
  if (!primary?.localPath) return null

  return {
    namespace,
    label: dbProject.name,
    path: primary.localPath,
    lastUpdated: dbProject.updatedAt,
  }
}

function resolveArtifactPath(projectRoot: string, relativePath: string): string | null {
  const normalizedRelative = normalize(relativePath)
  if (!normalizedRelative || normalizedRelative.startsWith('..') || normalizedRelative.includes(`..${sep}`)) {
    return null
  }

  const resolved = resolvePath(projectRoot, normalizedRelative)
  const resolvedRoot = resolvePath(projectRoot)
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${sep}`)) {
    return null
  }

  return resolved
}

function createIdleSubagentSnapshot(projectNamespace: string): SubagentJobSnapshot {
  const now = new Date().toISOString()
  return {
    projectNamespace,
    status: 'idle',
    workstreams: [],
    updatedAt: now,
  }
}

function ensureSubagentJob(projectNamespace: string): SubAgentJobRecord {
  let job = subagentJobs.get(projectNamespace)
  if (!job) {
    job = {
      snapshot: createIdleSubagentSnapshot(projectNamespace),
      listeners: new Set(),
      activeSessions: new Map(),
    }
    subagentJobs.set(projectNamespace, job)
  }
  return job
}

function updateSubagentJob(job: SubAgentJobRecord, event: import('./lib/aidlc').ParallelSubAgentProgressEvent): void {
  job.snapshot.updatedAt = new Date().toISOString()
  if (event.featureDir) {
    job.snapshot.featureDir = event.featureDir
  }

  if (event.type === 'job_start') {
    job.snapshot.status = 'running'
  } else if (event.type === 'job_complete') {
    job.snapshot.status = 'completed'
    job.snapshot.completedAt = new Date().toISOString()
  } else if (event.type === 'job_error') {
    job.snapshot.status = 'error'
    job.snapshot.error = event.error
  }

  if (event.workstream) {
    const existing = job.snapshot.workstreams.find((item) => item.workstream === event.workstream)
    const nextStatus = event.type === 'workstream_complete'
      ? 'completed'
      : event.type === 'job_error' || event.type === 'workstream_error'
        ? 'error'
        : 'running'

    if (existing) {
      existing.status = nextStatus
      existing.summary = event.summary ?? existing.summary
      existing.log = event.log ?? existing.log
      existing.outputFile = event.outputFile ?? existing.outputFile
      existing.runtimeMs = event.runtimeMs ?? existing.runtimeMs
      existing.estimatedTokens = event.estimatedTokens ?? existing.estimatedTokens
      existing.branch = event.branch ?? existing.branch
      existing.baseBranch = event.baseBranch ?? existing.baseBranch
      existing.pullRequestUrl = event.pullRequestUrl ?? existing.pullRequestUrl
    } else {
      job.snapshot.workstreams.push({
        workstream: event.workstream,
        status: nextStatus,
        summary: event.summary,
        log: event.log,
        outputFile: event.outputFile,
        runtimeMs: event.runtimeMs,
        estimatedTokens: event.estimatedTokens,
        branch: event.branch,
        baseBranch: event.baseBranch,
        pullRequestUrl: event.pullRequestUrl,
      })
    }
  }

  emitSubagentJob(job)
}

function emitSubagentJob(job: SubAgentJobRecord): void {
  const snapshot = structuredClone(job.snapshot)
  for (const listener of job.listeners) {
    listener(snapshot)
  }
}

function attachSubagentEventStream(req: Request, job: SubAgentJobRecord): Response {
  const encoder = new TextEncoder()
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let send: ((snapshot: SubagentJobSnapshot) => void) | undefined

  const stream = new ReadableStream({
    start(controller) {
      const push = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          cleanup()
        }
      }

      send = (snapshot: SubagentJobSnapshot) => {
        push(`data: ${JSON.stringify(snapshot)}\n\n`)
      }

      job.listeners.add(send)
      send(structuredClone(job.snapshot))

      heartbeat = setInterval(() => {
        push(': keep-alive\n\n')
      }, 15000)

      req.signal.addEventListener('abort', cleanup)
    },
    cancel: cleanup,
  })

  function cleanup(): void {
    if (heartbeat) {
      clearInterval(heartbeat)
      heartbeat = undefined
    }
    if (send) {
      job.listeners.delete(send)
      send = undefined
    }
  }

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}

/**
 * Model for sub-agent jobs: explicit request → model of the project's latest
 * run → deployment default. Same rule as run creation, so sub-agents never
 * fall through to Pi's global default provider.
 */
async function resolveSubagentModel(projectNamespace: string, requested?: string): Promise<string> {
  if (requested?.trim()) return requested.trim()
  const latest = await dbGetLatestRunForProject(projectNamespace)
  const inherited = latest?.optionsJson?.model
  return inherited?.trim() ? inherited.trim() : await defaultModel(await orgIdForProjectSlug(projectNamespace))
}

/** Repositories with local checkouts, so multi-repo workstreams can run in the right one. */
/**
 * The shared context for an agent started on a project by its slug, from the
 * project the route resolved (and checked access to). Without the project id
 * the bundle has no project or team memory and no imported sources, and
 * organization memory comes from the default organization, not the project's.
 */
async function projectContextBundle(project: ProjectRow | undefined, projectNamespace: string, projectPath: string): Promise<Awaited<ReturnType<typeof buildContextBundle>>> {
  return buildContextBundle({ projectId: project?.projectId, projectSlug: projectNamespace, projectPath })
}

async function subagentRepoTargets(projectNamespace: string): Promise<{ projectId?: string; targets: import('./lib/aidlc').WorkstreamRepoTarget[] }> {
  const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace))
  if (!project) return { targets: [] }
  const repos = await import('./lib/project-registry').then((m) => m.listRepos(project.projectId))
  return {
    projectId: project.projectId,
    targets: repos
      .filter((r) => Boolean(r.localPath))
      .map((r) => ({ label: r.label, githubRepo: r.githubRepo, localPath: r.localPath!, isPrimary: r.isPrimary })),
  }
}

async function startSubagentJob(
  job: SubAgentJobRecord,
  projectPath: string,
  sharedContextPrompt: string,
  maxAgents?: number,
  model?: string,
  repoTargets?: import('./lib/aidlc').WorkstreamRepoTarget[],
  projectId?: string,
): Promise<void> {
  job.snapshot = {
    projectNamespace: job.snapshot.projectNamespace,
    status: 'running',
    workstreams: [],
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  job.activeSessions.clear()
  emitSubagentJob(job)

  try {
    const result = await runAIDLCParallelSubAgents({
      cwd: projectPath,
      sharedContextPrompt,
      maxAgents,
      model,
      repoTargets,
      projectId,
      // GitHub-hosted workstream repos get a branch + PR each (stacked when dependent).
      pullRequests: { enabled: true },
      registerSession: (workstream, session) => {
        job.activeSessions.set(workstream, session)
      },
      unregisterSession: (workstream) => {
        job.activeSessions.delete(workstream)
      },
      onProgress: (event) => updateSubagentJob(job, event),
    })
    // Subagent job history persistence retired in the legacy cleanup; live status is in memory + pipeline_events.
    void result
  } catch (error) {
    job.snapshot.status = 'error'
    job.snapshot.error = error instanceof Error ? error.message : String(error)
    job.snapshot.updatedAt = new Date().toISOString()
    emitSubagentJob(job)
  }
}


interface TrackerItem {
  id: string
  parallel: boolean
  story?: string
  description: string
  raw: string
  group: string
  checked: boolean
  status: string
  updatedAt: string
  dependencies: string[]
}

async function buildTaskTrackerRead(projectRoot: string): Promise<{ featureDir?: string; items: TrackerItem[]; graph: { nodes: Array<{ id: string; label: string; phase: string; story?: string; parallel: boolean; status: string }>; edges: Array<{ from: string; to: string }> } }> {
  const empty = { items: [], graph: { nodes: [], edges: [] } }
  const latest = await getLatestFeatureDir(projectRoot)
  if (!latest) return empty
  const tasksMd = await readTextIfExists(join(projectRoot, latest.relativePath, 'tasks.md'))
  if (!tasksMd) return { featureDir: latest.relativePath, ...empty }

  const items: TrackerItem[] = []
  let group = 'General'
  const now = new Date().toISOString()

  for (const rawLine of tasksMd.split('\n')) {
    const line = rawLine.trimEnd()
    const groupMatch = line.match(/^##\s+(.*)$/)
    if (groupMatch) { group = groupMatch[1]!.trim(); continue }
    const taskMatch = line.match(/^\s*-\s+\[([ xX])\]\s+([A-Z]+\d+)\s+(.*)$/)
    if (!taskMatch) continue
    const [, checkChar, id, rest] = taskMatch
    const parallel = /\[P\]/.test(rest!)
    const storyMatch = rest!.match(/\[(US\d+|Story\s*\d+)\]/)
    const story = storyMatch?.[1]
    const description = rest!.replace(/\[P\]/g, '').replace(/\[(US\d+|Story\s*\d+)\]/g, '').trim()
    const checked = checkChar!.toLowerCase() === 'x'
    items.push({
      id: id!,
      parallel,
      story,
      description,
      raw: line.trim(),
      group,
      checked,
      status: checked ? 'done' : 'todo',
      updatedAt: now,
      dependencies: [],
    })
  }

  // Derive dependencies:
  // 1. Within a phase, sequential (non-[P]) tasks depend on the previous task in that phase.
  // 2. [P] tasks in a phase depend on the last sequential-anchor before them (i.e. share a parent).
  // 3. The first task of phase N depends on the LAST task of phase N-1 (bridges phases).
  const phases: Array<{ name: string; items: TrackerItem[] }> = []
  for (const it of items) {
    const last = phases[phases.length - 1]
    if (!last || last.name !== it.group) phases.push({ name: it.group, items: [it] })
    else last.items.push(it)
  }

  let previousPhaseLast: string | undefined
  for (const phase of phases) {
    let anchor: string | undefined = previousPhaseLast
    for (const item of phase.items) {
      if (anchor) item.dependencies.push(anchor)
      if (!item.parallel) anchor = item.id // sequential tasks become the new anchor for anything after
    }
    // Bridge to next phase from the LAST item in this phase (anchor if last was parallel-run set)
    previousPhaseLast = phase.items[phase.items.length - 1]?.id
  }

  const graph = {
    nodes: items.map((it) => ({ id: it.id, label: it.id, phase: it.group, story: it.story, parallel: it.parallel, status: it.status })),
    edges: items.flatMap((it) => it.dependencies.map((from) => ({ from, to: it.id }))),
  }

  return { featureDir: latest.relativePath, items, graph }
}

async function readTextIfExists(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, 'utf8')
  } catch {
    return ''
  }
}

async function readSubagentJobHistory(projectRoot: string, featureDir: string): Promise<SubagentJobSnapshot[]> {
  const dir = join(projectRoot, featureDir, 'subagents', 'jobs')
  const files = await safeReadDir(dir)
  const jobs: SubagentJobSnapshot[] = []

  for (const file of files.filter((entry) => entry.endsWith('.json')).sort().reverse()) {
    try {
      const raw = await readFile(join(dir, file), 'utf8')
      jobs.push(JSON.parse(raw) as SubagentJobSnapshot)
    } catch {
      continue
    }
  }

  return jobs.slice(0, 10)
}

async function readSubagentReports(projectRoot: string, featureDir: string): Promise<ParallelSubAgentResult[]> {
  const dir = join(projectRoot, featureDir, 'subagents')
  const files = await safeReadDir(dir)
  const results: ParallelSubAgentResult[] = []

  for (const file of files.filter((entry) => entry.endsWith('.md')).sort()) {
    const fullPath = join(dir, file)
    const content = await readTextIfExists(fullPath)
    results.push({
      workstream: file.replace(/\.md$/, ''),
      outputFile: `${featureDir}/subagents/${file}`,
      summary: content.split('\n').find((line) => line.trim()) ?? 'Sub-agent report',
      log: content,
      runtimeMs: 0,
      estimatedTokens: Math.max(1, Math.ceil(content.length / 4)),
    })
  }

  return results
}

async function getVerificationStatus(filePath: string): Promise<'pass' | 'partial' | 'fail' | 'missing'> {
  const content = await readTextIfExists(filePath)
  if (!content.trim()) {
    return 'missing'
  }
  if (/^Verification Status:\s*PASS/im.test(content)) {
    return 'pass'
  }
  if (/^Verification Status:\s*PARTIAL/im.test(content)) {
    return 'partial'
  }
  if (/^Verification Status:\s*FAIL/im.test(content)) {
    return 'fail'
  }
  return 'partial'
}

async function verificationReportPasses(filePath: string): Promise<boolean> {
  return (await getVerificationStatus(filePath)) === 'pass'
}

async function readTextPreview(filePath: string): Promise<string | undefined> {
  const content = await readTextIfExists(filePath)
  return content ? content.slice(0, 6000) : undefined
}

/** A preview of an intent document: the database copy, else the file. */
async function readIntentPreview(projectNamespace: string, projectRoot: string, relativePath: string): Promise<{ exists: boolean; content?: string }> {
  const match = /^specs\/([^/]+)\/(.+)$/.exec(relativePath)
  if (match) {
    const project = await import('./lib/project-registry').then((m) => m.getProjectBySlug(projectNamespace)).catch(() => undefined)
    const recorded = project ? await getIntentDocument(project.projectId, match[1]!, match[2]!).catch(() => undefined) : undefined
    if (recorded) return { exists: true, content: recorded.content.slice(0, 6000) }
    if (project && await isIntentDeleted(project.projectId, match[1]!).catch(() => false)) return { exists: false }
  }
  const filePath = join(projectRoot, relativePath)
  return { exists: await pathExists(filePath), content: await readTextPreview(filePath) }
}

async function safeReadDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

const DEFAULT_PIPELINE_NAME = 'aidlc-classic'

function toFlowOptions(body: CreateRunRequest): FlowOptions {
  return {
    cwd: '', // resolved from project.repo below
    feature: body.feature?.trim(),
    constitution: body.constitution?.trim(),
    planContext: body.planContext?.trim(),
    checklistDomain: body.checklistDomain?.trim(),
    model: body.model?.trim(),
    thinking: normalizeThinkingLevel(body.thinking),
    persistSession: body.persistSession === true,
    nonInteractive: false,
    verbose: body.verbose === true,
    allowNewFeature: body.allowNewFeature === true,
  }
}

function composeProjectMemory(manualText: string, autoSummary: string): string {
  const parts = []
  if (manualText.trim()) {
    parts.push(manualText.trim())
  }
  if (autoSummary.trim()) {
    parts.push(`## Auto summary\n${autoSummary.trim()}`)
  }
  return parts.join('\n\n').trim()
}

function summarizeRunSnapshot(snapshot: RunSnapshot, log: string): string {
  const lines = log
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const lastMeaningful = lines.slice(-6)
  const highlights = lastMeaningful
    .filter((line) => !line.startsWith('[tool:'))
    .slice(-3)
    .join(' | ')

  const statusLead = snapshot.status === 'error'
    ? `Run failed${snapshot.stage ? ` at ${snapshot.stage}` : ''}.`
    : snapshot.status === 'paused'
      ? `Run is waiting for ${snapshot.pauseKind === 'review' ? 'review' : 'clarification'}${snapshot.stage ? ` at ${snapshot.stage}` : ''}.`
      : snapshot.status === 'completed'
        ? `Run completed${snapshot.stage ? ` through ${snapshot.stage}` : ''}.`
        : `Run is active${snapshot.stage ? ` at ${snapshot.stage}` : ''}.`

  return [statusLead, highlights || snapshot.error || 'No additional details yet.'].join(' ')
}

function extractRelatedContext(text: string, contextBundle: Awaited<ReturnType<typeof buildContextBundle>>) {
  const haystack = text.toLowerCase()
  const relatedStages = (Object.keys(STAGE_DEFINITIONS) as StageName[]).filter((stage) => haystack.includes(stage.toLowerCase()))
  const relatedArtifacts = contextBundle.featureArtifacts
    .filter((artifact) => haystack.includes(artifact.label.toLowerCase()) || haystack.includes(artifact.path.toLowerCase()))
    .slice(0, 6)
    .map((artifact) => ({
      label: artifact.label,
      path: artifact.path,
      excerpt: buildArtifactExcerpt(artifact.content),
    }))

  return {
    relatedStages,
    relatedArtifacts,
  }
}

function buildArtifactExcerpt(content: string): string {
  return content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ')
    .slice(0, 240)
}




async function hashFile(filePath: string): Promise<string> {
  const content = await readFile(filePath)
  return createHash('sha256').update(content).digest('hex').slice(0, 12)
}

function cloneSnapshot(snapshot: RunSnapshot): RunSnapshot {
  return {
    ...snapshot,
    timeline: snapshot.timeline.map((entry) => ({ ...entry })),
  }
}

async function readJson<T>(req: Request): Promise<T> {
  const raw = (await req.text()).trim()
  return raw ? (JSON.parse(raw) as T) : ({} as T)
}

function sendJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function sendHtml(status: number, html: string): Response {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
}

function getContentType(filePath: string): string {
  switch (extname(filePath)) {
    case '.js':
      return 'text/javascript; charset=utf-8'
    case '.css':
      return 'text/css; charset=utf-8'
    case '.html':
      return 'text/html; charset=utf-8'
    case '.json':
      return 'application/json; charset=utf-8'
    case '.png':
      return 'image/png'
    case '.gif':
      return 'image/gif'
    case '.mp4':
      return 'video/mp4'
    case '.xml':
      return 'application/xml; charset=utf-8'
    case '.md':
    case '.txt':
    case '.log':
    case '.yml':
    case '.yaml':
      return 'text/plain; charset=utf-8'
    default:
      return 'application/octet-stream'
  }
}

function renderMarkdownPreview(options: { title: string; markdown: string; rawHref: string }): string {
  const title = escapeHtml(options.title)
  const content = marked.parse(options.markdown) as string

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <style>
      :root { color-scheme: dark; }
      body {
        margin: 0;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
        background: #0a1120;
        color: #e6edff;
      }
      .shell {
        max-width: 980px;
        margin: 0 auto;
        padding: 32px 20px 56px;
      }
      .topbar {
        display: flex;
        justify-content: space-between;
        gap: 16px;
        align-items: center;
        margin-bottom: 24px;
        padding: 16px 18px;
        border-radius: 18px;
        background: rgba(17, 27, 50, 0.88);
        border: 1px solid rgba(120, 146, 255, 0.16);
      }
      .topbar a {
        color: #8fdcff;
        text-decoration: none;
        font-weight: 700;
      }
      .doc {
        padding: 28px;
        border-radius: 20px;
        background: rgba(12, 19, 36, 0.92);
        border: 1px solid rgba(120, 146, 255, 0.14);
        box-shadow: 0 20px 60px rgba(0,0,0,.28);
      }
      .doc h1, .doc h2, .doc h3 { color: #f3f7ff; }
      .doc p, .doc li { line-height: 1.7; }
      .doc code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        background: rgba(34, 47, 84, 0.72);
        padding: .15rem .35rem;
        border-radius: 6px;
      }
      .doc pre {
        overflow: auto;
        padding: 16px;
        border-radius: 14px;
        background: #050b16;
        border: 1px solid rgba(120, 146, 255, 0.12);
      }
      .doc pre code { background: transparent; padding: 0; }
      .doc blockquote {
        margin: 0;
        padding: 12px 16px;
        border-left: 4px solid #7ea2ff;
        background: rgba(25, 36, 68, 0.5);
        border-radius: 0 12px 12px 0;
      }
      .doc table {
        width: 100%;
        border-collapse: collapse;
        margin: 16px 0;
      }
      .doc th, .doc td {
        border: 1px solid rgba(120, 146, 255, 0.16);
        padding: 10px 12px;
        text-align: left;
      }
      .doc a { color: #8fdcff; }
    </style>
  </head>
  <body>
    <div class="shell">
      <div class="topbar">
        <strong>${title}</strong>
        <a href="${options.rawHref}">View raw markdown</a>
      </div>
      <article class="doc markdown-body">${content}</article>
    </div>
  </body>
</html>`
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const BOARD_COLUMNS = ['backlog', 'initialized', 'specified', 'planned', 'tasked', 'implementing', 'releasing', 'done'] as const
const BOARD_TITLES: Record<BoardStatus, string> = {
  backlog: 'Backlog',
  initialized: 'Initialized',
  specified: 'Specified',
  planned: 'Planned',
  tasked: 'Tasked',
  implementing: 'Implementing',
  releasing: 'Releasing',
  done: 'Done',
}

type BoardStatus = (typeof BOARD_COLUMNS)[number]

interface AssistantHistoryEntry {
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  kind: 'chat' | 'input' | 'review' | 'agent'
  runId?: string
  sessionFile?: string
  relatedStages?: StageName[]
  relatedArtifacts?: Array<{ label: string; path: string; excerpt?: string }>
}

interface TimelineEntry {
  id: string
  kind: 'run' | 'stage' | 'review' | 'input'
  stage?: StageName
  title: string
  detail?: string
  status: 'running' | 'paused' | 'completed' | 'error' | 'cancelled'
  createdAt: string
}

interface TimelineDraft {
  kind: TimelineEntry['kind']
  stage?: StageName
  title: string
  detail?: string
  status: TimelineEntry['status']
  createdAt?: string
}

interface RunSnapshot {
  runId: string
  projectNamespace: string
  projectLabel: string
  projectPath: string
  feature?: string
  pipeline?: string
  stages: StageName[]
  reviewHarness: boolean
  humanInLoop: boolean
  status: 'running' | 'paused' | 'completed' | 'error' | 'cancelled'
  stage?: StageName
  pauseKind?: PauseKind
  log: string
  executiveSummary?: string
  timeline: TimelineEntry[]
  sessionFile?: string
  error?: string
  /** True when the error/pause came from a worker restart rather than the pipeline itself. */
  interrupted?: boolean
  /** True while the run waits for a worker slot (status is reported as 'running' for compatibility). */
  queued?: boolean
  /** True when POST /api/runs/:id/rerun is allowed for this run. */
  rerunnable?: boolean
  retryCount?: number
  /** Tokens and cost recorded for this run so far. */
  usage?: UsageSummary
  /** Checked-off tasks of the feature being implemented, so progress is visible while it runs. */
  tasks?: { done: number; total: number; remaining: number }
  /** The run's artifact hand-offs (owner, role, state, gate) for the run surface (FR-011). */
  artifactHandoffs?: Array<{
    handoffId: string
    artifactPath: string
    artifactLabel: string | null
    stage: string
    state: string
    gateId: string | null
    owner: { userId: string; name: string | null; role: string | null; fallback: boolean } | null
    decision: unknown
  }>
  /** Count of artifacts on the project with no resolved owner. */
  artifactsNeedingOwner?: number
  createdAt: string
  updatedAt: string
}

interface HistoryProjectSummary {
  namespace: string
  label: string
  path: string
  lastUpdated: string
}

interface HistoryRunSummary {
  runId: string
  projectNamespace: string
  projectLabel: string
  projectPath: string
  feature?: string
  stages: StageName[]
  status: RunSnapshot['status']
  stage?: StageName
  pauseKind?: PauseKind
  createdAt: string
  updatedAt: string
}

interface HistoryResponse {
  projects: HistoryProjectSummary[]
  runs: HistoryRunSummary[]
}

interface BoardArtifactLink {
  label: string
  stepLabel: string
  href: string
  relativePath: string
  contentHash?: string
}

interface ArtifactSnapshotEntry {
  relativePath: string
  label: string
  stepLabel: string
  contentHash: string
}

interface ArtifactDiffEntry {
  id: string
  relativePath: string
  label: string
  stepLabel: string
  change: 'added' | 'updated' | 'removed'
  previousHash?: string
  currentHash?: string
  createdAt: string
}

interface PersistedArtifactState {
  files: Record<string, ArtifactSnapshotEntry>
  diffs: ArtifactDiffEntry[]
  updatedAt: string
}

/** The report each stage leaves; the approval page shows it in full. */
const STAGE_REPORTS: Partial<Record<string, string>> = {
  specify: 'spec.md', clarify: 'spec.md', plan: 'plan.md', tasks: 'tasks.md', testplan: 'test-plan.md',
  parallelize: 'parallel-workstreams.md', review: 'code-review.md', verify: 'verification-report.md',
  implement: 'verification-report.md', deliver: 'delivery-report.md',
}

const APPROVE_EFFECT: Partial<Record<string, string>> = {
  deliver: 'Approving re-checks the pull requests and the deployment. For a project linked to a deployment target it releases there. Delivery finishes once it reports MERGED.',
  verify: 'Approving accepts this QA result and moves the feature on to delivery.',
  review: 'Approving accepts the code review and moves on to QA.',
  implement: 'Approving accepts the implementation and moves on.',
}

/**
 * What an owner needs to decide from an approval link: the feature, where its
 * review, QA, tasks and delivery stand, and the report the stage produced.
 */
async function approvalContext(projectId: string, slug: string, stage: string) {
  const meta = await readProjectMeta(slug)
  if (!meta) return undefined
  const artifacts = await collectProjectArtifacts(slug, meta.path)
  const deployment = await getProjectDeployment(projectId).catch(() => undefined)
  const latest = await getLatestFeatureDir(meta.path)
  const reportFile = STAGE_REPORTS[stage]
  const reportText = latest && reportFile ? (await readTextIfExists(join(meta.path, latest.relativePath, reportFile))).trim() : ''
  return {
    feature: artifacts.currentFeature ?? null,
    codeReview: artifacts.codeReviewStatus ?? null,
    verification: artifacts.verificationStatus,
    verificationSummary: artifacts.verificationSummary ? describeSummary(artifacts.verificationSummary) : null,
    accepted: artifacts.accepted ? { by: artifacts.accepted.acceptedBy, at: artifacts.accepted.acceptedAt } : null,
    tasks: artifacts.implementationTasks ?? null,
    delivery: artifacts.deliveryStatus ?? null,
    deployment: deployment?.target ? { target: `${deployment.target.serviceName} @ ${deployment.target.environmentName}`, state: deployment.status?.state ?? 'unknown' } : null,
    report: reportText ? { file: reportFile!, text: reportText.length > 20000 ? `${reportText.slice(0, 20000)}\n\n…` : reportText } : null,
    onApprove: APPROVE_EFFECT[stage] ?? 'Approving lets the run continue to its next step.',
  }
}

interface ProjectArtifacts {
  initialized: boolean
  specified: boolean
  planned: boolean
  tasked: boolean
  verifiedPass: boolean
  verificationStatus: 'pass' | 'partial' | 'fail' | 'missing'
  /** Set when a person accepted the feature despite a verification that did not pass. */
  accepted?: Acceptance
  /** Criteria met and critical issues open, as the verification report states them. */
  verificationSummary?: VerificationSummary
  codeReviewStatus?: 'approved' | 'changes_requested'
  /** Changes were requested and tasks.md has been updated since: the review needs running again. */
  codeReviewStale?: boolean
  /** The feature the project is on (the highest-numbered directory under specs/). */
  currentFeature?: { id: string; title: string; scope?: string }
  /** Checkboxes in tasks.md outside the Delivery group: the work implement is responsible for. */
  implementationTasks?: { done: number; total: number }
  /** Every ticked task, as the database records it; files are read only when this is unset. */
  tasksDone?: number
  /** From delivery-report.md; MERGED is what finishes a feature. */
  deliveryStatus?: 'merged' | 'partial' | 'blocked'
  /** True when the project has an active Railway deployment target. */
  deploymentLinked?: boolean
  /** The latest deployment outcome, used to gate `done` for linked projects. */
  deploymentStatus?: 'success' | 'failed' | 'unconfirmed' | 'in_progress' | 'unknown' | 'no_target'
  scope: {
    requirements: number
    tasks: number
    contracts: number
    workstreams: number
  }
  links: BoardArtifactLink[]
  diffs: ArtifactDiffEntry[]
}

interface GateReadinessRecord {
  stage: StageName
  tab: 'specs' | 'tracker' | 'testplan' | 'implementation' | 'qa' | 'assistant'
  color: 'green' | 'yellow' | 'red'
  reason: string
}

interface RecommendedActionRecord {
  /** A pipeline stage to run, 'accept' to record that a person accepts the feature as it stands, or 'setup' to set the project up again. */
  step: StageName | 'accept' | 'setup'
  label: string
  /** Deliver opens the Releasing tab; review and verify open QA. */
  tab: GateReadinessRecord['tab'] | 'releasing'
  reason: string
  /** Checks only a person can run, offered as the acceptance note (accept only). */
  checklist?: string[]
}

interface BoardCard {
  projectId?: string
  projectNamespace: string
  projectLabel: string
  projectPath: string
  status: BoardStatus
  verificationStatus: 'pass' | 'partial' | 'fail' | 'missing'
  /** Set when a person accepted the feature although verification did not pass. */
  accepted?: Acceptance
  currentAgent: string
  estimate: string
  gateReadiness: GateReadinessRecord[]
  /** Tokens and cost across every run of the project. */
  usage?: UsageSummary
  /** Open pull requests of the feature being implemented or released, to link to on GitHub. */
  pullRequests?: OpenPullRequestLink[]
  automationState?: AutomationStateRecord
  recommendedAction?: RecommendedActionRecord
  /** Setup is running; the first step comes after it. */
  settingUp?: boolean
  updatedAt: string
  feature?: string
  /** The current intent's scope (bugfix, feature, mvp, …). */
  featureScope?: string
  latestRun?: HistoryRunSummary
  artifactLinks: BoardArtifactLink[]
  artifactDiffs: ArtifactDiffEntry[]
  statusOverride?: BoardStatus
}

interface BoardColumn {
  id: BoardStatus
  title: string
  cards: BoardCard[]
}

interface BoardResponse {
  columns: BoardColumn[]
  /** Archived projects the caller could reveal with ?archived=1. */
  archivedCount?: number
}

interface QAArtifactPreview {
  label: string
  path: string
  exists: boolean
  content?: string
}

interface TaskTrackerMetadata {
  checked: boolean
  status: 'todo' | 'in_progress' | 'done' | 'blocked'
  note?: string
  lastRunReport?: string
  updatedAt: string
}

interface TaskTrackerParsedItem {
  id: string
  parallel: boolean
  story?: string
  description: string
  raw: string
  group: string
}

interface TaskTrackerItemRecord extends TaskTrackerMetadata, TaskTrackerParsedItem {}

interface QAOverview {
  featureDir?: string
  verificationPassed: boolean
  verificationStatus: 'pass' | 'partial' | 'fail' | 'missing'
  artifacts: QAArtifactPreview[]
  /** Delivery status and delivery report: the Releasing tab. */
  releaseArtifacts: QAArtifactPreview[]
  codeReviewStatus?: 'approved' | 'changes_requested'
  deliveryStatus?: 'merged' | 'partial' | 'blocked'
  subagents: ParallelSubAgentResult[]
  currentJob: SubagentJobSnapshot
  jobHistory: SubagentJobSnapshot[]
}

interface PersistedProjectMeta {
  namespace: string
  label: string
  path: string
  lastUpdated: string
}

interface ProjectMemoryRecord {
  manualText: string
  autoSummary: string
  text: string
  updatedAt: string
}

interface ProjectBootstrapRequest {
  projectPath: string
  projectName?: string
  description?: string
}

interface ProjectBootstrapResponse {
  projectNamespace: string
  projectLabel: string
  projectPath: string
  created: boolean
  initializedGit: boolean
}

interface ProjectStatusUpdateRequest {
  status: BoardStatus
}

interface BoardStatusOverrideRecord {
  status: BoardStatus
  updatedAt: string
}

interface AutomationStateRecord {
  state: 'idle' | 'running' | 'needs_approval' | 'needs_clarification' | 'error' | 'blocked' | 'completed'
  message: string
  currentStage?: StageName
  assistantPrompt?: string
  actionLabel?: string
  updatedAt: string
}

interface SubagentWorkstreamStatus {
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

interface SubagentJobSnapshot {
  projectNamespace: string
  status: 'idle' | 'running' | 'completed' | 'error'
  featureDir?: string
  workstreams: SubagentWorkstreamStatus[]
  startedAt?: string
  completedAt?: string
  updatedAt: string
  error?: string
}

interface SubAgentJobRecord {
  snapshot: SubagentJobSnapshot
  listeners: Set<(snapshot: SubagentJobSnapshot) => void>
  activeSessions: Map<string, import('@earendil-works/pi-coding-agent').AgentSession>
}

interface CreateRunRequest {
  projectId?: string
  targetRepoId?: string
  pipeline?: string
  feature?: string
  constitution?: string
  planContext?: string
  checklistDomain?: string
  model?: string
  thinking?: string
  persistSession?: boolean
  dryRun?: boolean
  verbose?: boolean
  /** Start a new feature even though the last one is unfinished (otherwise that one is continued). */
  allowNewFeature?: boolean
}

interface AnswerRunRequest {
  answer?: string
}
