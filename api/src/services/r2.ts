import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  ListPartsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import dotenv from 'dotenv';
dotenv.config();

export const r2Client = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT || 'https://a58ed9ccf9f9786d955bd8be887bf1b3.r2.cloudflarestorage.com',
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '8b64b2cc9ebf08a789bd5a94504aa58d',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '39a51d2f69621bdaf55b3781306d46453f952ac6cc68330be983a8a54adb00e1',
  },
});

const BUCKET = process.env.R2_BUCKET_NAME || process.env.R2_BUCKET || 'hdasebingo';
export const PUBLIC_URL = process.env.R2_PUBLIC_URL || 'https://pub-44e6a703661947efa8e5748167d79a4d.r2.dev';

export const MAX_IMAGE_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_VIDEO_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_FILE_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB (APK / app packages)
export const MULTIPART_CHUNK_SIZE = 6 * 1024 * 1024; // 6 MB (>= 5 MiB S3/R2 minimum part size)

const IMAGE_MIME_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/bmp': 'bmp',
};

const VIDEO_MIME_MAP: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/x-m4v': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-msvideo': 'avi',
  'video/x-matroska': 'mkv',
  'video/3gpp': '3gp',
  'video/mpeg': 'mpeg',
  'video/ogg': 'ogv',
};

const FILE_MIME_MAP: Record<string, string> = {
  'application/vnd.android.package-archive': 'apk',
  'application/x-android-package-archive': 'apk',
};

const EXT_TO_MIME: Record<string, { kind: 'image' | 'video' | 'file'; contentType: string; ext: string }> = {
  jpg: { kind: 'image', contentType: 'image/jpeg', ext: 'jpg' },
  jpeg: { kind: 'image', contentType: 'image/jpeg', ext: 'jpg' },
  png: { kind: 'image', contentType: 'image/png', ext: 'png' },
  webp: { kind: 'image', contentType: 'image/webp', ext: 'webp' },
  gif: { kind: 'image', contentType: 'image/gif', ext: 'gif' },
  heic: { kind: 'image', contentType: 'image/heic', ext: 'heic' },
  heif: { kind: 'image', contentType: 'image/heif', ext: 'heif' },
  bmp: { kind: 'image', contentType: 'image/bmp', ext: 'bmp' },
  mp4: { kind: 'video', contentType: 'video/mp4', ext: 'mp4' },
  m4v: { kind: 'video', contentType: 'video/mp4', ext: 'mp4' },
  mov: { kind: 'video', contentType: 'video/quicktime', ext: 'mov' },
  webm: { kind: 'video', contentType: 'video/webm', ext: 'webm' },
  mkv: { kind: 'video', contentType: 'video/x-matroska', ext: 'mkv' },
  avi: { kind: 'video', contentType: 'video/x-msvideo', ext: 'avi' },
  '3gp': { kind: 'video', contentType: 'video/3gpp', ext: '3gp' },
  mpeg: { kind: 'video', contentType: 'video/mpeg', ext: 'mpeg' },
  mpg: { kind: 'video', contentType: 'video/mpeg', ext: 'mpeg' },
  ogv: { kind: 'video', contentType: 'video/ogg', ext: 'ogv' },
  apk: { kind: 'file', contentType: 'application/vnd.android.package-archive', ext: 'apk' },
};

/**
 * Resolve allowed media type from MIME type or filename extension fallback
 * (mobile browsers often omit file.type for large camera videos or send application/octet-stream).
 */
export function resolveAllowedMediaType(
  filename?: string,
  rawContentType?: string
): { kind: 'image' | 'video' | 'file'; contentType: string; ext: string } | null {
  const normalizedType = (rawContentType || '').split(';')[0].trim().toLowerCase();
  const extFromName = (filename || '').split('.').pop()?.trim().toLowerCase() || '';

  if (normalizedType && FILE_MIME_MAP[normalizedType]) {
    return {
      kind: 'file',
      contentType: 'application/vnd.android.package-archive',
      ext: FILE_MIME_MAP[normalizedType],
    };
  }

  if (extFromName === 'apk') {
    return EXT_TO_MIME.apk;
  }

  if (normalizedType && IMAGE_MIME_MAP[normalizedType]) {
    return {
      kind: 'image',
      contentType: normalizedType === 'image/jpg' ? 'image/jpeg' : normalizedType,
      ext: IMAGE_MIME_MAP[normalizedType],
    };
  }

  if (normalizedType && VIDEO_MIME_MAP[normalizedType]) {
    return {
      kind: 'video',
      contentType: normalizedType,
      ext: VIDEO_MIME_MAP[normalizedType],
    };
  }

  if (extFromName && EXT_TO_MIME[extFromName]) {
    return EXT_TO_MIME[extFromName];
  }

  if (normalizedType.startsWith('video/')) {
    return {
      kind: 'video',
      contentType: normalizedType,
      ext: extFromName || 'mp4',
    };
  }

  if (normalizedType.startsWith('image/')) {
    return {
      kind: 'image',
      contentType: normalizedType,
      ext: extFromName || 'jpg',
    };
  }

  return null;
}

/**
 * Upload a file buffer directly to R2
 */
export async function uploadToR2(
  key: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  await r2Client.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  return `${PUBLIC_URL}/${key}`;
}

/**
 * Delete a file from R2 by key
 */
export async function deleteFromR2(key: string): Promise<void> {
  await r2Client.send(
    new DeleteObjectCommand({
      Bucket: BUCKET,
      Key: key,
    })
  );
}

/**
 * Generate a pre-signed URL so the Mini App can upload directly (bypassing API size limits)
 */
export async function getPresignedUploadUrl(
  key: string,
  contentType: string,
  expiresIn = 1800 // 30 minutes for large video uploads on slower connections
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ContentType: contentType,
  });
  return getSignedUrl(r2Client, command, { expiresIn });
}

/**
 * Initiate an R2 multipart upload session and return the UploadId.
 */
export async function createMultipartUpload(key: string, contentType: string): Promise<string> {
  const res = await r2Client.send(
    new CreateMultipartUploadCommand({
      Bucket: BUCKET,
      Key: key,
      ContentType: contentType,
    })
  );
  if (!res.UploadId) {
    throw new Error('R2 did not return an UploadId for multipart upload');
  }
  return res.UploadId;
}

/**
 * Generate pre-signed UploadPart URLs for all chunks in a multipart upload (no extra network round-trips).
 */
export async function getPresignedPartUrls(
  key: string,
  uploadId: string,
  partCount: number,
  expiresIn = 3600
): Promise<Array<{ partNumber: number; uploadUrl: string }>> {
  const entries = Array.from({ length: partCount }, (_, idx) => idx + 1);
  return Promise.all(
    entries.map(async (partNumber) => {
      const command = new UploadPartCommand({
        Bucket: BUCKET,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      });
      const uploadUrl = await getSignedUrl(r2Client, command, { expiresIn });
      return { partNumber, uploadUrl };
    })
  );
}

/**
 * List uploaded parts for an active multipart upload (server-side ETag lookup fallback when CORS hides ETag).
 */
export async function listUploadedParts(
  key: string,
  uploadId: string
): Promise<Array<{ PartNumber: number; ETag: string }>> {
  const parts: Array<{ PartNumber: number; ETag: string }> = [];
  let marker: string | undefined;

  while (true) {
    const res = await r2Client.send(
      new ListPartsCommand({
        Bucket: BUCKET,
        Key: key,
        UploadId: uploadId,
        PartNumberMarker: marker,
      })
    );
    for (const part of res.Parts || []) {
      if (part.PartNumber && part.ETag) {
        parts.push({ PartNumber: part.PartNumber, ETag: part.ETag });
      }
    }
    if (!res.IsTruncated || !res.NextPartNumberMarker) break;
    marker = String(res.NextPartNumberMarker);
  }

  return parts.sort((a, b) => a.PartNumber - b.PartNumber);
}

/**
 * Complete an R2 multipart upload, automatically looking up ETags from R2 if any client part ETag was masked by CORS.
 */
export async function completeMultipartUpload(
  key: string,
  uploadId: string,
  clientParts?: Array<{ PartNumber: number; ETag?: string }>
): Promise<string> {
  const validClientParts = (clientParts || []).filter(
    (p): p is { PartNumber: number; ETag: string } =>
      typeof p.PartNumber === 'number' && p.PartNumber >= 1 && typeof p.ETag === 'string' && p.ETag.trim().length > 0
  );

  let finalParts = validClientParts;
  if (!finalParts.length || (clientParts && validClientParts.length < clientParts.length)) {
    finalParts = await listUploadedParts(key, uploadId);
  }

  if (!finalParts.length) {
    throw new Error('No uploaded parts found to complete multipart upload');
  }

  finalParts = [...finalParts].sort((a, b) => a.PartNumber - b.PartNumber);

  await r2Client.send(
    new CompleteMultipartUploadCommand({
      Bucket: BUCKET,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: finalParts.map((p) => ({ PartNumber: p.PartNumber, ETag: p.ETag })),
      },
    })
  );

  return `${PUBLIC_URL}/${key}`;
}

/**
 * Upload a single part directly from server to R2 (used as proxy fallback if direct R2 CORS fails).
 */
export async function uploadMultipartPart(
  key: string,
  uploadId: string,
  partNumber: number,
  body: Buffer
): Promise<{ PartNumber: number; ETag: string }> {
  const res = await r2Client.send(
    new UploadPartCommand({
      Bucket: BUCKET,
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
      Body: body,
    })
  );
  return {
    PartNumber: partNumber,
    ETag: res.ETag || '',
  };
}

/**
 * Abort an R2 multipart upload to clean up incomplete parts.
 */
export async function abortMultipartUpload(key: string, uploadId: string): Promise<void> {
  await r2Client.send(
    new AbortMultipartUploadCommand({
      Bucket: BUCKET,
      Key: key,
      UploadId: uploadId,
    })
  );
}
