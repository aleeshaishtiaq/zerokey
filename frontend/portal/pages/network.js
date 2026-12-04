import { api } from '../api.js';
import { registerPage, setNavCount } from '../app.js';
import { applyPermissions, areaOptions, can, enumOptions, loadLookups } from '../state.js';
import {
  $, $$, ListView, badge, bindForm, closeDialog, confirmAction, errorMessage, esc, fmt, formHtml,
  icon, openDialog, tabs, toast,
} from '../ui.js';

const DEVICE_KINDS = [
  { value: 'olt', label: 'OLT' }, { value: 'router', label: 'Router' }, { value: 'switch', label: 'Switch' },
  { value: 'nas', label: 'NAS' }, { value: 'ap', label: 'Access point' },
];
let netList;
let netTab = 'devices';

function deviceFields(device) {
  return [
    { name: 'name', label: 'Device name', required: true, minLength: 2, maxLength: 120, autofocus: true, placeholder: 'ISB-OLT-04' },
    { name: 'kind', label: 'Type', type: 'select', required: true, options: DEVICE_KINDS },
    { name: 'ip_address', label: 'Management IP', required: true, pattern: 'ipv4', placeholder: '10.1.0.10' },
    { name: 'mac_address', label: 'MAC address', pattern: 'mac', mask: 'mac', placeholder: 'AA:BB:CC:DD:EE:FF' },
    { name: 'area_id', label: 'Area', type: 'select', numeric: true, options: areaOptions() },
    { name: 'status', label: 'Status', type: 'select', required: true, placeholder: false, options: enumOptions('device_statuses') },
    { name: 'vendor', label: 'Vendor', maxLength: 40, placeholder: 'Huawei, MikroTik…' },
    { name: 'model', label: 'Model', maxLength: 60 },
    { name: 'api_key', label: device?.api_key ? 'API key (saved; type to replace)' : 'API key', type: 'password', maxLength: 200, full: true, sensitive: true, autocomplete: 'new-password', hint: 'Stored encrypted and never shown again' },
  ];
}

function deviceForm(device) {
  const fields = deviceFields(device);
  const root = openDialog({
    title: device ? `Edit ${device.name}` : 'Add network device',
    body: formHtml('device-form', fields, { ...(device || {}), api_key: '' }),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="device-form">${device ? 'Save device' : 'Add device'}</button>`,
  });
  bindForm($('#device-form', root), fields, async (data) => {
    const body = { ...data };
    if (!body.api_key) delete body.api_key;
    if (device) await api.patch(`/devices/${device.id}`, body);
    else await api.post('/devices', body);
    closeDialog();
    toast(device ? 'Device saved.' : 'Device added.');
    loadLookups();
    renderNetwork({ query: new URLSearchParams(`tab=${netTab}`) });
  });
}

function poolForm() {
  const fields = [
    { name: 'name', label: 'Pool name', required: true, minLength: 2, maxLength: 120, autofocus: true, placeholder: 'Lahore residential' },
    { name: 'network', label: 'Network (CIDR)', required: true, pattern: 'cidr', placeholder: '100.70.0.0/22' },
    { name: 'gateway', label: 'Gateway', required: true, pattern: 'ipv4', placeholder: '100.70.0.1' },
    { name: 'area_id', label: 'Area', type: 'select', numeric: true, options: areaOptions() },
  ];
  const root = openDialog({
    title: 'New IP pool',
    body: formHtml('pool-form', fields),
    actions: '<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="pool-form">Create pool</button>',
  });
  bindForm($('#pool-form', root), fields, async (data) => {
    await api.post('/ip-pools', data);
    closeDialog();
    toast('IP pool created.');
    renderNetwork({ query: new URLSearchParams('tab=pools') });
  });
}

function alertForm() {
  const fields = [
    { name: 'device_id', label: 'Device', type: 'select', numeric: true, options: [] },
    { name: 'severity', label: 'Severity', type: 'select', required: true, options: enumOptions('severities') },
    { name: 'message', label: 'What is wrong', required: true, maxLength: 200, full: true, autofocus: true },
  ];
  return fields;
}

async function summaryStrip() {
  const s = await api.get('/network/summary');
  const total = Object.values(s.devices).reduce((a, b) => a + b, 0);
  const pct = s.ip_capacity ? Math.round((s.ip_used / s.ip_capacity) * 100) : 0;
  $('#net-summary').innerHTML = `
    <div><span>Devices online</span><strong>${s.devices.online || 0}<small> / ${total}</small></strong></div>
    <div class="${s.devices.degraded ? 'warn' : ''}"><span>Degraded</span><strong>${s.devices.degraded || 0}</strong></div>
    <div class="${s.devices.offline ? 'bad' : ''}"><span>Offline</span><strong>${s.devices.offline || 0}</strong></div>
    <div class="${s.alerts.critical ? 'bad' : ''}"><span>Open alerts</span><strong>${Object.values(s.alerts).reduce((a, b) => a + b, 0)}</strong></div>
    <div><span>Customers online</span><strong>${fmt.number(s.online_sessions)}</strong></div>
    <div><span>IP pool use</span><strong>${pct}%<small> of ${fmt.number(s.ip_capacity)}</small></strong></div>`;
  setNavCount('alert-nav-count', Object.values(s.alerts).reduce((a, b) => a + b, 0));
}

async function showTab(tab) {
  netTab = tab;
  const root = $('#net-list');
  if (tab === 'devices') {
    netList = new ListView(root, {
      searchLabel: 'Search name, IP, MAC or model',
      sort: 'name',
      empty: 'No devices yet. Add your routers, OLTs and NAS.',
      filters: [
        { name: 'status', label: 'Status', options: enumOptions('device_statuses') },
        { name: 'kind', label: 'Type', options: DEVICE_KINDS },
        { name: 'area_id', label: 'Area', options: areaOptions() },
      ],
      columns: [
        { label: 'Device', sort: 'name', render: (d) => `<span class="device-name"><i class="pulse pulse-${d.status}" aria-hidden="true"></i><span><strong>${esc(d.name)}</strong><small>${esc([d.vendor, d.model].filter(Boolean).join(' ') || '—')}</small></span></span>` },
        { label: 'Type', sort: 'kind', render: (d) => esc(d.kind.toUpperCase()) },
        { label: 'IP / MAC', render: (d) => `${esc(d.ip_address)}<small class="sub">${esc(d.mac_address || '')}</small>` },
        { label: 'Area', render: (d) => esc(d.area || '—') },
        { label: 'CPU', sort: 'cpu_pct', render: (d) => `<span class="meter ${d.cpu_pct > 85 ? 'bad' : d.cpu_pct > 65 ? 'warn' : ''}"><i style="--w:${d.cpu_pct}%"></i></span><small class="sub">${d.cpu_pct}%</small>` },
        { label: 'Uptime', render: (d) => `${fmt.number(Math.floor(d.uptime_hours / 24))} d ${d.uptime_hours % 24} h` },
        { label: 'Status', sort: 'status', render: (d) => badge(d.status) },
        { label: 'Last seen', sort: 'last_seen_at', render: (d) => fmt.ago(d.last_seen_at) },
        { label: '', render: (d) => `<div class="row-actions"><button class="row-action" type="button" data-device-edit="${d.id}" data-perm="network" aria-label="Edit ${esc(d.name)}">${icon('edit')}</button><button class="row-action delete" type="button" data-device-delete="${d.id}" data-perm="delete" data-zerokey-sensitive aria-label="Delete ${esc(d.name)}">${icon('trash')}</button></div>` },
      ],
      load: (p) => api.get('/devices', p),
      onRows: (page, el) => {
        applyPermissions(el);
        $$('[data-device-edit]', el).forEach((b) => b.addEventListener('click', () => deviceForm(page.items.find((d) => d.id === Number(b.dataset.deviceEdit)))));
        $$('[data-device-delete]', el).forEach((b) => b.addEventListener('click', async () => {
          const device = page.items.find((d) => d.id === Number(b.dataset.deviceDelete));
          const ok = await confirmAction({ title: 'Delete device', message: `Delete <strong>${esc(device.name)}</strong> and its alerts?`, confirmLabel: 'Delete device', sensitive: true });
          if (!ok) return;
          try {
            await api.del(`/devices/${device.id}`);
            toast('Device deleted.');
            netList.refresh();
            summaryStrip();
          } catch (error) {
            toast(errorMessage(error), 'error');
          }
        }));
      },
    });
  } else if (tab === 'alerts') {
    netList = new ListView(root, {
      searchLabel: 'Search',
      empty: 'No alerts. The network is quiet.',
      filters: [
        { name: 'status', label: 'Status', options: [{ value: 'active', label: 'Not resolved' }, { value: 'open', label: 'Open' }, { value: 'acknowledged', label: 'Acknowledged' }, { value: 'resolved', label: 'Resolved' }], value: 'active' },
        { name: 'severity', label: 'Severity', options: enumOptions('severities') },
      ],
      columns: [
        { label: 'Severity', render: (a) => badge(a.severity) },
        { label: 'Alert', render: (a) => `<strong>${esc(a.message)}</strong><small class="sub">${esc(a.device || 'Network')}</small>` },
        { label: 'Raised', render: (a) => `${fmt.dateTime(a.created_at)}<small class="sub">${fmt.ago(a.created_at)}</small>` },
        { label: 'Status', render: (a) => badge(a.status) },
        { label: '', render: (a) => (a.status === 'resolved' ? `<span class="muted">${fmt.ago(a.resolved_at)}</span>` : `<div class="row-actions">${a.status === 'open' ? `<button class="button button-ghost button-small" type="button" data-alert="${a.id}" data-to="acknowledged" data-perm="network">Acknowledge</button>` : ''}<button class="button button-ghost button-small" type="button" data-alert="${a.id}" data-to="resolved" data-perm="network">${icon('check')}Resolve</button></div>`) },
      ],
      load: (p) => api.get('/alerts', p),
      onRows: (_, el) => {
        applyPermissions(el);
        $$('[data-alert]', el).forEach((b) => b.addEventListener('click', async () => {
          try {
            await api.patch(`/alerts/${b.dataset.alert}`, { status: b.dataset.to });
            toast(b.dataset.to === 'resolved' ? 'Alert resolved.' : 'Alert acknowledged.');
            netList.refresh();
            summaryStrip();
          } catch (error) {
            toast(errorMessage(error), 'error');
          }
        }));
      },
    });
  } else {
    root.innerHTML = '<span class="skeleton wide"></span>';
    const pools = await api.get('/ip-pools');
    root.innerHTML = `<div class="pool-head"><p>${pools.items.length} pool${pools.items.length === 1 ? '' : 's'}</p><button class="button button-ghost button-small" type="button" id="pool-new" data-perm="network">${icon('plus')}New pool</button></div>
      <div class="pool-grid">${pools.items.map((p) => {
    const pct = p.capacity ? Math.round((p.used / p.capacity) * 100) : 0;
    return `<article class="pool"><header><h3>${esc(p.name)}</h3><button class="row-action delete" type="button" data-pool-delete="${p.id}" data-perm="delete" data-zerokey-sensitive aria-label="Delete ${esc(p.name)}">${icon('trash')}</button></header>
          <p class="mono">${esc(p.network)}<span> via ${esc(p.gateway)}</span></p>
          <span class="meter ${pct > 85 ? 'bad' : pct > 65 ? 'warn' : ''}"><i style="--w:${pct}%"></i></span>
          <p class="pool-use"><strong>${fmt.number(p.used)}</strong> of ${fmt.number(p.capacity)} addresses used (${pct}%)${p.area ? `, ${esc(p.area)}` : ''}</p></article>`;
  }).join('') || '<p class="muted">No IP pools yet.</p>'}</div>`;
    applyPermissions(root);
    $('#pool-new', root)?.addEventListener('click', poolForm);
    $$('[data-pool-delete]', root).forEach((b) => b.addEventListener('click', async () => {
      const ok = await confirmAction({ title: 'Delete IP pool', message: 'Delete this pool? Addresses already given to customers are not changed.', confirmLabel: 'Delete pool', sensitive: true });
      if (!ok) return;
      try {
        await api.del(`/ip-pools/${b.dataset.poolDelete}`);
        toast('Pool deleted.');
        showTab('pools');
      } catch (error) {
        toast(errorMessage(error), 'error');
      }
    }));
  }
}

async function renderNetwork({ query }) {
  const body = $('#network-body');
  body.innerHTML = `<div class="summary-strip" id="net-summary"></div><div class="tab-row"><div id="net-tabs"></div><button class="button button-ghost button-small" type="button" id="alert-new" data-perm="network">${icon('alert')}Raise alert</button></div><div class="panel list-panel" id="net-list"></div>`;
  applyPermissions(body);
  summaryStrip().catch((error) => toast(errorMessage(error), 'error'));
  tabs($('#net-tabs'), [{ id: 'devices', label: 'Devices' }, { id: 'alerts', label: 'Alerts' }, { id: 'pools', label: 'IP pools' }], showTab, query.get('tab') || 'devices');
  $('#alert-new').addEventListener('click', async () => {
    const devices = await api.get('/devices', { page_size: 100 });
    const fields = alertForm();
    fields[0].options = devices.items.map((d) => ({ value: d.id, label: d.name }));
    const root = openDialog({
      title: 'Raise an alert',
      body: formHtml('alert-form', fields),
      actions: '<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="alert-form">Raise alert</button>',
    });
    bindForm($('#alert-form', root), fields, async (data) => {
      await api.post('/alerts', data);
      closeDialog();
      toast('Alert raised.');
      summaryStrip();
      if (netTab === 'alerts') netList.refresh();
    });
  });
}

/* Resellers ------------------------------------------------------------------ */

let resellerList;

function resellerForm(reseller) {
  const fields = [
    { name: 'name', label: 'Contact person', required: true, minLength: 2, maxLength: 120, autofocus: true },
    { name: 'company', label: 'Business name', maxLength: 120 },
    { name: 'mobile', label: 'Mobile', required: true, pattern: 'mobile', mask: 'mobile', type: 'tel', placeholder: '0300-1234567' },
    { name: 'email', label: 'Email', type: 'email', pattern: 'email' },
    { name: 'area_id', label: 'Area', type: 'select', numeric: true, options: areaOptions() },
    { name: 'commission_pct', label: 'Commission (%)', type: 'number', required: true, min: 0, max: 50, step: '0.5', value: 10 },
    { name: 'status', label: 'Status', type: 'select', required: true, placeholder: false, options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] },
  ];
  const root = openDialog({
    title: reseller ? `Edit ${reseller.company || reseller.name}` : 'New reseller',
    body: formHtml('reseller-form', fields, reseller || {}),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="reseller-form">${reseller ? 'Save reseller' : 'Create reseller'}</button>`,
  });
  bindForm($('#reseller-form', root), fields, async (data) => {
    if (reseller) await api.patch(`/resellers/${reseller.id}`, data);
    else await api.post('/resellers', data);
    closeDialog();
    toast(reseller ? 'Reseller saved.' : 'Reseller created.');
    await loadLookups();
    resellerList?.refresh();
  });
}

async function rechargeForm(reseller) {
  const history = await api.get(`/resellers/${reseller.id}/recharges`);
  const fields = [
    { name: 'amount', label: 'Recharge amount', type: 'money', required: true, autofocus: true },
    { name: 'method', label: 'Method', type: 'select', required: true, placeholder: false, options: enumOptions('payment_methods') },
    { name: 'reference', label: 'Reference', maxLength: 60 },
  ];
  const root = openDialog({
    title: `Recharge ${reseller.company || reseller.name}`,
    subtitle: `Current balance ${fmt.money(reseller.balance)}`,
    body: `${formHtml('recharge-form', fields)}<h3 class="thread-title">Recent recharges</h3><ul class="timeline">${history.items.slice(0, 6).map((r) => `<li><strong>${fmt.money(r.amount)}</strong><time>${fmt.dateTime(r.created_at)} by ${esc(r.created_by)}</time><p>${esc(fmt.label(r.method))}${r.reference ? `, ${esc(r.reference)}` : ''}</p></li>`).join('') || '<li class="muted">No recharges yet.</li>'}</ul>`,
    actions: '<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="recharge-form" data-zerokey-sensitive>Save payment</button>',
  });
  bindForm($('#recharge-form', root), fields, async (data) => {
    const result = await api.post(`/resellers/${reseller.id}/recharge`, data);
    closeDialog();
    toast(`Recharged. New balance ${fmt.money(result.balance)}.`);
    resellerList?.refresh();
  });
}

function renderResellers() {
  resellerList = new ListView($('#resellers-body'), {
    searchLabel: 'Search name, business or mobile',
    empty: 'No resellers yet.',
    filters: [{ name: 'status', label: 'Status', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] }],
    columns: [
      { label: 'Reseller', render: (r) => `<strong>${esc(r.company || r.name)}</strong><small class="sub">${esc(r.name)}</small>` },
      { label: 'Mobile', render: (r) => esc(r.mobile) },
      { label: 'Area', render: (r) => esc(r.area || '—') },
      { label: 'Customers', align: 'right', render: (r) => fmt.number(r.customers) },
      { label: 'Commission', align: 'right', render: (r) => `${r.commission_pct}%` },
      { label: 'Balance', align: 'right', render: (r) => `<strong>${fmt.money(r.balance)}</strong>` },
      { label: 'Status', render: (r) => badge(r.status) },
      { label: '', render: (r) => `<div class="row-actions"><button class="button button-ghost button-small" type="button" data-reseller-recharge="${r.id}" data-perm="billing">${icon('cash')}Recharge</button><button class="row-action" type="button" data-reseller-edit="${r.id}" data-perm="billing" aria-label="Edit ${esc(r.name)}">${icon('edit')}</button><button class="row-action delete" type="button" data-reseller-delete="${r.id}" data-perm="delete" data-zerokey-sensitive aria-label="Delete ${esc(r.name)}">${icon('trash')}</button></div>` },
    ],
    load: (p) => api.get('/resellers', p),
    onRows: (page, el) => {
      applyPermissions(el);
      const find = (id) => page.items.find((r) => r.id === Number(id));
      $$('[data-reseller-edit]', el).forEach((b) => b.addEventListener('click', () => resellerForm(find(b.dataset.resellerEdit))));
      $$('[data-reseller-recharge]', el).forEach((b) => b.addEventListener('click', () => rechargeForm(find(b.dataset.resellerRecharge))));
      $$('[data-reseller-delete]', el).forEach((b) => b.addEventListener('click', async () => {
        const reseller = find(b.dataset.resellerDelete);
        const ok = await confirmAction({ title: 'Delete reseller', message: `Delete <strong>${esc(reseller.company || reseller.name)}</strong>? If customers are linked, set the reseller inactive instead.`, confirmLabel: 'Delete', sensitive: true });
        if (!ok) return;
        try {
          await api.del(`/resellers/${reseller.id}`);
          toast('Reseller deleted.');
          await loadLookups();
          resellerList.refresh();
        } catch (error) {
          toast(errorMessage(error), 'error');
        }
      }));
    },
  });
}

export function bindNetwork() {
  $('#device-new').addEventListener('click', () => deviceForm(null));
  $('#refresh-network').addEventListener('click', () => renderNetwork({ query: new URLSearchParams(`tab=${netTab}`) }));
  $('#reseller-new').addEventListener('click', () => resellerForm(null));
}

export const canNetwork = () => can('network');
registerPage('network', { section: 'section-network', render: renderNetwork });
registerPage('resellers', { section: 'section-resellers', render: renderResellers });
