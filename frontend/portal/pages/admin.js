import { api } from '../api.js';
import { getSignInProvider, requestPasswordChange } from '../../auth.js';
import { registerPage, searchResultsHtml, showAdmin } from '../app.js';
import { applyPermissions, can, enumOptions, loadLookups, options, roleLabel, state } from '../state.js';
import {
  $, $$, ListView, badge, bindForm, closeDialog, confirmAction, detailGrid, errorMessage, esc, fmt,
  formHtml, icon, openDialog, printDocument, tabs, toast,
} from '../ui.js';

/* Notifications ---------------------------------------------------------------- */

const AUDIENCES = [
  { value: 'selected', label: 'Chosen customers' },
  { value: 'all_active', label: 'All active customers' },
  { value: 'overdue', label: 'Customers with overdue bills' },
  { value: 'suspended', label: 'Suspended customers' },
  { value: 'area', label: 'Everyone in one area' },
];

async function sendTab(root) {
  const templates = (await api.get('/templates')).items.filter((t) => t.active);
  const picked = new Map();
  const fields = [
    { name: 'channel', label: 'Send by', type: 'select', required: true, placeholder: false, options: [{ value: 'sms', label: 'SMS' }, { value: 'email', label: 'Email' }] },
    { name: 'audience', label: 'Send to', type: 'select', required: true, placeholder: false, options: AUDIENCES },
    { name: 'area_id', label: 'Area', type: 'select', numeric: true, options: options(state.lookups.areas, (a) => `${a.name}, ${a.city}`) },
    { name: 'template_id', label: 'Template', type: 'select', numeric: true, options: [], placeholder: 'Write my own message' },
    { name: 'subject', label: 'Email subject', maxLength: 160, full: true },
    { name: 'body', label: 'Message', type: 'textarea', maxLength: 2000, rows: 5, full: true, hint: 'You can use {name}, {account_no}, {balance}, {company} and {phone}.' },
  ];
  root.innerHTML = `<div class="send-layout"><div class="panel">
      ${formHtml('send-form', fields)}
      <div class="picker-block" id="picker-block"><label for="pick-customer">Add customers</label><input id="pick-customer" type="search" list="pick-list" placeholder="Type a name, account or mobile and choose" autocomplete="off"><datalist id="pick-list"></datalist><ul class="chip-list" id="picked"></ul></div>
      <div class="form-row-end"><span class="muted" id="send-count"></span><button class="button button-primary" type="submit" form="send-form" data-zerokey-sensitive>${icon('send')}Bulk send</button></div></div>
    <aside class="panel preview"><h3>Preview</h3><div class="phone"><p id="send-preview">Your message will appear here.</p></div><p class="muted small">Without an SMS gateway or SMTP server in Settings, messages are written to the log only and not delivered.</p></aside></div>`;
  const form = $('#send-form', root);
  const els = form.elements;
  const sync = () => {
    const channel = els.namedItem('channel').value;
    const audience = els.namedItem('audience').value;
    const list = templates.filter((t) => t.channel === channel);
    const tpl = els.namedItem('template_id');
    const keep = tpl.value;
    tpl.innerHTML = `<option value="">Write my own message</option>${list.map((t) => `<option value="${t.id}" ${String(t.id) === keep ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}`;
    form.querySelector('#f-area_id').closest('.field').hidden = audience !== 'area';
    form.querySelector('#f-subject').closest('.field').hidden = channel !== 'email';
    $('#picker-block', root).hidden = audience !== 'selected';
    const chosen = templates.find((t) => String(t.id) === tpl.value);
    const text = els.namedItem('body').value || chosen?.body || '';
    $('#send-preview', root).textContent = text
      .replaceAll('{name}', 'Ayesha Khan').replaceAll('{account_no}', 'TCL-000042').replaceAll('{balance}', '3,500.00')
      .replaceAll('{company}', state.lookups.settings.company_name).replaceAll('{phone}', state.lookups.settings.company_phone) || 'Your message will appear here.';
    $('#send-count', root).textContent = audience === 'selected' ? `${picked.size} chosen` : '';
  };
  form.addEventListener('input', sync);
  form.addEventListener('change', sync);
  sync();
  const pick = $('#pick-customer', root);
  const known = new Map();
  let timer;
  pick.addEventListener('input', () => {
    const match = known.get(pick.value);
    if (match) {
      picked.set(match.id, match);
      pick.value = '';
      $('#picked', root).innerHTML = [...picked.values()].map((c) => `<li>${esc(c.full_name)}<button type="button" data-unpick="${c.id}" aria-label="Remove ${esc(c.full_name)}">${icon('x')}</button></li>`).join('');
      sync();
      return;
    }
    clearTimeout(timer);
    if (pick.value.trim().length < 2) return;
    timer = setTimeout(async () => {
      const items = (await api.get('/customers', { q: pick.value.trim(), page_size: 8 })).items;
      $('#pick-list', root).innerHTML = items.map((c) => {
        const label = `${c.account_no} ${c.full_name} (${c.mobile})`;
        known.set(label, c);
        return `<option value="${esc(label)}"></option>`;
      }).join('');
    }, 220);
  });
  $('#picked', root).addEventListener('click', (event) => {
    const button = event.target.closest('[data-unpick]');
    if (!button) return;
    picked.delete(Number(button.dataset.unpick));
    button.closest('li').remove();
    sync();
  });
  bindForm(form, fields, async (data) => {
    if (data.audience === 'selected' && !picked.size) throw new Error('Add at least one customer.');
    if (!data.template_id && !data.body) throw new Error('Write a message or choose a template.');
    const label = AUDIENCES.find((a) => a.value === data.audience).label.toLowerCase();
    const ok = await confirmAction({
      title: 'Send messages',
      message: `Send this ${data.channel === 'sms' ? 'SMS' : 'email'} to ${data.audience === 'selected' ? `${picked.size} chosen customer${picked.size === 1 ? '' : 's'}` : label}?`,
      confirmLabel: 'Send now', tone: 'primary', sensitive: true,
    });
    if (!ok) return;
    const result = await api.post('/notifications/send', { ...data, customer_ids: [...picked.keys()] });
    toast(`${result.recipients} recipients: ${result.sent} sent, ${result.logged} logged, ${result.failed} failed, ${result.skipped} without contact.`);
  });
}

function templateForm(template, after) {
  const fields = [
    { name: 'name', label: 'Template name', required: true, minLength: 2, maxLength: 120, autofocus: true },
    { name: 'channel', label: 'Channel', type: 'select', required: true, placeholder: false, options: [{ value: 'sms', label: 'SMS' }, { value: 'email', label: 'Email' }] },
    { name: 'event', label: 'Used for', type: 'select', required: true, options: enumOptions('template_events') },
    { name: 'subject', label: 'Email subject', maxLength: 160, full: true },
    { name: 'body', label: 'Message', type: 'textarea', required: true, minLength: 5, maxLength: 2000, rows: 5, full: true, hint: 'Placeholders: {name}, {account_no}, {balance}, {company}, {phone}' },
    { name: 'active', label: 'Active', type: 'checkbox', value: template ? template.active : true },
  ];
  const root = openDialog({
    title: template ? `Edit ${template.name}` : 'New template',
    body: formHtml('template-form', fields, template || {}),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="template-form">Save template</button>`,
  });
  bindForm($('#template-form', root), fields, async (data) => {
    if (template) await api.patch(`/templates/${template.id}`, data);
    else await api.post('/templates', data);
    closeDialog();
    toast('Template saved.');
    after();
  });
}

async function templatesTab(root) {
  const data = await api.get('/templates');
  root.innerHTML = `<div class="pool-head"><p>${data.items.length} templates</p><button class="button button-ghost button-small" type="button" id="template-new" data-perm="notifications">${icon('plus')}New template</button></div>
    <div class="template-grid">${data.items.map((t) => `<article class="template ${t.active ? '' : 'is-archived'}"><header><span class="badge badge-info">${t.channel.toUpperCase()}</span><h3>${esc(t.name)}</h3></header>
      <p class="muted small">${esc(fmt.label(t.event))}${t.active ? '' : ', inactive'}</p>${t.subject ? `<p><strong>${esc(t.subject)}</strong></p>` : ''}<p class="template-body">${esc(t.body)}</p>
      <footer><button class="button button-ghost button-small" type="button" data-template-edit="${t.id}" data-perm="notifications">${icon('edit')}Edit</button><button class="button button-danger-ghost button-small" type="button" data-template-delete="${t.id}" data-perm="notifications" data-zerokey-sensitive>${icon('trash')}Delete</button></footer></article>`).join('')}</div>`;
  applyPermissions(root);
  const again = () => templatesTab(root);
  $('#template-new', root)?.addEventListener('click', () => templateForm(null, again));
  $$('[data-template-edit]', root).forEach((b) => b.addEventListener('click', () => templateForm(data.items.find((t) => t.id === Number(b.dataset.templateEdit)), again)));
  $$('[data-template-delete]', root).forEach((b) => b.addEventListener('click', async () => {
    const ok = await confirmAction({ title: 'Delete template', message: 'Delete this template? Messages already sent stay in the log.', confirmLabel: 'Delete', sensitive: true });
    if (!ok) return;
    try {
      await api.del(`/templates/${b.dataset.templateDelete}`);
      toast('Template deleted.');
      again();
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }));
}

function logTab(root) {
  return new ListView(root, {
    searchLabel: 'Search recipient, text or customer',
    empty: 'No messages sent yet.',
    filters: [
      { name: 'channel', label: 'Channel', options: [{ value: 'sms', label: 'SMS' }, { value: 'email', label: 'Email' }] },
      { name: 'status', label: 'Status', options: ['sent', 'logged', 'failed'] },
    ],
    columns: [
      { label: 'Sent', className: 'nowrap', render: (m) => fmt.dateTime(m.created_at) },
      { label: 'To', render: (m) => `${esc(m.recipient)}<small class="sub">${esc(m.customer || '')}</small>` },
      { label: 'Channel', render: (m) => m.channel.toUpperCase() },
      { label: 'Message', className: 'clip', render: (m) => `${m.subject ? `<strong>${esc(m.subject)}</strong> ` : ''}${esc(m.body)}` },
      { label: 'Status', render: (m) => `${badge(m.status)}${m.error ? `<small class="sub">${esc(m.error)}</small>` : ''}` },
      { label: 'By', render: (m) => esc(m.created_by) },
    ],
    load: (p) => api.get('/notifications/log', p),
  });
}

function renderNotifications({ query }) {
  const body = $('#notifications-body');
  body.innerHTML = '<div id="notify-tabs"></div><div id="notify-panel"></div>';
  tabs($('#notify-tabs'), [{ id: 'send', label: 'Send' }, { id: 'templates', label: 'Templates' }, { id: 'log', label: 'Message log' }], (tab) => {
    const panel = $('#notify-panel');
    panel.className = tab === 'log' ? 'panel list-panel' : '';
    panel.innerHTML = '<span class="skeleton wide"></span>';
    const run = { send: sendTab, templates: templatesTab, log: logTab }[tab];
    Promise.resolve(run(panel)).catch((error) => toast(errorMessage(error), 'error'));
  }, query.get('tab') || (can('notifications') ? 'send' : 'log'));
}

/* Reports -------------------------------------------------------------------------- */

const REPORT_INFO = {
  revenue: 'Billed against collected, month by month.',
  payments: 'Every payment in the range with method and reference.',
  outstanding: 'Customers who owe money, largest balance first.',
  customers: 'The full customer list with package and status.',
  tickets: 'Tickets opened in the range and whether SLA was met.',
  technicians: 'Jobs assigned and completed per technician.',
  usage: 'The 100 customers who used the most data.',
};

function isoDay(date) {
  return new Date(date.getTime() + 5 * 3600_000).toISOString().slice(0, 10);
}

function renderReports({ query }) {
  const body = $('#reports-body');
  const today = new Date();
  const from = new Date(today.getFullYear(), today.getMonth() - 5, 1);
  let chosen = query.get('name') || 'revenue';
  body.innerHTML = `<div class="report-layout">
    <nav class="report-list" aria-label="Reports">${Object.entries(REPORT_INFO).map(([name, info]) => `<button type="button" class="report-pick" data-report="${name}" aria-pressed="${name === chosen}"><strong>${esc(fmt.label(name === 'usage' ? 'top_data_users' : name))}</strong><small>${esc(info)}</small></button>`).join('')}</nav>
    <div class="panel report-panel"><form class="report-controls" id="report-form" novalidate>
      <label class="filter"><span>From</span><input type="date" name="from" value="${isoDay(from)}" required></label>
      <label class="filter"><span>To</span><input type="date" name="to" value="${isoDay(today)}" required></label>
      <button class="button button-ghost button-small" type="submit">${icon('refresh')}Show report</button>
      <span class="action-spacer"></span>
      <button class="button button-outline button-small" type="button" id="report-pdf">${icon('print')}Export PDF</button>
      <button class="button button-primary button-small" type="button" id="report-csv" data-perm="reports" data-zerokey-sensitive>${icon('download')}Export CSV</button>
    </form><div id="report-out"></div></div></div>`;
  applyPermissions(body);
  let last = null;
  const range = () => {
    const form = $('#report-form');
    return { from: form.elements.namedItem('from').value, to: form.elements.namedItem('to').value };
  };
  const run = async () => {
    const out = $('#report-out');
    const r = range();
    if (!r.from || !r.to || r.from > r.to) {
      toast('Choose a start date that is on or before the end date.', 'warning');
      return;
    }
    out.innerHTML = '<span class="skeleton wide"></span><span class="skeleton wide"></span>';
    try {
      last = await api.get(`/reports/${chosen}`, r);
      out.innerHTML = `<h2>${esc(last.title)}</h2><p class="muted">${fmt.date(last.from)} to ${fmt.date(last.to)}, ${last.rows.length} row${last.rows.length === 1 ? '' : 's'}</p>
        <div class="table-wrap"><table class="data-table compact"><thead><tr>${last.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${last.rows.map((row) => `<tr>${row.map((cell) => `<td class="${typeof cell === 'number' ? 'num' : ''}">${typeof cell === 'number' ? fmt.number(cell) : esc(cell)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${last.columns.length}" class="muted">No data in this range.</td></tr>`}</tbody>
        ${last.totals ? `<tfoot><tr>${last.totals.map((cell) => `<td class="${typeof cell === 'number' ? 'num' : ''}">${typeof cell === 'number' ? fmt.number(cell) : esc(cell)}</td>`).join('')}</tr></tfoot>` : ''}</table></div>`;
    } catch (error) {
      out.innerHTML = `<div class="empty error"><p>${esc(errorMessage(error))}</p></div>`;
    }
  };
  $$('[data-report]', body).forEach((button) => button.addEventListener('click', () => {
    chosen = button.dataset.report;
    $$('[data-report]', body).forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    run();
  }));
  $('#report-form').addEventListener('submit', (event) => {
    event.preventDefault();
    run();
  });
  $('#report-csv').addEventListener('click', async () => {
    try {
      await api.download(`/reports/${chosen}`, { ...range(), format: 'csv' }, `tcl-${chosen}.csv`);
      toast('CSV downloaded.');
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  });
  $('#report-pdf').addEventListener('click', () => {
    if (!last) return;
    printDocument(`<article class="doc"><header class="doc-head"><div class="doc-company"><div class="doc-brand"><strong>${esc(state.lookups.settings.company_name)}</strong></div></div><div class="doc-title"><h1>${esc(last.title)}</h1><p>${fmt.date(last.from)} to ${fmt.date(last.to)}</p></div></header>
      <table class="doc-table"><thead><tr>${last.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${last.rows.map((row) => `<tr>${row.map((cell) => `<td class="${typeof cell === 'number' ? 'num' : ''}">${typeof cell === 'number' ? fmt.number(cell) : esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
      ${last.totals ? `<tfoot><tr>${last.totals.map((cell) => `<td class="${typeof cell === 'number' ? 'num' : ''}">${typeof cell === 'number' ? fmt.number(cell) : esc(cell)}</td>`).join('')}</tr></tfoot>` : ''}</table>
      <p class="doc-note">Printed ${fmt.dateTime(new Date().toISOString())} by ${esc(state.me.name)}.</p></article>`, `TCL ${last.title}`);
  });
  run();
}

/* Settings ------------------------------------------------------------------------- */

const SETTING_GROUPS = {
  company: [
    { name: 'company_name', label: 'Company name', required: true, minLength: 2, maxLength: 120, full: true },
    { name: 'company_address', label: 'Address', type: 'textarea', maxLength: 300, rows: 2, full: true },
    { name: 'company_phone', label: 'Helpline mobile', pattern: 'mobile', mask: 'mobile', type: 'tel' },
    { name: 'company_email', label: 'Billing email', pattern: 'email', type: 'email' },
    { name: 'invoice_prefix', label: 'Invoice prefix', required: true, pattern: 'prefix', hint: 'Used in invoice and receipt numbers' },
  ],
  billing: [
    { name: 'tax_pct', label: 'Tax on invoices (%)', type: 'number', required: true, min: 0, max: 50, step: '0.5' },
    { name: 'late_fee', label: 'Late fee (PKR)', type: 'number', required: true, min: 0, max: 100000 },
    { name: 'due_days', label: 'Days to pay', type: 'number', integer: true, required: true, min: 1, max: 60 },
    { name: 'suspend_after_days', label: 'Suspend after overdue days', type: 'number', integer: true, required: true, min: 1, max: 120 },
    { name: 'auto_suspend', label: 'Suspend overdue accounts automatically', type: 'checkbox', full: true },
    { name: 'auto_reactivate', label: 'Turn service back on when the balance is paid', type: 'checkbox', full: true },
    { name: 'idle_timeout_minutes', label: 'Sign staff out after idle minutes', type: 'number', integer: true, required: true, min: 5, max: 120 },
  ],
  messaging: [
    { name: 'sms_gateway_url', label: 'SMS gateway URL', pattern: 'https', full: true, placeholder: 'https://sms.example.pk/send' },
    { name: 'sms_api_key', label: 'SMS gateway API key', type: 'password', sensitive: true, autocomplete: 'new-password', full: true },
    { name: 'smtp_host', label: 'SMTP server', maxLength: 120, placeholder: 'smtp.example.pk' },
    { name: 'smtp_port', label: 'SMTP port', type: 'number', integer: true, min: 1, max: 65535 },
    { name: 'smtp_user', label: 'SMTP username', maxLength: 160 },
    { name: 'smtp_password', label: 'SMTP password', type: 'password', sensitive: true, autocomplete: 'new-password' },
    { name: 'smtp_from', label: 'Send email from', pattern: 'email', type: 'email', full: true },
  ],
};

async function settingsForm(root, group) {
  const values = await api.get('/settings');
  const fields = SETTING_GROUPS[group].map((f) => (f.type === 'password' && values.secrets_set[f.name] ? { ...f, hint: 'Saved. Leave empty to keep it, or type a new one.' } : f));
  const formValues = { ...values };
  for (const f of fields) if (f.type === 'checkbox') formValues[f.name] = values[f.name] === 'true';
  const editable = can('settings');
  root.innerHTML = `${formHtml('settings-form', fields, formValues)}
    <div class="form-row-end">${editable ? '' : '<span class="muted">Only a super admin can change settings.</span>'}<button class="button button-primary" type="submit" form="settings-form" data-zerokey-sensitive ${editable ? '' : 'disabled'}>Save settings</button></div>
    ${group === 'billing' && values.billing_last_run ? `<p class="muted small">Billing last ran on ${fmt.date(values.billing_last_run)}.</p>` : ''}`;
  if (!editable) $$('input, select, textarea', root).forEach((el) => { el.disabled = true; });
  bindForm($('#settings-form', root), fields, async (data) => {
    const body = {};
    for (const f of fields) {
      const value = data[f.name];
      if (f.type === 'password' && !value) continue;
      body[f.name] = value === null ? '' : value;
      if (f.type === 'number' && value === null) delete body[f.name];
    }
    await api.put('/settings', body);
    toast('Settings saved.');
    await loadLookups();
    settingsForm(root, group);
  });
}

async function areasTab(root) {
  const data = await api.get('/areas');
  const fields = [
    { name: 'name', label: 'Area name', required: true, minLength: 2, maxLength: 120, placeholder: 'G-11 Markaz' },
    { name: 'city', label: 'City', type: 'select', required: true, options: enumOptions('cities') },
  ];
  const byCity = {};
  data.items.forEach((a) => { (byCity[a.city] ||= []).push(a); });
  root.innerHTML = `${can('settings') ? `${formHtml('area-form', fields)}<div class="form-row-end"><button class="button button-primary button-small" type="submit" form="area-form">${icon('plus')}Add area</button></div>` : ''}
    <div class="area-columns">${Object.entries(byCity).map(([city, areas]) => `<section><h3>${esc(city)}</h3><ul>${areas.map((a) => `<li><span>${esc(a.name)}</span><small>${a.customers} customers</small><button class="row-action delete" type="button" data-area-delete="${a.id}" data-perm="delete" data-zerokey-sensitive aria-label="Delete ${esc(a.name)}">${icon('trash')}</button></li>`).join('')}</ul></section>`).join('')}</div>`;
  applyPermissions(root);
  if (can('settings')) {
    bindForm($('#area-form', root), fields, async (values) => {
      await api.post('/areas', values);
      toast('Area added.');
      await loadLookups();
      areasTab(root);
    });
  }
  $$('[data-area-delete]', root).forEach((b) => b.addEventListener('click', async () => {
    const ok = await confirmAction({ title: 'Delete area', message: 'Delete this area? Areas with customers cannot be deleted.', confirmLabel: 'Delete', sensitive: true });
    if (!ok) return;
    try {
      await api.del(`/areas/${b.dataset.areaDelete}`);
      toast('Area deleted.');
      await loadLookups();
      areasTab(root);
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }));
}

async function adminsTab(root) {
  const data = await api.get('/admins');
  const editable = can('settings');
  root.innerHTML = `<p class="muted">Staff sign in with Auth0. The first person to sign in became the super admin; everyone else starts as a viewer until given a role here.</p>
    <table class="data-table compact"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Access</th><th>Last seen</th></tr></thead><tbody>
    ${data.items.map((a) => `<tr><td><strong>${esc(a.name)}</strong>${a.id === state.me.id ? ' <span class="muted">(you)</span>' : ''}</td><td>${esc(a.email || '—')}</td>
      <td>${editable && a.id !== state.me.id ? `<select data-admin-role="${a.id}" aria-label="Role for ${esc(a.name)}">${data.roles.map((r) => `<option value="${r}" ${r === a.role ? 'selected' : ''}>${esc(roleLabel(r))}</option>`).join('')}</select>` : esc(roleLabel(a.role))}</td>
      <td>${editable && a.id !== state.me.id ? `<label class="check"><input type="checkbox" data-admin-active="${a.id}" ${a.active ? 'checked' : ''}><span>${a.active ? 'Allowed' : 'Blocked'}</span></label>` : badge(a.active ? 'active' : 'inactive', a.active ? 'Allowed' : 'Blocked')}</td>
      <td>${fmt.ago(a.last_seen_at)}</td></tr>`).join('')}</tbody></table>
    <dl class="role-help"><div><dt>Super admin</dt><dd>Everything, including settings, staff roles and deleting records.</dd></div><div><dt>Billing</dt><dd>Customers, invoices, payments, refunds, packages, resellers, reports.</dd></div><div><dt>Customer service</dt><dd>Customers, complaints, technician visits and messages to customers.</dd></div><div><dt>Network (NOC)</dt><dd>Network devices, alerts, PPPoE resets, complaints and jobs.</dd></div><div><dt>Viewer</dt><dd>Can look at everything but change nothing.</dd></div></dl>`;
  const save = async (id, body) => {
    try {
      await api.patch(`/admins/${id}`, body);
      toast('Access updated.');
      adminsTab(root);
    } catch (error) {
      toast(errorMessage(error), 'error');
      adminsTab(root);
    }
  };
  $$('[data-admin-role]', root).forEach((el) => el.addEventListener('change', () => save(el.dataset.adminRole, { role: el.value })));
  $$('[data-admin-active]', root).forEach((el) => el.addEventListener('change', () => save(el.dataset.adminActive, { active: el.checked })));
}

function auditTab(root) {
  return new ListView(root, {
    searchLabel: 'Search staff, action or detail',
    empty: 'No activity recorded yet.',
    filters: [{ name: 'entity', label: 'Record', options: ['customer', 'package', 'ticket', 'job', 'device', 'alert', 'ip_pool', 'reseller', 'template', 'notification', 'settings', 'billing', 'admin', 'area', 'report'] }],
    columns: [
      { label: 'When', className: 'nowrap', render: (a) => fmt.dateTime(a.created_at) },
      { label: 'Staff', render: (a) => esc(a.actor) },
      { label: 'Action', render: (a) => esc(fmt.label(a.action)) },
      { label: 'Record', render: (a) => (a.entity === 'customer' && a.entity_id ? `<a href="#/customers/${a.entity_id}">Customer #${a.entity_id}</a>` : esc(`${fmt.label(a.entity)}${a.entity_id ? ` #${a.entity_id}` : ''}`)) },
      { label: 'Detail', className: 'clip', render: (a) => esc(a.detail || '') },
    ],
    load: (p) => api.get('/audit', p),
  });
}

function renderSettings({ query }) {
  const body = $('#settings-body');
  body.innerHTML = '<div id="settings-tabs"></div><div class="panel" id="settings-panel"></div>';
  tabs($('#settings-tabs'), [
    { id: 'company', label: 'Company' }, { id: 'billing', label: 'Billing rules' }, { id: 'messaging', label: 'SMS and email' },
    { id: 'areas', label: 'Areas' }, { id: 'admins', label: 'Staff access' }, { id: 'audit', label: 'Audit log' },
  ], (tab) => {
    const panel = $('#settings-panel');
    panel.className = tab === 'audit' ? 'panel list-panel' : 'panel';
    panel.innerHTML = '<span class="skeleton wide"></span>';
    const run = SETTING_GROUPS[tab] ? () => settingsForm(panel, tab) : { areas: areasTab, admins: adminsTab, audit: auditTab }[tab].bind(null, panel);
    Promise.resolve(run()).catch((error) => toast(errorMessage(error), 'error'));
  }, query.get('tab') || 'company');
}

/* Search and profile ---------------------------------------------------------------- */

async function renderSearch({ query }) {
  const q = (query.get('q') || '').trim();
  const body = $('#search-body');
  $('#global-search').value = '';
  if (q.length < 2) {
    $('#search-summary').textContent = 'Type at least two characters in the search bar.';
    body.innerHTML = '';
    return;
  }
  $('#search-summary').textContent = `Results for “${q}”`;
  body.innerHTML = '<span class="skeleton wide"></span>';
  const results = await api.get('/search', { q });
  const html = searchResultsHtml(results, 50);
  body.innerHTML = html ? `<div class="panel search-page">${html}</div>` : `<div class="empty"><p>Nothing matches “${esc(q)}”. Try a CNIC, mobile number, account number, PPPoE username, IP or MAC address.</p></div>`;
}

function renderProfile() {
  const me = state.me;
  const consent = localStorage.getItem('zerokeyTelemetryConsent');
  $('#profile-body').innerHTML = `<div class="profile-layout">
    <article class="panel profile-card"><span class="avatar-xl">${esc(me.name.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase())}</span>
      <h2 id="profile-name">${esc(me.name)}</h2><p>${esc(roleLabel(me.role))}, TCL</p>${badge(me.active ? 'active' : 'inactive', me.active ? 'Active staff' : 'Blocked')}</article>
    <article class="panel">${detailGrid([
    ['Name', me.name], ['Email', me.email], ['Role', roleLabel(me.role)], ['Company', 'TCL - Telecommunication Company Limited'], ['Staff since', fmt.date(me.created_at)],
    ['Last seen', fmt.dateTime(me.last_seen_at)], ['Behavioral telemetry', consent === 'granted' ? 'Allowed' : consent === 'declined' ? 'Not allowed' : 'Not chosen yet'],
  ])}</article>
    <article class="panel password-card" id="password-card"><h2>Password</h2><p class="muted">Checking how you sign in…</p></article></div>`;
  renderPasswordCard();
}

const PROVIDERS = {
  'google-oauth2': { name: 'Google', url: 'https://myaccount.google.com/security' },
  windowslive: { name: 'Microsoft', url: 'https://account.live.com/password/change' },
  github: { name: 'GitHub', url: 'https://github.com/settings/security' },
};
let passwordCooldownUntil = 0;

async function renderPasswordCard() {
  const card = $('#password-card');
  if (!card) return;
  const { provider, email } = await getSignInProvider();
  if (provider !== 'auth0') {
    const info = PROVIDERS[provider] ?? { name: provider, url: null };
    card.innerHTML = `<h2>Password</h2>
      <p>You sign in to the TCL Portal with your <strong>${esc(info.name)}</strong> account, so there is no separate portal password.</p>
      <p class="muted">To change it, change the password of your ${esc(info.name)} account. The portal uses the new one the next time you sign in.</p>
      ${info.url ? `<a class="button button-outline button-small" href="${esc(info.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(info.name)} security settings</a>` : ''}`;
    return;
  }
  card.innerHTML = `<h2>Change password</h2>
    <p>Your password is managed by Auth0. We will email a secure link to <strong>${esc(email || 'your Auth0 email')}</strong>; open it to choose a new password.</p>
    <p class="muted">The link expires after a short time. Other signed-in sessions keep working until they expire.</p>
    <button class="button button-primary button-small" id="change-password-button" type="button" data-zerokey-sensitive>Send password change email</button>
    <p class="muted" id="change-password-status" role="status" aria-live="polite"></p>`;
  const button = $('#change-password-button');
  const status = $('#change-password-status');
  const cooldown = () => {
    const left = Math.ceil((passwordCooldownUntil - Date.now()) / 1000);
    if (left > 0) {
      button.disabled = true;
      button.textContent = `Send again in ${left} s`;
      setTimeout(cooldown, 1000);
    } else {
      button.disabled = false;
      button.textContent = 'Send password change email';
    }
  };
  cooldown();
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Sending…';
    status.textContent = '';
    try {
      const sentTo = await requestPasswordChange();
      api.post('/me/password-change', {}).catch(() => {});
      passwordCooldownUntil = Date.now() + 60_000;
      status.textContent = `Email sent to ${sentTo}. Check your inbox (and spam folder).`;
      toast('Password change email sent.');
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'The email could not be sent.';
    }
    cooldown();
  });
}

export function bindAdmin() {
  $('#edit-profile').addEventListener('click', () => {
    const fields = [
      { name: 'name', label: 'Display name', required: true, minLength: 2, maxLength: 120, autofocus: true },
      { name: 'email', label: 'Work email', pattern: 'email', type: 'email' },
    ];
    const root = openDialog({
      title: 'Edit profile',
      subtitle: 'Your name appears in the top bar and in the audit log',
      body: formHtml('profile-edit-form', fields, state.me),
      actions: '<button class="button button-outline button-small" data-dialog-close type="button">Cancel</button><button class="button button-primary button-small" type="submit" form="profile-edit-form" data-zerokey-sensitive>Save profile</button>',
    });
    bindForm($('#profile-edit-form', root), fields, async (data) => {
      state.me = await api.put('/me', data);
      closeDialog();
      showAdmin();
      renderProfile();
      toast('Profile saved.');
    });
  });
}

registerPage('notifications', { section: 'section-notifications', render: renderNotifications });
registerPage('reports', { section: 'section-reports', render: renderReports });
registerPage('settings', { section: 'section-settings', render: renderSettings });
registerPage('search', { section: 'section-search', render: renderSearch });
registerPage('profile', { section: 'section-profile', render: renderProfile });
