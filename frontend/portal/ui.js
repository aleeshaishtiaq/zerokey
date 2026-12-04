import { ApiError } from './api.js';
import { MASKS, validateField } from './validators.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

const pkNumber = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });
const pkMoney = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export const fmt = {
  money: (value) => `PKR ${pkMoney.format(Number(value || 0))}`,
  number: (value) => pkNumber.format(Number(value || 0)),
  date(value) {
    if (!value) return '—';
    const date = new Date(value.length === 10 ? `${value}T00:00:00+05:00` : value);
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' });
  },
  dateTime(value) {
    if (!value) return '—';
    return new Date(value).toLocaleString('en-GB', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi',
    });
  },
  ago(value) {
    if (!value) return '—';
    const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
    const future = seconds < 0;
    const s = Math.abs(seconds);
    const text = s < 60 ? 'just now'
      : s < 3600 ? `${Math.round(s / 60)} min`
        : s < 86400 ? `${Math.round(s / 3600)} h`
          : `${Math.round(s / 86400)} d`;
    if (text === 'just now') return text;
    return future ? `in ${text}` : `${text} ago`;
  },
  gb: (mb) => `${(Number(mb || 0) / 1024).toFixed(1)} GB`,
  label: (value) => {
    const text = String(value ?? '').replace(/_/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  },
};

const BADGE = {
  active: 'ok', online: 'ok', paid: 'ok', resolved: 'ok', completed: 'ok', sent: 'ok', available: 'ok',
  pending: 'info', scheduled: 'info', open: 'info', logged: 'info', info: 'info', partial: 'warn',
  in_progress: 'warn', en_route: 'warn', degraded: 'warn', warning: 'warn', acknowledged: 'warn',
  unpaid: 'warn', on_job: 'warn', medium: 'info', high: 'warn',
  suspended: 'bad', offline: 'bad', critical: 'bad', failed: 'bad', overdue: 'bad', urgent: 'bad',
  terminated: 'mute', closed: 'mute', void: 'mute', cancelled: 'mute', archived: 'mute',
  inactive: 'mute', off_duty: 'mute', low: 'mute',
};
export function badge(status, label) {
  const tone = BADGE[status] || 'mute';
  return `<span class="badge badge-${tone}">${esc(label ?? fmt.label(status))}</span>`;
}

const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  customers: '<path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="8" r="3.5"/><path d="M20 20v-1.2a3 3 0 0 0-2.2-2.9M15.5 4.6a3.5 3.5 0 0 1 0 6.8"/>',
  packages: '<path d="M4 12a8 8 0 0 1 16 0"/><path d="M7.5 12a4.5 4.5 0 0 1 9 0"/><path d="M12 12l3.5-4"/><path d="M3 16h18"/><path d="M6 20h12"/>',
  billing: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  tickets: '<path d="M4 6h16v3a3 3 0 0 0 0 6v3H4v-3a3 3 0 0 0 0-6V6z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  jobs: '<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16v4h4l5.5-5.5a4 4 0 0 0 5-5L16 12l-4-4 2.5-2.5z"/>',
  network: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 7v5M12 12l-6 5.5M12 12l6 5.5"/>',
  resellers: '<path d="M3 9l1.5-5h15L21 9"/><path d="M4 9v11h16V9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M10 20v-5h4v5"/>',
  notifications: '<path d="M4 5h16v11H8l-4 4V5z"/><path d="M8 9h8M8 12h5"/>',
  reports: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M8 16v-5M12 16V8M16 16v-3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 6l2.1 2.1M17.7 15.9l2.1 2.1M2.5 12h3M18.5 12h3M4.2 18l2.1-2.1M17.7 8.1l2.1-2.1"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  task: '<path d="M9 4h6l1 2h3v15H5V6h3l1-2z"/><path d="M9 12l2 2 4-4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  bell: '<path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 19h14"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  play: '<path d="M7 4l13 8-13 8V4z"/>',
  stop: '<circle cx="12" cy="12" r="9"/><path d="M8 8l8 8"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>',
  unplug: '<path d="M7 17l-4 4M17 7l4-4M9 7l8 8M6 10l8 8-2 2a4 4 0 0 1-6-6l2-2zM10 6l2-2a4 4 0 0 1 6 6l-2 2"/>',
  swap: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v.01M18 15v.01"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8L3 12z"/><circle cx="7.5" cy="8" r="1.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  send: '<path d="M21 3L3 10.5l7 2.5 2.5 7L21 3z"/><path d="M10 13l5-5"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  pin: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M9 16a4.5 4.5 0 0 1 6 0"/><circle cx="12" cy="19" r="1"/>',
  alert: '<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18v.01"/>',
  play2: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  shield: '<path d="M12 21s8-4 8-11V5l-8-3-8 3v5c0 7 8 11 8 11z"/>',
};
export function icon(name, extra = '') {
  return `<svg class="icon ${extra}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.dashboard}</svg>`;
}

export function toast(message, type = 'success') {
  const region = $('#toast-region');
  const item = document.createElement('div');
  item.className = `toast toast-${type}`;
  item.setAttribute('role', type === 'error' ? 'alert' : 'status');
  item.innerHTML = `<span class="toast-mark">${icon(type === 'error' ? 'alert' : type === 'warning' ? 'bell' : 'check')}</span><span>${esc(message)}</span><button type="button" class="toast-close" aria-label="Dismiss">${icon('x')}</button>`;
  item.querySelector('.toast-close').addEventListener('click', () => item.remove());
  region.append(item);
  setTimeout(() => item.classList.add('leaving'), type === 'error' ? 6500 : 4200);
  setTimeout(() => item.remove(), type === 'error' ? 7000 : 4700);
}

export function errorMessage(error) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

/* Dialogs ------------------------------------------------------------- */

const dialog = () => $('#app-dialog');

export function openDialog({ title, subtitle = '', body, actions = '', size = 'md', onClose, persist = false }) {
  const element = dialog();
  element.className = `app-dialog dialog-${size}`;
  element.dataset.persist = persist ? '1' : '';
  $('#dialog-content').innerHTML = `
    <div class="dialog-heading"><div><h2 id="dialog-title">${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
    <button class="dialog-close" type="button" data-dialog-close aria-label="Close">${icon('x')}</button></div>
    <div class="dialog-body">${body}</div>${actions ? `<div class="dialog-actions">${actions}</div>` : ''}`;
  element.onclose = () => onClose?.();
  if (!element.open) element.showModal();
  const first = $('#dialog-content [autofocus], #dialog-content .dialog-body input:not([type=hidden]):not([disabled]), #dialog-content .dialog-body select, #dialog-content .dialog-body textarea');
  (first || $('#dialog-content .dialog-actions .button:last-child'))?.focus();
  return $('#dialog-content');
}

export function closeDialog({ force = true } = {}) {
  if (!force && dialog().dataset.persist === '1') return;
  if (dialog().open) dialog().close();
}

/**
 * Ask before a change. Resolves to false (cancelled), true, or the typed reason.
 * The confirm button carries data-zerokey-sensitive when ``sensitive`` is set.
 */
export function confirmAction({ title, message, confirmLabel, tone = 'danger', sensitive = false, reason = false, reasonLabel = 'Reason' }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const body = `<p class="confirm-text">${message}</p>${reason ? `
      <form id="confirm-form" class="form-grid one" novalidate>
        <div class="field field-full"><label for="confirm-reason">${esc(reasonLabel)} <span class="req" aria-hidden="true">*</span></label>
        <input type="text" id="confirm-reason" name="reason" maxlength="200" required aria-describedby="confirm-reason-error" autocomplete="off" autofocus>
        <p class="field-error" id="confirm-reason-error"></p></div></form>` : ''}`;
    const root = openDialog({
      title,
      body,
      size: 'sm',
      actions: `<button class="button button-ghost" type="button" data-dialog-close>Cancel</button>
        <button class="button ${tone === 'danger' ? 'button-danger' : 'button-primary'}" type="${reason ? 'submit' : 'button'}" ${reason ? 'form="confirm-form"' : ''} id="confirm-yes" ${sensitive ? 'data-zerokey-sensitive' : ''}>${esc(confirmLabel)}</button>`,
      onClose: () => finish(false),
    });
    if (reason) {
      $('#confirm-form', root).addEventListener('submit', (event) => {
        event.preventDefault();
        const value = $('#confirm-reason', root).value.trim();
        if (value.length < 3) {
          $('#confirm-reason-error', root).textContent = `${reasonLabel} needs at least 3 characters`;
          $('#confirm-reason', root).setAttribute('aria-invalid', 'true');
          $('#confirm-reason', root).focus();
          return;
        }
        finish(value);
        closeDialog();
      });
    } else {
      $('#confirm-yes', root).addEventListener('click', () => {
        finish(true);
        closeDialog();
      });
      $('#confirm-yes', root).focus();
    }
  });
}

/* Forms --------------------------------------------------------------- */

function optionHtml(options, value) {
  return options.map((option) => {
    const item = typeof option === 'object' ? option : { value: option, label: fmt.label(option) };
    const selected = String(item.value) === String(value ?? '') ? ' selected' : '';
    return `<option value="${esc(item.value)}"${selected}>${esc(item.label)}</option>`;
  }).join('');
}

export function fieldHtml(field, value) {
  const id = `f-${field.name}`;
  const current = value ?? field.value ?? '';
  const req = field.required ? ' <span class="req" aria-hidden="true">*</span>' : '';
  const described = `${id}-error${field.hint ? ` ${id}-hint` : ''}`;
  const common = `id="${id}" name="${esc(field.name)}" aria-describedby="${described}"${field.required ? ' required aria-required="true"' : ''}${field.autofocus ? ' autofocus' : ''}${field.sensitive ? ' data-zerokey-sensitive' : ''}${field.disabled ? ' disabled' : ''}`;
  let control;
  if (field.type === 'select') {
    control = `<select ${common}>${field.placeholder !== false ? `<option value="">${esc(field.placeholder || 'Choose…')}</option>` : ''}${optionHtml(field.options || [], current)}</select>`;
  } else if (field.type === 'textarea') {
    control = `<textarea ${common} rows="${field.rows || 3}" ${field.maxLength ? `maxlength="${field.maxLength}"` : ''} placeholder="${esc(field.placeholder || '')}">${esc(current)}</textarea>`;
  } else if (field.type === 'checkbox') {
    return `<div class="field field-check ${field.full ? 'field-full' : ''}"><label class="check"><input type="checkbox" ${common} ${current === true || current === 'true' ? 'checked' : ''}><span>${esc(field.label)}</span></label>${field.hint ? `<p class="field-hint" id="${id}-hint">${esc(field.hint)}</p>` : ''}<p class="field-error" id="${id}-error"></p></div>`;
  } else if (field.type === 'customer') {
    control = `<input ${common} type="search" list="${id}-list" autocomplete="off" placeholder="${esc(field.placeholder || 'Type a name, account or mobile')}" value="${esc(field.display || '')}" data-customer-picker data-value="${esc(current)}"><datalist id="${id}-list"></datalist>`;
  } else {
    const type = { money: 'text', number: 'number', password: 'password', email: 'email', tel: 'tel', date: 'date', datetime: 'datetime-local' }[field.type] || 'text';
    const inputmode = field.type === 'money' ? ' inputmode="decimal"' : field.mask === 'cnic' || field.mask === 'mobile' ? ' inputmode="numeric"' : '';
    control = `<input ${common} type="${type}"${inputmode} value="${esc(current)}" placeholder="${esc(field.placeholder || '')}" autocomplete="${esc(field.autocomplete || 'off')}"${field.mask ? ` data-mask="${field.mask}"` : ''}${field.min !== undefined ? ` min="${field.min}"` : ''}${field.max !== undefined ? ` max="${field.max}"` : ''}${field.step ? ` step="${field.step}"` : ''}${field.maxLength ? ` maxlength="${field.maxLength}"` : ''}>`;
    if (field.type === 'money') control = `<div class="input-affix"><span>PKR</span>${control}</div>`;
  }
  return `<div class="field ${field.full ? 'field-full' : ''}"><label for="${id}">${esc(field.label)}${req}</label>${control}${field.hint ? `<p class="field-hint" id="${id}-hint">${esc(field.hint)}</p>` : ''}<p class="field-error" id="${id}-error"></p></div>`;
}

export function formHtml(id, fields, values = {}, { sections } = {}) {
  if (sections) {
    return `<form id="${id}" class="form-sections" novalidate>${sections.map((section) => `
      <fieldset class="form-section"><legend>${esc(section.title)}</legend>${section.note ? `<p class="section-note">${esc(section.note)}</p>` : ''}
      <div class="form-grid">${section.fields.map((f) => fieldHtml(f, values[f.name])).join('')}</div></fieldset>`).join('')}</form>`;
  }
  return `<form id="${id}" class="form-grid" novalidate>${fields.map((f) => fieldHtml(f, values[f.name])).join('')}</form>`;
}

function readValue(form, field) {
  const element = form.elements.namedItem(field.name);
  if (!element) return undefined;
  if (field.type === 'checkbox') return element.checked;
  if (field.type === 'customer') return element.dataset.value ? Number(element.dataset.value) : null;
  const raw = element.value.trim();
  if (raw === '') return null;
  if (field.type === 'number' || field.type === 'money') return Number(raw);
  if (field.type === 'select' && field.numeric) return Number(raw);
  return raw;
}

function setFieldError(form, name, message) {
  const element = form.elements.namedItem(name);
  const slot = form.querySelector(`#f-${CSS.escape(name)}-error`);
  if (slot) slot.textContent = message || '';
  if (element) {
    if (message) element.setAttribute('aria-invalid', 'true');
    else element.removeAttribute('aria-invalid');
  }
}

/** Wire validation, masks and submit handling for a rendered form. */
export function bindForm(form, fields, onSubmit, { submitButton } = {}) {
  const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
  form.querySelectorAll('[data-mask]').forEach((input) => {
    input.addEventListener('input', () => {
      const masked = MASKS[input.dataset.mask](input.value);
      if (masked !== input.value) input.value = masked;
    });
  });
  form.querySelectorAll('[data-customer-picker]').forEach(bindCustomerPicker);
  form.addEventListener('focusout', (event) => {
    const field = byName[event.target.name];
    if (field) setFieldError(form, field.name, validateField(field, readRawValue(form, field)));
  });
  form.addEventListener('input', (event) => {
    const field = byName[event.target.name];
    if (field && event.target.getAttribute('aria-invalid') === 'true') {
      setFieldError(form, field.name, validateField(field, readRawValue(form, field)));
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    let firstInvalid = null;
    for (const field of fields) {
      const message = validateField(field, readRawValue(form, field));
      setFieldError(form, field.name, message);
      if (message && !firstInvalid) firstInvalid = form.elements.namedItem(field.name);
    }
    if (firstInvalid) {
      firstInvalid.focus();
      toast('Some fields need attention.', 'warning');
      return;
    }
    const values = {};
    for (const field of fields) {
      if (field.readOnly) continue;
      values[field.name] = readValue(form, field);
    }
    const button = submitButton || document.querySelector(`[form="${form.id}"][type="submit"]`) || form.querySelector('[type="submit"]');
    const label = button?.innerHTML;
    if (button) {
      button.disabled = true;
      button.classList.add('is-busy');
    }
    try {
      await onSubmit(values);
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fieldErrors).length) {
        let focused = false;
        for (const [name, message] of Object.entries(error.fieldErrors)) {
          if (byName[name]) {
            setFieldError(form, name, message);
            if (!focused) {
              form.elements.namedItem(name)?.focus();
              focused = true;
            }
          }
        }
      }
      toast(errorMessage(error), 'error');
    } finally {
      if (button && button.isConnected) {
        button.disabled = false;
        button.classList.remove('is-busy');
        button.innerHTML = label;
      }
    }
  });
}

function readRawValue(form, field) {
  const element = form.elements.namedItem(field.name);
  if (!element) return '';
  if (field.type === 'checkbox') return element.checked;
  if (field.type === 'customer') return element.dataset.value || '';
  return element.value;
}

let pickerFetch = null;
export function setCustomerSearch(fetcher) {
  pickerFetch = fetcher;
}

function bindCustomerPicker(input) {
  const list = document.getElementById(input.getAttribute('list'));
  const known = new Map();
  let timer;
  input.addEventListener('input', () => {
    const match = known.get(input.value);
    input.dataset.value = match ? String(match) : '';
    clearTimeout(timer);
    const term = input.value.trim();
    if (match || term.length < 2 || !pickerFetch) return;
    timer = setTimeout(async () => {
      try {
        const items = await pickerFetch(term);
        list.innerHTML = items.map((c) => {
          const label = `${c.account_no} ${c.full_name} (${c.mobile})`;
          known.set(label, c.id);
          return `<option value="${esc(label)}"></option>`;
        }).join('');
      } catch {
        list.innerHTML = '';
      }
    }, 220);
  });
}

/* Lists ---------------------------------------------------------------- */

export function skeletonRows(columns, rows = 6) {
  return Array.from({ length: rows }, () => `<tr class="skeleton-row">${Array.from({ length: columns }, () => '<td><span class="skeleton"></span></td>').join('')}</tr>`).join('');
}

/**
 * A server-side list: search, filters, sortable headers and pages.
 * ``load(params)`` must resolve to ``{items, total, page, page_size, pages}``.
 */
export class ListView {
  constructor(root, { columns, load, filters = [], searchLabel = 'Search', pageSize = 20, sort = '', empty = 'Nothing here yet.', emptyAction = '', onRows, rowClass }) {
    this.root = root;
    this.columns = columns;
    this.load = load;
    this.filters = filters;
    this.state = { q: '', page: 1, page_size: pageSize, sort, ...Object.fromEntries(filters.map((f) => [f.name, f.value ?? ''])) };
    this.empty = empty;
    this.emptyAction = emptyAction;
    this.onRows = onRows;
    this.rowClass = rowClass;
    this.request = 0;
    this.render(searchLabel);
  }

  render(searchLabel) {
    const uid = Math.random().toString(36).slice(2, 7);
    this.root.innerHTML = `
      <div class="list-toolbar">
        <label class="list-search">${icon('search')}<span class="sr-only">${esc(searchLabel)}</span>
          <input type="search" placeholder="${esc(searchLabel)}" data-list-search aria-label="${esc(searchLabel)}"></label>
        <div class="list-filters">${this.filters.map((f) => `
          <label class="filter"><span>${esc(f.label)}</span>${f.type === 'toggle'
    ? `<input type="checkbox" data-filter="${f.name}"${f.value ? ' checked' : ''}>`
    : f.type === 'month' ? `<input type="month" data-filter="${f.name}">`
      : `<select data-filter="${f.name}"><option value="">${esc(f.all || 'All')}</option>${optionHtml(f.options, f.value)}</select>`}</label>`).join('')}</div>
        <span class="list-count" data-list-count aria-live="polite"></span>
      </div>
      <div class="table-wrap"><table class="data-table" aria-describedby="list-${uid}">
        <thead><tr>${this.columns.map((c) => `<th scope="col" class="${c.align === 'right' ? 'num' : ''}">${c.sort ? `<button type="button" class="sort" data-sort="${c.sort}">${esc(c.label)}<span class="sort-mark" aria-hidden="true"></span></button>` : esc(c.label)}</th>`).join('')}</tr></thead>
        <tbody data-list-body></tbody></table></div>
      <div class="list-foot"><span id="list-${uid}" data-list-summary></span>
        <div class="pager"><label class="filter"><span>Rows</span><select data-page-size>${[10, 20, 50, 100].map((n) => `<option ${n === this.state.page_size ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <button type="button" class="button button-ghost button-icon" data-page="prev" aria-label="Previous page">${icon('back')}</button>
        <span data-page-label></span>
        <button type="button" class="button button-ghost button-icon" data-page="next" aria-label="Next page">${icon('chevron')}</button></div></div>`;
    let timer;
    $('[data-list-search]', this.root).addEventListener('input', (event) => {
      clearTimeout(timer);
      timer = setTimeout(() => this.set({ q: event.target.value.trim(), page: 1 }), 280);
    });
    $$('[data-filter]', this.root).forEach((el) => el.addEventListener('change', () => {
      this.set({ [el.dataset.filter]: el.type === 'checkbox' ? el.checked : el.value, page: 1 });
    }));
    $$('[data-sort]', this.root).forEach((el) => el.addEventListener('click', () => {
      const key = el.dataset.sort;
      this.set({ sort: this.state.sort === key ? `-${key}` : key, page: 1 });
    }));
    $('[data-page-size]', this.root).addEventListener('change', (event) => this.set({ page_size: Number(event.target.value), page: 1 }));
    $('[data-page="prev"]', this.root).addEventListener('click', () => this.set({ page: Math.max(1, this.state.page - 1) }));
    $('[data-page="next"]', this.root).addEventListener('click', () => this.set({ page: this.state.page + 1 }));
    this.refresh();
  }

  set(patch) {
    Object.assign(this.state, patch);
    this.refresh();
  }

  async refresh() {
    const ticket = ++this.request;
    const body = $('[data-list-body]', this.root);
    if (!body.children.length || body.querySelector('.empty-row')) body.innerHTML = skeletonRows(this.columns.length);
    else body.classList.add('is-loading');
    $$('[data-sort]', this.root).forEach((el) => {
      const key = el.dataset.sort;
      el.closest('th').setAttribute('aria-sort', this.state.sort === key ? 'ascending' : this.state.sort === `-${key}` ? 'descending' : 'none');
    });
    try {
      const page = await this.load({ ...this.state });
      if (ticket !== this.request) return;
      if (this.state.page > page.pages && page.total) {
        this.set({ page: page.pages });
        return;
      }
      this.page = page;
      body.classList.remove('is-loading');
      body.innerHTML = page.items.length
        ? page.items.map((row, index) => `<tr class="${this.rowClass ? this.rowClass(row) : ''}" style="--i:${index}">${this.columns.map((c) => `<td class="${c.align === 'right' ? 'num' : ''} ${c.className || ''}" data-label="${esc(c.label)}">${c.render ? c.render(row) : esc(row[c.key] ?? '—')}</td>`).join('')}</tr>`).join('')
        : `<tr class="empty-row"><td colspan="${this.columns.length}"><div class="empty"><p>${esc(this.state.q || this.hasFilters() ? 'No records match this search or filter.' : this.empty)}</p>${this.state.q || this.hasFilters() ? '' : this.emptyAction}</div></td></tr>`;
      const start = page.total ? (page.page - 1) * page.page_size + 1 : 0;
      const end = Math.min(page.total, page.page * page.page_size);
      $('[data-list-count]', this.root).textContent = `${fmt.number(page.total)} record${page.total === 1 ? '' : 's'}`;
      $('[data-list-summary]', this.root).textContent = page.total ? `Showing ${start}–${end} of ${fmt.number(page.total)}` : '';
      $('[data-page-label]', this.root).textContent = `Page ${page.page} of ${page.pages}`;
      $('[data-page="prev"]', this.root).disabled = page.page <= 1;
      $('[data-page="next"]', this.root).disabled = page.page >= page.pages;
      this.onRows?.(page, this.root);
    } catch (error) {
      if (ticket !== this.request) return;
      body.classList.remove('is-loading');
      body.innerHTML = `<tr class="empty-row"><td colspan="${this.columns.length}"><div class="empty error"><p>${esc(errorMessage(error))}</p><button type="button" class="button button-ghost" data-retry>${icon('refresh')}Try again</button></div></td></tr>`;
      $('[data-retry]', body).addEventListener('click', () => this.refresh());
    }
  }

  hasFilters() {
    return this.filters.some((f) => this.state[f.name]);
  }
}

/* Small pieces ----------------------------------------------------------- */

export function tabs(root, items, onChange, active) {
  const current = active || items[0].id;
  root.innerHTML = `<div class="tabs" role="tablist">${items.map((t) => `<button type="button" role="tab" class="tab" id="tab-${t.id}" aria-selected="${t.id === current}" tabindex="${t.id === current ? 0 : -1}" data-tab="${t.id}">${esc(t.label)}${t.count !== undefined ? `<span class="tab-count">${esc(t.count)}</span>` : ''}</button>`).join('')}</div>`;
  const buttons = $$('[data-tab]', root);
  const select = (button, focus) => {
    buttons.forEach((b) => {
      b.setAttribute('aria-selected', String(b === button));
      b.tabIndex = b === button ? 0 : -1;
    });
    if (focus) button.focus();
    onChange(button.dataset.tab);
  };
  buttons.forEach((button, index) => {
    button.addEventListener('click', () => select(button));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const next = buttons[(index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
      select(next, true);
    });
  });
  onChange(current);
}

export function countUp(element, value, { money: isMoney = false, decimals = 0, suffix = '' } = {}) {
  const target = Number(value || 0);
  const write = (n) => {
    element.textContent = isMoney ? fmt.money(Math.round(n)) : `${decimals ? n.toFixed(decimals) : fmt.number(Math.round(n))}${suffix}`;
  };
  if (reducedMotion() || target === 0) {
    write(target);
    return;
  }
  const start = performance.now();
  const duration = 900;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    write(target * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function detailGrid(items) {
  return `<dl class="detail-grid">${items.map(([label, value, raw]) => `<div><dt>${esc(label)}</dt><dd>${raw ? value : esc(value ?? '—') || '—'}</dd></div>`).join('')}</dl>`;
}

export function printDocument(html, title) {
  const root = $('#print-root');
  root.innerHTML = html;
  const previous = document.title;
  document.title = title;
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    document.title = previous;
    root.innerHTML = '';
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 60);
}
