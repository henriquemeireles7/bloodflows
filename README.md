# bloodflows

Open-source pure-Blood **headless transactional workflow engine, durable state machines, and 30 reusable business workflow blueprints** (Layer 2 OSS infra, MIT licensed).

Pinned to Blood `0.0.23` (`blood-toolchain.toml`), zero Node/Python runtime bloat, gated by `clot` and `bandage`.

## Packages

- `bloodflows.core` (`packages/core`, `caps: []`): **Headless workflow engine** (single-transaction optimistic locking `rev` + `version`, mandatory `idempotency_key` replay, strict tenant/project isolation, separation of duties, payment-hold freezes, exact-millisecond deadline settlement, transactional outbox, and bounded formal safety model checker).
- `bloodflows.blueprints` (`packages/blueprints`, `caps: []`): **30 reusable business workflows** across 5 groups (Money & Commerce, People & Trust, Decisions & Delivery, Content & Async, Growth & Retention) plus explicit-approval preset and O(1) lookup.
- `bloodflows.adapters` (`packages/adapters`, `caps: []`): **Non-headless / wired layer** (SQLite WAL store contracts, outbox runner bridge, and view-model adapters for `bloodui` approval cards, steppers, and timelines).

## Layer Contract

- Depends only on Blood `std`, `clot.lib` (`caps: []`), and `bloodkit` (e.g. `sqlite`) when needed in adapters.
- Never imports `bloodspine` or any private `getzeny/apps/*` package.
- Usable directly by both OSS repos (`bloodbot`, `freewill`, `decidy`) and commercial apps (`getzeny/apps/*`) via `bloodspine`.
