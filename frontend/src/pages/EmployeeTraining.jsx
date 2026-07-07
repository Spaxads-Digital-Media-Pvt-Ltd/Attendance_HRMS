import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import LockedVideoPlayer from '../components/training/LockedVideoPlayer.jsx';

function fmtDuration(seconds) {
  if (!seconds) return '';
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function statusOf(v) {
  const p = v.progress;
  if (p?.is_completed) return { label: 'Completed', cls: 'badge-success' };
  if (p && p.max_watched_seconds > 0) return { label: 'In Progress', cls: 'badge-warn' };
  return { label: 'Pending', cls: '' };
}

function VideoCard({ video, onWatch }) {
  const st = statusOf(video);
  const pct = video.progress ? Math.round(video.progress.percent_watched || 0) : 0;
  return (
    <div className="video-card">
      <div className="video-thumb" onClick={() => onWatch(video)}>
        {video.thumbnail_url ? (
          <img src={video.thumbnail_url} alt="" />
        ) : (
          <div className="video-thumb-placeholder">▶</div>
        )}
        {video.duration_seconds ? (
          <span className="video-duration">{fmtDuration(video.duration_seconds)}</span>
        ) : null}
      </div>
      <div className="video-card-body">
        <div className="video-card-head">
          <h3>{video.title}</h3>
          <span className={`badge ${st.cls}`}>{st.label}</span>
        </div>
        {video.due_date && (
          <div className="muted">Due {new Date(video.due_date).toLocaleDateString()}</div>
        )}
        {pct > 0 && !video.progress?.is_completed && (
          <div className="mini-progress">
            <div className="mini-progress-bar" style={{ width: `${pct}%` }} />
          </div>
        )}
        <button className="btn btn-primary btn-sm" onClick={() => onWatch(video)}>
          {st.label === 'Completed' ? 'Rewatch' : st.label === 'In Progress' ? 'Resume' : 'Watch Now'}
        </button>
      </div>
    </div>
  );
}

export default function EmployeeTraining() {
  const [videos, setVideos] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(null); // { video, playbackUrl, progress, unrestricted }

  const load = useCallback(async () => {
    setError('');
    try {
      const { videos } = await api('/training/videos/assigned');
      setVideos(videos);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function watch(video) {
    setError('');
    try {
      const data = await api(`/training/videos/${video.id}/play`);
      setPlaying(data);
    } catch (err) {
      setError(err.message);
    }
  }

  function closePlayer() {
    setPlaying(null);
    load(); // refresh statuses/progress
  }

  if (loading) return <div className="center muted">Loading…</div>;

  if (playing) {
    return (
      <div className="training-player-page">
        <button className="btn btn-ghost btn-sm" onClick={closePlayer}>
          ← Back to my videos
        </button>
        <h1>{playing.video.title}</h1>
        {playing.video.description && <p className="muted">{playing.video.description}</p>}
        <LockedVideoPlayer
          video={playing.video}
          playbackUrl={playing.playbackUrl}
          initialProgress={playing.progress}
          unrestricted={playing.unrestricted}
        />
      </div>
    );
  }

  const pending = videos.filter((v) => !v.progress?.is_completed);
  const completed = videos.filter((v) => v.progress?.is_completed);

  return (
    <div className="training-page">
      <h1>Training Videos</h1>
      {error && <div className="alert alert-error">{error}</div>}

      {videos.length === 0 && <p className="muted">No training videos assigned to you yet.</p>}

      {pending.length > 0 && (
        <section>
          <h2>Pending ({pending.length})</h2>
          <div className="video-grid">
            {pending.map((v) => (
              <VideoCard key={v.id} video={v} onWatch={watch} />
            ))}
          </div>
        </section>
      )}

      {completed.length > 0 && (
        <section>
          <h2>Completed ({completed.length})</h2>
          <div className="video-grid">
            {completed.map((v) => (
              <VideoCard key={v.id} video={v} onWatch={watch} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
