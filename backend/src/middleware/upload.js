import multer from 'multer';
import { env } from '../config/env.js';

// Handles multipart/form-data video uploads. Files are held in memory then
// streamed to S3 by the route (we never write to the app server's disk).
//
// Fields: `video` (required, the media file) and `thumbnail` (optional image
// captured client-side from the first frame).

const VIDEO_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime', // .mov
]);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.trainingMaxUploadMb * 1024 * 1024 },
  fileFilter(req, file, cb) {
    if (file.fieldname === 'video') {
      if (!VIDEO_TYPES.has(file.mimetype)) {
        return cb(new Error('Unsupported video format. Use MP4, WebM or MOV.'));
      }
    } else if (file.fieldname === 'thumbnail') {
      if (!IMAGE_TYPES.has(file.mimetype)) {
        return cb(new Error('Thumbnail must be a JPEG, PNG or WebP image.'));
      }
    }
    return cb(null, true);
  },
});

// Accept one video (required) + one optional thumbnail in a single request.
export const uploadVideoFields = upload.fields([
  { name: 'video', maxCount: 1 },
  { name: 'thumbnail', maxCount: 1 },
]);

// Translates multer's own errors (e.g. file too large) into clean 400s.
export function handleUploadErrors(err, req, res, next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res
        .status(400)
        .json({ error: `File is too large (max ${env.trainingMaxUploadMb} MB).` });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err) return res.status(400).json({ error: err.message });
  return next();
}
