-- Migration: a separate "settings password" that protects the sensitive
-- Settings (Bharat Payroll API key & URLs, office beacon link). The shared admin
-- panel is used by HR / managers / IT, so these secrets stay locked behind this
-- extra password. Run this in the Supabase SQL editor.
alter table public.config
  add column if not exists settings_password_hash text;
