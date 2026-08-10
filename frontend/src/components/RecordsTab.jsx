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

function formatTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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

// Groups raw sessions into one row per employee per day — the number that
// actually matters for payroll: total time logged in that day, regardless of
// how many check-in/out sessions it took.
function buildDailySummary(records) {
  const map = new Map();
  const now = Date.now();
  for (const r of records) {
    const key = `${r.employee_id}|${r.date}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        employee_id: r.employee_id,
        name: r.employees?.name || '—',
        emp_id: r.employees?.emp_id || '—',
        date: r.date,
        sessions: 0,
        totalSeconds: 0,
        firstCheckIn: null,
        lastCheckOut: null,
        active: false,
      });
    }
    const g = map.get(key);
    g.sessions += 1;
    if (!g.firstCheckIn || new Date(r.check_in_at) < new Date(g.firstCheckIn)) {
      g.firstCheckIn = r.check_in_at;
    }
    if (r.check_out_at) {
      g.totalSeconds += r.duration_seconds || 0;
      if (!g.lastCheckOut || new Date(r.check_out_at) > new Date(g.lastCheckOut)) {
        g.lastCheckOut = r.check_out_at;
      }
    } else {
      g.active = true;
      g.totalSeconds += Math.max(0, Math.floor((now - new Date(r.check_in_at).getTime()) / 1000));
    }
  }
  return [...map.values()].sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : a.name.localeCompare(b.name)
  );
}

function csvCell(v) {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

function downloadCsv(summary, from, to) {
  const header = [
    'Date', 'Employee', 'Emp ID', 'Sessions',
    'First Check-In', 'Last Check-Out', 'Total Duration (HH:MM:SS)', 'Status',
  ];
  const rows = summary.map((g) => [
    g.date,
    g.name,
    g.emp_id,
    g.sessions,
    g.firstCheckIn ? formatDateTime(g.firstCheckIn) : '',
    g.active ? 'In progress' : g.lastCheckOut ? formatDateTime(g.lastCheckOut) : '',
    formatHMS(g.totalSeconds),
    g.totalSeconds >= NINE_HOURS ? '9h+' : 'Under 9h',
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `attendance_${from}_to_${to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function RecordsTab() {
  const today = ymd(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [employeeId, setEmployeeId] = useState('all');
  const [employees, setEmployees] = useState([]);
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/admin/employees')
      .then(({ employees }) => setEmployees(employees.filter((e) => e.role !== 'admin')))
      .catch(() => {});
  }, []);

  const load = useCallback(async (override) => {
    const f = override?.from ?? from;
    const t = override?.to ?? to;
    const emp = override?.employeeId ?? employeeId;
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (f) params.set('from', f);
      if (t) params.set('to', t);
      if (emp && emp !== 'all') params.set('employee_id', emp);
      const { records } = await api(`/admin/attendance?${params.toString()}`);
      setRecords(records);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, employeeId]);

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

  const summary = buildDailySummary(records);

  // Per-employee stats, shown only when a single employee is selected.
  const singleStats =
    employeeId !== 'all' && summary.length > 0
      ? {
          days: summary.length,
          totalSeconds: summary.reduce((s, g) => s + g.totalSeconds, 0),
          daysMet9h: summary.filter((g) => g.totalSeconds >= NINE_HOURS).length,
        }
      : null;

  return (
    <section className="card">
      <div className="list-head">
        <h2 style={{ margin: 0 }}>Attendance Records</h2>
        <button
          className="btn btn-sm"
          onClick={() => downloadCsv(summary, from, to)}
          disabled={summary.length === 0}
        >
          Export CSV
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      <div className="preset-row">
        <button className={`chip ${activePreset === 'today' ? 'chip-active' : ''}`} onClick={() => preset('today')}>Today</button>
        <button className={`chip ${activePreset === 'yesterday' ? 'chip-active' : ''}`} onClick={() => preset('yesterday')}>Yesterday</button>
        <button className="chip" onClick={() => preset('week')}>Last 7 days</button>
        <button className="chip" onClick={() => preset('month')}>This month</button>
      </div>

      <div className="filters">
        <label>
          Employee
          <select
            value={employeeId}
            onChange={(e) => {
              setEmployeeId(e.target.value);
              load({ employeeId: e.target.value });
            }}
          >
            <option value="all">All Employees</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.name} — {emp.emp_id}
              </option>
            ))}
          </select>
        </label>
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

      {singleStats && (
        <div className="stat-row">
          <div className="stat-tile">
            <span className="stat-value">{singleStats.days}</span>
            <span className="stat-label">Days present</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value mono">{formatHMS(singleStats.totalSeconds)}</span>
            <span className="stat-label">Total time (range)</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value mono">{formatHMS(singleStats.totalSeconds / singleStats.days)}</span>
            <span className="stat-label">Avg / day</span>
          </div>
          <div className="stat-tile">
            <span className="stat-value">{singleStats.daysMet9h} / {singleStats.days}</span>
            <span className="stat-label">Days ≥ 9h</span>
          </div>
        </div>
      )}

      <h3 style={{ margin: '18px 0 8px' }}>Daily Summary</h3>
      <div style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Employee</th>
              <th>Emp ID</th>
              <th>Sessions</th>
              <th>First In</th>
              <th>Last Out</th>
              <th>Total Time</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {summary.length === 0 ? (
              <tr>
                <td colSpan={8} className="muted">
                  {busy ? 'Loading…' : 'No records for this range.'}
                </td>
              </tr>
            ) : (
              summary.map((g) => (
                <tr key={g.key}>
                  <td>{g.date}</td>
                  <td>{g.name}</td>
                  <td>{g.emp_id}</td>
                  <td>{g.sessions}</td>
                  <td>{formatTime(g.firstCheckIn)}</td>
                  <td>{g.active ? <span className="badge st-in">in progress</span> : formatTime(g.lastCheckOut)}</td>
                  <td className="mono">{formatHMS(g.totalSeconds)}</td>
                  <td>
                    <span className={`badge ${g.totalSeconds >= NINE_HOURS ? 'st-out-done' : 'st-out-short'}`}>
                      {g.totalSeconds >= NINE_HOURS ? '9h ✓' : 'under 9h'}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <h3 style={{ margin: '22px 0 8px' }}>Session Details</h3>
      <p className="muted" style={{ marginTop: 0 }}>
        Every individual check-in / check-out pair (multiple rows per day if an
        employee checked in more than once).
      </p>
      <div style={{ overflowX: 'auto' }}>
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
      </div>
    </section>
  );
}
