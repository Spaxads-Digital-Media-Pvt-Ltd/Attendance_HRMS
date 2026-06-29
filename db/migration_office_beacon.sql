-- Migration: office IP "beacon" so a phone on the office WiFi can keep the
-- allowed office IP up to date automatically (handles dynamic ISP IPs).
-- Run this in the Supabase SQL editor on an existing database.
alter table public.config
  add column if not exists auto_office_ip text,
  add column if not exists auto_office_ip_updated_at timestamptz,
  add column if not exists beacon_token text;
