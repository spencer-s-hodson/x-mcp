import { config } from "./config.js";
import { createPost } from "./x/client.js";
import {
  claimDueScheduled,
  markScheduledFailed,
  markScheduledMissed,
  markScheduledPosted,
  resetScheduledToScheduled,
} from "./store.js";

let interval: ReturnType<typeof setInterval> | null = null;
let ticking = false;

export async function runSchedulerTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const now = new Date();
    const nowUtc = now.toISOString();
    const missedBefore = new Date(now.getTime() - config.scheduledMissedAfterMs).toISOString();
    const stalePostingBefore = new Date(now.getTime() - 10 * 60_000).toISOString();

    markScheduledMissed(missedBefore, nowUtc);

    for (let i = 0; i < 5; i++) {
      const row = claimDueScheduled(nowUtc, stalePostingBefore);
      if (!row) break;

      try {
        const { id, url } = await createPost(row.text);
        markScheduledPosted(row.id, id);
        console.log(`Scheduled post ${row.id} published: ${url}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Scheduled post ${row.id} failed:`, message);
        markScheduledFailed(row.id, message);
      }
    }
  } finally {
    ticking = false;
  }
}

export function startScheduler(): void {
  if (interval) return;
  void runSchedulerTick();
  interval = setInterval(() => {
    void runSchedulerTick();
  }, config.schedulerPollMs);
  interval.unref?.();
}

export function stopScheduler(): void {
  if (interval) {
    clearInterval(interval);
    interval = null;
  }
}

/** Recover a row stuck in posting (manual / tests). */
export function releasePosting(id: number): void {
  resetScheduledToScheduled(id);
}