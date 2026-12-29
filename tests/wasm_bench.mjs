import fs from "fs";
import zlib from "zlib";

const wasmPath = process.argv[2] || "build/bloodflows.wasm";
const runs = Number(process.argv[3] || 7);
const buf = fs.readFileSync(wasmPath);
const gz = zlib.gzipSync(buf, { level: 9 });
const { instance } = await WebAssembly.instantiate(buf, {});
const ex = instance.exports;
if (ex.__wasm_call_ctors) ex.__wasm_call_ctors();

const arenaLen = ex.bf_arena_size() >>> 0;
const arenaPtr = ex.blood_alloc(arenaLen, 16) >>> 0;
const outPtr = ex.blood_alloc(65536, 16) >>> 0;
const inPtr = ex.blood_alloc(4096, 16) >>> 0;
const enc = new TextEncoder();
const memU8 = () => new Uint8Array(ex.memory.buffer);
const pack = (ss) => {
  let off = inPtr;
  const view = memU8();
  return ss.map((s) => {
    const b = enc.encode(s);
    view.set(b, off);
    const p = off;
    off += b.length;
    return [p, b.length];
  });
};

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function measure(name, ops, fn) {
  fn(); // warmup
  const samples = [];
  let chk = 0;
  for (let r = 0; r < runs; r++) {
    const t0 = Bun.nanoseconds();
    chk = fn();
    samples.push((Bun.nanoseconds() - t0) / 1e6);
  }
  const med = median(samples);
  const usOp = (med * 1000) / ops;
  return { name, ops, median_ms: med, us_per_op: usOp, chk };
}

// 1. wasm_steps_4k (1,000 full 4-step quotation lifecycles = 4,000 mutations)
const b1 = measure("wasm_steps_4k", 4000, () => {
  let acc = 0;
  let t = 1766500000000n;
  for (let i = 0; i < 1000; i++) {
    const [[pP,pL],[iP,iL],[aP,aL],[kP,kL]] = pack(["proj-b", `q-${i}`, "alice", `ki-${i}`]);
    ex.bf_init(arenaPtr, arenaLen, 0, pP, pL, iP, iL, aP, aL, 0, kP, kL, t, 1);
    const [[a1P,a1L],[k1P,k1L],[n1P,n1L]] = pack(["alice", `ks-${i}`, "Clean quote note for customer review"]);
    ex.bf_step(arenaPtr, arenaLen, 0, a1P, a1L, 0, k1P, k1L, 1, 1, t + 10n, 0, n1P, n1L);
    const [[a2P,a2L],[k2P,k2L],[n2P,n2L]] = pack(["bob", `kv-${i}`, "Reviewed scope and deliverables"]);
    ex.bf_step(arenaPtr, arenaLen, 2, a2P, a2L, 1, k2P, k2L, 2, 1, t + 20n, 0, n2P, n2L);
    const [[a3P,a3L],[k3P,k3L],[n3P,n3L]] = pack(["bob", `ka-${i}`, "Approved pricing"]);
    ex.bf_step(arenaPtr, arenaLen, 4, a3P, a3L, 1, k3P, k3L, 3, 1, t + 30n, 1, n3P, n3L);
    acc += ex.bf_checksum(arenaPtr, arenaLen) >>> 0;
    t += 100n;
  }
  return acc >>> 0;
});

// 2. wasm_formal_all_31_x20 (20x all 31 workflows = 620 formal BFS runs)
const b2 = measure("wasm_formal_all_31_x20", 620, () => {
  let acc = 0;
  for (let k = 0; k < 20; k++) {
    for (let i = 0; i < 31; i++) {
      acc += ex.bf_formal_verify(arenaPtr, arenaLen, i) >>> 0;
    }
  }
  return acc;
});

// 3. wasm_snapshot_1k (1,000 full snapshot JSON serializations after 4-step lifecycle)
const b3 = measure("wasm_snapshot_1k", 1000, () => {
  let acc = 0;
  for (let i = 0; i < 1000; i++) {
    acc += ex.bf_snapshot_json(arenaPtr, arenaLen, outPtr, 65536) >>> 0;
  }
  return acc;
});

// 4. wasm_spec_json_31_x50 (50x all 31 workflow spec JSON exports)
const b4 = measure("wasm_spec_json_31_x50", 1550, () => {
  let acc = 0;
  for (let k = 0; k < 50; k++) {
    for (let i = 0; i < 31; i++) {
      acc += ex.bf_workflow_spec_json(i, outPtr, 65536) >>> 0;
    }
  }
  return acc;
});

const rows = [b1, b2, b3, b4];
const total = rows.reduce((s, r) => s + r.median_ms, 0);
console.log(`WASM size: raw=${buf.length} B (${(buf.length/1024).toFixed(1)} KB), gzip=${gz.length} B (${(gz.length/1024).toFixed(1)} KB), linear_mem=${ex.memory.buffer.byteLength} B`);
for (const r of rows) {
  const share = (r.median_ms / total) * 100;
  console.log(`  ${r.name.padEnd(26)} ${r.median_ms.toFixed(3).padStart(8)} ms | ${r.us_per_op.toFixed(2).padStart(7)} us/op | share=${share.toFixed(1).padStart(5)}% | chk=${r.chk}`);
}
console.log(`WASM total median (4 workloads): ${total.toFixed(3)} ms`);
