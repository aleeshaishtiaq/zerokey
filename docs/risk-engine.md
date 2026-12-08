# Risk engine (Iteration 3)

How a live session goes from typing and mouse windows to a protection action.
Model results: `docs/model-results.md`.

## Flow

1. The extension sends one feature window every 15 seconds
   (`POST /api/telemetry`), as before.
2. The API saves it and, for users with uploaded models, scores it
   (`src/risk/service.py`):
   - the window is cleaned exactly like the training data
     (`clean_keyboard` / `clean_mouse`);
   - keyboard model when the window has typing, mouse model when it has at
     least 3 strokes, otherwise the window is skipped;
   - decision = median of the last 4 window scores of that modality in the
     session (one minute); higher = less like the user. The median keeps one
     abrupt window (a burst of fast typing, a jerky mouse move) from raising
     the risk on its own; it rises only when most of the last minute looks
     unlike the user.
3. The risk agent (`src/risk/agent.py`) maps the decision with the user's own
   thresholds (from validation data) to a state and an action:

| State | When | Action in the portal |
|---|---|---|
| LOW | decision <= `t_eer` | CONTINUE (green status chip) |
| MEDIUM | above `t_eer`, or one decision above `t_strict` | MONITOR (amber chip) |
| HIGH | 2 decisions in a row above `t_strict` | STEP_UP ("Verify it's you": 6-digit authenticator code); the page is locked under the dialog at the same time (see "Page lock") |
| VERY_HIGH | 3 in a row above `t_very_high` | LOSS_OF_PRIVILEGES: no dialog, the page stays locked (see "Page lock") |
| CRITICAL | 5 wrong codes, another account, or a honeypot was touched | SOFT_BLOCK: "Session ended" notice, the page no longer accepts input, collection stops; **the account is locked** (see "Account lock") |

   A passed step-up sets the session back to LOW and unlocks the page. A model whose validation EER
   is above 0.35 is not used (v9: L03 mouse; with v11 every model is under the cut-off, see `docs/model-results.md`). The Shadow Environment for
   CRITICAL is FYP-2.
4. The response of `POST /api/telemetry` carries `risk` (state, action,
   `confidence_genuine` = how much the last minute looks like the user). The
   extension (`extension/risk.js`) shows it and applies the action.

## Step-up with a one-time code (TOTP)

At HIGH the extension shows "Verify it's you" with a box for the 6-digit code
of the member's authenticator app (Google Authenticator, Microsoft
Authenticator or any TOTP app), plus **Verify** and **Cancel**. The API
(`POST /api/risk/step-up`, `{session_id, code}`) checks the code itself
(`src/risk/totp.py`, RFC 6238: SHA-1, 6 digits, 30-second steps, one step of
clock drift either way), so no paid Auth0 feature is needed. In an enterprise
the same step-up would call the company's MFA (Okta, Entra or Auth0 MFA).

| What happens | Result |
|---|---|
| right code of the session owner | LOW (session history cleared) |
| wrong code | stays HIGH, the box shows only "Wrong code." (no count of tries left) |
| 4th wrong code in a step-up | stays HIGH, the box warns "Last try: another wrong code ends this session." |
| 5 wrong codes in one step-up | CRITICAL |
| 10 wrong codes for one account within an hour (all sessions together) | CRITICAL; every step-up of that account fails until the hour is over (stops an attacker from opening new sessions for new tries) |
| Cancel in the extension | the dialog closes, nothing is sent to the API, the session goes on; the page stays locked and the status chip reads "Click to verify" to open the dialog again (see "Page lock") |
| a different account than the session owner | CRITICAL |
| code already used (same or older 30-second step) | counts as a wrong code |
| member not enrolled / key missing | 409 / 503, the session does not change |

Why five tries and not one: guessing a 6-digit code in 5 tries succeeds about
1.5 times in 100,000 (three codes are valid at a time, one step of drift),
while one try would end a genuine user's session on a single typo; NIST SP
800-63B allows up to 100 failed attempts for one-time codes. The per-account
limit closes the gap of new sessions giving new tries. The numbers are
`MAX_CODE_ATTEMPTS`, `ACCOUNT_FAILURE_LIMIT` and `FAILURE_WINDOW` in
`src/risk/service.py`. Every wrong code is a `risk_events` row (note "wrong
one-time code"), so the dashboard can show attempts.

The code's keystrokes are kept away from the telemetry collector. Each
member's secret is stored encrypted (Fernet, key in `TOTP_ENCRYPTION_KEY`) in
the table `risk_totp` with the last used time step, so a code works only once.

### Setup (once)

1. Make the team key (once, on one laptop):
   `python -m src.risk.enroll_totp --new-key`
   Put the printed `TOTP_ENCRYPTION_KEY=...` line in `.env` and add the same
   variable to the Vercel API project (`zerokey`, Settings -> Environment
   Variables, Production) **before** the step-up code is deployed; if the
   API is already live, re-run the last **CD** workflow in GitHub Actions
   (prebuilt deployments cannot be redeployed from Vercel). Keep the key
   private; if it changes, every member must enrol again.
2. Enrol each member (with `DATABASE_URL` and the key in `.env`):
   `python -m src.risk.enroll_totp --user "google-oauth2|1093..."`
   The member adds the printed key in the app: **+ -> Enter a setup key**,
   account name `ZeroKey`, type **Time based**. `--replace` gives a new key.
3. The old variable `STEP_UP_REQUIRE_MFA` and the Auth0 MFA / Action setup are
   no longer used (the variable can be deleted in Vercel).

## Account lock (after CRITICAL)

"Session ended" alone was only on the screen: a reload, a new tab or "Sign in"
(Auth0 / Google remember the sign-in, so no password is asked) gave a new LOW
session. So a session that becomes CRITICAL now **locks the account** on the
server (table `risk_account_locks`):

- Every API route that needs sign-in (telemetry, `/api/auth/check`, all
  `/api/portal/...` routes, the risk routes) answers **423 Locked** for that
  account. The check is in `require_authorized_claims` (`src/api/auth.py`),
  cached for 10 seconds per server process.
- The portal sign-in page then shows **"Verify it's you"** with a box for the
  authenticator code. The right code (`POST /api/risk/unlock`) unlocks the
  account and starts a new ZeroKey session; a wrong code keeps it locked. The
  account limit of the step-up applies (10 wrong codes in an hour, then no
  code is accepted until the hour is over, HTTP 429). Without the member's
  phone an attacker cannot get back in, even with a silent sign-in.
- Only `GET /api/risk/lock` and `POST /api/risk/unlock` work while locked.
- The dashboard's Live Risk page lists locked accounts (`GET /api/risk/locks`).
- An administrator can unlock an account (lost phone, not enrolled) with
  `python -m src.risk.unlock_account --user "<id>"` (`--list` shows them),
  after checking with the member.

## Page lock (HIGH and VERY_HIGH)

The step-up dialog alone did not protect the page: an attacker can close or
ignore it, and VERY_HIGH comes only later. So the extension
(`extension/risk.js`) locks the page as soon as the risk is HIGH, under the
dialog, and keeps it locked at VERY_HIGH and CRITICAL:

- **Blurred:** the data on every page: tables, KPI cards, summary and stat
  strips, people and profile cards, feeds, timelines, detail grids, the
  customer panel (`#cp-panel`), search result groups and
  `data-zerokey-sensitive` controls. Page headings, sidebar and top bar stay
  readable.
- **Disabled:** every button, dropdown, checkbox and `role="button"` element
  (Export, Run billing, New, Save, Sign out, paging, ...).
- **Still usable, so typing and mouse use can still be measured and the risk
  can fall again:**
  - text fields (`textarea` and text, search, email, tel, number, url and
    password inputs) take typing, but Enter is held, so no form is sent;
  - an open pop-up form (new complaint, new connection, ...) can be closed
    with its Cancel / close (X) button; every other button in it stays
    disabled;
  - sidebar navigation.
- **Held:** clicks on action links (customer profile links, search results,
  `a.button`, links that open a new tab), clicks on blurred data, form
  submits, Enter in a field, and copying blurred data.
- **New content:** the portal renders pages, lists and pop-ups after the risk
  arrives, so a `MutationObserver` (new elements and the `open` attribute of
  pop-ups) locks each new page as soon as it appears.
- **Cancel** in the step-up dialog only closes the dialog: the session goes
  on and the page stays locked. The status chip reads "ZeroKey risk: HIGH |
  ..% like you | Click to verify"; clicking it opens the dialog. The dialog
  also comes back by itself if the risk rises further after Cancel (the "%
  like you" falls below its value at Cancel), and at the next HIGH after LOW
  or MEDIUM.
- **Unlock:** the right code, or the risk falling back to LOW or MEDIUM,
  gives the page back exactly as it was (controls the portal had disabled,
  such as Run billing for some roles, stay disabled; titles come back).

| Risk | Dialog | Page |
|---|---|---|
| LOW / MEDIUM | none | normal |
| HIGH | "Verify it's you" (until Cancel) | locked |
| HIGH after Cancel | none, chip "Click to verify" (comes back if the risk rises) | locked |
| VERY_HIGH | none | locked |
| CRITICAL | "Session ended" | locked, no input at all |

## Portal contract

The page lock needs no markup in most of the portal: it works on ordinary
buttons, form fields and the data blocks listed above. Two things still
matter:

- `data-zerokey-sensitive` on controls that must never work while locked,
  wherever they are (submit, delete, export, transfer, ...):

  ```html
  <button type="submit" data-zerokey-sensitive>Transfer</button>
  ```

- a pop-up's close button keeps `data-dialog-close`, the class
  `dialog-close`, `aria-label="Close"` or the text Cancel / Close, so it can
  still be closed while the page is locked.

The portal layout can change freely as long as these stay and the portal
address stays the same.

## API endpoints

| Endpoint | Use |
|---|---|
| `POST /api/telemetry` | as before; adds `risk` for users with models |
| `POST /api/risk/step-up` | `{session_id, code}` (6 digits), see above; without a code the API still ends the session (CRITICAL), but the extension no longer sends that on Cancel |
| `POST /api/risk/honeypot` | `{session_id}` -> CRITICAL |
| `GET /api/risk/session/{session_id}` | current state of one session |
| `GET /api/risk/sessions?limit=20` | latest sessions (dashboard) |
| `GET /api/risk/events?session_id=&limit=100` | decisions and state changes (dashboard) |
| `GET /api/risk/lock` | is the signed-in account locked (works while locked) |
| `POST /api/risk/unlock` | `{code}` (6 digits): unlock with the authenticator code (works while locked) |
| `GET /api/risk/locks` | locked accounts (dashboard) |

Tables `risk_models`, `risk_sessions`, `risk_events`, `risk_totp`, `risk_account_locks` are created on first use;
nothing existing is changed or deleted. Risk scoring never blocks a telemetry
upload.

## Putting it live (order matters)

1. Merge the API changes into `develop` (CD deploys the API to Vercel).
2. Upload the models (from the repo root, with `DATABASE_URL` in `.env`):
   `python -m src.risk.upload_models --models data/processed/models/api/v9`
   (made by `python -m src.risk.forest_export --models data/processed/models/final/v9/live --output data/processed/models/api/v9`).
3. Do the step-up setup above (team key in `.env` and Vercel, enrol members).
4. Reload the extension (1.8.0) and refresh the portal.

## Checks

- `python -m src.risk.replay --models data/processed/models/api/v9` replays the
  1 Dec test sessions offline: L01's own sessions never reach HIGH; other
  members on L01's account reach HIGH after 6-13 windows (1.5-3 minutes) in
  9 of 10 sessions.
- Tests: `tests/test_risk_agent.py`, `test_risk_agent_spikes.py` (one abrupt
  window does not raise the risk), `test_risk_export.py`, `test_risk_api.py`,
  `test_extension_risk.py` (page lock, text fields and pop-up close, new
  pages, Cancel, unlock), `test_totp.py` (RFC 6238 test vectors, one-time use, lockout,
  enrolment script).
