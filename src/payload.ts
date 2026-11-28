import type { Change } from "./diff";
import type { Launch } from "./model";

/** Bumped whenever a field is added, removed or changes meaning. The app drops unknown versions. */
export const PAYLOAD_VERSION = 1;

export type AlertType = "reminder" | "scrub" | "new_date";

/**
 * The FCM data message the app receives. FCM data values must be strings.
 * Documented in PAYLOAD.md, with an example of each type in samples/.
 */
export interface AlertPayload {
  v: string;
  type: AlertType;
  launch_id: string;
  name: string;
  /** The launch time, ISO 8601 UTC. */
  net: string;
  /** The launch time before the change, ISO 8601 UTC. Only for scrub and new_date. */
  old_net?: string;
  /** When the Worker sent it, ISO 8601 UTC. */
  sent_at: string;
}

export function changePayload(change: Change & { type: "scrub" | "new_date" }, now: number): AlertPayload {
  return {
    v: String(PAYLOAD_VERSION),
    type: change.type,
    launch_id: change.launch.id,
    name: change.launch.name,
    net: toIso(change.launch.net),
    old_net: toIso(change.oldNet),
    sent_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

export function reminderPayload(launch: Launch, now: number): AlertPayload {
  return {
    v: String(PAYLOAD_VERSION),
    type: "reminder",
    launch_id: launch.id,
    name: launch.name,
    net: toIso(launch.net),
    sent_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

/** Normalises Launch Library times (which drop milliseconds) to one ISO form. */
export function toIso(value: string): string {
  return new Date(Date.parse(value)).toISOString().replace(".000Z", "Z");
}
