import {
  beginPortalSignIn,
  disablePortalTelemetry,
  enablePortalTelemetry,
  initializePortalAuth,
  signOutPortal,
  unlockPortalAccount,
} from './auth.js';
import { startPortal } from './portal/app.js';
import { bindAdmin } from './portal/pages/admin.js';
import { bindBilling } from './portal/pages/billing.js';
import { bindConnections } from './portal/pages/connections.js';
import { bindCustomers } from './portal/pages/customers.js';
import { bindDashboard } from './portal/pages/dashboard.js';
import { bindNetwork } from './portal/pages/network.js';
import { bindService } from './portal/pages/service.js';
import { $, closeDialog, toast } from './portal/ui.js';

const TELEMETRY_CONSENT_KEY = 'zerokeyTelemetryConsent';

$('#login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void beginPortalSignIn().catch((error) => {
    console.error('Unable to start Auth0 sign-in.', error);
    $('#login-error').textContent = error instanceof Error
      ? `Sign-in failed: ${error.message}`
      : 'Sign-in is unavailable or not configured for an approved identity.';
  });
});
$('#logout-button').addEventListener('click', () => {
  closeDialog();
  void signOutPortal();
});
$('#telemetry-accept').addEventListener('click', () => {
  localStorage.setItem(TELEMETRY_CONSENT_KEY, 'granted');
  $('#telemetry-consent-dialog').close();
  void enablePortalTelemetry().then(
    () => toast('Consent saved. The extension can now collect aggregate behavior features.'),
    (error) => toast(error instanceof Error ? error.message : 'Could not enable portal telemetry.', 'error'),
  );
});
$('#telemetry-decline').addEventListener('click', () => {
  localStorage.setItem(TELEMETRY_CONSENT_KEY, 'declined');
  $('#telemetry-consent-dialog').close();
  disablePortalTelemetry();
  toast('Continuing without behavioral telemetry.', 'warning');
});
$('#telemetry-consent-button').addEventListener('click', () => {
  $('#profile-menu').classList.add('is-hidden');
  if (localStorage.getItem(TELEMETRY_CONSENT_KEY) === 'granted') {
    if (window.confirm('Stop behavioral telemetry collection on this portal?')) {
      localStorage.setItem(TELEMETRY_CONSENT_KEY, 'declined');
      disablePortalTelemetry();
      toast('Telemetry consent withdrawn.');
    }
    return;
  }
  $('#telemetry-consent-dialog').showModal();
});

bindDashboard();
bindCustomers();
bindBilling();
bindConnections();
bindService();
bindNetwork();
bindAdmin();

// The extension keeps the ZeroKey session in this key; a new one starts after an unlock.
const ZEROKEY_SESSION_KEY = 'zerokey_portal_session';

function showUnlockForm() {
  $('#login-form').classList.add('is-hidden');
  $('#unlock-form').classList.remove('is-hidden');
  $('#login-heading').textContent = 'Verify it\'s you';
  $('#unlock-code').focus();
}

$('#unlock-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = $('#unlock-code').value.trim();
  const error = $('#unlock-error');
  if (!/^[0-9]{6}$/.test(code)) {
    error.textContent = 'Enter the 6-digit code.';
    return;
  }
  error.textContent = '';
  const button = event.submitter ?? $('#unlock-form button[type=submit]');
  button.disabled = true;
  unlockPortalAccount(code).then(
    (result) => {
      if (result.unlocked || result.locked === false) {
        sessionStorage.removeItem(ZEROKEY_SESSION_KEY);
        window.location.reload();
        return;
      }
      error.textContent = result.last_try
        ? 'Wrong code. Last try: another wrong code blocks unlocking for an hour.'
        : 'Wrong code.';
      $('#unlock-code').value = '';
    },
    (unlockError) => {
      error.textContent = unlockError instanceof Error ? unlockError.message : 'Could not unlock.';
    },
  ).finally(() => {
    button.disabled = false;
  });
});
$('#unlock-sign-out').addEventListener('click', () => {
  void signOutPortal();
});

void initializePortalAuth(
  () => {
    $('#login-screen').classList.add('is-hidden');
    $('#app-shell').classList.remove('is-hidden');
    void startPortal().catch((error) => {
      console.error(error);
      toast(error instanceof Error ? error.message : 'The portal could not start.', 'error');
    });
    if (!localStorage.getItem(TELEMETRY_CONSENT_KEY)) {
      $('#telemetry-consent-dialog').showModal();
    }
  },
  (message) => {
    $('#auth-status').textContent = message;
  },
  showUnlockForm,
);

