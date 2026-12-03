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
   - decision = mean of the last 4 window scores of that modality in the
     session (one minute); higher = less like the user.
3. The risk agent (`src/risk/agent.py`) maps the decision with the user's own
   thresholds (from validation data) to a state and an action:

| State | When | Action in the portal |
|---|---|---|
| LOW | decision <= `t_eer` | CONTINUE (green status chip) |
| MEDIUM | above `t_eer`, or one decision above `t_strict` | MONITOR (amber chip) |
| HIGH | 2 decisions in a row above `t_strict` | STEP_UP ("Verify it's you") |
| VERY_HIGH | 3 in a row above `t_very_high` | LOSS_OF_PRIVILEGES: every `data-zerokey-sensitive` control is disabled and blurred silently, the rest of the page stays readable |
| CRITICAL | step-up failed or cancelled, another account signed in, or a honeypot was touched | SOFT_BLOCK: "Session ended" notice, the page no longer accepts input, collection stops |

   A passed step-up sets the session back to LOW. A model whose validation EER
   is above 0.35 is not used (today: L03 mouse). The Shadow Environment for
   CRITICAL is FYP-2.
4. The response of `POST /api/telemetry` carries `risk` (state, action,
   `confidence_genuine` = how much the last minute looks like the user). The
   extension (`extension/risk.js`) shows it and applies the action.

## Step-up with MFA

> **Change planned (3 Dec):** the Auth0 trial ends before the demo and MFA is a
> paid Auth0 feature, so the step-up will move to ZeroKey's own TOTP code
> (see `docs/PROGRESS.md`, open items). Do not do the Auth0 MFA setup below.
> Until the TOTP step-up exists, set `STEP_UP_REQUIRE_MFA=false` in Vercel.

The step-up opens a fresh Auth0 sign-in (`prompt=login`, `max_age=0`,
`zerokey_step_up=1`). The API (`POST /api/risk/step-up`) only accepts the pass
when the new access token

- belongs to the same account as the session (another account = CRITICAL),
- was issued after the step-up was asked, and
- has the claim `https://zerokey/mfa = true`, which the Auth0 Action below
  only sets when the one-time code was required.

A cancelled sign-in or a sign-in without the code counts as a failed step-up.
`STEP_UP_REQUIRE_MFA=false` (API environment) turns the code check off for
local testing only.

### Auth0 setup (once, in the Auth0 dashboard)

1. **Security -> Multi-factor Auth**: turn on **One-time Password**. Under
   "Require Multi-factor Auth" choose **Never** (the Action below asks for it
   only on a step-up). Save.
2. **Actions -> Library -> Create Action -> Build from scratch**: name
   `ZeroKey step-up`, trigger **Login / Post Login**, code:

   ```js
   exports.onExecutePostLogin = async (event, api) => {
     if (event.request?.query?.zerokey_step_up === '1') {
       api.multifactor.enable('any', { allowRememberBrowser: false });
       api.accessToken.setCustomClaim('https://zerokey/mfa', true);
     }
   };
   ```

   Click **Deploy**.
3. **Actions -> Triggers -> post-login**: drag `ZeroKey step-up` into the
   flow and click **Apply**.
4. Every member does one step-up before the demo: the first time Auth0 shows a
   QR code to scan with an authenticator app (Google Authenticator or
   Microsoft Authenticator). After that it asks for the 6-digit code.

## Portal contract

Every control that should stop working under LOSS_OF_PRIVILEGES (submit,
delete, export, transfer, ...) carries the attribute `data-zerokey-sensitive`:

```html
<button type="submit" data-zerokey-sensitive>Transfer</button>
```

The portal layout can change freely as long as these controls keep the
attribute and the portal address stays the same.

## API endpoints

| Endpoint | Use |
|---|---|
| `POST /api/telemetry` | as before; adds `risk` for users with models |
| `POST /api/risk/step-up` | `{session_id, passed}`, see above |
| `POST /api/risk/honeypot` | `{session_id}` -> CRITICAL |
| `GET /api/risk/session/{session_id}` | current state of one session |
| `GET /api/risk/sessions?limit=20` | latest sessions (dashboard) |
| `GET /api/risk/events?session_id=&limit=100` | decisions and state changes (dashboard) |

Tables `risk_models`, `risk_sessions`, `risk_events` are created on first use;
nothing existing is changed or deleted. Risk scoring never blocks a telemetry
upload.

## Putting it live (order matters)

1. Merge the API changes into `develop` (CD deploys the API to Vercel).
2. Upload the models (from the repo root, with `DATABASE_URL` in `.env`):
   `python -m src.risk.upload_models --models data/processed/models/api/v9`
   (made by `python -m src.risk.forest_export --models data/processed/models/final/v9/live --output data/processed/models/api/v9`).
3. Do the Auth0 setup above.
4. Reload the extension (1.7.0) and refresh the portal.

## Checks

- `python -m src.risk.replay --models data/processed/models/api/v9` replays the
  1 Dec test sessions offline: L01's own sessions never reach HIGH; other
  members on L01's account reach HIGH after 6-13 windows (1.5-3 minutes) in
  9 of 10 sessions.
- Tests: `tests/test_risk_agent.py`, `test_risk_export.py`, `test_risk_api.py`,
  `test_extension_risk.py`.
