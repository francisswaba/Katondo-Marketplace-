import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { callback } from 'react-native-nitro-modules';
import { RtmpPublisherView, requestRtmpPermissions, type RtmpPublisherViewMethods } from 'react-native-nitro-rtmp-publisher';
import { useTheme } from './kit';
import { Button, Check, Notice, P, Row } from './ui';
import type { BroadcasterProps } from './LiveBroadcaster';

type State = 'idle' | 'connecting' | 'sending' | 'trouble';
const label: Record<State, string> = { idle: 'Camera ready', connecting: 'Connecting…', sending: 'Sending video', trouble: 'Connection problem, trying again…' };

/**
 * Sends the phone camera to Mux from inside the app. The seller can keep streaming if they switch apps
 * (Android shows a "streaming" notification while that is on).
 */
export default function LiveBroadcaster({ url, onState }: BroadcasterProps) {
  const { theme } = useTheme();
  const publisher = useRef<RtmpPublisherViewMethods | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [state, setState] = useState<State>('idle');
  const [front, setFront] = useState(false);
  const [background, setBackground] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');

  const change = (next: State) => { setState(next); onState?.(next); };

  useEffect(() => { void requestRtmpPermissions().then(({ granted }) => setAllowed(granted)).catch(() => setAllowed(false)); }, []);
  useEffect(() => () => { try { publisher.current?.stopStream(); publisher.current?.stopPreview(); } catch { /* already stopped */ } }, []);

  const hybridRef = useMemo(() => callback((ref: RtmpPublisherViewMethods) => {
    publisher.current = ref;
    // Settings are modest on purpose: 720p, 30 frames, 1.8 Mbps ceiling. The library lowers the quality by itself when the signal is weak.
    ref.prepareVideo(1280, 720, 30, 1_800_000, 2, ref.getCameraOrientation());
    ref.prepareAudio(96_000, 44_100, false);
    ref.startPreview('back', 1280, 720);
    ref.setAutoReconnect(8, 2000);
    ref.setAdaptiveBitrate(1_800_000, 20, 10);
    ref.setOnConnectionEvent((event) => {
      if (event === 'connectionSuccess') change('sending');
      else if (event === 'connectionStarted') change('connecting');
      else if (event === 'reconnecting') change('trouble');
      else if (event === 'connectionFailed' || event === 'authError') { change('idle'); setError('The video could not connect. Check your signal and start again.'); }
      else if (event === 'disconnect') change('idle');
    });
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  function start() { setError(''); change('connecting'); try { publisher.current?.startStream(url); } catch { change('idle'); setError('The camera could not start. Close the app and open it again.'); } }
  function stop() { try { publisher.current?.stopStream(); } catch { /* already stopped */ } change('idle'); }
  function flip() { try { const next = !front; setFront(next); publisher.current?.switchCamera(); } catch { setError('The camera could not be switched.'); } }
  function mute(on: boolean) { setMuted(on); try { publisher.current?.setAudioMuted(on); } catch { /* ignore */ } }

  if (allowed === null) return <P muted>Asking for camera access…</P>;
  if (!allowed) return <Notice tone="error">Katondo needs the camera and microphone to go live. Allow both in your phone’s settings for Katondo, then come back here.</Notice>;

  const live = state === 'sending' || state === 'trouble' || state === 'connecting';
  return (
    <View>
      <View style={{ height: 420, borderRadius: 22, overflow: 'hidden', backgroundColor: '#000' }}>
        <RtmpPublisherView
          style={StyleSheet.absoluteFill}
          videoCodec="h264" audioCodec="aac" aspectRatioMode="adjust" audioSource="camcorder" streamMode="balanced" forceHardwareCodec thermalWarningThreshold="severe" noiseSuppression={false} autoRotateStream={false} mirrorStream={false}
          mirrorPreview={front}
          foregroundServiceTitle={background && Platform.OS === 'android' ? 'Katondo live video' : ''}
          foregroundServiceText={background && Platform.OS === 'android' ? 'You are streaming to your viewers.' : ''}
          foregroundServiceIcon="" pictureInPictureEnabled={false}
          hybridRef={hybridRef}
        />
        <View style={{ position: 'absolute', top: 12, left: 12, backgroundColor: state === 'sending' ? theme.live : 'rgba(0,0,0,0.6)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 }}>
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>{state === 'sending' ? '● ' : ''}{label[state]}</Text>
        </View>
      </View>
      <Row style={{ marginTop: 12 }}>
        {live
          ? <Button label="Stop sending video" kind="quiet" onPress={stop} style={{ flex: 1 }} />
          : <Button label="Start sending video" onPress={start} style={{ flex: 1 }} />}
        <Button label="Flip camera" kind="quiet" onPress={flip} disabled={state === 'connecting'} />
      </Row>
      <Check checked={muted} onChange={mute}>Mute my microphone</Check>
      {Platform.OS === 'android' && (
        <>
          <Check checked={background} onChange={setBackground} >Keep streaming if I switch to another app</Check>
          <P muted small>Set this before you start. A “streaming” notification shows while it is on. The phone uses more battery.</P>
        </>
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </View>
  );
}
