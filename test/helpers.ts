import type { Launch } from "../src/model";
import upcoming from "./fixtures/upcoming.json";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A deep copy of the saved Launch Library response, safe to edit. */
export function upcomingResponse(): typeof upcoming {
  return structuredClone(upcoming);
}

export function launch(overrides: Partial<Launch> = {}): Launch {
  return {
    id: "launch-1",
    name: "Falcon 9 Block 5 | Test",
    net: "2026-12-01T12:00:00Z",
    netPrecision: 1,
    status: 1,
    rocketConfigId: 164,
    ...overrides,
  };
}

export function at(isoTime: string): number {
  return Date.parse(isoTime);
}

export function shifted(isoTime: string, ms: number): string {
  return new Date(Date.parse(isoTime) + ms).toISOString().replace(".000Z", "Z");
}

/** A fetch that answers every request with the given responses in turn, and records the requests. */
export function fakeFetch(...responses: Response[]): typeof fetch & { requests: Request[] } {
  const requests: Request[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    const next = responses.shift();
    if (!next) throw new Error("unexpected request");
    return next;
  }) as typeof fetch & { requests: Request[] };
  fn.requests = requests;
  return fn;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}
