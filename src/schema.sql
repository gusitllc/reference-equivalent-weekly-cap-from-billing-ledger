-- schema.sql — illustrative relational shape for the disclosed mechanism.
-- Clean-room; no proprietary DDL. PostgreSQL dialect. The load-bearing ideas:
--   (1) ONE append-only fact table bills the customer AND is the sole source
--       from which the utilization cap is computed;
--   (2) a PARTIAL UNIQUE INDEX makes the metered debit exactly-once;
--   (3) the cap "currency" is a QUERY-TIME CASE aggregation — no counter table.

-- ── The single source of truth: append-only metered usage / billing telemetry ──
CREATE TABLE metered_usage (
  id              BIGSERIAL PRIMARY KEY,
  account_id      UUID        NOT NULL,
  seat_id         UUID        NOT NULL,
  surface         TEXT        NOT NULL,               -- e.g. 'terminal' | 'voice'
  model           TEXT        NOT NULL,               -- heterogeneous model id
  tokens_in       BIGINT      NOT NULL DEFAULT 0,
  tokens_out      BIGINT      NOT NULL DEFAULT 0,
  billed_minor    BIGINT      NOT NULL DEFAULT 0,     -- retail charge, minor units
  source_event_id TEXT,                               -- caller's stable turn id
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Exactly-once guard: a retried turn with the same (account, source_event_id)
-- conflicts here, so ON CONFLICT DO NOTHING inserts no row → no debit → no cap
-- draw. This is what makes limit + invoice + meter share ONE tamper-consistent
-- fact and makes retries safe.
CREATE UNIQUE INDEX ux_usage_source_event
  ON metered_usage (account_id, source_event_id)
  WHERE source_event_id IS NOT NULL;

CREATE INDEX ix_usage_account_time ON metered_usage (account_id, created_at);

-- ── The cap "currency", computed ON DEMAND from the billing table itself. ──
-- Base-equivalent tokens = SUM((in+out) * per-model drain weight), where the
-- weight is pinned to the provider OUTPUT-price ratio vs the base model. The
-- CASE literals below are illustrative (base 1x / mid 3x / top 5x); the real
-- weights are config-driven and the caps are [WITHHELD — trade secret].
--
--   SELECT COALESCE(SUM(
--            (tokens_in + tokens_out) *
--            CASE model
--              WHEN 'mid-model' THEN 3
--              WHEN 'top-model' THEN 5
--              ELSE 1
--            END), 0)::bigint AS base_equiv,
--          date_trunc('week', now())                     AS week_start,
--          date_trunc('week', now()) + interval '7 days' AS week_reset
--     FROM metered_usage
--    WHERE account_id = $1
--      AND created_at >= date_trunc('week', now());
--
-- Because the weight map lives in the QUERY (not in a stored per-row counter),
-- the SAME rows re-aggregate under new weights when prices change — historical
-- re-derivability with no data migration.

-- ── The wallet the same debit path updates (fail-closed at zero). ──
CREATE TABLE wallets (
  account_id    UUID PRIMARY KEY,
  balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
