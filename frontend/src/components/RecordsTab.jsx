import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';

function formatHMS(totalSeconds) {
  if (totalSeconds == null) return '—';
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}

const NINE_HOURS = 32400;

// Colour the status like the dashboard: checked in -> green; checked out ->
// green if the session reached 9h, otherwise red (outlined to mark "finished").
function statusBadge(r) {
  if (r.status === 'checked_in') return { cls: 'st-in', label: 'Checked in' };
  const met = (r.duration_seconds || 0) >= NINE_HOURS;
  return met
    ? { cls: 'st-out-done', label: 'Checked out · 9h ✓' }
    : { cls: 'st-out-short', label: 'Checked out · under 9h' };
}

function ymd(d) {
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d - tz).toISOString().slice(0, 10);
}

export default function RecordsTab() {
  const today = ymd(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (range) => {
    const f = range?.from ?? from;
    const t = range?.to ?? to;
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (f) params.set('from', f);
      if (t) params.set('to', t);
      const { records } = await api(`/admin/attendance?${params.toString()}`);
      setRecords(records);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function preset(kind) {
    const now = new Date();
    let f = ymd(now);
    let t = ymd(now);
    if (kind === 'yesterday') {
      const y = new Date(now);
      y.setDate(now.getDate() - 1);
      f = ymd(y);
      t = ymd(y);
    } else if (kind === 'week') {
      const w = new Date(now);
      w.setDate(now.getDate() - 6);
      f = ymd(w);
    } else if (kind === 'month') {
      const m = new Date(now.getFullYear(), now.getMonth(), 1);
      f = ymd(m);
    }
    setFrom(f);
    setTo(t);
    load({ from: f, to: t });
  }

  const activePreset =
    from === to && from === today
      ? 'today'
      : (() => {
          const y = new Date();
          y.setDate(y.getDate() - 1);
          return from === to && from === ymd(y) ? 'yesterday' : '';
        })();

  return (
    <section className="card">
      <h2>Attendance Records</h2>
      {error && <div className="alert alert-error">{error}</div>}

      <div className="preset-row">
        <button className={`chip ${activePreset === 'today' ? 'chip-active' : ''}`} onClick={() => preset('today')}>Today</button>
        <button className={`chip ${activePreset === 'yesterday' ? 'chip-active' : ''}`} onClick={() => preset('yesterday')}>Yesterday</button>
        <button className="chip" onClick={() => preset('week')}>Last 7 days</button>
        <button className="chip" onClick={() => preset('month')}>This month</button>
      </div>

      <div className="filters">
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button className="btn btn-primary" onClick={() => load()} disabled={busy}>
          {busy ? 'Loading…' : 'Apply'}
        </button>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Employee</th>
            <th>Emp ID</th>
            <th>Date</th>
            <th>Check In</th>
            <th>Check Out</th>
            <th>Duration</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {records.length === 0 ? (
            <tr>
              <td colSpan={7} className="muted">
                No records for this range.
              </td>
            </tr>
          ) : (
            records.map((r) => {
              const sb = statusBadge(r);
              return (
                <tr key={r.id}>
                  <td>{r.employees?.name || '—'}</td>
                  <td>{r.employees?.emp_id || '—'}</td>
                  <td>{r.date}</td>
                  <td>{formatDateTime(r.check_in_at)}</td>
                  <td>{formatDateTime(r.check_out_at)}</td>
                  <td>{formatHMS(r.duration_seconds)}</td>
                  <td>
                    <span className={`badge ${sb.cls}`}>{sb.label}</span>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </section>
  );
}
