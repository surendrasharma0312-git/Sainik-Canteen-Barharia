import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  Crosshair,
  Edit2,
  Home,
  Loader2,
  LogIn,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { saveUserPrivateContact } from '../services/canteenDataService';
import type { SavedAddress, StoreSettings } from '../types/canteen';
import {
  evaluateDeliveryEligibility,
  formatDistanceKm,
  forwardGeocodeAddress,
  getMaxDeliveryRadiusKm,
  isValidCoordinates,
  requestCurrentGpsLocation,
  reverseGeocodeCoords,
  savedAddressToSelection,
  type ActiveDeliveryLocationSelection,
  type DeliveryEligibilityResult,
  type GpsErrorCode,
} from '../utils/deliveryRadius';

interface CustomerLocationSelectorProps {
  settings: StoreSettings;
  selectedLocation: ActiveDeliveryLocationSelection | null;
  eligibility: DeliveryEligibilityResult;
  wishlistIds: string[];
  onSelectLocation: (selection: ActiveDeliveryLocationSelection) => void;
  forceOpenSignal?: number;
}

const LABEL_PRESETS = ['Home', 'Work', 'Other'] as const;

export function CustomerLocationSelector({
  settings,
  selectedLocation,
  eligibility,
  wishlistIds,
  onSelectLocation,
  forceOpenSignal = 0,
}: CustomerLocationSelectorProps) {
  const { firebaseUser, profile, privateInfo, authBusy, signInWithGoogle } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // GPS detection state
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<{ code: GpsErrorCode; message: string } | null>(
    null,
  );
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  // Manual address lookup (for guests or permission-denied fallback)
  const [showManualLookup, setShowManualLookup] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [manualLoading, setManualLoading] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  // Add / Edit saved address inline form
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [formLabel, setFormLabel] = useState<string>('Home');
  const [formContactName, setFormContactName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formLocality, setFormLocality] = useState('');
  const [formLandmark, setFormLandmark] = useState('');
  const [formCoords, setFormCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [formGeocoding, setFormGeocoding] = useState(false);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const savedAddresses = useMemo(
    () => privateInfo?.savedAddresses ?? [],
    [privateInfo?.savedAddresses],
  );
  const maxRadiusKm = getMaxDeliveryRadiusKm(settings);

  // Allow parent (e.g., CartDrawer / Checkout prompt) to pop open the location dropdown
  useEffect(() => {
    if (forceOpenSignal > 0) {
      setIsOpen(true);
    }
  }, [forceOpenSignal]);

  // Close dropdown on outside click or Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const resetAddressForm = () => {
    setShowAddressForm(false);
    setEditingAddrId(null);
    setFormLabel('Home');
    setFormContactName(profile?.displayName || firebaseUser?.displayName || '');
    setFormPhone((privateInfo?.phone || '').replace(/\D/g, '').slice(-10));
    setFormAddress('');
    setFormLocality('');
    setFormLandmark('');
    setFormCoords(null);
    setFormError(null);
  };

  const openAddAddressForm = (prefill?: Partial<ActiveDeliveryLocationSelection>) => {
    setEditingAddrId(null);
    setFormLabel(prefill?.label && prefill.label !== 'Current Location' ? prefill.label : 'Home');
    setFormContactName(
      prefill?.contactName || profile?.displayName || firebaseUser?.displayName || '',
    );
    setFormPhone(
      (prefill?.phone || privateInfo?.phone || '').replace(/\D/g, '').slice(-10),
    );
    setFormAddress(prefill?.address || '');
    setFormLocality(prefill?.locality || '');
    setFormLandmark(prefill?.landmark || '');
    setFormCoords(
      typeof prefill?.lat === 'number' && typeof prefill?.lng === 'number'
        ? { lat: prefill.lat, lng: prefill.lng }
        : null,
    );
    setFormError(null);
    setShowManualLookup(false);
    setShowAddressForm(true);
  };

  const openEditAddressForm = (addr: SavedAddress) => {
    setEditingAddrId(addr.id);
    setFormLabel(addr.label || 'Home');
    setFormContactName(addr.contactName || profile?.displayName || '');
    setFormPhone((addr.phone || privateInfo?.phone || '').replace(/\D/g, '').slice(-10));
    setFormAddress(addr.address || '');
    setFormLocality(addr.locality || '');
    setFormLandmark(addr.landmark || '');
    setFormCoords(
      typeof addr.lat === 'number' && typeof addr.lng === 'number'
        ? { lat: addr.lat, lng: addr.lng }
        : null,
    );
    setFormError(null);
    setShowManualLookup(false);
    setShowAddressForm(true);
  };

  // A. Use Current Location (strictly triggered on customer tap — never silently fakes location)
  const handleUseCurrentLocation = async () => {
    setGpsError(null);
    setGpsNotice(null);
    setManualError(null);
    setLocatingGps(true);

    try {
      const gps = await requestCurrentGpsLocation();
      if (!gps.ok || !gps.coords) {
        setGpsError({
          code: gps.errorCode || 'POSITION_UNAVAILABLE',
          message:
            gps.errorMessage ||
            'Unable to detect your GPS location. Please select a saved address or enter your address manually.',
        });
        setShowManualLookup(true);
        return;
      }

      let formattedAddress = `GPS Location (${gps.coords.lat.toFixed(5)}, ${gps.coords.lng.toFixed(5)})`;
      let locality = 'GPS Location';
      let landmark: string | undefined;

      try {
        const rev = await reverseGeocodeCoords(gps.coords.lat, gps.coords.lng);
        formattedAddress = rev.formattedAddress;
        locality = rev.locality || rev.shortLabel || 'Barharia';
        landmark = rev.landmark;
      } catch {
        // Keep honest coordinate string if reverse geocoder is unreachable
      }

      const nextSelection: ActiveDeliveryLocationSelection = {
        mode: 'gps',
        label: 'Current Location',
        address: formattedAddress,
        locality,
        landmark,
        lat: gps.coords.lat,
        lng: gps.coords.lng,
      };
      onSelectLocation(nextSelection);
      setGpsNotice('Current GPS location detected.');
    } finally {
      setLocatingGps(false);
    }
  };

  // C. Manual Address Entry (Permission Denied / Guest Fallback)
  const handleManualAddressLookup = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = manualQuery.trim();
    if (cleaned.length < 3) {
      setManualError('Enter a street, village, road, or landmark name (at least 3 characters).');
      return;
    }
    setManualLoading(true);
    setManualError(null);
    try {
      const res = await forwardGeocodeAddress(cleaned);
      onSelectLocation({
        mode: 'manual',
        label: res.shortLabel || 'Selected Location',
        address: res.formattedAddress,
        locality: res.locality || 'Barharia',
        lat: res.lat,
        lng: res.lng,
      });
      setManualQuery('');
      setShowManualLookup(false);
      setGpsError(null);
    } catch (err) {
      setManualError(
        err instanceof Error
          ? err.message
          : 'Could not locate that address. Try adding a nearby landmark or village name.',
      );
    } finally {
      setManualLoading(false);
    }
  };

  // Locate typed address coordinates inside Add/Edit Saved Address form
  const handleGeocodeFormAddress = async () => {
    const query = [formAddress.trim(), formLandmark.trim()].filter(Boolean).join(', ');
    if (query.length < 3) {
      setFormError('Enter your full address first, then tap Verify Coordinates.');
      return;
    }
    setFormGeocoding(true);
    setFormError(null);
    try {
      const geo = await forwardGeocodeAddress(query);
      setFormCoords({ lat: geo.lat, lng: geo.lng });
      if (!formLocality.trim()) {
        setFormLocality(geo.locality);
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to locate coordinates for this address.',
      );
    } finally {
      setFormGeocoding(false);
    }
  };

  const handleCaptureGpsForForm = async () => {
    setFormGeocoding(true);
    setFormError(null);
    try {
      const gps = await requestCurrentGpsLocation();
      if (!gps.ok || !gps.coords) {
        setFormError(
          gps.errorMessage || 'GPS unavailable. Type your address and tap Verify Coordinates.',
        );
        return;
      }
      setFormCoords(gps.coords);
      try {
        const rev = await reverseGeocodeCoords(gps.coords.lat, gps.coords.lng);
        if (!formAddress.trim()) setFormAddress(rev.formattedAddress);
        setFormLocality(rev.locality || rev.shortLabel || 'Barharia');
        if (!formLandmark.trim() && rev.landmark) setFormLandmark(rev.landmark);
      } catch {
        // Coordinates are still captured cleanly
      }
    } finally {
      setFormGeocoding(false);
    }
  };

  // Save new or edited Saved Address to /users/{uid}/private/contact
  const handleSaveAddressForm = async (e: FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (formAddress.trim().length < 5) {
      setFormError('Please enter your complete delivery address (at least 5 characters).');
      return;
    }

    setFormSaving(true);
    setFormError(null);
    try {
      let resolvedCoords = formCoords;
      let resolvedLocality = formLocality.trim();

      if (!isValidCoordinates(resolvedCoords)) {
        try {
          const geo = await forwardGeocodeAddress(
            [formAddress.trim(), formLandmark.trim()].filter(Boolean).join(', '),
          );
          resolvedCoords = { lat: geo.lat, lng: geo.lng };
          if (!resolvedLocality) resolvedLocality = geo.locality;
          setFormCoords(resolvedCoords);
        } catch {
          setFormError(
            'Could not determine GPS coordinates for this address. Tap "Use GPS" or refine the road/village name and tap "Verify".',
          );
          setFormSaving(false);
          return;
        }
      }

      const cleanPhone = formPhone.replace(/\D/g, '').slice(0, 10);
      const entry: SavedAddress = {
        id: editingAddrId || `addr_${Date.now()}`,
        label: formLabel.trim().slice(0, 40) || 'Home',
        address: formAddress.trim().slice(0, 240),
        locality: (resolvedLocality || formLabel.trim() || 'Barharia').slice(0, 80),
        landmark: formLandmark.trim().slice(0, 120) || 'Near Main Road',
        lat: Number(resolvedCoords.lat.toFixed(6)),
        lng: Number(resolvedCoords.lng.toFixed(6)),
        ...(formContactName.trim()
          ? { contactName: formContactName.trim().slice(0, 100) }
          : {}),
        ...(cleanPhone.length === 10 ? { phone: cleanPhone } : {}),
      };

      const nextList = editingAddrId
        ? savedAddresses.map((item) => (item.id === editingAddrId ? entry : item))
        : [entry, ...savedAddresses].slice(0, 5);

      await saveUserPrivateContact(firebaseUser.uid, {
        phone: privateInfo?.phone || cleanPhone || '',
        savedAddresses: nextList,
        wishlistIds,
        fcmToken: privateInfo?.fcmToken,
      });

      onSelectLocation(savedAddressToSelection(entry));
      resetAddressForm();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to save address right now.',
      );
    } finally {
      setFormSaving(false);
    }
  };

  const handleDeleteSavedAddress = async (addrId: string) => {
    if (!firebaseUser) return;
    const nextList = savedAddresses.filter((item) => item.id !== addrId);
    await saveUserPrivateContact(firebaseUser.uid, {
      phone: privateInfo?.phone || '',
      savedAddresses: nextList,
      wishlistIds,
      fcmToken: privateInfo?.fcmToken,
    });
  };

  const formEligibility = useMemo(
    () => (formCoords ? evaluateDeliveryEligibility(formCoords, settings) : null),
    [formCoords, settings],
  );

  const selectedAddressDisplay = selectedLocation
    ? selectedLocation.mode === 'saved'
      ? `${selectedLocation.label} — ${selectedLocation.address}`
      : selectedLocation.address
    : 'Select delivery location';

  const getAddressIcon = (label: string) => {
    const low = label.toLowerCase();
    if (low.includes('home')) return Home;
    if (low.includes('work') || low.includes('office') || low.includes('shop'))
      return Briefcase;
    return MapPin;
  };

  return (
    <div
      ref={containerRef}
      className="relative bg-emerald-50/85 border-b border-emerald-100"
    >
      <div className="max-w-6xl mx-auto px-4 py-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          {/* Deliver To Trigger + Availability Subtitle */}
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setIsOpen((v) => !v)}
              aria-expanded={isOpen}
              aria-label="Choose delivery location or saved address"
              className="w-full sm:w-auto max-w-full min-h-[40px] px-2.5 py-1.5 -mx-2.5 rounded-xl hover:bg-emerald-100/70 transition-colors text-left flex items-center gap-2"
            >
              <span
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  eligibility.status === 'unserviceable'
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-emerald-700 text-white'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-emerald-950">
                  <span className="shrink-0 text-emerald-800 font-semibold">Deliver to</span>
                  <span className="truncate max-w-[200px] sm:max-w-[360px] md:max-w-[440px]">
                    {selectedAddressDisplay}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-emerald-700 shrink-0 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs font-semibold mt-0.5">
                  {!settings.isStoreOpen ? (
                    <span className="text-rose-700">Store Closed</span>
                  ) : eligibility.status === 'available' ? (
                    <span className="text-emerald-700 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Delivery Available Now</span>
                      {eligibility.distanceKm !== null && (
                        <span className="text-slate-500 font-medium tabular-nums">
                          · {formatDistanceKm(eligibility.distanceKm)} away
                        </span>
                      )}
                    </span>
                  ) : eligibility.status === 'unserviceable' ? (
                    <span className="text-rose-700 inline-flex items-center gap-1 flex-wrap">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Sorry, this location is outside our delivery area.</span>
                      <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold uppercase tracking-wide">
                        Unserviceable
                      </span>
                      {eligibility.distanceKm !== null && (
                        <span className="text-rose-600/90 font-medium tabular-nums">
                          ({formatDistanceKm(eligibility.distanceKm)} · Max {maxRadiusKm} km)
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-slate-600">
                      Tap to use GPS or choose a saved address (within {maxRadiusKm} km)
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>

          {/* Quick Delivery Meta (Right Side on Desktop) */}
          <div className="hidden md:flex items-center gap-2 text-xs font-semibold text-slate-600 shrink-0 tabular-nums">
            <span className="text-emerald-800">Within {maxRadiusKm} km radius</span>
            <span className="text-slate-300">·</span>
            <span>Free delivery ₹{settings.freeDeliveryThreshold}+</span>
          </div>
        </div>
      </div>

      {/* Dropdown Popover (Mobile-First, Zero Horizontal Overflow) */}
      {isOpen && (
        <div className="absolute left-0 right-0 top-full z-40 px-3 sm:px-4 pt-1.5">
          <div className="max-w-lg sm:ml-0 md:ml-[max(0px,calc((100vw-72rem)/2))] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[82vh] flex flex-col">
            {/* Popover Header */}
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-emerald-50/50">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  Choose Delivery Location
                </h2>
                <p className="text-[11px] text-slate-600 tabular-nums">
                  Sainik Canteen Barharia delivers within{' '}
                  <strong className="text-emerald-800">{maxRadiusKm} km</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close location selector"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-white hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto p-3.5 space-y-3.5">
              {/* A. USE CURRENT LOCATION (GPS) */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={locatingGps}
                  onClick={() => void handleUseCurrentLocation()}
                  className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-70 text-white text-left flex items-center justify-between gap-3 transition-colors"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {locatingGps ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Crosshair className="w-4 h-4 shrink-0" />
                    )}
                    <span className="min-w-0">
                      <span className="block text-xs sm:text-sm font-bold">
                        {locatingGps ? 'Detecting Current GPS Location...' : 'Use Current Location'}
                      </span>
                      <span className="block text-[11px] text-emerald-100 truncate">
                        Detect via GPS &amp; check delivery eligibility
                      </span>
                    </span>
                  </span>
                  <Navigation className="w-4 h-4 shrink-0 text-emerald-200" />
                </button>

                {/* Detected GPS Location Summary + Save as Address Action */}
                {selectedLocation?.mode === 'gps' && isValidCoordinates(selectedLocation) && (
                  <div
                    className={`rounded-xl border p-3 text-xs space-y-2 ${
                      eligibility.eligible
                        ? 'bg-emerald-50/70 border-emerald-200'
                        : 'bg-rose-50/80 border-rose-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">Detected GPS Address</p>
                        <p className="text-slate-700 mt-0.5 break-words">
                          {selectedLocation.address}
                        </p>
                        <p
                          className={`mt-1 font-semibold tabular-nums ${
                            eligibility.eligible ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {eligibility.eligible
                            ? `Delivery Available Now · ${formatDistanceKm(eligibility.distanceKm ?? 0)}`
                            : `Unserviceable · ${formatDistanceKm(eligibility.distanceKm ?? 0)} away (Max ${maxRadiusKm} km)`}
                        </p>
                      </div>
                    </div>
                    {firebaseUser && (
                      <button
                        type="button"
                        onClick={() => openAddAddressForm(selectedLocation)}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-[11px] font-bold inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Save Current Location as Address</span>
                      </button>
                    )}
                  </div>
                )}

                {gpsNotice && !gpsError && !selectedLocation && (
                  <p className="text-[11px] text-emerald-700 font-medium">{gpsNotice}</p>
                )}

                {/* C. PERMISSION DENIED / GPS UNAVAILABLE HANDLING */}
                {gpsError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <p className="font-bold">
                          {gpsError.code === 'PERMISSION_DENIED'
                            ? 'Location Permission Denied'
                            : 'GPS Location Unavailable'}
                        </p>
                        <p className="text-[11px] text-amber-900 leading-relaxed">
                          {gpsError.message}
                        </p>
                        {gpsError.code === 'PERMISSION_DENIED' && (
                          <p className="text-[11px] text-amber-800">
                            Tip: Tap the lock/site-settings icon in your browser address bar, set{' '}
                            <strong>Location</strong> to <strong>Allow</strong>, then tap Retry.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleUseCurrentLocation()}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Enable / Retry GPS</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowManualLookup(true)}
                        className="min-h-[34px] px-3 py-1 rounded-lg border border-amber-400 bg-white text-amber-900 text-[11px] font-bold"
                      >
                        Enter Address Manually
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* MANUAL ADDRESS ENTRY (Always available without blocking browsing) */}
              <div className="border-t border-slate-100 pt-3">
                {!showManualLookup ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddressForm(false);
                      setShowManualLookup(true);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 text-slate-800 text-xs font-bold flex items-center justify-between gap-2 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Search className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Enter Address Manually &amp; Check Radius</span>
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                ) : (
                  <form onSubmit={(e) => void handleManualAddressLookup(e)} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="manual-address-lookup"
                        className="text-xs font-bold text-slate-800"
                      >
                        Enter Address or Landmark
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowManualLookup(false)}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                      >
                        Hide
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="manual-address-lookup"
                        type="text"
                        value={manualQuery}
                        onChange={(e) => {
                          setManualQuery(e.target.value);
                          if (manualError) setManualError(null);
                        }}
                        placeholder="e.g. Main Road, Ward 5, Near Block Office"
                        className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-emerald-700"
                      />
                      <button
                        type="submit"
                        disabled={manualLoading}
                        className="min-h-[40px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold shrink-0 inline-flex items-center gap-1.5"
                      >
                        {manualLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <span>Check</span>
                        )}
                      </button>
                    </div>
                    {manualError && (
                      <p className="text-[11px] text-rose-700 font-medium" role="alert">
                        {manualError}
                      </p>
                    )}
                  </form>
                )}
              </div>

              {/* B. SAVED ADDRESSES SECTION */}
              <div className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wide">
                    Saved Addresses {firebaseUser ? `(${savedAddresses.length}/5)` : ''}
                  </h3>
                  {firebaseUser && savedAddresses.length < 5 && !showAddressForm && (
                    <button
                      type="button"
                      onClick={() => openAddAddressForm()}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Address</span>
                    </button>
                  )}
                </div>

                {!firebaseUser ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3">
                    <p className="text-[11px] text-slate-600 leading-snug">
                      Sign in to save Home, Work, or Other delivery addresses to your account.
                    </p>
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void signInWithGoogle()}
                      className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Sign In</span>
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Inline Add / Edit Saved Address Form */}
                    {showAddressForm && (
                      <form
                        onSubmit={(e) => void handleSaveAddressForm(e)}
                        className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-extrabold text-emerald-950">
                            {editingAddrId ? 'Edit Saved Address' : 'Add New Address'}
                          </p>
                          <button
                            type="button"
                            onClick={resetAddressForm}
                            className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                          >
                            Cancel
                          </button>
                        </div>

                        {/* Label Presets (Home / Work / Other) + Custom */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {LABEL_PRESETS.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setFormLabel(preset)}
                              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                                formLabel === preset
                                  ? 'bg-emerald-700 text-white border-emerald-700'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                          <input
                            type="text"
                            value={formLabel}
                            onChange={(e) => setFormLabel(e.target.value.slice(0, 40))}
                            placeholder="Custom label"
                            aria-label="Address label"
                            className="flex-1 min-w-[90px] min-h-[32px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={formContactName}
                            onChange={(e) => setFormContactName(e.target.value.slice(0, 100))}
                            placeholder="Contact Name (Optional)"
                            className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={10}
                            value={formPhone}
                            onChange={(e) =>
                              setFormPhone(e.target.value.replace(/\D/g, '').slice(0, 10))
                            }
                            placeholder="10-digit Phone (Optional)"
                            className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>

                        <textarea
                          rows={2}
                          value={formAddress}
                          onChange={(e) => setFormAddress(e.target.value.slice(0, 240))}
                          placeholder="Full address (House/Shop No., Street, Ward, Village) *"
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                        />

                        <input
                          type="text"
                          value={formLandmark}
                          onChange={(e) => setFormLandmark(e.target.value.slice(0, 120))}
                          placeholder="Landmark (Optional, e.g., Near High School)"
                          className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                        />

                        {/* Coordinate Capture Row */}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={formGeocoding}
                            onClick={() => void handleCaptureGpsForForm()}
                            className="min-h-[34px] px-2.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            {formGeocoding ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Crosshair className="w-3.5 h-3.5" />
                            )}
                            <span>Use GPS</span>
                          </button>
                          <button
                            type="button"
                            disabled={formGeocoding}
                            onClick={() => void handleGeocodeFormAddress()}
                            className="min-h-[34px] px-2.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <Search className="w-3.5 h-3.5" />
                            <span>Verify Coordinates</span>
                          </button>
                          {formCoords && formEligibility && (
                            <span
                              className={`text-[11px] font-bold tabular-nums ${
                                formEligibility.eligible
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                              }`}
                            >
                              {formEligibility.eligible
                                ? `Available (${formatDistanceKm(formEligibility.distanceKm ?? 0)})`
                                : `Unserviceable (${formatDistanceKm(formEligibility.distanceKm ?? 0)})`}
                            </span>
                          )}
                        </div>

                        {formError && (
                          <p className="text-[11px] text-rose-700 font-medium" role="alert">
                            {formError}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={formSaving}
                          className="w-full min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          {formSaving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {editingAddrId ? 'Update & Select Address' : 'Save & Select Address'}
                          </span>
                        </button>
                      </form>
                    )}

                    {/* Saved Addresses List */}
                    {savedAddresses.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-3 rounded-xl bg-slate-50 border border-dashed border-slate-200">
                        No saved addresses yet. Tap <strong>Add Address</strong> or{' '}
                        <strong>Use Current Location</strong> above.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {savedAddresses.map((addr) => {
                          const addrElig = evaluateDeliveryEligibility(
                            typeof addr.lat === 'number' && typeof addr.lng === 'number'
                              ? { lat: addr.lat, lng: addr.lng }
                              : null,
                            settings,
                          );
                          const isSelected =
                            selectedLocation?.mode === 'saved' &&
                            selectedLocation.savedAddressId === addr.id;
                          const LabelIcon = getAddressIcon(addr.label);

                          return (
                            <div
                              key={addr.id}
                              className={`rounded-xl border p-2.5 flex items-start justify-between gap-2 transition-colors ${
                                isSelected
                                  ? 'border-emerald-600 bg-emerald-50/70'
                                  : 'border-slate-200 bg-white hover:border-emerald-300'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectLocation(savedAddressToSelection(addr));
                                  setIsOpen(false);
                                }}
                                className="flex-1 min-w-0 text-left space-y-0.5"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <LabelIcon className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                  <span className="text-xs font-extrabold text-slate-900">
                                    {addr.label}
                                  </span>
                                  {addrElig.status === 'available' && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 tabular-nums">
                                      Available · {formatDistanceKm(addrElig.distanceKm ?? 0)}
                                    </span>
                                  )}
                                  {addrElig.status === 'unserviceable' && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 tabular-nums">
                                      Unserviceable · {formatDistanceKm(addrElig.distanceKm ?? 0)}
                                    </span>
                                  )}
                                  {addrElig.status === 'unverified' && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                      Pin Needed
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-700 line-clamp-2 break-words">
                                  {addr.houseNumber ? `${addr.houseNumber}, ` : ''}
                                  {addr.address}
                                </p>
                                {(addr.landmark || addr.contactName || addr.phone) && (
                                  <p className="text-[10px] text-slate-500 truncate">
                                    {[
                                      addr.landmark ? `Near ${addr.landmark}` : '',
                                      addr.contactName || '',
                                      addr.phone ? `+91 ${addr.phone}` : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                )}
                              </button>

                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openEditAddressForm(addr)}
                                  aria-label={`Edit ${addr.label} address`}
                                  className="min-h-[34px] min-w-[34px] rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 flex items-center justify-center"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteSavedAddress(addr.id)}
                                  aria-label={`Delete ${addr.label} address`}
                                  className="min-h-[34px] min-w-[34px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
