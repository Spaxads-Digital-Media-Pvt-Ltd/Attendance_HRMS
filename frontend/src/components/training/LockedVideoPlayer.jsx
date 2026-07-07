import { useCallback, useEffect, useRef, useState } from 'react';
import { getToken } from '../../api.js';
import { useAuth } from '../../auth.jsx';

const EMPLOYEE_SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5];
const ADMIN_SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
const MAX_EMPLOYEE_RATE = 1.5;
const HEARTBEAT_MS = 10000; // save progress every 10s
const COMPLETION_THRESHOLD = 0.95;
const CHANNEL = 'hrms-training-video';

function fmt(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

// Posts a progress heartbeat. Uses keepalive so it still fires during page
// unload. currentUser admins are skipped server-side.
function postProgress(body, keepalive = false) {
  return fetch('/api/training/progress/update', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getToken()}`,
    },
    body: JSON.stringify(body),
    keepalive,
  });
}

export default function LockedVideoPlayer({ video, playbackUrl, initialProgress, unrestricted }) {
  const { beginSessionHold, registerActivity } = useAuth();
  const videoRef = useRef(null);
  const maxWatchedRef = useRef(initialProgress?.max_watched_seconds || 0);
  const releaseHoldRef = useRef(null);
  const localKey = `training_resume_${video.id}`;

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(video.duration_seconds || 0);
  const [rate, setRate] = useState(1);
  const [completed, setCompleted] = useState(Boolean(initialProgress?.is_completed));
  const [blockedByOtherTab, setBlockedByOtherTab] = useState(false);
  const [showPaused, setShowPaused] = useState(false);

  const speeds = unrestricted ? ADMIN_SPEEDS : EMPLOYEE_SPEEDS;

  // Furthest the employee is allowed to reach (whole video for admins).
  const seekCeiling = unrestricted ? duration || Infinity : maxWatchedRef.current;

  // ---- Flush progress to the server ----
  const flush = useCallback(
    (keepalive = false) => {
      const v = videoRef.current;
      if (!v || unrestricted) return; // admin viewing isn't tracked
      const body = {
        videoId: video.id,
        currentTimeSeconds: v.currentTime,
        maxWatchedSeconds: maxWatchedRef.current,
      };
      try {
        localStorage.setItem(localKey, String(v.currentTime));
      } catch {
        /* ignore quota */
      }
      postProgress(body, keepalive)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.progress) {
            maxWatchedRef.current = Math.max(
              maxWatchedRef.current,
              data.progress.max_watched_seconds
            );
            if (data.progress.is_completed) setCompleted(true);
          }
        })
        .catch(() => {});
    },
    [video.id, unrestricted, localKey]
  );

  // ---- Cross-tab lock: only one tab may play a given video ----
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return undefined;
    const tabId = Math.random().toString(36).slice(2);
    const bc = new BroadcastChannel(CHANNEL);
    bc.onmessage = (e) => {
      const msg = e.data || {};
      if (msg.videoId === video.id && msg.tabId !== tabId && msg.type === 'play') {
        // Another tab started this video — yield.
        const v = videoRef.current;
        if (v && !v.paused) v.pause();
        setBlockedByOtherTab(true);
      }
    };
    videoRef.current?.addEventListener('play', () => {
      setBlockedByOtherTab(false);
      bc.postMessage({ type: 'play', videoId: video.id, tabId });
    });
    return () => bc.close();
  }, [video.id]);

  // ---- Auto-pause when the tab is hidden / window blurred ----
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden && videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('blur', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('blur', onHidden);
    };
  }, []);

  // ---- Periodic heartbeat + flush on unload ----
  useEffect(() => {
    const t = setInterval(() => {
      if (videoRef.current && !videoRef.current.paused) flush(false);
    }, HEARTBEAT_MS);
    const onUnload = () => flush(true);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      clearInterval(t);
      window.removeEventListener('beforeunload', onUnload);
      flush(true); // save on unmount (navigating away in-app)
      releaseHoldRef.current?.();
    };
  }, [flush]);

  // ---- Restore resume position once metadata is available ----
  function onLoadedMetadata() {
    const v = videoRef.current;
    setDuration(v.duration || video.duration_seconds || 0);
    let resume = initialProgress?.current_time_seconds || 0;
    try {
      const local = Number(localStorage.getItem(localKey));
      if (local > resume) resume = local;
    } catch {
      /* ignore */
    }
    // Never resume past what they've genuinely watched.
    resume = Math.min(resume, maxWatchedRef.current || resume);
    if (resume > 0 && resume < (v.duration || Infinity)) v.currentTime = resume;
  }

  // ---- Seek lock: block forward jumps past the ceiling ----
  function enforceCeiling() {
    const v = videoRef.current;
    if (!v || unrestricted) return;
    if (v.currentTime > maxWatchedRef.current + 0.5) {
      v.currentTime = maxWatchedRef.current;
    }
  }

  function onTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    if (!unrestricted) {
      // Advance the furthest-watched marker only via genuine playback.
      if (v.currentTime <= maxWatchedRef.current + 1.5) {
        maxWatchedRef.current = Math.max(maxWatchedRef.current, v.currentTime);
      } else {
        v.currentTime = maxWatchedRef.current; // seeked ahead via keyboard etc.
      }
    }
    setCurrent(v.currentTime);
    if (!v.paused) registerActivity();

    const dur = v.duration || duration;
    if (!completed && dur > 0 && maxWatchedRef.current / dur >= COMPLETION_THRESHOLD) {
      flush(false); // let the server confirm completion
    }
  }

  // ---- Speed cap ----
  function onRateChange() {
    const v = videoRef.current;
    if (!v) return;
    if (!unrestricted && v.playbackRate > MAX_EMPLOYEE_RATE) {
      v.playbackRate = MAX_EMPLOYEE_RATE;
    }
    setRate(v.playbackRate);
  }

  function changeSpeed(value) {
    const v = videoRef.current;
    if (!v) return;
    const capped = unrestricted ? value : Math.min(value, MAX_EMPLOYEE_RATE);
    v.playbackRate = capped;
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play();
    else v.pause();
  }

  function onPlay() {
    setPlaying(true);
    setShowPaused(false);
    if (!releaseHoldRef.current) releaseHoldRef.current = beginSessionHold();
  }
  function onPause() {
    setPlaying(false);
    if (!videoRef.current?.ended) setShowPaused(true);
    flush(false);
    releaseHoldRef.current?.();
    releaseHoldRef.current = null;
  }
  function onEnded() {
    setPlaying(false);
    setShowPaused(false);
    flush(false);
    releaseHoldRef.current?.();
    releaseHoldRef.current = null;
  }

  // Custom scrubber: employees may only move within [0, ceiling].
  function onScrub(e) {
    const v = videoRef.current;
    if (!v) return;
    const requested = Number(e.target.value);
    const ceiling = unrestricted ? v.duration : maxWatchedRef.current;
    v.currentTime = Math.min(requested, ceiling);
    setCurrent(v.currentTime);
  }

  const pct = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;
  const watchedPct =
    duration > 0 ? Math.min(100, (maxWatchedRef.current / duration) * 100) : 0;

  return (
    <div className="player">
      <div className="player-stage">
        <video
          ref={videoRef}
          src={playbackUrl}
          className="player-video"
          controlsList="nodownload noremoteplayback"
          disablePictureInPicture
          playsInline
          onContextMenu={(e) => e.preventDefault()}
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={onTimeUpdate}
          onSeeking={enforceCeiling}
          onRateChange={onRateChange}
          onPlay={onPlay}
          onPause={onPause}
          onEnded={onEnded}
          onClick={togglePlay}
        />
        {blockedByOtherTab && (
          <div className="player-overlay">
            This video is playing in another tab. Close it to continue here.
          </div>
        )}
        {showPaused && !blockedByOtherTab && (
          <div className="player-overlay player-overlay-soft">
            Paused —Your progress is saved.
          </div>
        )}
      </div>

      <div className="player-controls">
        <button className="btn btn-sm btn-primary" onClick={togglePlay}>
          {playing ? '❚❚ Pause' : '▶ Play'}
        </button>

        <span className="player-time">
          {fmt(current)} / {fmt(duration)}
        </span>

        {/* Scrubber. The lighter track shows how far seeking is allowed. */}
        <div className="player-seek">
          <div className="player-seek-watched" style={{ width: `${watchedPct}%` }} />
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={current}
            onChange={onScrub}
            className="player-seek-input"
          />
        </div>

        <label className="player-speed">
          Speed
          <select value={rate} onChange={(e) => changeSpeed(Number(e.target.value))}>
            {speeds.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </label>
      </div>

      {!unrestricted && (
        <div className={`player-status ${completed ? 'player-status-done' : ''}`}>
          {completed
            ? '✅ Completed — great job!'
            : `Watched ${Math.round(watchedPct)}% · reach 95% to complete. Forward-skipping is disabled.`}
        </div>
      )}
    </div>
  );
}
