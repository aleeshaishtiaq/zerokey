import { api } from '../api.js';
import { go, registerPage, setNavCount } from '../app.js';
import { barChart } from '../charts.js';
import {
  openAdjustmentForm, openCustomerForm, openJobForm, openPaymentForm, openTicketForm,
  showOneTimePassword,
} from '../forms.js';
import { applyPermissions, areaOptions, can, enumOptions, options, state } from '../state.js';
import {
  $, $$, ListView, badge, bindForm, closeDialog, confirmAction, detailGrid, errorMessage, esc, fmt,
  formHtml, icon, openDialog, tabs, toast,
} from '../ui.js';
import { exportCustomers } from './dashboard.js';
import { invoiceDocument } from './billing.js';

let list;

function initials(name) {
  return name.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

function renderList() {
  const root = $('#customers-body');
  if (list) {
    list.refresh();
    return;
  }
  list = new ListView(root, {
    searchLabel: 'Search name, CNIC, mobile, account, PPPoE, IP or MAC',
    sort: '-created_at',
    empty: 'No customers yet. Add the first one with “New customer”.',
    filters: [
      { name: 'status', label: 'Status', options: enumOptions('customer_statuses') },
      { name: 'city', label: 'City', options: enumOptions('cities') },
      { name: 'area_id', label: 'Area', options: areaOptions() },
      { name: 'package_id', label: 'Package', options: options(state.lookups.packages) },
      { name: 'connection_type', label: 'Type', options: enumOptions('connection_types') },
      { name: 'due', label: 'Has dues', type: 'toggle' },
    ],
    columns: [
      { label: 'Account', sort: 'account_no', render: (c) => `<a class="mono-link" href="#/customers/${c.id}">${esc(c.account_no)}</a>` },
      { label: 'Customer', sort: 'full_name', render: (c) => `<a class="person" href="#/customers/${c.id}"><span class="avatar-chip">${esc(initials(c.full_name))}</span><span><strong>${esc(c.full_name)}</strong><small>${esc(c.cnic)}</small></span></a>` },
      { label: 'Mobile', render: (c) => esc(c.mobile) },
      { label: 'City / area', sort: 'city', render: (c) => `${esc(c.city)}<small class="sub">${esc(c.area || '—')}</small>` },
      { label: 'Package', sort: 'package', render: (c) => `${esc(c.package || '—')}<small class="sub">${esc(fmt.label(c.connection_type))}</small>` },
      { label: 'Status', sort: 'status', render: (c) => badge(c.status) },
      { label: 'Balance', sort: 'balance', align: 'right', render: (c) => `<span class="${c.balance > 0 ? 'due' : c.balance < 0 ? 'credit' : 'muted'}">${fmt.money(c.balance)}</span>` },
      { label: 'Actions', render: (c) => `<div class="row-actions">
        <a class="row-action" href="#/customers/${c.id}" title="View profile" aria-label="View ${esc(c.full_name)}">${icon('eye')}</a>
        <button class="row-action" type="button" data-customer-edit="${c.id}" data-perm="customers" title="Edit customer" aria-label="Edit ${esc(c.full_name)}">${icon('edit')}</button>
        <button class="row-action delete" data-customer-delete="${c.id}" data-zerokey-sensitive title="Delete customer" aria-label="Delete ${esc(c.full_name)}" data-perm="delete">${icon('trash')}</button></div>` },
    ],
    load: (params) => api.get('/customers', params),
    onRows: (page, rootEl) => {
      applyPermissions(rootEl);
      if (list && !list.state.q && !list.hasFilters()) setNavCount('customer-nav-count', page.total);
    },
  });
}

async function deleteCustomer(id, name, after) {
  const ok = await confirmAction({
    title: 'Delete customer',
    message: `Delete <strong>${esc(name)}</strong> and all of their invoices, payments, sessions and notes? Tickets and jobs stay but lose the link. This cannot be undone. To stop service but keep history, use Terminate instead.`,
    confirmLabel: 'Delete customer',
    sensitive: true,
  });
  if (!ok) return;
  try {
    await api.del(`/customers/${id}`);
    toast(`${name} deleted.`);
    after?.();
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}

/* Profile ------------------------------------------------------------------ */

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'billing', label: 'Billing' },
  { id: 'usage', label: 'Sessions and usage' },
  { id: 'tickets', label: 'Complaints' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'notes', label: 'Notes' },
  { id: 'activity', label: 'Activity' },
];

function actionButton(id, label, iconName, { sensitive = false, perm = 'customers', tone = 'ghost', show = true } = {}) {
  if (!show) return '';
  return `<button type="button" class="button button-${tone} button-small" id="${id}" data-perm="${perm}" ${sensitive ? 'data-zerokey-sensitive' : ''}>${icon(iconName)}${esc(label)}</button>`;
}

async function renderProfile({ param, query, isCurrent }) {
  const id = Number(param);
  const root = $('#customer-body');
  root.innerHTML = '<div class="profile-skeleton"><span class="skeleton tall"></span><span class="skeleton wide"></span></div>';
  let c;
  try {
    c = await api.get(`/customers/${id}`);
  } catch (error) {
    root.innerHTML = `<div class="empty error"><p>${esc(errorMessage(error))}</p><a class="button button-ghost" href="#/customers">Back to customers</a></div>`;
    return;
  }
  if (!isCurrent()) return;
  $('#current-page-title').textContent = c.full_name;
  document.title = `${c.full_name} | TCL Portal`;
  const live = c.status !== 'terminated';
  root.innerHTML = `
    <a class="back-link" href="#/customers">${icon('back')}All customers</a>
    <header class="profile-head">
      <div class="profile-id">
        <span class="avatar-xl">${esc(initials(c.full_name))}</span>
        <div><div class="title-row"><h1>${esc(c.full_name)}</h1>${badge(c.status)}${c.stats.online ? '<span class="online-dot">Online now</span>' : ''}</div>
        <p class="chips"><span>${esc(c.account_no)}</span><span>${icon('wifi')}${esc(c.package?.name || 'No package')}</span><span>${icon('pin')}${esc(c.area || '')}${c.area ? ', ' : ''}${esc(c.city)}</span><span>${icon('phone')}${esc(c.mobile)}</span></p></div>
      </div>
      <div class="balance-box ${c.balance > 0 ? 'owes' : ''}"><span>${c.balance > 0 ? 'Balance due' : c.balance < 0 ? 'In credit' : 'Balance'}</span><strong>${fmt.money(Math.abs(c.balance))}</strong>
        ${live ? `<button class="button button-primary button-small" id="cp-pay" data-perm="billing" type="button">${icon('cash')}Record payment</button>` : ''}</div>
    </header>
    <div class="action-bar">
      ${actionButton('cp-edit', 'Edit', 'edit', { show: live })}
      ${actionButton('cp-package', 'Change package', 'swap', { sensitive: true, show: live })}
      ${actionButton('cp-suspend', 'Suspend', 'pause', { sensitive: true, show: c.status === 'active' })}
      ${actionButton('cp-activate', c.status === 'pending' ? 'Activate' : 'Resume service', 'play', { show: c.status === 'pending' || c.status === 'suspended' })}
      ${actionButton('cp-pppoe', 'Reset PPPoE password', 'key', { sensitive: true, perm: 'customers.network', show: live })}
      ${actionButton('cp-disconnect', 'Disconnect session', 'unplug', { sensitive: true, perm: 'customers.network', show: Boolean(c.stats.online) })}
      ${actionButton('cp-adjust', 'Discount / adjustment', 'tag', { sensitive: true, perm: 'billing' })}
      ${actionButton('cp-ticket', 'New complaint', 'tickets', { perm: 'tickets', show: live })}
      ${actionButton('cp-job', 'Schedule job', 'jobs', { perm: 'jobs', show: live })}
      <span class="action-spacer"></span>
      ${actionButton('cp-terminate', 'Terminate', 'stop', { sensitive: true, tone: 'danger-ghost', show: live })}
      ${actionButton('cp-delete', 'Delete', 'trash', { sensitive: true, perm: 'delete', tone: 'danger-ghost' })}
    </div>
    <div class="stat-strip">
      <div><span>Open complaints</span><strong>${c.stats.open_tickets}</strong></div>
      <div><span>Unpaid invoices</span><strong>${c.stats.unpaid_invoices}</strong></div>
      <div><span>Last payment</span><strong>${c.stats.last_payment ? fmt.date(c.stats.last_payment) : 'None yet'}</strong></div>
      <div><span>Data, last 30 days</span><strong>${fmt.gb(c.stats.usage_30d_mb)}</strong></div>
      <div><span>Billing day</span><strong>${c.billing_day} of each month</strong></div>
    </div>
    <div id="cp-tabs"></div>
    <div class="panel tab-panel" id="cp-panel" role="tabpanel"></div>`;
  applyPermissions(root);
  const reload = () => renderProfile({ param, query, isCurrent });
  bindProfileActions(c, reload);
  tabs($('#cp-tabs'), TABS, (tab) => renderTab(tab, c, reload), query.get('tab') || 'overview');
}

function bindProfileActions(c, reload) {
  const on = (id, handler) => document.getElementById(id)?.addEventListener('click', handler);
  on('cp-edit', () => openCustomerForm(c.id, reload));
  on('cp-pay', () => openPaymentForm({ customer: c, onSaved: reload }));
  on('cp-adjust', () => openAdjustmentForm(c, reload));
  on('cp-ticket', () => openTicketForm({ customer: c, onSaved: reload }));
  on('cp-job', () => openJobForm({ customer: c, onSaved: reload }));
  on('cp-delete', () => deleteCustomer(c.id, c.full_name, () => go('customers')));
  on('cp-package', () => {
    const fields = [
      { name: 'package_id', label: 'New package', type: 'select', required: true, numeric: true, options: options(state.lookups.packages.filter((p) => p.id !== c.package_id), (p) => `${p.name}, ${p.speed_mbps} Mbps, ${fmt.money(p.price)}`), autofocus: true },
      { name: 'reason', label: 'Reason', type: 'textarea', maxLength: 200, rows: 2, full: true, placeholder: 'Optional' },
    ];
    const root = openDialog({
      title: 'Change package',
      subtitle: `${c.full_name}, now on ${c.package?.name || 'no package'}`,
      body: `${formHtml('package-change-form', fields)}<p class="form-note">The new price is used from the next monthly invoice.</p>`,
      actions: '<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="package-change-form" data-zerokey-sensitive>Change package</button>',
    });
    bindForm($('#package-change-form', root), fields, async (data) => {
      const result = await api.post(`/customers/${c.id}/change-package`, data);
      closeDialog();
      toast(`Package changed to ${result.package}.`);
      reload();
    });
  });
  const statusAction = async (path, options, message) => {
    const answer = await confirmAction(options);
    if (!answer) return;
    try {
      const result = await api.post(`/customers/${c.id}/${path}`, typeof answer === 'string' ? { reason: answer } : {});
      toast(message(result));
      reload();
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  };
  on('cp-suspend', () => statusAction('suspend', {
    title: 'Suspend service', message: `Suspend <strong>${esc(c.full_name)}</strong>? Their live session is closed and they cannot connect until the service is resumed.`,
    confirmLabel: 'Suspend', sensitive: true, reason: true,
  }, (r) => `Service suspended${r.sessions_closed ? `, ${r.sessions_closed} session closed` : ''}.`));
  on('cp-terminate', () => statusAction('terminate', {
    title: 'Terminate connection', message: `Terminate <strong>${esc(c.full_name)}</strong>? The connection is closed for good and no more invoices are made. History is kept.`,
    confirmLabel: 'Terminate', sensitive: true, reason: true,
  }, () => 'Connection terminated.'));
  on('cp-activate', async () => {
    const ok = await confirmAction({
      title: c.status === 'pending' ? 'Activate connection' : 'Resume service',
      message: `Turn on service for <strong>${esc(c.full_name)}</strong>?${c.status === 'pending' ? ' New PPPoE login details are made and shown once.' : ''}${c.balance > 0 ? ` They still owe ${fmt.money(c.balance)}.` : ''}`,
      confirmLabel: c.status === 'pending' ? 'Activate' : 'Resume', tone: 'primary',
    });
    if (!ok) return;
    try {
      const result = await api.post(`/customers/${c.id}/activate`);
      reload();
      if (result.pppoe_password) showOneTimePassword(c, result.pppoe_password, 'Connection active');
      else toast('Service is active.');
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  });
  on('cp-disconnect', () => statusAction('disconnect', {
    title: 'Disconnect session', message: 'End the customer’s live PPPoE session now? The router normally reconnects by itself within a minute.',
    confirmLabel: 'Disconnect', sensitive: true,
  }, (r) => `${r.sessions_closed} session disconnected.`));
  on('cp-pppoe', async () => {
    const ok = await confirmAction({
      title: 'Reset PPPoE password', message: `Make a new PPPoE password for <strong>${esc(c.pppoe_username)}</strong>? The old one stops working and the live session is closed. The router must be updated with the new password.`,
      confirmLabel: 'Reset password', sensitive: true,
    });
    if (!ok) return;
    try {
      const result = await api.post(`/customers/${c.id}/reset-pppoe`);
      showOneTimePassword(c, result.pppoe_password, 'New PPPoE password');
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  });
}

async function renderTab(tab, c, reload) {
  const panel = $('#cp-panel');
  panel.setAttribute('aria-labelledby', `tab-${tab}`);
  panel.innerHTML = '<span class="skeleton wide"></span><span class="skeleton wide"></span>';
  try {
    if (tab === 'overview') {
      const usage = await api.get(`/customers/${c.id}/usage`, { days: 30 });
      panel.innerHTML = `<div class="split">
        <section><h3>Personal</h3>${detailGrid([
    ['Father / husband', c.father_name], ['CNIC', c.cnic], ['Mobile', c.mobile], ['Alternate mobile', c.alt_mobile], ['Email', c.email], ['Customer since', fmt.date(c.created_at)],
  ])}
        <h3>Address</h3>${detailGrid([['Address', c.address], ['Area', c.area], ['City', c.city], ['GPS', c.gps_lat ? `${Number(c.gps_lat).toFixed(5)}, ${Number(c.gps_lng).toFixed(5)}` : null]])}</section>
        <section><h3>Connection</h3>${detailGrid([
    ['Package', c.package ? `${c.package.name}, ${c.package.speed_mbps} Mbps` : null], ['Monthly price', c.package ? fmt.money(c.package.price) : null],
    ['Type', fmt.label(c.connection_type)], ['PPPoE username', c.pppoe_username], ['Static IP', c.static_ip], ['Router MAC', c.mac_address],
    ['ONU serial', c.onu_serial], ['Router', c.router_model], ['Installed', fmt.date(c.installation_date)], ['Reseller', c.reseller || 'Direct'],
  ])}</section></div>
        <h3>Daily data use, last 30 days</h3>${usage.items.length ? barChart(usage.items.map((u) => ({ day: u.day, gb: Math.round((u.download_mb + u.upload_mb) / 102.4) / 10 })), { valueKey: 'gb', labelKey: 'day', unit: 'GB', label: 'Daily data use' }) : '<p class="muted">No usage recorded yet.</p>'}`;
    } else if (tab === 'billing') {
      const [invoices, payments, statement] = await Promise.all([
        api.get(`/customers/${c.id}/invoices`, { page_size: 24 }),
        api.get(`/customers/${c.id}/payments`, { page_size: 24 }),
        api.get(`/customers/${c.id}/statement`),
      ]);
      panel.innerHTML = `<div class="split">
        <section><h3>Invoices</h3><table class="data-table compact"><thead><tr><th>Invoice</th><th>Issued</th><th>Due</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
          ${invoices.items.map((i) => `<tr><td>${esc(i.invoice_no)}</td><td>${fmt.date(i.issue_date)}</td><td>${fmt.date(i.due_date)}</td><td class="num">${fmt.money(i.total)}</td><td>${badge(i.status)}</td><td><button class="row-action" type="button" data-print-invoice="${i.id}" title="Print invoice" aria-label="Print ${esc(i.invoice_no)}">${icon('print')}</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No invoices yet.</td></tr>'}
        </tbody></table></section>
        <section><h3>Payments</h3><table class="data-table compact"><thead><tr><th>Receipt</th><th>Date</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>
          ${payments.items.map((p) => `<tr><td><a href="#/billing?payment=${p.id}">${esc(p.receipt_no)}</a></td><td>${fmt.date(p.received_at)}</td><td>${esc(fmt.label(p.method))}</td><td class="num">${fmt.money(p.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No payments yet.</td></tr>'}
        </tbody></table></section></div>
        <h3>Statement</h3><table class="data-table compact"><thead><tr><th>Date</th><th>Reference</th><th>Description</th><th class="num">Charged</th><th class="num">Paid</th></tr></thead><tbody>
        ${statement.lines.slice().reverse().map((l) => `<tr><td>${fmt.date(l.date)}</td><td>${esc(l.ref)}</td><td>${esc(l.description)}</td><td class="num">${l.debit ? fmt.money(l.debit) : ''}</td><td class="num">${l.credit ? fmt.money(l.credit) : ''}</td></tr>`).join('')}
        </tbody><tfoot><tr><td colspan="3">Balance now</td><td class="num" colspan="2"><strong>${fmt.money(statement.balance)}</strong></td></tr></tfoot></table>`;
      $$('[data-print-invoice]', panel).forEach((b) => b.addEventListener('click', () => invoiceDocument(Number(b.dataset.printInvoice))));
    } else if (tab === 'usage') {
      const sessions = await api.get(`/customers/${c.id}/sessions`, { page_size: 20 });
      panel.innerHTML = `<table class="data-table compact"><thead><tr><th>Started</th><th>Ended</th><th>IP address</th><th>NAS</th><th class="num">Download</th><th class="num">Upload</th><th>Status</th></tr></thead><tbody>
        ${sessions.items.map((s) => `<tr><td>${fmt.dateTime(s.started_at)}</td><td>${s.ended_at ? fmt.dateTime(s.ended_at) : '—'}</td><td>${esc(s.ip_address || '—')}</td><td>${esc(s.nas_name || '—')}</td><td class="num">${fmt.gb(s.download_mb)}</td><td class="num">${fmt.gb(s.upload_mb)}</td><td>${badge(s.status === 'active' ? 'online' : 'closed', s.status === 'active' ? 'Online' : 'Closed')}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No sessions recorded.</td></tr>'}</tbody></table>`;
    } else if (tab === 'tickets') {
      const tickets = await api.get(`/customers/${c.id}/tickets`, { page_size: 30 });
      panel.innerHTML = `<table class="data-table compact"><thead><tr><th>Complaint</th><th>Subject</th><th>Priority</th><th>Status</th><th>Opened</th></tr></thead><tbody>
        ${tickets.items.map((t) => `<tr><td><a href="#/tickets?open=${t.id}">${esc(t.ticket_no)}</a></td><td>${esc(t.subject)}</td><td>${badge(t.priority)}</td><td>${badge(t.status)}</td><td>${fmt.date(t.created_at)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No complaints from this customer.</td></tr>'}</tbody></table>`;
    } else if (tab === 'jobs') {
      const jobs = await api.get(`/customers/${c.id}/jobs`, { page_size: 30 });
      panel.innerHTML = `<table class="data-table compact"><thead><tr><th>Job</th><th>Type</th><th>Technician</th><th>Visit</th><th>Status</th></tr></thead><tbody>
        ${jobs.items.map((j) => `<tr><td><a href="#/jobs?open=${j.id}">${esc(j.job_no)}</a></td><td>${esc(fmt.label(j.kind))}</td><td>${esc(j.technician || 'Unassigned')}</td><td>${fmt.dateTime(j.scheduled_for)}</td><td>${badge(j.status)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No jobs for this customer.</td></tr>'}</tbody></table>`;
    } else if (tab === 'notes') {
      const notes = await api.get(`/customers/${c.id}/notes`);
      const fields = [{ name: 'body', label: 'Add a note', type: 'textarea', required: true, maxLength: 4000, rows: 2, full: true, placeholder: 'Visible to staff only' }];
      panel.innerHTML = `${can('customers') ? `${formHtml('note-form', fields)}<div class="form-row-end"><button class="button button-primary button-small" type="submit" form="note-form">Add note</button></div>` : ''}
        <ul class="timeline">${notes.items.map((n) => `<li><strong>${esc(n.author)}</strong><time>${fmt.dateTime(n.created_at)}</time><p>${esc(n.body)}</p></li>`).join('') || '<li class="muted">No notes yet.</li>'}</ul>`;
      if (can('customers')) {
        bindForm($('#note-form', panel), fields, async (data) => {
          await api.post(`/customers/${c.id}/notes`, data);
          toast('Note added.');
          renderTab('notes', c, reload);
        });
      }
    } else if (tab === 'activity') {
      const activity = await api.get(`/customers/${c.id}/activity`);
      panel.innerHTML = `<ul class="timeline">${activity.items.map((a) => `<li><strong>${esc(fmt.label(a.action))}</strong><time>${fmt.dateTime(a.created_at)} by ${esc(a.actor)}</time>${a.detail ? `<p>${esc(a.detail)}</p>` : ''}</li>`).join('') || '<li class="muted">No activity yet.</li>'}</ul>`;
    }
  } catch (error) {
    panel.innerHTML = `<div class="empty error"><p>${esc(errorMessage(error))}</p></div>`;
  }
}

export function bindCustomers() {
  $('#customer-new').addEventListener('click', () => openCustomerForm(null, (id) => {
    list?.refresh();
    window.location.hash = `#/customers/${id}`;
  }));
  $('#customer-export').addEventListener('click', exportCustomers);
  document.addEventListener('click', (event) => {
    const edit = event.target.closest('[data-customer-edit]');
    if (edit) {
      openCustomerForm(Number(edit.dataset.customerEdit), () => list?.refresh());
      return;
    }
    const remove = event.target.closest('[data-customer-delete]');
    if (remove) {
      const row = remove.closest('tr');
      const name = row?.querySelector('.person strong')?.textContent || 'this customer';
      deleteCustomer(Number(remove.dataset.customerDelete), name, () => list?.refresh());
    }
  });
}

registerPage('customers', { section: 'section-customers', render: renderList });
registerPage('customer', { section: 'section-customer', render: renderProfile });
