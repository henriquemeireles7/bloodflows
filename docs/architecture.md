# Architecture

`bloodflows` is a Layer 2 open-source (`Apache-2.0`) Blood `0.0.23` workflow engine structured around three strict principles:

1. **Headless purity:** state transition logic, validation, and formal verification carry zero I/O capabilities (`caps: []`).
2. **Single-transaction correctness:** state updates, audit events, idempotency receipts, deadline settlements, and outbox rows commit atomically or roll back together.
3. **Fail-closed safety:** money-gated actions, separation of duties, payment holds, tenant boundaries, and PII/secret filters default to denying unsafe mutations.

---

## Layer Wall & Package Topology

```text
Layer 4 · Apps & Sites     (commercial apps, OSS apps — host binary provides std.sys.*.Live)
Layer 3 · Framework        (spine — never imported by bloodflows)
────────────────────────────────────────────────────────────────────────────────────────────
Layer 2 · bloodflows       bloodflows.core (caps: [])
                           └── bloodflows.blueprints (caps: [])
                               └── bloodflows.adapters (caps: [.Fs, .Clock, .Random, .Stdio])
────────────────────────────────────────────────────────────────────────────────────────────
Layer 1 · Core Primitives  bloodkit.sqlite, bsqlite (used ONLY in bloodflows.adapters)
Layer 0 · Gates & Std      Blood std (0.0.23), clot.lib (caps: [])
```

### Strict Dependency Boundaries

- `bloodflows.core` (`packages/core`): depends ONLY on Blood `std`. Zero capabilities (`caps: []`, `test_caps: []`).
- `bloodflows.blueprints` (`packages/blueprints`): depends ONLY on `bloodflows.core` and Blood `std`. Zero capabilities (`caps: []`).
- `bloodflows.adapters` (`packages/adapters`): wires `bloodflows.core` to `bloodkit.sqlite` / `bsqlite` (WAL SQLite store), provides the outbox runner bridge, projects plain view-model structs, and houses the 8-class chaos/property test harness. It does not depend on `bloodui`, so headless services (MCP, HTTP, job runners) get the store, waitpoints and webhook delivery without UI packages.
- `bloodflows.ui` (`packages/ui`): the only package that depends on `bloodui.core` / `bloodui.themes`. It renders the triage inbox (`triage_inbox`, `render_approval_panel`, `render_stepper`, `render_timeline`, `render_triage_inbox`, `triage_styles`, `triage_shortcuts`) and the email approval card (`to_email_approval_html`).
- **Zero `std.sys.*.Live` providers inside library packages:** library functions declare effects via `needs { ... }` and accept explicit clock timestamps (`now_ms: i64`). Only top-level binaries (your app or the `bloodflows` CLI) instantiate live system providers at the entrypoint.
- **One-way wall:** `bloodflows.*` NEVER imports `spine` or any downstream application.

---

## Pure Headless Core (`bloodflows.core`, `caps: []`)

### 1. Spec Validation & O(1) Compilation

Before any workflow executes, `compile_workflow(spec: WorkflowSpec)` runs `assert_valid_workflow_spec(spec)` and builds a `CompiledWorkflow` with O(1) lookup tables:

- `states: Set<str>`, `terminals: Set<str>`, `roles: Set<str>`
- `transitions_by_pair: Map<str, u64>` keyed by `(from_state, action)` separated by NUL (`\0`)
- `transitions_by_state: Map<str, Vec<u64>>` for fast outgoing-edge and available-action scans
- `deadlines_by_state: Map<str, u64>` enforcing at most one deterministic clock transition per state

Spec validation rejects structural errors (`InvalidSpec`, HTTP `400`) and policy contradictions (`PolicyContradiction`, HTTP `400`), including:

- `requires_explicit_approval == true` with `on_timeout == .AutoApprove`
- `money_gated == true` with `on_timeout == .AutoApprove`
- Any `by_clock: true` transition entering `approval_terminal_states` when `requires_explicit_approval || money_gated`
- Outgoing edges from terminal states, non-terminal states with zero outgoing transitions, undeclared roles/states, duplicate `(from, action)` pairs, or deadline durations outside `(0, MAX_TIMEOUT_MS]` (`31_536_000_000` ms = 365 days).

### 2. Single-Transaction Optimistic Locking (`rev` + `version`)

Every workflow instance tracks two distinct monotonic counters:

- **`rev: i64`** — starts at `1` on create and increments by `+1` on every committed mutation (human transition, clock hop, or hold toggle). Callers MUST pass `expected_rev`. Any mismatch fails with `409 StaleRevision`, and the store update performs a Compare-And-Swap (`update_instance_cas` / `WHERE project_id = ? AND id = ? AND rev = ?`).
- **`version: i64`** — starts at `1` and increments only on transitions marked `bumps_version: true` (for example, `revise` or `resubmit`). If `expected_version` is provided and mismatches `current.version`, or if `policy.require_version_match == true` and `expected_version` is `.None`, the engine fails with `409 StaleVersion`. This prevents a user from approving an older draft shown on a stale screen.

### 3. Mandatory Idempotency Replay & Conflict Detection

Every mutating request (`CreateInstanceRequest`, `TransitionRequest`, `HoldRequest`) requires a non-empty `idempotency_key` (up to `160` characters).

- Receipts are stored atomically inside the same transaction under `(project_id, instance_id, idempotency_key)` as `StoredIdempotency { instance_id, rev, event_seq, outbox_ids, request_hash }`.
- `request_hash` binds the operation tuple:
  - Create: `"__create__\0<actor_id>\0<actor_role>\0<mode_tag>"`
  - Transition: `"<action>\0<actor_id>\0<actor_role>"`
  - Hold: `"__hold__" | "__release_hold__"\0<actor_id>\0<actor_role>"`
- Replaying the same `idempotency_key` with a matching `request_hash` returns the original `TransitionResult` with `replayed: true` without mutating `rev`, appending duplicate events, or re-enqueuing outbox rows.
- Reusing an existing `idempotency_key` with a different `request_hash` fails closed with `409 IdempotencyConflict`.

### 4. Strict Tenant Isolation (`project_id`)

Every read, write, list, count, overdue sweep, event query, and outbox drain requires a canonical `project_id` matching `^[a-z0-9][a-z0-9-]{0,63}$`.

- Storage keys and SQL primary keys lead with `project_id`.
- Attempting to read or transition an instance owned by another `project_id` returns `.None` or `404 NotFound` — never confirming whether the instance exists in another tenant.

### 5. Case-Insensitive Separation of Duties

`WorkflowInstance.actors_by_action: Map<str, str>` records the `actor_id` for `"__create__"` and every executed action. When a transition declares `forbid_same_actor_as: Vec<str>`, the engine compares ASCII-lowercased identifiers (`ascii_lower_str`) so `"Alice"` and `"alice"` are treated as the same actor and rejected with `403 SeparationOfDuties`.

### 6. Payment-Hold Freezes & Deadline Extension

Workflows with `policy.freeze_on_payment_hold == true` support billing/dispute freezes via `set_workflow_hold`:

- Only privileged roles (`system`, `finance`, `founder`, `admin`, `owner`, `operator`) may toggle holds (`403 RoleForbidden` otherwise). Terminal states cannot be held (`409 TransitionNotAllowed`).
- While `held_at.is_some()`:
  - Any transition with `allowed_while_held: false` fails with `409 PaymentHeld`.
  - Clock deadlines are paused (`evaluate_clock_step` returns `.None`), so timers cannot expire or auto-approve during an active dispute.
- When `hold: false` releases the hold, `due_at` is extended by `max(0, now_ms - held_at)`, preserving the exact remaining review window.

### 7. Fail-Closed Money Gate (`money_gated: true`)

On workflows where `policy.money_gated == true`, any transition marked `requires_money_approval: true` fails closed with `403 MoneyGateBlocked` unless BOTH conditions hold:

1. `req.money_approved == true`
2. `req.actor_role != "system"` (automated jobs or clocks can never self-authorize money movement)

### 8. Exact-Millisecond Lazy Deadline Settlement

Deadlines are deterministic and require no background scheduler for correctness:

- Entering a state with a `WorkflowDeadlineSpec { state, after_ms, action }` sets `due_at = .Some(at_ms + after_ms)`.
- A clock transition fires if and only if `now_ms >= due_at` (never at `due_at - 1`).
- The settled event is stamped at the exact deadline instant `at = due_at` with `actor_id = "system:clock"`, `actor_role = "system"`, `by_clock = true`, and deterministic `idempotency_key = "clock:${id}:${rev}:${action}"`.
- Lazy settlement runs automatically at the start of `transition_workflow` (inside the same transaction before evaluating the human action), on `read_and_settle_instance`, and in batches via `sweep_overdue_workflows`.
- Chained deadlines within a single settlement are capped at `MAX_CLOCK_HOPS = 16` (`500 ClockHopLimit`). Timestamps earlier than `instance.updated_at` are rejected with `409 ClockRegression`.

### 9. Transactional Outbox, Tamper Protection & Exponential Backoff DLQ

Side effects never run inside a database transaction:

1. Transitions declaring `outbox: Vec<WorkflowOutboxSpec>` enqueue `WorkflowOutboxItem` rows in the same atomic transaction (`id = "${instance.id}:${event.seq}:${idx}:${topic}"`, `status = .Pending`, `attempts = 0`, `max_attempts = 5`).
2. `payload_json` is canonical JSON containing `projectId`, `mode` (`"test"` or `"live"`), `instanceId`, `workflowId`, `action`, `fromState`, `toState`, `rev`, `version`, and `at`.
3. `drain_workflow_outbox` verifies `is_outbox_tampered(item, project_id)` before invoking the delivery callback; any mismatched `project_id`, missing JSON object prefix, or altered `projectId`/`mode` token immediately transitions the item to `.DeadLetter` with `last_error = .Some("tampered_outbox_payload")`.
4. Items created with `is_test_mode: true` are marked `.Delivered` without invoking live side effects unless `allow_test_mode: true` is explicitly passed.
5. Delivery failures call `compute_outbox_retry`: `backoff = max(base_backoff_ms, 1) * (1 << clamp(attempts - 1, 0, 20))`, truncating `err_msg` at a UTF-8 character boundary (`<= 300` bytes). Once `attempts >= max_attempts`, the item moves to `.DeadLetter`.

### 10. PII/Secret Scrubbing, Metadata Hygiene & Rate Limiting

- `contains_pii_or_secret` scans `note` and every `metadata` value, rejecting (`422 PiiOrSecretDetected`) common secret token prefixes, credential assignment markers (`password=`, `secret:`, `api_key=`, `token:`, PEM headers), US SSNs (`NNN-NN-NNNN`), 16+ consecutive card digits, and email addresses.
- `note` is trimmed and bounded to `MAX_NOTE_LENGTH = 2000` bytes; `metadata` is bounded to `64` keys matching `^[A-Za-z0-9_.-]{1,64}$` (rejecting `__proto__`, `constructor`, `prototype`) and `MAX_PAYLOAD_BYTES = 16384` bytes serialized canonically.
- `WorkflowRateLimiter` provides bounded sliding-window rate limiting per `(project_id, bucket_key)` with LRU bucket eviction (`429 RateLimited`).

---

## Pure Store-Agnostic Evaluators

Every state machine rule lives in pure functions in `packages/core/src/engine.blood` and `packages/core/src/ops.blood`:

| Pure Evaluator | Output Struct | Shared By |
| --- | --- | --- |
| `evaluate_create` | `ComputedCreate` | `MemoryWorkflowStore`, `SqliteWorkflowStore` |
| `evaluate_clock_step` | `Option<ComputedClockStep>` | `MemoryWorkflowStore`, `SqliteWorkflowStore` |
| `evaluate_transition` | `ComputedStep` | `MemoryWorkflowStore`, `SqliteWorkflowStore` |
| `evaluate_hold` | `ComputedHold` | `MemoryWorkflowStore`, `SqliteWorkflowStore` |
| `is_outbox_tampered` / `compute_outbox_retry` | `bool` / `WorkflowOutboxItem` | Memory & SQLite outbox runners |
| `available_workflow_actions` | `Vec<AvailableAction>` | API handlers & `bloodui` view-model adapters |

Because both storage backends call the exact same pure evaluators:

- **`MemoryWorkflowStore` (`bloodflows.core`):** executes inside an explicit `UndoOp` undo-log (`begin_tx` / `commit_tx` / `rollback_tx`) that restores instances, pops events, and reverts idempotency/outbox writes in LIFO order on any error.
- **`SqliteWorkflowStore` (`bloodflows.adapters`):** opens via `SqliteWorkflowStore.open_wal(path)` or `SqliteWorkflowStore.open_memory()`, applies `workflow_migrations()`, and runs `sqlite_create_workflow_instance`, `sqlite_read_and_settle_instance`, `sqlite_transition_workflow`, `sqlite_set_workflow_hold`, `sqlite_sweep_overdue_workflows`, and `sqlite_drain_workflow_outbox` inside `BEGIN IMMEDIATE` WAL transactions over `bloodkit.sqlite` + `bsqlite`, enforcing `rev` CAS via SQL `WHERE project_id = ? AND id = ? AND rev = ?`.
- **Outbox Runner Bridge (`bloodflows.adapters`):** `run_memory_outbox_batch` and `run_sqlite_outbox_batch` (configured via `OutboxRunnerConfig`, returning `OutboxRunReport`) plus `requeue_dead_letter_memory` and `requeue_dead_letter_sqlite` (which re-verify `is_outbox_tampered` before requeuing) provide uniform worker scheduling and safe DLQ redrive across both stores.

There is zero business-logic duplication between fast unit tests and durable SQLite execution.

---

## Bounded BFS Formal Safety Model Checker

`formally_verify_workflow(spec: WorkflowSpec, max_configurations: u64)` (`packages/core/src/formal.blood`, `formal_checks.blood`) performs exhaustive breadth-first exploration over compact `ConfigNode(state_idx, revisions_used, retries_used, held)` tuples packed into a single `u64` key (`default cap = 25000`).

- Maintains `parent_by_key` to reconstruct minimal-length counterexample traces (`INIT:<state>`, `<action>-><to>`, `clock:<action>-><to>`, `__hold__`, `__release_hold__`).
- Maintains `reverse_adj` to run a backward reachability BFS from all terminal configurations for liveness proofs.

### The 9 Formal Theorems (`FormalTheoremId`)

| # | Enum Variant | Key | What It Proves |
| --- | --- | --- | --- |
| 1 | `PolicyConsistency` | `policy_consistency` | Zero spec errors or policy contradictions (`validate_workflow_spec` returns empty). |
| 2 | `ReachabilityCompleteness` | `reachability_completeness` | Every declared state in `states[]` is reachable from `initial_state`. |
| 3 | `DeadlockFreedom` | `deadlock_freedom` | Every reachable unheld non-terminal configuration has at least one enabled transition (accounting for revision/retry caps). |
| 4 | `TerminalReachabilityLiveness` | `terminal_reachability_liveness` | Every reachable configuration can still reach at least one terminal state (no inescapable livelock traps). |
| 5 | `TerminalAbsorptionSafety` | `terminal_absorption_safety` | Every state in `terminal_states[]` has zero enabled outgoing transitions. |
| 6 | `ExplicitApprovalClockSafety` | `explicit_approval_clock_safety` | When `requires_explicit_approval` or `money_gated` is true, no `by_clock` transition can enter `approval_terminal_states[]`. |
| 7 | `SeparationOfDutiesSafety` | `separation_of_duties_safety` | Every `forbid_same_actor_as` references a real action; when `allow_self_approval == false`, no unguarded path reaches `approval_terminal_states[]`; when `require_second_person_appeal == true`, appeal edges enforce `forbid_same_actor_as`. |
| 8 | `PaymentHoldFreezeSafety` | `payment_hold_freeze_safety` | When `freeze_on_payment_hold == true`, no `allowed_while_held` edge can enter `approval_terminal_states[]` while held. |
| 9 | `CycleBoundedness` | `cycle_boundedness` | When `allow_cycles == false`, the state graph has no cycles unguarded by `counts_as_revision` or `counts_as_retry` counters. |

### Deterministic TLA+ Specification Export

`export_tla_plus_spec(spec: WorkflowSpec) -> str` emits a self-contained TLA+ module (`MODULE Workflow_<id>`) with `VARIABLES state, rev, revisions, retries, held`, `TypeOK`, `Init`, per-edge `Step_<i>_<from>_<action>` actions (including hold/revision/retry guards), `Next`, `TerminalAbsorbing`, and `Spec` so specs can be independently checked with TLC.

---

## `bloodui` View-Model Adapters (`bloodflows.adapters`)

To keep UI rendering decoupled from database and state-machine internals, `bloodflows.adapters` projects `CompiledWorkflow`, `WorkflowInstance`, and `[WorkflowEvent]` into pure data view models ready for `bloodui` components. The structs live in `bloodflows.adapters` with no UI dependency; the HTML renderers that use `bloodui` live in `bloodflows.ui`:

- **`to_approval_panel_model` -> `ApprovalPanelViewModel`:** computes virtual-clock-settled `available_workflow_actions`, derives `ApprovalStatus` (`.Waiting` / `.Approved` / `.Rejected`), exposes `rev`, `version`, `is_held`, `hold_reason`, `due_at`, `remaining_ms`, and maps canonical approve/reject/edit action buttons (`ApprovalActionButton`) with `requires_money_approval` flags.
- **`to_stepper_model` -> `StepperViewModel`:** projects ordered `StepperStep` entries with `StepStatus` (`.Completed`, `.Current`, `.Upcoming`, `.TerminalSuccess`, `.TerminalEnded`, `.Held`), `current_step_index`, `total_steps`, `is_held`, and `is_terminal`.
- **`to_timeline_model` -> `TimelineViewModel`:** maps immutable `WorkflowEvent` audit rows into chronological `WorkflowTimelineEntry` records (`seq`, `at`, `actor_id`, `actor_role`, `action`, `from_state`, `to_state`, `by_clock`, `note`).
- **`to_workflow_inbox_card` -> `WorkflowInboxCard`:** compact cross-app summary card (`instance_id`, `project_id`, `workflow_id`, `workflow_name`, `state`, `rev`, `version`, `due_at`, `is_overdue`, `is_held`, `action_count`) for "Waiting for you" queues.
