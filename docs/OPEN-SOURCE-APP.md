### From Reference Implementation to Open-Source Application

The reference code in `src/` isolates the mechanism in three small, dependency-free modules. This note sketches how those modules map onto a deployable open-source service and a Kubernetes/AKS deployment, so a reader can see the disclosure is enabling end-to-end — not a toy.

#### Module mapping

| Reference file | Production role | Real analog (this platform) |
|---|---|---|
| `store.js` (in-memory) | Data-access layer over an append-only `metered_usage` table + wallet, with a partial unique index for idempotency | A DB facade issuing parameterized SQL against a schema-per-tenant PostgreSQL (`weeklyUsage`, `debitTerminalTurn`) |
| `core.js` | The provider-agnostic mechanism: derive weights, preflight the cap, settle exactly-once | The metered chat turn handler (`chatTurn`): preflight → provider call → atomic settle |
| `schema.sql` | The one fact table + unique index + the aggregation query | A versioned, reversible migration establishing `metered_usage`, the `ux_..._source_event` partial unique index, and the wallet with `CHECK (balance >= 0)` |
| `example.js` | Executable specification / conformance harness | Integration tests + a load-test fixture |

The seam that makes this open-source-friendly is that `core.js` depends only on an **injected store interface** (`weeklyEquivalent`, `meteredDebitTurn`, `getWallet`) and an **injected price map**. A real deployment supplies: a Postgres-backed store, a provider client behind a single `runChatCompletion(routeKey, model, messages)` bridge (so no provider SDK leaks into the mechanism), and a config source for caps and weights.

#### A minimal open-source service

A self-contained app around the mechanism needs four HTTP surfaces:

1. `POST /turn` — authenticates a stateless signed session (HMAC over a server master key), runs the preflight cap check, calls the model bridge, settles exactly-once with a client-supplied `source_event_id`, and returns `{ reply, used, cap, reset_at, balance }`. On breach it returns `429 { used, cap, reset_at }`; on empty wallet `402`.
2. `GET /usage` — the customer meter, computed from the same table (`SUM(tokens)`, `SUM(billed)`, and the weekly base-equivalent figure) so the UI can never disagree with the limiter.
3. `POST /wallet/topup` — a credit path (card webhook), atomic `SELECT … FOR UPDATE` + append-only ledger line.
4. `GET /healthz` — real metrics (row counts, current-week aggregate latency), never `{ok:true}`.

Configuration (all env/config-driven, zero hardcoded values): `CAPS_BY_TIER`, `MODEL_PRICES` (from which weights are derived), `WINDOW` (`week`), `RETAIL_PRICE`, and the model allow-list per tier. Nothing about the mechanism requires a specific provider or a specific model set.

#### Deployment sketch (AKS)

```mermaid
flowchart TD
  Ingress[Ingress / tunnel] --> Svc[Service: cap-metered-chat]
  Svc --> Pod[Deployment replicas]
  Pod --> Bridge[LLM bridge\nrunChatCompletion]
  Pod --> PG[(PostgreSQL\nmetered_usage + wallets)]
  Cfg[ConfigMap: caps, prices, window] --> Pod
  Sec[Secret: session master key,\nprovider creds] --> Pod
```

- **Stateless pods.** Because the cap and meter are query-time reads of Postgres, pods hold no rate-limit state; they scale horizontally with no sticky sessions and no shared cache. A pod restart or a scale event loses nothing — the authoritative state is the ledger. (The only per-pod state in the reference platform is a coarse in-process abuse throttle, which is orthogonal to the tier cap.)
- **Database.** A managed/HA PostgreSQL (e.g. CloudNativePG with replicas) holds `metered_usage` and `wallets`. The partial unique index enforces idempotency at the storage layer, so exactly-once survives concurrent replicas.
- **Config vs. secrets.** Caps, prices/weights, and window bound live in a ConfigMap and can be changed without a rebuild; a price change simply updates weights and — per §3.5 of the disclosure — historical windows remain re-derivable. The session master key and provider credentials live in a Secret and are never logged.
- **Migrations.** The one fact table and its indexes ship as a forward/reversible migration; there is no counter table to migrate, which is precisely the operational simplification the mechanism buys.
- **Observability.** Because the cap is a query, the natural SLO is the p99 latency of the windowed aggregation; the `(account_id, created_at)` index keeps it flat, and a materialized rollup can be added later without changing the contract.

This maps directly onto the platform's real `rw-expres` metered-terminal product, but nothing in the mechanism is specific to it; the AGPL reference is intended to be lifted into any metered multi-model service.