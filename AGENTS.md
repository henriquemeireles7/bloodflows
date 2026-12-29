# AGENTS.md — `bloodflows` Contributor & AI Agent Contract

`bloodflows` is a Layer 2 `Apache-2.0` headless transactional workflow engine + 30 formally verified business blueprints (`bloodflows.core`, `bloodflows.blueprints`, `bloodflows.adapters`, `bloodflows.ui`, `bloodflows.transport`, `bloodflows.wasm`, `bloodflows.cli`).
Load [`skills/bloodflows/SKILL.md`](skills/bloodflows/SKILL.md) (and [`CLAUDE.md`](CLAUDE.md) forwards here) for full workflow, money-gate, and verification rules.

## Verify Before Finishing

```sh
blood check && blood test
blood run packages/cli -- doctor --json
```

## Non-Negotiable Invariants

- **Layer 2 purity:** Never import `spine` or any downstream commercial app (`eddy`, `decidy`, `unstucky`, `yappy`, `scaly`, `story`, `findy`).
- **Headless core purity:** `bloodflows.core`, `bloodflows.blueprints`, and `bloodflows.wasm` MUST stay `caps: []` with deterministic replay and explicit `project_id` tenant scoping.
- **Transactional safety:** Every mutation enforces optimistic locking (`expected_rev` + `expected_version` when required), mandatory `idempotency_key` replay/conflict detection, separation of duties (`forbid_same_actor_as`), and payment-hold freezes.
- **Fail-closed money gates:** `money_gated: true` transitions MUST refuse execution without explicit non-system human `money_approved: true`.
- **Formal & chaos proofs:** All 31 specs (30 canonical blueprints + `approval:explicit`) MUST pass 9/9 bounded BFS formal theorems and 8/8 memory + SQLite chaos classes. Never weaken tests or proofs to pass.
- **Zero secrets or personal paths:** Never commit API keys, tokens, `.env` files, database files, or hardcoded personal home directory paths.

## CLI & Machine Output Rules

- Start with read-only diagnostics: `bloodflows doctor --json`, `bloodflows list --json`, `bloodflows formal --all --json`, or `bloodflows mcp`.
- Keep `--json` stdout pure single-document JSON; diagnostics go to stderr; exit `0` clean, `1` domain/check failure.
- Conventional Commits (`feat:`, `fix:`, `perf:`, `docs:`, `test:`, `chore:`).
