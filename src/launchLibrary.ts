import { FETCH_TIMEOUT_MS, UPCOMING_QUERY, USER_AGENT } from "./config";
import type { Launch } from "./model";

export type FetchResult =
  | { ok: true; httpStatus: number; launches: Launch[] }
  | { ok: false; httpStatus: number; retryAfterSeconds: number | null; error: string };

/** Fetches upcoming SpaceX launches. Never throws: a failure comes back as `ok: false`. */
export async function fetchUpcoming(
  baseUrl: string,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<FetchResult> {
  const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "application/json" };
  if (apiKey) headers.Authorization = `Token ${apiKey}`;

  let response: Response;
  try {
    response = await fetcher(baseUrl + UPCOMING_QUERY, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    return { ok: false, httpStatus: 0, retryAfterSeconds: null, error: String(e) };
  }

  if (!response.ok) {
    return {
      ok: false,
      httpStatus: response.status,
      retryAfterSeconds: parseRetryAfter(response.headers.get("Retry-After")),
      error: `HTTP ${response.status}`,
    };
  }

  try {
    const launches = parseUpcoming(await response.json());
    return { ok: true, httpStatus: response.status, launches };
  } catch (e) {
    return { ok: false, httpStatus: response.status, retryAfterSeconds: null, error: `Bad response: ${e}` };
  }
}

/** Reads the fields this Worker needs from a launches/upcoming response. Skips malformed entries. */
export function parseUpcoming(body: unknown): Launch[] {
  const results = (body as { results?: unknown })?.results;
  if (!Array.isArray(results)) throw new Error("no results array");

  const launches: Launch[] = [];
  for (const item of results) {
    // biome-ignore lint/suspicious/noExplicitAny: an untyped API response, and every field is checked before use.
    const r = item as Record<string, any>;
    if (typeof r?.id !== "string" || typeof r.net !== "string" || typeof r.status?.id !== "number") continue;
    if (Number.isNaN(Date.parse(r.net))) continue;
    launches.push({
      id: r.id,
      name: typeof r.name === "string" ? r.name : "Launch",
      net: r.net,
      netPrecision: typeof r.net_precision?.id === "number" ? r.net_precision.id : null,
      status: r.status.id,
      rocketConfigId: typeof r.rocket?.configuration?.id === "number" ? r.rocket.configuration.id : null,
    });
  }
  return launches;
}

/** Retry-After is either seconds or an HTTP date. Launch Library sends seconds. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds));
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.round((date - now) / 1000));
}
