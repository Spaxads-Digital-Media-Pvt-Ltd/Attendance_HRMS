import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

// Shown on first login when the account still has the admin-provided password.
export default function SetPassword() {
  const { employee, reload, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await api('/auth/set-password', {
        method: 'POST',
        body: { new_password: password },
      });
      // Refresh the profile so must_change_password becomes false and the app
      // routes through to the dashboard / admin panel.
      await reload();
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
        <h1>Set your password</h1>
        <p className="muted">
          Welcome{employee ? `, ${employee.name}` : ''}! For security, please
          create your own password before continuing.
        </p>
        {error && <div className="alert alert-error">{error}</div>}
        <label>
          New password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        <label>
          Confirm new password
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        <button className="btn btn-primary" type="submit" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save password & continue'}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={logout}
          style={{ marginTop: 8 }}
        >
          Log out
        </button>
      </form>
    </div>
  );
}
