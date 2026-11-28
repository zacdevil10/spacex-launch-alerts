import type { Env } from "./env";
import { parseServiceAccount } from "./fcm";
import { Store } from "./store";

/**
 * Public, read-only health page. Shows poll and throttle counts and recent alerts, which are all
 * public launch data. Never includes secrets or anything about users.
 */
export async function status(env: Env, now: number): Promise<Response> {
  const store = new Store(env.DB);
  const [day, fortnight, alerts, lastPoll] = await Promise.all([
    store.pollStats(now, 1),
    store.pollStats(now, 14),
    store.recentAlerts(20),
    store.lastPoll(),
  ]);
  const body = {
    dryRun: env.DRY_RUN === "true",
    usingApiKey: Boolean(env.LL_API_KEY),
    canSend: parseServiceAccount(env.FCM_SERVICE_ACCOUNT) !== null,
    lastPoll: lastPoll ? { at: new Date(lastPoll.at).toISOString(), httpStatus: lastPoll.httpStatus } : null,
    lastSuccessfulPoll: fortnight.lastSuccess,
    last24h: day,
    last14d: { ...fortnight, throttledPercent: percent(fortnight.throttled, fortnight.polls) },
    recentAlerts: alerts,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;
}
