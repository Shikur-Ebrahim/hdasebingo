import { getAuthHeaders } from './api';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const MULTIPART_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB+ uses 4x parallel R2 multipart
const UPLOAD_CONCURRENCY = 4;
const TELEGRAM_SAFE_IMAGE_BYTES = 4 * 1024 * 1024; // >4 MB static images auto-optimize for instant upload & Telegram 5-10MB photo cap

export interface UploadProgressInfo {
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  speedBps: number;
}

export interface UploadedMediaResult {
  url: string;
  key: string;
  type: 'image' | 'video';
}

export function inferMediaMimeType(file: File): string {
  if (file.type && file.type.trim() !== '') return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    heic: 'image/heic',
    heif: 'image/heif',
    bmp: 'image/bmp',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
    '3gp': 'video/3gpp',
  };
  return map[ext] || 'application/octet-stream';
}

/**
 * Optimizes huge static images (> 4 MB) in-browser so uploads complete in < 1s
 * and stay compatible with Telegram Bot API's 5-10 MB photo URL limit.
 * GIFs, small images, and non-canvas formats pass through untouched up to 100 MB.
 */
async function optimizeLargeImageIfNeeded(file: File, contentType: string): Promise<{ file: File; contentType: string }> {
  const optimizable = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/bmp'];
  if (!optimizable.includes(contentType.toLowerCase()) || file.size <= TELEGRAM_SAFE_IMAGE_BYTES) {
    return { file, contentType };
  }

  try {
    const bitmap = await createImageBitmap(file);
    try {
      const maxDim = 2560;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const targetW = Math.max(1, Math.round(bitmap.width * scale));
      const targetH = Math.max(1, Math.round(bitmap.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { file, contentType };

      ctx.drawImage(bitmap, 0, 0, targetW, targetH);

      const encode = (q: number) =>
        new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));

      let blob = await encode(0.9);
      if (blob && blob.size > TELEGRAM_SAFE_IMAGE_BYTES) {
        blob = await encode(0.8);
      }

      if (blob && blob.size > 0 && blob.size < file.size) {
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
        const optimized = new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
        return { file: optimized, contentType: 'image/jpeg' };
      }
    } finally {
      bitmap.close?.();
    }
  } catch {
    // Non-decodable format: fall back to raw 100 MB multipart upload
  }
  return { file, contentType };
}

function putBlobWithProgress(
  url: string,
  body: Blob,
  headers: Record<string, string>,
  onProgress: (loaded: number) => void,
  activeXhrs: Set<XMLHttpRequest>
): Promise<{ etag?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    activeXhrs.add(xhr);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    };
    xhr.onload = () => {
      activeXhrs.delete(xhr);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(body.size);
        let etag: string | undefined;
        try {
          etag = xhr.getResponseHeader('ETag') || undefined;
        } catch {
          etag = undefined;
        }
        if (!etag && xhr.responseText) {
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (parsed?.etag) etag = parsed.etag;
          } catch {
            // ignore non-JSON body
          }
        }
        resolve({ etag });
      } else {
        reject(new Error(`Upload failed (HTTP ${xhr.status})`));
      }
    };
    xhr.onerror = () => {
      activeXhrs.delete(xhr);
      reject(new Error('Network/CORS error during upload'));
    };
    xhr.onabort = () => {
      activeXhrs.delete(xhr);
      reject(new Error('Upload cancelled'));
    };
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }
    xhr.send(body);
  });
}

export async function fastUploadMediaFile(
  rawFile: File,
  options?: {
    scope?: 'broadcast' | 'default';
    optimizeLargeImage?: boolean;
    onProgress?: (info: UploadProgressInfo) => void;
    abortController?: { cancelled: boolean; registerAbort?: (fn: () => void) => void };
  }
): Promise<UploadedMediaResult> {
  if (rawFile.size > MAX_UPLOAD_BYTES) {
    throw new Error(`File "${rawFile.name}" is ${(rawFile.size / (1024 * 1024)).toFixed(1)} MB. Max allowed is 100 MB.`);
  }

  let contentType = inferMediaMimeType(rawFile);
  let uploadFile = rawFile;

  if (options?.optimizeLargeImage !== false && contentType.startsWith('image/')) {
    const opt = await optimizeLargeImageIfNeeded(rawFile, contentType);
    uploadFile = opt.file;
    contentType = opt.contentType;
  }

  const activeXhrs = new Set<XMLHttpRequest>();
  const abortAll = () => {
    activeXhrs.forEach((x) => {
      try { x.abort(); } catch { /* ignore */ }
    });
    activeXhrs.clear();
  };
  options?.abortController?.registerAbort?.(abortAll);

  const startTime = Date.now();
  const report = (loadedBytes: number) => {
    const clamped = Math.min(uploadFile.size, loadedBytes);
    const elapsed = Math.max(0.2, (Date.now() - startTime) / 1000);
    const pct = Math.min(99, Math.max(1, Math.round((clamped / Math.max(1, uploadFile.size)) * 100)));
    options?.onProgress?.({
      percent: pct,
      loadedBytes: clamped,
      totalBytes: uploadFile.size,
      speedBps: clamped / elapsed,
    });
  };

  // Single-PUT path (< 8 MB) with automatic API proxy CORS fallback
  if (uploadFile.size < MULTIPART_THRESHOLD_BYTES) {
    const presignRes = await fetch(`${API_URL}/upload/presign`, {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        filename: uploadFile.name,
        contentType,
        fileSize: uploadFile.size,
        scope: options?.scope || 'default',
      }),
    });
    if (!presignRes.ok) {
      const err = await presignRes.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to prepare upload');
    }
    const { uploadUrl, publicUrl, key, mediaType, resolvedContentType } = await presignRes.json();

    report(0);
    try {
      await putBlobWithProgress(
        uploadUrl,
        uploadFile,
        { 'Content-Type': resolvedContentType || contentType },
        (loaded) => report(loaded),
        activeXhrs
      );
    } catch (directErr: any) {
      if (options?.abortController?.cancelled) throw directErr;
      const msg = String(directErr?.message || '');
      if (msg.includes('CORS') || msg.includes('HTTP 0')) {
        const authHdrs = getAuthHeaders(false) as Record<string, string>;
        const proxyUrl = `${API_URL}/upload/put-proxy?key=${encodeURIComponent(key)}&contentType=${encodeURIComponent(resolvedContentType || contentType)}`;
        await putBlobWithProgress(
          proxyUrl,
          uploadFile,
          { ...authHdrs, 'Content-Type': 'application/octet-stream' },
          (loaded) => report(loaded),
          activeXhrs
        );
      } else {
        throw directErr;
      }
    }

    options?.onProgress?.({
      percent: 100,
      loadedBytes: uploadFile.size,
      totalBytes: uploadFile.size,
      speedBps: uploadFile.size / Math.max(0.2, (Date.now() - startTime) / 1000),
    });
    return {
      url: publicUrl,
      key,
      type: mediaType === 'video' ? 'video' : 'image',
    };
  }

  // Parallel R2 Multipart Upload path (8 MB - 100 MB)
  const initRes = await fetch(`${API_URL}/upload/multipart/init`, {
    method: 'POST',
    headers: getAuthHeaders(true),
    body: JSON.stringify({
      filename: uploadFile.name,
      contentType,
      fileSize: uploadFile.size,
      scope: options?.scope || 'default',
    }),
  });
  if (!initRes.ok) {
    const err = await initRes.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to start fast parallel upload');
  }

  const { uploadId, key, publicUrl, chunkSize, parts, mediaType } = (await initRes.json()) as {
    uploadId: string;
    key: string;
    publicUrl: string;
    chunkSize: number;
    parts: Array<{ partNumber: number; uploadUrl: string }>;
    mediaType: 'image' | 'video';
  };

  const partProgress = new Array<number>(parts.length).fill(0);
  const completedParts: Array<{ PartNumber: number; ETag?: string }> = [];
  let forceProxy = false;

  const reportCombined = () => {
    report(partProgress.reduce((acc, n) => acc + n, 0));
  };
  reportCombined();

  const uploadSinglePart = async (partInfo: { partNumber: number; uploadUrl: string }, idx: number) => {
    const start = (partInfo.partNumber - 1) * chunkSize;
    const end = Math.min(uploadFile.size, start + chunkSize);
    const chunk = uploadFile.slice(start, end);

    let lastErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (options?.abortController?.cancelled) throw new Error('Upload cancelled');
      try {
        let res: { etag?: string };
        if (!forceProxy) {
          try {
            res = await putBlobWithProgress(
              partInfo.uploadUrl,
              chunk,
              {},
              (loaded) => {
                partProgress[idx] = loaded;
                reportCombined();
              },
              activeXhrs
            );
          } catch (directErr: any) {
            if (options?.abortController?.cancelled) throw directErr;
            const msg = String(directErr?.message || '');
            if (msg.includes('CORS') || msg.includes('HTTP 0')) {
              forceProxy = true;
              const authHdrs = getAuthHeaders(false) as Record<string, string>;
              const proxyUrl = `${API_URL}/upload/multipart/part-proxy?key=${encodeURIComponent(key)}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partInfo.partNumber}`;
              res = await putBlobWithProgress(
                proxyUrl,
                chunk,
                { ...authHdrs, 'Content-Type': 'application/octet-stream' },
                (loaded) => {
                  partProgress[idx] = loaded;
                  reportCombined();
                },
                activeXhrs
              );
            } else {
              throw directErr;
            }
          }
        } else {
          const authHdrs = getAuthHeaders(false) as Record<string, string>;
          const proxyUrl = `${API_URL}/upload/multipart/part-proxy?key=${encodeURIComponent(key)}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partInfo.partNumber}`;
          res = await putBlobWithProgress(
            proxyUrl,
            chunk,
            { ...authHdrs, 'Content-Type': 'application/octet-stream' },
            (loaded) => {
              partProgress[idx] = loaded;
              reportCombined();
            },
            activeXhrs
          );
        }

        partProgress[idx] = chunk.size;
        completedParts.push({ PartNumber: partInfo.partNumber, ETag: res.etag });
        reportCombined();
        return;
      } catch (err: any) {
        lastErr = err;
        if (options?.abortController?.cancelled) throw err;
        partProgress[idx] = 0;
        reportCombined();
        if (attempt < 2) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    throw lastErr || new Error(`Part ${partInfo.partNumber} failed`);
  };

  try {
    let nextIdx = 0;
    const workers = Math.min(UPLOAD_CONCURRENCY, parts.length);
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (true) {
          if (options?.abortController?.cancelled) throw new Error('Upload cancelled');
          const myIdx = nextIdx++;
          if (myIdx >= parts.length) return;
          await uploadSinglePart(parts[myIdx], myIdx);
        }
      })
    );

    const completeRes = await fetch(`${API_URL}/upload/multipart/complete`, {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({ key, uploadId, parts: completedParts }),
    });
    if (!completeRes.ok) {
      const err = await completeRes.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to finalize uploaded file');
    }

    options?.onProgress?.({
      percent: 100,
      loadedBytes: uploadFile.size,
      totalBytes: uploadFile.size,
      speedBps: uploadFile.size / Math.max(0.2, (Date.now() - startTime) / 1000),
    });

    return {
      url: publicUrl,
      key,
      type: mediaType === 'video' ? 'video' : 'image',
    };
  } catch (err) {
    fetch(`${API_URL}/upload/multipart/abort`, {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({ key, uploadId }),
    }).catch(() => {});
    throw err;
  }
}
