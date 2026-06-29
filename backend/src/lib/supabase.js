import { createClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

// @supabase/supabase-js eagerly creates a Realtime client that needs a global
// WebSocket. Node < 22 doesn't provide one, so polyfill it with `ws`. (We don't
// use realtime; this just lets the client construct on older Node.)
if (typeof globalThis.WebSocket === 'undefined') {
  const { default: WS } = await import('ws');
  globalThis.WebSocket = WS;
}

// Server-side Supabase client using the service role key.
// This key bypasses Row Level Security, so it must NEVER be shipped to the browser.
export const supabase = createClient(
  env.supabaseUrl,
  env.supabaseServiceRoleKey,
  {
    auth: { persistSession: false, autoRefreshToken: false },
  }
);
