import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from 'react';
import {
  api,
  getToken,
  setToken,
  setLoginIp,
  setLoginAt,
} from './api.js';
import { getPublicIp } from './publicIp.js';

const AuthContext = createContext(null);

// Employees are logged out after this much INACTIVITY (no interaction and no
// video playing). Any activity — mouse, keyboard, touch, or a playing training
// video — resets the countdown. Admins are exempt entirely.
const INACTIVITY_LOGOUT_MS = 5 * 60 * 1000;
// How often we check whether the inactivity window has elapsed.
const IDLE_CHECK_MS = 15 * 1000;

export function AuthProvider({ children }) {
  const [employee, setEmployee] = useState(null);
  const [loading, setLoading] = useState(true);

  // Inactivity tracking. lastActivityRef is the last time the user (or a playing
  // video) was active. holdsRef counts active "holds" (e.g. a video playing) that
  // suppress logout regardless of idle time.
  const lastActivityRef = useRef(Date.now());
  const holdsRef = useRef(0);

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
    lastActivityRef.current = Date.now();
    // For employees, capture the public IP now (matched against the office
    // allowlist for check-in/out). Admins are exempt from IP + auto-logout.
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

  // Marks the session as active right now (call on genuine user intent, e.g. a
  // playing video's timeupdate). Exposed via context.
  const registerActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  // Opens a "hold" that fully prevents auto-logout (e.g. while a video plays),
  // even if the mouse never moves. Returns a release function; always release it.
  const beginSessionHold = useCallback(() => {
    holdsRef.current += 1;
    lastActivityRef.current = Date.now();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holdsRef.current = Math.max(0, holdsRef.current - 1);
      lastActivityRef.current = Date.now();
    };
  }, []);

  // Inactivity-based auto-logout for employees. Real interaction and active
  // holds keep the session alive; only true idleness ends it.
  useEffect(() => {
    if (!employee || employee.role === 'admin') return undefined;

    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    const activityEvents = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    activityEvents.forEach((ev) =>
      window.addEventListener(ev, bump, { passive: true })
    );

    const interval = setInterval(() => {
      if (holdsRef.current > 0) return; // a video (or other hold) is active
      if (Date.now() - lastActivityRef.current >= INACTIVITY_LOGOUT_MS) {
        logout();
      }
    }, IDLE_CHECK_MS);

    return () => {
      activityEvents.forEach((ev) => window.removeEventListener(ev, bump));
      clearInterval(interval);
    };
  }, [employee, logout]);

  return (
    <AuthContext.Provider
      value={{
        employee,
        loading,
        login,
        logout,
        reload: loadMe,
        registerActivity,
        beginSessionHold,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
