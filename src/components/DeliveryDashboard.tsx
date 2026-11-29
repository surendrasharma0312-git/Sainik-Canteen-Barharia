import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Loader2,
  LogOut,
  MapPin,
  MessageSquareText,
  Navigation,
  Package,
  Phone,
  Power,
  Radio,
  RefreshCw,
  ShieldCheck,
  Truck,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  acceptOrderAtomically,
  fetchOrderPrivateDetails,
  forceLogoutAllDevices,
  formatFirestoreTime,
  riderRecordCodCollection,
  stopActiveDeliveryLocation,
  subscribeAssignedOrders,
  subscribeBroadcastedOrders,
  subscribeCodCollectionsForRider,
  toggleDeliveryBoyOnline,
  updateOrderStatusAsRider,
  upsertActiveDeliveryLocation,
} from '../services/canteenDataService';
import type {
  CodCollectionRecord,
  OrderPrivateDeliveryDetails,
  OrderStatus,
  OrderSummary,
  StoreSettings,
} from '../types/canteen';

interface DeliveryDashboardProps {
  settings: StoreSettings;
}

const RIDER_NEXT_STATUS: Partial<
  Record<
    OrderStatus,
    Extract<OrderStatus, 'Preparing' | 'Picked Up' | 'Out for Delivery' | 'Delivered'>
  >
> = {
  Assigned: 'Preparing',
  Preparing: 'Picked Up',
  'Picked Up': 'Out for Delivery',
  'Out for Delivery': 'Delivered',
};

type GpsStatusState =
  | { state: 'idle' }
  | { state: 'starting' }
  | { state: 'sharing'; lat: number; lng: number; accuracy: number; lastSentAt: number }
  | { state: 'error'; message: string };

export function DeliveryDashboard({ settings: _settings }: DeliveryDashboardProps) {
  const {
    firebaseUser,
    profile,
    deliveryProfile,
    isAdmin,
    isApprovedDeliveryBoy,
    signOutUser,
  } = useAuth();

  const [tab, setTab] = useState<'available' | 'assigned' | 'history' | 'profile'>('available');
  const [broadcastedOrders, setBroadcastedOrders] = useState<OrderSummary[]>([]);
  const [assignedOrders, setAssignedOrders] = useState<OrderSummary[]>([]);
  const [codRecords, setCodRecords] = useState<CodCollectionRecord[]>([]);
  const [privateDetailsByOrder, setPrivateDetailsByOrder] = useState<
    Record<string, OrderPrivateDeliveryDetails>
  >({});
  const [loadingPrivateId, setLoadingPrivateId] = useState<string | null>(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [recordingCodId, setRecordingCodId] = useState<string | null>(null);
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'emerald' | 'amber' | 'rose';
    text: string;
  } | null>(null);

  // Strict Active-Delivery-Only GPS State (OFF unless an assigned order is "Out for Delivery")
  const [gpsStatus, setGpsStatus] = useState<GpsStatusState>({ state: 'idle' });
  const [gpsRetryNonce, setGpsRetryNonce] = useState(0);
  const prevOutForDeliveryIdsRef = useRef<Set<string>>(new Set());
  const lastWriteAtRef = useRef<number>(0);

  const canAccessDelivery = Boolean(firebaseUser && (isApprovedDeliveryBoy || isAdmin));

  useEffect(() => {
    if (!canAccessDelivery || !firebaseUser) {
      setBroadcastedOrders([]);
      setAssignedOrders([]);
      setCodRecords([]);
      return;
    }

    const unsubBroadcast = subscribeBroadcastedOrders(
      (list) => setBroadcastedOrders(list),
      (err) =>
        setFeedback({
          tone: 'rose',
          text: `Unable to load broadcasted orders: ${err.message}`,
        }),
    );

    const unsubAssigned = subscribeAssignedOrders(
      firebaseUser.uid,
      (list) => setAssignedOrders(list),
      (err) =>
        setFeedback({
          tone: 'rose',
          text: `Unable to load assigned orders: ${err.message}`,
        }),
    );

    const unsubCod = subscribeCodCollectionsForRider(firebaseUser.uid, setCodRecords);

    return () => {
      unsubBroadcast();
      unsubAssigned();
      unsubCod();
    };
  }, [canAccessDelivery, firebaseUser]);

  const codMap = useMemo(() => {
    const map: Record<string, CodCollectionRecord> = {};
    for (const c of codRecords) map[c.orderId] = c;
    return map;
  }, [codRecords]);

  const activeAssignedOrders = useMemo(
    () =>
      assignedOrders.filter(
        (o) => o.status !== 'Delivered' && o.status !== 'Cancelled',
      ),
    [assignedOrders],
  );

  // STRICT FILTER: Only orders currently "Out for Delivery" trigger live GPS sharing
  const outForDeliveryOrders = useMemo(
    () => assignedOrders.filter((o) => o.status === 'Out for Delivery'),
    [assignedOrders],
  );
  const outForDeliveryKey = outForDeliveryOrders
    .map((o) => `${o.id}:${o.customerId}`)
    .sort()
    .join('|');

  const historyOrders = useMemo(
    () =>
      assignedOrders.filter(
        (o) => o.status === 'Delivered' || o.status === 'Cancelled',
      ),
    [assignedOrders],
  );

  const codStats = useMemo(() => {
    const deliveredOrders = assignedOrders.filter((o) => o.status === 'Delivered');
    const pendingVerification = codRecords
      .filter((c) => c.status === 'collected_pending_verification')
      .reduce((sum, c) => sum + c.collectedAmount, 0);
    const verifiedSettled = codRecords
      .filter((c) => c.status === 'verified_settled')
      .reduce((sum, c) => sum + c.collectedAmount, 0);
    return {
      deliveredCount: deliveredOrders.length,
      pendingVerification,
      verifiedSettled,
    };
  }, [assignedOrders, codRecords]);

  const fetchedPiiIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    for (const order of activeAssignedOrders) {
      if (fetchedPiiIdsRef.current.has(order.id)) continue;
      fetchedPiiIdsRef.current.add(order.id);
      setLoadingPrivateId(order.id);
      fetchOrderPrivateDetails(order.id)
        .then((details) => {
          if (active && details) {
            setPrivateDetailsByOrder((prev) => ({ ...prev, [order.id]: details }));
          }
        })
        .catch(() => {
          // Rule-enforced access denial handled cleanly
        })
        .finally(() => {
          if (active) setLoadingPrivateId((curr) => (curr === order.id ? null : curr));
        });
    }
    return () => {
      active = false;
    };
  }, [activeAssignedOrders]);

  // =========================================================================
  // STRICT LOCATION PRIVACY LIFECYCLE
  // - GPS watchPosition starts ONLY when at least one assigned order is "Out for Delivery"
  // - Automatically stops watchPosition & deletes /active_delivery_locations/{orderId}
  //   the instant an order leaves "Out for Delivery" (Delivered, Cancelled, Reassigned)
  //   or on sign-out / unmount.
  // =========================================================================
  useEffect(() => {
    const currentIds = new Set(outForDeliveryOrders.map((o) => o.id));
    // Immediately clean up any order ID that was previously tracked and is no longer Out for Delivery
    for (const prevId of prevOutForDeliveryIdsRef.current) {
      if (!currentIds.has(prevId)) {
        void stopActiveDeliveryLocation(prevId);
      }
    }
    prevOutForDeliveryIdsRef.current = currentIds;

    if (!firebaseUser || !isApprovedDeliveryBoy || outForDeliveryOrders.length === 0) {
      setGpsStatus({ state: 'idle' });
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus({
        state: 'error',
        message: 'GPS geolocation is not supported on this device browser.',
      });
      return;
    }

    let cancelled = false;
    setGpsStatus({ state: 'starting' });
    lastWriteAtRef.current = 0;

    const riderName =
      deliveryProfile?.name ||
      profile?.displayName ||
      firebaseUser.displayName ||
      'Delivery Partner';
    const riderPhone = deliveryProfile?.phone;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return;
        const now = Date.now();
        // Throttle Firestore GPS writes to at most once every 5 seconds
        if (now - lastWriteAtRef.current < 5000 && lastWriteAtRef.current !== 0) {
          return;
        }
        lastWriteAtRef.current = now;

        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = pos.coords.accuracy;
        const heading = pos.coords.heading;
        const speed = pos.coords.speed;

        Promise.all(
          outForDeliveryOrders.map((ord) =>
            upsertActiveDeliveryLocation({
              orderId: ord.id,
              customerId: ord.customerId,
              deliveryPartnerId: firebaseUser.uid,
              deliveryPartnerName: riderName,
              deliveryPartnerPhone: riderPhone,
              lat,
              lng,
              accuracy,
              heading,
              speed,
            }),
          ),
        )
          .then(() => {
            if (!cancelled) {
              setGpsStatus({
                state: 'sharing',
                lat,
                lng,
                accuracy,
                lastSentAt: now,
              });
            }
          })
          .catch(() => {
            if (!cancelled) {
              setGpsStatus({
                state: 'error',
                message:
                  'Poor network prevented sending live GPS update. Retrying automatically...',
              });
            }
          });
      },
      (err) => {
        if (cancelled) return;
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus({
            state: 'error',
            message:
              'Location permission denied. Please enable GPS permission in browser/device settings so the customer can track this active delivery.',
          });
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsStatus({
            state: 'error',
            message:
              'Device GPS is turned off or signal is unavailable. Turn on Location/GPS to share live delivery updates.',
          });
        } else if (err.code === err.TIMEOUT) {
          setGpsStatus({
            state: 'error',
            message:
              'Waiting for GPS signal (timeout). Move to open sky or tap Retry GPS.',
          });
        } else {
          setGpsStatus({
            state: 'error',
            message: 'Unable to read live GPS coordinates right now.',
          });
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      },
    );

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [
    firebaseUser,
    isApprovedDeliveryBoy,
    outForDeliveryKey,
    gpsRetryNonce,
    deliveryProfile?.name,
    deliveryProfile?.phone,
    profile?.displayName,
  ]);

  const handleToggleOnline = async () => {
    if (!firebaseUser || !deliveryProfile || togglingOnline) return;
    setTogglingOnline(true);
    setFeedback(null);
    try {
      const next = !deliveryProfile.isOnline;
      await toggleDeliveryBoyOnline(firebaseUser.uid, next);
      setFeedback({
        tone: 'emerald',
        text: next
          ? 'You are now ONLINE and receiving Barharia order broadcasts. GPS stays OFF until you mark an order Out for Delivery.'
          : 'You are now OFFLINE. Switch back online to accept deliveries.',
      });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to update availability.',
      });
    } finally {
      setTogglingOnline(false);
    }
  };

  const handleAcceptOrder = async (order: OrderSummary) => {
    if (!firebaseUser || acceptingId || !isApprovedDeliveryBoy) return;
    setAcceptingId(order.id);
    setFeedback(null);
    try {
      const result = await acceptOrderAtomically(order.id, {
        uid: firebaseUser.uid,
        name:
          deliveryProfile?.name ||
          profile?.displayName ||
          firebaseUser.displayName ||
          'Barharia Rider',
      });

      if (result.success) {
        setFeedback({
          tone: 'emerald',
          text: `Order ${order.id} assigned to you! Full address and phone are now unlocked.`,
        });
        setTab('assigned');
      } else {
        setFeedback({
          tone: 'amber',
          text:
            result.reason ||
            'Another delivery partner accepted this order first.',
        });
      }
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to accept order right now.',
      });
    } finally {
      setAcceptingId(null);
    }
  };

  const handleAdvanceStatus = async (order: OrderSummary) => {
    const nextStatus = RIDER_NEXT_STATUS[order.status];
    if (!nextStatus || updatingId) return;
    setUpdatingId(order.id);
    setFeedback(null);
    try {
      await updateOrderStatusAsRider(order, nextStatus);
      setFeedback({
        tone: 'emerald',
        text:
          nextStatus === 'Out for Delivery'
            ? `Order ${order.id} is now Out for Delivery. Live GPS sharing started for this customer only and will stop automatically upon delivery.`
            : nextStatus === 'Delivered'
              ? `Order ${order.id} marked as Delivered. Live GPS tracking has been stopped immediately.`
              : `Order ${order.id} marked as "${nextStatus}".`,
      });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to update order status.',
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleRecordCod = async (order: OrderSummary) => {
    if (!firebaseUser || !firebaseUser.email || recordingCodId) return;
    setRecordingCodId(order.id);
    setFeedback(null);
    try {
      await riderRecordCodCollection({
        order,
        riderUid: firebaseUser.uid,
        riderName: deliveryProfile?.name || profile?.displayName || 'Delivery Partner',
        riderEmail: firebaseUser.email,
        notes: `Exact ${order.paymentMethod} collected on doorstep`,
      });
      setFeedback({
        tone: 'emerald',
        text: `Recorded ₹${order.total} COD collection for ${order.id}. Pending Admin cash verification.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to record COD collection.',
      });
    } finally {
      setRecordingCodId(null);
    }
  };

  const buildNavigationUrl = (order: OrderSummary, pii?: OrderPrivateDeliveryDetails) => {
    if (pii && typeof pii.lat === 'number' && typeof pii.lng === 'number') {
      return `https://www.google.com/maps/dir/?api=1&destination=${pii.lat},${pii.lng}&travelmode=driving`;
    }
    const queryText = pii
      ? `${pii.houseNumber ? `${pii.houseNumber}, ` : ''}${pii.address}, ${pii.landmark}, ${pii.locality}, Barharia, Siwan, Bihar`
      : `${order.locality}, Barharia, Siwan, Bihar`;
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(queryText)}&travelmode=driving`;
  };

  const handleSafeSignOut = async () => {
    // Ensure any active live GPS tracking documents are terminated before signing out
    await Promise.all(
      outForDeliveryOrders.map((ord) => stopActiveDeliveryLocation(ord.id)),
    );
    await signOutUser();
  };

  const isOnline = Boolean(deliveryProfile?.isOnline);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-24 sm:pb-10">
      {/* DEDICATED DELIVERY PARTNER TOP HEADER */}
      <header className="sticky top-0 z-30 bg-emerald-800 text-white border-b border-emerald-900 shadow-xs">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Truck className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold truncate">Sainik Canteen · Delivery</p>
              <p className="text-[11px] text-emerald-200 truncate">
                {deliveryProfile?.name || profile?.displayName || 'Delivery Partner'} · Barharia
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {deliveryProfile && (
              <button
                type="button"
                disabled={togglingOnline}
                onClick={() => void handleToggleOnline()}
                className={`min-h-10 px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  isOnline
                    ? 'bg-white text-emerald-900 hover:bg-emerald-50'
                    : 'bg-emerald-950/60 text-emerald-100 border border-emerald-600 hover:bg-emerald-900'
                }`}
              >
                {togglingOnline ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Power className="h-3.5 w-3.5" />
                )}
                <span>{isOnline ? 'ONLINE' : 'OFFLINE'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-5 space-y-5">
        {/* LIVE GPS PRIVACY STATUS BAR (VISIBLE ONLY WHEN SHARING FOR OUT FOR DELIVERY) */}
        {outForDeliveryOrders.length > 0 && (
          <div
            className={`rounded-2xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
              gpsStatus.state === 'error'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-300 bg-emerald-50 text-emerald-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <Radio
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  gpsStatus.state === 'error'
                    ? 'text-amber-700'
                    : 'text-emerald-700 animate-pulse'
                }`}
              />
              <div>
                <p className="font-extrabold">
                  {gpsStatus.state === 'sharing'
                    ? `Live GPS Sharing Active (${outForDeliveryOrders.length} Out for Delivery)`
                    : gpsStatus.state === 'starting'
                      ? 'Requesting GPS Permission for Active Delivery...'
                      : 'Live GPS Signal Attention Needed'}
                </p>
                <p className="mt-0.5 text-[11px]">
                  {gpsStatus.state === 'sharing'
                    ? `Sharing real coordinates (${gpsStatus.lat.toFixed(5)}, ${gpsStatus.lng.toFixed(5)} · ±${Math.round(gpsStatus.accuracy)}m) ONLY with the customer of your Out for Delivery order. Stops automatically once Delivered.`
                    : gpsStatus.state === 'error'
                      ? gpsStatus.message
                      : 'Live location is shared strictly while delivering this order and stops immediately when marked Delivered.'}
                </p>
              </div>
            </div>

            {gpsStatus.state === 'error' && (
              <button
                type="button"
                onClick={() => setGpsRetryNonce((n) => n + 1)}
                className="min-h-9 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry GPS</span>
              </button>
            )}
          </div>
        )}

        {/* DAILY SUMMARY KPI STRIP */}
        <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Delivered</p>
            <p className="text-xl font-extrabold text-slate-900 tabular-nums mt-0.5">
              {codStats.deliveredCount}
            </p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
            <p className="text-[11px] font-semibold text-amber-800">COD To Deposit</p>
            <p className="text-xl font-extrabold text-amber-950 tabular-nums mt-0.5">
              ₹{codStats.pendingVerification}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
            <p className="text-[11px] font-semibold text-emerald-800">COD Settled</p>
            <p className="text-xl font-extrabold text-emerald-950 tabular-nums mt-0.5">
              ₹{codStats.verifiedSettled}
            </p>
          </div>
        </div>

        {/* DESKTOP TABS */}
        <div className="hidden sm:flex items-center gap-2">
          {(
            [
              { id: 'available', label: `Available Broadcasts (${broadcastedOrders.length})`, icon: Package },
              { id: 'assigned', label: `Active Deliveries (${activeAssignedOrders.length})`, icon: Navigation },
              { id: 'history', label: `COD & History (${historyOrders.length})`, icon: History },
              { id: 'profile', label: 'Partner Profile', icon: UserIcon },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`min-h-10 px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                  active
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* FEEDBACK BANNER */}
        {feedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-start gap-2.5 ${
              feedback.tone === 'emerald'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : feedback.tone === 'amber'
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
            role="status"
          >
            {feedback.tone === 'emerald' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* TAB 1: AVAILABLE BROADCASTS */}
        {tab === 'available' && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700">
              <strong>First-Accept-Wins Dispatch:</strong> Only Order ID, locality, item count, and payable amount are shown before acceptance. Full address and phone unlock immediately after your atomic acceptance succeeds. Your GPS is never tracked while waiting for orders.
            </div>

            {broadcastedOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center">
                <Package className="w-9 h-9 text-slate-400 mx-auto mb-2" strokeWidth={1.5} />
                <p className="text-sm font-semibold text-slate-900">
                  No broadcasted orders waiting right now
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Stay ONLINE to receive new Barharia deliveries in real time.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {broadcastedOrders.map((order) => (
                  <article
                    key={order.id}
                    className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-sm font-bold text-slate-900">{order.id}</p>
                          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            <span>{formatFirestoreTime(order.createdAt)}</span>
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-base font-extrabold text-emerald-800 tabular-nums">
                            ₹{order.total}
                          </p>
                          <p className="text-[11px] text-slate-500">{order.paymentMethod}</p>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs space-y-1">
                        <p className="font-bold text-emerald-950 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>{order.locality}</span>
                        </p>
                        <p className="text-emerald-900">
                          {order.customerFirstName} · {order.itemCount} items
                        </p>
                      </div>

                      {order.orderInstructions && (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                          <MessageSquareText className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                              Order Instructions
                            </p>
                            <p className="mt-0.5 leading-snug break-words">
                              {order.orderInstructions}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="text-xs text-slate-600 space-y-0.5">
                        {order.items.slice(0, 4).map((item, idx) => (
                          <p key={`${item.productId}_${idx}`} className="truncate">
                            • {item.name} ({item.unit}) × {item.quantity}
                          </p>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={acceptingId === order.id}
                      onClick={() => void handleAcceptOrder(order)}
                      className="w-full min-h-[46px] rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                    >
                      {acceptingId === order.id ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Locking Order...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Accept Delivery</span>
                        </>
                      )}
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: ACTIVE ASSIGNED DELIVERIES */}
        {tab === 'assigned' && (
          <div className="space-y-4">
            {activeAssignedOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center">
                <Navigation className="w-9 h-9 text-slate-400 mx-auto mb-2" strokeWidth={1.5} />
                <p className="text-sm font-semibold text-slate-900">
                  No active deliveries assigned to you
                </p>
              </div>
            ) : (
              activeAssignedOrders.map((order) => {
                const pii = privateDetailsByOrder[order.id];
                const nextStatus = RIDER_NEXT_STATUS[order.status];
                const cod = codMap[order.id];
                const isOutForDelivery = order.status === 'Out for Delivery';

                return (
                  <article
                    key={order.id}
                    className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div>
                        <p className="font-mono text-sm font-bold text-slate-900">
                          {order.id} ·{' '}
                          <span className="font-sans text-emerald-800">{order.status}</span>
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {formatFirestoreTime(order.createdAt)} · {order.paymentMethod}
                        </p>
                      </div>
                      <p className="text-lg font-extrabold text-slate-900 tabular-nums">
                        Collect ₹{order.total}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2 text-xs">
                      <p className="font-bold text-emerald-950 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-700" />
                        <span>Customer Delivery Details (Unlocked for Assigned Partner)</span>
                      </p>
                      {pii ? (
                        <>
                          <p className="text-slate-900 font-bold text-sm">{pii.customerName}</p>
                          <p className="text-slate-700 flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                            <span>
                              {pii.houseNumber ? `${pii.houseNumber}, ` : ''}
                              {pii.address}, {pii.locality} (Near {pii.landmark})
                            </span>
                          </p>
                          {typeof pii.lat === 'number' && typeof pii.lng === 'number' && (
                            <p className="text-[11px] font-mono text-emerald-800">
                              Customer Pin: {pii.lat.toFixed(5)}, {pii.lng.toFixed(5)}
                            </p>
                          )}
                          <div className="pt-1 flex flex-wrap items-center gap-2">
                            <a
                              href={`tel:+91${pii.phone}`}
                              className="min-h-10 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold inline-flex items-center gap-1.5"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>Call +91 {pii.phone}</span>
                            </a>
                            <a
                              href={buildNavigationUrl(order, pii)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-10 px-4 py-2 rounded-xl border border-emerald-700 bg-white hover:bg-emerald-50 text-emerald-900 font-bold inline-flex items-center gap-1.5"
                            >
                              <Navigation className="w-3.5 h-3.5" />
                              <span>Navigate in Google Maps</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </>
                      ) : loadingPrivateId === order.id ? (
                        <p className="text-slate-600 inline-flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Unlocking customer address...</span>
                        </p>
                      ) : (
                        <p className="text-slate-600">Locality: {order.locality}</p>
                      )}
                    </div>

                    {order.orderInstructions && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
                        <MessageSquareText className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="font-bold text-amber-900">
                            Customer Order Instructions
                          </p>
                          <p className="mt-0.5 text-amber-950 leading-relaxed break-words">
                            {order.orderInstructions}
                          </p>
                        </div>
                      </div>
                    )}

                    {order.status === 'Picked Up' && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                        <strong>Privacy Notice:</strong> Tapping{' '}
                        <strong>Mark as &ldquo;Out for Delivery&rdquo;</strong> will request live GPS permission to share your real-time delivery location exclusively with this customer. Tracking shuts off automatically once marked <strong>Delivered</strong>.
                      </div>
                    )}

                    {isOutForDelivery && (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 flex items-center gap-2">
                        <Radio className="w-3.5 h-3.5 text-emerald-700 shrink-0 animate-pulse" />
                        <span>
                          Live GPS sharing is active for this delivery only and stops automatically when you tap <strong>Mark as &ldquo;Delivered&rdquo;</strong>.
                        </span>
                      </div>
                    )}

                    <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1">
                      <p className="font-bold text-slate-700">
                        Pickup Checklist ({order.itemCount} items)
                      </p>
                      {order.items.map((item, idx) => (
                        <div key={`${item.productId}_${idx}`} className="flex justify-between">
                          <span>
                            {item.name} ({item.unit}) × {item.quantity}
                          </span>
                          <span className="font-medium tabular-nums">
                            ₹{item.price * item.quantity}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {isOutForDelivery && !cod && (
                        <button
                          type="button"
                          disabled={recordingCodId === order.id}
                          onClick={() => void handleRecordCod(order)}
                          className="w-full min-h-[46px] rounded-xl border-2 border-amber-500 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-extrabold flex items-center justify-center gap-2"
                        >
                          {recordingCodId === order.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Banknote className="w-4 h-4" />
                          )}
                          <span>Record ₹{order.total} COD Collected</span>
                        </button>
                      )}

                      {cod && (
                        <div className="min-h-[46px] rounded-xl border border-emerald-200 bg-emerald-50 px-3 flex items-center justify-center gap-1.5 text-xs font-bold text-emerald-800">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            COD ₹{cod.collectedAmount}{' '}
                            {cod.status === 'verified_settled' ? 'Settled' : 'Logged (Pending Admin)'}
                          </span>
                        </div>
                      )}

                      {nextStatus && (
                        <button
                          type="button"
                          disabled={updatingId === order.id}
                          onClick={() => void handleAdvanceStatus(order)}
                          className="w-full min-h-[46px] rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                        >
                          {updatingId === order.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4" />
                          )}
                          <span>Mark as &ldquo;{nextStatus}&rdquo;</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 3: COD COLLECTIONS & HISTORY */}
        {tab === 'history' && (
          <div className="space-y-3">
            {historyOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center">
                <History className="w-9 h-9 text-slate-400 mx-auto mb-2" strokeWidth={1.5} />
                <p className="text-sm font-semibold text-slate-900">
                  No completed deliveries yet
                </p>
              </div>
            ) : (
              historyOrders.map((order) => {
                const cod = codMap[order.id];
                return (
                  <div
                    key={order.id}
                    className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-bold text-slate-900">
                        {order.id} ·{' '}
                        <span
                          className={
                            order.status === 'Delivered'
                              ? 'text-emerald-700 font-sans'
                              : 'text-rose-700 font-sans'
                          }
                        >
                          {order.status}
                        </span>
                      </p>
                      <p className="text-slate-500 mt-0.5">
                        {order.locality} · {order.itemCount} items ·{' '}
                        {formatFirestoreTime(order.updatedAt || order.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                        ₹{order.total}
                      </span>
                      {order.status === 'Delivered' && !cod && (
                        <button
                          type="button"
                          disabled={recordingCodId === order.id}
                          onClick={() => void handleRecordCod(order)}
                          className="min-h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold inline-flex items-center gap-1"
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          Log COD ₹{order.total}
                        </button>
                      )}
                      {cod && (
                        <span
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                            cod.status === 'verified_settled'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-900 border border-amber-200'
                          }`}
                        >
                          {cod.status === 'verified_settled'
                            ? 'COD Settled'
                            : 'COD Pending Admin'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 4: PARTNER PROFILE */}
        {tab === 'profile' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 max-w-xl">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-extrabold text-lg">
                {(deliveryProfile?.name || profile?.displayName || 'D')[0]}
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  {deliveryProfile?.name || profile?.displayName || 'Delivery Partner'}
                </h2>
                <p className="text-xs text-slate-500">{firebaseUser?.email}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <p className="text-slate-500">Mobile</p>
                <p className="font-bold text-slate-900 mt-0.5 tabular-nums">
                  +91 {deliveryProfile?.phone || 'N/A'}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <p className="text-slate-500">Vehicle</p>
                <p className="font-bold text-slate-900 mt-0.5">
                  {deliveryProfile?.vehicleInfo || 'Barharia Local'}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 text-xs text-emerald-950">
              <strong>Location Privacy Policy:</strong> Your GPS is strictly OFF while Offline, Online without active orders, or before pickup. Live location sharing activates ONLY while an order is <strong>Out for Delivery</strong> and stops automatically upon delivery or cancellation.
            </div>

            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void handleSafeSignOut()}
                className="min-h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
              {firebaseUser && firebaseUser.email && (
                <button
                  type="button"
                  onClick={async () => {
                    await Promise.all(
                      outForDeliveryOrders.map((ord) => stopActiveDeliveryLocation(ord.id)),
                    );
                    await forceLogoutAllDevices(firebaseUser.uid, {
                      email: firebaseUser.email || '',
                      role: 'delivery_partner',
                    });
                    await signOutUser();
                  }}
                  className="min-h-11 px-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs font-bold"
                >
                  Force Logout All Devices
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {/* MOBILE BOTTOM NAVIGATION (STRICTLY DELIVERY PARTNER TABS) */}
      <nav
        aria-label="Delivery Partner navigation"
        className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 grid grid-cols-4 h-16"
      >
        {(
          [
            { id: 'available', label: 'Available', icon: Package, count: broadcastedOrders.length },
            { id: 'assigned', label: 'Active', icon: Navigation, count: activeAssignedOrders.length },
            { id: 'history', label: 'COD/Log', icon: Banknote, count: 0 },
            { id: 'profile', label: 'Profile', icon: UserIcon, count: 0 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold relative ${
                active ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
              {item.count > 0 && (
                <span className="absolute top-1.5 right-4 h-4 min-w-4 rounded-full bg-emerald-700 text-white text-[10px] font-extrabold flex items-center justify-center px-1 tabular-nums">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
