-- Migration: add an "intern" role.
-- Interns are tracked locally only: they don't need a Bharat Payroll employee id,
-- and their check-in/out is never sent to Bharat Payroll.
-- Run this in the Supabase SQL editor on an existing database.

-- Allow 'intern' as a role (the role column previously only allowed employee/admin).
alter table public.employees drop constraint if exists employees_role_check;
alter table public.employees
  add constraint employees_role_check check (role in ('employee', 'admin', 'intern'));

-- Interns may not have a Bharat Payroll employee id, so emp_id becomes optional.
-- (The unique constraint stays; Postgres allows multiple NULLs.)
alter table public.employees
  alter column emp_id drop not null;

-- The intern concept is now driven by role, so the earlier is_intern flag (if it
-- was added by a previous version of this migration) is no longer needed.
alter table public.employees
  drop column if exists is_intern;
