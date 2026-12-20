import crypto from 'node:crypto';
import { isBillboardCycleDue, runBillboardCycle } from '../billboardAutopilot.ts';
import {
  pollTelegramBotCommands,
  runBotHunterCycle,
  runCombinedProspectSearch,
} from '../botLeadHunter.ts';
import { getCorrelationId, logError, logInfo, runWithCorrelation } from '../logger.ts';
import { isDailyReminderDue, sendDailyReminderDigest } from '../proposalsAndReminders.ts';
import { stateStore } from '../stateStore.ts';

export type WorkerJobType =
  | 'telegram.poll'
  | 'hunter.scan'
  | 'prospects.search'
  | 'billboard.publish'
  | 'reminders.daily';

export interface WorkerJobRecord {
  id: string;
  type: WorkerJobType;
  payload: Record<string, unknown>;
  correlationId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'skipped';
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  result?: unknown;
  error?: string;
}

const QUEUE_NAME = 'worker_jobs';
const jobHistory = new Map<string, WorkerJobRecord>();
const MAX_HISTORY = 100;

function recordJobHistory(job: WorkerJobRecord): void {
  jobHistory.set(job.id, job);
  if (jobHistory.size > MAX_HISTORY) {
    const oldestKey = jobHistory.keys().next().value;
    if (oldestKey) jobHistory.delete(oldestKey);
  }
}

export async function enqueueJob(
  type: WorkerJobType,
  payload: Record<string, unknown> = {},
  correlationId?: string
): Promise<WorkerJobRecord> {
  const job: WorkerJobRecord = {
    id: `job_${crypto.randomUUID().slice(0, 10)}`,
    type,
    payload,
    correlationId: correlationId || getCorrelationId(),
    status: 'queued',
    createdAt: new Date().toISOString(),
  };
  recordJobHistory(job);
  await stateStore.enqueueQueueItem(QUEUE_NAME, JSON.stringify(job));
  logInfo('worker.queue', `Додано задачу в чергу: ${type}`, { jobId: job.id });
  return job;
}

export async function getJobsSnapshot(): Promise<{
  queuedDepth: number;
  queuedPreview: WorkerJobRecord[];
  recentHistory: WorkerJobRecord[];
}> {
  const rawQueued = await stateStore.listQueueItems(QUEUE_NAME, 30);
  const queuedPreview: WorkerJobRecord[] = [];
  for (const raw of rawQueued) {
    try {
      queuedPreview.push(JSON.parse(raw) as WorkerJobRecord);
    } catch {
      // ignore malformed entry
    }
  }
  const recentHistory = Array.from(jobHistory.values())
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 30);

  return {
    queuedDepth: queuedPreview.length,
    queuedPreview,
    recentHistory,
  };
}

export type CustomJobHandler = (job: WorkerJobRecord) => Promise<unknown>;

async function executeJob(
  job: WorkerJobRecord,
  customHandler?: CustomJobHandler
): Promise<WorkerJobRecord> {
  return runWithCorrelation(
    {
      correlationId: job.correlationId || crypto.randomUUID(),
      method: 'WORKER',
      path: `/worker/${job.type}`,
    },
    async () => {
      const startedJob: WorkerJobRecord = {
        ...job,
        status: 'running',
        startedAt: new Date().toISOString(),
      };
      recordJobHistory(startedJob);

      const lockKey =
        job.type === 'telegram.poll'
          ? 'telegram:poll'
          : job.type === 'hunter.scan'
            ? 'bot-hunter:cycle'
            : job.type === 'billboard.publish'
              ? 'billboard:cycle'
              : job.type === 'reminders.daily'
                ? 'reminders:daily'
                : `prospects:${job.id}`;

      const lockToken = await stateStore.acquireLock(lockKey, 90_000);
      if (!lockToken) {
        const skippedJob: WorkerJobRecord = {
          ...startedJob,
          status: 'skipped',
          finishedAt: new Date().toISOString(),
          error: 'Інший воркер вже виконує це завдання.',
        };
        recordJobHistory(skippedJob);
        return skippedJob;
      }

      try {
        let result: unknown;
        if (customHandler) {
          result = await customHandler(startedJob);
        } else if (job.type === 'telegram.poll') {
          await pollTelegramBotCommands();
          result = { polled: true };
        } else if (job.type === 'hunter.scan') {
          const trigger = (job.payload.trigger as 'manual' | 'schedule' | 'telegram') || 'manual';
          const query = typeof job.payload.query === 'string' ? job.payload.query : undefined;
          const region = typeof job.payload.region === 'string' ? job.payload.region : undefined;
          result = await runBotHunterCycle(trigger, query, region);
        } else if (job.type === 'prospects.search') {
          const keywords = String(job.payload.keywords || job.payload.query || '');
          const niche = typeof job.payload.niche === 'string' ? job.payload.niche : '';
          const region = String(job.payload.region || 'Україна');
          result = await runCombinedProspectSearch({ niche, keywords, region });
        } else if (job.type === 'billboard.publish') {
          const trigger = (job.payload.trigger as 'auto' | 'manual') || 'manual';
          if (trigger === 'auto' && !isBillboardCycleDue()) {
            result = { skipped: true, reason: 'not_due' };
          } else {
            result = await runBillboardCycle(trigger);
          }
        } else if (job.type === 'reminders.daily') {
          if (!isDailyReminderDue()) {
            result = { skipped: true, reason: 'not_due' };
          } else {
            result = await sendDailyReminderDigest('schedule');
          }
        }

        const completed: WorkerJobRecord = {
          ...startedJob,
          status: 'completed',
          finishedAt: new Date().toISOString(),
          result,
        };
        recordJobHistory(completed);
        logInfo('worker.queue', `Задачу виконано: ${job.type}`, { jobId: job.id });
        return completed;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const failed: WorkerJobRecord = {
          ...startedJob,
          status: 'failed',
          finishedAt: new Date().toISOString(),
          error: msg,
        };
        recordJobHistory(failed);
        logError('worker.queue', err, { jobId: job.id, type: job.type });
        return failed;
      } finally {
        await stateStore.releaseLock(lockKey, lockToken);
      }
    }
  );
}

export async function processNextJob(customHandler?: CustomJobHandler): Promise<WorkerJobRecord | null> {
  const raw = await stateStore.dequeueQueueItem(QUEUE_NAME);
  if (!raw) return null;
  let parsed: WorkerJobRecord;
  try {
    parsed = JSON.parse(raw) as WorkerJobRecord;
  } catch {
    return null;
  }
  return executeJob(parsed, customHandler);
}

let workerLoopTimer: ReturnType<typeof setInterval> | null = null;
let workerLoopBusy = false;

export function startWorkerLoop(intervalMs = 2000): void {
  if (workerLoopTimer) return;
  workerLoopTimer = setInterval(() => {
    if (workerLoopBusy) return;
    workerLoopBusy = true;
    void (async () => {
      try {
        while (true) {
          const processed = await processNextJob();
          if (!processed) break;
        }
      } finally {
        workerLoopBusy = false;
      }
    })();
  }, intervalMs);
}

export function stopWorkerLoop(): void {
  if (workerLoopTimer) {
    clearInterval(workerLoopTimer);
    workerLoopTimer = null;
  }
}
