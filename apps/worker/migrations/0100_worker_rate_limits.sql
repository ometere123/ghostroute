-- Worker-only migration (hand-written, not generated). Numbered 0100+ so it sorts after every shared
-- migration (0001-0099) produced by scripts/gen-d1-migrations.mjs.
--
-- Fixed-window rate limit counters, used when no Cloudflare Rate Limiting binding is configured.
-- `bucket` is "<limiter>:<hashed client key>:<window index>". The key is a truncated SHA-256 of the
-- client address, never the address itself. Expired buckets are deleted as new windows start.
CREATE TABLE worker_rate_limits (
  bucket     TEXT PRIMARY KEY,
  count      INTEGER NOT NULL,
  window_end INTEGER NOT NULL
);
CREATE INDEX idx_worker_rate_limits_window_end ON worker_rate_limits (window_end);
