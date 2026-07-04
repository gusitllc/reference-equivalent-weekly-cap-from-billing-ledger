/**
 * store.js — clean-room, in-memory emulation of the billing-telemetry store.
 *
 * This is illustrative reference code for a DEFENSIVE PUBLICATION. It contains no
 * proprietary code, no credentials, and no network calls. It models the ONE table
 * that matters for the disclosed mechanism: an append-only, idempotent
 * `metered_usage` fact table that (a) bills the customer, (b) drives the customer
 * usage meter, and (c) is the sole source from which the weekly utilization cap is
 * computed on demand. There is deliberately NO separate rate-limit counter store.
 *
 * A production system replaces this Map-backed store with a relational table plus
 * a PARTIAL UNIQUE INDEX and a query-time CASE aggregation (see schema.sql). The
 * method signatures are the injectable seam the core mechanism depends on.
 */

/** Milliseconds in the aggregation window. Weekly here; the window bound is a
 *  parameter of the mechanism, not a constant of it. */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Start of the ISO week (Monday 00:00 UTC) containing `ts`. Mirrors the
 *  production `date_trunc('week', now())` bound used by the SQL aggregation. */
export function isoWeekStart(ts) {
  const d = new Date(ts);
  const day = (d.getUTCDay() + 6) % 7; // 0 = Monday
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * 24 * 60 * 60 * 1000;
  return monday;
}

export function createStore({ now = () => Date.now() } = {}) {
  // ── The append-only fact table. Each row is exactly one metered turn. ──
  // Rows are NEVER updated in a way that changes their token counts or model;
  // this is the tamper-consistent source of truth shared by limit + invoice.
  const meteredUsage = [];
  // Emulates the production PARTIAL UNIQUE INDEX (account_id, source_event_id)
  // WHERE source_event_id IS NOT NULL — the exactly-once guard.
  const idempotencyIndex = new Set();
  // Customer wallets, integer minor units (e.g. euro-cents) to avoid float drift.
  const wallets = new Map();

  const idemKey = (accountId, sourceEventId) => `${accountId} ${sourceEventId}`;

  return {
    /** Provision a wallet with an opening balance (minor units). */
    openWallet(accountId, openingBalanceMinor = 0) {
      wallets.set(accountId, { balanceMinor: Number(openingBalanceMinor) | 0 });
      return wallets.get(accountId);
    },

    getWallet(accountId) {
      return wallets.get(accountId) || null;
    },

    /**
     * ATOMIC + IDEMPOTENT metered turn: the usage INSERT is attempted FIRST and
     * GATES the debit. A retry carrying the same sourceEventId conflicts with the
     * idempotency index, inserts no row, and therefore performs no debit and adds
     * no draw to the weekly cap — charged and drained EXACTLY ONCE.
     *
     * Returns { ok, duplicate, billed, balanceMinor } or an error object.
     */
    meteredDebitTurn({ accountId, seatId, model, tokensIn = 0, tokensOut = 0,
      billedMinor = 0, sourceEventId } = {}) {
      if (!accountId || !seatId || !sourceEventId) return { ok: false, error: 'bad_request' };
      const wallet = wallets.get(accountId);
      if (!wallet) return { ok: false, error: 'no_wallet' };
      if (!(billedMinor > 0)) return { ok: false, error: 'amount_invalid' };

      const k = idemKey(accountId, sourceEventId);
      if (idempotencyIndex.has(k)) {
        // Duplicate turn (retry) — already recorded and charged on the first call.
        return { ok: true, duplicate: true, billed: false, balanceMinor: wallet.balanceMinor };
      }
      // Fail-closed at zero: never let a metered call push the balance negative.
      if (wallet.balanceMinor < billedMinor) {
        return { ok: false, error: 'insufficient_funds', balanceMinor: wallet.balanceMinor };
      }
      // Commit the fact row (usage) and the debit together. In SQL this is one
      // transaction; the usage row is the gate, the debit is downstream.
      idempotencyIndex.add(k);
      const ts = now();
      meteredUsage.push({
        id: meteredUsage.length + 1,
        accountId,
        seatId,
        surface: 'terminal',
        model: String(model),
        tokensIn: Math.max(0, Math.round(tokensIn)),
        tokensOut: Math.max(0, Math.round(tokensOut)),
        billedMinor: Math.round(billedMinor),
        sourceEventId: String(sourceEventId),
        createdAt: ts,
      });
      wallet.balanceMinor -= Math.round(billedMinor);
      return { ok: true, duplicate: false, billed: true, balanceMinor: wallet.balanceMinor };
    },

    /**
     * THE CORE READ. Compute the current-window utilization in BASE-EQUIVALENT
     * tokens directly from the billing table, by summing (tokensIn + tokensOut)
     * multiplied by each row's model drain weight. This is the query-time SQL
     * CASE aggregation — no stored counter is read or written.
     *
     * Because `weights` is passed in (not baked into any row), the SAME rows can
     * be re-aggregated under a different weight map — the historical
     * re-derivability property when provider prices change.
     */
    weeklyEquivalent(accountId, weights, at = now()) {
      const weekStart = isoWeekStart(at);
      let equiv = 0;
      let rawTokens = 0;
      let calls = 0;
      for (const row of meteredUsage) {
        if (row.accountId !== accountId) continue;
        if (row.createdAt < weekStart) continue;
        const w = Number(weights[row.model]);
        // Unknown model must not silently count as zero draw; default to base (1).
        const weight = Number.isFinite(w) && w > 0 ? w : 1;
        const rowTokens = row.tokensIn + row.tokensOut;
        equiv += rowTokens * weight;
        rawTokens += rowTokens;
        calls += 1;
      }
      return {
        equiv,
        rawTokens,
        calls,
        weekStart,
        weekReset: weekStart + WEEK_MS,
      };
    },

    /** Read-only view of the raw fact rows (for the customer usage page / audit). */
    listUsage(accountId) {
      return meteredUsage.filter((r) => r.accountId === accountId).map((r) => ({ ...r }));
    },
  };
}
