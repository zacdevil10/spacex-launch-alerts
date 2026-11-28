-- Short-lived values, such as the Google access token for FCM, so each run doesn't sign a new JWT.
CREATE TABLE cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Set when FCM rejected an alert in a way retrying won't fix, so it isn't retried.
ALTER TABLE alerts ADD COLUMN error TEXT;

CREATE INDEX alerts_unsent ON alerts (sent_at, created_at);
