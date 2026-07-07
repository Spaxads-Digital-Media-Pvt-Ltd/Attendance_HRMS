# Employee Attendance App (with Bharat Payroll integration)

A single-page web app for employee attendance tracking. Employees check in /
check out, see a live timer, and view today's history. An admin panel manages
employees, the Bharat Payroll API settings, the office-IP allowlist, and
attendance records across everyone. All Bharat Payroll calls go through the
backend so the API key never reaches the browser.

```
Attendance/
├── backend/      Node + Express API (auth, attendance, admin, IP restriction, payroll proxy)
├── frontend/     React single-page app (Vite)
├── db/
│   └── schema.sql  Supabase / Postgres schema + seed
└── README.md
```

## Tech stack

- **Frontend:** React (Vite SPA), React Router
- **Backend:** Node.js + Express
- **Database:** Supabase (Postgres)
- **Auth:** email + password (bcrypt hashes), JWT session tokens
- **Payroll:** server-side wrapper with a stub/mock mode (real contract TBD)

---

## 1. Prerequisites

- Node.js 18+ (tested on Node 24)
- A Supabase project (free tier is fine)

## 2. Database setup

1. Open your Supabase project → **SQL Editor**.
2. Paste the contents of [`db/schema.sql`](db/schema.sql) and run it.
   This creates the `employees`, `attendance`, and `config` tables and seeds a
   single config row.

Tables:

- `employees` — `id, name, email, emp_id, password_hash, payroll_employee_ref, role, created_at`
- `attendance` — `id, employee_id, check_in_at, check_out_at, duration_seconds, date, status, created_at`
- `config` — single row: `api_key, payroll_base_url, payroll_endpoints (jsonb), allowed_ips (text[])`

> The backend uses the Supabase **service role key**, which bypasses RLS, so all
> access is mediated by the Express API. Keep that key server-side only.

## 3. Backend setup

```bash
cd backend
cp .env.example .env
# edit .env (see below)
npm install
npm run dev          # or: npm start
```

Fill in `backend/.env`:

| Variable | Purpose |
| --- | --- |
| `PORT` | Backend port (default 4000) |
| `CORS_ORIGIN` | Frontend origin(s), comma separated (e.g. `http://localhost:5173`) |
| `JWT_SECRET` | Long random string for signing sessions |
| `SUPABASE_URL` | From Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | The **service role** key (secret) |
| `TRUST_PROXY` | `true` if behind a proxy/load balancer so `X-Forwarded-For` is honored |
| `BOOTSTRAP_ALLOWED_IPS` | Optional comma-separated IPs used only until you set the allowlist in the admin panel |
| `PAYROLL_STUB_MODE` | `true` returns fake payroll success responses (keep until real endpoints exist) |

### Create the first admin

```bash
cd backend
node src/scripts/seedAdmin.js "Admin Name" admin@example.com ADM001 yourpassword
```

You can then log in and manage everything (including other admins) from the panel.

## 4. Frontend setup

```bash
cd frontend
cp .env.example .env       # optional; defaults to http://localhost:4000
npm install
npm run dev                # http://localhost:5173
```

In development, Vite proxies `/api` to the backend (see `vite.config.js`), so the
browser talks to a single origin.

---

## Features & how they map to the code

### Authentication
- `POST /api/auth/login` → returns a JWT + the employee record (no password hash).
- `GET /api/auth/me` → current employee; the SPA shows the name in the header.

### Check in / Check out + live timer
- `POST /api/attendance/check-in` calls Bharat Payroll, then records an open session.
- `POST /api/attendance/check-out` calls Bharat Payroll, stops the session, stores `duration_seconds`.
- **Persisted across refresh:** the check-in timestamp lives in the DB. On load
  the SPA calls `GET /api/attendance/status` and recomputes elapsed time using a
  server-time offset, so a refresh restores a running timer accurately.
- **Button states:** Check In is disabled while checked in; Check Out is disabled
  until checked in.

### Timer color logic
- Red while elapsed `< 9h` (32,400s), green once 9h is reached
  ([`Dashboard.jsx`](frontend/src/pages/Dashboard.jsx)).

### Daily history
- `GET /api/attendance/today` lists today's sessions (check-in, check-out, duration).

### Office IP restriction
- Express middleware [`ipRestriction.js`](backend/src/middleware/ipRestriction.js)
  guards **all** API routes. It reads the real client IP (honoring
  `X-Forwarded-For` when `TRUST_PROXY=true`) and checks it against the allowlist.
- Non-allowed IPs get `403 { "error": "Access restricted to office network" }`.
- The allowlist is stored in `config.allowed_ips` and edited from the admin panel
  (not hardcoded). If the list is empty everywhere, access is open so you can
  finish setup — add your office IP to lock it down.
- `/health` is intentionally exempt so uptime monitors can probe it.

### Admin panel (admin role required)
- **Employees:** add / edit / delete (name, email, emp_id, password, Bharat
  Payroll ref, role).
- **Settings:** Bharat Payroll API key (write-only — never returned to the
  browser), base URL, endpoints JSON, and the office IP allowlist.
- **Attendance records:** all employees with date-range filtering
  (`GET /api/admin/attendance?from=&to=&employee_id=`).

## Bharat Payroll integration

Implemented against the real contract in
[`payrollService.js`](backend/src/services/payrollService.js):

```
Check-In : POST <BASE_URL>/qxbox/api/attendance/client/check_in/
Check-Out: POST <BASE_URL>/qxbox/api/attendance/client/check_out/
Header   : Authorization: Bearer <API_KEY>
Body     : {
             "employee": "<employee number>",
             "is_emp_num": true,
             "checkin_location": "Work From Office",
             "geo_location": "NA",
             "ip_local": "<client ip>",
             "is_from": "myapps"
           }
```

To go live:

1. Admin panel → **Settings**: paste the **API Key** and the **Payroll Base URL**
   (e.g. `https://yourtenant.bharatpayroll...`). The endpoint paths above are the
   defaults; override them in the Endpoints JSON only if they change.
2. Set `PAYROLL_STUB_MODE=false` in `backend/.env` and restart the backend.

The `employee` value sent to Bharat Payroll is the employee's **payroll_employee_ref**
if set, otherwise their **emp_id** (since `is_emp_num: true`). So if an employee's
number in Bharat Payroll matches their `emp_id`, you can leave the payroll ref
blank; only fill it when the two differ. `ip_local` is the employee's real client
IP as seen by the backend.

**Stub mode** (`PAYROLL_STUB_MODE=true`, the default) returns a fake success so the
full check-in/out flow works without hitting the real API.

## Training Video Module

An admin uploads training videos and assigns them (to everyone, a department, or
specific people); employees watch them in a **locked player**; admins track who
completed what.

### Setup

1. **DB:** run [`db/migration_training_videos.sql`](db/migration_training_videos.sql)
   in the Supabase SQL editor (after `schema.sql`). It adds `training_videos`,
   `video_assignments`, `video_progress` and an `employees.department` column.
2. **S3:** create a **private** S3 bucket and fill the AWS block in
   `backend/.env` (`AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`,
   `AWS_SECRET_ACCESS_KEY`). Videos are never public — the backend serves them via
   short-lived presigned URLs. Set the bucket's max object size / your plan to
   allow `TRAINING_MAX_UPLOAD_MB` (default 500). For direct browser→S3 CORS you
   don't need anything: uploads go **through** the backend.
3. `npm install` in `backend/` (adds `@aws-sdk/*` + `multer`) and restart.

### How it works

- **Admin → "Training Videos" tab:** upload (drag & drop, MP4/WebM/MOV, progress
  bar, auto thumbnail + duration captured client-side), see per-video
  assigned/completed counts, archive/delete, and open **Analytics** (summary
  cards, per-employee completion table, department/status/date filters, CSV export).
- **Employee → "Training Videos" menu:** pending vs completed cards; the player is
  **unskippable** (can't seek past the furthest point genuinely watched), capped at
  **1.5×**, auto-pauses on tab switch, resumes where they left off, and blocks the
  same video playing in two tabs. Completion fires at **95%** watched.
- **Enforcement:** the client locks are UX deterrents; the **server is the source
  of truth**. `POST /api/training/progress/update` clamps forward progress to what
  real 1.5×-max playback could achieve since the last heartbeat, so completion
  can't be faked by scripting the API or using devtools. Admins watch unrestricted
  and their views are not tracked.
- **Sessions:** the employee auto-logout is now **inactivity-based** (resets on
  interaction) and is fully suppressed while a video is playing, so long videos
  aren't cut off mid-watch.

### API

```
POST   /api/training/videos/upload          (admin, multipart) upload + assign
GET    /api/training/videos                 (admin) list with counts
PUT    /api/training/videos/:id             (admin) edit / archive
DELETE /api/training/videos/:id             (admin) delete + remove S3 objects
GET    /api/training/analytics/:id          (admin) completion analytics
GET    /api/training/analytics/:id/export   (admin) CSV
GET    /api/training/videos/assigned        (employee) my assigned videos
GET    /api/training/videos/:id/play        (employee) presigned URL + saved progress
POST   /api/training/progress/update        (employee) watch-progress heartbeat
```

## Security notes

- Passwords hashed with bcrypt; password hashes never leave the backend.
- Training videos live in a private S3 bucket; the browser only ever gets
  short-lived presigned URLs, and video completion is validated server-side.
- The Bharat Payroll API key is stored server-side and is never returned to the
  client (the admin panel only shows whether a key is set).
- Supabase service role key and other secrets come from environment variables;
  see `.env.example`. `.env` files are gitignored.
- Input validation and centralized error handling on all routes.

## Deployment: two subdomains (admin vs employees)

The **same frontend build** is served on two subdomains and decides its behaviour
from the hostname (see [`portal.js`](frontend/src/portal.js)):

| Subdomain | Portal | Who can log in |
| --- | --- | --- |
| `admin.spaxads.co.in` | Admin panel only | admin role (employees are redirected here-vs-there) |
| `attendance.spaxads.co.in` | Employee check-in only | employee role |

If someone logs into the wrong subdomain (e.g. an employee on `admin.`), they get
a "Wrong portal" screen with a link to the correct site. On `localhost` (no
subdomain) both work and routing falls back to the user's role — handy for dev.

### Recommended setup (reverse proxy, same-origin)

Run the Node backend once (e.g. on `127.0.0.1:4000`). Build the frontend
(`cd frontend && npm run build` → `frontend/dist`). Serve that `dist` on **both**
subdomains and reverse-proxy `/api` and `/health` to the backend. This keeps the
browser same-origin (no CORS) and lets the backend read the real client IP.

Example Nginx for each subdomain:

```nginx
server {
  server_name admin.spaxads.co.in;        # and a second block for attendance.spaxads.co.in

  root /var/www/attendance/dist;           # the built frontend
  index index.html;

  # SPA fallback
  location / {
    try_files $uri /index.html;
  }

  # Proxy API + health to the Node backend
  location ~ ^/(api|health) {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;  # real client IP
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

Backend `.env` for production:

```
TRUST_PROXY=true                                  # so X-Forwarded-For is honored
CORS_ORIGIN=https://admin.spaxads.co.in,https://attendance.spaxads.co.in
PAYROLL_STUB_MODE=false                           # once API key + base URL are set
```

> Because we reverse-proxy `/api` on the same origin, `CORS_ORIGIN` only matters if
> you instead host the API on a separate domain.

After deploying, add your **office public IP** in the admin panel → Settings to
lock access to the office network. Local/loopback requests are always allowed for
on-server testing.
