# WASM32 Arena & Offline Single-File Playground

`bloodflows` compiles its pure `caps: []` workflow engine (`bloodflows.core`) and all 30 canonical business blueprints plus the `approval:explicit` preset (`bloodflows.blueprints`) directly to a freestanding `wasm32-unknown-unknown` `cdylib` (`imports: []`) and embeds the resulting binary into a single self-contained offline HTML file (`playground/index.html`).

---

## Design Inspiration (`Mrgon134/BloodOS`)

The WASM architecture adapts three freestanding systems invariants from MIT-licensed `Mrgon134/BloodOS`:

1. **Caller-provided fixed 64 KB byte arena (`65,536` bytes):** Every workflow instance, actor table, idempotency receipt ring, audit event log, outbox buffer, formal BFS scratchpad, error diagnostic, and JSON telemetry response lives inside a single contiguous 1-page WebAssembly memory region owned by the caller.
2. **Zero-allocation hot path:** State transitions, optimistic concurrency checks (`rev` + `version`), separation of duties, payment-hold freezes, exact-millisecond deadline settlement, and 9-theorem bounded BFS formal proofs run strictly within fixed arena slices — no `malloc`, no GC, and no dynamic heap growth during transitions.
3. **Zero host imports (`imports: []`):** Because `bloodflows.core` and `bloodflows.blueprints` declare `caps: []` and take explicit timestamps (`now_ms: i64`), the compiled `.wasm` requires no WASI shim, no clock syscall, no network access, and zero JS glue runtime (`WebAssembly.instantiate(bytes, {})`).

---

## Architecture & Offline Pipeline

```text
bloodflows.core (caps: [])  +  bloodflows.blueprints (caps: [])
                 │
                 ▼
       bloodflows.wasm (packages/wasm)
       ├── @export("bf_*") scalar C-ABI entrypoints
       └── 64 KB caller-owned arena (zero-alloc hot path)
                 │
                 │  blood build bloodflows.wasm.main
                 │    --target wasm32-unknown-unknown --emit cdylib --opt z
                 │  [optional: wasm-opt -Oz]
                 ▼
        build/bloodflows.wasm  (freestanding wasm32, imports: [])
                 │
                 │  python3 scripts/embed_playground.py
                 │    + web/playground.template.html
                 │    (validates \0asm header, 0 imports, 0 unresolved __WASM_*,
                 │     0 external http(s):// <script>/<link> tags, atomic write)
                 ▼
        playground/index.html  (single-file offline sandbox, zero backend)
```

---

## 64 KB Caller Arena Memory Map

The caller allocates a `65,536`-byte (`64 KiB`, 1 WebAssembly memory page) buffer inside WASM linear memory and passes its base pointer (`arena_ptr`) and length (`65536`) into `bf_*` calls. Every region boundary is **128-byte aligned**:

| Byte Range | Size | Region | Contents & Purpose |
| --- | ---: | --- | --- |
| `0..128` | `128 B` | **Header** | Arena magic/ABI version, blueprint index, current state ID, `rev`, `version`, `revisions_used`, `retries_used`, `created_at_ms`, `updated_at_ms`, `due_at_ms`, `held_at_ms`, status flags (`is_test_mode`, `is_held`, `replayed`), active slot counts (`actor_count`, `idem_count`, `event_count`, `outbox_count`), `error_len`, and `telemetry_len`. |
| `128..384` | `256 B` | **Identity** | Fixed UTF-8 slots for canonical `project_id` (`<= 64 B`), `instance_id` (`<= 160 B`), and active `hold_reason` / mode metadata. |
| `384..2432` | `2,048 B` | **Actors** | Fixed `actors_by_action` table storing `(action_id, ascii_lower(actor_id))` pairs for O(1) case-insensitive separation-of-duties (`forbid_same_actor_as`) checks. |
| `2432..10624` | `8,192 B` | **Idempotency** | Fixed-slot idempotency receipt table keyed by `idempotency_key` (`<= 160 B`) storing `request_hash`, committed `rev`, `event_seq`, and outbox slice range for deterministic replay and `IdempotencyConflict` rejection. |
| `10624..27008` | `16,384 B` | **Events** | Append-only structured `WorkflowEvent` audit log (`seq`, `from_state`, `to_state`, `action`, `actor_id`, `actor_role`, `rev`, `version`, `by_clock`, `at_ms`, `idempotency_key`). |
| `27008..35200` | `8,192 B` | **Outbox** | Transactional outbox staging records (`topic`, `channel`, `is_test_mode`, `status`, `attempts`, canonical JSON payload slice) committed atomically with each transition. |
| `35200..47488` | `12,288 B` | **Formal BFS Scratchpad** | Bounded BFS visited bitsets, state queue, predecessor/depth arrays, and 9-theorem verification bitmask so formal model checking runs completely allocation-free in the browser. |
| `47488..49536` | `2,048 B` | **Error Buffer** | Structured UTF-8 diagnostic payload (`code`, HTTP `status`, `violation`, `why`, `fix`) populated whenever any `bf_*` call returns a non-zero error code (`1..20`). |
| `49536..65536` | `16,000 B` | **Telemetry Scratch** | Transient UTF-8/JSON serialization buffer for catalog metadata, live instance snapshots, available transitions, event/outbox exports, and formal verification reports. |

Total: `128 + 256 + 2048 + 8192 + 16384 + 8192 + 12288 + 2048 + 16000 = 65,536` bytes.

---

## `bf_*` WASM Export ABI

All exported functions use scalar WebAssembly integer types (`i32`, `i64`) so hosts need zero ABI marshaling frameworks. String inputs are passed as `(ptr: i32, len: i32)` slices within linear memory; JSON and diagnostic outputs are written into the **Telemetry Scratch** (`49536..65536`) or **Error Buffer** (`47488..49536`) regions of the caller arena.

### Return Convention

- `0` (`OK`): operation succeeded; inspect the Header flags (e.g., idempotency `replayed` bit) or read `telemetry_len` bytes starting at `arena_ptr + 49536`.
- `1..20`: structured `bloodflows.core.WorkflowErrorCode` failure; read `error_len` bytes starting at `arena_ptr + 47488` for the UTF-8 diagnostic (`code`, `status`, `violation`, `why`, `fix`).

### Exported Functions (15 `@export("bf_*")` Entrypoints)

Every `[u8]` slice parameter expands to `(ptr: i32, len: i32)` in the WebAssembly C ABI, and `u64` timestamps map to JS `BigInt`.

| Export | Category | Signature / Behavior |
| --- | --- | --- |
| `bf_arena_size` | Info | `() -> u32` — returns required caller arena size in bytes (`65536`). |
| `bf_catalog_count` | Catalog | `() -> u32` — returns built-in workflow count (`31`: 30 canonical + `approval:explicit`). |
| `bf_catalog_bytes_len` | Catalog | `() -> u32` — returns packed `BFC1` binary catalog byte length (`23795`). |
| `bf_catalog_summary_json` | Catalog | `(out) -> u32` — writes JSON array of all 31 blueprint summaries into caller `out`; returns bytes written. |
| `bf_workflow_spec_json` | Catalog | `(wf_idx, out) -> u32` — writes full JSON spec (policy, states, roles, actions, transitions, deadlines) for `wf_idx` (`0..30`). |
| `bf_init` | Lifecycle | `(arena, wf_idx, project_id, instance_id, actor_id, role_idx, idem_key, now_ms, is_test_mode) -> u32` — initializes an instance (`rev=1`, `version=1`) inside the caller arena, or replays/rejects duplicate create on the same identity. |
| `bf_step` | Lifecycle | `(arena, action_idx, actor_id, role_idx, idem_key, expected_rev, expected_version, now_ms, money_approved, note) -> u32` — settles due deadlines (`MAX_CLOCK_HOPS=16`), enforces optimistic lock, idempotency replay/conflict, payment hold, role, fail-closed money gate, separation of duties, and appends audit event + outbox item. |
| `bf_settle` | Lifecycle | `(arena, now_ms) -> u32` — advances virtual clock and deterministically settles overdue deadlines at exact `due_at` timestamps. |
| `bf_hold` | Lifecycle | `(arena, hold, actor_id, role_idx, idem_key, expected_rev, now_ms, reason) -> u32` — places or releases a payment hold for privileged roles, extending `due_at` by `max(0, now_ms - held_at)` upon release. |
| `bf_outbox_deliver` | Outbox | `(arena, slot_idx, ok, now_ms, err_msg) -> u32` — marks outbox slot delivered or applies exponential backoff retry (`1000ms * 2^(attempts-1)`) up to dead-letter at 5 attempts. |
| `bf_formal_verify` | Formal | `(arena, wf_idx) -> u32` — runs all 9 bounded BFS formal safety theorems for `wf_idx` inside the arena's 12 KB BFS scratchpad; returns `1` iff all 9 pass (`passed_mask == 511`). |
| `bf_available_actions_mask` | Inspect | `(arena, actor_id, role_idx, now_ms) -> u32` — returns bitmask of enabled `action_idx` values for `(actor_id, role_idx)` after virtual clock simulation at `now_ms`. |
| `bf_snapshot_json` | Inspect | `(arena, out) -> u32` — writes full live instance state, formal proof summary, 64 KB arena region usage, events, outbox, and checksum as JSON into `out`. |
| `bf_last_error` | Diagnostics | `(arena, out) -> u32` — copies the last error message from Region 7 into `out`; returns bytes written. |
| `bf_checksum` | Telemetry | `(arena) -> u32` — returns deterministic FNV-1a 32-bit checksum over live arena regions `0..35200`. |

---

## Error Codes (`1..20`)

Every non-zero WASM return code maps 1:1 to `bloodflows.core.WorkflowErrorCode` in [packages/core/src/lib.blood](../packages/core/src/lib.blood):

| Code | Variant | Key | HTTP | Meaning |
| ---: | --- | --- | ---: | --- |
| `0` | *(OK)* | `ok` | `200` | Operation committed (or replayed identically via `idempotency_key`). |
| `1` | `InvalidSpec` | `invalid_spec` | `400` | Blueprint graph or deadline definition failed structural validation. |
| `2` | `PolicyContradiction` | `policy_contradiction` | `400` | Contradictory policy (e.g., `money_gated: true` or `requires_explicit_approval: true` with `on_timeout: .AutoApprove`). |
| `3` | `InvalidInput` | `invalid_input` | `400`/`422` | Missing/malformed `project_id`, `instance_id`, `actor_id`, `idempotency_key`, arena bounds, or oversized note/payload. |
| `4` | `PiiOrSecretDetected` | `pii_or_secret_detected` | `422` | Secret token, credential pattern, or disallowed PII detected in note or metadata. |
| `5` | `NotFound` | `not_found` | `404` | Uninitialized arena, unknown blueprint index, or `project_id` tenant mismatch. |
| `6` | `AlreadyExists` | `already_exists` | `409` | Instance already initialized in arena with a conflicting creation request. |
| `7` | `StaleRevision` | `stale_revision` | `409` | `expected_rev` did not match `instance.rev` (optimistic CAS failure). |
| `8` | `StaleVersion` | `stale_version` | `409` | `expected_version` missing or mismatched when `require_version_match: true`. |
| `9` | `TransitionNotAllowed` | `transition_not_allowed` | `409` | No edge `(current_state, action)` exists, instance is in a terminal state, or hold is unsupported. |
| `10` | `RoleForbidden` | `role_forbidden` | `403` | `actor_role` is not permitted to perform the requested action or toggle holds. |
| `11` | `SeparationOfDuties` | `separation_of_duties` | `403` | Case-insensitive `actor_id` matches a prior actor forbidden by `forbid_same_actor_as`. |
| `12` | `PaymentHeld` | `payment_held` | `409` | Active payment hold freezes transitions where `allowed_while_held: false`. |
| `13` | `MoneyGateBlocked` | `money_gate_blocked` | `403` | `money_gated` action rejected because `money_approved != true` or `actor_role == "system"`. |
| `14` | `GuardFailed` | `guard_failed` | `409` | Policy cap exceeded (`max_revisions` or `max_retries` exhausted). |
| `15` | `TestLiveMismatch` | `test_live_mismatch` | `409` | Attempted to mix `test` and `live` execution modes on the same instance. |
| `16` | `RateLimited` | `rate_limited` | `429` | Per-actor or per-instance mutation rate ceiling exceeded. |
| `17` | `ClockHopLimit` | `clock_hop_limit` | `500` | Chained deadline settlement exceeded `MAX_CLOCK_HOPS` (`16`). |
| `18` | `ClockRegression` | `clock_regression` | `409` | Supplied `now_ms` is earlier than `instance.updated_at`. |
| `19` | `IdempotencyConflict` | `idempotency_conflict` | `409` | Reused `idempotency_key` with a different `(action, actor_id, actor_role)` request hash. |
| `20` | `StorageError` | `storage_error` | `500` | Arena capacity exhausted (event, idempotency, actor, or outbox slot table full). |

---

## Build, Test & Offline Usage

### 1. Build `.wasm` and Offline HTML

```bash
# Full build: compiles build/bloodflows.wasm and assembles playground/index.html
./scripts/build-wasm.sh

# Build only the freestanding .wasm binary (skip HTML embedding)
./scripts/build-wasm.sh --no-embed

# Custom output paths
./scripts/build-wasm.sh --out-wasm build/custom.wasm --out-html playground/custom.html

# Verify existing artifacts (magic header, 0 imports, 0 external scripts/links, SHA-256)
./scripts/build-wasm.sh --check
```

#### Toolchain Compatibility (`clang` + `wasm-ld` vs `zig cc`)

`scripts/build-wasm.sh` works out of the box on both toolchain configurations without modifying any host system files:

- **Native Linux/macOS (`clang` + `wasm-ld`):** invokes the host toolchain directly.
- **`zig cc` shim hosts (where `clang` wraps `zig` or standalone `wasm-ld` is absent):** auto-detects `zig` (from `ZIG_BIN`, `PATH`, the `clang` wrapper, or `${HOME}/.local/toolchains/zigenv/.../zig`), writes local temporary shims into `build/shims/{clang,wasm-ld}` (translating `--target=wasm32-unknown-unknown` to `-target wasm32-freestanding` and delegating `wasm-ld` to `zig wasm-ld`), and exports `PATH="build/shims:$PATH"` and `BLOOD_WASM_LD="build/shims/wasm-ld"`.
- **Local linking:** defaults `BLOOD_LOCAL=1` when unset so `blood build` links locally against `BLOOD_WASM_LD`.
- **Optional size pass:** runs `wasm-opt -Oz` automatically when `wasm-opt` is present on `PATH` (disable with `--no-wasm-opt`).

#### Offline HTML Assembly (`scripts/embed_playground.py`)

```bash
python3 scripts/embed_playground.py \
  --wasm build/bloodflows.wasm \
  --template web/playground.template.html \
  --out playground/index.html \
  --require-zero-imports
```

Before atomically writing `playground/index.html`, the assembler enforces:

1. Valid WebAssembly v1 header (`\x00asm\x01\x00\x00\x00`) and intact section framing.
2. Zero host imports when `--require-zero-imports` is passed (`imports: []`).
3. Base64 substitution of `__WASM_B64__`, `__WASM_SIZE__` (raw KB), and `__WASM_GZIP_SIZE__` (deterministic `gzip -9` KB).
4. Zero unresolved `__WASM_*__` placeholders anywhere in the output.
5. Zero external `http://`, `https://`, or `//` `<script src=...>` or `<link href=...>` tags.

### 2. Run the WASM Contract & Arena Tests

```bash
bun tests/wasm_test.mjs
```

### 3. Open the Offline Playground (Zero Backend)

```bash
# macOS
open playground/index.html

# Linux
xdg-open playground/index.html
```

The generated `playground/index.html` runs directly from `file://` in any modern browser with zero backend server, zero build step, and zero network requests — letting you step through all 30 canonical business workflows (+ `approval:explicit`), trigger separation-of-duties / money-gate / payment-hold / deadline invariants, inspect the 64 KB arena layout, and execute live 9-theorem formal BFS proofs in-browser.
