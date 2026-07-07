import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { supabase } from '../lib/supabase.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { getConfig, updateConfig } from '../services/configService.js';
import { runDiagnostic } from '../services/payrollService.js';
import { getClientIp } from '../middleware/ipRestriction.js';
import { runAutoCheckout } from '../jobs/autoCheckout.js';

const router = Router();

// All admin routes require a valid session AND the admin role.
router.use(requireAuth, requireAdmin);

function publicEmployee(emp) {
  if (!emp) return null;
  const { password_hash, ...rest } = emp;
  return rest;
}

function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function todayDate() {
  const d = new Date();
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d - tz).toISOString().slice(0, 10);
}

// Validates one employee row and returns the DB insert object (password hashed).
// Throws an Error with a clear message when the row is invalid.
async function buildEmployeeInsert(row) {
  const { name, email, emp_id, password, payroll_employee_ref, role, department } = row || {};
  const isIntern = role === 'intern';
  // Interns don't need an Employee ID (they're tracked locally, never sent to
  // Bharat Payroll); everyone else does.
  if (!name || !email || !password) {
    throw new Error('name, email and password are required');
  }
  if (!isIntern && !emp_id) {
    throw new Error('emp_id is required (unless the employee is an intern)');
  }
  if (!isEmail(email)) throw new Error(`"${email}" is not a valid email`);
  if (String(password).length < 6) {
    throw new Error('Password must be at least 6 characters');
  }
  if (role && !['employee', 'admin', 'intern'].includes(role)) {
    throw new Error('role must be "employee", "admin" or "intern"');
  }
  return {
    name,
    email: String(email).toLowerCase().trim(),
    emp_id: emp_id ? String(emp_id).trim() : null,
    password_hash: await bcrypt.hash(String(password), 10),
    // Interns are not sent to Bharat Payroll, so they carry no payroll ref.
    payroll_employee_ref: isIntern ? null : payroll_employee_ref || null,
    role: role || 'employee',
    department: department ? String(department).trim() : null,
    work_from_home: Boolean(row.work_from_home),
    // Admin-provided password is temporary; the employee sets their own on first login.
    must_change_password: true,
  };
}

// ---------------------------------------------------------------------------
// Employees CRUD
// ---------------------------------------------------------------------------

// GET /api/admin/employees
router.get('/employees', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('employees')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return res.json({ employees: (data || []).map(publicEmployee) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/employees
router.post('/employees', async (req, res, next) => {
  try {
    let insert;
    try {
      insert = await buildEmployeeInsert(req.body);
    } catch (validationErr) {
      return res.status(400).json({ error: validationErr.message });
    }

    const { data, error } = await supabase
      .from('employees')
      .insert(insert)
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return res
          .status(409)
          .json({ error: 'An employee with that email or employee ID already exists' });
      }
      throw error;
    }

    return res.status(201).json({ employee: publicEmployee(data) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/employees/bulk  { employees: [ {name,email,emp_id,password,role,payroll_employee_ref}, ... ] }
// Inserts row by row so each row gets an independent success/error result.
router.post('/employees/bulk', async (req, res, next) => {
  try {
    const rows = req.body?.employees;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res
        .status(400)
        .json({ error: 'Provide a non-empty "employees" array' });
    }
    if (rows.length > 500) {
      return res.status(400).json({ error: 'At most 500 rows per import' });
    }

    const results = [];
    for (let i = 0; i < rows.length; i++) {
      try {
        const insert = await buildEmployeeInsert(rows[i]);
        const { data, error } = await supabase
          .from('employees')
          .insert(insert)
          .select('*')
          .single();
        if (error) {
          if (error.code === '23505') {
            throw new Error('email or employee ID already exists');
          }
          throw new Error(error.message);
        }
        results.push({ row: i + 1, ok: true, employee: publicEmployee(data) });
      } catch (rowErr) {
        results.push({ row: i + 1, ok: false, error: rowErr.message });
      }
    }

    const created = results.filter((r) => r.ok).length;
    const failed = results.length - created;
    return res.status(failed === 0 ? 201 : 207).json({ created, failed, results });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/admin/employees/:id
router.put('/employees/:id', async (req, res, next) => {
  try {
    const {
      name,
      email,
      emp_id,
      password,
      payroll_employee_ref,
      role,
      work_from_home,
      department,
    } = req.body || {};

    const update = {};
    if (name !== undefined) update.name = name;
    if (department !== undefined) update.department = department ? String(department).trim() : null;
    // Blank emp_id is stored as null (interns may have none).
    if (emp_id !== undefined) update.emp_id = emp_id ? String(emp_id).trim() : null;
    if (payroll_employee_ref !== undefined)
      update.payroll_employee_ref = payroll_employee_ref || null;
    if (work_from_home !== undefined) update.work_from_home = Boolean(work_from_home);

    if (email !== undefined) {
      if (!isEmail(email)) {
        return res.status(400).json({ error: 'A valid email is required' });
      }
      update.email = String(email).toLowerCase().trim();
    }
    if (role !== undefined) {
      if (!['employee', 'admin', 'intern'].includes(role)) {
        return res
          .status(400)
          .json({ error: 'role must be "employee", "admin" or "intern"' });
      }
      update.role = role;
      // Interns are never sent to Bharat Payroll, so drop any payroll ref.
      if (role === 'intern') update.payroll_employee_ref = null;
    }
    if (password) {
      if (String(password).length < 6) {
        return res
          .status(400)
          .json({ error: 'Password must be at least 6 characters' });
      }
      update.password_hash = await bcrypt.hash(String(password), 10);
      // An admin-set password is temporary; require the employee to set their own.
      update.must_change_password = true;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    const { data, error } = await supabase
      .from('employees')
      .update(update)
      .eq('id', req.params.id)
      .select('*')
      .maybeSingle();

    if (error) {
      if (error.code === '23505') {
        return res
          .status(409)
          .json({ error: 'An employee with that email or employee ID already exists' });
      }
      throw error;
    }
    if (!data) return res.status(404).json({ error: 'Employee not found' });

    return res.json({ employee: publicEmployee(data) });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/admin/employees/:id
router.delete('/employees/:id', async (req, res, next) => {
  try {
    if (String(req.params.id) === String(req.user.sub)) {
      return res
        .status(400)
        .json({ error: 'You cannot delete your own admin account' });
    }
    const { error } = await supabase
      .from('employees')
      .delete()
      .eq('id', req.params.id);
    if (error) throw error;
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// Config: API key, payroll base URL/endpoints, allowed IPs
// ---------------------------------------------------------------------------

// Derives the displayed full URL for an endpoint from the stored config.
function endpointUrl(config, key, defaultPath) {
  const ep = (config.payroll_endpoints || {})[key] || {};
  if (ep.url) return ep.url;
  const base = config.payroll_base_url;
  const path = ep.path || defaultPath;
  if (!base) return ep.path || '';
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
}

// Builds the full (sensitive) settings payload, including the beacon link/token.
function sensitiveConfig(config) {
  return {
    checkin_url: endpointUrl(config, 'checkIn', '/qxbox/api/attendance/client/check_in/'),
    checkout_url: endpointUrl(config, 'checkOut', '/qxbox/api/attendance/client/check_out/'),
    allowed_ips: config.allowed_ips || [],
    api_key_set: Boolean(config.api_key),
    auto_office_ip: config.auto_office_ip || null,
    auto_office_ip_updated_at: config.auto_office_ip_updated_at || null,
    beacon_token: config.beacon_token || null,
  };
}

// Middleware: protects sensitive settings. Caller must send the correct settings
// password in the `x-settings-password` header.
async function requireSettingsPassword(req, res, next) {
  try {
    const config = await getConfig({ force: true });
    if (!config.settings_password_hash) {
      return res
        .status(403)
        .json({ error: 'Settings password is not set yet', code: 'NO_SETTINGS_PASSWORD' });
    }
    const pw = req.headers['x-settings-password'] || '';
    const ok = pw && (await bcrypt.compare(String(pw), config.settings_password_hash));
    if (!ok) {
      return res
        .status(401)
        .json({ error: 'Invalid settings password', code: 'BAD_SETTINGS_PASSWORD' });
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

// GET /api/admin/config -> NON-sensitive only. Tells the UI whether a settings
// password exists; never returns the API key or beacon link.
router.get('/config', async (req, res, next) => {
  try {
    const config = await getConfig({ force: true });
    return res.json({
      config: {
        settings_password_set: Boolean(config.settings_password_hash),
        api_key_set: Boolean(config.api_key),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/settings/password  { current?, next }
// Sets the settings password (first time, no current needed) or changes it.
router.post('/settings/password', async (req, res, next) => {
  try {
    const { current, next: nextPw } = req.body || {};
    if (!nextPw || String(nextPw).length < 6) {
      return res.status(400).json({ error: 'New settings password must be at least 6 characters' });
    }
    const config = await getConfig({ force: true });
    if (config.settings_password_hash) {
      const ok = current && (await bcrypt.compare(String(current), config.settings_password_hash));
      if (!ok) {
        return res.status(401).json({ error: 'Current settings password is incorrect' });
      }
    }
    const settings_password_hash = await bcrypt.hash(String(nextPw), 10);
    await updateConfig({ settings_password_hash });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/settings/unlock  { password }
// Verifies the settings password (sent in the body) and returns the sensitive
// settings. Note: this reads the password from the body, unlike the write
// routes which expect it in the x-settings-password header.
router.post('/settings/unlock', async (req, res, next) => {
  try {
    const config = await getConfig({ force: true });
    if (!config.settings_password_hash) {
      return res
        .status(403)
        .json({ error: 'Settings password is not set yet', code: 'NO_SETTINGS_PASSWORD' });
    }
    const pw = (req.body && req.body.password) || '';
    const ok = pw && (await bcrypt.compare(String(pw), config.settings_password_hash));
    if (!ok) {
      return res.status(401).json({ error: 'Invalid settings password' });
    }
    return res.json({ config: sensitiveConfig(config) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/beacon/regenerate -> creates (or rotates) the beacon token.
router.post('/beacon/regenerate', requireSettingsPassword, async (req, res, next) => {
  try {
    const beacon_token = crypto.randomBytes(24).toString('hex');
    const updated = await updateConfig({ beacon_token });
    return res.json({ beacon_token: updated.beacon_token });
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/auto-checkout/run -> manually run the auto-checkout now (for
// testing the 4 AM job without waiting). Closes all currently open sessions.
router.post('/auto-checkout/run', async (req, res, next) => {
  try {
    const result = await runAutoCheckout({ trigger: 'manual' });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/beacon/disable -> turns off the beacon and clears its auto IP.
router.post('/beacon/disable', requireSettingsPassword, async (req, res, next) => {
  try {
    await updateConfig({ beacon_token: null, auto_office_ip: null, auto_office_ip_updated_at: null });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\/.+/i.test(value.trim());
}

// PUT /api/admin/config  (protected by the settings password)
router.put('/config', requireSettingsPassword, async (req, res, next) => {
  try {
    const { api_key, checkin_url, checkout_url, allowed_ips } = req.body || {};

    const patch = {};
    // Only overwrite the key when a non-empty value is sent, so saving other
    // settings doesn't wipe the stored key.
    if (typeof api_key === 'string' && api_key.trim() !== '') {
      patch.api_key = api_key.trim();
    }

    // Two full URLs: one for check-in, one for check-out.
    if (checkin_url !== undefined || checkout_url !== undefined) {
      for (const [label, val] of [
        ['Check-In URL', checkin_url],
        ['Check-Out URL', checkout_url],
      ]) {
        if (val && !isHttpUrl(val)) {
          return res
            .status(400)
            .json({ error: `${label} must be a valid http(s) URL` });
        }
      }
      patch.payroll_endpoints = {
        checkIn: { method: 'POST', url: (checkin_url || '').trim() },
        checkOut: { method: 'POST', url: (checkout_url || '').trim() },
      };
    }

    if (allowed_ips !== undefined) {
      if (!Array.isArray(allowed_ips)) {
        return res.status(400).json({ error: 'allowed_ips must be an array' });
      }
      patch.allowed_ips = allowed_ips
        .map((ip) => String(ip).trim())
        .filter(Boolean);
    }

    const updated = await updateConfig(patch);
    return res.json({ config: sensitiveConfig(updated) });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// Attendance across all employees, with date filtering
// ---------------------------------------------------------------------------

// Mirrors an admin check-in/out into our attendance table so the employee's app
// session stays in sync (e.g. their running timer stops on an admin check-out).
async function syncLocalAttendance(employeeId, event) {
  const { data: active, error: activeErr } = await supabase
    .from('attendance')
    .select('*')
    .eq('employee_id', employeeId)
    .is('check_out_at', null)
    .order('check_in_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (activeErr) throw activeErr;

  if (event === 'checkIn') {
    if (active) return { changed: false, action: 'already_checked_in' };
    const { error } = await supabase.from('attendance').insert({
      employee_id: employeeId,
      check_in_at: new Date().toISOString(),
      date: todayDate(),
      status: 'checked_in',
    });
    if (error) throw error;
    return { changed: true, action: 'checked_in' };
  }

  // checkOut
  if (!active) return { changed: false, action: 'not_checked_in' };
  const checkOutAt = new Date();
  const durationSeconds = Math.max(
    0,
    Math.floor((checkOutAt.getTime() - new Date(active.check_in_at).getTime()) / 1000)
  );
  const { error } = await supabase
    .from('attendance')
    .update({
      check_out_at: checkOutAt.toISOString(),
      duration_seconds: durationSeconds,
      status: 'checked_out',
    })
    .eq('id', active.id);
  if (error) throw error;
  return { changed: true, action: 'checked_out' };
}

// POST /api/admin/payroll/test  { employee_id, action: 'checkIn' | 'checkOut' }
// Sends a REAL request to Bharat Payroll for the chosen employee, returns the
// full request + response, AND (on success) mirrors it into this app's
// attendance so the employee's session/timer stays in sync.
router.post('/payroll/test', async (req, res, next) => {
  try {
    const { employee_id, action } = req.body || {};
    if (!employee_id) {
      return res.status(400).json({ error: 'employee_id is required' });
    }
    const event = action === 'checkOut' ? 'checkOut' : 'checkIn';

    const { data: employee, error } = await supabase
      .from('employees')
      .select('*')
      .eq('id', employee_id)
      .maybeSingle();
    if (error) throw error;
    if (!employee) return res.status(404).json({ error: 'Employee not found' });

    let result;
    try {
      result = await runDiagnostic(event, employee, { ipLocal: getClientIp(req) });
    } catch (configErr) {
      return res.status(400).json({ error: configErr.message });
    }

    // Only mirror locally when the HRMS call actually succeeded.
    let localSync = null;
    if (result.response && result.response.ok) {
      try {
        localSync = await syncLocalAttendance(employee.id, event);
      } catch (syncErr) {
        localSync = { changed: false, error: syncErr.message };
      }
    }

    return res.json({
      event,
      employee: {
        id: employee.id,
        name: employee.name,
        emp_id: employee.emp_id,
        payroll_employee_ref: employee.payroll_employee_ref,
      },
      employee_number_sent: employee.payroll_employee_ref || employee.emp_id,
      localSync,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/today
// Per-employee status for today: checked in or not, and total hours so far.
router.get('/today', async (req, res, next) => {
  try {
    const date = todayDate();

    const { data: employees, error: empErr } = await supabase
      .from('employees')
      .select('id, name, email, emp_id')
      .in('role', ['employee', 'intern'])
      .order('name', { ascending: true });
    if (empErr) throw empErr;

    const { data: records, error: recErr } = await supabase
      .from('attendance')
      .select('*')
      .eq('date', date);
    if (recErr) throw recErr;

    const byEmployee = new Map();
    for (const r of records || []) {
      if (!byEmployee.has(r.employee_id)) byEmployee.set(r.employee_id, []);
      byEmployee.get(r.employee_id).push(r);
    }

    const now = Date.now();
    const rows = (employees || []).map((emp) => {
      const sessions = byEmployee.get(emp.id) || [];
      let totalSeconds = 0;
      let active = false;
      let firstCheckInAt = null;
      let lastCheckOutAt = null;

      for (const s of sessions) {
        if (!firstCheckInAt || new Date(s.check_in_at) < new Date(firstCheckInAt)) {
          firstCheckInAt = s.check_in_at;
        }
        if (s.check_out_at) {
          totalSeconds += s.duration_seconds || 0;
          if (!lastCheckOutAt || new Date(s.check_out_at) > new Date(lastCheckOutAt)) {
            lastCheckOutAt = s.check_out_at;
          }
        } else {
          active = true;
          totalSeconds += Math.max(
            0,
            Math.floor((now - new Date(s.check_in_at).getTime()) / 1000)
          );
        }
      }

      let status = 'absent';
      if (sessions.length > 0) status = active ? 'checked_in' : 'checked_out';

      return {
        ...emp,
        status,
        active,
        sessions: sessions.length,
        first_check_in_at: firstCheckInAt,
        last_check_out_at: lastCheckOutAt,
        total_seconds: totalSeconds,
      };
    });

    return res.json({ date, rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/attendance?from=YYYY-MM-DD&to=YYYY-MM-DD&employee_id=...
router.get('/attendance', async (req, res, next) => {
  try {
    const { from, to, employee_id } = req.query;

    let query = supabase
      .from('attendance')
      .select('*, employees ( id, name, email, emp_id )')
      .order('check_in_at', { ascending: false });

    if (from) query = query.gte('date', String(from));
    if (to) query = query.lte('date', String(to));
    if (employee_id) query = query.eq('employee_id', String(employee_id));

    const { data, error } = await query.limit(1000);
    if (error) throw error;
    return res.json({ records: data || [] });
  } catch (err) {
    return next(err);
  }
});

export default router;
