/* Chart.js wrappers. Colours come from CSS so light and dark each use their own steps. */
(function () {
  'use strict';
  const live = {};
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function base(money, compact, o) {
    o = o || {};
    const grid = css('--rule-soft'), ink = css('--ink-2');
    Chart.defaults.font.family = "'Geologica', 'Segoe UI', sans-serif"; Chart.defaults.font.size = 13; Chart.defaults.color = ink;
    return {
      responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: o.legend !== false, position: 'top', align: 'start', labels: { boxWidth: 9, boxHeight: 9, padding: 18, usePointStyle: true, pointStyle: 'circle', generateLabels: ch => Chart.defaults.plugins.legend.labels.generateLabels(ch).map((l, i) => { const d = ch.data.datasets[i]; l.fillStyle = l.strokeStyle = d.borderColor && d.type === 'line' ? d.borderColor : d.backgroundColor; l.lineDash = []; return l; }) } },
        tooltip: { backgroundColor: css('--ink'), titleColor: css('--paper'), bodyColor: css('--paper'), footerColor: css('--paper'), padding: 12, cornerRadius: 12, usePointStyle: true, boxPadding: 4,
          callbacks: { label: c => c.parsed.y == null ? null : `${c.dataset.label}: ${(o.fmt || money)(c.parsed.y)}`, footer: o.footer } }
      },
      scales: {
        x: { stacked: !!o.stacked, grid: { display: false }, border: { color: css('--rule') }, ticks: { autoSkip: true, maxRotation: 0, autoSkipPadding: 18 } },
        y: { stacked: !!o.stacked, beginAtZero: o.zero !== false, grid: { color: grid }, border: { display: false }, ticks: { callback: v => (o.fmt ? o.fmt(v) : compact(v)), maxTicksLimit: 6 } }
      }
    };
  }
  function draw(id, config) {
    if (live[id]) { live[id].destroy(); delete live[id]; }
    const el = document.getElementById(id); if (!el) return;
    live[id] = new Chart(el, config);
  }
  // soft fill under a line, strongest at the top
  const fade = color => ctx => {
    const a = ctx.chart.chartArea; if (!a) return 'transparent';
    const g = ctx.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
    g.addColorStop(0, color + '38'); g.addColorStop(1, color + '00'); return g;
  };
  const clear = () => { for (const k in live) { live[k].destroy(); delete live[k]; } };
  const line = (label, data, color, extra) => Object.assign({ type: 'line', label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: 0 }, extra);
  const bar = (label, data, color, extra) => Object.assign({ type: 'bar', label, data, backgroundColor: color, maxBarThickness: 26, borderRadius: 4, borderColor: css('--paper'), borderWidth: { top: 1 }, borderSkipped: 'start' }, extra);
  window.Charts = { css, fade, base, draw, clear, line, bar };
})();
