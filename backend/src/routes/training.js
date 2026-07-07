import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { uploadVideoFields, handleUploadErrors } from '../middleware/upload.js';
import {
  isStorageConfigured,
  buildKey,
  uploadBuffer,
} from '../services/storageService.js';
import * as training from '../services/trainingService.js';

const router = Router();

// ===========================================================================
// Admin routes (upload, manage, analytics)
// ===========================================================================

// POST /api/training/videos/upload  (multipart/form-data)
// Fields: video (file, required), thumbnail (file, optional),
//         title, description, due_date, duration_seconds,
//         assign (JSON string: { type, departments?, employeeIds? })
router.post(
  '/videos/upload',
  requireAuth,
  requireAdmin,
  (req, res, next) => {
    if (!isStorageConfigured()) {
      return res
        .status(503)
        .json({ error: 'Video storage (S3) is not configured on the server.' });
    }
    return next();
  },
  (req, res, next) => uploadVideoFields(req, res, (err) => (err ? handleUploadErrors(err, req, res, next) : next())),
  async (req, res, next) => {
    try {
      const videoFile = req.files?.video?.[0];
      const thumbFile = req.files?.thumbnail?.[0];
      const { title } = req.body;
      if (!title || !String(title).trim()) {
        return res.status(400).json({ error: 'Title is required' });
      }
      if (!videoFile) {
        return res.status(400).json({ error: 'A video file is required' });
      }

      let assign = { type: 'all' };
      if (req.body.assign) {
        try {
          assign = JSON.parse(req.body.assign);
        } catch {
          return res.status(400).json({ error: 'Invalid "assign" payload' });
        }
      }

      // Upload media to S3.
      const storageKey = buildKey('training/videos', videoFile.originalname);
      await uploadBuffer(storageKey, videoFile.buffer, videoFile.mimetype);

      let thumbnailKey = null;
      if (thumbFile) {
        thumbnailKey = buildKey('training/thumbnails', thumbFile.originalname || 'thumb.jpg');
        await uploadBuffer(thumbnailKey, thumbFile.buffer, thumbFile.mimetype);
      }

      const durationSeconds = req.body.duration_seconds
        ? Math.round(Number(req.body.duration_seconds))
        : null;

      const video = await training.createVideo({
        title: String(title).trim(),
        description: req.body.description || null,
        storageKey,
        thumbnailKey,
        durationSeconds,
        contentType: videoFile.mimetype,
        sizeBytes: videoFile.size,
        uploadedBy: req.user.sub,
        dueDate: req.body.due_date || null,
      });

      const employeeIds = await training.resolveAssigneeIds(assign);
      const { assigned } = await training.assignVideo(video.id, employeeIds);

      return res.status(201).json({ video, assigned });
    } catch (err) {
      return next(err);
    }
  }
);

// GET /api/training/videos  -> admin list with counts
router.get('/videos', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const videos = await training.listVideosForAdmin();
    return res.json({ videos });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/training/videos/:id  -> edit title/description/due_date/archive
router.put('/videos/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const updated = await training.updateVideo(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Video not found' });
    return res.json({ video: updated });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/training/videos/:id
router.delete('/videos/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const ok = await training.deleteVideo(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Video not found' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// GET /api/training/analytics/:videoId
router.get('/analytics/:videoId', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const data = await training.getAnalytics(req.params.videoId, {
      department: req.query.department || null,
      status: req.query.status || 'all',
      from: req.query.from || null,
      to: req.query.to || null,
    });
    if (!data) return res.status(404).json({ error: 'Video not found' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

// GET /api/training/analytics/:videoId/export -> CSV
router.get('/analytics/:videoId/export', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const data = await training.getAnalytics(req.params.videoId, {
      department: req.query.department || null,
      status: req.query.status || 'all',
      from: req.query.from || null,
      to: req.query.to || null,
    });
    if (!data) return res.status(404).json({ error: 'Video not found' });

    const header = [
      'Employee Name',
      'Email',
      'Employee ID',
      'Department',
      'Watch Time (s)',
      '% Watched',
      'Completed',
      'Last Watched',
    ];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [header.map(esc).join(',')];
    for (const r of data.rows) {
      lines.push(
        [
          r.name,
          r.email,
          r.emp_id || '',
          r.department || '',
          r.watch_seconds,
          r.percent_watched,
          r.is_completed ? 'Yes' : 'No',
          r.last_watched_at || 'Never',
        ]
          .map(esc)
          .join(',')
      );
    }
    const csv = lines.join('\r\n');
    const safeTitle = String(data.video.title).replace(/[^a-z0-9]+/gi, '_').slice(0, 40);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="training_${safeTitle}.csv"`
    );
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
});

// ===========================================================================
// Employee routes (view assigned, play, report progress)
// ===========================================================================

// GET /api/training/videos/assigned -> videos assigned to the current employee
router.get('/videos/assigned', requireAuth, async (req, res, next) => {
  try {
    const videos = await training.listAssignedForEmployee(req.user.sub);
    return res.json({ videos });
  } catch (err) {
    return next(err);
  }
});

// GET /api/training/videos/:id/play -> playback URL + saved progress.
// Admins can play any video; employees only videos assigned to them.
router.get('/videos/:id/play', requireAuth, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'admin';
    if (!isAdmin) {
      const assigned = await training.isAssigned(req.params.id, req.user.sub);
      if (!assigned) {
        return res.status(403).json({ error: 'This video is not assigned to you' });
      }
    }
    const data = await training.getPlaybackForEmployee(req.params.id, req.user.sub);
    if (!data) return res.status(404).json({ error: 'Video not found' });
    // Admins watch without restrictions (no seek lock / speed cap on the client).
    return res.json({ ...data, unrestricted: isAdmin });
  } catch (err) {
    return next(err);
  }
});

// POST /api/training/progress/update
// Body: { videoId, currentTimeSeconds, maxWatchedSeconds, sessionStart? }
// Admins are exempt (their viewing isn't tracked as completion).
router.post('/progress/update', requireAuth, async (req, res, next) => {
  try {
    if (req.user.role === 'admin') {
      return res.json({ skipped: true, reason: 'admin viewing is not tracked' });
    }
    const { videoId } = req.body || {};
    if (!videoId) return res.status(400).json({ error: 'videoId is required' });

    const assigned = await training.isAssigned(videoId, req.user.sub);
    if (!assigned) {
      return res.status(403).json({ error: 'This video is not assigned to you' });
    }

    const progress = await training.updateProgress(videoId, req.user.sub, {
      currentTimeSeconds: req.body.currentTimeSeconds,
      maxWatchedSeconds: req.body.maxWatchedSeconds,
      sessionStart: Boolean(req.body.sessionStart),
    });
    return res.json({ progress });
  } catch (err) {
    return next(err);
  }
});

export default router;
