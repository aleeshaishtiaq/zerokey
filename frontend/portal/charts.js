import { esc, fmt } from './ui.js';

const W = 640;

function niceMax(value) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value / 4) * power;
  return Math.ceil(value / step) * step;
}

function shortMoney(value) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1000) return `${Math.round(value / 1000)}k`;
  return String(Math.round(value));
}

/** Two-series line chart (billed vs collected) that draws itself in. */
export function revenueChart(rows) {
  const H = 240;
  const pad = { l: 44, r: 12, t: 16, b: 30 };
  const max = niceMax(Math.max(...rows.flatMap((r) => [r.billed, r.collected]), 1));
  const x = (i) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(rows.length - 1, 1);
  const y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const path = (key) => rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r[key]).toFixed(1)}`).join(' ');
  const area = `${path('collected')} L${x(rows.length - 1)},${H - pad.b} L${x(0)},${H - pad.b} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => max * t);
  return `<svg class="chart chart-line" viewBox="0 0 ${W} ${H}" role="img" aria-label="Billed and collected revenue for the last ${rows.length} months">
    <defs><linearGradient id="rev-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--brand)" stop-opacity=".22"/><stop offset="1" stop-color="var(--brand)" stop-opacity="0"/></linearGradient></defs>
    ${ticks.map((t) => `<g class="grid"><line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/><text x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end">${shortMoney(t)}</text></g>`).join('')}
    ${rows.map((r, i) => `<text class="axis" x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(r.month.split(' ')[0])}</text>`).join('')}
    <path class="area" d="${area}" fill="url(#rev-fill)"/>
    <path class="line line-billed" d="${path('billed')}" pathLength="1"/>
    <path class="line line-collected" d="${path('collected')}" pathLength="1"/>
    ${rows.map((r, i) => `<g class="dot-group"><circle class="dot dot-collected" cx="${x(i)}" cy="${y(r.collected)}" r="4" style="--i:${i}"><title>${esc(r.month)}: collected ${fmt.money(r.collected)}, billed ${fmt.money(r.billed)}</title></circle></g>`).join('')}
  </svg>`;
}

/** Vertical bars, one per day. */
export function barChart(rows, { valueKey, labelKey, unit = '', label }) {
  const H = 200;
  const pad = { l: 36, r: 8, t: 12, b: 26 };
  const max = niceMax(Math.max(...rows.map((r) => r[valueKey]), 1));
  const band = (W - pad.l - pad.r) / rows.length;
  const barW = Math.max(6, band * 0.56);
  return `<svg class="chart chart-bars" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    ${[0, 0.5, 1].map((t) => `<g class="grid"><line x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + (1 - t) * (H - pad.t - pad.b)}" y2="${pad.t + (1 - t) * (H - pad.t - pad.b)}"/><text x="${pad.l - 6}" y="${pad.t + (1 - t) * (H - pad.t - pad.b) + 4}" text-anchor="end">${shortMoney(max * t)}</text></g>`).join('')}
    ${rows.map((r, i) => {
    const h = (r[valueKey] / max) * (H - pad.t - pad.b);
    const bx = pad.l + i * band + (band - barW) / 2;
    return `<g><rect class="bar" x="${bx.toFixed(1)}" y="${(H - pad.b - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(h, 0).toFixed(1)}" rx="3" style="--i:${i}"><title>${esc(r[labelKey])}: ${r[valueKey]} ${unit}</title></rect>
      ${i % 2 === 0 ? `<text class="axis" x="${(bx + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(String(r[labelKey]).slice(8, 10))}</text>` : ''}</g>`;
  }).join('')}
  </svg>`;
}

/** Ring chart with a legend. ``items`` = [{label, value, tone}] */
export function donut(items, { label, centre }) {
  const total = items.reduce((sum, item) => sum + item.value, 0) || 1;
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = items.map((item, i) => {
    const length = (item.value / total) * c;
    const arc = `<circle class="arc seg-${item.tone}" r="${r}" cx="70" cy="70" stroke-dasharray="${length.toFixed(2)} ${(c - length).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" style="--i:${i}"><title>${esc(item.label)}: ${item.value}</title></circle>`;
    offset += length;
    return arc;
  }).join('');
  return `<div class="donut-wrap"><svg class="chart chart-donut" viewBox="0 0 140 140" role="img" aria-label="${esc(label)}">
      <circle class="arc-track" r="${r}" cx="70" cy="70"/>${arcs}
      <text x="70" y="68" text-anchor="middle" class="donut-value">${esc(centre.value)}</text>
      <text x="70" y="86" text-anchor="middle" class="donut-label">${esc(centre.label)}</text></svg>
    <ul class="legend">${items.map((item) => `<li><i class="seg-${item.tone}"></i><span>${esc(item.label)}</span><strong>${fmt.number(item.value)}</strong></li>`).join('')}</ul></div>`;
}

/** Horizontal bars with labels, for rankings. */
export function rankBars(items, { valueLabel = (v) => fmt.number(v) } = {}) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return `<ul class="rank-bars">${items.map((item, i) => `<li style="--i:${i}"><span class="rank-label">${esc(item.label)}</span>
    <span class="rank-track"><i style="--w:${((item.value / max) * 100).toFixed(1)}%"></i></span><strong>${valueLabel(item.value)}</strong></li>`).join('')}</ul>`;
}
