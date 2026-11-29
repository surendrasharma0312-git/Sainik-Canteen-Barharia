import { useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Clock,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  Radio,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { formatFirestoreTime } from '../services/canteenDataService';
import type { ActiveDeliveryLocation, OrderSummary } from '../types/canteen';

interface LiveDeliveryTrackingMapProps {
  order: OrderSummary;
  activeLocation: ActiveDeliveryLocation | null;
  destinationCoords?: { lat: number; lng: number } | null;
  destinationLabel?: string;
  isAdminView?: boolean;
  onAdminStopTracking?: () => Promise<void>;
  stoppingTracking?: boolean;
}

const MAPS_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function LiveRouteAndBounds({
  riderCoords,
  destinationCoords,
  onRouteInfo,
}: {
  riderCoords: { lat: number; lng: number };
  destinationCoords: { lat: number; lng: number } | null;
  onRouteInfo: (info: { distanceText: string; durationText: string } | null) => void;
}) {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const routesLib = useMapsLibrary('routes');
  const mapsLib = useMapsLibrary('maps');
  const polylineRef = useRef<{ setMap: (m: unknown) => void } | null>(null);
  const lastComputedRef = useRef<{ lat: number; lng: number; at: number } | null>(null);

  useEffect(() => {
    if (!map) return;
    if (destinationCoords && coreLib?.LatLngBounds) {
      const bounds = new coreLib.LatLngBounds();
      bounds.extend(riderCoords);
      bounds.extend(destinationCoords);
      map.fitBounds(bounds, { top: 44, right: 44, bottom: 44, left: 44 });
    } else {
      map.panTo(riderCoords);
    }
  }, [map, coreLib, riderCoords.lat, riderCoords.lng, destinationCoords?.lat, destinationCoords?.lng]);

  useEffect(() => {
    if (!map || !routesLib || !mapsLib || !destinationCoords) {
      onRouteInfo(null);
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
      return;
    }

    const now = Date.now();
    const prev = lastComputedRef.current;
    if (prev) {
      const movedDeg = Math.hypot(riderCoords.lat - prev.lat, riderCoords.lng - prev.lng);
      if (now - prev.at < 20000 && movedDeg < 0.0012) {
        return;
      }
    }
    lastComputedRef.current = { lat: riderCoords.lat, lng: riderCoords.lng, at: now };

    let cancelled = false;
    const RouteClass = (routesLib as unknown as {
      Route?: {
        computeRoutes: (req: Record<string, unknown>) => Promise<{
          routes?: Array<{
            distanceMeters?: number;
            durationMillis?: number;
            localizedValues?: {
              distance?: string;
              duration?: string;
            };
            path?: unknown[];
          }>;
        }>;
      };
    }).Route;

    if (!RouteClass?.computeRoutes) {
      onRouteInfo(null);
      return;
    }

    RouteClass.computeRoutes({
      origin: { lat: riderCoords.lat, lng: riderCoords.lng },
      destination: { lat: destinationCoords.lat, lng: destinationCoords.lng },
      travelMode: 'DRIVE',
      fields: ['path', 'distanceMeters', 'durationMillis', 'localizedValues'],
    })
      .then((res) => {
        if (cancelled) return;
        const route = res?.routes?.[0];
        if (!route) {
          onRouteInfo(null);
          return;
        }
        const distText =
          route.localizedValues?.distance ||
          (typeof route.distanceMeters === 'number'
            ? `${(route.distanceMeters / 1000).toFixed(1)} km`
            : '');
        const durText =
          route.localizedValues?.duration ||
          (typeof route.durationMillis === 'number'
            ? `${Math.max(1, Math.round(route.durationMillis / 60000))} min`
            : '');
        if (distText || durText) {
          onRouteInfo({
            distanceText: distText || 'Active route',
            durationText: durText || 'Live ETA',
          });
        }

        if (polylineRef.current) {
          polylineRef.current.setMap(null);
          polylineRef.current = null;
        }
        if (route.path && route.path.length > 1) {
          const PolylineCtor = (mapsLib as unknown as {
            Polyline?: new (opts: Record<string, unknown>) => { setMap: (m: unknown) => void };
          }).Polyline;
          if (PolylineCtor) {
            polylineRef.current = new PolylineCtor({
              path: route.path,
              geodesic: true,
              strokeColor: '#047857',
              strokeOpacity: 0.9,
              strokeWeight: 4,
              map,
            });
          }
        }
      })
      .catch(() => {
        if (!cancelled) onRouteInfo(null);
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, mapsLib, riderCoords.lat, riderCoords.lng, destinationCoords?.lat, destinationCoords?.lng]);

  useEffect(() => {
    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, []);

  return null;
}

export function LiveDeliveryTrackingMap({
  order,
  activeLocation,
  destinationCoords = null,
  destinationLabel,
  isAdminView = false,
  onAdminStopTracking,
  stoppingTracking = false,
}: LiveDeliveryTrackingMapProps) {
  const envKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [apiKey, setApiKey] = useState<string>(envKey);
  const [loadingKey, setLoadingKey] = useState<boolean>(!envKey);
  const [mapLoadError, setMapLoadError] = useState(false);
  const [routeInfo, setRouteInfo] = useState<{
    distanceText: string;
    durationText: string;
  } | null>(null);

  useEffect(() => {
    if (envKey) {
      setApiKey(envKey);
      setLoadingKey(false);
      return;
    }
    let active = true;
    fetch('/api/maps-config')
      .then((r) => (r.ok ? r.json() : { apiKey: '' }))
      .then((data: { apiKey?: string }) => {
        if (active) setApiKey((data.apiKey || '').trim());
      })
      .catch(() => {
        if (active) setApiKey('');
      })
      .finally(() => {
        if (active) setLoadingKey(false);
      });
    return () => {
      active = false;
    };
  }, [envKey]);

  // Strict privacy guard: NEVER render live tracking outside "Out for Delivery"
  if (order.status !== 'Out for Delivery') {
    return null;
  }

  const hasValidLiveGps = Boolean(
    activeLocation &&
      activeLocation.isActive &&
      typeof activeLocation.lat === 'number' &&
      typeof activeLocation.lng === 'number' &&
      Number.isFinite(activeLocation.lat) &&
      Number.isFinite(activeLocation.lng),
  );

  const riderCoords = hasValidLiveGps
    ? { lat: activeLocation!.lat, lng: activeLocation!.lng }
    : null;
  const hasKey = Boolean(apiKey) && apiKey !== 'MY_GOOGLE_MAPS_API_KEY' && !mapLoadError;
  const partnerName =
    activeLocation?.deliveryPartnerName || order.assignedDeliveryBoyName || 'Delivery Partner';
  const partnerPhone = activeLocation?.deliveryPartnerPhone;

  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-emerald-700 animate-pulse" />
            <span>Live Delivery Tracking · Out for Delivery</span>
          </p>
          <p className="text-xs text-slate-700">
            Delivery Partner: <strong>{partnerName}</strong> · Destination:{' '}
            <strong>{destinationLabel || order.locality}</strong>
          </p>
          {hasValidLiveGps && Boolean(activeLocation?.updatedAt) && (
            <p className="text-[11px] text-emerald-800 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              <span>
                Last live GPS update: {formatFirestoreTime(activeLocation?.updatedAt)}
                {typeof activeLocation?.accuracy === 'number'
                  ? ` (±${Math.round(activeLocation.accuracy)}m)`
                  : ''}
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {routeInfo && (
            <div className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-[11px] font-bold text-emerald-900">
              ETA: {routeInfo.durationText} ({routeInfo.distanceText})
            </div>
          )}

          {partnerPhone && (
            <a
              href={`tel:+91${partnerPhone}`}
              className="min-h-8 px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Phone className="w-3 h-3" />
              <span>Call Partner</span>
            </a>
          )}

          {isAdminView && onAdminStopTracking && (
            <button
              type="button"
              disabled={stoppingTracking}
              onClick={() => void onAdminStopTracking()}
              className="min-h-8 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1"
            >
              {stoppingTracking ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <ShieldAlert className="w-3 h-3" />
              )}
              <span>Stop Live Tracking</span>
            </button>
          )}
        </div>
      </div>

      {!riderCoords ? (
        <div className="rounded-xl border border-emerald-200 bg-white p-4 text-xs text-slate-700 flex items-start gap-2.5">
          <Truck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-slate-900">
              Waiting for delivery partner&apos;s live GPS signal...
            </p>
            <p className="text-slate-600">
              Your order is <strong>Out for Delivery</strong>. Live map position appears automatically once {partnerName}&apos;s device shares a verified GPS fix. Live tracking stops automatically as soon as your order is delivered.
            </p>
          </div>
        </div>
      ) : loadingKey ? (
        <div className="h-[260px] rounded-xl bg-white border border-emerald-200 flex items-center justify-center text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin mr-2" />
          Loading live delivery map...
        </div>
      ) : hasKey ? (
        <div className="w-full h-[280px] rounded-xl overflow-hidden border border-emerald-200 relative">
          <APIProvider
            apiKey={apiKey}
            language="en"
            region="IN"
            onError={() => setMapLoadError(true)}
          >
            <Map
              defaultCenter={riderCoords}
              defaultZoom={15}
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={MAPS_ATTRIBUTION_IDS}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={false}
            >
              <LiveRouteAndBounds
                riderCoords={riderCoords}
                destinationCoords={destinationCoords}
                onRouteInfo={setRouteInfo}
              />

              <AdvancedMarker position={riderCoords} title={`${partnerName} (Live)`}>
                <Pin background="#047857" glyphColor="#ffffff" borderColor="#064e3b" />
              </AdvancedMarker>

              {destinationCoords && (
                <AdvancedMarker position={destinationCoords} title="Delivery Destination">
                  <Pin background="#0f172a" glyphColor="#ffffff" borderColor="#020617" />
                </AdvancedMarker>
              )}
            </Map>
          </APIProvider>
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-200 bg-white p-3.5 text-xs text-slate-700 space-y-1">
          <p className="font-bold text-slate-900 flex items-center gap-1.5">
            <Navigation className="w-3.5 h-3.5 text-emerald-700" />
            <span>Live GPS Coordinates Received</span>
          </p>
          <p className="font-mono text-[11px] text-emerald-800">
            Rider position: {riderCoords.lat.toFixed(5)}, {riderCoords.lng.toFixed(5)}
          </p>
          <p className="text-[11px] text-slate-500">
            Map tiles could not load in this browser, but your delivery partner is actively sharing live GPS progress.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
        <span className="flex items-center gap-1">
          <MapPin className="w-3 h-3 text-emerald-700" />
          <span>
            {destinationCoords
              ? 'Green pin: Delivery Partner (Live) · Dark pin: Your Saved Delivery Pin'
              : 'Green pin: Delivery Partner (Live GPS) · Add a map pin to your address next time for live ETA'}
          </span>
        </span>
        <span className="text-emerald-800 font-semibold">
          Auto-stops immediately on delivery
        </span>
      </div>
    </div>
  );
}
