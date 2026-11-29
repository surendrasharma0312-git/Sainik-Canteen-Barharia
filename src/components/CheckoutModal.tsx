import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Crosshair,
  Loader2,
  LogIn,
  MapPin,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type {
  CustomerAddress,
  PaymentMethod,
  SavedAddress,
  StoreSettings,
} from '../types/canteen';
import {
  evaluateDeliveryEligibility,
  formatDistanceKm,
  forwardGeocodeAddress,
  getMaxDeliveryRadiusKm,
  isValidCoordinates,
  requestCurrentGpsLocation,
  reverseGeocodeCoords,
  validateDeliveryEligibilityOnServer,
  type ActiveDeliveryLocationSelection,
  type GpsErrorCode,
} from '../utils/deliveryRadius';
import { AddressMapPicker } from './AddressMapPicker';

interface CheckoutModalProps {
  isOpen: boolean;
  finalTotal: number;
  itemCount: number;
  settings: StoreSettings;
  selectedLocation?: ActiveDeliveryLocationSelection | null;
  submitting: boolean;
  submitError: string | null;
  onClose: () => void;
  onLocationUpdated?: (selection: ActiveDeliveryLocationSelection) => void;
  onSubmitOrder: (
    payload: CustomerAddress & {
      paymentMethod: PaymentMethod;
      saveAddressToProfile: boolean;
      orderInstructions?: string;
    },
  ) => Promise<void>;
}

export function CheckoutModal({
  isOpen,
  finalTotal,
  itemCount,
  settings,
  selectedLocation = null,
  submitting,
  submitError,
  onClose,
  onLocationUpdated,
  onSubmitOrder,
}: CheckoutModalProps) {
  const { firebaseUser, profile, privateInfo, authBusy, signInWithGoogle } = useAuth();

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [houseNumber, setHouseNumber] = useState('');
  const [locality, setLocality] = useState('Barharia');
  const [address, setAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    'Cash on Delivery (COD)',
  );
  const [orderInstructions, setOrderInstructions] = useState('');
  const [saveAddressToProfile, setSaveAddressToProfile] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // GPS & geocoding states
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<{ code: GpsErrorCode; message: string } | null>(
    null,
  );
  const [geocodingAddress, setGeocodingAddress] = useState(false);
  const [validatingServer, setValidatingServer] = useState(false);
  const [radiusError, setRadiusError] = useState<string | null>(null);

  const prefilledForOpenRef = useRef(false);

  // Pre-fill once per open session from active selectedLocation or saved profile
  useEffect(() => {
    if (!isOpen) {
      prefilledForOpenRef.current = false;
      setOrderInstructions('');
      setRadiusError(null);
      setGpsError(null);
      setErrors({});
      return;
    }
    if (prefilledForOpenRef.current) return;
    if (!profile && !privateInfo && !selectedLocation) return;

    prefilledForOpenRef.current = true;
    if (selectedLocation?.contactName) {
      setCustomerName(selectedLocation.contactName);
    } else if (profile?.displayName) {
      setCustomerName((prev) => prev || profile.displayName);
    }
    if (selectedLocation?.phone) {
      setPhone(selectedLocation.phone.replace(/\D/g, '').slice(-10));
    } else if (privateInfo?.phone) {
      setPhone((prev) => prev || privateInfo.phone.replace(/\D/g, '').slice(-10));
    }

    if (selectedLocation) {
      setAddress(selectedLocation.address);
      setLocality(selectedLocation.locality || selectedLocation.label || 'Barharia');
      if (selectedLocation.houseNumber) setHouseNumber(selectedLocation.houseNumber);
      if (selectedLocation.landmark) setLandmark(selectedLocation.landmark);
      if (isValidCoordinates(selectedLocation)) {
        setCoords({ lat: selectedLocation.lat, lng: selectedLocation.lng });
      } else {
        setCoords(null);
      }
      return;
    }

    const firstSaved = privateInfo?.savedAddresses?.[0];
    if (firstSaved) {
      setLocality(firstSaved.locality || firstSaved.label || 'Barharia');
      if (firstSaved.contactName) setCustomerName((prev) => prev || firstSaved.contactName || '');
      if (firstSaved.houseNumber) setHouseNumber(firstSaved.houseNumber);
      if (firstSaved.phone) setPhone((prev) => prev || firstSaved.phone!.replace(/\D/g, '').slice(-10));
      setAddress(firstSaved.address);
      setLandmark(firstSaved.landmark || '');
      if (typeof firstSaved.lat === 'number' && typeof firstSaved.lng === 'number') {
        setCoords({ lat: firstSaved.lat, lng: firstSaved.lng });
      }
    }
  }, [isOpen, profile, privateInfo, selectedLocation]);

  const maxRadiusKm = getMaxDeliveryRadiusKm(settings);
  const eligibility = useMemo(
    () => evaluateDeliveryEligibility(coords, settings),
    [coords, settings],
  );

  // Clear stale server radius error whenever coordinates or admin radius change
  useEffect(() => {
    setRadiusError(null);
  }, [coords?.lat, coords?.lng, settings.maxDeliveryRadiusKm]);

  if (!isOpen) return null;

  const applySavedAddress = (saved: SavedAddress) => {
    setLocality(saved.locality || saved.label || 'Barharia');
    setHouseNumber(saved.houseNumber || '');
    setAddress(saved.address);
    setLandmark(saved.landmark || '');
    if (saved.contactName) setCustomerName(saved.contactName);
    if (saved.phone) {
      setPhone(saved.phone.replace(/\D/g, '').slice(-10));
    }
    const nextCoords =
      typeof saved.lat === 'number' && typeof saved.lng === 'number'
        ? { lat: saved.lat, lng: saved.lng }
        : null;
    setCoords(nextCoords);
    setGpsError(null);
    setRadiusError(null);
    setErrors((prev) => ({ ...prev, address: '', landmark: '', location: '' }));

    if (onLocationUpdated) {
      onLocationUpdated({
        mode: 'saved',
        savedAddressId: saved.id,
        label: saved.label,
        address: saved.address,
        locality: saved.locality || saved.label || 'Barharia',
        landmark: saved.landmark,
        houseNumber: saved.houseNumber,
        contactName: saved.contactName,
        phone: saved.phone,
        lat: nextCoords?.lat,
        lng: nextCoords?.lng,
      });
    }
  };

  const handleUseCurrentGps = async () => {
    setGpsError(null);
    setRadiusError(null);
    setLocatingGps(true);
    try {
      const gps = await requestCurrentGpsLocation();
      if (!gps.ok || !gps.coords) {
        setGpsError({
          code: gps.errorCode || 'POSITION_UNAVAILABLE',
          message:
            gps.errorMessage ||
            'Unable to detect your GPS location. Select a saved address or enter your address manually.',
        });
        return;
      }

      setCoords(gps.coords);
      let resolvedAddress = `GPS Location (${gps.coords.lat.toFixed(5)}, ${gps.coords.lng.toFixed(5)})`;
      let resolvedLocality = 'GPS Location';
      let resolvedLandmark = landmark;

      try {
        const rev = await reverseGeocodeCoords(gps.coords.lat, gps.coords.lng);
        resolvedAddress = rev.formattedAddress;
        resolvedLocality = rev.locality || rev.shortLabel || 'Barharia';
        if (rev.landmark && !resolvedLandmark.trim()) {
          resolvedLandmark = rev.landmark;
        }
      } catch {
        // Keep honest coordinate representation
      }

      setAddress(resolvedAddress);
      setLocality(resolvedLocality);
      if (resolvedLandmark) setLandmark(resolvedLandmark);
      setErrors((prev) => ({ ...prev, address: '', location: '' }));

      if (onLocationUpdated) {
        onLocationUpdated({
          mode: 'gps',
          label: 'Current Location',
          address: resolvedAddress,
          locality: resolvedLocality,
          landmark: resolvedLandmark || undefined,
          lat: gps.coords.lat,
          lng: gps.coords.lng,
        });
      }
    } finally {
      setLocatingGps(false);
    }
  };

  const handleLocateTypedAddress = async () => {
    const query = [houseNumber.trim(), address.trim(), landmark.trim()]
      .filter(Boolean)
      .join(', ');
    if (query.length < 4) {
      setErrors((prev) => ({
        ...prev,
        address: 'Enter your street/mohalla/village first, then verify coordinates.',
      }));
      return;
    }
    setGeocodingAddress(true);
    setRadiusError(null);
    setErrors((prev) => ({ ...prev, location: '' }));
    try {
      const geo = await forwardGeocodeAddress(query);
      setCoords({ lat: geo.lat, lng: geo.lng });
      setLocality(geo.locality || 'Barharia');
      if (onLocationUpdated) {
        onLocationUpdated({
          mode: 'manual',
          label: geo.shortLabel || 'Selected Address',
          address: address.trim() || geo.formattedAddress,
          locality: geo.locality || 'Barharia',
          landmark: landmark.trim() || undefined,
          lat: geo.lat,
          lng: geo.lng,
        });
      }
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        location:
          err instanceof Error
            ? err.message
            : 'Unable to locate this address. Tap Open Map to drop a pin.',
      }));
    } finally {
      setGeocodingAddress(false);
    }
  };

  const validateAndSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || submitting || validatingServer) return;

    const nextErrors: Record<string, string> = {};

    if (!customerName.trim() || customerName.trim().length < 2) {
      nextErrors.customerName = 'Please enter customer full name.';
    }
    const cleanPhone = phone.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      nextErrors.phone =
        'Enter a valid 10-digit Indian mobile number starting with 6–9.';
    }
    if (!address.trim() || address.trim().length < 5) {
      nextErrors.address = 'Please enter full delivery address (ward, street, or village).';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    // Resolve coordinates if customer typed a manual address without clicking Verify yet
    let verifiedCoords = coords;
    let resolvedLocality = locality.trim() || 'Barharia';

    if (!isValidCoordinates(verifiedCoords)) {
      setGeocodingAddress(true);
      try {
        const geo = await forwardGeocodeAddress(
          [address.trim(), landmark.trim()].filter(Boolean).join(', '),
        );
        verifiedCoords = { lat: geo.lat, lng: geo.lng };
        resolvedLocality = geo.locality || resolvedLocality;
        setCoords(verifiedCoords);
        setLocality(resolvedLocality);
      } catch {
        setErrors((prev) => ({
          ...prev,
          location:
            'We need verified GPS coordinates to check our delivery radius. Tap "Use Current Location", choose a saved address, or pin your location on the map.',
        }));
        setGeocodingAddress(false);
        return;
      } finally {
        setGeocodingAddress(false);
      }
    }

    // Client-side immediate check
    const localCheck = evaluateDeliveryEligibility(verifiedCoords, settings);
    if (!localCheck.eligible) {
      setRadiusError(
        `Sorry, this location is outside our delivery area (${formatDistanceKm(localCheck.distanceKm ?? 0)} away; maximum delivery radius is ${localCheck.maxRadiusKm} km). Please choose another saved address or update your location.`,
      );
      return;
    }

    // Authoritative server-side revalidation (never trust client-only eligibility)
    setValidatingServer(true);
    setRadiusError(null);
    let serverDistanceKm = localCheck.distanceKm ?? 0;
    try {
      const serverValidation = await validateDeliveryEligibilityOnServer({
        customerLat: verifiedCoords.lat,
        customerLng: verifiedCoords.lng,
        maxDeliveryRadiusKm: maxRadiusKm,
      });

      serverDistanceKm = serverValidation.distanceKm;
      if (!serverValidation.eligible) {
        setRadiusError(serverValidation.message);
        setValidatingServer(false);
        return;
      }
    } catch (err) {
      setRadiusError(
        err instanceof Error
          ? err.message
          : 'Could not verify delivery radius with server. Please try again.',
      );
      setValidatingServer(false);
      return;
    } finally {
      setValidatingServer(false);
    }

    const cleanLandmark = landmark.trim().length >= 2 ? landmark.trim() : 'Near Main Road';

    await onSubmitOrder({
      customerName: customerName.trim(),
      phone: cleanPhone,
      houseNumber: houseNumber.trim() || undefined,
      address: address.trim(),
      locality: resolvedLocality.length >= 2 ? resolvedLocality : 'Barharia',
      landmark: cleanLandmark,
      lat: verifiedCoords.lat,
      lng: verifiedCoords.lng,
      distanceKm: serverDistanceKm,
      paymentMethod,
      saveAddressToProfile,
      orderInstructions: orderInstructions.trim().slice(0, 300) || undefined,
    });
  };

  const isBlockedByRadius = eligibility.status === 'unserviceable';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Sainik Canteen Delivery Checkout"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
              aria-label="Back to cart"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Delivery Checkout
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {itemCount} {itemCount === 1 ? 'item' : 'items'} · Total ₹{finalTotal} · Max {maxRadiusKm} km
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 shrink-0"
            aria-label="Close checkout"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!firebaseUser ? (
          <div className="p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Sign In to Place Your Order
              </h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed max-w-sm mx-auto">
                Sign in with your Google account so your order is securely saved, verified within our delivery radius, and trackable in real time.
              </p>
            </div>
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void signInWithGoogle()}
              className="w-full min-h-[48px] bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-sm rounded-xl px-4 inline-flex items-center justify-center gap-2 transition-colors"
            >
              {authBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span>Sign In with Google to Continue</span>
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => void validateAndSubmit(e)}
            noValidate
            className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4"
          >
            {/* Live Delivery Eligibility Status Card */}
            <div
              role={isBlockedByRadius ? 'alert' : 'status'}
              className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                eligibility.status === 'available'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : eligibility.status === 'unserviceable'
                    ? 'bg-rose-50 border-rose-300 text-rose-950'
                    : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              {eligibility.status === 'available' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : eligibility.status === 'unserviceable' ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              ) : (
                <MapPin className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="font-bold">
                  {eligibility.status === 'available'
                    ? `Delivery Available Now (${formatDistanceKm(eligibility.distanceKm ?? 0)} away)`
                    : eligibility.status === 'unserviceable'
                      ? 'Unserviceable — Sorry, this location is outside our delivery area.'
                      : 'Verify Delivery Location'}
                </p>
                <p className="text-[11px] mt-0.5 leading-relaxed opacity-90">
                  {eligibility.message}
                </p>
              </div>
            </div>

            {(submitError || radiusError) && (
              <div
                className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-800 font-medium"
                role="alert"
              >
                {radiusError || submitError}
              </div>
            )}

            {/* Use Current GPS Location Button */}
            <div className="space-y-2">
              <button
                type="button"
                disabled={locatingGps}
                onClick={() => void handleUseCurrentGps()}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
              >
                {locatingGps ? (
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                ) : (
                  <Crosshair className="w-4 h-4 text-emerald-700" />
                )}
                <span>
                  {locatingGps ? 'Detecting GPS Location...' : 'Use Current GPS Location'}
                </span>
              </button>

              {gpsError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1.5"
                >
                  <p className="font-bold">
                    {gpsError.code === 'PERMISSION_DENIED'
                      ? 'Location permission denied'
                      : 'GPS unavailable'}
                  </p>
                  <p>{gpsError.message}</p>
                  <button
                    type="button"
                    onClick={() => void handleUseCurrentGps()}
                    className="inline-flex items-center gap-1 font-bold text-amber-800 underline"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry GPS</span>
                  </button>
                </div>
              )}
            </div>

            {/* Quick Saved Addresses Picker with Live Distance & Availability */}
            {privateInfo?.savedAddresses && privateInfo.savedAddresses.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-slate-700 mb-1.5">
                  Your Saved Addresses
                </p>
                <div className="flex items-stretch gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {privateInfo.savedAddresses.map((saved) => {
                    const savedElig = evaluateDeliveryEligibility(
                      typeof saved.lat === 'number' && typeof saved.lng === 'number'
                        ? { lat: saved.lat, lng: saved.lng }
                        : null,
                      settings,
                    );
                    const isSelectedCoords =
                      coords &&
                      typeof saved.lat === 'number' &&
                      typeof saved.lng === 'number' &&
                      Math.abs(coords.lat - saved.lat) < 0.0001 &&
                      Math.abs(coords.lng - saved.lng) < 0.0001;

                    return (
                      <button
                        key={saved.id}
                        type="button"
                        onClick={() => applySavedAddress(saved)}
                        className={`min-h-[44px] px-3 py-2 rounded-xl border text-left shrink-0 transition-colors max-w-[200px] ${
                          isSelectedCoords
                            ? 'border-emerald-700 bg-emerald-50'
                            : savedElig.status === 'unserviceable'
                              ? 'border-rose-200 bg-rose-50/40 hover:border-rose-300'
                              : 'border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-600'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {saved.label}
                          </span>
                          {savedElig.distanceKm !== null && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums shrink-0 ${
                                savedElig.eligible
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {formatDistanceKm(savedElig.distanceKm)}
                            </span>
                          )}
                        </div>
                        <span className="block text-[11px] text-slate-500 truncate mt-0.5">
                          {saved.address}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Contact Name & Phone */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="checkout-name"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Customer Full Name *
                </label>
                <input
                  id="checkout-name"
                  type="text"
                  placeholder="e.g., Ramesh Kumar Singh"
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    if (errors.customerName)
                      setErrors((prev) => ({ ...prev, customerName: '' }));
                  }}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 text-sm rounded-xl border bg-white focus:outline-none focus:ring-2 ${
                    errors.customerName
                      ? 'border-rose-500 focus:ring-rose-500/20'
                      : 'border-slate-300 focus:border-emerald-700 focus:ring-emerald-700/20'
                  }`}
                />
                {errors.customerName && (
                  <p className="text-xs text-rose-600 mt-1" role="alert">
                    {errors.customerName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="checkout-phone"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Mobile Number *
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500 tabular-nums">
                    +91
                  </span>
                  <input
                    id="checkout-phone"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    placeholder="9876543210"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value.replace(/\D/g, ''));
                      if (errors.phone) setErrors((prev) => ({ ...prev, phone: '' }));
                    }}
                    className={`w-full min-h-[44px] pl-12 pr-3.5 py-2.5 text-sm rounded-xl border bg-white tabular-nums focus:outline-none focus:ring-2 ${
                      errors.phone
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:border-emerald-700 focus:ring-emerald-700/20'
                    }`}
                  />
                </div>
                {errors.phone && (
                  <p className="text-xs text-rose-600 mt-1" role="alert">
                    {errors.phone}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label
                htmlFor="checkout-house"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                House / Shop / Flat Number (Optional)
              </label>
              <input
                id="checkout-house"
                type="text"
                placeholder="e.g., House No. 14 / Ground Floor Shop"
                value={houseNumber}
                onChange={(e) => setHouseNumber(e.target.value.slice(0, 60))}
                className="w-full min-h-[44px] px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="checkout-address"
                  className="text-xs font-semibold text-slate-700"
                >
                  Full Delivery Address *
                </label>
                <button
                  type="button"
                  disabled={geocodingAddress}
                  onClick={() => void handleLocateTypedAddress()}
                  className="text-[11px] font-bold text-emerald-700 hover:underline inline-flex items-center gap-1"
                >
                  {geocodingAddress ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Search className="w-3 h-3" />
                  )}
                  <span>Verify Distance</span>
                </button>
              </div>
              <textarea
                id="checkout-address"
                rows={2}
                placeholder="Enter street, mohalla, ward, or village name"
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value);
                  if (errors.address) setErrors((prev) => ({ ...prev, address: '' }));
                }}
                className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white focus:outline-none focus:ring-2 ${
                  errors.address
                    ? 'border-rose-500 focus:ring-rose-500/20'
                    : 'border-slate-300 focus:border-emerald-700 focus:ring-emerald-700/20'
                }`}
              />
              {errors.address && (
                <p className="text-xs text-rose-600 mt-1" role="alert">
                  {errors.address}
                </p>
              )}
              {errors.location && (
                <p className="text-xs text-rose-600 mt-1" role="alert">
                  {errors.location}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="checkout-landmark"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Nearby Landmark (Optional)
              </label>
              <input
                id="checkout-landmark"
                type="text"
                placeholder="e.g., Near High School / Durga Mandir / Petrol Pump"
                value={landmark}
                onChange={(e) => setLandmark(e.target.value.slice(0, 120))}
                className="w-full min-h-[44px] px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>

            {/* Map Pin Adjustment */}
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowMapPicker((v) => !v)}
                className="w-full min-h-10 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-50 text-xs font-bold text-emerald-900 flex items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="truncate">
                    {coords
                      ? `GPS Pin Verified (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`
                      : 'Drop Pin on Map to Verify Location'}
                  </span>
                </span>
                <span className="text-[11px] text-emerald-700 shrink-0">
                  {showMapPicker ? 'Hide Map' : 'Open Map'}
                </span>
              </button>

              {showMapPicker && (
                <AddressMapPicker
                  value={coords}
                  onChange={(nextCoords) => {
                    setCoords(nextCoords);
                    setErrors((prev) => ({ ...prev, location: '' }));
                  }}
                  heightClass="h-[210px]"
                />
              )}
            </div>

            {/* Optional Order Instructions for Delivery Partner */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="checkout-order-instructions"
                  className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                >
                  <MessageSquareText className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Order Instructions (Optional)</span>
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {orderInstructions.length}/300
                </span>
              </div>
              <textarea
                id="checkout-order-instructions"
                rows={2}
                maxLength={300}
                placeholder="e.g., Ring the bell twice, call on arrival, leave at main gate, or pack fragile items separately"
                value={orderInstructions}
                onChange={(e) => setOrderInstructions(e.target.value.slice(0, 300))}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20 resize-none"
              />
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                Payment Mode (Pay on Delivery)
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  ['Cash on Delivery (COD)', 'UPI on Delivery'] as PaymentMethod[]
                ).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold text-left transition-colors ${
                      paymentMethod === method
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {method}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAddressToProfile}
                onChange={(e) => setSaveAddressToProfile(e.target.checked)}
                className="w-4 h-4 accent-emerald-700 rounded"
              />
              <span>Save this phone &amp; delivery address for faster future checkouts</span>
            </label>

            <div className="pt-2">
              <button
                type="submit"
                disabled={
                  submitting ||
                  validatingServer ||
                  geocodingAddress ||
                  !settings.isStoreOpen ||
                  isBlockedByRadius
                }
                className="w-full min-h-[48px] bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 text-white font-semibold text-sm rounded-xl px-4 flex items-center justify-center gap-2 transition-colors active:scale-[0.99]"
              >
                {submitting || validatingServer || geocodingAddress ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {validatingServer
                        ? 'Verifying Delivery Radius...'
                        : geocodingAddress
                          ? 'Locating Address...'
                          : 'Placing & Broadcasting Order...'}
                    </span>
                  </>
                ) : isBlockedByRadius ? (
                  <>
                    <AlertTriangle className="w-4 h-4" />
                    <span>Outside {maxRadiusKm} km Delivery Area</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Confirm Order (₹{finalTotal})</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
