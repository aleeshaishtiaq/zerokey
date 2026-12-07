// Runs extension/risk.js against a small fake portal page and prints what each
// risk state did to it. Used by tests/test_extension_risk.py.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Matches simple selectors such as "a.button", "#id", "[role=\"button\"]",
// "[data-x]" and comma lists of them (no descendant combinators).
function matchesOne(element, selector) {
  const parts = selector.trim().match(/^[a-z]+|#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) ?? [];
  return parts.length > 0 && parts.join('') === selector.trim() && parts.every((part) => {
    if (part[0] === '#') return element.attributes.id === part.slice(1);
    if (part[0] === '.') return element.classList.includes(part.slice(1));
    if (part[0] === '[') {
      const [name, value] = part.slice(1, -1).split('=');
      if (!(name in element.attributes)) return false;
      return value === undefined || element.attributes[name] === value.replace(/"/g, '');
    }
    return element.tagName === part;
  });
}

class FakeElement {
  constructor(tag, { cls = '', attrs = {}, disabled = false } = {}) {
    this.tagName = tag; this.children = []; this.attributes = { ...attrs };
    this.classList = cls ? cls.split(' ') : []; this.dataset = {}; this.style = {};
    this.disabled = disabled; this.hidden = false; this.textContent = ''; this.listeners = {};
    this.parentNode = null;
  }
  get className() { return this.classList.join(' '); }
  set className(value) { this.classList = value.split(' '); }
  get id() { return this.attributes.id; }
  set id(value) { this.attributes.id = value; }
  get parentElement() { return this.parentNode instanceof FakeElement ? this.parentNode : null; }
  appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  attachShadow() { this.shadow = new FakeElement('#shadow'); return this.shadow; }
  hasAttribute(name) { return name in this.attributes; }
  getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  matches(selector) { return selector.split(',').some((one) => matchesOne(this, one)); }
  closest(selector) {
    for (let node = this; node instanceof FakeElement; node = node.parentNode) {
      if (node.matches(selector)) return node;
    }
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => node.children.forEach((child) => {
      if (child.matches(selector)) found.push(child);
      walk(child);
    });
    walk(this);
    return found;
  }
  querySelector(selector) {
    if (this.className === 'cover') {  // parts of the step-up dialog
      this.parts ??= {};
      if (!['input', '.verify', '.cancel', '.error'].includes(selector)) return null;
      return this.parts[selector] ??= Object.assign(new FakeElement(selector), { value: '' });
    }
    return this.querySelectorAll(selector)[0] ?? null;
  }
  set innerHTML(html) { this.html = html; }
}

const el = (parent, tag, options) => parent.appendChild(new FakeElement(tag, options));
const body = new FakeElement('body');
const sidebar = el(body, 'aside', { cls: 'sidebar', attrs: { id: 'sidebar' } });
const navLink = el(sidebar, 'a', { attrs: { href: '#/customers' } });
const main = el(body, 'main', { cls: 'main-area' });
const topbar = el(main, 'header', { cls: 'topbar' });
const quickNew = el(topbar, 'button', { cls: 'button quick-button', attrs: { id: 'quick-new' } });
const signOut = el(topbar, 'button', { attrs: { id: 'logout-button' } });
const content = el(main, 'div', { cls: 'content-area', attrs: { id: 'main-content' } });
const section = el(content, 'section', { cls: 'view-section' });
const heading = el(section, 'h1');
const kpis = el(section, 'div', { cls: 'kpi-grid' });
const kpi = el(kpis, 'div', { cls: 'kpi' });  // inside a blurred block
const toolbar = el(section, 'div', { cls: 'list-toolbar' });
const searchLabel = el(toolbar, 'label', { cls: 'list-search' });
const listSearch = el(searchLabel, 'input', { attrs: { 'data-list-search': '' } });
const filter = el(toolbar, 'select', { attrs: { 'data-filter': 'status' } });
const count = el(toolbar, 'span', { cls: 'list-count' });
const tableWrap = el(section, 'div', { cls: 'table-wrap' });
const table = el(tableWrap, 'table', { cls: 'data-table' });
const person = el(table, 'a', { cls: 'person', attrs: { href: '#/customers/7' } });
const pager = el(section, 'div', { cls: 'pager' });
const nextPage = el(pager, 'button', { attrs: { 'data-page': 'next' } });
const exportCsv = el(section, 'button', { attrs: { 'data-zerokey-sensitive': '', title: 'Export CSV' } });
const runBilling = el(section, 'button', { disabled: true });  // already disabled by the portal
const formField = el(section, 'input');

const docListeners = new Map();
const observers = [];
class FakeMutationObserver {
  constructor(callback) { this.callback = callback; this.on = false; observers.push(this); }
  observe() { this.on = true; }
  disconnect() { this.on = false; }
}
const document = {
  body,
  createElement: (tag) => new FakeElement(tag),
  querySelectorAll: (selector) => body.querySelectorAll(selector),
  getElementById: (id) => body.querySelectorAll(`#${id}`)[0] ?? null,
  addEventListener: (type, fn, capture) => { docListeners.set(`${type}:${fn.name}:${capture}`, fn); },
  removeEventListener: (type, fn, capture) => { docListeners.delete(`${type}:${fn.name}:${capture}`); },
};
const sandbox = {
  console, document, Element: FakeElement, Math, setTimeout, Promise,
  MutationObserver: FakeMutationObserver,
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'risk.js'), 'utf8'), sandbox);

const risk = sandbox.ZeroKeyRisk;
const controls = [quickNew, exportCsv, runBilling, formField];
const safe = [listSearch, filter, nextPage, signOut];
const blurBlocks = [kpis, tableWrap];
const blurred = (e) => e.style.filter === 'blur(6px)';
const holders = () => [...docListeners.keys()].filter((k) => k.includes('holdEvent'));
const fire = (type, target, extra = {}) => {
  const event = {
    type, target, held: false, ...extra,
    preventDefault() { this.held = true; }, stopImmediatePropagation() {},
  };
  docListeners.get(`${type}:holdEvent:true`)?.(event);
  return event.held;
};
const shadow = () => body.children.find((c) => c.attributes.id === 'zerokey-risk-root')?.shadow;
const snapshot = () => ({
  chip: shadow()?.children.find((c) => c.className === 'chip')?.textContent ?? null,
  dialog: Boolean(shadow()?.children.find((c) => c.className === 'cover')),
  blocked: risk.isBlocked(),
  removed: risk.privilegesRemoved(),
  disabled: controls.map((e) => e.disabled),
  blurred: blurBlocks.map(blurred),
  inner_blurred: blurred(kpi),
  heading_blurred: blurred(heading),
  count_blurred: blurred(count),
  safe_disabled: safe.map((e) => e.disabled),
  safe_blurred: safe.map(blurred).concat([searchLabel, toolbar, section, pager].map(blurred)),
  nav_disabled: Boolean(navLink.disabled),
  held_events: holders().length,
  watching: observers.some((o) => o.on),
});
const out = {};
let blockedCalls = 0;
risk.configure({ onBlocked: () => { blockedCalls += 1; } });

(async () => {
  risk.apply({ risk_state: 'LOW', confidence_genuine: 0.93 }, 's1'); out.low = snapshot();
  risk.apply({ risk_state: 'MEDIUM', confidence_genuine: 0.5 }, 's1'); out.medium = snapshot();
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.3 }, 's1'); out.high = snapshot();
  risk.apply({ risk_state: 'VERY_HIGH', confidence_genuine: 0.1 }, 's1'); out.very_high = snapshot();
  out.titles = { export: exportCsv.getAttribute('title'), quick: quickNew.getAttribute('title') };
  out.events = {
    nav_click: fire('click', navLink),
    person_click: fire('click', person),
    blurred_click: fire('click', kpi),
    button_click: fire('click', exportCsv),
    submit: fire('submit', main),
    enter_on_field: fire('keydown', formField, { key: 'Enter' }),
    typing_letter: fire('keydown', formField, { key: 'a' }),
    search_enter: fire('keydown', listSearch, { key: 'Enter' }),
    filter_change: fire('change', filter),
    next_page: fire('click', nextPage),
    sign_out: fire('click', signOut),
    copy_blurred: fire('copy', table),
    zerokey_dialog: fire('click', body.children.find((c) => c.attributes.id === 'zerokey-risk-root')),
  };
  // The user opens another page: the portal renders new content afterwards.
  const newTable = el(content, 'table', { cls: 'doc-table' });
  const newButton = el(section, 'button', { cls: 'button' });
  const newNote = el(content, 'p');
  observers.forEach((o) => o.on && o.callback([]));
  await Promise.resolve();
  out.new_page = {
    table_blurred: blurred(newTable), button_disabled: newButton.disabled,
    note_blurred: blurred(newNote),
  };
  risk.apply({ risk_state: 'LOW', confidence_genuine: 0.9 }, 's1'); out.back_to_low = snapshot();
  out.restored = {
    export_title: exportCsv.getAttribute('title'),
    quick_title: quickNew.getAttribute('title'),
    new_button: newButton.disabled,
    new_table: blurred(newTable),
    leftover_marks: body.querySelectorAll('[data-zerokey-locked], [data-zerokey-blurred]').length,
    button_click: fire('click', exportCsv),
  };

  // Step-up box: the 6-digit code goes to the extension; wrong code keeps it open.
  const requests = [];
  const replies = {
    '000000': { ok: false, error: 'Wrong code.', risk: { risk_state: 'HIGH', confidence_genuine: 0.2 } },
    '123456': { ok: true, risk: { risk_state: 'LOW', confidence_genuine: 0.9 } },
  };
  risk.configure({
    requestStepUp: async (sessionId, code) => {
      requests.push([sessionId, code]);
      return replies[code] ?? { ok: false, error: 'not enrolled', risk: null };
    },
  });
  const box = () => shadow()?.children.find((c) => c.className === 'cover');
  const part = (selector) => box()?.querySelector(selector);
  const boxState = () => ({
    open: Boolean(box()), error: part('.error')?.hidden ? null : part('.error')?.textContent ?? null,
    input: part('input')?.value ?? null,
  });
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.2 }, 's2');
  out.box_html = box().html;
  await part('.verify').listeners.click();
  out.empty_code = boxState();
  part('input').value = '000000';
  await part('.verify').listeners.click();
  out.wrong_code = { ...boxState(), removed: risk.privilegesRemoved() };
  let stopped = 0;
  part('input').value = '123456';
  part('input').listeners.keydown({ key: 'Enter', stopPropagation: () => { stopped += 1; } });
  const keptOpen = boxState();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  out.enter_sent = keptOpen.open;
  out.right_code = {
    ...boxState(), chip: snapshot().chip, keystroke_hidden: stopped === 1,
    removed: risk.privilegesRemoved(),
  };
  // Cancel: the dialog closes, the page stays locked, the session goes on.
  const chip = () => shadow()?.children.find((c) => c.className === 'chip');
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.2 }, 's3');
  await part('.cancel').listeners.click();
  out.cancel = {
    open: Boolean(box()), removed: risk.privilegesRemoved(), blocked: risk.isBlocked(),
    chip: chip().textContent, chip_role: chip().attributes.role,
  };
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.25 }, 's3');
  out.next_high = { open: Boolean(box()), removed: risk.privilegesRemoved() };
  risk.apply({ risk_state: 'VERY_HIGH', confidence_genuine: 0.1 }, 's3');
  out.after_cancel_very_high = { open: Boolean(box()), chip: chip().textContent };
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.25 }, 's3');
  chip().listeners.click();
  out.chip_reopens = { open: Boolean(box()), chip: chip().textContent };
  part('.cancel').listeners.click();
  risk.apply({ risk_state: 'LOW', confidence_genuine: 0.9 }, 's3');
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.2 }, 's3');
  out.new_high_after_low = Boolean(box());
  part('.cancel').listeners.click();
  out.requests = requests;
  risk.apply({ risk_state: 'CRITICAL' }, 's1'); out.critical = snapshot();
  risk.apply({ risk_state: 'LOW' }, 's1'); out.after_critical = snapshot();
  out.blocked_calls = blockedCalls;
  process.stdout.write(JSON.stringify(out));
})();
