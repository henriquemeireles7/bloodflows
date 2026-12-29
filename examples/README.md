# `bloodflows` Examples

Self-contained, runnable examples demonstrating `bloodflows` with pure `caps: []` engine & blueprint imports.

| Example | What It Demonstrates | Run Command |
| --- | --- | --- |
| [`quickstart/`](quickstart/README.md) | End-to-end `quotation` blueprint in memory: optimistic locking (`expected_rev` + `expected_version`), fail-closed `money_approved` gate, separation of duties, and deterministic `idempotency_key` replay | `cd examples/quickstart && blood pkg lock && blood check && blood run` |

## Prerequisites

- **Blood toolchain** pinned in [`../blood-toolchain.toml`](../blood-toolchain.toml) (`0.0.23`)
- **Clang 16+** and **Git 2.30+**

See [`../docs/recipes.md`](../docs/recipes.md) for SQLite WAL persistence, outbox delivery, custom policies, and webhook bridge recipes.
