import { getPortalAccessToken, portalApiBaseUrl } from '../auth.js';

export class ApiError extends Error {
  constructor(status, message, fieldErrors = {}) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

function describeValidation(detail) {
  const fieldErrors = {};
  const messages = [];
  for (const item of detail) {
    const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null;
    const message = String(item.msg || 'Invalid value').replace(/^Value error, /, '');
    if (typeof field === 'string' && item.loc[0] === 'body') {
      fieldErrors[field] = message;
    }
    messages.push(message);
  }
  return { fieldErrors, message: messages[0] || 'Some fields need attention.' };
}

function buildUrl(path, query) {
  const url = new URL(`${portalApiBaseUrl}/api/portal${path}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '' && value !== false) {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

let unauthorizedHandler = () => {};
export function onUnauthorized(handler) {
  unauthorizedHandler = handler;
}

async function send(method, path, { query, body, raw = false } = {}) {
  let token;
  try {
    token = await getPortalAccessToken();
  } catch {
    unauthorizedHandler();
    throw new ApiError(401, 'Your session has ended. Sign in again.');
  }
  let response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError';
    throw new ApiError(0, timedOut
      ? 'The server took too long to answer. Try again.'
      : 'Cannot reach the TCL server. Check your connection and try again.');
  }
  if (raw && response.ok) {
    return response;
  }
  if (response.status === 204) {
    return null;
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    if (response.status === 401) {
      unauthorizedHandler();
    }
    if (response.status === 423) {
      // ZeroKey locked the account: reload so the sign-in page asks for the code.
      window.location.reload();
    }
    const detail = payload?.detail;
    if (Array.isArray(detail)) {
      const { fieldErrors, message } = describeValidation(detail);
      throw new ApiError(response.status, message, fieldErrors);
    }
    throw new ApiError(
      response.status,
      typeof detail === 'string' ? detail : `The server answered with an error (${response.status}).`,
    );
  }
  return payload;
}

/* Short-lived cache for reads: going back to a page shows it at once, and the
   same request made twice at the same moment is sent once. Every change
   (POST/PUT/PATCH/DELETE) clears it, so the portal never shows old data after
   you save something. */
const CACHE_MS = 60_000;
const readCache = new Map();

function cacheKey(path, query) {
  const url = buildUrl(path, query);
  url.searchParams.sort();
  return url.toString();
}

function cachedGet(path, query) {
  const key = cacheKey(path, query);
  const hit = readCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return hit.promise;
  }
  const promise = send('GET', path, { query });
  readCache.set(key, { at: Date.now(), promise });
  promise.catch(() => readCache.delete(key));
  return promise;
}

async function write(method, path, body) {
  try {
    return await send(method, path, body === undefined ? {} : { body });
  } finally {
    readCache.clear();
  }
}

export function clearReadCache() {
  readCache.clear();
}

/* Load the pages people open most, in the background, right after sign-in,
   so opening them shows the data at once. Failures are ignored here; the
   page itself shows any error when it is opened. */
export function prefetch(requests) {
  for (const [path, query] of requests) {
    cachedGet(path, query).catch(() => {});
  }
}

export const api = {
  get: (path, query) => cachedGet(path, query),
  post: (path, body = {}) => write('POST', path, body),
  put: (path, body = {}) => write('PUT', path, body),
  patch: (path, body = {}) => write('PATCH', path, body),
  del: (path) => write('DELETE', path),
  async download(path, query, fallbackName) {
    const response = await send('GET', path, { query, raw: true });
    const blob = await response.blob();
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = match ? match[1] : fallbackName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  },
};
