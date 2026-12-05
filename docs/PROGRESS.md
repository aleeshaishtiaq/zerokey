# ZeroKey progress log

Newest entry first. Every chat adds an entry here at the end of its task
(see `AGENTS.md`). Keep entries short: who, what, what is still open.

## Open items
- [x] Final model training on data v9 (3 members, new-day test) - done
  2 Dec (Areeba), results in `docs/model-results.md`.
- [x] BERT comparison (supervisor): BERT-mini on Colab CPU, live data, done
  2 Dec; behind Random Forest (keyboard test EER 0.241 vs 0.133). See
  `docs/model-results.md` section 9.
- [ ] Before the demo: L03 (Azka) needs more mouse data for a usable mouse
  model (only 48 windows with 3+ strokes).
- [ ] **Iteration 3 go-live (next person, in this order).** Code is ready in
  branch `feature/final-models-and-risk-engine`; details in
  `docs/risk-engine.md`.
  1. Run the checks: `..\.venv\Scripts\python.exe -m pytest tests -q` and
     the flake8 command from `AGENTS.md` (3 Dec: 105 passed, 3 skipped).
  2. Push the branch, open the PR into `develop`, wait for CI, **Squash and
     merge** (CD deploys the API to Vercel).
  3. Upload the models (needs `DATABASE_URL` in `.env`):
     `..\.venv\Scripts\python.exe -m src.risk.upload_models --models data\processed\models\api\v9`
     (6 lines "uploaded ... model for ..."). Only adds rows to the new table
     `risk_models`; nothing else changes.
  4. (Done 3 Dec, now replaced by the TOTP step-up below.) Step-up: do
     **not** do the Auth0 MFA setup. Until the TOTP step-up was merged,
     `STEP_UP_REQUIRE_MFA=false` was set in the
     Vercel project's Environment Variables and redeploy, otherwise every
     step-up fails and even the real user gets "Session ended".
  5. Reload the extension (now 1.8.0) and refresh the portal. After about
     a minute of typing the risk chip appears in the bottom-right corner.
  6. (Done 3 Dec, Azka for Aleesha, branch `fix/portal-sensitive-controls`.)
     `data-zerokey-sensitive` is on the portal's sensitive controls: Export
     customer data, Export CSV, Delete customer, Save changes (customer),
     Save status (ticket), Create ticket, Save profile. Not on sign-out,
     telemetry consent, navigation, view or refresh buttons. Check after the
     merge that Vercel `zerokey-2fvk` deployed the new portal.
- [ ] **Step-up with ZeroKey's own TOTP code (decided 3 Dec, replaces Auth0
  MFA).** Code done 3 Dec (Azka, branch `feature/totp-step-up`, see Log).
  **Go-live order (a and b before the merge, otherwise the code check answers
  503 and HIGH sessions cannot be verified):** (a) one member makes the team
  key `python -m src.risk.enroll_totp --new-key`, shares it privately, every
  member puts it in `.env`, and it goes into the Vercel `zerokey` project as
  `TOTP_ENCRYPTION_KEY`; (b) every member runs
  `python -m src.risk.enroll_totp --user "<own Auth0 ID>"` (works before the
  merge: it only needs `DATABASE_URL` and the key) and adds the key in Google
  Authenticator ("Enter a setup key"); (c) merge the PR (CD deploys the API
  with the key); (d) reload extension 1.8.0. Details: `docs/risk-engine.md` >
  "Step-up with a one-time code".
  Why TOTP: the Auth0 trial ends around 4-5 Dec; the tenant then falls back
  to the Free plan (Google sign-in keeps working, the Auth0 domain, client ID,
  audience and user IDs stay the same, so the models stay valid), but MFA /
  one-time password is a paid feature and may stop working before the demo.
  A fresh Google sign-in alone is weak (one click on the user's laptop).
  TOTP (RFC 6238, the 6-digit authenticator-app code used by GitHub, AWS,
  Google) checked by our API needs no Auth0 plan. In the report: "the demo
  checks a standard TOTP in the ZeroKey backend; in an enterprise the same
  step-up calls the company's MFA (Okta, Entra or Auth0 MFA)".
  To build (about 2-3 hours):
  1. API: table `risk_totp` (user_id, secret encrypted with a key from the env
     var `TOTP_ENCRYPTION_KEY`, last used time step); TOTP check with the
     standard library only (hmac, hashlib, base64; 30 s steps, +-1 step);
     a code works only once; 5 wrong codes in a session -> CRITICAL.
  2. API: `POST /api/risk/step-up` takes `{session_id, code}` (session owner
     only); right code -> LOW, wrong 5 times or cancel -> CRITICAL. Drop the
     Auth0 MFA claim check (`STEP_UP_REQUIRE_MFA`, `https://zerokey/mfa`).
  3. Enrolment script `python -m src.risk.enroll_totp --user <id>`: creates the
     secret, stores it, prints the `otpauth://` link / setup key for Google
     Authenticator ("Enter a setup key"). Each member enrols once.
  4. Extension `risk.js`: the HIGH dialog asks for the 6-digit code (input +
     Verify / Cancel) instead of opening the Auth0 sign-in; `background.js`
     sends the code; remove the Auth0 step-up sign-in.
  5. Tests for the TOTP check (RFC 6238 test vectors), one-time use, lockout,
     the endpoint and the dialog; update `docs/risk-engine.md`.
- [x] Dashboard: "Live Risk" page (`dashboard/src/pages/LiveRiskPage.tsx`,
  route `/risk`) shows `GET /api/risk/sessions` and `GET /api/risk/events`
  (state, action, confidence, notes per session) - done 4 Dec (Azka).
- [x] **Account lock after CRITICAL** (5 Dec, Azka): "Session ended" could be
  bypassed by a reload, a new tab or "Sign in" (Auth0 / Google sign in
  silently). Now CRITICAL locks the account on the server; every signed-in
  route answers 423 until the member enters the authenticator code on the
  portal sign-in page (admin fallback: `python -m src.risk.unlock_account`).
  See `docs/risk-engine.md` > "Account lock". No new setting: the table is
  created on first use.
- [ ] Rehearsal (one day before the demo, on the demo laptop, L01 account):
  L01 types 2-3 min -> chip stays LOW; another member types on L01's account
  -> HIGH within about 2 min (offline replay: 6-13 windows) -> step-up fails
  for them -> "Session ended" -> reload / "Sign in" shows "Verify it's you"
  and only L01's authenticator code unlocks it. Also check VERY_HIGH disables and blurs the
  `data-zerokey-sensitive` controls. If L01 is wrongly flagged on that
  laptop, give 20-30 min of L01 typing there and retrain (`finalize` +
  `forest_export` + `upload_models`).
- [ ] Report: update section 5.5 (Loss of Privileges now disables **and
  blurs** sensitive controls), the model choice (Random Forest everywhere)
  and the results from `docs/model-results.md`.
- [ ] Later: profile clustering + gatekeeper / step-up flow from
  `docs/input-profiles-design.md` (max 7 profiles, removal only after 1 year
  unused, 8th profile -> admin review).
- [ ] Wheel signal: with page zoom other than 100%, a notched mouse wheel can
  look "smooth" (`wheel_smooth_ratio`); check and, if so, count notches by
  `wheelDeltaY % 120` only (extension and pipeline together).

## Data collection status
Targets per member: 250 keyboard windows, 150 mouse windows, 4+ sessions on 2+
days (1 window = 15 s of activity). **All targets met** (Supabase export of
2026-11-26, 832 rows, 23-26 Nov).

| Live ID | Member | Keyboard | Mouse | Sessions | Days (PKT) | Devices |
|---|---|---|---|---|---|---|
| `L01` = google-oauth2\|1093... | Areeba | 289 | 158 | 4 | 23, 24, 26 Nov | own laptop + Aleesha's laptop |
| `L02` = google-oauth2\|1099... | Aleesha | 253 | 245 | 9-11 | 24, 25, 26 Nov | own laptop |

Areeba's typing session on Aleesha's laptop (26 Nov, ~11:45-12:55 PKT, 160
rows on Aleesha's device ID) was saved under Areeba's account, so it is valid
training data.

## Log

### 2026-12-05 — Aleesha (portal: role hidden, branch `ui/hide-role-label`)
- My profile and the top bar no longer show the staff role ("Super admin");
  the top bar shows "TCL" under the name. Roles still work and can still be
  changed by a super admin in Settings → Staff.

### 2026-12-05 — Azka
- Found with the new portal: after "Session ended", a reload, a new tab or
  "Sign in" opened the portal again without a password (the block was only on
  the screen, and Auth0 / Google remember the sign-in).
- Fix: a session that becomes CRITICAL locks the account (table
  `risk_account_locks`). `require_authorized_claims` refuses a locked account
  with 423 on every signed-in route (telemetry, auth check, portal, risk);
  cached 10 s per process; a database error does not lock anyone out.
  `GET /api/risk/lock` and `POST /api/risk/unlock` (`{code}`) work while
  locked; unlocking uses the step-up check (each code once, 10 wrong codes per
  account per hour, then 429). Unlock and wrong codes are `risk_events` rows.
  `GET /api/risk/locks` for the dashboard; `python -m src.risk.unlock_account
  --list | --user <id>` for admins.
- Portal (`frontend/auth.js`, `script.js`, `index.html`, `portal/api.js`): a
  423 on sign-in shows "Verify it's you" with the code box (and Sign out); the
  right code clears the ZeroKey session key and reloads, so a new session
  starts; a 423 from any portal call reloads to that screen.
- Dashboard Live Risk page: a red box lists locked accounts.
- Tests: service (lock on CRITICAL, unlock, account limit, not enrolled), API
  (423 on the shared dependency, unlock, 409 / 429, admin script); 183 passed.

### 2026-12-04 — Aleesha (portal seed on the live database, branch `fix/portal-seed-existing`)
- `python -m src.portal.seed` failed on the live database with
  "duplicate key ... portal_settings (billing_last_run)": the live portal had
  already written settings and its first staff member. The seed now keeps
  existing settings and only adds the sample "TCL Administrator" when there
  is no staff yet, so the first person who signed in stays super admin.
  Test `test_seed_keeps_what_the_live_portal_already_wrote`.
- Seeding Supabase (Sydney) row by row took many minutes. On Postgres the
  seed now builds the sample data in a local in-memory database and copies
  each table in a few large batches (one transaction), then moves the id
  sequences past the copied rows. Test
  `test_seed_copies_in_batches_and_keeps_existing_rows`.

### 2026-12-04 — Aleesha (faster live portal, branch `perf/api-near-database`)
- The live portal was slow because every database query travelled between
  the API's Vercel region (default, US) and Supabase in Sydney
  (`ap-southeast-2`); the dashboard alone runs about 20 queries.
  `vercel.json` now runs the API in `syd1`, next to the database (a repo
  file, no Vercel dashboard setting). Telemetry and the extension keep the
  same API address.
- Staff "last seen" is written at most every 5 minutes instead of on every
  request (one write less per request).
- Portal front end keeps reads for 60 seconds and, right after sign-in,
  loads the main pages in the background (dashboard, customers, complaints,
  jobs, invoices, packages). Opening them then needs no server request
  (checked: 0 new requests). Identical requests at the same moment are
  sent once, and every save clears the cache, so saved changes always show.
- `opentelemetry-api<1.46` pinned: 1.46.0 (released 4 Dec) breaks every
  FastAPI 0.165 request (CI failed on it; the next API deploy would too).

### 2026-12-04 — Aleesha (portal server errors, branch `fix/portal-server-errors`)
- Live portal showed "Cannot reach the TCL server" after sign-in although
  the API and CORS answer (checked from the portal origin: health 200,
  `/api/portal/me` 401 without a token). A server error inside a portal
  route was answered outside the CORS middleware, so the browser blocked it.
  Portal routes now answer such errors as JSON 500 with CORS headers and log
  the traceback (`src/portal/router.py`).
- `ensure_tables` lists the tables in one query and only runs `create_all`
  when some are missing (slow per-table checks on a cold serverless
  function), and tolerates two requests creating them at once.
- Test `test_server_error_keeps_cors_headers`; full suite 174 passed.

### 2026-12-04 — Aleesha (portal change password, branch `feature/tcl-portal`)
- My profile has a **Change password** card (also in the profile menu).
  Email and password accounts: Auth0 emails a secure link to set a new
  password (`/dbconnections/change_password`, connection from the new
  optional `VITE_AUTH0_DB_CONNECTION`); the portal never sees the password.
  Google and other social logins: the card links to that provider's
  security settings. Each request is in the audit log (`password_change`).
- `GET /api/portal/me` now says how the member signs in (`sign_in`); new
  `POST /api/portal/me/password-change` (audit only). Test added; portal
  tests 22 passed.
- Deploy without new Vercel settings: `PORTAL_SECRET_KEY` now falls back to
  a key derived from `DATABASE_URL`, and `PORTAL_DEFAULT_ROLE` defaults to
  customer service. The portal goes to the same Vercel link
  (zerokey-2fvk) when this branch is merged into `develop`; extension,
  telemetry, risk engine and dashboard are unchanged. Full suite 173 passed.

### 2026-12-04 — Aleesha
- **TCL Portal** (`frontend/`) is now a complete, fully dynamic back office
  named "TCL - Telecommunication Company Limited Portal". All 13 modules
  (sign-in, dashboard, customers, global search, packages, billing,
  tickets, technician jobs, network/NOC, resellers, notifications, reports,
  settings) read and write the database through the new API routes under
  `/api/portal` (`src/portal/`). Auth0 sign-in stays. Light theme, emerald
  brand, animated network skyline on the dashboard, works on mobile, keyboard
  support (`/` focuses search, Esc closes dialogs, Enter submits).
- New tables `portal_*` are created on first use; sample data with
  `python -m src.portal.seed` (`--reset` to start again). Details, roles,
  billing rules and the default admin: `frontend/README.md`.
- New env vars (appended to `.env.example`, nothing existing changed):
  `PORTAL_SECRET_KEY` (Fernet key for stored secrets; also needed in the
  Vercel API project) and optional `PORTAL_SUPER_ADMINS`. New dependency:
  `bcrypt` (PPPoE password hashing).
- CORS now also allows PUT, PATCH and DELETE (portal edits).
- All 7 existing `data-zerokey-sensitive` controls kept with the same
  id/class/form; the new sensitive actions (terminate, suspend, delete,
  reset PPPoE password, disconnect, change package, save payment,
  discount/adjustment, refund, bulk send, save settings, API key and
  password fields) carry the attribute too. `#telemetry-status` is still in
  the new-ticket form. Extension and TOTP code not touched.
- Complaints: the tickets page is now "Complaints" with types for technical
  issues, repair requests and team visits; a complaint can send a
  technician team at once (a linked repair / team visit job). New role label
  **Customer service** (`support`) and `PORTAL_DEFAULT_ROLE` for new staff.
  "What you can change" removed from My profile.
- The two study task pages (Task 0 transcription, Task 1 survey) and
  `frontend/tasks.js` were removed from the portal on request. If a second
  live data round needs them, restore them from git history (commit
  `353a87a`).
- **+ New** menu in the top bar (complaint, new connection request, package
  change, shifting, disconnection, technician visit) and a **New connections**
  page (`/api/portal/connection-requests`). Activating a pending connection
  makes the PPPoE login and shows it once.
- Tests: `tests/test_portal_api.py` (21 tests, SQLite).
- Open: put `PORTAL_SECRET_KEY` in `.env` and in Vercel, run the seed once
  against Supabase, then sign in with the seeded admin account.
### 2026-12-05 — Aleesha (dashboard behaviour monitor, branch `feature/dashboard-pro`)
- Overview: new **Live behaviour monitor** (two linked step charts like a
  device monitor): confidence that it is the real user (0–100 %) and typing
  or mouse speed per live user over 24 h, 48 h or 7 days, hourly medians,
  shared hover. Replaces the two "per day" speed charts.
- Gentle motion: panels rise in on page load, KPI numbers count up, chart
  lines draw in, cards lift on hover; all off with "reduce motion".

### 2026-12-04 (night) — Aleesha (unfreeze only, IDs, one combined list, branch `feature/dashboard-pro`)
- The dashboard can only **unfreeze**: block, freeze, step-up, restrict and
  end were removed (UI and API). Freezing stays with the risk engine. New
  `POST /api/risk/sessions/{id}/restore` (409 if not frozen); the
  `risk_admin_controls` table and the block endpoints were dropped before
  merge. Test `test_dashboard_can_only_unfreeze`.
- Users are shown by **user ID and device ID** (live: Auth0 ID and hashed
  device ID; UB: dataset user ID and keyboard device ID), no names.
- Live and UB dataset are **one list** in Users, Devices, Sessions and
  Logs (source badge and an optional filter). Employees merged into Users;
  "Account Management" is now **Frozen Sessions**.

### 2026-12-04 (evening) — Aleesha (behaviour dashboard, branch `feature/dashboard-pro`)
- No model scores in the dashboard any more: the Model Results page, the
  accuracy/EER cards, grades and ranks were removed (with
  `modelResults.json`, `results.ts` and `export_dashboard_results.py`).
- Overview rebuilt around behaviour: team cards with today's typing and
  mouse speed against each member's usual value, "needs attention" list
  (risky sessions, unusual behaviour today), typing and mouse speed per day,
  activity by hour, team vs typical UB subject, live activity chart.
- Live user page: usual vs today behaviour profile (12 features, with team
  and UB reference), behaviour by day, active hours. UB subject page: where
  the subject stands among all 148 for each feature, plus its sessions and
  recordings. Shared helpers in `dashboard/src/lib/behaviour.ts`.

### 2026-12-04 (later) — Aleesha (live admin actions, branch `feature/dashboard-pro`)
- Employees, Devices, Sessions, session detail, Alerts, Security Reports and
  Account Management now use live data (team members, hashed devices,
  telemetry sessions, High+ risk decisions). The old mock data
  (`AppContext`, `mockData.ts`, report profiles) was removed.
- Real administrator actions: step-up, remove privileges, end session,
  restore (per session) and block/unblock a device or an account. New API
  endpoints and table `risk_admin_controls` (see `docs/risk-engine.md`). The
  browser gets the new state with its next telemetry response; extension
  files are unchanged.
- UB subject page (`/users/ub/042`) now also shows minutes recorded, the
  change between session 1 and 3, activity and typing speed per session and
  a behaviour profile table, from `dashboard/src/data/ubProfiles.json`
  (made by the new `python -m src.training.export_ub_profiles`).
- "Telemetry" is now **Logs** (`/logs`; `/telemetry` redirects): telemetry
  windows, risk decisions, session actions and blocks in one list, with
  type and user filters, search and the raw features per window.
- UB dataset people next to the live team: Employees, Devices, Sessions and
  Logs have a "ZeroKey team (live) / UB dataset" switch (`?source=ub`): 148
  members, their hashed keyboard device IDs, 888 recordings (3 sessions x 2
  tasks) and per-recording logs. The UB subject page lists the recordings
  with a minute-by-minute typing and mouse chart. UB data is recorded, so
  it has no block or session buttons.
- Tests: 2 new risk API tests; full suite 152 passed.
- Needs the API deployed (PR to `develop`) before the buttons work against
  the live API; until then the dashboard shows a notice and the data is
  still live.

### 2026-12-04 — Aleesha (dashboard redesign, branch `feature/dashboard-pro`)
- Admin dashboard shows the real users: the ZeroKey team (Areeba L01,
  Aleesha L02, Azka L03) from live telemetry and the 148 UB subjects, with
  each user's model results. New pages: **Users** (`/users`, team and UB
  tabs), **user detail** (`/users/live/L02`, `/users/ub/042`: sessions,
  activity per day, behaviour chart, risk decisions, personal model cards)
  and **Model Results** (`/models`). The overview page was rebuilt; recent
  activity, the risk chart and activity detection are kept. All other pages
  are unchanged.
- Data: live activity from the existing `GET /api/telemetry/export`,
  `/api/risk/sessions`, `/api/risk/events`, `/api/telemetry/status` (no API
  change). Model results in `dashboard/src/data/modelResults.json`, made by
  the new `python -m src.training.export_dashboard_results` from the UB
  `per_user.csv` files (UB grid rerun for v9 reproduced the published
  numbers exactly: keyboard test EER 0.141, mouse 0.328). Live per-user
  numbers come from `docs/model-results.md` section 6.
- Live users are named by sorted user ID (L01, L02, L03) unless
  `VITE_LIVE_USERS` is set in `dashboard/.env.local`.
- Open: try it locally; if it is not wanted, switch back to `develop` and
  delete the branch (nothing else depends on it).

### 2026-12-04 — Azka
- Admin dashboard: new **Live Risk** page (sidebar link under Telemetry,
  route `/risk`, `dashboard/src/pages/LiveRiskPage.tsx`). Count of sessions per
  risk state, an alert box for HIGH / VERY HIGH / CRITICAL sessions, a table of
  sessions (user, session, state, last action, "like the user" %, last note,
  updated), and a timeline per session (click a row). Refreshes every 15 s.
  Read only: uses `GET /api/risk/sessions?limit=50`, `GET /api/risk/events`
  (`limit=500`, and `session_id` + `limit=200` for the timeline). Users are
  shown shortened (`google …123456`); the full ID is in the tooltip.
- Type check of the changed files is clean; `npm run build` in `dashboard/`
  is the local check (CI builds it too).

### 2026-12-03 (late) — Azka
- Portal (`frontend/index.html`, `frontend/script.js`): `data-zerokey-sensitive`
  on the 7 controls that export or change data (list in Open items, go-live
  step 6). Dialog buttons are created later by `script.js`; `extension/risk.js`
  still blocks their clicks at VERY_HIGH (capture listener), only the blur
  applies to controls on the page at that moment.
- `docs/azka-report.md`: plain-language status in Roman Urdu for the team.

### 2026-12-03 — Azka
- Go-live steps 3-5 done: `STEP_UP_REQUIRE_MFA=false` in Vercel (`zerokey`
  project) and the last CD run re-run (prebuilt deployments cannot be
  redeployed from Vercel); 6 models uploaded; extension 1.7.0 shows the risk
  chip (normal typing LOW, changed typing MEDIUM).
- TOTP step-up (replaces Auth0 MFA), branch `feature/totp-step-up`:
  - `src/risk/totp.py`: RFC 6238 check with the standard library (SHA-1,
    6 digits, 30 s steps, +-1 step); secret encrypted with Fernet, key in
    `TOTP_ENCRYPTION_KEY`.
  - Table `risk_totp` (`src/data/risk_store.py`): encrypted secret and last
    used step; one UPDATE marks a step used, so a code works only once.
  - `POST /api/risk/step-up` now takes `{session_id, code}` with the user's
    own token: right code -> LOW; wrong code -> stays HIGH with only
    "Wrong code" (no count; `last_try` warns before the 5th); 5 wrong codes in
    the session, 10 for the account within an hour (all sessions; then the
    account's step-ups fail until the hour ends), cancel (no code) or another
    account -> CRITICAL; not enrolled -> 409; key missing or changed -> 503.
    The Auth0 MFA claim check and `STEP_UP_REQUIRE_MFA` are gone. Why 5 tries
    and not 1: `docs/risk-engine.md`.
  - `python -m src.risk.enroll_totp --new-key | --user <id> [--replace]`.
  - Extension 1.8.0: the HIGH box asks for the 6-digit code (Verify /
    Cancel, Enter works); the code's keystrokes do not reach the collector;
    no Auth0 step-up sign-in any more.
  - Tests: `tests/test_totp.py` (RFC 6238 vectors, drift, one-time use,
    encryption, store, enrolment script) and updated service, API and
    extension tests; 150 passed.
  - `docs/risk-engine.md` and `.env.example` updated.
- Next: team key + enrolment of every member (Open items), dashboard, rehearsal.

### 2026-12-03 - Areeba
- Live keyboard final model switched to Random Forest (tied with MLP on
  calibration; one method everywhere). Test EER 0.133.
- Risk agent, first part (`src/risk/`): `forest_export.py` writes each Random
  Forest as plain JSON and `forest_scorer.py` scores it without scikit-learn
  (same numbers as scikit-learn, about 0.2 ms per window), so the API stays
  small enough for Vercel. `agent.py` maps 1-minute decisions to LOW /
  MEDIUM / HIGH / VERY_HIGH / CRITICAL with the user's own thresholds
  (`t_eer`, `t_strict`, new `t_very_high`) and gives CONTINUE / MONITOR /
  STEP_UP / LOSS_OF_PRIVILEGES / SOFT_BLOCK plus a confidence value. A model
  with calibration EER above 0.35 is not used (today L03 mouse).
- Offline replay of the 1 Dec test sessions (`python -m src.risk.replay`):
  L01's own sessions never reach HIGH; other members typing on L01's account
  reach HIGH after 6-13 windows (1.5-3 minutes) in 9 of 10 sessions. Overall
  2 / 12 genuine sessions got a step-up (both L02), 21 / 24 impostor sessions
  reached HIGH.
- Backend risk API: `POST /api/telemetry` now also returns `risk` (state,
  action, confidence) for users with uploaded models; new
  `POST /api/risk/step-up` (pass only counts with a token issued after the
  step-up was asked), `POST /api/risk/honeypot`, `GET /api/risk/session/{id}`,
  `GET /api/risk/sessions`, `GET /api/risk/events`. Tables `risk_models`,
  `risk_sessions`, `risk_events` are created on first use (nothing deleted).
  Models are uploaded with `python -m src.risk.upload_models --models
  data/processed/models/api/v9`. Risk scoring never blocks a telemetry
  upload. Tests: `tests/test_risk_agent.py`, `test_risk_export.py`,
  `test_risk_api.py`.
- Extension 1.7.0 (`extension/risk.js`): status chip with risk and
  confidence; HIGH -> "Verify it's you" step-up (fresh Auth0 sign-in with the
  one-time code); VERY_HIGH -> every `data-zerokey-sensitive` control disabled
  and blurred silently, no dialog (team decision 3 Dec: blur added back, report
  section 5.5 to be updated); CRITICAL -> "Session ended"
  notice, no more input, collection stopped (report UC-08). Step-up pass needs the
  `https://zerokey/mfa` claim from the Auth0 Action, the same account and a
  new token; cancel / no code / other account = CRITICAL.
- Setup and go-live order: `docs/risk-engine.md` (Auth0 MFA + Action, model
  upload, deploy API before reloading the extension).
- Next: dashboard (risk sessions and events), Auth0 setup, rehearsal.

### 2026-12-02 - Areeba
- Final model training on data v9: export of 2 Dec (5,285 rows), L01, L02
  and L03 (Azka, new). Test = 1 Dec 12:00 onwards (a new day); built with
  `--live-test-from 2026-12-01T12:00`.
- Compared one-class (One-Class SVM, Isolation Forest, Autoencoder) with
  binary models (Random Forest, MLP) in `src/training/classifiers.py`.
  Binary models win clearly: UB keyboard test EER 0.141 vs 0.231, live
  keyboard 0.133 vs 0.257, live mouse 0.227 vs 0.352; UB keeps the gain on
  unseen impostors (0.144).
- `run_grid.py`: binary models, train EER (overfitting check), FRR at FAR 5%,
  unseen-impostor EER, `--split-mode random` (supervisor's 70/15/15 split,
  only for comparison). `fuse_live.py` and `finalize.py` take binary models;
  `finalize.py` also saves `t_far5`.
- Final models: Random Forest everywhere. UB RF all21 / RF mouse27; live RF
  all15 (keyboard, test EER 0.133; tied with MLP on calibration, RF chosen to
  keep one method), RF mouse27 >= 3 strokes (mouse). Fusion did not help, so keyboard first, mouse
  only for minutes without typing.
- BERT notebook for Colab: `notebooks/bert_finetune.ipynb` +
  `src/training/export_for_colab.py` (anonymised data zip).
- `AGENTS.md` "Model training" rewritten for v9.
- BERT-mini (Colab, CPU): live keyboard test EER 0.241, mouse 0.369;
  behind Random Forest.
- Open: L03 mouse data, Iteration 3 (small risk engine).

### 2026-11-29 (night) — Areeba
- Full model training on zip v8 (UB + live), all steps of "Model training"
  in `AGENTS.md`. Results and commands: `docs/model-results.md`.
- New scripts: `src/training/run_grid.py` (fits each user model once, all
  decision lengths, UB or live), `src/training/fuse_live.py` (keyboard +
  mouse z-score fusion on live), `src/training/finalize.py` (saves final
  models with `t_eer` / `t_strict` and a model card). `train_ub.py` got
  `--source {ub,live}` and `best_by_calibration_eer` in its summary.
- Chosen (1-minute decisions): UB keyboard all21 One-Class SVM test EER
  0.231; UB mouse mouse27 One-Class SVM, >= 3 strokes, 0.412; live keyboard
  all15 Isolation Forest 0.320; live mouse mouse27 Isolation Forest, >= 3
  strokes, 0.208; live fused 0.283 with a decision every minute.
- Final models (gitignored): `data/processed/models/final/{ub,live}/`; full
  grids: `data/processed/models/grid/v8/`.
- `AGENTS.md`: threshold wording fixed (higher score = less like the user).
- Open: live test is same-session (optimistic) and live mouse has the mouse
  vs touchpad confound; live round 2 would give an honest test.

### 2026-11-29 (evening) — Areeba
- Live data collection done for this round: 29 Nov three sessions per member
  (on top of 28 Nov). Export of 29 Nov evening: 2558 rows, saved as
  `data/raw/zerokey_captured/telemetry_live_v2_2026-11-29_final.csv`.
- Live windows from extension 1.6.x (28-29 Nov): L01 Areeba keyboard 443 /
  mouse 434, 6 sessions; L02 Aleesha keyboard 421 / mouse 510, 5 sessions.
  Both above the targets (~300 keyboard, ~200 mouse).
- Training data **zip v8** (`--live-from 2026-11-28 --live-require-v2`):
  live keyboard 524 / 173 / 167, live mouse 572 / 188 / 184 (train /
  calibration / test); UB unchanged. No nulls, no IP, no window in two splits.
- The team treats v8 as the final data. `AGENTS.md` > "Model training
  (Azka)" now holds the complete training plan (grids, fusion, choosing on
  calibration, thresholds, saving the final models, results document).
  Model training is Azka's task; Areeba did not train.
- Open items list cleaned up (finished deploy and data items removed).

### 2026-11-29 — Areeba
- First live data from extension 1.6.x (export of 29 Nov, 1664 rows): L01
  28 Nov (3 sessions), L02 28 Nov 23:26 - 29 Nov 02:09 (1 session).
  Live windows: keyboard L01 133 / L02 178, mouse L01 208 / L02 292. Mouse
  target met; keyboard below the ~300 target.
- New pipeline option `--live-require-v2`: drops live windows from an older
  extension instead of removing v2 from the whole file
  (`tests/test_live_require_v2.py`; full suite 101 passed).
- Rebuilt with `--live-from 2026-11-28 --live-require-v2`: live keyboard 21
  features, live mouse 27 (same as UB). UB unchanged. Zip **v7** for Azka.
- Quick check (2 users, interim per-session split, very small test sets):
  mouse improves with v2/v3 (EER ~0.46 -> ~0.42; Isolation Forest, mouse27,
  1 minute ~0.40). Keyboard is weak on this data (~0.44), unlike 23-26 Nov
  (~0.27): the two members' typing is closer this time (median dwell L01
  135 -> 126 ms, L02 102 -> 113 ms) and there are only 25-35 test windows per
  member. More typing data is needed before judging live keyboard.

### 2026-11-28 (night) — Aleesha
- Extension 1.6.2: after a reload or update, a portal tab that was already
  open kept the old script ("Extension context invalidated"), so nothing was
  sent until the tab was closed and opened again. The extension now refreshes
  open portal tabs on install/update/reload, and an old page stops with
  "NOT COLLECTING: ZeroKey was updated or reloaded. Refresh this page to
  continue." instead of failing silently.
- Tests: `tests/test_extension_reload.py` (+ `extension_reload_harness.js`).
- After pulling: reload the extension once; portal tabs refresh by
  themselves; sign in again on the portal if asked.

### 2026-11-28 (morning) — Areeba
- Bug in 1.6.0: on the hosted portal the extension also injects the content
  script through a dynamic registration (`registerHostedPortalScript`), whose
  file list was still `config.js, content.js`. Without `features.js`,
  `content.js` stopped at start-up, so nothing was collected (status stayed
  "Waiting for the ZeroKey extension to load."). About an hour of data on
  28 Nov morning was lost.
- Extension **1.6.1**: the registration now loads `config.js, features.js,
  content.js` and is renewed on every install/update/reload;
  `tests/test_extension_files.py` checks it matches the manifest.
- Windows that cannot be sent (sign-in expired, network or API down) are now
  saved in `chrome.storage.local` (max ~4 hours, 24 h) and sent in order
  after the same user signs in again; windows are never sent under another
  user's sign-in, and sign-out or consent withdrawal clears them. A red "!"
  badge and a "NOT COLLECTING" / "NOT SENT" status show problems.
  `tests/test_extension_queue.py` runs the real `background.js` in node.

### 2026-11-28 (night) — Areeba
- Decision (team): option (a), extension and API get keyboard v2, mouse v2 and
  mouse v3 together, so the extension and the live round change only once.
  A quick check on the 23-26 Nov live data (old v1 features, 2 users, ~50
  test windows each, so noisy): keyboard EER ~0.27 per window, ~0.21 with
  1-minute decisions (One-Class SVM); mouse ~0.46, ~0.42 with 1 minute, about
  the same as UB.
- Extension **1.6.0**: new `extension/features.js` (loaded before
  `content.js`) holds the v2 mouse kinematics and the mouse v3 stroke features
  with the same formulas as `prepare_training_windows.py`; `content.js` adds
  keyboard v2 (backspace count via `event.code` only, medians,
  release-release) and right clicks (`mousedown`, button 2).
- API and database: 28 optional fields / nullable columns (6 keyboard, 22
  mouse), added to the existing table automatically on first use.
  `align_live.py` drops them before the old UB-schema validation.
- Tests: `tests/test_extension_parity.py` runs the real `content.js` in node
  (`tests/extension_harness.js`) and checks that every v1/v2/v3 value equals
  the Python pipeline for the same events (skipped where node is missing);
  `tests/test_api_feature_set_v2.py`; `test_sanity_check.py` and
  `test_telemetry.py` updated for the new live-only fields. Full suite 94
  passed.

### 2026-11-28 — Azka
- Zip v6 unpacked (checksums OK). Training code: mouse set `mouse27`
  (5 v1 + 10 v2 + 12 v3) in `src/training/data.py`, and two options in
  `train_ub`: `--min-strokes N` (mouse; keeps windows with
  `stroke_count >= N` in every split; coverage = share of test windows kept)
  and `--decision-windows K` (one decision = mean score of K consecutive
  windows of the same session; 4 = 1 minute; same rule on calibration and
  test). Thresholds still come from calibration only.
- The four agreed UB mouse tests (test EER / AUC, mean over users):

  | Test | Coverage | One-Class SVM | Isolation Forest | Autoencoder |
  |---|---|---|---|---|
  | mouse15 (v2, reference) | 100% | 0.458 / 0.563 | 0.461 / 0.560 | 0.455 / 0.561 |
  | 1. option 3: mouse27 | 100% | 0.452 / 0.573 | 0.456 / 0.564 | 0.451 / 0.573 |
  | 2. 3 + 1: strokes >= 2 | 80% | 0.443 / 0.586 | 0.449 / 0.577 | 0.441 / 0.583 |
  | 2. 3 + 1: strokes >= 4 | 48% | 0.434 / 0.595 | 0.447 / 0.583 | 0.435 / 0.589 |
  | 3. 3 + 2: 4 windows (1 min) | 100% | 0.431 / 0.598 | 0.446 / 0.579 | 0.434 / 0.584 |
  | 4. 3 + 1 + 2: strokes >= 2, 1 min | 80% | **0.417 / 0.617** | 0.432 / 0.598 | 0.426 / 0.601 |
  | 4. 3 + 1 + 2: strokes >= 4, 1 min | 48% | 0.406 / 0.627 * | 0.439 / 0.590 * | 0.424 / 0.596 * |

  \* only 126 of 145 users get a decision (too few windows left).
  Reference for option 2 alone: mouse15 with 1-minute decisions gives
  0.446 / 0.453 / 0.444.
- Option 3 alone is not a clear gain: per user, mouse27 beats mouse15 for
  71-75 users and loses for 59-64 (sign test p 0.19-0.61). Options 1 and 2
  help more; the best mouse result is 3 + 1 + 2 (One-Class SVM, strokes >= 2,
  1 minute): EER 0.417 at 80% coverage. UB mouse stays weak (AUC about 0.6).
- Keyboard (abs10_v2) with option 2, for comparison: 1 window 0.268-0.269,
  4 windows (1 min) 0.226 (Isolation Forest) / 0.228 (One-Class SVM),
  8 windows (2 min) 0.207 (One-Class SVM) / 0.209 (Isolation Forest).
  Decisions over several windows are the biggest gain so far.
- Suggestion for the one extension + API update: keyboard v2 (clear gain);
  for mouse, v3 adds little on UB, so it is a team call (UB users mostly type;
  live portal data may move the mouse more). Multi-window decisions and
  minimum strokes need no new data.
- Still open: live models and fusion, saving the fitted models, choosing K
  and the minimum strokes on calibration, model tuning on calibration.

### 2026-11-28 — Areeba
- Team decision after Azka's v1 vs v2 result: keyboard v2 helps; for mouse,
  try **option 3** (per-stroke features) before changing the extension, so the
  extension and the live round change only once. Test order on UB: option 3
  alone, 3 + 1 (minimum strokes per window), 3 + 2 (several windows per
  decision), then 3 + 1 + 2.
- Mouse v3 in `prepare_training_windows.py` (UB): a stroke is movement with no
  pause over 300 ms (at least 4 samples, 10 px); a click stroke is followed by
  a left click within 1 s. 12 window features (`V3_MOUSE_FEATURES`): stroke
  count, median duration / length / efficiency (+ mean) / deviation /
  curvature / peak speed / time-to-peak, share of sideways strokes, share of
  click strokes, median pause before the click. No window dropped; windows
  without a stroke (3.3%) have `stroke_count` = 0. Every v1/v2 value is
  identical to v5.
- Quick check (Isolation Forest, test EER, UB mouse): mouse15 0.460 ->
  mouse27 0.454; 1-minute decisions 0.437; plus `stroke_count` >= 2: 0.428 at
  81% coverage. For keyboard, 1-minute decisions: 0.266 -> 0.232 (2 min
  0.214). Mouse improves only a little on UB (UB users mostly type); live
  portal data may move the mouse more.
- Tests: `tests/test_mouse_v3.py`; full suite 83 passed.
- Zip **v6** for Azka (`zerokey_training_data_v6.zip`): UB mouse 27 features;
  keyboard and live unchanged.
- Next: Azka runs the four tests; then one extension + API update (keyboard
  v2 and the mouse sets that help), then one live round.

### 2026-11-27 (late night) — Azka
- Zip v5 unpacked (checksums OK; live files unchanged). Feature set v2 added
  to `src/training/data.py`: keyboard `abs10_v2` (10 absolute + 6 v2) and
  `all21` (all), mouse `mouse15` (5 + 10 v2). `train_ub` now runs every set by
  default. v1 results are identical to before, so v1 vs v2 is a fair test.
- UB, test split, one 15 s window per decision, mean over users:

  | Modality | Model | v1 EER / AUC | v2 EER / AUC |
  |---|---|---|---|
  | Keyboard (abs10 -> abs10_v2) | One-Class SVM | 0.288 / 0.755 | 0.269 / 0.774 |
  | Keyboard (abs10 -> abs10_v2) | Isolation Forest | 0.296 / 0.749 | **0.268 / 0.780** |
  | Keyboard (abs10 -> abs10_v2) | Autoencoder | 0.294 / 0.753 | 0.293 / 0.752 |
  | Mouse (mouse5 -> mouse15) | One-Class SVM | 0.474 / 0.539 | 0.458 / 0.563 |
  | Mouse (mouse5 -> mouse15) | Isolation Forest | 0.471 / 0.541 | 0.461 / 0.560 |
  | Mouse (mouse5 -> mouse15) | Autoencoder | 0.472 / 0.540 | 0.455 / 0.561 |

  `all21` (with the 5 relative features) is slightly worse than `abs10_v2`
  (best 0.271), so the relative features still do not help.
- Per user (EER v1 vs v2): keyboard Isolation Forest better for 124 users,
  worse for 23; One-Class SVM 107 / 39 (both clearly beyond chance, sign test
  p < 1e-7); autoencoder 85 / 61 (no clear change). Mouse: 84-93 users better,
  47-55 worse (small but consistent gain; mouse still close to chance).
- Conclusion: keyboard v2 is worth adding to the extension and API; mouse v2
  gives only a small gain (team decision). New best keyboard model: Isolation
  Forest with `abs10_v2`.
- Still open: combining consecutive windows, live models and fusion, saving
  the fitted models, model tuning on calibration.

### 2026-11-27 (night) — Areeba
- Feature set v2 in `prepare_training_windows.py` (UB), added next to every
  existing feature:
  - Keyboard (6): `backspace_rate` (count only; UB key `Back`, browser
    `Backspace`), `dwell_time_ms_median`, `pp_latency_ms_median`,
    `rp_latency_ms_median`, `rr_latency_ms_mean`, `rr_latency_ms_median`
    (release-release, consecutive releases under 500 ms).
  - Mouse (10): speed std / median / p90, acceleration mean / std / p90, jerk
    mean / median / p90 (from consecutive movement samples inside a burst;
    acceleration and jerk are absolute changes per second), and
    `right_click_count` (UB `| Right | Click`).
  - A v2 value that cannot be computed in a window is 0.0 (counted in the
    report): ~1.8% of UB mouse windows (jerk), 0.06% of UB keyboard windows.
    No window is dropped; every v1 value is identical to v4 (checked).
  - Live: rows without v2 keep the v1 schema; if old and new live rows are
    mixed, v2 is left out of that file. New option `--live-from <date>` keeps
    only live windows from that date on (for a new live round with the v2
    extension).
- UB mouse is sampled every ~15.6 ms; UB keyboard timestamps also move in
  ~15.6 ms steps, so many timing values repeat (property of the raw data).
- Tests: `tests/test_feature_set_v2.py`; full suite 77 passed (including the
  training tests with scikit-learn).
- Training data zip **v5** for Azka (`zerokey_training_data_v5.zip`): same
  windows and splits as v4; UB keyboard 21 features, UB mouse 15; live
  unchanged. Azka adds the v2 feature-set names to `src/training/data.py`.
- Not done yet (waits for Azka's v1 vs v2 result): v2 in the API and the
  extension, new live round.

### 2026-11-27 — Azka
- Model training, step 1 (UB keyboard only), on branch `feature/model-training`:
  - `src/training/`: data loading (`data.py`), One-Class SVM / Isolation Forest /
    MLP autoencoder per user (`models.py`, scikit-learn), FAR / FRR / EER / AUC
    (`metrics.py`), and `python -m src.training.train_ub_keyboard`.
  - Each user's model and scaler are fitted on that user's `train` windows; the
    threshold is set where FAR = FRR on `calibration`; metrics are on `test`.
    Impostors = the other UB users of the same split.
  - Training packages are in `requirements-training.txt` (not in
    `requirements.txt`, so the Vercel API stays small).
  - Output (gitignored): `data/processed/models/ub_keyboard/<run>/`
    (`per_user_metrics.csv`, `summary.json`, `config.json`, `run.log`).
  - Tests: `tests/test_training_models.py` (skipped where scikit-learn is not
    installed, for example in CI).
- First full run (148 users, one 15 s window per decision, mean over users):

  | Model | Features | Test EER | Test AUC | Test FAR | Test FRR |
  |---|---|---|---|---|---|
  | One-Class SVM | 10 | 0.288 | 0.755 | 0.381 | 0.220 |
  | One-Class SVM | 15 | 0.290 | 0.753 | 0.390 | 0.221 |
  | Isolation Forest | 10 | 0.296 | 0.749 | 0.427 | 0.218 |
  | Isolation Forest | 15 | 0.293 | 0.752 | 0.426 | 0.215 |
  | Autoencoder | 10 | 0.294 | 0.753 | 0.417 | 0.210 |
  | Autoencoder | 15 | 0.301 | 0.742 | 0.419 | 0.227 |

  The models are close; One-Class SVM with 10 features is best so far. The 5
  relative features do not help yet. FAR on test is higher than the
  calibration EER because test (session 2) is weeks later.
- Step 2 (UB mouse): training now runs per modality with
  `python -m src.training.train_ub --modality keyboard|mouse`
  (`train_ub_keyboard` still works). 145 users, 5 mouse features:

  | Model | Test EER | Test AUC | Test FAR | Test FRR |
  |---|---|---|---|---|
  | One-Class SVM | 0.474 | 0.539 | 0.468 | 0.475 |
  | Isolation Forest | 0.471 | 0.541 | 0.463 | 0.477 |
  | Autoencoder | 0.472 | 0.540 | 0.463 | 0.482 |

  Mouse is close to chance. This is the features, not the split: a random
  70/30 split inside each user's own train windows also gives AUC about 0.54,
  and for every mouse feature the spread between users is only 0.25-0.38 of
  the spread inside one user. Better mouse results need richer mouse features
  (team decision; the data pipeline was not changed).
- Raw UB check and mouse feature test (outside the repo, same 15 s windows
  and splits as the pipeline; the 5 current features gave the same results):
  - Raw UB mouse has only position, time, Left/Right clicks (no press/release)
    and the active window. The raw files also hold the lab computer name,
    user name and IP: keep them in `data/raw/` only.
  - 33 mouse features (speed, acceleration, jerk, curvature, strokes, pauses,
    clicks): test AUC 0.54 -> 0.58 (One-Class SVM EER 0.474 -> 0.447,
    autoencoder 0.471 -> 0.443). Better, but UB mouse stays weak: the median
    mouse window is active only about 21% of the time (about 600 px of
    movement), because UB users mostly type. Keyboard stays the main signal.
  - Agreed with the team: Areeba redoes the preprocessing with feature set v2
    (see Open items).
- Still open: live keyboard/mouse, score fusion, combining consecutive
  windows, model tuning on calibration, saving the fitted models, retraining
  on feature set v2.

### 2026-11-26 (evening) — Areeba
- Extension 1.5.3 tested after the API deploy: rows arrive with the four
  device signals (the portal tab must be refreshed after reloading the
  extension).
- Added 30 minutes of **touchpad-only** data (L01, 20:40-21:10 PKT, 122 mouse
  windows, all with `wheel_smooth_ratio = 1.0` when scrolling).
- Live split is now done **inside every session** (60/20/20 interim; 75/25
  train/calibration once round 2 exists), so the touchpad session also
  reaches train (74 / 24 / 24 windows). New test in
  `tests/test_training_windows_rules.py`; full suite 59 passed.
- Round 1 live export renamed to
  `telemetry_round1_train_calibration_2026-11-26.csv` (954 rows). Training
  data rebuilt (UB unchanged; live keyboard 337 / 110 / 104, live mouse
  322 / 104 / 99) and sent to Azka as zip v4.
- Pointer devices in the live data (stated by the members):
  - **L02 (Aleesha): all pointer data is touchpad.** She does not use a mouse
    and cannot give mouse data; her pointer model is a touchpad model.
  - L01 (Areeba): the 122 windows of 26 Nov 20:40-21:10 are touchpad (with
    device signals). For her earlier windows (23-26 Nov, before 1.5.3) the
    device is not known.

### 2026-11-26 — Areeba
- Touchpad support, redesigned: no `mouse`/`touchpad` label (browsers cannot
  tell them apart; a calibration test showed no reliable fixed threshold).
  Instead the extension (now **1.5.3**) sends four device signals in
  `mouse_features`: `pointer_event_rate_hz`, `coalesced_events_per_move`,
  `wheel_event_count`, `wheel_smooth_ratio`. Design: `docs/input-profiles-design.md`.
- API: the four fields are optional (old extensions still work). Database: four
  nullable columns, added to the existing table automatically on first use.
- `align_live.py`: drops the device signals before UB-schema validation.
- `prepare_training_windows.py`: writes `live_mouse_device_signals.jsonl`
  (only 1.5.3+ windows; empty for now). Clean UB/live files are unchanged.
- `prepare_training_windows.py` also:
  - adds 5 **relative timing features** to every keyboard window (UB and live):
    `dwell_time_cv`, `pp_latency_cv`, `rp_latency_cv`, `dwell_to_pp_ratio`,
    `rp_to_pp_ratio`. On UB, the keyboard-change ("rotation") group shifted
    2-3x less on these than on absolute timings between sessions. Absolute
    features are kept; training should compare 10 vs 15 keyboard features.
  - leaves UB subjects with < 60 mouse windows out of the mouse files
    (`MIN_UB_MOUSE_WINDOWS_PER_SUBJECT`; drops 021, 049, 127; their keyboard
    windows stay).
- Tests: `tests/test_device_signals.py`, `tests/test_training_device_signals.py`,
  `tests/test_training_windows_rules.py`; `test_sanity_check.py` updated for the
  live-only device signals.
- Training files are now split chronologically into `train` / `calibration` /
  `test` (UB: session 0 + 60% of session 1 / rest of session 1 / session 2;
  live: interim 60/20/20 per user and modality until live round 2 exists, then
  round 1 = 75/25 train/calibration and round 2 = test). The normalization
  scaler is fitted on
  train only. Azka's instructions and the risk-decision contract (SHADOW is
  decided and logged, redirect not implemented yet) are in `AGENTS.md`.
- Rebuilt `data/processed/training/` from the 26 Nov export: UB 62,592 keyboard
  windows (148 users, sessions 0-2) / 16,587 mouse windows (145 users), live
  542 keyboard / 403 mouse windows; no nulls, no IP, no duplicates. Sent to
  Azka as `zerokey_training_data_2026-11-26.zip` (data/ is gitignored).
  Per split: UB keyboard 33,809 / 8,277 / 20,506, UB mouse 8,722 / 2,260 /
  5,605, live keyboard 326 / 109 / 107, live mouse 242 / 81 / 80.
- Full test suite: 57 passed.
- Not done: profile clustering and gatekeeper/step-up (design only).

### 2026-11-26 — Aleesha
- Merged PR #17 into `develop` (deployed; `/api/health` returns
  `{"status":"ok","storage":"database"}`):
  - Database: `DATABASE_URL` normalisation, table/columns created
    automatically, NullPool on Vercel, recent telemetry newest-first.
  - API: `.env` loaded locally, DB errors logged, clear 503 if `DATABASE_URL`
    is missing on Vercel, `/api/telemetry/status`.
  - Dashboard: "Session IP" column, API error details shown.
  - `prepare_training_windows.py`: UB + live 15-second windows, separate
    keyboard/mouse files, no IP, no nulls, normalized copies.
  - Helpers: `scripts/run_tests.bat`, `scripts/start_dashboard.bat`.
- Found: the IP was empty because Chrome still ran extension 1.5.0; reloading
  1.5.2 fixed it.
- Not committed on purpose: Cursor debug logging in `extension/background.js`
  (left in the local stash).
- Added this file and `AGENTS.md`.
