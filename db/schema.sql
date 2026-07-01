-- =============================================================================
-- Employee Attendance — Supabase / Postgres schema
-- Run this in the Supabase SQL editor (or via the CLI) before starting the app.
-- =============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- employees
-- ---------------------------------------------------------------------------
create table if not exists public.employees (
  id                   uuid primary key default gen_random_uuid(),
  name                 text not null,
  email                text not null unique,
  emp_id               text unique,                -- optional for interns (no payroll id)
  password_hash        text not null,
  payroll_employee_ref text,                       -- Bharat Payroll identifier
  role                 text not null default 'employee'
                         check (role in ('employee', 'admin', 'intern')),
  work_from_home       boolean not null default false,  -- WFH: exempt from office-IP check
  must_change_password boolean not null default true,   -- force own password on first login
  created_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- attendance
-- ---------------------------------------------------------------------------
create table if not exists public.attendance (
  id               uuid primary key default gen_random_uuid(),
  employee_id      uuid not null references public.employees(id) on delete cascade,
  check_in_at      timestamptz not null,
  check_out_at     timestamptz,
  duration_seconds integer,
  date             date not null,
  status           text not null default 'checked_in'
                     check (status in ('checked_in', 'checked_out')),
  created_at       timestamptz not null default now()
);

create index if not exists attendance_employee_date_idx
  on public.attendance (employee_id, date);

-- At most one open (not checked-out) session per employee at a time.
create unique index if not exists attendance_one_open_session_idx
  on public.attendance (employee_id)
  where check_out_at is null;

-- ---------------------------------------------------------------------------
-- config  (single row, id = 1)
-- ---------------------------------------------------------------------------
create table if not exists public.config (
  id                integer primary key default 1 check (id = 1),
  api_key           text,                          -- Bharat Payroll API key (server-side only)
  payroll_base_url  text,
  payroll_endpoints jsonb not null default '{}'::jsonb,
  allowed_ips       text[] not null default '{}',
  auto_office_ip            text,         -- office IP reported by the beacon device
  auto_office_ip_updated_at timestamptz,
  beacon_token              text,         -- secret used by the office beacon
  updated_at        timestamptz not null default now()
);

-- Seed the single config row.
insert into public.config (id, payroll_endpoints, allowed_ips)
values (
  1,
  '{
     "checkIn":  { "method": "POST", "path": "/qxbox/api/attendance/client/check_in/" },
     "checkOut": { "method": "POST", "path": "/qxbox/api/attendance/client/check_out/" }
   }'::jsonb,
  '{}'
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Note on Row Level Security:
-- The backend connects with the Supabase SERVICE ROLE key, which bypasses RLS.
-- All access is mediated by the Express API (auth + admin checks), so RLS
-- policies are not required for this app. The service role key must stay
-- server-side and never be exposed to the browser.
-- ---------------------------------------------------------------------------
