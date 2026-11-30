// Photos and videos staff upload (Phase 13). The browser prepares the photo sizes itself (so there is no server
// cost) and sends them to the Worker, which checks every file again, stores it in a private bucket and serves it.
import { forget, memo, MEMO_TTL_MS } from './memo';
import { supabase } from './supabase';
import type { UploadedFile, UploadedMedia } from './slots';

export const API_BASE = (import.meta.env.VITE_API_BASE ?? 'https://motrox-api.motrox-api.workers.dev/api/v1').replace(/\/+$/, '');
export const mediaUrl = (id: string, file: string) => `${API_BASE}/media/file/${id}/${file}`;

export const UPLOAD_LIMITS = { photoSource: 20 * 1024 * 1024, video: 40 * 1024 * 1024, maxPixels: 12000 } as const;

/** The sizes made from an uploaded photo: 800 wide for small spots and up to 1600 wide for large ones, never bigger than the original. */
export function planWidths(width: number): number[] {
  if (width <= 800) return [width];
  if (width <= 1600) return [800, width];
  return [800, 1600];
}

export const smallestImage = (m: UploadedMedia): UploadedFile | undefined =>
  m.files.filter((f) => f.role === 'image').sort((a, b) => (a.w ?? 0) - (b.w ?? 0))[0];
export const largestImage = (m: UploadedMedia): UploadedFile | undefined =>
  m.files.filter((f) => f.role === 'image').sort((a, b) => (b.w ?? 0) - (a.w ?? 0))[0];

/** The small picture shown for an uploaded photo or video. */
export function previewUrl(m: UploadedMedia): string | null {
  const f = m.kind === 'image' ? smallestImage(m) : m.files.find((x) => x.role === 'poster');
  return f ? mediaUrl(m.id, f.file) : null;
}
export const videoFile = (m: UploadedMedia): UploadedFile | undefined => m.files.find((f) => f.role === 'video');

/** The photo library, remembered for a few seconds and forgotten whenever a file is added or removed. Each caller gets its own list. */
export async function loadUploaded(): Promise<UploadedMedia[]> {
  return [...(await memo('uploads', MEMO_TTL_MS, fetchUploaded))];
}

async function fetchUploaded(): Promise<UploadedMedia[]> {
  const { data, error } = await supabase
    .from('media')
    .select('id, kind, name, alt, width, height, files, bytes, created_at, archived_at')
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw new Error('Could not load the uploads.');
  return (data ?? []) as UploadedMedia[];
}

export async function archiveMedia(id: string): Promise<void> {
  const { error } = await supabase.rpc('archive_media', { p_id: id });
  forget('uploads');
  if (error) throw new Error(/media_in_use/.test(error.message) ? 'This file is used by a saved edit. Reset that edit first.' : 'Could not remove it. Try again.');
}

export interface PreparedFile { field: string; role: UploadedFile['role']; blob: Blob; w?: number; h?: number }

function toWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b && b.type === 'image/webp' ? resolve(b) : reject(new Error('Your browser could not prepare this photo. Try a current version of Chrome, Edge or Safari.'))), 'image/webp', quality);
  });
}

/** Resizes a photo in the browser into the sizes the website uses (WebP). Also removes camera location data. */
export async function preparePhoto(file: File): Promise<{ files: PreparedFile[]; width: number; height: number }> {
  if (file.size > UPLOAD_LIMITS.photoSource) throw new Error('This photo is larger than 20 MB. Choose a smaller one.');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This file could not be read as a photo. Use a JPEG, PNG or WebP photo.');
  }
  const { width, height } = bitmap;
  if (width > UPLOAD_LIMITS.maxPixels || height > UPLOAD_LIMITS.maxPixels) throw new Error(`This photo is larger than ${UPLOAD_LIMITS.maxPixels} pixels on one side. Choose a smaller one.`);
  const files: PreparedFile[] = [];
  for (const [i, w] of planWidths(width).entries()) {
    const h = Math.max(1, Math.round((height * w) / width));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
    files.push({ field: `f${i}`, role: 'image', blob: await toWebp(canvas, 0.82), w, h });
  }
  bitmap.close();
  return { files, width, height };
}

/** A still picture from the first moments of a video, and the video's size. Best effort: no poster is fine. */
export async function readVideo(file: File): Promise<{ poster: PreparedFile | null; width: number | null; height: number | null }> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('This video could not be read. Use an MP4 (H.264) video.'));
    });
    const width = video.videoWidth || null;
    const height = video.videoHeight || null;
    let poster: PreparedFile | null = null;
    try {
      video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
      await new Promise<void>((resolve) => { video.onseeked = () => resolve(); setTimeout(resolve, 2000); });
      const w = Math.min(1920, video.videoWidth);
      const h = Math.round((video.videoHeight * w) / video.videoWidth);
      if (w > 0 && h > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d')!.drawImage(video, 0, 0, w, h);
        poster = { field: 'poster', role: 'poster', blob: await toWebp(canvas, 0.8), w, h };
      }
    } catch {
      poster = null;
    }
    return { poster, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const ERROR_TEXT: Record<string, string> = {
  not_allowed: 'Only staff signed in with two-factor can upload.',
  unauthorized: 'You are signed out. Sign in again.',
  origin_not_allowed: 'Uploads are not allowed from this address.',
  payload_too_large: 'That upload is too large.',
  file_too_large: 'One of the files is too large.',
  unsupported_file: 'That file type is not accepted. Use JPEG, PNG or WebP photos and MP4 videos.',
  bad_dimensions: 'That photo is too large in pixels.',
  dimensions_mismatch: 'The photo changed while it was being prepared. Try again.',
  not_configured: 'Uploads are not switched on yet (the storage bucket is not connected).',
  rate_limited: 'Too many uploads. Wait a minute and try again.',
  auth_unavailable: 'Could not check your sign-in. Try again.',
};

/** Prepares (resizes) and uploads one photo, as the upload panel does, and returns it. Used when a file is dropped onto the page. */
export async function uploadPhotoFile(file: File, alt: string): Promise<UploadedMedia> {
  const prepared = await preparePhoto(file);
  const name = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 120) || 'Dropped photo';
  return uploadMedia({ kind: 'image', name, alt: alt.slice(0, 300), files: prepared.files });
}

export async function uploadMedia(opts: { kind: 'image' | 'video'; name: string; alt: string; files: PreparedFile[]; width?: number | null; height?: number | null }): Promise<UploadedMedia> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error(ERROR_TEXT.unauthorized);
  const form = new FormData();
  form.set('meta', JSON.stringify({
    kind: opts.kind, name: opts.name, alt: opts.alt || undefined,
    files: opts.files.map((f, i) => ({
      field: f.field, role: f.role, w: f.w ?? (f.role === 'video' ? opts.width ?? undefined : undefined), h: f.h ?? (f.role === 'video' ? opts.height ?? undefined : undefined), i,
    })),
  }));
  for (const f of opts.files) form.set(f.field, new File([f.blob], f.field));
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/media`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; media?: Omit<UploadedMedia, 'created_at' | 'archived_at'> };
  if (!res.ok || !body.ok || !body.media) throw new Error(ERROR_TEXT[body.code ?? ''] ?? 'The upload did not work. Try again.');
  forget('uploads');
  return { ...body.media, created_at: new Date().toISOString(), archived_at: null };
}
