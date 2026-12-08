'use client';

import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './LocationPicker.css';

export type Pin = { lat: number; lng: number };

const LUSAKA: Pin = { lat: -15.4167, lng: 28.2833 };
// Free vector tiles from OpenFreeMap (OpenStreetMap data); no key needed.
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const inZambia = (pin: Pin) => pin.lat >= -18.2 && pin.lat <= -8.1 && pin.lng >= 21.9 && pin.lng <= 33.8;

type Props = {
  pin: Pin | null;
  landmark: string;
  onChange: (pin: Pin | null, landmark: string) => void;
  /** Who will see the pin, in plain words. */
  sharedWith?: string;
  landmarkLabel?: string;
};

/** Use my location → adjust the pin on a map (tap or drag) → add a landmark in words. Every part is optional. */
export default function LocationPicker({ pin, landmark, onChange, sharedWith = 'the seller and anyone delivering this order', landmarkLabel = 'Nearest landmark or directions' }: Props) {
  const [mapOpen, setMapOpen] = useState(Boolean(pin));
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState(false);
  const [locating, setLocating] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const latest = useRef({ pin, landmark, onChange });
  latest.current = { pin, landmark, onChange };

  function setPin(next: Pin | null) { latest.current.onChange(next, latest.current.landmark); }

  // Build the map once it's wanted, so people who only type never download it.
  useEffect(() => {
    if (!mapOpen || !container.current || map.current) return undefined;
    let cancelled = false;
    void import('maplibre-gl').then(({ Map, Marker, NavigationControl }) => {
      if (cancelled || !container.current) return;
      const start = latest.current.pin ?? LUSAKA;
      const instance = new Map({ container: container.current, style: MAP_STYLE, center: [start.lng, start.lat], zoom: latest.current.pin ? 16 : 11, attributionControl: { compact: true } });
      instance.addControl(new NavigationControl({ showCompass: false }), 'top-right');
      const place = (lng: number, lat: number) => {
        if (!marker.current) {
          marker.current = new Marker({ draggable: true }).setLngLat([lng, lat]).addTo(instance);
          marker.current.on('dragend', () => { const at = marker.current!.getLngLat(); setPin({ lat: at.lat, lng: at.lng }); setStatus('Pin moved. Drag it again if it’s not quite right.'); });
        } else marker.current.setLngLat([lng, lat]);
      };
      instance.on('click', (event) => { place(event.lngLat.lng, event.lngLat.lat); setPin({ lat: event.lngLat.lat, lng: event.lngLat.lng }); setProblem(false); setStatus('Pin placed. Drag it to fine-tune.'); });
      instance.on('load', () => { if (latest.current.pin) place(latest.current.pin.lng, latest.current.pin.lat); });
      map.current = instance;
    });
    return () => { cancelled = true; };
  }, [mapOpen]);

  // Keep the marker and view in step when the pin changes from outside (use my location, remove).
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    if (!pin) { marker.current?.remove(); marker.current = null; return; }
    if (!marker.current) {
      void import('maplibre-gl').then(({ Marker }) => {
        if (!map.current || marker.current || !latest.current.pin) return;
        marker.current = new Marker({ draggable: true }).setLngLat([latest.current.pin.lng, latest.current.pin.lat]).addTo(map.current);
        marker.current.on('dragend', () => { const at = marker.current!.getLngLat(); setPin({ lat: at.lat, lng: at.lng }); });
      });
    } else marker.current.setLngLat([pin.lng, pin.lat]);
    instance.flyTo({ center: [pin.lng, pin.lat], zoom: Math.max(instance.getZoom(), 16), duration: 600 });
  }, [pin]);

  useEffect(() => () => { map.current?.remove(); map.current = null; marker.current = null; }, []);

  function useMyLocation() {
    if (!('geolocation' in navigator)) { setProblem(true); setStatus('This browser can’t share your location. Tap the map or type where you are.'); setMapOpen(true); return; }
    setLocating(true); setProblem(false); setStatus('Finding you…');
    navigator.geolocation.getCurrentPosition((position) => {
      setLocating(false);
      const found = { lat: position.coords.latitude, lng: position.coords.longitude };
      setMapOpen(true);
      if (!inZambia(found)) { setProblem(true); setStatus('Your phone says you’re outside Zambia. Tap the map to choose where the order should go.'); return; }
      setPin(found);
      setStatus(position.coords.accuracy > 200
        ? `Found you, but only to about ${Math.round(position.coords.accuracy)} m. Drag the pin to the right spot.`
        : 'Found you. Drag the pin if the spot isn’t exact.');
    }, (error) => {
      setLocating(false); setProblem(true); setMapOpen(true);
      setStatus(error.code === error.PERMISSION_DENIED
        ? 'Location is blocked for this site. Tap the map or type your landmark below instead.'
        : error.code === error.TIMEOUT ? 'Finding you took too long. Try again, or tap the map.' : 'We couldn’t find you. Tap the map or type your landmark.');
    }, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 });
  }

  return (
    <div className="location-picker">
      <div className="lp-actions">
        <button type="button" className="button-quiet" onClick={useMyLocation} disabled={locating}>{locating ? 'Finding you…' : 'Use my current location'}</button>
        {!mapOpen && <button type="button" className="button-quiet" onClick={() => setMapOpen(true)}>Choose on the map</button>}
        {pin && <button type="button" className="button-quiet" onClick={() => { setPin(null); setStatus('Pin removed.'); }}>Remove pin</button>}
      </div>
      {mapOpen && <div ref={container} className="lp-map" role="application" aria-label="Map. Tap to place your pin." />}
      <p className={`lp-status${problem ? ' is-problem' : ''}`} role="status" aria-live="polite">{status}</p>
      <label className="checkout-field">{landmarkLabel} <small>(optional)</small>
        <input maxLength={200} value={landmark} onChange={(event) => latest.current.onChange(latest.current.pin, event.target.value)} placeholder="For example: opposite Shoprite, blue gate" />
      </label>
      <p className="lp-note">{pin ? `Pin saved. Only ${sharedWith} can see it.` : `A pin helps the driver or seller find you. Only ${sharedWith} can see it.`}</p>
    </div>
  );
}
