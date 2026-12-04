# TCL Portal

**TCL - Telecommunication Company Limited Portal** is the back office of an
internet service provider in Islamabad, Rawalpindi, Lahore and Karachi. Staff
use it to manage subscribers, monthly billing, support tickets, technician
visits, the network and resellers. Every table, card, chart and dropdown is
read from the database through the API. Nothing on screen is hard-coded.

- Portal (this folder): Vite, plain JavaScript, no framework. Runs on
  `http://127.0.0.1:5500` locally and on Vercel in production.
- API: FastAPI in `src/api/`, with the portal routes in `src/portal/`
  (mounted at `/api/portal`).
- Database: the same Postgres (Supabase) as the rest of ZeroKey, in its own
  `portal_*` tables.
- Sign-in: Auth0, the same tenant and API audience the ZeroKey portal already
  uses.

## Modules

| Module | What it does |
|---|---|
| Sign-in | Auth0 sign-in. The staff name is shown in the top bar. Staff are signed out after 15 idle minutes (you can change this in Settings). |
| Dashboard | Live figures: active customers, collections against bills, dues, tickets and SLA, jobs today, devices. Also a revenue chart for 6 months, data use for 14 days, customers by status, popular packages, and the latest payments, tickets and alerts. A network skyline shows each city's devices as live nodes. |
| Customers | List with search (name, CNIC, mobile, account, PPPoE, IP, MAC), filters (status, city, area, package, type, has dues), sorting and pages. A full form for new and edited customers. Profile tabs: overview, billing, sessions and usage, tickets, jobs, notes, activity. Actions: suspend, resume, terminate, change package, reset the PPPoE password, disconnect the session, discount or adjustment, record a payment, new ticket, schedule a job, delete. |
| New connections | Requests from people who want a TCL connection: applicant, address, package and a survey or installation visit. Mark a request as installed to turn the service on and get the PPPoE login details once. |
| Quick "New" menu | The **+ New** button in the top bar opens a new complaint, a new connection request, a package change request, a shifting request, a disconnection request, or a technician visit, from any page. |
| Global search | Type in the top bar (or press `/`) to search customers, invoices, receipts, tickets, jobs, devices and resellers. |
| Packages | Speed plans with price, data limit, speed after the limit (FUP) and how many subscribers each plan has. Create, edit, archive or delete a plan. |
| Billing | Monthly invoices are made automatically. Late fees and auto-suspend for overdue accounts. Payments by cash, JazzCash, Easypaisa, bank transfer or card. Discounts, credits, extra charges, refunds and voiding an invoice. Invoices and receipts can be printed or saved as PDF. |
| Complaints | New complaints for no internet, slow speed, technical issues, repair requests, team visit requests, billing and more. Priority with an SLA timer (urgent 4 h, high 8 h, medium 24 h, low 72 h), technician assignment, a conversation thread with internal notes, and status changes. While registering a complaint you can send a technician team at once: a repair or team visit job is created and linked to the complaint. |
| Technician jobs | Installation, repair, team visit, relocation, disconnection and survey visits. Filters for today, upcoming and past. Status changes, materials used, and the technicians list. |
| Network (NOC) | Routers, OLTs, NAS and switches with status, CPU and uptime. Alerts with acknowledge and resolve. IP pools with usage and overlap checks. |
| Resellers | Partners with commission, balance, recharges and linked customers. |
| Notifications | SMS and email templates with placeholders, and bulk sending to chosen customers, all active customers, overdue or suspended customers, or one area. Includes the message log. |
| Reports | Revenue, payments, outstanding balances, customers, tickets with SLA, technician performance and top data users. Each report can be exported as CSV, or as PDF through the print dialog. |
| Settings | Company details, billing rules, SMS gateway and SMTP, areas, staff roles and access, and the audit log. |

### Roles

Roles: super admin (everything), billing, **customer service** (customers,
complaints, technician visits and messages), network (NOC) and viewer (read
only). Subjects listed in `PORTAL_SUPER_ADMINS` are always super admins. New
staff get the role in `PORTAL_DEFAULT_ROLE` on their first sign-in (customer
service when it is empty); a super admin can change it in Settings > Staff access.
Settings is only shown to super admins, and export buttons only to roles that
may export. On a database with no staff yet, the first person to sign in
becomes the super admin.

## Security

- **Every route** under `/api/portal` needs a valid Auth0 token from an
  allowlisted subject and an active staff record. Changes also need the right
  role. Unknown IDs give 404.
- **Validation** happens twice: in the browser (inline errors) and again on
  the server (Pydantic, unknown fields rejected). Checks include:
  - CNIC `12345-1234567-1`
  - mobile `0300-1234567`
  - email
  - IPv4 and CIDR
  - MAC `AA:BB:CC:DD:EE:FF`
  - PPPoE username
  - money limits (more than 0, at most PKR 10,000,000, 2 decimals)
- **Database access** goes only through SQLAlchemy, so every query is
  parameterized. Sorting and filtering use a fixed list of allowed columns.
- **Output**: every value is HTML-escaped before it is shown. CSV exports
  neutralise cells that start with `=`, `+`, `-` or `@`.
- **Passwords and secrets**:
  - PPPoE passwords are hashed with bcrypt and shown only once.
  - The SMS key, SMTP password and device API keys are encrypted with
    `PORTAL_SECRET_KEY` (Fernet). They are never sent back to the browser.
- **Masking**: CNICs are masked (`35202-*******-3`) in lists, search and
  profiles. The edit form reveals the full CNIC, and that is written to the
  audit log.
- **Rate limit**: each staff member can make 90 changes and 900 reads per
  minute.
- **CSRF**: the portal sends the token in the `Authorization` header and
  uses no cookies, so a forged cross-site request has no credentials. Login
  throttling and lockout are handled by Auth0.
- **Audit**: every change is written to the audit log with the staff name.
- **ZeroKey**: sensitive buttons and fields carry `data-zerokey-sensitive`,
  so the extension can ask for a step-up or block them when the risk is
  high.

## Setup

1. Back end (from the repository root, PowerShell):

   ```powershell
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```

2. Add these to the root `.env`. Keep everything that is already there.

   ```
   DATABASE_URL=...            # already used by ZeroKey
   PORTAL_SECRET_KEY=...       # see below
   PORTAL_SUPER_ADMINS=        # comma-separated Auth0 subjects of super admins
   PORTAL_DEFAULT_ROLE=        # optional: support (customer service), billing, noc or viewer
   ```

   Make the key once with:

   ```powershell
   .\.venv\Scripts\python.exe -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
   ```

   `PORTAL_SECRET_KEY` is optional. Without it the API derives a stable key
   from `DATABASE_URL`, so the deployed API needs no new Vercel setting. If
   you do set it, put the same value in the Vercel API project and never
   commit it. (With the derived key, changing the database password makes
   the stored secrets unreadable; save them again in Settings.)

3. Front end: `frontend/.env` already has `VITE_AUTH0_*` and
   `VITE_API_URL`. Install once with `npm install` inside `frontend/`.

## Migrations

The `portal_*` tables are created automatically the first time the API or the
seed script uses the database. Nothing has to be run by hand. Telemetry and
risk tables are never changed.

## Seed data

```powershell
.\.venv\Scripts\python.exe -m src.portal.seed            # only fills empty portal tables
.\.venv\Scripts\python.exe -m src.portal.seed --reset    # drops portal_* tables and seeds again
```

This adds:
- 120 customers across 17 areas in the four cities
- 7 packages
- 6 months of invoices and payments in PKR
- 36 tickets, 28 jobs and 8 technicians
- 4 resellers and 20 network devices with alerts
- IP pools, SMS and email templates
- 30 days of usage

It also runs the billing cycle once, so late fees and suspensions are
already there.

## Run

```powershell
# API (port 8765)
.\.venv\Scripts\python.exe -m uvicorn src.api.main:app --host 127.0.0.1 --port 8765
# Portal (port 5500)
cd frontend; npm run dev
```

Open http://127.0.0.1:5500. With `VITE_API_URL=http://127.0.0.1:8765`, the
local portal uses the local API. Production uses the deployed API.

## Change password

My profile has a **Change password** card that works with Auth0:

- Email and password accounts (Auth0 database connection): the portal asks
  Auth0 (`POST https://<domain>/dbconnections/change_password`) to email a
  secure link to the account's Auth0 email. The new password is set on
  Auth0's page; the portal never sees it. The request is written to the
  audit log (`password_change`). The button waits 60 seconds between emails.
- Google or another social login: there is no portal password, so the card
  links to that provider's security settings.

The connection name comes from `VITE_AUTH0_DB_CONNECTION` (default
`Username-Password-Authentication`). The portal's URL must be in the Auth0
application's **Allowed Web Origins**.

## Default admin sign-in

No password is stored in the portal. Staff sign in with Auth0:

- The seed creates a staff record **TCL Administrator** (super admin) for
  the first subject in `PORTAL_SUPER_ADMINS`, or `AUTH0_ALLOWED_SUBJECTS` if
  that is empty. Sign in with that Auth0 account to use the portal as the
  super admin; the top bar then shows your Auth0 name.
- Anyone else who signs in gets `PORTAL_DEFAULT_ROLE`. For example, with
  `PORTAL_DEFAULT_ROLE=support` a staff member signs in as **Customer
  service** and can register complaints, send technician teams and help
  customers, but cannot change settings, billing rules or delete records.

## Billing rules

- **Invoices**: each active customer gets one invoice per month on their
  billing day (1-28). The amount is the package price plus tax (Settings).
  If the customer has credit, it is used first.
- **Due date and late fee**: the due date is the issue date plus "Days to
  pay". After that, the late fee (Settings, PKR 200 by default) is added
  once.
- **Auto-suspend**: when auto-suspend is on, an account that is still unpaid
  "Suspend after overdue days" past the due date is suspended. Its live
  session is closed.
- **Auto-reactivate**: when it is on, a suspended account is turned back on
  as soon as the balance reaches zero.
- **When it runs**: the cycle runs once a day, on the first dashboard visit
  of the day. A billing admin can also run it at any time with **Run
  billing**.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest tests/test_portal_api.py -q
```

The tests use a temporary SQLite database and a stub Auth0 identity. They
cover:
- roles and permissions
- validation
- masking and password hashing
- search, filters, sorting and pages
- connection actions
- the billing cycle, payments, discounts and refunds
- reports and CSV
- tickets, jobs, network, resellers and notifications
- encrypted settings and the rate limit
