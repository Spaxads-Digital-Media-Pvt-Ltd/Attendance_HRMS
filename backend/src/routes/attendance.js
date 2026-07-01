import { Router } from 'express';
import { supabase } from '../lib/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { getClientIp, officeIpStatus } from '../middleware/ipRestriction.js';
import * as payroll from '../services/payrollService.js';

const router = Router();

const HRMS_DOWN_MESSAGE =
  'Having connection issue with HRMS. Please contact your administrator.';

// Enforces the office-IP rule for marking attendance.
// Work-from-home employees are exempt; if no allowlist is configured, anyone may
// mark attendance. Throws a 403 error otherwise. reportedIp is the public IP the
// browser detected at click time.
async function assertAttendanceAllowed(req, employee, reportedIp) {
  if (employee.work_from_home) return;
  const { enforced, ok, clientIp } = await officeIpStatus(req, reportedIp);
  if (enforced && !ok) {
    const err = new Error(
      `You can only check in/out from the office network. Your current IP (${clientIp || 'unknown'}) is not allowed. Connect to the office network, or ask an admin to enable Work From Home for you.`
    );
    err.status = 403;
    err.clientIp = clientIp;
    throw err;
  }
}

// Returns YYYY-MM-DD for "today" (server local date).
function todayDate() {
  const d = new Date();
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d - tz).toISOString().slice(0, 10);
}

async function getEmployee(id) {
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Finds an open (not yet checked-out) session for an employee.
async function getActiveSession(employeeId) {
  const { data, error } = await supabase
    .from('attendance')
    .select('*')
    .eq('employee_id', employeeId)
    .is('check_out_at', null)
    .order('check_in_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// GET /api/attendance/ip-status?ip=<reported-ip>
// Tells the employee panel whether the given IP (captured at login) matches the
// office allowlist, so it can enable/disable check-in/out. Never returns the
// list itself. Behind a trusted proxy the server-detected IP is used instead.
router.get('/ip-status', requireAuth, async (req, res, next) => {
  try {
    const status = await officeIpStatus(req, req.query.ip);
    return res.json(status);
  } catch (err) {
    return next(err);
  }
});

// GET /api/attendance/status -> active session (for restoring the timer on refresh)
router.get('/status', requireAuth, async (req, res, next) => {
  try {
    const active = await getActiveSession(req.user.sub);
    return res.json({ active: active || null, serverTime: new Date().toISOString() });
  } catch (err) {
    return next(err);
  }
});

// GET /api/attendance/today -> today's sessions for the logged-in employee
router.get('/today', requireAuth, async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('attendance')
      .select('*')
      .eq('employee_id', req.user.sub)
      .eq('date', todayDate())
      .order('check_in_at', { ascending: true });
    if (error) throw error;
    return res.json({ sessions: data || [] });
  } catch (err) {
    return next(err);
  }
});

// POST /api/attendance/check-in
router.post('/check-in', requireAuth, async (req, res, next) => {
  try {
    const existing = await getActiveSession(req.user.sub);
    if (existing) {
      return res
        .status(409)
        .json({ error: 'You are already checked in', active: existing });
    }

    const employee = await getEmployee(req.user.sub);
    if (!employee) return res.status(404).json({ error: 'Employee not found' });

    // Office-IP rule applies to the action (WFH employees are exempt).
    await assertAttendanceAllowed(req, employee, req.body?.client_ip);

    // Call Bharat Payroll (stub or real). Only record on success; if HRMS is
    // unreachable / misconfigured, fail without recording anything.
    let providerResult;
    try {
      providerResult = await payroll.checkIn(employee, {
        ipLocal: getClientIp(req),
      });
    } catch (hrmsErr) {
      console.error('[payroll] check-in failed:', hrmsErr.message, hrmsErr.payload || '');
      return res.status(502).json({ error: HRMS_DOWN_MESSAGE, code: 'HRMS_UNAVAILABLE' });
    }

    const checkInAt = new Date().toISOString();
    const { data, error } = await supabase
      .from('attendance')
      .insert({
        employee_id: employee.id,
        check_in_at: checkInAt,
        date: todayDate(),
        status: 'checked_in',
      })
      .select('*')
      .single();
    if (error) throw error;

    return res.status(201).json({ session: data, provider: providerResult });
  } catch (err) {
    return next(err);
  }
});

// POST /api/attendance/check-out
router.post('/check-out', requireAuth, async (req, res, next) => {
  try {
    const active = await getActiveSession(req.user.sub);
    if (!active) {
      return res.status(409).json({ error: 'You are not checked in' });
    }

    const employee = await getEmployee(req.user.sub);
    if (!employee) return res.status(404).json({ error: 'Employee not found' });

    await assertAttendanceAllowed(req, employee, req.body?.client_ip);

    let providerResult;
    try {
      providerResult = await payroll.checkOut(employee, {
        ipLocal: getClientIp(req),
      });
    } catch (hrmsErr) {
      console.error('[payroll] check-out failed:', hrmsErr.message, hrmsErr.payload || '');
      return res.status(502).json({ error: HRMS_DOWN_MESSAGE, code: 'HRMS_UNAVAILABLE' });
    }

    const checkOutAt = new Date();
    const durationSeconds = Math.max(
      0,
      Math.floor((checkOutAt.getTime() - new Date(active.check_in_at).getTime()) / 1000)
    );

    const { data, error } = await supabase
      .from('attendance')
      .update({
        check_out_at: checkOutAt.toISOString(),
        duration_seconds: durationSeconds,
        status: 'checked_out',
      })
      .eq('id', active.id)
      .select('*')
      .single();
    if (error) throw error;

    return res.json({ session: data, provider: providerResult });
  } catch (err) {
    return next(err);
  }
});

export default router;
