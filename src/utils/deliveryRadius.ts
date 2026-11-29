import { STORE_COORDINATES } from '../data/sampleCatalog';
import type { SavedAddress, StoreSettings } from '../types/canteen';

export interface GeoCoordinates {
  lat: number;
  lng: number;
}

export const DEFAULT_CANTEEN_COORDS: GeoCoordinates = {
  lat: STORE_COORDINATES.lat,
  lng: STORE_COORDINATES.lng,
};

export const DEFAULT_MAX_DELIVERY_RADIUS_KM = 5;
export const MIN_DELIVERY_RADIUS_KM = 0.5;
export const MAX_DELIVERY_RADIUS_KM = 100;

export type DeliveryEligibilityStatus = 'available' | 'unserviceable' | 'unverified';

export interface DeliveryEligibilityResult {
  status: DeliveryEligibilityStatus;
  eligible: boolean;
  distanceKm: number | null;
  maxRadiusKm: number;
  origin: GeoCoordinates;
  headline: string;
  message: string;
}

export interface ActiveDeliveryLocationSelection {
  mode: 'gps' | 'saved' | 'manual';
  savedAddressId?: string;
  label: string;
  address: string;
  locality: string;
  landmark?: string;
  houseNumber?: string;
  contactName?: string;
  phone?: string;
  lat?: number;
  lng?: number;
}

export interface ReverseGeocodeResponse {
  formattedAddress: string;
  shortLabel: string;
  locality: string;
  landmark?: string;
  source: 'google' | 'nominatim' | 'coordinates';
}

export interface ForwardGeocodeResponse {
  lat: number;
  lng: number;
  formattedAddress: string;
  shortLabel: string;
  locality: string;
  source: 'google' | 'nominatim';
}

export type GpsErrorCode =
  | 'PERMISSION_DENIED'
  | 'POSITION_UNAVAILABLE'
  | 'TIMEOUT'
  | 'UNSUPPORTED';

export interface GpsCaptureResult {
  ok: boolean;
  coords?: GeoCoordinates;
  accuracyMeters?: number;
  errorCode?: GpsErrorCode;
  errorMessage?: string;
}

const EARTH_RADIUS_KM = 6371.0088;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function isValidCoordinates(
  coords: Partial<GeoCoordinates> | null | undefined,
): coords is GeoCoordinates {
  return (
    Boolean(coords) &&
    typeof coords?.lat === 'number' &&
    typeof coords?.lng === 'number' &&
    Number.isFinite(coords.lat) &&
    Number.isFinite(coords.lng) &&
    coords.lat >= -90 &&
    coords.lat <= 90 &&
    coords.lng >= -180 &&
    coords.lng <= 180
  );
}

/**
 * Resolves the authoritative Sainik Canteen Barharia origin coordinates from
 * StoreSettings, falling back to the configured store coordinates.
 */
export function getStoreOriginCoords(
  settings?: Partial<StoreSettings> | null,
): GeoCoordinates {
  if (
    typeof settings?.canteenLat === 'number' &&
    typeof settings?.canteenLng === 'number' &&
    isValidCoordinates({ lat: settings.canteenLat, lng: settings.canteenLng })
  ) {
    return {
      lat: settings.canteenLat,
      lng: settings.canteenLng,
    };
  }
  return { ...DEFAULT_CANTEEN_COORDS };
}

/**
 * Resolves the configured maximum delivery radius in KM.
 */
export function getMaxDeliveryRadiusKm(
  settings?: Partial<StoreSettings> | null,
): number {
  const raw = settings?.maxDeliveryRadiusKm;
  if (
    typeof raw === 'number' &&
    Number.isFinite(raw) &&
    raw >= MIN_DELIVERY_RADIUS_KM &&
    raw <= MAX_DELIVERY_RADIUS_KM
  ) {
    return Number(raw.toFixed(2));
  }
  return DEFAULT_MAX_DELIVERY_RADIUS_KM;
}

/**
 * Validates an Admin-entered delivery radius value (in KM).
 */
export function validateDeliveryRadiusInput(rawValue: string | number): {
  valid: boolean;
  value: number | null;
  error?: string;
} {
  const num = typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim());
  if (!Number.isFinite(num) || String(rawValue).trim() === '') {
    return {
      valid: false,
      value: null,
      error: 'Please enter a valid numeric delivery radius in KM.',
    };
  }
  if (num < MIN_DELIVERY_RADIUS_KM) {
    return {
      valid: false,
      value: null,
      error: `Delivery radius must be at least ${MIN_DELIVERY_RADIUS_KM} km.`,
    };
  }
  if (num > MAX_DELIVERY_RADIUS_KM) {
    return {
      valid: false,
      value: null,
      error: `Delivery radius cannot exceed ${MAX_DELIVERY_RADIUS_KM} km.`,
    };
  }
  return {
    valid: true,
    value: Number(num.toFixed(2)),
  };
}

/**
 * Accurate Haversine geographic distance calculation in kilometers.
 */
export function calculateHaversineDistanceKm(
  origin: GeoCoordinates,
  target: GeoCoordinates,
): number {
  if (!isValidCoordinates(origin) || !isValidCoordinates(target)) {
    throw new Error('Invalid geographic coordinates provided for distance calculation.');
  }

  const dLat = toRadians(target.lat - origin.lat);
  const dLng = toRadians(target.lng - origin.lng);
  const lat1 = toRadians(origin.lat);
  const lat2 = toRadians(target.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const a =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;

  const clampedA = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
  return EARTH_RADIUS_KM * c;
}

/**
 * Formats distance cleanly for customer UI (e.g., "0.8 km", "2.4 km", "5.0 km").
 */
export function formatDistanceKm(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return '0.0 km';
  if (distanceKm < 0.1) return '< 0.1 km';
  return `${distanceKm.toFixed(1)} km`;
}

/**
 * Evaluates delivery eligibility using inclusive boundary:
 * IF customerDistance <= adminDeliveryRadius => Available
 * ELSE => Unserviceable
 */
export function evaluateDeliveryEligibility(
  coords: Partial<GeoCoordinates> | null | undefined,
  settings?: Partial<StoreSettings> | null,
): DeliveryEligibilityResult {
  const origin = getStoreOriginCoords(settings);
  const maxRadiusKm = getMaxDeliveryRadiusKm(settings);

  if (!isValidCoordinates(coords)) {
    return {
      status: 'unverified',
      eligible: false,
      distanceKm: null,
      maxRadiusKm,
      origin,
      headline: 'Select location to check delivery',
      message: `Use your current GPS location or choose a verified address within ${maxRadiusKm} km of Sainik Canteen Barharia.`,
    };
  }

  const rawDistance = calculateHaversineDistanceKm(origin, coords);
  // Keep 3 decimal places for exact inclusive boundary checks without floating point drift
  const distanceKm = Number(rawDistance.toFixed(3));
  const eligible = distanceKm <= maxRadiusKm;

  if (eligible) {
    return {
      status: 'available',
      eligible: true,
      distanceKm,
      maxRadiusKm,
      origin,
      headline: 'Delivery Available Now',
      message: `Within our ${maxRadiusKm} km delivery radius (${formatDistanceKm(distanceKm)} from Sainik Canteen).`,
    };
  }

  return {
    status: 'unserviceable',
    eligible: false,
    distanceKm,
    maxRadiusKm,
    origin,
    headline: 'Sorry, this location is outside our delivery area.',
    message: `This location is ${formatDistanceKm(distanceKm)} away from Sainik Canteen Barharia (maximum delivery radius is ${maxRadiusKm} km).`,
  };
}

/**
 * Requests the customer's one-shot current GPS location using the Browser Geolocation API.
 * Strictly invoked ONLY on explicit user action; never tracks continuously and never
 * substitutes a fake/estimated location on failure.
 */
export function requestCurrentGpsLocation(
  geolocationApi?: Pick<Geolocation, 'getCurrentPosition'> | null,
): Promise<GpsCaptureResult> {
  const geo =
    geolocationApi !== undefined
      ? geolocationApi
      : typeof navigator !== 'undefined'
        ? navigator.geolocation
        : null;

  if (!geo || typeof geo.getCurrentPosition !== 'function') {
    return Promise.resolve({
      ok: false,
      errorCode: 'UNSUPPORTED',
      errorMessage:
        'GPS location services are not supported by this browser. You can choose a saved address or enter your address manually.',
    });
  }

  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (position) => {
        const lat = Number(position.coords.latitude.toFixed(6));
        const lng = Number(position.coords.longitude.toFixed(6));
        if (!isValidCoordinates({ lat, lng })) {
          resolve({
            ok: false,
            errorCode: 'POSITION_UNAVAILABLE',
            errorMessage:
              'Received invalid GPS coordinates from your device. Please try again or enter your address manually.',
          });
          return;
        }
        resolve({
          ok: true,
          coords: { lat, lng },
          accuracyMeters: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : undefined,
        });
      },
      (err) => {
        if (err.code === 1) {
          resolve({
            ok: false,
            errorCode: 'PERMISSION_DENIED',
            errorMessage:
              'Location permission was denied. Enable location access in your browser settings to detect your current address, or select/add an address manually.',
          });
          return;
        }
        if (err.code === 3) {
          resolve({
            ok: false,
            errorCode: 'TIMEOUT',
            errorMessage:
              'GPS signal timed out before we could determine your location. Move near an open area and retry, or enter your address manually.',
          });
          return;
        }
        resolve({
          ok: false,
          errorCode: 'POSITION_UNAVAILABLE',
          errorMessage:
            'Unable to detect your GPS location right now. Check that device location/GPS is turned on, or choose a saved or manual address.',
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      },
    );
  });
}

/**
 * Converts a SavedAddress into an ActiveDeliveryLocationSelection.
 */
export function savedAddressToSelection(
  addr: SavedAddress,
): ActiveDeliveryLocationSelection {
  return {
    mode: 'saved',
    savedAddressId: addr.id,
    label: addr.label || 'Saved Address',
    address: addr.address,
    locality: addr.locality || addr.label || 'Barharia',
    landmark: addr.landmark,
    houseNumber: addr.houseNumber,
    contactName: addr.contactName,
    phone: addr.phone,
    lat: addr.lat,
    lng: addr.lng,
  };
}

/**
 * Reverse geocodes GPS coordinates via the backend proxy (/api/geocode/reverse).
 */
export async function reverseGeocodeCoords(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResponse> {
  const response = await fetch('/api/geocode/reverse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat, lng }),
  });

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      errPayload.error || 'Could not resolve street address for these GPS coordinates.',
    );
  }

  return (await response.json()) as ReverseGeocodeResponse;
}

/**
 * Forward geocodes a manually entered address via /api/geocode/forward so
 * manual addresses can also be distance-checked accurately.
 */
export async function forwardGeocodeAddress(
  query: string,
): Promise<ForwardGeocodeResponse> {
  const response = await fetch('/api/geocode/forward', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      errPayload.error || 'Could not locate that address on the map. Try adding a nearby landmark or pin it on the map.',
    );
  }

  return (await response.json()) as ForwardGeocodeResponse;
}

export interface ServerDeliveryValidationResponse {
  eligible: boolean;
  status: 'available' | 'unserviceable';
  distanceKm: number;
  maxDeliveryRadiusKm: number;
  origin: GeoCoordinates;
  message: string;
}

/**
 * Authoritative backend delivery validation before checkout submission.
 */
export async function validateDeliveryEligibilityOnServer(params: {
  customerLat: number;
  customerLng: number;
  maxDeliveryRadiusKm: number;
  canteenLat?: number;
  canteenLng?: number;
}): Promise<ServerDeliveryValidationResponse> {
  const response = await fetch('/api/delivery/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const payload = (await response.json().catch(() => ({}))) as
    | ServerDeliveryValidationResponse
    | { error?: string };

  if (!response.ok) {
    throw new Error(
      ('error' in payload && payload.error) ||
        'Delivery eligibility verification failed on the server.',
    );
  }

  return payload as ServerDeliveryValidationResponse;
}
