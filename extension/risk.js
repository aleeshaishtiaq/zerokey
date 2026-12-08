// Shows the risk decision of the API on the portal page and applies the
// protection action (loaded before content.js, which calls apply()).
//
//   LOW        CONTINUE            small status chip only
//   MEDIUM     MONITOR             status chip turns amber
//   HIGH       STEP_UP             "Verify it's you" dialog: 6-digit code of the
//                                  user's authenticator app (TOTP). Privileges
//                                  are removed under the dialog at the same time
//                                  (see VERY_HIGH). Cancel only closes the dialog:
//                                  the page stays locked and the status chip
//                                  opens the dialog again. If the risk rises
//                                  further after Cancel, the dialog comes back.
//   VERY_HIGH  LOSS_OF_PRIVILEGES  every button and dropdown of the portal is
//                                  disabled and the data on every page (tables,
//                                  figures, customer details) is blurred; the
//                                  sidebar still changes pages, but each new page
//                                  is locked the same way as soon as it renders.
//                                  Text fields still take typing (nothing is
//                                  sent); dropdowns stay disabled. A pop-up form
//                                  (new complaint, new connection, ...) can still
//                                  be closed with Cancel / close (X); every other
//                                  button in it stays disabled
//   CRITICAL   SOFT_BLOCK          session ended: the page no longer accepts
//                                  input and collection stops (report UC-08)
//
// Privileges come back only when the risk returns to LOW or MEDIUM (for example
// after a correct code in the step-up dialog).
(() => {
  // Controls that are disabled while privileges are removed.
  const CONTROL_SELECTOR = [
    'button', 'input', 'select', 'textarea', '[role="button"]', '[data-zerokey-sensitive]',
  ].join(', ');
  // Links that start an action or open a record; clicks on them are held.
  const ACTION_LINK_SELECTOR = [
    'a.button', 'a.row-action', 'a.person', 'a.mono-link', 'a[target="_blank"]',
    'a.search-hit', 'a.search-all',  // search still types, but results do not open
  ].join(', ');
  // Data that is blurred on every page.
  const DATA_SELECTOR = [
    'table', '.data-table', '.doc-table', '.table-wrap',
    '.kpi-grid', '.kpi', '.summary-strip', '.stat-strip', '.hero-stats',
    '.person', '.profile-card', '.profile-head', '.profile-id', '.feed',
    '.timeline', '.doc-amount', '.detail-grid', '#cp-panel', '.search-group',
    '[data-zerokey-sensitive]',
  ].join(', ');
  // While privileges are removed, text fields still take typing (nothing is
  // sent) and pop-up forms can still be closed. Dropdowns stay disabled.
  const POPUP_SELECTOR = 'dialog[open], [role="dialog"], [aria-modal="true"]';
  const CLOSE_SELECTOR = '[data-dialog-close], .dialog-close, [aria-label="Close"]';
  const TEXT_INPUT_TYPES = ['', 'text', 'search', 'email', 'tel', 'number', 'url', 'password'];
  const ROOT_ID = 'zerokey-risk-root';
  const LOCKED = 'data-zerokey-locked';
  const BLURRED = 'data-zerokey-blurred';
  const OLD_TITLE = 'data-zerokey-title';
  const BLUR = 'blur(6px)';
  const NOT_AVAILABLE = 'This action is not available right now.';
  const HELD_EVENTS = ['click', 'dblclick', 'submit', 'change', 'keydown', 'copy', 'cut'];
  const COLORS = {
    LOW: '#1e8e3e', MEDIUM: '#f9ab00', HIGH: '#e8710a', VERY_HIGH: '#d93025', CRITICAL: '#a50e0e',
  };
  let root = null;
  let chip = null;
  let dialog = null;
  let blocker = null;
  let privilegesRemoved = false;
  let observer = null;
  let lockQueued = false;
  let stepUpRunning = false;
  let stepUpDismissed = false;  // Cancel pressed: no dialog until the chip is clicked
  let dismissedConfidence = null;  // ... or until the risk rises above this point
  let current = { state: 'LOW', sessionId: null };
  let options = { requestStepUp: null, onBlocked: null };

  function ensureRoot() {
    if (root || !document.body) {
      return Boolean(root);
    }
    const host = document.createElement('div');
    host.id = ROOT_ID;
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

  // The step-up dialog was cancelled and the API still asks for a code.
  function canVerify() {
    return current.state === 'HIGH' && stepUpDismissed && !dialog && !blocker;
  }

  function showChip(state, confidence) {
    if (!ensureRoot()) {
      return;
    }
    if (!chip) {
      chip = document.createElement('div');
      chip.className = 'chip';
      chip.addEventListener('click', () => {
        if (canVerify()) {
          stepUpDismissed = false;
          showStepUpDialog();
          showChip(current.state, current.confidence);
        }
      });
      root.appendChild(chip);
    }
    chip.style.background = COLORS[state] ?? '#5f6368';
    const label = state.replace('_', ' ');
    const text = typeof confidence === 'number'
      ? `ZeroKey risk: ${label} | ${Math.round(confidence * 100)}% like you`
      : `ZeroKey risk: ${label}`;
    const offerCode = canVerify();
    chip.textContent = offerCode ? `${text} | Click to verify` : text;
    chip.style.cursor = offerCode ? 'pointer' : 'default';
    chip.setAttribute('role', offerCode ? 'button' : 'status');
  }

  function isZeroKey(element) {
    return Boolean(element.closest(`#${ROOT_ID}`));
  }

  // A text field (anywhere), or a Cancel / close button of an open pop-up.
  function stillUsable(element) {
    if (isZeroKey(element) || element.hasAttribute('data-zerokey-sensitive')) {
      return false;
    }
    const tag = element.tagName.toLowerCase();
    if (tag === 'textarea') {
      return true;
    }
    if (tag === 'input') {
      return TEXT_INPUT_TYPES.includes((element.getAttribute('type') || '').toLowerCase());
    }
    return tag === 'button' && Boolean(element.closest(POPUP_SELECTOR))
      && (element.matches(CLOSE_SELECTOR)
        || /^(cancel|close)$/i.test((element.textContent || '').trim()));
  }

  function lockControl(element) {
    if (element.hasAttribute(LOCKED) || isZeroKey(element) || stillUsable(element)) {
      return;
    }
    element.setAttribute(LOCKED, element.disabled ? 'was-disabled' : 'yes');
    if (element.hasAttribute('title')) {
      element.setAttribute(OLD_TITLE, element.getAttribute('title'));
    }
    element.disabled = true;
    element.setAttribute('aria-disabled', 'true');
    element.setAttribute('title', NOT_AVAILABLE);
  }

  function unlockControl(element) {
    element.disabled = element.getAttribute(LOCKED) === 'was-disabled';
    element.removeAttribute(LOCKED);
    element.removeAttribute('aria-disabled');
    if (element.hasAttribute(OLD_TITLE)) {
      element.setAttribute('title', element.getAttribute(OLD_TITLE));
      element.removeAttribute(OLD_TITLE);
    } else {
      element.removeAttribute('title');
    }
  }

  function blurData(element) {
    if (element.hasAttribute(BLURRED) || isZeroKey(element)
        || element.parentElement?.closest(`[${BLURRED}]`)) {
      return;  // already blurred, or inside a blurred block (no double blur)
    }
    element.setAttribute(BLURRED, element.style.filter || '');
    element.style.filter = BLUR;
  }

  function unblurData(element) {
    element.style.filter = element.getAttribute(BLURRED) ?? '';
    element.removeAttribute(BLURRED);
  }

  // Locks everything that is on the page now; called again for each re-render.
  function lockPage() {
    lockQueued = false;
    if (!privilegesRemoved) {
      return;
    }
    // A pop-up that opened on an already locked page gets Cancel / X back;
    // once it closes, they are locked again like the rest of the page.
    document.querySelectorAll(`[${LOCKED}]`).forEach((element) => {
      if (stillUsable(element)) {
        unlockControl(element);
      }
    });
    document.querySelectorAll(CONTROL_SELECTOR).forEach(lockControl);
    document.querySelectorAll(DATA_SELECTOR).forEach(blurData);
  }

  function queueLock() {
    if (!lockQueued) {
      lockQueued = true;
      Promise.resolve().then(lockPage);
    }
  }

  // The portal is a single-page app: pages, tables and dialogs are rendered
  // after the risk arrives, so new content is locked as soon as it appears.
  function watchPage(on) {
    if (on && !observer && typeof MutationObserver === 'function' && document.body) {
      observer = new MutationObserver(queueLock);
      observer.observe(document.body, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['open'],
      });
    } else if (!on && observer) {
      observer.disconnect();
      observer = null;
    }
  }

  // Disabled buttons send no clicks; this also holds links that start an
  // action, clicks on blurred data, form submits, Enter on controls and
  // copying of blurred data. ZeroKey's own dialog is never held, and neither
  // is typing in a text field or closing a pop-up (Enter in a field is held,
  // so no form is sent).
  function holdEvent(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || isZeroKey(target)) {
      return;
    }
    const control = target.closest(CONTROL_SELECTOR);
    if (event.type !== 'submit' && control && stillUsable(control)
        && !(event.type === 'keydown' && event.key === 'Enter'
          && control.tagName.toLowerCase() === 'input')) {
      return;
    }
    let held;
    if (event.type === 'submit') {
      held = true;
    } else if (event.type === 'keydown') {
      held = (event.key === 'Enter' || event.key === ' ')
        && Boolean(target.closest(`${CONTROL_SELECTOR}, ${ACTION_LINK_SELECTOR}`));
    } else {
      held = Boolean(target.closest(
        `${CONTROL_SELECTOR}, ${ACTION_LINK_SELECTOR}, [${LOCKED}], [${BLURRED}]`));
    }
    if (held) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function setPrivilegesRemoved(removed) {
    if (removed === privilegesRemoved) {
      return;
    }
    privilegesRemoved = removed;
    if (removed) {
      lockPage();
    } else {
      document.querySelectorAll(`[${LOCKED}]`).forEach(unlockControl);
      document.querySelectorAll(`[${BLURRED}]`).forEach(unblurData);
    }
    watchPage(removed);
    for (const type of HELD_EVENTS) {
      if (removed) {
        document.addEventListener(type, holdEvent, true);
      } else {
        document.removeEventListener(type, holdEvent, true);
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
        If you cancel, this page stays locked until you verify.</p>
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
    // Cancel keeps the session: the page stays locked, nothing goes to the API.
    cancel.addEventListener('click', () => {
      if (stepUpRunning) {
        return;
      }
      stepUpDismissed = true;
      dismissedConfidence = current.confidence ?? null;
      closeDialog();
      showChip(current.state, current.confidence);
    });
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
    current = {
      state: risk.risk_state,
      sessionId: sessionId ?? current.sessionId,
      confidence: risk.confidence_genuine,
    };
    if (risk.risk_state !== 'HIGH' && risk.risk_state !== 'VERY_HIGH') {
      stepUpDismissed = false;  // LOW/MEDIUM: a new HIGH asks for the code again
    }
    switch (risk.risk_state) {
      case 'CRITICAL':
        setPrivilegesRemoved(true);
        showBlocked();
        break;
      case 'VERY_HIGH':
        // No dialog: buttons stay disabled and data stays blurred.
        closeDialog();
        setPrivilegesRemoved(true);
        break;
      case 'HIGH':
        // Privileges go at once, under the step-up dialog, so closing or
        // ignoring the dialog does not give the page back.
        setPrivilegesRemoved(true);
        // Cancelled earlier, but the risk has risen since: ask again.
        if (stepUpDismissed && typeof dismissedConfidence === 'number'
            && typeof risk.confidence_genuine === 'number'
            && risk.confidence_genuine < dismissedConfidence) {
          stepUpDismissed = false;
        }
        if (!stepUpDismissed) {
          showStepUpDialog();
        }
        break;
      default:
        closeDialog();
        setPrivilegesRemoved(false);
    }
    showChip(risk.risk_state, risk.confidence_genuine);
  }

  globalThis.ZeroKeyRisk = Object.freeze({
    apply,
    configure(next) {
      options = { ...options, ...next };
    },
    isBlocked: () => Boolean(blocker),
    privilegesRemoved: () => privilegesRemoved,
  });
})();
