# Reference-Model-Equivalent Weekly Utilization Cap Computed Directly from the Billing Ledger

**A defensive publication + clean-room reference implementation.**

Dated public prior art establishing a method for enforcing a periodic usage cap over heterogeneous LLM usage **without a separate rate-limit counter** — the cap "currency" is a query-time SQL aggregation over the *same* idempotent `metered_usage` table that bills the customer.

> **License:** AGPL-3.0-or-later **+ commercial**. Copyright © 2026 Gus IT LLC (Florida, USA). Commercial licensing available — contact **gus@gusit.de**.
> **Author:** Gustavo Assuncao, PhD · **Published:** 2026-07-03 · **Status:** Public prior art.

---

## What this is

This repository is a **defensive publication**. Its purpose is to place a specific mechanism into the public domain as *enabling, dated prior art*, so that no party can later obtain a patent that would restrict its use. It is not a product; it is a precise, reproducible description of a technique plus a runnable clean-room reference.

The disclosed mechanism answers a recurring problem in metered AI services: **how do you enforce a fair weekly (or other periodic) usage cap across models with very different costs, without your rate limiter and your invoice ever disagreeing?**

The conventional answer keeps two things: a billing ledger *and* a separate rate-limit counter (a Redis key, a token bucket, a `usage_this_week` column). Those two things drift — a retry double-counts one but not the other; a counter reset drops usage the invoice still shows; a price change silently changes what the counter means.

The mechanism here keeps **one** thing. It:

1. **Normalizes** heterogeneous model usage to a single currency — *base-equivalent tokens* — using per-model **drain weights pinned to provider output-price ratios** (a base model = 1×, a mid model at 3× the output price = 3×, a top model at 5× = 5×).
2. **Computes the cap on demand** as a `SUM((tokens_in + tokens_out) * weight)` aggregation over the current window, read directly from the append-only `metered_usage` billing table — **no counter store exists.**
3. **Enforces pre-call**, returning `429 { used, cap, reset_at }` on breach.
4. **Inherits exactly-once safety**: the cap draw *is* the invoice row, written by an idempotent, fail-closed debit keyed on a caller-supplied id, so a retried turn cannot double-drain the cap.
5. **Stays historically re-derivable**: because weights live in the query, not in a stored counter, a price change re-expresses past windows faithfully with zero data migration.

## Why publish it

Prior art around normalized "compute-point" budgets is **HIGH** (Poe's compute points is the closest neighbor). We do **not** claim to have invented model-normalized budgets. We publish the *specific composition* — a price-anchored, exactly-once, historically-re-derivable cap computed **query-time from the idempotent billing ledger itself** — to guarantee freedom to operate and to bar others from patenting it. It is framed as a **dependent claim** under an exactly-once metering-debit protocol. See [`docs/PRIOR-ART.md`](docs/PRIOR-ART.md) for the honest novelty analysis.

## Repository contents

| Path | What |
|---|---|
| [`DEFENSIVE-PUBLICATION.md`](DEFENSIVE-PUBLICATION.md) | The full disclosure (~5,000 words): problem, mechanism, data model, worked example, prior-art delta, and defensive claims. |
| [`docs/FIGURES.md`](docs/FIGURES.md) | Mermaid diagrams of the lifecycle, weights, exactly-once settle, and re-derivation. |
| [`docs/PRIOR-ART.md`](docs/PRIOR-ART.md) | Real references, delta table, and the novelty nub. |
| [`docs/OPEN-SOURCE-APP.md`](docs/OPEN-SOURCE-APP.md) | How the reference maps to a deployable open-source service + AKS sketch. |
| [`src/`](src/) | Clean-room, dependency-free, offline-runnable Node.js (ESM) reference. |

## Run the reference

No dependencies, no network, no credentials. Requires Node.js 18+.

```bash
cd src
node example.js
```

You will see: drain weights derived from prices; heterogeneous turns draining one cap at 1×/3×/5×; a retry that is **not** charged and does **not** double-drain; a pre-call `429` carrying `used`/`cap`/`reset_at`; and the **same rows** re-aggregated under new weights after a price change.

The reference store is an in-memory emulation of the real substrate — an append-only fact table with a partial unique index for idempotency. [`src/schema.sql`](src/schema.sql) shows the production relational shape and the actual `CASE`-aggregation query.

## Scope, honesty, and secrets

- The mechanism is **fully disclosed and enabling.** Only empirically-tuned business constants are withheld as trade secret (specific per-tier caps, retail price-per-token and any minimum-charge floor, the exact weight-anchor policy, the concrete production model→price map). These appear as clearly-marked `[WITHHELD — trade secret]` placeholders and do **not** affect enablement.
- The reference is **clean-room**: no proprietary code, no provider SDKs, no secrets, no credentials. Provider and database are injected stubs.

## License

Dual-licensed:

- **AGPL-3.0-or-later** for open-source use. If you run a modified version as a network service, the AGPL's network-use clause applies.
- **Commercial license** available from **Gus IT LLC** for use without AGPL obligations — contact **gus@gusit.de**.

Publishing under AGPL + commercial does not diminish the defensive-publication effect: the disclosure is public and dated regardless of how you license the code.

---

*Nothing in this repository asserts an exclusive right. The claim language in the disclosure is drafted to establish scope of prior art, not to reserve it.*