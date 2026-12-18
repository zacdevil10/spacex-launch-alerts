import type { ServiceAccount } from "../src/fcm";

/** A throwaway service account with a freshly generated key. */
export async function fakeServiceAccount(): Promise<{ account: ServiceAccount; publicKey: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  let binary = "";
  for (const b of der) binary += String.fromCharCode(b);
  const body = btoa(binary)
    .match(/.{1,64}/g)!
    .join("\n");
  return {
    account: {
      project_id: "spacex-test",
      client_email: "alerts@spacex-test.iam.gserviceaccount.com",
      private_key: `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`,
    },
    publicKey: pair.publicKey,
  };
}

export interface FakeGoogle {
  fetch: typeof fetch;
  tokenRequests: number;
  messages: { url: string; auth: string | null; body: any }[];
  /** Status codes for the next FCM sends, in order. Defaults to 200. */
  fcmStatuses: number[];
}

/** Stands in for Google's token endpoint and FCM. Anything else is passed to [fallback]. */
export function fakeGoogle(fallback?: typeof fetch): FakeGoogle {
  const google: FakeGoogle = {
    tokenRequests: 0,
    messages: [],
    fcmStatuses: [],
    // Like the Workers runtime's fetch, it refuses to be called as a method of another object.
    fetch: async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      const request = new Request(input, init);
      if (request.url === "https://oauth2.googleapis.com/token") {
        google.tokenRequests++;
        return Response.json({ access_token: `token-${google.tokenRequests}`, expires_in: 3599, token_type: "Bearer" });
      }
      if (request.url.startsWith("https://fcm.googleapis.com/")) {
        google.messages.push({
          url: request.url,
          auth: request.headers.get("Authorization"),
          body: await request.json(),
        });
        const status = google.fcmStatuses.shift() ?? 200;
        return status === 200
          ? Response.json({ name: "projects/spacex-test/messages/1" })
          : new Response("error", { status });
      }
      if (fallback) return fallback(input, init);
      throw new Error(`unexpected request to ${request.url}`);
    } as typeof fetch,
  };
  return google;
}
