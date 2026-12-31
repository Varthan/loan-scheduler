/* Loan engine: pure calculations, no DOM. Works in the browser (window.Engine) and in Node (tests).
   Dates are handled as whole-day numbers (days since 1970-01-01, UTC) so time zones never shift a payment. */
(function (root) {
  'use strict';

  const TYPES = {
    DISB:   { label: 'Loan disbursed',        sign:  1 },
    INT:    { label: 'Interest charged',      sign:  1 },
    CHG:    { label: 'Charge or fee',         sign:  1 },
    EMI:    { label: 'EMI',                   sign: -1 },
    EXTRA:  { label: 'Extra payment',         sign: -1 },
    PREEMI: { label: 'Interest-only payment', sign: -1 },
    CHGPAY: { label: 'Charge payment',        sign: -1 }
  };

  /* ---------- dates ---------- */
  const toDay = iso => Math.round(Date.parse(iso + 'T00:00:00Z') / 864e5);
  const toISO = day => new Date(day * 864e5).toISOString().slice(0, 10);
  const parts = day => { const d = new Date(day * 864e5); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
  const make = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 864e5);
  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const nthOfMonth = (y, m, n) => { const t = new Date(Date.UTC(y, m - 1, 1)); y = t.getUTCFullYear(); m = t.getUTCMonth() + 1; return make(y, m, Math.min(n, daysIn(y, m))); };
  const monthsBetween = (a, b) => { const p = parts(a), q = parts(b); return (q.y - p.y) * 12 + q.m - p.m; };
  const validDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') && !isNaN(toDay(iso)) && toISO(toDay(iso)) === iso;

  /* ---------- small maths ---------- */
  const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
  function roundInterest(x, how) {
    if (how === 'down') return Math.floor(x + 1e-9);
    if (how === 'up') return Math.ceil(x - 1e-9);
    if (how === 'none') return r2(x);
    return Math.round(x);
  }
  function emiFor(principal, annualRate, months) {
    const i = annualRate / 1200;
    if (!(months > 0)) return principal;
    return i === 0 ? principal / months : principal * i / (1 - Math.pow(1 + i, -months));
  }
  function monthsFor(principal, annualRate, emi) {
    const i = annualRate / 1200;
    if (i === 0) return principal / emi;
    if (emi <= principal * i) return Infinity;
    return -Math.log(1 - principal * i / emi) / Math.log(1 + i);
  }

  const sortRates = rates => rates.filter(r => validDate(r.from) && isFinite(r.rate))
    .map(r => ({ day: toDay(r.from), rate: +r.rate, emi: r.emi ? +r.emi : null })).sort((a, b) => a.day - b.day);
  function rateOn(sorted, day) {
    let r = sorted.length ? sorted[0].rate : 0;
    for (const x of sorted) { if (x.day <= day) r = x.rate; else break; }
    return r;
  }

  function firstEmiDay(loan, start) {
    if (validDate(loan.settings.firstEmi)) return toDay(loan.settings.firstEmi);
    const p = parts(start);
    return nthOfMonth(p.y, p.m + 1, +loan.settings.emiDay);
  }

  const occursOn = (r, day, p) => {
    if (!validDate(r.from) || !(r.amount > 0)) return false;
    const f = toDay(r.from), fp = parts(f);
    if (day < f || (validDate(r.until) && day > toDay(r.until))) return false;
    const gap = (p.y - fp.y) * 12 + p.m - fp.m;
    return gap % (+r.every || 1) === 0 && p.d === Math.min(fp.d, daysIn(p.y, p.m));
  };

  /* ---------- the simulation ----------
     Walks day by day from the first ledger entry to payoff. Up to and including `today` only the
     recorded ledger counts; after `today` the EMI and the planned extras are applied.

     Interest methods
       daily365 / daily360 : closing balance of every day x rate / 365 (or 360); a payment stops
                             interest from the day it is made. This is how most Indian banks work.
       monthly             : opening balance x rate / 12, interest posted before that day's payment.
                             Reproduces the textbook EMI formula.
     The rate is looked up for every single day, so a mid-month rate change splits that month. */
  function simulate(loan, o) {
    o = o || {};
    const s = loan.settings, plan = loan.plan || {};
    const today = o.today;
    const monthly = s.method === 'monthly';
    const basis = s.method === 'daily360' ? 36000 : 36500;
    const rounding = s.rounding || 'nearest';
    const rates = o.rates || sortRates(loan.rates);
    const what = !!o.ignoreRecorded;       // counterfactual run: recompute interest from scratch

    const ledger = loan.ledger
      .filter(t => validDate(t.date) && TYPES[t.type] && t.amount > 0)
      .filter(t => !(o.noExtras && t.type === 'EXTRA'))
      .filter(t => !(what && t.type === 'INT'))
      .map((t, i) => ({ t, i, day: toDay(t.date) }))
      .sort((a, b) => a.day - b.day || a.i - b.i);
    const empty = { status: 'empty', rows: [], checks: [], months: [], payoff: null, balanceToday: 0, accruedToday: 0,
      past: blank(), future: blank(), emi: +s.emi, rateToday: rateOn(rates, today), start: null };
    const firstDisb = ledger.find(x => x.t.type === 'DISB');
    if (!firstDisb) return empty;

    const opening = new Set(ledger.filter(x => x.t.opening).map(x => x.day));
    const start = ledger[0].day, lastLedger = ledger[ledger.length - 1].day;
    const emiDay = +s.emiDay || 1;
    const postDay = s.postDay === 'emi' || !s.postDay ? emiDay : +s.postDay;
    const firstEmi = firstEmiDay(loan, firstDisb.day);
    const limit = Math.max(start, today) + Math.round(365.25 * 60);

    const postOnOrAfter = day => { const p = parts(day); const a = nthOfMonth(p.y, p.m, postDay); return a >= day ? a : nthOfMonth(p.y, p.m + 1, postDay); };
    const prevPost = post => { const p = parts(post); return nthOfMonth(p.y, p.m - 1, postDay); };

    // Recorded interest entries are matched to a posting date (up to 5 days late is still that period).
    const recorded = {};
    for (const x of ledger) if (x.t.type === 'INT') { const k = postOnOrAfter(x.day - 5); recorded[k] = (recorded[k] || 0) + x.t.amount; }

    const rows = [], checks = [], months = [];
    let bal = 0, acc = 0, emi = o.emi || +s.emi, li = 0, emiNo = 0, payoff = null, status = 'never';
    let balanceToday = 0, accruedToday = 0, stepYear = null;
    let next = postOnOrAfter(start), prev = prevPost(next);
    let ri = -1, rate = rates.length ? rates[0].rate : 0;
    let p = parts(start), dim = daysIn(p.y, p.m);
    const shift = o.rateShift || 0;
    const once = {};
    if (!o.noExtras && !o.noFutureExtras) for (const x of plan.once || [])
      if (validDate(x.date) && x.amount > 0) { const k = toDay(x.date); (once[k] = once[k] || []).push(x); }
    if (o.lump && o.lump.amount > 0) { const k = Math.max(o.lump.day, today + 1); (once[k] = once[k] || []).push({ amount: o.lump.amount, note: 'What-if lump sum' }); }
    const recurring = o.noExtras || o.noFutureExtras ? [] : (plan.recurring || []);
    const stepUp = o.noStepUp ? null : plan.stepUp;

    const add = (d, type, amount, extra) => {
      bal = r2(bal + TYPES[type].sign * amount);
      const row = Object.assign({ day: d, type, amount: r2(amount), balance: bal, future: d > today, rate, emiNo: null, note: '', auto: false, id: null }, extra);
      if (type === 'EMI') row.emiNo = ++emiNo;
      rows.push(row);
      return row;
    };
    const accrue = () => {
      if (bal <= 0) return;
      acc += monthly ? bal * rate / 1200 / (next - prev) : bal * rate / basis;
    };
    const post = d => {
      const exp = acc; acc = 0;
      const rec = recorded[d];
      if (rec !== undefined) { checks.push({ day: d, expected: exp, actual: rec, rate }); return; }
      const amt = roundInterest(exp, rounding);
      if (amt > 0) add(d, 'INT', amt, { auto: true, exact: exp });
    };
    // Pay `amount`; if it clears the loan, post the interest due so far first and pay exactly what is owed.
    const pay = (d, type, amount, extra) => {
      const due = roundInterest(acc, rounding);
      if (amount >= bal + due) {
        if (due > 0) add(d, 'INT', due, { auto: true, exact: acc });
        acc = 0; amount = bal;
      }
      if (amount > 0) add(d, type, amount, extra);
    };

    for (let d = start; d <= limit; d++) {
      if (d > start) { p.d++; if (p.d > dim) { p.d = 1; p.m++; if (p.m > 12) { p.m = 1; p.y++; } dim = daysIn(p.y, p.m); } }
      if (d > next) { prev = next; next = postOnOrAfter(d); }

      // rate in force today
      const yesterday = rate;
      while (ri + 1 < rates.length && rates[ri + 1].day <= d) {
        ri++;
        if (d > today && ri > 0) {
          const old = rates[ri - 1].rate + shift, now = rates[ri].rate + shift;
          if (rates[ri].emi) emi = rates[ri].emi;
          else if ((o.policy || s.onRateChange) === 'emi' && old !== now && bal > 0) {
            const n = monthsFor(bal, Math.max(0, old), emi);
            if (isFinite(n)) emi = Math.ceil(emiFor(bal, Math.max(0, now), n));
          }
        }
      }
      rate = Math.max(0, (ri >= 0 ? rates[ri].rate : (rates[0] ? rates[0].rate : 0)) + (d > today ? shift : 0));

      const isPost = d === next && d > start;
      if (monthly && d > start) { const r = rate; rate = yesterday; accrue(); rate = r; if (isPost) post(d); }

      const late = [];                     // interest posted today earns no interest until tomorrow
      while (li < ledger.length && ledger[li].day === d) {
        const t = ledger[li++].t;
        if (!monthly && t.type === 'INT') { late.push(t); continue; }
        if (what && TYPES[t.type].sign < 0) { if (bal > 0) pay(d, t.type, t.amount, { note: t.note || '', id: t.id }); }
        else {
          const over = TYPES[t.type].sign < 0 && t.amount > bal && acc > 0;
          if (over) { const i = Math.min(roundInterest(acc, rounding), r2(t.amount - bal)); if (i > 0) { add(d, 'INT', i, { auto: true, exact: acc }); acc = 0; } }
          add(d, t.type, t.amount, { note: t.note || '', id: t.id });
        }
      }

      if (d > today && bal > 0) {
        if (p.d === Math.min(emiDay, dim) && d >= firstEmi) {
          if (stepUp && stepUp.pct > 0 && p.m === +stepUp.month && stepYear !== p.y) { emi = Math.ceil(emi * (1 + stepUp.pct / 100)); stepYear = p.y; }
          pay(d, 'EMI', emi);
          if (o.extraMonthly > 0 && bal > 0) pay(d, 'EXTRA', o.extraMonthly, { note: 'What-if monthly extra' });
        }
        for (const x of once[d] || []) if (bal > 0) pay(d, 'EXTRA', +x.amount, { note: x.note || 'Planned' });
        for (const x of recurring) if (bal > 0 && occursOn(x, d, p)) pay(d, 'EXTRA', +x.amount, { note: x.note || 'Planned, repeating' });
      }

      if (!monthly) { if (!opening.has(d)) accrue(); for (const t of late) add(d, 'INT', t.amount, { note: t.note || '', id: t.id }); if (isPost) post(d); }

      if (d === today) { balanceToday = bal; accruedToday = acc; }
      if (p.d === dim) months.push({ day: d, balance: bal, rate, future: d > today });
      if (bal <= 0.5 && d >= lastLedger) { payoff = d; status = d <= today ? 'closed' : 'open'; if (d < today) { balanceToday = bal; accruedToday = 0; } if (p.d !== dim) months.push({ day: d, balance: 0, rate, future: d > today }); break; }
    }

    const past = blank(), future = blank();
    for (const r of rows) { const b = r.future ? future : past; b[r.type] += r.amount; b.count[r.type]++; if (TYPES[r.type].sign < 0) b.paid += r.amount; }
    return { status, rows, checks, months, payoff, balanceToday, accruedToday, past, future, emi: +s.emi, start,
      rateToday: Math.max(0, rateOn(rates, today)), monthsLeft: payoff && status === 'open' ? monthsBetween(today, payoff) : status === 'closed' ? 0 : Infinity };
  }
  function blank() { const b = { paid: 0, count: {} }; for (const k in TYPES) { b[k] = 0; b.count[k] = 0; } return b; }

  /* How long a balance lasts at one constant rate and EMI, nothing else. */
  function runoff(loan, day, balance, rate, emi) {
    const sim = simulate({
      settings: Object.assign({}, loan.settings, { emi, firstEmi: '' }), rates: [{ from: toISO(day), rate }],
      ledger: [{ date: toISO(day), type: 'DISB', amount: balance }], plan: {}
    }, { today: day });
    return { months: sim.status === 'open' ? sim.future.count.EMI : Infinity, interest: sim.status === 'open' ? sim.future.INT : Infinity, payoff: sim.payoff };
  }

  /* Effect of every rate change on tenure and interest, measured on the balance that day. */
  function rateImpacts(loan, sim) {
    const rs = sortRates(loan.rates), out = [];
    for (let i = 1; i < rs.length; i++) {
      const c = rs[i].day; let bal = 0, emi = null, planned = null;
      for (const r of sim.rows) { if (r.day >= c) break; bal = r.balance; if (r.type === 'EMI') emi = r.amount; }
      if (bal <= 0 || rs[i].rate === rs[i - 1].rate) continue;
      planned = emi || +loan.settings.emi;
      const before = runoff(loan, c, bal, rs[i - 1].rate, planned), after = runoff(loan, c, bal, rs[i].rate, planned);
      out.push({ day: c, from: rs[i - 1].rate, to: rs[i].rate, balance: bal, emi: planned, before, after,
        emiToHold: isFinite(before.months) ? Math.ceil(emiFor(bal, rs[i].rate, monthsFor(bal, rs[i - 1].rate, planned))) : null });
    }
    return out;
  }

  /* What recorded history would look like had something been different. Both sides recompute
     interest, so the comparison is like for like. */
  function compare(loan, today) {
    const base = simulate(loan, { today, ignoreRecorded: true });
    const noExtras = simulate(loan, { today, ignoreRecorded: true, noExtras: true });
    const rs = sortRates(loan.rates);
    const fixed = rs.length > 1 ? simulate(loan, { today, ignoreRecorded: true, rates: [{ day: rs[0].day, rate: rs[0].rate, emi: null }] }) : null;
    const diff = other => other && base.payoff && other.payoff
      ? { months: monthsBetween(base.payoff, other.payoff), interest: (other.past.INT + other.future.INT) - (base.past.INT + base.future.INT), payoff: other.payoff, sim: other }
      : other ? { months: Infinity, interest: Infinity, payoff: null, sim: other } : null;
    return { noExtras: diff(noExtras), fixedRate: diff(fixed) };
  }

  function sensitivity(loan, today, shifts) {
    const base = simulate(loan, { today, policy: 'tenure' });
    return shifts.map(sh => {
      const s = sh === 0 ? base : simulate(loan, { today, rateShift: sh, policy: 'tenure' });
      let hold = null;
      if (base.payoff && sh !== 0) hold = solve(e => { const x = simulate(loan, { today, rateShift: sh, policy: 'tenure', emi: e }); return x.payoff && x.payoff <= base.payoff; }, 1, Math.max(base.balanceToday, +loan.settings.emi) * 1.1);
      return { shift: sh, rate: Math.max(0, base.rateToday + sh), payoff: s.payoff, monthsLeft: s.monthsLeft, interest: s.status === 'open' ? s.future.INT : Infinity, holdEmi: sh === 0 ? +loan.settings.emi : hold };
    });
  }
  // smallest whole number in [lo, hi] for which ok() is true (ok is monotonic)
  function solve(ok, lo, hi) {
    lo = Math.floor(lo); hi = Math.ceil(hi);
    if (!ok(hi)) return null;
    while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (ok(mid)) hi = mid; else lo = mid + 1; }
    return hi;
  }
  function extraForDate(loan, today, target) {
    const ok = x => { const s = simulate(loan, { today, extraMonthly: x }); return s.payoff && s.payoff <= target; };
    if (ok(0)) return 0;
    return solve(ok, 1, simulate(loan, { today }).balanceToday * 1.1);
  }

  /* EMIs and planned extras whose date has passed but that are not in the ledger yet. */
  function dues(loan, sim, today) {
    const out = [], s = loan.settings;
    if (!sim.start || sim.balanceToday <= 0.5) return out;
    const disb = loan.ledger.filter(t => t.type === 'DISB' && validDate(t.date)).map(t => toDay(t.date));
    const first = firstEmiDay(loan, Math.min(...disb));
    const paidMonths = new Set(loan.ledger.filter(t => t.type === 'EMI').map(t => t.date.slice(0, 7)));
    const last = loan.ledger.filter(t => t.type === 'EMI').map(t => toDay(t.date)).sort((a, b) => b - a)[0];
    let p = parts(last !== undefined ? last : first);
    for (let k = last !== undefined ? 1 : 0; k < 720; k++) {
      const d = nthOfMonth(p.y, p.m + k, +s.emiDay);
      if (d > today) break;
      if (d >= first && !paidMonths.has(toISO(d).slice(0, 7))) out.push({ kind: 'EMI', type: 'EMI', date: toISO(d), amount: emiOn(loan, d) });
    }
    for (const x of (loan.plan && loan.plan.once) || []) if (validDate(x.date) && toDay(x.date) <= today) out.push({ kind: 'once', type: 'EXTRA', date: x.date, amount: +x.amount, id: x.id, note: x.note });
    for (const x of (loan.plan && loan.plan.recurring) || []) {
      if (!validDate(x.from)) continue;
      const from = Math.max(toDay(x.from), validDate(x.doneTo) ? toDay(x.doneTo) + 1 : 0);
      for (let d = from; d <= today; d++) if (occursOn(x, d, parts(d))) out.push({ kind: 'recurring', type: 'EXTRA', date: toISO(d), amount: +x.amount, id: x.id, note: x.note });
    }
    return out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  }
  // EMI in force on a past date: the latest rate row that names an EMI, else the current EMI
  function emiOn(loan, day) { let e = +loan.settings.emi; for (const r of sortRates(loan.rates)) if (r.day <= day && r.emi) e = r.emi; return e; }

  /* ---------- pivot ---------- */
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fyOf(day, fyStart) { const p = parts(day); const y = p.m >= fyStart ? p.y : p.y - 1; return { y, label: fyStart === 1 ? String(y) : y + '-' + String((y + 1) % 100).padStart(2, '0') }; }
  const DIMS = {
    fy:      (r, c) => { const f = fyOf(r.day, c.fyStart); return [f.y, 'FY ' + f.label]; },
    year:    r => { const p = parts(r.day); return [p.y, String(p.y)]; },
    quarter: r => { const p = parts(r.day), q = Math.ceil(p.m / 3); return [p.y * 10 + q, MON[q * 3 - 3] + ' to ' + MON[q * 3 - 1] + ' ' + p.y]; },
    month:   r => { const p = parts(r.day); return [p.y * 100 + p.m, MON[p.m - 1] + ' ' + p.y]; },
    rate:    r => [r.rate, r.rate + '%'],
    status:  r => [r.future ? 1 : 0, r.future ? 'Projected' : 'Completed'],
    monthOfYear: (r, c) => { const p = parts(r.day); return [(p.m - c.fyStart + 12) % 12, MON[p.m - 1]]; }
  };
  const MEASURES = {
    paid:      r => TYPES[r.type].sign < 0 ? r.amount : 0,
    emi:       r => r.type === 'EMI' ? r.amount : 0,
    extra:     r => r.type === 'EXTRA' ? r.amount : 0,
    other:     r => r.type === 'PREEMI' || r.type === 'CHGPAY' ? r.amount : 0,
    interest:  r => r.type === 'INT' ? r.amount : 0,
    charges:   r => r.type === 'CHG' ? r.amount : 0,
    principal: r => TYPES[r.type].sign < 0 ? r.amount : (r.type === 'INT' || r.type === 'CHG') ? -r.amount : 0
  };
  function pivot(rows, by, ctx) {
    const map = new Map();
    for (const r of rows) {
      const [k, label] = DIMS[by](r, ctx);
      if (!map.has(k)) { const g = { key: k, label, closing: 0, future: true, past: true }; for (const m in MEASURES) g[m] = 0; map.set(k, g); }
      const g = map.get(k);
      for (const m in MEASURES) g[m] += MEASURES[m](r);
      g.closing = r.balance;
      if (r.future) g.past = false; else g.future = false;
    }
    return [...map.values()].sort((a, b) => a.key - b.key);
  }
  function cross(rows, by, across, measure, ctx) {
    const cols = new Map(), out = new Map();
    for (const r of rows) {
      const v = MEASURES[measure](r); if (!v) continue;
      const [rk, rl] = DIMS[by](r, ctx), [ck, cl] = DIMS[across](r, ctx);
      cols.set(ck, cl);
      if (!out.has(rk)) out.set(rk, { key: rk, label: rl, cells: {}, total: 0 });
      const g = out.get(rk); g.cells[ck] = (g.cells[ck] || 0) + v; g.total += v;
    }
    return { cols: [...cols].sort((a, b) => a[0] - b[0]).map(([key, label]) => ({ key, label })), rows: [...out.values()].sort((a, b) => a.key - b.key) };
  }

  const Engine = { TYPES, MON, toDay, toISO, parts, nthOfMonth, daysIn, monthsBetween, validDate, emiFor, monthsFor, sortRates, rateOn, simulate, runoff, rateImpacts,
    compare, sensitivity, extraForDate, dues, emiOn, firstEmiDay, pivot, cross, fyOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine; else root.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
