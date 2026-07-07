import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '../api.js';
import { getPublicIp } from '../publicIp.js';
import { useAuth } from '../auth.jsx';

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
  const { employee } = useAuth();
  const [active, setActive] = useState(null); // open session or null
  const [sessions, setSessions] = useState([]); // today's sessions
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  // Whether the IP captured at login matches the office allowlist. Starts true
  // (optimistic) and is confirmed against the server; WFH employees are exempt.
  const [ipAllowed, setIpAllowed] = useState(true);
  const [ipMessage, setIpMessage] = useState('');

  // Offset between server clock and this browser, so the timer stays accurate
  // even if the local clock is skewed. (serverNow - clientNow) in ms.
  const clockOffsetRef = useRef(0);
  const tickRef = useRef(null);
  // Id of the currently open session, so a lightweight re-sync can tell whether
  // anything actually changed before doing a full reload.
  const activeIdRef = useRef(null);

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
      activeIdRef.current = active?.id || null;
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

  // Match the employee's CURRENT public IP against the office allowlist. WFH
  // employees are exempt (the server lets them check in from anywhere). This is
  // just the button gate — the server re-checks the live IP on every check-in/out.
  useEffect(() => {
    if (employee?.work_from_home) {
      setIpAllowed(true);
      setIpMessage('');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const ip = await getPublicIp();
        const { enforced, ok, clientIp } = await api(
          `/attendance/ip-status?ip=${encodeURIComponent(ip || '')}`
        );
        if (cancelled) return;
        if (!enforced || ok) {
          setIpAllowed(true);
          setIpMessage('');
        } else {
          setIpAllowed(false);
          setIpMessage(
            `Your current IP (${clientIp || 'unknown'}) is not the office network, so check-in/out is disabled. Connect to the office network, or ask an admin to enable Work From Home.`
          );
        }
      } catch {
        // On error, don't block the UI — the server still enforces the rule.
        if (!cancelled) setIpAllowed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [employee]);

  // Lightweight periodic re-sync. The timer itself ticks locally, so we only
  // need to catch changes made elsewhere (e.g. an admin checking this employee
  // out). We fetch just /status (one request) and only do a full reload — to
  // refresh today's history — when the open session actually changed.
  const resync = useCallback(async () => {
    try {
      const { active, serverTime } = await api('/attendance/status');
      if (serverTime) {
        clockOffsetRef.current = new Date(serverTime).getTime() - Date.now();
      }
      const newId = active?.id || null;
      if (newId !== activeIdRef.current) {
        activeIdRef.current = newId;
        setActive(active);
        setElapsed(active ? computeElapsed(active) : 0);
        const { sessions } = await api('/attendance/today');
        setSessions(sessions);
      }
    } catch {
      // Ignore transient errors; the next tick will retry.
    }
  }, [computeElapsed]);

  // Poll every 60s, and only while the tab is visible — a backgrounded tab
  // stops polling entirely and re-syncs once when the user returns.
  useEffect(() => {
    let timer = null;
    const start = () => {
      if (!timer) timer = setInterval(resync, 60000);
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else {
        resync();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [resync]);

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
      // Always match the CURRENT public IP against the office allowlist.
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
      {!ipAllowed && ipMessage && <div className="alert alert-error">{ipMessage}</div>}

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
            disabled={busy || isCheckedIn || !ipAllowed}
          >
            Check In
          </button>
          <button
            className="btn btn-danger"
            onClick={handleCheckOut}
            disabled={busy || !isCheckedIn || !ipAllowed}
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
