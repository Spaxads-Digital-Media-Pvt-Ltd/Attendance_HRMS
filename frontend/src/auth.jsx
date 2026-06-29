import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getToken, setToken } from './api.js';

const AuthContext = createContext(null);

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
    return employee;
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setEmployee(null);
  }, []);

  return (
    <AuthContext.Provider value={{ employee, loading, login, logout, reload: loadMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
