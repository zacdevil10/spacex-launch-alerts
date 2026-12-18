import type { Launch } from "./model";
import type { LastPoll } from "./schedule";

const DAY_MS = 86_400_000;

interface LaunchRow {
  id: string;
  name: string;
  net: string;
  net_precision: number | null;
  status: number;
  rocket_config_id: number | null;
}

export interface RecentAlert {
  launch_id: string;
  type: string;
  net: string;
  topic: string | null;
  created_at: string;
  sent_at: string | null;
  error: string | null;
}

export interface UnsentAlert {
  launch_id: string;
  type: string;
  net: string;
  topic: string;
  payload: string;
}

export interface AlertRecord {
  launchId: string;
  type: string;
  net: string;
  topic: string | null;
  payload: string;
}

/** D1 access. All times are stored as ISO 8601 UTC strings. */
export class Store {
  constructor(private readonly db: D1Database) {}

  async loadLaunches(): Promise<Map<string, Launch>> {
    const { results } = await this.db
      .prepare("SELECT id, name, net, net_precision, status, rocket_config_id FROM launches")
      .all<LaunchRow>();
    return new Map(
      results.map((r) => [
        r.id,
        {
          id: r.id,
          name: r.name,
          net: r.net,
          netPrecision: r.net_precision,
          status: r.status,
          rocketConfigId: r.rocket_config_id,
        },
      ]),
    );
  }

  /** Replaces the stored launches with the ones just fetched. */
  async saveLaunches(launches: Launch[], now: number): Promise<void> {
    const at = iso(now);
    const upsert = this.db.prepare(
      `INSERT INTO launches (id, name, net, net_precision, status, rocket_config_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, net = excluded.net,
         net_precision = excluded.net_precision, status = excluded.status,
         rocket_config_id = excluded.rocket_config_id, updated_at = excluded.updated_at`,
    );
    await this.db.batch([
      ...launches.map((l) => upsert.bind(l.id, l.name, l.net, l.netPrecision, l.status, l.rocketConfigId, at)),
      // Anything not in this response has launched more than a day ago or left the list.
      this.db.prepare("DELETE FROM launches WHERE updated_at < ?").bind(at),
    ]);
  }

  async lastPoll(): Promise<LastPoll | null> {
    const row = await this.db
      .prepare("SELECT at, http_status, retry_after_seconds FROM polls ORDER BY id DESC LIMIT 1")
      .first<{ at: string; http_status: number; retry_after_seconds: number | null }>();
    return row
      ? { at: Date.parse(row.at), httpStatus: row.http_status, retryAfterSeconds: row.retry_after_seconds }
      : null;
  }

  async recordPoll(
    now: number,
    httpStatus: number,
    retryAfterSeconds: number | null,
    launches: number | null,
  ): Promise<void> {
    await this.db
      .prepare("INSERT INTO polls (at, http_status, retry_after_seconds, launches) VALUES (?, ?, ?, ?)")
      .bind(iso(now), httpStatus, retryAfterSeconds, launches)
      .run();
  }

  /** Records an alert. Returns false if the same alert was already recorded. */
  async recordAlert(alert: AlertRecord, now: number, sent: boolean): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT OR IGNORE INTO alerts (launch_id, type, net, topic, payload, created_at, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(alert.launchId, alert.type, alert.net, alert.topic, alert.payload, iso(now), sent ? iso(now) : null)
      .run();
    return result.meta.changes > 0;
  }

  /** Alerts with a topic that haven't been sent, oldest first, created since [since]. */
  async unsentAlerts(since: number): Promise<UnsentAlert[]> {
    const { results } = await this.db
      .prepare(
        `SELECT launch_id, type, net, topic, payload FROM alerts
         WHERE sent_at IS NULL AND error IS NULL AND topic IS NOT NULL AND created_at >= ?
         ORDER BY created_at`,
      )
      .bind(iso(since))
      .all<UnsentAlert>();
    return results;
  }

  async markSent(alert: Pick<UnsentAlert, "launch_id" | "type" | "net">, now: number): Promise<void> {
    await this.db
      .prepare("UPDATE alerts SET sent_at = ? WHERE launch_id = ? AND type = ? AND net = ?")
      .bind(iso(now), alert.launch_id, alert.type, alert.net)
      .run();
  }

  async markFailed(alert: Pick<UnsentAlert, "launch_id" | "type" | "net">, error: string): Promise<void> {
    await this.db
      .prepare("UPDATE alerts SET error = ? WHERE launch_id = ? AND type = ? AND net = ?")
      .bind(error.slice(0, 500), alert.launch_id, alert.type, alert.net)
      .run();
  }

  async getCached(key: string, now: number): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT value FROM cache WHERE key = ? AND expires_at > ?")
      .bind(key, iso(now))
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async putCached(key: string, value: string, expiresAt: number): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
      )
      .bind(key, value, iso(expiresAt))
      .run();
  }

  async deleteCached(key: string): Promise<void> {
    await this.db.prepare("DELETE FROM cache WHERE key = ?").bind(key).run();
  }

  /** Keeps 30 days of polls and 90 days of alerts. */
  async prune(now: number): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM polls WHERE at < ?").bind(iso(now - 30 * DAY_MS)),
      this.db.prepare("DELETE FROM alerts WHERE created_at < ?").bind(iso(now - 90 * DAY_MS)),
    ]);
  }

  async pollStats(
    now: number,
    days: number,
  ): Promise<{ polls: number; throttled: number; failed: number; lastSuccess: string | null }> {
    const since = iso(now - days * DAY_MS);
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS polls,
                SUM(CASE WHEN http_status = 429 THEN 1 ELSE 0 END) AS throttled,
                SUM(CASE WHEN http_status <> 200 THEN 1 ELSE 0 END) AS failed,
                (SELECT MAX(at) FROM polls WHERE http_status = 200) AS last_success
         FROM polls WHERE at >= ?`,
      )
      .bind(since)
      .first<{ polls: number; throttled: number | null; failed: number | null; last_success: string | null }>();
    return {
      polls: row?.polls ?? 0,
      throttled: row?.throttled ?? 0,
      failed: row?.failed ?? 0,
      lastSuccess: row?.last_success ?? null,
    };
  }

  /**
   * Whether polling is stuck: nothing has succeeded since [since], and polling started before
   * then. Reads only the recent rows through the polls_at index, so it can run every minute.
   */
  async pollHealth(since: number): Promise<{
    stale: boolean;
    recentPolls: number;
    recentThrottled: number;
    lastStatus: number | null;
    lastSuccess: string | null;
  }> {
    const { results } = await this.db
      .prepare("SELECT http_status FROM polls WHERE at >= ? ORDER BY at")
      .bind(iso(since))
      .all<{ http_status: number }>();
    const healthy = {
      stale: false,
      recentPolls: results.length,
      recentThrottled: 0,
      lastStatus: null,
      lastSuccess: null,
    };
    if (results.some((r) => r.http_status === 200)) return healthy;
    // A Worker that has only just started polling isn't stuck yet.
    const older = await this.db.prepare("SELECT 1 AS found FROM polls WHERE at < ? LIMIT 1").bind(iso(since)).first();
    if (!older) return healthy;
    const success = await this.db
      .prepare("SELECT at FROM polls WHERE at < ? AND http_status = 200 ORDER BY at DESC LIMIT 1")
      .bind(iso(since))
      .first<{ at: string }>();
    return {
      stale: true,
      recentPolls: results.length,
      recentThrottled: results.filter((r) => r.http_status === 429).length,
      lastStatus: results.at(-1)?.http_status ?? null,
      lastSuccess: success?.at ?? null,
    };
  }

  /**
   * Alerts created since [since] that FCM rejected, or that were still unsent when the retry
   * window ran out (created before [givenUpBefore]).
   */
  async failedAlerts(since: number, givenUpBefore: number): Promise<{ count: number; lastError: string | null }> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count, MAX(error) AS last_error FROM alerts
         WHERE created_at >= ? AND topic IS NOT NULL
           AND (error IS NOT NULL OR (sent_at IS NULL AND created_at < ?))`,
      )
      .bind(iso(since), iso(givenUpBefore))
      .first<{ count: number; last_error: string | null }>();
    return { count: row?.count ?? 0, lastError: row?.last_error ?? null };
  }

  async recentAlerts(limit: number): Promise<RecentAlert[]> {
    const { results } = await this.db
      .prepare(
        "SELECT launch_id, type, net, topic, created_at, sent_at, error FROM alerts ORDER BY created_at DESC LIMIT ?",
      )
      .bind(limit)
      .all<RecentAlert>();
    return results;
  }
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}
