import { api } from '../api.js';
import { registerPage } from '../app.js';
import { openPaymentForm, openRefundForm } from '../forms.js';
import { applyPermissions, enumOptions } from '../state.js';
import {
  $, ListView, badge, confirmAction, errorMessage, esc, fmt, icon, printDocument, tabs, toast,
} from '../ui.js';
import { runBilling } from './dashboard.js';

let current = 'invoices';
let activeList;

function companyBlock(company) {
  return `<div class="doc-company"><div class="doc-brand"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 28a16 16 0 0 1 32 0M14 28a10 10 0 0 1 20 0M20 28a4 4 0 0 1 8 0"/><circle cx="24" cy="35" r="2.7"/><path d="M9 38h30"/></svg><strong>${esc(company.company_name)}</strong></div>
    <p>${esc(company.company_address)}<br>${esc(company.company_phone)}, ${esc(company.company_email)}</p></div>`;
}

export async function invoiceDocument(id) {
  try {
    const data = await api.get(`/invoices/${id}`);
    const i = data.invoice;
    const c = data.customer;
    printDocument(`<article class="doc">
      <header class="doc-head">${companyBlock(data.company)}<div class="doc-title"><h1>Invoice</h1><p>${esc(i.invoice_no)}</p>${badge(i.status)}</div></header>
      <section class="doc-parties"><div><h2>Bill to</h2><p><strong>${esc(c.full_name)}</strong><br>Account ${esc(c.account_no)}<br>${esc(c.address)}<br>${esc(c.mobile)}</p></div>
      <div><h2>Details</h2><p>Issued ${fmt.date(i.issue_date)}<br>Due ${fmt.date(i.due_date)}${i.period_start ? `<br>Service ${fmt.date(i.period_start)} to ${fmt.date(i.period_end)}` : ''}<br>Package ${esc(c.package || '—')}</p></div></section>
      <table class="doc-table"><thead><tr><th>Description</th><th class="num">Amount</th></tr></thead><tbody>
        <tr><td>${esc(i.description)}</td><td class="num">${fmt.money(i.amount)}</td></tr>
        ${i.discount ? `<tr><td>Discount</td><td class="num">− ${fmt.money(i.discount)}</td></tr>` : ''}
        ${i.tax ? `<tr><td>Tax</td><td class="num">${fmt.money(i.tax)}</td></tr>` : ''}
        ${i.late_fee ? `<tr><td>Late payment fee</td><td class="num">${fmt.money(i.late_fee)}</td></tr>` : ''}
      </tbody><tfoot><tr><td>Total</td><td class="num">${fmt.money(i.total)}</td></tr><tr><td>Paid</td><td class="num">${fmt.money(i.paid)}</td></tr><tr class="doc-due"><td>Amount due</td><td class="num">${fmt.money(Math.max(i.total - i.paid, 0))}</td></tr></tfoot></table>
      ${data.payments.length ? `<p class="doc-note">Payments: ${data.payments.map((p) => `${esc(p.receipt_no)} ${fmt.money(p.amount)} on ${fmt.date(p.received_at)}`).join('; ')}</p>` : ''}
      <p class="doc-note">Pay by JazzCash, Easypaisa, bank transfer or at any TCL office. Quote your account number ${esc(c.account_no)}. Service may be suspended when a bill stays unpaid after the due date.</p>
    </article>`, `${i.invoice_no} ${c.full_name}`);
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}

export async function receiptDocument(id) {
  try {
    const data = await api.get(`/payments/${id}`);
    const p = data.payment;
    const c = data.customer;
    printDocument(`<article class="doc doc-receipt">
      <header class="doc-head">${companyBlock(data.company)}<div class="doc-title"><h1>Payment receipt</h1><p>${esc(p.receipt_no)}</p></div></header>
      <section class="doc-parties"><div><h2>Received from</h2><p><strong>${esc(c.full_name)}</strong><br>Account ${esc(c.account_no)}<br>${esc(c.mobile)}</p></div>
      <div><h2>Payment</h2><p>${fmt.dateTime(p.received_at)}<br>${esc(fmt.label(p.method))}${p.reference ? `, ref ${esc(p.reference)}` : ''}<br>Received by ${esc(p.received_by)}</p></div></section>
      <div class="doc-amount"><span>Amount received</span><strong>${fmt.money(p.amount)}</strong></div>
      ${data.refunded ? `<p class="doc-note">Refunded so far: ${fmt.money(data.refunded)}</p>` : ''}
      <p class="doc-note">Balance after this payment: ${fmt.money(c.balance)}. Thank you for choosing TCL.</p>
    </article>`, `${p.receipt_no} ${c.full_name}`);
  } catch (error) {
    toast(errorMessage(error), 'error');
  }
}

async function summary() {
  const s = await api.get('/billing/summary');
  $('#billing-summary').innerHTML = `
    <div><span>Billed this month</span><strong>${fmt.money(s.billed_this_month)}</strong></div>
    <div><span>Collected this month</span><strong>${fmt.money(s.collected_this_month)}</strong></div>
    <div class="${s.outstanding > 0 ? 'warn' : ''}"><span>Outstanding</span><strong>${fmt.money(s.outstanding)}</strong></div>
    <div class="${s.overdue_invoices ? 'bad' : ''}"><span>Overdue invoices</span><strong>${fmt.number(s.overdue_invoices)}</strong></div>
    <div><span>Refunded this month</span><strong>${fmt.money(s.refunded_this_month)}</strong></div>
    <div><span>Billing last ran</span><strong>${s.last_run ? fmt.date(s.last_run) : 'Not yet'}</strong></div>`;
}

function customerCell(row) {
  return `<a class="person" href="#/customers/${row.customer_id}"><span><strong>${esc(row.customer)}</strong><small>${esc(row.account_no)}</small></span></a>`;
}

function showTab(tab, query) {
  current = tab;
  const root = $('#billing-list');
  const lists = {
    invoices: () => new ListView(root, {
      searchLabel: 'Search invoice number, customer or account',
      sort: '-issue_date',
      empty: 'No invoices yet. Run billing to create this month’s invoices.',
      filters: [
        { name: 'status', label: 'Status', options: ['unpaid', 'partial', 'paid', 'void'] },
        { name: 'month', label: 'Month', type: 'month' },
        { name: 'overdue', label: 'Overdue only', type: 'toggle', value: query?.get('overdue') === '1' },
      ],
      columns: [
        { label: 'Invoice', sort: 'invoice_no', render: (i) => `<strong>${esc(i.invoice_no)}</strong><small class="sub">${esc(i.description)}</small>` },
        { label: 'Customer', sort: 'customer', render: customerCell },
        { label: 'Issued', sort: 'issue_date', className: 'nowrap', render: (i) => fmt.date(i.issue_date) },
        { label: 'Due', sort: 'due_date', className: 'nowrap', render: (i) => fmt.date(i.due_date) },
        { label: 'Total', sort: 'total', align: 'right', render: (i) => `${fmt.money(i.total)}${i.late_fee ? `<small class="sub">incl. late fee ${fmt.money(i.late_fee)}</small>` : ''}` },
        { label: 'Paid', align: 'right', render: (i) => fmt.money(i.paid) },
        { label: 'Status', sort: 'status', render: (i) => badge(i.status) },
        { label: 'Actions', render: (i) => `<div class="row-actions">
          <button class="row-action" type="button" data-invoice-print="${i.id}" title="Print or save as PDF" aria-label="Print ${esc(i.invoice_no)}">${icon('print')}</button>
          ${i.status === 'unpaid' || i.status === 'partial' ? `<button class="row-action" type="button" data-invoice-pay="${i.id}" data-perm="billing" title="Record payment" aria-label="Record payment for ${esc(i.invoice_no)}">${icon('cash')}</button>` : ''}
          ${i.status === 'unpaid' ? `<button class="row-action delete" type="button" data-invoice-void="${i.id}" data-perm="billing" data-zerokey-sensitive title="Void invoice" aria-label="Void ${esc(i.invoice_no)}">${icon('x')}</button>` : ''}</div>` },
      ],
      load: (p) => api.get('/invoices', p),
      onRows: (_, el) => applyPermissions(el),
      rowClass: (i) => ((i.status === 'unpaid' || i.status === 'partial') && new Date(`${i.due_date}T23:59:59+05:00`) < new Date() ? 'row-overdue' : ''),
    }),
    payments: () => new ListView(root, {
      searchLabel: 'Search receipt, reference, customer or account',
      sort: '-received_at',
      empty: 'No payments recorded yet.',
      filters: [
        { name: 'method', label: 'Method', options: enumOptions('payment_methods') },
        { name: 'month', label: 'Month', type: 'month' },
      ],
      columns: [
        { label: 'Receipt', render: (p) => `<strong>${esc(p.receipt_no)}</strong>${p.reference ? `<small class="sub">${esc(p.reference)}</small>` : ''}` },
        { label: 'Customer', sort: 'customer', render: customerCell },
        { label: 'Received', sort: 'received_at', className: 'nowrap', render: (p) => fmt.dateTime(p.received_at) },
        { label: 'Method', sort: 'method', render: (p) => esc(fmt.label(p.method)) },
        { label: 'By', render: (p) => esc(p.received_by) },
        { label: 'Amount', sort: 'amount', align: 'right', render: (p) => `<strong>${fmt.money(p.amount)}</strong>` },
        { label: 'Actions', render: (p) => `<div class="row-actions">
          <button class="row-action" type="button" data-receipt-print="${p.id}" title="Print receipt" aria-label="Print ${esc(p.receipt_no)}">${icon('print')}</button>
          <button class="row-action delete" type="button" data-payment-refund="${p.id}" data-perm="billing" data-zerokey-sensitive title="Refund" aria-label="Refund ${esc(p.receipt_no)}">${icon('undo')}</button></div>` },
      ],
      load: (p) => api.get('/payments', p),
      onRows: (_, el) => applyPermissions(el),
    }),
    adjustments: () => new ListView(root, {
      searchLabel: 'Search',
      empty: 'No discounts or adjustments yet. Add one from a customer’s profile.',
      columns: [
        { label: 'Date', render: (a) => fmt.dateTime(a.created_at) },
        { label: 'Customer', render: customerCell },
        { label: 'Type', render: (a) => badge(a.kind === 'charge' ? 'unpaid' : 'paid', fmt.label(a.kind)) },
        { label: 'Reason', render: (a) => esc(a.reason) },
        { label: 'By', render: (a) => esc(a.created_by) },
        { label: 'Amount', align: 'right', render: (a) => fmt.money(a.amount) },
      ],
      load: (p) => api.get('/adjustments', p),
    }),
    refunds: () => new ListView(root, {
      searchLabel: 'Search',
      empty: 'No refunds yet. Refund from the payments list.',
      columns: [
        { label: 'Date', render: (r) => fmt.dateTime(r.created_at) },
        { label: 'Customer', render: customerCell },
        { label: 'Method', render: (r) => esc(fmt.label(r.method)) },
        { label: 'Reason', render: (r) => esc(r.reason) },
        { label: 'By', render: (r) => esc(r.created_by) },
        { label: 'Amount', align: 'right', render: (r) => fmt.money(r.amount) },
      ],
      load: (p) => api.get('/refunds', p),
    }),
  };
  activeList = lists[tab]();
}

async function render({ query }) {
  const body = $('#billing-body');
  body.innerHTML = '<div class="summary-strip" id="billing-summary"></div><div id="billing-tabs"></div><div class="panel list-panel" id="billing-list"></div>';
  summary().catch((error) => toast(errorMessage(error), 'error'));
  tabs($('#billing-tabs'), [
    { id: 'invoices', label: 'Invoices' }, { id: 'payments', label: 'Payments' },
    { id: 'adjustments', label: 'Discounts and adjustments' }, { id: 'refunds', label: 'Refunds' },
  ], (tab) => showTab(tab, query), query.get('tab') || (query.get('payment') ? 'payments' : 'invoices'));
  if (query.get('invoice')) invoiceDocument(Number(query.get('invoice')));
  if (query.get('payment')) receiptDocument(Number(query.get('payment')));
}

function refreshAll() {
  activeList?.refresh();
  summary().catch(() => {});
}

export function bindBilling() {
  $('#billing-run').addEventListener('click', () => runBilling(refreshAll));
  $('#payment-new').addEventListener('click', () => openPaymentForm({ onSaved: refreshAll }));
  document.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-invoice-print],[data-receipt-print],[data-invoice-void],[data-invoice-pay],[data-payment-refund]');
    if (!target) return;
    const d = target.dataset;
    if (d.invoicePrint) invoiceDocument(Number(d.invoicePrint));
    if (d.receiptPrint) receiptDocument(Number(d.receiptPrint));
    if (d.paymentRefund) openRefundForm(Number(d.paymentRefund), refreshAll);
    if (d.invoicePay) {
      try {
        const data = await api.get(`/invoices/${d.invoicePay}`);
        openPaymentForm({ customer: data.customer, invoice: data.invoice, onSaved: refreshAll });
      } catch (error) {
        toast(errorMessage(error), 'error');
      }
    }
    if (d.invoiceVoid) {
      const reason = await confirmAction({
        title: 'Void invoice', message: 'Void this unpaid invoice? Its amount is taken off the customer’s balance.',
        confirmLabel: 'Void invoice', sensitive: true, reason: true,
      });
      if (!reason) return;
      try {
        await api.post(`/invoices/${d.invoiceVoid}/void`, { reason });
        toast('Invoice voided.');
        refreshAll();
      } catch (error) {
        toast(errorMessage(error), 'error');
      }
    }
  });
}

export const billingTab = () => current;
registerPage('billing', { section: 'section-billing', render });
