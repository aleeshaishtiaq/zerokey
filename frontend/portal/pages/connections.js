import { api } from '../api.js';
import { registerPage, setNavCount } from '../app.js';
import { openConnectionRequestForm, openJobForm, showOneTimePassword } from '../forms.js';
import { applyPermissions, enumOptions } from '../state.js';
import { $, ListView, badge, confirmAction, errorMessage, esc, fmt, icon, toast } from '../ui.js';

let list;

function visitCell(c) {
  if (!c.visit) return '<span class="muted">Not scheduled</span>';
  const v = c.visit;
  return `<a href="#/jobs?open=${v.id}">${esc(fmt.label(v.kind))}</a> ${badge(v.status)}<small class="sub">${fmt.dateTime(v.scheduled_for)}${v.technician ? `, ${esc(v.technician)}` : ''}</small>`;
}

async function activate(c) {
  const ok = await confirmAction({
    title: 'Connection installed',
    message: `Mark <strong>${esc(c.full_name)}</strong> as installed and turn the service on? New PPPoE login details are made and shown once.`,
    confirmLabel: 'Activate connection',
    tone: 'primary',
  });
  if (!ok) return;
  try {
    const result = await api.post(`/customers/${c.id}/activate`);
    list?.refresh();
    if (result.pppoe_password) showOneTimePassword(c, result.pppoe_password, 'Connection active');
    else toast('Connection is active.');
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}

function render() {
  list = new ListView($('#connections-body'), {
    searchLabel: 'Search name, account, mobile or CNIC',
    empty: 'No one is waiting for a connection. Register a new request with “New connection request”.',
    emptyAction: '',
    filters: [{ name: 'city', label: 'City', options: enumOptions('cities') }],
    columns: [
      { label: 'Request', render: (c) => `<a class="person" href="#/customers/${c.id}"><span><strong>${esc(c.full_name)}</strong><small>${esc(c.account_no)}, ${esc(c.mobile)}</small></span></a>` },
      { label: 'Address', className: 'clip', render: (c) => `${esc(c.address)}<small class="sub">${esc(c.area || '')}${c.area ? ', ' : ''}${esc(c.city)}</small>` },
      { label: 'Package', render: (c) => `${esc(c.package || '—')}<small class="sub">${esc(fmt.label(c.connection_type))}</small>` },
      { label: 'Requested', className: 'nowrap', render: (c) => `${fmt.date(c.created_at)}<small class="sub">${fmt.ago(c.created_at)}</small>` },
      { label: 'Visit', render: visitCell },
      { label: '', render: (c) => `<div class="row-actions">
        ${c.visit ? '' : `<button class="button button-ghost button-small" type="button" data-visit="${c.id}" data-perm="jobs">${icon('jobs')}Schedule visit</button>`}
        <button class="button button-primary button-small" type="button" data-activate="${c.id}" data-perm="customers">${icon('check')}Installed</button></div>` },
    ],
    load: (p) => api.get('/connection-requests', p),
    onRows: (page, root) => {
      applyPermissions(root);
      if (!list || (!list.state.q && !list.hasFilters())) setNavCount('connection-nav-count', page.total);
      const find = (id) => page.items.find((c) => c.id === Number(id));
      root.querySelectorAll('[data-activate]').forEach((b) => b.addEventListener('click', () => activate(find(b.dataset.activate))));
      root.querySelectorAll('[data-visit]').forEach((b) => b.addEventListener('click', () => {
        const c = find(b.dataset.visit);
        openJobForm({ customer: c, kind: 'survey', onSaved: () => list.refresh() });
      }));
    },
  });
}

export function refreshConnections() {
  list?.refresh();
}

export function bindConnections() {
  $('#connection-new').addEventListener('click', () => openConnectionRequestForm(() => list?.refresh()));
}

registerPage('connections', { section: 'section-connections', render });
