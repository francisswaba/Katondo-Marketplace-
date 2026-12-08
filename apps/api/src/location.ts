/** Map pins. A pin is optional and must sit inside Zambia (generous box); the typed address stays the source of truth. */
export type Pin = { lat: number; lng: number };

const box = { south: -18.2, north: -8.1, west: 21.9, east: 33.8 };

/** Reads {lat, lng}. Returns null when none was sent, 'invalid' when it was sent but isn't a usable Zambian pin. */
export function readPin(value: unknown): Pin | null | 'invalid' {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'object') return 'invalid';
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return 'invalid';
  if (lat < box.south || lat > box.north || lng < box.west || lng > box.east) return 'invalid';
  // Six decimals is about 10 cm: plenty, and no more precision than a person confirmed.
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
}

export const pinProblem = 'That map pin looks to be outside Zambia. Move the pin, or remove it and type your location.';
