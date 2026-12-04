import { api } from './api.js';
import { areaOptions, enumOptions, options, state } from './state.js';
import { $, bindForm, closeDialog, esc, fmt, formHtml, openDialog, toast } from './ui.js';

const sens = 'data-zerokey-sensitive';

function customerLabel(customer) {
  return customer ? `${customer.account_no} ${customer.full_name}` : '';
}

/* Customers ------------------------------------------------------------- */

function customerSections(values, isEdit) {
  const city = values.city || 'Islamabad';
  return [
    {
      title: 'Personal details',
      fields: [
        { name: 'full_name', label: 'Full name', required: true, minLength: 2, maxLength: 120, autofocus: true, autocomplete: 'name' },
        { name: 'father_name', label: 'Father / husband name', maxLength: 120 },
        { name: 'cnic', label: 'CNIC', required: true, pattern: 'cnic', mask: 'cnic', placeholder: '12345-1234567-1', hint: '13 digits, dashes are added for you' },
        { name: 'mobile', label: 'Mobile', required: true, pattern: 'mobile', mask: 'mobile', placeholder: '0300-1234567', type: 'tel' },
        { name: 'alt_mobile', label: 'Alternate mobile', pattern: 'mobile', mask: 'mobile', placeholder: '0300-1234567', type: 'tel' },
        { name: 'email', label: 'Email', type: 'email', pattern: 'email', placeholder: 'name@example.com' },
      ],
    },
    {
      title: 'Installation address',
      fields: [
        { name: 'address', label: 'Street address', type: 'textarea', required: true, minLength: 5, maxLength: 300, full: true, rows: 2, placeholder: 'House, street, sector or block' },
        { name: 'city', label: 'City', type: 'select', required: true, options: enumOptions('cities'), placeholder: false, value: city },
        { name: 'area_id', label: 'Area', type: 'select', numeric: true, options: areaOptions(city), placeholder: 'Choose an area' },
        { name: 'gps_lat', label: 'Latitude', type: 'number', step: 'any', min: 23.5, max: 37.2, placeholder: '33.6844', hint: 'Optional, from the technician’s phone' },
        { name: 'gps_lng', label: 'Longitude', type: 'number', step: 'any', min: 60.8, max: 77.9, placeholder: '73.0479' },
      ],
    },
    {
      title: 'Connection',
      fields: [
        { name: 'connection_type', label: 'Connection type', type: 'select', required: true, options: enumOptions('connection_types'), placeholder: false },
        ...(isEdit ? [] : [{ name: 'package_id', label: 'Package', type: 'select', required: true, numeric: true, options: options(state.lookups.packages, (p) => `${p.name}, ${fmt.money(p.price)}`) }]),
        ...(isEdit ? [] : [{ name: 'pppoe_username', label: 'PPPoE username', required: true, pattern: 'pppoe', mask: 'lower', placeholder: 'ali.khan', hint: 'A password is made and shown once after saving' }]),
        { name: 'static_ip', label: 'Static IP', pattern: 'ipv4', placeholder: '110.93.200.15', hint: 'Only for business packages' },
        { name: 'mac_address', label: 'Router MAC', pattern: 'mac', mask: 'mac', placeholder: 'AA:BB:CC:DD:EE:FF' },
        { name: 'onu_serial', label: 'ONU serial', maxLength: 40 },
        { name: 'router_model', label: 'Router model', maxLength: 60 },
        { name: 'installation_date', label: 'Installation date', type: 'date' },
        { name: 'reseller_id', label: 'Reseller', type: 'select', numeric: true, options: options(state.lookups.resellers), placeholder: 'Direct (no reseller)' },
      ],
    },
    {
      title: 'Billing',
      fields: [
        { name: 'billing_day', label: 'Billing day', type: 'number', integer: true, required: true, min: 1, max: 28, value: 1, hint: 'Day of the month the bill is made (1-28)' },
        ...(isEdit ? [] : [{ name: 'status', label: 'Start as', type: 'select', required: true, placeholder: false, options: [{ value: 'pending', label: 'Pending installation' }, { value: 'active', label: 'Active now' }] }]),
      ],
    },
  ];
}

function bindCityArea(form) {
  const city = form.elements.namedItem('city');
  const area = form.elements.namedItem('area_id');
  city.addEventListener('change', () => {
    area.innerHTML = `<option value="">Choose an area</option>${areaOptions(city.value).map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}`;
  });
}

export async function openCustomerForm(customerId, onSaved) {
  const isEdit = Boolean(customerId);
  const values = isEdit ? await api.get(`/customers/${customerId}`, { reveal: true }) : {};
  const sections = customerSections(values, isEdit);
  const fields = sections.flatMap((s) => s.fields);
  const formId = isEdit ? 'customer-edit-form' : 'customer-create-form';
  const root = openDialog({
    title: isEdit ? 'Edit customer' : 'New customer',
    subtitle: isEdit ? `${values.account_no}, ${values.full_name}` : 'Fields marked * are required',
    size: 'lg',
    body: formHtml(formId, fields, values, { sections }),
    actions: isEdit
      ? `<button class="button button-outline button-small" type="button" data-dialog-close>Cancel</button><button class="button button-primary button-small" type="submit" form="customer-edit-form" data-zerokey-sensitive>Save changes</button>`
      : `<button class="button button-outline button-small" type="button" data-dialog-close>Cancel</button><button class="button button-primary button-small" type="submit" form="customer-create-form">Create customer</button>`,
  });
  const form = $(`#${formId}`, root);
  bindCityArea(form);
  bindForm(form, fields, async (data) => {
    if (isEdit) {
      await api.patch(`/customers/${customerId}`, data);
      closeDialog();
      toast(`${values.account_no} saved.`);
      onSaved?.(customerId);
      return;
    }
    const result = await api.post('/customers', data);
    onSaved?.(result.customer.id);
    showOneTimePassword(result.customer, result.pppoe_password, 'Customer created');
  });
}

export function showOneTimePassword(customer, password, title) {
  const root = openDialog({
    title,
    persist: true,
    subtitle: `${customer.account_no}, ${customer.full_name}`,
    size: 'sm',
    body: `<p>Give these PPPoE details to the customer or technician. The password is shown only now. The portal keeps only a secure hash of it, so it cannot be shown again.</p>
      <dl class="secret-box"><div><dt>Username</dt><dd>${esc(customer.pppoe_username)}</dd></div><div><dt>Password</dt><dd><code id="otp-value">${esc(password)}</code></dd></div></dl>`,
    actions: `<button class="button button-outline" type="button" id="otp-copy">Copy password</button><button class="button button-primary" type="button" data-dialog-close>Done</button>`,
  });
  $('#otp-copy', root).addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(password);
      toast('Password copied.');
    } catch {
      toast('Copy is blocked here. Select the password and copy it.', 'warning');
    }
  });
}

/* Payments, adjustments, refunds ------------------------------------------------ */

export async function openPaymentForm({ customer = null, invoice = null, onSaved } = {}) {
  let invoiceOptions = [];
  if (customer) {
    const open = await api.get(`/customers/${customer.id}/invoices`, { page_size: 24 });
    invoiceOptions = open.items.filter((i) => i.status === 'unpaid' || i.status === 'partial')
      .map((i) => ({ value: i.id, label: `${i.invoice_no}, ${fmt.money(i.total - i.paid)} open` }));
  }
  const due = invoice ? invoice.total - invoice.paid : customer?.balance > 0 ? customer.balance : '';
  const fields = [
    ...(customer ? [] : [{ name: 'customer_id', label: 'Customer', type: 'customer', required: true, full: true, autofocus: true }]),
    { name: 'amount', label: 'Amount received', type: 'money', required: true, value: due ? Number(due).toFixed(2).replace(/\.00$/, '') : '', autofocus: Boolean(customer) },
    { name: 'method', label: 'Method', type: 'select', required: true, options: enumOptions('payment_methods'), placeholder: false },
    { name: 'reference', label: 'Reference / transaction ID', maxLength: 60, placeholder: 'For JazzCash, Easypaisa, bank or card' },
    ...(invoiceOptions.length ? [{ name: 'invoice_id', label: 'Apply to invoice', type: 'select', numeric: true, options: invoiceOptions, placeholder: 'Oldest open invoice first', value: invoice?.id }] : []),
  ];
  const root = openDialog({
    title: 'Record payment',
    subtitle: customer ? `${customerLabel(customer)}, balance ${fmt.money(customer.balance)}` : 'Find the customer, then enter the amount',
    body: formHtml('payment-form', fields),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="payment-form" ${sens}>Save payment</button>`,
  });
  bindForm($('#payment-form', root), fields, async (data) => {
    const body = { ...data, customer_id: customer ? customer.id : data.customer_id };
    if (!body.invoice_id) delete body.invoice_id;
    const payment = await api.post('/payments', body);
    closeDialog();
    toast(`Payment ${payment.receipt_no} saved. Balance now ${fmt.money(payment.balance)}.`);
    onSaved?.(payment);
  });
}

export function openAdjustmentForm(customer, onSaved) {
  const fields = [
    { name: 'kind', label: 'Type', type: 'select', required: true, placeholder: false, options: [
      { value: 'discount', label: 'Discount (lowers the balance)' },
      { value: 'credit', label: 'Credit (lowers the balance)' },
      { value: 'charge', label: 'Extra charge (makes an invoice)' },
    ] },
    { name: 'amount', label: 'Amount', type: 'money', required: true },
    { name: 'reason', label: 'Reason', type: 'textarea', required: true, minLength: 3, maxLength: 200, full: true, rows: 2, placeholder: 'For example: outage credit for 3 days' },
  ];
  const root = openDialog({
    title: 'Discount or adjustment',
    subtitle: `${customerLabel(customer)}, balance ${fmt.money(customer.balance)}`,
    body: formHtml('adjustment-form', fields),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="adjustment-form" ${sens}>Save adjustment</button>`,
  });
  bindForm($('#adjustment-form', root), fields, async (data) => {
    const result = await api.post('/adjustments', { ...data, customer_id: customer.id });
    closeDialog();
    toast(`Adjustment saved. Balance now ${fmt.money(result.balance)}.`);
    onSaved?.(result);
  });
}

export async function openRefundForm(paymentId, onSaved) {
  const detail = await api.get(`/payments/${paymentId}`);
  const available = detail.payment.amount - detail.refunded;
  const fields = [
    { name: 'amount', label: 'Refund amount', type: 'money', required: true, max: available, value: available > 0 ? available : '', hint: `Up to ${fmt.money(available)} can be refunded` },
    { name: 'method', label: 'Refund by', type: 'select', required: true, options: enumOptions('payment_methods'), placeholder: false, value: detail.payment.method },
    { name: 'reason', label: 'Reason', type: 'textarea', required: true, minLength: 3, maxLength: 200, full: true, rows: 2 },
  ];
  const root = openDialog({
    title: 'Refund payment',
    subtitle: `${detail.payment.receipt_no}, ${detail.customer.full_name}, paid ${fmt.money(detail.payment.amount)}`,
    body: available > 0 ? formHtml('refund-form', fields) : '<p>This payment has already been refunded in full.</p>',
    actions: available > 0
      ? `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-danger" type="submit" form="refund-form" ${sens}>Refund</button>`
      : '<button class="button button-primary" type="button" data-dialog-close>Close</button>',
  });
  if (available <= 0) return;
  bindForm($('#refund-form', root), fields, async (data) => {
    const result = await api.post('/refunds', { ...data, payment_id: paymentId });
    closeDialog();
    toast(`Refund of ${fmt.money(result.amount)} saved.`);
    onSaved?.(result);
  });
}

/* Tickets and jobs ------------------------------------------------------------- */

const REQUEST_PRESETS = {
  complaint: { title: 'New complaint', subject: 'What is the complaint?', placeholder: 'For example: No internet since morning' },
  package_change: { title: 'Package change request', category: 'package_change', subject: 'What does the customer want?', placeholder: 'For example: Upgrade from 20 Mbps to 50 Mbps', button: 'Register request' },
  relocation: { title: 'Shifting request', category: 'relocation', subject: 'Where is the customer moving?', placeholder: 'New address and preferred date', visit: 'relocation', button: 'Register request' },
  disconnection: { title: 'Disconnection request', category: 'disconnection', subject: 'Why does the customer want to disconnect?', placeholder: 'For example: Moving abroad', visit: 'disconnection', button: 'Register request' },
};

export function openTicketForm({ customer = null, onSaved, kind = 'complaint' } = {}) {
  const preset = REQUEST_PRESETS[kind] || REQUEST_PRESETS.complaint;
  const fields = [
    ...(customer ? [] : [{ name: 'customer_id', label: 'Customer', type: 'customer', full: true, autofocus: true, required: kind !== 'complaint', hint: kind === 'complaint' ? 'Leave empty for an area-wide problem' : 'Type a name, account number or mobile and choose' }]),
    { name: 'subject', label: preset.subject, required: true, minLength: 3, maxLength: 160, full: true, autofocus: Boolean(customer), placeholder: preset.placeholder },
    { name: 'category', label: kind === 'complaint' ? 'Type of complaint' : 'Type of request', type: 'select', required: true, options: enumOptions('ticket_categories'), value: preset.category || '' },
    { name: 'priority', label: 'Priority', type: 'select', required: true, placeholder: false, value: 'medium', options: enumOptions('priorities'), hint: 'Urgent 4 h, high 8 h, medium 24 h, low 72 h' },
    { name: 'message', label: 'What the customer told us', type: 'textarea', maxLength: 4000, full: true, rows: 3 },
    { name: 'schedule_visit', label: 'Send a technician team to the customer', type: 'checkbox', full: true, value: Boolean(preset.visit), hint: 'Creates a visit job linked to this record' },
    { name: 'visit_kind', label: 'Visit type', type: 'select', placeholder: false, options: [
      { value: 'repair', label: 'Repair' }, { value: 'team_visit', label: 'Team visit (check and advise)' },
      { value: 'relocation', label: 'Shifting / relocation' }, { value: 'disconnection', label: 'Disconnection (collect equipment)' },
      { value: 'survey', label: 'Site survey' },
    ], value: preset.visit || 'repair' },
    { name: 'visit_at', label: 'Visit time (Pakistan time)', type: 'datetime', value: localDateTime() },
    { name: 'technician_id', label: 'Technician', type: 'select', numeric: true, options: options(state.lookups.technicians, (t) => `${t.name} (${t.status.replace('_', ' ')})`), placeholder: 'Assign later' },
  ];
  const body = `${formHtml('ticket-create-form', fields)}
    <div class="telemetry-note"><small class="ticket-telemetry-note" id="ticket-telemetry-note">The ZeroKey extension only reads keyboard and mouse timing summaries on this page, never the text you type.</small><span class="ticket-telemetry-status" id="telemetry-status" role="status" aria-live="polite">Waiting for the ZeroKey extension to load.</span></div>`;
  const root = openDialog({
    title: preset.title,
    subtitle: customer ? customerLabel(customer) : 'Fields marked * are required',
    body,
    actions: `<button class="button button-outline button-small" data-dialog-close type="button">Cancel</button><button class="button button-primary button-small" type="submit" form="ticket-create-form" data-zerokey-sensitive>${preset.button || 'Register complaint'}</button>`,
  });
  const form = $('#ticket-create-form', root);
  const visitFields = ['visit_kind', 'visit_at'];
  const syncVisit = () => {
    const on = form.elements.namedItem('schedule_visit').checked;
    visitFields.forEach((name) => { form.querySelector(`#f-${name}`).closest('.field').hidden = !on; });
    const category = form.elements.namedItem('category').value;
    if (on && category === 'team_visit') form.elements.namedItem('visit_kind').value = 'team_visit';
  };
  form.addEventListener('change', (event) => {
    if (event.target.name === 'category' && ['repair_request', 'team_visit'].includes(event.target.value)) {
      form.elements.namedItem('schedule_visit').checked = true;
    }
    syncVisit();
  });
  syncVisit();
  bindForm(form, fields, async (data) => {
    const customerId = customer ? customer.id : data.customer_id;
    const payload = { ...data, customer_id: customerId };
    if (data.schedule_visit) {
      if (!customerId) throw new Error('Choose the customer the team should visit.');
      if (!data.visit_at) throw new Error('Choose when the team should visit.');
      payload.visit_at = `${data.visit_at}:00+05:00`;
    } else {
      delete payload.visit_kind;
      delete payload.visit_at;
    }
    const ticket = await api.post('/tickets', payload);
    closeDialog();
    const noun = kind === 'complaint' ? 'Complaint' : 'Request';
    toast(ticket.job_no ? `${noun} ${ticket.ticket_no} registered and visit ${ticket.job_no} scheduled.` : `${noun} ${ticket.ticket_no} registered.`);
    onSaved?.(ticket);
  });
}

export function openConnectionRequestForm(onSaved) {
  const sections = [
    {
      title: 'Applicant',
      fields: [
        { name: 'full_name', label: 'Full name', required: true, minLength: 2, maxLength: 120, autofocus: true, autocomplete: 'name' },
        { name: 'father_name', label: 'Father / husband name', maxLength: 120 },
        { name: 'cnic', label: 'CNIC', required: true, pattern: 'cnic', mask: 'cnic', placeholder: '12345-1234567-1' },
        { name: 'mobile', label: 'Mobile', required: true, pattern: 'mobile', mask: 'mobile', type: 'tel', placeholder: '0300-1234567' },
        { name: 'email', label: 'Email', type: 'email', pattern: 'email', full: true },
      ],
    },
    {
      title: 'Where to connect',
      fields: [
        { name: 'address', label: 'Street address', type: 'textarea', required: true, minLength: 5, maxLength: 300, full: true, rows: 2, placeholder: 'House, street, sector or block' },
        { name: 'city', label: 'City', type: 'select', required: true, placeholder: false, options: enumOptions('cities'), value: 'Islamabad' },
        { name: 'area_id', label: 'Area', type: 'select', numeric: true, options: areaOptions('Islamabad'), placeholder: 'Choose an area' },
      ],
    },
    {
      title: 'Connection wanted',
      fields: [
        { name: 'package_id', label: 'Package', type: 'select', required: true, numeric: true, options: options(state.lookups.packages, (p) => `${p.name}, ${p.speed_mbps} Mbps, ${fmt.money(p.price)}`) },
        { name: 'connection_type', label: 'Connection type', type: 'select', required: true, placeholder: false, options: enumOptions('connection_types') },
        { name: 'reseller_id', label: 'Came through reseller', type: 'select', numeric: true, options: options(state.lookups.resellers), placeholder: 'Direct (no reseller)' },
      ],
    },
    {
      title: 'Visit',
      note: 'Leave the time empty to schedule the visit later.',
      fields: [
        { name: 'visit_kind', label: 'Visit type', type: 'select', placeholder: false, options: [{ value: 'survey', label: 'Site survey first' }, { value: 'installation', label: 'Installation' }] },
        { name: 'visit_at', label: 'Visit time (Pakistan time)', type: 'datetime' },
        { name: 'technician_id', label: 'Technician', type: 'select', numeric: true, options: options(state.lookups.technicians, (t) => `${t.name} (${t.status.replace('_', ' ')})`), placeholder: 'Assign later' },
        { name: 'notes', label: 'Notes', type: 'textarea', maxLength: 2000, full: true, rows: 2, placeholder: 'For example: wants the router on the first floor' },
      ],
    },
  ];
  const fields = sections.flatMap((s) => s.fields);
  const root = openDialog({
    title: 'New connection request',
    subtitle: 'Fields marked * are required',
    size: 'lg',
    body: formHtml('connection-form', fields, {}, { sections }),
    actions: '<button class="button button-outline button-small" type="button" data-dialog-close>Cancel</button><button class="button button-primary button-small" type="submit" form="connection-form">Register request</button>',
  });
  const form = $('#connection-form', root);
  bindCityArea(form);
  bindForm(form, fields, async (data) => {
    const payload = { ...data };
    if (data.visit_at) payload.visit_at = `${data.visit_at}:00+05:00`;
    else delete payload.visit_at;
    const result = await api.post('/connection-requests', payload);
    closeDialog();
    toast(result.job_no
      ? `Request ${result.customer.account_no} registered and visit ${result.job_no} scheduled.`
      : `Request ${result.customer.account_no} registered.`);
    onSaved?.(result);
  });
}

function localDateTime(value) {
  const date = value ? new Date(value) : new Date(Date.now() + 86_400_000);
  if (!value) date.setHours(10, 0, 0, 0);
  const pk = new Date(date.toLocaleString('en-US', { timeZone: 'Asia/Karachi' }));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pk.getFullYear()}-${pad(pk.getMonth() + 1)}-${pad(pk.getDate())}T${pad(pk.getHours())}:${pad(pk.getMinutes())}`;
}

export function openJobForm({ customer = null, ticket = null, onSaved, kind = '' } = {}) {
  const fields = [
    ...(customer ? [] : [{ name: 'customer_id', label: 'Customer', type: 'customer', full: true, autofocus: true }]),
    { name: 'kind', label: 'Job type', type: 'select', required: true, options: enumOptions('job_kinds'), value: kind || (ticket ? 'repair' : '') },
    { name: 'technician_id', label: 'Technician', type: 'select', numeric: true, options: options(state.lookups.technicians, (t) => `${t.name} (${t.status.replace('_', ' ')})`), placeholder: 'Assign later' },
    { name: 'scheduled_for', label: 'Visit time (Pakistan time)', type: 'datetime', required: true, value: localDateTime() },
    { name: 'notes', label: 'Notes for the technician', type: 'textarea', maxLength: 2000, full: true, rows: 3 },
  ];
  const root = openDialog({
    title: 'Schedule a job',
    subtitle: customer ? customerLabel(customer) : 'Fields marked * are required',
    body: formHtml('job-form', fields),
    actions: `<button class="button button-outline" type="button" data-dialog-close>Cancel</button><button class="button button-primary" type="submit" form="job-form">Schedule job</button>`,
  });
  bindForm($('#job-form', root), fields, async (data) => {
    const body = { ...data, customer_id: customer ? customer.id : data.customer_id, ticket_id: ticket?.id ?? null, scheduled_for: `${data.scheduled_for}:00+05:00` };
    const job = await api.post('/jobs', body);
    closeDialog();
    toast(`Job ${job.job_no} scheduled.`);
    onSaved?.(job);
  });
}

export { localDateTime };
