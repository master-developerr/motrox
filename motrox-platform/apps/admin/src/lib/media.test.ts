import { describe, expect, it } from 'vitest';
import { largestImage, mediaUrl, planWidths, previewUrl, smallestImage, videoFile } from './media';
import type { UploadedMedia } from './slots';

const f = (file: string, role: 'image' | 'video' | 'poster' | 'webm', w?: number) => ({ file, role, w, h: w ? Math.round(w * 0.6) : undefined, bytes: 10, sha256: 'a'.repeat(64), mime: 'image/webp' });
const photo: UploadedMedia = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', kind: 'image', name: 'Front', alt: null, width: 1600, height: 960, files: [f('1600w.webp', 'image', 1600), f('800w.webp', 'image', 800)], bytes: 20, created_at: '', archived_at: null };
const video: UploadedMedia = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', kind: 'video', name: 'Hero', alt: null, width: 1920, height: 1080, files: [f('video.mp4', 'video'), f('poster.webp', 'poster', 1920)], bytes: 20, created_at: '', archived_at: null };

describe('the sizes made from an uploaded photo', () => {
  it('never makes a size bigger than the original', () => {
    expect(planWidths(500)).toEqual([500]);
    expect(planWidths(800)).toEqual([800]);
    expect(planWidths(1200)).toEqual([800, 1200]);
    expect(planWidths(1600)).toEqual([800, 1600]);
    expect(planWidths(4000)).toEqual([800, 1600]);
  });
});

describe('addresses of uploaded files', () => {
  it('points at the Worker, one folder per upload', () => {
    expect(mediaUrl(photo.id, '800w.webp')).toMatch(new RegExp(`^https://[^/]+/api/v1/media/file/${photo.id}/800w\\.webp$`));
  });
  it('picks the small picture for lists and the large one for the page', () => {
    expect(smallestImage(photo)?.file).toBe('800w.webp');
    expect(largestImage(photo)?.file).toBe('1600w.webp');
    expect(previewUrl(photo)).toContain('800w.webp');
  });
  it('shows a video by its still picture, and finds its file', () => {
    expect(previewUrl(video)).toContain('poster.webp');
    expect(videoFile(video)?.file).toBe('video.mp4');
    expect(previewUrl({ ...video, files: [f('video.mp4', 'video')] })).toBeNull();
  });
});
