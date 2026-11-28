export interface Env {
  DB: D1Database;
  /** "true" logs and records alerts without sending them. */
  DRY_RUN: string;
  /** Launch Library base URL, ending in a slash, for example https://ll.thespacedevs.com/2.3.0/ */
  LL_BASE_URL: string;
  /** Put in front of every topic name. "staging-" in staging, "" in production. */
  TOPIC_PREFIX: string;
  /** Optional Launch Library API key, set with `wrangler secret put LL_API_KEY`. */
  LL_API_KEY?: string;
  /**
   * The Firebase service account key file's JSON, set with `wrangler secret put FCM_SERVICE_ACCOUNT`.
   * Needed to send. Without it the Worker records alerts but can't send them.
   */
  FCM_SERVICE_ACCOUNT?: string;
  /** Shared secret for POST /test, set with `wrangler secret put TEST_SECRET`. Unset turns /test off. */
  TEST_SECRET?: string;
}
