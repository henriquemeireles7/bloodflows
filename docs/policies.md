# Routing and checking workflow policies

## Guard a family of actions

Set `WorkflowSpec.state_parents` to a child-to-parent map. Parent names can be abstract groups, such as `active` for `draft` and `paid`. Declare a single `cancel` edge on `active`. Compilation copies it into each child and rejects cycles, terminal parents and duplicate state/action pairs. A group cannot be a runtime destination unless it is also a declared state.

Set a transition's `guard` to `.Some(GuardExpr { op: .Lte, key: "amount_cents", value: "50000" })`. Guards read stored metadata before the proposed patch. Missing and malformed numbers cannot satisfy negated numeric conditions. Use `.Exists` for presence, `.Eq` and `.Neq` for exact strings, `.In` with `choices` for membership, and `.Lt`, `.Lte`, `.Gt`, `.Gte` for signed 64-bit integers. Combine expressions using `children` with `.And`, `.Or`, or unary `.Not`. Maximum depth is four, with up to 16 predicates and 16 membership choices. Clock edges must be unconditional.

## Route a review

Use `evaluate_decision_table(table, metadata)` for a pure decision or `decide_workflow_route(compiled, instance, table)` to also validate workflow identity, role, action and money policy. The outcome carries the matched rule ID, hit policy, role, action, money gate and optional SLA. Record that outcome in your caller's audit trail. The caller still needs to authenticate the reviewer and issue a normal version-checked transition. A route is never proof of human approval.

- `.First` selects the first matching row.
- `.Unique` requires exactly one match.
- `.Priority` selects the largest priority and fails on a tie at the top.

Tables and rows default to money gated. A gated table cannot contain ungated rows. A gated workflow cannot be routed using an ungated table.

## Schedule notifications

Add `WorkflowReminderSpec { id: "day1", state: "in_review", after_ms: 86400000i64, topic: "review.reminder" }` to `WorkflowSpec.reminders`. Use a unique ID and a unique offset per state before the deadline. The native store schedules `due_at` as the **next wake**, which can be a reminder. A wake stages one notification and one clock event with a new revision. The state and version remain unchanged. Reload the revision before acting. Repeated reads at that instant do not duplicate the outbox entry. The cursor resets on a new visit and payment holds shift remaining wakes. Each wake consumes one of the 16 settlement hops.

SQLite records incidents when an outbox drain reaches dead letter or a sweep encounters an overdue hold or excessive clock hops. `list_open_incidents` returns the project's open rows. After authorizing an operator in the host, call `resolve_incident` with their ID and timestamp. Passing `retry=true` only works for the matching dead-letter attempt, checks its integrity and commits the requeue and audit update together.

## Inspect counterexamples

```sh
bloodflows paths order --json
bloodflows formal order --trace-format itf --require-prior canceled mark_paid > order.itf
```

The second command deliberately fails. An unpaid order can be canceled. Select **Order** in the playground, expand **Replay an ITF trace**, and open the file. The slider follows each edge in a read-only graph preview.

Attach `CustomInvariantSpec` entries to `WorkflowSpec.custom_invariants` for domain checks. The native breadth-first search tracks up to 32 distinct action names, including the edge entering a state. Required and forbidden actions, payment hold state, revision and retry limits, and a metadata predicate can all constrain that state. Without a fixed `formal_metadata` fixture, path exploration is structural and includes guarded edges. Supply a fixture for concrete guard evaluation. Formal exploration assumes immutable metadata. It cannot prove arbitrary future metadata edits. A configuration limit produces `truncated=true` and `ok=false`.

`generate_mbt_paths` returns a shortest trace per reachable state and edge. The two sets can overlap. Call `export_itf_trace` on a path or a failed invariant's counterexample steps. A trace contains states, actions, clock flags, hold flags and counters. The host supplies actors, valid roles, input metadata, fresh idempotency keys, and any required approval before attempting actual transitions.

## Arena bounds

Existing workflows keep the BFC1 encoding. Policy packs use BFC2 to prevent older readers from silently ignoring guards. Bind up to 48 initial metadata fields through `arena_bind_metadata` or `bf_bind_metadata` before stepping. Keys are limited to 64 bytes and values to 255 bytes. Arena verification tracks up to six unique prior actions and 64 custom invariants inside the fixed 64 KiB arena. Use native stores for reminders. Packing a reminder workflow returns an explicit error.

The standalone playground includes a BFC2-capable WebAssembly module and its original BFC1 catalog. The graph replays ITF files for the 31 included workflows. Use `encode_catalog_pack_checked` and rebuild with a custom catalog to run another workflow.
