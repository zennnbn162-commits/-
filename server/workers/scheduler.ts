import { isBillboardCycleDue } from '../billboardAutopilot.ts';
import { isBotHunterCycleDue, isTelegramPollDue } from '../botLeadHunter.ts';
import { logWarn } from '../logger.ts';
import { isDailyReminderDue } from '../proposalsAndReminders.ts';
import { stateStore } from '../stateStore.ts';
import { enqueueJob, startWorkerLoop, stopWorkerLoop } from './jobQueue.ts';

let billboardTickTimer: ReturnType<typeof setInterval> | null = null;
let hunterTickTimer: ReturnType<typeof setInterval> | null = null;
let telegramPollTickTimer: ReturnType<typeof setInterval> | null = null;
let remindersTickTimer: ReturnType<typeof setInterval> | null = null;

async function scheduleIfLeader(
  leaderLockName: string,
  ttlMs: number,
  fn: () => Promise<void>
): Promise<void> {
  const token = await stateStore.acquireLock(leaderLockName, ttlMs);
  if (!token) return;
  try {
    await fn();
  } catch (err) {
    logWarn(
      'worker.scheduler',
      `Помилка планувальника ${leaderLockName}: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    await stateStore.releaseLock(leaderLockName, token);
  }
}

export function startBackgroundWorkers(): void {
  startWorkerLoop(2000);

  if (!billboardTickTimer) {
    billboardTickTimer = setInterval(() => {
      if (!isBillboardCycleDue()) return;
      void scheduleIfLeader('scheduler:billboard:enqueue', 55_000, async () => {
        await enqueueJob('billboard.publish', { trigger: 'auto' }, 'scheduler-billboard');
      });
    }, 60_000);
  }

  if (!hunterTickTimer) {
    hunterTickTimer = setInterval(() => {
      if (!isBotHunterCycleDue()) return;
      void scheduleIfLeader('scheduler:hunter:enqueue', 55_000, async () => {
        await enqueueJob('hunter.scan', { trigger: 'schedule' }, 'scheduler-hunter');
      });
    }, 60_000);
  }

  if (!telegramPollTickTimer) {
    telegramPollTickTimer = setInterval(() => {
      if (!isTelegramPollDue()) return;
      void scheduleIfLeader('scheduler:telegram:enqueue', 12_000, async () => {
        await enqueueJob('telegram.poll', {}, 'scheduler-telegram');
      });
    }, 15_000);
  }

  if (!remindersTickTimer) {
    remindersTickTimer = setInterval(() => {
      if (!isDailyReminderDue()) return;
      void scheduleIfLeader('scheduler:reminders:enqueue', 55_000, async () => {
        await enqueueJob('reminders.daily', { trigger: 'schedule' }, 'scheduler-reminders');
      });
    }, 60_000);
  }
}

export function stopBackgroundWorkers(): void {
  if (billboardTickTimer) {
    clearInterval(billboardTickTimer);
    billboardTickTimer = null;
  }
  if (hunterTickTimer) {
    clearInterval(hunterTickTimer);
    hunterTickTimer = null;
  }
  if (telegramPollTickTimer) {
    clearInterval(telegramPollTickTimer);
    telegramPollTickTimer = null;
  }
  if (remindersTickTimer) {
    clearInterval(remindersTickTimer);
    remindersTickTimer = null;
  }
  stopWorkerLoop();
}
