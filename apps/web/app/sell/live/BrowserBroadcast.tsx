'use client';

import { useEffect, useRef, useState } from 'react';

type Pass = { kind: 'livekit'; url: string; token: string } | { kind: 'whip'; url: string };
type Api = <T>(path: string, options?: { method?: string; body?: unknown }) => Promise<T>;

/**
 * Go live from this web page with the computer or phone camera. LiveKit sessions join a room; Cloudflare sessions
 * send WebRTC (WHIP) to a private address that only the seller receives. The page must stay open while live.
 */
export default function BrowserBroadcast({ streamId, api }: { streamId: string; api: Api }) {
  const preview = useRef<HTMLVideoElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const [state, setState] = useState<'idle' | 'starting' | 'sending'>('idle');
  const [error, setError] = useState('');
  useEffect(() => () => stop.current?.(), []);

  async function start() {
    setError(''); setState('starting');
    try {
      const pass = await api<Pass>(`/api/seller/live/${streamId}/browser`, { method: 'POST' });
      if (pass.kind === 'livekit') {
        const { Room, RoomEvent, createLocalTracks } = await import('livekit-client');
        const tracks = await createLocalTracks({ audio: true, video: { resolution: { width: 1280, height: 720, frameRate: 30 } } });
        const room = new Room();
        room.on(RoomEvent.Disconnected, () => { stop.current = null; setState('idle'); });
        await room.connect(pass.url, pass.token);
        for (const track of tracks) await room.localParticipant.publishTrack(track);
        const video = tracks.find((track) => track.kind === 'video');
        if (video && preview.current) video.attach(preview.current);
        stop.current = () => { tracks.forEach((track) => track.stop()); void room.disconnect(); };
      } else {
        const media = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, frameRate: 30 }, audio: true });
        const connection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }], bundlePolicy: 'max-bundle' });
        for (const track of media.getTracks()) connection.addTransceiver(track, { direction: 'sendonly' });
        await connection.setLocalDescription(await connection.createOffer());
        // Wait for the network addresses to be gathered; the offer is sent whole.
        await new Promise<void>((resolve) => {
          if (connection.iceGatheringState === 'complete') return resolve();
          const done = () => { if (connection.iceGatheringState === 'complete') resolve(); };
          connection.addEventListener('icegatheringstatechange', done);
          window.setTimeout(resolve, 3000);
        });
        const answer = await fetch(pass.url, { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: connection.localDescription?.sdp });
        if (!answer.ok) throw new Error('The video could not connect.');
        await connection.setRemoteDescription({ type: 'answer', sdp: await answer.text() });
        connection.addEventListener('connectionstatechange', () => { if (['failed', 'closed', 'disconnected'].includes(connection.connectionState)) { stop.current = null; setState('idle'); } });
        if (preview.current) preview.current.srcObject = media;
        stop.current = () => { media.getTracks().forEach((track) => track.stop()); connection.close(); };
      }
      setState('sending');
    } catch (failure) {
      stop.current?.(); stop.current = null; setState('idle');
      const name = (failure as Error).name;
      setError(name === 'NotAllowedError' ? 'Allow the camera and microphone in your browser, then try again.' : name === 'NotFoundError' ? 'No camera was found on this device.' : (failure as Error).message || 'The video could not start.');
    }
  }
  function end() { stop.current?.(); stop.current = null; if (preview.current) preview.current.srcObject = null; setState('idle'); }

  return (
    <div className="golive-browser">
      <video ref={preview} autoPlay muted playsInline aria-label="Your camera" style={{ width: '100%', maxWidth: 480, borderRadius: 12, background: '#000', display: state === 'sending' ? 'block' : 'none' }} />
      {state === 'sending'
        ? <button type="button" className="button-quiet" onClick={end}>Stop sending video</button>
        : <button type="button" className="button-primary" disabled={state === 'starting'} onClick={() => void start()}>{state === 'starting' ? 'Starting camera…' : 'Start camera and go live'}</button>}
      <p className="summary-small">Keep this page open while you’re live. If you close it, the video stops.</p>
      {error && <p className="studio-message error" role="alert">{error}</p>}
    </div>
  );
}
