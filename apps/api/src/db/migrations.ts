/**
 * SQLite schema. Migrations are append-only: never edit a shipped migration,
 * add a new one with the next id.
 */
export interface Migration {
  readonly id: number;
  readonly name: string;
  readonly sql: string;
}

export const migrations: readonly Migration[] = [
  {
    id: 1,
    name: "initial_schema",
    sql: `
CREATE TABLE routes (
  id                TEXT PRIMARY KEY,
  author_token_hash TEXT NOT NULL,
  current_version   INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','REVOKED')),
  pending_reports   INTEGER NOT NULL DEFAULT 0,
  -- optimistic concurrency: incremented on every mutation of the route
  revision          INTEGER NOT NULL DEFAULT 1,
  revoked_at        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE route_versions (
  id             TEXT PRIMARY KEY,
  route_id       TEXT NOT NULL REFERENCES routes(id),
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  payload        TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('CURRENT','SUPERSEDED')),
  published_at   TEXT NOT NULL,
  UNIQUE (route_id, version_number)
);
CREATE INDEX idx_route_versions_route ON route_versions (route_id, version_number DESC);
-- At most one CURRENT version per route.
CREATE UNIQUE INDEX idx_route_versions_one_current
  ON route_versions (route_id) WHERE status = 'CURRENT';

-- Published versions are immutable: only status may change, and only CURRENT -> SUPERSEDED.
CREATE TRIGGER trg_route_versions_immutable
BEFORE UPDATE ON route_versions
WHEN NEW.id IS NOT OLD.id
  OR NEW.route_id IS NOT OLD.route_id
  OR NEW.version_number IS NOT OLD.version_number
  OR NEW.payload IS NOT OLD.payload
  OR NEW.published_at IS NOT OLD.published_at
  OR NOT (OLD.status = NEW.status OR (OLD.status = 'CURRENT' AND NEW.status = 'SUPERSEDED'))
BEGIN
  SELECT RAISE(ABORT, 'route_versions rows are immutable');
END;

CREATE TRIGGER trg_route_versions_no_delete
BEFORE DELETE ON route_versions
BEGIN
  SELECT RAISE(ABORT, 'route_versions rows cannot be deleted');
END;

CREATE TABLE capability_tokens (
  id              TEXT PRIMARY KEY,
  route_id        TEXT NOT NULL REFERENCES routes(id),
  token_hash      TEXT NOT NULL UNIQUE,
  capability_type TEXT NOT NULL CHECK (capability_type IN ('AUTHOR','RECIPIENT')),
  expires_at      TEXT,
  revoked_at      TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_capability_tokens_route ON capability_tokens (route_id, capability_type);

CREATE TABLE reports (
  id                TEXT PRIMARY KEY,
  route_id          TEXT NOT NULL REFERENCES routes(id),
  route_version     INTEGER NOT NULL,
  checkpoint_index  INTEGER NOT NULL CHECK (checkpoint_index >= 0),
  report_type       TEXT NOT NULL CHECK (report_type IN ('MISSING_LANDMARK','CHANGED_LANDMARK','BLOCKED_PATH')),
  note              TEXT,
  status            TEXT NOT NULL CHECK (status IN ('OPEN','SUPERSEDED','RESOLVED')),
  occurrence_count  INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
  reporter_ids      TEXT NOT NULL DEFAULT '[]',
  -- set once when the 3rd occurrence has notified the author
  author_notified_at TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
-- Dedup lookup: (route_id, route_version, checkpoint_index, report_type) within 48 hours.
CREATE INDEX idx_reports_dedup
  ON reports (route_id, route_version, checkpoint_index, report_type, updated_at);
CREATE INDEX idx_reports_route_status ON reports (route_id, status);

-- Idempotency keys for retried writes (offline report sync, publish retries).
CREATE TABLE idempotency_keys (
  key           TEXT NOT NULL,
  route_id      TEXT NOT NULL REFERENCES routes(id),
  scope         TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  status_code   INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (route_id, scope, key)
);
`,
  },

  {
    id: 2,
    name: "idempotency_scope_key_unique",
    // One stored outcome per (scope, key) so a retried create/publish cannot run twice. `key` holds
    // the SHA-256 of the client's Idempotency-Key, never the raw value.
    sql: `
CREATE UNIQUE INDEX idx_idempotency_scope_key ON idempotency_keys (scope, key);
`,
  },

  {
    id: 3,
    name: "reports_dismissed_status_and_resolution_note",
    // SQLite cannot alter a CHECK constraint, so the reports table is rebuilt to allow the
    // DISMISSED status and to add `resolution_note` (the author's justification). Nothing
    // references reports, so the rebuild is safe with foreign keys on.
    sql: `
CREATE TABLE reports_new (
  id                TEXT PRIMARY KEY,
  route_id          TEXT NOT NULL REFERENCES routes(id),
  route_version     INTEGER NOT NULL,
  checkpoint_index  INTEGER NOT NULL CHECK (checkpoint_index >= 0),
  report_type       TEXT NOT NULL CHECK (report_type IN ('MISSING_LANDMARK','CHANGED_LANDMARK','BLOCKED_PATH')),
  note              TEXT,
  status            TEXT NOT NULL CHECK (status IN ('OPEN','SUPERSEDED','RESOLVED','DISMISSED')),
  occurrence_count  INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
  reporter_ids      TEXT NOT NULL DEFAULT '[]',
  author_notified_at TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  resolution_note   TEXT
);
INSERT INTO reports_new (id, route_id, route_version, checkpoint_index, report_type, note, status,
                         occurrence_count, reporter_ids, author_notified_at, created_at, updated_at)
  SELECT id, route_id, route_version, checkpoint_index, report_type, note, status,
         occurrence_count, reporter_ids, author_notified_at, created_at, updated_at
  FROM reports;
DROP TABLE reports;
ALTER TABLE reports_new RENAME TO reports;
CREATE INDEX idx_reports_dedup
  ON reports (route_id, route_version, checkpoint_index, report_type, updated_at);
CREATE INDEX idx_reports_route_status ON reports (route_id, status);
`,
  },

  {
    id: 4,
    name: "ai_usage_ledger_and_cache",
    // Usage ledger for AI spend control (Requirement 26) and a text-hash response cache. Amounts are
    // US dollars rounded to 6 decimals by the ledger. `ip_hash` is a hash, never a raw address.
    sql: `
CREATE TABLE ai_usage (
  id            TEXT PRIMARY KEY,
  created_at    TEXT NOT NULL,
  day           TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  model         TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('RESERVED','SETTLED','RELEASED')),
  reserved_usd  REAL NOT NULL CHECK (reserved_usd >= 0),
  actual_usd    REAL NOT NULL DEFAULT 0 CHECK (actual_usd >= 0),
  input_tokens  INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  ip_hash       TEXT
);
CREATE INDEX idx_ai_usage_day ON ai_usage (day);
CREATE INDEX idx_ai_usage_status ON ai_usage (status, created_at);

CREATE TABLE ai_cache (
  request_hash  TEXT PRIMARY KEY,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  response_json TEXT NOT NULL
);
`,
  },

  {
    id: 5,
    name: "geo_discovery_quota_cache",
    // Geo_Proxy quota counters (global, per hashed IP, per hashed device id), response cache, and the
    // author-secret hash on idempotency keys. Additive only. ip_hash and device_hash are SHA-256
    // hashes (or the fixed 'unknown' bucket), never raw values.
    sql: `
CREATE TABLE geo_usage (
  day      TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, endpoint)
);

CREATE TABLE geo_usage_ip (
  day     TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, ip_hash)
);

CREATE TABLE geo_usage_device (
  day         TEXT NOT NULL,
  device_hash TEXT NOT NULL,
  count       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, device_hash)
);

CREATE TABLE geo_cache (
  key           TEXT PRIMARY KEY,
  expires_at    TEXT NOT NULL,
  response_json TEXT NOT NULL
);
CREATE INDEX idx_geo_cache_expires ON geo_cache (expires_at);

ALTER TABLE idempotency_keys ADD COLUMN author_token_hash TEXT;
`,
  },
];