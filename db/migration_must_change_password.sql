-- Migration: force employees to set their own password on first login.
-- Run this in the Supabase SQL editor on an existing database.
alter table public.employees
  add column if not exists must_change_password boolean not null default true;

-- Existing accounts have already chosen their password, so don't force them.
-- (New employees created from the admin panel will default to true.)
update public.employees set must_change_password = false;
