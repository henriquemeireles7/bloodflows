---
name: bloodflows
description: Headless Transactional Workflow Engine & 30 Business Blueprints (Layer 2, Apache-2.0): optimistic locking, idempotency replay, fail-closed money gates, separation of duties, SQLite WAL / UI adapters, 9-theorem formal BFS proofs, and 8-class chaos testing. Use when adding or verifying business state machines via spine or standalone packages.
---

# `bloodflows` Agent Skill

Headless transactional workflow engine + 30 formally verified business blueprints (`Apache-2.0`, Layer 2 OSS). Pure Blood `0.0.23` (`caps: []` in `bloodflows.core`, `bloodflows.blueprints`, and `bloodflows.wasm`) with SQLite WAL, outbox, HTTP transport, and `bloodui` adapters.

## When to Use

- **Via [`spine`](https://github.com/henriquemeireles7/spine):** Enable the `flows` module in a full-stack Blood app to run persistent SQLite WAL workflows and outbox delivery automatically.
- **Standalone Mode A (`.Git` packages):** Import `bloodflows.core` and `bloodflows.blueprints` (`caps: []`), plus optional `bloodflows.adapters` (SQLite WAL + outbox + view-models).
- **Standalone Mode B (copy-paste via `registry.json`):** Own zero-dependency (`deps: []`) workflow files locally with `bloodflows init --out ./src/flows --namespace myapp.flows` and `bloodflows add quotation refund approval:explicit --out ./src/flows`.

## Safe Read-Only Diagnostics & Local Demo First

Always run read-only checks or the ephemeral demo inspector before editing specs or state stores:

```sh
blood run packages/cli -- doctor --json
blood run packages/cli -- list --json
blood run packages/cli -- formal --all --json
blood run packages/cli -- dev --demo
```

- `doctor --json` verifies engine lifecycle, fail-closed money gate, SQLite WAL round-trip, 31/31 formal BFS specs, and registry integrity.
- `dev --demo` launches a local loopback inspector over synthetic demo data and auto-cleans the temp DB on `Ctrl+C`.
- Keep `--json` stdout pure single-document JSON; diagnostics go to stderr; exit `0` clean, `1` finding/error. Honors `NO_COLOR=1`.
- Shell completions: `bloodflows completions <bash|zsh|fish>`.
- Machine schemas & editor/CI setup: [`schemas/doctor.schema.json`](../../schemas/doctor.schema.json), [`schemas/blueprint.schema.json`](../../schemas/blueprint.schema.json), and [`docs/INTEGRATIONS.md`](../../docs/INTEGRATIONS.md).

## Non-Negotiable Transactional Contracts

1. **Optimistic Locking (`expected_rev` + `expected_version`):**
   - Every transition passes `expected_rev` (and `expected_version: .Some(v)` when `require_version_match: true`), rejecting stale writes with `StaleRevision` / `StaleVersion`.
2. **Fail-Closed Money Gates & Separation of Duties:**
   - Transitions with `requires_money_approval: true` or blueprints with `money_gated: true` MUST fail closed (`MoneyGateBlocked`) unless a non-system human actor explicitly supplies `money_approved: true`.
   - Transitions declaring `forbid_same_actor_as` MUST block self-approval or reviewing your own action (`SeparationOfDuties`).
   - Payment holds (`freeze_on_payment_hold`) freeze downstream transitions and clock settlement until released.
3. **Deterministic Idempotency Replay:**
   - Every create/transition requires an `idempotency_key`. Replaying the identical request returns `replayed: true` without double-firing events or outbox items; reusing a key with a mismatched payload fails with `IdempotencyConflict`.
4. **Strict Layer 2 Purity & Proofs:**
   - Never import `spine` or commercial apps. Keep `core`, `blueprints`, and `wasm` at `caps: []` with explicit `project_id` tenant scoping.
   - All 31 specs (30 blueprints + `approval:explicit`) MUST pass 9/9 bounded BFS formal theorems and 8/8 memory + SQLite chaos classes.

## Verify Before Finishing

```sh
blood check && blood test
blood run packages/cli -- doctor --json
blood run packages/cli -- formal --all --json
blood run packages/cli -- verify --all --json
```
