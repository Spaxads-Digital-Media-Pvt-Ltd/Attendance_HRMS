import dotenv from 'dotenv';

dotenv.config();

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.warn(`[config] Warning: environment variable ${name} is not set.`);
  }
  return value;
}

export const env = {
  port: parseInt(process.env.PORT || '4000', 10),
  corsOrigin: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  jwtSecret: process.env.JWT_SECRET || 'dev-insecure-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',

  supabaseUrl: required('SUPABASE_URL'),
  supabaseServiceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),

  trustProxy: String(process.env.TRUST_PROXY || 'false').toLowerCase() === 'true',
  bootstrapAllowedIps: (process.env.BOOTSTRAP_ALLOWED_IPS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  payrollStubMode:
    String(process.env.PAYROLL_STUB_MODE || 'true').toLowerCase() === 'true',

  // Auto-checkout: closes sessions for anyone who forgot to check out, and calls
  // the Bharat HRMS check-out for them, before HRMS's own morning processing.
  autoCheckoutEnabled:
    String(process.env.AUTO_CHECKOUT_ENABLED || 'true').toLowerCase() === 'true',
  autoCheckoutCron: process.env.AUTO_CHECKOUT_CRON || '0 4 * * *', // 4:00 AM
  autoCheckoutTz: process.env.AUTO_CHECKOUT_TZ || 'Asia/Kolkata',
};
