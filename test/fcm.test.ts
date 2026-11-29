import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { FcmClient, parseServiceAccount, signJwt } from "../src/fcm";
import { Store } from "../src/store";
import { fakeGoogle, fakeServiceAccount } from "./fakeGoogle";

const NOW = Date.parse("2026-12-01T12:00:00Z");

function decodePart(part: string) {
  return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
}

describe("signJwt", () => {
  it("signs an RS256 token Google will accept for FCM", async () => {
    const { account, publicKey } = await fakeServiceAccount();
    const jwt = await signJwt(account, NOW);
    const [header, claims, signature] = jwt.split(".");

    expect(decodePart(header)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(decodePart(claims)).toEqual({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: NOW / 1000,
      exp: NOW / 1000 + 3600,
    });
    const sig = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      sig,
      new TextEncoder().encode(`${header}.${claims}`),
    );
    expect(valid).toBe(true);
  });

  it("accepts a key with escaped newlines, as pasted on one line", async () => {
    const { account } = await fakeServiceAccount();
    const oneLine = { ...account, private_key: account.private_key.replace(/\n/g, "\\n") };
    await expect(signJwt(oneLine, NOW)).resolves.toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
  });
});

describe("FcmClient", () => {
  it("sends a data-only, high-priority message to the topic", async () => {
    const { account } = await fakeServiceAccount();
    const google = fakeGoogle();
    const result = await new FcmClient(account, new Store(env.DB), google.fetch).sendToTopic(
      "staging-all-t1h",
      { v: "1", type: "reminder" },
      3600,
      NOW,
    );

    expect(result).toEqual({ ok: true });
    expect(google.messages).toEqual([
      {
        url: "https://fcm.googleapis.com/v1/projects/spacex-test/messages:send",
        auth: "Bearer token-1",
        body: {
          message: {
            topic: "staging-all-t1h",
            data: { v: "1", type: "reminder" },
            android: { priority: "HIGH", ttl: "3600s" },
          },
        },
      },
    ]);
  });

  it("reuses the access token across runs until it nears expiry", async () => {
    const { account } = await fakeServiceAccount();
    const google = fakeGoogle();
    const store = new Store(env.DB);
    await new FcmClient(account, store, google.fetch).sendToTopic("t", {}, 60, NOW);
    await new FcmClient(account, store, google.fetch).sendToTopic("t", {}, 60, NOW + 50 * 60_000);
    expect(google.tokenRequests).toBe(1);
    await new FcmClient(account, store, google.fetch).sendToTopic("t", {}, 60, NOW + 56 * 60_000);
    expect(google.tokenRequests).toBe(2);
  });

  it("doesn't reuse another service account's token after the key changes", async () => {
    const { account } = await fakeServiceAccount();
    const other = {
      ...account,
      project_id: "spacex-other",
      client_email: "alerts@spacex-other.iam.gserviceaccount.com",
    };
    const google = fakeGoogle();
    const store = new Store(env.DB);
    await new FcmClient(account, store, google.fetch).sendToTopic("t", {}, 60, NOW);
    await new FcmClient(other, store, google.fetch).sendToTopic("t", {}, 60, NOW + 60_000);
    expect(google.tokenRequests).toBe(2);
    expect(google.messages.map((m) => m.auth)).toEqual(["Bearer token-1", "Bearer token-2"]);
  });

  it("gets a new token and retries once after a 401", async () => {
    const { account } = await fakeServiceAccount();
    const google = fakeGoogle();
    google.fcmStatuses = [401, 200];
    const result = await new FcmClient(account, new Store(env.DB), google.fetch).sendToTopic("t", {}, 60, NOW);
    expect(result).toEqual({ ok: true });
    expect(google.messages.map((m) => m.auth)).toEqual(["Bearer token-1", "Bearer token-2"]);
  });

  it("says whether a failure is worth retrying", async () => {
    const { account } = await fakeServiceAccount();
    const google = fakeGoogle();
    google.fcmStatuses = [503, 400];
    const client = new FcmClient(account, new Store(env.DB), google.fetch);
    expect(await client.sendToTopic("t", {}, 60, NOW)).toMatchObject({ ok: false, status: 503, retry: true });
    expect(await client.sendToTopic("t", {}, 60, NOW)).toMatchObject({ ok: false, status: 400, retry: false });
  });
});

describe("parseServiceAccount", () => {
  it("needs a project id, client email and private key", () => {
    expect(parseServiceAccount(undefined)).toBeNull();
    expect(parseServiceAccount("not json")).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ project_id: "p" }))).toBeNull();
    expect(
      parseServiceAccount(JSON.stringify({ project_id: "p", client_email: "e", private_key: "k" })),
    ).not.toBeNull();
  });
});
