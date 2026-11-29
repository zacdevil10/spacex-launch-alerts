import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach } from "vitest";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Each test starts with empty tables.
beforeEach(async () => {
  await env.DB.batch(["launches", "polls", "alerts", "cache"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
