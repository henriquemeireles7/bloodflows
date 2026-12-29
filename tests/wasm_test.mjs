#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const wasmPath = resolve(process.argv[2] || "build/bloodflows.wasm");
const enc = new TextEncoder();
const dec = new TextDecoder();

let passed = 0;
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  passed++;
}
function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(`ASSERTION FAILED (${msg}): expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  passed++;
}

const ERR = {
  PiiOrSecretDetected: 4,
  AlreadyExists: 6,
  StaleRevision: 7,
  StaleVersion: 8,
  RoleForbidden: 10,
  SeparationOfDuties: 11,
  PaymentHeld: 12,
  MoneyGateBlocked: 13,
  IdempotencyConflict: 19,
};

const wasmBytes = readFileSync(wasmPath);
const mod = await WebAssembly.compile(wasmBytes);
const imports = WebAssembly.Module.imports(mod);
assertEq(imports.length, 0, "WASM module must have zero imports");

const instance = await WebAssembly.instantiate(mod, {});
const ex = instance.exports;
if (ex.__wasm_call_ctors) ex.__wasm_call_ctors();

const arenaLen = ex.bf_arena_size() >>> 0;
assertEq(arenaLen, 65536, "bf_arena_size() === 65536");
const catalogCount = ex.bf_catalog_count() >>> 0;
assertEq(catalogCount, 31, "bf_catalog_count() === 31");
assert((ex.bf_catalog_bytes_len() >>> 0) > 0, "bf_catalog_bytes_len() > 0");

const arenaPtr = ex.blood_alloc(arenaLen, 16) >>> 0;
const outPtr = ex.blood_alloc(65536, 16) >>> 0;
const inPtr = ex.blood_alloc(4096, 16) >>> 0;

const mem = () => new Uint8Array(ex.memory.buffer);
const readOut = n => dec.decode(mem().subarray(outPtr, outPtr + (n >>> 0)));
const pack = strs => {
  let off = inPtr;
  const m = mem();
  return strs.map(s => {
    const b = enc.encode(String(s));
    m.set(b, off);
    const p = off;
    off += b.length;
    return [p, b.length];
  });
};

const stIdx = (spec, v) => (typeof v === "number" ? v : spec.states.findIndex(s => s.name === v));
const stName = (spec, v) => (typeof v === "number" ? spec.states[v]?.name : v);
const obStatus = s => (typeof s === "number" ? ["pending", "delivered", "dead_letter"][s] : s);

function getSnapshot() {
  const n = ex.bf_snapshot_json(arenaPtr, arenaLen, outPtr, 65536);
  assert(n > 0, "bf_snapshot_json returns bytes");
  return JSON.parse(readOut(n));
}
function getLastError() {
  const n = ex.bf_last_error(arenaPtr, arenaLen, outPtr, 65536);
  return readOut(n);
}
function getSpec(wfIdx) {
  const n = ex.bf_workflow_spec_json(wfIdx, outPtr, 65536);
  assert(n > 0, `bf_workflow_spec_json(${wfIdx}) returns bytes`);
  return JSON.parse(readOut(n));
}
function roleOf(spec, role) {
  const i = spec.roles.indexOf(role);
  assert(i >= 0, `role "${role}" exists in ${spec.id}`);
  return i;
}
function actionOf(spec, action) {
  const tr = spec.transitions.find(t => t.action === action);
  assert(tr != null, `action "${action}" exists in ${spec.id}`);
  return tr.action_idx;
}
function initWf(wfIdx, spec, opts) {
  const [[pP, pL], [iP, iL], [aP, aL], [kP, kL]] = pack([
    opts.project || "proj-1",
    opts.instance || `${spec.id}-inst`,
    opts.actor || "alice",
    opts.idem || "init-1",
  ]);
  return ex.bf_init(
    arenaPtr, arenaLen, wfIdx, pP, pL, iP, iL, aP, aL,
    roleOf(spec, opts.role), kP, kL, BigInt(opts.nowMs), opts.testMode === false ? 0 : 1
  );
}
function stepWf(spec, opts) {
  const [[aP, aL], [kP, kL], [nP, nL]] = pack([opts.actor, opts.idem, opts.note || ""]);
  return ex.bf_step(
    arenaPtr, arenaLen, actionOf(spec, opts.action), aP, aL,
    roleOf(spec, opts.role), kP, kL,
    opts.rev, opts.ver ?? 0, BigInt(opts.nowMs), opts.money ? 1 : 0, nP, nL
  );
}
function holdWf(spec, hold01, opts) {
  const [[aP, aL], [kP, kL], [rP, rL]] = pack([opts.actor, opts.idem, opts.reason || "hold"]);
  return ex.bf_hold(
    arenaPtr, arenaLen, hold01, aP, aL,
    roleOf(spec, opts.role), kP, kL, opts.rev, BigInt(opts.nowMs), rP, rL
  );
}

// 1. Catalog summary + specs + formal verification for all 31 workflows
const catBytes = ex.bf_catalog_summary_json(outPtr, 65536);
const catalog = JSON.parse(readOut(catBytes));
assertEq(catalog.length, 31, "catalog summary has 31 entries");

const specs = [];
for (let i = 0; i < 31; i++) {
  const sp = getSpec(i);
  assert(sp.states.length >= 2, `spec ${sp.id} has states`);
  assert(sp.transitions.length >= 1, `spec ${sp.id} has transitions`);
  specs.push(sp);
  const ok = ex.bf_formal_verify(arenaPtr, arenaLen, i);
  assertEq(ok, 1, `bf_formal_verify(${sp.id}) === 1`);
  const snap = getSnapshot();
  assertEq(snap.formal.passed_mask, 511, `formal passed_mask === 511 for ${sp.id}`);
}

const findWf = pred => {
  const idx = catalog.findIndex(pred);
  assert(idx >= 0, "workflow found in catalog");
  return { idx, spec: specs[idx] };
};

const BASE_MS = Date.UTC(2026, 5, 1, 12, 0, 0);
const DAY_MS = 86_400_000;

// 2. Quotation: MoneyGateBlocked, SeparationOfDuties, StaleRevision, StaleVersion, Idempotency replay & conflict, PII guard, Deadline
{
  const { idx, spec } = findWf(w => w.id === "quotation");
  let t = BASE_MS;
  assertEq(initWf(idx, spec, { actor: "alice", role: "seller", nowMs: t, idem: "q-init" }), 0, "quotation init");
  let snap = getSnapshot();
  assertEq(stName(spec, snap.state_idx), "draft", "quotation starts in draft");

  // PII / secret rejection in note (constructed dynamically to avoid static secret patterns)
  const fakeSecret = ["sk", "live", "0123456789abcdef01234567"].join("_");
  assertEq(
    stepWf(spec, { action: "send", actor: "alice", role: "seller", idem: "q-pii", rev: snap.rev, ver: snap.version, nowMs: t, note: `token=${fakeSecret}` }),
    ERR.PiiOrSecretDetected,
    "PiiOrSecretDetected on secret note"
  );
  assert(getLastError().length > 0, "bf_last_error non-empty after PII rejection");

  // RoleForbidden: customer cannot send draft
  assertEq(
    stepWf(spec, { action: "send", actor: "bob", role: "customer", idem: "q-role", rev: snap.rev, ver: snap.version, nowMs: t }),
    ERR.RoleForbidden,
    "RoleForbidden when customer sends quote"
  );

  // StaleRevision & StaleVersion
  assertEq(
    stepWf(spec, { action: "send", actor: "alice", role: "seller", idem: "q-srev", rev: snap.rev + 1, ver: snap.version, nowMs: t }),
    ERR.StaleRevision,
    "StaleRevision on wrong rev"
  );
  assertEq(
    stepWf(spec, { action: "send", actor: "alice", role: "seller", idem: "q-sver", rev: snap.rev, ver: 0, nowMs: t }),
    ERR.StaleVersion,
    "StaleVersion when expectedVersion omitted on version-locked workflow"
  );

  // Valid send + exact idempotent replay + conflict on same key with different action
  assertEq(stepWf(spec, { action: "send", actor: "alice", role: "seller", idem: "q-send-1", rev: snap.rev, ver: snap.version, nowMs: t }), 0, "send quote");
  snap = getSnapshot();
  const revAfterSend = snap.rev;
  const evCountAfterSend = snap.events.length;
  assertEq(stName(spec, snap.state_idx), "sent", "quotation is sent");

  assertEq(stepWf(spec, { action: "send", actor: "alice", role: "seller", idem: "q-send-1", rev: revAfterSend - 1, ver: snap.version, nowMs: t }), 0, "idempotent replay succeeds");
  snap = getSnapshot();
  assertEq(snap.last_replayed, true, "last_replayed === true");
  assertEq(snap.rev, revAfterSend, "replay preserves rev");
  assertEq(snap.events.length, evCountAfterSend, "replay does not duplicate events");

  assertEq(
    stepWf(spec, { action: "decline", actor: "alice", role: "seller", idem: "q-send-1", rev: snap.rev, ver: snap.version, nowMs: t }),
    ERR.IdempotencyConflict,
    "IdempotencyConflict on reused key with different action"
  );

  // SeparationOfDuties: alice (sender) cannot accept even as customer with money_approved=1
  assertEq(
    stepWf(spec, { action: "accept", actor: "alice", role: "customer", idem: "q-sod", rev: snap.rev, ver: snap.version, nowMs: t, money: true }),
    ERR.SeparationOfDuties,
    "SeparationOfDuties blocks sender accepting own quote"
  );

  // MoneyGateBlocked fail-closed when money_approved=0, passes when money_approved=1
  assertEq(
    stepWf(spec, { action: "accept", actor: "bob", role: "customer", idem: "q-mg-0", rev: snap.rev, ver: snap.version, nowMs: t, money: false }),
    ERR.MoneyGateBlocked,
    "MoneyGateBlocked when money_approved=0"
  );
  assertEq(
    stepWf(spec, { action: "accept", actor: "bob", role: "customer", idem: "q-mg-1", rev: snap.rev, ver: snap.version, nowMs: t, money: true }),
    0,
    "accept succeeds when money_approved=1 and distinct actor"
  );
  snap = getSnapshot();
  assertEq(stName(spec, snap.state_idx), "accepted", "quotation accepted");
  assertEq(snap.is_approval_terminal, true, "accepted is approval terminal");

  // Outbox delivery + failure retry backoff + dead-letter at 5 attempts
  assert(snap.outbox.length >= 2, "quotation enqueued outbox slots");
  const slot0 = snap.outbox[0].slot;
  const [[e0P, e0L]] = pack([""]);
  assertEq(ex.bf_outbox_deliver(arenaPtr, arenaLen, slot0, 1, BigInt(t), e0P, e0L), 0, "outbox deliver ok");
  snap = getSnapshot();
  assertEq(obStatus(snap.outbox[0].status), "delivered", "slot 0 delivered");

  const slot1 = snap.outbox[1].slot;
  let retryMs = t;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const cur = getSnapshot().outbox.find(o => o.slot === slot1);
    retryMs = Math.max(retryMs, cur.next_attempt_at_ms || retryMs);
    const [[errP, errL]] = pack([`upstream_503_${attempt}`]);
    assertEq(ex.bf_outbox_deliver(arenaPtr, arenaLen, slot1, 0, BigInt(retryMs), errP, errL), 0, `outbox fail attempt ${attempt}`);
  }
  const slot1Final = getSnapshot().outbox.find(o => o.slot === slot1);
  assertEq(slot1Final.attempts, 5, "outbox reached 5 attempts");
  assertEq(obStatus(slot1Final.status), "dead_letter", "outbox transitioned to dead_letter at 5 attempts");
}

// 3. Order: Payment hold freeze + release with deadline extension + exact-ms settlement
{
  const { idx, spec } = findWf(w => w.id === "order");
  let t = BASE_MS;
  assertEq(initWf(idx, spec, { actor: "cust1", role: "customer", nowMs: t, idem: "o-init" }), 0, "order init");
  let snap = getSnapshot();
  const dueBeforeHold = snap.due_at_ms;
  assert(dueBeforeHold > t, "order created has 24h deadline");

  assertEq(holdWf(spec, 1, { actor: "fin1", role: "finance", idem: "o-hold", rev: snap.rev, nowMs: t }), 0, "order payment hold freeze");
  snap = getSnapshot();
  assertEq(snap.is_held, true, "order is held");

  // mark_paid is NOT allowed_while_held -> PaymentHeld (12)
  assertEq(
    stepWf(spec, { action: "mark_paid", actor: "fin1", role: "finance", idem: "o-pay-held", rev: snap.rev, nowMs: t + 3600_000, money: true }),
    ERR.PaymentHeld,
    "PaymentHeld blocks mark_paid while frozen"
  );

  // Release after 2 hours -> deadline extended by 2 hours
  const holdDur = 2 * 3600_000;
  t += holdDur;
  assertEq(holdWf(spec, 0, { actor: "fin1", role: "finance", idem: "o-unhold", rev: snap.rev, nowMs: t }), 0, "order payment hold release");
  snap = getSnapshot();
  assertEq(snap.is_held, false, "order released");
  assertEq(snap.due_at_ms, dueBeforeHold + holdDur, "deadline extended by exact frozen duration");

  // Exact-ms settlement: 1ms before due does NOT settle; at exact due_at_ms settles to canceled
  assertEq(ex.bf_settle(arenaPtr, arenaLen, BigInt(snap.due_at_ms - 1)), 0, "settle 1ms before due");
  assertEq(stName(spec, getSnapshot().state_idx), "created", "still created 1ms before deadline");
  assertEq(ex.bf_settle(arenaPtr, arenaLen, BigInt(snap.due_at_ms)), 0, "settle at exact due_at_ms");
  snap = getSnapshot();
  assertEq(stName(spec, snap.state_idx), "canceled", "exact-ms deadline settled order to canceled");
  assertEq(snap.last_settled_count, 1, "last_settled_count === 1");
}

// 4. Approval & Approval (Explicit Yes) + Refund lifecycle checks
{
  const ap = findWf(w => w.id === "approval" && !w.is_preset);
  let t = BASE_MS;
  assertEq(initWf(ap.idx, ap.spec, { actor: "sub1", role: "submitter", nowMs: t, idem: "a-init" }), 0, "approval init");
  let snap = getSnapshot();
  assertEq(stepWf(ap.spec, { action: "submit", actor: "sub1", role: "submitter", idem: "a-sub", rev: snap.rev, ver: snap.version, nowMs: t }), 0, "approval submit");
  snap = getSnapshot();
  assertEq(ex.bf_settle(arenaPtr, arenaLen, BigInt(snap.due_at_ms)), 0, "approval clock auto_approve");
  assertEq(stName(ap.spec, getSnapshot().state_idx), "auto_approved", "approval auto-approved on 48h deadline");

  const exAp = findWf(w => w.id === "approval:explicit" || (w.id === "approval" && w.is_preset));
  assertEq(initWf(exAp.idx, exAp.spec, { actor: "sub1", role: "submitter", nowMs: t, idem: "ae-collide" }), ERR.AlreadyExists, "cross-workflow same instance_id fails closed with AlreadyExists");
  assertEq(initWf(exAp.idx, exAp.spec, { instance: "approval-explicit-inst", actor: "sub1", role: "submitter", nowMs: t, idem: "ae-init" }), 0, "explicit approval init");
  snap = getSnapshot();
  assertEq(stepWf(exAp.spec, { action: "submit", actor: "sub1", role: "submitter", idem: "ae-sub", rev: snap.rev, ver: snap.version, nowMs: t }), 0, "explicit approval submit");
  snap = getSnapshot();
  assertEq(ex.bf_settle(arenaPtr, arenaLen, BigInt(snap.due_at_ms)), 0, "explicit approval clock pauses");
  assertEq(stName(exAp.spec, getSnapshot().state_idx), "paused", "explicit approval pauses instead of auto-approving");

  const rf = findWf(w => w.id === "refund");
  assertEq(initWf(rf.idx, rf.spec, { actor: "cust1", role: "customer", nowMs: t, idem: "r-init" }), 0, "refund init");
  snap = getSnapshot();
  assertEq(stepWf(rf.spec, { action: "check_eligibility", actor: "sup1", role: "support", idem: "r-chk", rev: snap.rev, nowMs: t }), 0, "refund check_eligibility");
  snap = getSnapshot();
  assertEq(stepWf(rf.spec, { action: "approve", actor: "founder1", role: "founder", idem: "r-app0", rev: snap.rev, nowMs: t, money: false }), ERR.MoneyGateBlocked, "refund approve fail-closed");
  assertEq(stepWf(rf.spec, { action: "approve", actor: "founder1", role: "founder", idem: "r-app1", rev: snap.rev, nowMs: t, money: true }), 0, "refund approve with money gate");
  snap = getSnapshot();
  assertEq(stName(rf.spec, snap.state_idx), "approved", "refund approved");
}

// 5. Zero-allocation proof: 1,000 workflow steps + 31 formal verifications with zero linear memory growth
{
  const { idx, spec } = findWf(w => w.id === "quotation");
  const memBefore = ex.memory.buffer.byteLength;
  let totalSteps = 0;
  let t = BASE_MS;
  while (totalSteps < 1000) {
    assertEq(initWf(idx, spec, { id: `z-${totalSteps}`, instance: `z-${totalSteps}`, instanceId: `z-${totalSteps}`, actor: "alice", role: "seller", nowMs: t, idem: `z-i-${totalSteps}` }), 0, "zero-alloc init");
    let snap = getSnapshot();
    assertEq(stepWf(spec, { action: "send", actor: "alice", role: "seller", idem: `z-s-${totalSteps}`, rev: snap.rev, ver: snap.version, nowMs: t }), 0, "zero-alloc send");
    snap = getSnapshot();
    assertEq(stepWf(spec, { action: "view", actor: "bob", role: "customer", idem: `z-v-${totalSteps}`, rev: snap.rev, ver: snap.version, nowMs: t }), 0, "zero-alloc view");
    snap = getSnapshot();
    assertEq(stepWf(spec, { action: "accept", actor: "bob", role: "customer", idem: `z-a-${totalSteps}`, rev: snap.rev, ver: snap.version, nowMs: t, money: true }), 0, "zero-alloc accept");
    snap = getSnapshot();
    assertEq(snap.alloc_count, 0, "snapshot.alloc_count === 0 during zero-alloc loop");
    totalSteps += 4;
    t += 1000;
  }
  for (let i = 0; i < 31; i++) {
    assertEq(ex.bf_formal_verify(arenaPtr, arenaLen, i), 1, `zero-alloc formal verify #${i}`);
  }
  const memAfter = ex.memory.buffer.byteLength;
  assertEq(memAfter, memBefore, "WASM linear memory NEVER grew across 1,000 steps + 31 formal proofs");
  const finalSnap = getSnapshot();
  assertEq(finalSnap.alloc_count, 0, "final snapshot.alloc_count === 0");
  assert((ex.bf_checksum(arenaPtr, arenaLen) >>> 0) === (finalSnap.checksum >>> 0), "bf_checksum matches snapshot.checksum");
}

console.log(`PASS bloodflows WASM contract suite: ${passed} assertions passed (0 imports, 31/31 formal proofs, 0 allocs across 1,000 steps, mem=${ex.memory.buffer.byteLength} B).`);
