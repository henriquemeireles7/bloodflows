# `bloodflows` 60-Second Quickstart Example

A standalone Blood `0.0.23` example that executes the formally verified **`quotation`** blueprint in memory (`caps: []` engine + blueprints) with optimistic locking (`expected_rev` + `expected_version`), mandatory `idempotency_key` replay, separation of duties, and fail-closed `money_approved: true` checking.

## Run in < 60 Seconds

```sh
cd examples/quickstart
blood pkg lock
blood check
blood run
```

Expected output:

```text
money_gate_blocked=money_gate_blocked
state=accepted rev=3 outbox=1 replayed=true
```

## Files

- `package.blood` — Standalone `.Git` dependencies on `bloodflows.core` and `bloodflows.blueprints` (`caps: []`, zero `grants:`).
- `src/main.blood` — Creates a `quotation`, sends it, proves fail-closed money gating rejects unapproved acceptance, accepts with explicit human `money_approved: true`, and proves deterministic idempotency replay.
