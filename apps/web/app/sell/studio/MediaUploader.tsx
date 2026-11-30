'use client';

import { useRef, useState } from 'react';
import { apiUrl } from '../../../lib/catalogue';

export type UploadedMedia = {
  key: string;
  id: string | null;
  type: 'image' | 'video';
  url: string | null;
  thumbnailUrl: string | null;
  name: string;
  state: 'uploading' | 'ready' | 'error';
  progress: number;
  error?: string;
};

const maxPhotos = 10;
const maxVideoBytes = 60 * 1024 * 1024;
const sendableImageTypes = ['image/jpeg', 'image/png', 'image/webp'];

/** Shrinks big photos on the phone before sending, which saves the seller's data. HEIC (iPhone) becomes JPEG where the browser can read it. */
async function preparePhoto(file: File): Promise<Blob> {
  const small = file.size <= 1.5 * 1024 * 1024 && sendableImageTypes.includes(file.type);
  if (small) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (blob) return blob;
  } catch { /* fall through */ }
  if (sendableImageTypes.includes(file.type)) return file;
  throw new Error('This browser can’t read that photo. Use a JPEG, PNG or WebP photo.');
}

function upload(body: Blob, contentType: string, token: string, onProgress: (value: number) => void) {
  return new Promise<{ id: string; type: 'image' | 'video'; url: string; thumbnailUrl: string | null }>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `${apiUrl}/api/seller/media`);
    request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.setRequestHeader('Content-Type', contentType || 'application/octet-stream');
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(event.loaded / event.total); };
    request.onload = () => {
      const payload = (() => { try { return JSON.parse(request.responseText); } catch { return null; } })();
      if (request.status === 201 && payload?.upload) resolve(payload.upload);
      else reject(new Error(payload?.error || (request.status === 413 ? 'That file is too large.' : 'That upload didn’t go through. Try again.')));
    };
    request.onerror = () => reject(new Error('The upload stopped. Check your connection and try again.'));
    request.send(body);
  });
}

export default function MediaUploader({ token, items, onChange, disabledReason }: {
  token: string | null;
  items: UploadedMedia[];
  onChange: (update: (current: UploadedMedia[]) => UploadedMedia[]) => void;
  disabledReason: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const photos = items.filter((item) => item.type === 'image');
  const hasVideo = items.some((item) => item.type === 'video');
  const busy = items.some((item) => item.state === 'uploading');

  async function addFiles(files: FileList | null) {
    if (!files?.length || !token) return;
    setNotice('');
    let photoCount = photos.length;
    let videoTaken = hasVideo;
    for (const file of Array.from(files)) {
      const isVideo = file.type.startsWith('video/');
      if (isVideo && videoTaken) { setNotice('A listing can have one video. Remove the current one to add another.'); continue; }
      if (isVideo && file.size > maxVideoBytes) { setNotice(`“${file.name}” is over 60 MB. Trim it or record a shorter clip.`); continue; }
      if (!isVideo && photoCount >= maxPhotos) { setNotice(`A listing can have up to ${maxPhotos} photos.`); continue; }
      if (isVideo) videoTaken = true; else photoCount += 1;

      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      onChange((current) => [...current, { key, id: null, type: isVideo ? 'video' : 'image', url: null, thumbnailUrl: null, name: file.name, state: 'uploading', progress: 0 }]);
      const update = (patch: Partial<UploadedMedia>) => onChange((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
      try {
        const body = isVideo ? file : await preparePhoto(file);
        const result = await upload(body, isVideo ? file.type : body.type, token, (progress) => update({ progress }));
        update({ id: result.id, url: result.url, thumbnailUrl: result.thumbnailUrl, state: 'ready', progress: 1 });
      } catch (error) {
        update({ state: 'error', error: (error as Error).message });
      }
    }
    if (input.current) input.current.value = '';
  }

  function remove(item: UploadedMedia) {
    onChange((current) => current.filter((other) => other.key !== item.key));
    // Files not yet on a saved listing are deleted straight away; saved ones go when the listing is saved without them.
    if (item.id && token) {
      fetch(`${apiUrl}/api/seller/media/${item.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
    }
  }

  function moveEarlier(item: UploadedMedia) {
    onChange((current) => {
      const index = current.findIndex((other) => other.key === item.key);
      if (index <= 0) return current;
      const next = [...current];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });
  }

  return (
    <section className="media-uploader" aria-labelledby="media-title">
      <h3 id="media-title">Photos and video</h3>
      <p className="studio-hint">Up to {maxPhotos} photos and one short video (up to 60 MB). The first photo is the one buyers see first. We remove location details from photos; videos keep theirs, so switch off location in your camera if you don’t want to share it.</p>
      {disabledReason
        ? <p className="media-disabled">{disabledReason}</p>
        : (
          <>
            {items.length > 0 && (
              <ul className="media-grid">
                {items.map((item, index) => (
                  <li key={item.key} className={`media-tile ${item.state}`}>
                    {item.state === 'ready' && item.type === 'image' && <img src={item.thumbnailUrl ?? item.url ?? ''} alt={`Photo ${index + 1}`} />}
                    {item.state === 'ready' && item.type === 'video' && <video src={item.url ?? ''} muted playsInline preload="metadata" aria-label="Video" />}
                    {item.state === 'uploading' && <span className="media-progress"><span style={{ width: `${Math.round(item.progress * 100)}%` }} /><small>{item.progress < 1 ? `Uploading ${Math.round(item.progress * 100)}%` : 'Processing…'}</small></span>}
                    {item.state === 'error' && <span className="media-error" role="alert">{item.error}</span>}
                    {index === 0 && item.type === 'image' && item.state === 'ready' && <span className="media-badge">Cover</span>}
                    {item.type === 'video' && item.state === 'ready' && <span className="media-badge">Video</span>}
                    <span className="media-actions">
                      {index > 0 && item.state === 'ready' && <button type="button" onClick={() => moveEarlier(item)} aria-label={`Move ${item.type === 'video' ? 'video' : `photo ${index + 1}`} earlier`}>Earlier</button>}
                      {item.state !== 'uploading' && <button type="button" onClick={() => remove(item)} aria-label={`Remove ${item.type === 'video' ? 'video' : `photo ${index + 1}`}`}>Remove</button>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <input ref={input} id="media-input" className="visually-hidden" type="file" multiple accept="image/*,video/mp4,video/quicktime,video/webm" onChange={(event) => void addFiles(event.target.files)} />
            <label htmlFor="media-input" className="button-quiet media-add" aria-disabled={busy}>{items.length ? 'Add more' : 'Add photos or a video'}</label>
            {notice && <p className="studio-message info" role="status">{notice}</p>}
          </>
        )}
    </section>
  );
}
