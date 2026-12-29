import express, { Router } from 'express';
import { AuthRequest, validateTelegramAuth } from '../middleware/auth';
import {
  PUBLIC_URL,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  MAX_FILE_UPLOAD_BYTES,
  MULTIPART_CHUNK_SIZE,
  resolveAllowedMediaType,
  getPresignedUploadUrl,
  createMultipartUpload,
  getPresignedPartUrls,
  completeMultipartUpload,
  abortMultipartUpload,
  uploadMultipartPart,
  uploadToR2,
} from '../services/r2';
import crypto from 'crypto';

const router = Router();

const isAllowedUploadKey = (key: unknown): key is string =>
  typeof key === 'string' &&
  (key.startsWith('videos/') ||
    key.startsWith('users/') ||
    key.startsWith('post-images/') ||
    key.startsWith('post-videos/') ||
    key.startsWith('post-files/')) &&
  !key.includes('..');

const buildUploadKey = (
  telegramId: string,
  media: { kind: 'image' | 'video' | 'file'; ext: string },
  scope?: unknown
): string => {
  const uniqueId = crypto.randomBytes(10).toString('hex');
  if (scope === 'broadcast') {
    if (media.kind === 'file') return `post-files/${uniqueId}.${media.ext}`;
    return media.kind === 'video'
      ? `post-videos/${uniqueId}.${media.ext}`
      : `post-images/${uniqueId}.${media.ext}`;
  }
  if (media.kind === 'file') return `post-files/${uniqueId}.${media.ext}`;
  return media.kind === 'video'
    ? `videos/${uniqueId}.${media.ext}`
    : `users/${telegramId}/${uniqueId}.${media.ext}`;
};

const validateMediaAndSize = (
  filename: string | undefined,
  contentType: string | undefined,
  fileSize?: unknown
) => {
  const media = resolveAllowedMediaType(filename, contentType);
  if (!media) {
    return { error: 'Only image, video (MP4, MOV, WebM, MKV, AVI, 3GP), or APK files are allowed' };
  }
  if (fileSize !== undefined && fileSize !== null) {
    const numericSize = Number(fileSize);
    if (!Number.isFinite(numericSize) || numericSize <= 0) {
      return { error: 'Invalid fileSize' };
    }
    const maxBytes =
      media.kind === 'video'
        ? MAX_VIDEO_UPLOAD_BYTES
        : media.kind === 'file'
        ? MAX_FILE_UPLOAD_BYTES
        : MAX_IMAGE_UPLOAD_BYTES;
    if (numericSize > maxBytes) {
      const limitMb = Math.round(maxBytes / (1024 * 1024));
      return { error: `File is too large. Maximum allowed size is ${limitMb} MB.` };
    }
  }
  return { media };
};

/**
 * POST /api/upload
 * POST /api/upload/direct
 * Direct base64 image/file upload to R2 (bulletproof fallback when presign/CORS is blocked)
 * Body: { filename: "receipt.jpg", contentType: "image/jpeg", fileBase64: "..." }
 */
const handleDirectUpload = async (req: AuthRequest, res: any) => {
  try {
    const { filename, contentType, fileBase64, data, image } = req.body;
    const rawData = fileBase64 || data || image;

    if (!rawData) {
      return res.status(400).json({ error: 'fileBase64 or data is required for direct upload' });
    }

    const cleanContentType = contentType || 'image/jpeg';
    const base64Content = rawData.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(base64Content, 'base64');

    const telegramId = req.telegramUser?.id?.toString() || 'anonymous';
    const ext = (filename || 'screenshot.jpg').split('.').pop() || 'jpg';
    const uniqueId = crypto.randomBytes(8).toString('hex');
    const key = `users/${telegramId}/${uniqueId}.${ext}`;

    const publicUrl = await uploadToR2(key, buffer, cleanContentType);

    return res.json({
      success: true,
      url: publicUrl,
      publicUrl,
      key,
    });
  } catch (err: any) {
    console.error('[Upload Direct] Error:', err);
    return res.status(500).json({ error: err.message || 'Direct upload failed' });
  }
};

router.post('/', validateTelegramAuth, handleDirectUpload);
router.post('/direct', validateTelegramAuth, handleDirectUpload);

/**
 * POST /api/upload/fast
 * Ultra-lightweight binary upload (0% base64 overhead) optimized for weak 2G/3G mobile networks.
 */
router.post(
  '/fast',
  validateTelegramAuth,
  express.raw({ type: ['image/*', 'application/octet-stream'], limit: '10mb' }),
  async (req: AuthRequest, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Binary image body is required' });
        return;
      }

      const rawFilename = String(req.query.filename || 'receipt.jpg');
      const media = resolveAllowedMediaType(
        rawFilename,
        String(req.query.contentType || req.headers['content-type'] || 'image/jpeg')
      );
      const ext = media?.ext || 'jpg';
      const contentType = media?.kind === 'image' ? media.contentType : 'image/jpeg';

      const telegramId = req.telegramUser?.id?.toString() || 'anonymous';
      const uniqueId = crypto.randomBytes(8).toString('hex');
      const key = `users/${telegramId}/${uniqueId}.${ext}`;

      const publicUrl = await uploadToR2(key, req.body, contentType);
      res.json({
        success: true,
        url: publicUrl,
        publicUrl,
        key,
        size: req.body.length,
      });
    } catch (err: any) {
      console.error('[Upload Fast] Error:', err);
      res.status(500).json({ error: err.message || 'Fast upload failed' });
    }
  }
);

/**
 * POST /api/upload/presign
 * Returns a pre-signed R2 URL so the Mini App can upload images or videos directly.
 * Body: { filename: "photo.jpg", contentType: "image/jpeg", fileSize?: 123456 }
 */
router.post('/presign', validateTelegramAuth, async (req: AuthRequest, res) => {
  const { filename, contentType, fileSize, scope } = req.body;

  if (!filename && !contentType) {
    res.status(400).json({ error: 'filename or contentType is required' });
    return;
  }

  const check = validateMediaAndSize(filename, contentType, fileSize);
  if ('error' in check) {
    res.status(400).json({ error: check.error });
    return;
  }

  const telegramId = req.telegramUser!.id.toString();
  const key = buildUploadKey(telegramId, check.media, scope);

  try {
    const expiresIn = check.media.kind === 'video' ? 1800 : 600;
    const uploadUrl = await getPresignedUploadUrl(key, check.media.contentType, expiresIn);
    const publicUrl = `${PUBLIC_URL}/${key}`;

    res.json({
      uploadUrl,
      publicUrl,
      key,
      mediaType: check.media.kind,
      resolvedContentType: check.media.contentType,
      maxImageBytes: MAX_IMAGE_UPLOAD_BYTES,
      maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * PUT /api/upload/put-proxy
 * Binary proxy upload fallback for single-PUT files (< 8 MB) if direct R2 CORS fails.
 */
router.put(
  '/put-proxy',
  validateTelegramAuth,
  express.raw({ type: 'application/octet-stream', limit: '10mb' }),
  async (req: AuthRequest, res) => {
    const key = req.query.key as string;
    const contentType = (req.query.contentType as string) || 'application/octet-stream';
    if (!isAllowedUploadKey(key)) {
      res.status(400).json({ error: 'Valid upload key is required' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'Binary upload body is required' });
      return;
    }
    try {
      const publicUrl = await uploadToR2(key, req.body, contentType);
      res.json({ success: true, publicUrl, key });
    } catch (err: any) {
      console.error('[Upload PutProxy] Error:', err);
      res.status(500).json({ error: err.message || 'Proxy upload failed' });
    }
  }
);

/**
 * POST /api/upload/multipart/init
 * Starts a parallel R2 multipart upload (6 MB chunks) for large media up to 100 MB
 * and returns pre-signed UploadPart URLs for all parts in one round-trip.
 */
router.post('/multipart/init', validateTelegramAuth, async (req: AuthRequest, res) => {
  const { filename, contentType, fileSize, scope } = req.body;
  const numericSize = Number(fileSize);

  if (!numericSize || !Number.isFinite(numericSize) || numericSize <= 0) {
    res.status(400).json({ error: 'Valid fileSize is required for multipart upload' });
    return;
  }

  const check = validateMediaAndSize(filename, contentType, numericSize);
  if ('error' in check) {
    res.status(400).json({ error: check.error });
    return;
  }

  const chunkSize = MULTIPART_CHUNK_SIZE;
  const partCount = Math.max(1, Math.ceil(numericSize / chunkSize));
  const telegramId = req.telegramUser!.id.toString();
  const key = buildUploadKey(telegramId, check.media, scope);

  try {
    const uploadId = await createMultipartUpload(key, check.media.contentType);
    const parts = await getPresignedPartUrls(key, uploadId, partCount, 3600);
    const publicUrl = `${PUBLIC_URL}/${key}`;

    res.json({
      uploadId,
      key,
      publicUrl,
      chunkSize,
      partCount,
      parts,
      mediaType: check.media.kind,
      resolvedContentType: check.media.contentType,
    });
  } catch (err: any) {
    console.error('[Upload Multipart Init] Error:', err);
    res.status(500).json({ error: err.message || 'Failed to initiate multipart upload' });
  }
});

/**
 * PUT /api/upload/multipart/part-proxy
 * Fallback raw binary chunk upload through API -> R2 if direct browser R2 CORS blocks presigned PUT.
 */
router.put(
  '/multipart/part-proxy',
  validateTelegramAuth,
  express.raw({ type: 'application/octet-stream', limit: '10mb' }),
  async (req: AuthRequest, res) => {
    const key = req.query.key as string;
    const uploadId = req.query.uploadId as string;
    const partNumber = Number(req.query.partNumber);

    if (!isAllowedUploadKey(key) || !uploadId || !Number.isInteger(partNumber) || partNumber < 1) {
      res.status(400).json({ error: 'Valid key, uploadId, and partNumber are required' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'Binary chunk body is required' });
      return;
    }

    try {
      const part = await uploadMultipartPart(key, uploadId, partNumber, req.body);
      res.json({ partNumber: part.PartNumber, etag: part.ETag });
    } catch (err: any) {
      console.error('[Upload Multipart PartProxy] Error:', err);
      res.status(500).json({ error: err.message || 'Chunk proxy upload failed' });
    }
  }
);

/**
 * POST /api/upload/multipart/complete
 * Finalizes an R2 multipart upload; automatically fetches part ETags from R2 if CORS hid ETag headers.
 */
router.post('/multipart/complete', validateTelegramAuth, async (req: AuthRequest, res) => {
  const { key, uploadId, parts } = req.body;

  if (!isAllowedUploadKey(key) || !uploadId) {
    res.status(400).json({ error: 'Valid key and uploadId are required' });
    return;
  }

  try {
    const normalizedParts = Array.isArray(parts)
      ? parts.map((p: any) => ({
          PartNumber: Number(p?.PartNumber ?? p?.partNumber),
          ETag: typeof (p?.ETag ?? p?.etag) === 'string' ? String(p?.ETag ?? p?.etag) : undefined,
        }))
      : undefined;

    const publicUrl = await completeMultipartUpload(key, uploadId, normalizedParts);
    res.json({ success: true, publicUrl, key });
  } catch (err: any) {
    console.error('[Upload Multipart Complete] Error:', err);
    res.status(500).json({ error: err.message || 'Failed to complete multipart upload' });
  }
});

/**
 * POST /api/upload/multipart/abort
 * Cleans up an interrupted or cancelled multipart upload in R2.
 */
router.post('/multipart/abort', validateTelegramAuth, async (req: AuthRequest, res) => {
  const { key, uploadId } = req.body;

  if (!isAllowedUploadKey(key) || !uploadId) {
    res.status(400).json({ error: 'Valid key and uploadId are required' });
    return;
  }

  try {
    await abortMultipartUpload(key, uploadId);
    res.json({ success: true });
  } catch (err: any) {
    console.error('[Upload Multipart Abort] Error:', err);
    res.status(500).json({ error: err.message || 'Failed to abort multipart upload' });
  }
});

export default router;
