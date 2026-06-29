import { supabase } from '../lib/supabase.js';
import { env } from '../config/env.js';

// The config table holds a single row (id = 1) with app-wide settings:
//   api_key, payroll_base_url, payroll_endpoints (jsonb), allowed_ips (text[])
const CONFIG_ID = 1;

let cache = null;
let cacheLoadedAt = 0;
const CACHE_TTL_MS = 5000;

export async function getConfig({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache && now - cacheLoadedAt < CACHE_TTL_MS) {
    return cache;
  }

  const { data, error } = await supabase
    .from('config')
    .select('*')
    .eq('id', CONFIG_ID)
    .maybeSingle();

  if (error) throw error;

  // Default shape if the row is missing.
  cache = data || {
    id: CONFIG_ID,
    api_key: null,
    payroll_base_url: null,
    payroll_endpoints: {},
    allowed_ips: [],
  };
  cacheLoadedAt = now;
  return cache;
}

export async function updateConfig(patch) {
  const allowed = [
    'api_key',
    'payroll_base_url',
    'payroll_endpoints',
    'allowed_ips',
    'auto_office_ip',
    'auto_office_ip_updated_at',
    'beacon_token',
    'settings_password_hash',
  ];
  const update = {};
  for (const key of allowed) {
    if (patch[key] !== undefined) update[key] = patch[key];
  }

  const { data, error } = await supabase
    .from('config')
    .upsert({ id: CONFIG_ID, ...update }, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) throw error;

  cache = data;
  cacheLoadedAt = Date.now();
  return data;
}

// Resolves the effective allowed-IP list: manually configured IPs plus the
// auto office IP reported by the beacon device. Falls back to the env bootstrap
// list only when nothing is configured anywhere.
export async function getAllowedIps() {
  const config = await getConfig();
  const manual = Array.isArray(config.allowed_ips) ? config.allowed_ips : [];
  const auto = config.auto_office_ip ? [config.auto_office_ip] : [];
  const combined = [...new Set([...manual, ...auto].map((s) => String(s).trim()).filter(Boolean))];
  if (combined.length > 0) return combined;
  return env.bootstrapAllowedIps;
}
