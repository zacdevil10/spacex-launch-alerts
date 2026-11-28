import type { Env } from "./env";
import { tick } from "./run";
import { status } from "./status";

export default {
  async scheduled(controller, env, ctx): Promise<void> {
    ctx.waitUntil(tick(env, controller.scheduledTime));
  },

  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/status") {
      return status(env, Date.now());
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
