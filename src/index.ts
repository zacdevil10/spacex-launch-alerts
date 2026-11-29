import type { Env } from "./env";
import { reportHealth } from "./health";
import { tick } from "./run";
import { status } from "./status";
import { testSend } from "./testSend";

export default {
  async scheduled(controller, env, ctx): Promise<void> {
    // The health check runs even when the tick itself throws.
    ctx.waitUntil(tick(env, controller.scheduledTime).finally(() => reportHealth(env, controller.scheduledTime)));
  },

  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/status") return status(env, Date.now());
    if (request.method === "POST" && url.pathname === "/test") return testSend(request, env, Date.now());
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
