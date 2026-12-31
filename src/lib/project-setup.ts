import { getDb } from './db'

/**
 * How a project's setup (onboarding) last ended. The progress itself lives in
 * the memory of the process that runs it, which a sleeping worker loses; this
 * is what the board needs to offer a setup that failed again.
 */
export interface ProjectSetup {
  /** `interrupted`: the process that ran it stopped first. */
  status: 'running' | 'ready' | 'error' | 'interrupted'
  /** Labels of the steps that failed. */
  failed?: string[]
  error?: string
  at: string
}

/** A setup still "running" after this long was cut off by something nobody noticed. */
export const SETUP_MAX_MS = 60 * 60_000

const ERROR_LENGTH = 300

export async function recordProjectSetup(projectId: string, setup: Omit<ProjectSetup, 'at'>): Promise<void> {
  const row: ProjectSetup = { ...setup, ...(setup.error ? { error: setup.error.slice(0, ERROR_LENGTH) } : {}), at: new Date().toISOString() }
  await getDb()`UPDATE projects SET setup_json = ${getDb().json(row as never)} WHERE project_id = ${projectId}`
}

/**
 * A process that starts runs no setup yet, so one still recorded as running was
 * cut off with the process before it. A project's worker looks after its own.
 */
export async function markInterruptedSetups(projectId?: string): Promise<number> {
  const sql = getDb()
  const rows = await sql`
    UPDATE projects SET setup_json = setup_json || '{"status":"interrupted"}'::jsonb
     WHERE setup_json->>'status' = 'running' ${projectId ? sql`AND project_id = ${projectId}` : sql``}
    RETURNING project_id
  `
  return rows.length
}

/**
 * Keep the project's worker from being put to sleep while its setup runs. A
 * platform stops a service without outbound traffic (Railway, after 10 minutes)
 * or without a recent sign of life (lib/worker-sleep.ts), and a long build
 * gives neither. Returns how to stop.
 */
export function stayAwake(projectId: string, everyMs = 60_000): () => void {
  const beat = () => getDb()`UPDATE project_workers SET last_seen_at = now() WHERE project_id = ${projectId}`.then(() => undefined, () => undefined)
  void beat()
  const timer = setInterval(() => void beat(), everyMs)
  return () => clearInterval(timer)
}

export async function loadProjectSetups(projectIds: string[]): Promise<Map<string, ProjectSetup>> {
  if (projectIds.length === 0) return new Map()
  const rows = await getDb()<Array<{ projectId: string; setup: ProjectSetup }>>`
    SELECT project_id AS "projectId", setup_json AS setup FROM projects
     WHERE project_id = ANY(${projectIds}::uuid[]) AND setup_json IS NOT NULL
  `
  return new Map(rows.map((r) => [r.projectId, r.setup]))
}

export type SetupState = 'none' | 'running' | 'failed'

/** Whether setup still stands before the first spec. `none`: it is done, or was never recorded. */
export function setupState(setup: ProjectSetup | undefined, now = Date.now()): SetupState {
  if (!setup || setup.status === 'ready') return 'none'
  if (setup.status !== 'running') return 'failed'
  return now - Date.parse(setup.at) > SETUP_MAX_MS ? 'failed' : 'running'
}

/** Why a failed setup should run again, in words for the project's card. */
export function setupFailure(setup: ProjectSetup): string {
  if (setup.status !== 'error') return 'Setup was interrupted before it finished. Run it again before writing the first spec.'
  const steps = setup.failed?.length ? ` at: ${setup.failed.join(', ')}` : ''
  const why = setup.error ? ` ${setup.error.replace(/[.\s]+$/, '')}.` : ''
  return `Setup failed${steps}.${why} Fix the cause, then run setup again before writing the first spec.`
}
