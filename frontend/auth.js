import { createAuth0Client } from '@auth0/auth0-spa-js';

const domain = import.meta.env.VITE_AUTH0_DOMAIN?.trim();
const clientId = import.meta.env.VITE_AUTH0_CLIENT_ID?.trim();
const audience = import.meta.env.VITE_AUTH0_AUDIENCE?.trim();
const passwordConnection = (
  import.meta.env.VITE_AUTH0_DB_CONNECTION || 'Username-Password-Authentication'
).trim();
const apiBaseUrl = (
  import.meta.env.VITE_API_URL || 'http://127.0.0.1:8765'
).trim().replace(/\/+$/, '');

let auth0Client;
let auth0ClientPromise;

function sharePortalAccessToken(tokenResult) {
  if (
    typeof tokenResult?.access_token !== 'string' ||
    typeof tokenResult.expires_in !== 'number'
  ) {
    throw new Error('Auth0 did not return a usable API access token.');
  }
  window.postMessage(
    {
      source: 'zerokey-portal',
      type: 'telemetry-auth',
      accessToken: tokenResult.access_token,
      expiresAt: Date.now() + tokenResult.expires_in * 1000,
    },
    window.location.origin,
  );
}

export async function initializePortalAuth(onAuthorized, setStatus, onLocked = () => {}) {
  if (!domain || !clientId || !audience || !apiBaseUrl) {
    setStatus('Staging authentication is not configured. Access is denied.');
    return;
  }

  try {
    setStatus('Connecting to Auth0…');
    auth0ClientPromise = createAuth0Client({
      domain,
      clientId,
      authorizationParams: {
        audience,
        redirect_uri: `${window.location.origin}/`,
        scope: 'openid profile email',
      },
      cacheLocation: 'memory',
      useRefreshTokens: false,
    });
    auth0Client = await auth0ClientPromise;

    const callbackParams = new URLSearchParams(window.location.search);
    const callbackError = callbackParams.get('error');
    if (callbackError) {
      const description = callbackParams.get('error_description');
      window.history.replaceState({}, document.title, window.location.pathname);
      setStatus(
        description
          ? `Auth0 sign-in failed: ${description}`
          : `Auth0 sign-in failed: ${callbackError}`,
      );
      return;
    }

    if (callbackParams.has('code') && callbackParams.has('state')) {
      setStatus('Completing Auth0 sign-in…');
      await auth0Client.handleRedirectCallback();
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    setStatus('Checking Auth0 sign-in status…');
    if (!(await auth0Client.isAuthenticated())) {
      setStatus('Sign in with an identity approved for this portal.');
      return;
    }

    setStatus('Requesting an access token…');
    const tokenResult = await auth0Client.getTokenSilently({ detailedResponse: true });
    setStatus('Checking authorization with the configured API…');
    const accessCheck = await fetch(`${apiBaseUrl}/api/auth/check`, {
      headers: { Authorization: `Bearer ${tokenResult.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (accessCheck.status === 423) {
      // ZeroKey locked this account after a CRITICAL session: a fresh sign-in
      // is not enough, the member must enter the authenticator code.
      setStatus('This account is locked by ZeroKey after a failed identity check.');
      onLocked();
      return;
    }
    if (!accessCheck.ok) {
      let detail = '';
      try {
        const result = await accessCheck.json();
        detail = typeof result.detail === 'string' ? result.detail : '';
      } catch {
        detail = '';
      }
      setStatus(
        detail
          ? `The configured API denied access (HTTP ${accessCheck.status}): ${detail}`
          : `The configured API denied access (HTTP ${accessCheck.status}).`,
      );
      return;
    }

    onAuthorized();
    if (localStorage.getItem('zerokeyTelemetryConsent') === 'granted') {
      sharePortalAccessToken(tokenResult);
    }
  } catch (error) {
    console.error('Auth0 sign-in could not be completed.', error);
    setStatus(
      error instanceof Error
        ? `Sign-in failed: ${error.message}`
        : 'Sign-in could not be completed. Please try again.',
    );
  }
}

export async function enablePortalTelemetry() {
  if (!auth0Client || !(await auth0Client.isAuthenticated())) {
    throw new Error('Sign in to the portal before enabling telemetry.');
  }
  const tokenResult = await auth0Client.getTokenSilently({ detailedResponse: true });
  sharePortalAccessToken(tokenResult);
}

export function disablePortalTelemetry() {
  window.postMessage(
    { source: 'zerokey-portal', type: 'telemetry-revoke' },
    window.location.origin,
  );
}

export async function beginPortalSignIn() {
  if (!auth0Client && auth0ClientPromise) {
    auth0Client = await auth0ClientPromise;
  }
  if (!auth0Client) {
    throw new Error('Auth0 is not configured for an approved staging identity.');
  }
  await auth0Client.loginWithRedirect();
}

export async function signOutPortal() {
  if (!auth0Client) {
    return;
  }
  await auth0Client.logout({
    logoutParams: { returnTo: `${window.location.origin}/` },
  });
}

export async function getPortalAccessToken() {
  if (!auth0Client && auth0ClientPromise) {
    auth0Client = await auth0ClientPromise;
  }
  if (!auth0Client) {
    throw new Error('Sign in to the portal first.');
  }
  return auth0Client.getTokenSilently();
}

export async function getPortalUser() {
  if (!auth0Client) {
    return null;
  }
  try {
    return (await auth0Client.getUser()) ?? null;
  } catch {
    return null;
  }
}

/* Which Auth0 connection the signed-in user uses: "auth0" (email and password) or a social one. */
export async function getSignInProvider() {
  const user = await getPortalUser();
  const sub = typeof user?.sub === 'string' ? user.sub : '';
  return { provider: sub.includes('|') ? sub.split('|')[0] : 'auth0', email: user?.email ?? null };
}

/* Ask Auth0 to email the user a link to set a new password (database connection only).
   The password is set on Auth0's own page; the portal never sees it. */
export async function requestPasswordChange() {
  const { provider, email } = await getSignInProvider();
  if (provider !== 'auth0') {
    throw new Error('This account signs in with an external provider; change the password there.');
  }
  if (!email || !domain || !clientId) {
    throw new Error('Your account has no email address in Auth0.');
  }
  const response = await fetch(`https://${domain}/dbconnections/change_password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, email, connection: passwordConnection }),
  });
  const text = await response.text();
  if (!response.ok) {
    let message = 'Auth0 could not send the email. Try again in a minute.';
    try {
      const body = JSON.parse(text);
      if (body?.description || body?.error) message = String(body.description || body.error);
    } catch {
      /* plain text error */
    }
    throw new Error(message);
  }
  return email;
}

/* Unlock an account that ZeroKey locked, with the authenticator code (TOTP).
   Resolves to the API answer: {locked, unlocked, code_accepted?, last_try?}. */
export async function unlockPortalAccount(code) {
  if (!auth0Client && auth0ClientPromise) {
    auth0Client = await auth0ClientPromise;
  }
  if (!auth0Client) {
    throw new Error('Sign in to the portal first.');
  }
  const token = await auth0Client.getTokenSilently();
  const response = await fetch(`${apiBaseUrl}/api/risk/unlock`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof body?.detail === 'string'
      ? body.detail
      : `The unlock check answered with an error (${response.status}).`);
  }
  return body;
}

export const portalApiBaseUrl = apiBaseUrl;
