import { env } from '../config/env.js';
import { getConfig } from './configService.js';

// =============================================================================
// Bharat Payroll integration wrapper.
//
// Real API contract (provided):
//   Check-In : POST <BASE_URL>/qxbox/api/attendance/client/check_in/
//   Check-Out: POST <BASE_URL>/qxbox/api/attendance/client/check_out/
//   Header   : Authorization: Bearer <API_KEY>
//   Body     : {
//                "employee": "<employee number>",
//                "is_emp_num": true,
//                "checkin_location": "Work From Office",
//                "geo_location": "NA",
//                "ip_local": "<client ip>",
//                "is_from": "myapps"
//              }
//
// Base URL + API key are configured from the admin panel (stored in the config
// row). Endpoint paths default to the ones above but can be overridden there.
//
// Set PAYROLL_STUB_MODE=true to return a fake success response (for testing
// without hitting the real API).
// =============================================================================

// Each endpoint can be a full URL (preferred, set from the admin panel) or a
// path that gets joined to payroll_base_url.
const DEFAULT_ENDPOINTS = {
  checkIn: { method: 'POST', path: '/qxbox/api/attendance/client/check_in/' },
  checkOut: { method: 'POST', path: '/qxbox/api/attendance/client/check_out/' },
};

// Resolves the absolute URL for an endpoint config.
function resolveUrl(endpoint, baseUrl) {
  if (endpoint.url) return endpoint.url; // full URL set in the admin panel
  if (!baseUrl) {
    throw new Error('Bharat Payroll URL is not configured.');
  }
  const base = baseUrl.replace(/\/+$/, '');
  const path = endpoint.path || '';
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

// Bharat Payroll identifies the employee by their employee number
// (is_emp_num: true). We prefer an explicit payroll_employee_ref if one is set,
// otherwise fall back to the internal emp_id.
function resolveEmployeeNumber(employee) {
  return employee.payroll_employee_ref || employee.emp_id;
}

function buildAuthHeaders(apiKey) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
}

function buildBody(employee, { ipLocal } = {}) {
  return {
    employee: resolveEmployeeNumber(employee),
    is_emp_num: true,
    checkin_location: 'Work From Office',
    geo_location: 'NA',
    ip_local: ipLocal || 'NA',
    is_from: 'myapps',
  };
}

// True when the admin has configured enough to make a real call for this event.
function isConfigured(config, endpoint) {
  if (!config.api_key) return false;
  if (!endpoint) return false;
  return Boolean(endpoint.url || (config.payroll_base_url && endpoint.path));
}

async function callPayroll(eventName, employee, options = {}) {
  // Interns are tracked locally only — never send their attendance to Bharat
  // Payroll. This covers check-in, check-out and the nightly auto-checkout.
  if (employee.role === 'intern') {
    return {
      intern: true,
      ok: true,
      event: eventName,
      employee: resolveEmployeeNumber(employee),
      timestamp: new Date().toISOString(),
    };
  }

  const config = await getConfig();
  const endpoints = { ...DEFAULT_ENDPOINTS, ...(config.payroll_endpoints || {}) };
  const endpoint = endpoints[eventName];

  // If the API isn't configured yet, fall back to stub mode (when enabled) so
  // the flow can still be exercised; otherwise make it clear it's not set up.
  if (!isConfigured(config, endpoint)) {
    if (env.payrollStubMode) {
      return {
        stub: true,
        ok: true,
        event: eventName,
        employee: resolveEmployeeNumber(employee),
        providerReference: `STUB-${eventName}-${Date.now()}`,
        timestamp: new Date().toISOString(),
      };
    }
    throw new Error(
      'Bharat Payroll is not configured. Set the API key and check-in/out URLs in the admin panel.'
    );
  }

  // Configured -> always call the real HRMS API (even if stub mode is on).
  const method = (endpoint.method || 'POST').toUpperCase();
  const url = resolveUrl(endpoint, config.payroll_base_url);

  const response = await fetch(url, {
    method,
    headers: buildAuthHeaders(config.api_key),
    body: method === 'GET' ? undefined : JSON.stringify(buildBody(employee, options)),
  });

  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  if (!response.ok) {
    const err = new Error(
      `Bharat Payroll ${eventName} failed (HTTP ${response.status})`
    );
    err.status = 502; // surface as a bad-gateway to our client
    err.payload = payload;
    throw err;
  }

  return payload;
}

// options: { ipLocal } — the employee's client IP, sent as ip_local.
export function checkIn(employee, options) {
  return callPayroll('checkIn', employee, options);
}

export function checkOut(employee, options) {
  return callPayroll('checkOut', employee, options);
}

// Diagnostic helper for the admin "Test API" tool. Always calls the REAL API
// (ignores stub mode) and returns the exact request sent plus the full response
// — without throwing on HTTP errors, so the admin can see error bodies too.
// NOTE: this performs a real check-in/out on Bharat Payroll's side.
export async function runDiagnostic(eventName, employee, options = {}) {
  const config = await getConfig({ force: true });
  if (!config.api_key) {
    throw new Error('API key is not configured. Save it in Settings first.');
  }

  const endpoints = { ...DEFAULT_ENDPOINTS, ...(config.payroll_endpoints || {}) };
  const endpoint = endpoints[eventName];
  if (!endpoint || (!endpoint.url && !endpoint.path)) {
    throw new Error(`The ${eventName} URL is not configured. Save it in Settings first.`);
  }

  const method = (endpoint.method || 'POST').toUpperCase();
  const url = resolveUrl(endpoint, config.payroll_base_url);
  const requestBody = buildBody(employee, options);

  // The Authorization header is redacted in the returned request preview.
  const sentRequest = {
    method,
    url,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ***redacted***' },
    body: requestBody,
  };

  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      method,
      headers: buildAuthHeaders(config.api_key),
      body: method === 'GET' ? undefined : JSON.stringify(requestBody),
    });
    const text = await response.text();
    let body;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { raw: text };
    }
    return {
      request: sentRequest,
      response: { status: response.status, ok: response.ok, body },
      networkError: null,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      request: sentRequest,
      response: null,
      networkError: err.message || 'Network request failed',
      durationMs: Date.now() - startedAt,
    };
  }
}
