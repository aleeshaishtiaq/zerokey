# ZeroKey: Azka ka kaam (report)

Azka ka record, team ke liye: kya ho gaya, kya masla hai, kya karna hai, kis
ne karna hai aur kaise. Asal shared log `docs/PROGRESS.md` hai (English); ye
file wahi kaam aasaan alfaaz mein, Roman Urdu mein batati hai. Is mein koi
secret (key, password, `DATABASE_URL`) kabhi na likhein.

Aakhri update: 3 Dec 2026, raat (TOTP code ke baad)

---

## 1. Ho gaya (done)

### Model training (27-28 Nov)
- [x] `src/training/` banaya: har user ke liye alag model (One-Class SVM,
  Isolation Forest, Autoencoder), FAR / FRR / EER / AUC.
- [x] UB keyboard (148 users) aur UB mouse (145 users) par training.
- [x] Feature set v2 vs v1 test: keyboard v2 se saaf faida (EER 0.288 ->
  0.268), mouse v2 se thora.
- [x] Mouse v3 ke chaar tests (option 3, 3+1, 3+2, 3+1+2): best mouse EER
  0.417 (strokes >= 2, 1 minute ka faisla, 80% windows). Keyboard 1 minute
  0.226, 2 minute 0.207.
- [x] Saare nateeje `docs/PROGRESS.md` mein, PRs #23, #24, #26 waghera merge.

### Final models aur risk engine (3 Dec)
- [x] Team ka PR #35 (final models data v9 + risk engine) `develop` mein,
  Azka ne pull kiya.
- [x] Live data diya (extension 1.6.2 se), 30 Nov.
- [x] Vercel: `zerokey` project mein `STEP_UP_REQUIRE_MFA = false` (Production)
  add kiya, phir GitHub Actions mein CD #27 re-run kiya (prebuilt deployment
  Vercel se redeploy nahi hoti).
- [x] `.env` files (4) aur model files repo mein rakhi (Areeba ki zip
  `zerokey_for_azka.zip` se).
- [x] 6 models Supabase par upload: `python -m src.risk.upload_models
  --models data\processed\models\api\v9` -> 6 lines "uploaded ...".
- [x] Extension 1.7.0 reload, portal par risk box aa raha hai:
  normal typing par LOW; andaaz badalne par MEDIUM (36% like you).

### TOTP step-up ka code (3 Dec, branch `feature/totp-step-up`)
- [x] `src/risk/totp.py`: 6-digit code ka check (RFC 6238), secret encrypted.
- [x] Table `risk_totp`: har member ka encrypted secret; ek code sirf ek dafa.
- [x] `POST /api/risk/step-up` ab `{session_id, code}` leta hai: sahi -> LOW,
  ghalat -> HIGH (sirf "Wrong code", 4th ghalat par "Last try" warning),
  5 ghalat / Cancel / doosra account -> CRITICAL. Auth0 MFA wala check hata
  diya.
- [x] Azka ke sawal par (3 Dec): tries ki ginti ab nahi dikhayi jaati; aur har
  account ke liye 1 ghante mein 10 ghalat codes ki hadd (sab sessions mila
  kar), us ke baad us account ke step-ups ghante bhar fail. Faisla: 1 try nahi,
  5 tries, kyun ke 5 tries mein andaze se code lagne ka chance ~1.5 / 1 lakh,
  jabke 1 try mein asli user typo par bahar ho jata. Wajah
  `docs/risk-engine.md` mein.
- [x] Script `python -m src.risk.enroll_totp` (`--new-key`, `--user`,
  `--replace`).
- [x] Extension 1.8.0: HIGH box mein code ka input, Verify / Cancel.
- [x] Tests: 150 passed (naye `tests/test_totp.py` samait). Docs:
  `docs/risk-engine.md`, `docs/PROGRESS.md`, `.env.example`.
- [x] Commit + push + PR #36, `develop` mein merge (2 commits).

---

## 2. Masle aur notes

| Masla / note | Haalat |
|---|---|
| Portal ke 7 sensitive buttons par `data-zerokey-sensitive` laga diya (Azka ne, Aleesha ki jagah; branch `fix/portal-sensitive-controls`). Merge ke baad portal deploy check karna hai. | PR baaqi |
| PR #36 setup se pehle merge ho gaya; phir key aur enroll kar liye (koi nuqsan nahi hua). Aage: setup ke qadam merge se pehle. | Hal ho gaya |
| `TOTP_ENCRYPTION_KEY` kabhi na badlein; badli to sab ko dobara enroll karna hoga. Pehli key chat mein aa gayi thi, is liye nayi banayi gayi. | Note |
| Areeba ki purani branch par `PROGRESS.md` ke kuch badlaav `git stash` mein hain (aur `..\areeba_progress_backup.patch`). | Areeba baad mein dekhe |
| UB mouse kamzor hai (AUC ~0.6), kyun ke UB users zyada type karte the. Keyboard main signal hai. | Report mein likhna hai |
| Zip `zerokey_for_azka.zip` mein database password aur user IDs hain. | Downloads se delete karni hai |
| Purana folder `Downloads\zerokey123` git repo nahi, sirf purani copy. Asli repo: `Downloads\zerokey-repo`. | Note |
| Remote tools `.env` files nahi likh sakte (security); `.env` hamesha khud rakhni hoti hai. | Note |

---

## 3. Karna hai (to do)

### Azka
- [x] **Qadam 5: TOTP step-up**: code merge (PR #36), team key `.env` +
  Vercel + CD re-run, Azka / Areeba / Aleesha enroll (3 Dec raat).
- [ ] **Qadam 5 ka test**: extension 1.8.0, HIGH tak type, pehle ghalat code
  ("Wrong code."), phir sahi code -> LOW.
- [x] **Qadam 6: Dashboard** (4 Dec): "Live Risk" page ban gaya (branch
  `feature/risk-dashboard`). Sidebar mein Telemetry ke neeche link. Data
  `GET /api/risk/sessions` aur `GET /api/risk/events` se: har session ka
  state, action, confidence aur notes.
- [ ] **Qadam 7: Rehearsal** (demo se ek din pehle, Areeba ke account aur demo
  wale laptop par):
  - Areeba 2-3 minute type kare -> LOW rahe.
  - Koi aur Areeba ke account par type kare -> ~2 minute mein HIGH -> code na
    de -> "Session ended".
  - VERY_HIGH par `data-zerokey-sensitive` buttons band aur blur hon
    (Loss of Privileges ka test).
  - Agar Areeba ko hi ghalat pakre: us laptop par 20-30 minute Areeba ki
    typing le kar dobara train (`finalize` -> `forest_export` ->
    `upload_models`).
- [ ] Zip `zerokey_for_azka.zip` Downloads se delete karna.

### Aleesha
- [x] Portal ke sensitive buttons par `data-zerokey-sensitive` (Azka ne kar
  diya, 3 Dec): Export customer data, Export CSV, Delete customer, Save
  changes, Save status, Create ticket, Save profile. Sign out, consent, view
  aur refresh buttons jaan boojh kar nahi.
- [ ] PR review + Google Authenticator enroll (agar baaqi ho).

### Areeba
- [ ] Report section 5.5 (Loss of Privileges: band + blur), model ka chunav
  (Random Forest) aur results update.

---

## 4. Kaam kaise karna hai (yaad rakhne wali baatein)

- Repo: `C:\Users\azka nadeem\Downloads\zerokey-repo`
- Pull: `git checkout develop` -> `git pull origin develop`
- Naya kaam hamesha nayi branch par: `git checkout -b feature/<naam>`; seedha
  `develop` par push nahi.
- Commit se pehle: `.\.venv\Scripts\python.exe -m pytest tests -q` aur
  `.\.venv\Scripts\python.exe -m flake8 src/ tests/ --max-line-length=100 --extend-ignore=E501`
- `git status` mein kabhi `data\` ya `.env` nazar na aaye.
- PR `develop` mein, CI green ke baad **Squash and merge**.
- API deploy: merge ke baad GitHub Actions mein **CD** workflow chalta hai.
  Vercel env variable badla ho to CD ka aakhri run **Re-run all jobs**.
- API check: `https://zerokey-five.vercel.app/api/health` -> `"status":"ok"`
- Extension: `chrome://extensions` -> ZeroKey -> Reload; portal tab refresh.
- Risk ke darje: LOW -> MEDIUM (sirf nazar) -> HIGH (2 lagataar, step-up) ->
  VERY_HIGH (3 lagataar, Loss of Privileges) -> CRITICAL (step-up fail,
  "Session ended").

---

## 5. Roz ka record

### 3 Dec 2026
- Pull: PR #35 (final models + risk engine), extension 1.7.0.
- Vercel `STEP_UP_REQUIRE_MFA=false`, CD re-run.
- `.env` files aur models rakhe, 6 models upload.
- Portal test: LOW (normal), MEDIUM 36% (andaaz badal kar).
- Pata chala: Loss of Privileges ka logic `extension/risk.js` mein bana hua
  hai; portal mein buttons par nishan abhi nahi (Aleesha).
- Agla: Qadam 5 (TOTP step-up).
- TOTP step-up ka code bana (branch `feature/totp-step-up`), 148 tests pass,
  18 files Azka ke repo mein. Extension 1.8.0.
- Agla: commit/push/PR, phir team key + enroll, phir merge.
- Tries ki ginti hatayi, "Last try" warning, account ki ghante ki hadd (10).
  150 tests pass.
- PR #36 merge; team key `.env` + Vercel + CD re-run; teeno members enroll
  (Areeba ko `psycopg2` ke liye `pip install -r requirements.txt` karna para).
- Purani extension 1.7.0 par HIGH ke baad "Session ended" aaya tha (Auth0
  wala purana step-up); ab 1.8.0.
- Agla: apne account par step-up test, phir dashboard.
- Report `docs/azka-report.md` mein, team ke liye (merge ho gayi).
- Portal ke 7 sensitive buttons par `data-zerokey-sensitive` (PR merge ho
  gaya). Agla: portal deploy check, VERY_HIGH par blur / band ka test.

### 4 Dec 2026
- Dashboard par **Live Risk** page: har risk state ke sessions ki ginti,
  HIGH / VERY HIGH / CRITICAL ka alert box, sessions ki table, aur session
  par click se timeline (LOW -> HIGH -> "wrong one-time code" -> LOW waghera).
  Har 15 second mein refresh. Sirf dikhata hai, kuch badalta nahi.
- Agla: dashboard PR merge, phir rehearsal (Qadam 7).

### 5 Dec 2026
- Aleesha ne portal naye siray se banaya (back office). Us ke saath ek
  kamzori pakri gayi: "Session ended" ke baad reload, naya tab ya "Sign in"
  se bina password portal phir khul jata tha (block sirf screen par tha, aur
  Auth0 / Google login yaad rakhte hain).
- Hal: CRITICAL par **account lock** (server par). Lock ke dauraan har API
  423 deti hai; portal ki sign-in screen "Verify it's you" dikhati hai aur
  sirf member ke Google Authenticator ka code account kholta hai. Ghalat
  codes ki wahi hadd (10 fi ghanta). Admin ke liye
  `python -m src.risk.unlock_account`. Dashboard par locked accounts ka
  laal box. 183 tests pass.
- Agla: PR merge, phir rehearsal mein ye bhi test: Session ended -> reload ->
  code maange -> sahi code se khule.
