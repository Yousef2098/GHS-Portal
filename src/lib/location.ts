import { BLUEPRINT_LIMITS, clampString } from './blueprint';

export const GOOGLE_MAPS_API_KEY: string =
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

export interface CapturedLocation {
  hasLocation: boolean;
  lat: number;
  lng: number;
  accuracyM: number;
  label: string;
  status: 'captured' | 'denied' | 'unavailable';
}

function clampCoord(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(max, Math.max(min, Number(val.toFixed(6))));
}

function clampAccuracy(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(BLUEPRINT_LIMITS.LOCATION_ACCURACY_MAX, Math.max(0, Math.round(val)));
}

export async function reverseGeocodeCoords(lat: number, lng: number): Promise<string | null> {
  if (!GOOGLE_MAPS_API_KEY) return null;

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 3500);

  try {
    const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
    url.searchParams.set('location.latitude', String(lat));
    url.searchParams.set('location.longitude', String(lng));
    url.searchParams.set('languageCode', 'en');
    url.searchParams.set('key', GOOGLE_MAPS_API_KEY);

    const response = await fetch(url.toString(), {
      method: 'GET',
      signal: controller.signal,
    });

    if (response.status === 429) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      return null;
    }

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    if (data?.error?.status === 'RESOURCE_EXHAUSTED') {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      return null;
    }

    const formatted: unknown = data?.results?.[0]?.formattedAddress;
    if (typeof formatted === 'string' && formatted.trim().length > 0) {
      return clampString(formatted, BLUEPRINT_LIMITS.LOCATION_LABEL_MAX);
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function captureCurrentLocation(): Promise<CapturedLocation> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      hasLocation: false,
      lat: 0,
      lng: 0,
      accuracyM: 0,
      label: 'Geolocation not supported',
      status: 'unavailable',
    };
  }

  return new Promise<CapturedLocation>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = clampCoord(pos.coords.latitude, -90, 90);
        const lng = clampCoord(pos.coords.longitude, -180, 180);
        const accuracyM = clampAccuracy(pos.coords.accuracy);
        const fallbackCoords = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

        const address = await reverseGeocodeCoords(lat, lng);
        resolve({
          hasLocation: true,
          lat,
          lng,
          accuracyM,
          label: clampString(address || fallbackCoords, BLUEPRINT_LIMITS.LOCATION_LABEL_MAX),
          status: 'captured',
        });
      },
      (err) => {
        const denied = err.code === err.PERMISSION_DENIED;
        resolve({
          hasLocation: false,
          lat: 0,
          lng: 0,
          accuracyM: 0,
          label: denied ? 'Location permission denied' : 'Location signal unavailable',
          status: denied ? 'denied' : 'unavailable',
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 15000,
      }
    );
  });
}

export function formatMapsHref(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
}
