import { NEW_DATE_HORIZON_MS, SCRUB_WINDOW_MS, SHIFT_THRESHOLD_MS } from "./config";
import { hasFirmTime, isFinished, type Launch, Status } from "./model";

/**
 * Free alerts are sent to everyone. Plus-only changes are recorded now so the Plus rules can be
 * checked against real data, but nothing sends them yet.
 */
export type ChangeType =
  | "scrub" // free
  | "new_date" // free
  | "hold" // Plus only
  | "small_shift"; // Plus only

export const FREE_CHANGES: ReadonlySet<ChangeType> = new Set(["scrub", "new_date"]);

export interface Change {
  type: ChangeType;
  launch: Launch;
  /** The launch time before the change. Equal to launch.net for a hold. */
  oldNet: string;
}

/**
 * Compares what Launch Library says now with what was last seen and returns the changes worth
 * telling people about. A launch seen for the first time produces nothing.
 */
export function detectChanges(previous: Map<string, Launch>, current: Launch[], now: number): Change[] {
  const changes: Change[] = [];
  for (const launch of current) {
    const before = previous.get(launch.id);
    if (!before || isFinished(launch)) continue;

    if (launch.status === Status.HOLD && before.status !== Status.HOLD) {
      changes.push({ type: "hold", launch, oldNet: before.net });
    }

    const oldNet = Date.parse(before.net);
    const newNet = Date.parse(launch.net);
    const shift = newNet - oldNet;
    if (shift === 0) continue;

    if (Math.abs(shift) < SHIFT_THRESHOLD_MS) {
      changes.push({ type: "small_shift", launch, oldNet: before.net });
      continue;
    }

    // Launch Library has no "scrubbed" status. A scrub shows up as the time moving later while
    // the launch was on hold or close to its old time.
    const wasClose = oldNet - now <= SCRUB_WINDOW_MS;
    if (shift > 0 && (before.status === Status.HOLD || wasClose)) {
      changes.push({ type: "scrub", launch, oldNet: before.net });
      continue;
    }

    // Far-off launches reshuffle by months at a time; only firm, near dates are news.
    const withinHorizon = oldNet - now <= NEW_DATE_HORIZON_MS || newNet - now <= NEW_DATE_HORIZON_MS;
    if (hasFirmTime(launch) && withinHorizon && newNet > now) {
      changes.push({ type: "new_date", launch, oldNet: before.net });
    }
  }
  return changes;
}
