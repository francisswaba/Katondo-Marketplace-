'use client';

import { useEffect, useRef, useState } from 'react';

/** Plays a live or recorded HLS stream with hls.js; the browser's own HLS player is the fallback (iPhones). */
export default function LivePlayer({ src, poster, live }: { src: string; poster?: string | null; live: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const element = video.current;
    if (!element) return undefined;
    setProblem('');
    // Browsers may block autoplay; if they do, the viewer's play button still works.
    const start = () => { element.play().catch(() => undefined); };
    const native = () => { element.src = src; element.addEventListener('loadedmetadata', start, { once: true }); };
    let destroyed = false;
    let hls: { destroy: () => void } | null = null;
    import('hls.js').then(({ default: Hls }) => {
      if (destroyed) return;
      // Some desktop browsers say they can play HLS themselves and then can't, so hls.js goes first and the browser's own player is the fallback (iPhones).
      if (!Hls.isSupported()) {
        if (element.canPlayType('application/vnd.apple.mpegurl')) native(); else setProblem('This browser can’t play live video. Try Chrome, Safari or the Katondo app.');
        return;
      }
      const instance = new Hls({ lowLatencyMode: live, backBufferLength: 30 });
      instance.on(Hls.Events.MANIFEST_PARSED, start);
      instance.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) setProblem(live ? 'The video stopped. It may be reconnecting; give it a moment.' : 'This recording couldn’t play.'); });
      instance.loadSource(src);
      instance.attachMedia(element);
      hls = instance;
    }).catch(() => { if (element.canPlayType('application/vnd.apple.mpegurl')) native(); else setProblem('The video player couldn’t load.'); });
    return () => { destroyed = true; hls?.destroy(); };
  }, [src, live]);
  return (
    <div className="live-player">
      <video ref={video} controls playsInline autoPlay muted={live} poster={poster ?? undefined} aria-label={live ? 'Live video' : 'Recorded video'} />
      {live && <span className="live-badge"><span className="live-dot" aria-hidden="true" />Live</span>}
      {problem && <p className="live-problem" role="status">{problem}</p>}
    </div>
  );
}
