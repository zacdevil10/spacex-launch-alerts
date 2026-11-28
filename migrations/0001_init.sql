-- The last state seen for each upcoming launch.
CREATE TABLE launches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  net TEXT NOT NULL,              -- ISO 8601 UTC
  net_precision INTEGER,          -- Launch Library net_precision id: 0 second, 1 minute, 2 hour, 5 day, 7 month...
  status INTEGER NOT NULL,        -- Launch Library status id: 1 Go, 2 TBD, 5 Hold, 8 TBC...
  rocket_config_id INTEGER,
  updated_at TEXT NOT NULL        -- when this Worker last saw it
);

-- One row per Launch Library request, for the adaptive schedule and the throttle check.
CREATE TABLE polls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  http_status INTEGER NOT NULL,   -- 0 when the request itself failed
  retry_after_seconds INTEGER,
  launches INTEGER
);
CREATE INDEX polls_at ON polls (at);

-- Every alert the Worker decided on. The primary key stops the same alert twice.
-- sent_at stays null in dry-run mode.
CREATE TABLE alerts (
  launch_id TEXT NOT NULL,
  type TEXT NOT NULL,
  net TEXT NOT NULL,
  topic TEXT,                     -- null for Plus-only changes, which are recorded but not sent yet
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  PRIMARY KEY (launch_id, type, net)
);
CREATE INDEX alerts_created_at ON alerts (created_at);
