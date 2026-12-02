import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../firebase';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_COUPONS,
  DEFAULT_STORE_SETTINGS,
  STARTER_PRODUCTS,
} from '../data/sampleCatalog';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  ORDER_FEEDBACK_TAGS,
  type ActiveDeliveryLocation,
  type AdminPermissions,
  type AdminRecord,
  type AuditLogEntry,
  type CartItem,
  type CategoryItem,
  type CodCollectionRecord,
  type CouponItem,
  type CustomerAddress,
  type DeliveryBoyProfile,
  type EffectiveRole,
  type NotificationItem,
  type OrderFeedback,
  type OrderFeedbackTag,
  type OrderPrivateDeliveryDetails,
  type OrderStatus,
  type OrderSummary,
  type OrderTrackingPublic,
  type OwnershipConfig,
  type OwnershipTransferRequest,
  type PaymentMethod,
  type Product,
  type ProductReview,
  type SavedAddress,
  type StaffInvitation,
  type StoreSettings,
  type UserPrivateInfo,
  type UserProfile,
  type UserRole,
  type UserSessionRecord,
} from '../types/canteen';

const ID_SAFE_REGEX = /[^a-zA-Z0-9_-]/g;

export function sanitizeId(raw: string): string {
  return raw.replace(ID_SAFE_REGEX, '_').slice(0, 64) || `id_${Date.now()}`;
}

export function sanitizeCategorySlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || `cat-${Date.now().toString(36)}`
  );
}

export function sanitizeCouponCode(raw: string): string {
  return (
    raw
      .toUpperCase()
      .trim()
      .replace(/[^A-Z0-9_-]+/g, '')
      .slice(0, 30) || `OFFER${Date.now().toString(36).toUpperCase().slice(-4)}`
  );
}

export function formatFirestoreTime(val: unknown): string {
  if (!val) return 'Just now';
  if (val instanceof Timestamp) {
    return val.toDate().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    const secs = Number((val as { seconds: number }).seconds);
    if (Number.isFinite(secs)) {
      return new Date(secs * 1000).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  return String(val);
}

export function getTimestampMillis(val: unknown): number {
  if (!val) return Date.now();
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    return Number((val as { seconds: number }).seconds) * 1000;
  }
  return Date.now();
}

// ============================================================
// 0. APPEND-ONLY SECURITY & OPERATIONS AUDIT LOGS
// ============================================================

export async function writeAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  actorRole: EffectiveRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  try {
    const logId = sanitizeId(`log_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`);
    await setDoc(doc(db, 'audit_logs', logId), {
      id: logId,
      actorUid: sanitizeId(params.actorUid),
      actorEmail: (params.actorEmail || 'unknown@sainikcanteen.in').trim().toLowerCase().slice(0, 150),
      actorRole: params.actorRole,
      action: params.action.trim().slice(0, 80),
      targetType: params.targetType.trim().slice(0, 60),
      targetId: params.targetId.trim().slice(0, 128) || 'system',
      summary: params.summary.trim().slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}

export function subscribeAuditLogsForOwner(
  onData: (logs: AuditLogEntry[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'audit_logs';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as AuditLogEntry), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt))
        .slice(0, 150);
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Audit logs subscription warning:', error.message);
    },
  );
}

// ============================================================
// 1. PUBLIC STOREFRONT READS (Products, Categories, Coupons, Settings)
// ============================================================

export function subscribeProducts(
  onData: (products: Product[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'products';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as Product),
        id: d.id,
      }));
      list.sort(
        (a, b) =>
          Number(Boolean(b.featured)) - Number(Boolean(a.featured)) ||
          Number(Boolean(b.popular)) - Number(Boolean(a.popular)) ||
          a.name.localeCompare(b.name),
      );
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeCategories(
  onData: (categories: CategoryItem[], existsInDb: boolean) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'categories';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      if (snapshot.docs.length === 0) {
        onData(DEFAULT_CATEGORIES, false);
        return;
      }
      const list = snapshot.docs
        .map((d) => ({ ...(d.data() as CategoryItem), id: d.id }))
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99) || a.label.localeCompare(b.label));
      onData(list, true);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Categories listener warning:', error.message);
    },
  );
}

export function subscribeCoupons(
  onData: (coupons: CouponItem[], existsInDb: boolean) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'coupons';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      if (snapshot.docs.length === 0) {
        onData(DEFAULT_COUPONS, false);
        return;
      }
      const list = snapshot.docs
        .map((d) => ({ ...(d.data() as CouponItem), code: d.id }))
        .sort((a, b) => b.discountPercent - a.discountPercent || a.code.localeCompare(b.code));
      onData(list, true);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Coupons listener warning:', error.message);
    },
  );
}

export function subscribeStoreSettings(
  onData: (settings: StoreSettings, existsInDb: boolean) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'settings/store';
  return onSnapshot(
    doc(db, 'settings', 'store'),
    (snap) => {
      if (snap.exists()) {
        const raw = snap.data() as Partial<StoreSettings>;
        const normalized: StoreSettings = {
          ...DEFAULT_STORE_SETTINGS,
          ...raw,
          maxDeliveryRadiusKm:
            typeof raw.maxDeliveryRadiusKm === 'number' &&
            Number.isFinite(raw.maxDeliveryRadiusKm) &&
            raw.maxDeliveryRadiusKm >= 0.5 &&
            raw.maxDeliveryRadiusKm <= 100
              ? Number(raw.maxDeliveryRadiusKm.toFixed(2))
              : DEFAULT_STORE_SETTINGS.maxDeliveryRadiusKm,
          canteenLat:
            typeof raw.canteenLat === 'number' && Number.isFinite(raw.canteenLat)
              ? raw.canteenLat
              : DEFAULT_STORE_SETTINGS.canteenLat,
          canteenLng:
            typeof raw.canteenLng === 'number' && Number.isFinite(raw.canteenLng)
              ? raw.canteenLng
              : DEFAULT_STORE_SETTINGS.canteenLng,
        };
        onData(normalized, true);
      } else {
        onData(DEFAULT_STORE_SETTINGS, false);
      }
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.GET, path);
    },
  );
}

// ============================================================
// 2. CUSTOMER PROFILE, WISHLIST, SESSIONS & PRIVATE CONTACT INFO
// ============================================================

export async function saveUserPrivateContact(
  uid: string,
  data: {
    phone: string;
    savedAddresses: SavedAddress[];
    wishlistIds?: string[];
    fcmToken?: string;
  },
): Promise<void> {
  const path = `users/${uid}/private/contact`;
  try {
    const payload: Record<string, unknown> = {
      uid,
      phone: data.phone.trim().slice(0, 15),
      savedAddresses: data.savedAddresses.slice(0, 5),
      updatedAt: serverTimestamp(),
    };
    if (Array.isArray(data.wishlistIds)) {
      payload.wishlistIds = Array.from(new Set(data.wishlistIds)).slice(0, 50);
    }
    if (data.fcmToken && data.fcmToken.trim().length > 0) {
      payload.fcmToken = data.fcmToken.trim().slice(0, 512);
    }
    await setDoc(doc(db, 'users', uid, 'private', 'contact'), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserDisplayName(uid: string, displayName: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: displayName.trim().slice(0, 100),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordUserSession(uid: string, sessionId: string): Promise<void> {
  try {
    const cleanSid = sanitizeId(sessionId);
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown Browser';
    const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
    const isAndroid = /Android/i.test(ua);
    const deviceLabel = isAndroid
      ? 'Android Device · Sainik Canteen App'
      : isMobile
        ? 'Mobile Browser · Sainik Canteen'
        : 'Desktop Browser · Sainik Canteen';
    const refDoc = doc(db, 'users', uid, 'sessions', cleanSid);
    const existing = await getDoc(refDoc);
    if (existing.exists()) {
      await updateDoc(refDoc, {
        lastActiveAt: serverTimestamp(),
      });
    } else {
      await setDoc(refDoc, {
        id: cleanSid,
        uid,
        deviceLabel: deviceLabel.slice(0, 120),
        userAgentShort: ua.slice(0, 200),
        createdAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Session record skipped:', err);
  }
}

export function subscribeUserSessions(
  uid: string,
  onData: (sessions: UserSessionRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/sessions`;
  return onSnapshot(
    collection(db, 'users', uid, 'sessions'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as UserSessionRecord), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.lastActiveAt) - getTimestampMillis(a.lastActiveAt))
        .slice(0, 20);
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Sessions listener warning:', error.message);
    },
  );
}

export async function forceLogoutAllDevices(
  uid: string,
  actor: { email: string; role: EffectiveRole },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      sessionRevokedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'FORCE_LOGOUT_ALL_DEVICES',
      targetType: 'user_sessions',
      targetId: uid,
      summary: `Revoked all active sessions for ${actor.email}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================
// 3. ATOMIC ORDER PLACEMENT + BROADCAST TO ALL DELIVERY PARTNERS
// ============================================================

export async function placeOrderAtomically(params: {
  customerId: string;
  customerDetails: CustomerAddress;
  items: CartItem[];
  subtotal: number;
  deliveryFee: number;
  discountAmount: number;
  total: number;
  paymentMethod: PaymentMethod;
  orderInstructions?: string;
}): Promise<OrderSummary> {
  const orderId = `BRH-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
  const cleanName = params.customerDetails.customerName.trim().slice(0, 100);
  const firstName = (cleanName.split(/\s+/)[0] || 'Customer').slice(0, 60);
  const cleanPhone = params.customerDetails.phone.replace(/\D/g, '').slice(0, 10);
  const cleanLocalityRaw = params.customerDetails.locality.trim().slice(0, 80);
  const cleanLocality = cleanLocalityRaw.length >= 2 ? cleanLocalityRaw : 'Barharia';
  const cleanAddress = params.customerDetails.address.trim().slice(0, 240);
  const cleanLandmarkRaw = params.customerDetails.landmark.trim().slice(0, 120);
  const cleanLandmark = cleanLandmarkRaw.length >= 2 ? cleanLandmarkRaw : 'Near Main Road';
  const cleanOrderInstructions = params.orderInstructions?.trim().slice(0, 300) || '';

  const boundedItems = params.items.slice(0, 40).map((item) => ({
    productId: sanitizeId(item.product.id),
    name: item.product.name.trim().slice(0, 120),
    unit: item.product.unit.trim().slice(0, 40),
    price: Number(item.product.price),
    quantity: Math.max(1, Math.min(50, Math.round(item.quantity))),
  }));

  const itemCount = Math.min(
    200,
    boundedItems.reduce((sum, i) => sum + i.quantity, 0),
  );

  const nowTs = serverTimestamp();

  const orderSummaryDoc: OrderSummary = {
    id: orderId,
    customerId: params.customerId,
    customerFirstName: firstName,
    locality: cleanLocality,
    items: boundedItems,
    itemCount,
    subtotal: Number(params.subtotal),
    deliveryFee: Number(params.deliveryFee),
    discountAmount: Number(params.discountAmount),
    total: Number(params.total),
    paymentMethod: params.paymentMethod,
    status: 'Broadcasted' as OrderStatus,
    assignedDeliveryBoyId: null,
    assignedDeliveryBoyName: null,
    timeoutEscalated: false,
    ...(cleanOrderInstructions ? { orderInstructions: cleanOrderInstructions } : {}),
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  const cleanHouseNumber = params.customerDetails.houseNumber?.trim().slice(0, 60);
  const validLat =
    typeof params.customerDetails.lat === 'number' &&
    Number.isFinite(params.customerDetails.lat) &&
    params.customerDetails.lat >= -90 &&
    params.customerDetails.lat <= 90
      ? Number(params.customerDetails.lat.toFixed(6))
      : undefined;
  const validLng =
    typeof params.customerDetails.lng === 'number' &&
    Number.isFinite(params.customerDetails.lng) &&
    params.customerDetails.lng >= -180 &&
    params.customerDetails.lng <= 180
      ? Number(params.customerDetails.lng.toFixed(6))
      : undefined;

  if (validLat === undefined || validLng === undefined) {
    throw new Error(
      'Verified GPS coordinates are required before placing an order. Please use Current Location, pick a verified Saved Address, or verify your address on the map.',
    );
  }

  const validDistanceKm =
    typeof params.customerDetails.distanceKm === 'number' &&
    Number.isFinite(params.customerDetails.distanceKm) &&
    params.customerDetails.distanceKm >= 0 &&
    params.customerDetails.distanceKm <= 500
      ? Number(params.customerDetails.distanceKm.toFixed(3))
      : undefined;

  const privateDeliveryDoc: Record<string, unknown> = {
    orderId,
    customerId: params.customerId,
    customerName: cleanName,
    phone: cleanPhone,
    address: cleanAddress,
    locality: cleanLocality,
    landmark: cleanLandmark,
    lat: validLat,
    lng: validLng,
    createdAt: nowTs,
  };
  if (cleanHouseNumber) {
    privateDeliveryDoc.houseNumber = cleanHouseNumber;
  }
  if (validDistanceKm !== undefined) {
    privateDeliveryDoc.distanceKm = validDistanceKm;
  }

  const trackingDoc = {
    orderId,
    customerId: params.customerId,
    status: 'Broadcasted' as OrderStatus,
    locality: cleanLocality,
    itemCount,
    total: Number(params.total),
    assignedRiderFirstName: null,
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  const broadcastNotifId = sanitizeId(`bcast_${orderId}`);
  const broadcastNotifDoc = {
    id: broadcastNotifId,
    recipientUid: 'delivery_broadcast',
    targetRole: 'delivery_partner' as UserRole,
    orderId,
    title: `New Order · ${cleanLocality}`.slice(0, 120),
    body: `Order ${orderId} (${itemCount} items · ₹${params.total} · ${params.paymentMethod}) available for pickup in ${cleanLocality}.`.slice(
      0,
      300,
    ),
    type: 'new_order_broadcast' as const,
    readBy: [],
    createdAt: nowTs,
  };

  const customerNotifId = sanitizeId(`cust_${orderId}_placed`);
  const customerNotifDoc = {
    id: customerNotifId,
    recipientUid: params.customerId,
    targetRole: 'customer' as UserRole,
    orderId,
    title: `Order Confirmed · ${orderId}`.slice(0, 120),
    body: `Your Sainik Canteen order (₹${params.total}) has been broadcasted to active Barharia delivery partners.`.slice(
      0,
      300,
    ),
    type: 'order_status' as const,
    readBy: [],
    createdAt: nowTs,
  };

  const path = `orders/${orderId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'orders', orderId), orderSummaryDoc);
    batch.set(doc(db, 'orders', orderId, 'private', 'deliveryDetails'), privateDeliveryDoc);
    batch.set(doc(db, 'order_tracking', orderId), trackingDoc);
    batch.set(doc(db, 'notifications', broadcastNotifId), broadcastNotifDoc);
    batch.set(doc(db, 'notifications', customerNotifId), customerNotifDoc);
    await batch.commit();
    return {
      ...orderSummaryDoc,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================
// 4. CRITICAL: FIRST-ACCEPT-WINS ATOMIC FIRESTORE TRANSACTION
// ============================================================

export async function acceptOrderAtomically(
  orderId: string,
  rider: { uid: string; name: string },
): Promise<{ success: boolean; reason?: string }> {
  const orderRef = doc(db, 'orders', orderId);
  const trackingRef = doc(db, 'order_tracking', orderId);
  const riderName = rider.name.trim().slice(0, 100) || 'Delivery Partner';
  const riderFirstName = riderName.split(/\s+/)[0].slice(0, 60);

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('ORDER_NOT_FOUND');
      }
      const current = orderSnap.data() as OrderSummary;
      if (current.status !== 'Broadcasted' || current.assignedDeliveryBoyId !== null) {
        throw new Error('ORDER_ALREADY_ASSIGNED');
      }

      const nowTs = serverTimestamp();

      tx.update(orderRef, {
        status: 'Assigned',
        assignedDeliveryBoyId: rider.uid,
        assignedDeliveryBoyName: riderName,
        updatedAt: nowTs,
      });

      tx.update(trackingRef, {
        status: 'Assigned',
        assignedRiderFirstName: riderFirstName,
        updatedAt: nowTs,
      });

      const takenNotifId = sanitizeId(`taken_${orderId}`);
      tx.set(doc(db, 'notifications', takenNotifId), {
        id: takenNotifId,
        recipientUid: 'delivery_broadcast',
        targetRole: 'delivery_partner',
        orderId,
        title: `Order Taken · ${orderId}`.slice(0, 120),
        body: `Order ${orderId} (${current.locality}) has already been accepted by ${riderFirstName}.`.slice(
          0,
          300,
        ),
        type: 'order_taken',
        readBy: [rider.uid],
        createdAt: nowTs,
      });

      const custNotifId = sanitizeId(`cust_${orderId}_assigned`);
      tx.set(doc(db, 'notifications', custNotifId), {
        id: custNotifId,
        recipientUid: current.customerId,
        targetRole: 'customer',
        orderId,
        title: `Order Accepted · ${orderId}`.slice(0, 120),
        body: `${riderFirstName} has accepted your Sainik Canteen order and will pick it up shortly.`.slice(
          0,
          300,
        ),
        type: 'order_status',
        readBy: [],
        createdAt: nowTs,
      });
    });

    return { success: true };
  } catch (error) {
    if (error instanceof Error && error.message === 'ORDER_ALREADY_ASSIGNED') {
      return {
        success: false,
        reason: 'This order was already accepted by another delivery partner.',
      };
    }
    if (error instanceof Error && error.message === 'ORDER_NOT_FOUND') {
      return { success: false, reason: 'Order no longer exists.' };
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions')) {
      return {
        success: false,
        reason: 'Unable to accept: order was taken or your delivery partner account is not approved.',
      };
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

// ============================================================
// 5. ORDER STATUS UPDATES, CANCELLATION, TIMEOUT & COD COLLECTION
// ============================================================

export async function updateOrderStatusAsRider(
  order: OrderSummary,
  nextStatus: Extract<OrderStatus, 'Preparing' | 'Picked Up' | 'Out for Delivery' | 'Delivered'>,
): Promise<void> {
  const path = `orders/${order.id}`;
  const riderFirstName = (order.assignedDeliveryBoyName || 'Partner').split(/\s+/)[0].slice(0, 60);
  try {
    const nowTs = serverTimestamp();
    const batch = writeBatch(db);
    batch.update(doc(db, 'orders', order.id), {
      status: nextStatus,
      updatedAt: nowTs,
    });
    batch.update(doc(db, 'order_tracking', order.id), {
      status: nextStatus,
      assignedRiderFirstName: riderFirstName,
      updatedAt: nowTs,
    });

    const notifId = sanitizeId(`st_${order.id}_${nextStatus.replace(/\s+/g, '_')}_${Date.now()}`);
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientUid: order.customerId,
      targetRole: 'customer',
      orderId: order.id,
      title: `Order ${nextStatus} · ${order.id}`.slice(0, 120),
      body: `Your Sainik Canteen Barharia order is now "${nextStatus}".`.slice(0, 300),
      type: 'order_status',
      readBy: [],
      createdAt: nowTs,
    });

    await batch.commit();

    // Immediately terminate any temporary live GPS tracking session once order is Delivered
    if (nextStatus === 'Delivered') {
      await stopActiveDeliveryLocation(order.id);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelOrderAsCustomer(
  order: OrderSummary,
  cancelReason?: string,
): Promise<void> {
  const path = `orders/${order.id}`;
  try {
    const nowTs = serverTimestamp();
    const batch = writeBatch(db);
    const updatePayload: Record<string, unknown> = {
      status: 'Cancelled',
      updatedAt: nowTs,
    };
    if (cancelReason && cancelReason.trim().length > 0) {
      updatePayload.cancelReason = cancelReason.trim().slice(0, 200);
    }
    batch.update(doc(db, 'orders', order.id), updatePayload);
    batch.update(doc(db, 'order_tracking', order.id), {
      status: 'Cancelled',
      updatedAt: nowTs,
    });

    const notifId = sanitizeId(`cancel_${order.id}_${Date.now()}`);
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      recipientUid: order.assignedDeliveryBoyId || 'admin_alerts',
      targetRole: order.assignedDeliveryBoyId ? 'delivery_partner' : 'admin',
      orderId: order.id,
      title: `Order Cancelled · ${order.id}`.slice(0, 120),
      body: `Customer cancelled order ${order.id} (${order.locality})${
        cancelReason ? `: ${cancelReason.trim()}` : ' before pickup'
      }.`.slice(0, 300),
      type: 'order_status',
      readBy: [],
      createdAt: nowTs,
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function escalateUnassignedOrder(order: OrderSummary): Promise<void> {
  if (order.status !== 'Broadcasted' || order.timeoutEscalated) return;
  const path = `orders/${order.id}`;
  try {
    const nowTs = serverTimestamp();
    const batch = writeBatch(db);
    batch.update(doc(db, 'orders', order.id), {
      timeoutEscalated: true,
      updatedAt: nowTs,
    });
    const alertId = sanitizeId(`timeout_${order.id}`);
    batch.set(doc(db, 'notifications', alertId), {
      id: alertId,
      recipientUid: 'admin_alerts',
      targetRole: 'admin',
      orderId: order.id,
      title: `Unassigned Order Alert · ${order.id}`.slice(0, 120),
      body: `Order ${order.id} (${order.locality}, ₹${order.total}) was not accepted within the configured timeout. Please assign manually.`.slice(
        0,
        300,
      ),
      type: 'admin_timeout_alert',
      readBy: [],
      createdAt: nowTs,
    });
    await batch.commit();
  } catch (error) {
    console.warn('Timeout escalation skipped or already processed:', error);
  }
}

export function subscribeCodCollectionsForRider(
  riderUid: string,
  onData: (records: CodCollectionRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'cod_collections';
  const q = query(collection(db, path), where('deliveryPartnerId', '==', riderUid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as CodCollectionRecord), orderId: d.id }))
        .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Rider COD listener warning:', error.message);
    },
  );
}

export function subscribeAllCodCollections(
  onData: (records: CodCollectionRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'cod_collections';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as CodCollectionRecord), orderId: d.id }))
        .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Admin COD listener warning:', error.message);
    },
  );
}

export async function riderRecordCodCollection(params: {
  order: OrderSummary;
  riderUid: string;
  riderName: string;
  riderEmail: string;
  notes?: string;
}): Promise<void> {
  const path = `cod_collections/${params.order.id}`;
  try {
    const codRef = doc(db, 'cod_collections', params.order.id);
    const existing = await getDoc(codRef);
    const nowTs = serverTimestamp();

    if (existing.exists()) {
      const updateData: Record<string, unknown> = {
        collectedAmount: Number(params.order.total),
        status: 'collected_pending_verification',
        collectedAt: nowTs,
        updatedAt: nowTs,
      };
      if (params.notes?.trim()) {
        updateData.notes = params.notes.trim().slice(0, 240);
      }
      await updateDoc(codRef, updateData);
    } else {
      const payload: Record<string, unknown> = {
        orderId: params.order.id,
        customerId: params.order.customerId,
        deliveryPartnerId: params.riderUid,
        deliveryPartnerName: params.riderName.trim().slice(0, 100) || 'Delivery Partner',
        expectedAmount: Number(params.order.total),
        collectedAmount: Number(params.order.total),
        status: 'collected_pending_verification',
        collectedAt: nowTs,
        verifiedByUid: null,
        verifiedByEmail: null,
        verifiedAt: null,
        updatedAt: nowTs,
      };
      if (params.notes?.trim()) {
        payload.notes = params.notes.trim().slice(0, 240);
      }
      await setDoc(codRef, payload);
    }

    await writeAuditLog({
      actorUid: params.riderUid,
      actorEmail: params.riderEmail,
      actorRole: 'delivery_partner',
      action: 'COD_COLLECTED',
      targetType: 'cod_collection',
      targetId: params.order.id,
      summary: `Recorded ₹${params.order.total} COD collection for order ${params.order.id}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminVerifyCodSettlement(params: {
  order: OrderSummary;
  existingCod?: CodCollectionRecord;
  adminUid: string;
  adminEmail: string;
  adminRole: EffectiveRole;
  notes?: string;
}): Promise<void> {
  const path = `cod_collections/${params.order.id}`;
  try {
    const codRef = doc(db, 'cod_collections', params.order.id);
    const nowTs = serverTimestamp();
    if (params.existingCod) {
      const updateData: Record<string, unknown> = {
        status: 'verified_settled',
        verifiedByUid: params.adminUid,
        verifiedByEmail: params.adminEmail.toLowerCase().slice(0, 150),
        verifiedAt: nowTs,
        updatedAt: nowTs,
      };
      if (params.notes?.trim()) {
        updateData.notes = params.notes.trim().slice(0, 240);
      }
      await updateDoc(codRef, updateData);
    } else {
      const payload: Record<string, unknown> = {
        orderId: params.order.id,
        customerId: params.order.customerId,
        deliveryPartnerId: params.order.assignedDeliveryBoyId || params.adminUid,
        deliveryPartnerName: (params.order.assignedDeliveryBoyName || 'Store Counter').slice(0, 100),
        expectedAmount: Number(params.order.total),
        collectedAmount: Number(params.order.total),
        status: 'verified_settled',
        collectedAt: nowTs,
        verifiedByUid: params.adminUid,
        verifiedByEmail: params.adminEmail.toLowerCase().slice(0, 150),
        verifiedAt: nowTs,
        updatedAt: nowTs,
      };
      if (params.notes?.trim()) {
        payload.notes = params.notes.trim().slice(0, 240);
      }
      await setDoc(codRef, payload);
    }

    await writeAuditLog({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'COD_VERIFIED_SETTLED',
      targetType: 'cod_collection',
      targetId: params.order.id,
      summary: `Verified & settled ₹${params.order.total} COD for order ${params.order.id}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================
// 6. PRIVATE DELIVERY DETAILS (PII-ISOLATED FETCH)
// ============================================================

export async function fetchOrderPrivateDetails(
  orderId: string,
): Promise<OrderPrivateDeliveryDetails | null> {
  const path = `orders/${orderId}/private/deliveryDetails`;
  try {
    const snap = await getDoc(doc(db, 'orders', orderId, 'private', 'deliveryDetails'));
    return snap.exists() ? (snap.data() as OrderPrivateDeliveryDetails) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function lookupOrderTracking(
  orderId: string,
): Promise<OrderTrackingPublic | null> {
  const cleanId = orderId.trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{4,64}$/.test(cleanId)) return null;
  const path = `order_tracking/${cleanId}`;
  try {
    const snap = await getDoc(doc(db, 'order_tracking', cleanId));
    return snap.exists() ? (snap.data() as OrderTrackingPublic) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeOrderTracking(
  orderId: string,
  onData: (tracking: OrderTrackingPublic | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const cleanId = orderId.trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{4,64}$/.test(cleanId)) {
    onData(null);
    return () => {};
  }
  const path = `order_tracking/${cleanId}`;
  return onSnapshot(
    doc(db, 'order_tracking', cleanId),
    (snap) => {
      onData(snap.exists() ? (snap.data() as OrderTrackingPublic) : null);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn(`Order tracking listener (${path}):`, error.message);
      onData(null);
    },
  );
}

// ============================================================
// 7. REAL-TIME SUBSCRIPTIONS (Orders, Notifications)
// ============================================================

export function subscribeCustomerOrders(
  customerId: string,
  onData: (orders: OrderSummary[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'orders';
  const q = query(collection(db, path), where('customerId', '==', customerId));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as OrderSummary), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeBroadcastedOrders(
  onData: (orders: OrderSummary[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'orders';
  const q = query(collection(db, path), where('status', '==', 'Broadcasted'));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as OrderSummary), id: d.id }))
        .filter((o) => o.assignedDeliveryBoyId === null)
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeAssignedOrders(
  riderUid: string,
  onData: (orders: OrderSummary[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'orders';
  const q = query(collection(db, path), where('assignedDeliveryBoyId', '==', riderUid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as OrderSummary), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeAllOrdersForAdmin(
  onData: (orders: OrderSummary[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'orders';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as OrderSummary), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeUserNotifications(
  uid: string,
  options: { isApprovedRider: boolean; isAdmin: boolean },
  onData: (notifications: NotificationItem[]) => void,
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const buckets: Record<string, NotificationItem[]> = {
    personal: [],
    broadcast: [],
    admin: [],
  };

  const emit = () => {
    const mergedMap: Record<string, NotificationItem> = {};
    for (const arr of Object.values(buckets)) {
      for (const n of arr) {
        mergedMap[n.id] = n;
      }
    }
    const merged = Object.values(mergedMap)
      .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt))
      .slice(0, 40);
    onData(merged);
  };

  unsubs.push(
    onSnapshot(
      query(collection(db, 'notifications'), where('recipientUid', '==', uid)),
      (snap) => {
        buckets.personal = snap.docs.map((d) => ({ ...(d.data() as NotificationItem), id: d.id }));
        emit();
      },
      (err) => console.warn('Personal notifications listener warning:', err.message),
    ),
  );

  if (options.isApprovedRider) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('recipientUid', '==', 'delivery_broadcast')),
        (snap) => {
          buckets.broadcast = snap.docs.map((d) => ({ ...(d.data() as NotificationItem), id: d.id }));
          emit();
        },
        (err) => console.warn('Delivery broadcast notifications listener warning:', err.message),
      ),
    );
  }

  if (options.isAdmin) {
    unsubs.push(
      onSnapshot(
        collection(db, 'notifications'),
        (snap) => {
          buckets.admin = snap.docs.map((d) => ({ ...(d.data() as NotificationItem), id: d.id }));
          emit();
        },
        (err) => console.warn('Admin notifications listener warning:', err.message),
      ),
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function markNotificationRead(notifId: string, uid: string): Promise<void> {
  const path = `notifications/${notifId}`;
  try {
    await updateDoc(doc(db, 'notifications', notifId), {
      readBy: arrayUnion(uid),
    });
  } catch (error) {
    console.warn('Could not mark notification read:', path, error);
  }
}

// ============================================================
// 8. DELIVERY PARTNER AVAILABILITY TOGGLE
// ============================================================

export async function toggleDeliveryBoyOnline(
  uid: string,
  nextOnline: boolean,
): Promise<void> {
  const path = `delivery_boys/${uid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'delivery_boys', uid), {
      isOnline: nextOnline,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid), {
      isOnline: nextOnline,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================
// 9. SINGLE ACTIVE OWNER AUTHORITY & SECURE OWNERSHIP TRANSFER
// ============================================================

export function subscribeOwnershipConfig(
  onData: (config: OwnershipConfig | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'settings', 'ownership'),
    (snap) => {
      onData(snap.exists() ? (snap.data() as OwnershipConfig) : null);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Ownership config listener warning:', error.message);
    },
  );
}

export async function ensureInitialOwnershipDoc(owner: {
  uid: string;
  email: string;
  displayName: string;
}): Promise<void> {
  const refDoc = doc(db, 'settings', 'ownership');
  const snap = await getDoc(refDoc);
  if (snap.exists()) return;
  await setDoc(refDoc, {
    currentOwnerUid: owner.uid,
    currentOwnerEmail: owner.email.trim().toLowerCase().slice(0, 150),
    currentOwnerName: (owner.displayName || 'Store Owner').trim().slice(0, 100),
    previousOwnerUid: null,
    pendingTransferId: null,
    lastTransferId: null,
    transferredAt: null,
    updatedAt: serverTimestamp(),
  });
}

export function subscribeOwnershipTransfersForOwner(
  onData: (transfers: OwnershipTransferRequest[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    collection(db, 'ownership_transfers'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as OwnershipTransferRequest), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Ownership transfers listener warning:', error.message);
    },
  );
}

export function subscribeIncomingOwnershipTransfers(
  email: string,
  onData: (transfers: OwnershipTransferRequest[]) => void,
): Unsubscribe {
  const cleanEmail = email.trim().toLowerCase();
  const q = query(collection(db, 'ownership_transfers'), where('toUserEmail', '==', cleanEmail));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as OwnershipTransferRequest), id: d.id }))
        .filter((t) => t.status === 'pending_recipient')
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => console.warn('Incoming ownership transfers warning:', err.message),
  );
}

export async function ownerInitiateOwnershipTransfer(params: {
  fromOwnerUid: string;
  fromOwnerEmail: string;
  fromOwnerName: string;
  toUserEmail: string;
  reason: string;
}): Promise<string> {
  const cleanRecipientEmail = params.toUserEmail.trim().toLowerCase();
  const cleanFromEmail = params.fromOwnerEmail.trim().toLowerCase();
  if (!cleanRecipientEmail || cleanRecipientEmail === cleanFromEmail) {
    throw new Error('Recipient email must be a different verified Google account.');
  }

  // Ensure singleton ownership doc exists before transaction lock
  await ensureInitialOwnershipDoc({
    uid: params.fromOwnerUid,
    email: cleanFromEmail,
    displayName: params.fromOwnerName,
  });

  const transferId = sanitizeId(`own_tx_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`);
  const ownershipRef = doc(db, 'settings', 'ownership');
  const transferRef = doc(db, 'ownership_transfers', transferId);

  await runTransaction(db, async (tx) => {
    const ownSnap = await tx.get(ownershipRef);
    if (!ownSnap.exists()) {
      throw new Error('Ownership configuration is not initialized.');
    }
    const ownData = ownSnap.data() as OwnershipConfig;
    if (ownData.currentOwnerUid !== params.fromOwnerUid) {
      throw new Error('Only the current verified Owner can initiate an ownership transfer.');
    }
    if (ownData.pendingTransferId) {
      throw new Error('Another ownership transfer is already pending. Cancel it first.');
    }

    const nowTs = serverTimestamp();
    tx.update(ownershipRef, {
      pendingTransferId: transferId,
      updatedAt: nowTs,
    });
    tx.set(transferRef, {
      id: transferId,
      fromOwnerUid: params.fromOwnerUid,
      fromOwnerEmail: cleanFromEmail.slice(0, 150),
      toUserEmail: cleanRecipientEmail.slice(0, 150),
      toUserUid: null,
      status: 'pending_recipient',
      reason: params.reason.trim().slice(0, 240),
      reauthenticatedAt: nowTs,
      createdAt: nowTs,
      updatedAt: nowTs,
      completedAt: null,
    });
  });

  await writeAuditLog({
    actorUid: params.fromOwnerUid,
    actorEmail: cleanFromEmail,
    actorRole: 'owner',
    action: 'OWNERSHIP_TRANSFER_INITIATED',
    targetType: 'ownership_transfer',
    targetId: transferId,
    summary: `Initiated ownership transfer to ${cleanRecipientEmail}. Reason: ${params.reason.trim().slice(0, 140)}`,
  });

  return transferId;
}

export async function ownerCancelOwnershipTransfer(params: {
  transferId: string;
  ownerUid: string;
  ownerEmail: string;
}): Promise<void> {
  const ownershipRef = doc(db, 'settings', 'ownership');
  const transferRef = doc(db, 'ownership_transfers', params.transferId);

  await runTransaction(db, async (tx) => {
    const txSnap = await tx.get(transferRef);
    if (!txSnap.exists()) throw new Error('Transfer record not found.');
    const nowTs = serverTimestamp();
    tx.update(transferRef, {
      status: 'cancelled',
      updatedAt: nowTs,
    });
    tx.update(ownershipRef, {
      pendingTransferId: null,
      updatedAt: nowTs,
    });
  });

  await writeAuditLog({
    actorUid: params.ownerUid,
    actorEmail: params.ownerEmail,
    actorRole: 'owner',
    action: 'OWNERSHIP_TRANSFER_CANCELLED',
    targetType: 'ownership_transfer',
    targetId: params.transferId,
    summary: `Cancelled pending ownership transfer ${params.transferId}.`,
  });
}

export async function recipientDeclineOwnershipTransfer(params: {
  transferId: string;
  recipientUid: string;
  recipientEmail: string;
  recipientRole: EffectiveRole;
}): Promise<void> {
  const ownershipRef = doc(db, 'settings', 'ownership');
  const transferRef = doc(db, 'ownership_transfers', params.transferId);

  await runTransaction(db, async (tx) => {
    const txSnap = await tx.get(transferRef);
    if (!txSnap.exists()) throw new Error('Transfer record not found.');
    const nowTs = serverTimestamp();
    tx.update(transferRef, {
      status: 'declined',
      toUserUid: params.recipientUid,
      updatedAt: nowTs,
    });
    tx.update(ownershipRef, {
      pendingTransferId: null,
      updatedAt: nowTs,
    });
  });

  await writeAuditLog({
    actorUid: params.recipientUid,
    actorEmail: params.recipientEmail,
    actorRole: params.recipientRole,
    action: 'OWNERSHIP_TRANSFER_DECLINED',
    targetType: 'ownership_transfer',
    targetId: params.transferId,
    summary: `${params.recipientEmail} declined ownership transfer ${params.transferId}.`,
  });
}

export async function recipientAcceptOwnershipTransfer(params: {
  transferId: string;
  recipientUid: string;
  recipientEmail: string;
  recipientName: string;
}): Promise<void> {
  const cleanEmail = params.recipientEmail.trim().toLowerCase();
  const ownershipRef = doc(db, 'settings', 'ownership');
  const transferRef = doc(db, 'ownership_transfers', params.transferId);
  const recipientUserRef = doc(db, 'users', params.recipientUid);

  await runTransaction(db, async (tx) => {
    const ownSnap = await tx.get(ownershipRef);
    const txSnap = await tx.get(transferRef);
    if (!ownSnap.exists() || !txSnap.exists()) {
      throw new Error('Ownership transfer record is missing.');
    }
    const ownData = ownSnap.data() as OwnershipConfig;
    const txData = txSnap.data() as OwnershipTransferRequest;
    if (txData.status !== 'pending_recipient' || ownData.pendingTransferId !== params.transferId) {
      throw new Error('This ownership transfer is no longer active.');
    }
    if (txData.toUserEmail.toLowerCase() !== cleanEmail) {
      throw new Error('Signed-in account does not match the designated recipient email.');
    }

    const nowTs = serverTimestamp();
    tx.update(transferRef, {
      status: 'completed',
      toUserUid: params.recipientUid,
      completedAt: nowTs,
      updatedAt: nowTs,
    });
    tx.update(ownershipRef, {
      currentOwnerUid: params.recipientUid,
      currentOwnerEmail: cleanEmail.slice(0, 150),
      currentOwnerName: (params.recipientName || cleanEmail.split('@')[0]).trim().slice(0, 100),
      previousOwnerUid: ownData.currentOwnerUid,
      pendingTransferId: null,
      lastTransferId: params.transferId,
      transferredAt: nowTs,
      updatedAt: nowTs,
    });
    tx.update(recipientUserRef, {
      role: 'owner',
      updatedAt: nowTs,
    });
  });

  await writeAuditLog({
    actorUid: params.recipientUid,
    actorEmail: cleanEmail,
    actorRole: 'owner',
    action: 'OWNERSHIP_TRANSFER_COMPLETED',
    targetType: 'ownership_transfer',
    targetId: params.transferId,
    summary: `Atomic ownership transfer ${params.transferId} completed. ${cleanEmail} is now the sole verified Owner.`,
  });
}

// ============================================================
// 10. OWNER-CONTROLLED ADMIN ACCOUNTS & STAFF INVITATIONS
// ============================================================

export function subscribeAdminsForOwner(
  onData: (admins: AdminRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    collection(db, 'admins'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as AdminRecord), uid: d.id }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Admins subscription warning:', error.message);
    },
  );
}

export async function ownerSaveAdminPermissions(params: {
  admin: AdminRecord;
  permissions: AdminPermissions;
  isSuspended: boolean;
  ownerUid: string;
  ownerEmail: string;
}): Promise<void> {
  const path = `admins/${params.admin.uid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'admins', params.admin.uid), {
      permissions: params.permissions,
      isSuspended: Boolean(params.isSuspended),
      updatedAt: serverTimestamp(),
    });
    const userRef = doc(db, 'users', params.admin.uid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      batch.update(userRef, {
        isSuspended: Boolean(params.isSuspended),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    await writeAuditLog({
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      actorRole: 'owner',
      action: params.isSuspended ? 'ADMIN_SUSPENDED' : 'ADMIN_PERMISSIONS_UPDATED',
      targetType: 'admin',
      targetId: params.admin.uid,
      summary: `Updated admin ${params.admin.email} (suspended=${params.isSuspended}).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function ownerRevokeAdminAccount(params: {
  adminUid: string;
  adminEmail: string;
  ownerUid: string;
  ownerEmail: string;
}): Promise<void> {
  const path = `admins/${params.adminUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'admins', params.adminUid));
    const userRef = doc(db, 'users', params.adminUid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      batch.update(userRef, {
        role: 'customer',
        isSuspended: false,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    await writeAuditLog({
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      actorRole: 'owner',
      action: 'ADMIN_REVOKED',
      targetType: 'admin',
      targetId: params.adminUid,
      summary: `Revoked Admin authority for ${params.adminEmail}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeStaffInvitationsForOwner(
  onData: (invites: StaffInvitation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    collection(db, 'staff_invitations'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as StaffInvitation), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Owner invites warning:', error.message);
    },
  );
}

export function subscribeDeliveryInvitationsForAdmin(
  onData: (invites: StaffInvitation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'staff_invitations'),
    where('targetRole', '==', 'delivery_partner'),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as StaffInvitation), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Delivery invites warning:', error.message);
    },
  );
}

export function subscribeIncomingStaffInvitations(
  email: string,
  onData: (invites: StaffInvitation[]) => void,
): Unsubscribe {
  const cleanEmail = email.trim().toLowerCase();
  const q = query(collection(db, 'staff_invitations'), where('email', '==', cleanEmail));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as StaffInvitation), id: d.id }))
        .filter((i) => i.status === 'pending')
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => console.warn('Incoming invites warning:', err.message),
  );
}

export async function createStaffInvitation(params: {
  email: string;
  targetRole: 'admin' | 'delivery_partner';
  displayName: string;
  phone?: string;
  vehicleInfo?: string;
  permissions?: AdminPermissions;
  invitedByUid: string;
  invitedByEmail: string;
  actorRole: EffectiveRole;
}): Promise<string> {
  const inviteId = sanitizeId(`inv_${params.targetRole}_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`);
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 150);
  const nowTs = serverTimestamp();

  const payload: Record<string, unknown> = {
    id: inviteId,
    email: cleanEmail,
    targetRole: params.targetRole,
    displayName: params.displayName.trim().slice(0, 100),
    status: 'pending',
    invitedByUid: params.invitedByUid,
    invitedByEmail: params.invitedByEmail.trim().toLowerCase().slice(0, 150),
    acceptedByUid: null,
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  if (params.phone?.trim()) {
    payload.phone = params.phone.replace(/\D/g, '').slice(0, 15);
  }
  if (params.vehicleInfo?.trim()) {
    payload.vehicleInfo = params.vehicleInfo.trim().slice(0, 80);
  }
  if (params.targetRole === 'admin') {
    payload.permissions = params.permissions ?? { ...DEFAULT_ADMIN_PERMISSIONS };
  }

  try {
    await setDoc(doc(db, 'staff_invitations', inviteId), payload);
    await writeAuditLog({
      actorUid: params.invitedByUid,
      actorEmail: params.invitedByEmail,
      actorRole: params.actorRole,
      action: params.targetRole === 'admin' ? 'ADMIN_INVITED' : 'DELIVERY_PARTNER_INVITED',
      targetType: 'staff_invitation',
      targetId: inviteId,
      summary: `Invited ${cleanEmail} as ${params.targetRole} (${params.displayName.trim()}).`,
    });
    return inviteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `staff_invitations/${inviteId}`);
  }
}

export async function revokeStaffInvitation(params: {
  inviteId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: EffectiveRole;
}): Promise<void> {
  const path = `staff_invitations/${params.inviteId}`;
  try {
    await updateDoc(doc(db, 'staff_invitations', params.inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: 'STAFF_INVITE_REVOKED',
      targetType: 'staff_invitation',
      targetId: params.inviteId,
      summary: `Revoked staff invitation ${params.inviteId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function acceptStaffInvitationAtomically(params: {
  invite: StaffInvitation;
  uid: string;
  email: string;
  displayName: string;
}): Promise<void> {
  const cleanEmail = params.email.trim().toLowerCase();
  const inviteRef = doc(db, 'staff_invitations', params.invite.id);
  const userRef = doc(db, 'users', params.uid);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(inviteRef);
    if (!snap.exists()) throw new Error('Invitation no longer exists.');
    const data = snap.data() as StaffInvitation;
    if (data.status !== 'pending') {
      throw new Error('This invitation has already been used or revoked.');
    }
    if (data.email.toLowerCase() !== cleanEmail) {
      throw new Error('Your verified email does not match this staff invitation.');
    }

    const nowTs = serverTimestamp();
    tx.update(inviteRef, {
      status: 'accepted',
      acceptedByUid: params.uid,
      updatedAt: nowTs,
    });

    if (data.targetRole === 'admin') {
      const adminRef = doc(db, 'admins', params.uid);
      tx.set(adminRef, {
        uid: params.uid,
        email: cleanEmail.slice(0, 150),
        displayName: (data.displayName || params.displayName || 'Store Admin').trim().slice(0, 100),
        permissions: data.permissions ?? { ...DEFAULT_ADMIN_PERMISSIONS },
        isSuspended: false,
        invitedByUid: data.invitedByUid,
        inviteId: data.id,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      tx.update(userRef, {
        role: 'admin',
        updatedAt: nowTs,
      });
    } else {
      const riderRef = doc(db, 'delivery_boys', params.uid);
      const cleanPhone = (data.phone || '').replace(/\D/g, '').slice(0, 15);
      const riderDoc: Record<string, unknown> = {
        uid: params.uid,
        name: (data.displayName || params.displayName || 'Delivery Partner').trim().slice(0, 100),
        email: cleanEmail.slice(0, 150),
        phone: cleanPhone.length >= 10 ? cleanPhone : '9000000000',
        isApproved: true,
        isSuspended: false,
        isOnline: false,
        inviteId: data.id,
        updatedAt: nowTs,
      };
      if (data.vehicleInfo?.trim()) {
        riderDoc.vehicleInfo = data.vehicleInfo.trim().slice(0, 80);
      }
      tx.set(riderRef, riderDoc);
      tx.update(userRef, {
        role: 'delivery_partner',
        updatedAt: nowTs,
      });
    }
  });

  await writeAuditLog({
    actorUid: params.uid,
    actorEmail: cleanEmail,
    actorRole: params.invite.targetRole === 'admin' ? 'admin' : 'delivery_partner',
    action: 'STAFF_INVITE_ACCEPTED',
    targetType: 'staff_invitation',
    targetId: params.invite.id,
    summary: `${cleanEmail} accepted ${params.invite.targetRole} invitation ${params.invite.id}.`,
  });
}

// ============================================================
// 11. ADMIN MANAGEMENT OPERATIONS (Catalog, Categories, Coupons, Fleet, Orders)
// ============================================================

export function subscribeAllUsersForAdmin(
  onData: (users: UserProfile[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'users';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as UserProfile), uid: d.id }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeDeliveryBoysForAdmin(
  onData: (riders: DeliveryBoyProfile[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'delivery_boys';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as DeliveryBoyProfile), uid: d.id }))
        .sort((a, b) => Number(b.isOnline) - Number(a.isOnline) || a.name.localeCompare(b.name));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function adminSaveCategory(category: Omit<CategoryItem, 'updatedAt'>): Promise<void> {
  const slug = sanitizeCategorySlug(category.id || category.label);
  const path = `categories/${slug}`;
  const payload: Record<string, unknown> = {
    id: slug,
    label: category.label.trim().slice(0, 60),
    shortLabel: (category.shortLabel || category.label).trim().slice(0, 30),
    sortOrder: Math.max(0, Math.min(999, Math.round(Number(category.sortOrder) || 10))),
    isActive: Boolean(category.isActive),
    updatedAt: serverTimestamp(),
  };
  if (category.description?.trim()) {
    payload.description = category.description.trim().slice(0, 200);
  }
  try {
    await setDoc(doc(db, 'categories', slug), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminDeleteCategory(categoryId: string): Promise<void> {
  const path = `categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'categories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminSaveCoupon(coupon: Omit<CouponItem, 'updatedAt'>): Promise<void> {
  const code = sanitizeCouponCode(coupon.code);
  const path = `coupons/${code}`;
  const payload: Record<string, unknown> = {
    code,
    title: coupon.title.trim().slice(0, 120),
    discountPercent: Math.max(1, Math.min(80, Math.round(Number(coupon.discountPercent) || 5))),
    minOrderAmount: Math.max(0, Math.min(50000, Math.round(Number(coupon.minOrderAmount) || 0))),
    isActive: Boolean(coupon.isActive),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'coupons', code), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminDeleteCoupon(code: string): Promise<void> {
  const path = `coupons/${code}`;
  try {
    await deleteDoc(doc(db, 'coupons', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminSaveProduct(product: Omit<Product, 'updatedAt'>): Promise<void> {
  const cleanId = sanitizeId(product.id || `prod_${Date.now()}`);
  const path = `products/${cleanId}`;
  const price = Math.max(1, Number(product.price));
  const mrp = Math.max(price, Number(product.mrp));
  const payload: Record<string, unknown> = {
    id: cleanId,
    name: product.name.trim().slice(0, 120),
    hindiName: (product.hindiName || '').trim().slice(0, 120),
    category: sanitizeCategorySlug(String(product.category || 'grocery')),
    price,
    mrp,
    unit: product.unit.trim().slice(0, 40) || '1 Unit',
    fallbackTone: product.fallbackTone || 'emerald',
    inStock: Boolean(product.inStock),
    featured: Boolean(product.featured),
    popular: Boolean(product.popular),
    updatedAt: serverTimestamp(),
  };
  if (product.brand?.trim()) {
    payload.brand = product.brand.trim().slice(0, 80);
  }
  if (product.description?.trim()) {
    payload.description = product.description.trim().slice(0, 500);
  }
  if (typeof product.stockQty === 'number' && Number.isFinite(product.stockQty)) {
    payload.stockQty = Math.max(0, Math.min(100000, Math.round(product.stockQty)));
  }
  if (product.image && product.image.trim().length > 0) {
    payload.image = product.image.trim().slice(0, 500);
  }
  try {
    await setDoc(doc(db, 'products', cleanId), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminDeleteProduct(productId: string): Promise<void> {
  const path = `products/${productId}`;
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminUploadProductImage(file: File, productId: string): Promise<string> {
  const cleanName = sanitizeId(file.name.replace(/\.[^.]+$/, ''));
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().slice(0, 5);
  const storageRef = ref(storage, `products/${sanitizeId(productId)}_${cleanName}_${Date.now()}.${ext}`);
  await uploadBytes(storageRef, file);
  return getDownloadURL(storageRef);
}

export async function adminSeedStarterCatalog(): Promise<void> {
  const path = 'products';
  try {
    const batch = writeBatch(db);
    for (const c of DEFAULT_CATEGORIES) {
      batch.set(doc(db, 'categories', c.id), {
        id: c.id,
        label: c.label,
        shortLabel: c.shortLabel,
        description: c.description || '',
        sortOrder: c.sortOrder,
        isActive: c.isActive,
        updatedAt: serverTimestamp(),
      });
    }
    for (const cp of DEFAULT_COUPONS) {
      batch.set(doc(db, 'coupons', cp.code), {
        code: cp.code,
        title: cp.title,
        discountPercent: cp.discountPercent,
        minOrderAmount: cp.minOrderAmount,
        isActive: cp.isActive,
        updatedAt: serverTimestamp(),
      });
    }
    for (const p of STARTER_PRODUCTS) {
      const payload: Record<string, unknown> = {
        id: p.id,
        name: p.name,
        hindiName: p.hindiName,
        category: p.category,
        price: p.price,
        mrp: p.mrp,
        unit: p.unit,
        fallbackTone: p.fallbackTone,
        inStock: p.inStock,
        featured: Boolean(p.featured),
        popular: Boolean(p.popular),
        updatedAt: serverTimestamp(),
      };
      if (p.brand) payload.brand = p.brand;
      if (p.description) payload.description = p.description;
      if (typeof p.stockQty === 'number') payload.stockQty = p.stockQty;
      if (p.image) payload.image = p.image;
      batch.set(doc(db, 'products', p.id), payload);
    }
    batch.set(doc(db, 'settings', 'store'), {
      ...DEFAULT_STORE_SETTINGS,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminSaveStoreSettings(settings: Omit<StoreSettings, 'updatedAt'>): Promise<void> {
  const path = 'settings/store';
  const radius = Number(settings.maxDeliveryRadiusKm);
  if (!Number.isFinite(radius) || radius < 0.5 || radius > 100) {
    throw new Error('Maximum Delivery Radius must be a positive number between 0.5 and 100 KM.');
  }
  const canteenLat =
    typeof settings.canteenLat === 'number' &&
    Number.isFinite(settings.canteenLat) &&
    settings.canteenLat >= -90 &&
    settings.canteenLat <= 90
      ? Number(settings.canteenLat.toFixed(6))
      : DEFAULT_STORE_SETTINGS.canteenLat ?? 26.2784;
  const canteenLng =
    typeof settings.canteenLng === 'number' &&
    Number.isFinite(settings.canteenLng) &&
    settings.canteenLng >= -180 &&
    settings.canteenLng <= 180
      ? Number(settings.canteenLng.toFixed(6))
      : DEFAULT_STORE_SETTINGS.canteenLng ?? 84.4267;

  const payload: Record<string, unknown> = {
    storeName: settings.storeName.trim().slice(0, 100) || 'Sainik Canteen Barharia',
    isStoreOpen: Boolean(settings.isStoreOpen),
    deliveryFee: Math.max(0, Number(settings.deliveryFee)),
    freeDeliveryThreshold: Math.max(0, Number(settings.freeDeliveryThreshold)),
    acceptTimeoutSeconds: Math.max(15, Math.min(3600, Math.round(Number(settings.acceptTimeoutSeconds) || 120))),
    maxDeliveryRadiusKm: Number(radius.toFixed(2)),
    canteenLat,
    canteenLng,
    updatedAt: serverTimestamp(),
  };
  if (settings.activeOfferTitle?.trim()) {
    payload.activeOfferTitle = settings.activeOfferTitle.trim().slice(0, 120);
  }
  if (settings.activeOfferCode?.trim()) {
    payload.activeOfferCode = settings.activeOfferCode.trim().toUpperCase().slice(0, 30);
  }
  if (typeof settings.activeOfferPercent === 'number' && settings.activeOfferPercent >= 0) {
    payload.activeOfferPercent = Math.min(80, Math.max(0, settings.activeOfferPercent));
  }
  try {
    await setDoc(doc(db, 'settings', 'store'), payload, { merge: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminApproveOrUpdateDeliveryBoy(profile: {
  uid: string;
  name: string;
  email?: string;
  phone: string;
  vehicleInfo?: string;
  isApproved: boolean;
  isSuspended?: boolean;
  isOnline?: boolean;
}): Promise<void> {
  const cleanUid = sanitizeId(profile.uid);
  const cleanPhone = profile.phone.replace(/\D/g, '').slice(0, 15);
  const path = `delivery_boys/${cleanUid}`;
  const isSuspended = Boolean(profile.isSuspended);
  const payload: Record<string, unknown> = {
    uid: cleanUid,
    name: profile.name.trim().slice(0, 100),
    phone: cleanPhone.length >= 10 ? cleanPhone : '9000000000',
    isApproved: Boolean(profile.isApproved),
    isSuspended,
    isOnline: isSuspended ? false : Boolean(profile.isOnline),
    updatedAt: serverTimestamp(),
  };
  if (profile.email?.trim()) {
    payload.email = profile.email.trim().toLowerCase().slice(0, 150);
  }
  if (profile.vehicleInfo?.trim()) {
    payload.vehicleInfo = profile.vehicleInfo.trim().slice(0, 80);
  }
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'delivery_boys', cleanUid), payload, { merge: false });
    const userRef = doc(db, 'users', cleanUid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      batch.update(userRef, {
        role: profile.isApproved ? 'delivery_partner' : 'customer',
        isSuspended,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminUpdateOrReassignOrder(
  order: OrderSummary,
  updates: {
    status?: OrderStatus;
    assignedDeliveryBoyId?: string | null;
    assignedDeliveryBoyName?: string | null;
    cancelReason?: string;
  },
): Promise<void> {
  const path = `orders/${order.id}`;
  const nextStatus = updates.status ?? order.status;
  const nextRiderId =
    updates.assignedDeliveryBoyId !== undefined
      ? updates.assignedDeliveryBoyId
      : order.assignedDeliveryBoyId;
  const nextRiderName =
    updates.assignedDeliveryBoyName !== undefined
      ? updates.assignedDeliveryBoyName
      : order.assignedDeliveryBoyName;

  const riderFirstName = nextRiderName ? nextRiderName.split(/\s+/)[0].slice(0, 60) : null;

  try {
    const nowTs = serverTimestamp();
    const batch = writeBatch(db);
    const orderUpdate: Record<string, unknown> = {
      status: nextStatus,
      assignedDeliveryBoyId: nextRiderId,
      assignedDeliveryBoyName: nextRiderName,
      timeoutEscalated: nextStatus === 'Broadcasted' ? order.timeoutEscalated : false,
      updatedAt: nowTs,
    };
    if (updates.cancelReason?.trim()) {
      orderUpdate.cancelReason = updates.cancelReason.trim().slice(0, 200);
    }
    batch.update(doc(db, 'orders', order.id), orderUpdate);
    batch.update(doc(db, 'order_tracking', order.id), {
      status: nextStatus,
      assignedRiderFirstName: riderFirstName,
      updatedAt: nowTs,
    });

    const custNotifId = sanitizeId(`adm_cust_${order.id}_${Date.now()}`);
    batch.set(doc(db, 'notifications', custNotifId), {
      id: custNotifId,
      recipientUid: order.customerId,
      targetRole: 'customer',
      orderId: order.id,
      title: `Order Update · ${order.id}`.slice(0, 120),
      body: nextRiderName
        ? `Order ${order.id} is "${nextStatus}" (Assigned partner: ${riderFirstName}).`.slice(0, 300)
        : `Order ${order.id} status updated to "${nextStatus}"${
            updates.cancelReason ? ` (${updates.cancelReason.trim()})` : ''
          }.`.slice(0, 300),
      type: 'order_status',
      readBy: [],
      createdAt: nowTs,
    });

    if (nextRiderId && nextRiderId !== order.assignedDeliveryBoyId) {
      const riderNotifId = sanitizeId(`adm_rider_${order.id}_${Date.now()}`);
      batch.set(doc(db, 'notifications', riderNotifId), {
        id: riderNotifId,
        recipientUid: nextRiderId,
        targetRole: 'delivery_partner',
        orderId: order.id,
        title: `Order Assigned by Admin · ${order.id}`.slice(0, 120),
        body: `Admin assigned order ${order.id} (${order.locality}, ₹${order.total}) to you.`.slice(
          0,
          300,
        ),
        type: 'order_status',
        readBy: [],
        createdAt: nowTs,
      });
    }

    await batch.commit();

    // Immediately terminate temporary live GPS session if order is no longer Out for Delivery or was reassigned
    if (
      nextStatus !== 'Out for Delivery' ||
      nextRiderId !== order.assignedDeliveryBoyId
    ) {
      await stopActiveDeliveryLocation(order.id);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================
// 12. EPHEMERAL ACTIVE DELIVERY LOCATION SESSIONS (OUT FOR DELIVERY ONLY)
// ============================================================

export async function upsertActiveDeliveryLocation(params: {
  orderId: string;
  customerId: string;
  deliveryPartnerId: string;
  deliveryPartnerName: string;
  deliveryPartnerPhone?: string;
  lat: number;
  lng: number;
  accuracy?: number;
  heading?: number | null;
  speed?: number | null;
}): Promise<void> {
  if (
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lng) ||
    params.lat < -90 ||
    params.lat > 90 ||
    params.lng < -180 ||
    params.lng > 180
  ) {
    return;
  }

  const refDoc = doc(db, 'active_delivery_locations', params.orderId);
  const cleanAccuracy =
    typeof params.accuracy === 'number' && Number.isFinite(params.accuracy) && params.accuracy >= 0
      ? Math.min(50000, Math.round(params.accuracy))
      : undefined;
  const cleanHeading =
    typeof params.heading === 'number' &&
    Number.isFinite(params.heading) &&
    params.heading >= 0 &&
    params.heading <= 360
      ? Math.round(params.heading)
      : null;
  const cleanSpeed =
    typeof params.speed === 'number' &&
    Number.isFinite(params.speed) &&
    params.speed >= 0 &&
    params.speed <= 200
      ? Number(params.speed.toFixed(2))
      : null;
  const cleanPhone = params.deliveryPartnerPhone
    ? params.deliveryPartnerPhone.replace(/\D/g, '').slice(0, 15)
    : undefined;

  const existing = await getDoc(refDoc);
  const nowTs = serverTimestamp();

  if (existing.exists()) {
    const updatePayload: Record<string, unknown> = {
      lat: Number(params.lat.toFixed(6)),
      lng: Number(params.lng.toFixed(6)),
      heading: cleanHeading,
      speed: cleanSpeed,
      isActive: true,
      updatedAt: nowTs,
    };
    if (cleanAccuracy !== undefined) {
      updatePayload.accuracy = cleanAccuracy;
    }
    if (cleanPhone && cleanPhone.length >= 10) {
      updatePayload.deliveryPartnerPhone = cleanPhone;
    }
    await updateDoc(refDoc, updatePayload);
  } else {
    const createPayload: Record<string, unknown> = {
      orderId: params.orderId,
      customerId: params.customerId,
      deliveryPartnerId: params.deliveryPartnerId,
      deliveryPartnerName: params.deliveryPartnerName.trim().slice(0, 100) || 'Delivery Partner',
      lat: Number(params.lat.toFixed(6)),
      lng: Number(params.lng.toFixed(6)),
      heading: cleanHeading,
      speed: cleanSpeed,
      isActive: true,
      startedAt: nowTs,
      updatedAt: nowTs,
    };
    if (cleanAccuracy !== undefined) {
      createPayload.accuracy = cleanAccuracy;
    }
    if (cleanPhone && cleanPhone.length >= 10) {
      createPayload.deliveryPartnerPhone = cleanPhone;
    }
    await setDoc(refDoc, createPayload);
  }
}

export async function stopActiveDeliveryLocation(
  orderId: string,
  auditActor?: { uid: string; email: string; role: EffectiveRole; reason?: string },
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'active_delivery_locations', orderId));
    if (auditActor) {
      await writeAuditLog({
        actorUid: auditActor.uid,
        actorEmail: auditActor.email,
        actorRole: auditActor.role,
        action: 'LIVE_TRACKING_TERMINATED',
        targetType: 'active_delivery_location',
        targetId: orderId,
        summary:
          auditActor.reason ||
          `Terminated temporary live GPS tracking session for order ${orderId}.`,
      });
    }
  } catch {
    // Ignore if document was already deleted or never created
  }
}

export function subscribeActiveDeliveryLocation(
  orderId: string,
  onData: (location: ActiveDeliveryLocation | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'active_delivery_locations', orderId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data() as ActiveDeliveryLocation;
      onData(data.isActive ? data : null);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn(`Active location listener (${orderId}):`, error.message);
      onData(null);
    },
  );
}

export async function getUserPrivateInfoOnce(uid: string): Promise<UserPrivateInfo | null> {
  const path = `users/${uid}/private/contact`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'contact'));
    return snap.exists() ? (snap.data() as UserPrivateInfo) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ============================================================
// 13. DELIVERED ORDER FEEDBACK (CUSTOMER RATINGS & ADMIN REPLIES)
// ============================================================

const ALLOWED_FEEDBACK_TAG_SET = new Set<string>(ORDER_FEEDBACK_TAGS);

function clampStarRating(val: number): number {
  const rounded = Math.round(Number(val));
  if (!Number.isFinite(rounded)) return 5;
  return Math.max(1, Math.min(5, rounded));
}

export async function rateDeliveredOrder(params: {
  order: OrderSummary;
  rating: number;
  review?: string;
}): Promise<void> {
  if (params.order.status !== 'Delivered') {
    throw new Error('Only delivered orders can be rated.');
  }
  const cleanOrderId = params.order.id.trim();
  const path = `orders/${cleanOrderId}`;
  const customerRating = clampStarRating(params.rating);
  const nowTs = serverTimestamp();

  const updatePayload: Record<string, unknown> = {
    customerRating,
    ratedAt: nowTs,
    updatedAt: nowTs,
  };
  if (params.review !== undefined) {
    updatePayload.customerReview = params.review.trim().slice(0, 500);
  }

  try {
    await updateDoc(doc(db, 'orders', cleanOrderId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function submitOrderFeedback(params: {
  order: OrderSummary;
  customerId: string;
  overallRating: number;
  deliveryRating: number;
  productQualityRating: number;
  tags: OrderFeedbackTag[];
  comment: string;
  isEdit?: boolean;
}): Promise<void> {
  if (params.order.status !== 'Delivered') {
    throw new Error('Feedback can only be submitted after your order is delivered.');
  }
  const cleanOrderId = params.order.id.trim();
  const path = `order_feedback/${cleanOrderId}`;
  const cleanTags = Array.from(
    new Set(params.tags.filter((t) => ALLOWED_FEEDBACK_TAG_SET.has(t))),
  ).slice(0, 6) as OrderFeedbackTag[];
  const cleanComment = params.comment.trim().slice(0, 500);
  const overallRating = clampStarRating(params.overallRating);
  const deliveryRating = clampStarRating(params.deliveryRating);
  const productQualityRating = clampStarRating(params.productQualityRating);
  const nowTs = serverTimestamp();

  try {
    const batch = writeBatch(db);
    const feedbackRef = doc(db, 'order_feedback', cleanOrderId);
    const orderRef = doc(db, 'orders', cleanOrderId);

    if (params.isEdit) {
      batch.update(feedbackRef, {
        overallRating,
        deliveryRating,
        productQualityRating,
        tags: cleanTags,
        comment: cleanComment,
        updatedAt: nowTs,
      });
    } else {
      batch.set(feedbackRef, {
        orderId: cleanOrderId,
        customerId: params.customerId,
        customerFirstName: (params.order.customerFirstName || 'Customer').trim().slice(0, 60) || 'Customer',
        locality: (params.order.locality || 'Barharia').trim().slice(0, 80) || 'Barharia',
        deliveryPartnerId: params.order.assignedDeliveryBoyId ?? null,
        deliveryPartnerName: params.order.assignedDeliveryBoyName
          ? params.order.assignedDeliveryBoyName.trim().slice(0, 100)
          : null,
        overallRating,
        deliveryRating,
        productQualityRating,
        tags: cleanTags,
        comment: cleanComment,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }

    batch.update(orderRef, {
      customerRating: overallRating,
      customerReview: cleanComment,
      ratedAt: nowTs,
      updatedAt: nowTs,
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, params.isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export function subscribeCustomerOrderFeedback(
  customerId: string,
  onData: (feedbackByOrder: Record<string, OrderFeedback>) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'order_feedback';
  const q = query(collection(db, path), where('customerId', '==', customerId));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, OrderFeedback> = {};
      for (const d of snap.docs) {
        const data = d.data() as OrderFeedback;
        map[d.id] = { ...data, orderId: d.id };
      }
      onData(map);
    },
    (error) => {
      if (onError) onError(error);
      else console.warn('Customer order feedback listener warning:', error.message);
    },
  );
}

export function subscribeAllOrderFeedbackForAdmin(
  onData: (feedbackList: OrderFeedback[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'order_feedback';
  return onSnapshot(
    collection(db, path),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as OrderFeedback), orderId: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function adminReplyToOrderFeedback(params: {
  orderId: string;
  responseText: string;
  adminUid: string;
  adminEmail: string;
  adminRole: EffectiveRole;
}): Promise<void> {
  const cleanResponse = params.responseText.trim().slice(0, 400);
  if (cleanResponse.length < 2) {
    throw new Error('Please enter a response of at least 2 characters.');
  }
  const path = `order_feedback/${params.orderId}`;
  const nowTs = serverTimestamp();
  try {
    await updateDoc(doc(db, 'order_feedback', params.orderId), {
      adminResponse: cleanResponse,
      adminRespondedByEmail: params.adminEmail.toLowerCase().slice(0, 150),
      adminRespondedAt: nowTs,
      updatedAt: nowTs,
    });

    await writeAuditLog({
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      actorRole: params.adminRole,
      action: 'ORDER_FEEDBACK_REPLIED',
      targetType: 'order_feedback',
      targetId: params.orderId,
      summary: `Replied to customer feedback for order ${params.orderId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// PRODUCT STAR RATINGS & CUSTOMER REVIEWS
// ============================================================================

export function buildProductReviewId(productId: string, userId: string): string {
  const cleanProductId = sanitizeId(productId).slice(0, 60);
  const cleanUserId = sanitizeId(userId).slice(0, 60);
  return `${cleanProductId}__${cleanUserId}`;
}

export function subscribeProductReviews(
  productId: string,
  onData: (reviews: ProductReview[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const cleanProductId = sanitizeId(productId);
  const path = `product_reviews?productId=${cleanProductId}`;
  const q = query(
    collection(db, 'product_reviews'),
    where('productId', '==', cleanProductId),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as ProductReview), id: d.id }))
        .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function submitProductReview(params: {
  productId: string;
  userId: string;
  userDisplayName: string;
  rating: number;
  comment: string;
}): Promise<ProductReview> {
  const cleanProductId = sanitizeId(params.productId);
  const cleanUserId = sanitizeId(params.userId);
  const reviewId = buildProductReviewId(cleanProductId, cleanUserId);
  const cleanDisplayName = params.userDisplayName.trim().slice(0, 80) || 'Customer';
  const cleanRating = Math.min(5, Math.max(1, Math.round(params.rating)));
  const cleanComment = params.comment.trim().slice(0, 600);

  const reviewRef = doc(db, 'product_reviews', reviewId);
  const path = `product_reviews/${reviewId}`;
  const nowTs = serverTimestamp();

  try {
    const existingSnap = await getDoc(reviewRef);
    if (existingSnap.exists()) {
      await updateDoc(reviewRef, {
        userDisplayName: cleanDisplayName,
        rating: cleanRating,
        comment: cleanComment,
        updatedAt: nowTs,
      });
      return {
        ...(existingSnap.data() as ProductReview),
        id: reviewId,
        userDisplayName: cleanDisplayName,
        rating: cleanRating,
        comment: cleanComment,
      };
    }

    const payload = {
      id: reviewId,
      productId: cleanProductId,
      userId: cleanUserId,
      userDisplayName: cleanDisplayName,
      rating: cleanRating,
      comment: cleanComment,
      createdAt: nowTs,
      updatedAt: nowTs,
    };
    await setDoc(reviewRef, payload);
    return {
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function deleteProductReview(reviewId: string): Promise<void> {
  const cleanId = reviewId.trim().slice(0, 128);
  const path = `product_reviews/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'product_reviews', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
    throw error;
  }
}

