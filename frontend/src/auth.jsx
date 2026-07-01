import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  api,
  getToken,
  setToken,
  setLoginIp,
  getLoginAt,
  setLoginAt,
} from './api.js';
import { getPublicIp } from './publicIp.js';

const AuthContext = createContext(null);

// Employees are auto-logged-out this long after login (admins are exempt).
const EMPLOYEE_SESSION_MS = 5 * 60 * 1000;

export function AuthProvider({ children }) {
  const [employee, setEmployee] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    if (!getToken()) {
      setEmployee(null);
      setLoading(false);
      return;
    }
    try {
      const { employee } = await api('/auth/me');
      setEmployee(employee);
    } catch {
      setToken(null);
      setEmployee(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const login = useCallback(async (email, password) => {
    const { token, employee } = await api('/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    });
    setToken(token);
    setEmployee(employee);
    // For employees, capture the public IP now (matched against the office
    // allowlist for check-in/out) and stamp the login time for the 5-min
    // auto-logout. Admins are exempt from both.
    if (employee.role === 'admin') {
      setLoginIp(null);
      setLoginAt(null);
    } else {
      setLoginAt(Date.now());
      try {
        setLoginIp(await getPublicIp());
      } catch {
        setLoginIp(null);
      }
    }
    return employee;
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setLoginIp(null);
    setLoginAt(null);
    setEmployee(null);
  }, []);

  // Auto-logout employees 5 minutes after login (surviving refresh via the
  // stored login time). This also clears the locally stored IP via logout().
  useEffect(() => {
    if (!employee || employee.role === 'admin') return undefined;
    const loginAt = getLoginAt() || Date.now();
    const remaining = EMPLOYEE_SESSION_MS - (Date.now() - loginAt);
    if (remaining <= 0) {
      logout();
      return undefined;
    }
    const t = setTimeout(logout, remaining);
    return () => clearTimeout(t);
  }, [employee, logout]);

  return (
    <AuthContext.Provider value={{ employee, loading, login, logout, reload: loadMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
