import { Image, Pressable, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { useTheme } from './kit';
import { Button, Notice, P } from './ui';

export type UploadedMedia = { key: string; id: string | null; type: 'image' | 'video'; url: string | null; thumbnailUrl: string | null; localUri: string; state: 'uploading' | 'ready' | 'error'; error?: string };

const maxPhotos = 10;
const maxVideoBytes = 60 * 1024 * 1024;

/** Photos and one video from the phone's library or camera, uploaded straight to Katondo. */
export default function MediaPicker({ items, onChange, disabledReason }: { items: UploadedMedia[]; onChange: (update: (current: UploadedMedia[]) => UploadedMedia[]) => void; disabledReason: string | null }) {
  const { theme } = useTheme();
  const { api } = useAuth();
  const [notice, setNotice] = useState('');

  async function upload(asset: ImagePicker.ImagePickerAsset) {
    const isVideo = asset.type === 'video';
    const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    onChange((current) => [...current, { key, id: null, type: isVideo ? 'video' : 'image', url: null, thumbnailUrl: null, localUri: asset.uri, state: 'uploading' }]);
    const update = (patch: Partial<UploadedMedia>) => onChange((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
    try {
      const data = await (await fetch(asset.uri)).blob();
      const type = asset.mimeType || (isVideo ? 'video/mp4' : 'image/jpeg');
      const result = await api<{ upload: { id: string; url: string; thumbnailUrl: string | null } }>('/api/seller/media', { method: 'POST', raw: { data, type } });
      update({ id: result.upload.id, url: result.upload.url, thumbnailUrl: result.upload.thumbnailUrl, state: 'ready' });
    } catch (failure) {
      update({ state: 'error', error: (failure as Error).message });
    }
  }

  async function add(source: 'library' | 'camera') {
    setNotice('');
    const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { setNotice(source === 'camera' ? 'Katondo needs camera access to take photos. You can allow it in your phone’s settings.' : 'Katondo needs access to your photos. You can allow it in your phone’s settings.'); return; }
    const options: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images', 'videos'], quality: 0.8, allowsMultipleSelection: source === 'library', selectionLimit: maxPhotos,
      videoMaxDuration: 120, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    };
    const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (result.canceled) return;
    let photos = items.filter((item) => item.type === 'image').length;
    let videoTaken = items.some((item) => item.type === 'video');
    for (const asset of result.assets) {
      const isVideo = asset.type === 'video';
      if (isVideo && videoTaken) { setNotice('A listing can have one video. Remove the current one to add another.'); continue; }
      if (isVideo && (asset.fileSize ?? 0) > maxVideoBytes) { setNotice('That video is over 60 MB. Trim it or record a shorter clip.'); continue; }
      if (!isVideo && photos >= maxPhotos) { setNotice(`A listing can have up to ${maxPhotos} photos.`); continue; }
      if (isVideo) videoTaken = true; else photos += 1;
      void upload(asset);
    }
  }

  function remove(item: UploadedMedia) {
    onChange((current) => current.filter((other) => other.key !== item.key));
    if (item.id) void api(`/api/seller/media/${item.id}`, { method: 'DELETE' }).catch(() => undefined);
  }
  function makeCover(item: UploadedMedia) {
    onChange((current) => [item, ...current.filter((other) => other.key !== item.key)]);
  }

  return (
    <View style={{ marginTop: 22 }}>
      <Text accessibilityRole="header" style={{ color: theme.ink, fontSize: 17, fontWeight: '700' }}>Photos and video</Text>
      <P muted small style={{ marginTop: 4 }}>Up to {maxPhotos} photos and one short video (up to 60 MB). The first photo is the one buyers see first. We remove location details from photos; videos keep theirs.</P>
      {disabledReason ? <Notice>{disabledReason}</Notice> : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
            {items.map((item, index) => (
              <View key={item.key} style={{ width: 100 }}>
                <View style={{ width: 100, height: 100, borderRadius: 12, overflow: 'hidden', backgroundColor: theme.line, opacity: item.state === 'uploading' ? 0.5 : 1 }}>
                  {item.type === 'image' ? <Image source={{ uri: item.thumbnailUrl ?? item.localUri }} style={{ width: 100, height: 100 }} accessibilityLabel={`Photo ${index + 1}`} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: theme.ink, fontSize: 28 }}>▶</Text></View>}
                  {index === 0 && item.type === 'image' && item.state === 'ready' && <Text style={{ position: 'absolute', left: 6, top: 6, backgroundColor: theme.ink, color: theme.paper, fontSize: 11, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' }}>Cover</Text>}
                </View>
                {item.state === 'uploading' && <P muted small>Uploading…</P>}
                {item.state === 'error' && <Text style={{ color: theme.danger, fontSize: 12 }}>{item.error}</Text>}
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  {index > 0 && item.type === 'image' && item.state === 'ready' && <Pressable accessibilityRole="button" accessibilityLabel={`Make photo ${index + 1} the cover`} onPress={() => makeCover(item)} hitSlop={6}><Text style={{ color: theme.brand, fontSize: 13, fontWeight: '600', paddingVertical: 4 }}>Cover</Text></Pressable>}
                  {item.state !== 'uploading' && <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.type === 'video' ? 'video' : `photo ${index + 1}`}`} onPress={() => remove(item)} hitSlop={6}><Text style={{ color: theme.danger, fontSize: 13, fontWeight: '600', paddingVertical: 4 }}>Remove</Text></Pressable>}
                </View>
              </View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            <Button label="Choose photos" kind="quiet" onPress={() => void add('library')} style={{ flex: 1 }} />
            <Button label="Take a photo" kind="quiet" onPress={() => void add('camera')} style={{ flex: 1 }} />
          </View>
          {notice ? <Notice>{notice}</Notice> : null}
        </>
      )}
    </View>
  );
}
