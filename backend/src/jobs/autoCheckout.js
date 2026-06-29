import cron from 'node-cron';
import { supabase } from '../lib/supabase.js';
import { env } from '../config/env.js';
import * as payroll from '../services/payrollService.js';

// Closes every still-open session (anyone who forgot to check out). For each, we
// first call the Bharat HRMS check-out API (so our checkout lands before HRMS's
// own morning auto-checkout), then close the session in our DB so the employee
// can check in cleanly the next day.
export async function runAutoCheckout({ trigger = 'cron' } = {}) {
  const startedAt = new Date();
  const { data: openSessions, error } = await supabase
    .from('attendance')
    .select('*, employees(*)')
    .is('check_out_at', null);
  if (error) throw error;

  const results = [];
  for (const session of openSessions || []) {
    const employee = session.employees;
    let hrms = 'skipped';
    try {
      if (employee) {
        await payroll.checkOut(employee, { ipLocal: 'auto-checkout' });
        hrms = 'ok';
      } else {
        hrms = 'no-employee';
      }
    } catch (e) {
      // HRMS failed — still close locally so the app doesn't block them tomorrow.
      hrms = `failed: ${e.message}`;
      console.error(
        `[auto-checkout] HRMS check-out failed for ${employee?.emp_id || session.employee_id}:`,
        e.message
      );
    }

    const checkOutAt = new Date();
    const durationSeconds = Math.max(
      0,
      Math.floor((checkOutAt.getTime() - new Date(session.check_in_at).getTime()) / 1000)
    );

    const { error: updErr } = await supabase
      .from('attendance')
      .update({
        check_out_at: checkOutAt.toISOString(),
        duration_seconds: durationSeconds,
        status: 'checked_out',
      })
      .eq('id', session.id)
      .is('check_out_at', null); // guard against a race with a manual checkout
    if (updErr) {
      console.error('[auto-checkout] failed to close session', session.id, updErr.message);
    }

    results.push({
      employee_id: session.employee_id,
      emp_id: employee?.emp_id,
      hrms,
      duration_seconds: durationSeconds,
    });
  }

  console.log(
    `[auto-checkout] (${trigger}) closed ${results.length} open session(s) at ${startedAt.toISOString()}`
  );
  return { closed: results.length, results, ranAt: startedAt.toISOString() };
}

// Starts the daily cron (default 4:00 AM Asia/Kolkata).
export function startAutoCheckoutCron() {
  if (!env.autoCheckoutEnabled) {
    console.log('[auto-checkout] disabled (AUTO_CHECKOUT_ENABLED=false)');
    return;
  }
  if (!cron.validate(env.autoCheckoutCron)) {
    console.error(`[auto-checkout] invalid cron "${env.autoCheckoutCron}" — not scheduled`);
    return;
  }
  cron.schedule(
    env.autoCheckoutCron,
    () => {
      runAutoCheckout({ trigger: 'cron' }).catch((e) =>
        console.error('[auto-checkout] run failed:', e.message)
      );
    },
    { timezone: env.autoCheckoutTz }
  );
  console.log(
    `[auto-checkout] scheduled "${env.autoCheckoutCron}" (${env.autoCheckoutTz})`
  );
}
