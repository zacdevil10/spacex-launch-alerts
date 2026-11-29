import { describe, expect, it } from "vitest";
import { pollInterval, shouldPoll } from "../src/schedule";
import { at, HOUR, launch, MINUTE, shifted } from "./helpers";

const NOW = at("2026-12-01T12:00:00Z");

describe("pollInterval", () => {
  it("polls every 15 minutes with nothing close", () => {
    expect(pollInterval([launch({ net: shifted("2026-12-01T12:00:00Z", 2 * 24 * HOUR) })], NOW)).toBe(15 * MINUTE);
    expect(pollInterval([], NOW)).toBe(15 * MINUTE);
  });

  it("polls every 10 minutes with a launch 1 to 6 hours away", () => {
    expect(pollInterval([launch({ net: shifted("2026-12-01T12:00:00Z", 3 * HOUR) })], NOW)).toBe(10 * MINUTE);
  });

  it("polls every 5 minutes in the last hour and just after a missed time", () => {
    expect(pollInterval([launch({ net: shifted("2026-12-01T12:00:00Z", 40 * MINUTE) })], NOW)).toBe(5 * MINUTE);
    expect(pollInterval([launch({ net: shifted("2026-12-01T12:00:00Z", -20 * MINUTE) })], NOW)).toBe(5 * MINUTE);
  });

  it("polls every 5 minutes while any launch is on hold", () => {
    expect(pollInterval([launch({ status: 5, net: shifted("2026-12-01T12:00:00Z", 5 * 24 * HOUR) })], NOW)).toBe(
      5 * MINUTE,
    );
  });

  it("ignores launches without a firm time, and finished ones", () => {
    const soonButVague = launch({ netPrecision: 7, net: shifted("2026-12-01T12:00:00Z", 30 * MINUTE) });
    const flying = launch({ status: 6, net: shifted("2026-12-01T12:00:00Z", -10 * MINUTE) });
    expect(pollInterval([soonButVague, flying], NOW)).toBe(15 * MINUTE);
  });
});

describe("shouldPoll", () => {
  it("polls when it never has", () => {
    expect(shouldPoll(null, [], NOW)).toBe(true);
  });

  it("waits out the interval, allowing for an early cron", () => {
    const last = { at: NOW - 14 * MINUTE, httpStatus: 200, retryAfterSeconds: null };
    expect(shouldPoll(last, [], NOW)).toBe(false);
    expect(shouldPoll(last, [], NOW + 30_000)).toBe(true);
  });

  it("waits out a long Retry-After after a 429", () => {
    const last = { at: NOW - 16 * MINUTE, httpStatus: 429, retryAfterSeconds: 30 * 60 };
    expect(shouldPoll(last, [], NOW)).toBe(false);
    expect(shouldPoll(last, [], NOW + 14 * MINUTE)).toBe(true);
  });
});

// A day with no launch close by costs about 4 calls an hour; the free limit is 15.
it("keeps a quiet day well under the free limit", () => {
  let calls = 0;
  let last: { at: number; httpStatus: number; retryAfterSeconds: null } | null = null;
  const far = [launch({ net: shifted("2026-12-01T12:00:00Z", 3 * 24 * HOUR) })];
  for (let minute = 0; minute < 24 * 60; minute++) {
    const now = NOW + minute * MINUTE;
    if (shouldPoll(last, far, now)) {
      calls++;
      last = { at: now, httpStatus: 200, retryAfterSeconds: null };
    }
  }
  expect(calls / 24).toBe(4);
});
