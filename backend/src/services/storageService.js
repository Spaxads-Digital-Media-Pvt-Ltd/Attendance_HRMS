import crypto from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';

// =============================================================================
// S3 storage for training videos + thumbnails.
//
// Files are stored PRIVATE. We never expose the bucket publicly; playback and
// thumbnail URLs are short-lived presigned GET URLs minted per request. Uploads
// go through the backend (multer memory storage -> PutObject) so the browser
// never needs AWS credentials.
// =============================================================================

let _client = null;

export function isStorageConfigured() {
  return Boolean(env.s3.bucket && env.s3.accessKeyId && env.s3.secretAccessKey);
}

function client() {
  if (!isStorageConfigured()) {
    throw new Error(
      'S3 storage is not configured. Set AWS_S3_BUCKET, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.'
    );
  }
  if (!_client) {
    _client = new S3Client({
      region: env.s3.region,
      credentials: {
        accessKeyId: env.s3.accessKeyId,
        secretAccessKey: env.s3.secretAccessKey,
      },
      ...(env.s3.endpoint ? { endpoint: env.s3.endpoint, forcePathStyle: true } : {}),
    });
  }
  return _client;
}

// Builds a collision-proof object key preserving the original extension.
export function buildKey(prefix, originalName = '') {
  const ext = (originalName.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
  const stamp = new Date().toISOString().slice(0, 10);
  return `${prefix}/${stamp}/${crypto.randomBytes(16).toString('hex')}${ext}`;
}

// Uploads a Buffer and returns the stored object key.
export async function uploadBuffer(key, buffer, contentType) {
  await client().send(
    new PutObjectCommand({
      Bucket: env.s3.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType || 'application/octet-stream',
    })
  );
  return key;
}

// Mints a short-lived presigned GET URL for playback / thumbnail display.
export async function getSignedGetUrl(key, ttlSeconds = env.s3.signedUrlTtl) {
  if (!key) return null;
  return getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: env.s3.bucket, Key: key }),
    { expiresIn: ttlSeconds }
  );
}

export async function deleteObject(key) {
  if (!key) return;
  await client().send(
    new DeleteObjectCommand({ Bucket: env.s3.bucket, Key: key })
  );
}
