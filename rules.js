// Savings rules and calculations. No DOM, no storage: everything is derived from state.entries.
(function (root) {
  'use strict';
  const TARGET = 66795, COUNT = 365, RECOVERY_DAYS = 15;

  const toUTC = d => { const [y, m, day] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)); };
  const fmt = x => x.toISOString().slice(0, 10);
  const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(toUTC(d)) && fmt(toUTC(d)) === d;
  const addDays = (d, n) => { const x = toUTC(d); x.setUTCDate(x.getUTCDate() + n); return fmt(x); };
  const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
  const monthOf = d => d.slice(0, 7);
  const addMonths = (m, n) => { const x = toUTC(m + '-01'); x.setUTCMonth(x.getUTCMonth() + n); return fmt(x).slice(0, 7); };
  const monthEnd = m => addDays(addMonths(m, 1) + '-01', -1);
  const weekStart = (d, first = 1) => addDays(d, -((toUTC(d).getUTCDay() - first + 7) % 7));

  const money = e => e.type === 'zero' ? 0 : e.type === 'recovery' ? e.first + e.second : e.amount;
  const sum = list => list.reduce((t, e) => t + money(e), 0);
  const inRange = (entries, a, b) => entries.filter(e => e.date >= a && e.date <= b);
  const whole = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
  const collected = s => new Map(s.entries.filter(e => e.type === 'number').map(e => [e.amount, e]));
  const recoveryFor = (s, zeroId) => s.entries.find(e => e.type === 'recovery' && e.zeroId === zeroId);

  // Returns an error message, or '' if the entry is allowed. An entry with the same id is ignored (editing).
  function validate(s, e, today) {
    const others = s.entries.filter(x => x.id !== e.id);
    if (!['number', 'zero', 'custom', 'recovery'].includes(e.type)) return 'Unknown entry type.';
    if (!isDate(e.date)) return 'Choose a valid date.';
    if (e.date > today) return 'The date cannot be in the future.';
    if (e.date < s.mission.start) return 'The date is before the mission start.';
    const sameDay = others.filter(x => x.date === e.date);
    if (e.type !== 'zero' && sameDay.some(x => x.type === 'zero')) return 'That date is a Zero Savings Day, so no money can be recorded on it.';
    const sameMonth = others.filter(x => x.type === e.type && monthOf(x.date) === monthOf(e.date));
    if (e.type === 'number') {
      if (!whole(e.amount, COUNT)) return 'Choose a number from 1 to 365.';
      if (others.some(x => x.type === 'number' && x.amount === e.amount)) return `Number ${e.amount} is already collected.`;
      // Entries already on a date stay editable after the setting is switched off.
      const moved = s.entries.find(x => x.id === e.id)?.date !== e.date;
      if (!s.settings.multiPerDay && moved && sameDay.some(x => x.type === 'number'))
        return 'You already collected a number on that date. To collect more, switch on "More than one number a day" in Settings.';
    }
    if (e.type === 'custom') {
      if (!whole(e.amount, 1e8)) return 'Enter a whole rupee amount above 0.';
      if (sameMonth.length >= 2) return 'Both custom entries for that month are used.';
    }
    if (e.type === 'zero') {
      if (sameMonth.length >= 1) return 'The Zero Savings Day for that month is already used.';
      if (sameDay.some(x => money(x) > 0)) return 'Money is already recorded on that date.';
      const r = recoveryFor({ entries: others }, e.id);
      if (r && (r.date <= e.date || r.date > addDays(e.date, RECOVERY_DAYS))) return 'The linked double pay day would fall outside the 15 days.';
    }
    if (e.type === 'recovery') {
      if (!whole(e.first, COUNT) || !whole(e.second, COUNT)) return 'Each amount must be from ₹1 to ₹365.';
      if (e.zeroId === null) return ''; // kept as extra money after its zero day was removed
      const z = others.find(x => x.id === e.zeroId && x.type === 'zero');
      if (!z) return 'There is no Zero Savings Day that needs this payment.';
      if (recoveryFor({ entries: others }, z.id)) return 'That Zero Savings Day is already recovered.';
      if (e.date <= z.date || e.date > addDays(z.date, RECOVERY_DAYS)) return `Double pay must be between ${addDays(z.date, 1)} and ${addDays(z.date, RECOVERY_DAYS)}.`;
    }
    return '';
  }

  // Every zero day with its double-pay status: done, pending or missed.
  function recoveries(s, today) {
    return s.entries.filter(e => e.type === 'zero').sort((a, b) => a.date.localeCompare(b.date)).map(zero => {
      const due = addDays(zero.date, RECOVERY_DAYS), payment = recoveryFor(s, zero.id);
      return { zero, due, payment, status: payment ? 'done' : today > due ? 'missed' : 'pending', daysLeft: daysBetween(today, due) };
    });
  }

  function totals(s) {
    const by = t => s.entries.filter(e => e.type === t);
    const count = by('number').length;
    const normal = sum(by('number')), custom = sum(by('custom')), recovery = sum(by('recovery'));
    return { count, available: COUNT - count, normal, custom, recovery, overall: normal + custom + recovery,
      remaining: TARGET - normal, numberPct: count / COUNT * 100, moneyPct: normal / TARGET * 100 };
  }

  function dayTotals(entries) {
    const m = new Map();
    entries.forEach(e => m.set(e.date, (m.get(e.date) || 0) + money(e)));
    return m;
  }

  // Report for [from, to]. The daily average counts only days inside the mission and not in the future.
  function period(s, from, to, today) {
    const list = inRange(s.entries, from, to);
    const a = from > s.mission.start ? from : s.mission.start, b = to < today ? to : today;
    const days = b >= a ? daysBetween(a, b) + 1 : 0;
    const by = t => list.filter(e => e.type === t);
    const daily = [...dayTotals(list)].filter(([, v]) => v > 0);
    const best = daily.sort((x, y) => y[1] - x[1])[0] || null;
    return { total: sum(list), normal: sum(by('number')), numbers: by('number').length, custom: sum(by('custom')),
      customCount: by('custom').length, recovery: sum(by('recovery')), zeroDays: by('zero').length,
      activeDays: daily.length, days, average: days ? sum(list) / days : 0, best };
  }

  function streak(s, today) {
    const d = dayTotals(s.entries);
    let day = d.get(today) > 0 ? today : addDays(today, -1), n = 0;
    while (d.get(day) > 0) { n++; day = addDays(day, -1); }
    return n;
  }

  function achievements(s) {
    const t = totals(s);
    const numbers = [[1, 'First Collection'], [10, '10 Numbers'], [25, '25 Numbers'], [50, '50 Numbers'], [100, '100 Numbers'],
      [183, 'Halfway Hero'], [200, '200 Numbers'], [300, '300 Numbers'], [365, 'Mission Complete']]
      .map(([n, name]) => ({ id: 'n' + n, name, goal: n, have: t.count }));
    const cash = [500, 1000, 5000, 10000, 25000]
      .map(n => ({ id: 'm' + n, name: `₹${n.toLocaleString('en-IN')} saved`, goal: n, have: t.overall }));
    cash.push({ id: 'std', name: 'Full ₹66,795 collection', goal: TARGET, have: t.normal });
    return [...numbers, ...cash].map(a => ({ ...a, done: a.have >= a.goal }));
  }

  // Validates a backup by replaying every entry through the same rules. Throws on any problem.
  function parseBackup(text, today) {
    let b;
    try { b = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
    if (!b || b.app !== 'SAVE365' || b.version !== 1 || !b.data) throw new Error('This is not a SAVE 365 backup.');
    const { mission, entries, settings } = b.data;
    if (!mission || !isDate(mission.start) || !Array.isArray(entries)) throw new Error('The backup is incomplete.');
    const state = { mission: { start: mission.start }, entries: [], seen: [],
      settings: { theme: settings?.theme === 'dark' ? 'dark' : 'light', weekStart: [0, 1, 2, 3, 4, 5, 6].includes(settings?.weekStart) ? settings.weekStart : 1, multiPerDay: true } };
    const order = { zero: 0, number: 1, custom: 1, recovery: 2 }, ids = new Set();
    [...entries].sort((x, y) => order[x?.type] - order[y?.type]).forEach(x => {
      if (!x || typeof x.id !== 'string' || !/^[\w-]{1,64}$/.test(x.id) || ids.has(x.id)) throw new Error('The backup has a damaged entry.');
      ids.add(x.id);
      const e = { id: x.id, type: x.type, date: x.date };
      if (x.type === 'number' || x.type === 'custom') e.amount = x.amount;
      if (x.type === 'recovery') Object.assign(e, { first: x.first, second: x.second, zeroId: x.zeroId ?? null });
      const err = validate(state, e, today);
      if (err) throw new Error(`Backup rejected (${String(x.date).slice(0, 10)}): ${err}`);
      state.entries.push(e);
    });
    state.settings.multiPerDay = settings?.multiPerDay === true;
    state.seen = achievements(state).filter(a => a.done).map(a => a.id);
    return { state, exportedAt: String(b.exportedAt || '').slice(0, 10) };
  }

  const api = { TARGET, COUNT, RECOVERY_DAYS, addDays, daysBetween, monthOf, addMonths, monthEnd, weekStart, isDate, money,
    collected, validate, recoveries, totals, period, streak, achievements, parseBackup };
  if (typeof module !== 'undefined') module.exports = api; else root.Rules = api;
})(this);
