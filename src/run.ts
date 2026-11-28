import { Topics } from "./config";
import { type Change, detectChanges, FREE_CHANGES } from "./diff";
import type { Env } from "./env";
import { fetchUpcoming } from "./launchLibrary";
import { changePayload } from "./payload";
import { shouldPoll } from "./schedule";
import { Store } from "./store";

export interface TickResult {
  polled: boolean;
  httpStatus?: number;
  changes: Change[];
}

/**
 * One cron run: polls Launch Library if the schedule says so, works out what changed, and records
 * the alerts. Sending arrives in PR 2; until then every alert is logged and stored as unsent.
 */
export async function tick(env: Env, now: number, fetcher: typeof fetch = fetch): Promise<TickResult> {
  const store = new Store(env.DB);
  const previous = await store.loadLaunches();

  if (!shouldPoll(await store.lastPoll(), [...previous.values()], now)) {
    return { polled: false, changes: [] };
  }

  const result = await fetchUpcoming(env.LL_BASE_URL, env.LL_API_KEY, fetcher);
  if (!result.ok) {
    await store.recordPoll(now, result.httpStatus, result.retryAfterSeconds, null);
    console.warn(JSON.stringify({ event: "poll_failed", httpStatus: result.httpStatus, error: result.error }));
    return { polled: true, httpStatus: result.httpStatus, changes: [] };
  }
  await store.recordPoll(now, result.httpStatus, null, result.launches.length);

  const changes = detectChanges(previous, result.launches, now);
  for (const change of changes) {
    await recordChange(store, env, change, now);
  }

  await store.saveLaunches(result.launches, now);
  await store.prune(now);
  return { polled: true, httpStatus: result.httpStatus, changes };
}

async function recordChange(store: Store, env: Env, change: Change, now: number): Promise<void> {
  const free = FREE_CHANGES.has(change.type);
  const topic = free ? env.TOPIC_PREFIX + Topics.changes : null;
  const payload = free
    ? changePayload(change as Change & { type: "scrub" | "new_date" }, now)
    : { type: change.type, launch_id: change.launch.id, name: change.launch.name, net: change.launch.net, old_net: change.oldNet };

  const isNew = await store.recordAlert(
    { launchId: change.launch.id, type: change.type, net: change.launch.net, topic, payload: JSON.stringify(payload) },
    now,
    false,
  );
  if (!isNew) return;

  console.log(
    JSON.stringify({
      event: free ? (env.DRY_RUN === "true" ? "would_send" : "send_not_implemented") : "plus_change",
      topic,
      payload,
    }),
  );
}
