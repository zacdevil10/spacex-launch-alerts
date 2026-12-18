import {
  HEALTH_EMAIL_TIMEOUT_MS,
  HEALTH_REMINDER_MS,
  HEALTH_RETRY_MS,
  POLL_STALE_MS,
  SEND_FAILURE_LOOKBACK_MS,
  SEND_RETRY_WINDOW_MS,
} from "./config";
import type { Env } from "./env";
import { parseServiceAccount } from "./fcm";
import { iso, Store } from "./store";

export type ProblemKind = "polling" | "sending";

export interface Problem {
  kind: ProblemKind;
  /** One line, for the email subject and /status. */
  title: string;
  /** The facts behind it, for the email body. */
  detail: string;
}

/** What the health check remembers between runs, kept in the D1 cache table. */
export interface HealthState {
  /** When this Worker was first seen with sending switched on. Alerts from dry run before it don't count. */
  liveSince: number | null;
  problems: Partial<Record<ProblemKind, { since: number; notifiedAt: number | null; attemptedAt: number }>>;
}

/** Sends one health message. Returns false when it couldn't be delivered. */
export type Notifier = (subject: string, text: string) => Promise<boolean>;

const STATE_KEY = "health_state";
/** The cache table needs an expiry; the state should never expire. */
const FOREVER_MS = 100 * 365 * 86_400_000;

export async function loadState(store: Store, now: number): Promise<HealthState> {
  const raw = await store.getCached(STATE_KEY, now);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as HealthState;
      if (parsed && typeof parsed.problems === "object") return parsed;
    } catch {
      // Fall through to a fresh state.
    }
  }
  return { liveSince: null, problems: {} };
}

/** The problems that exist right now. Read-only, and cheap enough to run every minute. */
export async function findProblems(store: Store, env: Env, now: number, liveSince: number | null): Promise<Problem[]> {
  const problems: Problem[] = [];

  const polls = await store.pollHealth(now - POLL_STALE_MS);
  if (polls.stale) {
    const hours = Math.round(POLL_STALE_MS / 3_600_000);
    const last = polls.lastSuccess
      ? `The last successful poll was at ${polls.lastSuccess}.`
      : "No poll has succeeded yet.";
    const recent =
      polls.recentPolls === 0
        ? `No poll was even attempted in the last ${hours} hours.`
        : `${polls.recentPolls} polls failed in the last ${hours} hours, ${polls.recentThrottled} of them throttled (HTTP 429). The latest answered HTTP ${polls.lastStatus}` +
          (polls.lastStatus === 0 ? ", which means the request failed or timed out." : ".");
    problems.push({
      kind: "polling",
      title: `no successful Launch Library poll for ${hours} hours`,
      detail: `${last} ${recent} Launch changes are not being detected.`,
    });
  }

  if (env.DRY_RUN !== "true") {
    if (parseServiceAccount(env.FCM_SERVICE_ACCOUNT) === null) {
      problems.push({
        kind: "sending",
        title: "alerts can't be sent",
        detail: "FCM_SERVICE_ACCOUNT is missing or invalid, so alerts are recorded but never sent.",
      });
    } else {
      const since = Math.max(now - SEND_FAILURE_LOOKBACK_MS, liveSince ?? 0);
      const failed = await store.failedAlerts(since, now - SEND_RETRY_WINDOW_MS);
      if (failed.count > 0) {
        const hours = Math.round(SEND_FAILURE_LOOKBACK_MS / 3_600_000);
        problems.push({
          kind: "sending",
          title: `${failed.count} ${failed.count === 1 ? "alert was" : "alerts were"} not sent`,
          detail:
            `${failed.count} ${failed.count === 1 ? "alert" : "alerts"} in the last ${hours} hours could not be sent through FCM` +
            (failed.lastError ? `. FCM answered: ${failed.lastError}` : " before the retry window ran out."),
        });
      }
    }
  }
  return problems;
}

/**
 * Runs the health check and tells Zac about changes: one message when a problem starts, a
 * reminder every 24 hours while it lasts, and one when it clears. Never throws.
 */
export async function reportHealth(env: Env, now: number, notify: Notifier = emailNotifier(env)): Promise<Problem[]> {
  try {
    const store = new Store(env.DB);
    const state = await loadState(store, now);
    const before = JSON.stringify(state);

    if (env.DRY_RUN !== "true" && state.liveSince === null) state.liveSince = now;
    if (env.DRY_RUN === "true") state.liveSince = null;

    const problems = await findProblems(store, env, now, state.liveSince);
    const label = env.ENV_NAME || "unknown";

    for (const problem of problems) {
      const known = state.problems[problem.kind];
      if (!known) {
        const ok = await notify(`[${label}] Launch alerts: ${problem.title}`, body(problem.detail, label));
        state.problems[problem.kind] = { since: now, notifiedAt: ok ? now : null, attemptedAt: now };
        console.error(
          JSON.stringify({ event: "health_problem", kind: problem.kind, title: problem.title, notified: ok }),
        );
      } else {
        const due =
          known.notifiedAt === null
            ? now - known.attemptedAt >= HEALTH_RETRY_MS
            : now - known.notifiedAt >= HEALTH_REMINDER_MS;
        if (!due) continue;
        const text = `${problem.detail}\n\nThis has been going on since ${iso(known.since)}.`;
        const ok = await notify(`[${label}] Launch alerts, still broken: ${problem.title}`, body(text, label));
        known.attemptedAt = now;
        if (ok) known.notifiedAt = now;
      }
    }

    for (const kind of Object.keys(state.problems) as ProblemKind[]) {
      if (problems.some((p) => p.kind === kind)) continue;
      const known = state.problems[kind];
      if (!known) continue;
      delete state.problems[kind];
      console.log(JSON.stringify({ event: "health_recovered", kind }));
      // Only say "recovered" if the problem was reported in the first place.
      if (known.notifiedAt !== null) {
        const what =
          kind === "polling" ? "Launch Library polls are succeeding again." : "No alert has failed to send recently.";
        await notify(
          `[${label}] Launch alerts: ${kind} recovered`,
          body(`${what} The problem started at ${iso(known.since)}.`, label),
        );
      }
    }

    const after = JSON.stringify(state);
    if (after !== before) await store.putCached(STATE_KEY, after, now + FOREVER_MS);
    return problems;
  } catch (e) {
    console.error(JSON.stringify({ event: "health_check_failed", error: String(e) }));
    return [];
  }
}

function body(text: string, label: string): string {
  return `${text}\n\nEnvironment: ${label}. See the Worker's /status page for poll counts and recent alerts.`;
}

export function emailConfigured(env: Env): boolean {
  return Boolean(env.HEALTH_EMAIL && env.HEALTH_EMAIL_FROM && env.HEALTH_EMAIL_TO);
}

/**
 * Sends through Cloudflare's send_email binding. Without the binding or the two addresses it
 * does nothing and reports success, so problems are still logged and shown on /status.
 */
export function emailNotifier(env: Env): Notifier {
  return async (subject, text) => {
    const { HEALTH_EMAIL: binding, HEALTH_EMAIL_FROM: from, HEALTH_EMAIL_TO: to } = env;
    if (!binding || !from || !to) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), HEALTH_EMAIL_TIMEOUT_MS);
      });
      await Promise.race([binding.send({ from, to, subject, text }), timeout]);
      return true;
    } catch (e) {
      console.error(JSON.stringify({ event: "health_email_failed", error: String(e) }));
      return false;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}
