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
  type: 'image' | 'video' | 'file';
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
    apk: 'application/vnd.android.package-archive',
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
      type: mediaType === 'video' ? 'video' : mediaType === 'file' ? 'file' : 'image',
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
    mediaType: 'image' | 'video' | 'file';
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
      type: mediaType === 'video' ? 'video' : mediaType === 'file' ? 'file' : 'image',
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

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 12000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : '');
    r.onerror = () => resolve('');
    r.readAsDataURL(b);
  });
}

/**
 * Adaptive receipt compression (~35-85 KB JPEG, max 960px) keeping bank FT digits readable
 * even on weak 2G/3G networks.
 */
export async function compressReceiptImage(fileToCompress: File): Promise<{ blob: Blob; base64: string }> {
  if (!fileToCompress.type.startsWith('image/')) {
    const base64 = await blobToDataUrl(fileToCompress);
    return { blob: fileToCompress, base64 };
  }

  const encodeCanvas = (
    source: ImageBitmap | HTMLImageElement,
    srcW: number,
    srcH: number,
    maxDim: number,
    quality: number
  ): Promise<Blob | null> =>
    new Promise((resolve) => {
      let w = srcW;
      let h = srcH;
      if (w > maxDim || h > maxDim) {
        if (w > h) {
          h = Math.max(1, Math.round((h * maxDim) / w));
          w = maxDim;
        } else {
          w = Math.max(1, Math.round((w * maxDim) / h));
          h = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
    });

  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(fileToCompress);
      try {
        let blob = await encodeCanvas(bitmap, bitmap.width, bitmap.height, 960, 0.65);
        if (blob && blob.size > 95 * 1024) {
          const smaller = await encodeCanvas(bitmap, bitmap.width, bitmap.height, 960, 0.48);
          if (smaller && smaller.size < blob.size) blob = smaller;
        }
        if (blob && blob.size > 110 * 1024) {
          const compact = await encodeCanvas(bitmap, bitmap.width, bitmap.height, 760, 0.42);
          if (compact && compact.size < blob.size) blob = compact;
        }
        if (blob && blob.size > 0) {
          const finalBlob = blob.size < fileToCompress.size ? blob : fileToCompress;
          const base64 = await blobToDataUrl(finalBlob);
          return { blob: finalBlob, base64 };
        }
      } finally {
        bitmap.close?.();
      }
    }
  } catch {
    // Fall through to HTMLImageElement path
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(fileToCompress);
    img.onload = async () => {
      URL.revokeObjectURL(objectUrl);
      let blob = await encodeCanvas(img, img.width, img.height, 960, 0.65);
      if (blob && blob.size > 95 * 1024) {
        const smaller = await encodeCanvas(img, img.width, img.height, 800, 0.45);
        if (smaller && smaller.size < blob.size) blob = smaller;
      }
      const finalBlob = blob && blob.size > 0 && blob.size < fileToCompress.size ? blob : fileToCompress;
      const base64 = await blobToDataUrl(finalBlob);
      resolve({ blob: finalBlob, base64 });
    };
    img.onerror = async () => {
      URL.revokeObjectURL(objectUrl);
      const base64 = await blobToDataUrl(fileToCompress);
      resolve({ blob: fileToCompress, base64 });
    };
    img.src = objectUrl;
  });
}

/**
 * 3-tier resilient receipt upload for weak connections:
 * 1) Raw binary POST /api/upload/fast (0% base64 overhead, 12s timeout, 2 attempts)
 * 2) Compressed base64 POST /api/upload/direct (14s timeout, 2 attempts)
 * 3) Presigned R2 PUT fallback
 */
export async function uploadReceiptFast(
  fileToUpload: File,
  options?: {
    onPhase?: (phase: 'compressing' | 'uploading', sizeKb?: number) => void;
    isCancelled?: () => boolean;
  }
): Promise<{ url: string; sizeKb: number }> {
  const checkCancelled = () => {
    if (options?.isCancelled?.()) throw new Error('Cancelled');
  };

  const rawHeaders = getAuthHeaders(false) as Record<string, string>;
  const authOnlyHeaders: Record<string, string> = {};
  if (rawHeaders['x-telegram-init-data']) authOnlyHeaders['x-telegram-init-data'] = rawHeaders['x-telegram-init-data'];
  if (rawHeaders['x-pwa-auth']) authOnlyHeaders['x-pwa-auth'] = rawHeaders['x-pwa-auth'];
  if (rawHeaders['Authorization']) authOnlyHeaders['Authorization'] = rawHeaders['Authorization'];

  checkCancelled();
  options?.onPhase?.('compressing');
  const { blob, base64 } = await compressReceiptImage(fileToUpload).catch(async () => ({
    blob: fileToUpload as Blob,
    base64: await blobToDataUrl(fileToUpload),
  }));

  checkCancelled();
  const sizeKb = Math.max(1, Math.round(blob.size / 1024));
  options?.onPhase?.('uploading', sizeKb);

  const safeName = (fileToUpload.name || 'receipt').replace(/\.[^/.]+$/, '') + '.jpg';

  // Path 1: Raw binary POST /api/upload/fast
  for (let attempt = 0; attempt < 2; attempt++) {
    checkCancelled();
    try {
      const fastRes = await fetchWithTimeout(
        `${API_URL}/upload/fast?filename=${encodeURIComponent(safeName)}&contentType=image%2Fjpeg`,
        {
          method: 'POST',
          headers: { ...authOnlyHeaders, 'Content-Type': 'application/octet-stream' },
          body: blob,
        },
        12000
      );
      if (fastRes.ok) {
        const fData = await fastRes.json();
        const url = fData?.publicUrl || fData?.url;
        if (url) return { url, sizeKb };
      }
    } catch (err) {
      console.warn(`Fast receipt upload attempt ${attempt + 1} failed:`, err);
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
  }

  // Path 2: Compressed base64 POST /api/upload/direct
  if (base64) {
    for (let attempt = 0; attempt < 2; attempt++) {
      checkCancelled();
      try {
        const directRes = await fetchWithTimeout(
          `${API_URL}/upload/direct`,
          {
            method: 'POST',
            headers: { ...authOnlyHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              filename: safeName,
              contentType: 'image/jpeg',
              fileBase64: base64,
            }),
          },
          14000
        );
        if (directRes.ok) {
          const dData = await directRes.json();
          const url = dData?.publicUrl || dData?.url;
          if (url) return { url, sizeKb };
        }
      } catch (err) {
        console.warn(`Direct receipt upload attempt ${attempt + 1} failed:`, err);
      }
      if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
    }
  }

  // Path 3: Presigned direct-to-R2 PUT fallback
  checkCancelled();
  const res = await fetchWithTimeout(
    `${API_URL}/upload/presign`,
    {
      method: 'POST',
      headers: { ...authOnlyHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: safeName, contentType: blob.type || 'image/jpeg', fileSize: blob.size }),
    },
    10000
  );
  if (res.ok) {
    const { uploadUrl, publicUrl, resolvedContentType } = await res.json();
    const uploadRes = await fetchWithTimeout(
      uploadUrl,
      {
        method: 'PUT',
        headers: { 'Content-Type': resolvedContentType || blob.type || 'image/jpeg' },
        body: blob,
      },
      15000
    );
    if (uploadRes.ok) return { url: publicUrl, sizeKb };
  }

  throw new Error('Weak network prevented screenshot upload. Tap Retry or enter the FT / SMS code.');
}
