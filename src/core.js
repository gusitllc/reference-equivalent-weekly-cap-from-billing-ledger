/**
 * core.js — the disclosed mechanism, provider- and framework-agnostic.
 *
 * Reference-Model-Equivalent Weekly Utilization Cap Computed Directly from the
 * Billing Ledger. Two pure functions and one preflight gate:
 *
 *   1. deriveDrainWeights() — normalize heterogeneous model usage onto a single
 *      "base-equivalent token" currency by PINNING each model's drain weight to
 *      the ratio of its provider OUTPUT price to the base model's output price.
 *
 *   2. preflightWeeklyCap() — BEFORE spending on a call, compute the account's
 *      current-window equivalent usage from the billing table (via the injected
 *      store) and refuse (HTTP-429-shaped) when it meets/exceeds the tier cap,
 *      returning used / cap / reset_at so the client can back off precisely.
 *
 *   3. settleTurn() — after a completed call, record + debit EXACTLY ONCE keyed
 *      on a caller-supplied idempotency id, so a retried turn cannot double-drain
 *      the cap (the cap draw and the invoice are the same fact row).
 *
 * No LLM SDK, no DB driver, no secrets. The store is injected (see store.js).
 */

/**
 * Derive per-model drain weights from provider prices, pinned to the OUTPUT-price
 * ratio against a base model. Output price is used because it dominates cost for
 * generative turns; the choice of anchor is a parameter, not a constant.
 *
 * @param {Object<string,{out:number}>} prices  output price per unit, per model
 * @param {string} baseModel  the model whose weight is defined as 1.0
 * @returns {Object<string,number>} weight map (baseModel === 1.0)
 */
export function deriveDrainWeights(prices, baseModel) {
  const base = prices[baseModel];
  if (!base || !(base.out > 0)) throw new Error('base model output price required');
  const weights = {};
  for (const [model, p] of Object.entries(prices)) {
    if (!p || !(p.out > 0)) continue;
    weights[model] = p.out / base.out;
  }
  return weights;
}

/**
 * Preflight the weekly cap for one account/seat BEFORE any spend.
 *
 * @returns {{allowed:boolean, status?:number, error?:string,
 *            used:number, cap:number, resetAt:number}}
 *   allowed=false carries the HTTP 429 shape: { used, cap, resetAt }.
 */
export function preflightWeeklyCap({ store, accountId, seatType, caps, weights, at }) {
  const cap = Number(caps[seatType] != null ? caps[seatType] : caps.default);
  const wk = store.weeklyEquivalent(accountId, weights, at);
  const used = wk.equiv;
  if (used >= cap) {
    return { allowed: false, status: 429, error: 'weekly_limit', used, cap, resetAt: wk.weekReset };
  }
  return { allowed: true, used, cap, resetAt: wk.weekReset };
}

/**
 * Settle a completed turn: record the metered fact + debit the wallet exactly
 * once. `sourceEventId` is the caller's stable turn id (stable across retries).
 * The store enforces idempotency; a duplicate returns billed=false and does not
 * add to the cap. `priceTurnMinor` maps token usage to the retail charge.
 */
export function settleTurn({ store, accountId, seatId, model, tokensIn, tokensOut,
  sourceEventId, priceTurnMinor }) {
  const billedMinor = priceTurnMinor(tokensIn, tokensOut, model);
  return store.meteredDebitTurn({
    accountId, seatId, model, tokensIn, tokensOut, billedMinor, sourceEventId,
  });
}

/**
 * Convenience: this turn's marginal draw on the weekly cap, in base-equivalent
 * tokens. Reported to the client alongside the post-turn `used` figure so the UI
 * meter matches the server's authoritative aggregation exactly.
 */
export function turnEquivalent(tokensIn, tokensOut, model, weights) {
  const w = Number(weights[model]);
  const weight = Number.isFinite(w) && w > 0 ? w : 1;
  return (tokensIn + tokensOut) * weight;
}
