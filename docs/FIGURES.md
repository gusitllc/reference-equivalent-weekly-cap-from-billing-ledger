### Figures

Diagrams for the mechanism disclosed in `DEFENSIVE-PUBLICATION.md`. All are Mermaid source; render with any Mermaid-compatible viewer.

#### Figure 1 — Request lifecycle with the ledger as single source of truth

The cap check (read), the settle (insert/conflict), and the customer meter (read) all touch one append-only table.

```mermaid
flowchart TD
  A[Incoming turn] --> B{Preflight weekly cap}
  B -- "used >= cap" --> R[429 weekly_limit\nused / cap / reset_at]
  B -- "used < cap" --> C{Worst-case wallet guard}
  C -- "insufficient" --> P[402 insufficient_funds]
  C -- "ok" --> D[Call model provider]
  D --> E[Settle turn: idempotent insert + debit\nkeyed on source_event_id]
  E --> F[Reply + meter: used+draw / cap / reset_at]
  E -. "retry, same id" .-> G[Duplicate: no row, no debit, no draw]
  B -. "aggregate query" .-> L[(metered_usage\nsingle source of truth)]
  E -. "insert / conflict" .-> L
  F -. "customer meter query" .-> L
```

Caption: The rate limit is not a subsystem beside billing — it is a *read* of the billing table. Every arrow into `metered_usage` is either the exactly-once write (settle) or a read (cap, meter). There is no counter to keep in sync.

#### Figure 2 — Drain weights pinned to provider output prices

```mermaid
flowchart LR
  subgraph "Provider output prices (illustrative)"
    P1[base = 5] --> W1[weight 1x]
    P2[mid = 15] --> W2[weight 3x]
    P3[top = 25] --> W3[weight 5x]
  end
  W1 --> EQ[base-equivalent\ntoken currency]
  W2 --> EQ
  W3 --> EQ
  EQ --> CAP[tier cap in\nbase-equivalent tokens]
```

Caption: A model's weight is the ratio of its output price to the base model's output price, so a unit of allowance is a stable quantum of provider cost. Weights live in the aggregation query, not in the stored rows.

#### Figure 3 — Exactly-once settle; the cap draw and the invoice line are one row

```mermaid
flowchart TD
  A[settle turn] --> B[BEGIN tx]
  B --> C[SELECT wallet FOR UPDATE]
  C --> D[INSERT usage ON CONFLICT DO NOTHING]
  D -->|no row: duplicate| E[COMMIT no-op\nbilled=false, no draw]
  D -->|row inserted| F{balance >= billed?}
  F -->|no| G[THROW -> ROLLBACK\nusage undone, no draw]
  F -->|yes| H[UPDATE wallet balance]
  H --> I[INSERT finance ledger line]
  I --> J[COMMIT: charged once, drawn once]
```

Caption: Because the usage insert gates the debit and both live in one transaction keyed on the caller's idempotency id, a retry (conflict) charges nothing and draws nothing, and an insufficient balance rolls the row back so no cap is drawn for an uncharged call. The cap inherits exactly-once semantics from the debit.

#### Figure 4 — Preflight sequence

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Service
  participant DB as metered_usage
  participant M as Model provider
  C->>S: turn(messages, source_event_id)
  S->>DB: SELECT SUM((in+out)*weight) WHERE week
  DB-->>S: used, week_reset
  alt used >= cap
    S-->>C: 429 { used, cap, reset_at }
  else used < cap
    S->>M: complete(messages)
    M-->>S: reply, tokens_in, tokens_out
    S->>DB: BEGIN; INSERT usage (idempotent); UPDATE wallet; COMMIT
    S-->>C: reply, used+draw, cap, reset_at
  end
```

Caption: The cap is enforced *before* spend, and the client learns exactly how much it has used, its cap, and when it resets — a precise back-off contract.

#### Figure 5 — Historical re-derivation on a price change

```mermaid
flowchart LR
  subgraph "Same immutable fact rows"
    F[(t1..t4:\nmodel, in, out)]
  end
  F --> Q1[aggregate under\nold weights 1x/3x/5x]
  F --> Q2[aggregate under\nnew weights 1x/2x/4x]
  Q1 --> R1[used = 60,000 eq]
  Q2 --> R2[used = 50,000 eq]
```

Caption: Because raw tokens and model are preserved and weights live in the query, a price change re-expresses history faithfully with no data migration — impossible for a design that increments a cost-weighted counter at write time.