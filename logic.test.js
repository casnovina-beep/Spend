'use strict';
// Run: node logic.test.js
const L = require('./logic.js');
const assert = require('assert');
const ymd = (d) => L.fmtYMD(d);
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('period: mid-month, payday 25', () => {
  const p = L.periodFor(new Date(2026, 11, 21), 25);
  assert.strictEqual(ymd(p.start), '2026-11-25');
  assert.strictEqual(ymd(p.next), '2026-12-25');
});
t('period: after payday rolls into next year', () => {
  const p = L.periodFor(new Date(2026, 11, 26), 25);
  assert.strictEqual(ymd(p.start), '2026-12-25');
  assert.strictEqual(ymd(p.next), '2027-01-25');
});
t('period: payday 31 clamps to short month', () => {
  const p = L.periodFor(new Date(2027, 2, 1), 31);
  assert.strictEqual(ymd(p.start), '2027-02-28');
  assert.strictEqual(ymd(p.next), '2027-03-31');
});
t('period: today is payday starts new period', () => {
  const p = L.periodFor(new Date(2026, 11, 25), 25);
  assert.strictEqual(ymd(p.start), '2026-12-25');
});

t('safe-to-spend: hand-computed example', () => {
  // now 2026-12-21, payday 25 -> daysLeft = 4 (21,22,23,24). budget 20000, fixed 8000.
  // spent before today = 3000 (on 12-01), spent today = 100.
  // dailyBase = (20000-8000-3000)/4 = 2250 ; leftToday = 2150 ; remaining = 8900
  const txs = [
    { date: '2026-12-01', amount: 3000, category: 'อาหาร' },
    { date: '2026-12-21', amount: 100, category: 'อาหาร' },
    { date: '2026-11-20', amount: 999, category: 'อาหาร' }, // previous period, must be ignored
  ];
  const r = L.safeToSpend({ txs, now: new Date(2026, 11, 21, 15, 0), budget: 20000, fixedBills: 8000, payday: 25 });
  assert.strictEqual(r.daysLeft, 4);
  assert.strictEqual(r.spent, 3100);
  assert.strictEqual(r.dailyBase, 2250);
  assert.strictEqual(r.leftToday, 2150);
  assert.strictEqual(r.remaining, 8900);
});
t('safe-to-spend: overspent goes negative', () => {
  const r = L.safeToSpend({ txs: [{ date: '2026-12-21', amount: 5000, category: 'x' }],
    now: new Date(2026, 11, 21), budget: 4000, fixedBills: 0, payday: 25 });
  assert.ok(r.leftToday < 0);
});

t('parseYMD rejects impossible dates', () => {
  assert.strictEqual(L.parseYMD('2026-02-31'), null);
  assert.strictEqual(L.parseYMD('abc'), null);
});

const cats = ['อาหาร', 'อื่นๆ'];
const now = new Date(2026, 11, 21);
t('cleanExtraction: Buddhist year is converted', () => {
  const r = L.cleanExtraction({ amount: '120.5', merchant: ' ร้านA ', date: '2569-12-20', category: 'อาหาร' }, cats, now);
  assert.deepStrictEqual(r, { amount: 120.5, merchant: 'ร้านA', date: '2026-12-20', category: 'อาหาร' });
});
t('cleanExtraction: bad amount / future date / unknown category are dropped', () => {
  const r = L.cleanExtraction({ amount: -5, date: '2030-01-01', category: 'zzz' }, cats, now);
  assert.deepStrictEqual(r, { amount: null, merchant: '', date: null, category: 'อื่นๆ' });
});
t('byCategory sorts descending', () => {
  const r = L.byCategory([{ category: 'a', amount: 1 }, { category: 'b', amount: 5 }, { category: 'a', amount: 2 }]);
  assert.deepStrictEqual(r, [{ category: 'b', total: 5 }, { category: 'a', total: 3 }]);
});

console.log('\n' + n + ' tests passed');
