import { useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { MapPin, Navigation, Route as RouteIcon, Store } from 'lucide-react';
import { LOCALITY_COORDINATES, STORE_COORDINATES } from '../data/sampleCatalog';

const BUILD_TIME_MAPS_API_KEY = (
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
).trim();
const STORE_ORIGIN = {
  lat: STORE_COORDINATES.lat,
  lng: STORE_COORDINATES.lng,
} as const;
const DEFAULT_SERVICE_AREAS = Object.keys(LOCALITY_COORDINATES);

interface DeliveryMapPanelProps {
  selectedLocality?: string;
  serviceAreas?: string[];
  activeDestinationLabel?: string;
  heightClass?: string;
  onSelectLocality?: (locality: string) => void;
}

interface RouteMetrics {
  distanceText: string;
  durationText: string;
}

interface LatLngLiteral {
  lat: number;
  lng: number;
}

interface MapsPolylineInstance {
  setMap: (map: unknown) => void;
  setOptions?: (opts: Record<string, unknown>) => void;
}

interface GoogleMapsRuntime {
  maps?: {
    Polyline: new (opts: Record<string, unknown>) => MapsPolylineInstance;
    LatLngBounds: new (sw: LatLngLiteral, ne: LatLngLiteral) => unknown;
  };
}

function getGoogleMaps(): GoogleMapsRuntime['maps'] | undefined {
  return (window as unknown as { google?: GoogleMapsRuntime }).google?.maps;
}

/**
 * Modern Routes API renderer via Maps JS SDK `useMapsLibrary('routes')` (`Route.computeRoutes`).
 * Docs: https://developers.google.com/maps/documentation/javascript/routes?utm_campaign=gmp_mcp_codeassist_v1_aistudio
 * Strictly avoids legacy DirectionsService and avoids client-side REST fetch CORS issues.
 */
function BarhariaRouteOverlay({
  origin,
  destination,
  onMetrics,
}: {
  origin: LatLngLiteral;
  destination: LatLngLiteral | null;
  onMetrics: (metrics: RouteMetrics | null, errorMsg: string | null) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');

  const originLat = origin.lat;
  const originLng = origin.lng;
  const destLat = destination?.lat ?? null;
  const destLng = destination?.lng ?? null;

  useEffect(() => {
    if (!map || !routesLib || destLat === null || destLng === null) {
      onMetrics(null, null);
      return;
    }

    const originPoint: LatLngLiteral = { lat: originLat, lng: originLng };
    const destPoint: LatLngLiteral = { lat: destLat, lng: destLng };

    const sameSpot =
      Math.abs(originLat - destLat) < 0.0002 &&
      Math.abs(originLng - destLng) < 0.0002;

    if (sameSpot) {
      onMetrics({ distanceText: '0.2 km', durationText: '2 mins' }, null);
      return;
    }

    let cancelled = false;
    let activePolylines: MapsPolylineInstance[] = [];

    const clearPolylines = () => {
      activePolylines.forEach((p) => p.setMap(null));
      activePolylines = [];
    };

    const compute = async () => {
      const gmaps = getGoogleMaps();
      try {
        type ComputedRoute = {
          distanceMeters?: number;
          durationMillis?: number;
          path?: unknown[];
          polyline?: { encodedPolyline?: string };
          createPolylines?: () => MapsPolylineInstance[];
          viewport?:
            | {
                southwest?: LatLngLiteral;
                northeast?: LatLngLiteral;
                getNorthEast?: () => unknown;
              }
            | undefined;
        };

        const routesNs = routesLib as unknown as {
          Route?: {
            computeRoutes?: (req: Record<string, unknown>) => Promise<{
              routes?: ComputedRoute[];
            }>;
            decode?: (encoded: string) => unknown[];
          };
          TravelMode?: Record<string, unknown>;
        };

        if (!routesNs.Route?.computeRoutes) {
          if (gmaps?.Polyline) {
            activePolylines = [
              new gmaps.Polyline({
                path: [originPoint, destPoint],
                geodesic: true,
                strokeColor: '#15803d',
                strokeOpacity: 0.85,
                strokeWeight: 4,
                map,
              }),
            ];
          }
          onMetrics(null, null);
          return;
        }

        const response = await routesNs.Route.computeRoutes({
          origin: originPoint,
          destination: destPoint,
          travelMode: routesNs.TravelMode?.DRIVING ?? 'DRIVING',
          fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
        });

        if (cancelled) return;
        const firstRoute = response?.routes?.[0];
        if (!firstRoute) {
          onMetrics(null, null);
          return;
        }

        // Prefer native Route.createPolylines() per Maps JS SDK Routes API guidance
        if (typeof firstRoute.createPolylines === 'function') {
          const created = firstRoute.createPolylines();
          created.forEach((polyline) => {
            polyline.setOptions?.({
              strokeColor: '#15803d',
              strokeOpacity: 0.92,
              strokeWeight: 5,
            });
            polyline.setMap(map);
          });
          activePolylines = created;
        } else if (gmaps?.Polyline) {
          const routePath =
            firstRoute.path ||
            (firstRoute.polyline?.encodedPolyline && routesNs.Route.decode
              ? routesNs.Route.decode(firstRoute.polyline.encodedPolyline)
              : [originPoint, destPoint]);

          activePolylines = [
            new gmaps.Polyline({
              path: routePath,
              geodesic: true,
              strokeColor: '#15803d',
              strokeOpacity: 0.92,
              strokeWeight: 5,
              map,
            }),
          ];
        }

        // Fit map bounds using native LatLngBounds directly or constructed from literals
        if (firstRoute.viewport) {
          const fitBounds = (
            map as unknown as { fitBounds: (b: unknown, pad?: number) => void }
          ).fitBounds;
          if (typeof firstRoute.viewport.getNorthEast === 'function') {
            fitBounds.call(map, firstRoute.viewport, 48);
          } else if (
            gmaps?.LatLngBounds &&
            firstRoute.viewport.southwest &&
            firstRoute.viewport.northeast
          ) {
            const bounds = new gmaps.LatLngBounds(
              firstRoute.viewport.southwest,
              firstRoute.viewport.northeast,
            );
            fitBounds.call(map, bounds, 48);
          }
        }

        const km = firstRoute.distanceMeters
          ? `${(firstRoute.distanceMeters / 1000).toFixed(1)} km`
          : 'Local route';
        const mins = firstRoute.durationMillis
          ? `${Math.max(3, Math.round(firstRoute.durationMillis / 60000))} mins`
          : '15–25 mins';

        onMetrics({ distanceText: km, durationText: mins }, null);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('Quota') ||
          msg.includes('429')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        if (gmaps?.Polyline) {
          activePolylines = [
            new gmaps.Polyline({
              path: [originPoint, destPoint],
              geodesic: true,
              strokeColor: '#15803d',
              strokeOpacity: 0.7,
              strokeWeight: 3,
              map,
            }),
          ];
        }
        onMetrics(null, 'Showing direct distance estimate (live road routing unavailable).');
      }
    };

    void compute();

    return () => {
      cancelled = true;
      clearPolylines();
    };
  }, [map, routesLib, originLat, originLng, destLat, destLng, onMetrics]);

  return null;
}

function StoreMarker() {
  const [open, setOpen] = useState(false);
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: STORE_COORDINATES.lat, lng: STORE_COORDINATES.lng }}
        onClick={() => setOpen(true)}
        title={STORE_COORDINATES.label}
      >
        <Pin background="#15803d" borderColor="#14532d" glyphColor="#ffffff" scale={1.15} />
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} onCloseClick={() => setOpen(false)} maxWidth={230}>
          <div className="p-1 text-xs text-slate-800">
            <p className="font-bold text-emerald-900">{STORE_COORDINATES.label}</p>
            <p className="text-slate-600 mt-0.5">{STORE_COORDINATES.address}</p>
            <p className="text-[11px] text-emerald-700 font-medium mt-1">
              Dispatch Hub · Barharia, Siwan
            </p>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function LocalityMarker({
  name,
  coords,
  isSelected,
  onSelect,
}: {
  name: string;
  coords: LatLngLiteral;
  isSelected: boolean;
  onSelect?: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={coords}
        onClick={() => {
          setOpen(true);
          onSelect?.(name);
        }}
        title={name}
      >
        <Pin
          background={isSelected ? '#0f172a' : '#f8fafc'}
          borderColor={isSelected ? '#15803d' : '#64748b'}
          glyphColor={isSelected ? '#ffffff' : '#15803d'}
          scale={isSelected ? 1.1 : 0.9}
        />
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} onCloseClick={() => setOpen(false)} maxWidth={210}>
          <div className="p-1 text-xs text-slate-800">
            <p className="font-semibold text-slate-900">{name}</p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Active Sainik Canteen Barharia delivery zone
            </p>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export function DeliveryMapPanel({
  selectedLocality,
  serviceAreas = DEFAULT_SERVICE_AREAS,
  activeDestinationLabel,
  heightClass = 'h-[320px] sm:h-[380px]',
  onSelectLocality,
}: DeliveryMapPanelProps) {
  const [mapsApiKey, setMapsApiKey] = useState<string>(BUILD_TIME_MAPS_API_KEY);
  const [loadingConfig, setLoadingConfig] = useState<boolean>(!BUILD_TIME_MAPS_API_KEY);
  const [focusedLocality, setFocusedLocality] = useState<string>(
    selectedLocality || serviceAreas[0] || 'Koigawa Chowk',
  );
  const [routeMetrics, setRouteMetrics] = useState<RouteMetrics | null>(null);
  const [routeNotice, setRouteNotice] = useState<string | null>(null);

  useEffect(() => {
    if (BUILD_TIME_MAPS_API_KEY) return;
    let active = true;
    fetch('/api/maps-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { apiKey?: string } | null) => {
        if (!active) return;
        if (data?.apiKey) {
          setMapsApiKey(data.apiKey.trim());
        }
      })
      .catch(() => {
        // Ignore network errors while resolving optional runtime config
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedLocality) {
      setFocusedLocality(selectedLocality);
    }
  }, [selectedLocality]);

  const destinationCoords = useMemo(() => {
    return LOCALITY_COORDINATES[focusedLocality] ?? LOCALITY_COORDINATES['Koigawa Chowk'];
  }, [focusedLocality]);

  const handleLocalitySelect = (loc: string) => {
    setFocusedLocality(loc);
    onSelectLocality?.(loc);
  };

  const handleMetrics = useMemo(
    () => (metrics: RouteMetrics | null, notice: string | null) => {
      setRouteMetrics((prev) => {
        if (
          prev?.distanceText === metrics?.distanceText &&
          prev?.durationText === metrics?.durationText
        ) {
          return prev;
        }
        return metrics;
      });
      setRouteNotice((prev) => (prev === notice ? prev : notice));
    },
    [],
  );

  if (loadingConfig) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">
        Loading Barharia delivery map...
      </div>
    );
  }

  if (!mapsApiKey) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        <div className="flex items-start gap-3">
          <MapPin className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-slate-900">
              Google Maps Platform API Key Pending
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Sainik Canteen Barharia hub ({STORE_COORDINATES.address}) is ready for live route mapping once the Maps API key environment variable is active.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <Navigation className="w-4 h-4 text-emerald-700" />
            <span>
              {activeDestinationLabel
                ? `Delivery Route · ${activeDestinationLabel}`
                : 'Barharia Live Service Area & Dispatch Map'}
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {STORE_COORDINATES.label} → {focusedLocality}
            {routeMetrics ? ` · ${routeMetrics.distanceText} (${routeMetrics.durationText})` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
            <Store className="w-3.5 h-3.5" />
            Hub
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
            <RouteIcon className="w-3.5 h-3.5 text-emerald-700" />
            {serviceAreas.length} Zones
          </span>
        </div>
      </div>

      {/* Quick Locality Selector Strip */}
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {serviceAreas
          .filter((area) => Boolean(LOCALITY_COORDINATES[area]))
          .map((area) => {
            const active = area === focusedLocality;
            return (
              <button
                key={area}
                type="button"
                onClick={() => handleLocalitySelect(area)}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors border ${
                  active
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {area}
              </button>
            );
          })}
      </div>

      {/* Map Container with explicit non-zero height (CF2) */}
      <div className={`w-full ${heightClass} relative bg-slate-100`}>
        <APIProvider
          apiKey={mapsApiKey}
          libraries={['marker', 'routes']}
          language="en"
          region="IN"
        >
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={{ lat: STORE_COORDINATES.lat, lng: STORE_COORDINATES.lng }}
            defaultZoom={13}
            gestureHandling="greedy"
            streetViewControl={false}
            mapTypeControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            <StoreMarker />
            {serviceAreas.map((area) => {
              const coords = LOCALITY_COORDINATES[area];
              if (!coords || area === 'Barharia Bazar') return null;
              return (
                <LocalityMarker
                  key={area}
                  name={area}
                  coords={coords}
                  isSelected={area === focusedLocality}
                  onSelect={handleLocalitySelect}
                />
              );
            })}
            <BarhariaRouteOverlay
              origin={STORE_ORIGIN}
              destination={destinationCoords}
              onMetrics={handleMetrics}
            />
          </GoogleMap>
        </APIProvider>
      </div>

      {routeNotice && (
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 text-[11px] text-slate-500">
          {routeNotice}
        </div>
      )}
    </div>
  );
}
