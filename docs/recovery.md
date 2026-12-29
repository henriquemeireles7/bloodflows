# SQLite transactions and workflow recovery

## Commit the business row and workflow together

Attach an open database with `SqliteWorkflowStore.from_connection(move db)`
before starting the business transaction. This installs the workflow schema
under a dedicated `workflow_schema` version table. Your application retains
its own `PRAGMA user_version`. The store now owns the connection. When done,
recover the handle with `SqliteWorkflowStore.into_connection(move store)`
or close the store.

1. Begin a write transaction on `store.db` and write the domain row.
2. Call `sqlite_create_in_tx_attached`, `sqlite_transition_in_tx_attached` or
   `sqlite_hold_in_tx_attached` with that store, compiled graph and request.
   These calls require a transaction and use an inner savepoint.
3. Commit only after every write succeeds. Roll back the host transaction on
   any failure. A repeated workflow request can return a cached result, so
   protect domain writes with the same unique business key.

See the [WAL rollback test](../packages/adapters/src/attached_tests.blood)
for a duplicate order insert that rolls back a transition and its effects.
Join on **both** project and instance ID in each view. For example,

```sql
SELECT o.id, w.state, w.rev
FROM orders AS o
JOIN v_workflow_active AS w
  ON w.project_id = o.project_id AND w.id = o.workflow_instance_id
WHERE o.project_id = ?1 AND w.workflow_id = 'order';
```

`v_workflow_money_pending` selects active money-gated rows.
`v_workflow_sla_overdue` selects active, unheld rows whose next due time has
arrived on the database clock. Include `is_test_mode = 0` for live reports.
Legacy rows without terminal or money flags enter these views on their next
workflow write or spec migration.

## Upgrade a graph and inspect a run

Keep the compiled definition for each `spec_version` (default 1). Existing
rows reject updates under the wrong definition. To change versions, build a
`SpecMigrationPlan` with a higher target version and map renamed states.
Run `verify_migration_plan` first. The destination graph must pass formal
verification, preserve terminal and approval status and retain the existing
safety policy. Call `migrate_instances_batch` repeatedly per project until
it returns zero. Each batch commits atomically. By default clocks restart
at the migration time. Set `reset_deadlines` to false to preserve compatible
due times.

Pass the complete ordered audit log to `replay_instance_from_events` and an
optional inclusive sequence number. Use the definition active at that point.
Creation inputs and before/after patches are replayed deterministically.
Migrations, forks and rewinds record checkpoints. Replay validates the
prefix structure and resumes from the latest matching checkpoint. Protect
the audit store as trusted data. Legacy logs missing creation inputs need
a migration checkpoint before replay. Truncated histories are rejected.

## Explore safely

The CLI creates only test branches and previews bulk selections. For example,

```sh
bloodflows fork client_delivery app.db demo source 3 5 fork-1 operator recovery-1 1780000000000 --sandbox
bloodflows bulk order app.db demo created 1780000000000 --dry-run
bloodflows bench-billing
```

The two numbers after the source ID are the historical sequence and current
revision. A fork copies state without prior outbox messages. The SDK requires
independent finance or founder approval for sensitive live forks.
`rewind_test_instance` only accepts test rows and appends a recovery event.
`run_bulk_workflow_op` previews by default, selects at most 500 matching rows
and applies each row in a separate transaction. Inspect both blocked and
failed IDs. Bulk dead-letter recovery is limited to test messages. An expired
timer must settle before a hold can be applied.

`TestClockDriver.advance_to` runs due timers in timestamp and instance ID
order for the supplied definitions and project. Only test-mode memory rows
advance. Exceeding the step budget rolls the advance back. The billing
benchmark runs a linked 90-day simulation with three retries, holds, dispute,
refund review and recovery in a private test store.

## Authorize agent actions

Load `get_workflow_preset("ai_generation_job:agent_approval")`. Have a trusted
host compute `cumulative_cost_cents` including the proposed expense and submit
it on `interrupt`. Never accept a tool's own estimate as authority to charge.
Every proposal pauses. A different reviewer must explicitly approve money
movement and supply `approved_budget_cents` on `resume_with_patch`. The
engine checks the integer ceiling against cost, increments the version and
records the exact edit in `patch_diff_json`. The host must authenticate the
actor and role and enforce the approved limit during execution.
