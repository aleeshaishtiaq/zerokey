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

export const api = {
  get: (path, query) => send('GET', path, { query }),
  post: (path, body = {}) => send('POST', path, { body }),
  put: (path, body = {}) => send('PUT', path, { body }),
  patch: (path, body = {}) => send('PATCH', path, { body }),
  del: (path) => send('DELETE', path),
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
