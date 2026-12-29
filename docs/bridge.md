# Connect a workflow to the outside world

Use the pure core for policy, the SQLite adapter for coordination and the optional transport package for HTTP. The host owns authentication, routes, background work, secrets and the choice of live or test data. Installing the packages starts no server or workers.

## Open the database

Open a WAL store, or follow [the shared transaction guide](recovery.md) to attach a connection. Call `install_workflow_bridge(mut store)` once outside a transaction. The installer creates the wait, subscription, batch, child and delivery tables and their indexes atomically. Take a backup before upgrading a live database. Keep signing keys separate from that database. Use distinct waitpoint keys for Slack, email, other external callbacks and each environment. A grant issued for one channel must never be accepted by another.

Use a project from the authenticated session for every operation. Pick the compiled spec from a trusted catalog. Do not copy roles, test mode, approval flags or project membership from a form. For test branches use distinct project credentials and callback destinations.

## Wait for an external decision

1. Build a `WaitRegistration` for one action or a pair of resolve and reject actions. Give each wait a unique opaque handle within its project. Set a finite timeout in milliseconds.
2. Call `sqlite_transition_and_wait` with matching instance, project and time to enter the state and register its wait together. A failed registration rolls back the whole transition. Use `sqlite_open_awakeable` for an existing state.
3. For an authenticated worker, call `sqlite_resolve_awakeable` with a `WaitResponse`. For a callback link, issue a short-lived `WaitpointToken` with `sign_waitpoint`. Use a random secret of at least 32 bytes. Tokens are signed and readable. Exclude private information from identifiers and logs.
4. Send a form POST with `grant` and, after explicit review, `confirm=yes` to the host route wired to `waitpoint_http`. GET never changes state. The signed principal, role, action, project, version, expiry and stored revision bind the operation. Exact retries replay a receipt while the grant is valid. A different actor cannot reuse that receipt.

For example, the [file-processing test](../packages/transport/src/upload_tests.blood) registers a scan after upload. The scanner can validate or quarantine. A validated file still needs the worker's explicit ready step. Any intervening revision, including a reminder, invalidates a pending wait. Reload and issue a new handle after checking the new state.

For event routing, supply a topic and a metadata key at registration. `sqlite_correlate_event` resolves exactly one eligible match using the system role. Missing, stale, ambiguous or cross-project matches fail closed. Only call this entry point after authenticating the publisher. A system event cannot grant money approval.

`KeyedEntityRunner.run` checks the project and instance and serializes SQLite writers with bounded busy retries. A stale revision must be reviewed again. `TenantFlowControl` is local to one process. Share one controller per policy and call `complete` once for every granted permit. With debounce enabled, `take_ready` returns the latest payload when both the delay and rate limit permit it. The default 4,096-key bound rejects new keys when full.

## Coordinate children and recover

Use `batch_coordinator` with `order_fulfillment_saga`, `monthly_payout_batch` or `milestone_delivery_batch`. These optional factories leave the 31 catalog entries unchanged. Supply the trusted child specs and per-child metadata before calling `sqlite_spawn_child_workflow`. An idempotent retry must preserve the batch definition and child order.

Use normal transitions for intermediate steps. Record each outcome via `sqlite_rollup_child_completion`. The last outcome fires the parent action in the same transaction. `sqlite_rollup_saga` additionally runs eligible system actions in reverse order when a batch fails. A missing spec or invalid undo rolls back the triggering transition. Money or human approval steps pause compensation. Use `plan_saga_compensations` to inspect outstanding proposals and start an independently authorized recovery workflow for a refund or clawback.

The order example uses an isolated reservation spec with an explicit undo action. The ordinary inventory blueprint retains its original permissions. Lineage lives in side tables. Join by project as well as ID.

```sql
SELECT b.root_id, b.parent_id, b.id AS batch_id, c.child_id, c.outcome,
       e.seq, e.action, e.to_state
FROM workflow_batches b
JOIN workflow_children c ON c.project_id = b.project_id AND c.batch_id = b.id
JOIN workflow_events e ON e.project_id = c.project_id AND e.instance_id = c.child_id
WHERE b.project_id = ?1 AND b.id = ?2
ORDER BY c.ordinal, e.seq;
```

See [the rollback and 25-payout tests](../packages/transport/src/composition_tests.blood).

## Ship a webhook

Configure `SignedWebhookTransport` with one trusted HTTPS URL, a vault secret label, a project and a circuit breaker. Pass due live webhook items to `deliver` outside a transaction. A 30-second lease covers network I/O. Test-mode items, redirects and unsafe destinations are blocked. The receiver verifies the raw body with `verify_webhook_signature` and deduplicates `X-BloodFlows-Event-Id` per project. `check_webhook_signature` does the same check and names the reason for a refusal. It takes `WebhookVerifyOptions` for tolerance, secret length, header length and how many `v1=` values to compare (default 8). Any `v1=` value may match, so a sender can sign with an old and a new secret while it rotates keys, as Stripe does. For untimed `sha256=<hex>` headers, as GitHub sends, use `verify_hmac_sha256_header` and deduplicate by event id, because that header has no timestamp. Delivery is at least once. A crash after sending can cause a repeat.

Use `recent_deliveries` for status and timing, including status zero for a network failure. Remote bodies are discarded. Exhausted retries open an incident. The host schedules retries and handles operator escalation.

## Show live progress and review requests

Use `workflow_event_stream` for a bounded page of at most 100 events starting after the client's Last-Event-ID. For a persistent connection, create a `WorkflowStream` with `subscribe_workflow`, then write the result of `drain` at connection and on commit notifications. Keep draining full pages until caught up. On disconnect, rebuild from the last ID the client actually received. The host authorizes each subscription and manages connection lifetime.

Build a project-scoped list using `triage_inbox`. Render `render_triage_inbox`, `triage_styles` and `triage_shortcuts` through the host's content security policy. The script dispatches a bubbling `workflow-request` with ID, project, revision, version, action and confirmation. Reauthorize it on the server. Persist snoozes in the host. Batch selection supports snoozing. Each money decision requires its own confirmation.

For Slack, issue an approve grant bound to the exact Slack user ID and a trusted role. Use `to_slack_block_kit_json` and a separate Slack signing secret. Pass the original raw request to `prepare_chat_approval`, durably enqueue the signed request privately, then return the empty 200 response within three seconds. The worker calls `process_chat_approval_callback` promptly and stores the returned update until `deliver_chat_response` succeeds. The update destination is restricted to Slack action URLs. Do not log capability URLs. A duplicate approval returns an empty response. Use a single canonical actor ID across channels for separation of duties.

For email, set a trusted HTTPS origin in `to_email_approval_html`. Serve `email_confirmation_page` at `/v1/waitpoints/review`, `email_confirmation_script` at `/v1/waitpoints/review.js` and the POST handler at `/v1/waitpoints/confirm`. The fragment keeps the grant out of GET requests. The link is a bearer capability. Disable third-party scripts and link tracking. Require a signed-in reviewer when forwarding risk is unacceptable.
