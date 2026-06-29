-- Migration: add work-from-home flag to employees.
-- Run this in the Supabase SQL editor on an existing database.
alter table public.employees
  add column if not exists work_from_home boolean not null default false;
