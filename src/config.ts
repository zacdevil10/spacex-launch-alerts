// Tunable thresholds. Plus alerts will add their own rules alongside these.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A launch time change smaller than this is a "small shift" (Plus only), not a new date. */
export const SHIFT_THRESHOLD_MS = 1 * HOUR;

/** A launch that moves later while on hold, or within this long of its old time, was scrubbed. */
export const SCRUB_WINDOW_MS = 3 * HOUR;

/** New-date alerts only for launches whose old or new time is within this long. */
export const NEW_DATE_HORIZON_MS = 14 * DAY;

/** Free reminders go this long before launch. */
export const REMINDER_LEAD_MS = 1 * HOUR;

/** A reminder may go up to this long after it was due (a late cron run); after that it's skipped. */
export const REMINDER_WINDOW_MS = 5 * MINUTE;

/** Change alerts expire on the phone's side after this long if it can't be reached. */
export const CHANGE_TTL_MS = 6 * HOUR;

/** Unsent alerts are retried on each run for this long, then given up on. */
export const SEND_RETRY_WINDOW_MS = 30 * MINUTE;

/** Requests to Launch Library, Google and FCM are abandoned after this long and retried next run. */
export const FETCH_TIMEOUT_MS = 10_000;

/** Health: polling is "stuck" when no poll has succeeded for this long. The slowest schedule is 15 minutes. */
export const POLL_STALE_MS = 2 * HOUR;

/** Health: an alert that failed to send counts as a problem for this long. */
export const SEND_FAILURE_LOOKBACK_MS = 6 * HOUR;

/** Health: while a problem lasts, remind this often. */
export const HEALTH_REMINDER_MS = 24 * HOUR;

/** Health: if the health email itself couldn't be sent, try again after this long. */
export const HEALTH_RETRY_MS = 15 * MINUTE;

export const HEALTH_EMAIL_TIMEOUT_MS = 5_000;

/** Test sends always go to staging topics, whichever environment receives them. */
export const TEST_TOPIC_PREFIX = "staging-";

/** How often to poll Launch Library, by how soon the next launch with a firm time is. */
export const POLL_INTERVALS = {
  /** Next launch under 1 hour away, past its time but not launched, or on hold. */
  imminentMs: 5 * MINUTE,
  /** Next launch 1 to 6 hours away. */
  soonMs: 10 * MINUTE,
  /** Otherwise. */
  idleMs: 15 * MINUTE,
} as const;
export const IMMINENT_WITHIN_MS = 1 * HOUR;
export const SOON_WITHIN_MS = 6 * HOUR;

/** The cron runs every minute; allow for it firing a little early. */
export const SCHEDULE_SLACK_MS = 30_000;

/** Launch Library query: the same SpaceX launches the app shows. */
export const UPCOMING_QUERY = "launches/upcoming/?mode=normal&limit=25&search=SpaceX";

/** Free topics. Plus topics will follow the pattern plus-<rocket>-<kind>. */
export const Topics = {
  changes: "all-changes",
  reminders: "all-t1h",
} as const;

export const USER_AGENT = "spacex-launch-alerts (+https://github.com/zacdevil10/spacex-launch-alerts)";
