<!-- standalone-oss-split: henriquemeireles7/bloodflows (Apache-2.0) from getzenyOS -->
<div align="center">

<img src="assets/bloodflows-logo.svg" alt="bloodflows" width="332" height="84" />

**Headless Transactional Workflow Engine & 30 Business Blueprints — optimistic locking, fail-closed money gates, separation of duties, and 9-theorem formal BFS proofs in pure Blood.**

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Blood 0.0.23](https://img.shields.io/badge/blood-0.0.23-dc1f3a.svg)](blood-toolchain.toml)
[![Layer 2](https://img.shields.io/badge/layer-2%20OSS-18181b.svg)](#architecture)
[![30 Blueprints](https://img.shields.io/badge/blueprints-30%20verified%20(9%2F9%20BFS)-16a34a.svg)](#30-canonical-blueprints--explicit-approval-preset)
[![BloodPkg](https://bloodpkg.org/badge/henriquemeireles7/bloodflows.svg)](https://bloodpkg.org/pkg/henriquemeireles7/bloodflows/)

[Quickstart](#quickstart) · [Examples](#examples) · [Architecture](#architecture) · [Integrations](docs/INTEGRATIONS.md) · [Agent Skill](skills/bloodflows/SKILL.md) · [Contributing](CONTRIBUTING.md)

<br />

<img src="assets/demo-animated.svg" alt="bloodflows animated demo: draft to settled transactional state machine with optimistic lock and fail-closed money gate" width="820" />

</div>

> [!NOTE]
> **Status & Trust:** Pre-1.0 (`Apache-2.0`, zero telemetry). Core engine, blueprints, and Wasm32 runtime declare `caps: []` and enforce fail-closed money gates, separation of duties, optimistic rev/version locks, deterministic idempotency replay, and 9/9 bounded BFS formal theorems across all 31 specs.

## Quickstart

Use `bloodflows` automatically through [`spine`](https://github.com/henriquemeireles7/spine) or directly as standalone Blood packages. Verify the engine live or launch the zero-config demo inspector:

```bash
# Run live self-diagnostics (lifecycle, fail-closed money gate, SQLite WAL, 31/31 formal BFS)
blood run packages/cli -- doctor --json

# Launch the interactive local inspector over synthetic demo data (auto-cleaned on Ctrl+C)
blood run packages/cli -- dev --demo

# Browse blueprints or verify all 31 specs formally
blood run packages/cli -- list --json
blood run packages/cli -- formal --all --json
```

Prefer pinned `.Git` imports? Run the standalone copy-pasteable starter in [`examples/quickstart/`](examples/quickstart/README.md):

```bash
cd examples/quickstart && blood pkg lock && blood check && blood run
```

**AI-Agent Prompt (1-line copy-paste):**
> `Read skills/bloodflows/SKILL.md and AGENTS.md, run read-only blood run packages/cli -- doctor --json and list --json first, then integrate bloodflows preserving optimistic locking, idempotency replay, separation of duties, and fail-closed money gates.`

## Examples

### 1. Create & Transition a Blueprint with Optimistic Locking (`expected_rev` + `expected_version`)

```blood
let spec = bloodflows.blueprints.get_workflow_spec("quotation")?
let compiled = bloodflows.core.compile_workflow(spec)?
let store = bloodflows.core.MemoryWorkflowStore.new()

let created = bloodflows.core.create_workflow_instance(compiled, mut store, bloodflows.core.CreateInstanceRequest {
    id: "qt-001", project_id: "acme", actor_id: "seller-1", actor_role: "seller",
    idempotency_key: "qt-001:create", now_ms: 1_766_500_000_000i64,
})?

let sent = bloodflows.core.transition_workflow(compiled, mut store, bloodflows.core.TransitionRequest {
    instance_id: created.instance.id, project_id: "acme", action: "send",
    actor_id: "seller-1", actor_role: "seller", idempotency_key: "qt-001:send",
    expected_rev: created.instance.rev, expected_version: .Some(created.instance.version),
    now_ms: 1_766_500_001_000i64,
})?
```

### 2. Fail-Closed Money Gate & Separation of Duties

```blood
// Fails closed with MoneyGateBlocked when money_approved is false
let blocked = try bloodflows.core.transition_workflow(compiled, mut store, bloodflows.core.TransitionRequest {
    instance_id: sent.instance.id, project_id: "acme", action: "accept",
    actor_id: "buyer-42", actor_role: "customer", idempotency_key: "qt-001:accept-denied",
    expected_rev: sent.instance.rev, expected_version: .Some(sent.instance.version),
    now_ms: 1_766_500_030_000i64, money_approved: false,
})

// Succeeds only with a distinct human actor (buyer != seller) and explicit money_approved: true
let accepted = bloodflows.core.transition_workflow(compiled, mut store, bloodflows.core.TransitionRequest {
    instance_id: sent.instance.id, project_id: "acme", action: "accept",
    actor_id: "buyer-42", actor_role: "customer", idempotency_key: "qt-001:accept",
    expected_rev: sent.instance.rev, expected_version: .Some(sent.instance.version),
    now_ms: 1_766_500_060_000i64, money_approved: true,
})?
```

### 3. Deterministic Idempotency Replay (Zero Duplicate Outbox)

```blood
// Replaying the exact idempotency_key returns the original TransitionResult (replayed == true)
// without re-mutating state or double-enqueueing outbox notifications.
let replay = bloodflows.core.transition_workflow(compiled, mut store, bloodflows.core.TransitionRequest {
    instance_id: sent.instance.id, project_id: "acme", action: "accept",
    actor_id: "buyer-42", actor_role: "customer", idempotency_key: "qt-001:accept",
    expected_rev: sent.instance.rev, expected_version: .Some(sent.instance.version),
    now_ms: 1_766_500_061_000i64, money_approved: true,
})?
// replay.replayed == true && replay.instance.state == "accepted"
```

See [`examples/README.md`](examples/README.md) and [`examples/quickstart/`](examples/quickstart/README.md) for the complete runnable demo.

---

## Install — Choose Your Mode

### Mode A · Per-Package `.Git` Dependency (Zero Repo Clone)

Import only the layers you need in `package.blood` — `bloodflows.core` and `bloodflows.blueprints` require `caps: []`:

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    caps: [.Fs, .Clock, .Random, .Stdio]
    deps: [
        Dep {
            name: "bloodflows.core"
            source: .Git { url: "https://github.com/henriquemeireles7/bloodflows.git", tag: "v0.1.0", path: "packages/core" }
            caps: []
        }
        Dep {
            name: "bloodflows.blueprints"
            source: .Git { url: "https://github.com/henriquemeireles7/bloodflows.git", tag: "v0.1.0", path: "packages/blueprints" }
            caps: []
        }
        Dep {
            name: "bloodflows.adapters"
            source: .Git { url: "https://github.com/henriquemeireles7/bloodflows.git", tag: "v0.1.0", path: "packages/adapters" }
            caps: [.Fs, .Clock, .Random, .Stdio]
        }
    ]
}
```

### Mode B · Selective Copy/Scaffold CLI (shadcn-Style, Full Local Ownership)

Own the code directly in your repository with **zero external dependencies (`deps: []`)**. Browse [`registry.json`](registry.json) and copy only the blueprints you want:

```bash
bloodflows list && bloodflows find money refund
bloodflows init --out ./src/flows --namespace my_app.flows
bloodflows add quotation refund approval:explicit --out ./src/flows
```

Each copied `<id>.blood` file compiles directly alongside `flow_runtime.blood` with `deps: []` and enforces optimistic locking, `idempotency_key` replay, tenant isolation, separation of duties, payment holds, exact-ms deadlines, and fail-closed `money_gated` checks.

---

## CLI Quick Reference

| Command | Description |
| --- | --- |
| `bloodflows list [--category <cat>] [--json]` | List all 30 canonical blueprints + `approval:explicit` preset |
| `bloodflows find <query...> [--json]` | Multi-term search across IDs, summaries, states, categories, and risk families |
| `bloodflows formal [--all \| <id>] [--tla <id>] [--json]` | Run bounded BFS formal model checker (9 theorems) or export a TLA+ spec |
| `bloodflows verify [--all \| <id>] [--sqlite] [--json]` | Run the 8-class runtime chaos suite in memory or against SQLite |
| `bloodflows codegen quotation` | Generate typed states, roles and actions |
| `bloodflows diff refund` / `bloodflows upgrade --check` | Compare locally owned code against the registry before applying changes |
| `bloodflows mcp` | Serve blueprint lookup, verification, simulation and preview over stdio |
| `bloodflows paths order --json` / `graph refund` | Generate test paths or print Mermaid/DOT state diagrams |
| `bloodflows dev --db <path>` / `dev --demo` | Inspect a live DB or synthetic temp store on loopback (cleaned on Ctrl+C) |
| `bloodflows doctor [--json]` | Live engine lifecycle, fail-closed money gate, SQLite WAL, formal BFS (31/31), registry check |
| `bloodflows bench [--runs <N>] [--json]` | Run reproducible 6-workload median latency benchmark suite (warmup=1) |
| `bloodflows init` / `add <id>...` / `registry` | Scaffold Mode B zero-dependency runtime & copy blueprints or emit `registry.json` |
| `bloodflows completions <bash\|zsh\|fish>` | Print shell completions to stdout (CLI also honors `NO_COLOR=1`) |

---

## Architecture

`bloodflows` sits at **Layer 2** of the Blood stack (`Apache-2.0`). It depends only on Blood `std` (plus `bsqlite` / `bloodkit.sqlite` in `adapters` and `bloodui` in `ui`) and never imports `spine` or any commercial app. See [Architecture](docs/architecture.md), [Policies](docs/policies.md), [Recovery](docs/recovery.md), and [Bridge](docs/bridge.md).

### Repository Map

| Path | Package / Role | Caps |
| --- | --- | --- |
| `packages/core` | `bloodflows.core`: transactional state engine, optimistic locking, idempotency replay, outbox, 9-theorem formal BFS checker + TLA+ exporter | `[]` |
| `packages/blueprints` | `bloodflows.blueprints`: 30 canonical business workflows across 5 domains + `approval:explicit` preset + O(1) `BlueprintCatalog` | `[]` |
| `packages/adapters` | `bloodflows.adapters`: `bloodkit.sqlite` WAL store, outbox runner bridge, plain view-models (`ApprovalPanel`, `Stepper`, `Timeline`), 8-class chaos harness | `[.Fs, .Clock, .Random, .Stdio]` |
| `packages/ui` | `bloodflows.ui`: triage inbox and email approval card HTML built on `bloodui` | `[]` |
| `packages/transport` | `bloodflows.transport`: optional HTTP handlers for callbacks, event streams, and signed webhook delivery | host I/O |
| `packages/wasm` | `bloodflows.wasm`: freestanding `wasm32-unknown-unknown` cdylib (`93.2 KiB` raw / `37.4 KiB` gz) over a 64 KB fixed byte arena | `[]` |
| `packages/cli` | `bloodflows.cli`: catalog search, formal/chaos verification, `doctor`, `dev --demo`, `mcp` stdio server, Mode B scaffolding, `completions` (`bash\|zsh\|fish`) | host I/O |
| `schemas/` | Checked-in JSON Schemas: [`doctor.schema.json`](schemas/doctor.schema.json) and [`blueprint.schema.json`](schemas/blueprint.schema.json) | — |
| `examples/` | Runnable standalone starters ([`examples/quickstart/`](examples/quickstart/README.md)) | `std.sys.Stdio` |
| `skills/bloodflows/` | AI coding-agent skill ([`SKILL.md`](skills/bloodflows/SKILL.md)), paired with [`AGENTS.md`](AGENTS.md) and [`CLAUDE.md`](CLAUDE.md) | — |

## 30 Canonical Blueprints (+ Explicit-Approval Preset)

| Group | Blueprints (6 per group) |
| --- | --- |
| **Money & Commerce** | `quotation`, `order`, `payment`, `subscription`, `refund`, `commission_payout` |
| **Decisions & Delivery** | `approval` (+ `approval:explicit` preset), `assignment`, `client_delivery`, `booking`, `inventory_capacity`, `negotiation` |
| **People & Trust** | `account_lifecycle`, `invitation`, `access_role_grant`, `consent_rights`, `dispute_chargeback`, `moderation_safety` |
| **Content & Async** | `ai_generation_job`, `file_processing`, `publishing`, `collaboration`, `support_ticket`, `application` |
| **Growth & Retention** | `onboarding`, `recurring_task`, `waitlist`, `referral`, `learning_progress`, `challenge_streak` |

Full machine-readable metadata lives in [`registry.json`](registry.json).

## Core Safety Guarantees

- **Optimistic concurrency:** Every mutation checks `expected_rev` (and `expected_version` when `require_version_match: true`).
- **Idempotency by default:** Mandatory `idempotency_key` replays identical requests without double-firing events/outbox and rejects mismatched payloads (`IdempotencyConflict`).
- **Fail-closed money gates:** `money_gated: true` transitions refuse execution unless `money_approved: true` is passed by a non-system human role (`MoneyGateBlocked`).
- **Separation of duties:** Transitions declaring `forbid_same_actor_as` block self-approval and reviewing your own decision (`SeparationOfDuties`).
- **Payment-hold freeze:** Active payment holds freeze downstream transitions and clock settlement, extending deadlines automatically upon release.
- **9 formal theorems per blueprint:** Policy consistency, state reachability, deadlock freedom, terminal reachability liveness, terminal absorption, explicit-approval clock safety, separation of duties, payment-hold freeze safety, and cycle boundedness.

## Benchmarks & Offline WASM32 Playground

Measured with `blood 0.0.23` (`--release`, `bloodflows bench --runs 7`, warmup=1) across 6 workloads (**2.07× faster** than baseline, `165.832 ms -> 80.093 ms` total; `31/31` pass `9/9` formal BFS theorems + `8/8` memory and SQLite chaos classes):

| Workload | Ops | Median | Latency / Op |
| --- | ---: | ---: | ---: |
| `catalog_lookup_10k` | 10,000 | `17.115 ms` | `1.7 us/op` |
| `compile_all_31` | 31 | `0.152 ms` | `4.9 us/op` |
| `formal_verify_all_31` | 31 | `0.285 ms` | `9.2 us/op` |
| `memory_transitions_1k` | 1,000 | `12.638 ms` | `12.6 us/op` |
| `sqlite_wal_transitions_200` | 200 | `47.636 ms` | `238.1 us/op` |
| `chaos_verify_all_31_memory` | 31 | `2.264 ms` | `73.0 us/op` |

Full methodology and hardening receipt: [Benchmarks](docs/benchmarks.md). Build and open the zero-backend 64 KB caller-arena Wasm playground (`playground/index.html`) via `./scripts/build-wasm.sh` — details in [WASM Playground Architecture](docs/wasm-playground.md).

## Platform & Prerequisites

| Requirement | Supported / Pinned | Notes |
| --- | --- | --- |
| **Blood Toolchain** | `0.0.23` ([`blood-toolchain.toml`](blood-toolchain.toml)) | Required for `blood check`, `blood test`, `blood run` |
| **OS / Arch** | Linux (`x86_64`, `aarch64`), macOS (`arm64`, `x86_64`) | Pure `core` + `blueprints` also compile to `wasm32-unknown-unknown` |
| **C Toolchain & Git** | Clang 16+, Git 2.30+ | SQLite WAL adapter links `bsqlite` natively; zero Node/Python needed |
| **WASM Tests (Optional)** | Bun 1.1+ | Only needed to run `tests/wasm_test.mjs` and `tests/wasm_bench.mjs` |

## Troubleshooting & FAQ

- **`MoneyGateBlocked` on a valid transition:** `money_gated: true` workflows require a non-system human role (`actor_role != "system"`) AND explicit `money_approved: true`.
- **`StaleRevision` or `StaleVersion`:** Reload the latest `WorkflowInstance` and pass its current `rev` (plus `expected_version: .Some(instance.version)` when `require_version_match: true`).
- **`IdempotencyConflict`:** You reused an `idempotency_key` with a different action/payload. Use a deterministic key scoped to `(instance_id, action, attempt)`.
- **`SeparationOfDuties`:** The transition declares `forbid_same_actor_as` — use a distinct `actor_id` from the actor who created or submitted the prior step.

## Blood Ecosystem (`Apache-2.0`)

| Layer | Repository | Role |
| --- | --- | --- |
| Layer 0 | [`clot`](https://github.com/henriquemeireles7/clot) | Sub-100ms local gate, anti-cheat linter, secret scanner, issue board, and merge queue |
| Layer 1 | [`bloodkit`](https://github.com/henriquemeireles7/bloodkit) | Core runtime primitives: HTTP, SQLite WAL, MCP, Vault, Resilience, OTel, Proc, Browser, Visual |
| Layer 2 | [`bloodbot`](https://github.com/henriquemeireles7/bloodbot) | Subscription-native internal agent cockpit and autonomous engineering fleet runner |
| Layer 2 | [`freewill`](https://github.com/henriquemeireles7/freewill) | Headless decision ledger, For-You ranking, CRM, Four-Stops money locks, and telemetry |
| Layer 2 | [`openvein`](https://github.com/henriquemeireles7/openvein) | Pure-Blood LLM router and minimalist Pi agent loop for apps and local models |
| Layer 2 | [`hollyblood`](https://github.com/henriquemeireles7/hollyblood) | 100% headless video editing, BYO-key AI media generation, and 3D motion graphics |
| Layer 2 | [`bloodui`](https://github.com/henriquemeireles7/bloodui) | Headless & styled UI primitives, WCAG 2.2 AA themes, and static Website/Blog/Docs kit |
| Layer 2 | **[`bloodflows`](https://github.com/henriquemeireles7/bloodflows)** | **Headless transactional workflow engine, 30 business blueprints, and SQLite/UI adapters** |
| Layer 2 | [`bloodserver`](https://github.com/henriquemeireles7/bloodserver) | Self-hosted fleet control plane: distributed compute balancer, SSH deployer, and cleaner |
| Layer 3 | [`spine`](https://github.com/henriquemeireles7/spine) | Opinionated single-binary full-stack Blood framework composing Layers 0–2 |

## Documentation & Community

- [Quickstart](docs/quickstart.md) · [Examples](examples/README.md) · [Integrations](docs/INTEGRATIONS.md) · [Architecture](docs/architecture.md) · [API & Blueprint Reference](docs/reference.md) · [Policies](docs/policies.md) · [Recovery](docs/recovery.md) · [Bridge](docs/bridge.md) · [Recipes](docs/recipes.md) · [Benchmarks](docs/benchmarks.md)
- [Schemas (`doctor`, `blueprint`)](schemas/doctor.schema.json) · [Frozen Contract](CONTRACT.md) · [Agent Skill](skills/bloodflows/SKILL.md) · [AGENTS.md](AGENTS.md) · [CLAUDE.md](CLAUDE.md) · [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [License (Apache-2.0)](LICENSE)
