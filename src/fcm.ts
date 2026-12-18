import { FETCH_TIMEOUT_MS } from "./config";
import type { Store } from "./store";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export function parseServiceAccount(json: string | undefined): ServiceAccount | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    if (
      typeof parsed.project_id === "string" &&
      typeof parsed.client_email === "string" &&
      typeof parsed.private_key === "string"
    ) {
      return parsed;
    }
  } catch {
    // Fall through.
  }
  return null;
}

export type SendResult = { ok: true } | { ok: false; status: number; retry: boolean; error: string };

/**
 * Sends FCM HTTP v1 messages. Caches the Google access token in D1 for 55 minutes, so a run
 * normally does no signing at all, which keeps it inside the free plan's CPU limit.
 */
export class FcmClient {
  private readonly fetcher: typeof fetch;

  constructor(
    private readonly account: ServiceAccount,
    private readonly store: Store,
    fetcher: typeof fetch = fetch,
    private readonly timeoutMs: number = FETCH_TIMEOUT_MS,
  ) {
    // Called as a plain function: the Workers runtime throws "Illegal invocation" when its
    // global fetch is called as a method of another object, as this.fetcher(...) would.
    this.fetcher = (input, init) => fetcher(input, init);
  }

  /**
   * The access token belongs to one service account, so the cache is keyed by it: after the
   * FCM_SERVICE_ACCOUNT secret changes, a token for the old account is never reused.
   */
  private get tokenCacheKey(): string {
    return `fcm_access_token:${this.account.project_id}:${this.account.client_email}`;
  }

  /** Sends a data-only, high-priority message to a topic. */
  async sendToTopic(topic: string, data: Record<string, string>, ttlSeconds: number, now: number): Promise<SendResult> {
    const first = await this.post(await this.accessToken(now), topic, data, ttlSeconds);
    if (first.status !== 401) return first.result;
    // The cached token was revoked or expired early: get a new one and try once more.
    await this.store.deleteCached(this.tokenCacheKey);
    return (await this.post(await this.accessToken(now), topic, data, ttlSeconds)).result;
  }

  private async post(token: string, topic: string, data: Record<string, string>, ttlSeconds: number) {
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.account.project_id)}/messages:send`;
    const body = {
      message: {
        topic,
        data,
        android: { priority: "HIGH", ttl: `${Math.max(1, Math.round(ttlSeconds))}s` },
      },
    };
    let response: Response;
    try {
      response = await this.fetcher(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      return { status: 0, result: { ok: false, status: 0, retry: true, error: String(e) } as SendResult };
    }
    if (response.ok) return { status: response.status, result: { ok: true } as SendResult };
    const text = (await response.text()).slice(0, 500);
    const retry = response.status === 429 || response.status >= 500;
    return {
      status: response.status,
      result: { ok: false, status: response.status, retry, error: text } as SendResult,
    };
  }

  private async accessToken(now: number): Promise<string> {
    const cached = await this.store.getCached(this.tokenCacheKey, now);
    if (cached) return cached;

    const assertion = await signJwt(this.account, now);
    const response = await this.fetcher(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`Google token request failed: HTTP ${response.status}`);
    const { access_token, expires_in } = await response.json<{ access_token: string; expires_in: number }>();
    // Keep a 5 minute margin before Google's expiry (normally an hour).
    const lifetimeMs = Math.max(60, (expires_in ?? 3600) - 300) * 1000;
    await this.store.putCached(this.tokenCacheKey, access_token, now + lifetimeMs);
    return access_token;
  }
}

/** A signed RS256 JWT asking Google for an FCM access token. */
export async function signJwt(account: ServiceAccount, now: number): Promise<string> {
  const iat = Math.floor(now / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = { iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64url(new Uint8Array(signature))}`;
}

function pemToDer(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "");
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return bytes.buffer;
}

export function base64url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
