# Recipes

Copy-paste Blood `0.0.23` recipes covering the five most common production patterns in `bloodflows`.

---

## Recipe 1: Money-Gated Refund (Fail-Closed + Separation of Duties)

Demonstrates `refund` (`money_gated: true`) rejecting `money_approved: false`, rejecting `actor_role: "system"`, rejecting case-insensitive self-approval (`"Alice"` vs `"alice"`), and succeeding only when a distinct founder explicitly approves money disbursement.

```blood
namespace my_app

pub fn run_money_gated_refund() -> bloodflows.core.WorkflowInstance fails { bloodflows.core.WorkflowError } {
    let spec = bloodflows.blueprints.get_workflow_spec("refund")?
    let compiled = bloodflows.core.compile_workflow(spec)?
    let store = bloodflows.core.MemoryWorkflowStore.new()
    let t0 = 1_766_500_000_000i64

    // 1. Requester "Alice" opens a refund request.
    let created = bloodflows.core.create_workflow_instance(
        compiled,
        mut store,
        bloodflows.core.CreateInstanceRequest {
            id: "ref-9001",
            project_id: "acme-billing",
            actor_id: "Alice",
            actor_role: "customer",
            idempotency_key: "ref-9001:create",
            now_ms: t0,
        },
    )?

    // 2. Support verifies eligibility (rev 1 -> 2).
    let checked = bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "ref-9001",
            project_id: "acme-billing",
            action: "check_eligibility",
            actor_id: "support-7",
            actor_role: "support",
            idempotency_key: "ref-9001:elig",
            expected_rev: created.instance.rev,
            now_ms: t0 + 1_000i64,
        },
    )?

    // 3. Fail-closed: money_approved=false is blocked with 403 MoneyGateBlocked.
    let blocked = try bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "ref-9001",
            project_id: "acme-billing",
            action: "approve",
            actor_id: "founder-bob",
            actor_role: "founder",
            idempotency_key: "ref-9001:approve-unconfirmed",
            expected_rev: checked.instance.rev,
            now_ms: t0 + 2_000i64,
            money_approved: false,
        },
    )
    assert blocked is .Err(e) && e.code == .MoneyGateBlocked

    // 4. Separation of duties: "alice" (case-insensitive) cannot approve her own refund.
    let self_app = try bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "ref-9001",
            project_id: "acme-billing",
            action: "approve",
            actor_id: "alice",
            actor_role: "founder",
            idempotency_key: "ref-9001:self-approve",
            expected_rev: checked.instance.rev,
            now_ms: t0 + 3_000i64,
            money_approved: true,
        },
    )
    assert self_app is .Err(e) && e.code == .SeparationOfDuties

    // 5. Distinct human founder with explicit money_approved=true succeeds (enqueues ledger outbox).
    let approved = bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "ref-9001",
            project_id: "acme-billing",
            action: "approve",
            actor_id: "founder-bob",
            actor_role: "founder",
            idempotency_key: "ref-9001:approve-ok",
            expected_rev: checked.instance.rev,
            now_ms: t0 + 4_000i64,
            money_approved: true,
            note: .Some("Verified duplicate invoice INV-2026-88"),
        },
    )?

    assert approved.instance.state == "approved"
    assert approved.outbox_enqueued.len() == 1u64
    approved.instance
}
```

---

## Recipe 2: Version-Locked `approval:explicit` + Payment-Hold Freeze & Deadline Extension

Uses the explicit-approval preset (silence pauses at 7 days instead of auto-approving), places a payment hold during a billing dispute, confirms approvals and clocks freeze while held, and verifies `due_at` shifts forward by the exact hold duration upon release.

```blood
namespace my_app

pub fn run_explicit_approval_with_hold() -> bloodflows.core.WorkflowInstance fails { bloodflows.core.WorkflowError } {
    let .Some(spec) = bloodflows.blueprints.get_workflow_preset("approval:explicit") else {
        fail bloodflows.core.wf_error(.NotFound, 404u16, "Missing preset", "Preset not registered.", "Check preset ID.")
    }
    let compiled = bloodflows.core.compile_workflow(spec)?
    let store = bloodflows.core.MemoryWorkflowStore.new()
    let day_ms = 86_400_000i64
    let t0 = 1_766_500_000_000i64

    let c = bloodflows.core.create_workflow_instance(
        compiled,
        mut store,
        bloodflows.core.CreateInstanceRequest {
            id: "apr-42",
            project_id: "studio-east",
            actor_id: "creator-1",
            actor_role: "submitter",
            idempotency_key: "apr-42:create",
            now_ms: t0,
        },
    )?

    // Submit for review -> sets 7-day pause deadline (due_at = t0 + 1000 + 7d).
    let submitted = bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "apr-42",
            project_id: "studio-east",
            action: "submit",
            actor_id: "creator-1",
            actor_role: "submitter",
            idempotency_key: "apr-42:submit",
            expected_rev: c.instance.rev,
            expected_version: .Some(c.instance.version),
            now_ms: t0 + 1_000i64,
        },
    )?
    let original_due = submitted.instance.due_at ?? 0i64

    // Billing places a payment hold on day 2.
    let held = bloodflows.core.set_workflow_hold(
        compiled,
        mut store,
        bloodflows.core.HoldRequest {
            instance_id: "apr-42",
            project_id: "studio-east",
            actor_id: "billing-hook",
            actor_role: "finance",
            idempotency_key: "apr-42:hold-1",
            expected_rev: submitted.instance.rev,
            hold: true,
            reason: .Some("card_dispute_open"),
            now_ms: t0 + 2i64 * day_ms,
        },
    )?

    // While held: reviewer approval is rejected with 409 PaymentHeld, and 7d clock does NOT fire.
    let blocked = try bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "apr-42",
            project_id: "studio-east",
            action: "approve",
            actor_id: "client-9",
            actor_role: "reviewer",
            idempotency_key: "apr-42:approve-while-held",
            expected_rev: held.rev,
            expected_version: .Some(held.version),
            now_ms: t0 + 8i64 * day_ms,
        },
    )
    assert blocked is .Err(e) && e.code == .PaymentHeld

    // Release hold on day 5 (held for 3 days) -> due_at extends by +3 days.
    let released = bloodflows.core.set_workflow_hold(
        compiled,
        mut store,
        bloodflows.core.HoldRequest {
            instance_id: "apr-42",
            project_id: "studio-east",
            actor_id: "billing-hook",
            actor_role: "finance",
            idempotency_key: "apr-42:release-1",
            expected_rev: held.rev,
            hold: false,
            reason: .None,
            now_ms: t0 + 5i64 * day_ms,
        },
    )?
    assert released.due_at == .Some(original_due + 3i64 * day_ms)

    // Missing expected_version fails closed on require_version_match=true workflows.
    let stale_v = try bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "apr-42",
            project_id: "studio-east",
            action: "approve",
            actor_id: "client-9",
            actor_role: "reviewer",
            idempotency_key: "apr-42:approve-no-ver",
            expected_rev: released.rev,
            expected_version: .None,
            now_ms: t0 + 5i64 * day_ms + 5_000i64,
        },
    )
    assert stale_v is .Err(e) && e.code == .StaleVersion

    // Explicit approval with matching rev + version commits cleanly.
    let approved = bloodflows.core.transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: "apr-42",
            project_id: "studio-east",
            action: "approve",
            actor_id: "client-9",
            actor_role: "reviewer",
            idempotency_key: "apr-42:approve-ok",
            expected_rev: released.rev,
            expected_version: .Some(released.version),
            now_ms: t0 + 5i64 * day_ms + 6_000i64,
        },
    )?
    approved.instance
}
```

---

## Recipe 3: Durable SQLite WAL Store + Outbox Retry Backoff & DLQ Recovery

Opens a WAL-mode `SqliteWorkflowStore` via `SqliteWorkflowStore.open_wal` (using host-provided `std.sys.{Fs, Clock, Random}` capabilities), commits a money-gated order transition that enqueues an outbox item, drains via `run_sqlite_outbox_batch` with exponential retry backoff, and safely requeues any dead-lettered item with `requeue_dead_letter_sqlite`.

```blood
namespace my_app

pub fn run_sqlite_outbox_recovery(
    db_path: str,
) -> bloodflows.adapters.OutboxRunReport
needs { std.sys.Fs, std.sys.Clock, std.sys.Random }
fails { bloodflows.core.WorkflowError } {
    let spec = bloodflows.blueprints.get_workflow_spec("order")?
    let compiled = bloodflows.core.compile_workflow(spec)?

    // Open WAL SQLite database and apply the 7 workflow migrations (4 tables + 3 indexes).
    let store = bloodflows.adapters.SqliteWorkflowStore.open_wal(db_path)?
    defer bloodflows.adapters.SqliteWorkflowStore.close(move store)

    let t0 = std.sys.Clock.wall().ns / 1_000_000i64
    let created = bloodflows.adapters.sqlite_create_workflow_instance(
        compiled,
        mut store,
        bloodflows.core.CreateInstanceRequest {
            id: "ord-701",
            project_id: "acme-shop",
            actor_id: "cust-12",
            actor_role: "customer",
            idempotency_key: "ord-701:create",
            now_ms: t0,
        },
    )?

    // Finance marks order paid (money_gated=true) -> atomically commits rev=2, event seq=2, and outbox "order.paid".
    let _ = bloodflows.adapters.sqlite_transition_workflow(
        compiled,
        mut store,
        bloodflows.core.TransitionRequest {
            instance_id: created.instance.id,
            project_id: "acme-shop",
            action: "mark_paid",
            actor_id: "finance-1",
            actor_role: "finance",
            idempotency_key: "ord-701:paid",
            expected_rev: created.instance.rev,
            now_ms: t0 + 500i64,
            money_approved: true,
        },
    )?

    let cfg = bloodflows.adapters.OutboxRunnerConfig {
        batch_limit: 50u64,
        base_backoff_ms: 1_000i64,
        allow_test_mode: false,
    }

    // First drain fails -> exponential backoff schedules next_attempt_at = now + 1000ms * 2^(attempts-1).
    let attempt1 = bloodflows.adapters.run_sqlite_outbox_batch(
        mut store,
        "acme-shop",
        t0 + 1_000i64,
        cfg,
        { (_item: bloodflows.core.WorkflowOutboxItem) -> Result<(), str> =>
            .Err("upstream_ledger_timeout")
        },
    )?
    assert attempt1.retried == 1u64

    // Requeue any dead-lettered rows once downstream recovers (tampered rows are automatically refused).
    let dlq = store.list_dead_letter_outbox("acme-shop", 50u64)?
    for dead in dlq {
        let _ = bloodflows.adapters.requeue_dead_letter_sqlite(
            mut store,
            "acme-shop",
            dead.id,
            t0 + 5_000i64,
        )?
    }

    // Drain after backoff window elapses -> delivers exactly once.
    bloodflows.adapters.run_sqlite_outbox_batch(
        mut store,
        "acme-shop",
        t0 + 5_000i64,
        cfg,
        { (item: bloodflows.core.WorkflowOutboxItem) -> Result<(), str> =>
            // Dispatch item.topic + item.payload_json to your ledger/email/webhook transport.
            if item.topic == "order.paid" { .Ok(()) } else { .Err("unknown_topic") }
        },
    )?
}
```

---

## Recipe 4: Rendering `ApprovalPanel`, `Stepper`, and `Timeline` View Models for `bloodui`

Projects live workflow state and audit history into pure view-model structs (`ApprovalPanelViewModel`, `StepperViewModel`, `TimelineViewModel`, `WorkflowInboxCard`) that feed directly into `bloodui` components — automatically carrying `rev`, `version`, allowed buttons, hold banners, and deadline countdowns.

```blood
namespace my_app

pub struct WorkflowScreenData {
    pub panel: bloodflows.adapters.ApprovalPanelViewModel
    pub stepper: bloodflows.adapters.StepperViewModel
    pub timeline: bloodflows.adapters.TimelineViewModel
    pub inbox_card: bloodflows.adapters.WorkflowInboxCard
}

pub fn build_approval_screen(
    compiled: bloodflows.core.CompiledWorkflow,
    store: bloodflows.core.MemoryWorkflowStore,
    project_id: str,
    instance_id: str,
    actor_id: str,
    actor_role: str,
    now_ms: i64,
) -> WorkflowScreenData fails { bloodflows.core.WorkflowError } {
    let .Some(instance) = store.get_instance(project_id, instance_id) else {
        fail bloodflows.core.wf_error(
            .NotFound,
            404u16,
            "Instance not found",
            "Unknown instance or project_id.",
            "Verify instance_id and project_id.",
        )
    }

    let events = store.list_events(bloodflows.core.ListEventsQuery {
        project_id: project_id.clone(),
        instance_id: instance_id.clone(),
        limit: 100u64,
    })

    let panel = bloodflows.adapters.to_approval_panel_model(
        compiled,
        instance.clone(),
        actor_id,
        actor_role,
        now_ms,
    )
    let stepper = bloodflows.adapters.to_stepper_model(
        compiled,
        instance.clone(),
        events.view_of(),
    )
    let timeline = bloodflows.adapters.to_timeline_model(
        instance.clone(),
        events.view_of(),
    )
    let inbox_card = bloodflows.adapters.to_workflow_inbox_card(
        compiled,
        instance,
        actor_id,
        actor_role,
        now_ms,
    )

    // Pass panel.rev, panel.version, panel.actions, panel.is_held, panel.remaining_ms,
    // stepper.steps, and timeline.entries straight into your bloodui templates.
    WorkflowScreenData { panel, stepper, timeline, inbox_card }
}
```

---

## Recipe 5: Authoring a Custom Workflow + Formal Proof + TLA+ Export + 8-Class Chaos Suite

Define a domain-specific `WorkflowSpec`, prove all 9 mathematical safety and liveness theorems with `formally_verify_workflow`, export its TLA+ module via `export_tla_plus_spec`, and execute the 8-class chaos, property-fuzz, and 20-way concurrency race harnesses in `blood test`.

```blood
namespace my_app

pub fn expense_claim_workflow() -> bloodflows.core.WorkflowSpec {
    bloodflows.core.WorkflowSpec {
        num: 101u64,
        id: "expense_claim",
        name: "Expense Claim",
        category: .MoneyCommerce,
        maturity: .Blueprint,
        risk_family: .Money,
        summary: "Employee expense reimbursement with explicit finance approval and separation of duties.",
        states: ["draft", "submitted", "approved", "rejected", "expired"],
        initial_state: "draft",
        terminal_states: ["approved", "rejected", "expired"],
        approval_terminal_states: ["approved"],
        roles: ["employee", "finance", "system"],
        transitions: [
            bloodflows.core.WorkflowTransitionSpec {
                from: "draft",
                action: "submit",
                to: "submitted",
                allowed_roles: ["employee"],
                bumps_version: true,
                outbox: [
                    bloodflows.core.WorkflowOutboxSpec {
                        topic: "expense.submitted",
                        channel: .Notification,
                    },
                ],
                label: "Submit claim",
            },
            bloodflows.core.WorkflowTransitionSpec {
                from: "draft",
                action: "cancel",
                to: "rejected",
                allowed_roles: ["employee"],
                allowed_while_held: true,
                label: "Cancel draft",
            },
            bloodflows.core.WorkflowTransitionSpec {
                from: "submitted",
                action: "approve",
                to: "approved",
                allowed_roles: ["finance"],
                forbid_same_actor_as: ["__create__", "submit"],
                requires_money_approval: true,
                outbox: [
                    bloodflows.core.WorkflowOutboxSpec {
                        topic: "expense.payout_approved",
                        channel: .Ledger,
                        live_money_or_comms: true,
                    },
                ],
                label: "Approve reimbursement",
            },
            bloodflows.core.WorkflowTransitionSpec {
                from: "submitted",
                action: "reject",
                to: "rejected",
                allowed_roles: ["finance"],
                allowed_while_held: true,
                label: "Reject claim",
            },
            bloodflows.core.WorkflowTransitionSpec {
                from: "submitted",
                action: "expire",
                to: "expired",
                allowed_roles: ["system"],
                by_clock: true,
                label: "Expire unreviewed claim",
            },
        ],
        deadlines: [
            bloodflows.core.WorkflowDeadlineSpec {
                state: "submitted",
                after_ms: 14i64 * 86_400_000i64,
                action: "expire",
            },
        ],
        policy: bloodflows.core.WorkflowPolicy {
            requires_explicit_approval: true,
            on_timeout: .Expire,
            allow_self_approval: false,
            freeze_on_payment_hold: true,
            money_gated: true,
            require_version_match: true,
        },
    }
}

test "expense_claim passes all 9 formal theorems, TLA+ export, and 8-class chaos suite" {
    let spec = expense_claim_workflow()

    // 1. Bounded BFS formal verification (all 9 theorems).
    let formal = bloodflows.core.formally_verify_workflow(spec.clone(), 25_000u64)
    assert formal.ok
    assert formal.theorems.len() == 9u64
    assert formal.unreachable_states.is_empty()

    // 2. Deterministic TLA+ module export for optional external TLC checking.
    let tla = bloodflows.core.export_tla_plus_spec(spec.clone())
    assert tla.contains("MODULE Workflow_expense_claim")
    assert tla.contains("TerminalAbsorbing")

    // 3. Auto-generated 8-class failure suite (legal, illegal, role, stale rev/ver,
    //    idempotency replay, exact deadline boundary, tenant isolation, outbox crash/DLQ).
    //    Also available for SQLite: verify_workflow_spec_sqlite / verify_workflow_spec_sqlite_wal.
    let report = bloodflows.adapters.verify_workflow_spec_memory(spec.clone())
    assert report.ok && report.formal_ok && report.classes.len() == 8u64

    // 4. Deterministic property-based fuzzing + 20-way concurrency race harness
    //    (also available as run_workflow_concurrency_race_sqlite / _sqlite_wal).
    let fuzz = bloodflows.adapters.run_workflow_property_fuzz(spec.clone(), 42u64, 200u64)
    assert fuzz.ok && fuzz.invariant_violations.is_empty()

    let race = bloodflows.adapters.run_workflow_concurrency_race_memory(spec, 20u64)
    assert race.ok && race.succeeded == 1u64 && race.conflict_rejected == 19u64
}
```
