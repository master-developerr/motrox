import { useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { preparePhoto, readVideo, UPLOAD_LIMITS, uploadMedia, type PreparedFile } from '../lib/media';
import { formatBytes, type UploadedMedia } from '../lib/slots';

/** Upload a new photo (with its description) or video. */
export function UploadPanel({ kind, onDone }: { kind: 'image' | 'video'; onDone: (m: UploadedMedia) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [alt, setAlt] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(0); // clears the file input after an upload

  function choose(f: File | null) {
    setFile(f);
    setError(null);
    if (f && !name) setName(f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 120));
  }

  async function submit() {
    if (!file) return setError(kind === 'image' ? 'Choose a photo first.' : 'Choose a video first.');
    if (!name.trim()) return setError('Give it a name so you can find it later.');
    setError(null);
    try {
      let files: PreparedFile[];
      let width: number | null | undefined;
      let height: number | null | undefined;
      if (kind === 'image') {
        setBusy('Preparing the photo…');
        const p = await preparePhoto(file);
        files = p.files;
      } else {
        if (file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name)) throw new Error('Use an MP4 video (H.264). Most phones and editing apps can export one.');
        if (file.size > UPLOAD_LIMITS.video) throw new Error(`This video is ${formatBytes(file.size)}. The limit is 40 MB: shorten it or export it at a lower quality.`);
        setBusy('Reading the video…');
        const v = await readVideo(file);
        width = v.width;
        height = v.height;
        files = [{ field: 'video', role: 'video', blob: file }, ...(v.poster ? [v.poster] : [])];
      }
      setBusy('Uploading…');
      const media = await uploadMedia({ kind, name: name.trim(), alt: alt.trim(), files, width, height });
      setFile(null);
      setName('');
      setAlt('');
      setKey((k) => k + 1);
      onDone(media);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  }

  return (
    <div className="space-y-3 rounded-xl border border-concrete bg-paper p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`file-${kind}`}>{kind === 'image' ? 'Photo (JPEG, PNG or WebP)' : 'Video (MP4, up to 40 MB)'}</Label>
          <input
            key={key}
            id={`file-${kind}`}
            type="file"
            accept={kind === 'image' ? 'image/jpeg,image/png,image/webp' : 'video/mp4'}
            className="block w-full text-sm file:mr-3 file:rounded-full file:border-0 file:bg-carbon file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white"
            onChange={(e) => choose(e.target.files?.[0] ?? null)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`name-${kind}`}>Name (only you see this)</Label>
          <Input id={`name-${kind}`} className="h-10" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
      </div>
      {kind === 'image' ? (
        <div className="space-y-1.5">
          <Label htmlFor="upload-alt">Description of the photo (alt text)</Label>
          <Input id="upload-alt" className="h-10" maxLength={300} placeholder="For example: A technician checking the brakes of a BMW" value={alt} onChange={(e) => setAlt(e.target.value)} />
          <p className="text-sm text-gunmetal">Describe what the photo shows, for people who cannot see it and for Google. You can change it for each page later.</p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={busy !== null || !file} onClick={submit}>{busy ?? (kind === 'image' ? 'Upload the photo' : 'Upload the video')}</Button>
        {file ? <span className="text-sm text-gunmetal">{file.name} · {formatBytes(file.size)}</span> : null}
      </div>
      {error ? <p className="text-sm font-medium text-red-deep" role="alert">{error}</p> : null}
    </div>
  );
}
