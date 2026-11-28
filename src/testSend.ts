import { Topics, TEST_TOPIC_PREFIX } from "./config";
import type { Env } from "./env";
import { FcmClient, parseServiceAccount } from "./fcm";
import { type AlertPayload, PAYLOAD_VERSION } from "./payload";
import { Store } from "./store";

const TYPES = ["reminder", "scrub", "new_date"] as const;

/**
 * POST /test?type=reminder|scrub|new_date sends one made-up alert, for testing the app without
 * waiting for a launch. It needs the X-Test-Secret header to match TEST_SECRET, and it only ever
 * sends to staging- topics, so real users never get a test alert.
 */
export async function testSend(request: Request, env: Env, now: number, fetcher: typeof fetch = fetch): Promise<Response> {
  if (!env.TEST_SECRET) return new Response("Not found", { status: 404 });
  if (!(await secretMatches(request.headers.get("X-Test-Secret"), env.TEST_SECRET))) {
    return new Response("Forbidden", { status: 403 });
  }

  const type = new URL(request.url).searchParams.get("type") ?? "reminder";
  if (!TYPES.includes(type as (typeof TYPES)[number])) {
    return Response.json({ error: `type must be one of ${TYPES.join(", ")}` }, { status: 400 });
  }

  const account = parseServiceAccount(env.FCM_SERVICE_ACCOUNT);
  if (!account) return Response.json({ error: "FCM_SERVICE_ACCOUNT is not set" }, { status: 503 });

  const net = new Date(now + 60 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const payload: AlertPayload = {
    v: String(PAYLOAD_VERSION),
    type: type as AlertPayload["type"],
    launch_id: "test-launch",
    name: "Falcon 9 Block 5 | Test alert",
    net,
    ...(type === "reminder" ? {} : { old_net: new Date(now + 30 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z") }),
    sent_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
  const topic = TEST_TOPIC_PREFIX + (type === "reminder" ? Topics.reminders : Topics.changes);

  const result = await new FcmClient(account, new Store(env.DB), fetcher).sendToTopic(topic, { ...payload }, 600, now);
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
