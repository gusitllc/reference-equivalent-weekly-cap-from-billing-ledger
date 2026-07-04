### Prior Art and Novelty Analysis

This publication is deliberately conservative about novelty: the prior-art density around normalized usage budgets is **HIGH**, and the mechanism is offered as a **dependent claim** under an exactly-once metering-debit protocol. This document names the real neighbors and isolates the honest novelty nub.

#### Neighbors (real, established)

1. **Rate-limiting algorithms over dedicated counters.** Token-bucket and leaky-bucket limiters, and fixed/sliding-window counters, are textbook and are implemented pervasively over in-memory stores (e.g. Redis `INCR`/`EXPIRE`, `redis-cell`/GCRA, `nginx limit_req`, envoy/`ratelimit`, cloud API-gateway usage plans). These maintain a **separate counter** that is incremented per request and reset per window. See generally the GCRA literature and Redis rate-limiting patterns.

2. **Compute-point / credit budgets that vary by model.** Consumer AI products meter heterogeneous models by charging a **points-per-message** schedule that differs by model (a high-capability model costs more points than a light one), against a periodic points allowance. Poe's compute-points system is the closest and most direct prior art (HIGH similarity): it normalizes heterogeneous model usage to a single point currency and enforces a periodic allowance. Subscription "credits" that convert model usage to a common unit (various assistant products) are in the same family.

3. **Idempotent billing / metering ledgers.** Idempotency keys on write paths are standard (e.g. Stripe's `Idempotency-Key`; the general "idempotent receiver" pattern). Usage-based billing systems (metering pipelines, open-source metering like OpenMeter, and cloud metered billing) record per-event usage and de-duplicate on an event id. Append-only, immutable financial ledgers are standard accounting practice.

4. **Cost-weighted quotas.** Cloud "quota units" and API "cost per method" schemes (e.g. weighting different API operations by a cost factor against a shared quota) normalize heterogeneous operations to a common budget unit — conceptually adjacent to drain weights.

#### Delta table

| Aspect | Counter-based limiter | Compute-point budget | Idempotent ledger | Cost-weighted quota | **This disclosure** |
|---|---|---|---|---|---|
| Separate counter store | Yes | Yes | n/a | Yes | **No — none** |
| Usage read as | Counter value | Points balance | Sum for invoice | Quota consumed | **Query-time CASE aggregation over billing rows** |
| Model normalization | Rare | Points schedule | Cost per row | Static cost factor | **Weight = provider output-price ratio** |
| Retry double-count risk | Present | Present | Removed | Present | **Removed: cap = same idempotent row** |
| Limit ≡ invoice ≡ meter | No | No | Partial | No | **Yes, one source** |
| Historical re-derivation | No | Forward only | Rows kept | No | **Yes, weights in query** |

#### The honest novelty nub

Each neighbor supplies one ingredient. What is **not** found combined in the prior art is the specific composition:

> Enforcing a periodic, model-normalized usage cap by computing the utilization **on demand as an aggregation over the same append-only, idempotent billing-telemetry table that bills the customer and drives the customer meter** — with **no separate counter** — such that (i) the cap draw and the invoice line are literally the same fact row and therefore inherit the billing debit's *exactly-once* semantics (a retried turn cannot double-drain the cap), (ii) the normalization weights are *pinned to provider output-price ratios* so the cap denotes a stable quantity of provider cost, and (iii) because the weights are applied in the query rather than baked into a stored counter, historical usage is *re-derivable under new weights* when prices change, with no data migration.

Compute-point systems normalize but keep a counter and do not, on the public record, compute the budget query-time from the idempotent invoice ledger itself with retry-safety inherited from the debit. Idempotent ledgers de-duplicate billing but are not used *as the rate limiter*. Counter-based limiters have neither the single-source property nor re-derivability.

#### Why defensive / dependent

Given Poe's compute points and the ubiquity of counter-based limiting, an independent claim over "normalized model budgets" would not be defensible and is not asserted. The mechanism is published to (a) guarantee freedom to operate for the disclosed composition and (b) bar a competitor from patenting the *specific* ledger-derived, exactly-once, price-anchored, re-derivable cap. It is framed as a dependent claim under the exactly-once metering-debit protocol, which is the enabling independent invention.