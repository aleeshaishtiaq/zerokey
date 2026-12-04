// Checks what happens around an extension reload, with a fake chrome API:
// background.js refreshes open portal tabs, and an old content.js whose
// extension is gone stops with a refresh hint instead of throwing.
// Used by tests/test_extension_reload.py.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const extension = path.join(__dirname, '..', 'extension');
const read = (file) => fs.readFileSync(path.join(extension, file), 'utf8');
const PORTAL = 'https://portal.test';

async function backgroundRefreshesPortalTabs() {
  let installed = null;
  let queried = null;
  const reloaded = [];
  const storage = { get: async () => ({}), set: async () => {}, remove: async () => {} };
  const sandbox = {
    console: { ...console, error() {}, warn() {} },
    crypto: require('crypto').webcrypto,
    atob, btoa, URL, AbortSignal, TextEncoder, TextDecoder,
    importScripts() {
      sandbox.ZERO_KEY_CONFIG = {
        apiOrigin: 'https://api.test', portalOrigin: PORTAL,
        auth0Domain: 'x.auth0.com', auth0ClientId: 'id', auth0Audience: 'aud',
      };
    },
    chrome: {
      storage: { local: storage, session: storage },
      runtime: {
        onMessage: { addListener() {} },
        onInstalled: { addListener: (fn) => { installed = fn; } },
        getURL: (p) => `chrome-extension://id/${p}`,
      },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
      permissions: { contains: async () => true },
      scripting: {
        getRegisteredContentScripts: async () => [{ id: 'zerokey-hosted-portal' }],
        registerContentScripts: async () => {},
        unregisterContentScripts: async () => {},
      },
      tabs: {
        query: async (filter) => { queried = filter.url; return [{ id: 7 }, { id: 9 }]; },
        reload: async (id) => { reloaded.push(id); },
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('background.js'), sandbox);
  installed({ reason: 'update' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  return { queried, reloaded };
}

function oldPageAfterReload() {
  let statusText = '';
  const storage = new Map();
  const statusElement = { set textContent(value) { statusText = value; }, get textContent() { return statusText; } };
  const runtime = { id: 'test-extension', sendMessage: () => Promise.resolve({ ok: true }) };
  const sandbox = {
    console: { ...console, error() {}, warn() {} },
    crypto: require('crypto').webcrypto,
    performance: { now: () => 1000 },
    window: { location: { origin: PORTAL }, addEventListener() {}, setInterval: () => 1, clearInterval() {} },
    document: {
      getElementById: () => statusElement, documentElement: null, readyState: 'complete',
      addEventListener() {}, removeEventListener() {},
    },
    sessionStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    chrome: { runtime },
    MutationObserver: class { observe() {} disconnect() {} },
    ZERO_KEY_CONFIG: { portalOrigin: PORTAL },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('features.js'), sandbox, { filename: 'features.js' });
  vm.runInContext(read('content.js'), sandbox, { filename: 'content.js' });

  // Some activity, then the extension is reloaded: the old page loses it.
  sandbox.onMouseMove({ clientX: 10, clientY: 10 });
  sandbox.onMouseMove({ clientX: 40, clientY: 30 });
  delete runtime.id;
  runtime.sendMessage = () => { throw new Error('Extension context invalidated.'); };
  let threw = false;
  try {
    sandbox.sendWindowFeatures();
  } catch {
    threw = true;
  }
  return { threw, status: statusText };
}

(async () => {
  const background = await backgroundRefreshesPortalTabs();
  const page = oldPageAfterReload();
  process.stdout.write(JSON.stringify({ background, page }));
})();
