# Quickstart

Get a formally verified, transaction-safe workflow running in Blood `0.0.23` in under 60 seconds — with zero repository clone required.

`bloodflows` supports two first-class distribution modes:

| Mode | Best For | Upstream Updates | Local Customization |
| --- | --- | --- | --- |
| **Mode A · Per-package `.Git` dep** | Apps wanting pinned, immutable engine + blueprint packages | Bump `tag` in `package.blood` | Extend via wrapper specs or policy overrides |
| **Mode B · Selective CLI scaffold** | Apps wanting full local ownership of individual workflows (shadcn-style) | Re-run `bloodflows add` selectively | Edit generated `.blood` states, roles, deadlines, and money gates directly |

---

## Mode A: Per-Package `.Git` Blood Dependency (Zero Repo Clone)

Pick only the layers you need in `package.blood`. `bloodflows.core` and `bloodflows.blueprints` are 100% pure (`caps: []`). Only `bloodflows.adapters` requests storage capabilities (`[.Fs, .Clock, .Random, .Stdio]`) when you wire the SQLite WAL store.

### Pure Headless Setup (`bloodflows.core` + `bloodflows.blueprints`)

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    entry: "my_app.main"
    toolchain: "0.0.23"
    caps: [.Stdio]
    deps: [
        Dep {
            name: "bloodflows.core"
            source: .Git {
                url: "https://github.com/henriquemeireles7/bloodflows.git"
                tag: "v0.1.0"
                path: "packages/core"
            }
            caps: []
        }
        Dep {
            name: "bloodflows.blueprints"
            source: .Git {
                url: "https://github.com/henriquemeireles7/bloodflows.git"
                tag: "v0.1.0"
                path: "packages/blueprints"
            }
            caps: []
        }
    ]
}
```

### Full Production Setup (with `bloodflows.adapters` + SQLite WAL Grants)

Blood `0.0.23` enforces explicit transitive capability grants and forbids `std.sys.*.Live` providers inside library packages. Declare the transitive `Grant` entries for `bloodkit.sqlite` and `bsqlite` in your host binary's `package.blood`:

```blood
Package {
    name: "my_app"
    version: "0.1.0"
    entry: "my_app.main"
    toolchain: "0.0.23"
    caps: [.Fs, .Clock, .Random, .Stdio]
    deps: [
        Dep {
            name: "bloodflows.core"
            source: .Git {
                url: "https://github.com/henriquemeireles7/bloodflows.git"
                tag: "v0.1.0"
                path: "packages/core"
            }
            caps: []
        }
        Dep {
            name: "bloodflows.blueprints"
            source: .Git {
                url: "https://github.com/henriquemeireles7/bloodflows.git"
                tag: "v0.1.0"
                path: "packages/blueprints"
            }
            caps: []
        }
        Dep {
            name: "bloodflows.adapters"
            source: .Git {
                url: "https://github.com/henriquemeireles7/bloodflows.git"
                tag: "v0.1.0"
                path: "packages/adapters"
            }
            caps: [.Fs, .Clock, .Random, .Stdio]
        }
    ]
    grants: [
        Grant { via: ["bloodflows.adapters", "bloodkit.sqlite"], caps: [.Fs, .Clock, .Random, .Stdio] }
        Grant { via: ["bloodflows.adapters", "bloodkit.sqlite", "bsqlite"], caps: [.Clock, .Fs, .Stdio] }
    ]
}
```

### Minimal Runnable Example (`src/main.blood`)

Create a `quotation` instance, send it, and accept it with optimistic locking (`expected_rev` + `expected_version`), idempotency replay, and separation of duties:

```blood
namespace my_app

priv fn run_demo() -> str fails { bloodflows.core.WorkflowError } {
    let spec = bloodflows.blueprints.get_workflow_spec("quotation")?
    let compiled = bloodflows.core.compile_workflow(spec)?
    let store = bloodflows.core.MemoryWorkflowStore.new()

    let created = bloodflows.core.create_workflow_instance(
        compiled,
        mut store,
        bloodflows.core.CreateInstanceRequest {
            id: "qt-2026-001",
            project_id: "acme-studio",
            actor_id: "seller-1",
            actor_role: "seller",
            idempotency_key: "qt-2026-001:create",
            now_ms: 1_766_500_000_000i64,
        },
    )?

    let sent = bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: created.instance.id,
            project_id: "acme-studio",
            action: "send",
            actor_id: "seller-1",
            actor_role: "seller",
            idempotency_key: "qt-2026-001:send",
            expected_rev: created.instance.rev,
            expected_version: .Some(created.instance.version),
            now_ms: 1_766_500_001_000i64,
        },
    )?

    let accepted = bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: sent.instance.id,
            project_id: "acme-studio",
            action: "accept",
            actor_id: "buyer-42",
            actor_role: "customer",
            idempotency_key: "qt-2026-001:accept",
            expected_rev: sent.instance.rev,
            expected_version: .Some(sent.instance.version),
            now_ms: 1_766_500_060_000i64,
            money_approved: true,
        },
    )?

    "state=${accepted.instance.state} rev=${accepted.instance.rev} outbox=${accepted.outbox_enqueued.len()}"
}

pub fn main() -> u8 needs { std.sys.Stdio } {
    match try run_demo() {
        .Ok(line) => {
            let _ = try std.sys.Stdio.write_out(std.bytes.of_str("${line}\n"))
            0u8
        }
        .Err(err) => {
            let _ = try std.sys.Stdio.write_err_bytes(std.bytes.of_str("error=${bloodflows.core.error_code_key(err.code)}: ${err.violation}\n"))
            1u8
        }
    }
}
```

Run it with:

```bash
blood check && blood run
```

Expected output:

```text
state=accepted rev=3 outbox=1
```

> **Tip:** For repeated lookups or search in long-lived servers, build `let catalog = bloodflows.blueprints.BlueprintCatalog.new()` once and call `catalog.get_by_id("quotation")`, `catalog.get_preset("approval:explicit")`, or `catalog.find("refund")`.

---

## Mode B: Selective Copy / Scaffold CLI (Zero-Dependency Local Ownership)

If you want to own and modify blueprint definitions directly in your repository with **zero external dependencies (`deps: []`)**, scaffold only the workflows you need into your app source tree (shadcn-style). `bloodflows init` and `bloodflows add` emit a self-contained `flow_runtime.blood` engine plus editable `<id>.blood` workflow specs directly inside your namespace.

### 1. Browse the Catalog

```bash
bloodflows list
bloodflows find money refund
```

### 2. Initialize Local Flows Directory

```bash
bloodflows init --out ./src/flows --namespace my_app.flows
```

### 3. Add Specific Workflows

```bash
bloodflows add quotation refund approval:explicit --out ./src/flows
```

This generates clean, zero-dependency (`deps: []`) Blood source files inside your app:

```text
src/flows/
├── bloodflows.json          # tracks out_dir, namespace, and installed blueprint IDs
├── flow_runtime.blood       # self-contained zero-dep FlowStore & transition engine
├── quotation.blood          # quotation_spec() -> FlowSpec (editable, money_gated: true)
├── refund.blood             # refund_spec() -> FlowSpec (editable, money_gated: true)
└── approval_explicit.blood  # approval_explicit_spec() -> FlowSpec (editable)
```

### 4. Customize Directly in Your App

Open `./src/flows/refund.blood` and tailor states, roles, deadlines, or money-gate rules directly — your app's `package.blood` needs `deps: []`:

```blood
// Example edits inside your local ./src/flows/refund.blood:
// 1. Add a finance_lead role alongside founder:
//    roles: ["customer", "support", "finance_lead", "founder", "system"],
// 2. Keep fail-closed human money approval on disbursement:
//    policy: FlowPolicy {
//        requires_explicit_approval: true,
//        allow_self_approval: false,
//        freeze_on_payment_hold: true,
//        money_gated: true,
//        max_revisions: .None,
//        max_retries: .None,
//        require_version_match: false,
//    },
// 3. Execute directly with flow_runtime.blood:
//    let store = FlowStore.new()
//    let created = create_instance(refund_spec(), mut store, req)?
```

If you also use Mode A (`bloodflows.core`), you can re-prove all 9 formal safety theorems on customized specs via `bloodflows.core.formally_verify_workflow(spec, 25000u64)` in `blood test`.

---

## CLI Quick Commands

| Command | What It Does |
| --- | --- |
| `bloodflows list` | Lists all 30 canonical blueprints + `approval:explicit` preset with group, risk family, and money-gate flag. |
| `bloodflows find <query...>` | Multi-term trigram-indexed search across IDs, names, categories, states, and summaries (e.g., `bloodflows find refund money`). |
| `bloodflows formal --all` | Runs the bounded BFS formal safety checker (all 9 theorems) across every blueprint and prints configuration/transition counts. |
| `bloodflows verify --all` | Runs formal verification plus the 8-class chaos/failure test suite in memory on all 30 blueprints + preset. |
| `bloodflows verify --all --sqlite` | Runs the full 8-class verification suite against a live `SqliteWorkflowStore` (`bsqlite` + `bloodkit.sqlite`). |
| `bloodflows doctor` | Runs live engine lifecycle, fail-closed money gate, SQLite round-trip, formal BFS (31/31), and `registry.json` self-checks. |
| `bloodflows bench --runs 7` | Runs the reproducible 6-workload median latency benchmark suite (warmup=1). |
| `bloodflows registry` | Prints deterministic `bloodflows.registry.v1` JSON for tooling and Mode B discovery. |

---

## Next Steps

- Understand the engine invariants, transaction model, and 9 formal theorems: [Architecture](architecture.md)
- Look up all 30 blueprints, error codes, CLI flags, `registry.json`, and SQLite schema: [Reference](reference.md)
- Copy production Blood `0.0.23` patterns for money gates, payment holds, SQLite outbox recovery, `bloodui` view models, and custom formal proofs: [Recipes](recipes.md)
