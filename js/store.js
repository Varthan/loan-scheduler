/* Saving and loading. Everything lives in this browser's localStorage; backups are plain JSON files. */
(function () {
  'use strict';
  const KEY = 'loan-scheduler', E = Engine;
  let ok = true;
  const uid = () => 'x' + Math.random().toString(36).slice(2, 10);
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
  const pick = (v, list, d) => list.includes(v) ? v : d;
  const date = v => E.validDate(v) ? v : '';
  const text = (v, n) => String(v == null ? '' : v).slice(0, n || 120);
  const day = (v, d) => Math.min(31, Math.max(1, Math.round(num(v, d))));

  // Every loan passes through here, including imported files, so the app only ever sees known fields.
  function cleanLoan(l) {
    l = l || {}; const s = l.settings || {}, p = l.plan || {};
    return {
      id: uid(), name: text(l.name, 60) || 'My loan', sample: l.sample === true,
      settings: {
        currency: pick(s.currency, ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'], 'INR'),
        emi: Math.max(1, num(s.emi, 1)), emiDay: day(s.emiDay, 1), postDay: s.postDay === 'emi' ? 'emi' : day(s.postDay, 31),
        method: pick(s.method, ['daily365', 'daily360', 'monthly'], 'daily365'), rounding: pick(s.rounding, ['nearest', 'down', 'up', 'none'], 'nearest'),
        onRateChange: pick(s.onRateChange, ['tenure', 'emi'], 'tenure'), firstEmi: date(s.firstEmi), fyStart: Math.min(12, day(s.fyStart, 4))
      },
      rates: (Array.isArray(l.rates) ? l.rates : []).filter(r => r && date(r.from) && num(r.rate, -1) >= 0).map(r => ({ id: uid(), from: r.from, rate: num(r.rate, 0), emi: num(r.emi, 0) > 0 ? num(r.emi) : null })),
      ledger: (Array.isArray(l.ledger) ? l.ledger : []).filter(t => t && date(t.date) && Object.hasOwn(E.TYPES, t.type) && num(t.amount, 0) > 0).map(t => ({ id: uid(), date: t.date, type: t.type, amount: num(t.amount), note: text(t.note), ...(t.opening === true ? { opening: true } : {}) })),
      plan: {
        once: (Array.isArray(p.once) ? p.once : []).filter(x => x && date(x.date) && num(x.amount, 0) > 0).map(x => ({ id: uid(), date: x.date, amount: num(x.amount), note: text(x.note) })),
        recurring: (Array.isArray(p.recurring) ? p.recurring : []).filter(x => x && date(x.from) && num(x.amount, 0) > 0).map(x => ({ id: uid(), from: x.from, until: date(x.until), doneTo: date(x.doneTo), every: pick(+x.every, [1, 3, 6, 12], 1), amount: num(x.amount), note: text(x.note) })),
        stepUp: p.stepUp && num(p.stepUp.pct, 0) > 0 ? { pct: num(p.stepUp.pct), month: Math.min(12, day(p.stepUp.month, 4)) } : null
      }
    };
  }
  function parseBackup(json) {
    const d = JSON.parse(json);
    const list = d && Array.isArray(d.loans) ? d.loans : d && d.ledger ? [d] : null;
    if (!list || !list.length) throw new Error('This file has no loans in it. Choose a backup downloaded from Settings.');
    return list.map(cleanLoan);
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (d && Array.isArray(d.loans)) {
        const at = d.loans.findIndex(l => l.id === d.activeId), loans = d.loans.map(cleanLoan);
        return { theme: d.theme, loans, activeId: loans.length ? loans[Math.max(0, at)].id : null };
      }
    } catch (e) { ok = false; }
    return { theme: undefined, loans: [], activeId: null };
  }
  function save(state) { try { localStorage.setItem(KEY, JSON.stringify({ version: 1, theme: state.theme, activeId: state.activeId, loans: state.loans })); ok = true; } catch (e) { ok = false; } return ok; }
  //const backup = loans => JSON.stringify({ app: 'loan-scheduler', version: 1, loans }, null, 1);
  const numbered = (list, key, prefix) => list.slice()
    .sort((a, b) => a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0)
    .map((x, i) => Object.assign({}, x, { id: prefix + (i + 1) }));
  const backup = loans => JSON.stringify({ app: 'loan-scheduler', version: 1, loans: loans.map(l => Object.assign({}, l, {
    rates: numbered(l.rates, 'from', 'i'),
    ledger: numbered(l.ledger, 'date', 't'),
    plan: Object.assign({}, l.plan, { once: numbered(l.plan.once, 'date', 'p'), recurring: numbered(l.plan.recurring, 'from', 'r') })
  })) }, null, 1);

  /* CSV with columns date, type, amount, note */
  function splitCSV(textIn) {
    const out = [[]]; let cell = '', q = false;
    const t = textIn.replace(/^\ufeff/, '');
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out[out.length - 1].push(cell); cell = ''; }
      else if (c === '\n') { out[out.length - 1].push(cell); cell = ''; out.push([]); }
      else if (c !== '\r') cell += c;
    }
    out[out.length - 1].push(cell);
    return out.filter(r => r.some(c => c.trim()));
  }
  function csvDate(v) {
    v = v.trim(); if (E.validDate(v)) return v;
    const m = v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); // day first
    const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
    return E.validDate(iso) ? iso : '';
  }
  function parseCSV(textIn) {
    const rows = splitCSV(textIn), good = [], bad = [];
    const names = {}; for (const k in E.TYPES) { names[k.toLowerCase()] = k; names[E.TYPES[k].label.toLowerCase()] = k; }
    rows.forEach((r, i) => {
      if (i === 0 && /date/i.test(r[0])) return;
      const d = csvDate(r[0] || ''), type = names[(r[1] || '').trim().toLowerCase()], amount = parseFloat((r[2] || '').replace(/[^\d.]/g, ''));
      if (d && type && amount > 0) good.push({ id: uid(), date: d, type, amount, note: text(r[3]) }); else bad.push(i + 1);
    });
    return { good, bad };
  }
  const toCSV = rows => '\ufeff' + rows.map(r => r.map(c => { let v = String(c == null ? '' : c); if (typeof c === 'string' && /^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n');

  /* A made-up loan for visitors to explore. EMIs are filled in up to today. */
  function sample(today) {
    const y = E.parts(today).y - 4;
    const l = cleanLoan({
      name: 'Sample loan', sample: true,
      settings: { currency: 'INR', emi: 32000, emiDay: 5, postDay: 31, method: 'daily365', rounding: 'nearest', onRateChange: 'tenure', fyStart: 4 },
      rates: [[y + '-04-10', 7.1], [y + '-10-01', 8.2], [(y + 1) + '-03-15', 8.9], [(y + 3) + '-04-20', 8.4], [(y + 3) + '-08-12', 7.9]].map(r => ({ from: r[0], rate: r[1] })),
      ledger: [{ date: y + '-04-10', type: 'DISB', amount: 3500000, note: 'Loan received' }, { date: y + '-04-10', type: 'CHG', amount: 5900, note: 'Processing fee' },
        { date: (y + 1) + '-06-20', type: 'EXTRA', amount: 100000, note: 'Bonus' }, { date: (y + 2) + '-06-18', type: 'EXTRA', amount: 150000, note: 'Bonus' }, { date: (y + 3) + '-06-21', type: 'EXTRA', amount: 150000, note: 'Bonus' }],
      plan: { recurring: [{ amount: 100000, every: 12, from: E.toISO(E.nthOfMonth(E.parts(today).y + 1, 6, 20)), note: 'Yearly bonus' }] }
    });
    l.ledger = l.ledger.filter(t => E.toDay(t.date) <= today);
    for (const d of E.dues(l, E.simulate(l, { today }), today)) l.ledger.push({ id: uid(), date: d.date, type: d.type, amount: d.amount, note: '' });
    return l;
  }
  window.Store = { load, save, backup, parseBackup, parseCSV, toCSV, cleanLoan, sample, uid, healthy: () => ok };
})();
