import { useState } from 'react';
import { Linking, Modal, Platform, SafeAreaView, View } from 'react-native';
import * as Location from 'expo-location';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useTheme } from './kit';
import { Button, Field, Notice, P } from './ui';

export type Pin = { lat: number; lng: number };

const LUSAKA: Pin = { lat: -15.4167, lng: 28.2833 };
const inZambia = (pin: Pin) => pin.lat >= -18.2 && pin.lat <= -8.1 && pin.lng >= 21.9 && pin.lng <= 33.8;

/** The map page inside the WebView: MapLibre with free OpenFreeMap tiles. Tap or drag to move the pin; it reports back to the app. */
const mapPage = (start: Pin, hasPin: boolean) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link href="https://unpkg.com/maplibre-gl@5/dist/maplibre-gl.css" rel="stylesheet"><script src="https://unpkg.com/maplibre-gl@5/dist/maplibre-gl.js"></script>
<style>html,body,#m{margin:0;height:100%;font-family:-apple-system,system-ui,sans-serif}#e{padding:16px;display:none}</style></head><body><div id="m"></div><p id="e">The map couldn’t load. Check your connection, then close this and try again.</p><script>
function send(o){window.ReactNativeWebView.postMessage(JSON.stringify(o))}
try{
var map=new maplibregl.Map({container:'m',style:'https://tiles.openfreemap.org/styles/liberty',center:[${start.lng},${start.lat}],zoom:${hasPin ? 16 : 11}});
map.addControl(new maplibregl.NavigationControl({showCompass:false}),'top-right');
var marker=null;
function put(lng,lat){if(!marker){marker=new maplibregl.Marker({draggable:true}).setLngLat([lng,lat]).addTo(map);marker.on('dragend',function(){var p=marker.getLngLat();send({lat:p.lat,lng:p.lng})})}else{marker.setLngLat([lng,lat])}}
map.on('load',function(){${hasPin ? `put(${start.lng},${start.lat});` : ''}});
map.on('click',function(e){put(e.lngLat.lng,e.lngLat.lat);send({lat:e.lngLat.lat,lng:e.lngLat.lng})});
}catch(err){document.getElementById('m').style.display='none';document.getElementById('e').style.display='block'}
</script></body></html>`;

/** Use my location → adjust the pin on a map → add a landmark in words. Every part is optional. */
export default function LocationField({ pin, landmark, onChange, sharedWith = 'the seller and anyone delivering this order' }: {
  pin: Pin | null; landmark: string; onChange: (pin: Pin | null, landmark: string) => void; sharedWith?: string;
}) {
  const { theme } = useTheme();
  const [status, setStatus] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [locating, setLocating] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [draft, setDraft] = useState<Pin | null>(null);

  async function useMyLocation() {
    setLocating(true); setStatus({ tone: 'info', text: 'Finding you…' });
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setStatus({ tone: 'error', text: 'Location is turned off for Katondo. You can still choose on the map or type your landmark below.' });
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const found = { lat: position.coords.latitude, lng: position.coords.longitude };
      if (!inZambia(found)) { setStatus({ tone: 'error', text: 'Your phone says you’re outside Zambia. Choose the spot on the map instead.' }); return; }
      onChange(found, landmark);
      const accuracy = position.coords.accuracy ?? 0;
      setStatus({ tone: 'info', text: accuracy > 200 ? `Found you, but only to about ${Math.round(accuracy)} m. Check the pin on the map.` : 'Found you. Check the pin on the map if the spot isn’t exact.' });
    } catch {
      setStatus({ tone: 'error', text: 'We couldn’t find you. Choose the spot on the map or type your landmark.' });
    } finally { setLocating(false); }
  }

  function onMessage(event: WebViewMessageEvent) {
    try {
      const next = JSON.parse(event.nativeEvent.data) as Pin;
      if (typeof next.lat === 'number' && typeof next.lng === 'number') setDraft(next);
    } catch { /* ignore stray messages */ }
  }

  const start = draft ?? pin ?? LUSAKA;
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <Button label={locating ? 'Finding you…' : 'Use my current location'} kind="quiet" onPress={() => void useMyLocation()} disabled={locating} />
      {Platform.OS !== 'web' && <Button label={pin ? 'Adjust the pin on the map' : 'Choose on the map'} kind="quiet" onPress={() => { setDraft(pin); setMapOpen(true); }} />}
      {pin && (
        <View style={{ gap: 4 }}>
          <P small muted>Pin saved ({pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}).</P>
          <Button label="Check it in maps" kind="text" onPress={() => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${pin.lat},${pin.lng}`)} />
          <Button label="Remove pin" kind="dangerText" onPress={() => { onChange(null, landmark); setStatus({ tone: 'info', text: 'Pin removed.' }); }} />
        </View>
      )}
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      <Field label="Nearest landmark or directions (optional)" maxLength={200} value={landmark} onChangeText={(text) => onChange(pin, text)} placeholder="For example: opposite Shoprite, blue gate" />
      <P small muted>{pin ? 'Only' : 'A pin helps the driver or seller find you. Only'} {sharedWith} can see it.</P>

      <Modal visible={mapOpen} animationType="slide" onRequestClose={() => setMapOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.paper }}>
          <View style={{ flex: 1 }}>
            <WebView originWhitelist={['*']} source={{ html: mapPage(start, Boolean(draft ?? pin)) }} onMessage={onMessage} javaScriptEnabled geolocationEnabled={false} />
          </View>
          <View style={{ padding: 16, gap: 8 }}>
            <P small muted>{draft ? 'Tap the map or drag the pin to move it.' : 'Tap the map to place your pin.'}</P>
            <Button label="Use this pin" disabled={!draft || !inZambia(draft)} onPress={() => { if (draft) onChange(draft, landmark); setMapOpen(false); setStatus({ tone: 'info', text: 'Pin saved.' }); }} />
            <Button label="Cancel" kind="quiet" onPress={() => setMapOpen(false)} />
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}
