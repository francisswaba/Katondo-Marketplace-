import { View } from 'react-native';
import { Notice } from './ui';

export type BroadcasterProps = { url: string; onState?: (state: 'idle' | 'connecting' | 'sending' | 'trouble') => void };

/** The camera broadcaster needs the phone app; the browser preview only shows this note. */
export default function LiveBroadcaster(_props: BroadcasterProps) {
  return <View><Notice>Streaming from the camera works in the Katondo phone app.</Notice></View>;
}
