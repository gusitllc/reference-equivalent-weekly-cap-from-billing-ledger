/**
 * example.js — offline, dependency-free demonstration of the disclosed mechanism.
 *
 *   node example.js
 *
 * Shows, with NO provider and NO database:
 *   A. Drain weights derived from provider OUTPUT prices (base-equivalent units).
 *   B. Heterogeneous turns (base / mid / top model) drawing the weekly cap at
 *      1x / midx / topx rates, all summed from the ONE billing table.
 *   C. A pre-call 429 carrying { used, cap, reset_at } when the cap is reached.
 *   D. A retried turn (same source_event_id) that is NOT charged and does NOT
 *      double-drain the cap.
 *   E. Historical re-derivation: the SAME rows re-aggregated under a NEW weight
 *      map when provider prices change — no stored counter to migrate.
 *
 * All magnitudes below are ILLUSTRATIVE. Production caps, retail price-per-token,
 * and any minimum-charge floor are [WITHHELD — trade secret]; only the mechanism
 * is disclosed here.
 */

import { createStore, isoWeekStart } from './store.js';
import {
  deriveDrainWeights, preflightWeeklyCap, settleTurn, turnEquivalent,
} from './core.js';

// A fixed clock so the demo is deterministic (a Wednesday).
let CLOCK = Date.UTC(2026, 6, 1, 12, 0, 0); // 2026-07-01T12:00:00Z
const now = () => CLOCK;

// ── Illustrative provider OUTPUT prices (per 1M output tokens). ──
// The RATIOS are what matter; the drain weights are pinned to them.
const PRICES = {
  'base-model': { out: 5 },
  'mid-model': { out: 15 }, // 3x base
  'top-model': { out: 25 }, // 5x base
};
const WEIGHTS = deriveDrainWeights(PRICES, 'base-model');

// ── Illustrative per-tier weekly caps, in BASE-EQUIVALENT tokens. ──
// (Real values [WITHHELD — trade secret].)
const CAPS = { starter: 60_000, pro: 180_000, default: 60_000 };

// ── Illustrative retail price map (minor units, e.g. euro-cents). ──
// (Real €/token and any min-charge floor [WITHHELD — trade secret].)
const RETAIL_MINOR_PER_1K = 1; // 1 cent / 1k tokens, flat — illustrative only
const priceTurnMinor = (tin, tout) =>
  Math.max(1, Math.round(((tin + tout) / 1000) * RETAIL_MINOR_PER_1K));

const store = createStore({ now });
const ACCOUNT = 'acct-demo';
const SEAT = 'seat-demo';
store.openWallet(ACCOUNT, 100_000); // plenty of wallet balance; the CAP binds first

const line = (s = '') => console.log(s);
const fmt = (n) => n.toLocaleString('en-US');

line('A. Drain weights pinned to provider OUTPUT-price ratios');
for (const [m, w] of Object.entries(WEIGHTS)) line(`   ${m.padEnd(12)} weight = ${w}x`);
line();

// One simulated turn: preflight the cap, "call the model" (stub), settle once.
function turn({ model, tokensIn, tokensOut, sourceEventId }) {
  const pre = preflightWeeklyCap({ store, accountId: ACCOUNT, seatType: 'starter', caps: CAPS, weights: WEIGHTS, at: now() });
  if (!pre.allowed) {
    line(`   [${model}] REFUSED ${pre.status} ${pre.error} — used ${fmt(pre.used)} / cap ${fmt(pre.cap)}, reset_at ${new Date(pre.resetAt).toISOString()}`);
    return pre;
  }
  // (a real system calls the LLM here; we use the given token counts as "usage")
  const res = settleTurn({ store, accountId: ACCOUNT, seatId: SEAT, model, tokensIn, tokensOut, sourceEventId, priceTurnMinor });
  const draw = turnEquivalent(tokensIn, tokensOut, model, WEIGHTS);
  const after = store.weeklyEquivalent(ACCOUNT, WEIGHTS, now());
  line(`   [${model}] ${res.duplicate ? 'DUPLICATE (not charged)' : 'ok'} draw +${fmt(res.duplicate ? 0 : draw)} eq → weekly used ${fmt(after.equiv)} / ${fmt(CAPS.starter)}  (billed=${res.billed})`);
  return res;
}

line('B. Heterogeneous turns drain the ONE cap at model-weighted rates');
turn({ model: 'base-model', tokensIn: 4000, tokensOut: 6000, sourceEventId: 't1' }); // 10k eq
turn({ model: 'mid-model', tokensIn: 2000, tokensOut: 4000, sourceEventId: 't2' });  // 6k*3 = 18k eq
turn({ model: 'top-model', tokensIn: 1000, tokensOut: 3000, sourceEventId: 't3' });  // 4k*5 = 20k eq
line();

line('D. Retry of t3 (same source_event_id) — no double-charge, no double-drain');
turn({ model: 'top-model', tokensIn: 1000, tokensOut: 3000, sourceEventId: 't3' });
line();

line('C. Push to the cap, then a pre-call 429 with used/cap/reset_at');
turn({ model: 'base-model', tokensIn: 6000, tokensOut: 6000, sourceEventId: 't4' }); // +12k eq → 60k, at cap
turn({ model: 'base-model', tokensIn: 500, tokensOut: 500, sourceEventId: 't5' });   // refused
line();

line('E. Provider prices change → historical re-derivation from the SAME rows');
const NEW_PRICES = { 'base-model': { out: 5 }, 'mid-model': { out: 10 }, 'top-model': { out: 20 } };
const NEW_WEIGHTS = deriveDrainWeights(NEW_PRICES, 'base-model'); // mid 2x, top 4x
const before = store.weeklyEquivalent(ACCOUNT, WEIGHTS, now()).equiv;
const after = store.weeklyEquivalent(ACCOUNT, NEW_WEIGHTS, now()).equiv;
line(`   same fact rows: old weights → ${fmt(before)} eq ; new weights → ${fmt(after)} eq`);
line(`   new weights: ${Object.entries(NEW_WEIGHTS).map(([m, w]) => `${m}=${w}x`).join(', ')}`);
line();

line('   ── Fact table (the single source of truth for limit + invoice + meter) ──');
for (const r of store.listUsage(ACCOUNT)) {
  line(`   #${r.id} ${r.model.padEnd(12)} in=${fmt(r.tokensIn)} out=${fmt(r.tokensOut)} billed=${r.billedMinor} src=${r.sourceEventId}`);
}
line(`   wallet balance now: ${store.getWallet(ACCOUNT).balanceMinor} minor units`);
line(`   week window: ${new Date(isoWeekStart(now())).toISOString()} → +7d`);
