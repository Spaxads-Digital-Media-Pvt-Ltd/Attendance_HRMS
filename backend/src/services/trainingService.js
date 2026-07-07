import { supabase } from '../lib/supabase.js';
import { getSignedGetUrl, deleteObject } from './storageService.js';

// =============================================================================
// Training video business logic: create/list videos, resolve assignments, and
// track watch progress with SERVER-SIDE validation so completion can't be faked.
// =============================================================================

// Employees may watch at up to 1.5x, so genuine progress can advance by at most
// 1.5s of video per 1s of wall-clock. We add a small grace to absorb heartbeat
// jitter, buffering and clock skew. Any reported jump beyond this is clamped —
// this is what stops someone scripting the progress API to "complete" instantly.
const MAX_PLAYBACK_RATE = 1.5;
const HEARTBEAT_GRACE_SECONDS = 12;
export const COMPLETION_THRESHOLD = 0.95;

// ---------------------------------------------------------------------------
// Assignment resolution
// ---------------------------------------------------------------------------

// Turns an "assign to" selection from the admin form into a concrete list of
// employee ids. scope is one of:
//   { type: 'all' }
//   { type: 'department', departments: ['HR', ...] }
//   { type: 'employees', employeeIds: [...] }
// Admins are excluded from bulk 'all'/'department' assignment (they manage, not
// consume) but can be targeted explicitly.
export async function resolveAssigneeIds(scope) {
  const type = scope?.type || 'all';

  if (type === 'employees') {
    return [...new Set((scope.employeeIds || []).map(String))];
  }

  let query = supabase.from('employees').select('id').in('role', ['employee', 'intern']);
  if (type === 'department') {
    const depts = (scope.departments || []).map((d) => String(d).trim()).filter(Boolean);
    if (depts.length === 0) return [];
    query = query.in('department', depts);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((r) => r.id);
}

// ---------------------------------------------------------------------------
// Video CRUD
// ---------------------------------------------------------------------------

export async function createVideo(fields) {
  const { data, error } = await supabase
    .from('training_videos')
    .insert({
      title: fields.title,
      description: fields.description || null,
      storage_key: fields.storageKey,
      thumbnail_key: fields.thumbnailKey || null,
      duration_seconds: fields.durationSeconds || null,
      content_type: fields.contentType || null,
      size_bytes: fields.sizeBytes || null,
      uploaded_by: fields.uploadedBy || null,
      due_date: fields.dueDate || null,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function assignVideo(videoId, employeeIds) {
  const ids = [...new Set(employeeIds.map(String))];
  if (ids.length === 0) return { assigned: 0 };
  const rows = ids.map((employee_id) => ({ video_id: videoId, employee_id }));
  // ignoreDuplicates so re-assigning is idempotent (unique on video+employee).
  const { error } = await supabase
    .from('video_assignments')
    .upsert(rows, { onConflict: 'video_id,employee_id', ignoreDuplicates: true });
  if (error) throw error;
  return { assigned: ids.length };
}

// Admin list: every video plus assigned/completed counts.
export async function listVideosForAdmin() {
  const { data: videos, error } = await supabase
    .from('training_videos')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;

  const { data: assignments, error: aErr } = await supabase
    .from('video_assignments')
    .select('video_id');
  if (aErr) throw aErr;

  const { data: progress, error: pErr } = await supabase
    .from('video_progress')
    .select('video_id, is_completed');
  if (pErr) throw pErr;

  const assignedCount = new Map();
  for (const a of assignments || [])
    assignedCount.set(a.video_id, (assignedCount.get(a.video_id) || 0) + 1);
  const completedCount = new Map();
  for (const p of progress || [])
    if (p.is_completed)
      completedCount.set(p.video_id, (completedCount.get(p.video_id) || 0) + 1);

  return Promise.all(
    (videos || []).map(async (v) => ({
      ...v,
      thumbnail_url: await getSignedGetUrl(v.thumbnail_key),
      assigned_count: assignedCount.get(v.id) || 0,
      completed_count: completedCount.get(v.id) || 0,
    }))
  );
}

// Employee list: the videos assigned to them, with their own progress + a
// signed thumbnail URL. Does NOT include the playback URL (minted only when
// they open a specific video, so links stay short-lived).
export async function listAssignedForEmployee(employeeId) {
  const { data: assignments, error } = await supabase
    .from('video_assignments')
    .select('video_id, training_videos(*)')
    .eq('employee_id', employeeId);
  if (error) throw error;

  const videoIds = (assignments || []).map((a) => a.video_id);
  const progressByVideo = await getProgressMap(employeeId, videoIds);

  const rows = await Promise.all(
    (assignments || [])
      .map((a) => a.training_videos)
      .filter((v) => v && v.is_active)
      .map(async (v) => {
        const p = progressByVideo.get(v.id);
        return {
          id: v.id,
          title: v.title,
          description: v.description,
          duration_seconds: v.duration_seconds,
          due_date: v.due_date,
          thumbnail_url: await getSignedGetUrl(v.thumbnail_key),
          progress: p
            ? {
                current_time_seconds: p.current_time_seconds,
                max_watched_seconds: p.max_watched_seconds,
                percent_watched: p.percent_watched,
                is_completed: p.is_completed,
                last_watched_at: p.last_watched_at,
              }
            : null,
        };
      })
  );
  return rows;
}

async function getProgressMap(employeeId, videoIds) {
  const map = new Map();
  if (videoIds.length === 0) return map;
  const { data, error } = await supabase
    .from('video_progress')
    .select('*')
    .eq('employee_id', employeeId)
    .in('video_id', videoIds);
  if (error) throw error;
  for (const p of data || []) map.set(p.video_id, p);
  return map;
}

export async function getVideoById(id) {
  const { data, error } = await supabase
    .from('training_videos')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function isAssigned(videoId, employeeId) {
  const { data, error } = await supabase
    .from('video_assignments')
    .select('id')
    .eq('video_id', videoId)
    .eq('employee_id', employeeId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

// Returns { video, playbackUrl, progress } for an employee opening a video.
export async function getPlaybackForEmployee(videoId, employeeId) {
  const video = await getVideoById(videoId);
  if (!video || !video.is_active) return null;
  const map = await getProgressMap(employeeId, [videoId]);
  return {
    video: {
      id: video.id,
      title: video.title,
      description: video.description,
      duration_seconds: video.duration_seconds,
      due_date: video.due_date,
    },
    playbackUrl: await getSignedGetUrl(video.storage_key),
    progress: map.get(videoId) || null,
  };
}

export async function updateVideo(id, patch) {
  const update = {};
  if (patch.title !== undefined) update.title = patch.title;
  if (patch.description !== undefined) update.description = patch.description || null;
  if (patch.due_date !== undefined) update.due_date = patch.due_date || null;
  if (patch.is_active !== undefined) update.is_active = Boolean(patch.is_active);
  const { data, error } = await supabase
    .from('training_videos')
    .update(update)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function deleteVideo(id) {
  const video = await getVideoById(id);
  if (!video) return false;
  // Best-effort remove the S3 objects; the DB cascade handles assignments/progress.
  try {
    await deleteObject(video.storage_key);
    if (video.thumbnail_key) await deleteObject(video.thumbnail_key);
  } catch {
    // Leave orphaned objects rather than block the DB delete.
  }
  const { error } = await supabase.from('training_videos').delete().eq('id', id);
  if (error) throw error;
  return true;
}

// ---------------------------------------------------------------------------
// Progress tracking (with server-side anti-cheat)
// ---------------------------------------------------------------------------

// Applies a heartbeat from the player. Trusts backward moves (resume/rewatch)
// but clamps forward progress to what real playback could have achieved since
// the last heartbeat, so completion can't be scripted.
export async function updateProgress(videoId, employeeId, payload) {
  const video = await getVideoById(videoId);
  if (!video || !video.is_active) {
    const err = new Error('Video not found');
    err.status = 404;
    throw err;
  }
  const duration = Number(video.duration_seconds) || 0;

  const existing = (await getProgressMap(employeeId, [videoId])).get(videoId) || null;
  const now = Date.now();

  const prevMax = existing ? Number(existing.max_watched_seconds) : 0;
  const lastAt = existing?.last_watched_at
    ? new Date(existing.last_watched_at).getTime()
    : now;

  // How far genuine playback could have advanced since the last beat.
  const elapsedSeconds = Math.max(0, (now - lastAt) / 1000);
  const allowedAdvance = elapsedSeconds * MAX_PLAYBACK_RATE + HEARTBEAT_GRACE_SECONDS;

  const reportedMax = Math.max(0, Number(payload.maxWatchedSeconds) || 0);
  let newMax = Math.min(reportedMax, prevMax + allowedAdvance);
  newMax = Math.max(prevMax, newMax); // never regress the furthest-watched point
  if (duration > 0) newMax = Math.min(newMax, duration);

  // Resume point: clamp to what they're actually allowed to have reached.
  const reportedCurrent = Math.max(0, Number(payload.currentTimeSeconds) || 0);
  const currentTime = Math.min(reportedCurrent, newMax || reportedCurrent);

  const percent = duration > 0 ? Math.min(1, newMax / duration) : 0;
  const nowCompleted = percent >= COMPLETION_THRESHOLD;

  const row = {
    video_id: videoId,
    employee_id: employeeId,
    current_time_seconds: currentTime,
    max_watched_seconds: newMax,
    percent_watched: Number((percent * 100).toFixed(2)),
    last_watched_at: new Date(now).toISOString(),
    is_completed: existing?.is_completed || nowCompleted,
    completed_at:
      existing?.completed_at || (nowCompleted ? new Date(now).toISOString() : null),
    // Bump the rewatch counter when a fresh session starts near the beginning.
    watch_count:
      (existing?.watch_count || 0) + (payload.sessionStart && existing ? 1 : existing ? 0 : 1),
  };

  const { data, error } = await supabase
    .from('video_progress')
    .upsert(row, { onConflict: 'video_id,employee_id' })
    .select('*')
    .single();
  if (error) throw error;

  return {
    current_time_seconds: data.current_time_seconds,
    max_watched_seconds: data.max_watched_seconds,
    percent_watched: data.percent_watched,
    is_completed: data.is_completed,
  };
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

// Per-employee completion for a video, with optional department / status
// filtering. Returns { video, summary, rows }.
export async function getAnalytics(videoId, filters = {}) {
  const video = await getVideoById(videoId);
  if (!video) return null;

  const { data: assignments, error } = await supabase
    .from('video_assignments')
    .select('employee_id, employees ( id, name, email, emp_id, department )')
    .eq('video_id', videoId);
  if (error) throw error;

  const employeeIds = (assignments || []).map((a) => a.employee_id);
  const progressByEmp = new Map();
  if (employeeIds.length) {
    const { data: progress, error: pErr } = await supabase
      .from('video_progress')
      .select('*')
      .eq('video_id', videoId)
      .in('employee_id', employeeIds);
    if (pErr) throw pErr;
    for (const p of progress || []) progressByEmp.set(p.employee_id, p);
  }

  let rows = (assignments || [])
    .map((a) => a.employees)
    .filter(Boolean)
    .map((emp) => {
      const p = progressByEmp.get(emp.id);
      const started = Boolean(p && p.max_watched_seconds > 0);
      let status = 'not_started';
      if (p?.is_completed) status = 'completed';
      else if (started) status = 'in_progress';
      return {
        employee_id: emp.id,
        name: emp.name,
        email: emp.email,
        emp_id: emp.emp_id,
        department: emp.department || null,
        watch_seconds: p ? Math.round(p.max_watched_seconds) : 0,
        percent_watched: p ? p.percent_watched : 0,
        is_completed: Boolean(p?.is_completed),
        status,
        last_watched_at: p?.last_watched_at || null,
      };
    });

  // Filters
  if (filters.department) {
    rows = rows.filter((r) => (r.department || '') === filters.department);
  }
  if (filters.status && filters.status !== 'all') {
    rows = rows.filter((r) => r.status === filters.status);
  }
  if (filters.from) {
    const from = new Date(filters.from).getTime();
    rows = rows.filter((r) => r.last_watched_at && new Date(r.last_watched_at).getTime() >= from);
  }
  if (filters.to) {
    const to = new Date(filters.to).getTime() + 86400000; // inclusive day
    rows = rows.filter((r) => r.last_watched_at && new Date(r.last_watched_at).getTime() <= to);
  }

  rows.sort((a, b) => a.name.localeCompare(b.name));

  const summary = {
    total_assigned: rows.length,
    completed: rows.filter((r) => r.status === 'completed').length,
    in_progress: rows.filter((r) => r.status === 'in_progress').length,
    not_started: rows.filter((r) => r.status === 'not_started').length,
  };

  return {
    video: { id: video.id, title: video.title, duration_seconds: video.duration_seconds },
    summary,
    rows,
  };
}
