import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tick } from "../src/run";
import { status } from "../src/status";
import { DAY, fakeFetch, json, MINUTE, upcomingResponse } from "./helpers";

// Times relative to the first launch in the saved response, USSF-380 at 2026-11-29T04:39:00Z.
const FIRST_NET = Date.parse("2026-11-29T04:39:00Z");

afterEach(() => vi.restoreAllMocks());

describe("tick", () => {
  it("stores the launches on the first poll without alerting", async () => {
    const result = await tick(env, FIRST_NET - DAY, fakeFetch(json(upcomingResponse())));
    expect(result).toMatchObject({ polled: true, httpStatus: 200, changes: [] });
    const { count } = (await env.DB.prepare("SELECT COUNT(*) AS count FROM launches").first<{ count: number }>())!;
    expect(count).toBe(10);
  });

  it("skips Launch Library until the schedule says to poll again", async () => {
    const fetcher = fakeFetch(json(upcomingResponse()));
    await tick(env, FIRST_NET - DAY, fetcher);
    expect(await tick(env, FIRST_NET - DAY + 5 * MINUTE, fetcher)).toMatchObject({ polled: false });
    expect(fetcher.requests).toHaveLength(1);
  });

  it("records a scrub once, as unsent, and logs it in dry-run mode", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const now = FIRST_NET - 30 * MINUTE;
    await tick(env, now, fakeFetch(json(upcomingResponse())));

    const scrubbed = upcomingResponse();
    scrubbed.results[0].net = "2026-11-30T04:15:00Z";
    const result = await tick(env, now + 5 * MINUTE, fakeFetch(json(scrubbed)));
    expect(result.changes.map((c) => c.type)).toEqual(["scrub"]);

    const alert = await env.DB.prepare("SELECT type, topic, sent_at, payload FROM alerts").first<
      Record<string, string | null>
    >();
    expect(alert).toMatchObject({ type: "scrub", topic: "staging-all-changes", sent_at: null });
    expect(JSON.parse(alert!.payload!)).toMatchObject({
      v: "1",
      type: "scrub",
      name: "Falcon 9 Block 5 | USSF-380",
      net: "2026-11-30T04:15:00Z",
      old_net: "2026-11-29T04:39:00Z",
    });
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({
      event: "alert",
      dryRun: true,
      topic: "staging-all-changes",
    });

    // Seen again unchanged: no second alert.
    await tick(env, now + 10 * MINUTE, fakeFetch(json(scrubbed)));
    const { count } = (await env.DB.prepare("SELECT COUNT(*) AS count FROM alerts").first<{ count: number }>())!;
    expect(count).toBe(1);
  });

  it("records a 429 with its Retry-After and keeps the stored launches", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = FIRST_NET - DAY;
    await tick(env, now, fakeFetch(json(upcomingResponse())));
    const throttled = json({ detail: "Request was throttled." }, 429, { "Retry-After": "1800" });
    expect(await tick(env, now + 15 * MINUTE, fakeFetch(throttled))).toMatchObject({ polled: true, httpStatus: 429 });

    const poll = await env.DB.prepare("SELECT http_status, retry_after_seconds FROM polls ORDER BY id DESC").first();
    expect(poll).toEqual({ http_status: 429, retry_after_seconds: 1800 });
    // Still inside Retry-After: no call.
    expect(await tick(env, now + 30 * MINUTE, fakeFetch())).toMatchObject({ polled: false });
    const { count } = (await env.DB.prepare("SELECT COUNT(*) AS count FROM launches").first<{ count: number }>())!;
    expect(count).toBe(10);
  });
});

describe("status", () => {
  it("reports polls, throttling and recent alerts without secrets", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = FIRST_NET - DAY;
    await tick(env, now, fakeFetch(json(upcomingResponse())));
    await tick(env, now + 15 * MINUTE, fakeFetch(json({}, 429)));

    const body = await (await status({ ...env, LL_API_KEY: "secret-value" }, now + 16 * MINUTE)).json<any>();
    expect(body).toMatchObject({
      dryRun: true,
      usingApiKey: true,
      last14d: { polls: 2, throttled: 1, throttledPercent: 50 },
      recentAlerts: [],
    });
    expect(JSON.stringify(body)).not.toContain("secret-value");
  });
});
