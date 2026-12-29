'use strict';
const R = Rules;
const $ = s => document.querySelector(s);
const view = $('#view'), dlg = $('#dlg'), toastBox = $('#toast');
const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const nice = (d, o = { day: 'numeric', month: 'short', year: 'numeric' }) => new Date(d + 'T00:00').toLocaleDateString('en-IN', o);
const monthName = m => nice(m + '-01', { month: 'long', year: 'numeric' });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const names = { number: 'Number', zero: 'Zero Savings Day', custom: 'Custom amount', recovery: 'Double pay day' };

let state = null, tab = 'home', filter = 'all', query = '', weekOff = 0, monthOff = 0, mode = 'week', typeFilter = 'all', monthFilter = '';

// ---------- storage: one record, read and written inside a single transaction ----------
const dbReady = new Promise((ok, fail) => {
  const q = indexedDB.open('save365', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('kv');
  q.onsuccess = () => ok(q.result);
  q.onerror = () => fail(q.error);
});
// change(current) returns the new state, or throws to abort without saving.
async function transact(change) {
  const db = await dbReady;
  return new Promise((ok, fail) => {
    const tx = db.transaction('kv', 'readwrite'), store = tx.objectStore('kv');
    let next, problem;
    const get = store.get('state');
    get.onsuccess = () => {
      try {
        next = change(get.result || null);
        if (next === null) store.delete('state'); else store.put(next, 'state');
      } catch (e) { problem = e; tx.abort(); }
    };
    tx.oncomplete = () => ok(next);
    tx.onerror = tx.onabort = () => fail(problem || tx.error);
  });
}
async function load() {
  const db = await dbReady;
  return new Promise((ok, fail) => {
    const q = db.transaction('kv').objectStore('kv').get('state');
    q.onsuccess = () => ok(q.result || null);
    q.onerror = () => fail(q.error);
  });
}

// ---------- changes ----------
async function apply(mutate, message) {
  const before = state;
  let fresh = [];
  state = await transact(cur => {
    const s = structuredClone(cur);
    mutate(s);
    fresh = R.achievements(s).filter(a => a.done && !s.seen.includes(a.id));
    s.seen.push(...fresh.map(a => a.id));
    return s;
  });
  render();
  if (fresh.length) { confetti(); message += ` Unlocked: ${fresh.map(a => a.name).join(', ')}.`; }
  toast(message, before);
}
const saveEntry = (e, message) => apply(s => {
  const err = R.validate(s, e, today());
  if (err) throw new Error(err);
  const i = s.entries.findIndex(x => x.id === e.id);
  if (i < 0) s.entries.push({ ...e, created: new Date().toISOString() }); else s.entries[i] = e;
}, message);

let toastTimer;
function toast(text, undoTo) {
  clearTimeout(toastTimer);
  toastBox.hidden = false;
  toastBox.textContent = text;
  if (undoTo) {
    const b = document.createElement('button');
    b.textContent = 'Undo';
    b.onclick = async () => { state = await transact(() => undoTo); render(); toast('Undone.'); };
    toastBox.append(b);
  }
  toastTimer = setTimeout(() => toastBox.hidden = true, 7000);
}
function confetti() {
  const colours = ['#4038e8', '#8a84ff', '#f5b83d', '#10a37f'];
  for (let i = 0; i < 60; i++) {
    const p = document.createElement('i');
    p.className = 'confetti';
    p.style.cssText = `left:${Math.random() * 100}vw;background:${colours[i % 4]};animation-delay:${Math.random() * .5}s`;
    document.body.append(p);
    setTimeout(() => p.remove(), 2800);
  }
}

// ---------- dialogs ----------
function ask(title, body, ok, onOk) {
  dlg.innerHTML = `<form><h2>${title}</h2>${body}<p class="error" role="alert"></p>
    <div class="two"><button type="button" data-close>Cancel</button><button class="primary">${ok}</button></div></form>`;
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.querySelector('form').onsubmit = async ev => {
    ev.preventDefault();
    try { await onOk(new FormData(ev.target)); dlg.close(); }
    catch (e) { dlg.querySelector('.error').textContent = e.message; }
  };
  dlg.showModal();
}
const dateField = value => `<label>Date<input type="date" name="date" required value="${value}" min="${state.mission.start}" max="${today()}"></label>`;
const amountField = (name, label, max, value = '') => `<label>${label}<input type="number" name="${name}" inputmode="numeric" required min="1" ${max ? `max="${max}"` : ''} step="1" value="${value}"></label>`;

function entryDialog(type, old, preset = {}) {
  const e = old || { id: uid(), type, date: today(), ...preset };
  const month = R.monthOf(today());
  const used = t => state.entries.filter(x => x.type === t && R.monthOf(x.date) === month).length;
  let title = names[type], body = '', ok = old ? 'Save changes' : 'Confirm';
  if (type === 'number') {
    title = old ? 'Edit number entry' : `Save ${inr(e.amount)}`;
    body = old ? amountField('amount', 'Number (the amount in ₹)', 365, e.amount) : `<p>Put aside <b>${inr(e.amount)}</b> and collect number ${e.amount}.</p>`;
  }
  if (type === 'custom') body = `<p class="mute">${used('custom')}/2 used this month. Does not collect a number.</p>` + amountField('amount', 'Amount (₹)', 0, e.amount);
  if (type === 'zero') body = `<p>Save ₹0 for this day. One per calendar month.</p><p class="card alert">You must then make a double pay (two amounts) within ${R.RECOVERY_DAYS} days.</p>`;
  if (type === 'recovery') {
    const open = R.recoveries(state, today()).filter(r => r.status !== 'done');
    if (!old && !open.length) return toast('No double pay is due.');
    if (!old && !e.zeroId) e.zeroId = (open.find(r => r.status === 'pending') || open[0]).zero.id;
    if (!old) body = `<label>For the zero day<select name="zeroId">${open.map(r => `<option value="${r.zero.id}" ${r.zero.id === e.zeroId ? 'selected' : ''}>${nice(r.zero.date)} (due ${nice(r.due)})</option>`).join('')}</select></label>`;
    body += `<div class="two">${amountField('first', 'First amount ₹1–365', 365, e.first)}${amountField('second', 'Second amount ₹1–365', 365, e.second)}</div><p><b id="combined"></b></p>`;
  }
  ask(title, body + dateField(e.date), ok, f => {
    const next = { ...e, date: f.get('date') };
    for (const k of ['amount', 'first', 'second']) if (f.has(k)) next[k] = Number(f.get(k));
    if (f.has('zeroId')) next.zeroId = f.get('zeroId');
    return saveEntry(next, type === 'zero' ? 'Zero Savings Day recorded.' : `Saved ${inr(R.money(next))}. Well done!`);
  });
  if (type === 'recovery') {
    const show = () => $('#combined').textContent = 'Total: ' + inr(Number(dlg.querySelector('[name=first]').value) + Number(dlg.querySelector('[name=second]').value));
    dlg.querySelector('form').oninput = show; show();
  }
}

function deleteEntry(e) {
  const linked = e.type === 'zero' && state.entries.find(x => x.type === 'recovery' && x.zeroId === e.id);
  const extra = linked ? `<p>This day has a double pay of ${inr(R.money(linked))}.</p><label>What should happen to it?<select name="linked">
    <option value="keep">Keep it as extra savings</option><option value="delete">Delete it too</option></select></label>` : '';
  ask('Delete this entry?', `<p>${names[e.type]} of ${inr(R.money(e))} on ${nice(e.date)}.</p>${extra}`, 'Delete', f => apply(s => {
    s.entries = s.entries.filter(x => x.id !== e.id && !(f.get('linked') === 'delete' && x.id === linked.id));
    if (f.get('linked') === 'keep') s.entries.find(x => x.id === linked.id).zeroId = null;
  }, 'Entry deleted.'));
}

// ---------- screens ----------
const row = (a, b) => `<div class="row"><span>${a}</span><b>${b}</b></div>`;
const bar = pct => `<div class="bar"><i style="width:${Math.min(100, pct)}%"></i></div>`;

const icons = {
  zero: '<circle cx="12" cy="12" r="8"/><path d="M8 12h8"/>',
  custom: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>',
  recovery: '<path d="M7 7l5 5-5 5M13 7l5 5-5 5"/>',
};
const action = (key, label) => `<button data-act="${key}"><svg viewBox="0 0 24 24" aria-hidden="true">${icons[key]}</svg>${label}</button>`;
const status = { done: 'Completed', pending: 'Pending', missed: 'Incomplete' };

function home() {
  const t = R.totals(state), now = today(), month = R.monthOf(now), start = state.mission.start, end = R.addDays(start, 364);
  const elapsed = Math.max(0, Math.min(365, R.daysBetween(start, now) + 1));
  const from = R.weekStart(now, state.settings.weekStart);
  const week = R.period(state, from, R.addDays(from, 6), now), mon = R.period(state, month + '-01', R.monthEnd(month), now);
  const all = R.period(state, start, now, now);
  const rec = R.recoveries(state, now), got = R.collected(state);
  const alerts = rec.filter(r => r.status === 'pending').map(r => `<div class="card alert"><h2>Double pay due ${r.daysLeft ? 'in ' + r.daysLeft + (r.daysLeft === 1 ? ' day' : ' days') : 'today'}</h2>
    <p>For your zero day on ${nice(r.zero.date)}. Pay by ${nice(r.due)}.</p>
    <button class="primary wide" data-act="recovery" data-zero="${r.zero.id}">Record double pay</button></div>`).join('');
  const thisMonth = rec.find(r => R.monthOf(r.zero.date) === month);
  const dots = Array.from({ length: 365 }, (_, i) => `<i${got.has(i + 1) ? ' class="on"' : ''}></i>`).join('');
  return `${t.count === 365 ? `<div class="card pad"><h2>Mission complete</h2><p>All 365 numbers collected, ${inr(t.normal)}, plus ${inr(t.custom + t.recovery)} extra. Completed on ${nice([...got.values()].map(e => e.date).sort().pop())}.</p></div>` : ''}
  <div class="card pad"><div class="mute">Total saved</div><div class="big">${inr(t.overall)}</div>
    <div class="dots" role="img" aria-label="${t.count} of 365 numbers collected">${dots}</div>
    <div class="split"><span><b>${t.count}</b> of 365 numbers</span><span><b>${inr(t.remaining)}</b> to collect</span></div></div>
  <button class="primary wide" data-act="grid">Collect a number</button>
  <div class="actions">${action('zero', 'Zero day')}${action('custom', 'Custom amount')}${action('recovery', 'Double pay')}</div>
  ${alerts ? '<br>' + alerts : ''}
  <h2>${monthName(month)}</h2><div class="card">${row('Saved this month', inr(mon.total))}${row('Zero Savings Day', `${mon.zeroDays} of 1 used`)}${row('Custom amounts', `${mon.customCount} of 2 used`)}
    ${row('Double pay', thisMonth ? status[thisMonth.status] : 'Not required')}</div>
  <h2>Where it comes from</h2><div class="card">${row('Number collection', inr(t.normal))}${row('Custom savings', inr(t.custom))}${row('Double pay', inr(t.recovery))}</div>
  <h2>Highlights</h2><div class="card">${row('This week', inr(week.total))}${row('Best day', all.best ? `${inr(all.best[1])} on ${nice(all.best[0])}` : 'None yet')}${row('Days saved in a row', R.streak(state, now))}</div>
  <h2>Mission</h2><div class="card">${row('Start', nice(start))}${row('End', nice(end))}${row('Day', now > end ? '365 days ended' : `${elapsed} of 365`)}${row('Entries recorded', state.entries.length)}${row('Money collected', t.moneyPct.toFixed(1) + '% of ' + inr(R.TARGET))}</div>`;
}

function tiles() {
  const got = R.collected(state);
  let html = '';
  for (let n = 1; n <= 365; n++) {
    const e = got.get(n);
    if ((filter === 'open' && e) || (filter === 'got' && !e) || (query && !String(n).startsWith(query))) continue;
    html += `<button class="tile ${e ? 'got' : ''}" data-n="${n}" aria-label="Number ${n}, ${e ? 'collected on ' + nice(e.date) : 'available'}">${n}${e ? `<small>${nice(e.date, { day: 'numeric', month: 'short' })}</small>` : ''}</button>`;
  }
  return html || '<p class="mute">No numbers match.</p>';
}
function grid() {
  const t = R.totals(state);
  return `<h2>${t.count} collected, ${t.available} available</h2>
    <input id="search" type="search" inputmode="numeric" placeholder="Search a number" aria-label="Search a number" value="${query}">
    <div class="seg">${[['all', 'All'], ['open', 'Available'], ['got', 'Collected']].map(([k, v]) => `<button data-filter="${k}" aria-pressed="${filter === k}">${v}</button>`).join('')}</div>
    <div class="grid" id="tiles">${tiles()}</div>`;
}

function range(kind, off) {
  if (kind === 'month') { const m = R.addMonths(R.monthOf(today()), off); return [m + '-01', R.monthEnd(m), monthName(m)]; }
  const a = R.addDays(R.weekStart(today(), state.settings.weekStart), off * 7), b = R.addDays(a, 6);
  return [a, b, `${nice(a, { day: 'numeric', month: 'short' })} – ${nice(b)}`];
}
function perf() {
  const off = mode === 'week' ? weekOff : monthOff, now = today();
  const [a, b, label] = range(mode, off), [pa, pb] = range(mode, off - 1);
  const p = R.period(state, a, b, now), prev = R.period(state, pa, pb, now), t = R.totals(state);
  const diff = p.total - prev.total;
  const bars = [-5, -4, -3, -2, -1, 0].map(i => { const [x, y] = range(mode, off + i); return [x, R.period(state, x, y, now).total]; });
  const max = Math.max(1, ...bars.map(x => x[1]));
  const statuses = R.recoveries(state, now).filter(r => r.zero.date >= a && r.zero.date <= b);
  const split = [['Number collection', t.normal], ['Custom', t.custom], ['Double pay', t.recovery]];
  return `<div class="seg"><button data-mode="week" aria-pressed="${mode === 'week'}">Weekly</button><button data-mode="month" aria-pressed="${mode === 'month'}">Monthly</button></div>
  <div class="stepper"><button data-step="-1" aria-label="Previous">‹</button><b>${label}</b><button data-step="1" aria-label="Next" ${off >= 0 ? 'disabled' : ''}>›</button></div>
  <div class="card"><br><div class="big">${inr(p.total)}</div><div class="mute">${diff >= 0 ? '+' : '−'}${inr(Math.abs(diff))} against the previous ${mode} (${inr(prev.total)})</div>
    ${row('Number collection', inr(p.normal))}${row('Numbers collected', p.numbers)}${row('Custom savings', `${inr(p.custom)} (${p.customCount})`)}${row('Double pay', inr(p.recovery))}
    ${row('Zero Savings Days', p.zeroDays)}${row('Active saving days', p.activeDays)}${row('Average per day', '₹' + p.average.toFixed(2))}
    ${row('Best saving day', p.best ? `${inr(p.best[1])} on ${nice(p.best[0])}` : 'None yet')}
    ${mode === 'month' ? row('Custom slots left', 2 - p.customCount) + row('Double pay status', statuses.length ? statuses[0].status === 'done' ? 'Completed' : statuses[0].status === 'pending' ? 'Pending' : 'Incomplete' : 'Not required') + row('Numbers still available (now)', t.available) : ''}</div>
  <h2>Last 6 ${mode}s</h2><div class="card"><div class="chart">${bars.map(([d, v]) => `<div>${v ? inr(v) : ''}<i style="height:${v / max * 75}%"></i>${nice(d, mode === 'week' ? { day: 'numeric', month: 'short' } : { month: 'short' })}</div>`).join('')}</div></div>
  <h2>All-time sources</h2><div class="card">${split.map(([k, v]) => row(k, inr(v)) + bar(t.overall ? v / t.overall * 100 : 0)).join('')}</div>
  <h2>${t.count} of 365 numbers</h2><div class="card pad">${bar(t.numberPct)}</div>
  <h2>Achievements</h2><div class="badges">${R.achievements(state).map(x => `<div class="badge ${x.done ? 'done' : ''}">${x.name}<small>${x.done ? 'Unlocked' : 'Locked'}</small></div>`).join('')}</div><br>
  <button data-act="history" class="wide">View and edit history</button>`;
}

function history() {
  const list = state.entries.filter(e => (typeFilter === 'all' || e.type === typeFilter) && (!monthFilter || R.monthOf(e.date) === monthFilter))
    .sort((a, b) => (b.date + b.created).localeCompare(a.date + a.created));
  return `<h2>History</h2><div class="two"><select id="type" aria-label="Entry type"><option value="all">All types</option>${Object.entries(names).map(([k, v]) => `<option value="${k}" ${typeFilter === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <input id="month" type="month" aria-label="Month" value="${monthFilter}"></div><br>
    <div class="card">${list.map(e => `<div class="entry"><div class="item"><div><b>${names[e.type]}${e.type === 'number' ? ' ' + e.amount : ''}</b><br><span class="mute">${nice(e.date)}${e.type === 'recovery' ? `, ${inr(e.first)} + ${inr(e.second)}` : ''}</span></div><b>${inr(R.money(e))}</b></div>
    <button data-edit="${e.id}">Edit</button><button class="danger" data-del="${e.id}">Delete</button></div>`).join('') || '<p class="mute">No entries yet. Collect a number to start your history.</p>'}</div>`;
}

function settings() {
  return `<h2>Preferences</h2><div class="card pad">
    <label>Theme<select id="theme"><option value="light">Light</option><option value="dark" ${state.settings.theme === 'dark' ? 'selected' : ''}>Dark</option></select></label>
    <label>Week starts on<select id="weekstart">${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => `<option value="${i}" ${state.settings.weekStart === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
    <label class="switch"><span>More than one number a day<small>Off means one number for each date</small></span><input type="checkbox" role="switch" id="multi" ${state.settings.multiPerDay ? 'checked' : ''}></label>
    <p class="mute">Currency: Indian rupee (₹)</p><button data-act="start">Change mission start date</button></div>
  <h2>Backup</h2><div class="card pad"><p class="mute">Your data is only on this device. Back it up often.</p>
    <div class="two"><button class="primary" data-act="export">Export backup</button><button data-act="import">Import backup</button></div>
    <p><button data-act="csv">Export history as CSV</button></p><input type="file" id="file" accept=".json,application/json" hidden></div>
  <h2>Rules</h2><div class="card pad"><p>Collect numbers 1–365 once each, in any order, ${state.settings.multiPerDay ? 'as many per day as you like' : 'one per day'}. The target is ${inr(R.TARGET)}.</p>
    <p>Each calendar month allows one Zero Savings Day and two custom amounts.</p>
    <p>A Zero Savings Day needs a double pay (two amounts, ₹1–365 each) within ${R.RECOVERY_DAYS} days after it. Custom and double pay money does not collect numbers.</p></div>
  <button class="danger" data-act="reset" class="wide">Reset mission</button>`;
}

function welcome() {
  return `<div class="card pad"><h2>Your 365-day savings mission</h2><p>Pick a number from 1 to 365, save that many rupees, and collect them all.</p>
    <div class="big">${inr(R.TARGET)}</div><div class="mute">Your target over 365 days</div>
    <form id="startform"><label>Start date<input type="date" name="date" value="${today()}" required></label><button class="primary wide">Start Mission</button></form></div>`;
}

function render() {
  $('#nav').hidden = !state;
  document.documentElement.dataset.theme = state?.settings.theme || 'light';
  $('meta[name=theme-color]').content = state?.settings.theme === 'dark' ? '#0f1016' : '#f4f5f8';
  view.innerHTML = !state ? welcome() : { home, grid, perf, history, settings }[tab]();
  document.querySelectorAll('#nav button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === (tab === 'history' ? 'perf' : tab) ? 'page' : 'false'));
}

// ---------- backup ----------
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const actions = {
  grid: () => { tab = 'grid'; render(); },
  history: () => { tab = 'history'; render(); scrollTo(0, 0); },
  zero: () => entryDialog('zero'),
  custom: () => entryDialog('custom'),
  recovery: el => entryDialog('recovery', null, { zeroId: el.dataset.zero }),
  export: () => download(`save365-backup-${today()}.json`, JSON.stringify({ app: 'SAVE365', version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2), 'application/json'),
  csv: () => download(`save365-history-${today()}.csv`, ['date,type,amount,first,second', ...[...state.entries].sort((a, b) => a.date.localeCompare(b.date))
    .map(e => [e.date, names[e.type], R.money(e), e.first ?? '', e.second ?? ''].join(','))].join('\n'), 'text/csv'),
  import: () => $('#file').click(),
  start: () => {
    const first = state.entries.map(e => e.date).sort()[0] || today();
    ask('Change start date', `<p>The end date moves with it.</p><label>Start date<input type="date" name="date" value="${state.mission.start}" max="${first}" required></label>`, 'Change',
      f => apply(s => {
        if (s.entries.some(e => e.date < f.get('date'))) throw new Error('Some entries are earlier than that date.');
        s.mission.start = f.get('date');
      }, 'Start date changed.'));
  },
  reset: () => ask('Reset mission?', '<p>This deletes all your progress. Export a backup first.</p><label>Type RESET to confirm<input name="word" autocomplete="off"></label>', 'Delete everything', async f => {
    if (f.get('word') !== 'RESET') throw new Error('Type RESET in capitals.');
    state = await transact(() => null); tab = 'home'; render();
  }),
};

async function importFile(file) {
  try {
    const { state: next, exportedAt } = R.parseBackup(await file.text(), today());
    ask('Replace current data?', `<p>Backup from ${exportedAt || 'an unknown date'} with ${next.entries.length} entries. It replaces your ${state.entries.length} current entries.</p>`, 'Replace', async () => {
      const before = state;
      next.entries.forEach(e => e.created = e.created || new Date().toISOString());
      state = await transact(() => next); render(); toast('Backup restored.', before);
    });
  } catch (e) { toast(e.message); }
}

// ---------- events ----------
document.addEventListener('click', ev => {
  const el = ev.target.closest('button');
  if (!el || el.closest('dialog')) return;
  const d = el.dataset;
  if (d.tab) { tab = d.tab; render(); scrollTo(0, 0); }
  else if (d.act) actions[d.act](el);
  else if (d.filter) { filter = d.filter; render(); }
  else if (d.mode) { mode = d.mode; render(); }
  else if (d.step) { if (mode === 'week') weekOff = Math.min(0, weekOff + +d.step); else monthOff = Math.min(0, monthOff + +d.step); render(); }
  else if (d.n) {
    const e = R.collected(state).get(+d.n);
    if (e) toast(`Number ${d.n} was collected on ${nice(e.date)}.`);
    else entryDialog('number', null, { amount: +d.n });
  }
  else if (d.edit) { const e = state.entries.find(x => x.id === d.edit); entryDialog(e.type, e); }
  else if (d.del) deleteEntry(state.entries.find(x => x.id === d.del));
});
view.addEventListener('input', ev => {
  if (ev.target.id === 'search') { query = ev.target.value.replace(/\D/g, ''); $('#tiles').innerHTML = tiles(); }
});
view.addEventListener('change', ev => {
  const { id, value } = ev.target;
  if (id === 'type') { typeFilter = value; render(); }
  if (id === 'month') { monthFilter = value; render(); }
  if (id === 'theme') apply(s => s.settings.theme = value, 'Theme changed.');
  if (id === 'multi') { const on = ev.target.checked; apply(s => s.settings.multiPerDay = on, on ? 'You can now collect more than one number a day.' : 'Limit set to one number a day.'); }
  if (id === 'weekstart') apply(s => s.settings.weekStart = +value, 'Week start changed.');
  if (id === 'file' && ev.target.files[0]) { importFile(ev.target.files[0]); ev.target.value = ''; }
});
view.addEventListener('submit', async ev => {
  ev.preventDefault();
  const start = new FormData(ev.target).get('date');
  state = await transact(cur => cur || { mission: { start }, entries: [], seen: [], settings: { theme: 'light', weekStart: 1 } });
  navigator.storage?.persist?.();
  render();
});
// refresh the date and data when the app comes back to the foreground
document.addEventListener('visibilitychange', async () => { if (!document.hidden && !dlg.open) { state = await load(); render(); } });

load().then(s => { state = s; render(); }, () => view.textContent = 'Storage is not available. Open the app outside private browsing.');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
