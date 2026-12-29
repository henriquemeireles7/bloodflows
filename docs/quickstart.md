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

## Typed scaffolds and upgrades

```bash
bloodflows codegen quotation refund --out ./src/flows
bloodflows diff refund --out ./src/flows
bloodflows upgrade --check --out ./src/flows
bloodflows upgrade --apply --out ./src/flows
```

`codegen` adds a companion file per workflow. For quotation, pass the action `.Send` and role `.Seller` to `quotation_transition`. The wrapper checks the workflow ID and forwards the instance's current revision and version. Regenerate after changing the built-in spec. Local changes to states, actions or roles also require editing the companion file.

The v2 manifest tracks SHA-256 baselines. A check or diff never writes. An upgrade preflights every selected target and refuses changed or missing files. An apply with no IDs also covers the runtime. An unmodified v1 installation acquires baselines on its next apply. Back up your work before using `--force`, which allows overwrites. Each file is replaced independently. Review any partial update after an I/O failure.

Use `--registry ./team.json` with add, diff and upgrade to select a trusted local overlay. The document has `schema` equal to `bloodflows.overlay.v1` and a `workflows` array. Each entry supplies an `id` such as `returns` and `source` containing the full Blood file in the project namespace, including `pub fn returns_spec()`. Typed bindings are limited to built-in workflows. Supply the overlay again on subsequent upgrades.

## Agent tools and local inspection

Start `bloodflows mcp` as a stdio server. Its read-only tools are `list_blueprints`, `find_blueprints`, `get_blueprint_spec`, `formal_verify_spec`, `simulate_trace` and `scaffold_preview`. Simulation uses a fresh test store with a 128-step limit. It never delivers outbox entries.

```bash
bloodflows dev --demo --assets .
bloodflows dev --db ./example.sqlite --port 4173 --assets .
```

`--demo` needs no database. It seeds a fresh store under `XDG_RUNTIME_DIR` (a per-user RAM disk on Linux) or, when that is unset, the temp directory (`TMPDIR`), through the real engine: 11 test-mode instances of `order`, `approval` and `invitation` with fake `demo-*` actors, delivered and pending outbox rows, and one bounced email with an open dead-letter incident. It prints where the store lives and deletes it on Ctrl+C. It cannot be combined with `--db`.

Point `--assets` at a matching trusted bloodflows checkout. Visit `http://127.0.0.1:4173/`. This read-only inspector is intended for a private development machine. Local processes can read the exposed project and instance identifiers. Stop it with Ctrl+C.

- **Live DB** lists recent instances, incidents, delivery attempts and outbox records. Click a view to refresh. **Events** loads up to 256 records for one project and instance. Actors receive local aliases. Notes, message bodies, replay snapshots and metadata stay in SQLite.
- **Clone & Pin to Sandbox** replays a compatible built-in history into a new test arena. It replaces the running sandbox. Review divergence errors for customized or incomplete histories. Delivery attempts are simulated only for matching items within the sandbox retry limit.
- **Spec Builder** lets you change the initial state, targets and existing deadlines. A money gate can only be enabled. Export requires successful native and WASM verification. Use the resulting source with the Mode B runtime in namespace `flows`.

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
