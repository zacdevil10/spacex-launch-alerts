import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { tick } from "../src/run";
import { testSend } from "../src/testSend";
import { fakeGoogle, fakeServiceAccount } from "./fakeGoogle";
import { MINUTE, json, upcomingResponse } from "./helpers";

// The first launch in the saved response: USSF-380, Go, to the minute.
const NET = Date.parse("2026-11-29T04:39:00Z");

/** Launch Library answering every poll with [body]. */
function launchLibrary(body = upcomingResponse()): typeof fetch {
  return (async () => json(body)) as unknown as typeof fetch;
}

let live: Env;
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const { account } = await fakeServiceAccount();
  live = { ...env, DRY_RUN: "false", FCM_SERVICE_ACCOUNT: JSON.stringify(account) };
});
afterEach(() => vi.restoreAllMocks());

async function alertRows() {
  const { results } = await env.DB.prepare("SELECT type, topic, sent_at, error FROM alerts ORDER BY created_at").all();
  return results;
}

describe("sending", () => {
  it("sends the T-1h reminder once, expiring at launch time", async () => {
    const google = fakeGoogle(launchLibrary());
    const result = await tick(live, NET - 60 * MINUTE, google.fetch);
    expect(result.reminders).toHaveLength(1);
    expect(result.sent).toBe(1);

    const [message] = google.messages;
    expect(message.body.message).toMatchObject({
      topic: "staging-all-t1h",
      android: { priority: "HIGH", ttl: "3600s" },
      data: { v: "1", type: "reminder", name: "Falcon 9 Block 5 | USSF-380", net: "2026-11-29T04:39:00Z" },
    });

    await tick(live, NET - 59 * MINUTE, google.fetch);
    await tick(live, NET - 57 * MINUTE, google.fetch);
    expect(google.messages).toHaveLength(1);
  });

  it("sends a scrub to the changes topic, expiring after 6 hours", async () => {
    const google = fakeGoogle(launchLibrary());
    const now = NET - 30 * MINUTE; // Past the reminder window, so only the scrub goes.
    await tick(live, now, google.fetch);

    const scrubbed = upcomingResponse();
    scrubbed.results[0].net = "2026-11-30T04:15:00Z";
    const google2 = fakeGoogle(launchLibrary(scrubbed));
    const result = await tick(live, now + 5 * MINUTE, google2.fetch);

    expect(result.sent).toBe(1);
    expect(google2.messages[0].body.message).toMatchObject({
      topic: "staging-all-changes",
      android: { ttl: "21600s" },
      data: { type: "scrub", old_net: "2026-11-29T04:39:00Z", net: "2026-11-30T04:15:00Z" },
    });
  });

  it("sends nothing in dry-run mode", async () => {
    const google = fakeGoogle(launchLibrary());
    const result = await tick({ ...live, DRY_RUN: "true" }, NET - 60 * MINUTE, google.fetch);
    expect(result.reminders).toHaveLength(1);
    expect(result.sent).toBe(0);
    expect(google.messages).toHaveLength(0);
    expect(await alertRows()).toEqual([{ type: "reminder", topic: "staging-all-t1h", sent_at: null, error: null }]);
  });

  it("keeps alerts until FCM is configured, then sends them", async () => {
    const google = fakeGoogle(launchLibrary());
    await tick({ ...live, FCM_SERVICE_ACCOUNT: undefined }, NET - 60 * MINUTE, google.fetch);
    expect(google.messages).toHaveLength(0);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("FCM_SERVICE_ACCOUNT"));

    const result = await tick(live, NET - 58 * MINUTE, google.fetch);
    expect(result.sent).toBe(1);
  });

  it("retries after a server error, but not after a rejected message", async () => {
    const google = fakeGoogle(launchLibrary());
    google.fcmStatuses = [503];
    await tick(live, NET - 60 * MINUTE, google.fetch);
    expect((await alertRows())[0]).toMatchObject({ sent_at: null, error: null });

    await tick(live, NET - 59 * MINUTE, google.fetch);
    expect((await alertRows())[0].sent_at).not.toBeNull();
    expect(google.messages).toHaveLength(2);

    await env.DB.prepare("DELETE FROM alerts").run();
    const rejecting = fakeGoogle(launchLibrary());
    rejecting.fcmStatuses = [400];
    await tick(live, NET - 58 * MINUTE, rejecting.fetch);
    await tick(live, NET - 57 * MINUTE, rejecting.fetch);
    expect(rejecting.messages).toHaveLength(1);
    expect((await alertRows())[0]).toMatchObject({ sent_at: null, error: expect.stringContaining("HTTP 400") });
  });

  it("never sends a reminder after the launch time", async () => {
    const google = fakeGoogle(launchLibrary());
    google.fcmStatuses = [503];
    await tick(live, NET - 56 * MINUTE, google.fetch);
    const late = await tick(live, NET + MINUTE, google.fetch);
    expect(late.sent).toBe(0);
    expect(google.messages).toHaveLength(1);
  });
});

describe("POST /test", () => {
  const post = (secret?: string, type = "scrub") =>
    new Request(`https://worker.example/test?type=${type}`, {
      method: "POST",
      headers: secret ? { "X-Test-Secret": secret } : {},
    });

  it("is off without TEST_SECRET and refuses a wrong secret", async () => {
    expect((await testSend(post("x"), live, NET)).status).toBe(404);
    expect((await testSend(post(), { ...live, TEST_SECRET: "right" }, NET)).status).toBe(403);
    expect((await testSend(post("wrong"), { ...live, TEST_SECRET: "right" }, NET)).status).toBe(403);
  });

  it("only sends to staging topics, even from production", async () => {
    const google = fakeGoogle();
    const production = { ...live, TOPIC_PREFIX: "", TEST_SECRET: "right" };
    const response = await testSend(post("right", "scrub"), production, NET, google.fetch);
    expect(response.status).toBe(200);
    expect(google.messages[0].body.message).toMatchObject({
      topic: "staging-all-changes",
      data: { v: "1", type: "scrub", launch_id: "test-launch" },
    });
  });

  it("can use the next stored launch, so a tap opens a real launch", async () => {
    await tick({ ...live, DRY_RUN: "true" }, NET - 3 * 60 * MINUTE, fakeGoogle(launchLibrary()).fetch);
    const google = fakeGoogle();
    const secret = { ...live, TEST_SECRET: "right" };
    const request = new Request("https://worker.example/test?type=reminder&launch=next", {
      method: "POST",
      headers: { "X-Test-Secret": "right" },
    });
    const response = await testSend(request, secret, NET - 2 * 60 * MINUTE, google.fetch);
    expect(response.status).toBe(200);
    expect(google.messages[0].body.message.data).toMatchObject({
      launch_id: "b0d27def-0a88-44c3-a947-1fd5b8503e2c",
      name: "Falcon 9 Block 5 | USSF-380",
      net: "2026-11-29T04:39:00Z",
    });

    // A second send a few seconds later has a new time, so the app doesn't drop it as a repeat.
    await testSend(request.clone(), secret, NET - 2 * 60 * MINUTE + 7_000, google.fetch);
    expect(google.messages[1].body.message.data.net).toBe("2026-11-29T04:39:07Z");

    const missing = new Request("https://worker.example/test?type=scrub&launch=nope", {
      method: "POST",
      headers: { "X-Test-Secret": "right" },
    });
    expect((await testSend(missing, secret, NET, google.fetch)).status).toBe(404);
  });

  it("rejects an unknown type", async () => {
    expect((await testSend(post("right", "landing"), { ...live, TEST_SECRET: "right" }, NET)).status).toBe(400);
  });
});
