import { useEffect, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import { AlertCircle, Crosshair, Loader2, MapPin, Trash2 } from 'lucide-react';
import { STORE_COORDINATES } from '../data/sampleCatalog';

interface Coordinates {
  lat: number;
  lng: number;
}

interface AddressMapPickerProps {
  value: Coordinates | null;
  onChange: (coords: Coordinates | null) => void;
  heightClass?: string;
}

const BARHARIA_CENTER: Coordinates = {
  lat: STORE_COORDINATES.lat,
  lng: STORE_COORDINATES.lng,
};

const MAPS_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function MapPanner({ target }: { target: Coordinates | null }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !target) return;
    map.panTo(target);
  }, [map, target]);
  return null;
}

export function AddressMapPicker({
  value,
  onChange,
  heightClass = 'h-[240px]',
}: AddressMapPickerProps) {
  const envKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [apiKey, setApiKey] = useState<string>(envKey);
  const [loadingKey, setLoadingKey] = useState<boolean>(!envKey);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [mapLoadError, setMapLoadError] = useState(false);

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

  const handleUseCurrentLocation = () => {
    setGpsError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError(
        'Location services are unavailable on this browser. You can still enter your address manually.',
      );
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next: Coordinates = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        onChange(next);
        setLocatingGps(false);
      },
      (err) => {
        setLocatingGps(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(
            'Location permission was denied. Enable GPS permission or tap the map / type your address manually.',
          );
        } else if (err.code === err.TIMEOUT) {
          setGpsError(
            'GPS fix timed out. Try again outdoors or pin your location manually on the map.',
          );
        } else {
          setGpsError(
            'Unable to fetch current GPS location. Please tap the map or enter your address manually.',
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 10000,
      },
    );
  };

  const hasKey = Boolean(apiKey) && apiKey !== 'MY_GOOGLE_MAPS_API_KEY' && !mapLoadError;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span>Optional Doorstep Map Pin</span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={locatingGps}
            onClick={handleUseCurrentLocation}
            className="min-h-8 px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1"
          >
            {locatingGps ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Crosshair className="w-3 h-3" />
            )}
            <span>{locatingGps ? 'Locating...' : 'Use Current GPS'}</span>
          </button>

          {value && (
            <button
              type="button"
              onClick={() => onChange(null)}
              className="min-h-8 px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear Pin</span>
            </button>
          )}
        </div>
      </div>

      {gpsError && (
        <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
          <span>{gpsError}</span>
        </div>
      )}

      {loadingKey ? (
        <div className={`${heightClass} rounded-lg bg-slate-100 flex items-center justify-center text-xs text-slate-500`}>
          <Loader2 className="w-4 h-4 animate-spin mr-2" />
          Loading map selector...
        </div>
      ) : hasKey ? (
        <div className={`w-full ${heightClass} rounded-lg overflow-hidden border border-slate-200 relative`}>
          <APIProvider
            apiKey={apiKey}
            language="en"
            region="IN"
            onError={() => setMapLoadError(true)}
          >
            <Map
              defaultCenter={value || BARHARIA_CENTER}
              defaultZoom={value ? 16 : 14}
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={MAPS_ATTRIBUTION_IDS}
              gestureHandling="greedy"
              disableDefaultUI={false}
              streetViewControl={false}
              mapTypeControl={false}
              onClick={(ev) => {
                const latLng = ev.detail?.latLng;
                if (!latLng) return;
                onChange({
                  lat: Number(latLng.lat.toFixed(6)),
                  lng: Number(latLng.lng.toFixed(6)),
                });
              }}
            >
              <MapPanner target={value} />
              {value && (
                <AdvancedMarker
                  position={value}
                  draggable
                  title="Delivery Pin (drag to adjust)"
                  onDragEnd={(ev) => {
                    const pos = ev.latLng;
                    if (!pos) return;
                    onChange({
                      lat: Number(pos.lat().toFixed(6)),
                      lng: Number(pos.lng().toFixed(6)),
                    });
                  }}
                >
                  <Pin background="#047857" glyphColor="#ffffff" borderColor="#064e3b" />
                </AdvancedMarker>
              )}
            </Map>
          </APIProvider>
        </div>
      ) : (
        <div className="p-3 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-600">
          Interactive map preview is unavailable right now. You can still use{' '}
          <strong>Use Current GPS</strong> or save your manual Barharia street address and landmark.
        </div>
      )}

      <p className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-1">
        <span>
          {value ? (
            <>
              Pinned Coordinates:{' '}
              <strong className="font-mono text-emerald-800">
                {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
              </strong>{' '}
              (tap or drag pin to refine)
            </>
          ) : (
            'Tap anywhere on the map or click "Use Current GPS" to drop an optional delivery pin.'
          )}
        </span>
      </p>
    </div>
  );
}
