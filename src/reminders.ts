import { REMINDER_LEAD_MS, REMINDER_WINDOW_MS } from "./config";
import { isFinished, type Launch, Precision, Status } from "./model";

/**
 * Launches whose T-1h reminder is due now, from the stored launches alone (no API call). A launch
 * qualifies when it is Go, its time is known to the minute, and it is 60 to 55 minutes away. The
 * window covers a cron run or two being late; past it the reminder is skipped rather than sent late.
 */
export function dueReminders(launches: Iterable<Launch>, now: number): Launch[] {
  const due: Launch[] = [];
  for (const launch of launches) {
    if (isFinished(launch) || launch.status !== Status.GO) continue;
    if (launch.netPrecision === null || launch.netPrecision > Precision.MINUTE) continue;
    const untilLaunch = Date.parse(launch.net) - now;
    if (untilLaunch <= REMINDER_LEAD_MS && untilLaunch > REMINDER_LEAD_MS - REMINDER_WINDOW_MS) due.push(launch);
  }
  return due;
}
