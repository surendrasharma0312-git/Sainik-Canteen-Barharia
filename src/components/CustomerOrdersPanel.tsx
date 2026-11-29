import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  BellRing,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  LogIn,
  MessageSquareText,
  Package,
  Radio,
  Receipt,
  RotateCcw,
  Search,
  Star,
  Truck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  cancelOrderAsCustomer,
  fetchOrderPrivateDetails,
  formatFirestoreTime,
  rateDeliveredOrder,
  subscribeActiveDeliveryLocation,
  subscribeCustomerOrderFeedback,
  subscribeOrderTracking,
} from '../services/canteenDataService';
import type {
  ActiveDeliveryLocation,
  OrderFeedback,
  OrderPrivateDeliveryDetails,
  OrderStatus,
  OrderSummary,
  OrderTrackingPublic,
  StoreSettings,
} from '../types/canteen';
import { LiveDeliveryTrackingMap } from './LiveDeliveryTrackingMap';
import { OrderFeedbackModal } from './OrderFeedbackModal';
import { OrderTrackingTimeline } from './OrderTrackingTimeline';
import { PostDeliveryRatingCard } from './PostDeliveryRatingCard';
import {
  buildOrderStatusAlertEvent,
  detectOrderStatusTransition,
  dispatchBrowserOrderAlert,
  type BrowserNotificationPermission,
  type OrderStatusAlertEvent,
} from '../utils/orderStatusNotifications';

interface CustomerOrdersPanelProps {
  orders: OrderSummary[];
  settings: StoreSettings;
  initialTab?: 'orders' | 'track';
  initialTrackOrderId?: string | null;
  focusedOrderId?: string | null;
  notifPermission?: BrowserNotificationPermission;
  onRequestBrowserPermission?: () => Promise<BrowserNotificationPermission>;
  onOrderStatusAlert?: (event: OrderStatusAlertEvent) => void;
  onBackToStore: () => void;
  onBuyAgain?: (order: OrderSummary) => void;
}

const CANCELLABLE_STATUSES: OrderStatus[] = ['Broadcasted', 'Assigned', 'Preparing'];

const CANCEL_REASONS = [
  'Ordered by mistake',
  'Need to update delivery address',
  'Want to add/remove items',
  'Delivery taking longer than expected',
];

const RECENT_TRACKED_KEY = 'sainik_canteen_recent_tracked_orders';

type OrderFilter = 'all' | 'processing' | 'delivered' | 'cancelled';

export function CustomerOrdersPanel({
  orders,
  initialTab = 'orders',
  initialTrackOrderId = null,
  focusedOrderId = null,
  notifPermission,
  onRequestBrowserPermission,
  onOrderStatusAlert,
  onBackToStore,
  onBuyAgain,
}: CustomerOrdersPanelProps) {
  const { firebaseUser, authBusy, signInWithGoogle } = useAuth();
  const [tab, setTab] = useState<'orders' | 'track'>(
    initialTrackOrderId ? 'track' : initialTab,
  );
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all');
  const [expandedTimelineIds, setExpandedTimelineIds] = useState<Record<string, boolean>>({});

  // Cancel order state
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [selectedCancelReason, setSelectedCancelReason] = useState(CANCEL_REASONS[0]);
  const [actionError, setActionError] = useState<string | null>(null);

  // Delivered Order Feedback & Post-Delivery 5-Star Rating state
  const [feedbackByOrder, setFeedbackByOrder] = useState<Record<string, OrderFeedback>>({});
  const [feedbackTargetOrder, setFeedbackTargetOrder] = useState<OrderSummary | null>(null);
  const [savingRatingOrderId, setSavingRatingOrderId] = useState<string | null>(null);
  const [ratingSavedNoticeId, setRatingSavedNoticeId] = useState<string | null>(null);
  const [newlyDeliveredOrderIds, setNewlyDeliveredOrderIds] = useState<string[]>([]);
  const prevOrderStatusesRef = useRef<Map<string, OrderStatus>>(new Map());
  const hasSeededStatusesRef = useRef(false);

  // Live location sessions ONLY for orders currently "Out for Delivery"
  const [liveLocationsByOrder, setLiveLocationsByOrder] = useState<
    Record<string, ActiveDeliveryLocation | null>
  >({});
  const [privateDetailsByOrder, setPrivateDetailsByOrder] = useState<
    Record<string, OrderPrivateDeliveryDetails>
  >({});
  const fetchedDestRef = useRef<Set<string>>(new Set());

  // Live Real-Time Order Tracking by ID state
  const [trackInput, setTrackInput] = useState(initialTrackOrderId || '');
  const [activeTrackedId, setActiveTrackedId] = useState<string | null>(
    initialTrackOrderId ? initialTrackOrderId.trim() : null,
  );
  const [trackLoading, setTrackLoading] = useState(Boolean(initialTrackOrderId));
  const [trackResult, setTrackResult] = useState<OrderTrackingPublic | null>(null);
  const [trackNotFound, setTrackNotFound] = useState(false);
  const [recentTrackedIds, setRecentTrackedIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(RECENT_TRACKED_KEY);
      return raw ? (JSON.parse(raw) as string[]).slice(0, 5) : [];
    } catch {
      return [];
    }
  });

  // Sync external deep-link or focused order changes
  useEffect(() => {
    if (initialTrackOrderId && initialTrackOrderId.trim()) {
      const cleaned = initialTrackOrderId.trim();
      setTrackInput(cleaned);
      setActiveTrackedId(cleaned);
      setTab('track');
    }
  }, [initialTrackOrderId]);

  useEffect(() => {
    if (focusedOrderId) {
      setTab('orders');
      setOrderFilter('all');
      setExpandedTimelineIds((prev) => ({ ...prev, [focusedOrderId]: true }));
    }
  }, [focusedOrderId]);

  // Subscribe to this customer's submitted order feedback
  useEffect(() => {
    if (!firebaseUser) {
      setFeedbackByOrder({});
      prevOrderStatusesRef.current.clear();
      hasSeededStatusesRef.current = false;
      setNewlyDeliveredOrderIds([]);
      return;
    }
    const unsub = subscribeCustomerOrderFeedback(firebaseUser.uid, setFeedbackByOrder);
    return () => unsub();
  }, [firebaseUser]);

  // Detect real-time transitions into 'Delivered' so the post-delivery star rating prompt appears immediately
  useEffect(() => {
    if (!firebaseUser) return;
    if (!hasSeededStatusesRef.current) {
      if (orders.length > 0) {
        orders.forEach((o) => prevOrderStatusesRef.current.set(o.id, o.status));
        hasSeededStatusesRef.current = true;
      }
      return;
    }

    const justDelivered: string[] = [];
    for (const order of orders) {
      const prevStatus = prevOrderStatusesRef.current.get(order.id);
      if (
        prevStatus &&
        prevStatus !== 'Delivered' &&
        order.status === 'Delivered' &&
        !order.customerRating
      ) {
        justDelivered.push(order.id);
      }
      prevOrderStatusesRef.current.set(order.id, order.status);
    }

    if (justDelivered.length > 0) {
      setNewlyDeliveredOrderIds((prev) =>
        Array.from(new Set([...justDelivered, ...prev])).slice(0, 3),
      );
    }
  }, [firebaseUser, orders]);

  const trackedStatusRef = useRef<{ orderId: string; status: OrderStatus } | null>(null);

  // Real-time Firestore listener for Track Order ID (live updates without refresh)
  useEffect(() => {
    if (!activeTrackedId) {
      setTrackLoading(false);
      trackedStatusRef.current = null;
      return;
    }
    setTrackLoading(true);
    setTrackNotFound(false);
    trackedStatusRef.current = null;

    const unsub = subscribeOrderTracking(
      activeTrackedId,
      (tracking) => {
        setTrackLoading(false);
        if (tracking) {
          const prev = trackedStatusRef.current;
          if (prev && prev.orderId === tracking.orderId) {
            const transitionKind = detectOrderStatusTransition(prev.status, tracking.status);
            if (transitionKind) {
              const alertEvent = buildOrderStatusAlertEvent({
                orderId: tracking.orderId,
                kind: transitionKind,
                previousStatus: prev.status,
                nextStatus: tracking.status,
                riderName: tracking.assignedRiderFirstName,
                locality: tracking.locality,
                total: tracking.total,
              });
              if (onOrderStatusAlert) {
                onOrderStatusAlert(alertEvent);
              } else {
                void dispatchBrowserOrderAlert(alertEvent);
              }
            }
          }
          trackedStatusRef.current = {
            orderId: tracking.orderId,
            status: tracking.status,
          };

          setTrackResult(tracking);
          setTrackNotFound(false);
          setRecentTrackedIds((prevList) => {
            const next = [tracking.orderId, ...prevList.filter((id) => id !== tracking.orderId)].slice(
              0,
              5,
            );
            try {
              window.localStorage.setItem(RECENT_TRACKED_KEY, JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
        } else {
          setTrackResult(null);
          setTrackNotFound(true);
        }
      },
      () => {
        setTrackLoading(false);
        setTrackResult(null);
        setTrackNotFound(true);
      },
    );

    return () => unsub();
  }, [activeTrackedId, onOrderStatusAlert]);

  const activeOrdersCount = useMemo(
    () => orders.filter((o) => o.status !== 'Delivered' && o.status !== 'Cancelled').length,
    [orders],
  );
  const deliveredOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'Delivered').length,
    [orders],
  );
  const cancelledOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'Cancelled').length,
    [orders],
  );

  const visibleOrders = useMemo(() => {
    if (orderFilter === 'processing') {
      return orders.filter((o) => o.status !== 'Delivered' && o.status !== 'Cancelled');
    }
    if (orderFilter === 'delivered') {
      return orders.filter((o) => o.status === 'Delivered');
    }
    if (orderFilter === 'cancelled') {
      return orders.filter((o) => o.status === 'Cancelled');
    }
    return orders;
  }, [orders, orderFilter]);

  const outForDeliveryOrderIds = useMemo(
    () =>
      orders
        .filter((o) => o.status === 'Out for Delivery')
        .map((o) => o.id)
        .sort(),
    [orders],
  );
  const outForDeliveryKey = outForDeliveryOrderIds.join(',');

  // Subscribe ONLY to active_delivery_locations for orders strictly in "Out for Delivery"
  useEffect(() => {
    if (!firebaseUser || outForDeliveryOrderIds.length === 0) {
      setLiveLocationsByOrder({});
      return;
    }

    const unsubs = outForDeliveryOrderIds.map((orderId) =>
      subscribeActiveDeliveryLocation(orderId, (loc) => {
        setLiveLocationsByOrder((prev) => ({ ...prev, [orderId]: loc }));
      }),
    );

    // Fetch customer's own saved destination coordinates for active Out for Delivery orders
    let active = true;
    for (const orderId of outForDeliveryOrderIds) {
      if (fetchedDestRef.current.has(orderId)) continue;
      fetchedDestRef.current.add(orderId);
      fetchOrderPrivateDetails(orderId)
        .then((details) => {
          if (active && details) {
            setPrivateDetailsByOrder((prev) => ({ ...prev, [orderId]: details }));
          }
        })
        .catch(() => {
          // Non-fatal if private details fail to load
        });
    }

    return () => {
      active = false;
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, outForDeliveryKey]);

  const handleConfirmCancelOrder = async (order: OrderSummary) => {
    if (!CANCELLABLE_STATUSES.includes(order.status)) return;
    setActionError(null);
    setCancellingId(order.id);
    try {
      await cancelOrderAsCustomer(order, selectedCancelReason);
      setConfirmCancelOrderId(null);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to cancel this order.',
      );
    } finally {
      setCancellingId(null);
    }
  };

  const handleSaveOrderRating = async (
    order: OrderSummary,
    stars: number,
    review?: string,
  ) => {
    if (order.status !== 'Delivered') return;
    setActionError(null);
    setSavingRatingOrderId(order.id);
    try {
      await rateDeliveredOrder({ order, rating: stars, review });
      setRatingSavedNoticeId(order.id);
      window.setTimeout(() => {
        setRatingSavedNoticeId((prev) => (prev === order.id ? null : prev));
      }, 2500);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to save order rating right now.',
      );
    } finally {
      setSavingRatingOrderId(null);
    }
  };

  const newlyDeliveredOrders = useMemo(
    () =>
      newlyDeliveredOrderIds
        .map((id) => orders.find((o) => o.id === id && o.status === 'Delivered'))
        .filter((o): o is OrderSummary => Boolean(o)),
    [newlyDeliveredOrderIds, orders],
  );

  const startTrackingId = (rawId: string) => {
    const cleaned = rawId.trim();
    if (!cleaned) return;
    setTrackInput(cleaned);
    setActiveTrackedId(cleaned);
    setTab('track');
  };

  const handleTrackLookup = (e: FormEvent) => {
    e.preventDefault();
    startTrackingId(trackInput);
  };

  // If the tracked order belongs to the signed-in customer, we can surface full details & live map (strictly Out for Delivery)
  const matchedOwnOrderForTracker = useMemo(
    () => (trackResult ? orders.find((o) => o.id === trackResult.orderId) ?? null : null),
    [trackResult, orders],
  );

  return (
    <section className="space-y-6 pb-8">
      {/* Header & Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            My Orders &amp; Live Order Tracking
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live step-by-step status updates for Sainik Canteen Barharia deliveries. GPS map unlocks automatically while Out for Delivery.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notifPermission === 'default' &&
            onRequestBrowserPermission &&
            (activeOrdersCount > 0 || (trackResult && trackResult.status !== 'Delivered' && trackResult.status !== 'Cancelled')) && (
              <button
                type="button"
                onClick={() => void onRequestBrowserPermission()}
                className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 transition-colors"
              >
                <BellRing className="w-3.5 h-3.5 text-emerald-700" />
                <span>Enable Browser Alerts</span>
              </button>
            )}

          {(
            [
              { id: 'orders', label: `My Orders (${orders.length})`, icon: Package },
              { id: 'track', label: 'Track Order ID', icon: Search },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                  active
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: My Orders */}
      {tab === 'orders' && (
        <div className="space-y-4">
          {actionError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {actionError}
            </div>
          )}

          {/* Live Post-Delivery Rating Prompt (appears immediately when an order changes to 'Delivered') */}
          {newlyDeliveredOrders.length > 0 && (
            <div className="space-y-2.5">
              {newlyDeliveredOrders.map((deliveredOrder) => (
                <PostDeliveryRatingCard
                  key={`just_delivered_${deliveredOrder.id}`}
                  order={deliveredOrder}
                  detailedFeedback={feedbackByOrder[deliveredOrder.id]}
                  saving={savingRatingOrderId === deliveredOrder.id}
                  savedNotice={ratingSavedNoticeId === deliveredOrder.id}
                  isNewlyDelivered
                  onRate={handleSaveOrderRating}
                  onOpenDetailedFeedback={setFeedbackTargetOrder}
                  onDismissNewlyDelivered={() =>
                    setNewlyDeliveredOrderIds((prev) =>
                      prev.filter((id) => id !== deliveredOrder.id),
                    )
                  }
                />
              ))}
            </div>
          )}

          {firebaseUser && orders.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter order history by status">
                {(
                  [
                    { id: 'all', label: `All (${orders.length})` },
                    { id: 'processing', label: `Processing (${activeOrdersCount})` },
                    { id: 'delivered', label: `Delivered (${deliveredOrdersCount})` },
                    { id: 'cancelled', label: `Cancelled (${cancelledOrdersCount})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOrderFilter(f.id)}
                    aria-pressed={orderFilter === f.id}
                    className={`min-h-9 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                      orderFilter === f.id
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="customer-order-status-select" className="text-xs font-semibold text-slate-500">
                  Status:
                </label>
                <select
                  id="customer-order-status-select"
                  value={orderFilter}
                  onChange={(e) => setOrderFilter(e.target.value as OrderFilter)}
                  className="min-h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-700"
                >
                  <option value="all">All ({orders.length})</option>
                  <option value="processing">Processing ({activeOrdersCount})</option>
                  <option value="delivered">Delivered ({deliveredOrdersCount})</option>
                  <option value="cancelled">Cancelled ({cancelledOrdersCount})</option>
                </select>
              </div>
            </div>
          )}

          {!firebaseUser ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
              <Package className="w-10 h-10 text-emerald-700 mx-auto" strokeWidth={1.5} />
              <h2 className="text-base font-bold text-slate-900">
                Sign in to view your Sainik Canteen order history
              </h2>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Your past and active orders sync live across devices. Have an Order ID already? Use the <strong>Track Order ID</strong> tab above without signing in.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void signInWithGoogle()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-2"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Sign In with Google</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('track')}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Search className="w-4 h-4" />
                  <span>Track by Order ID</span>
                </button>
              </div>
            </div>
          ) : orders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center">
              <Package className="w-9 h-9 text-slate-400 mx-auto mb-2.5" strokeWidth={1.5} />
              <h2 className="text-base font-semibold text-slate-900">No orders placed yet</h2>
              <p className="text-xs text-slate-500 mt-1">
                Order groceries, personal care, home essentials, or electronics for fast Barharia doorstep delivery.
              </p>
              <button
                type="button"
                onClick={onBackToStore}
                className="mt-4 min-h-[44px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
              >
                Browse Storefront
              </button>
            </div>
          ) : visibleOrders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs text-slate-500">
              No orders in this filter right now.
            </div>
          ) : (
            visibleOrders.map((order) => {
              const isActiveOrder = order.status !== 'Delivered' && order.status !== 'Cancelled';
              const canCancel = CANCELLABLE_STATUSES.includes(order.status);
              const isOutForDelivery = order.status === 'Out for Delivery';
              const isCancelPromptOpen = confirmCancelOrderId === order.id;
              const isTimelineExpanded =
                expandedTimelineIds[order.id] !== undefined
                  ? expandedTimelineIds[order.id]
                  : isActiveOrder || focusedOrderId === order.id;
              const pii = privateDetailsByOrder[order.id];
              const destCoords =
                pii && typeof pii.lat === 'number' && typeof pii.lng === 'number'
                  ? { lat: pii.lat, lng: pii.lng }
                  : null;

              return (
                <article
                  key={order.id}
                  className={`bg-white rounded-2xl border p-4 sm:p-5 space-y-4 transition-colors ${
                    focusedOrderId === order.id
                      ? 'border-emerald-600 ring-2 ring-emerald-100'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {order.id}
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            order.status === 'Cancelled'
                              ? 'text-rose-700'
                              : order.status === 'Delivered'
                                ? 'text-emerald-700'
                                : isOutForDelivery
                                  ? 'text-emerald-800 inline-flex items-center gap-1'
                                  : 'text-amber-800'
                          }`}
                        >
                          {isOutForDelivery && <Radio className="w-3 h-3 animate-pulse" />}
                          <span>· {order.status}</span>
                        </span>
                        {order.status === 'Delivered' &&
                          (order.customerRating || feedbackByOrder[order.id]?.overallRating) && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
                              <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                              <span>
                                {order.customerRating ?? feedbackByOrder[order.id]?.overallRating}/5
                              </span>
                            </span>
                          )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>{formatFirestoreTime(order.createdAt)}</span>
                        <span>·</span>
                        <span>{order.locality}</span>
                        <span>·</span>
                        <span>{order.paymentMethod}</span>
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3">
                      <div className="text-left sm:text-right">
                        <p className="text-base font-bold text-slate-900 tabular-nums">
                          ₹{order.total}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {order.itemCount} {order.itemCount === 1 ? 'item' : 'items'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTimelineIds((prev) => ({
                            ...prev,
                            [order.id]: !isTimelineExpanded,
                          }))
                        }
                        className="min-h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                      >
                        <span>{isTimelineExpanded ? 'Compact' : 'Track Steps'}</span>
                        {isTimelineExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Rich Real-Time 6-Stage Order Tracking Timeline */}
                  <OrderTrackingTimeline
                    orderId={order.id}
                    status={order.status}
                    locality={order.locality}
                    riderName={order.assignedDeliveryBoyName}
                    cancelReason={order.cancelReason}
                    createdAt={order.createdAt}
                    updatedAt={order.updatedAt}
                    compact={!isTimelineExpanded}
                  />

                  {/* STRICTLY OUT FOR DELIVERY ONLY: Live Delivery Tracking Map */}
                  {isOutForDelivery && (
                    <LiveDeliveryTrackingMap
                      order={order}
                      activeLocation={liveLocationsByOrder[order.id] ?? null}
                      destinationCoords={destCoords}
                      destinationLabel={
                        pii ? `${pii.locality} (${pii.landmark})` : order.locality
                      }
                    />
                  )}

                  {/* Items, Bill Breakdown & Delivery Assignment */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                      <p className="font-semibold text-slate-700 flex items-center gap-1.5">
                        <Receipt className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Items &amp; Bill Summary</span>
                      </p>
                      <ul className="space-y-0.5 text-slate-600">
                        {order.items.map((item, idx) => (
                          <li
                            key={`${item.productId}_${idx}`}
                            className="flex justify-between gap-2"
                          >
                            <span className="truncate">
                              {item.name} ({item.unit}) × {item.quantity}
                            </span>
                            <span className="font-medium tabular-nums shrink-0">
                              ₹{item.price * item.quantity}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <div className="pt-1.5 border-t border-slate-200/70 space-y-0.5 text-[11px] text-slate-600 tabular-nums">
                        <div className="flex justify-between">
                          <span>Subtotal</span>
                          <span>₹{order.subtotal}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Delivery Fee</span>
                          <span>{order.deliveryFee === 0 ? 'FREE' : `₹${order.deliveryFee}`}</span>
                        </div>
                        {order.discountAmount > 0 && (
                          <div className="flex justify-between text-emerald-700 font-semibold">
                            <span>Offer Discount</span>
                            <span>-₹{order.discountAmount}</span>
                          </div>
                        )}
                        <div className="flex justify-between font-bold text-slate-900 pt-1">
                          <span>Total Payable</span>
                          <span>₹{order.total}</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Delivery Assignment</span>
                        </p>
                        {order.assignedDeliveryBoyName ? (
                          <p className="text-slate-700">
                            Assigned Partner:{' '}
                            <strong className="text-emerald-900">
                              {order.assignedDeliveryBoyName}
                            </strong>
                          </p>
                        ) : order.status === 'Cancelled' ? (
                          <p className="text-slate-500">Order cancelled.</p>
                        ) : (
                          <p className="text-amber-800">
                            Broadcasted to active Barharia delivery partners — awaiting first acceptance.
                          </p>
                        )}
                        {!isOutForDelivery &&
                          order.status !== 'Delivered' &&
                          order.status !== 'Cancelled' && (
                            <p className="text-[11px] text-slate-500 mt-1">
                              Live map tracking unlocks automatically once your order is Out for Delivery.
                            </p>
                          )}
                        {order.orderInstructions && (
                          <div className="mt-2 p-2.5 rounded-lg bg-amber-50/80 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-1.5">
                            <MessageSquareText className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <span className="font-bold text-amber-900">Order Instructions: </span>
                              <span className="break-words">{order.orderInstructions}</span>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => startTrackingId(order.id)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-emerald-200 bg-white hover:bg-emerald-50 text-xs font-semibold text-emerald-900 inline-flex items-center gap-1.5"
                        >
                          <Radio className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Live Tracker</span>
                        </button>

                        {onBuyAgain && (
                          <button
                            type="button"
                            onClick={() => onBuyAgain(order)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Buy Again</span>
                          </button>
                        )}

                        {order.status === 'Delivered' && !feedbackByOrder[order.id] && (
                          <button
                            type="button"
                            onClick={() => setFeedbackTargetOrder(order)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-950 inline-flex items-center gap-1.5"
                          >
                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                            <span>Rate Order</span>
                          </button>
                        )}

                        {canCancel && !isCancelPromptOpen && (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelOrderId(order.id)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-800 inline-flex items-center gap-1.5"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Cancel</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Post-Delivery 5-Star Rating (Stored in Firestore `orders` collection) & Detailed Feedback */}
                  {order.status === 'Delivered' && (
                    <PostDeliveryRatingCard
                      order={order}
                      detailedFeedback={feedbackByOrder[order.id]}
                      saving={savingRatingOrderId === order.id}
                      savedNotice={ratingSavedNoticeId === order.id}
                      onRate={handleSaveOrderRating}
                      onOpenDetailedFeedback={setFeedbackTargetOrder}
                    />
                  )}

                  {isCancelPromptOpen && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 space-y-2.5 text-xs">
                      <p className="font-bold text-rose-950">Select reason to cancel order {order.id}:</p>
                      <select
                        value={selectedCancelReason}
                        onChange={(e) => setSelectedCancelReason(e.target.value)}
                        className="w-full min-h-10 rounded-lg border border-rose-200 bg-white px-3 text-xs text-slate-800"
                      >
                        {CANCEL_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={cancellingId === order.id}
                          onClick={() => void handleConfirmCancelOrder(order)}
                          className="min-h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-3.5 font-bold inline-flex items-center gap-1.5"
                        >
                          {cancellingId === order.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Confirm Cancellation
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelOrderId(null)}
                          className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700"
                        >
                          Keep Order
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Tab 2: Real-Time Order Tracker by Order ID */}
      {tab === 'track' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Live Barharia Order Tracker
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Enter your Sainik Canteen Order ID (e.g., BRH-...) to watch real-time status milestones live. Privacy-safe: customer phone numbers and full addresses are never exposed.
            </p>
          </div>

          <form
            onSubmit={handleTrackLookup}
            className="flex flex-col sm:flex-row gap-2.5 max-w-xl"
          >
            <input
              type="text"
              value={trackInput}
              onChange={(e) => setTrackInput(e.target.value)}
              placeholder="Enter Order ID (e.g. BRH-...)"
              className="flex-1 min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-300 focus:outline-none focus:border-emerald-700"
            />
            <button
              type="submit"
              disabled={trackLoading || !trackInput.trim()}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              {trackLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              <span>Track Live</span>
            </button>
          </form>

          {/* Quick-Select Chips: Customer's Own Active Orders & Recently Tracked IDs */}
          {(orders.length > 0 || recentTrackedIds.length > 0) && (
            <div className="space-y-2">
              {orders.slice(0, 4).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 mr-1">
                    Your recent orders:
                  </span>
                  {orders.slice(0, 4).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => startTrackingId(o.id)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold transition-colors ${
                        activeTrackedId === o.id
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-emerald-500'
                      }`}
                    >
                      {o.id} · {o.status}
                    </button>
                  ))}
                </div>
              )}

              {recentTrackedIds.filter((id) => !orders.some((o) => o.id === id)).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 mr-1">
                    Recently tracked:
                  </span>
                  {recentTrackedIds
                    .filter((id) => !orders.some((o) => o.id === id))
                    .map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => startTrackingId(id)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold transition-colors ${
                          activeTrackedId === id
                            ? 'bg-emerald-700 border-emerald-700 text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-emerald-500'
                        }`}
                      >
                        {id}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          {trackNotFound && activeTrackedId && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              No order found with ID <strong className="font-mono">{activeTrackedId}</strong>. Double-check the exact ID from your Sainik Canteen Barharia order confirmation.
            </div>
          )}

          {trackResult && (
            <div className="rounded-2xl border border-emerald-200 bg-white p-4 sm:p-5 space-y-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-extrabold text-slate-900">
                      {trackResult.orderId}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                      <Radio className="w-3 h-3 animate-pulse" />
                      <span>Live Sync</span>
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Locality: <strong className="text-slate-700">{trackResult.locality}</strong> ·{' '}
                    {trackResult.itemCount} {trackResult.itemCount === 1 ? 'item' : 'items'} · ₹
                    {trackResult.total}
                  </p>
                </div>

                <div className="text-left sm:text-right text-xs">
                  <p className="text-slate-500">Delivery Partner</p>
                  <p className="font-bold text-slate-900">
                    {trackResult.assignedRiderFirstName || 'Awaiting rider acceptance'}
                  </p>
                </div>
              </div>

              <OrderTrackingTimeline
                orderId={trackResult.orderId}
                status={trackResult.status}
                locality={trackResult.locality}
                riderName={trackResult.assignedRiderFirstName}
                createdAt={trackResult.createdAt}
                updatedAt={trackResult.updatedAt}
              />

              {/* Live GPS Map inside Tracker ONLY if signed-in customer owns this order AND it is Out for Delivery */}
              {matchedOwnOrderForTracker && matchedOwnOrderForTracker.status === 'Out for Delivery' && (
                <LiveDeliveryTrackingMap
                  order={matchedOwnOrderForTracker}
                  activeLocation={liveLocationsByOrder[matchedOwnOrderForTracker.id] ?? null}
                  destinationCoords={
                    privateDetailsByOrder[matchedOwnOrderForTracker.id] &&
                    typeof privateDetailsByOrder[matchedOwnOrderForTracker.id].lat === 'number' &&
                    typeof privateDetailsByOrder[matchedOwnOrderForTracker.id].lng === 'number'
                      ? {
                          lat: privateDetailsByOrder[matchedOwnOrderForTracker.id].lat!,
                          lng: privateDetailsByOrder[matchedOwnOrderForTracker.id].lng!,
                        }
                      : null
                  }
                  destinationLabel={
                    privateDetailsByOrder[matchedOwnOrderForTracker.id]
                      ? `${privateDetailsByOrder[matchedOwnOrderForTracker.id].locality} (${privateDetailsByOrder[matchedOwnOrderForTracker.id].landmark})`
                      : matchedOwnOrderForTracker.locality
                  }
                />
              )}

              {matchedOwnOrderForTracker &&
                matchedOwnOrderForTracker.status === 'Delivered' && (
                  <PostDeliveryRatingCard
                    order={matchedOwnOrderForTracker}
                    detailedFeedback={feedbackByOrder[matchedOwnOrderForTracker.id]}
                    saving={savingRatingOrderId === matchedOwnOrderForTracker.id}
                    savedNotice={ratingSavedNoticeId === matchedOwnOrderForTracker.id}
                    onRate={handleSaveOrderRating}
                    onOpenDetailedFeedback={setFeedbackTargetOrder}
                  />
                )}

              {!matchedOwnOrderForTracker && trackResult.status === 'Out for Delivery' && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  This order is currently <strong>Out for Delivery</strong>. Sign in with the customer account that placed this order to view the private live GPS delivery map.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Delivered Order Feedback Modal */}
      <OrderFeedbackModal
        order={feedbackTargetOrder}
        customerId={firebaseUser?.uid ?? null}
        existingFeedback={
          feedbackTargetOrder ? feedbackByOrder[feedbackTargetOrder.id] ?? null : null
        }
        onClose={() => setFeedbackTargetOrder(null)}
      />
    </section>
  );
}
