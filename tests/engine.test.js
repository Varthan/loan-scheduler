// Run with: node --test tests/
const test = require('node:test'), assert = require('node:assert');
const E = require('../js/engine.js');
const loan = (o = {}) => ({
  settings: Object.assign({ emi: 26035, emiDay: 10, postDay: 'emi', method: 'monthly', rounding: 'none', onRateChange: 'tenure' }, o.settings),
  rates: o.rates || [{ from: '2025-01-10', rate: 8.5 }],
  ledger: o.ledger || [{ date: '2025-01-10', type: 'DISB', amount: 3000000 }],
  plan: o.plan || {}
});
const T = E.toDay('2025-01-10');

test('monthly method matches the textbook EMI formula', () => {
  const emi = E.emiFor(3000000, 8.5, 240);
  assert.ok(Math.abs(emi - 26034.70) < 0.01);
  const s = E.simulate(loan({ settings: { emi } }), { today: T });
  assert.equal(s.status, 'open');
  assert.ok(Math.abs(s.future.count.EMI - 240) <= 1);
  assert.ok(Math.abs(s.future.INT - (emi * 240 - 3000000)) < 5);
});

test('money always reconciles and the loan closes at exactly zero', () => {
  for (const method of ['monthly', 'daily365', 'daily360']) for (const postDay of ['emi', 31]) {
    const s = E.simulate(loan({ settings: { method, postDay, rounding: 'nearest' }, plan: { once: [{ date: '2026-03-15', amount: 200000 }], recurring: [{ amount: 5000, every: 3, from: '2025-06-30' }] } }), { today: T });
    assert.equal(s.rows.at(-1).balance, 0);
    assert.ok(Math.abs(s.future.paid - 3000000 - s.future.INT) < 0.01, method);
  }
});

test('mid-month rate change splits the month by day', () => {
  const l = loan({ settings: { method: 'daily365', postDay: 31, emiDay: 1 }, rates: [{ from: '2025-06-01', rate: 9 }, { from: '2025-06-16', rate: 8 }], ledger: [{ date: '2025-06-01', type: 'DISB', amount: 1000000 }] });
  const june = E.simulate(l, { today: E.toDay('2025-06-01') }).rows.find(r => r.type === 'INT');
  assert.ok(Math.abs(june.amount - (1000000 * 9 / 36500 * 15 + 1000000 * 8 / 36500 * 15)) < 0.01);
});

test('extras on the same date are all applied', () => {
  const l = loan({ plan: { once: [1, 2, 3].map(() => ({ date: '2025-04-20', amount: 10000 })) } });
  assert.equal(E.simulate(l, { today: T }).rows.filter(r => r.type === 'EXTRA').length, 3);
});

test('EMI day 31 is paid on the last day of short months', () => {
  const s = E.simulate(loan({ settings: { emiDay: 31 }, ledger: [{ date: '2025-01-05', type: 'DISB', amount: 500000 }] }), { today: E.toDay('2025-01-05') });
  assert.equal(E.toISO(s.rows.find(r => r.type === 'EMI').day), '2025-02-28');
});

test('an EMI below the interest is reported, not looped forever', () => {
  assert.equal(E.simulate(loan({ settings: { emi: 10000 } }), { today: T }).status, 'never');
});

test('keep-tenure policy raises the EMI and holds the end date', () => {
  const rates = [{ from: '2025-01-10', rate: 8.5 }, { from: '2026-01-10', rate: 9.5 }], emi = 26034.7;
  const flat = E.simulate(loan({ settings: { emi } }), { today: T });
  const keepEmi = E.simulate(loan({ rates, settings: { emi } }), { today: T });
  const keepEnd = E.simulate(loan({ rates, settings: { emi, onRateChange: 'emi' } }), { today: T });
  assert.ok(E.monthsBetween(flat.payoff, keepEmi.payoff) > 24);
  assert.ok(Math.abs(E.monthsBetween(flat.payoff, keepEnd.payoff)) <= 1);
});

test('recorded interest is used as is; missing months are estimated', () => {
  const l = loan({ settings: { method: 'daily365', postDay: 31, rounding: 'nearest' }, ledger: [
    { date: '2025-01-01', type: 'DISB', amount: 100000 }, { date: '2025-01-31', type: 'INT', amount: 700 }] });
  const s = E.simulate(l, { today: E.toDay('2025-02-28') });
  const ints = s.rows.filter(r => r.type === 'INT' && !r.future);
  assert.deepEqual(ints.map(r => [r.amount, r.auto]), [[700, false], [Math.round(100700 * 8.5 / 36500 * 28), true]]);
  assert.equal(s.checks.length, 1);
});

test('dues list unpaid EMIs up to today', () => {
  const l = loan({ ledger: [{ date: '2025-01-10', type: 'DISB', amount: 3000000 }, { date: '2025-02-10', type: 'EMI', amount: 26035 }] });
  const today = E.toDay('2025-04-15');
  assert.deepEqual(E.dues(l, E.simulate(l, { today }), today).map(d => d.date), ['2025-03-10', '2025-04-10']);
});

test('pivot totals equal ledger totals', () => {
  const s = E.simulate(loan(), { today: T });
  for (const by of ['fy', 'year', 'quarter', 'month', 'rate']) {
    const sum = E.pivot(s.rows, by, { fyStart: 4 }).reduce((a, g) => a + g.interest, 0);
    assert.ok(Math.abs(sum - s.future.INT) < 0.01);
  }
});

test('goal seek finds the smallest monthly extra', () => {
  const target = E.toDay('2035-01-10'), x = E.extraForDate(loan(), T, target);
  assert.ok(E.simulate(loan(), { today: T, extraMonthly: x }).payoff <= target);
  assert.ok(E.simulate(loan(), { today: T, extraMonthly: x - 1 }).payoff > target);
});

test('daily closing balance: a payment stops interest the day it is made, posted interest starts the next day', () => {
  const l = loan({ settings: { method: 'daily365', postDay: 31, rounding: 'nearest' }, rates: [{ from: '2025-01-01', rate: 7.3 }], ledger: [
    { date: '2025-01-01', type: 'DISB', amount: 1000000 }, { date: '2025-01-11', type: 'EXTRA', amount: 500000 },
    { date: '2025-01-31', type: 'INT', amount: 4100 }, { date: '2025-02-28', type: 'INT', amount: 2823 }] });
  const c = E.simulate(l, { today: E.toDay('2025-03-01') }).checks;
  assert.ok(Math.abs(c[0].expected - (10 * 200 + 21 * 100)) < 0.01);
  assert.ok(Math.abs(c[1].expected - 28 * 504100 * 7.3 / 36500) < 0.01);
});
