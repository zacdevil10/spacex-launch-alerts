import { describe, expect, it } from "vitest";
import { fetchUpcoming, parseRetryAfter, parseUpcoming } from "../src/launchLibrary";
import { fakeFetch, json, upcomingResponse } from "./helpers";

describe("parseUpcoming", () => {
  it("reads the saved Launch Library response", () => {
    const launches = parseUpcoming(upcomingResponse());
    expect(launches).toHaveLength(10);
    expect(launches[0]).toEqual({
      id: expect.stringMatching(/^b0d27def/),
      name: "Falcon 9 Block 5 | USSF-380",
      net: "2026-11-29T04:39:00Z",
      netPrecision: 1,
      status: 1,
      rocketConfigId: 164,
    });
  });

  it("skips entries without an id, a valid time or a status", () => {
    const body = upcomingResponse();
    (body.results[0] as any).net = "not a date";
    delete (body.results[1] as any).status;
    delete (body.results[2] as any).id;
    expect(parseUpcoming(body)).toHaveLength(7);
  });

  it("allows a missing precision or rocket", () => {
    const body = upcomingResponse();
    (body.results[0] as any).net_precision = null;
    delete (body.results[0] as any).rocket;
    const [first] = parseUpcoming(body);
    expect(first.netPrecision).toBeNull();
    expect(first.rocketConfigId).toBeNull();
  });

  it("rejects a body with no results", () => {
    expect(() => parseUpcoming({ detail: "Request was throttled." })).toThrow();
  });
});

describe("fetchUpcoming", () => {
  it("asks for SpaceX launches and sends no key when there isn't one", async () => {
    const fetcher = fakeFetch(json(upcomingResponse()));
    const result = await fetchUpcoming("https://ll.example/2.3.0/", undefined, fetcher);
    expect(result.ok).toBe(true);
    const request = fetcher.requests[0];
    expect(request.url).toBe("https://ll.example/2.3.0/launches/upcoming/?mode=normal&limit=25&search=SpaceX");
    expect(request.headers.get("Authorization")).toBeNull();
    expect(request.headers.get("User-Agent")).toContain("spacex-launch-alerts");
  });

  it("sends the key as a token when there is one", async () => {
    const fetcher = fakeFetch(json(upcomingResponse()));
    await fetchUpcoming("https://ll.example/", "abc123", fetcher);
    expect(fetcher.requests[0].headers.get("Authorization")).toBe("Token abc123");
  });

  it("reports throttling with its Retry-After", async () => {
    const fetcher = fakeFetch(json({ detail: "Request was throttled." }, 429, { "Retry-After": "1200" }));
    expect(await fetchUpcoming("https://ll.example/", undefined, fetcher)).toEqual({
      ok: false,
      httpStatus: 429,
      retryAfterSeconds: 1200,
      error: "HTTP 429",
    });
  });

  it("reports a network failure without throwing", async () => {
    const failing = (async () => {
      throw new Error("connection reset");
    }) as unknown as typeof fetch;
    const result = await fetchUpcoming("https://ll.example/", undefined, failing);
    expect(result).toMatchObject({ ok: false, httpStatus: 0 });
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds or an HTTP date", () => {
    expect(parseRetryAfter("90")).toBe(90);
    expect(parseRetryAfter("Sat, 28 Nov 2026 15:10:00 GMT", Date.parse("2026-11-28T15:00:00Z"))).toBe(600);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
  });
});
