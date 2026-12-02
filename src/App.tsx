import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BellRing,
  Box,
  Camera,
  ClipboardList,
  Clock,
  Grid2x2,
  Heart,
  Home,
  LogIn,
  Minus,
  Package,
  Plus,
  Radio,
  RotateCcw,
  Search,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  Store,
  Tag,
  Truck,
  User as UserIcon,
  X,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { Canteen3DShowcase, type ShowcaseModelId } from './components/Canteen3DShowcase';
import { CanteenAIAssistant, type AssistantTab } from './components/CanteenAIAssistant';
import { CartDrawer } from './components/CartDrawer';
import { CategoriesView } from './components/CategoriesView';
import { CheckoutModal } from './components/CheckoutModal';
import { CustomerAccountPanel } from './components/CustomerAccountPanel';
import { CustomerLocationSelector } from './components/CustomerLocationSelector';
import { CustomerOrdersPanel } from './components/CustomerOrdersPanel';
import { DeliveryDashboard } from './components/DeliveryDashboard';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { OrderConfirmationModal } from './components/OrderConfirmationModal';
import { OrderStatusAlertBanner } from './components/OrderStatusAlertBanner';
import { ProductDetailModal } from './components/ProductDetailModal';
import { ProductImage } from './components/ProductImage';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { VoiceMicButton } from './components/VoiceMicButton';
import { useAuth } from './context/AuthContext';
import {
  buildOrderStatusAlertEvent,
  detectOrderStatusTransition,
  dispatchBrowserOrderAlert,
  getBrowserNotificationPermission,
  hasDispatchedOrderAlert,
  isAlertSoundEnabled,
  requestBrowserNotificationPermission,
  setAlertSoundEnabled,
  type BrowserNotificationPermission,
  type OrderStatusAlertEvent,
} from './utils/orderStatusNotifications';
import {
  evaluateDeliveryEligibility,
  savedAddressToSelection,
  type ActiveDeliveryLocationSelection,
} from './utils/deliveryRadius';
import { computeBuyAgainItems } from './utils/reorderCadence';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_COUPONS,
  DEFAULT_STORE_SETTINGS,
  HERO_BANNER_IMAGE,
  STARTER_PRODUCTS,
} from './data/sampleCatalog';
import {
  escalateUnassignedOrder,
  getTimestampMillis,
  placeOrderAtomically,
  saveUserPrivateContact,
  subscribeCategories,
  subscribeCoupons,
  subscribeCustomerOrders,
  subscribeProducts,
  subscribeStoreSettings,
  subscribeUserNotifications,
} from './services/canteenDataService';
import type {
  CartItem,
  CategoryItem,
  CouponItem,
  CustomerAddress,
  NotificationItem,
  OrderStatus,
  OrderSummary,
  PaymentMethod,
  Product,
  SavedAddress,
  StoreSettings,
} from './types/canteen';

type CustomerTab = 'home' | 'categories' | 'orders' | 'account';
type HomeFilterMode = 'all' | 'featured' | 'popular' | 'offers';

const RECENTLY_VIEWED_KEY = 'sainik_canteen_recently_viewed';
const LOCAL_WISHLIST_KEY = 'sainik_canteen_wishlist';

export default function App() {
  const {
    firebaseUser,
    privateInfo,
    isOwner,
    isAdmin,
    isApprovedDeliveryBoy,
    isSuspended,
    effectiveRole,
    authReady,
    authBusy,
    authError,
    connectionWarning,
    signInWithGoogle,
    signOutUser,
    clearAuthError,
  } = useAuth();

  // Internal staff preview toggle (ONLY accessible from inside AdminDashboard, never shown to customers)
  const [staffPreviewStore, setStaffPreviewStore] = useState(false);

  // Check shareable tracking link query parameter (?track=BRH-...)
  const initialTrackFromUrl =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('track')?.trim() || null
      : null;

  // Customer 5-Tab Navigation (Home, Categories, Cart drawer, Orders, Account)
  const [customerTab, setCustomerTab] = useState<CustomerTab>(
    initialTrackFromUrl ? 'orders' : 'home',
  );
  const [trackedOrderId, setTrackedOrderId] = useState<string | null>(initialTrackFromUrl);
  const [focusedOrderId, setFocusedOrderId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [homeFilter, setHomeFilter] = useState<HomeFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [locationPickerSignal, setLocationPickerSignal] = useState(0);
  const [selectedDeliveryLocation, setSelectedDeliveryLocation] =
    useState<ActiveDeliveryLocationSelection | null>(() => {
      try {
        const raw = window.localStorage.getItem('sainik_canteen_delivery_location_v2');
        if (!raw) return null;
        const parsed = JSON.parse(raw) as ActiveDeliveryLocationSelection;
        if (parsed && typeof parsed.address === 'string' && parsed.address.length > 0) {
          return parsed;
        }
        return null;
      } catch {
        return null;
      }
    });

  // Live Firestore storefront state
  const [firestoreProducts, setFirestoreProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>(DEFAULT_CATEGORIES);
  const [coupons, setCoupons] = useState<CouponItem[]>(DEFAULT_COUPONS);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [customerOrders, setCustomerOrders] = useState<OrderSummary[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const activeCustomerOrders = useMemo(
    () =>
      customerOrders.filter(
        (order) => order.status !== 'Delivered' && order.status !== 'Cancelled',
      ),
    [customerOrders],
  );
  const latestActiveOrder = activeCustomerOrders[0] ?? null;

  // Recently Viewed & Wishlist
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(RECENTLY_VIEWED_KEY);
      return raw ? (JSON.parse(raw) as string[]).slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  const [localWishlistIds, setLocalWishlistIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_WISHLIST_KEY);
      return raw ? (JSON.parse(raw) as string[]).slice(0, 50) : [];
    } catch {
      return [];
    }
  });

  const wishlistIds = useMemo(
    () => (firebaseUser && privateInfo?.wishlistIds ? privateInfo.wishlistIds : localWishlistIds),
    [firebaseUser, privateInfo, localWishlistIds],
  );

  // Cart & Promo state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    summary: OrderSummary;
    address: CustomerAddress;
  } | null>(null);

  // Modals & Overlays
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [assistantTab, setAssistantTab] = useState<AssistantTab>('chat');
  const [showcaseState, setShowcaseState] = useState<{
    open: boolean;
    model: ShowcaseModelId;
  }>({ open: false, model: 'scooter' });

  const openAssistant = (tab: AssistantTab = 'chat') => {
    setAssistantTab(tab);
    setIsAssistantOpen(true);
  };

  // UI feedback & automated browser alert states
  const [heroImageError, setHeroImageError] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<BrowserNotificationPermission>(
    () => getBrowserNotificationPermission(),
  );
  const [alertSoundEnabled, setAlertSoundEnabledState] = useState<boolean>(() =>
    isAlertSoundEnabled(),
  );
  const [activeStatusAlerts, setActiveStatusAlerts] = useState<OrderStatusAlertEvent[]>(
    [],
  );

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const escalatedOrderIdsRef = useRef<Set<string>>(new Set());
  const prevOrderStatusMapRef = useRef<Map<string, OrderStatus>>(new Map());
  const ordersHydratedRef = useRef<boolean>(false);

  const dismissStatusAlert = useCallback((alertId: string) => {
    setActiveStatusAlerts((prev) => prev.filter((a) => a.id !== alertId));
  }, []);

  const triggerOrderStatusAlert = useCallback((event: OrderStatusAlertEvent) => {
    setActiveStatusAlerts((prev) => {
      if (prev.some((a) => a.id === event.id)) return prev;
      return [event, ...prev].slice(0, 3);
    });

    void dispatchBrowserOrderAlert(event, (orderId) => {
      setFocusedOrderId(orderId);
      setTrackedOrderId(null);
      setCustomerTab('orders');
    });

    window.setTimeout(() => {
      setActiveStatusAlerts((prev) => prev.filter((a) => a.id !== event.id));
    }, 12000);
  }, []);

  const handleRequestBrowserPermission = useCallback(async () => {
    const nextPerm = await requestBrowserNotificationPermission();
    setNotifPermission(nextPerm);
    if (nextPerm === 'granted') {
      setToastMsg('Browser order alerts enabled!');
      window.setTimeout(() => {
        setToastMsg((curr) => (curr === 'Browser order alerts enabled!' ? null : curr));
      }, 2600);
    }
    return nextPerm;
  }, []);

  const handleToggleAlertSound = useCallback(() => {
    setAlertSoundEnabledState((prev) => {
      const next = !prev;
      setAlertSoundEnabled(next);
      return next;
    });
  }, []);

  const handleTriggerTestAlert = useCallback(() => {
    const sampleOrder = activeCustomerOrders[0] ?? customerOrders[0];
    const isCurrentlyBroadcasted = sampleOrder?.status === 'Broadcasted';
    const event = buildOrderStatusAlertEvent({
      orderId: sampleOrder?.id || 'BRH-SAMPLE-101',
      kind: isCurrentlyBroadcasted ? 'accepted' : 'out_for_delivery',
      previousStatus: isCurrentlyBroadcasted ? 'Broadcasted' : 'Picked Up',
      nextStatus: isCurrentlyBroadcasted ? 'Assigned' : 'Out for Delivery',
      riderName: sampleOrder?.assignedDeliveryBoyName || 'Ravi Kumar',
      locality: sampleOrder?.locality || selectedDeliveryLocation?.locality || 'Barharia',
      total: sampleOrder?.total,
      isTest: true,
    });
    triggerOrderStatusAlert(event);
  }, [activeCustomerOrders, customerOrders, selectedDeliveryLocation?.locality, triggerOrderStatusAlert]);

  // Reset staff preview flag when user signs out or changes role
  useEffect(() => {
    if (!isAdmin && !isOwner) {
      setStaffPreviewStore(false);
    }
  }, [isAdmin, isOwner]);

  // Android Hardware Back-Button Handling via History API
  const hasOverlayOpen = Boolean(
    selectedProduct ||
      isCheckoutOpen ||
      isCartOpen ||
      isAssistantOpen ||
      isNotifOpen ||
      showcaseState.open,
  );

  useEffect(() => {
    if (hasOverlayOpen) {
      window.history.pushState({ overlay: true }, '');
    }
  }, [hasOverlayOpen]);

  useEffect(() => {
    const onPopState = () => {
      if (isCheckoutOpen) {
        setIsCheckoutOpen(false);
      } else if (selectedProduct) {
        setSelectedProduct(null);
      } else if (isCartOpen) {
        setIsCartOpen(false);
      } else if (isAssistantOpen) {
        setIsAssistantOpen(false);
      } else if (isNotifOpen) {
        setIsNotifOpen(false);
      } else if (showcaseState.open) {
        setShowcaseState((prev) => ({ ...prev, open: false }));
      } else if (customerTab !== 'home') {
        setCustomerTab('home');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [
    isCheckoutOpen,
    selectedProduct,
    isCartOpen,
    isAssistantOpen,
    isNotifOpen,
    showcaseState.open,
    customerTab,
  ]);

  // Case A Google Maps Demo Key Quota Banner listener
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Subscribe to public products, categories, coupons & store settings
  useEffect(() => {
    const unsubProducts = subscribeProducts(setFirestoreProducts);
    const unsubCategories = subscribeCategories((list) => setCategories(list));
    const unsubCoupons = subscribeCoupons((list) => setCoupons(list));
    const unsubSettings = subscribeStoreSettings((s) => {
      setSettings(s);
    });
    return () => {
      unsubProducts();
      unsubCategories();
      unsubCoupons();
      unsubSettings();
    };
  }, []);

  // Auto-select customer's first saved address if no delivery location is active yet
  useEffect(() => {
    const savedList = privateInfo?.savedAddresses ?? [];
    if (savedList.length === 0) return;

    if (!selectedDeliveryLocation) {
      setSelectedDeliveryLocation(savedAddressToSelection(savedList[0]));
      return;
    }

    // Keep selected saved address synchronized if edited or deleted
    if (
      selectedDeliveryLocation.mode === 'saved' &&
      selectedDeliveryLocation.savedAddressId
    ) {
      const updated = savedList.find(
        (a) => a.id === selectedDeliveryLocation.savedAddressId,
      );
      if (updated) {
        const synced = savedAddressToSelection(updated);
        if (
          synced.address !== selectedDeliveryLocation.address ||
          synced.lat !== selectedDeliveryLocation.lat ||
          synced.lng !== selectedDeliveryLocation.lng ||
          synced.label !== selectedDeliveryLocation.label
        ) {
          setSelectedDeliveryLocation(synced);
        }
      } else {
        setSelectedDeliveryLocation(savedAddressToSelection(savedList[0]));
      }
    }
  }, [privateInfo?.savedAddresses, selectedDeliveryLocation]);

  const handleSelectDeliveryLocation = useCallback(
    (selection: ActiveDeliveryLocationSelection) => {
      setSelectedDeliveryLocation(selection);
      try {
        window.localStorage.setItem(
          'sainik_canteen_delivery_location_v2',
          JSON.stringify(selection),
        );
      } catch {
        // Ignore storage errors
      }
    },
    [],
  );

  // Live delivery eligibility (automatically recalculates when Admin changes delivery radius)
  const deliveryEligibility = useMemo(
    () =>
      evaluateDeliveryEligibility(
        selectedDeliveryLocation &&
          typeof selectedDeliveryLocation.lat === 'number' &&
          typeof selectedDeliveryLocation.lng === 'number'
          ? { lat: selectedDeliveryLocation.lat, lng: selectedDeliveryLocation.lng }
          : null,
        settings,
      ),
    [selectedDeliveryLocation, settings],
  );

  // Subscribe to signed-in customer's orders & notifications
  useEffect(() => {
    if (!firebaseUser) {
      setCustomerOrders([]);
      setNotifications([]);
      seenNotifIdsRef.current.clear();
      prevOrderStatusMapRef.current.clear();
      ordersHydratedRef.current = false;
      return;
    }

    ordersHydratedRef.current = false;
    prevOrderStatusMapRef.current.clear();

    const unsubOrders = subscribeCustomerOrders(firebaseUser.uid, (ordersList) => {
      if (!ordersHydratedRef.current) {
        // Initial load: seed status baseline without triggering historical alerts
        ordersList.forEach((order) => {
          prevOrderStatusMapRef.current.set(order.id, order.status);
        });
        ordersHydratedRef.current = true;
      } else {
        for (const order of ordersList) {
          const prevStatus = prevOrderStatusMapRef.current.get(order.id);
          const transitionKind = detectOrderStatusTransition(prevStatus, order.status);
          if (transitionKind) {
            const alertEvent = buildOrderStatusAlertEvent({
              orderId: order.id,
              kind: transitionKind,
              previousStatus: prevStatus || 'Broadcasted',
              nextStatus: order.status,
              riderName: order.assignedDeliveryBoyName,
              locality: order.locality,
              total: order.total,
            });
            triggerOrderStatusAlert(alertEvent);
          }
          prevOrderStatusMapRef.current.set(order.id, order.status);
        }
      }
      setCustomerOrders(ordersList);
    });

    const unsubNotifs = subscribeUserNotifications(
      firebaseUser.uid,
      { isApprovedRider: isApprovedDeliveryBoy, isAdmin },
      (list) => {
        if (
          seenNotifIdsRef.current.size > 0 &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          for (const item of list) {
            if (
              !seenNotifIdsRef.current.has(item.id) &&
              !item.readBy?.includes(firebaseUser.uid)
            ) {
              // Avoid duplicate browser popup when already dispatched by the order status transition engine
              const lowerTitle = item.title.toLowerCase();
              const isAcceptedNotif =
                item.type === 'order_status' &&
                (lowerTitle.includes('accepted') || lowerTitle.includes('assigned'));
              const isOutForDeliveryNotif =
                item.type === 'order_status' && lowerTitle.includes('out for delivery');

              if (
                (isAcceptedNotif && hasDispatchedOrderAlert(item.orderId, 'accepted')) ||
                (isOutForDeliveryNotif &&
                  hasDispatchedOrderAlert(item.orderId, 'out_for_delivery'))
              ) {
                continue;
              }

              try {
                new Notification(item.title, {
                  body: item.body,
                  icon: '/pwa-192x192.png',
                  tag: item.id,
                });
              } catch {
                // Ignore browser restrictions
              }
            }
          }
        }
        list.forEach((n) => seenNotifIdsRef.current.add(n.id));
        setNotifications(list);
      },
    );

    return () => {
      unsubOrders();
      unsubNotifs();
    };
  }, [firebaseUser, isApprovedDeliveryBoy, isAdmin, triggerOrderStatusAlert]);

  // Automatic unassigned-order timeout escalation watcher
  useEffect(() => {
    if (!firebaseUser || customerOrders.length === 0) return;
    const timeoutMs = Math.max(15, settings.acceptTimeoutSeconds || 120) * 1000;

    const checkEscalations = () => {
      const now = Date.now();
      for (const order of customerOrders) {
        if (
          order.status === 'Broadcasted' &&
          !order.timeoutEscalated &&
          !escalatedOrderIdsRef.current.has(order.id)
        ) {
          const ageMs = now - getTimestampMillis(order.createdAt);
          if (ageMs >= timeoutMs) {
            escalatedOrderIdsRef.current.add(order.id);
            void escalateUnassignedOrder(order);
          }
        }
      }
    };

    checkEscalations();
    const timer = window.setInterval(checkEscalations, 15000);
    return () => window.clearInterval(timer);
  }, [firebaseUser, customerOrders, settings.acceptTimeoutSeconds]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 2600);
  };

  const products =
    firestoreProducts.length > 0 ? firestoreProducts : STARTER_PRODUCTS;

  const unreadNotifCount = useMemo(() => {
    if (!firebaseUser) return 0;
    return notifications.filter((n) => !n.readBy?.includes(firebaseUser.uid)).length;
  }, [notifications, firebaseUser]);

  const cartSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
    [cart],
  );

  const cartMrpTotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.mrp * item.quantity, 0),
    [cart],
  );

  const cartSavings = Math.max(0, cartMrpTotal - cartSubtotal);

  const promoDiscount = useMemo(() => {
    if (!appliedPromoCode) return 0;
    const matchedCoupon = coupons.find(
      (c) => c.isActive && c.code.toUpperCase() === appliedPromoCode,
    );
    if (matchedCoupon) {
      if (cartSubtotal < matchedCoupon.minOrderAmount) return 0;
      return Math.round((cartSubtotal * matchedCoupon.discountPercent) / 100);
    }
    if (
      settings.activeOfferCode &&
      appliedPromoCode === settings.activeOfferCode.toUpperCase() &&
      (settings.activeOfferPercent ?? 0) > 0
    ) {
      return Math.round((cartSubtotal * (settings.activeOfferPercent ?? 0)) / 100);
    }
    return 0;
  }, [appliedPromoCode, coupons, settings.activeOfferCode, settings.activeOfferPercent, cartSubtotal]);

  const deliveryFee =
    cartSubtotal === 0 || cartSubtotal >= settings.freeDeliveryThreshold
      ? 0
      : settings.deliveryFee;

  const finalTotal = Math.max(0, cartSubtotal - promoDiscount + deliveryFee);

  const totalCartCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );

  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 1) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.hindiName.toLowerCase().includes(q) ||
          (p.brand || '').toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [products, searchQuery]);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return products.filter((product) => {
      const matchesCategory =
        selectedCategory === 'all' || product.category === selectedCategory;
      const matchesMode =
        homeFilter === 'all'
          ? true
          : homeFilter === 'featured'
            ? Boolean(product.featured)
            : homeFilter === 'popular'
              ? Boolean(product.popular)
              : product.mrp > product.price;
      const matchesSearch =
        query === '' ||
        product.name.toLowerCase().includes(query) ||
        product.hindiName.toLowerCase().includes(query) ||
        (product.brand || '').toLowerCase().includes(query) ||
        product.category.replace('_', ' ').toLowerCase().includes(query);
      return matchesCategory && matchesMode && matchesSearch;
    });
  }, [products, selectedCategory, homeFilter, searchQuery]);

  const recentlyViewedProducts = useMemo(
    () =>
      recentlyViewedIds
        .map((id) => products.find((p) => p.id === id))
        .filter((p): p is Product => Boolean(p)),
    [recentlyViewedIds, products],
  );

  const buyAgainItems = useMemo(
    () => computeBuyAgainItems(customerOrders, products),
    [customerOrders, products],
  );

  const dueToReorderCount = useMemo(
    () => buyAgainItems.filter((item) => item.isTimeToReorder).length,
    [buyAgainItems],
  );

  const recommendedProducts = useMemo(
    () => products.filter((p) => p.inStock && (p.popular || p.featured)).slice(0, 4),
    [products],
  );

  const openProductDetails = (product: Product) => {
    setSelectedProduct(product);
    setRecentlyViewedIds((prev) => {
      const next = [product.id, ...prev.filter((id) => id !== product.id)].slice(0, 8);
      try {
        window.localStorage.setItem(RECENTLY_VIEWED_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleWishlist = async (productId: string) => {
    const exists = wishlistIds.includes(productId);
    const next = exists
      ? wishlistIds.filter((id) => id !== productId)
      : [productId, ...wishlistIds].slice(0, 50);

    setLocalWishlistIds(next);
    try {
      window.localStorage.setItem(LOCAL_WISHLIST_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }

    if (firebaseUser) {
      try {
        await saveUserPrivateContact(firebaseUser.uid, {
          phone: privateInfo?.phone || '',
          savedAddresses: privateInfo?.savedAddresses || [],
          wishlistIds: next,
          fcmToken: privateInfo?.fcmToken,
        });
      } catch {
        // fallback already stored locally
      }
    }
    showToast(exists ? 'Removed from Wishlist' : 'Saved to Wishlist');
  };

  const addToCart = (product: Product, quantity = 1) => {
    if (!product.inStock) return;
    const safeQty = Math.max(1, Math.min(50, Math.round(quantity)));
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: Math.min(50, item.quantity + safeQty) }
            : item,
        );
      }
      return [...prev, { product, quantity: safeQty }];
    });
  };

  const addBundleToCart = (items: Array<{ product: Product; quantity: number }>) => {
    const valid = items.filter((entry) => entry.product.inStock && entry.quantity > 0);
    if (valid.length === 0) return;
    setCart((prev) => {
      const next = [...prev];
      for (const entry of valid) {
        const safeQty = Math.max(1, Math.min(50, Math.round(entry.quantity)));
        const idx = next.findIndex((c) => c.product.id === entry.product.id);
        if (idx >= 0) {
          next[idx] = {
            ...next[idx],
            quantity: Math.min(50, next[idx].quantity + safeQty),
          };
        } else {
          next.push({ product: entry.product, quantity: safeQty });
        }
      }
      return next;
    });
    showToast(`Added ${valid.length} item(s) to your basket`);
  };

  const handleBuyAgainOrder = (order: OrderSummary) => {
    let added = 0;
    for (const item of order.items) {
      const found = products.find((p) => p.id === item.productId && p.inStock);
      if (found) {
        addToCart(found);
        added += 1;
      }
    }
    if (added > 0) {
      setIsCartOpen(true);
      showToast(`Added ${added} item(s) to your basket`);
    } else {
      showToast('Items from that order are currently out of stock');
    }
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id !== productId) return item;
          const nextQty = item.quantity + delta;
          return nextQty > 0 ? { ...item, quantity: Math.min(50, nextQty) } : null;
        })
        .filter((item): item is CartItem => item !== null),
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const handleApplyPromoCode = (rawCode: string): { ok: boolean; message: string } => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) return { ok: false, message: 'Enter an offer code first.' };
    const matchedCoupon = coupons.find(
      (c) => c.isActive && c.code.toUpperCase() === clean,
    );
    if (matchedCoupon) {
      if (cartSubtotal < matchedCoupon.minOrderAmount) {
        return {
          ok: false,
          message: `Add ₹${matchedCoupon.minOrderAmount - cartSubtotal} more to use ${matchedCoupon.code}.`,
        };
      }
      setAppliedPromoCode(clean);
      return {
        ok: true,
        message: `${matchedCoupon.discountPercent}% discount (${matchedCoupon.code}) applied!`,
      };
    }
    if (
      settings.activeOfferCode &&
      clean === settings.activeOfferCode.toUpperCase() &&
      (settings.activeOfferPercent ?? 0) > 0
    ) {
      setAppliedPromoCode(clean);
      return {
        ok: true,
        message: `${settings.activeOfferPercent}% discount applied!`,
      };
    }
    return { ok: false, message: 'Offer code is invalid or expired.' };
  };

  const handleCheckoutSubmit = async (
    payload: CustomerAddress & {
      paymentMethod: PaymentMethod;
      saveAddressToProfile: boolean;
      orderInstructions?: string;
    },
  ) => {
    if (!firebaseUser || cart.length === 0) return;
    setSubmittingOrder(true);
    setCheckoutError(null);
    try {
      const created = await placeOrderAtomically({
        customerId: firebaseUser.uid,
        customerDetails: {
          customerName: payload.customerName,
          phone: payload.phone,
          houseNumber: payload.houseNumber,
          address: payload.address,
          locality: payload.locality,
          landmark: payload.landmark,
          lat: payload.lat,
          lng: payload.lng,
          distanceKm: payload.distanceKm,
        },
        items: cart,
        subtotal: cartSubtotal,
        deliveryFee,
        discountAmount: promoDiscount,
        total: finalTotal,
        paymentMethod: payload.paymentMethod,
        orderInstructions: payload.orderInstructions,
      });

      if (payload.saveAddressToProfile) {
        const existing = privateInfo?.savedAddresses ?? [];
        const duplicate = existing.some(
          (a) =>
            a.address.toLowerCase() === payload.address.toLowerCase() &&
            a.lat === payload.lat &&
            a.lng === payload.lng,
        );
        const newSavedEntry: SavedAddress = {
          id: `addr_${Date.now()}`,
          label: 'Home',
          contactName: payload.customerName,
          locality: payload.locality,
          address: payload.address,
          landmark: payload.landmark,
          phone: payload.phone,
          ...(payload.houseNumber?.trim() ? { houseNumber: payload.houseNumber.trim() } : {}),
          ...(typeof payload.lat === 'number' && typeof payload.lng === 'number'
            ? { lat: payload.lat, lng: payload.lng }
            : {}),
        };
        const nextSaved: SavedAddress[] = duplicate
          ? existing
          : [newSavedEntry, ...existing].slice(0, 5);
        await saveUserPrivateContact(firebaseUser.uid, {
          phone: payload.phone,
          savedAddresses: nextSaved,
          wishlistIds,
          fcmToken: privateInfo?.fcmToken,
        });
      }

      setConfirmedOrder({
        summary: created,
        address: {
          customerName: payload.customerName,
          phone: payload.phone,
          address: payload.address,
          locality: payload.locality,
          landmark: payload.landmark,
        },
      });
      setCart([]);
      setAppliedPromoCode(null);
      setIsCheckoutOpen(false);
      setIsCartOpen(false);
    } catch (err) {
      setCheckoutError(
        err instanceof Error
          ? err.message
          : 'Could not place order. Please check your connection and try again.',
      );
    } finally {
      setSubmittingOrder(false);
    }
  };

  const open3DForProduct = (product: Product) => {
    const lower = product.name.toLowerCase();
    const model: ShowcaseModelId = lower.includes('mixer')
      ? 'mixer'
      : lower.includes('kettle')
        ? 'kettle'
        : 'scooter';
    setShowcaseState({ open: true, model });
  };

  // =========================================================================
  // ROLE-BASED AUTOMATIC SHELL ROUTING (VERIFIED BACKEND ROLE)
  // =========================================================================

  if (authReady && firebaseUser && isSuspended) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-200 bg-white p-6 text-center space-y-4 shadow-sm">
          <ShieldAlert className="h-10 w-10 text-rose-600 mx-auto" />
          <h1 className="text-lg font-extrabold text-slate-900">Account Suspended</h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            Your staff access for Sainik Canteen Barharia is currently suspended by the Store Owner. Contact the store administrator for assistance.
          </p>
          <button
            type="button"
            onClick={signOutUser}
            className="min-h-11 px-5 rounded-xl bg-slate-900 text-white text-xs font-bold"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // 1. OWNER / ADMIN AUTOMATIC DASHBOARD SHELL
  if (authReady && (effectiveRole === 'owner' || effectiveRole === 'admin') && !staffPreviewStore) {
    return (
      <AdminDashboard
        products={firestoreProducts}
        categories={categories}
        coupons={coupons}
        settings={settings}
        onPreviewStorefront={() => setStaffPreviewStore(true)}
      />
    );
  }

  // 2. DELIVERY PARTNER AUTOMATIC DASHBOARD SHELL
  if (authReady && effectiveRole === 'delivery_partner') {
    return <DeliveryDashboard settings={settings} />;
  }

  // 3. CUSTOMER SHOPPING APP SHELL (STRICTLY ZERO ADMIN OR DELIVERY LINKS)
  const activeCategories = categories.filter((c) => c.isActive !== false);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col pb-20 md:pb-0">
      {/* Private return strip ONLY visible if Owner/Admin explicitly clicked "Preview Customer App" from their own dashboard */}
      {staffPreviewStore && (isOwner || isAdmin) && (
        <div className="bg-slate-900 text-white px-4 py-2 text-xs flex items-center justify-between gap-3">
          <span className="font-medium">
            Previewing Customer Shopping App ({isOwner ? 'Owner' : 'Admin'} Preview)
          </span>
          <button
            type="button"
            onClick={() => setStaffPreviewStore(false)}
            className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1 font-bold text-white"
          >
            Return to Console
          </button>
        </div>
      )}

      {/* Case A: Google Maps Platform Demo Key Quota Banner */}
      {mapsQuotaExceeded && (
        <div
          className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm sticky top-0 z-50 shadow-sm flex items-center justify-between gap-3"
          role="alert"
        >
          <div className="flex items-center justify-center gap-2 flex-1 text-center">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMapsQuotaExceeded(false)}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-amber-800 hover:bg-amber-200/60 shrink-0"
            aria-label="Dismiss Google Maps quota warning"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Active Store Offer Banner */}
      {settings.activeOfferTitle && (settings.activeOfferPercent ?? 0) > 0 && (
        <div className="bg-emerald-800 text-emerald-50 px-4 py-1.5 text-xs text-center font-medium">
          <span className="inline-flex items-center justify-center gap-1.5 flex-wrap">
            <Tag className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            <span>{settings.activeOfferTitle}</span>
            {settings.activeOfferCode && (
              <span className="font-mono font-bold text-white">
                · Code {settings.activeOfferCode}
              </span>
            )}
          </span>
        </div>
      )}

      {/* Auth / Connection Warning Strip */}
      {(authError || connectionWarning) && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-2 text-xs text-rose-900 flex items-center justify-between gap-3">
          <span>{authError || connectionWarning}</span>
          {authError && (
            <button
              type="button"
              onClick={clearAuthError}
              className="text-rose-700 font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Top Bar: 3 Zones (Strictly Customer Navigation Only) */}
      <header className="bg-white border-b border-slate-200 md:sticky md:top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setCustomerTab('home')}
            className="flex items-center gap-2 text-left shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-700 rounded-md"
          >
            <span className="h-9 w-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center font-extrabold text-sm shadow-xs">
              SC
            </span>
            <span className="leading-tight">
              <span className="block text-base sm:text-lg font-extrabold tracking-tight text-emerald-800 whitespace-nowrap">
                Sainik Canteen
              </span>
              <span className="block text-[10px] font-semibold text-slate-500 whitespace-nowrap">
                Barharia · Siwan
              </span>
            </span>
          </button>

          {/* Zone 2: Desktop Customer Navigation (ZERO staff links) */}
          <nav
            aria-label="Customer navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            {(
              [
                { id: 'home', label: 'Home' },
                { id: 'categories', label: 'Categories' },
                { id: 'orders', label: 'Orders' },
                { id: 'account', label: 'Account' },
              ] as const
            ).map((navItem) => (
              <button
                key={navItem.id}
                type="button"
                onClick={() => setCustomerTab(navItem.id)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                  customerTab === navItem.id
                    ? 'border-emerald-700 text-slate-900 font-bold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                <span>{navItem.label}</span>
                {navItem.id === 'orders' && activeCustomerOrders.length > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-700 text-white text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {activeCustomerOrders.length}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* Zone 3: Assistant, Notifications, Account/Sign-In & Cart */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden lg:block">
              <PWAInstallButton />
            </div>

            <button
              type="button"
              onClick={() => openAssistant('chat')}
              className="min-h-[40px] min-w-[40px] sm:px-3 rounded-xl border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-600 text-slate-700 hover:text-emerald-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              aria-label="Open Canteen AI Assistant"
              title="AI Shopping Assistant"
            >
              <Sparkles className="w-4 h-4 text-emerald-700" />
              <span className="hidden xl:inline">AI Help</span>
            </button>

            <button
              type="button"
              onClick={() => setIsNotifOpen(true)}
              className="relative min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
              aria-label={`Notifications${unreadNotifCount > 0 ? `, ${unreadNotifCount} unread` : ''}`}
            >
              <Bell className="w-4 h-4" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </span>
              )}
            </button>

            {!firebaseUser && (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signInWithGoogle()}
                className="min-h-[40px] px-3 rounded-xl border border-emerald-700 bg-white hover:bg-emerald-50 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsCartOpen(true)}
              className="min-h-[44px] px-3.5 sm:px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 tabular-nums"
              aria-label={`Open shopping cart, ${totalCartCount} items, ₹${cartSubtotal}`}
            >
              <ShoppingCart className="w-4 h-4 shrink-0" />
              <span>Cart ({totalCartCount})</span>
              {cartSubtotal > 0 && <span className="hidden sm:inline">· ₹{cartSubtotal}</span>}
            </button>
          </div>
        </div>
      </header>

      {/* Dynamic GPS & Saved Address Delivery Location Strip */}
      <CustomerLocationSelector
        settings={settings}
        selectedLocation={selectedDeliveryLocation}
        eligibility={deliveryEligibility}
        wishlistIds={wishlistIds}
        onSelectLocation={handleSelectDeliveryLocation}
        forceOpenSignal={locationPickerSignal}
      />

      {/* Main Customer Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5 sm:py-7">
        {customerTab === 'home' && (
          <div className="space-y-8">
            {/* Sticky Search Bar with Live Product Suggestions + Voice Search */}
            <section className="relative">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Search products in Sainik Canteen"
                    value={searchQuery}
                    onFocus={() => setSearchFocused(true)}
                    onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search atta, arhar dal, mustard oil, soap, mixer, LED bulb..."
                    className="w-full min-h-[46px] pl-10 pr-10 py-2.5 rounded-2xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 shadow-2xs focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                      aria-label="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}

                  {/* Live Search Suggestions Dropdown */}
                  {searchFocused && searchSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                      {searchSuggestions.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={() => openProductDetails(p)}
                          className="w-full px-3.5 py-2.5 hover:bg-emerald-50 flex items-center justify-between gap-3 text-left border-b border-slate-100 last:border-b-0"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="h-9 w-9 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                              <ProductImage product={p} />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{p.name}</p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {p.hindiName} · {p.unit}
                              </p>
                            </div>
                          </div>
                          <span className="text-xs font-extrabold text-emerald-800 tabular-nums shrink-0">
                            ₹{p.price}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <VoiceMicButton
                  label="Voice search products"
                  onTranscribed={(text) => {
                    setVoiceError(null);
                    setSearchQuery(text);
                  }}
                  onError={(msg) => setVoiceError(msg)}
                />
                <button
                  type="button"
                  onClick={() => openAssistant('scan')}
                  className="min-h-[46px] px-3 sm:px-3.5 rounded-2xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                  aria-label="Scan grocery parchi list with AI"
                  title="Scan handwritten grocery parchi"
                >
                  <Camera className="w-4 h-4 text-emerald-700" />
                  <span className="hidden sm:inline">Scan Parchi</span>
                </button>
              </div>
              {voiceError && (
                <p className="text-xs text-rose-700 mt-1.5" role="alert">
                  {voiceError}
                </p>
              )}
            </section>

            {/* Active Order Live Status Banner (text-only status strip, zero maps on Home) */}
            {latestActiveOrder && (
              <section
                aria-label="Active order live status"
                className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs ${
                  latestActiveOrder.status === 'Out for Delivery'
                    ? 'bg-emerald-900 border-emerald-800 text-white'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div
                    className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                      latestActiveOrder.status === 'Out for Delivery'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-white border border-emerald-200 text-emerald-700'
                    }`}
                  >
                    {latestActiveOrder.status === 'Out for Delivery' ? (
                      <Radio className="w-5 h-5 animate-pulse" />
                    ) : (
                      <Truck className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span
                        className={`text-xs font-extrabold uppercase tracking-wider ${
                          latestActiveOrder.status === 'Out for Delivery'
                            ? 'text-emerald-200'
                            : 'text-emerald-700'
                        }`}
                      >
                        {latestActiveOrder.status === 'Out for Delivery'
                          ? 'Live Delivery Active'
                          : 'Active Order'}
                      </span>
                      <span className="font-mono text-xs font-bold opacity-90">
                        #{latestActiveOrder.id}
                      </span>
                      {activeCustomerOrders.length > 1 && (
                        <span
                          className={`text-[11px] font-semibold ${
                            latestActiveOrder.status === 'Out for Delivery'
                              ? 'text-emerald-200'
                              : 'text-emerald-800'
                          }`}
                        >
                          · +{activeCustomerOrders.length - 1} more
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold truncate mt-0.5">
                      {latestActiveOrder.status}
                      {latestActiveOrder.assignedDeliveryBoyName
                        ? ` · Partner: ${latestActiveOrder.assignedDeliveryBoyName.split(' ')[0]}`
                        : ''}
                      {' · '}₹{latestActiveOrder.total}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {notifPermission === 'default' && (
                    <button
                      type="button"
                      onClick={() => void handleRequestBrowserPermission()}
                      className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                        latestActiveOrder.status === 'Out for Delivery'
                          ? 'border-emerald-600 bg-emerald-800/70 text-emerald-100 hover:bg-emerald-800'
                          : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100'
                      }`}
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      <span>Enable Alerts</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setFocusedOrderId(latestActiveOrder.id);
                      setTrackedOrderId(null);
                      setCustomerTab('orders');
                    }}
                    className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
                      latestActiveOrder.status === 'Out for Delivery'
                        ? 'bg-white text-emerald-950 hover:bg-emerald-50'
                        : 'bg-emerald-700 text-white hover:bg-emerald-800'
                    }`}
                  >
                    <span>
                      {latestActiveOrder.status === 'Out for Delivery'
                        ? 'Track Live Map'
                        : 'Track Order'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </section>
            )}

            {/* Hero Promotional Banner */}
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
              <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
                <div className="lg:col-span-7 p-5 sm:p-8 flex flex-col justify-center">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Sainik Canteen Barharia · Siwan, Bihar
                  </p>
                  <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-slate-900 mt-2 text-balance leading-tight">
                    Your Local Store, Delivered to Your Door.
                  </h1>
                  <p className="text-sm text-slate-600 mt-2.5 max-w-xl leading-relaxed">
                    Daily groceries, personal care, home essentials, and electronics delivered across Barharia with Cash on Delivery and transparent canteen pricing.
                  </p>

                  <div className="mt-5 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCategory('all');
                        setHomeFilter('offers');
                        document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold transition-colors whitespace-nowrap"
                    >
                      Shop Special Offers
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomerTab('categories')}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-bold transition-colors whitespace-nowrap"
                    >
                      All Categories
                    </button>
                    <button
                      type="button"
                      onClick={() => openAssistant('basket')}
                      className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Sparkles className="w-4 h-4 text-emerald-700" />
                      <span>AI Smart Basket</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowcaseState({ open: true, model: 'scooter' })}
                      className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Box className="w-4 h-4 text-emerald-700" />
                      <span>3D View</span>
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-slate-100 min-h-[190px] sm:min-h-[250px]">
                  {heroImageError ? (
                    <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-emerald-50 text-emerald-900">
                      <Store className="w-10 h-10 mb-2 text-emerald-700" />
                      <span className="text-sm font-bold">Sainik Canteen Barharia</span>
                    </div>
                  ) : (
                    <img
                      src={HERO_BANNER_IMAGE}
                      alt="Sainik Canteen Barharia store shelves"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImageError(true)}
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
              </div>
            </section>

            {/* Quick Category Strip */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-slate-900">Shop by Category</h2>
                <button
                  type="button"
                  onClick={() => setCustomerTab('categories')}
                  className="text-xs font-bold text-emerald-700 hover:underline"
                >
                  View All →
                </button>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 border transition-colors ${
                    selectedCategory === 'all'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  All Items
                </button>
                {activeCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 border transition-colors ${
                      selectedCategory === cat.id
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </section>

            {/* Buy Again Shelf (for returning customers) */}
            {buyAgainItems.length > 0 && (
              <section className="space-y-3" aria-label="Buy Again">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-1.5">
                    <RotateCcw className="w-4 h-4 text-emerald-700" />
                    Buy Again
                  </h2>
                  {dueToReorderCount > 0 && (
                    <span className="text-xs font-semibold text-amber-800 tabular-nums inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-amber-600" />
                      {dueToReorderCount} {dueToReorderCount === 1 ? 'item' : 'items'} due for reorder
                    </span>
                  )}
                </div>
                <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
                  {buyAgainItems.map((entry) => {
                    const p = entry.product;
                    return (
                      <div
                        key={p.id}
                        className={`min-w-[172px] max-w-[172px] rounded-2xl border p-2.5 flex flex-col justify-between gap-2 shrink-0 transition-colors ${
                          entry.isTimeToReorder
                            ? 'border-amber-300 bg-amber-50/35'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openProductDetails(p)}
                          className="text-left"
                        >
                          <div className="relative aspect-square rounded-xl overflow-hidden bg-slate-100">
                            <ProductImage product={p} />
                            {entry.isTimeToReorder && (
                              <span className="absolute top-1.5 left-1.5 rounded-md bg-amber-500 text-white px-2 py-0.5 text-[10px] font-bold tracking-tight shadow-xs inline-flex items-center gap-1">
                                <Clock className="w-2.5 h-2.5 shrink-0" />
                                Time to Reorder
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-bold text-slate-900 line-clamp-1 mt-2">
                            {p.name}
                          </p>
                          <div className="flex items-baseline justify-between gap-1 mt-0.5">
                            <p className="text-xs font-extrabold text-emerald-800 tabular-nums">
                              ₹{p.price}
                            </p>
                            {entry.purchaseCount >= 2 && (
                              <span className="text-[10px] font-medium text-slate-500 tabular-nums">
                                {entry.purchaseCount}× bought
                              </span>
                            )}
                          </div>
                          {entry.cadenceLabel && (
                            <p
                              className={`text-[11px] mt-0.5 truncate tabular-nums ${
                                entry.isTimeToReorder
                                  ? 'text-amber-800 font-semibold'
                                  : 'text-slate-500'
                              }`}
                            >
                              {entry.cadenceLabel}
                            </p>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => addToCart(p)}
                          className="w-full min-h-9 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                        >
                          + Add
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Main Product Catalog Grid with Featured / Popular / Special Offers Tabs */}
            <section id="catalog" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'All Products' },
                      { id: 'featured', label: 'Featured' },
                      { id: 'popular', label: 'Popular' },
                      { id: 'offers', label: 'Special Offers' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setHomeFilter(f.id)}
                      className={`min-h-9 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                        homeFilter === f.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-slate-500 font-medium tabular-nums">
                  {filteredProducts.length} items
                </span>
              </div>

              {filteredProducts.length === 0 ? (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center">
                  <Package className="w-9 h-9 text-slate-400 mx-auto mb-2.5" strokeWidth={1.5} />
                  <h2 className="text-base font-semibold text-slate-900">
                    No matching products found
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategory('all');
                      setHomeFilter('all');
                    }}
                    className="mt-4 min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
                  {filteredProducts.map((product) => {
                    const cartItem = cart.find((item) => item.product.id === product.id);
                    const isWishlisted = wishlistIds.includes(product.id);
                    const discountPct =
                      product.mrp > product.price
                        ? Math.round(((product.mrp - product.price) / product.mrp) * 100)
                        : 0;
                    const has3D =
                      product.category === 'electronics' &&
                      (product.name.toLowerCase().includes('mixer') ||
                        product.name.toLowerCase().includes('kettle'));

                    return (
                      <article
                        key={product.id}
                        className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5 shadow-2xs"
                      >
                        <div>
                          <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden border-b border-slate-100 relative">
                            <button
                              type="button"
                              onClick={() => openProductDetails(product)}
                              className="w-full h-full block text-left"
                              aria-label={`View details for ${product.name}`}
                            >
                              <ProductImage product={product} />
                            </button>

                            <button
                              type="button"
                              onClick={() => void toggleWishlist(product.id)}
                              aria-label={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
                              className={`absolute top-2 right-2 h-8 w-8 rounded-lg border flex items-center justify-center shadow-xs transition-colors ${
                                isWishlisted
                                  ? 'bg-rose-50 border-rose-200 text-rose-600'
                                  : 'bg-white/90 border-slate-200 text-slate-500 hover:text-rose-600'
                              }`}
                            >
                              <Heart className={`w-3.5 h-3.5 ${isWishlisted ? 'fill-current' : ''}`} />
                            </button>

                            {discountPct > 0 && (
                              <span className="absolute top-2 left-2 rounded-md bg-emerald-700 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                                {discountPct}% OFF
                              </span>
                            )}

                            {has3D && (
                              <button
                                type="button"
                                onClick={() => open3DForProduct(product)}
                                className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-white/95 border border-slate-200 text-[11px] font-bold text-emerald-800 hover:bg-emerald-50 inline-flex items-center gap-1 shadow-xs"
                              >
                                <Box className="w-3 h-3" />
                                <span>3D</span>
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => openProductDetails(product)}
                            className="p-3 sm:p-4 text-left w-full block"
                          >
                            <p className="text-[11px] font-medium text-slate-500 truncate">
                              {product.brand ? `${product.brand} · ` : ''}
                              {product.unit}
                            </p>
                            <h3 className="text-sm font-bold text-slate-900 leading-snug mt-1 line-clamp-2">
                              {product.name}
                            </h3>
                            <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                              {product.hindiName}
                            </p>
                          </button>
                        </div>

                        <div className="px-3 pb-3 sm:px-4 sm:pb-4 pt-2 border-t border-slate-100 space-y-2.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <div className="flex items-baseline gap-1.5 tabular-nums">
                              <span className="text-base font-extrabold text-slate-900">
                                ₹{product.price}
                              </span>
                              {product.mrp > product.price && (
                                <span className="text-xs text-slate-400 line-through">
                                  ₹{product.mrp}
                                </span>
                              )}
                            </div>
                            {product.mrp > product.price && (
                              <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                                Save ₹{product.mrp - product.price}
                              </span>
                            )}
                          </div>

                          {!product.inStock ? (
                            <button
                              type="button"
                              disabled
                              className="w-full min-h-[42px] rounded-xl bg-slate-100 text-slate-400 text-xs font-semibold border border-slate-200 cursor-not-allowed"
                            >
                              Out of Stock
                            </button>
                          ) : cartItem ? (
                            <div className="w-full min-h-[42px] rounded-xl bg-emerald-700 text-white flex items-center justify-between px-1">
                              <button
                                type="button"
                                onClick={() => updateCartQty(product.id, -1)}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-emerald-800"
                                aria-label={`Decrease ${product.name} quantity`}
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <span className="text-xs sm:text-sm font-bold tabular-nums">
                                {cartItem.quantity} in cart
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartQty(product.id, 1)}
                                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-emerald-800"
                                aria-label={`Increase ${product.name} quantity`}
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => addToCart(product)}
                              className="w-full min-h-[42px] rounded-xl border border-emerald-700 bg-white hover:bg-emerald-700 text-emerald-800 hover:text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99]"
                            >
                              <Plus className="w-4 h-4" />
                              <span>Add</span>
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Recently Viewed Shelf */}
            {recentlyViewedProducts.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-base font-extrabold text-slate-900">Recently Viewed</h2>
                <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
                  {recentlyViewedProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => openProductDetails(p)}
                      className="min-w-[150px] max-w-[150px] rounded-2xl border border-slate-200 bg-white p-2.5 text-left hover:border-emerald-300 shrink-0"
                    >
                      <div className="aspect-square rounded-xl overflow-hidden bg-slate-100">
                        <ProductImage product={p} />
                      </div>
                      <p className="text-xs font-bold text-slate-900 truncate mt-2">{p.name}</p>
                      <p className="text-xs font-extrabold text-emerald-700 tabular-nums">
                        ₹{p.price}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Recommended For You Shelf */}
            {recommendedProducts.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-base font-extrabold text-slate-900">
                  Recommended for Barharia Homes
                </h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {recommendedProducts.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3 flex items-center gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => openProductDetails(p)}
                        className="h-14 w-14 rounded-xl overflow-hidden bg-slate-100 shrink-0"
                      >
                        <ProductImage product={p} />
                      </button>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => openProductDetails(p)}
                          className="text-xs font-bold text-slate-900 truncate block w-full text-left"
                        >
                          {p.name}
                        </button>
                        <p className="text-xs font-extrabold text-emerald-700 tabular-nums">
                          ₹{p.price}
                        </p>
                        <button
                          type="button"
                          onClick={() => addToCart(p)}
                          className="mt-1 text-[11px] font-bold text-emerald-800 hover:underline"
                        >
                          + Add to Cart
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {customerTab === 'categories' && (
          <CategoriesView
            categories={activeCategories}
            products={products}
            onSelectCategory={(catId) => {
              if (catId === 'offers') {
                setSelectedCategory('all');
                setHomeFilter('offers');
              } else {
                setSelectedCategory(catId);
                setHomeFilter('all');
              }
              setCustomerTab('home');
              setTimeout(() => {
                document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
              }, 50);
            }}
            onSelectProduct={openProductDetails}
          />
        )}

        {customerTab === 'orders' && (
          <CustomerOrdersPanel
            orders={customerOrders}
            settings={settings}
            initialTab={trackedOrderId ? 'track' : 'orders'}
            initialTrackOrderId={trackedOrderId}
            focusedOrderId={focusedOrderId}
            notifPermission={notifPermission}
            onRequestBrowserPermission={handleRequestBrowserPermission}
            onOrderStatusAlert={triggerOrderStatusAlert}
            onBackToStore={() => {
              setTrackedOrderId(null);
              setCustomerTab('home');
            }}
            onBuyAgain={handleBuyAgainOrder}
          />
        )}

        {customerTab === 'account' && (
          <CustomerAccountPanel
            products={products}
            orders={customerOrders}
            wishlistIds={wishlistIds}
            storeSettings={settings}
            onToggleWishlist={(id) => void toggleWishlist(id)}
            onAddToCart={addToCart}
            onSelectProduct={openProductDetails}
            onOpenOrders={() => setCustomerTab('orders')}
          />
        )}
      </main>

      {/* Clean Customer Footer (ZERO Admin / Delivery Links) */}
      <footer className="bg-white border-t border-slate-200 mt-auto">
        <div className="max-w-6xl mx-auto px-4 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div>
            <p className="font-bold text-slate-900 text-sm">
              {settings.storeName} · Barharia, Siwan, Bihar (841232)
            </p>
            <p className="mt-0.5">
              Your Local Store, Delivered to Your Door.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 font-semibold">
            <button
              type="button"
              onClick={() => setCustomerTab('home')}
              className="hover:text-slate-900"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => setCustomerTab('categories')}
              className="hover:text-slate-900"
            >
              Categories
            </button>
            <button
              type="button"
              onClick={() => setCustomerTab('orders')}
              className="hover:text-slate-900"
            >
              Orders
            </button>
            <button
              type="button"
              onClick={() => setCustomerTab('account')}
              className="hover:text-slate-900"
            >
              Account
            </button>
            <a
              href="/privacy-policy.html"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-slate-900"
            >
              Privacy Policy
            </a>
          </div>
        </div>
      </footer>

      {/* STRICT 5-TAB CUSTOMER MOBILE BOTTOM NAVIGATION */}
      <nav
        aria-label="Mobile customer navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 grid grid-cols-5 h-16 shadow-lg"
      >
        <button
          type="button"
          onClick={() => setCustomerTab('home')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
            customerTab === 'home' ? 'text-emerald-700' : 'text-slate-500'
          }`}
        >
          <Home className="w-5 h-5" />
          <span>Home</span>
        </button>

        <button
          type="button"
          onClick={() => setCustomerTab('categories')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
            customerTab === 'categories' ? 'text-emerald-700' : 'text-slate-500'
          }`}
        >
          <Grid2x2 className="w-5 h-5" />
          <span>Categories</span>
        </button>

        <button
          type="button"
          onClick={() => setIsCartOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold text-slate-600 relative"
        >
          <ShoppingCart className="w-5 h-5 text-emerald-700" />
          <span>Cart</span>
          {totalCartCount > 0 && (
            <span className="absolute top-1.5 right-3 h-4 min-w-4 rounded-full bg-emerald-700 text-white text-[10px] font-extrabold flex items-center justify-center px-1 tabular-nums">
              {totalCartCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setCustomerTab('orders')}
          className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
            customerTab === 'orders' ? 'text-emerald-700' : 'text-slate-500'
          }`}
        >
          <ClipboardList className="w-5 h-5" />
          <span>Orders</span>
          {activeCustomerOrders.length > 0 && (
            <span className="absolute top-1.5 right-3 h-4 min-w-4 rounded-full bg-emerald-700 text-white text-[10px] font-extrabold flex items-center justify-center px-1 tabular-nums">
              {activeCustomerOrders.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setCustomerTab('account')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
            customerTab === 'account' ? 'text-emerald-700' : 'text-slate-500'
          }`}
        >
          <UserIcon className="w-5 h-5" />
          <span>Account</span>
        </button>
      </nav>

      {/* Lightweight Toast Notification */}
      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-slate-900 text-white px-4 py-2.5 text-xs font-bold shadow-xl whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}

      {/* Offline Indicator */}
      <OfflineIndicator />

      {/* Product Detail Modal */}
      <ProductDetailModal
        product={selectedProduct}
        categories={activeCategories}
        quantityInCart={
          selectedProduct
            ? cart.find((c) => c.product.id === selectedProduct.id)?.quantity || 0
            : 0
        }
        isWishlisted={selectedProduct ? wishlistIds.includes(selectedProduct.id) : false}
        onClose={() => setSelectedProduct(null)}
        onAddToCart={addToCart}
        onUpdateQty={updateCartQty}
        onToggleWishlist={(id) => void toggleWishlist(id)}
        onOpen3DShowcase={(id) => {
          const model: ShowcaseModelId = id === 'elec-mixer' ? 'mixer' : 'kettle';
          setShowcaseState({ open: true, model });
        }}
      />

      {/* Cart Drawer */}
      <CartDrawer
        isOpen={isCartOpen}
        items={cart}
        subtotal={cartSubtotal}
        savings={cartSavings}
        promoDiscount={promoDiscount}
        appliedPromoCode={appliedPromoCode}
        deliveryFee={deliveryFee}
        finalTotal={finalTotal}
        settings={settings}
        coupons={coupons}
        selectedLocation={selectedDeliveryLocation}
        deliveryEligibility={deliveryEligibility}
        onChangeLocation={() => {
          setIsCartOpen(false);
          setLocationPickerSignal((n) => n + 1);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onClose={() => setIsCartOpen(false)}
        onUpdateQty={updateCartQty}
        onRemoveItem={removeFromCart}
        onApplyPromoCode={handleApplyPromoCode}
        onRemovePromoCode={() => setAppliedPromoCode(null)}
        onProceedToCheckout={() => {
          if (deliveryEligibility.status === 'unserviceable') {
            setIsCartOpen(false);
            setLocationPickerSignal((n) => n + 1);
            showToast('Selected location is outside our delivery radius. Please pick another address.');
            return;
          }
          setIsCartOpen(false);
          setCheckoutError(null);
          setIsCheckoutOpen(true);
        }}
      />

      {/* Checkout Modal */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        finalTotal={finalTotal}
        itemCount={totalCartCount}
        settings={settings}
        selectedLocation={selectedDeliveryLocation}
        submitting={submittingOrder}
        submitError={checkoutError}
        onClose={() => setIsCheckoutOpen(false)}
        onLocationUpdated={handleSelectDeliveryLocation}
        onSubmitOrder={handleCheckoutSubmit}
      />

      {/* Order Confirmation Modal */}
      <OrderConfirmationModal
        order={confirmedOrder?.summary ?? null}
        deliveryAddress={confirmedOrder?.address ?? null}
        onContinueShopping={() => setConfirmedOrder(null)}
        onOpenMyOrders={(orderId) => {
          setConfirmedOrder(null);
          setTrackedOrderId(null);
          if (orderId) {
            setFocusedOrderId(orderId);
          }
          setCustomerTab('orders');
        }}
      />

      {/* Automated Live Order Status Browser Alert Banner */}
      <OrderStatusAlertBanner
        alerts={activeStatusAlerts}
        notifPermission={notifPermission}
        onDismiss={dismissStatusAlert}
        onTrackOrder={(orderId) => {
          setFocusedOrderId(orderId);
          setTrackedOrderId(null);
          setCustomerTab('orders');
        }}
        onEnableBrowserNotifications={() => void handleRequestBrowserPermission()}
      />

      {/* Notifications Drawer */}
      <NotificationsDrawer
        isOpen={isNotifOpen}
        uid={firebaseUser?.uid ?? null}
        notifications={notifications}
        notifPermission={notifPermission}
        soundEnabled={alertSoundEnabled}
        onRequestBrowserPermission={handleRequestBrowserPermission}
        onToggleSound={handleToggleAlertSound}
        onTriggerTestAlert={handleTriggerTestAlert}
        onClose={() => setIsNotifOpen(false)}
        onSelectOrderNotification={(notif) => {
          setIsNotifOpen(false);
          if (notif.orderId) {
            setFocusedOrderId(notif.orderId);
            setTrackedOrderId(null);
          }
          setCustomerTab('orders');
        }}
      />

      {/* Canteen AI Shopping Assistant */}
      <CanteenAIAssistant
        isOpen={isAssistantOpen}
        initialTab={assistantTab}
        products={products}
        settings={settings}
        onAddToCart={(product, qty) => {
          addToCart(product, qty);
          showToast(`Added ${product.name} to cart`);
        }}
        onAddBundleToCart={addBundleToCart}
        onOpenCart={() => {
          setIsAssistantOpen(false);
          setIsCartOpen(true);
        }}
        onClose={() => setIsAssistantOpen(false)}
      />

      {/* Interactive 3D Product & Scooter Showcase */}
      <Canteen3DShowcase
        isOpen={showcaseState.open}
        initialModel={showcaseState.model}
        onClose={() => setShowcaseState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
