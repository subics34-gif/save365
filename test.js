// Run with: node --test
const test = require('node:test'), assert = require('node:assert');
const R = require('./rules.js');
const TODAY = '2028-03-31';
const fresh = () => ({ mission: { start: '2028-01-15' }, entries: [], settings: { multiPerDay: true } });
let n = 0;
function add(s, e) {
  e = { id: 'e' + ++n, ...e };
  const err = R.validate(s, e, TODAY);
  if (!err) s.entries.push(e);
  return err;
}

test('numbers collect once, any order, and totals follow', () => {
  const s = fresh();
  for (const x of [50, 1, 10, 2, 5]) assert.equal(add(s, { type: 'number', amount: x, date: '2028-01-20' }), '');
  assert.match(add(s, { type: 'number', amount: 50, date: '2028-01-21' }), /already collected/);
  const t = R.totals(s);
  assert.deepEqual([t.count, t.available, t.normal, t.remaining], [5, 360, 68, 66727]);
  assert.ok(add(s, { type: 'number', amount: 366, date: '2028-01-21' }));
  assert.ok(add(s, { type: 'number', amount: 3, date: '2028-01-14' }));
  assert.ok(add(s, { type: 'number', amount: 3, date: '2028-04-01' }));
});

test('one zero day and two custom entries per calendar month', () => {
  const s = fresh();
  assert.equal(add(s, { type: 'zero', date: '2028-01-20' }), '');
  assert.match(add(s, { type: 'zero', date: '2028-01-25' }), /already used/);
  assert.equal(add(s, { type: 'zero', date: '2028-02-29' }), ''); // leap day, new month
  assert.equal(add(s, { type: 'custom', amount: 500, date: '2028-01-31' }), '');
  assert.equal(add(s, { type: 'custom', amount: 1000, date: '2028-01-31' }), '');
  assert.match(add(s, { type: 'custom', amount: 1, date: '2028-01-30' }), /used/);
  assert.equal(add(s, { type: 'custom', amount: 750, date: '2028-02-01' }), '');
  assert.equal(R.totals(s).count, 0);
  assert.match(add(s, { type: 'number', amount: 9, date: '2028-01-20' }), /Zero Savings Day/);
});

test('double pay is due within 15 days, even in the next month', () => {
  const s = fresh();
  assert.ok(add(s, { type: 'recovery', first: 100, second: 200, zeroId: 'none', date: '2028-02-01' }));
  add(s, { id: 'z', type: 'zero', date: '2028-01-31' });
  const pay = date => add(s, { type: 'recovery', first: 100, second: 200, zeroId: 'z', date });
  assert.equal(R.recoveries(s, '2028-02-15')[0].status, 'pending');
  assert.equal(R.recoveries(s, '2028-02-16')[0].status, 'missed');
  assert.ok(pay('2028-01-31'));
  assert.ok(pay('2028-02-16'));
  assert.ok(add(s, { type: 'recovery', first: 366, second: 1, zeroId: 'z', date: '2028-02-10' }));
  assert.equal(pay('2028-02-15'), '');
  assert.ok(pay('2028-02-10'));
  const t = R.totals(s);
  assert.deepEqual([t.recovery, t.overall, t.count, t.custom], [300, 300, 0, 0]);
  assert.equal(R.recoveries(s, TODAY)[0].status, 'done');
});

test('reports: cross-month week, averages and streak', () => {
  const s = fresh();
  add(s, { type: 'number', amount: 100, date: '2028-01-31' });
  add(s, { type: 'number', amount: 200, date: '2028-02-01' });
  const from = R.weekStart('2028-02-01');
  assert.equal(from, '2028-01-31');
  const p = R.period(s, from, R.addDays(from, 6), TODAY);
  assert.deepEqual([p.total, p.numbers, p.activeDays, p.days], [300, 2, 2, 7]);
  assert.equal(R.period(s, '2028-01-01', '2028-01-31', TODAY).days, 17);
  assert.equal(R.streak(s, '2028-02-02'), 2);
});

test('complete only with all 365 numbers', () => {
  const s = fresh();
  for (let i = 1; i <= 364; i++) add(s, { type: 'number', amount: i, date: '2028-02-01' });
  assert.equal(R.achievements(s).find(a => a.id === 'n365').done, false);
  add(s, { type: 'number', amount: 365, date: '2028-02-02' });
  assert.equal(R.achievements(s).find(a => a.id === 'n365').done, true);
  assert.equal(R.totals(s).normal, 66795);
});

test('backup round trip and rejection', () => {
  const s = fresh();
  add(s, { id: 'zz', type: 'zero', date: '2028-02-03' });
  add(s, { type: 'recovery', first: 1, second: 2, zeroId: 'zz', date: '2028-02-04' });
  const file = data => JSON.stringify({ app: 'SAVE365', version: 1, data });
  assert.equal(R.parseBackup(file(s), TODAY).state.entries.length, 2);
  s.entries.push({ id: 'dup', type: 'zero', date: '2028-02-09' });
  assert.throws(() => R.parseBackup(file(s), TODAY), /rejected/);
  assert.throws(() => R.parseBackup('nope', TODAY), /JSON/);
});

test('one number a day unless the setting allows more', () => {
  const s = fresh(); s.settings.multiPerDay = false;
  assert.equal(add(s, { id: 'a', type: 'number', amount: 5, date: '2028-02-01' }), '');
  assert.match(add(s, { type: 'number', amount: 6, date: '2028-02-01' }), /Settings/);
  assert.equal(add(s, { type: 'custom', amount: 50, date: '2028-02-01' }), '');
  assert.equal(add(s, { type: 'number', amount: 6, date: '2028-02-02' }), '');
  s.settings.multiPerDay = true;
  assert.equal(add(s, { id: 'c', type: 'number', amount: 7, date: '2028-02-01' }), '');
  s.settings.multiPerDay = false;
  assert.equal(R.validate(s, { id: 'c', type: 'number', amount: 8, date: '2028-02-01' }, TODAY), '');
  assert.match(R.validate(s, { id: 'c', type: 'number', amount: 7, date: '2028-02-02' }, TODAY), /already collected a number/);
  const back = R.parseBackup(JSON.stringify({ app: 'SAVE365', version: 1, data: s }), TODAY).state;
  assert.deepEqual([back.entries.length, back.settings.multiPerDay], [4, false]);
});
