import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '../api.js';
import { getPublicIp } from '../publicIp.js';

const NINE_HOURS_SECONDS = 32400; // 9 * 60 * 60

function formatHMS(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function Dashboard() {
  const [active, setActive] = useState(null); // open session or null
  const [sessions, setSessions] = useState([]); // today's sessions
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  // Offset between server clock and this browser, so the timer stays accurate
  // even if the local clock is skewed. (serverNow - clientNow) in ms.
  const clockOffsetRef = useRef(0);
  const tickRef = useRef(null);

  const computeElapsed = useCallback((session) => {
    if (!session) return 0;
    const now = Date.now() + clockOffsetRef.current;
    return Math.max(0, Math.floor((now - new Date(session.check_in_at).getTime()) / 1000));
  }, []);

  const loadState = useCallback(async () => {
    setError('');
    try {
      const [{ active, serverTime }, { sessions }] = await Promise.all([
        api('/attendance/status'),
        api('/attendance/today'),
      ]);
      if (serverTime) {
        clockOffsetRef.current = new Date(serverTime).getTime() - Date.now();
      }
      setActive(active);
      setSessions(sessions);
      setElapsed(active ? computeElapsed(active) : 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [computeElapsed]);

  useEffect(() => {
    loadState();
  }, [loadState]);

  // Re-sync with the server periodically so changes made elsewhere (e.g. an
  // admin checking this employee out) are reflected here without a manual reload.
  useEffect(() => {
    const t = setInterval(() => {
      loadState();
    }, 15000);
    return () => clearInterval(t);
  }, [loadState]);

  // Drive the live timer once per second while checked in.
  useEffect(() => {
    if (!active) {
      if (tickRef.current) clearInterval(tickRef.current);
      return;
    }
    setElapsed(computeElapsed(active));
    tickRef.current = setInterval(() => {
      setElapsed(computeElapsed(active));
    }, 1000);
    return () => clearInterval(tickRef.current);
  }, [active, computeElapsed]);

  async function handleCheckIn() {
    setBusy(true);
    setError('');
    try {
      const client_ip = await getPublicIp();
      await api('/attendance/check-in', { method: 'POST', body: { client_ip } });
      await loadState();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckOut() {
    setBusy(true);
    setError('');
    try {
      const client_ip = await getPublicIp();
      await api('/attendance/check-out', { method: 'POST', body: { client_ip } });
      await loadState();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const reachedGoal = elapsed >= NINE_HOURS_SECONDS;
  const isCheckedIn = Boolean(active);

  if (loading) return <div className="center muted">Loading…</div>;

  return (
    <div className="dashboard">
      {error && <div className="alert alert-error">{error}</div>}

      <section className="card timer-card">
        <div className="timer-label">
          {isCheckedIn ? 'Currently checked in' : 'Not checked in'}
        </div>
        <div
          className={`timer ${reachedGoal ? 'timer-green' : 'timer-red'}`}
          aria-live="polite"
        >
          {formatHMS(elapsed)}
        </div>
        {isCheckedIn && (
          <div className="muted timer-since">
            Since {formatTime(active.check_in_at)}
            {!reachedGoal && ' · goal: 09:00:00'}
            {reachedGoal && ' · 9-hour goal reached 🎉'}
          </div>
        )}

        <div className="btn-row">
          <button
            className="btn btn-primary"
            onClick={handleCheckIn}
            disabled={busy || isCheckedIn}
          >
            Check In
          </button>
          <button
            className="btn btn-danger"
            onClick={handleCheckOut}
            disabled={busy || !isCheckedIn}
          >
            Check Out
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Today's History</h2>
        {sessions.length === 0 ? (
          <p className="muted">No sessions yet today.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Check In</th>
                <th>Check Out</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td>{formatTime(s.check_in_at)}</td>
                  <td>{s.check_out_at ? formatTime(s.check_out_at) : <span className="badge">in progress</span>}</td>
                  <td>
                    {s.duration_seconds != null
                      ? formatHMS(s.duration_seconds)
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
