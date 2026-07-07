-- =============================================================================
-- Training Video Module — schema
-- Run this in the Supabase SQL editor after schema.sql.
--
-- Three tables:
--   training_videos   — one row per uploaded video (file lives in S3)
--   video_assignments — which employees must watch which video
--   video_progress    — per-(video, employee) watch state + completion
-- =============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- employees.department
-- Training videos can be assigned to a whole department and analytics group by
-- it. The base schema has no department, so add it here (nullable).
-- ---------------------------------------------------------------------------
alter table public.employees add column if not exists department text;

-- ---------------------------------------------------------------------------
-- training_videos
-- ---------------------------------------------------------------------------
create table if not exists public.training_videos (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  description      text,
  storage_key      text not null,               -- S3 object key for the video
  thumbnail_key    text,                         -- S3 object key for the thumbnail
  duration_seconds integer,                      -- captured client-side at upload
  content_type     text,
  size_bytes       bigint,
  uploaded_by      uuid references public.employees(id) on delete set null,
  due_date         date,
  is_active        boolean not null default true,  -- false = archived
  created_at       timestamptz not null default now()
);

create index if not exists training_videos_active_idx
  on public.training_videos (is_active, created_at desc);

-- ---------------------------------------------------------------------------
-- video_assignments
-- Which employees are required to watch a given video. Uniqueness prevents
-- assigning the same video to the same employee twice.
-- ---------------------------------------------------------------------------
create table if not exists public.video_assignments (
  id           uuid primary key default gen_random_uuid(),
  video_id     uuid not null references public.training_videos(id) on delete cascade,
  employee_id  uuid not null references public.employees(id) on delete cascade,
  assigned_at  timestamptz not null default now(),
  unique (video_id, employee_id)
);

create index if not exists video_assignments_employee_idx
  on public.video_assignments (employee_id);
create index if not exists video_assignments_video_idx
  on public.video_assignments (video_id);

-- ---------------------------------------------------------------------------
-- video_progress
-- One row per (video, employee). max_watched_seconds is the furthest the
-- employee has genuinely reached and drives both the seek lock and completion.
-- It is validated server-side (see trainingService.js) so it cannot jump faster
-- than real playback would allow.
-- ---------------------------------------------------------------------------
create table if not exists public.video_progress (
  id                   uuid primary key default gen_random_uuid(),
  video_id             uuid not null references public.training_videos(id) on delete cascade,
  employee_id          uuid not null references public.employees(id) on delete cascade,
  current_time_seconds double precision not null default 0,  -- resume point
  max_watched_seconds  double precision not null default 0,  -- furthest reached (seek lock)
  percent_watched      double precision not null default 0,
  is_completed         boolean not null default false,
  completed_at         timestamptz,
  last_watched_at      timestamptz,
  watch_count          integer not null default 0,
  created_at           timestamptz not null default now(),
  unique (video_id, employee_id)
);

create index if not exists video_progress_video_idx
  on public.video_progress (video_id);
create index if not exists video_progress_employee_idx
  on public.video_progress (employee_id);
