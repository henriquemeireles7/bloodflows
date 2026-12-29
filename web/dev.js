// Dev-only enhancement. The offline build never imports this file.
(() => {
  const panel = document.createElement('dialog');
  panel.setAttribute('aria-labelledby', 'dev-title');
  panel.style.cssText = 'background:var(--panel);color:var(--text);border:1px solid var(--border-hi);border-radius:14px;padding:20px;margin:auto;width:min(760px,96vw);max-height:88vh;overflow:auto;box-shadow:0 12px 64px #0006';
  document.body.append(panel);
  const close = () => panel.close();
  const button = (text, click, primary = false) => {
    const b = $('inspect-db').cloneNode(false);
    b.removeAttribute('id');
    b.textContent = text;
    b.className = primary ? 'btn-accent' : '';
    b.onclick = click;
    return b;
  };
  function openPanel(title, note) {
    panel.innerHTML = '<div class="item-head"><h2 id="dev-title"></h2></div><p style="margin:10px 0;color:var(--muted)"></p><div id="dev-nav" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px"></div><div id="dev-content" style="display:grid;gap:8px;min-width:0"></div>';
    $('dev-title').textContent = title;
    panel.querySelector('p').textContent = note;
    panel.firstChild.append(button('Close', close));
    panel.showModal();
  }
  async function get(url) {
    const res = await fetch(url, {cache:'no-store'});
    if (!res.ok) throw Error(res.status === 503 ? 'This database has no readable table for that view.' : 'Request declined (' + res.status + ').');
    return res.json();
  }
  function card(title, summary) {
    const el = document.createElement('article');
    el.className = 'item-card';
    el.innerHTML = '<div class="item-head"></div><div class="item-sub"></div>';
    el.firstChild.textContent = title;
    el.lastChild.textContent = summary;
    return el;
  }
  function replayEvent(e) {
    const role = S.spec.roles.indexOf(e.role);
    if (role < 0 && !e.clock) throw Error('Unknown role at event ' + e.seq);
    S.nowMs = e.at;
    $('actor-input').value = e.actor;
    $('role-select').value = String(Math.max(role,0));
    $('idem-input').value = 'pin-' + e.seq;
    if (e.clock) advanceClock(0,false);
    else if (e.action === '__hold__' || e.action === '__release_hold__') toggleHold();
    else {
      const tr = S.spec.transitions.find(t => t.from === S.snap.state_idx && t.action === e.action);
      if (!tr) throw Error('No matching edge at event ' + e.seq);
      // Replay a previously committed event inside the offline test arena only.
      $('money-approved').checked = tr.requires_money_approval;
      execTransition(tr);
    }
    if (S.snap.rev !== e.rev || stName(S.spec,S.snap.state_idx) !== e.state) throw Error('Replay diverged at event ' + e.seq + '. Inspect the saved trace.');
  }
  function replayOutbox(bundle) {
    for (const [i, saved] of bundle.outbox.entries()) {
      const job = S.snap.outbox?.[i];
      // Recreate bounded attempts only when the sandbox staged the same item.
      if (!job || job.topic !== saved.topic || saved.attempts > job.max_attempts) continue;
      for (let a = 1; a <= saved.attempts; a++) {
        deliverOutbox(job.slot, Number(a === saved.attempts && saved.status === 'delivered'));
      }
    }
  }
  function summaryRow(item, view) {
    if (view === 'incidents') item.status = item.resolved_at === null ? 'open' : 'resolved';
    const details = Object.entries(item).filter(([k,v]) => !['project','id','item'].includes(k) && v !== null)
      .map(([k,v]) => k.replaceAll('_',' ') + ' ' + (k === 'at' || k.endsWith('_at') ? fmtUtc(v) : v)).join('  ·  ');
    return card(item.project + ' / ' + (item.id || item.item), details);
  }
  function validateDraft(actual, draft) {
    if (actual.initial_state !== draft.initial || actual.policy.money_gated !== draft.money ||
        actual.transitions.some((e,i) => e.to !== draft.targets[i]) ||
        actual.states.some((s,i) => (s.deadline_after_ms || 0) !== draft.deadlines[i])) throw Error('WASM draft mismatch. Export disabled.');
  }
  function draftForm(body, sp, draft, check) {
    function field(text,control) {
      const label = document.createElement('label');
      label.className = 'item-head';
      label.style.fontSize = '12.5px';
      if (control.type !== 'checkbox') {
        control.style.cssText = 'background:var(--inset);color:var(--text);border:1px solid var(--border-hi);border-radius:5px;width:min(14em,100%);padding:5px 8px;min-height:32px';
      }
      label.append(text,control);
      body.append(label);
    }
    function stateField(text,value,set) {
      const select = document.createElement('select');
      for (const state of sp.states) select.add(new Option(state.name,state.idx,false,state.idx === value));
      select.onchange = () => { set(Number(select.value)); check(); };
      field(text,select);
    }
    stateField('Initial state',draft.initial,v=>draft.initial=v);
    const money = document.createElement('input');
    money.type = 'checkbox';
    money.checked = money.disabled = draft.money;
    money.onchange = () => { draft.money = money.checked; check(); };
    field('Money gate',money);
    for (const state of sp.states.filter(s=>s.deadline_after_ms)) {
      const delay = document.createElement('input');
      delay.type = 'number';
      delay.min = '1';
      delay.value = state.deadline_after_ms;
      delay.oninput = () => { draft.deadlines[state.idx] = Number(delay.value); check(); };
      field(state.name + ' · deadline (ms)',delay);
    }
    for (const t of sp.transitions) stateField(sp.states[t.from].name + ' / ' + t.action + ' →',t.to,v=>draft.targets[t.idx]=v);
  }
  function replay(item, bundle) {
    const idx = S.catalog.findIndex(c => c.id === item.workflow);
    const events = bundle.events;
    if (idx < 0 || !events.length || events[0].action !== '__create__') throw Error('A matching blueprint and full creation history are required.');
    S.pinned = null;
    S.isTestMode = true;
    S.nowMs = events[0].at;
    $('actor-input').value = events[0].actor;
    initWorkflow(idx, false);
    try {
      for (const e of events.slice(1)) {
        replayEvent(e);
      }
      if (item.rev !== S.snap.rev || item.state !== stName(S.spec,S.snap.state_idx) ||
          Boolean(S.snap.is_held) !== (item.held_at !== null)) throw Error('The saved snapshot changed or the history is incomplete. Refresh the list.');
      replayOutbox(bundle);
      S.pinned = bundle;
      close();
      showBanner('info','Pinned to test arena',events.length + ' events replayed. Saved outbox · ' +
        (bundle.outbox.map(o => o.topic + ' ' + o.status + ' × ' + o.attempts).join(', ') || 'empty'));
    } finally {
      $('money-approved').checked = false;
      $('idem-input').value = 'next-' + S.stepSeq;
    }
  }
  function addInstanceButtons(item,row,body,token) {
    const url = '/api/instances/' + encodeURIComponent(item.project) + '/' + encodeURIComponent(item.id) + '/bundle';
    const trace = document.createElement('div');
    trace.className = 'item-sub';
    row.append(trace);
    const inspect = async (pin) => {
      try {
        const bundle = await get(url);
        trace.textContent = bundle.events.map(e => e.seq + ' ' + e.actor + ' / ' + e.action + ' → ' + e.state).join(' · ');
        if (pin && panel.open && body.request === token) replay(item,bundle);
      } catch (e) { trace.textContent = e.message; }
    };
    row.firstChild.append(button('Events', () => inspect(false)), button('Clone & Pin to Sandbox', () => inspect(true),true));
  }
  async function display(view) {
    const body = $('dev-content');
    body.textContent = 'Reading…';
    const token = Symbol();
    body.request = token;
    try {
      const rows = await get('/api/' + view);
      if (body.request !== token) return;
      body.textContent = rows.length ? '' : 'No records in this view.';
      for (const item of rows) {
        const row = summaryRow(item,view);
        if (view === 'instances') {
          addInstanceButtons(item,row,body,token);
        }
        body.append(row);
      }
    } catch (e) { if (body.request === token) body.textContent = e.message; }
  }
  $('inspect-db').onclick = () => {
    openPanel('Live DB','Read only · Up to 100 records per view. Select a view to refresh it. Actors are anonymized. Messages and notes stay in SQLite.');
    for (const label of ['Instances','Incidents','Outbox','Deliveries']) {
      const b = button(label, () => {
        for (const c of $('dev-nav').children) { c.className = b === c ? 'btn-accent' : ''; c.setAttribute('aria-pressed',String(b===c)); }
        display(label.toLowerCase());
      });
      $('dev-nav').append(b);
    }
    $('dev-nav').firstChild.click();
  };
  // Only install compiler-generated fixed-size BFC1 records into a disposable
  // second WASM instance. No draft can touch the running workflow's memory.
  async function freshVerifier() {
    const {instance} = await WebAssembly.instantiate(Uint8Array.from(atob(WASM_B64),c => c.charCodeAt(0)),{});
    const ex = instance.exports;
    ex.__wasm_call_ctors?.();
    const length = ex.bf_arena_size(), arena = ex.blood_alloc(length,16), out = ex.blood_alloc(OUT_CAP,16);
    const data = new Uint8Array(ex.memory.buffer), view = new DataView(data.buffer);
    const size = ex.bf_catalog_bytes_len();
    const offsets = [];
    for (let p = 0; p + size <= data.length; p++) {
      if (view.getUint32(p,true) === 0x31434642 && view.getUint32(p+8,true) === size && view.getUint16(p+4,true) === S.catalog.length) offsets.push(p);
    }
    if (!offsets.length) throw Error('No compatible BFC1 catalogue in this build.');
    return (pack, draft) => {
      if (pack.length !== size) throw Error('Catalogue size changed. Rebuild the playground for this CLI.');
      for (const offset of offsets) data.set(pack,offset);
      const specSize = ex.bf_workflow_spec_json(draft.index,out,OUT_CAP);
      const actual = JSON.parse(dec.decode(data.subarray(out,out+specSize)));
      validateDraft(actual,draft);
      const result = ex.bf_formal_verify(arena,length,draft.index);
      return result === 1;
    };
  }
  $('design-spec').onclick = async () => {
    if (!S.spec) return;
    const sp = S.spec;
    openPanel('Spec Builder · ' + sp.name,'Edit a sandbox copy. Existing money gates stay on. Export requires both native and WASM verification.');
    const body = $('dev-content');
    const draft = { index:S.wfIdx, initial:sp.initial_state, targets:sp.transitions.map(t=>t.to),
      deadlines:sp.states.map(s=>s.deadline_after_ms || 0), money:sp.policy.money_gated };
    const status = document.createElement('output');
    const source = document.createElement('pre');
    source.style.cssText = 'max-height:32vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere';
    const download = button('Export Blood code',() => {
      if (!source.textContent) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([source.textContent],{type:'text/plain'}));
      link.download = sp.id + '.blood';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href),1000);
    },true);
    $('dev-nav').append(download,status);
    const verify = freshVerifier();
    let revision = 0;
    async function check() {
      const rev = ++revision;
      download.disabled = true;
      status.textContent = 'Verifying…';
      source.textContent = '';
      try {
        const [run,reply] = await Promise.all([verify,get('/api/draft?draft=' + encodeURIComponent(JSON.stringify(draft)))]);
        if (revision !== rev) return;
        const passed = run(reply.catalog,draft) && Boolean(reply.code);
        status.textContent = passed ? '9/9 passed · WASM + native' : 'Verification failed. Check reachability, policy and terminal states.';
        if (passed) { source.textContent = reply.code; download.disabled = false; }
      } catch (e) { if (revision === rev) status.textContent = e.message; }
    }
    draftForm(body,sp,draft,check);
    body.append(source);
    check();
  };
})();
