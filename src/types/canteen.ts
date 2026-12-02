export type DefaultProductCategory =
  | 'grocery'
  | 'personal_care'
  | 'home_essentials'
  | 'electronics';

export type ProductCategory = DefaultProductCategory | (string & {});

export type UserRole = 'customer' | 'delivery_partner' | 'delivery' | 'admin' | 'owner';

export type EffectiveRole = 'customer' | 'delivery_partner' | 'admin' | 'owner';

export interface AdminPermissions {
  manageProducts: boolean;
  manageOrders: boolean;
  manageDeliveryPartners: boolean;
  manageStoreSettings: boolean;
  viewReports: boolean;
  verifyCod: boolean;
}

export const DEFAULT_ADMIN_PERMISSIONS: AdminPermissions = {
  manageProducts: true,
  manageOrders: true,
  manageDeliveryPartners: true,
  manageStoreSettings: false,
  viewReports: true,
  verifyCod: true,
};

export const FULL_OWNER_PERMISSIONS: AdminPermissions = {
  manageProducts: true,
  manageOrders: true,
  manageDeliveryPartners: true,
  manageStoreSettings: true,
  viewReports: true,
  verifyCod: true,
};

export type OrderStatus =
  | 'Broadcasted'
  | 'Assigned'
  | 'Preparing'
  | 'Picked Up'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled';

export type PaymentMethod =
  | 'Cash on Delivery (COD)'
  | 'UPI on Delivery';

export interface Product {
  id: string;
  name: string;
  hindiName: string;
  brand?: string;
  description?: string;
  category: ProductCategory;
  price: number;
  mrp: number;
  unit: string;
  stockQty?: number;
  image?: string;
  fallbackTone: 'amber' | 'emerald' | 'sky' | 'slate';
  inStock: boolean;
  featured?: boolean;
  popular?: boolean;
  updatedAt?: unknown;
}

export interface CategoryItem {
  id: string;
  label: string;
  shortLabel: string;
  description?: string;
  sortOrder: number;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface CouponItem {
  code: string;
  title: string;
  discountPercent: number;
  minOrderAmount: number;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export interface SavedAddress {
  id: string;
  label: string;
  contactName?: string;
  houseNumber?: string;
  locality: string;
  address: string;
  landmark: string;
  phone?: string;
  lat?: number;
  lng?: number;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  isOnline: boolean;
  isSuspended?: boolean;
  sessionRevokedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  phone: string;
  savedAddresses: SavedAddress[];
  wishlistIds?: string[];
  fcmToken?: string;
  updatedAt?: unknown;
}

export interface UserSessionRecord {
  id: string;
  uid: string;
  deviceLabel: string;
  userAgentShort: string;
  createdAt?: unknown;
  lastActiveAt?: unknown;
}

export interface AdminRecord {
  uid: string;
  email: string;
  displayName: string;
  permissions: AdminPermissions;
  isSuspended: boolean;
  invitedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DeliveryBoyProfile {
  uid: string;
  name: string;
  email?: string;
  phone: string;
  vehicleInfo?: string;
  isApproved: boolean;
  isSuspended?: boolean;
  isOnline: boolean;
  updatedAt?: unknown;
}

export interface StaffInvitation {
  id: string;
  email: string;
  targetRole: 'admin' | 'delivery_partner';
  displayName: string;
  phone?: string;
  vehicleInfo?: string;
  permissions?: AdminPermissions;
  status: 'pending' | 'accepted' | 'revoked';
  invitedByUid: string;
  invitedByEmail: string;
  acceptedByUid?: string | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OwnershipConfig {
  currentOwnerUid: string;
  currentOwnerEmail: string;
  currentOwnerName: string;
  previousOwnerUid: string | null;
  pendingTransferId?: string | null;
  lastTransferId?: string | null;
  transferredAt?: unknown;
  updatedAt?: unknown;
}

export type OwnershipTransferStatus =
  | 'pending_recipient'
  | 'completed'
  | 'cancelled'
  | 'declined';

export interface OwnershipTransferRequest {
  id: string;
  fromOwnerUid: string;
  fromOwnerEmail: string;
  toUserEmail: string;
  toUserUid: string | null;
  status: OwnershipTransferStatus;
  reason: string;
  reauthenticatedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  completedAt?: unknown;
}

export type CodCollectionStatus =
  | 'pending_collection'
  | 'collected_pending_verification'
  | 'verified_settled';

export interface CodCollectionRecord {
  orderId: string;
  customerId: string;
  deliveryPartnerId: string;
  deliveryPartnerName: string;
  expectedAmount: number;
  collectedAmount: number;
  status: CodCollectionStatus;
  notes?: string;
  collectedAt?: unknown;
  verifiedByUid?: string | null;
  verifiedByEmail?: string | null;
  verifiedAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: EffectiveRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt?: unknown;
}

export interface StoreSettings {
  storeName: string;
  isStoreOpen: boolean;
  deliveryFee: number;
  freeDeliveryThreshold: number;
  acceptTimeoutSeconds: number;
  maxDeliveryRadiusKm: number;
  canteenLat?: number;
  canteenLng?: number;
  serviceAreas?: string[];
  activeOfferTitle?: string;
  activeOfferCode?: string;
  activeOfferPercent?: number;
  updatedAt?: unknown;
}

export interface OrderItemSummary {
  productId: string;
  name: string;
  unit: string;
  price: number;
  quantity: number;
}

export interface OrderSummary {
  id: string;
  customerId: string;
  customerFirstName: string;
  locality: string;
  items: OrderItemSummary[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  discountAmount: number;
  total: number;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  assignedDeliveryBoyId: string | null;
  assignedDeliveryBoyName: string | null;
  timeoutEscalated: boolean;
  orderInstructions?: string;
  cancelReason?: string;
  customerRating?: number;
  customerReview?: string;
  ratedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderPrivateDeliveryDetails {
  orderId: string;
  customerId: string;
  customerName: string;
  phone: string;
  houseNumber?: string;
  address: string;
  locality: string;
  landmark: string;
  lat?: number;
  lng?: number;
  distanceKm?: number;
  createdAt?: unknown;
}

export interface ActiveDeliveryLocation {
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
  isActive: boolean;
  startedAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderTrackingPublic {
  orderId: string;
  customerId: string;
  status: OrderStatus;
  locality: string;
  itemCount: number;
  total: number;
  assignedRiderFirstName: string | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationItem {
  id: string;
  recipientUid: string;
  targetRole: UserRole;
  orderId: string;
  title: string;
  body: string;
  type:
    | 'new_order_broadcast'
    | 'order_taken'
    | 'order_status'
    | 'admin_timeout_alert'
    | 'security_alert';
  readBy: string[];
  createdAt?: unknown;
}

export interface CustomerAddress {
  customerName: string;
  phone: string;
  houseNumber?: string;
  address: string;
  locality: string;
  landmark: string;
  lat?: number;
  lng?: number;
  distanceKm?: number;
}

export const ORDER_FEEDBACK_TAGS = [
  'Fast Delivery',
  'Fresh Quality',
  'Polite Partner',
  'Great Packaging',
  'Accurate Items',
  'Good Pricing',
  'Late Delivery',
  'Damaged Item',
  'Missing Item',
] as const;

export type OrderFeedbackTag = (typeof ORDER_FEEDBACK_TAGS)[number];

export interface OrderFeedback {
  orderId: string;
  customerId: string;
  customerFirstName: string;
  locality: string;
  deliveryPartnerId: string | null;
  deliveryPartnerName: string | null;
  overallRating: number;
  deliveryRating: number;
  productQualityRating: number;
  tags: OrderFeedbackTag[];
  comment: string;
  adminResponse?: string;
  adminRespondedByEmail?: string;
  adminRespondedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductReview {
  id: string;
  productId: string;
  userId: string;
  userDisplayName: string;
  rating: number;
  comment: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

