# Reference implementation — clean-room, illustrative

**Clean-room notice.** This directory is an *illustrative* reference implementation written to accompany a defensive publication. It contains **no proprietary code, no provider SDKs, no credentials, and no network calls.** The data store and any provider are injected stubs. It exists to make the disclosed mechanism reproducible and enabling — not to be a production library. Empirically-tuned business constants (per-tier caps, retail price-per-token, minimum-charge floor, exact weight-anchor policy, production model→price map) are withheld as trade secret and appear as `[WITHHELD — trade secret]` placeholders with illustrative substitutes.

**Runtime.** Node.js 18+ (ESM). Dependency-free and fully offline:

```bash
node example.js
```

## Files

| File | Purpose |
|---|---|
| `store.js` | In-memory emulation of the substrate: an **append-only** `metered_usage` fact table, a partial-unique **idempotency index** on `(account_id, source_event_id)`, and wallets. Exposes the injectable seam the mechanism depends on: `meteredDebitTurn` (exactly-once insert-gates-debit), `weeklyEquivalent` (the query-time `CASE` aggregation), `getWallet`, `listUsage`, and `isoWeekStart`. There is deliberately **no** counter store. |
| `core.js` | The provider-agnostic mechanism. `deriveDrainWeights(prices, base)` pins per-model weights to output-price ratios; `preflightWeeklyCap(...)` computes utilization on demand and returns the `429 { used, cap, resetAt }` shape on breach; `settleTurn(...)` records + debits exactly once; `turnEquivalent(...)` reports a turn's marginal cap draw. No SDK, no DB driver. |
| `example.js` | Offline demonstration / executable specification. Reproduces the worked example from the disclosure: weight derivation, heterogeneous draws at 1×/3×/5×, a retry that is neither charged nor double-drawn, a pre-call 429 with `used`/`cap`/`reset_at`, and historical re-derivation of the same rows under a new weight map after a price change. |
| `schema.sql` | The production relational shape (PostgreSQL dialect): the append-only `metered_usage` table, the `PARTIAL UNIQUE INDEX` that makes the debit exactly-once, the `(account_id, created_at)` index, the wallet with `CHECK (balance >= 0)`, and — as commented SQL — the actual query-time `CASE` aggregation that computes the cap. |

## What to read first

Read `core.js` for the mechanism, `store.js` for the substrate it assumes, then run `example.js` to see both together. `schema.sql` shows how the in-memory store becomes a real table. Every design choice is explained inline; the full rationale is in `../DEFENSIVE-PUBLICATION.md`.

## License

AGPL-3.0-or-later + commercial (Gus IT LLC, gus@gusit.de). See the repository root.