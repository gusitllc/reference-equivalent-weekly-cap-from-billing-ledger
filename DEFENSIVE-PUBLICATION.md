### Reference-Model-Equivalent Weekly Utilization Cap Computed Directly from the Billing Ledger

#### A usage cap whose currency is a query-time aggregation over the same idempotent metered-usage table that bills the customer — establishing dated public prior art

| Field | Value |
|---|---|
| Document type | Technical Defensive Publication (public prior art) |
| Title | Reference-Model-Equivalent Weekly Utilization Cap Computed Directly from the Billing Ledger |
| Author | Gustavo Assuncao, PhD |
| Publisher | Gus IT LLC (Florida, USA) |
| Publication date | 2026-07-03 |
| Version | 1.0 |
| Classification | Public |
| License | AGPL-3.0-or-later + commercial (Gus IT LLC) |
| Deposit channel | Public Git repository (timestamped), archived to a public defensive-publication index |
| Field | Rate limiting / usage metering for metered AI (LLM) services |

## Abstract

This document discloses, as enabling public prior art, a method and system for enforcing a periodic utilization cap over heterogeneous large-language-model (LLM) usage **without maintaining a separate rate-limit counter store**. The consumption of models with different price/performance profiles is normalized onto a single synthetic currency — *base-equivalent tokens* — by assigning each model a *drain weight* pinned to the ratio of that model's provider output price to a chosen base model's output price. The cap for a given account is enforced *before* each call by computing the account's current-window utilization **on demand**, as a query-time `SQL CASE` aggregation over the very same append-only, idempotent `metered_usage` table that (a) bills the customer and (b) drives the customer-facing usage meter. On breach, the caller receives an HTTP 429 response carrying `used`, `cap`, and `reset_at`. Because the aggregation reads the same fact rows that the exactly-once metered debit writes — keyed on a caller-supplied idempotency identifier — a retried turn can neither be double-billed nor double-drain the cap. Limit, invoice, and meter therefore share one tamper-consistent source of truth, and the cap is *historically re-derivable* when provider prices change, without migrating any stored counter. The mechanism is disclosed as a **dependent claim** under an exactly-once metering-debit protocol.

---

## 1. Executive Summary

### 1.1 Thesis

Metered AI products face two independent obligations that are almost always implemented by two independent subsystems: **billing** (charge the customer for what they consumed) and **rate limiting / capacity fairness** (stop a customer from consuming more than their tier allows in a period). The conventional architecture keeps a *usage ledger* for billing and a *separate counter* (a Redis key, a token bucket, a `rate_limits` row) for the cap. These two subsystems can — and in practice do — disagree: a retried request double-increments the counter but is de-duplicated by the invoice; a counter reset drops usage the invoice still reflects; a price change silently re-scales the counter's meaning but not the historical ledger.

The disclosed mechanism collapses the two into one. It observes that **the cap is a function of exactly the same facts that billing already records**, and that if those facts are stored *append-only and idempotently*, the cap can be computed *on demand* as an aggregate query over the billing table — with no counter to keep, reset, or reconcile. The only additional ingredient needed to make heterogeneous models comparable is a **normalization currency**: base-equivalent tokens, where each model's contribution is scaled by a drain weight pinned to the provider's own output-price ratios.

### 1.2 Contributions

1. **A counter-free periodic cap.** The utilization figure is a query-time aggregation over the billing ledger, not a stored, separately-mutated counter. There is no counter store to provision, shard, reset, or reconcile.
2. **A price-anchored normalization currency.** Heterogeneous model usage is normalized to base-equivalent tokens via drain weights *pinned to provider output-price ratios*, so a "unit of allowance" corresponds to a stable unit of provider cost across models.
3. **Single-source-of-truth composition.** Limit, invoice, and customer meter are all derived from the same fact rows, guaranteeing they cannot disagree.
4. **Retry safety by construction.** Because the fact rows are written by an exactly-once, idempotency-keyed debit, and the cap reads those rows, a retried turn cannot double-drain the cap. The cap inherits the debit's idempotency for free.
5. **Historical re-derivability.** Because the drain weights live in the *query*, not in a per-row stored counter, the same historical rows can be re-aggregated under a new weight map when provider prices change — with no data migration.
6. **A precise back-off contract.** The pre-call refusal is an HTTP 429 carrying `used`, `cap`, and `reset_at`, letting a client compute exactly when it may resume.

### 1.3 Positioning

The mechanism is deliberately positioned as a **dependent claim** under an exactly-once metering-debit protocol (the independent invention: an idempotent, fail-closed debit whose usage-fact insert *gates* the wallet debit). The cap-from-ledger technique is what that debit protocol *enables* — the reuse of the debit's own tamper-consistent, idempotent fact table as the substrate for the rate limit. The prior-art landscape for "compute points" style normalized usage budgets is acknowledged as HIGH (see §6 and PRIOR-ART.md); this publication's defensive purpose is to bar patenting of the *specific composition* — a price-anchored equivalent cap computed **query-time from the idempotent billing ledger itself**, sharing one source with invoice and meter.

---

## 2. Problem and the Inadequacy of Prior Art

### 2.1 The two-subsystem split

A metered AI service typically wires up:

- **A metering/billing path.** Each completed call emits a usage record (tokens in/out, model, cost) and debits a wallet or accrues an invoice line. To be correct under retries and at-least-once delivery, mature systems make this idempotent (a unique key on a client-supplied event id) and atomic (usage + debit in one transaction).
- **A rate-limiting path.** To enforce tier fairness and protect capacity, the service maintains a counter — a token bucket, a sliding-window counter in an in-memory cache, or a `usage_this_period` column — that is incremented on each call and compared against a limit, then reset each period.

These paths are built by different teams with different tools (finance-grade SQL vs. cache-grade counters) and different consistency models. The result is **two representations of "how much has this customer used"** that must be kept in agreement but structurally cannot be.

### 2.2 Concrete failure modes of the split

- **Retry divergence.** A network retry of a completed turn is de-duplicated by the idempotent billing insert (charged once) but *increments the rate counter twice* (drained twice) — or vice versa if only the counter is idempotent. The customer is throttled for usage they were not billed for, or billed for usage that did not count against their cap.
- **Reset drift.** A counter reset (period rollover, cache eviction, cache flush during deploy) discards state the billing ledger still holds. After an eviction, a customer who had exhausted their cap is silently un-throttled; the two subsystems now tell different stories about the same week.
- **Heterogeneity blindness.** A raw token or request counter treats a cheap-model token and an expensive-model token as equal, so a tier "budget" does not correspond to a stable unit of provider cost. Customers on expensive models get disproportionate value or are throttled arbitrarily.
- **Price-change amnesia.** When a provider changes prices, the *meaning* of a stored counter (if it encodes cost-weighted units) silently shifts, and there is no faithful way to re-express historical usage under the new economics — the raw inputs were discarded when the counter was incremented.
- **Auditability gap.** A regulator, a customer dispute, or an internal reconciliation asks "why was this customer throttled on this date?" A counter cannot answer; it holds a number, not the facts. Only the ledger can, and the ledger was not the thing enforcing the limit.

### 2.3 What prior art does not do

Normalized "compute-point" budgets (e.g. points-per-message schedules that vary by model) are established prior art and are acknowledged as HIGH similarity. Token-bucket and sliding-window rate limiters over a dedicated counter store are ubiquitous. Idempotent billing ledgers are standard. **What is not established** is the *composition* disclosed here: computing the normalized cap **on demand from the idempotent billing ledger itself, as a query-time aggregation, with no separate counter**, such that the cap draw and the invoice line are literally the same fact row and inherit the debit's exactly-once semantics — plus deriving the normalization weights from provider output-price ratios so that the cap is historically re-derivable when prices change.

---

## 3. The Mechanism in Detail

### 3.1 Overview

The system has three moving parts and one shared substrate:

- **Substrate:** an append-only `metered_usage` table with a partial unique index on `(account_id, source_event_id)`. Every completed turn is exactly one row: `{account_id, seat_id, surface, model, tokens_in, tokens_out, billed, source_event_id, created_at}`. This table is the single source of truth.
- **Part 1 — Normalization (drain weights):** a per-model weight map `w[model]`, each weight pinned to `price_out[model] / price_out[base_model]`.
- **Part 2 — Preflight cap check:** before spending on a call, compute the account's current-window equivalent usage as `SUM((tokens_in + tokens_out) * w[model])` over the window, compare to the tier cap, and refuse with a 429 (`used`, `cap`, `reset_at`) if at/over.
- **Part 3 — Exactly-once settle:** after the call completes, insert the usage fact and debit the wallet in one transaction, keyed on the caller-supplied `source_event_id`, so a retry is a no-op for both billing and cap.

```mermaid
flowchart TD
  A[Incoming turn] --> B{Preflight weekly cap}
  B -- "used >= cap" --> R[429 weekly_limit\nused / cap / reset_at]
  B -- "used < cap" --> C{Worst-case wallet guard}
  C -- "insufficient" --> P[402 insufficient_funds]
  C -- "ok" --> D[Call model provider]
  D --> E[Settle turn: idempotent insert + debit\nkeyed on source_event_id]
  E --> F[Reply + meter: used+draw / cap / reset_at]
  E -. "retry, same id" .-> G[Duplicate: no row, no debit, no cap draw]
  subgraph "metered_usage — single source of truth"
    L[(append-only fact rows)]
  end
  B -. "aggregate query" .-> L
  E -. "insert / conflict" .-> L
  F -. "customer meter query" .-> L
```

### 3.2 Part 1 — Normalization to base-equivalent tokens

Different models cost the provider different amounts per output token. To make a single cap fair across a customer's model choices, each model is assigned a **drain weight** equal to the ratio of its provider *output* price to a chosen base model's output price:

```
w[model] = price_out[model] / price_out[base_model]
w[base_model] = 1.0
```

Output price is the anchor because, for generative turns, output dominates marginal cost; the choice of anchor dimension (output, blended, or a fixed dimension) is a *parameter* of the mechanism, not a constant of it. With a base model at an output price of 5 units, a mid model at 15, and a top model at 25, the derived weights are `1×`, `3×`, and `5×` respectively. A turn's **draw** on the cap is:

```
draw = (tokens_in + tokens_out) * w[model]
```

This yields *base-equivalent tokens*: a unit of allowance that corresponds to a stable quantum of provider cost regardless of which model produced it. A tier cap of *N* base-equivalent tokens therefore means the same economic quantity of service whether the customer spends it all on the cheap model or one-fifth of it on the top model.

Crucially, the weights are **not written into the fact rows**. Each row stores the raw `model`, `tokens_in`, and `tokens_out`. The weight is applied *in the aggregation query*. This is the enabling condition for §3.5 (historical re-derivability).

```mermaid
flowchart LR
  subgraph "Provider output prices"
    P1[base = 5] --> W1[weight 1x]
    P2[mid = 15] --> W2[weight 3x]
    P3[top = 25] --> W3[weight 5x]
  end
  W1 --> EQ[base-equivalent\ntoken currency]
  W2 --> EQ
  W3 --> EQ
  EQ --> CAP[tier cap\nin base-equivalent tokens]
```

### 3.3 Part 2 — The counter-free cap: a query-time aggregation

The account's current-window utilization is computed **on demand** with a single aggregate query over the billing table. In PostgreSQL:

```sql
SELECT COALESCE(SUM(
         (tokens_in + tokens_out) *
         CASE model
           WHEN 'mid-model' THEN 3
           WHEN 'top-model' THEN 5
           ELSE 1
         END), 0)::bigint                              AS base_equiv,
       date_trunc('week', now())                       AS week_start,
       date_trunc('week', now()) + interval '7 days'   AS week_reset
  FROM metered_usage
 WHERE account_id = $1
   AND created_at >= date_trunc('week', now());
```

The `CASE` literals are illustrative; in production the weights are config-driven and derived from §3.2. The window bound (`date_trunc('week', now())`) makes the period a **rolling calendar boundary** that "resets" automatically as `now()` advances into the next week — there is no reset job, no counter to zero, and no eviction risk. `week_reset` is the exact instant the aggregate will next drop the current window's rows.

The enforcement gate runs *before* the model call:

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Service
  participant DB as metered_usage (ledger)
  participant M as Model provider
  C->>S: turn(messages, source_event_id)
  S->>DB: SELECT SUM((in+out)*weight) WHERE week
  DB-->>S: used, week_reset
  alt used >= cap
    S-->>C: 429 { used, cap, reset_at }
  else used < cap
    S->>M: complete(messages)
    M-->>S: reply, tokens_in, tokens_out
    S->>DB: BEGIN; INSERT usage (idempotent) ; UPDATE wallet ; COMMIT
    S-->>C: reply, used+draw, cap, reset_at
  end
```

Because the check is a read over an indexed table (`(account_id, created_at)`), it is cheap; and because it reads the authoritative facts, its verdict is always consistent with the invoice and the meter.

### 3.4 Part 3 — Exactly-once settle, and why the cap inherits it

The settle step is an atomic transaction in which the **usage insert gates the debit**:

1. `SELECT balance FOR UPDATE` on the wallet.
2. `INSERT INTO metered_usage (…) … ON CONFLICT (account_id, source_event_id) DO NOTHING RETURNING id`.
3. If no row returned (conflict → this is a retry): return `duplicate=true`, perform **no** debit. The prior call already recorded the fact and charged once.
4. If a row returned: check `balance >= billed`; if not, **throw to roll back the usage insert** (fail-closed — no half-charge, and critically no orphan cap draw). Else update the balance and append the finance ledger line.

```mermaid
flowchart TD
  A[settle turn] --> B[BEGIN tx]
  B --> C[SELECT wallet FOR UPDATE]
  C --> D[INSERT usage ON CONFLICT DO NOTHING]
  D -->|no row: duplicate| E[COMMIT no-op\nbilled=false, no cap draw]
  D -->|row inserted| F{balance >= billed?}
  F -->|no| G[THROW -> ROLLBACK\nusage row undone, no draw]
  F -->|yes| H[UPDATE wallet balance]
  H --> I[INSERT finance ledger line]
  I --> J[COMMIT: charged once, drawn once]
```

The consequence for the cap is the heart of the disclosure: **the cap draw and the invoice line are the same fact row.** The cap does not have its own increment step that could run when the debit did not, or run twice when the debit ran once. If a turn is de-duplicated by the idempotency index, it contributes nothing to §3.3's aggregation because no row exists. If a turn is rolled back for insufficient funds, likewise no row exists and no cap was drawn. The cap therefore inherits *exactly-once* semantics for free from the debit protocol it depends on.

### 3.5 Historical re-derivability

Because the drain weights are applied in the query and the raw `model`/`tokens_in`/`tokens_out` are preserved in every row, the utilization of any past window can be **recomputed under a different weight map** simply by changing the `CASE` expression. When a provider changes prices — say the mid model drops from `3×` to `2×` and the top model from `5×` to `4×` — the operator updates the config-driven weights and *the same historical rows* now aggregate to a new, price-faithful figure. No stored counter has to be migrated, back-filled, or reconciled, because there is no stored counter. This is impossible in a design that increments a cost-weighted counter at write time, which discards the raw inputs and freezes the weight into the accumulated total.

### 3.6 Fail-closed and worst-case guards (context)

The mechanism composes with two adjacent fail-closed guards that are part of the same request path but are not themselves claimed here: a **worst-case wallet guard** that refuses (HTTP 402) before the call if the wallet could not cover the maximum possible cost of the completion, and a **completed-turn-is-never-free** rule that estimates tokens from character counts when the provider omits usage, so a metered call always records a non-zero fact row. Both ensure the fact table faithfully reflects every completed call, which is what makes the cap's ledger-derived figure trustworthy.

---

## 4. Data Model

The substrate is one append-only fact table plus a wallet; there is deliberately **no** `rate_limits` or `usage_counters` table.

| Column | Type | Role |
|---|---|---|
| `id` | bigserial / uuid | Row identity |
| `account_id` | uuid | Owner (isolation + aggregation key) |
| `seat_id` | uuid | Sub-account / seat |
| `surface` | text | e.g. `terminal`, `voice` |
| `model` | text | Heterogeneous model id (drives the weight) |
| `tokens_in` | bigint | Prompt tokens (raw, preserved) |
| `tokens_out` | bigint | Completion tokens (raw, preserved) |
| `billed` | numeric / bigint | Retail charge for this turn |
| `source_event_id` | text | Caller-supplied idempotency key |
| `created_at` | timestamptz | Window membership |

Indexes:

- `UNIQUE (account_id, source_event_id) WHERE source_event_id IS NOT NULL` — the exactly-once guard.
- `(account_id, created_at)` — makes the windowed aggregation cheap.

Invariants:

- The table is **append-only** (an immutability trigger in production forbids updates that alter token counts/model/charge; only a nullable `ledger_id` back-reference is set).
- The wallet balance is **admin-immutable** and moves only through system credit/debit paths; a `CHECK (balance >= 0)` enforces fail-closed at zero.
- Caps and drain weights are **configuration**, not schema — they are supplied to the query at read time.

---

## 5. Worked Example

Using illustrative prices (base output 5, mid 15, top 25), the derived weights are `1× / 3× / 5×`. Take a Starter tier with an illustrative cap of 60,000 base-equivalent tokens/week (the real value is [WITHHELD — trade secret]).

| Turn | Model | in | out | Draw (eq) | Weekly used | Result |
|---|---|---|---|---|---|---|
| t1 | base | 4,000 | 6,000 | 10,000 | 10,000 / 60,000 | ok |
| t2 | mid | 2,000 | 4,000 | 18,000 | 28,000 / 60,000 | ok |
| t3 | top | 1,000 | 3,000 | 20,000 | 48,000 / 60,000 | ok |
| t3′ | top | 1,000 | 3,000 | +0 | 48,000 / 60,000 | **duplicate, not charged** |
| t4 | base | 6,000 | 6,000 | 12,000 | 60,000 / 60,000 | ok (at cap) |
| t5 | base | 500 | 500 | — | 60,000 / 60,000 | **429 weekly_limit** |

The retry `t3′` carries the same `source_event_id` as `t3`; the idempotent insert conflicts, so no fact row is added — hence no charge and no cap draw. After `t4` the account is exactly at cap; `t5`'s preflight reads `used = 60,000 ≥ cap` and returns `429 { used: 60000, cap: 60000, reset_at: <next Monday 00:00 UTC> }`.

**Price-change re-derivation.** With no change to any stored data, re-run the aggregation under new weights (mid `2×`, top `4×`): the same four billed rows now sum to 50,000 base-equivalent tokens instead of 60,000 — a faithful, migration-free re-expression of history under the new economics.

This is exactly the behavior produced by the runnable reference implementation in `src/` (`node example.js`).

---

## 6. Prior-Art Delta

| Dimension | Token bucket / sliding window over a counter store | Compute-point budgets (points-per-message by model) | Idempotent billing ledger | **This disclosure** |
|---|---|---|---|---|
| Where "usage so far" lives | Dedicated counter (cache/row) | Dedicated points counter | Billing table | **Billing table only — no counter** |
| How it's read | Read the counter | Read the counter | Sum for invoice | **Query-time CASE aggregation for the cap** |
| Heterogeneous models | Usually raw count | Points table | Cost per row | **Weights pinned to provider output-price ratios** |
| Retry under at-least-once | Counter may double-count | Same | De-duplicated | **Cap inherits debit's exactly-once (same row)** |
| Limit vs. invoice agreement | Can diverge | Can diverge | n/a | **Cannot diverge (one source)** |
| Price change | Counter meaning drifts | Re-price forward only | Historical rows kept | **Historical re-derivation from raw rows** |
| Period reset | Explicit reset/eviction | Explicit reset | n/a | **Rolling window boundary; no reset job** |

The novelty nub (see PRIOR-ART.md) is the **composition**: a price-anchored, base-equivalent cap computed *query-time from the same idempotent billing ledger that bills the customer*, so that the rate limit, the invoice, and the customer meter are one tamper-consistent source and the cap is exactly-once and historically re-derivable. Given HIGH prior art on compute-point normalization, this is offered as a **dependent claim** under the exactly-once metering-debit protocol.

---

## 7. Claims (defensive)

The following are stated to place the subject matter in the public domain and to establish enabling prior art. They are drafted in claim form for clarity of scope; no exclusive right is asserted.

### Independent claim

**1.** A computer-implemented method for enforcing a periodic utilization cap on a metered service that serves calls to a plurality of heterogeneous models, the method comprising: maintaining an append-only usage-record table in which each completed call is recorded as at most one row bearing a model identifier, an input-quantity, an output-quantity, and a caller-supplied idempotency identifier, the table having a uniqueness constraint over the account identifier and the idempotency identifier such that a retried call inserts no additional row; before executing a subsequent call for an account, computing a current-period utilization for the account **on demand** as an aggregation, over rows of said usage-record table falling within a current period window, of each row's summed input-and-output quantity multiplied by a per-model drain weight; comparing the computed current-period utilization to a cap associated with the account's tier; and refusing the subsequent call when the utilization satisfies the cap, wherein the same usage-record table is the source both for said aggregation and for billing the account, whereby the utilization cap and the billing are derived from a single source without a separate rate-limit counter store.

### Dependent claims

**2.** The method of claim 1, wherein each per-model drain weight is set to a ratio of a provider price for that model to a provider price for a designated base model.

**3.** The method of claim 2, wherein the provider price used for the ratio is the model's output-token price.

**4.** The method of claim 1, wherein the aggregation is a single SQL query applying a per-model `CASE` expression as the drain weight and bounding the period window by a truncation of the current time to a calendar period.

**5.** The method of claim 1, wherein refusing the subsequent call comprises returning a response of HTTP status 429 carrying the computed utilization, the cap, and a reset time equal to the end of the current period window.

**6.** The method of claim 1, wherein recording a completed call comprises a single transaction that (a) inserts the usage row conditioned on the uniqueness constraint and (b) debits an account balance, such that a conflict on the uniqueness constraint yields neither a second debit nor a second contribution to the aggregation.

**7.** The method of claim 6, wherein the debit is fail-closed such that, when the account balance is insufficient, the transaction is rolled back and the usage row is undone, whereby no utilization is drawn for an uncharged call.

**8.** The method of claim 1, wherein the per-model drain weights are supplied to the aggregation as configuration external to the rows, such that historical rows are re-aggregated under a changed weight map without modifying the rows.

**9.** The method of claim 8, further comprising, upon a change in provider prices, recomputing a past period's utilization under updated drain weights derived from the changed prices, without migrating any stored counter.

**10.** The method of claim 1, wherein the cap is expressed in base-equivalent units of the designated base model, such that a given cap denotes a constant quantity of provider cost independent of the mix of models consumed.

**11.** The method of claim 1, wherein the same usage-record table further supplies a customer-facing utilization meter, such that the cap, an invoice, and the meter are mutually consistent by construction.

**12.** The method of claim 1, further comprising, prior to executing the subsequent call, a worst-case cost guard that refuses the call when the account balance could not cover a maximum possible cost of the call.

**13.** The method of claim 1, wherein, when a provider omits usage quantities for a completed call, the input and output quantities recorded are estimated from message sizes and floored to a minimum, such that every completed call contributes a non-zero row to the aggregation.

**14.** The method of claim 1, wherein each account has a plurality of tiers each associated with a distinct cap, and the cap used in the comparison is selected by the account's active tier.

**15.** The method of claim 1, wherein the period window is a rolling calendar window whose reset requires no scheduled counter-reset operation.

**16.** A system comprising one or more processors and a data store configured to perform the method of any of claims 1–15.

**17.** A non-transitory computer-readable medium storing instructions that, when executed, cause a system to perform the method of any of claims 1–15.

---

## Appendix A — Reference Implementation

A clean-room, dependency-free, offline-runnable Node.js (ESM) reference implementation accompanies this publication under `src/` (`store.js`, `core.js`, `example.js`, `schema.sql`). It contains no provider SDKs, no credentials, and no network calls; the data store is an injected in-memory emulation of the append-only, idempotent fact table. Running `node example.js` reproduces §5 exactly, including the 429 breach, the retry no-op, and the price-change re-derivation.

## Appendix B — Withheld constants

The mechanism is fully disclosed; only empirically-tuned business constants are withheld as trade secret and do not affect enablement: the specific per-tier caps in base-equivalent tokens, the retail price-per-token and any minimum-charge floor, the exact anchor-dimension policy for weight derivation, and the concrete production model→price map. All such values appear in the reference code as clearly-marked `[WITHHELD — trade secret]` placeholders with illustrative substitutes.

## Appendix C — Terminology

- **Base-equivalent token** — the normalization currency; one output token of the base model equals one base-equivalent token.
- **Drain weight** — per-model multiplier applied to (in+out) tokens, pinned to provider output-price ratio vs. the base model.
- **Fact row** — one immutable row in the append-only usage table, representing one completed, charged call.
- **Preflight** — the pre-call cap check.
- **Settle** — the post-call, exactly-once insert-and-debit transaction.

---

*Published 2026-07-03 by Gustavo Assuncao, PhD, on behalf of Gus IT LLC (Florida, USA). Licensed AGPL-3.0-or-later; commercial licensing available from Gus IT LLC (gus@gusit.de). This document is intended as enabling public prior art.*