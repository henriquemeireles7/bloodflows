# bloodflows

Pure-Blood (`0.0.23`, MIT) **headless transactional workflow engine, 30 formally verified business blueprints, and SQLite WAL / `bloodui` adapters**.

Zero Node, zero Python, zero runtime bloat. Every blueprint is proved deadlock-free, terminal-absorbing, and separation-of-duties-safe by a built-in bounded BFS formal model checker and verified by an 8-class chaos suite.

---

## 60-Second Install — Choose Your Mode

### Mode A · Per-Package `.Git` Dependency (Zero Repo Clone)

Import only the layers you need directly in `package.blood` — pure core and blueprints require `caps: []`:

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    caps: [.Fs, .Clock, .Random, .Stdio]
    deps: [
        Dep {
            name: "bloodflows.core"
            source: .Git { url: "https://github.com/henriquemeireles7/bloodflows.git", branch: "main", path: "packages/core" }
            caps: []
        }
        Dep {
            name: "bloodflows.blueprints"
            source: .Git { url: "https://github.com/henriquemeireles7/bloodflows.git", branch: "main", path: "packages/blueprints" }
            caps: []
        }
        // Optional: SQLite WAL store, outbox runner bridge, bloodui view-models, and 8-class chaos harness
        Dep {
            name: "bloodflows.adapters"
            source: .Git { url: "https://github.com/henriquemeireles7/bloodflows.git", branch: "main", path: "packages/adapters" }
            caps: [.Fs, .Clock, .Random, .Stdio]
        }
    ]
}
```

### Mode B · Selective Copy/Scaffold CLI (shadcn-Style, Full Local Ownership)

Own the code directly in your repository with **zero external dependencies (`deps: []`)**. Browse the machine-readable catalog ([registry.json](registry.json)) and copy only the blueprints you want:

```bash
# 1. Browse all 30 blueprints + explicit-approval preset
bloodflows list
bloodflows find money refund

# 2. Scaffold a zero-dependency local runtime (src/flows/flow_runtime.blood + bloodflows.json)
bloodflows init --out ./src/flows --namespace my_app.flows

# 3. Copy only the workflows you need — clean, readable, directly customizable Blood files
bloodflows add quotation refund approval:explicit --out ./src/flows
```

Each copied `<id>.blood` file compiles directly alongside `flow_runtime.blood` with `deps: []` and enforces optimistic locking (`rev` + `version`), `idempotency_key` replay, tenant isolation, separation of duties, payment holds, exact-ms deadlines, and fail-closed `money_gated` checks.

---

## CLI Quick Reference

| Command | Description |
|---|---|
| `bloodflows list [--category <cat>] [--json]` | List all 30 canonical blueprints + `approval:explicit` preset |
| `bloodflows find <query...> [--json]` | Multi-term search across IDs, summaries, states, categories, and risk families |
| `bloodflows formal [--all \| <id>] [--tla <id>] [--json]` | Run bounded BFS formal model checker (9 theorems) or export a TLA+ spec |
| `bloodflows verify [--all \| <id>] [--sqlite] [--json]` | Run the 8-class runtime chaos suite in memory or against SQLite |
| `bloodflows doctor [--json]` | Live engine lifecycle, fail-closed money gate, SQLite round-trip, formal BFS (31/31), and registry check |
| `bloodflows bench [--runs <N>] [--json]` | Run reproducible 6-workload median latency benchmark suite (warmup=1) |
| `bloodflows registry` | Emit deterministic machine-readable `registry.json` |
| `bloodflows init [--out <dir>] [--namespace <ns>] [--force]` | Initialize Mode B zero-dependency runtime & config |
| `bloodflows add <id>... [--out <dir>] [--namespace <ns>] [--force]` | Copy customizable `<id>.blood` blueprints (or `all`) into your project |

---

## Packages

- **`bloodflows.core`** (`packages/core`, `caps: []`) — Headless transactional state engine: optimistic locking (`rev` + `version`), mandatory `idempotency_key` replay, strict `project_id` isolation, separation of duties, payment-hold freezes, exact-millisecond deadline settlement, transactional outbox, and 9-theorem bounded BFS formal model checker + TLA+ exporter.
- **`bloodflows.blueprints`** (`packages/blueprints`, `caps: []`) — All 30 canonical business workflow blueprints across 5 domains + `approval:explicit` preset and O(1) `BlueprintCatalog`.
- **`bloodflows.adapters`** (`packages/adapters`, `caps: [.Fs, .Clock, .Random, .Stdio]`) — `bloodkit.sqlite` WAL persistent store, outbox delivery runner bridge, `bloodui` view-model adapters (`ApprovalPanel`, `Stepper`, `Timeline`), and 8-class chaos/fuzz/race harness.
- **`bloodflows.cli`** (`packages/cli`) — Standalone CLI binary for catalog search, formal verification, chaos verification, doctor diagnostics, `registry.json` generation, and Mode B scaffolding.

---

## 30 Canonical Blueprints (+ Explicit-Approval Preset)

| Group | Blueprints (6 per group) |
|---|---|
| **Money & Commerce** | `quotation`, `order`, `payment`, `subscription`, `refund`, `commission_payout` |
| **Decisions & Delivery** | `approval` (+ `approval:explicit` preset), `assignment`, `client_delivery`, `booking`, `inventory_capacity`, `negotiation` |
| **People & Trust** | `account_lifecycle`, `invitation`, `access_role_grant`, `consent_rights`, `dispute_chargeback`, `moderation_safety` |
| **Content & Async** | `ai_generation_job`, `file_processing`, `publishing`, `collaboration`, `support_ticket`, `application` |
| **Growth & Retention** | `onboarding`, `recurring_task`, `waitlist`, `referral`, `learning_progress`, `challenge_streak` |

Full machine-readable metadata lives in [registry.json](registry.json).

---

## Core Safety Guarantees

- **Optimistic concurrency:** Every mutation checks `expected_rev` (and `expected_version` when `require_version_match: true`).
- **Idempotency by default:** Mandatory `idempotency_key` replays identical requests without double-firing events/outbox and rejects mismatched payloads (`IdempotencyConflict`).
- **Fail-closed money gates:** `money_gated: true` transitions refuse execution unless `money_approved: true` is passed by a non-system human role (`MoneyGateBlocked`).
- **Separation of duties:** Transitions declaring `forbid_same_actor_as` block self-approval and reviewing your own decision (`SeparationOfDuties`).
- **Payment-hold freeze:** Active payment holds freeze downstream transitions and clock settlement, extending deadlines automatically upon release.
- **9 formal theorems per blueprint:** Policy consistency, state reachability, deadlock freedom, terminal reachability liveness, terminal absorption, explicit-approval clock safety, separation of duties, payment-hold freeze safety, and cycle boundedness.

---

## Benchmarks & Verification Receipt (`v0.1.0`)

Measured with `blood 0.0.23` (`--release`, `bloodflows bench --runs 7`, warmup=1) after 3 speed rounds and full `ten-rounds` security hardening (**2.07× faster** than baseline, `165.832 ms -> 80.093 ms` total across all 6 workloads):

| Workload | Ops | Post-Hardening Median | Latency / Op |
| --- | ---: | ---: | ---: |
| `catalog_lookup_10k` | 10,000 | `17.115 ms` | `1.7 us/op` |
| `compile_all_31` | 31 | `0.152 ms` | `4.9 us/op` |
| `formal_verify_all_31` | 31 | `0.285 ms` | `9.2 us/op` |
| `memory_transitions_1k` | 1,000 | `12.638 ms` | `12.6 us/op` |
| `sqlite_wal_transitions_200` | 200 | `47.636 ms` | `238.1 us/op` |
| `chaos_verify_all_31_memory` | 31 | `2.264 ms` | `73.0 us/op` |
| **Total (6 Workloads)** | — | **`80.093 ms`** | **`2.07×` vs baseline** |

- **Formal & Chaos Proofs:** `31/31` workflows pass all `9/9` formal BFS theorems, `8/8` memory chaos classes, and `8/8` SQLite chaos classes (`bloodflows doctor` = `HEALTHY`).
- **Full methodology, round progression, and `ten-rounds` hardening summary:** [Benchmarks & Hardening Receipt](docs/benchmarks.md).

---

## Documentation & Layer Contract

- [Quickstart](docs/quickstart.md) · [Architecture](docs/architecture.md) · [API & Blueprint Reference](docs/reference.md) · [Recipes](docs/recipes.md) · [Benchmarks](docs/benchmarks.md) · [Frozen Contract](CONTRACT.md)
- **Layer 2 OSS Purity:** Depends only on Blood `std` (and `bsqlite` + `bloodkit.sqlite` in `bloodflows.adapters`). Never imports `bloodspine` or any private commercial application.
