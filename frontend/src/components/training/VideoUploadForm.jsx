import { useEffect, useRef, useState } from 'react';
import { api, apiUpload } from '../../api.js';

const ACCEPTED = ['video/mp4', 'video/webm', 'video/quicktime'];
const ACCEPT_ATTR = '.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime';

// Extracts the duration (seconds) and a first-frame JPEG thumbnail from a video
// File, entirely client-side (no server ffmpeg needed).
function probeVideo(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.src = url;

    const cleanup = () => URL.revokeObjectURL(url);

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : null;
      // Seek a little in to avoid a black first frame.
      const t = duration ? Math.min(1, duration / 2) : 0;
      video.currentTime = t;
    };
    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 320;
        canvas.height = video.videoHeight || 180;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            cleanup();
            resolve({ duration: video.duration || null, thumbnail: blob });
          },
          'image/jpeg',
          0.8
        );
      } catch {
        cleanup();
        resolve({ duration: video.duration || null, thumbnail: null });
      }
    };
    video.onerror = () => {
      cleanup();
      resolve({ duration: null, thumbnail: null });
    };
  });
}

// Masks free typing into dd/mm/yy as the user types (digits only, auto slashes).
function maskDdMmYy(raw) {
  const d = raw.replace(/\D/g, '').slice(0, 6); // ddmmyy
  if (d.length > 4) return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
  if (d.length > 2) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return d;
}

// Converts a dd/mm/yy string to an ISO YYYY-MM-DD date, or null if invalid.
// 2-digit year is interpreted as 20yy. Rejects impossible dates (e.g. 31/02).
function ddmmyyToIso(value) {
  const m = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(value);
  if (!m) return null;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const year = 2000 + Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const dt = new Date(Date.UTC(year, mm - 1, dd));
  if (dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return null;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

export default function VideoUploadForm({ onDone, onCancel }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [assignType, setAssignType] = useState('all');
  const [departments, setDepartments] = useState([]);
  const [selectedDepts, setSelectedDepts] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [selectedEmps, setSelectedEmps] = useState([]);

  const [file, setFile] = useState(null);
  const [meta, setMeta] = useState(null); // { duration, thumbnail }
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        const { employees } = await api('/admin/employees');
        const staff = employees.filter((e) => e.role !== 'admin');
        setEmployees(staff);
        setDepartments([...new Set(staff.map((e) => e.department).filter(Boolean))].sort());
      } catch (err) {
        setError(err.message);
      }
    })();
  }, []);

  async function acceptFile(f) {
    setError('');
    if (!f) return;
    if (!ACCEPTED.includes(f.type)) {
      setError('Unsupported format. Use MP4, WebM or MOV.');
      return;
    }
    setFile(f);
    setMeta(null);
    const probed = await probeVideo(f);
    setMeta(probed);
  }

  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    acceptFile(e.dataTransfer.files?.[0]);
  }

  function toggle(list, setList, value) {
    setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    if (!title.trim()) return setError('Title is required.');
    if (!file) return setError('Please choose a video file.');
    if (assignType === 'department' && selectedDepts.length === 0)
      return setError('Select at least one department.');
    if (assignType === 'employees' && selectedEmps.length === 0)
      return setError('Select at least one employee.');

    // Validate + convert dd/mm/yy -> ISO for the backend.
    let dueIso = null;
    if (dueDate) {
      dueIso = ddmmyyToIso(dueDate);
      if (!dueIso) return setError('Due date must be a valid date in dd/mm/yy format.');
    }

    const assign =
      assignType === 'department'
        ? { type: 'department', departments: selectedDepts }
        : assignType === 'employees'
        ? { type: 'employees', employeeIds: selectedEmps }
        : { type: 'all' };

    const fd = new FormData();
    fd.append('video', file);
    if (meta?.thumbnail) fd.append('thumbnail', meta.thumbnail, 'thumbnail.jpg');
    fd.append('title', title.trim());
    fd.append('description', description);
    if (dueIso) fd.append('due_date', dueIso);
    if (meta?.duration) fd.append('duration_seconds', String(Math.round(meta.duration)));
    fd.append('assign', JSON.stringify(assign));

    setBusy(true);
    setProgress(0);
    try {
      const res = await apiUpload('/training/videos/upload', fd, {
        onProgress: setProgress,
      });
      onDone?.(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="form">
      {error && <div className="alert alert-error">{error}</div>}

      <label>
        Video Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <label>
        Description <span className="muted">(optional)</span>
        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>

      <label>
        Assign To
        <select value={assignType} onChange={(e) => setAssignType(e.target.value)}>
          <option value="all">All Employees</option>
          <option value="employees">Specific Employee(s)</option>
        </select>
      </label>

      {assignType === 'department' && (
        <div className="chip-select">
          {departments.length === 0 && (
            <span className="muted">No departments set on employees yet.</span>
          )}
          {departments.map((d) => (
            <label key={d} className={`chip ${selectedDepts.includes(d) ? 'chip-on' : ''}`}>
              <input
                type="checkbox"
                checked={selectedDepts.includes(d)}
                onChange={() => toggle(selectedDepts, setSelectedDepts, d)}
              />
              {d}
            </label>
          ))}
        </div>
      )}

      {assignType === 'employees' && (
        <div className="chip-select chip-select-scroll">
          {employees.map((emp) => (
            <label key={emp.id} className={`chip ${selectedEmps.includes(emp.id) ? 'chip-on' : ''}`}>
              <input
                type="checkbox"
                checked={selectedEmps.includes(emp.id)}
                onChange={() => toggle(selectedEmps, setSelectedEmps, emp.id)}
              />
              <span className="chip-label">
                {emp.name}
                {emp.emp_id ? ` (${emp.emp_id})` : ''}
              </span>
            </label>
          ))}
        </div>
      )}

      <label>
        Due Date <span className="muted">(optional, dd/mm/yy)</span>
        <input
          type="text"
          inputMode="numeric"
          placeholder="dd/mm/yy"
          maxLength={8}
          value={dueDate}
          onChange={(e) => setDueDate(maskDdMmYy(e.target.value))}
        />
      </label>

      <div
        className={`dropzone ${dragOver ? 'dropzone-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          hidden
          onChange={(e) => acceptFile(e.target.files?.[0])}
        />
        {file ? (
          <div className="dropzone-file">
            <strong>{file.name}</strong>
            <span className="muted">
              {(file.size / (1024 * 1024)).toFixed(1)} MB
              {meta?.duration ? ` · ${Math.round(meta.duration)}s` : ''}
              {meta && !meta.thumbnail ? ' · thumbnail unavailable' : ''}
            </span>
          </div>
        ) : (
          <div className="muted">
            Drag &amp; drop a video here, or click to browse (MP4, WebM, MOV)
          </div>
        )}
      </div>

      {busy && (
        <div className="progress">
          <div className="progress-bar" style={{ width: `${progress}%` }} />
          <span className="progress-label">{progress}%</span>
        </div>
      )}

      <div className="btn-row">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? `Uploading… ${progress}%` : 'Upload & Assign'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
