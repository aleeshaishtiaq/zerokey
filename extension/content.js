const ALLOWED_PORTAL_ORIGINS = new Set([
  'http://localhost:5500',
  'http://127.0.0.1:5500',
  globalThis.ZERO_KEY_CONFIG?.portalOrigin,
]);
const WINDOW_DURATION_MS = 15_000;
const PAUSE_THRESHOLD_MS = 500;
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const SESSION_STORAGE_KEY = 'zerokey_portal_session';
// Device signals. Browsers report a touchpad as pointerType "mouse", so the
// device is never labelled. These raw input characteristics are sent as
// numbers instead; training uses them to separate a user's input profiles
// (for example a laptop touchpad and an external mouse).
const POINTER_ACTIVE_GAP_MS = 60;
let pointerRawEvents = 0;
let pointerMoveEvents = 0;
let pointerActiveMs = 0;
let lastPointerRawAt = null;
let wheelEvents = 0;
let smoothWheelEvents = 0;
let collectorStatus = 'Extension loaded. Waiting for activity.';
let statusElement = null;
let collectorStatusObserver = null;
let collectorInterval = null;

// After the extension is reloaded or updated, a page that is still open keeps
// the old script, which can no longer reach the extension ("Extension context
// invalidated"). Stop cleanly and tell the user to refresh instead of failing
// silently.
const EXTENSION_RELOADED_STATUS =
  'NOT COLLECTING: ZeroKey was updated or reloaded. Refresh this page to continue.';

let extensionReloaded = false;

function extensionIsAvailable() {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function sendToExtension(message) {
  if (!extensionIsAvailable()) {
    extensionReloaded = true;
    stopCollector();
    setCollectorStatus(EXTENSION_RELOADED_STATUS);
    return Promise.reject(new Error('The ZeroKey extension was reloaded.'));
  }
  try {
    return chrome.runtime.sendMessage(message);
  } catch (error) {
    extensionReloaded = true;
    stopCollector();
    setCollectorStatus(EXTENSION_RELOADED_STATUS);
    return Promise.reject(error);
  }
}

function setCollectorStatus(message) {
  // Once the extension is gone, keep the refresh hint instead of later errors.
  if (extensionReloaded && message !== EXTENSION_RELOADED_STATUS) {
    return;
  }
  if (collectorStatus === message) {
    return;
  }
  collectorStatus = message;
  if (statusElement) {
    statusElement.textContent = message;
  }
}

function connectCollectorStatus() {
  statusElement = document.getElementById('telemetry-status');
  if (statusElement) {
    statusElement.textContent = collectorStatus;
    collectorStatusObserver?.disconnect();
    collectorStatusObserver = null;
  } else if (!collectorStatusObserver && document.documentElement) {
    collectorStatusObserver = new MutationObserver(() => {
      statusElement = document.getElementById('telemetry-status');
      if (statusElement) {
        statusElement.textContent = collectorStatus;
        collectorStatusObserver.disconnect();
        collectorStatusObserver = null;
      }
    });
    collectorStatusObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }
}

function createPortalSession(now) {
  try {
    const storedValue = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (storedValue) {
      const storedSession = JSON.parse(storedValue);
      if (
        typeof storedSession.id === 'string' &&
        typeof storedSession.lastActivityAt === 'number' &&
        now - storedSession.lastActivityAt <= SESSION_IDLE_TIMEOUT_MS
      ) {
        return {
          id: storedSession.id,
          lastActivityAt: storedSession.lastActivityAt,
          lastPersistedAt: storedSession.lastActivityAt,
        };
      }
    }

    const session = {
      id: crypto.randomUUID(),
      lastActivityAt: now,
      lastPersistedAt: now,
    };
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    return session;
  } catch (error) {
    console.error('Unable to initialize the portal session ID.', error);
    return null;
  }
}

let portalSession = null;
const heldKeys = new Map();

let previousMouse = null;
let mouseBurstStart = null;
let mouseBurstEnd = null;
let mouseDisplacement = 0;
let previousDirection = null;
let mousePathLength = 0;
let mouseActiveDuration = 0;
let directionChanges = 0;
let mouseMoveCount = 0;
let clickCount = 0;
let lastClickAt = null;
let clickIntervals = [];
// Feature set v2 (kinematics, right clicks) and mouse v3 (strokes), see features.js.
let mouseExtras = globalThis.ZeroKeyFeatures.createMouseExtras();

let keyDownCount = 0;
let overlappingKeyDownCount = 0;
let lastKeyDownAt = null;
let lastKeyUpAt = null;
let keyboardActiveDuration = 0;
let dwellTimes = [];
let releasePressIntervals = [];
let pressPressIntervals = [];
let keyIntervals = [];
let pauseDurations = [];
// Feature set v2: only a count of Backspace presses is kept, never key text.
let backspaceCount = 0;
let releaseReleaseIntervals = [];

function markPortalActivity() {
  if (!portalSession) {
    portalSession = createPortalSession(Date.now());
    if (!portalSession) {
      setCollectorStatus('Could not initialize a portal session. Check browser storage settings.');
      return false;
    }
  }

  setCollectorStatus('Activity detected. A feature summary will send within 15 seconds.');
  const now = Date.now();
  if (now - portalSession.lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
    heldKeys.clear();
    clearWindowFeatures();
    portalSession.id = crypto.randomUUID();
  }
  portalSession.lastActivityAt = now;

  if (now - portalSession.lastPersistedAt >= 60_000) {
    try {
      sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          id: portalSession.id,
          lastActivityAt: now,
        }),
      );
      portalSession.lastPersistedAt = now;
    } catch (error) {
      console.error('Unable to update the portal session activity time.', error);
      return false;
    }
  }

  return true;
}

function mean(values) {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function standardDeviation(values) {
  if (values.length === 0) {
    return null;
  }

  const average = mean(values);
  const variance =
    values.reduce((total, value) => total + (value - average) ** 2, 0) /
    values.length;
  return Math.sqrt(variance);
}

function onMouseMove(event) {
  if (!markPortalActivity()) {
    return;
  }

  const point = {
    x: event.clientX,
    y: event.clientY,
    at: performance.now(),
  };
  mouseExtras.addPoint(point);
  mouseMoveCount += 1;
  if (!mouseBurstStart) {
    mouseBurstStart = point;
  }

  if (previousMouse) {
    const dx = point.x - previousMouse.x;
    const dy = point.y - previousMouse.y;
    const distance = Math.hypot(dx, dy);
    const elapsed = point.at - previousMouse.at;

    if (elapsed > 2_000) {
      mouseDisplacement += Math.hypot(
        mouseBurstEnd.x - mouseBurstStart.x,
        mouseBurstEnd.y - mouseBurstStart.y,
      );
      mouseBurstStart = point;
      previousDirection = null;
      mouseExtras.resetKinematics();
    } else if (distance > 0 && elapsed > 0) {
      mousePathLength += distance;
      mouseActiveDuration += elapsed;
      mouseExtras.kinematics(distance, elapsed);

      const direction = Math.atan2(dy, dx);
      if (previousDirection !== null) {
        let angleChange = Math.abs(direction - previousDirection);
        if (angleChange > Math.PI) {
          angleChange = 2 * Math.PI - angleChange;
        }
        if (angleChange >= Math.PI / 4) {
          directionChanges += 1;
        }
      }
      previousDirection = direction;
    }
  }

  mouseBurstEnd = point;
  previousMouse = point;
}

function onPointerMove(event) {
  if (event.pointerType !== 'mouse' || !portalSession) {
    return;
  }

  const samples = event.getCoalescedEvents?.() ?? [];
  pointerMoveEvents += 1;
  for (const sample of samples.length > 0 ? samples : [event]) {
    pointerRawEvents += 1;
    if (lastPointerRawAt !== null) {
      const gap = sample.timeStamp - lastPointerRawAt;
      if (gap > 0 && gap < POINTER_ACTIVE_GAP_MS) {
        pointerActiveMs += gap;
      }
    }
    lastPointerRawAt = sample.timeStamp;
  }
}

function isWheelNotch(event) {
  // Line/page scrolling, or whole 120-unit steps, come from a notched wheel.
  // Anything else is smooth scrolling (touchpad or free-spinning wheel).
  if (event.deltaMode !== 0) {
    return true;
  }
  return (
    Number.isInteger(event.deltaX) &&
    Number.isInteger(event.deltaY) &&
    typeof event.wheelDeltaX === 'number' &&
    typeof event.wheelDeltaY === 'number' &&
    event.wheelDeltaX % 120 === 0 &&
    event.wheelDeltaY % 120 === 0
  );
}

function onWheel(event) {
  if ((event.deltaX === 0 && event.deltaY === 0) || !markPortalActivity()) {
    return;
  }

  wheelEvents += 1;
  if (!isWheelNotch(event)) {
    smoothWheelEvents += 1;
  }
}

function onClick() {
  if (!markPortalActivity()) {
    return;
  }

  const now = performance.now();
  mouseExtras.click(now);
  clickCount += 1;
  if (lastClickAt !== null) {
    const interval = now - lastClickAt;
    if (interval <= 2_000) {
      clickIntervals.push(interval);
    }
  }
  lastClickAt = now;
}

function onMouseDown(event) {
  if (event.button !== 2 || !markPortalActivity()) {
    return;
  }
  mouseExtras.rightClick();
}

function onKeyDown(event) {
  if (!markPortalActivity() || event.repeat || heldKeys.has(event.code)) {
    return;
  }

  const now = performance.now();
  if (heldKeys.size > 0) {
    overlappingKeyDownCount += 1;
  }
  heldKeys.set(event.code, now);
  keyDownCount += 1;
  if (event.code === 'Backspace') {
    backspaceCount += 1;
  }

  if (lastKeyDownAt !== null) {
    const interval = now - lastKeyDownAt;
    if (interval >= PAUSE_THRESHOLD_MS) {
      pauseDurations.push(interval);
    } else {
      keyboardActiveDuration += interval;
      keyIntervals.push(interval);
      pressPressIntervals.push(interval);
    }
  }
  if (lastKeyUpAt !== null) {
    const interval = now - lastKeyUpAt;
    if (interval >= 0 && interval < PAUSE_THRESHOLD_MS) {
      releasePressIntervals.push(interval);
    }
  }
  lastKeyDownAt = now;
}

function onKeyUp(event) {
  const pressedAt = heldKeys.get(event.code);
  if (pressedAt === undefined || !markPortalActivity()) {
    return;
  }

  const now = performance.now();
  dwellTimes.push(now - pressedAt);
  heldKeys.delete(event.code);
  if (lastKeyUpAt !== null) {
    const interval = now - lastKeyUpAt;
    if (interval >= 0 && interval < PAUSE_THRESHOLD_MS) {
      releaseReleaseIntervals.push(interval);
    }
  }
  lastKeyUpAt = now;
}

function onWindowBlur() {
  heldKeys.clear();
}

function clearWindowFeatures() {
  previousMouse = null;
  mouseBurstStart = null;
  mouseBurstEnd = null;
  mouseDisplacement = 0;
  previousDirection = null;
  mousePathLength = 0;
  mouseActiveDuration = 0;
  directionChanges = 0;
  mouseMoveCount = 0;
  clickCount = 0;
  lastClickAt = null;
  clickIntervals = [];
  mouseExtras = globalThis.ZeroKeyFeatures.createMouseExtras();
  keyDownCount = 0;
  overlappingKeyDownCount = 0;
  lastKeyDownAt = null;
  lastKeyUpAt = null;
  keyboardActiveDuration = 0;
  dwellTimes = [];
  releasePressIntervals = [];
  pressPressIntervals = [];
  keyIntervals = [];
  pauseDurations = [];
  backspaceCount = 0;
  releaseReleaseIntervals = [];
  pointerRawEvents = 0;
  pointerMoveEvents = 0;
  pointerActiveMs = 0;
  lastPointerRawAt = null;
  wheelEvents = 0;
  smoothWheelEvents = 0;
}

function sendWindowFeatures() {
  if (globalThis.ZeroKeyRisk?.isBlocked()) {
    clearWindowFeatures();
    return;
  }
  const hasActivity =
    mouseMoveCount > 0 || clickCount > 0 || keyDownCount > 0 || dwellTimes.length > 0;

  if (!hasActivity || !portalSession) {
    clearWindowFeatures();
    return;
  }

  const displacement =
    mouseDisplacement +
    (mouseBurstStart && mouseBurstEnd
      ? Math.hypot(
          mouseBurstEnd.x - mouseBurstStart.x,
          mouseBurstEnd.y - mouseBurstStart.y,
        )
      : 0);
  const payload = {
    collection_version: 2,
    session_id: portalSession.id,
    timestamp: new Date().toISOString(),
    mouse_features: {
      path_length_px: mousePathLength,
      displacement_px: displacement,
      average_velocity_px_per_second:
        mouseActiveDuration > 0 ? mousePathLength / (mouseActiveDuration / 1000) : 0,
      direction_changes_per_second:
        mouseActiveDuration > 0
          ? directionChanges / (mouseActiveDuration / 1000)
          : 0,
      straightness_ratio:
        mousePathLength > 0
          ? Math.min(1, displacement / mousePathLength)
          : null,
      click_interval_ms_mean: mean(clickIntervals),
      pointer_event_rate_hz:
        pointerActiveMs > 0 ? pointerRawEvents / (pointerActiveMs / 1000) : null,
      coalesced_events_per_move:
        pointerMoveEvents > 0 ? pointerRawEvents / pointerMoveEvents : null,
      wheel_event_count: wheelEvents,
      wheel_smooth_ratio: wheelEvents > 0 ? smoothWheelEvents / wheelEvents : null,
      ...mouseExtras.features(),
    },
    keyboard_features: {
      dwell_time_ms_mean: mean(dwellTimes),
      pp_latency_ms_mean: mean(pressPressIntervals),
      rp_latency_ms_mean: mean(releasePressIntervals),
      typing_rate_keystrokes_per_minute:
        keyboardActiveDuration > 0
          ? keyDownCount / (keyboardActiveDuration / 60_000)
          : 0,
      pause_count: pauseDurations.length,
      pause_duration_ms_mean: mean(pauseDurations),
      inter_key_interval_ms_stddev: standardDeviation(keyIntervals),
      dwell_time_ms_stddev: standardDeviation(dwellTimes),
      pp_latency_ms_stddev: standardDeviation(pressPressIntervals),
      rp_latency_ms_stddev: standardDeviation(releasePressIntervals),
      rollover_ratio:
        keyDownCount > 0 ? overlappingKeyDownCount / keyDownCount : 0,
      backspace_rate: keyDownCount > 0 ? backspaceCount / keyDownCount : 0,
      dwell_time_ms_median: globalThis.ZeroKeyFeatures.median(dwellTimes),
      pp_latency_ms_median: globalThis.ZeroKeyFeatures.median(pressPressIntervals),
      rp_latency_ms_median: globalThis.ZeroKeyFeatures.median(releasePressIntervals),
      rr_latency_ms_mean: mean(releaseReleaseIntervals),
      rr_latency_ms_median: globalThis.ZeroKeyFeatures.median(releaseReleaseIntervals),
    },
  };

  setCollectorStatus('Activity captured. Sending feature summary...');
  sendToExtension({ type: 'telemetry-window', payload }).then(
    (response) => {
      if (response?.ok) {
        globalThis.ZeroKeyRisk?.apply(response.risk ?? null, payload.session_id);
        if (response.public_ip_status === 'lookup_failed') {
          setCollectorStatus(
            'Feature summary accepted, but public IP lookup services could not provide an address.',
          );
        } else {
          setCollectorStatus('Feature summary and public IP accepted by the configured API.');
        }
      } else {
        const error = response?.error ?? 'The extension rejected the telemetry message.';
        setCollectorStatus(`NOT SENT: ${error}`);
        console.error('Behavioral telemetry was not accepted by the extension service worker.', error);
      }
    },
    (error) => {
      setCollectorStatus('Could not reach the extension service worker. Reload the extension.');
      console.error('Unable to contact the extension service worker.', error);
    },
  );

  clearWindowFeatures();
}

function startCollector() {
  if (!ALLOWED_PORTAL_ORIGINS.has(window.location.origin) || collectorInterval !== null) {
    return;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', connectCollectorStatus, { once: true });
  } else {
    connectCollectorStatus();
  }
  document.addEventListener('mousemove', onMouseMove, { passive: true });
  document.addEventListener('click', onClick, { passive: true });
  document.addEventListener('mousedown', onMouseDown, { passive: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('wheel', onWheel, { passive: true });
  document.addEventListener('keydown', onKeyDown, { passive: true });
  document.addEventListener('keyup', onKeyUp, { passive: true });
  window.addEventListener('blur', onWindowBlur);
  collectorInterval = window.setInterval(sendWindowFeatures, WINDOW_DURATION_MS);
}

function stopCollector() {
  if (collectorInterval !== null) {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('click', onClick);
    document.removeEventListener('mousedown', onMouseDown);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('wheel', onWheel);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    window.clearInterval(collectorInterval);
    collectorInterval = null;
  }
  heldKeys.clear();
  clearWindowFeatures();
  setCollectorStatus('Telemetry consent withdrawn. No further activity will be collected.');
}

window.addEventListener('message', (event) => {
  const message = event.data;
  if (
    event.source !== window ||
    event.origin !== window.location.origin ||
    message?.source !== 'zerokey-portal'
  ) {
    return;
  }

  if (message.type === 'telemetry-auth') {
    sendToExtension({
      type: 'portal-auth',
      access_token: message.accessToken,
      expires_at: message.expiresAt,
    }).then(
      (response) => {
        if (response?.ok) {
          setCollectorStatus('Portal identity approved. Behavioral collection is enabled.');
          startCollector();
        } else {
          setCollectorStatus(response?.error ?? 'Portal identity was not approved for telemetry.');
        }
      },
      (error) => {
        console.error('Unable to provide portal authentication to the extension.', error);
        setCollectorStatus('Could not connect portal sign-in to the extension.');
      },
    );
  } else if (message.type === 'telemetry-revoke') {
    stopCollector();
    sendToExtension({ type: 'portal-consent', consent: false }).then(
      (response) => {
        if (!response?.ok) {
          setCollectorStatus(response?.error ?? 'Could not withdraw telemetry consent.');
        }
      },
      (error) => {
        console.error('Unable to withdraw telemetry consent from the extension.', error);
        setCollectorStatus('Could not withdraw telemetry consent. Reload the extension and retry.');
      },
    );
  }
});

globalThis.ZeroKeyRisk?.configure({
  requestStepUp: (sessionId, code) => sendToExtension({ type: 'risk-step-up', session_id: sessionId, code }),
  onBlocked: () => {
    stopCollector();
    setCollectorStatus('NOT COLLECTING: this session was blocked by ZeroKey.');
  },
});

if (ALLOWED_PORTAL_ORIGINS.has(window.location.origin)) {
  connectCollectorStatus();
  sendToExtension({ type: 'telemetry-ready' }).then(
    (response) => {
      if (response?.ok) {
        startCollector();
      } else {
        setCollectorStatus(
          `NOT COLLECTING: ${response?.error ?? 'Sign in from the extension popup to enable collection.'}`,
        );
      }
    },
    (error) => {
      console.error('Unable to check extension sign-in status.', error);
      setCollectorStatus('NOT COLLECTING: could not verify extension sign-in. Reload the portal after signing in.');
    },
  );
}
