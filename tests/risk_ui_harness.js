// Runs extension/risk.js against a tiny fake DOM and prints what each risk
// state did to the page. Used by tests/test_extension_risk.py.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class FakeElement {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.attributes = {}; this.dataset = {};
    this.style = {}; this.disabled = false; this.hidden = false; this.textContent = '';
    this.listeners = {};
  }
  appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  attachShadow() { this.shadow = new FakeElement('#shadow'); return this.shadow; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  querySelector(selector) {
    this.parts ??= {};
    if (!['input', '.verify', '.cancel', '.error'].includes(selector)) return null;
    return this.parts[selector] ??= Object.assign(new FakeElement(selector), { value: '' });
  }
  set innerHTML(html) { this.html = html; }
}
const sensitive = [new FakeElement('button'), new FakeElement('button')];
sensitive[1].disabled = true;
const docListeners = new Map();
const body = new FakeElement('body');
const document = {
  body,
  createElement: (tag) => new FakeElement(tag),
  querySelectorAll: (selector) => (selector === '[data-zerokey-sensitive]' ? sensitive : []),
  addEventListener: (type, fn, capture) => { docListeners.set(`${type}:${fn.name}:${capture}`, fn); },
  removeEventListener: (type, fn, capture) => { docListeners.delete(`${type}:${fn.name}:${capture}`); },
};
const sandbox = { console, document, Element: FakeElement, Math, setTimeout };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'risk.js'), 'utf8'), sandbox);

const risk = sandbox.ZeroKeyRisk;
const shadow = () => body.children[0]?.shadow;
const snapshot = () => ({
  chip: shadow()?.children.find((c) => c.className === 'chip')?.textContent ?? null,
  dialog: Boolean(shadow()?.children.find((c) => c.className === 'cover')),
  blocked: risk.isBlocked(),
  disabled: sensitive.map((e) => e.disabled),
  blurred: sensitive.map((e) => e.style.filter === 'blur(3px)'),
  blockers: [...docListeners.keys()].filter((k) => k.includes('blockSensitiveEvent')).length,
});
const out = {};
let blockedCalls = 0;
risk.configure({ onBlocked: () => { blockedCalls += 1; } });
risk.apply({ risk_state: 'LOW', confidence_genuine: 0.93 }, 's1'); out.low = snapshot();
risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.2 }, 's1'); out.high = snapshot();
risk.apply({ risk_state: 'VERY_HIGH', confidence_genuine: 0.1 }, 's1'); out.very_high = snapshot();
risk.apply({ risk_state: 'LOW', confidence_genuine: 0.9 }, 's1'); out.back_to_low = snapshot();

// Step-up box: the 6-digit code goes to the extension; wrong code keeps it open.
const requests = [];
const replies = {
  '000000': { ok: false, error: 'Wrong code. 4 tries left.', risk: { risk_state: 'HIGH', confidence_genuine: 0.2 } },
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
(async () => {
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.2 }, 's2');
  out.box_html = box().html;
  await part('.verify').listeners.click();
  out.empty_code = boxState();
  part('input').value = '000000';
  await part('.verify').listeners.click();
  out.wrong_code = boxState();
  let stopped = 0;
  part('input').value = '123456';
  part('input').listeners.keydown({ key: 'Enter', stopPropagation: () => { stopped += 1; } });
  const keptOpen = boxState();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  out.enter_sent = keptOpen.open;
  out.right_code = { ...boxState(), chip: snapshot().chip, keystroke_hidden: stopped === 1 };
  risk.apply({ risk_state: 'HIGH', confidence_genuine: 0.2 }, 's3');
  await part('.cancel').listeners.click();
  out.cancel = boxState();
  out.requests = requests;
  risk.apply({ risk_state: 'CRITICAL' }, 's1'); out.critical = snapshot();
  risk.apply({ risk_state: 'LOW' }, 's1'); out.after_critical = snapshot();
  out.blocked_calls = blockedCalls;
  process.stdout.write(JSON.stringify(out));
})();
