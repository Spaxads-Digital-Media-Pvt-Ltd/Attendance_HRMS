import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { PORTAL } from '../portal.js';

const PORTAL_TITLE = {
  admin: 'Admin Login',
  employee: 'Employee Login',
  all: 'Employee Login',
};

export default function Login() {
  const { employee, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (employee) {
    navigate('/', { replace: true });
  }

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="center auth-bg">
      <form className="card login-card" onSubmit={onSubmit}>
        <div className="login-brand">
          <img
            src="/logo.png"
            className="login-logo"
            alt="Spaxads"
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = '/favicon.svg';
            }}
          />
          <div className="login-company">Spaxads Digital Media Pvt Ltd</div>
        </div>
        <h1>{PORTAL_TITLE[PORTAL]}</h1>
        <p className="login-subtitle">Sign in to continue</p>
        {error && <div className="alert alert-error">{error}</div>}
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <button className="btn btn-primary" type="submit" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
