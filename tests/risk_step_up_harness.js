// Runs the real extension/background.js with a fake chrome API and checks the
// risk round trip: telemetry response -> risk, and the step-up code (TOTP).
// Used by tests/test_extension_risk.py.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PORTAL = 'https://portal.test';
const calls = [];
let listener = null;
let signIn = 'ok';

function area() {
  const data = new Map();
  return {
    get: async (keys) => {
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, data.get(key)]));
    },
    set: async (items) => { for (const [key, value] of Object.entries(items)) data.set(key, value); },
    remove: async (keys) => { for (const key of [].concat(keys)) data.delete(key); },
  };
}
const local = area();
const session = area();
function token(sub, n) {
  return `h.${Buffer.from(JSON.stringify({ sub, n })).toString('base64url')}.s`;
}
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

const sandbox = {
  console: { ...console, error() {}, warn() {} },
  crypto: require('crypto').webcrypto,
  atob, btoa, URL, URLSearchParams, AbortSignal, TextEncoder, TextDecoder,
  importScripts() {
    sandbox.ZERO_KEY_CONFIG = {
      apiOrigin: 'https://api.test', portalOrigin: PORTAL,
      auth0Domain: 'x.auth0.com', auth0ClientId: 'id', auth0Audience: 'aud',
    };
  },
  fetch: async (url, options = {}) => {
    url = String(url);
    if (url.includes('ipify')) return json(200, { ip: '1.2.3.4' });
    if (url.endsWith('/api/auth/check')) return json(200, {});
    if (url.endsWith('/oauth/token')) return json(200, { access_token: token('user-a', 2), expires_in: 3600 });
    const body = JSON.parse(options.body);
    calls.push({ url: url.replace('https://api.test', ''), auth: options.headers.Authorization, body });
    if (url.endsWith('/api/telemetry')) {
      return json(201, { status: 'accepted', risk: { risk_state: 'HIGH', action: 'STEP_UP' } });
    }
    if (url.endsWith('/api/risk/step-up')) {
      if (body.code === undefined) return json(200, { risk_state: 'CRITICAL', action: 'SOFT_BLOCK' });
      if (body.code === '123456') return json(200, { risk_state: 'LOW', code_accepted: true });
      if (body.code === '999999') return json(409, { detail: 'no authenticator is set up for this account' });
      if (body.code === '555555') return json(200, { risk_state: 'HIGH', code_accepted: false, last_try: true });
      return json(200, { risk_state: 'HIGH', code_accepted: false, last_try: false });
    }
    return json(404, {});
  },
  chrome: {
    storage: { local, session },
    runtime: { onMessage: { addListener: (fn) => { listener = fn; } }, onInstalled: { addListener() {} }, getURL: (p) => `chrome-extension://id/${p}` },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    permissions: { contains: async () => true },
    identity: {
      getRedirectURL: () => 'https://id.chromiumapp.org/',
      launchWebAuthFlow: async ({ url }) => {
        calls.push({ url: 'authorize', params: Object.fromEntries(new URL(url).searchParams) });
        if (signIn !== 'ok') throw new Error('The user did not approve access.');
        const state = new URL(url).searchParams.get('state');
        return `https://id.chromiumapp.org/?code=abc&state=${state}`;
      },
    },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: async () => {},
      unregisterContentScripts: async () => {},
    },
  },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8'), sandbox);

function send(message) {
  return new Promise((resolve) => { listener(message, { tab: { url: `${PORTAL}/` } }, resolve); });
}

(async () => {
  const result = {};
  await send({ type: 'portal-auth', access_token: token('user-a', 1), expires_at: Date.now() + 3_600_000 });
  const window = await send({ type: 'telemetry-window', payload: { collection_version: 2, session_id: 's1', timestamp: 't', mouse_features: {}, keyboard_features: {} } });
  result.window_risk = window.risk;

  const stepUp = async (name, message) => {
    calls.length = 0;
    result[name] = await send({ type: 'risk-step-up', session_id: 's1', ...message });
    result[`${name}_report`] = calls.find((c) => c.url === '/api/risk/step-up') ?? null;
    result[`${name}_sign_in`] = calls.some((c) => c.url === 'authorize');
  };
  await stepUp('passed', { code: '123456' });
  await stepUp('wrong', { code: '000000' });
  await stepUp('last_try', { code: '555555' });
  await stepUp('not_enrolled', { code: '999999' });
  await stepUp('cancelled', { code: null });
  await stepUp('invalid', { code: '12ab' });
  result.token = token('user-a', 1);
  process.stdout.write(JSON.stringify(result));
})();
