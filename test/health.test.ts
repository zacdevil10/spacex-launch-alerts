import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { FcmClient } from "../src/fcm";
import { emailNotifier, reportHealth } from "../src/health";
import { fetchUpcoming } from "../src/launchLibrary";
import { status } from "../src/status";
import { Store } from "../src/store";
import { testSend } from "../src/testSend";
import { fakeServiceAccount } from "./fakeGoogle";
import { HOUR, MINUTE } from "./helpers";

const NOW = Date.parse("2026-11-29T12:00:00Z");

let live: Env;
let sent: { subject: string; text: string }[];
let deliver: boolean;
const notify = async (subject: string, text: string) => {
  sent.push({ subject, text });
  return deliver;
};

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  sent = [];
  deliver = true;
  const { account } = await fakeServiceAccount();
  live = { ...env, DRY_RUN: "false", ENV_NAME: "staging", FCM_SERVICE_ACCOUNT: JSON.stringify(account) };
});
afterEach(() => vi.restoreAllMocks());

/** Records a poll every 15 minutes from [from] to [to], all answering [httpStatus]. */
async function polls(from: number, to: number, httpStatus: number): Promise<void> {
  const store = new Store(env.DB);
  for (let t = from; t <= to; t += 15 * MINUTE)
    await store.recordPoll(t, httpStatus, null, httpStatus === 200 ? 10 : null);
}

async function alert(
  createdAt: number,
  fields: { sentAt?: number; error?: string; topic?: string | null } = {},
): Promise<void> {
  const iso = (ms: number) => new Date(ms).toISOString();
  await env.DB.prepare(
    "INSERT INTO alerts (launch_id, type, net, topic, payload, created_at, sent_at, error) VALUES (?, 'scrub', ?, ?, '{}', ?, ?, ?)",
  )
    .bind(
      `launch-${createdAt}`,
      iso(createdAt),
      fields.topic === undefined ? "staging-all-changes" : fields.topic,
      iso(createdAt),
      fields.sentAt ? iso(fields.sentAt) : null,
      fields.error ?? null,
    )
    .run();
}

describe("health: polling", () => {
  it("stays quiet while polls succeed", async () => {
    await polls(NOW - 6 * HOUR, NOW, 200);
    expect(await reportHealth(env, NOW, notify)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("stays quiet on a brand new Worker and through a short outage", async () => {
    expect(await reportHealth(env, NOW, notify)).toEqual([]);
    await polls(NOW - 6 * HOUR, NOW - 90 * MINUTE, 200);
    await polls(NOW - 75 * MINUTE, NOW, 429);
    expect(await reportHealth(env, NOW, notify)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("emails once when throttled for 2 hours, reminds after a day, and says when it recovers", async () => {
    await polls(NOW - 6 * HOUR, NOW - 3 * HOUR, 200);
    await polls(NOW - 3 * HOUR + 15 * MINUTE, NOW, 429);

    await reportHealth(env, NOW, notify);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("[local] Launch alerts: no successful Launch Library poll for 2 hours");
    expect(sent[0].text).toContain("The last successful poll was at 2026-11-29T09:00:00.000Z");
    expect(sent[0].text).toContain("9 of them throttled");

    // Every run in between says nothing.
    for (let m = 1; m <= 5; m++) {
      await polls(NOW + m * MINUTE, NOW + m * MINUTE, 429);
      await reportHealth(env, NOW + m * MINUTE, notify);
    }
    expect(sent).toHaveLength(1);

    await polls(NOW + 23 * HOUR, NOW + 24 * HOUR, 429);
    await reportHealth(env, NOW + 24 * HOUR, notify);
    expect(sent).toHaveLength(2);
    expect(sent[1].subject).toContain("still broken");

    await polls(NOW + 25 * HOUR, NOW + 25 * HOUR, 200);
    await reportHealth(env, NOW + 25 * HOUR, notify);
    expect(sent).toHaveLength(3);
    expect(sent[2].subject).toBe("[local] Launch alerts: polling recovered");

    await reportHealth(env, NOW + 25 * HOUR + MINUTE, notify);
    expect(sent).toHaveLength(3);
  });

  it("reports polling that stopped altogether", async () => {
    await polls(NOW - 6 * HOUR, NOW - 3 * HOUR, 200);
    const problems = await reportHealth(env, NOW, notify);
    expect(problems.map((p) => p.kind)).toEqual(["polling"]);
    expect(sent[0].text).toContain("No poll was even attempted");
  });

  it("retries a health email that couldn't be sent after 15 minutes, not every minute", async () => {
    await polls(NOW - 6 * HOUR, NOW - 3 * HOUR, 200);
    deliver = false;
    await reportHealth(env, NOW, notify);
    await reportHealth(env, NOW + MINUTE, notify);
    expect(sent).toHaveLength(1);
    deliver = true;
    await reportHealth(env, NOW + 15 * MINUTE, notify);
    expect(sent).toHaveLength(2);
    await reportHealth(env, NOW + 30 * MINUTE, notify);
    expect(sent).toHaveLength(2);
  });
});

describe("health: sending", () => {
  beforeEach(() => polls(NOW - 6 * HOUR, NOW + 8 * HOUR, 200));

  it("ignores sent alerts, Plus-only changes and alerts still being retried", async () => {
    await reportHealth(live, NOW - HOUR, notify); // Sending has been on for an hour.
    await alert(NOW - 50 * MINUTE, { sentAt: NOW - 50 * MINUTE });
    await alert(NOW - 45 * MINUTE, { topic: null });
    await alert(NOW - 10 * MINUTE);
    expect(await reportHealth(live, NOW, notify)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("emails when an alert is rejected or given up on, then recovers after 6 hours", async () => {
    await reportHealth(live, NOW - HOUR, notify);
    await alert(NOW - 40 * MINUTE);
    await alert(NOW - 20 * MINUTE, { error: "HTTP 403: SENDER_ID_MISMATCH" });

    await reportHealth(live, NOW, notify);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("[staging] Launch alerts: 2 alerts were not sent");
    expect(sent[0].text).toContain("SENDER_ID_MISMATCH");

    await reportHealth(live, NOW + 6 * HOUR, notify);
    expect(sent).toHaveLength(2);
    expect(sent[1].subject).toBe("[staging] Launch alerts: sending recovered");
  });

  it("says nothing about unsent alerts in dry run, or left over from dry run", async () => {
    await alert(NOW - 40 * MINUTE);
    expect(await reportHealth(env, NOW, notify)).toEqual([]);
    // Sending is switched on now: the alert recorded during dry run doesn't count.
    expect(await reportHealth(live, NOW + MINUTE, notify)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("emails when sending is on but the service account is missing", async () => {
    await reportHealth({ ...live, FCM_SERVICE_ACCOUNT: undefined }, NOW, notify);
    expect(sent[0].subject).toBe("[staging] Launch alerts: alerts can't be sent");
  });
});

describe("health: email, /status and /test", () => {
  const binding = (send: SendEmail["send"]) => ({ send }) as SendEmail;
  const addresses = { HEALTH_EMAIL_FROM: "alerts@example.com", HEALTH_EMAIL_TO: "me@example.com" };

  it("sends through the binding with the configured addresses", async () => {
    const send = vi.fn(async () => ({ messageId: "1" }));
    const ok = await emailNotifier({ ...env, ...addresses, HEALTH_EMAIL: binding(send as SendEmail["send"]) })(
      "Subject",
      "Body",
    );
    expect(ok).toBe(true);
    expect(send).toHaveBeenCalledWith({
      from: "alerts@example.com",
      to: "me@example.com",
      subject: "Subject",
      text: "Body",
    });
  });

  it("reports failure when the binding throws, and does nothing without addresses", async () => {
    const failing = binding((async () => {
      throw new Error("destination address not verified");
    }) as SendEmail["send"]);
    expect(await emailNotifier({ ...env, ...addresses, HEALTH_EMAIL: failing })("s", "t")).toBe(false);
    expect(
      await emailNotifier({ ...env, HEALTH_EMAIL: failing, HEALTH_EMAIL_FROM: undefined, HEALTH_EMAIL_TO: undefined })(
        "s",
        "t",
      ),
    ).toBe(true);
  });

  it("shows current problems on /status without any address", async () => {
    await polls(NOW - 6 * HOUR, NOW - 3 * HOUR, 200);
    await reportHealth({ ...env, ...addresses }, NOW, notify);
    const text = await (await status({ ...env, ...addresses }, NOW + MINUTE)).text();
    const body = JSON.parse(text);
    expect(body.health).toMatchObject({
      ok: false,
      problems: [{ kind: "polling", since: "2026-11-29T12:00:00.000Z" }],
    });
    expect(text).not.toContain("example.com");
  });

  it("POST /test?type=health sends a sample email", async () => {
    const send = vi.fn(async () => ({ messageId: "1" }));
    const request = () =>
      new Request("https://worker/test?type=health", { method: "POST", headers: { "X-Test-Secret": "s3cret" } });
    const base = { ...env, TEST_SECRET: "s3cret" };
    const withEmail = { ...base, ...addresses, HEALTH_EMAIL: binding(send as SendEmail["send"]) };
    expect((await testSend(request(), withEmail, NOW)).status).toBe(200);
    expect(send).toHaveBeenCalledOnce();
    expect(
      (await testSend(request(), { ...base, HEALTH_EMAIL_TO: undefined, HEALTH_EMAIL_FROM: undefined }, NOW)).status,
    ).toBe(503);
  });
});

describe("fetch timeouts", () => {
  /** A server that never answers: the request only ends when its signal aborts. */
  const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })) as typeof fetch;

  it("gives up on a Launch Library request that hangs", async () => {
    const result = await fetchUpcoming("https://ll.example/", undefined, hanging, 20);
    expect(result).toMatchObject({ ok: false, httpStatus: 0 });
  });

  it("gives up on an FCM send that hangs, as a failure to retry", async () => {
    const { account } = await fakeServiceAccount();
    const store = new Store(env.DB);
    await store.putCached(`fcm_access_token:${account.project_id}:${account.client_email}`, "token", NOW + HOUR);
    const result = await new FcmClient(account, store, hanging, 20).sendToTopic("staging-all-t1h", {}, 60, NOW);
    expect(result).toMatchObject({ ok: false, status: 0, retry: true });
  });

  it("gives up on a Google token request that hangs", async () => {
    const { account } = await fakeServiceAccount();
    await expect(
      new FcmClient(account, new Store(env.DB), hanging, 20).sendToTopic("t", {}, 60, NOW),
    ).rejects.toThrow();
  });
});
