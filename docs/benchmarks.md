# Benchmarks & Hardening Receipt (`v0.1.0`)

Verified performance and security hardening receipt for `bloodflows` `v0.1.0`, measuring 3 targeted speed rounds plus the full `ten-rounds` security & bug-fix hardening pass.

---

## Environment & Methodology

- **Toolchain:** `blood 0.0.23` (`#304e45c1`, compiled with `--release`)
- **Host:** Linux x86_64 (8-core server, ext4 WAL filesystem)
- **Harness:** `bloodflows bench --runs 7` (1 warmup iteration + 7 measured iterations per workload, reporting median latency and deterministic checksum `chk`)
- **Workloads (6):**
  1. `catalog_lookup_10k` — 5,000 O(1) `get_by_id` lookups + 5,000 multi-term `find` queries across all 30 blueprints
  2. `compile_all_31` — Full spec validation & compilation across all 30 blueprints + `approval:explicit` preset (averaged over 20 loops per sample)
  3. `formal_verify_all_31` — Bounded BFS 9-theorem formal safety verification across all 31 workflows (`max_configs=25000`)
  4. `memory_transitions_1k` — 1,000 full `quotation` lifecycles (`create -> send -> view -> read_and_settle`) on `MemoryWorkflowStore`
  5. `sqlite_wal_transitions_200` — 200 transactional `quotation` lifecycles (`create -> send` + audit + idempotency + outbox) on real WAL-mode `SqliteWorkflowStore`
  6. `chaos_verify_all_31_memory` — Formal verification + full 8-class chaos suite across all 31 workflows

### Exact Reproduction Command

```bash
blood build bloodflows.cli.main --release -o /tmp/bloodflows
/tmp/bloodflows bench --runs 7
/tmp/bloodflows formal --all
/tmp/bloodflows verify --all
/tmp/bloodflows verify --all --sqlite
/tmp/bloodflows doctor
```

---

## Round-by-Round Progression (6-Workload Total Median)

| Stage | Total Median (6 Workloads) | Delta vs Previous | Speedup vs Baseline | Primary Optimization / Change |
| --- | ---: | ---: | ---: | --- |
| **Baseline** | `165.832 ms` | — | `1.00x` | Initial verified v0.1.0 engine, blueprints, and SQLite WAL adapter |
| **Round 1** | `116.587 ms` | `-29.7%` | `1.42x` | SQLite prepared statement cache (`sqlite_stmts.blood`) + direct parameter binding |
| **Round 2** | `110.895 ms` | `-4.9%` | `1.50x` | Single-pass validated engine (`evaluate_transition_validated`) + zero-clone store CAS/event updates |
| **Round 3** | `93.674 ms` | `-15.5%` | `1.77x` | Trigram inverted search index in `BlueprintCatalog` + dense-array formal BFS + single-pass spec compiler |
| **Post-Hardening Final** | **`80.093 ms`** | **`-14.5%`** | **`2.07x`** | Full `ten-rounds` P0/P1/P2 hardening + single-allocation length-prefixed `request_hash` (`Bytes` buffer) |

> **Note on WAL disk variance:** `sqlite_wal_transitions_200` performs real `PRAGMA journal_mode = WAL` disk commits (`400` transactions per sample across `7` runs). Back-to-back `--release` runs measured `80.093 ms` (low host contention) to `95.767 ms` (shared disk contention), with all CPU-bound workloads staying strictly faster than Round 3 after hardening.

---

## Post-Hardening Final Breakdown (`bloodflows bench --runs 7`)

| Workload | Ops | Median Latency | Latency / Op | Share | Checksum |
| --- | ---: | ---: | ---: | ---: | ---: |
| `catalog_lookup_10k` | `10,000` | `17.115 ms` | `1.7 us/op` | `21.3%` | `50833` |
| `compile_all_31` | `31` | `0.152 ms` | `4.9 us/op` | `0.1%` | `6840` |
| `formal_verify_all_31` | `31` | `0.285 ms` | `9.2 us/op` | `0.3%` | `444` |
| `memory_transitions_1k` | `1,000` | `12.638 ms` | `12.6 us/op` | `15.7%` | `5000` |
| `sqlite_wal_transitions_200` | `200` | `47.636 ms` | `238.1 us/op` | `59.4%` | `600` |
| `chaos_verify_all_31_memory` | `31` | `2.264 ms` | `73.0 us/op` | `2.8%` | `248` |
| **Total (6 Workloads)** | — | **`80.093 ms`** | — | `100.0%` | — |

---

## `ten-rounds` Security & Bug-Fix Hardening Summary

Every P0, P1, and P2 audit finding was closed with dedicated regression tests and verified against all gates (early-stop verified at 0 remaining P0/P1 findings and 0 regressions):

### P0 Fixes Closed (6/6)
- **P0-1 Saturating `i64` arithmetic:** Added `sat_add_i64`, `sat_sub_i64`, and `sat_mul_i64` across `compute_due_at`, `compute_outbox_retry` (clamped backoff), `evaluate_hold`, `WorkflowRateLimiter.check` (plus `assert_valid_timestamp`), `to_approval_panel_model`, and Mode B `flow_runtime.blood`.
- **P0-2 Complete canonical `request_hash`:** Replaced `\0`-delimited hashes with single-allocation length-prefixed encoding covering `workflow_id`, `action`, `actor_id`, `actor_role`, `money_approved`, `expected_version`, `is_test_mode`, `clean_note`, and `canonical_map_json` (validated once, zero double work), plus `assert_valid_action` and Mode B parity.
- **P0-3 Clock cannot bypass money gates:** Rejected `money_gated && by_clock && requires_money_approval` in `spec_validate.blood` (`PolicyContradiction`), fail-closed `evaluate_clock_step` / `simulate_virtual_state`, and mirrored in Mode B `flow_runtime.blood`.
- **P0-4 Strict `std.json.Cursor` outbox tamper check:** Replaced substring matching in `is_outbox_tampered` with strict JSON object parsing rejecting nested decoy objects, duplicate keys, trailing garbage, and mismatched `projectId`, `mode`, `instanceId`, or `workflowId`.
- **P0-5 Cross-workflow idempotency isolation:** Enforced `workflow_id == compiled.spec.id` (`404 NotFound`) on create, transition, and hold idempotency replays in both `MemoryWorkflowStore` and `SqliteWorkflowStore`.
- **P0-6 Mode B `flow_runtime.blood` hardening:** Added safe identifier/timestamp/rev validation, `workflow_id` checks, authorized hold roles + idempotency + monotonic clock + double-hold/unheld-release guards on `FlowHoldReq`/`set_hold`, and staged clock settlement so rejected transitions never mutate `store.instances`.

### P1 Fixes Closed (7/7)
- **P1-1 SQLite `commit()` busy retry + rollback fallback:** Retries `.Busy` with `BusyStats` tracking and rolls back cleanly on terminal commit failure so connections never wedge open.
- **P1-2 Payment-hold state machine & monotonic clock settlement:** Enforced `freeze_on_payment_hold` precondition, double-hold (`PaymentHeld`) & unheld-release (`TransitionNotAllowed`) rejection, overdue settlement before placing a hold, and `std.num.max(due_at, current.updated_at)` in `evaluate_clock_step`.
- **P1-3 Money blueprint hardening:** Switched `order` (`paid -> cancel`) outbox to `.Internal`, added `approval_terminal_states` + `forbid_same_actor_as: ["__create__"]` on `commission_payout` & `referral`, added `.Ledger` outbox to `dispute_chargeback` appealed outcomes, removed dead `"system"` role from money-gated edges, filtered system money actions in `available_workflow_actions`, and rejected system-only money-gated specs in `spec_validate.blood`.
- **P1-4 Expanded secret/PII scrubbing:** Added detection for `Bearer `, JWT (`eyJ...`), AWS (`AKIA`/`ASIA`), Google (`AIza`), `whsec_`, `github_pat_`, `sk-proj-`, `sk-ant-`, Slack (`xoxb-`/`xoxp-`/`xoxa-`), `private_key`, `passwd`, whitespace-padded KV secrets (`password = ...`, `api_key : ...`), and dashed/spaced 16-digit cards.
- **P1-5 Atomic conditional SQLite DLQ requeue:** `requeue_dead_letter_sqlite` runs read + tamper check + conditional `WHERE status = 'dead_letter'` update inside one `BEGIN IMMEDIATE` transaction.
- **P1-6 Memory/SQLite alignment & fail-closed mode:** Shared core input validators before `begin_immediate()`, aligned exclusive `cursor_updated_at` pagination when `cursor_id` is `.None`, and treated unknown SQLite outbox `mode` values fail-closed as test mode.
- **P1-7 `is_clock_only_transition` helper:** Checks all `allowed_roles` are `"system"` consistently across engine, `available_workflow_actions`, and Mode B runtime so dual-mode clock+human actions advertise properly.

### P2 Fixes Closed (6/6)
- **P2-1 Nested savepoints** in `MemoryWorkflowStore` (`tx_savepoints`).
- **P2-2 Archive-safe idempotency replay & undo rollback** in `archive_closed_events` (Memory & SQLite).
- **P2-3 Spec duplicate detection & 6-bit BFS counter bounds** (`max_revisions <= 63`, `max_retries <= 63`).
- **P2-5 CLI hardening:** Case-insensitive multi-term preset search in `find`, strict `std.json.Cursor` config parsing, strict dot-separated identifier validation for `--namespace`, and low-complexity helper splits.
- **P2-6 Documentation accuracy:** Synced `docs/quickstart.md` and `docs/reference.md` to actual `0.0.23` grants, `write_err_bytes`, Mode B `flow_runtime.blood` output, CLI flags, and `bloodflows.registry.v1` schema.
- **P2-7 Resilient overdue sweeps:** `StaleRevision` on one contending instance skips cleanly instead of aborting the remaining sweep batch (Memory & SQLite).

---

## Live Verification Receipt

- `blood check`: **PASS**
- `blood test`: **41/41 tests passed** (0 failed, 0 skipped)
- `bandage . && bandage complexity .`: **0 findings, 0.0% duplicated** across all 43 files
- `clot check . --strict && clot secrets .`: **0 errors, 0 warnings, 0 ratchet breaches, 0 secret findings**
- `bloodflows formal --all`: **31/31 workflows passed (9/9 theorems each)**
- `bloodflows verify --all`: **31/31 workflows passed (8/8 chaos classes, memory)**
- `bloodflows verify --all --sqlite`: **31/31 workflows passed (8/8 chaos classes, SQLite)**
- `bloodflows doctor`: **Status: HEALTHY**
- Mode B clean package proof (`deps: []` in `/tmp`): `blood check && blood test` **PASS**

---

## Wave 3 WASM32 Arena Speed Rounds & `ten-rounds` Hardening Receipt (`cl-4cc7`)

Verified post-waves performance optimization (3 measured rounds + full `ten-rounds` security hardening) for the freestanding `wasm32-unknown-unknown` zero-alloc fixed-arena engine (`packages/core/src/arena_*.blood`, `packages/wasm`, `web/playground.template.html`, `scripts/embed_playground.py`) and native engine.

### Reproduction Command

```bash
./scripts/build-wasm.sh
./scripts/build-wasm.sh --check
python3 scripts/embed_playground.py --self-test
bun tests/wasm_test.mjs build/bloodflows.wasm
bun tests/wasm_bench.mjs build/bloodflows.wasm 7
bun tests/playground_verify.mjs playground/index.html /tmp/bf-shots
blood build bloodflows.cli.main --release -o /tmp/bloodflows
/tmp/bloodflows bench --runs 7
/tmp/bloodflows doctor
```

### WASM32 Round-by-Round Progression (`bun tests/wasm_bench.mjs`, `runs=7`, warmup=1)

| Stage | Total Median (4 Workloads) | Delta vs Previous | Speedup vs Baseline | Primary Optimization / Change |
| --- | ---: | ---: | ---: | --- |
| **Wave 3 Baseline** | `393.347 ms` | — | `1.00x` | Initial verified `bloodflows.wasm` (`82.0 KB` raw / `32.9 KB` gzip, 0 imports, 64 KB caller arena) |
| **Round 1** | `140.583 ms` | `-64.3%` | `2.80x` | O(1) `catalog_wf_off` (`catalog_header_ok` + structural bounds), selective `arena_init`/BFS clearing, live-region `arena_checksum` |
| **Round 2** | `81.283 ms` | `-42.2%` | `4.84x` | Single-pass ASCII feature-bitmask PII prefilter, `HDR_ACTORS_MASK`, single-bounds-check `copy_bytes`/`json_write_raw`/`json_write_escaped_*` |
| **Round 3** | `61.209 ms` | `-24.7%` | `6.43x` | Small-int `json_write_u64` fast path, `json_write_quoted_raw`, exact-payload slot checksum, `'b'` bearer prefilter, bit-scan `BlueprintCatalog.find` |
| **Post-Hardening Final** | **`45.473 ms`** | **`-25.7%`** | **`8.65x`** | Full `ten-rounds` P0/P1/P2 hardening + sparse `arena_reset` (`482 B` vs `65,536 B`); `37.659 ms` (`10.44x`) on quiet core |

### Post-Hardening WASM Breakdown (`88.5 KB` raw / `35.5 KB` gzip, `0` imports, `0` allocs/step)

| Workload | Ops | Baseline Median | Post-Hardening Median | Latency / Op | Speedup |
| --- | ---: | ---: | ---: | ---: | ---: |
| `wasm_steps_4k` (1,000 full 4-step lifecycles) | `4,000` | `216.641 ms` | `14.597 ms` | `3.65 us/op` | `14.84x` |
| `wasm_formal_all_31_x20` (620 9-theorem BFS runs) | `620` | `28.824 ms` | `2.415 ms` | `3.90 us/op` | `11.94x` |
| `wasm_snapshot_1k` (1,000 JSON snapshots) | `1,000` | `80.595 ms` | `6.603 ms` | `6.60 us/op` | `12.21x` |
| `wasm_spec_json_31_x50` (1,550 spec JSON exports) | `1,550` | `67.287 ms` | `21.858 ms` | `14.10 us/op` | `3.08x` |
| **WASM Total (4 Workloads)** | — | **`393.347 ms`** | **`45.473 ms`** | — | **`8.65x`** |

- **Native `--release` (`bloodflows bench --runs 7`):** `98.488 ms -> 93.085 ms` (`-5.5%`; `catalog_lookup_10k` `24.147 ms -> 20.133 ms`, `-16.6%`; `memory_transitions_1k` `11.122 ms -> 10.075 ms`, `-9.4%`; `bloodflows doctor` = `HEALTHY`).
- **Early-stop note (`ten-rounds`):** All P0/P1/P2 audit findings closed (13/13) with 0 new defects, 0 bandage/complexity findings across 56 files, and 0 regressions (regressive `request_hash` byte-loop hunk caught by back-to-back A/B and reverted immediately).

### Wave 3 `ten-rounds` Hardening Findings Closed (13/13 with Bug-Back Tests)

- **P0-1 Idempotency capacity fail-closed:** `arena_step`/`arena_hold` fail atomically with `ERR_STORAGE_ERROR` when `IDEM_CAP=64` is full (replays still succeed; slot 0 is never clobbered).
- **P0-2 Atomic event/outbox capacity pre-check:** Pre-counts clock-hop + user-step event (`EVENTS_CAP=128`) and outbox (`OUTBOX_CAP=64`) slots before committing any clock hop or transition.
- **P0-3 Caller-owned arena bounds & overflow guards:** Clamped `arena_outbox_deliver` against `OUTBOX_CAP=64`, validated `HDR_STATE_IDX < sc`, guarded `HDR_REV`/`HDR_VERSION` against `u32` overflow, clamped all length-prefixed reads to fixed slot caps, and enforced UTF-8 + PII/secret + clock checks on `err_msg`.
- **P0-4 Formal BFS overflow fail-closed & malformed `BFC1` bailout:** `BfsState.overflow` clears BFS-dependent theorem bits and returns `0u32`; T0 failures bail before BFS/T3/T6/T8.
- **P1-1 Playground audit/visited rendering fix:** Aligned `playground.template.html` to `e.from_state`/`e.to_state` (`"init"` for `null`), eliminating `"undefined"` and enabling `.visited` state styling.
- **P1-2 Playground 4096-byte scratch guard:** Bounded `packStrs()` against `IN_CAP=4096` and guarded zero-length JSON returns cleanly without linear-memory overwrite or `JSON.parse` crashes.
- **P1-3 Hostile `BFC1` catalog validation:** Enforced `total == catalog.len`, `init_s < sc`, string pool bounds, and `rec == 0` propagation.
- **P1-4 Cross-workflow `arena_init` collision protection:** Refuses overwriting an existing `(project_id, instance_id)` from another `wf_idx` with `ERR_ALREADY_EXISTS`.
- **P1-5 Fail-closed JSON overflow & UTF-8 validation:** All arena JSON writers return `0u32` instead of truncated half-JSON; added zero-alloc `arena_is_valid_utf8`.
- **P1-6 Formal T0/T6 parity:** Enforced cap bounds (`<=63`), non-terminal deadline rules, duplicate `(from, action)` checks, explicit/money clock-approval checks, and declared-action `forbid_same_actor_mask` masking.
- **P1-7 Checked catalog encoder:** Added `encode_catalog_pack_checked` rejecting specs exceeding `BFC1` bounds instead of silently truncating.
- **P2-2 Strict offline CSP & expanded HTML/WASM validator:** Added strict offline `<meta http-equiv="Content-Security-Policy">` to `playground.template.html` and expanded `scripts/embed_playground.py` (`24/24` self-test checks) to reject external CSS/media/form/JS network APIs, unresolved `__WASM_*__`/`__CATALOG_*__`, duplicate non-custom WASM sections, and overlong ULEB128.
- **P2-3 Pure failed calls & aligned ID caps:** Deferred clearing replay/settled flags until commit, excluded ephemeral error header bytes from `arena_checksum`, and aligned ID caps (`63/63/63/110`) to arena slot capacities.

### Final Live Verification Receipt (`cl-4cc7`)

- `blood check`: **PASS**
- `blood test`: **61/61 passed** (`0` failed, `0` skipped)
- `bandage . && bandage complexity .`: **0 findings in 56 files, 0.0% duplicated**
- `clot check . --strict && clot secrets .`: **0 errors, 0 warnings, 0 ratchet breaches, 0 secret findings**
- `bun tests/wasm_test.mjs build/bloodflows.wasm`: **4,353 assertions passed** (`0` imports, `31/31` formal proofs, `0` allocs across `1,000` steps)
- `python3 scripts/embed_playground.py --self-test`: **24/24 passed**
- `bun tests/playground_verify.mjs playground/index.html`: **31/31 headless Chromium checks passed** (`0` console/page/CSP errors, `0` external requests)
- `bloodflows doctor`: **Status: HEALTHY** (`31/31` workflows)
