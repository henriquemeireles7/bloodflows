# Reference

Complete API catalog for `bloodflows` `v0.1.0` (Blood `0.0.23`): all 30 canonical blueprints + explicit-approval preset, error codes, core constants, CLI commands, `registry.json` schema, and SQLite WAL schema.

---

## 30 Canonical Workflow Blueprints

> **Note on `money_gated`:** All 6 **Money & Commerce** blueprints (`01`–`06`) plus `#17 dispute_chargeback` and `#28 referral` (8 blueprints total) default fail-closed with `money_gated: true` and `requires_money_approval: true` on their financial authorization/disbursement transitions (`money_approved: true` by a non-`system` human role required).
>
> **Lookup API (`bloodflows.blueprints`):** `get_workflow_spec(id) -> WorkflowSpec fails { WorkflowError }`, `get_workflow_by_number(num) -> Option<WorkflowSpec>`, `get_workflow_preset(preset_id) -> Option<WorkflowSpec>` (supports `"approval:explicit"` and alias `"approval:zeny-build"`), `find_workflows(query)`, and `BlueprintCatalog.new()` for O(1) indexed access.

### Group 1: Money & Commerce (`01`–`06`)

| # | `id` | `category` | `risk_family` | `money_gated` | `initial_state` | `terminal_states` | `summary` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | `quotation` | `money_commerce` | `public` | `true` | `draft` | `accepted`, `declined`, `expired` | Locks scope and price before work starts so customers never pay an outdated quote. |
| 02 | `order` | `money_commerce` | `money` | `true` | `created` | `completed`, `canceled`, `disputed` | Connects settled payment to fulfillment and freezes delivery during disputes. |
| 03 | `payment` | `money_commerce` | `money` | `true` | `initiated` | `settled`, `recovered`, `written_off` | Guarantees exact cent totals, idempotent retries, and clean dunning recovery. |
| 04 | `subscription` | `money_commerce` | `money` | `true` | `trialing` | `canceled`, `expired` | Aligns paid access, pauses, and dunning grace periods with billing state. |
| 05 | `refund` | `money_commerce` | `money` | `true` | `requested` | `denied`, `refunded`, `failed` | Enforces fail-closed founder money approval, eligibility checks, and clean access revocation. |
| 06 | `commission_payout` | `money_commerce` | `money` | `true` | `accrued` | `paid`, `clawed_back` | Holds creator and affiliate earnings through refund windows before human-approved payouts. |

### Group 2: Decisions & Delivery (`07`–`12` + `approval:explicit` Preset)

| # | `id` | `category` | `risk_family` | `money_gated` | `initial_state` | `terminal_states` | `summary` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 07 | `approval` | `decisions_delivery` | `realtime` | `false` | `draft` | `approved`, `auto_approved`, `rejected_final`, `expired` | Version-locked review with revision caps, deterministic 48h deadlines, and second-person appeal. |
| 07* | `approval:explicit` *(preset)* | `decisions_delivery` | `realtime` | `false` | `draft` | `approved`, `rejected_final` | Explicit human sign-off preset (`requires_explicit_approval: true`, `on_timeout: .Pause`) where silence pauses instead of auto-approving. |
| 08 | `assignment` | `decisions_delivery` | `realtime` | `false` | `open` | `completed`, `expired` | Prevents double-claiming work and releases abandoned jobs on timeout. |
| 09 | `client_delivery` | `decisions_delivery` | `realtime` | `false` | `planned` | `closed` | Multi-milestone project delivery with explicit client sign-off and temporary access handover. |
| 10 | `booking` | `decisions_delivery` | `realtime` | `false` | `available` | `completed`, `no_show`, `canceled` | Holds time slots briefly during checkout so two people never double-book the same slot. |
| 11 | `inventory_capacity` | `decisions_delivery` | `realtime` | `false` | `available` | `fulfilled`, `released` | Caps limited spots or daily capacity under simultaneous traffic with automatic hold release. |
| 12 | `negotiation` | `decisions_delivery` | `public` | `false` | `proposed` | `agreed`, `withdrawn`, `expired` | Tracks structured counter-offers so only the latest agreed version can be signed. |

### Group 3: People & Trust (`13`–`18`)

| # | `id` | `category` | `risk_family` | `money_gated` | `initial_state` | `terminal_states` | `summary` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 13 | `account_lifecycle` | `people_trust` | `standard` | `false` | `guest` | `deleted` | Manages guest-to-account migration, verification, suspension, and verifiable deletion. |
| 14 | `invitation` | `people_trust` | `public` | `false` | `created` | `accepted`, `declined`, `revoked`, `expired` | Single-use hashed invites with expiry, separation of duties, and instant revocation. |
| 15 | `access_role_grant` | `people_trust` | `standard` | `false` | `requested` | `revoked` | Time-boxed scoped permissions with separation of duties and instant token revocation. |
| 16 | `consent_rights` | `people_trust` | `standard` | `false` | `disclosed` | `withdrawn` | Tracks versioned legal disclosures, email opt-in, and timed usage/ad rights. |
| 17 | `dispute_chargeback` | `people_trust` | `money` | `true` | `opened` | `won`, `lost` | Freezes fulfillment on bank disputes and enforces evidence submission deadlines. |
| 18 | `moderation_safety` | `people_trust` | `standard` | `false` | `reported` | `warned`, `upheld`, `restored` | Protects apps with user content using audited review actions and second-person appeals. |

### Group 4: Content & Async (`19`–`24`)

| # | `id` | `category` | `risk_family` | `money_gated` | `initial_state` | `terminal_states` | `summary` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 19 | `ai_generation_job` | `content_async` | `async` | `false` | `budget_checked` | `delivered`, `credits_refunded` | Checks budget and reserves credits before model calls and auto-refunds on terminal failure. |
| 20 | `file_processing` | `content_async` | `async` | `false` | `upload_signed` | `ready`, `quarantined`, `expired` | Manages signed uploads, validation, media transforms, quarantine, and orphan cleanup. |
| 21 | `publishing` | `content_async` | `async` | `false` | `draft` | `rolled_back`, `archived` | Schedules, publishes, and safely rolls back posts, carousels, and pages without double-posting. |
| 22 | `collaboration` | `content_async` | `realtime` | `false` | `open` | `archived` | Coordinates multi-device edits with version-locked conflict detection and resolution. |
| 23 | `support_ticket` | `content_async` | `standard` | `false` | `opened` | `closed` | Tracks reply SLA targets, escalations, auto-close windows, and clean reopen cycles. |
| 24 | `application` | `content_async` | `public` | `false` | `draft` | `accepted`, `rejected` | Qualifies buyers, creators, or partners with screening, waitlisting, and info requests. |

### Group 5: Growth & Retention (`25`–`30`)

| # | `id` | `category` | `risk_family` | `money_gated` | `initial_state` | `terminal_states` | `summary` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 25 | `onboarding` | `growth_retention` | `standard` | `false` | `started` | `completed`, `skipped` | Resumes multi-step setup across devices and triggers capped nudges without spam. |
| 26 | `recurring_task` | `growth_retention` | `standard` | `false` | `scheduled` | `next_occurrence` | Handles scheduled occurrences, reminders, snoozes, misses, and next-occurrence rollovers. |
| 27 | `waitlist` | `growth_retention` | `public` | `false` | `joined` | `claimed`, `expired`, `left` | Issues time-boxed invite windows and automatically promotes unclaimed spots to the next prospect. |
| 28 | `referral` | `growth_retention` | `money` | `true` | `link_issued` | `rewarded`, `reversed` | Rewards referrers only after real settled non-refunded purchases and blocks self-referrals. |
| 29 | `learning_progress` | `growth_retention` | `standard` | `false` | `locked` | `mastered` | Unlocks lessons and tools strictly after prior prerequisites pass with bounded retries. |
| 30 | `challenge_streak` | `growth_retention` | `standard` | `false` | `enrolled` | `completed`, `broken` | Runs verified habit challenges with grace days and deterministic streak expiration. |

---

## `WorkflowErrorCode` Reference

All failures return `WorkflowError { code, status, violation, why, fix }` (`packages/core/src/lib.blood`).

| Variant | Wire Key (`error_code_key`) | HTTP | Cause & Remediation |
| --- | --- | --- | --- |
| `.InvalidSpec` | `invalid_spec` | `400` | Structural error in `WorkflowSpec` (missing state, terminal outgoing edge, invalid deadline, deadlock). Fix the spec and re-run `validate_workflow_spec`. |
| `.PolicyContradiction` | `policy_contradiction` | `400` | Contradictory policy flags (e.g., `requires_explicit_approval` or `money_gated` combined with `on_timeout: .AutoApprove` or clock-to-approval edge). Align `on_timeout` and clock transitions with policy. |
| `.InvalidInput` | `invalid_input` | `400` / `422` | Bad `project_id`, identifier, negative timestamp, `expected_rev < 1`, forbidden metadata key (`__proto__`/`constructor`/`prototype`), or oversized note/metadata (`422`). Validate inputs at API boundary. |
| `.PiiOrSecretDetected` | `pii_or_secret_detected` | `422` | `note` or `metadata` matched a secret prefix, credential KV marker, SSN, 16+ card digits, or email pattern. Strip secrets/PII and store opaque references instead. |
| `.NotFound` | `not_found` | `404` | Instance does not exist, belongs to a different `project_id`, or belongs to a different `workflow_id`. Verify `project_id`, `workflow_id`, and `instance_id`. |
| `.AlreadyExists` | `already_exists` | `409` | `create_workflow_instance` called for an existing `(project_id, id)` with a different `idempotency_key`. Use a new `id` or replay the original `idempotency_key`. |
| `.StaleRevision` | `stale_revision` | `409` | `expected_rev != instance.rev` (concurrent update or deadline settled). Reload the instance and retry with the latest `rev`. |
| `.StaleVersion` | `stale_version` | `409` | `expected_version != instance.version`, or missing `expected_version` when `policy.require_version_match == true`. Refresh the UI to display the latest version before acting. |
| `.TransitionNotAllowed` | `transition_not_allowed` | `409` | No edge matches `(current.state, action)`, action is clock-only (`by_clock: true` + `["system"]`), or attempting to toggle hold on a terminal state. Query `available_workflow_actions`. |
| `.RoleForbidden` | `role_forbidden` | `403` | `actor_role` is not declared on the workflow, not in `tr.allowed_roles`, or not a privileged hold role (`system`, `finance`, `founder`, `admin`, `owner`, `operator`). Act with an authorized role. |
| `.SeparationOfDuties` | `separation_of_duties` | `403` | Case-insensitive `actor_id` matches a prior actor listed in `tr.forbid_same_actor_as`. Assign a different authorized person. |
| `.PaymentHeld` | `payment_held` | `409` | Instance has an active payment hold (`held_at.is_some()`) and the transition does not set `allowed_while_held: true`. Release the payment hold first via `set_workflow_hold(..., hold: false)`. |
| `.MoneyGateBlocked` | `money_gate_blocked` | `403` | `policy.money_gated && tr.requires_money_approval` and either `req.money_approved == false` or `req.actor_role == "system"`. Obtain explicit human approval and pass `money_approved: true` with a human role. |
| `.GuardFailed` | `guard_failed` | `409` | Policy counter exhausted (`revisions_used >= max_revisions` or `retries_used >= max_retries`). Take an alternate path (approve, reject, escalate, or refund). |
| `.TestLiveMismatch` | `test_live_mismatch` | `409` | Mismatch between test-mode instance/outbox state and live-mode execution boundary. Keep test and live modes strictly separated. |
| `.RateLimited` | `rate_limited` | `429` | `WorkflowRateLimiter.check` exceeded `max_requests` within `window_ms` for `(project_id, bucket_key)`. Retry after the window advances. |
| `.ClockHopLimit` | `clock_hop_limit` | `500` | Lazy deadline settlement exceeded `MAX_CLOCK_HOPS` (`16`) chained transitions in one step. Ensure deadline chains terminate within 16 hops. |
| `.ClockRegression` | `clock_regression` | `409` | `req.now_ms < instance.updated_at`. Pass a monotonic epoch millisecond timestamp. |
| `.IdempotencyConflict` | `idempotency_conflict` | `409` | `idempotency_key` was already committed with a different canonical `request_hash` (including `workflow_id`, `action`, `actor_id`, `actor_role`, `money_approved`, `expected_version`, `note`, or `metadata_patch`). Generate a fresh `idempotency_key` for distinct actions. |
| `.StorageError` | `storage_error` | `500` | Underlying storage/SQLite error during transaction commit or query execution. Inspect database health, WAL permissions, and retry safely with the same `idempotency_key`. |

### Core Limits & Constants (`bloodflows.core`)

| Constant | Value | Meaning |
| --- | --- | --- |
| `MAX_TIMEOUT_MS` | `31_536_000_000i64` | Maximum deadline duration (365 days in ms). |
| `MAX_NOTE_LENGTH` | `2000u64` | Maximum byte length for `note` and individual metadata values. |
| `MAX_PAYLOAD_BYTES` | `16384u64` | Maximum serialized canonical JSON size for `metadata` (max `64` keys). |
| `MAX_CLOCK_HOPS` | `16u64` | Maximum chained clock transitions per settlement call. |
| `MAX_IDEMPOTENCY_KEY_LENGTH` | `160u64` | Maximum byte length for `idempotency_key`. |
| `MAX_ACTOR_ID_LENGTH` | `160u64` | Maximum byte length for `actor_id`. |
| `MAX_INSTANCE_ID_LENGTH` | `160u64` | Maximum byte length for `instance_id` / `id`. |
| `MAX_SCHEDULE_ID_LENGTH` | `120u64` | Maximum byte length for a `schedule_id` passed to `schedule_fire_key`. |
| `MAX_CRON_EXPR_LENGTH` | `256u64` | Maximum byte length for a cron expression. |
| `MAX_CRON_AFTER_MS` | `253_402_300_799_999i64` | Latest `after_ms` accepted by `next_fire_after` (end of year 9999 UTC). |
| `CRON_SEARCH_DAYS` | `3288i64` | Search window (9 years, covering the 8-year Feb 29 gap around 2100) before `next_fire_after` fails closed. |

### Recurring Schedules (`bloodflows.core`)

Pure and UTC only; core has no clock. `parse_cron(expr) -> CronSpec` accepts 5 fields (minute hour day-of-month month day-of-week) with `*`, numbers, `a,b`, `a-b`, `*/n` and `a-b/n`; day-of-week `0` and `7` are Sunday. Names, `?`, `L`, `W`, `#`, seconds/year fields, out-of-range values, empty parts, step `0`, reversed ranges and dates that never exist (`0 0 30 2 *`) fail with `.InvalidSpec`. As in Vixie cron, when both day fields are restricted (neither starts with `*`) a day matches if either matches. `next_fire_after(spec, after_ms)` returns the first whole minute strictly after `after_ms` in epoch ms. `schedule_fire_key(schedule_id, fire_at_ms)` returns `sched:<id>:<fire_at_ms>`; pass it as `idempotency_key` so a repeated tick replays instead of creating a second instance.

---

### `bloodflows.adapters` Public Exports

| Area | Exports |
| --- | --- |
| **SQLite WAL Store** | `SqliteWorkflowStore.open_wal`, `SqliteWorkflowStore.open_memory`, `SqliteWorkflowStore.close`, `workflow_migrations`, `sqlite_create_workflow_instance`, `sqlite_read_and_settle_instance`, `sqlite_transition_workflow`, `sqlite_set_workflow_hold`, `sqlite_sweep_overdue_workflows`, `sqlite_drain_workflow_outbox` |
| **Outbox Runner Bridge** | `OutboxRunnerConfig`, `OutboxRunReport`, `run_memory_outbox_batch`, `run_sqlite_outbox_batch`, `requeue_dead_letter_memory`, `requeue_dead_letter_sqlite` |
| **`bloodui` View Models** | `ApprovalStatus`, `ApprovalActionButton`, `ApprovalPanelViewModel`, `StepStatus`, `StepperStep`, `StepperViewModel`, `WorkflowTimelineEntry`, `TimelineViewModel`, `WorkflowInboxCard`, `to_approval_panel_model`, `to_stepper_model`, `to_timeline_model`, `to_workflow_inbox_card` |
| **Chaos & Property Suite** | `FailureClassId`, `FailureClassResult`, `WorkflowVerificationReport`, `FuzzRunResult`, `ConcurrencyRaceResult`, `verify_workflow_spec_memory`, `verify_workflow_spec_sqlite`, `verify_workflow_spec_sqlite_wal`, `run_workflow_property_fuzz`, `run_workflow_concurrency_race_memory`, `run_workflow_concurrency_race_sqlite`, `run_workflow_concurrency_race_sqlite_wal` |

---

## CLI Command & Flag Reference

| Command | Flags | Description |
| --- | --- | --- |
| `bloodflows list` | `--category <cat>`, `--json` | Lists all 30 canonical blueprints + `approval:explicit` preset, optionally filtered by category (`money_commerce`, `decisions_delivery`, `people_trust`, `content_async`, `growth_retention`). |
| `bloodflows find <query...>` | `--json` | Case-insensitive multi-term search across blueprint number, ID, name, category, states, risk family, and summary (including `approval:explicit`). |
| `bloodflows formal [<id>]` | `--all`, `--tla <id>`, `--json` | Runs the 9-theorem BFS formal checker on one workflow or `--all` (all 31). Pass `--tla <id>` to emit the deterministic TLA+ spec. |
| `bloodflows verify [<id>]` | `--all`, `--sqlite`, `--json` | Runs formal verification + the 8-class runtime chaos suite (`MemoryWorkflowStore` by default, or `SqliteWorkflowStore` with `--sqlite`). |
| `bloodflows doctor` | `--json` | Runs live engine lifecycle, fail-closed money-gate check, SQLite round-trip, formal BFS (31/31), and `registry.json` sync check. |
| `bloodflows bench` | `--runs <N>`, `--json` | Runs the reproducible 6-workload median latency benchmark suite (default `--runs 7`, warmup=1, capped at 50). |
| `bloodflows registry` | *(none)* | Prints deterministic `bloodflows.registry.v1` JSON to stdout. |
| `bloodflows init` | `--out <dir>` (default `./src/flows`), `--namespace <ns>` (default `flows`), `--force` | Scaffolds zero-dependency `flow_runtime.blood` + `bloodflows.json` for Mode B local ownership. |
| `bloodflows add <id...>` | `--out <dir>` (default `./src/flows`), `--namespace <ns>`, `--force` | Copies one or more self-contained `<id>.blood` blueprints (or `all`) into `--out` and updates `bloodflows.json`. |
| `bloodflows version` | `--version`, `-V`, `help`, `--help`, `-h` | Prints CLI version (`bloodflows 0.1.0`) or command usage. |

---

## `registry.json` Schema

`registry.json` at the repository root (generated deterministically via `bloodflows registry`) indexes every Mode A package and Mode B scaffoldable workflow (`30` canonical blueprints + `approval:explicit` preset = `31` entries):

```json
{
  "schema": "bloodflows.registry.v1",
  "version": "0.1.0",
  "repository": "https://github.com/henriquemeireles7/bloodflows.git",
  "license": "Apache-2.0",
  "packages": [
    {
      "name": "bloodflows.core",
      "path": "packages/core",
      "caps": [],
      "description": "Pure headless transactional workflow engine, optimistic locking, idempotency replay, deadlines, outbox, and bounded BFS formal model checker"
    },
    {
      "name": "bloodflows.blueprints",
      "path": "packages/blueprints",
      "caps": [],
      "description": "30 formally verified business workflow blueprints across 5 domains plus explicit-approval preset and O(1) catalog"
    },
    {
      "name": "bloodflows.adapters",
      "path": "packages/adapters",
      "caps": [".Fs", ".Clock", ".Random", ".Stdio"],
      "description": "SQLite WAL persistent store adapter, transactional outbox runner bridge, bloodui view-model adapters, and 8-class chaos verification suite"
    }
  ],
  "workflows": [
    {
      "num": 5,
      "id": "refund",
      "name": "Refund",
      "category": "money_commerce",
      "maturity": "proven",
      "risk_family": "money",
      "money_gated": true,
      "requires_explicit_approval": true,
      "summary": "Enforces founder money approval, eligibility checks, and clean access revocation.",
      "initial_state": "requested",
      "terminal_states": ["denied", "refunded", "failed"],
      "states": ["requested", "eligibility_checked", "approved", "denied", "settling", "refunded", "failed"],
      "roles": ["customer", "support", "founder", "system"],
      "transition_count": 6,
      "deadline_count": 0,
      "mode_b_file": "refund.blood"
    }
  ]
}
```

---

## SQLite WAL Schema Reference (`bloodflows.adapters`)

`SqliteWorkflowStore` runs in WAL mode (`PRAGMA journal_mode = WAL`, `BEGIN IMMEDIATE` write transactions) over 4 normalized tables scoped by `project_id`. The main indexes are below; `workflow_migrations()` holds the full list:

```sql
CREATE TABLE IF NOT EXISTS workflow_instances (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  state TEXT NOT NULL,
  rev INTEGER NOT NULL,
  version INTEGER NOT NULL,
  revisions_used INTEGER NOT NULL DEFAULT 0,
  retries_used INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER,
  held_at INTEGER,
  hold_reason TEXT,
  is_test_mode INTEGER NOT NULL DEFAULT 0,
  actors_by_action TEXT NOT NULL DEFAULT '{}',
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, id)
);

CREATE INDEX IF NOT EXISTS idx_wf_instances_inbox
  ON workflow_instances(project_id, workflow_id, state, updated_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_wf_instances_overdue
  ON workflow_instances(project_id, workflow_id, due_at, id);

CREATE TABLE IF NOT EXISTS workflow_events (
  project_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  workflow_id TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  rev INTEGER NOT NULL,
  version INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  note TEXT,
  by_clock INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (project_id, instance_id, seq)
);

CREATE TABLE IF NOT EXISTS workflow_idempotency (
  project_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  rev INTEGER NOT NULL,
  event_seq INTEGER NOT NULL,
  outbox_ids TEXT NOT NULL DEFAULT '[]',
  request_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, instance_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS workflow_outbox (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  channel TEXT NOT NULL,
  mode TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_attempt_at INTEGER NOT NULL,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, id)
);

CREATE INDEX IF NOT EXISTS idx_wf_outbox_due
  ON workflow_outbox(project_id, status, next_attempt_at, created_at, id);
```

The store sets `PRAGMA wal_autocheckpoint = 10000` (`WAL_AUTOCHECKPOINT_FRAMES`). SQLite's default of 1000 made about one write in 25 copy the WAL into the database file while a caller waited (13-20 ms). Call `store.checkpoint()` from a background tick, such as after an outbox drain, so the WAL stays small and no request pays for the copy.

### Table Notes

- **`workflow_instances`:** CAS updates execute `UPDATE workflow_instances SET ... WHERE project_id = ? AND id = ? AND rev = ?`. `actors_by_action` and `metadata` store canonical JSON objects.
- **`workflow_events`:** append-only audit log where `seq == rev`. Older closed-instance events can be pruned (retaining the final event) via `archive_closed_events`.
- **`workflow_idempotency`:** deduplicates retries and detects conflicting payloads via `request_hash`.
- **`workflow_outbox`:** `mode` stores `"test"` or `"live"`, `status` stores `"pending"`, `"delivered"`, or `"dead_letter"`, and `idx_wf_outbox_due` powers O(log N) due-batch drains.
