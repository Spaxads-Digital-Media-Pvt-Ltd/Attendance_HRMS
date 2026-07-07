import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import VideoUploadForm from './VideoUploadForm.jsx';
import VideoAnalytics from './VideoAnalytics.jsx';

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString();
}

export default function AdminTrainingTab() {
  const [videos, setVideos] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [analyticsId, setAnalyticsId] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const { videos } = await api('/training/videos');
      setVideos(videos);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function onDelete(video) {
    if (!confirm(`Delete "${video.title}"? This removes the file and all progress.`)) return;
    setError('');
    try {
      await api(`/training/videos/${video.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleArchive(video) {
    setError('');
    try {
      await api(`/training/videos/${video.id}`, {
        method: 'PUT',
        body: { is_active: !video.is_active },
      });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  function onUploaded(res) {
    setShowUpload(false);
    setNotice(`Uploaded and assigned to ${res.assigned} employee(s).`);
    load();
  }

  if (analyticsId) {
    return <VideoAnalytics videoId={analyticsId} onBack={() => setAnalyticsId(null)} />;
  }

  return (
    <>
      <section className="card">
        <div className="list-head">
          <h2 style={{ margin: 0 }}>Training Videos ({videos.length})</h2>
          <button className="btn btn-primary" onClick={() => setShowUpload(true)}>
            + Upload Video
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}

        <table className="table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Uploaded</th>
              <th>Assigned</th>
              <th>Completions</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {videos.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">
                  No videos yet. Click “+ Upload Video”.
                </td>
              </tr>
            ) : (
              videos.map((v) => (
                <tr key={v.id}>
                  <td>{v.title}</td>
                  <td>{fmtDate(v.created_at)}</td>
                  <td>{v.assigned_count}</td>
                  <td>
                    {v.completed_count}/{v.assigned_count}{' '}
                    {v.assigned_count > 0 && (
                      <span className="muted">
                        ({Math.round((v.completed_count / v.assigned_count) * 100)}%)
                      </span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${v.is_active ? 'badge-success' : ''}`}>
                      {v.is_active ? 'Active' : 'Archived'}
                    </span>
                  </td>
                  <td className="row-actions">
                    <button className="btn btn-sm" onClick={() => setAnalyticsId(v.id)}>
                      Analytics
                    </button>
                    <button className="btn btn-sm" onClick={() => toggleArchive(v)}>
                      {v.is_active ? 'Archive' : 'Unarchive'}
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => onDelete(v)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {showUpload && (
        <div className="modal-overlay" onClick={() => setShowUpload(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 style={{ margin: 0 }}>Upload Training Video</h2>
              <button
                className="modal-close"
                onClick={() => setShowUpload(false)}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <VideoUploadForm onDone={onUploaded} onCancel={() => setShowUpload(false)} />
          </div>
        </div>
      )}
    </>
  );
}
