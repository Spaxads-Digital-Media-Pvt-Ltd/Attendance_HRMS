import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';

function formatHMS(totalSeconds) {
  if (totalSeconds == null) return '00:00:00';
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
  });
}

const NINE_HOURS = 32400; // 9 * 60 * 60

// Colour logic for the status badge:
//   checked in (active)      -> solid green
//   not checked in (absent)  -> solid red
//   checked out, 9h done     -> outlined green  (distinct from active)
//   checked out, under 9h    -> outlined red    (distinct from absent)
function statusBadge(row) {
  if (row.status === 'checked_in') {
    return { cls: 'st-in', label: 'Checked in' };
  }
  if (row.status === 'absent') {
    return { cls: 'st-absent', label: 'Not checked in' };
  }
  const met = (row.total_seconds || 0) >= NINE_HOURS;
  return met
    ? { cls: 'st-out-done', label: 'Checked out · 9h ✓' }
    : { cls: 'st-out-short', label: 'Checked out · under 9h' };
}

export default function TodayTab() {
  const [date, setDate] = useState('');
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError('');
    try {
      const { date, rows } = await api('/admin/today');
      setDate(date);
      setRows(rows);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Refresh every 60s so live "hours so far" stays current — but only while the
  // tab is visible. A backgrounded tab stops polling and refreshes once on return.
  useEffect(() => {
    load();
    let timer = null;
    const start = () => {
      if (!timer) timer = setInterval(load, 60000);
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
        load();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  const present = rows.filter((r) => r.status !== 'absent').length;

  return (
    <section className="card">
      <div className="filters" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>
          Today's Status {date && <span className="muted">· {date}</span>}
        </h2>
        <button className="btn btn-sm" onClick={load}>
          Refresh
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {!loading && (
        <p className="muted">
          {present} of {rows.length} checked in today.
        </p>
      )}

      <table className="table">
        <thead>
          <tr>
            <th>Employee</th>
            <th>Emp ID</th>
            <th>Status</th>
            <th>First Check In</th>
            <th>Hours Today</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5} className="muted">
                {loading ? 'Loading…' : 'No employees yet.'}
              </td>
            </tr>
          ) : (
            rows.map((r) => {
              const sb = statusBadge(r);
              return (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.emp_id}</td>
                  <td>
                    <span className={`badge ${sb.cls}`}>{sb.label}</span>
                  </td>
                  <td>{formatTime(r.first_check_in_at)}</td>
                  <td className="mono">{formatHMS(r.total_seconds)}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </section>
  );
}
