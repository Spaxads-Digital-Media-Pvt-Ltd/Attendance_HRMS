import { useCallback, useEffect, useState } from 'react';
import { api, getToken } from '../../api.js';

function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function timeAgo(iso) {
  if (!iso) return 'Never';
  const diff = Date.now() - new Date(iso).getTime();
  const day = 86400000;
  if (diff < 3600000) return 'Just now';
  if (diff < day) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / day)}d ago`;
}

const STATUS_LABEL = {
  completed: { text: '✅ Yes', cls: 'badge-success' },
  in_progress: { text: '❌ No', cls: 'badge-warn' },
  not_started: { text: '❌ No', cls: '' },
};

export default function VideoAnalytics({ videoId, onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [department, setDepartment] = useState('');
  const [status, setStatus] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams();
      if (department) params.set('department', department);
      if (status) params.set('status', status);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const res = await api(`/training/analytics/${videoId}?${params.toString()}`);
      setData(res);
    } catch (err) {
      setError(err.message);
    }
  }, [videoId, department, status, from, to]);

  useEffect(() => {
    load();
  }, [load]);

  async function exportCsv() {
    const params = new URLSearchParams();
    if (department) params.set('department', department);
    if (status) params.set('status', status);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const res = await fetch(`/api/training/analytics/${videoId}/export?${params.toString()}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) {
      setError('Export failed.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `training_${videoId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Departments present in the current data, for the filter dropdown.
  const deptOptions = data
    ? [...new Set(data.rows.map((r) => r.department).filter(Boolean))].sort()
    : [];

  return (
    <section className="card">
      <div className="list-head">
        <button className="btn btn-sm btn-ghost" onClick={onBack}>
          ← Back to videos
        </button>
        <button className="btn btn-primary btn-sm" onClick={exportCsv}>
          Export CSV
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {!data ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <h2 style={{ marginTop: 8 }}>{data.video.title}</h2>

          <div className="stat-row">
            <div className="stat-card">
              <div className="stat-num">{data.summary.total_assigned}</div>
              <div className="stat-label">Total Assigned</div>
            </div>
            <div className="stat-card stat-success">
              <div className="stat-num">
                {data.summary.completed}
                {data.summary.total_assigned > 0 && (
                  <span className="stat-pct">
                    {' '}
                    ({Math.round((data.summary.completed / data.summary.total_assigned) * 100)}%)
                  </span>
                )}
              </div>
              <div className="stat-label">Completed</div>
            </div>
            <div className="stat-card stat-warn">
              <div className="stat-num">{data.summary.in_progress}</div>
              <div className="stat-label">In Progress</div>
            </div>
            <div className="stat-card">
              <div className="stat-num">{data.summary.not_started}</div>
              <div className="stat-label">Not Started</div>
            </div>
          </div>

          <div className="filter-row">
            <label>
              Department
              <select value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="">All</option>
                {deptOptions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="all">All</option>
                <option value="completed">Completed</option>
                <option value="in_progress">In Progress</option>
                <option value="not_started">Not Started</option>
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
          </div>

          <table className="table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Department</th>
                <th>Watch Time</th>
                <th>% Watched</th>
                <th>Completed?</th>
                <th>Last Watched</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    No employees match these filters.
                  </td>
                </tr>
              ) : (
                data.rows.map((r) => {
                  const sl = STATUS_LABEL[r.status] || STATUS_LABEL.not_started;
                  return (
                    <tr key={r.employee_id}>
                      <td>{r.name}</td>
                      <td>{r.department || <span className="muted">—</span>}</td>
                      <td>{fmtDuration(r.watch_seconds)}</td>
                      <td>{Math.round(r.percent_watched)}%</td>
                      <td>
                        <span className={`badge ${sl.cls}`}>{sl.text}</span>
                      </td>
                      <td>{timeAgo(r.last_watched_at)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
