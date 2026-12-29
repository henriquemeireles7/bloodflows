# bloodflows Frozen Contract & Layer Wall

1. **Layer 2 OSS Purity:** `bloodflows.*` packages MUST stay `Apache-2.0` clean and MUST NEVER import `spine` or any downstream commercial app (`eddy`, `unstucky`, `yappy`, `scaly`, `story`, `findy`, `decidy`).
2. **Headless Core Purity:** `bloodflows.core` and `bloodflows.blueprints` MUST remain pure (`caps: []`, zero network I/O inside transitions, deterministic replay, explicit tenant/project scoping).
3. **Safety & Correctness Invariants:**
   - Every transition enforces optimistic locking (`rev`), mandatory `idempotency_key` replay, and separation of duties on approval/money flows.
   - Money-gated workflows default fail-closed (`money_gated: true`, explicit human approval required).
   - Every blueprint is formally checked for deadlocks, unreachable states, and illegal terminal exits.
4. **Workflow:** Use `clot wt open --name <slug>` -> verify (`blood check`, `blood test`, `bandage . && bandage complexity .`, `clot check . --strict && clot secrets .`) -> `clot submit` -> `clot wt finish`. Zero GitHub Actions, zero PRs.
