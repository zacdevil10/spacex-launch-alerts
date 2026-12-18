import { TEST_TOPIC_PREFIX, Topics } from "./config";
import type { Env } from "./env";
import { FcmClient, parseServiceAccount } from "./fcm";
import { emailConfigured, emailNotifier } from "./health";
import { isFinished } from "./model";
import { type AlertPayload, PAYLOAD_VERSION } from "./payload";
import { Store } from "./store";

const TYPES = ["reminder", "scrub", "new_date"] as const;

/**
 * POST /test?type=reminder|scrub|new_date[&launch=next|<id>] sends one sample alert, for testing
 * (and ?type=health one sample health email)
 * the app without waiting for a launch. It needs the X-Test-Secret header to match TEST_SECRET, and it only ever
 * sends to staging- topics, so real users never get a test alert.
 */
export async function testSend(
  request: Request,
  env: Env,
  now: number,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (!env.TEST_SECRET) return new Response("Not found", { status: 404 });
  if (!(await secretMatches(request.headers.get("X-Test-Secret"), env.TEST_SECRET))) {
    return new Response("Forbidden", { status: 403 });
  }

  const type = new URL(request.url).searchParams.get("type") ?? "reminder";
  // ?type=health sends a sample health email instead, to check that channel end to end.
  if (type === "health") {
    if (!emailConfigured(env)) {
      return Response.json(
        {
          error: "health email is not set up: it needs the HEALTH_EMAIL binding, HEALTH_EMAIL_FROM and HEALTH_EMAIL_TO",
        },
        { status: 503 },
      );
    }
    const ok = await emailNotifier(env)(
      `[${env.ENV_NAME || "unknown"}] Launch alerts: test health email`,
      "This is a test. If you can read it, health emails from the launch alerts Worker reach you.",
    );
    return Response.json({ sent: ok }, { status: ok ? 200 : 502 });
  }
  if (!TYPES.includes(type as (typeof TYPES)[number])) {
    return Response.json({ error: `type must be one of ${TYPES.join(", ")}` }, { status: 400 });
  }

  const account = parseServiceAccount(env.FCM_SERVICE_ACCOUNT);
  if (!account) return Response.json({ error: "FCM_SERVICE_ACCOUNT is not set" }, { status: 503 });

  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const store = new Store(env.DB);

  // ?launch=next uses the soonest upcoming launch this Worker has stored, and ?launch=<id> a
  // stored launch by id, so a tap opens a real launch page. Without it the sample is made up.
  let launchId = "test-launch";
  let name = "Falcon 9 Block 5 | Test alert";
  let net = now + 60 * 60_000;
  const wanted = new URL(request.url).searchParams.get("launch");
  if (wanted) {
    const launches = [...(await store.loadLaunches()).values()];
    const launch =
      wanted === "next"
        ? launches
            .filter((l) => !isFinished(l) && Date.parse(l.net) > now)
            .sort((a, b) => Date.parse(a.net) - Date.parse(b.net))[0]
        : launches.find((l) => l.id === wanted);
    if (!launch) {
      return Response.json(
        { error: `no stored launch matches launch=${wanted}; the Worker may not have polled yet` },
        { status: 404 },
      );
    }
    launchId = launch.id;
    name = launch.name;
    // The app shows each launch, type and time once and drops repeats. Moving the time by up to
    // 59 seconds makes every test send a new alert while showing the same hour and minute.
    net = Math.floor(Date.parse(launch.net) / 60_000) * 60_000 + (Math.floor(now / 1000) % 60) * 1000;
  }

  const payload: AlertPayload = {
    v: String(PAYLOAD_VERSION),
    type: type as AlertPayload["type"],
    launch_id: launchId,
    name,
    net: iso(net),
    ...(type === "reminder" ? {} : { old_net: iso(net - 24 * 60 * 60_000) }),
    sent_at: iso(now),
  };
  const topic = TEST_TOPIC_PREFIX + (type === "reminder" ? Topics.reminders : Topics.changes);

  const result = await new FcmClient(account, store, fetcher).sendToTopic(topic, { ...payload }, 600, now);
  return Response.json({ topic, payload, result }, { status: result.ok ? 200 : 502 });
}

/** Compares SHA-256 digests so the comparison takes the same time whatever is sent. */
async function secretMatches(given: string | null, expected: string): Promise<boolean> {
  if (!given) return false;
  const [a, b] = await Promise.all(
    [given, expected].map((s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))),
  );
  return crypto.subtle.timingSafeEqual(a, b);
}
