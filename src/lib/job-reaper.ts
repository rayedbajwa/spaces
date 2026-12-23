/**
 * Jobs abandoned by a worker that died.
 *
 * A job is claimed before it starts and only finished by the worker holding
 * it, so a worker killed mid-flight — a deploy, an out-of-memory kill, a
 * container restart — leaves its job "claimed" or "running" for ever. That
 * single row blocks the whole project: the interface refuses to start anything
 * else while work is in flight, and nothing ever finishes it.
 *
 * Workers sweep for these, but a project whose worker never spawned has nobody
 * to sweep for it, so the web server runs the same sweep on a timer. Each
 * abandoned job is closed and its run handed back to the queue, which restarts
 * it from the stage it had reached.
 */

import { getDb } from './db'
import { enqueueJob, failJob } from './dispatcher'
import { log } from './logger'
import { appendEvent, getRun, requeueRunFromStage } from './run-store'
import type { StageName } from './aidlc'

const reaperLog = log.child({ mod: 'job-reaper' })

export interface ReapOptions {
  /** Limit the sweep to one project (a per-project worker sweeps only its own). */
  projectId?: string
  /** The caller's own worker id, so it never reaps the job it is running. */
  selfWorkerId?: string
}

/**
 * The answer a job carried, when its worker died before applying it: the run is
 * still at the stage the answer was for and no stage has started since. Dropping
 * it would resume the run past the gate as if nobody had asked for changes;
 * repeating an applied one would answer a later gate with it.
 */
async function unappliedAnswer(jobId: string, stage: string | null): Promise<{ answer?: unknown }> {
  if (!stage) return {}
  const [job] = await getDb()<Array<{ answer: unknown }>>`
    SELECT j.payload_json->'answer' AS answer
      FROM project_jobs j
     WHERE j.job_id = ${jobId}
       AND j.payload_json->>'fromStage' = ${stage}
       AND NOT EXISTS (
         SELECT 1 FROM pipeline_events e
          WHERE e.run_id = j.run_id AND e.kind = 'stage_start' AND e.created_at >= COALESCE(j.started_at, j.created_at)
       )
  `
  return job?.answer ? { answer: job.answer } : {}
}

/** Close jobs whose worker stopped heartbeating and re-queue their runs. Returns how many were closed. */
export async function reapAbandonedJobs(options: ReapOptions = {}): Promise<number> {
  const sql = getDb()
  const projectId = options.projectId ?? null
  const abandoned = await sql<Array<{ jobId: string; runId: string | null; projectId: string; claimedBy: string | null }>>`
    SELECT j.job_id AS "jobId", j.run_id AS "runId", j.project_id AS "projectId", j.claimed_by AS "claimedBy"
      FROM project_jobs j
      LEFT JOIN workers w ON w.worker_id = j.claimed_by
     WHERE j.status IN ('claimed','running')
       -- started_at is set only once the job actually runs, so a worker that died
       -- between claiming and starting would otherwise block its project for ever.
       AND COALESCE(j.started_at, j.updated_at, j.created_at) < now() - interval '2 minutes'
       AND (${projectId}::uuid IS NULL OR j.project_id = ${projectId}::uuid)
       AND (w.worker_id IS NULL OR w.last_heartbeat_at < now() - interval '90 seconds')
  `

  let closed = 0
  for (const job of abandoned) {
    if (options.selfWorkerId && job.claimedBy === options.selfWorkerId) continue
    // The web server and the workers sweep at the same time: only the one that
    // closes the job hands its run off. A run the worker never started is still
    // 'queued': its job goes back as it was, with the answer it may carry.
    const reason = `Worker ${job.claimedBy ?? '(unknown)'} stopped heartbeating; job closed and run handed off.`
    const run = job.runId ? await getRun(job.runId) : undefined
    const won = await sql.begin(async (tx) => {
      if (!(await failJob(job.jobId, reason, tx))) return false
      if (run?.status === 'queued') {
        await tx`
          INSERT INTO project_jobs (job_id, project_id, kind, payload_json, priority, status, trigger_source, run_id)
          SELECT gen_random_uuid(), j.project_id, j.kind, j.payload_json, j.priority, 'queued', 'reaper', j.run_id
            FROM project_jobs j JOIN pipeline_runs r ON r.run_id = j.run_id AND r.status = 'queued'
           WHERE j.job_id = ${job.jobId}
             AND NOT EXISTS (SELECT 1 FROM project_jobs o WHERE o.run_id = j.run_id AND o.status IN ('queued','claimed','running'))
        `
      }
      return true
    })
    if (!won) continue
    closed += 1
    if (!job.runId || run?.status !== 'running') continue
    const stage = (run.currentStage as StageName | null) ?? null
    const answer = await unappliedAnswer(job.jobId, stage)
    const note = `Worker ${job.claimedBy ?? '(unknown)'} died during stage ${stage ?? 'start'}; re-queued from that stage.`
    await requeueRunFromStage(job.runId, stage, note)
    await appendEvent({ runId: job.runId, kind: 'requeued', payload: { fromStage: stage, reason: note, deadWorker: job.claimedBy } })
    await enqueueJob({ projectId: job.projectId, kind: 'pipeline_run', triggerSource: 'api', payload: { runId: job.runId, fromStage: stage ?? undefined, ...answer }, runId: job.runId })
    reaperLog.info('handed off a run from a dead worker', { runId: job.runId, deadWorker: job.claimedBy, stage })
  }
  if (closed > 0) reaperLog.info('closed abandoned jobs', { count: closed, projectId })
  return closed
}

/**
 * Runs left 'running' with nothing driving them: no live job, and no live
 * worker owning them. A run is only 'running' while a job executes it, so this
 * is a run whose job was closed without the run being handed back (a restart
 * mid-answer did this to DEFA-1 on 2026-10-13). Nothing else ever looks at such
 * a run, and it blocks its project's lane, so it is re-queued from its stage.
 */
export async function reapStrandedRuns(options: ReapOptions = {}): Promise<number> {
  const sql = getDb()
  const projectId = options.projectId ?? null
  const stranded = await sql<Array<{ runId: string; projectId: string; stage: string | null; lastJobId: string | null }>>`
    SELECT r.run_id AS "runId", r.project_id AS "projectId", r.current_stage AS stage,
           (SELECT j.job_id FROM project_jobs j WHERE j.run_id = r.run_id ORDER BY j.created_at DESC LIMIT 1) AS "lastJobId"
      FROM pipeline_runs r
      LEFT JOIN workers w ON w.worker_id = r.owning_worker_id
     WHERE r.status = 'running'
       AND r.project_id IS NOT NULL
       AND (${projectId}::uuid IS NULL OR r.project_id = ${projectId}::uuid)
       AND (r.owning_worker_id IS NULL OR w.worker_id IS NULL OR w.last_heartbeat_at < now() - interval '90 seconds')
       AND NOT EXISTS (
         SELECT 1 FROM project_jobs j WHERE j.run_id = r.run_id AND j.status IN ('queued','claimed','running')
       )
       -- Give a job that just finished time to move its run on (paused, completed).
       AND COALESCE((SELECT max(COALESCE(j.ended_at, j.updated_at)) FROM project_jobs j WHERE j.run_id = r.run_id), r.created_at) < now() - interval '2 minutes'
  `

  for (const run of stranded) {
    const stage = (run.stage as StageName | null) ?? null
    const answer = run.lastJobId ? await unappliedAnswer(run.lastJobId, stage) : {}
    const note = `Run was left running with no worker during stage ${stage ?? 'start'}; re-queued from that stage.`
    await requeueRunFromStage(run.runId, stage, note)
    await appendEvent({ runId: run.runId, kind: 'requeued', payload: { fromStage: stage, reason: note, stranded: true } })
    await enqueueJob({ projectId: run.projectId, kind: 'pipeline_run', triggerSource: 'reaper', payload: { runId: run.runId, fromStage: stage ?? undefined, ...answer }, runId: run.runId })
    reaperLog.info('re-queued a run left running with no worker', { runId: run.runId, stage })
  }
  return stranded.length
}
