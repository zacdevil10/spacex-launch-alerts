import { IMMINENT_WITHIN_MS, POLL_INTERVALS, SCHEDULE_SLACK_MS, SOON_WITHIN_MS } from "./config";
import { hasFirmTime, isFinished, type Launch, Status } from "./model";

export interface LastPoll {
  at: number;
  httpStatus: number;
  retryAfterSeconds: number | null;
}

/**
 * How long to wait between Launch Library calls, given the launches last seen. Polls more often
 * as a launch gets close, so free-tier calls go where changes are likely.
 */
export function pollInterval(launches: Launch[], now: number): number {
  let interval: number = POLL_INTERVALS.idleMs;
  for (const launch of launches) {
    if (isFinished(launch)) continue;
    if (launch.status === Status.HOLD) return POLL_INTERVALS.imminentMs;
    if (!hasFirmTime(launch)) continue;
    const untilLaunch = Date.parse(launch.net) - now;
    // A launch past its time that hasn't lifted off yet is the most likely to change.
    if (untilLaunch <= IMMINENT_WITHIN_MS && untilLaunch > -IMMINENT_WITHIN_MS) return POLL_INTERVALS.imminentMs;
    if (untilLaunch > 0 && untilLaunch <= SOON_WITHIN_MS) interval = Math.min(interval, POLL_INTERVALS.soonMs);
  }
  return interval;
}

/** Whether this cron run should call Launch Library. */
export function shouldPoll(lastPoll: LastPoll | null, launches: Launch[], now: number): boolean {
  if (!lastPoll) return true;
  let wait = pollInterval(launches, now);
  // After a 429, respect Retry-After even if it is longer than the schedule.
  if (lastPoll.httpStatus === 429 && lastPoll.retryAfterSeconds !== null) {
    wait = Math.max(wait, lastPoll.retryAfterSeconds * 1000);
  }
  return now - lastPoll.at >= wait - SCHEDULE_SLACK_MS;
}
