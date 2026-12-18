import { CHANGE_TTL_MS, SEND_RETRY_WINDOW_MS, Topics } from "./config";
import { type Change, detectChanges, FREE_CHANGES } from "./diff";
import type { Env } from "./env";
import { FcmClient, parseServiceAccount, type SendResult } from "./fcm";
import { fetchUpcoming } from "./launchLibrary";
import type { Launch } from "./model";
import { type AlertPayload, changePayload, reminderPayload } from "./payload";
import { dueReminders } from "./reminders";
import { shouldPoll } from "./schedule";
import { Store } from "./store";

export interface TickResult {
  polled: boolean;
  httpStatus?: number;
  changes: Change[];
  reminders: string[];
  sent: number;
}

/**
 * One cron run:
 * 1. polls Launch Library if the schedule says so and records any scrub or new-date alerts,
 * 2. records T-1h reminders that are due, from the stored launches (no API call),
 * 3. sends every unsent alert, unless DRY_RUN is "true". Failed sends are retried next run.
 */
export async function tick(env: Env, now: number, fetcher: typeof fetch = fetch): Promise<TickResult> {
  const store = new Store(env.DB);
  let launches = await store.loadLaunches();
  const result: TickResult = { polled: false, changes: [], reminders: [], sent: 0 };

  if (shouldPoll(await store.lastPoll(), [...launches.values()], now)) {
    result.polled = true;
    const fetched = await fetchUpcoming(env.LL_BASE_URL, env.LL_API_KEY, fetcher);
    result.httpStatus = fetched.httpStatus;
    if (fetched.ok) {
      await store.recordPoll(now, fetched.httpStatus, null, fetched.launches.length);
      result.changes = detectChanges(launches, fetched.launches, now);
      for (const change of result.changes) await recordChange(store, env, change, now);
      await store.saveLaunches(fetched.launches, now);
      launches = new Map(fetched.launches.map((l) => [l.id, l]));
      await store.prune(now);
    } else {
      await store.recordPoll(now, fetched.httpStatus, fetched.retryAfterSeconds, null);
      console.warn(JSON.stringify({ event: "poll_failed", httpStatus: fetched.httpStatus, error: fetched.error }));
    }
  }

  for (const launch of dueReminders(launches.values(), now)) {
    if (await recordReminder(store, env, launch, now)) result.reminders.push(launch.id);
  }

  if (env.DRY_RUN !== "true") result.sent = await sendUnsent(store, env, now, fetcher);
  return result;
}

async function recordChange(store: Store, env: Env, change: Change, now: number): Promise<void> {
  const free = FREE_CHANGES.has(change.type);
  const topic = free ? env.TOPIC_PREFIX + Topics.changes : null;
  const payload = free
    ? changePayload(change as Change & { type: "scrub" | "new_date" }, now)
    : {
        type: change.type,
        launch_id: change.launch.id,
        name: change.launch.name,
        net: change.launch.net,
        old_net: change.oldNet,
      };

  const isNew = await store.recordAlert(
    { launchId: change.launch.id, type: change.type, net: change.launch.net, topic, payload: JSON.stringify(payload) },
    now,
    false,
  );
  if (isNew) log(env, free ? "alert" : "plus_change", topic, payload);
}

async function recordReminder(store: Store, env: Env, launch: Launch, now: number): Promise<boolean> {
  const topic = env.TOPIC_PREFIX + Topics.reminders;
  const payload = reminderPayload(launch, now);
  const isNew = await store.recordAlert(
    { launchId: launch.id, type: "reminder", net: launch.net, topic, payload: JSON.stringify(payload) },
    now,
    false,
  );
  if (isNew) log(env, "alert", topic, payload);
  return isNew;
}

async function sendUnsent(store: Store, env: Env, now: number, fetcher: typeof fetch): Promise<number> {
  const pending = await store.unsentAlerts(now - SEND_RETRY_WINDOW_MS);
  if (pending.length === 0) return 0;

  const account = parseServiceAccount(env.FCM_SERVICE_ACCOUNT);
  if (!account) {
    console.error(
      JSON.stringify({
        event: "send_skipped",
        reason: "FCM_SERVICE_ACCOUNT is missing or invalid",
        pending: pending.length,
      }),
    );
    return 0;
  }
  const fcm = new FcmClient(account, store, fetcher);

  let sent = 0;
  for (const alert of pending) {
    const payload = JSON.parse(alert.payload) as AlertPayload;
    const ttlMs = payload.type === "reminder" ? Date.parse(payload.net) - now : CHANGE_TTL_MS;
    if (ttlMs <= 0) continue; // The launch time has passed: a reminder now would be wrong.

    let outcome: SendResult;
    try {
      outcome = await fcm.sendToTopic(alert.topic, { ...payload }, ttlMs / 1000, now);
    } catch (e) {
      console.error(JSON.stringify({ event: "send_failed", error: String(e) }));
      return sent; // Likely the token request: try everything again next run.
    }
    if (outcome.ok) {
      await store.markSent(alert, now);
      sent++;
      console.log(
        JSON.stringify({ event: "sent", topic: alert.topic, type: payload.type, launch_id: payload.launch_id }),
      );
    } else {
      console.error(
        JSON.stringify({ event: "send_failed", topic: alert.topic, status: outcome.status, error: outcome.error }),
      );
      // A 4xx other than 429 won't get better by retrying: record it so it isn't resent forever.
      if (!outcome.retry) await store.markFailed(alert, `HTTP ${outcome.status}: ${outcome.error}`);
    }
  }
  return sent;
}

function log(env: Env, event: string, topic: string | null, payload: object): void {
  console.log(JSON.stringify({ event, dryRun: env.DRY_RUN === "true", topic, payload }));
}
