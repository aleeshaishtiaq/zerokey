import { api } from '../api.js';
import { go, registerPage, setNavCount } from '../app.js';
import { barChart, donut, rankBars, revenueChart } from '../charts.js';
import { can, state } from '../state.js';
import { $, badge, confirmAction, countUp, errorMessage, esc, fmt, icon, toast } from '../ui.js';

const CITIES = ['Islamabad', 'Rawalpindi', 'Lahore', 'Karachi'];

function greeting() {
  const hour = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Karachi' }));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/* A line-drawn skyline per city; each network device is a node on a roof. */
function skyline(devicesByCity) {
  const width = 560;
  const base = 196;
  const slot = width / CITIES.length;
  const cores = [];
  const clusters = CITIES.map((city, ci) => {
    const devices = devicesByCity[city] || [];
    const x0 = ci * slot + 18;
    const heights = [70, 112, 88, 136, 64].map((h, i) => h - ((ci * 13 + i * 7) % 28));
    const widths = [22, 26, 20, 28, 18];
    let x = x0;
    const towers = heights.map((h, i) => {
      const tower = { x, w: widths[i], h };
      x += widths[i] + 4;
      return tower;
    });
    const roofs = towers.map((t) => ({ x: t.x + t.w / 2, y: base - t.h }));
    const nodes = devices.slice(0, roofs.length).map((device, i) => ({ ...roofs[[3, 1, 2, 0, 4][i]], device }));
    const core = roofs[3];
    cores.push(core);
    const online = devices.filter((d) => d.status === 'online').length;
    const down = devices.length - online;
    return `<g class="city" style="--c:${ci}">
      ${towers.map((t) => `<path class="tower" d="M${t.x} ${base}V${base - t.h}h${t.w}V${base}"/>${Array.from({ length: Math.floor(t.h / 18) }, (_, k) => `<path class="window" d="M${t.x + 5} ${base - t.h + 12 + k * 18}h${t.w - 10}"/>`).join('')}`).join('')}
      ${nodes.map((n) => `<circle class="node node-${n.device.status}" cx="${n.x}" cy="${n.y - 6}" r="4.5"><title>${esc(n.device.name)}: ${esc(n.device.status)}</title></circle>`).join('')}
      <text class="city-name" x="${x0}" y="${base + 20}">${esc(city)}</text>
      <text class="city-meta" x="${x0}" y="${base + 36}">${devices.length ? `${online} up${down ? `, ${down} down` : ''}` : 'No devices'}</text>
    </g>`;
  });
  const fibres = cores.slice(1).map((core, i) => {
    const prev = cores[i];
    const mid = (prev.x + core.x) / 2;
    return `<path class="fibre" d="M${prev.x} ${prev.y - 6}Q${mid} ${Math.min(prev.y, core.y) - 46} ${core.x} ${core.y - 6}" style="--f:${i}"/>`;
  }).join('');
  return `<svg class="hero-skyline" viewBox="0 0 ${width} 240" role="img" aria-label="Network devices by city">
    <path class="ground" d="M0 ${base}H${width}"/>${fibres}${clusters.join('')}</svg>`;
}

function kpi(id, label, iconName, foot, tone = '') {
  return `<article class="kpi ${tone}"><div class="kpi-head"><span>${esc(label)}</span>${icon(iconName)}</div><strong class="kpi-value" id="${id}">0</strong><p class="kpi-foot">${foot}</p></article>`;
}

async function render({ isCurrent }) {
  const body = $('#dashboard-body');
  const hero = $('#dashboard-hero');
  if (!body.dataset.ready) {
    body.innerHTML = `<div class="kpi-grid">${Array.from({ length: 6 }, () => '<article class="kpi"><span class="skeleton wide"></span><span class="skeleton tall"></span></article>').join('')}</div>`;
  }
  const [data, devices] = await Promise.all([
    api.get('/dashboard'),
    api.get('/devices', { page_size: 100 }),
  ]);
  if (!isCurrent()) return;
  const areaCity = Object.fromEntries(state.lookups.areas.map((a) => [a.id, a.city]));
  const byCity = {};
  for (const device of devices.items) {
    const city = areaCity[device.area_id];
    if (city) (byCity[city] ||= []).push(device);
  }
  const k = data.kpis;
  const firstName = state.me.name.split(' ')[0];
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Karachi' });
  hero.innerHTML = `<div class="hero-copy">
      <p class="hero-date">${esc(today)}</p>
      <h1>${greeting()}, ${esc(firstName)}</h1>
      <p class="hero-lede">${k.customers.active || 0} connections are active and ${fmt.number(k.online_sessions)} are online right now.</p>
      <div class="hero-stats">
        <div><strong>${fmt.money(k.collected_this_month)}</strong><span>collected this month</span></div>
        <div><strong>${k.active_alerts}</strong><span>open network alert${k.active_alerts === 1 ? '' : 's'}</span></div>
        <div><strong>${k.jobs_today}</strong><span>field job${k.jobs_today === 1 ? '' : 's'} today</span></div>
      </div></div>
    <div class="hero-art">${skyline(byCity)}</div>`;

  const deviceTotal = Object.values(k.devices).reduce((a, b) => a + b, 0);
  body.dataset.ready = '1';
  body.innerHTML = `
    <div class="kpi-grid">
      ${kpi('kpi-active', 'Active customers', 'customers', `<b>+${k.new_this_month}</b> joined this month`)}
      ${kpi('kpi-collected', 'Collected this month', 'cash', k.collection_rate === null ? 'No bills issued yet' : `<b>${k.collection_rate}%</b> of ${fmt.money(k.billed_this_month)} billed`)}
      ${kpi('kpi-outstanding', 'Outstanding dues', 'billing', `<a href="#/billing?tab=invoices&overdue=1">See overdue invoices</a>`, k.outstanding > 0 ? 'tone-warn' : '')}
      ${kpi('kpi-tickets', 'Open complaints', 'tickets', k.sla_breached ? `<b class="bad">${k.sla_breached}</b> past their SLA` : 'All within SLA', k.sla_breached ? 'tone-bad' : '')}
      ${kpi('kpi-suspended', 'Suspended', 'pause', `${k.customers.pending || 0} waiting for installation`)}
      ${kpi('kpi-devices', 'Devices online', 'network', `${deviceTotal - (k.devices.online || 0)} of ${deviceTotal} need attention`, (k.devices.offline || 0) ? 'tone-bad' : '')}
    </div>
    <div class="dash-grid">
      <article class="panel span-2"><div class="panel-heading"><div><h2>Revenue, last six months</h2><p>Billed against collected, in rupees</p></div>
        <div class="legend-inline"><span><i class="key key-collected"></i>Collected</span><span><i class="key key-billed"></i>Billed</span></div></div>
        ${revenueChart(data.revenue)}</article>
      <article class="panel"><div class="panel-heading"><div><h2>Customers by status</h2><p>All accounts</p></div></div>
        ${donut([
    { label: 'Active', value: k.customers.active || 0, tone: 'ok' },
    { label: 'Pending', value: k.customers.pending || 0, tone: 'info' },
    { label: 'Suspended', value: k.customers.suspended || 0, tone: 'bad' },
    { label: 'Terminated', value: k.customers.terminated || 0, tone: 'mute' },
  ], { label: 'Customers by status', centre: { value: fmt.number(k.customers_total), label: 'accounts' } })}</article>
      <article class="panel span-2"><div class="panel-heading"><div><h2>Data used, last 14 days</h2><p>All active customers, in GB per day</p></div></div>
        ${barChart(data.usage, { valueKey: 'gb', labelKey: 'day', unit: 'GB', label: 'Data used per day in the last 14 days' })}</article>
      <article class="panel"><div class="panel-heading"><div><h2>Most popular packages</h2><p>Active and suspended subscribers</p></div><a class="text-link" href="#/packages">Packages</a></div>
        ${rankBars(data.by_package.slice(0, 6).map((p) => ({ label: p.package, value: p.count })))}
        <div class="city-split">${data.by_city.map((c) => `<span><strong>${fmt.number(c.count)}</strong>${esc(c.city)}</span>`).join('')}</div></article>
      <article class="panel"><div class="panel-heading"><div><h2>Latest payments</h2></div><a class="text-link" href="#/billing?tab=payments">All payments</a></div>
        <ul class="feed">${data.recent_payments.map((p) => `<li><a href="#/customers/${p.customer_id}"><span class="feed-main"><strong>${esc(p.customer)}</strong><small>${esc(p.receipt_no)} · ${esc(fmt.label(p.method))}</small></span><span class="feed-side"><strong>${fmt.money(p.amount)}</strong><small>${fmt.ago(p.received_at)}</small></span></a></li>`).join('') || '<li class="feed-empty">No payments yet.</li>'}</ul></article>
      <article class="panel"><div class="panel-heading"><div><h2>Open complaints</h2></div><a class="text-link" href="#/tickets">All complaints</a></div>
        <ul class="feed">${data.recent_tickets.map((t) => `<li><a href="#/tickets?open=${t.id}"><span class="feed-main"><strong>${esc(t.subject)}</strong><small>${esc(t.ticket_no)} · ${esc(t.customer || 'No customer')}</small></span><span class="feed-side">${badge(t.priority)}<small>${fmt.ago(t.created_at)}</small></span></a></li>`).join('') || '<li class="feed-empty">No open complaints.</li>'}</ul></article>
      <article class="panel"><div class="panel-heading"><div><h2>Network alerts</h2></div><a class="text-link" href="#/network">Open NOC</a></div>
        <ul class="feed">${data.alerts.map((a) => `<li><a href="#/network?tab=alerts"><span class="feed-main"><strong>${esc(a.message)}</strong><small>${esc(a.device || 'Network')}</small></span><span class="feed-side">${badge(a.severity)}<small>${fmt.ago(a.created_at)}</small></span></a></li>`).join('') || '<li class="feed-empty">No open alerts.</li>'}</ul></article>
    </div>`;
  countUp($('#kpi-active'), k.customers.active || 0);
  countUp($('#kpi-collected'), k.collected_this_month, { money: true });
  countUp($('#kpi-outstanding'), k.outstanding, { money: true });
  countUp($('#kpi-tickets'), k.open_tickets);
  countUp($('#kpi-suspended'), k.customers.suspended || 0);
  countUp($('#kpi-devices'), k.devices.online || 0);
  setNavCount('customer-nav-count', k.customers_total);
  setNavCount('ticket-nav-count', k.open_tickets);
  setNavCount('connection-nav-count', k.customers.pending || 0);
  setNavCount('alert-nav-count', k.active_alerts);
}

export async function exportCustomers() {
  if (!can('reports')) {
    toast('Your role cannot export customer data.', 'error');
    return;
  }
  const ok = await confirmAction({
    title: 'Export customer data',
    message: 'This downloads every customer with mobile number, city, package and balance as a CSV file. Keep the file private.',
    confirmLabel: 'Download CSV',
    tone: 'primary',
    sensitive: true,
  });
  if (!ok) return;
  try {
    await api.download('/reports/customers', { format: 'csv' }, 'tcl-customers.csv');
    toast('Customer CSV downloaded.');
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}

export function bindDashboard() {
  $('#overview-export').addEventListener('click', exportCustomers);
  $('#run-billing').addEventListener('click', () => runBilling(() => go('dashboard')));
}

export async function runBilling(after) {
  const ok = await confirmAction({
    title: 'Run billing now',
    message: 'Creates this month’s invoices that are still missing, adds late fees to overdue bills and suspends accounts that are long overdue (if auto-suspend is on in Settings).',
    confirmLabel: 'Run billing',
    tone: 'primary',
  });
  if (!ok) return;
  try {
    const result = await api.post('/billing/run');
    toast(`Billing done: ${result.invoices_created} invoices, ${result.late_fees_added} late fees, ${result.suspended} suspended.`);
    after?.();
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}

registerPage('dashboard', { section: 'section-overview', render });
