// Shows the risk decision of the API on the portal page and applies the
// protection action (loaded before content.js, which calls apply()).
//
//   LOW        CONTINUE            small status chip only
//   MEDIUM     MONITOR             status chip turns amber
//   HIGH       STEP_UP             "Verify it's you" dialog: 6-digit code of the
//                                  user's authenticator app (TOTP); Cancel ends
//                                  the session
//   VERY_HIGH  LOSS_OF_PRIVILEGES  every [data-zerokey-sensitive] control is
//                                  disabled and blurred silently; the rest of
//                                  the page stays readable
//   CRITICAL   SOFT_BLOCK          session ended: the page no longer accepts
//                                  input and collection stops (report UC-08)
//
// The portal marks sensitive controls (submit, delete, export, transfer) with
// the attribute data-zerokey-sensitive, so the portal layout can change freely.
(() => {
  const SENSITIVE_SELECTOR = '[data-zerokey-sensitive]';
  const COLORS = {
    LOW: '#1e8e3e', MEDIUM: '#f9ab00', HIGH: '#e8710a', VERY_HIGH: '#d93025', CRITICAL: '#a50e0e',
  };
  let root = null;
  let chip = null;
  let dialog = null;
  let blocker = null;
  let privilegesRemoved = false;
  let stepUpRunning = false;
  let current = { state: 'LOW', sessionId: null };
  let options = { requestStepUp: null, onBlocked: null };

  function ensureRoot() {
    if (root || !document.body) {
      return Boolean(root);
    }
    const host = document.createElement('div');
    host.id = 'zerokey-risk-root';
    host.style.all = 'initial';
    document.body.appendChild(host);
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .chip { position: fixed; right: 16px; bottom: 16px; z-index: 2147483646;
        font: 12px/1.4 system-ui, sans-serif; color: #fff; padding: 6px 10px;
        border-radius: 14px; box-shadow: 0 2px 6px rgba(0,0,0,.25); }
      .cover { position: fixed; inset: 0; z-index: 2147483647; display: flex;
        align-items: center; justify-content: center; background: rgba(32,33,36,.55);
        font: 14px/1.5 system-ui, sans-serif; }
      .card { background: #fff; color: #202124; max-width: 420px; padding: 24px;
        border-radius: 12px; box-shadow: 0 8px 24px rgba(0,0,0,.3); }
      .card h2 { margin: 0 0 8px; font-size: 18px; }
      .card p { margin: 0 0 16px; }
      button { font: inherit; padding: 8px 16px; border: 0; border-radius: 6px;
        background: #1a73e8; color: #fff; cursor: pointer; }
      button[disabled] { opacity: .6; cursor: default; }
      button.cancel { background: #e8eaed; color: #202124; margin-left: 8px; }
      input { font: 20px/1.4 ui-monospace, monospace; letter-spacing: 6px; width: 9ch;
        padding: 6px 10px; margin: 0 0 16px; border: 1px solid #dadce0; border-radius: 6px; }
      .error { color: #d93025; margin-top: 12px; }`;
    root.appendChild(style);
    return true;
  }

  function showChip(state, confidence) {
    if (!ensureRoot()) {
      return;
    }
    if (!chip) {
      chip = document.createElement('div');
      chip.className = 'chip';
      root.appendChild(chip);
    }
    chip.style.background = COLORS[state] ?? '#5f6368';
    const label = state.replace('_', ' ');
    chip.textContent = typeof confidence === 'number'
      ? `ZeroKey risk: ${label} | ${Math.round(confidence * 100)}% like you`
      : `ZeroKey risk: ${label}`;
  }

  function blockSensitiveEvent(event) {
    const target = event.target instanceof Element ? event.target : null;
    const control = target?.closest(SENSITIVE_SELECTOR)
      ?? (event.type === 'submit' ? target?.querySelector(SENSITIVE_SELECTOR) : null);
    if (control) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function setPrivilegesRemoved(removed) {
    if (removed === privilegesRemoved) {
      return;
    }
    privilegesRemoved = removed;
    for (const element of document.querySelectorAll(SENSITIVE_SELECTOR)) {
      if (removed) {
        element.dataset.zerokeyWasDisabled = element.disabled ? 'true' : 'false';
        element.dataset.zerokeyFilter = element.style.filter || '';
        element.style.filter = 'blur(3px)';
        element.disabled = true;
        element.setAttribute('aria-disabled', 'true');
        element.title = 'This action is not available right now.';
      } else {
        element.disabled = element.dataset.zerokeyWasDisabled === 'true';
        element.style.filter = element.dataset.zerokeyFilter ?? '';
        delete element.dataset.zerokeyFilter;
        element.removeAttribute('aria-disabled');
        element.removeAttribute('title');
        delete element.dataset.zerokeyWasDisabled;
      }
    }
    // Also catches controls the portal adds later and links styled as buttons.
    for (const type of ['click', 'submit', 'keydown']) {
      if (removed) {
        document.addEventListener(type, blockSensitiveEvent, true);
      } else {
        document.removeEventListener(type, blockSensitiveEvent, true);
      }
    }
  }

  function closeDialog() {
    dialog?.remove();
    dialog = null;
  }

  function showStepUpDialog() {
    if (dialog || !ensureRoot()) {
      return;
    }
    dialog = document.createElement('div');
    dialog.className = 'cover';
    dialog.innerHTML = `
      <div class="card" role="dialog" aria-modal="true">
        <h2>Verify it's you</h2>
        <p>Your recent typing and mouse use do not match your usual behaviour.
        Enter the 6-digit code from your authenticator app (ZeroKey) to continue.
        Cancelling ends this session.</p>
        <input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
          placeholder="000000" aria-label="6-digit code">
        <div>
          <button type="button" class="verify">Verify</button>
          <button type="button" class="cancel">Cancel</button>
        </div>
        <div class="error" hidden></div>
      </div>`;
    const input = dialog.querySelector('input');
    const verify = dialog.querySelector('.verify');
    const cancel = dialog.querySelector('.cancel');
    const error = dialog.querySelector('.error');
    const showError = (text) => {
      error.textContent = text;
      error.hidden = !text;
    };
    // The code is not behaviour: keep its keystrokes away from the collector.
    for (const type of ['keydown', 'keyup', 'keypress', 'input']) {
      input.addEventListener(type, (event) => {
        event.stopPropagation();
        if (type === 'keydown' && event.key === 'Enter') {
          send(input.value.trim());
        }
      });
    }
    async function send(code) {
      if (stepUpRunning || typeof options.requestStepUp !== 'function') {
        return;
      }
      if (code !== null && !/^[0-9]{6}$/.test(code)) {
        showError('Enter the 6-digit code.');
        return;
      }
      stepUpRunning = true;
      verify.disabled = true;
      cancel.disabled = true;
      showError('');
      try {
        const result = await options.requestStepUp(current.sessionId, code);
        apply(result?.risk ?? null, current.sessionId);
        if (!result?.ok && dialog) {
          showError(result?.error || 'Verification failed.');
          input.value = '';
        }
      } catch (sendError) {
        showError('Could not reach ZeroKey. Try again.');
      } finally {
        stepUpRunning = false;
        if (dialog) {
          verify.disabled = false;
          cancel.disabled = false;
        }
      }
    }
    verify.addEventListener('click', () => send(input.value.trim()));
    cancel.addEventListener('click', () => send(null));
    root.appendChild(dialog);
  }

  function showBlocked() {
    closeDialog();
    if (blocker || !ensureRoot()) {
      return;
    }
    blocker = document.createElement('div');
    blocker.className = 'cover';
    blocker.innerHTML = `
      <div class="card" role="alertdialog" aria-modal="true">
        <h2>Session ended</h2>
        <p>This session was ended because the sign-in could not be confirmed.
        Please sign in again or contact your administrator.</p>
      </div>`;
    root.appendChild(blocker);
    for (const type of ['click', 'submit', 'keydown', 'input']) {
      document.addEventListener(type, (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
    }
    options.onBlocked?.();
  }

  function apply(risk, sessionId) {
    if (!risk || typeof risk.risk_state !== 'string' || blocker) {
      return;
    }
    current = { state: risk.risk_state, sessionId: sessionId ?? current.sessionId };
    showChip(risk.risk_state, risk.confidence_genuine);
    switch (risk.risk_state) {
      case 'CRITICAL':
        setPrivilegesRemoved(true);
        showBlocked();
        break;
      case 'VERY_HIGH':
        // Silent: no dialog, sensitive controls stop working.
        closeDialog();
        setPrivilegesRemoved(true);
        break;
      case 'HIGH':
        // Controls removed at VERY_HIGH stay removed until the risk is LOW.
        showStepUpDialog();
        break;
      default:
        closeDialog();
        setPrivilegesRemoved(false);
    }
  }

  globalThis.ZeroKeyRisk = Object.freeze({
    apply,
    configure(next) {
      options = { ...options, ...next };
    },
    isBlocked: () => Boolean(blocker),
  });
})();
