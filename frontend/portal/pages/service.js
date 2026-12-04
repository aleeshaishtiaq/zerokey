import { api } from '../api.js';
import { registerPage, setNavCount } from '../app.js';
import { localDateTime, openJobForm, openTicketForm } from '../forms.js';
import { applyPermissions, areaOptions, can, enumOptions, loadLookups, options, state } from '../state.js';
import {
  $, $$, ListView, badge, bindForm, closeDialog, confirmAction, detailGrid, errorMessage, esc, fmt,
  formHtml, icon, openDialog, tabs, toast,
} from '../ui.js';

/* Packages ---------------------------------------------------------------- */

const packageFields = [
  { name: 'name', label: 'Package name', required: true, minLength: 2, maxLength: 120, autofocus: true, placeholder: 'TCL Home 20' },
  { name: 'speed_mbps', label: 'Speed (Mbps)', type: 'number', integer: true, required: true, min: 1, max: 10000 },
  { name: 'price', label: 'Monthly price', type: 'money', required: true },
  { name: 'data_limit_gb', label: 'Data limit (GB)', type: 'number', integer: true, min: 1, max: 100000, hint: 'Leave empty for unlimited' },
  { name: 'fup_speed_mbps', label: 'Speed after limit (Mbps)', type: 'number', integer: true, min: 1, max: 10000 },
  { name: 'validity_days', label: 'Validity (days)', type: 'number', integer: true, required: true, min: 1, max: 365, value: 30 },
  { name: 'status', label: 'Status', type: 'select', required: true, placeholder: false, options: [{ value: 'active', label: 'Active, can be sold' }, { value: 'archived', label: 'Archived, existing customers only' }] },
  { name: 'description', label: 'Description', type: 'textarea', maxLength: 500, full: true, rows: 2 },
];

function packageForm(pkg) {
  const root = openDialog({
    title: pkg ? `Edit ${pkg.name}` : 'New package',
    subtitle: pkg ? `${pkg.subscribers} subscribers on this package` : 'Fields marked * are required',
    body: formHtml('package-form', packageFields, pkg || {}),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="package-form">${pkg ? 'Save package' : 'Create package'}</button>`,
  });
  bindForm($('#package-form', root), packageFields, async (data) => {
    if (pkg) await api.patch(`/packages/${pkg.id}`, data);
    else await api.post('/packages', data);
    closeDialog();
    toast(pkg ? 'Package saved.' : 'Package created.');
    await loadLookups();
    renderPackages();
  });
}

async function renderPackages() {
  const body = $('#packages-body');
  if (!body.children.length) body.innerHTML = '<div class="package-grid">' + '<article class="package-card"><span class="skeleton tall"></span></article>'.repeat(6) + '</div>';
  const data = await api.get('/packages', { page_size: 100, sort: 'price' });
  const max = Math.max(...data.items.map((p) => p.subscribers), 1);
  body.innerHTML = data.items.length ? `<div class="package-grid">${data.items.map((p, i) => `
    <article class="package-card ${p.status === 'archived' ? 'is-archived' : ''}" style="--i:${i}">
      <header><h2>${esc(p.name)}</h2>${p.status === 'archived' ? badge('archived') : ''}</header>
      <p class="speed"><strong>${p.speed_mbps}</strong><span>Mbps</span></p>
      <p class="price">${fmt.money(p.price)}<span> / ${p.validity_days} days</span></p>
      <p class="limit">${p.data_limit_gb ? `${fmt.number(p.data_limit_gb)} GB, then ${p.fup_speed_mbps || 1} Mbps` : 'Unlimited data'}</p>
      ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ''}
      <div class="subs"><span>${fmt.number(p.subscribers)} subscriber${p.subscribers === 1 ? '' : 's'}</span><span class="rank-track"><i style="--w:${(p.subscribers / max) * 100}%"></i></span></div>
      <footer><button class="button button-ghost button-small" type="button" data-package-edit="${p.id}" data-perm="billing">${icon('edit')}Edit</button>
      <button class="button button-danger-ghost button-small" type="button" data-package-delete="${p.id}" data-perm="delete" data-zerokey-sensitive>${icon('trash')}Delete</button></footer>
    </article>`).join('')}</div>` : '<div class="empty"><p>No packages yet. Create the first speed plan.</p></div>';
  applyPermissions(body);
  $$('[data-package-edit]', body).forEach((b) => b.addEventListener('click', () => packageForm(data.items.find((p) => p.id === Number(b.dataset.packageEdit)))));
  $$('[data-package-delete]', body).forEach((b) => b.addEventListener('click', async () => {
    const pkg = data.items.find((p) => p.id === Number(b.dataset.packageDelete));
    const ok = await confirmAction({
      title: 'Delete package',
      message: pkg.subscribers ? `<strong>${esc(pkg.name)}</strong> still has customers. Archive it instead so they keep their plan.` : `Delete <strong>${esc(pkg.name)}</strong>? This cannot be undone.`,
      confirmLabel: 'Delete package', sensitive: true,
    });
    if (!ok) return;
    try {
      await api.del(`/packages/${pkg.id}`);
      toast('Package deleted.');
      await loadLookups();
      renderPackages();
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }));
}

/* Tickets ------------------------------------------------------------------ */

let ticketList;

async function ticketDetails(id) {
  let t;
  try {
    t = await api.get(`/tickets/${id}`);
  } catch (error) {
    toast(errorMessage(error), 'error');
    return;
  }
  const canEdit = can('tickets');
  const select = (name, list, value, label) => `<label class="inline-field"><span>${label}</span><select id="${name}" ${canEdit ? '' : 'disabled'}>${list.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value ?? '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
  const body = `
    <div class="ticket-meta">${badge(t.status)} ${badge(t.priority)} ${t.sla_breached ? '<span class="badge badge-bad">SLA passed</span>' : ''}
      <span class="muted">SLA due ${fmt.dateTime(t.sla_due_at)}</span></div>
    ${detailGrid([
    ['Customer', t.customer ? `<a href="#/customers/${t.customer_id}">${esc(t.customer)}</a> <small>${esc(t.account_no)}, ${esc(t.customer_mobile)}</small>` : 'Network-wide', true],
    ['Category', fmt.label(t.category)], ['Opened', fmt.dateTime(t.created_at)], ['Resolved', t.resolved_at ? fmt.dateTime(t.resolved_at) : '—'],
  ])}
    <div class="ticket-controls">
      ${select('ticket-detail-status', enumOptions('ticket_statuses'), t.status, 'Status')}
      ${select('ticket-detail-priority', enumOptions('priorities'), t.priority, 'Priority')}
      ${select('ticket-detail-tech', [{ value: 0, label: 'Unassigned' }, ...options(state.lookups.technicians)], t.technician_id || 0, 'Technician')}
    </div>
    <h3 class="thread-title">Conversation</h3>
    <ol class="thread">${t.messages.map((m) => `<li class="${m.internal ? 'internal' : ''}"><div><strong>${esc(m.author)}</strong><time>${fmt.dateTime(m.created_at)}</time>${m.internal ? '<span class="tag">Internal</span>' : ''}</div><p>${esc(m.body)}</p></li>`).join('') || '<li class="muted">No messages yet.</li>'}</ol>
    ${canEdit && t.status !== 'closed' ? `<form id="ticket-reply-form" class="reply-form" novalidate>
      <div class="field field-full"><label for="f-body">Add a reply or note <span class="req" aria-hidden="true">*</span></label><textarea id="f-body" name="body" rows="3" maxlength="4000" required aria-describedby="f-body-error"></textarea><p class="field-error" id="f-body-error"></p></div>
      <div class="reply-row"><label class="check"><input type="checkbox" name="internal" id="f-internal"><span>Internal note (staff only)</span></label><button class="button button-ghost button-small" type="submit">${icon('send')}Add reply</button></div></form>` : ''}`;
  const root = openDialog({
    title: t.subject,
    subtitle: `${t.ticket_no}${t.technician ? `, assigned to ${t.technician}` : ''}`,
    size: 'lg',
    body,
    actions: `<button class="button button-ghost button-small" type="button" id="ticket-make-job" data-perm="jobs">${icon('jobs')}Send a team</button><span class="action-spacer"></span><button class="button button-outline button-small" data-dialog-close type="button">Close</button>${canEdit ? `<button class="button button-primary button-small" id="save-ticket-status" data-ticket-status="${t.id}" data-zerokey-sensitive>Save status</button>` : ''}`,
  });
  applyPermissions(root);
  $('#ticket-make-job', root)?.addEventListener('click', () => openJobForm({
    customer: t.customer_id ? { id: t.customer_id, account_no: t.account_no, full_name: t.customer } : null,
    ticket: t,
    onSaved: () => ticketList?.refresh(),
  }));
  const reply = $('#ticket-reply-form', root);
  if (reply) {
    bindForm(reply, [{ name: 'body', label: 'Reply', required: true, maxLength: 4000 }, { name: 'internal', label: 'Internal', type: 'checkbox' }], async (data) => {
      await api.post(`/tickets/${t.id}/messages`, data);
      toast('Reply added.');
      ticketDetails(t.id);
    });
  }
}

async function saveTicketStatus(id) {
  try {
    const t = await api.patch(`/tickets/${id}`, {
      status: $('#ticket-detail-status').value,
      priority: $('#ticket-detail-priority').value,
      technician_id: Number($('#ticket-detail-tech').value),
    });
    closeDialog();
    toast(`${t.ticket_no} saved as ${fmt.label(t.status).toLowerCase()}.`);
    ticketList?.refresh();
    ticketCounts();
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}

async function ticketCounts() {
  const [open, progress, resolved, all] = await Promise.all(['open', 'in_progress', 'resolved', ''].map((status) => api.get('/tickets', { status, page_size: 1 })));
  const el = $('#ticket-summary');
  if (!el) return;
  el.innerHTML = `<div><span>Open</span><strong id="ticket-open-count">${open.total}</strong></div><div><span>In progress</span><strong id="ticket-progress-count">${progress.total}</strong></div><div><span>Resolved</span><strong id="ticket-resolved-count">${resolved.total}</strong></div><div><span>All complaints</span><strong id="ticket-total-count">${all.total}</strong></div>`;
  setNavCount('ticket-nav-count', open.total + progress.total);
}

async function renderTickets({ query }) {
  const body = $('#tickets-body');
  body.innerHTML = '<div class="summary-strip" id="ticket-summary"></div><div class="panel list-panel" id="ticket-list"></div>';
  ticketCounts().catch(() => {});
  ticketList = new ListView($('#ticket-list'), {
    searchLabel: 'Search complaint number, subject, customer or account',
    sort: '-created_at',
    empty: 'No complaints. When a customer calls, register one with “New complaint”.',
    filters: [
      { name: 'status', label: 'Status', options: enumOptions('ticket_statuses') },
      { name: 'priority', label: 'Priority', options: enumOptions('priorities') },
      { name: 'category', label: 'Type', options: enumOptions('ticket_categories') },
      { name: 'technician_id', label: 'Technician', options: options(state.lookups.technicians) },
    ],
    columns: [
      { label: 'Complaint', render: (t) => `<button type="button" class="link-button" data-ticket-view="${t.id}"><strong>${esc(t.ticket_no)}</strong></button>` },
      { label: 'Subject', render: (t) => `${esc(t.subject)}<small class="sub">${esc(fmt.label(t.category))}</small>` },
      { label: 'Customer', sort: 'customer', render: (t) => (t.customer ? `<a href="#/customers/${t.customer_id}">${esc(t.customer)}</a>` : '<span class="muted">Network-wide</span>') },
      { label: 'Priority', sort: 'priority', render: (t) => badge(t.priority) },
      { label: 'Status', sort: 'status', render: (t) => badge(t.status) },
      { label: 'Technician', render: (t) => esc(t.technician || '—') },
      { label: 'SLA', sort: 'sla_due_at', render: (t) => (t.status === 'resolved' || t.status === 'closed' ? '<span class="muted">Done</span>' : `<span class="${t.sla_breached ? 'due' : ''}">${t.sla_breached ? 'Passed ' : 'Due '}${fmt.ago(t.sla_due_at)}</span>`) },
      { label: 'Opened', sort: 'created_at', className: 'nowrap', render: (t) => fmt.dateTime(t.created_at) },
      { label: '', render: (t) => `<button class="row-action" type="button" data-ticket-view="${t.id}" title="Open complaint" aria-label="Open ${esc(t.ticket_no)}">${icon('eye')}</button>` },
    ],
    load: (p) => api.get('/tickets', p),
    rowClass: (t) => (t.sla_breached ? 'row-overdue' : ''),
  });
  if (query.get('open')) ticketDetails(Number(query.get('open')));
}

/* Jobs and technicians ----------------------------------------------------- */

let jobList;
let jobTab = 'jobs';

async function jobDetails(id) {
  let j;
  try {
    j = await api.get(`/jobs/${id}`);
  } catch (error) {
    toast(errorMessage(error), 'error');
    return;
  }
  const canEdit = can('jobs');
  const materialFields = [
    { name: 'item', label: 'Item', required: true, minLength: 2, maxLength: 80, placeholder: 'Drop fibre (m)' },
    { name: 'quantity', label: 'Qty', type: 'number', integer: true, required: true, min: 1, max: 10000, value: 1 },
    { name: 'unit_cost', label: 'Unit cost (PKR)', type: 'number', min: 0, max: 1000000, step: '0.01', value: 0 },
  ];
  const total = j.materials.reduce((sum, m) => sum + m.quantity * m.unit_cost, 0);
  const statusFields = [
    { name: 'status', label: 'Status', type: 'select', required: true, placeholder: false, options: enumOptions('job_statuses'), value: j.status },
    { name: 'technician_id', label: 'Technician', type: 'select', numeric: true, options: [{ value: 0, label: 'Unassigned' }, ...options(state.lookups.technicians)], placeholder: false, value: j.technician_id || 0 },
    { name: 'scheduled_for', label: 'Visit time (Pakistan time)', type: 'datetime', required: true, value: localDateTime(j.scheduled_for) },
    { name: 'notes', label: 'Notes', type: 'textarea', maxLength: 2000, full: true, rows: 2, value: j.notes },
  ];
  const root = openDialog({
    title: `${fmt.label(j.kind)} visit`,
    subtitle: `${j.job_no}${j.customer ? `, ${j.customer}` : ''}`,
    size: 'lg',
    body: `<div class="ticket-meta">${badge(j.status)}<span class="muted">${fmt.dateTime(j.scheduled_for)}</span></div>
      ${detailGrid([
    ['Customer', j.customer ? `<a href="#/customers/${j.customer_id}">${esc(j.customer)}</a> <small>${esc(j.customer_mobile || '')}</small>` : '—', true],
    ['Address', j.address], ['Complaint', j.ticket_id ? `<a href="#/tickets?open=${j.ticket_id}">Open complaint</a>` : '—', true], ['Completed', j.completed_at ? fmt.dateTime(j.completed_at) : '—'],
  ])}
      ${canEdit ? formHtml('job-update-form', statusFields) : ''}
      <h3 class="thread-title">Materials used</h3>
      <table class="data-table compact"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Total</th><th></th></tr></thead><tbody>
      ${j.materials.map((m) => `<tr><td>${esc(m.item)}</td><td class="num">${m.quantity}</td><td class="num">${fmt.money(m.unit_cost)}</td><td class="num">${fmt.money(m.quantity * m.unit_cost)}</td><td>${canEdit ? `<button class="row-action delete" type="button" data-material-delete="${m.id}" aria-label="Remove ${esc(m.item)}">${icon('trash')}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No materials recorded.</td></tr>'}
      </tbody><tfoot><tr><td colspan="3">Materials total</td><td class="num">${fmt.money(total)}</td><td></td></tr></tfoot></table>
      ${canEdit ? `<form id="material-form" class="material-form" novalidate>${materialFields.map((f) => `<div class="field"><label for="f-${f.name}">${f.label}${f.required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label><input id="f-${f.name}" name="${f.name}" ${f.type === 'number' ? `type="number" min="${f.min}" max="${f.max}" step="${f.step || 1}"` : 'type="text" maxlength="80"'} value="${f.value ?? ''}" placeholder="${f.placeholder || ''}" aria-describedby="f-${f.name}-error"><p class="field-error" id="f-${f.name}-error"></p></div>`).join('')}<button class="button button-ghost button-small" type="submit">${icon('plus')}Add</button></form>` : ''}`,
    actions: `<button class="button button-outline" type="button" data-dialog-close>Close</button>${canEdit ? '<button class="button button-primary" type="submit" form="job-update-form">Save job</button>' : ''}`,
  });
  if (!canEdit) return;
  bindForm($('#job-update-form', root), statusFields, async (data) => {
    await api.patch(`/jobs/${j.id}`, { ...data, scheduled_for: `${data.scheduled_for}:00+05:00` });
    closeDialog();
    toast(`${j.job_no} saved.`);
    jobList?.refresh();
    loadLookups();
  });
  bindForm($('#material-form', root), materialFields, async (data) => {
    await api.post(`/jobs/${j.id}/materials`, data);
    toast('Material added.');
    jobDetails(j.id);
  });
  $$('[data-material-delete]', root).forEach((b) => b.addEventListener('click', async () => {
    try {
      await api.del(`/jobs/${j.id}/materials/${b.dataset.materialDelete}`);
      jobDetails(j.id);
    } catch (error) {
      toast(errorMessage(error), 'error');
    }
  }));
}

const technicianFields = [
  { name: 'name', label: 'Full name', required: true, minLength: 2, maxLength: 120, autofocus: true },
  { name: 'mobile', label: 'Mobile', required: true, pattern: 'mobile', mask: 'mobile', placeholder: '0300-1234567', type: 'tel' },
  { name: 'area_id', label: 'Base area', type: 'select', numeric: true, options: [] },
  { name: 'status', label: 'Status', type: 'select', required: true, placeholder: false, options: [] },
  { name: 'skills', label: 'Skills', maxLength: 200, full: true, placeholder: 'Fibre splicing, ONU setup' },
];

function technicianForm(tech, after) {
  const fields = technicianFields.map((f) => (f.name === 'area_id' ? { ...f, options: areaOptions() } : f.name === 'status' ? { ...f, options: enumOptions('technician_statuses') } : f));
  const root = openDialog({
    title: tech ? `Edit ${tech.name}` : 'Add technician',
    body: formHtml('technician-form', fields, tech || {}),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="technician-form">${tech ? 'Save' : 'Add technician'}</button>`,
  });
  bindForm($('#technician-form', root), fields, async (data) => {
    if (tech) await api.patch(`/technicians/${tech.id}`, data);
    else await api.post('/technicians', data);
    closeDialog();
    toast(tech ? 'Technician saved.' : 'Technician added.');
    await loadLookups();
    after?.();
  });
}

function showJobTab(tab, query) {
  jobTab = tab;
  const root = $('#job-list');
  if (tab === 'technicians') {
    jobList = new ListView(root, {
      searchLabel: 'Search name or mobile',
      empty: 'No technicians yet.',
      filters: [{ name: 'status', label: 'Status', options: enumOptions('technician_statuses') }],
      columns: [
        { label: 'Technician', render: (t) => `<strong>${esc(t.name)}</strong><small class="sub">${esc(t.skills || '')}</small>` },
        { label: 'Mobile', render: (t) => esc(t.mobile) },
        { label: 'Area', render: (t) => esc(t.area || '—') },
        { label: 'Status', render: (t) => badge(t.status) },
        { label: 'Open jobs', align: 'right', render: (t) => t.open_jobs },
        { label: '', render: (t) => `<div class="row-actions"><button class="row-action" type="button" data-tech-edit="${t.id}" data-perm="jobs" aria-label="Edit ${esc(t.name)}">${icon('edit')}</button><button class="row-action delete" type="button" data-tech-delete="${t.id}" data-perm="delete" data-zerokey-sensitive aria-label="Delete ${esc(t.name)}">${icon('trash')}</button></div>` },
      ],
      load: (p) => api.get('/technicians', p),
      onRows: (page, el) => {
        applyPermissions(el);
        $$('[data-tech-edit]', el).forEach((b) => b.addEventListener('click', () => technicianForm(page.items.find((t) => t.id === Number(b.dataset.techEdit)), () => jobList.refresh())));
        $$('[data-tech-delete]', el).forEach((b) => b.addEventListener('click', async () => {
          const tech = page.items.find((t) => t.id === Number(b.dataset.techDelete));
          const ok = await confirmAction({ title: 'Delete technician', message: `Delete <strong>${esc(tech.name)}</strong>? Past jobs keep their history without the name.`, confirmLabel: 'Delete', sensitive: true });
          if (!ok) return;
          try {
            await api.del(`/technicians/${tech.id}`);
            toast('Technician deleted.');
            await loadLookups();
            jobList.refresh();
          } catch (error) {
            toast(errorMessage(error), 'error');
          }
        }));
      },
    });
    return;
  }
  jobList = new ListView(root, {
    searchLabel: 'Search job number, customer or account',
    sort: '-scheduled_for',
    empty: 'No jobs scheduled.',
    filters: [
      { name: 'when', label: 'When', options: [{ value: 'today', label: 'Today' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }], value: query?.get('when') || '' },
      { name: 'status', label: 'Status', options: enumOptions('job_statuses') },
      { name: 'kind', label: 'Type', options: enumOptions('job_kinds') },
      { name: 'technician_id', label: 'Technician', options: options(state.lookups.technicians) },
    ],
    columns: [
      { label: 'Job', render: (j) => `<button type="button" class="link-button" data-job-view="${j.id}"><strong>${esc(j.job_no)}</strong></button>` },
      { label: 'Type', sort: 'kind', render: (j) => esc(fmt.label(j.kind)) },
      { label: 'Customer', render: (j) => (j.customer ? `<a href="#/customers/${j.customer_id}">${esc(j.customer)}</a><small class="sub">${esc(j.address || '')}</small>` : '—') },
      { label: 'Technician', sort: 'technician', render: (j) => esc(j.technician || 'Unassigned') },
      { label: 'Visit', sort: 'scheduled_for', className: 'nowrap', render: (j) => fmt.dateTime(j.scheduled_for) },
      { label: 'Status', sort: 'status', render: (j) => badge(j.status) },
      { label: '', render: (j) => `<button class="row-action" type="button" data-job-view="${j.id}" aria-label="Open ${esc(j.job_no)}">${icon('eye')}</button>` },
    ],
    load: (p) => api.get('/jobs', p),
  });
}

async function renderJobs({ query }) {
  const body = $('#jobs-body');
  body.innerHTML = '<div id="job-tabs"></div><div class="panel list-panel" id="job-list"></div>';
  tabs($('#job-tabs'), [{ id: 'jobs', label: 'Jobs' }, { id: 'technicians', label: 'Technicians' }], (tab) => showJobTab(tab, query), query.get('tab') || 'jobs');
  if (query.get('open')) jobDetails(Number(query.get('open')));
}

export function bindService() {
  $('#package-new').addEventListener('click', () => packageForm(null));
  $('#create-ticket').addEventListener('click', () => openTicketForm({ onSaved: (t) => { ticketList?.refresh(); ticketCounts(); ticketDetails(t.id); } }));
  $('#job-new').addEventListener('click', () => openJobForm({ onSaved: () => jobList?.refresh() }));
  $('#technician-new').addEventListener('click', () => technicianForm(null, () => jobTab === 'technicians' && jobList?.refresh()));
  document.addEventListener('click', (event) => {
    const ticket = event.target.closest('[data-ticket-view]');
    if (ticket) ticketDetails(Number(ticket.dataset.ticketView));
    const save = event.target.closest('[data-ticket-status]');
    if (save) saveTicketStatus(Number(save.dataset.ticketStatus));
    const job = event.target.closest('[data-job-view]');
    if (job) jobDetails(Number(job.dataset.jobView));
  });
}

registerPage('packages', { section: 'section-packages', render: renderPackages });
registerPage('tickets', { section: 'section-tickets', render: renderTickets });
registerPage('jobs', { section: 'section-jobs', render: renderJobs });
