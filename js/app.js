(function () {
  'use strict';
  const E = Engine, C = Charts, S = Store, $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const now = () => { const d = new Date(); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); };

  let state = S.load(), today = now(), memo = {}, undo = null, toastTimer;
  const ui = { edit: null, draft: null, filter: 'all', view: 'month', rateEdit: null, what: null,
    pivot: { by: 'fy', across: 'measures', measure: 'paid', scope: 'all' } };
  const ICON = {
    overview: '<path d="M4 18a8 8 0 1 1 16 0M12 18l4-6"/>',
    payments: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>',
    upcoming: '<rect x="4" y="5.5" width="16" height="14" rx="3"/><path d="M4 10h16M8.5 3.5v3.5M15.5 3.5v3.5"/>',
    rates: '<path d="M4 7h4v5h5v5h7"/>',
    whatif: '<path d="M4 8h8M18 8h2M4 16h2M12 16h8"/><circle cx="15" cy="8" r="2.5"/><circle cx="9" cy="16" r="2.5"/>',
    reports: '<path d="M5 19v-6M12 19V5M19 19v-9"/>',
    settings: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-4 3.3-6 7-6s6.5 2 7 6"/>'
  };
  const icon = k => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
  const TABS = [['overview', 'Overview'], ['payments', 'Completed payments'], ['upcoming', 'Upcoming'], ['rates', 'Interest rates'], ['whatif', 'What if'], ['reports', 'Reports'], ['settings', 'Settings']];

  const loan = () => state.loans.find(l => l.id === state.activeId) || null;
  const once = (k, f) => k in memo ? memo[k] : (memo[k] = f());
  const sim = () => once('sim', () => E.simulate(loan(), { today }));
  const cmp = () => once('cmp', () => E.compare(loan(), today));
  const dues = () => once('dues', () => E.dues(loan(), sim(), today));

  /* ---------- formatting ---------- */
  const cur = () => loan() ? loan().settings.currency : 'INR';
  const loc = () => cur() === 'INR' ? 'en-IN' : 'en';
  const money = (v, dp) => isFinite(v) ? new Intl.NumberFormat(loc(), { style: 'currency', currency: cur(), maximumFractionDigits: dp || 0, minimumFractionDigits: dp || 0 }).format(Math.abs(v) < 0.005 ? 0 : v) : 'No limit';
  const compact = v => new Intl.NumberFormat(loc(), { style: 'currency', currency: cur(), notation: 'compact', maximumFractionDigits: 1 }).format(v);
  const date = d => { if (d == null) return 'Never'; const p = E.parts(typeof d === 'string' ? E.toDay(d) : d); return `${p.d} ${E.MON[p.m - 1]} ${p.y}`; };
  const month = d => { if (d == null) return 'Never'; const p = E.parts(d); return `${E.MON[p.m - 1]} ${p.y}`; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const span = n => { if (!isFinite(n)) return 'Never closes'; const y = Math.floor(n / 12), m = n % 12; return [y && plural(y, 'year'), (m || !y) && plural(m, 'month')].filter(Boolean).join(' '); };
  const pc = v => +(+v).toFixed(3) + '%';
  const sumPct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '0%';
  const colorOf = t => ({ EMI: 'var(--s-blue)', EXTRA: 'var(--s-aqua)', INT: 'var(--s-orange)' }[t] || 'var(--s-grey)');
  const tag = (t, x) => `<span class="tag" style="--c:${colorOf(t)}">${E.TYPES[t].label}${x || ''}</span>`;
  const opts = (list, v) => list.map(([k, l]) => `<option value="${k}"${String(k) === String(v) ? ' selected' : ''}>${l}</option>`).join('');
  const isoToday = () => E.toISO(today), isoTomorrow = () => E.toISO(today + 1);
  const months12 = E.MON.map((m, i) => [i + 1, m]);

  /* ---------- state changes ---------- */
  function commit(msg, snapshot) {
    memo = {}; ui.what = null;
    if (!S.save(state)) msg = 'This browser is blocking storage. Download a backup from Settings to keep your data.';
    render(); if (msg) toast(msg, snapshot);
  }
  function change(msg, fn) { const before = JSON.stringify(state); fn(loan()); commit(msg, before); }
  function toast(msg, snapshot) {
    undo = snapshot || null; clearTimeout(toastTimer);
    $('#toast').innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="link" data-act="undo">Undo</button>' : ''}`;
    toastTimer = setTimeout(() => { $('#toast').innerHTML = ''; undo = null; }, 7000);
  }
  function download(name, content, type) {
    const a = document.createElement('a'), u = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
    a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
  }
  const slug = () => (loan().name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'loan');

  /* ---------- shell ---------- */
  function render() {
    const l = loan(); let tab = location.hash.slice(1) || 'overview';
    if (!l && tab !== 'new') tab = 'welcome';
    if (l && !PAGES[tab]) tab = 'overview';
    $('#tools').innerHTML = (l ? `<select id="loanPick" aria-label="Choose loan">${opts(state.loans.map(x => [x.id, esc(x.name)]), l.id)}<option value="+">Add another loan</option></select>` : '');
    $('#theme').setAttribute('aria-checked', isDark());
    $('#tabs').innerHTML = l ? TABS.map(([k, t]) => `<a href="#${k}"${k === tab ? ' aria-current="page"' : ''}>${icon(k)}${t}</a>`).join('') : '';
    C.clear(); hideTip();
    $('#main').innerHTML = (S.healthy() ? '' : '<div class="notice"><p>This browser is blocking storage, so changes will be lost when you close the page. Download a backup from Settings.</p></div>') + PAGES[tab]();
    if (AFTER[tab]) AFTER[tab]();
    document.title = (l ? l.name + ' | ' : '') + 'Loan Scheduler';
    const on = $('#tabs [aria-current]'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const isDark = () => (document.documentElement.dataset.theme || 'light') === 'dark';

  const PAGES = {}, AFTER = {};

  /* ---------- welcome and loan form ---------- */
  PAGES.welcome = () => `
    <h1>See when your loan ends, and what the interest will really cost</h1>
    <p class="lede">Record the payments you have made. Get the interest still to pay, month by month, with floating rates and extra payments counted from the exact day they happen.</p>
    <div class="row"><button class="primary" data-act="go" data-to="new">Add my loan</button><button data-act="sample">Explore a sample loan</button><button data-act="restore">Restore a backup</button></div>
    <p class="hint" style="margin-top:18px">No account needed. Your loan data stays in this browser and is never uploaded.</p>`;

  const METHODS = [['daily365', 'Daily balance, 365 days (most Indian banks)'], ['daily360', 'Daily balance, 360 days'], ['monthly', 'Monthly reducing (standard EMI formula)']];
  function loanFields(s, isNew) {
    return `<div class="fields">
      <label>Loan name<input name="name" maxlength="60" required value="${esc(isNew ? '' : loan().name)}" placeholder="Home loan"></label>
      <label>Currency<select name="currency">${opts(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'].map(x => [x, x]), s.currency)}</select></label>
      ${isNew ? `<label>Loan amount, or balance owed now<input name="amount" type="number" min="1" step="0.01" required></label>
      <label>Date of that amount<input name="start" type="date" required value="${isoToday()}"></label>
      <label class="wide">This amount is<select name="kind">${opts([['new', 'Loan money received on that date'], ['opening', 'Closing balance from a statement']], 'new')}</select></label>
      <label>Interest rate, % a year<input name="rate" type="number" min="0" max="60" step="0.001" required></label>
      <label>Tenure in months (if EMI unknown)<input name="tenure" type="number" min="1" max="600"></label>` : ''}
      <label>EMI now<input name="emi" type="number" min="1" step="0.01" ${isNew ? 'placeholder="Worked out from tenure"' : 'required'} value="${isNew ? '' : s.emi}"></label>
      <label>EMI day of the month<input name="emiDay" type="number" min="1" max="31" required value="${s.emiDay}"></label></div>
      ${isNew ? '' : amountFields()}
      <details><summary>How your lender calculates interest</summary><div class="fields">
      <label class="wide">Interest method<select name="method">${opts(METHODS, s.method)}</select></label>
      <label>Interest is added on<select name="postDay">${opts([['31', 'Last day of the month'], ['emi', 'EMI day'], ...Array.from({ length: 30 }, (_, i) => [i + 1, 'Day ' + (i + 1)])], s.postDay)}</select></label>
      <label>Interest rounding<select name="rounding">${opts([['nearest', 'Nearest whole'], ['down', 'Round down'], ['up', 'Round up'], ['none', 'Keep paise or cents']], s.rounding)}</select></label>
      <label class="wide">When a future rate changes<select name="onRateChange">${opts([['tenure', 'EMI stays, tenure changes'], ['emi', 'Tenure stays, EMI changes']], s.onRateChange)}</select></label>
      <label>First EMI date (optional)<input name="firstEmi" type="date" value="${s.firstEmi || ''}"></label>
      <label>Financial year starts in<select name="fyStart">${opts(months12, s.fyStart)}</select></label></div></details>`;
  }
  PAGES.new = () => `<h1>Add a loan</h1><p class="lede">Starting part-way? Enter the balance you owe today. To keep the full history, enter the original amount and start date, then record past payments.</p>
    <div class="notice plain"><p><strong>Have a backup?</strong> Restore a loan from a file instead of typing it in.</p><button type="button" data-act="restore">Restore a backup</button></div>
    <form class="sheet" id="newLoan">${loanFields({ currency: cur(), emi: '', emiDay: 5, postDay: 31, method: 'daily365', rounding: 'nearest', onRateChange: 'tenure', fyStart: 4 }, true)}
    <p class="err" role="alert"></p><div class="row"><button class="primary">Add loan</button><button type="button" data-act="go" data-to="overview">Cancel</button></div></form>`;
  function readSettings(f) { return { currency: f.currency.value, emi: +f.emi.value, emiDay: +f.emiDay.value, postDay: f.postDay.value, method: f.method.value, rounding: f.rounding.value, onRateChange: f.onRateChange.value, firstEmi: f.firstEmi.value, fyStart: +f.fyStart.value }; }

  /* ---------- notices ---------- */
  function notices() {
    const l = loan(), s = sim(), d = dues(); let h = '';
    if (l.sample) h += `<div class="notice"><p>You are looking at a made-up sample loan.</p><button data-act="go" data-to="new">Add my own loan</button></div>`;
    if (d.length) {
      const total = d.reduce((a, x) => a + x.amount, 0);
      h += `<div class="notice"><p><strong>${plural(d.length, 'payment')} due up to today ${d.length === 1 ? 'is' : 'are'} not recorded.</strong> ${d.length <= 3 ? d.map(x => `${x.type === 'EMI' ? 'EMI' : 'Extra'} ${money(x.amount)} on ${date(x.date)}`).join(', ') : `From ${date(d[0].date)} to ${date(d[d.length - 1].date)}, ${money(total)} in all`}. Forecasts treat ${d.length === 1 ? 'it' : 'them'} as unpaid.</p><button class="primary" data-act="payDues">Record ${d.length === 1 ? 'it' : 'all'} as paid</button></div>`;
    }
    if (s.status === 'never') {
      const need = Math.ceil(s.balanceToday * s.rateToday / 1200) + 1;
      h += `<div class="notice"><p><strong>At this EMI the loan does not close within 60 years.</strong> Interest alone is about ${money(need)} a month. Raise the EMI in Settings, or add extra payments.</p></div>`;
    }
    return h;
  }

  /* ---------- overview ---------- */
  function monthGrid() {
    const l = loan(), s = sim(), c = cmp(), fs = l.settings.fyStart, ctx = { fyStart: fs };
    const by = {}; for (const g of E.pivot(s.rows, 'month', ctx)) by[g.key] = g;
    const k = d => { const p = E.parts(d); return p.y * 100 + p.m; };
    const end = s.payoff != null ? s.payoff : s.start + 365 * 30, ghost = c.noExtras && c.noExtras.payoff ? Math.max(end, c.noExtras.payoff) : end;
    const a = E.fyOf(s.start, fs).y, b = Math.min(E.fyOf(ghost, fs).y, a + 45), kn = k(today), ks = k(s.start), ke = k(end), kg = k(ghost);
    let h = '<span></span>' + Array.from({ length: 12 }, (_, i) => `<span class="mname">${E.MON[(fs - 1 + i) % 12]}</span>`).join('');
    for (let y = a; y <= b; y++) {
      h += `<span class="fy">${E.fyOf(E.nthOfMonth(y, fs, 1), fs).label}</span>`;
      for (let i = 0; i < 12; i++) {
        const m0 = fs - 1 + i, yy = y + Math.floor(m0 / 12), mm = m0 % 12 + 1, key = yy * 100 + mm, g = by[key];
        if (key < ks || key > kg) { h += '<span></span>'; continue; }
        const saved = key > ke, cls = saved ? 'saved' : (key < kn || (key === kn && (!g || !g.future))) ? 'paid' : 'next';
        h += `<div class="mo ${cls}${g && g.extra ? ' extra' : ''}${key === kn ? ' now' : ''}" data-tip="${E.MON[mm - 1]} ${yy}\n${saved ? 'Not needed, thanks to extra payments' : g ? `EMI ${money(g.emi)}${g.extra ? `\nExtra ${money(g.extra)}` : ''}\nInterest ${money(g.interest)}\nBalance ${money(g.closing)}` : 'No entries'}"></div>`;
      }
    }
    return { html: h, rows: b - a + 1, saved: kg > ke };
  }
  PAGES.overview = () => {
    const l = loan(), s = sim();
    if (s.status === 'empty') return `<h1>Nothing recorded yet</h1><p class="lede">Record the loan amount under Completed payments to begin.</p><button class="primary" data-act="go" data-to="payments">Record the loan amount</button>`;
    const c = cmp(), x = c.noExtras, f = c.fixedRate, disb = s.past.DISB + s.future.DISB, g = monthGrid();
    const interest = s.past.INT + s.future.INT, charges = s.past.CHG + s.future.CHG, cost = disb + interest + charges;
    const head = s.status === 'open' ? `Your loan closes in ${month(s.payoff)}` : s.status === 'closed' ? `Loan closed on ${date(s.payoff)}` : `${money(s.balanceToday)} outstanding`;
    const extras = s.past.EXTRA + s.future.EXTRA, never = s.status === 'never';
    // timeline: start, today, payoff, and where payoff would be without extra payments
    const ghost = x && x.payoff > s.payoff ? x.payoff : null, last = Math.max(ghost || 0, s.payoff || 0, today), at = d => Math.min(100, Math.max(0, (d - s.start) / Math.max(1, last - s.start) * 100)).toFixed(2);
    const line = s.payoff == null ? '' : `<div class="track" aria-hidden="true">${ghost ? `<i class="t-ghost" style="left:${at(s.payoff)}%;right:0"></i>` : ''}<i class="t-next" style="width:${at(s.payoff)}%"></i><i class="t-done" style="width:${at(Math.min(today, s.payoff))}%"></i>${s.status === 'open' ? `<i class="t-now" style="left:${at(today)}%"></i>` : ''}<i class="t-end" style="left:${at(s.payoff)}%"></i></div>
      <dl class="stops"><div><dt>Started</dt><dd>${month(s.start)}</dd></div>${s.status === 'open' ? `<div class="s-now"><dt>Today</dt><dd>${month(today)}</dd></div>` : ''}<div class="s-end"><dt>${s.status === 'open' ? 'Closes' : 'Closed'}</dt><dd>${month(s.payoff)}</dd></div>${ghost ? `<div class="s-ghost"><dt>Without extra payments</dt><dd>${month(ghost)}</dd></div>` : ''}</dl>`;
    const fact = (t, v, cls) => `<div${cls ? ` class="${cls}"` : ''}><dt>${t}</dt><dd>${v}</dd></div>`;
    const effect = !f ? 'No rate change yet' : !isFinite(f.interest) ? 'Not comparable at this EMI' : Math.abs(f.interest) < 1 ? 'No effect' : `<span class="${f.interest > 0 ? 'down' : 'up'}">${money(Math.abs(f.interest))} ${f.interest > 0 ? 'Saved' : 'Loss'}</span>`;
    const extraEffect = !(extras > 0) || !x ? 'No extra payments yet' : never ? 'Not comparable at this EMI' : !isFinite(x.interest) ? 'Loan would not close without them' : `<span class="down">${money(Math.max(0, x.interest))} Saved</span>`;
    return `<section class="hero"><h1>${head}</h1>
      <p class="lede">${s.status === 'open' ? `${span(s.monthsLeft)} to go.` : ''} ${extras > 0 && x && isFinite(x.interest) && x.interest > 0 ? `Your extra payments remove ${money(x.interest)} of interest and ${span(x.months)}.` : ''}</p>${line}</section>
      ${notices()}
      <dl class="facts">
        ${fact('Interest still to pay', never ? 'No limit' : money(s.future.INT), 'big')}
        ${fact('Outstanding today', money(s.balanceToday), 'big')}
        ${fact('Interest since last posting', money(s.accruedToday))}
        ${fact('Loan received', money(s.past.DISB))}
        ${fact('Current interest rate', pc(s.rateToday))}
        ${fact('Current scheduled EMI', money(l.settings.emi))}
        ${fact('Paid so far', money(s.past.paid))}
        ${fact('Principal paid so far', money(s.past.paid - s.past.INT - s.past.CHG))}
        ${fact('Interest charged/paid so far', money(s.past.INT))}
        ${fact('Extra paid so far', money(s.past.EXTRA))}
        ${fact('EMIs paid', s.past.count.EMI)}
        ${fact('EMIs pending', never ? 'No limit' : s.future.count.EMI)}
        ${fact('Effect of rate changes', effect)}
        ${fact('Effect of extra payments', extraEffect)}
      </dl>
      <div class="pair"><section class="sheet">
        <h2>Every month of your loan</h2><p class="hint">One box per month, one line per financial year.</p>
        <div class="months" role="img" aria-label="Month by month progress. The same figures are in Reports, by month." style="--cell:${g.rows > 24 ? 13 : g.rows > 14 ? 18 : 26}px">${g.html}</div>
        <div class="key"><span><i class="mo paid"></i>Completed</span><span><i class="mo next"></i>Upcoming</span><span><i class="mo paid extra"></i>With extra payment</span>${g.saved ? '<span><i class="mo saved"></i>Removed by extra payments</span>' : ''}<span><i class="mo now"></i>This month</span></div>
      </section>
      ${never ? '' : `<section class="sheet"><h2>Total cost</h2><p class="hint">${money(cost)} for ${money(disb)} borrowed.</p>
        <div class="cost"><div class="costbar" aria-hidden="true">${[[s.future.INT, '--s-grey'], [s.past.INT + charges, '--s-orange'], [disb, '--s-blue']].filter(v => v[0] > 0).map(([v, k]) => `<i style="flex:${v};background:var(${k})"></i>`).join('')}</div>
        <dl>${[[s.future.INT, '--s-grey', 'Interest still to pay'], [s.past.INT + charges, '--s-orange', 'Interest and charges so far'], [disb, '--s-blue', 'Principal']].filter(v => v[0] > 0).map(([v, k, t]) => `<div><dt><i style="background:var(${k})"></i>${t}</dt><dd>${money(v)}<small>${sumPct(v, cost)}</small></dd></div>`).join('')}</dl></div></section>`}</div>
      <section class="sheet"><h2>Balance over time</h2><p class="hint">Solid is recorded, dashed is forecast.</p><div class="chart"><canvas id="cBalance" role="img" aria-label="Loan balance by month"></canvas></div></section>`;
  };
  AFTER.overview = () => {
    const s = sim(); if (s.status === 'empty') return;
    const x = cmp().noExtras, hasExtra = s.past.EXTRA + s.future.EXTRA > 0;
    balanceChart('cBalance', [{ label: 'Your loan', sim: s, color: C.css('--s-blue') }, ...(hasExtra && x ? [{ label: 'Without extra payments', sim: x.sim, color: C.css('--s-grey') }] : [])]);
  };
  function balanceChart(id, list) {
    const long = list.reduce((a, b) => b.sim.months.length > a.sim.months.length ? b : a).sim.months;
    const cfg = C.base(money, compact);
    C.draw(id, { data: { labels: long.map(m => month(m.day)), datasets: list.map(o => C.line(o.label, o.sim.months.map(m => m.balance), o.color, { fill: o.color === C.css('--s-blue'), backgroundColor: o.color === C.css('--s-blue') ? C.fade(o.color) : o.color, pointBackgroundColor: o.color, segment: { borderDash: c => o.sim.months[c.p1DataIndex] && o.sim.months[c.p1DataIndex].future ? [5, 4] : undefined } })) }, options: cfg });
  }

  /* ---------- completed payments ---------- */
  const TYPE_OPTS = Object.keys(E.TYPES).map(k => [k, E.TYPES[k].label]);
  PAGES.payments = () => {
    const l = loan(), s = sim(), ed = l.ledger.find(t => t.id === ui.edit), v = ed || ui.draft || { date: isoToday(), type: 'EMI', amount: l.settings.emi, note: '' };
    const rows = s.rows.filter(r => (!r.future || r.id) && (ui.filter === 'all' || r.type === ui.filter)).reverse(), p = s.past;
    const bad = s.checks.filter(c => Math.abs(c.actual - c.expected) > Math.max(5, c.expected * 0.002));
    return `<h1>Completed payments</h1><p class="lede">Record what has actually happened: money received, EMIs, extra payments, interest and charges from your statement.</p>${notices()}
      <form class="sheet" id="payForm"><h2>${ed ? 'Edit entry' : 'Record an entry'}</h2><div class="fields" style="margin-top:12px">
        <label>Date<input name="date" type="date" required value="${v.date}"></label>
        <label>Type<select name="type">${opts(TYPE_OPTS, v.type)}</select></label>
        <label>Amount<input name="amount" type="number" min="0.01" step="0.01" required value="${v.amount}"></label>
        <label>Note (optional)<input name="note" maxlength="120" value="${esc(v.note)}"></label></div>
        <p class="err" role="alert"></p><div class="row"><button class="primary">${ed ? 'Save entry' : 'Record entry'}</button>${ed || ui.draft ? '<button type="button" data-act="cancelEdit">Cancel</button>' : ''}</div>
        <p class="hint" style="margin-top:12px">Interest is estimated for any month you do not enter it. Future payments belong under Upcoming.</p></form>
      <section class="sheet"><div class="head"><div><h2>Recorded history</h2><p class="hint">Paid ${money(p.paid)}: EMIs ${money(p.EMI)}, extra ${money(p.EXTRA)}, other ${money(p.PREEMI + p.CHGPAY)}. Interest charged ${money(p.INT)}.</p></div>
        <label>Show<select id="filter">${opts([['all', 'All entries'], ...TYPE_OPTS], ui.filter)}</select></label></div>
        <div class="scroll" tabindex="0"><table><thead><tr><th>Date</th><th>Entry</th><th class="n">Amount</th><th class="n">Balance</th><th class="n">Rate</th><th>Note</th><th></th></tr></thead><tbody>
        ${rows.map(r => `<tr${r.id && r.id === ui.edit ? ' class="on"' : ''}><td>${date(r.day)}</td><td>${tag(r.type, r.emiNo ? ' ' + r.emiNo : r.auto ? ' (estimated)' : r.future ? ' (upcoming)' : '')}</td><td class="n">${E.TYPES[r.type].sign > 0 ? '+' : '−'}${money(r.amount, r.amount % 1 ? 2 : 0)}</td><td class="n">${money(r.balance)}</td><td class="n">${pc(r.rate)}</td><td>${esc(r.note)}</td><td class="act">${r.id ? `<button class="link" data-act="edit" data-id="${r.id}" aria-label="Edit entry of ${date(r.day)}">Edit</button><button class="link" data-act="del" data-id="${r.id}" aria-label="Delete entry of ${date(r.day)}">Delete</button>` : `<button class="link" data-act="actual" data-day="${r.day}" data-amount="${r.amount}">Enter actual</button>`}</td></tr>`).join('') || '<tr><td colspan="7">No entries of this type.</td></tr>'}
        </tbody></table></div>
        <div class="row"><button data-act="csvLedger">Download CSV</button><button data-act="importCsv">Import CSV</button><button class="link" data-act="csvTemplate">Get the CSV template</button></div></section>
      ${s.checks.length ? `<section class="sheet"><h2>Interest check</h2><p class="hint">Interest your lender charged, against what your rate and daily balance work out to. ${bad.length ? `<strong>${plural(bad.length, 'month')} ${bad.length === 1 ? 'differs' : 'differ'} noticeably.</strong> Look for a missing entry, a rate change on another date, or a charge that was added.` : 'Every month agrees.'}</p>
        <div class="scroll" style="max-height:360px" tabindex="0"><table><thead><tr><th>Period to</th><th class="n">Rate</th><th class="n">Lender charged</th><th class="n">Calculated</th><th class="n">Difference</th><th>Result</th></tr></thead><tbody>
        ${s.checks.slice().reverse().map(c => `<tr><td>${date(c.day)}</td><td class="n">${pc(c.rate)}</td><td class="n">${money(c.actual, 2)}</td><td class="n">${money(c.expected, 2)}</td><td class="n">${money(c.actual - c.expected, 2)}</td><td>${bad.includes(c) ? '<span class="up">Check this month</span>' : 'Agrees'}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
  };

  /* ---------- upcoming ---------- */
  PAGES.upcoming = () => {
    const l = loan(), s = sim(), f = s.future, pl = l.plan, fut = s.rows.filter(r => r.future), su = pl.stepUp;
    const g = ui.view === 'month' ? E.pivot(fut, 'month', { fyStart: l.settings.fyStart }) : null;
    return `<h1>${s.status === 'open' ? `${money(f.paid)} left to pay in all` : s.status === 'closed' ? 'Nothing left to pay' : 'Upcoming payments'}</h1>
      <p class="lede">${s.status === 'open' ? `${money(f.INT)} of it is interest. Last payment ${date(s.payoff)}.` : ''}</p>${notices()}
      <section class="sheet"><h2>Planned extra payments</h2><p class="hint">These shape the forecast. Once a date passes, you will be asked to record the payment.</p>
      <form id="planForm" class="fields" style="margin-top:12px"><label>Amount<input name="amount" type="number" min="1" step="0.01" required></label><label>Date, or first date<input name="date" type="date" required min="${isoTomorrow()}"></label>
        <label>Repeats<select name="every">${opts([[0, 'Once'], [1, 'Every month'], [3, 'Every 3 months'], [6, 'Every 6 months'], [12, 'Every year']], 0)}</select></label><label>Until (optional)<input name="until" type="date"></label><label>Note (optional)<input name="note" maxlength="120"></label><button class="primary">Add to plan</button></form>
      ${pl.once.length + pl.recurring.length ? `<div class="scroll"><table><thead><tr><th>When</th><th class="n">Amount</th><th>Note</th><th></th></tr></thead><tbody>
        ${pl.once.slice().sort((a, b) => a.date < b.date ? -1 : 1).map(x => `<tr><td>${date(x.date)}</td><td class="n">${money(x.amount)}</td><td>${esc(x.note)}</td><td class="act"><button class="link" data-act="delOnce" data-id="${x.id}">Delete</button></td></tr>`).join('')}
        ${pl.recurring.map(x => `<tr><td>${{ 1: 'Every month', 3: 'Every 3 months', 6: 'Every 6 months', 12: 'Every year' }[x.every]} from ${date(x.from)}${x.until ? ' until ' + date(x.until) : ''}</td><td class="n">${money(x.amount)}</td><td>${esc(x.note)}</td><td class="act"><button class="link" data-act="delRec" data-id="${x.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : ''}
      <h3>Yearly EMI increase</h3><form id="stepForm" class="fields"><label>Increase by, %<input name="pct" type="number" min="0" max="100" step="0.1" value="${su ? su.pct : 0}"></label><label>Every<select name="month">${opts(months12, su ? su.month : 4)}</select></label><button>Save increase</button></form></section>
      ${fut.length ? `<section class="sheet"><div class="head"><div><h2>Payment schedule</h2></div><label>Show<select id="view">${opts([['month', 'One line per month'], ['entry', 'Every entry']], ui.view)}</select></label></div>
        <div class="scroll" tabindex="0"><table>${g ? `<thead><tr><th>Month</th><th class="n">EMI</th><th class="n">Extra</th><th class="n">Interest</th><th class="n">Principal repaid</th><th class="n">Balance</th></tr></thead><tbody>${g.map(r => `<tr><td>${r.label}</td><td class="n">${money(r.emi)}</td><td class="n">${r.extra ? money(r.extra) : ''}</td><td class="n">${money(r.interest)}</td><td class="n">${money(r.principal)}</td><td class="n">${money(r.closing)}</td></tr>`).join('')}</tbody><tfoot><tr><td>Total</td><td class="n">${money(f.EMI)}</td><td class="n">${money(f.EXTRA)}</td><td class="n">${money(f.INT)}</td><td class="n">${money(f.paid - f.INT - f.CHG)}</td><td></td></tr></tfoot>`
        : `<thead><tr><th>Date</th><th>Entry</th><th class="n">Amount</th><th class="n">Balance</th><th class="n">Rate</th></tr></thead><tbody>${fut.map(r => `<tr><td>${date(r.day)}</td><td>${tag(r.type, r.emiNo ? ' ' + r.emiNo : '')}</td><td class="n">${E.TYPES[r.type].sign > 0 ? '+' : '−'}${money(r.amount)}</td><td class="n">${money(r.balance)}</td><td class="n">${pc(r.rate)}</td></tr>`).join('')}</tbody>`}</table></div>
        <div class="row"><button data-act="pdf">Download PDF statement</button><button data-act="csvAll">Download full CSV</button></div></section>` : ''}`;
  };

  /* ---------- rates ---------- */
  PAGES.rates = () => {
    const l = loan(), s = sim(), rs = l.rates.slice().sort((a, b) => a.from < b.from ? -1 : 1), ed = l.rates.find(r => r.id === ui.rateEdit), im = E.rateImpacts(l, s), f = cmp().fixedRate;
    const verb = (n, a, b) => n === 0 ? 'no change' : `${span(Math.abs(n))} ${n > 0 ? a : b}`;
    return `<h1>Interest rates</h1><p class="lede">Add a line each time your lender changes the rate. Each day is charged at the rate in force that day, so a change in the middle of a month is split correctly.</p>${notices()}
      <section class="sheet"><h2>Rate history and expected changes</h2>
      <form id="rateForm" class="fields" style="margin-top:12px"><label>From date<input name="from" type="date" required value="${ed ? ed.from : ''}"></label><label>Rate, % a year<input name="rate" type="number" min="0" max="60" step="0.001" required value="${ed ? ed.rate : ''}"></label><label>New EMI (only if it changed)<input name="emi" type="number" min="1" step="0.01" value="${ed && ed.emi ? ed.emi : ''}"></label>
        <div class="row" style="margin:0"><button class="primary">${ed ? 'Save rate' : 'Add rate'}</button>${ed ? '<button type="button" class="link" data-act="cancelRate">Cancel</button>' : ''}</div></form><p class="err" role="alert" id="rateErr"></p>
      <div class="scroll"><table><thead><tr><th>From</th><th class="n">Rate</th><th class="n">Change</th><th class="n">EMI</th><th></th><th></th></tr></thead><tbody>${rs.map((r, i) => { const d = i ? r.rate - rs[i - 1].rate : 0, fut = E.toDay(r.from) > today; return `<tr class="${fut ? 'proj' : ''}"><td>${date(r.from)}</td><td class="n">${pc(r.rate)}</td><td class="n">${i ? `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${pc(d)}</span>` : ''}</td><td class="n">${r.emi ? money(r.emi) : i ? 'Unchanged' : ''}</td><td>${fut ? 'Expected' : i === rs.length - 1 || E.toDay(rs[i + 1].from) > today ? 'In force now' : ''}</td><td class="act"><button class="link" data-act="editRate" data-id="${r.id}">Edit</button>${rs.length > 1 ? `<button class="link" data-act="delRate" data-id="${r.id}">Delete</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div></section>
      ${im.length ? `<section class="sheet"><h2>How each change moved your tenure</h2><p class="hint">Measured on the balance that day, paying only the EMI. ${f && isFinite(f.interest) ? `<strong>Had the rate stayed at ${pc(rs[0].rate)} throughout, you would pay ${money(Math.abs(f.interest))} ${f.interest >= 0 ? 'more' : 'less'} interest and finish ${f.months === 0 ? 'in the same month' : span(Math.abs(f.months)) + (f.months > 0 ? ' later' : ' sooner')}.</strong>` : f ? `<strong>Had the rate stayed at ${pc(rs[0].rate)} throughout, this EMI would not close the loan.</strong>` : ''}</p>
        <div class="scroll" tabindex="0"><table><thead><tr><th>Date</th><th>Rate</th><th class="n">Balance</th><th class="n">Months left before</th><th class="n">Months left after</th><th>Tenure</th><th class="n">Interest</th><th class="n">EMI to keep the tenure</th></tr></thead><tbody>
        ${im.map(x => { const m = x.after.months - x.before.months, i = x.after.interest - x.before.interest; return `<tr><td>${date(x.day)}</td><td>${pc(x.from)} to ${pc(x.to)}</td><td class="n">${money(x.balance)}</td><td class="n">${isFinite(x.before.months) ? x.before.months : 'Never'}</td><td class="n">${isFinite(x.after.months) ? x.after.months : 'Never'}</td><td>${isFinite(m) ? `<span class="${m > 0 ? 'up' : m < 0 ? 'down' : ''}">${verb(m, 'longer', 'shorter')}</span>` : 'Does not close at this EMI'}</td><td class="n">${isFinite(i) ? `<span class="${i > 0 ? 'up' : 'down'}">${i > 0 ? '+' : ''}${money(i)}</span>` : ''}</td><td class="n">${x.emiToHold ? money(x.emiToHold) : ''}</td></tr>`; }).join('')}</tbody></table></div></section>` : ''}
      <div class="half"><section class="sheet"><h2>Rate over time</h2><div class="chart short"><canvas id="cRate" role="img" aria-label="Interest rate by month"></canvas></div></section>
      <section class="sheet"><h2>Interest charged each month</h2><div class="chart short"><canvas id="cInt" role="img" aria-label="Interest charged by month"></canvas></div></section></div>
      ${s.status === 'open' ? `<section class="sheet"><h2>If your rate moves from tomorrow</h2><p class="hint">Same EMI and planned extras. The last column is the EMI that would keep ${month(s.payoff)} as the end.</p><div class="chart short"><canvas id="cSens" role="img" aria-label="Interest still to pay at different rates"></canvas></div><div class="scroll"><table id="sens"></table></div></section>` : ''}`;
  };
  AFTER.rates = () => {
    const s = sim(); if (s.status === 'empty') return;
    const lab = s.months.map(m => month(m.day)), light = isDark() ? '#7d4a2c' : '#fbc7a9';
    C.draw('cRate', { data: { labels: lab, datasets: [C.line('Rate', s.months.map(m => m.rate), C.css('--s-blue'), { stepped: 'after', segment: { borderDash: c => s.months[c.p1DataIndex].future ? [5, 4] : undefined } })] }, options: C.base(money, compact, { legend: false, zero: false, fmt: v => +(+v).toFixed(2) + '%' }) });
    const by = {}; for (const g of E.pivot(s.rows, 'month', { fyStart: 4 })) by[g.label] = g;
    const val = fut => s.months.map(m => m.future === fut ? (by[month(m.day)] || { interest: 0 }).interest : null);
    C.draw('cInt', { data: { labels: lab, datasets: [C.bar('Charged', val(false), C.css('--s-orange')), C.bar('Forecast', val(true), light)] }, options: C.base(money, compact, { stacked: true }) });
    if (s.status !== 'open') return;
    const rows = once('sens', () => E.sensitivity(loan(), today, [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3]).filter((r, i, a) => r.rate > 0 || a.findIndex(x => x.rate === r.rate) === i)), base = rows.find(r => r.shift === 0), emi = loan().settings.emi;
    C.draw('cSens', { data: { labels: rows.map(r => pc(r.rate)), datasets: [C.bar('Interest still to pay', rows.map(r => isFinite(r.interest) ? r.interest : null), rows.map(r => r.shift === 0 ? C.css('--s-blue') : C.css('--s-grey')))] }, options: C.base(money, compact, { legend: false }) });
    $('#sens').innerHTML = `<thead><tr><th>Rate</th><th>Change</th><th>Closes</th><th class="n">Months left</th><th class="n">Interest still to pay</th><th class="n">Against today</th><th class="n">EMI to keep the end date</th></tr></thead><tbody>${rows.map(r => `<tr class="${r.shift === 0 ? 'on' : ''}"><td>${pc(r.rate)}</td><td>${r.shift === 0 ? 'Now' : (r.shift > 0 ? '+' : '') + r.shift + '%'}</td><td>${month(r.payoff)}</td><td class="n">${isFinite(r.monthsLeft) ? r.monthsLeft : 'Never'}</td><td class="n">${money(r.interest)}</td><td class="n">${r.shift === 0 || !isFinite(r.interest) ? '' : (r.interest > base.interest ? '+' : '') + money(r.interest - base.interest)}</td><td class="n">${r.shift === 0 ? money(emi) : r.holdEmi == null ? '' : r.shift > 0 && r.holdEmi <= emi ? 'No increase needed' : money(r.holdEmi)}</td></tr>`).join('')}</tbody>`;
  };

  /* ---------- what if ---------- */
  const what = () => ui.what || (ui.what = { shift: 0, extra: 0, lump: 0, lumpDate: E.toISO(E.nthOfMonth(E.parts(today).y, E.parts(today).m + 1, loan().settings.emiDay)), emi: loan().settings.emi, goal: '' });
  PAGES.whatif = () => {
    const s = sim(), w = what(), e = loan().settings.emi;
    if (s.status === 'closed' || s.status === 'empty') return `<h1>What if</h1><p class="lede">There is no balance to plan for.</p>`;
    const step = Math.max(1, Math.pow(10, Math.floor(Math.log10(e)) - 1) / 2);
    return `<h1>What if</h1><p class="lede">Try a change and see it against your current plan. Nothing is saved until you add it.</p>${notices()}
      <section class="sheet"><form id="whatForm" class="fields">
        <label>Rate change: <output id="oShift"></output><input name="shift" type="range" min="-3" max="4" step="0.05" value="${w.shift}"></label>
        <label>Extra with every EMI: <output id="oExtra"></output><input name="extra" type="range" min="0" max="${Math.ceil(e * 2 / step) * step}" step="${step}" value="${w.extra}"></label>
        <label>EMI<input name="emi" type="number" min="1" value="${w.emi}"></label>
        <label>One-time payment<input name="lump" type="number" min="0" value="${w.lump}"></label>
        <label>Paid on<input name="lumpDate" type="date" min="${isoTomorrow()}" value="${w.lumpDate}"></label></form>
      <div id="whatOut"></div><div class="chart"><canvas id="cWhat" role="img" aria-label="Balance now and with the change"></canvas></div>
      <div class="row"><button class="primary" data-act="applyWhat">Add these extras to my plan</button><button data-act="resetWhat">Reset</button></div></section>
      <section class="sheet"><h2>Close by a date</h2><p class="hint">Find the monthly extra needed on top of your current plan.</p><form id="goalForm" class="fields" style="margin-top:12px"><label>I want to finish by<input name="goal" type="date" required min="${isoTomorrow()}" value="${w.goal}"></label><button class="primary">Work it out</button></form><p id="goalOut" role="status" style="margin-top:14px"></p></section>`;
  };
  function drawWhat() {
    const w = what(), s = sim(), lumpDay = E.validDate(w.lumpDate) ? E.toDay(w.lumpDate) : today + 1;
    const n = E.simulate(loan(), { today, rateShift: w.shift, extraMonthly: w.extra, emi: w.emi > 0 ? w.emi : undefined, lump: { amount: w.lump, day: lumpDay } });
    $('#oShift').textContent = `${w.shift > 0 ? '+' : ''}${w.shift.toFixed(2)}% (${pc(Math.max(0, s.rateToday + w.shift))})`; $('#oExtra').textContent = money(w.extra);
    const a = s.status === 'open' ? s.future.INT : Infinity, b = n.status === 'open' ? n.future.INT : Infinity, dm = n.monthsLeft - s.monthsLeft, di = b - a;
    const row = (t, x, y, d) => `<tr><td>${t}</td><td class="n">${x}</td><td class="n">${y}</td><td class="n">${d}</td></tr>`, sig = (v, t, more, less) => !isFinite(v) || !v ? 'Same' : `<span class="${v > 0 ? 'up' : 'down'}">${t} ${v > 0 ? more : less}</span>`;
    $('#whatOut').innerHTML = `<div class="scroll"><table><thead><tr><th></th><th class="n">Current plan</th><th class="n">With the change</th><th class="n">Difference</th></tr></thead><tbody>
      ${row('Closes', month(s.payoff), month(n.payoff), isFinite(dm) ? sig(dm, span(Math.abs(dm)), 'later', 'sooner') : n.payoff ? 'Now closes' : 'Does not close')}
      ${row('Interest still to pay', money(a), money(b), isFinite(di) ? sig(di, money(Math.abs(di)), 'more', 'less') : '')}
      ${row('Total still to pay', s.status === 'open' ? money(s.future.paid) : 'No limit', n.status === 'open' ? money(n.future.paid) : 'No limit', s.status === 'open' && n.status === 'open' ? sig(Math.round(n.future.paid - s.future.paid), money(Math.abs(n.future.paid - s.future.paid)), 'more', 'less') : '')}</tbody></table></div>`;
    balanceChart('cWhat', [{ label: 'Current plan', sim: s, color: C.css('--s-grey') }, { label: 'With the change', sim: n, color: C.css('--s-blue') }]);
    $('[data-act=applyWhat]').disabled = !(w.extra > 0 || w.lump > 0);
  }
  AFTER.whatif = () => { if ($('#whatForm')) drawWhat(); };

  /* ---------- reports ---------- */
  const MEAS = [['paid', 'Total paid'], ['emi', 'EMI'], ['extra', 'Extra payments'], ['interest', 'Interest charged'], ['principal', 'Principal repaid'], ['charges', 'Charges']];
  const BY = [['fy', 'Financial year'], ['year', 'Calendar year'], ['quarter', 'Quarter'], ['month', 'Month'], ['rate', 'Interest rate']];
  PAGES.reports = () => { const v = ui.pivot; return `<h1>Reports</h1><p class="lede">See where the money goes, by year, by month or by interest rate.</p>
    <section class="sheet"><h2>What each year's payments went towards</h2><p class="hint">Completed and forecast payments, by financial year. The current year mixes both.</p><div class="chart"><canvas id="cYear" role="img" aria-label="Payments by year, split into interest, principal and extra. Figures are in the pivot table below."></canvas></div></section>
    <section class="sheet"><h2>Regular EMI against extra payments</h2><p class="hint">Running total of principal repaid by each.</p><div class="chart"><canvas id="cCum" role="img" aria-label="Running total of principal repaid"></canvas></div></section>
    <section class="sheet"><h2>Pivot table</h2><form id="pivotForm" class="fields" style="margin-top:12px">
      <label>Rows<select name="by">${opts(BY, v.by)}</select></label><label>Columns<select name="across">${opts([['measures', 'All amounts side by side'], ['status', 'Completed and projected'], ['rate', 'Interest rate'], ['monthOfYear', 'Month of the year']], v.across)}</select></label>
      <label>Amount<select name="measure" ${v.across === 'measures' ? 'disabled' : ''}>${opts(MEAS, v.measure)}</select></label><label>Include<select name="scope">${opts([['all', 'Completed and projected'], ['past', 'Completed only'], ['future', 'Projected only']], v.scope)}</select></label></form>
      <div class="scroll" tabindex="0"><table id="pivot"></table></div><div class="row"><button data-act="csvPivot">Download CSV</button></div><p class="hint" style="margin-top:12px">Principal repaid is what you paid minus the interest and charges added in that period. Interest by financial year is useful for tax returns; use your lender's certificate for the claim itself.</p></section>`; };
  function pivotData() {
    const v = ui.pivot, ctx = { fyStart: loan().settings.fyStart }, rows = sim().rows.filter(r => v.scope === 'all' || r.future === (v.scope === 'future')), title = BY.find(b => b[0] === v.by)[1];
    if (v.across === 'measures') {
      const cols = [['emi', 'EMI'], ['extra', 'Extra'], ['other', 'Other payments'], ['paid', 'Total paid'], ['interest', 'Interest'], ['charges', 'Charges'], ['principal', 'Principal repaid']], g = E.pivot(rows, v.by, ctx), showClose = v.by !== 'rate';
      return { head: [title, ...cols.map(c => c[1]), ...(showClose ? ['Closing balance'] : [])], body: g.map(r => ({ proj: r.future, cells: [r.label, ...cols.map(c => r[c[0]]), ...(showClose ? [r.closing] : [])] })), foot: ['Total', ...cols.map(c => g.reduce((a, r) => a + r[c[0]], 0)), ...(showClose ? [''] : [])] };
    }
    const x = E.cross(rows, v.by, v.across, v.measure, ctx);
    return { head: [title, ...x.cols.map(c => c.label), 'Total'], body: x.rows.map(r => ({ cells: [r.label, ...x.cols.map(c => r.cells[c.key] || 0), r.total] })), foot: ['Total', ...x.cols.map(c => x.rows.reduce((a, r) => a + (r.cells[c.key] || 0), 0)), x.rows.reduce((a, r) => a + r.total, 0)] };
  }
  AFTER.reports = () => {
    const s = sim(), ctx = { fyStart: loan().settings.fyStart }, y = E.pivot(s.rows, 'fy', ctx);
    const own = r => Math.min(r.interest + r.charges, r.paid - r.extra);
    C.draw('cYear', { data: { labels: y.map(r => r.label.replace('FY ', '')), datasets: [C.bar('EMI: interest and charges', y.map(own), C.css('--s-orange')), C.bar('EMI: principal', y.map(r => r.paid - r.extra - own(r)), C.css('--s-blue')), C.bar('Extra payments', y.map(r => r.extra), C.css('--s-aqua'))] },
      options: C.base(money, compact, { stacked: true, footer: t => 'Total paid: ' + money(t.reduce((a, c) => a + c.parsed.y, 0)) }) });
    let a = 0, b = 0; const m = E.pivot(s.rows, 'month', ctx).map(r => { b += r.extra; a += r.principal - r.extra; return { l: r.label, a, b, f: r.future }; }), dash = { segment: { borderDash: c => m[c.p1DataIndex].f ? [5, 4] : undefined } };
    C.draw('cCum', { data: { labels: m.map(r => r.l), datasets: [C.line('Principal repaid through EMIs', m.map(r => Math.max(0, r.a)), C.css('--s-blue'), dash), C.line('Principal repaid through extra payments', m.map(r => r.b), C.css('--s-aqua'), dash)] }, options: C.base(money, compact) });
    drawPivot();
  };
  function drawPivot() {
    const d = pivotData(), cell = v => typeof v === 'number' ? `<td class="n">${v ? money(v) : ''}</td>` : `<td>${v}</td>`;
    $('#pivot').innerHTML = `<thead><tr>${d.head.map((h, i) => `<th${i ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${d.body.map(r => `<tr class="${r.proj ? 'proj' : ''}">${r.cells.map(cell).join('')}</tr>`).join('')}</tbody><tfoot><tr>${d.foot.map(cell).join('')}</tr></tfoot>`;
  }

  /* ---------- settings ---------- */
  const partList = () => loan().ledger.filter(t => t.type === 'DISB').sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  function amountFields() {
    const list = partList(), ed = list.find(t => t.id === ui.partEdit), all = list.reduce((a, t) => a + t.amount, 0); let sum = 0;
    return `<h3>Loan Amount Disbursement Details</h3>
      <div class="fields"><label>Date received or expected<input form="partForm" name="date" type="date" required value="${ed ? ed.date : ''}"></label>
        <label>Amount<input form="partForm" name="amount" type="number" min="1" step="0.01" required value="${ed ? ed.amount : ''}"></label>
        <div class="row wide" style="margin:0;flex-wrap:nowrap"><button form="partForm">${ed ? 'Save disbursement' : 'Add disbursement'}</button>${ed ? '<button type="button" class="link" data-act="cancelPart">Cancel</button>' : ''}</div></div>
      <p class="err" role="alert" id="partErr"></p>
      <div class="scroll" tabindex="0"><table><thead><tr><th class="n">No.</th><th>Date</th><th class="n">Amount</th><th class="n">Running total</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((t, i) => { const fut = E.toDay(t.date) > today; sum += t.amount; return `<tr class="${t === ed ? 'on' : fut ? 'proj' : ''}"><td class="n">${i + 1}</td><td>${date(t.date)}</td><td class="n">${money(t.amount, t.amount % 1 ? 2 : 0)}</td><td class="n">${money(sum, sum % 1 ? 2 : 0)}</td><td>${t.opening ? 'Opening balance' : fut ? 'Expected' : 'Received'}</td><td class="act"><button type="button" class="link" data-act="editPart" data-id="${t.id}" aria-label="Edit disbursement ${i + 1}">Edit</button>${list.length > 1 ? `<button type="button" class="link" data-act="delPart" data-id="${t.id}" aria-label="Delete disbursement ${i + 1}">Delete</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="6">No disbursements recorded.</td></tr>'}
      </tbody>${list.length ? `<tfoot><tr><td colspan="2">${plural(list.length, 'disbursement')}</td><td class="n">${money(all, all % 1 ? 2 : 0)}</td><td colspan="3"></td></tr></tfoot>` : ''}</table></div>
      <p class="hint" style="margin-top:12px">Each disbursement is saved as soon as you add it. An amount with a future date counts in the forecast from that day.</p>`;
  }
  function partProblem(dates) {
    const paid = loan().ledger.filter(t => ['EMI', 'EXTRA', 'PREEMI'].includes(t.type)).map(t => t.date).sort()[0];
    return paid && dates.sort()[0] > paid ? `The first disbursement cannot be dated after your first payment on ${date(paid)}.` : '';
  }
  function keepDetails(fn) {
    const typed = [...$('#setForm').elements].filter(x => x.name).map(x => [x.name, x.value]), open = $('#setForm details').open;
    fn(); $('#setForm details').open = open; typed.forEach(([n, v]) => { $('#setForm').elements[n].value = v; });
  }
  PAGES.settings = () => `<h1>Settings</h1><form id="partForm"></form>
    <form class="sheet" id="setForm"><h2>Loan details</h2><div style="height:12px"></div>${loanFields(loan().settings, false)}<p class="err" role="alert"></p><div class="row"><button class="primary">Save details</button></div>
      <p class="hint" style="margin-top:14px">Not sure of the interest method? Enter a few months of interest from your statement under Completed payments, then try each method until Interest check agrees.</p></form>
    <section class="sheet"><h2>Backup</h2><p>Your data is only in this browser. Download a backup to keep it safe or to move it to another device.</p><div class="row"><button class="primary" data-act="backup">Download backup</button><button data-act="restore">Restore a backup</button></div></section>
    <section class="sheet"><h2>Delete this loan</h2><p>Removes ${esc(loan().name)} and its history from this browser.</p><button class="danger" data-act="delLoan">Delete loan</button></section>`;

  /* ---------- exports ---------- */
  function csvAll(rows) { return S.toCSV([['Date', 'Type', 'Amount', 'Note', 'EMI no.', 'Rate %', 'Balance', 'Status'], ...rows.map(r => [E.toISO(r.day), E.TYPES[r.type].label, r.amount, r.note, r.emiNo || '', r.rate, r.balance, r.future ? 'Projected' : r.auto ? 'Estimated' : 'Completed'])]); }
  const script = src => new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = no; document.head.append(e); });
  async function pdf() {
    await script('vendor/jspdf.umd.min.js'); await script('vendor/jspdf.plugin.autotable.min.js');
    const l = loan(), s = sim(), doc = new window.jspdf.jsPDF(), m = v => isFinite(v) ? cur() + ' ' + new Intl.NumberFormat(loc(), { maximumFractionDigits: 0 }).format(v) : 'No limit', plain = t => t.replace(/[^\x20-\x7e]/g, '?');
    doc.setFontSize(16); doc.text(plain(l.name), 14, 16); doc.setFontSize(10); doc.text(`Loan statement and forecast, prepared ${date(today)}`, 14, 22);
    doc.autoTable({ startY: 27, theme: 'plain', styles: { fontSize: 9, cellPadding: 1.2 }, body: [['Outstanding today', m(s.balanceToday), 'Interest still to pay', m(s.status === 'never' ? Infinity : s.future.INT)], ['Paid so far', m(s.past.paid), 'Interest charged so far', m(s.past.INT)], ['Current rate', pc(s.rateToday), 'EMI', m(l.settings.emi)], ['EMIs paid', String(s.past.count.EMI), 'Closes', date(s.payoff)]] });
    const num = v => new Intl.NumberFormat(loc(), { maximumFractionDigits: 2 }).format(v);
    doc.autoTable({ startY: doc.lastAutoTable.finalY + 5, theme: 'grid', headStyles: { fillColor: [27, 32, 84] }, styles: { fontSize: 8, cellPadding: 1.4 }, columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
      head: [['Date', 'Entry', 'Rate', 'Amount', 'Balance', 'Status']], body: s.rows.map(r => [date(r.day), E.TYPES[r.type].label + (r.emiNo ? ' ' + r.emiNo : ''), pc(r.rate), (E.TYPES[r.type].sign > 0 ? '+' : '-') + num(r.amount), num(r.balance), r.future ? 'Projected' : r.auto ? 'Estimated' : 'Completed']) });
    doc.save(slug() + '-statement.pdf');
  }
  function pickFile(accept, then) { const f = $('#file'); f.accept = accept; f.value = ''; f.onchange = async () => { if (f.files[0]) try { then(await f.files[0].text()); } catch (e) { toast(e instanceof SyntaxError ? 'That file is not a valid backup.' : e.message); } }; f.click(); }
  const addLoan = l => { state.loans.push(l); state.activeId = l.id; };
  const go = to => { if (location.hash === '#' + to) render(); else location.hash = to; };

  /* ---------- restore ---------- */
  // A loan whose name is already used gets the next free number: "Home loan (2)", "Home loan (3)"
  function nameLoans(ls) {
    const used = new Set(state.loans.map(l => l.name.toLowerCase()));
    return ls.map(l => {
      const old = l.name, base = old.replace(/ \(\d+\)$/, '').slice(0, 54);
      for (let n = 2; used.has(l.name.toLowerCase()); n++) l.name = `${base} (${n})`;
      used.add(l.name.toLowerCase());
      return { loan: l, old };
    });
  }
  function addRestored(ls) {
    const before = JSON.stringify(state);
    ls.forEach(x => state.loans.push(x.loan)); state.activeId = ls[0].loan.id;
    ui.edit = ui.draft = ui.rateEdit = null;
    go('overview'); commit(ls.length === 1 ? `Restored as ${ls[0].loan.name}` : `${ls.length} loans restored`, before);
  }
  let found = [];
  function chooseLoans(ls) {
    found = ls;
    const box = document.createElement('dialog'); box.id = 'restoreBox'; box.setAttribute('aria-labelledby', 'restoreTitle');
    box.innerHTML = `<form id="restoreForm"><h2 id="restoreTitle">Choose loans to restore</h2><p class="hint">This backup has ${ls.length} loans.</p>
      <div class="picks">${ls.map((x, i) => { const l = x.loan, c = l.settings.currency, amt = new Intl.NumberFormat(c === 'INR' ? 'en-IN' : 'en', { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(E.simulate(l, { today }).balanceToday);
        return `<label class="pick"><input type="checkbox" name="pick" value="${i}"><span><strong>${esc(x.old)}</strong><small>${amt} outstanding, ${l.ledger.length} ${l.ledger.length === 1 ? 'entry' : 'entries'}</small>${l.name !== x.old ? `<small class="same">Name already used. Will be added as ${esc(l.name)}</small>` : ''}</span></label>`; }).join('')}</div>
      <p class="err" role="alert"></p><div class="row"><button class="primary">Restore selected</button><button type="button" data-act="closeRestore">Cancel</button></div></form>`;
    box.addEventListener('close', () => { box.remove(); found = []; });
    document.body.append(box); box.showModal();
  }

  /* ---------- actions ---------- */
  const ACT = {
    go: b => go(b.dataset.to),
    undo: () => { if (undo) { state = JSON.parse(undo); undo = null; commit('Change undone'); } },
    theme: () => { state.theme = isDark() ? 'light' : 'dark'; document.documentElement.dataset.theme = state.theme; S.save(state); $('#theme').setAttribute('aria-checked', isDark()); const t = location.hash.slice(1) || 'overview'; if (loan() && AFTER[t]) AFTER[t](); },
    sample: () => { addLoan(S.sample(today)); memo = {}; S.save(state); go('overview'); render(); },
    // restore: () => pickFile('.json,application/json', t => { const ls = S.parseBackup(t); const before = JSON.stringify(state); ls.forEach(l => state.loans.push(l)); state.activeId = ls[0].id; go('overview'); commit(`${plural(ls.length, 'loan')} restored`, before); }),
    restore: () => pickFile('.json,application/json', t => { const ls = nameLoans(S.parseBackup(t)); if (ls.length === 1) addRestored(ls); else chooseLoans(ls); }),
    closeRestore: () => $('#restoreBox').close(),
    backup: () => download(`loan-backup-${isoToday()}.json`, S.backup(state.loans), 'application/json'),
    delLoan: () => { change(`${loan().name} deleted`, l => { state.loans = state.loans.filter(x => x !== l); state.activeId = state.loans.length ? state.loans[0].id : null; }); go('overview'); },
    payDues: () => { const d = dues(); change(`${plural(d.length, 'payment')} recorded`, l => { for (const x of d) { l.ledger.push({ id: S.uid(), date: x.date, type: x.type, amount: x.amount, note: x.note || '' }); if (x.kind === 'once') l.plan.once = l.plan.once.filter(o => o.id !== x.id); if (x.kind === 'recurring') l.plan.recurring.find(r => r.id === x.id).doneTo = x.date; } }); },
    edit: b => { ui.edit = b.dataset.id; ui.draft = null; render(); $('#payForm').scrollIntoView(); $('#payForm [name=amount]').focus(); },
    actual: b => { ui.edit = null; ui.draft = { date: E.toISO(+b.dataset.day), type: 'INT', amount: b.dataset.amount, note: '' }; render(); $('#payForm').scrollIntoView(); $('#payForm [name=amount]').focus(); },
    editPart: b => { keepDetails(() => { ui.partEdit = b.dataset.id; render(); }); $('[form=partForm][name=amount]').focus(); },
    cancelPart: () => keepDetails(() => { ui.partEdit = null; render(); }),
    delPart: b => {
      const msg = partProblem(partList().filter(t => t.id !== b.dataset.id).map(t => t.date));
      if (msg) return toast(msg);
      keepDetails(() => { if (ui.partEdit === b.dataset.id) ui.partEdit = null; change('Disbursement deleted', l => { l.ledger = l.ledger.filter(t => t.id !== b.dataset.id); }); });
    },
    cancelEdit: () => { ui.edit = ui.draft = null; render(); },
    del: b => change('Entry deleted', l => { l.ledger = l.ledger.filter(t => t.id !== b.dataset.id); if (ui.edit === b.dataset.id) ui.edit = null; }),
    delOnce: b => change('Planned payment deleted', l => { l.plan.once = l.plan.once.filter(t => t.id !== b.dataset.id); }),
    delRec: b => change('Planned payment deleted', l => { l.plan.recurring = l.plan.recurring.filter(t => t.id !== b.dataset.id); }),
    editRate: b => { ui.rateEdit = b.dataset.id; render(); $('#rateForm [name=rate]').focus(); },
    cancelRate: () => { ui.rateEdit = null; render(); },
    delRate: b => change('Rate deleted', l => { l.rates = l.rates.filter(r => r.id !== b.dataset.id); ui.rateEdit = null; }),
    csvLedger: () => download(slug() + '-completed.csv', csvAll(sim().rows.filter(r => !r.future && !r.auto)), 'text/csv'),
    csvAll: () => download(slug() + '-schedule.csv', csvAll(sim().rows), 'text/csv'),
    csvPivot: () => { const d = pivotData(); download(slug() + '-report.csv', S.toCSV([d.head, ...d.body.map(r => r.cells), d.foot].map(r => r.map(v => typeof v === 'number' ? Math.round(v * 100) / 100 : v))), 'text/csv'); },
    csvTemplate: () => download('payments-template.csv', S.toCSV([['Date', 'Type', 'Amount', 'Note'], ...TYPE_OPTS.map(([k, t], i) => [`2025-0${i + 1}-05`, t, 1000, 'Example, replace me'])]), 'text/csv'),
    importCsv: () => pickFile('.csv,text/csv', t => {
      const r = S.parseCSV(t), have = new Set(loan().ledger.map(x => x.date + x.type + x.amount)), fresh = r.good.filter(x => !have.has(x.date + x.type + x.amount) && E.toDay(x.date) <= today), skip = r.good.length - fresh.length;
      const tail = (skip ? ` ${skip} skipped (already recorded or in the future).` : '') + (r.bad.length ? ` Could not read line ${r.bad.slice(0, 5).join(', ')}${r.bad.length > 5 ? ' and more' : ''}.` : '');
      if (!fresh.length) return toast('Nothing imported.' + (tail || ' The file has no entries; use the CSV template.'));
      change(`${plural(fresh.length, 'entry').replace('entrys', 'entries')} imported.` + tail, l => l.ledger.push(...fresh));
    }),
    pdf: () => pdf().catch(() => toast('The PDF could not be created. Reload the page and try again.')),
    resetWhat: () => { ui.what = null; render(); },
    applyWhat: () => { const w = what(), day = loan().settings.emiDay, p = E.parts(today); let f = E.nthOfMonth(p.y, p.m, day); if (f <= today) f = E.nthOfMonth(p.y, p.m + 1, day);
      change('Added to your plan', l => { if (w.extra > 0) l.plan.recurring.push({ id: S.uid(), from: E.toISO(f), until: '', doneTo: '', every: 1, amount: w.extra, note: '' }); if (w.lump > 0 && E.validDate(w.lumpDate)) l.plan.once.push({ id: S.uid(), date: w.lumpDate, amount: w.lump, note: '' }); }); }
  };
  document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) ACT[b.dataset.act](b); });

  const FORMS = {
    restoreForm: () => {
      const ls = [...document.querySelectorAll('#restoreForm [name=pick]:checked')].map(c => found[+c.value]);
      if (!ls.length) return 'Select at least one loan.';
      $('#restoreBox').close(); addRestored(ls);
    },
    newLoan: f => {
      const amount = +f.amount.value, rate = +f.rate.value, s = readSettings(f);
      if (!s.emi) { if (!+f.tenure.value) return 'Enter the EMI, or the tenure so it can be worked out.'; s.emi = Math.ceil(E.emiFor(amount, rate, +f.tenure.value)); }
      if (s.emi <= amount * rate / 1200) return `An EMI of ${s.emi} does not cover the first month's interest of about ${Math.round(amount * rate / 1200)}. Enter a higher EMI.`;
      addLoan(S.cleanLoan({ name: f.name.value, settings: s, rates: [{ from: f.start.value, rate }], ledger: [{ date: f.start.value, type: 'DISB', amount, note: f.kind.value === 'opening' ? 'Opening balance' : 'Opening amount', opening: f.kind.value === 'opening' }] }));
      go('overview'); commit('Loan added');
    },
    setForm: f => { change('Details saved', l => { l.name = f.name.value.trim() || l.name; l.settings = Object.assign({}, S.cleanLoan({ settings: readSettings(f) }).settings); l.sample = false; }); },
    partForm: f => {
      const v = { date: f.date.value, amount: +f.amount.value }, ed = partList().find(t => t.id === ui.partEdit);
      const msg = partProblem([...partList().filter(t => t !== ed).map(t => t.date), v.date]);
      $('#partErr').textContent = msg; if (msg) return;
      keepDetails(() => { ui.partEdit = null; change(ed ? 'Disbursement saved' : 'Disbursement added', l => { if (ed) Object.assign(ed, v); else l.ledger.push({ id: S.uid(), type: 'DISB', note: '', ...v }); }); });
    },
    payForm: f => {
      const t = { date: f.date.value, type: f.type.value, amount: +f.amount.value, note: f.note.value.trim() };
      if (E.toDay(t.date) > today && t.type !== 'DISB') return 'That date is in the future. Add it under Upcoming instead.';
      const id = ui.edit; ui.edit = ui.draft = null;
      change(id ? 'Entry saved' : 'Entry recorded', l => { const x = l.ledger.find(y => y.id === id); if (x) Object.assign(x, t); else l.ledger.push(Object.assign({ id: S.uid() }, t)); });
    },
    planForm: f => { const every = +f.every.value; change('Added to your plan', l => { if (every) l.plan.recurring.push({ id: S.uid(), from: f.date.value, until: f.until.value, doneTo: '', every, amount: +f.amount.value, note: f.note.value.trim() }); else l.plan.once.push({ id: S.uid(), date: f.date.value, amount: +f.amount.value, note: f.note.value.trim() }); }); },
    stepForm: f => { change('Yearly increase saved', l => { l.plan.stepUp = +f.pct.value > 0 ? { pct: +f.pct.value, month: +f.month.value } : null; }); },
    rateForm: f => {
      const l = loan(); if (l.rates.some(r => r.from === f.from.value && r.id !== ui.rateEdit)) return 'There is already a rate from that date. Edit that line instead.';
      const v = { from: f.from.value, rate: +f.rate.value, emi: +f.emi.value || null }, id = ui.rateEdit; ui.rateEdit = null;
      change(id ? 'Rate saved' : 'Rate added', x => { const r = x.rates.find(y => y.id === id); if (r) Object.assign(r, v); else x.rates.push(Object.assign({ id: S.uid() }, v)); if (v.emi && E.toDay(v.from) <= today && !x.rates.some(y => y.from > v.from && y.emi && E.toDay(y.from) <= today)) x.settings.emi = v.emi; });
    },
    goalForm: f => { const t = E.toDay(f.goal.value), x = E.extraForDate(loan(), today, t); what().goal = f.goal.value;
      if (x === null) $('#goalOut').textContent = 'That date is too soon: there is no EMI before it to pay the balance with.';
      else if (x === 0) $('#goalOut').textContent = `Your current plan already finishes by then (${date(sim().payoff)}).`;
      else { const n = E.simulate(loan(), { today, extraMonthly: x }), d = sim().future.INT - n.future.INT; $('#goalOut').innerHTML = `Pay <strong>${money(x)}</strong> extra with every EMI to finish by ${date(n.payoff)}.${sim().status === 'open' ? ` That saves ${money(d)} of interest.` : ''}`; } },
    pivotForm: () => {}, whatForm: () => {}
  };
  document.addEventListener('submit', e => { e.preventDefault(); const f = e.target, msg = FORMS[f.id](f.elements); if (msg) (f.querySelector('.err') || $('#rateErr') || {}).textContent = msg; });
  document.addEventListener('input', e => { const f = e.target.form; if (f && f.id === 'whatForm') { const w = what(), n = e.target.name; w[n] = n === 'lumpDate' ? e.target.value : +e.target.value || 0; drawWhat(); } });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'loanPick') { if (t.value === '+') { t.value = state.activeId; return go('new'); } state.activeId = t.value; ui.edit = ui.draft = ui.rateEdit = null; memo = {}; ui.what = null; S.save(state); render(); }
    else if (t.id === 'filter') { ui.filter = t.value; render(); } else if (t.id === 'view') { ui.view = t.value; render(); }
    else if (t.form && t.form.id === 'pivotForm') { ui.pivot[t.name] = t.value; t.form.elements.measure.disabled = ui.pivot.across === 'measures'; drawPivot(); }
    else if (t.form && t.form.id === 'payForm' && t.name === 'type' && !ui.edit) { const a = t.form.elements.amount; if (t.value === 'EMI') a.value = loan().settings.emi; else if (+a.value === loan().settings.emi) a.value = ''; }
  });

  /* month tooltips */
  const hideTip = () => { $('#tip').hidden = true; };
  document.addEventListener('pointerover', e => { const m = e.target.closest('[data-tip]'), t = $('#tip'); if (!m) return hideTip(); t.textContent = m.dataset.tip; t.hidden = false; const r = m.getBoundingClientRect(), w = t.offsetWidth, h = t.offsetHeight; t.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px'; t.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + 'px'; });
  addEventListener('scroll', hideTip, { passive: true });
  addEventListener('hashchange', () => { ui.edit = ui.draft = ui.rateEdit = null; render(); scrollTo(0, 0); $('#main').focus({ preventScroll: true }); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && now() !== today) { today = now(); memo = {}; render(); } });
  // keep two open tabs from overwriting each other
  addEventListener('storage', e => { if (e.key === 'loan-scheduler') { state = S.load(); memo = {}; render(); } });
  render();
})();
