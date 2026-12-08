'use client';

import { useEffect, useRef, useState } from 'react';

/** Watches a LiveKit live session: joins the room as a viewer and shows the seller's video and sound. */
export default function LiveKitPlayer({ streamId, apiUrl }: { streamId: string; apiUrl: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [problem, setProblem] = useState('');
  const [waiting, setWaiting] = useState(true);
  const [muted, setMuted] = useState(true);
  useEffect(() => {
    let closed = false;
    let leave: (() => void) | null = null;
    (async () => {
      const pass = await fetch(`${apiUrl}/api/live/${encodeURIComponent(streamId)}/watch-token`).then((response) => response.ok ? response.json() as Promise<{ url: string; token: string }> : null).catch(() => null);
      if (!pass) { setProblem('The video isn’t available right now.'); return; }
      const { Room, RoomEvent, Track } = await import('livekit-client');
      if (closed) return;
      const room = new Room({ adaptiveStream: true, dynacast: true });
      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Video && video.current) { track.attach(video.current); setWaiting(false); }
        if (track.kind === Track.Kind.Audio && audio.current) track.attach(audio.current);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => { track.detach(); if (track.kind === Track.Kind.Video) setWaiting(true); });
      room.on(RoomEvent.Disconnected, () => { if (!closed) setProblem('The video stopped. It may be reconnecting; give it a moment.'); });
      await room.connect(pass.url, pass.token).catch(() => setProblem('The video couldn’t connect.'));
      leave = () => { void room.disconnect(); };
    })();
    return () => { closed = true; leave?.(); };
  }, [streamId, apiUrl]);
  useEffect(() => { if (audio.current) audio.current.muted = muted; if (video.current) video.current.muted = true; }, [muted, waiting]);
  return (
    <div className="live-player">
      <video ref={video} autoPlay playsInline muted aria-label="Live video" />
      <audio ref={audio} autoPlay />
      <span className="live-badge"><span className="live-dot" aria-hidden="true" />Live</span>
      {muted && !waiting && <button type="button" className="button-quiet" style={{ position: 'absolute', right: 12, bottom: 12 }} onClick={() => setMuted(false)}>Tap for sound</button>}
      {waiting && !problem && <p className="live-problem" role="status">Connecting…</p>}
      {problem && <p className="live-problem" role="status">{problem}</p>}
    </div>
  );
}
