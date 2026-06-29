import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { supabase } from '../lib/supabase.js';
import { signToken, requireAuth } from '../middleware/auth.js';

const router = Router();

function publicEmployee(emp) {
  if (!emp) return null;
  const { password_hash, ...rest } = emp;
  return rest;
}

// POST /api/auth/login  { email, password }
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const { data: employee, error } = await supabase
      .from('employees')
      .select('*')
      .eq('email', String(email).toLowerCase().trim())
      .maybeSingle();

    if (error) throw error;

    // Use a generic message to avoid leaking which emails exist.
    if (!employee) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const ok = await bcrypt.compare(password, employee.password_hash || '');
    if (!ok) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = signToken(employee);
    return res.json({ token, employee: publicEmployee(employee) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/set-password  { new_password }
// First-login flow: an authenticated employee whose account is flagged
// must_change_password sets their own password. Clears the flag on success.
router.post('/set-password', requireAuth, async (req, res, next) => {
  try {
    const { new_password } = req.body || {};
    if (!new_password || String(new_password).length < 6) {
      return res
        .status(400)
        .json({ error: 'New password must be at least 6 characters' });
    }

    const { data: employee, error } = await supabase
      .from('employees')
      .select('*')
      .eq('id', req.user.sub)
      .maybeSingle();
    if (error) throw error;
    if (!employee) return res.status(404).json({ error: 'Employee not found' });

    if (!employee.must_change_password) {
      return res
        .status(400)
        .json({ error: 'Password has already been set for this account' });
    }

    const password_hash = await bcrypt.hash(String(new_password), 10);
    const { data: updated, error: updErr } = await supabase
      .from('employees')
      .update({ password_hash, must_change_password: false })
      .eq('id', employee.id)
      .select('*')
      .single();
    if (updErr) throw updErr;

    return res.json({ employee: publicEmployee(updated) });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auth/me  -> current logged-in employee
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { data: employee, error } = await supabase
      .from('employees')
      .select('*')
      .eq('id', req.user.sub)
      .maybeSingle();

    if (error) throw error;
    if (!employee) return res.status(404).json({ error: 'Employee not found' });

    return res.json({ employee: publicEmployee(employee) });
  } catch (err) {
    return next(err);
  }
});

export default router;
