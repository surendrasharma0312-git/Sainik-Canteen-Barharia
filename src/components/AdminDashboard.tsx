import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  CheckCircle2,
  Crown,
  Edit3,
  Eye,
  FolderPlus,
  Loader2,
  LogOut,
  MessageSquareHeart,
  MessageSquareText,
  Package,
  Plus,
  Radio,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  adminApproveOrUpdateDeliveryBoy,
  adminDeleteCategory,
  adminDeleteCoupon,
  adminDeleteProduct,
  adminReplyToOrderFeedback,
  adminSaveCategory,
  adminSaveCoupon,
  adminSaveProduct,
  adminSaveStoreSettings,
  adminSeedStarterCatalog,
  adminUpdateOrReassignOrder,
  adminUploadProductImage,
  adminVerifyCodSettlement,
  createStaffInvitation,
  fetchOrderPrivateDetails,
  formatFirestoreTime,
  revokeStaffInvitation,
  stopActiveDeliveryLocation,
  subscribeActiveDeliveryLocation,
  subscribeAllCodCollections,
  subscribeAllOrderFeedbackForAdmin,
  subscribeAllOrdersForAdmin,
  subscribeAllUsersForAdmin,
  subscribeDeliveryBoysForAdmin,
  subscribeDeliveryInvitationsForAdmin,
  subscribeStaffInvitationsForOwner,
} from '../services/canteenDataService';
import type {
  ActiveDeliveryLocation,
  CategoryItem,
  CodCollectionRecord,
  CouponItem,
  DeliveryBoyProfile,
  OrderFeedback,
  OrderPrivateDeliveryDetails,
  OrderStatus,
  OrderSummary,
  Product,
  ProductCategory,
  StaffInvitation,
  StoreSettings,
  UserProfile,
} from '../types/canteen';
import { LiveDeliveryTrackingMap } from './LiveDeliveryTrackingMap';
import { OwnerSecurityPanel } from './OwnerSecurityPanel';
import { ProductImage } from './ProductImage';

interface AdminDashboardProps {
  products: Product[];
  categories: CategoryItem[];
  coupons: CouponItem[];
  settings: StoreSettings;
  onPreviewStorefront?: () => void;
}

type AdminTab = 'orders' | 'products' | 'team' | 'settings' | 'reports' | 'owner_security';

interface AdminAiInsights {
  headline: string;
  summary: string;
  restockPriorities: Array<{ itemName: string; urgency: string; reason: string }>;
  localityInsights: string[];
  actionItems: string[];
}

const ALL_STATUSES: OrderStatus[] = [
  'Broadcasted',
  'Assigned',
  'Preparing',
  'Picked Up',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];

const EMPTY_PRODUCT_FORM: {
  id: string;
  name: string;
  hindiName: string;
  brand: string;
  description: string;
  category: ProductCategory;
  price: string;
  mrp: string;
  unit: string;
  stockQty: string;
  image: string;
  fallbackTone: Product['fallbackTone'];
  inStock: boolean;
  featured: boolean;
  popular: boolean;
} = {
  id: '',
  name: '',
  hindiName: '',
  brand: '',
  description: '',
  category: 'grocery',
  price: '',
  mrp: '',
  unit: '1 kg',
  stockQty: '50',
  image: '',
  fallbackTone: 'emerald',
  inStock: true,
  featured: false,
  popular: false,
};

export function AdminDashboard({
  products,
  categories,
  coupons,
  settings,
  onPreviewStorefront,
}: AdminDashboardProps) {
  const {
    firebaseUser,
    profile,
    isOwner,
    isAdmin,
    adminPermissions,
    effectiveRole,
    signOutUser,
  } = useAuth();

  const availableTabs = useMemo(() => {
    const tabs: { id: AdminTab; label: string; icon: typeof Truck }[] = [];
    if (adminPermissions.manageOrders) {
      tabs.push({ id: 'orders', label: 'Orders', icon: Truck });
    }
    if (adminPermissions.manageProducts) {
      tabs.push({ id: 'products', label: 'Catalog', icon: Package });
    }
    if (adminPermissions.manageDeliveryPartners) {
      tabs.push({ id: 'team', label: 'Delivery Fleet', icon: Users });
    }
    if (adminPermissions.manageStoreSettings) {
      tabs.push({ id: 'settings', label: 'Store & Coupons', icon: Settings });
    }
    if (adminPermissions.viewReports || adminPermissions.verifyCod) {
      tabs.push({ id: 'reports', label: 'COD & Reports', icon: BarChart3 });
    }
    if (isOwner) {
      tabs.push({ id: 'owner_security', label: 'Owner Security', icon: Crown });
    }
    return tabs;
  }, [adminPermissions, isOwner]);

  const [tab, setTab] = useState<AdminTab>(() => availableTabs[0]?.id || 'orders');
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [riders, setRiders] = useState<DeliveryBoyProfile[]>([]);
  const [codRecords, setCodRecords] = useState<CodCollectionRecord[]>([]);
  const [orderFeedbackList, setOrderFeedbackList] = useState<OrderFeedback[]>([]);
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | 'low' | 'pending_reply' | 'five_star'>('all');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingOrderId, setReplyingOrderId] = useState<string | null>(null);
  const [deliveryInvites, setDeliveryInvites] = useState<StaffInvitation[]>([]);

  const [statusFilter, setStatusFilter] = useState<'all' | 'timeout' | OrderStatus>('all');
  const [privateDetails, setPrivateDetails] = useState<
    Record<string, OrderPrivateDeliveryDetails>
  >({});
  const [loadingPiiId, setLoadingPiiId] = useState<string | null>(null);
  const [monitoredOrderId, setMonitoredOrderId] = useState<string | null>(null);
  const [monitoredLocation, setMonitoredLocation] =
    useState<ActiveDeliveryLocation | null>(null);
  const [stoppingTrackingId, setStoppingTrackingId] = useState<string | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'emerald' | 'rose';
    text: string;
  } | null>(null);

  // Product editor state
  const [prodForm, setProdForm] = useState(EMPTY_PRODUCT_FORM);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [aiAutofilling, setAiAutofilling] = useState(false);

  // Admin AI Store Operations Copilot state (strictly PII-free)
  const [aiInsights, setAiInsights] = useState<AdminAiInsights | null>(null);
  const [aiInsightsLoading, setAiInsightsLoading] = useState(false);
  const [aiInsightsError, setAiInsightsError] = useState<string | null>(null);

  // Dynamic Category Form
  const [catLabel, setCatLabel] = useState('');
  const [catShort, setCatShort] = useState('');
  const [catDesc, setCatDesc] = useState('');

  // Dynamic Coupon Form
  const [couponCode, setCouponCode] = useState('');
  const [couponTitle, setCouponTitle] = useState('');
  const [couponPct, setCouponPct] = useState('5');
  const [couponMin, setCouponMin] = useState('299');

  // Delivery Partner Invite Form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [inviteVehicle, setInviteVehicle] = useState('Delivery Bike');

  // Direct UID Approval fallback form
  const [riderUid, setRiderUid] = useState('');
  const [riderName, setRiderName] = useState('');
  const [riderPhone, setRiderPhone] = useState('');
  const [riderVehicle, setRiderVehicle] = useState('Delivery Scooter');

  // Store settings form state
  const [settingsForm, setSettingsForm] = useState({
    storeName: settings.storeName,
    isStoreOpen: settings.isStoreOpen,
    deliveryFee: String(settings.deliveryFee),
    freeDeliveryThreshold: String(settings.freeDeliveryThreshold),
    acceptTimeoutSeconds: String(settings.acceptTimeoutSeconds),
    maxDeliveryRadiusKm: String(settings.maxDeliveryRadiusKm ?? 5),
    activeOfferTitle: settings.activeOfferTitle || '',
    activeOfferCode: settings.activeOfferCode || '',
    activeOfferPercent: String(settings.activeOfferPercent ?? 0),
  });

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.id === tab)) {
      setTab(availableTabs[0].id);
    }
  }, [availableTabs, tab]);

  // Subscribe to ephemeral live delivery location ONLY for the selected Out for Delivery order
  useEffect(() => {
    if (!monitoredOrderId || !adminPermissions.manageOrders) {
      setMonitoredLocation(null);
      return;
    }
    const target = orders.find((o) => o.id === monitoredOrderId);
    if (!target || target.status !== 'Out for Delivery') {
      setMonitoredOrderId(null);
      setMonitoredLocation(null);
      return;
    }
    const unsub = subscribeActiveDeliveryLocation(monitoredOrderId, setMonitoredLocation);
    return () => unsub();
  }, [monitoredOrderId, orders, adminPermissions.manageOrders]);

  useEffect(() => {
    setSettingsForm({
      storeName: settings.storeName,
      isStoreOpen: settings.isStoreOpen,
      deliveryFee: String(settings.deliveryFee),
      freeDeliveryThreshold: String(settings.freeDeliveryThreshold),
      acceptTimeoutSeconds: String(settings.acceptTimeoutSeconds),
      maxDeliveryRadiusKm: String(settings.maxDeliveryRadiusKm ?? 5),
      activeOfferTitle: settings.activeOfferTitle || '',
      activeOfferCode: settings.activeOfferCode || '',
      activeOfferPercent: String(settings.activeOfferPercent ?? 0),
    });
  }, [settings]);

  useEffect(() => {
    if (!isAdmin) return;
    const unsubs: (() => void)[] = [];
    if (adminPermissions.manageOrders || adminPermissions.viewReports) {
      unsubs.push(subscribeAllOrdersForAdmin(setOrders));
      unsubs.push(subscribeAllOrderFeedbackForAdmin(setOrderFeedbackList));
    }
    unsubs.push(subscribeAllUsersForAdmin(setUsers));
    unsubs.push(subscribeDeliveryBoysForAdmin(setRiders));
    if (adminPermissions.verifyCod || adminPermissions.viewReports) {
      unsubs.push(subscribeAllCodCollections(setCodRecords));
    }
    if (isOwner) {
      unsubs.push(
        subscribeStaffInvitationsForOwner((all) =>
          setDeliveryInvites(all.filter((i) => i.targetRole === 'delivery_partner')),
        ),
      );
    } else if (adminPermissions.manageDeliveryPartners) {
      unsubs.push(subscribeDeliveryInvitationsForAdmin(setDeliveryInvites));
    }
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [isAdmin, isOwner, adminPermissions]);

  const approvedRiders = useMemo(
    () => riders.filter((r) => r.isApproved && !r.isSuspended),
    [riders],
  );
  const onlineRidersCount = useMemo(
    () => approvedRiders.filter((r) => r.isOnline).length,
    [approvedRiders],
  );
  const timeoutAlerts = useMemo(
    () => orders.filter((o) => o.status === 'Broadcasted' && o.timeoutEscalated),
    [orders],
  );
  const deliveredRevenue = useMemo(
    () =>
      orders
        .filter((o) => o.status === 'Delivered')
        .reduce((sum, o) => sum + o.total, 0),
    [orders],
  );
  const totalActiveOrders = useMemo(
    () =>
      orders.filter((o) => o.status !== 'Delivered' && o.status !== 'Cancelled')
        .length,
    [orders],
  );

  const codMap = useMemo(() => {
    const map: Record<string, CodCollectionRecord> = {};
    for (const c of codRecords) map[c.orderId] = c;
    return map;
  }, [codRecords]);

  const codSummary = useMemo(() => {
    const settled = codRecords
      .filter((c) => c.status === 'verified_settled')
      .reduce((s, c) => s + c.collectedAmount, 0);
    const pendingVerify = codRecords
      .filter((c) => c.status === 'collected_pending_verification')
      .reduce((s, c) => s + c.collectedAmount, 0);
    return { settled, pendingVerify };
  }, [codRecords]);

  const feedbackSummary = useMemo(() => {
    const count = orderFeedbackList.length;
    if (count === 0) {
      return {
        count: 0,
        avgOverall: 0,
        avgDelivery: 0,
        avgProduct: 0,
        pendingReplyCount: 0,
        lowRatingCount: 0,
      };
    }
    const overallSum = orderFeedbackList.reduce((s, f) => s + f.overallRating, 0);
    const deliverySum = orderFeedbackList.reduce((s, f) => s + f.deliveryRating, 0);
    const productSum = orderFeedbackList.reduce((s, f) => s + f.productQualityRating, 0);
    return {
      count,
      avgOverall: Number((overallSum / count).toFixed(1)),
      avgDelivery: Number((deliverySum / count).toFixed(1)),
      avgProduct: Number((productSum / count).toFixed(1)),
      pendingReplyCount: orderFeedbackList.filter((f) => !f.adminResponse).length,
      lowRatingCount: orderFeedbackList.filter((f) => f.overallRating <= 3).length,
    };
  }, [orderFeedbackList]);

  const visibleFeedbackList = useMemo(() => {
    if (feedbackFilter === 'low') {
      return orderFeedbackList.filter((f) => f.overallRating <= 3);
    }
    if (feedbackFilter === 'pending_reply') {
      return orderFeedbackList.filter((f) => !f.adminResponse);
    }
    if (feedbackFilter === 'five_star') {
      return orderFeedbackList.filter((f) => f.overallRating === 5);
    }
    return orderFeedbackList;
  }, [orderFeedbackList, feedbackFilter]);

  const filteredOrders = useMemo(() => {
    if (statusFilter === 'all') return orders;
    if (statusFilter === 'timeout') {
      return orders.filter((o) => o.status === 'Broadcasted' && o.timeoutEscalated);
    }
    return orders.filter((o) => o.status === statusFilter);
  }, [orders, statusFilter]);

  const handleLoadOrderPii = async (orderId: string) => {
    if (privateDetails[orderId]) return;
    setLoadingPiiId(orderId);
    try {
      const pii = await fetchOrderPrivateDetails(orderId);
      if (pii) {
        setPrivateDetails((prev) => ({ ...prev, [orderId]: pii }));
      }
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to fetch order address.',
      });
    } finally {
      setLoadingPiiId(null);
    }
  };

  const handleOrderUpdate = async (
    order: OrderSummary,
    updates: {
      status?: OrderStatus;
      assignedDeliveryBoyId?: string | null;
      assignedDeliveryBoyName?: string | null;
      cancelReason?: string;
    },
  ) => {
    setBusyMessage(`Updating ${order.id}...`);
    setFeedback(null);
    try {
      await adminUpdateOrReassignOrder(order, updates);
      setFeedback({ tone: 'emerald', text: `Order ${order.id} updated.` });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Failed to update order.',
      });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleProductImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    setFeedback(null);
    try {
      const url = await adminUploadProductImage(
        file,
        prodForm.id || prodForm.name || 'item',
      );
      setProdForm((prev) => ({ ...prev, image: url }));
      setFeedback({ tone: 'emerald', text: 'Product image uploaded to Firebase Storage.' });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? `Storage upload failed: ${err.message}` : 'Upload failed.',
      });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleAiAutofillProduct = async (photoFile?: File) => {
    const hint = prodForm.name.trim() || prodForm.brand.trim();
    if (!hint && !photoFile) {
      setFeedback({
        tone: 'rose',
        text: 'Type a product name (e.g. "Fortune Mustard Oil 1L") or pick a product photo for AI auto-fill.',
      });
      return;
    }

    setAiAutofilling(true);
    setFeedback(null);
    try {
      let imageBase64: string | undefined;
      let mimeType: string | undefined;

      if (photoFile) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read selected image.'));
          reader.readAsDataURL(photoFile);
        });
        const idx = dataUrl.indexOf(',');
        imageBase64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
        mimeType = photoFile.type || 'image/jpeg';
      }

      const res = await fetch('/api/gemini/admin/product-autofill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hint,
          imageBase64,
          mimeType,
          categories: categories.map((c) => ({ id: c.id, label: c.label })),
        }),
      });

      const data = (await res.json()) as {
        name?: string;
        hindiName?: string;
        brand?: string;
        category?: string;
        unit?: string;
        description?: string;
        suggestedMrp?: number;
        suggestedPrice?: number;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'AI product auto-fill failed.');
      }

      const validCategory = categories.some((c) => c.id === data.category)
        ? (data.category as ProductCategory)
        : prodForm.category;

      setProdForm((prev) => ({
        ...prev,
        name: data.name || prev.name,
        hindiName: data.hindiName || prev.hindiName,
        brand: data.brand || prev.brand,
        category: validCategory,
        unit: data.unit || prev.unit,
        description: data.description || prev.description,
        mrp:
          prev.mrp || !data.suggestedMrp
            ? prev.mrp
            : String(Math.max(1, Math.round(data.suggestedMrp))),
        price:
          prev.price || !data.suggestedPrice
            ? prev.price
            : String(Math.max(1, Math.round(data.suggestedPrice))),
      }));

      setFeedback({
        tone: 'emerald',
        text: 'Gemini AI populated English/Hindi names, brand, pack unit, description & price suggestions. Review before saving.',
      });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to auto-fill product details.',
      });
    } finally {
      setAiAutofilling(false);
    }
  };

  const handleGenerateBusinessInsights = async () => {
    setAiInsightsLoading(true);
    setAiInsightsError(null);
    try {
      // Strictly PII-free aggregated operational metrics only
      const statusBreakdown: Record<string, number> = {};
      const itemSales = new Map<string, number>();
      const localityCounts = new Map<string, number>();

      for (const order of orders) {
        statusBreakdown[order.status] = (statusBreakdown[order.status] || 0) + 1;
        if (order.locality) {
          localityCounts.set(order.locality, (localityCounts.get(order.locality) || 0) + 1);
        }
        if (order.status !== 'Cancelled') {
          for (const item of order.items) {
            itemSales.set(item.name, (itemSales.get(item.name) || 0) + item.quantity);
          }
        }
      }

      const topOrderedItems = Array.from(itemSales.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, unitsSold]) => ({ name, unitsSold }));

      const localityDemand = Array.from(localityCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([locality, count]) => ({ locality, orders: count }));

      const lowStockPayload = products
        .filter((p) => !p.inStock || (typeof p.stockQty === 'number' && p.stockQty <= 10))
        .slice(0, 12)
        .map((p) => ({
          name: p.name,
          stockQty: typeof p.stockQty === 'number' ? p.stockQty : 0,
          inStock: p.inStock,
        }));

      const res = await fetch('/api/gemini/admin/business-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          metrics: {
            totalOrders: orders.length,
            statusBreakdown,
            deliveredRevenueInr: deliveredRevenue,
            codPendingInr: codSummary.pendingVerify,
            codSettledInr: codSummary.settled,
            totalProducts: products.length,
            lowStockItems: lowStockPayload,
            topOrderedItems,
            localityDemand,
            onlineRiders: onlineRidersCount,
            totalApprovedRiders: approvedRiders.length,
          },
        }),
      });

      const data = (await res.json()) as AdminAiInsights & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate AI operations briefing.');
      }

      setAiInsights({
        headline: data.headline,
        summary: data.summary,
        restockPriorities: data.restockPriorities || [],
        localityInsights: data.localityInsights || [],
        actionItems: data.actionItems || [],
      });
    } catch (err) {
      setAiInsightsError(
        err instanceof Error ? err.message : 'Unable to generate AI store insights.',
      );
    } finally {
      setAiInsightsLoading(false);
    }
  };

  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!prodForm.name.trim() || !prodForm.price || !prodForm.mrp) {
      setFeedback({ tone: 'rose', text: 'Product name, price, and MRP are required.' });
      return;
    }
    setBusyMessage('Saving product...');
    setFeedback(null);
    try {
      await adminSaveProduct({
        id: prodForm.id || `prod_${Date.now()}`,
        name: prodForm.name.trim(),
        hindiName: prodForm.hindiName.trim(),
        brand: prodForm.brand.trim() || undefined,
        description: prodForm.description.trim() || undefined,
        category: prodForm.category,
        price: Number(prodForm.price),
        mrp: Number(prodForm.mrp),
        unit: prodForm.unit.trim() || '1 Unit',
        stockQty: Number(prodForm.stockQty) || 0,
        image: prodForm.image.trim() || undefined,
        fallbackTone: prodForm.fallbackTone,
        inStock: prodForm.inStock,
        featured: prodForm.featured,
        popular: prodForm.popular,
      });
      setProdForm(EMPTY_PRODUCT_FORM);
      setFeedback({ tone: 'emerald', text: 'Product saved to live catalog.' });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to save product.',
      });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (catLabel.trim().length < 2) {
      setFeedback({ tone: 'rose', text: 'Category label must be at least 2 characters.' });
      return;
    }
    setBusyMessage('Saving category...');
    setFeedback(null);
    try {
      await adminSaveCategory({
        id: catLabel.trim(),
        label: catLabel.trim(),
        shortLabel: catShort.trim() || catLabel.trim(),
        description: catDesc.trim() || undefined,
        sortOrder: categories.length + 1,
        isActive: true,
      });
      setCatLabel('');
      setCatShort('');
      setCatDesc('');
      setFeedback({ tone: 'emerald', text: 'Category published to live storefront.' });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to save category.',
      });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveCoupon = async (e: FormEvent) => {
    e.preventDefault();
    if (couponCode.trim().length < 2 || couponTitle.trim().length < 2) {
      setFeedback({ tone: 'rose', text: 'Enter a coupon code and title.' });
      return;
    }
    setBusyMessage('Saving coupon...');
    setFeedback(null);
    try {
      await adminSaveCoupon({
        code: couponCode.trim().toUpperCase(),
        title: couponTitle.trim(),
        discountPercent: Number(couponPct) || 5,
        minOrderAmount: Number(couponMin) || 0,
        isActive: true,
      });
      setCouponCode('');
      setCouponTitle('');
      setFeedback({ tone: 'emerald', text: 'Promotional coupon saved.' });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to save coupon.',
      });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleInviteDeliveryPartner = async (e: FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !firebaseUser.email) return;
    if (!inviteEmail.includes('@') || inviteName.trim().length < 2) {
      setFeedback({ tone: 'rose', text: 'Enter a valid email and full name for the Delivery Partner.' });
      return;
    }
    setBusyMessage('Creating controlled Delivery Partner invite...');
    setFeedback(null);
    try {
      await createStaffInvitation({
        email: inviteEmail.trim().toLowerCase(),
        targetRole: 'delivery_partner',
        displayName: inviteName.trim(),
        phone: invitePhone.replace(/\D/g, '').slice(0, 10),
        vehicleInfo: inviteVehicle.trim() || 'Two-Wheeler',
        invitedByUid: firebaseUser.uid,
        invitedByEmail: firebaseUser.email,
        actorRole: effectiveRole,
      });
      setInviteEmail('');
      setInviteName('');
      setInvitePhone('');
      setFeedback({
        tone: 'emerald',
        text: 'Delivery Partner invitation created. Once they sign in with Google and accept in Account, their Delivery Dashboard activates automatically.',
      });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to invite delivery partner.',
      });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveRider = async (e: FormEvent) => {
    e.preventDefault();
    if (!riderUid.trim() || !riderName.trim()) {
      setFeedback({ tone: 'rose', text: 'Rider UID and Name are required.' });
      return;
    }
    setBusyMessage('Approving delivery partner...');
    setFeedback(null);
    try {
      await adminApproveOrUpdateDeliveryBoy({
        uid: riderUid.trim(),
        name: riderName.trim(),
        phone: riderPhone.trim(),
        vehicleInfo: riderVehicle.trim(),
        isApproved: true,
        isSuspended: false,
        isOnline: false,
      });
      setRiderUid('');
      setRiderName('');
      setRiderPhone('');
      setFeedback({ tone: 'emerald', text: 'Delivery partner approved.' });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to approve delivery partner.',
      });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const parsedRadius = Number(settingsForm.maxDeliveryRadiusKm.trim());
    if (!Number.isFinite(parsedRadius) || parsedRadius < 0.5 || parsedRadius > 100) {
      setFeedback({
        tone: 'rose',
        text: 'Maximum Delivery Radius must be a positive number between 0.5 and 100 KM.',
      });
      return;
    }

    setBusyMessage('Saving store & delivery radius settings...');
    try {
      await adminSaveStoreSettings({
        storeName: settingsForm.storeName.trim() || 'Sainik Canteen Barharia',
        isStoreOpen: settingsForm.isStoreOpen,
        deliveryFee: Number(settingsForm.deliveryFee) || 0,
        freeDeliveryThreshold: Number(settingsForm.freeDeliveryThreshold) || 0,
        acceptTimeoutSeconds: Number(settingsForm.acceptTimeoutSeconds) || 120,
        maxDeliveryRadiusKm: Number(parsedRadius.toFixed(2)),
        canteenLat: settings.canteenLat ?? 26.2784,
        canteenLng: settings.canteenLng ?? 84.4267,
        activeOfferTitle: settingsForm.activeOfferTitle.trim() || undefined,
        activeOfferCode: settingsForm.activeOfferCode.trim().toUpperCase() || undefined,
        activeOfferPercent: Number(settingsForm.activeOfferPercent) || 0,
      });
      setFeedback({
        tone: 'emerald',
        text: `Store settings updated live. Maximum Delivery Radius is now ${Number(parsedRadius.toFixed(2))} KM.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'rose',
        text: err instanceof Error ? err.message : 'Unable to save store settings.',
      });
    } finally {
      setBusyMessage(null);
    }
  };

  const lowStockProducts = useMemo(
    () =>
      products.filter(
        (p) => !p.inStock || (typeof p.stockQty === 'number' && p.stockQty <= 10),
      ),
    [products],
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-10">
      {/* DEDICATED OWNER / ADMIN WORKSPACE HEADER */}
      <header className="sticky top-0 z-30 bg-slate-900 text-white border-b border-slate-800 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-emerald-600 flex items-center justify-center shrink-0">
              {isOwner ? (
                <Crown className="h-5 w-5 text-amber-300" />
              ) : (
                <ShieldCheck className="h-5 w-5 text-white" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold truncate">
                Sainik Canteen · {isOwner ? 'Owner Super Admin' : 'Admin Console'}
              </p>
              <p className="text-[11px] text-slate-300 truncate">
                {profile?.displayName || firebaseUser?.email} · Barharia, Siwan
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onPreviewStorefront && (
              <button
                type="button"
                onClick={onPreviewStorefront}
                className="min-h-9 px-3 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Store className="h-3.5 w-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Preview Customer App</span>
                <span className="sm:hidden">Store</span>
              </button>
            )}
            <button
              type="button"
              onClick={signOutUser}
              className="min-h-9 px-3 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        {/* KPI HEADER STRIP */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-semibold text-slate-500">Total Orders</p>
            <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">{orders.length}</p>
            <p className="text-[11px] text-emerald-700 font-medium mt-0.5">
              {totalActiveOrders} active
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-semibold text-slate-500">Delivered Sales</p>
            <p className="text-2xl font-bold text-emerald-800 tabular-nums mt-1">
              ₹{deliveredRevenue}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              COD Settled: ₹{codSummary.settled}
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-semibold text-slate-500">Catalog Products</p>
            <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
              {products.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {categories.length} categories · {lowStockProducts.length} low stock
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-[11px] font-semibold text-slate-500">Delivery Fleet</p>
            <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
              {onlineRidersCount}/{approvedRiders.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Online / Approved</p>
          </div>

          <div
            className={`rounded-2xl border p-4 col-span-2 lg:col-span-1 ${
              timeoutAlerts.length > 0 || codSummary.pendingVerify > 0
                ? 'bg-amber-50 border-amber-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <p className="text-[11px] font-semibold text-slate-600">Action Alerts</p>
            <p className="text-2xl font-bold text-amber-900 tabular-nums mt-1">
              {timeoutAlerts.length}
            </p>
            <p className="text-[11px] text-amber-800 mt-0.5">
              Unverified COD: ₹{codSummary.pendingVerify}
            </p>
          </div>
        </div>

        {/* FEEDBACK / BUSY STRIP */}
        {(feedback || busyMessage) && (
          <div
            className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              busyMessage
                ? 'bg-slate-100 border-slate-200 text-slate-700'
                : feedback?.tone === 'emerald'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
            role="status"
          >
            {busyMessage ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{busyMessage}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{feedback?.text}</span>
              </>
            )}
          </div>
        )}

        {/* PERMISSION-SCOPED NAVIGATION TABS */}
        <div className="flex flex-wrap items-center gap-2">
          {availableTabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                  active
                    ? item.id === 'owner_security'
                      ? 'bg-slate-900 text-amber-300 border-slate-900'
                      : 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: ORDERS & DISPATCH */}
        {tab === 'orders' && adminPermissions.manageOrders && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'timeout', label: `Timeout Alerts (${timeoutAlerts.length})` },
                  { id: 'Broadcasted', label: 'Broadcasted' },
                  { id: 'Assigned', label: 'Assigned' },
                  { id: 'Preparing', label: 'Preparing' },
                  { id: 'Out for Delivery', label: 'Out for Delivery' },
                  { id: 'Delivered', label: 'Delivered' },
                  { id: 'Cancelled', label: 'Cancelled' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    statusFilter === f.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredOrders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                No orders match this filter.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOrders.map((order) => {
                  const pii = privateDetails[order.id];
                  return (
                    <article
                      key={order.id}
                      className={`bg-white rounded-2xl border p-4 sm:p-5 space-y-3 ${
                        order.status === 'Broadcasted' && order.timeoutEscalated
                          ? 'border-amber-400 bg-amber-50/30'
                          : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900">
                              {order.id}
                            </span>
                            <span className="text-xs font-semibold text-emerald-800">
                              · {order.status}
                            </span>
                            {typeof order.customerRating === 'number' && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
                                <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                                <span>{order.customerRating}/5</span>
                              </span>
                            )}
                            {order.status === 'Broadcasted' && order.timeoutEscalated && (
                              <span className="text-xs font-bold text-amber-800 inline-flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Needs Assignment
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {order.customerFirstName} · {order.locality} · {order.paymentMethod} ·{' '}
                            {formatFirestoreTime(order.createdAt)}
                          </p>
                        </div>
                        <p className="text-base font-bold text-slate-900 tabular-nums">
                          ₹{order.total} ({order.itemCount} items)
                        </p>
                      </div>

                      <p className="text-xs text-slate-600">
                        {order.items.map((i) => `${i.name} ×${i.quantity}`).join(' · ')}
                      </p>

                      {order.orderInstructions && (
                        <div className="text-xs text-amber-950 bg-amber-50/80 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                          <MessageSquareText className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                          <span className="break-words">
                            <strong>Order Instructions:</strong> {order.orderInstructions}
                          </span>
                        </div>
                      )}

                      {order.customerReview && (
                        <p className="text-xs text-emerald-950 bg-emerald-50/60 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                          Customer Review: “{order.customerReview}”
                        </p>
                      )}

                      {order.cancelReason && (
                        <p className="text-xs text-rose-700 font-medium">
                          Cancellation reason: {order.cancelReason}
                        </p>
                      )}

                      {pii ? (
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-0.5">
                          <p className="font-semibold text-slate-900">
                            {pii.customerName} · +91 {pii.phone}
                          </p>
                          <p>
                            {pii.houseNumber ? `${pii.houseNumber}, ` : ''}
                            {pii.address}, {pii.locality} (Near {pii.landmark})
                          </p>
                          {typeof pii.lat === 'number' && typeof pii.lng === 'number' && (
                            <p className="text-[11px] font-mono text-emerald-800">
                              Saved Pin: {pii.lat.toFixed(5)}, {pii.lng.toFixed(5)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleLoadOrderPii(order.id)}
                          className="text-xs font-semibold text-emerald-800 hover:underline inline-flex items-center gap-1"
                        >
                          {loadingPiiId === order.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                          <span>View Protected Customer Address &amp; Phone</span>
                        </button>
                      )}

                      {order.status === 'Out for Delivery' && (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const nextId = monitoredOrderId === order.id ? null : order.id;
                                setMonitoredOrderId(nextId);
                                if (nextId && !privateDetails[order.id]) {
                                  void handleLoadOrderPii(order.id);
                                }
                              }}
                              className="min-h-9 px-3 py-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <Radio className="w-3.5 h-3.5 text-emerald-700 animate-pulse" />
                              <span>
                                {monitoredOrderId === order.id
                                  ? 'Hide Live Delivery Monitor'
                                  : 'Monitor Live Delivery'}
                              </span>
                            </button>
                          </div>

                          {monitoredOrderId === order.id && (
                            <LiveDeliveryTrackingMap
                              order={order}
                              activeLocation={monitoredLocation}
                              destinationCoords={
                                pii && typeof pii.lat === 'number' && typeof pii.lng === 'number'
                                  ? { lat: pii.lat, lng: pii.lng }
                                  : null
                              }
                              destinationLabel={
                                pii ? `${pii.locality} (${pii.landmark})` : order.locality
                              }
                              isAdminView
                              stoppingTracking={stoppingTrackingId === order.id}
                              onAdminStopTracking={async () => {
                                if (!firebaseUser?.email) return;
                                setStoppingTrackingId(order.id);
                                try {
                                  await stopActiveDeliveryLocation(order.id, {
                                    uid: firebaseUser.uid,
                                    email: firebaseUser.email,
                                    role: effectiveRole,
                                    reason: `Admin force-terminated active live tracking session for order ${order.id}.`,
                                  });
                                  setMonitoredLocation(null);
                                  setFeedback({
                                    tone: 'emerald',
                                    text: `Live GPS tracking session terminated for order ${order.id}.`,
                                  });
                                } finally {
                                  setStoppingTrackingId(null);
                                }
                              }}
                            />
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            Assign / Reassign Delivery Partner
                          </label>
                          <select
                            value={order.assignedDeliveryBoyId || ''}
                            onChange={(e) => {
                              const selectedUid = e.target.value;
                              if (!selectedUid) {
                                void handleOrderUpdate(order, {
                                  status: 'Broadcasted',
                                  assignedDeliveryBoyId: null,
                                  assignedDeliveryBoyName: null,
                                });
                                return;
                              }
                              const rider = approvedRiders.find((r) => r.uid === selectedUid);
                              void handleOrderUpdate(order, {
                                status:
                                  order.status === 'Broadcasted' ? 'Assigned' : order.status,
                                assignedDeliveryBoyId: selectedUid,
                                assignedDeliveryBoyName: rider?.name || 'Delivery Partner',
                              });
                            }}
                            className="w-full min-h-[40px] px-3 py-1.5 text-xs rounded-xl border border-slate-300 bg-white"
                          >
                            <option value="">Unassigned (Broadcasted)</option>
                            {approvedRiders.map((r) => (
                              <option key={r.uid} value={r.uid}>
                                {r.name} {r.isOnline ? '(Online)' : '(Offline)'}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            Order Status
                          </label>
                          <select
                            value={order.status}
                            onChange={(e) => {
                              const nextSt = e.target.value as OrderStatus;
                              void handleOrderUpdate(order, {
                                status: nextSt,
                                cancelReason:
                                  nextSt === 'Cancelled'
                                    ? 'Cancelled by Sainik Canteen Barharia Admin'
                                    : undefined,
                              });
                            }}
                            className="w-full min-h-[40px] px-3 py-1.5 text-xs rounded-xl border border-slate-300 bg-white"
                          >
                            {ALL_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: PRODUCTS & DYNAMIC CATEGORIES */}
        {tab === 'products' && adminPermissions.manageProducts && (
          <div className="space-y-5">
            {products.length === 0 && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-emerald-950">
                  <p className="font-bold">Firestore Catalog is Empty</p>
                  <p className="mt-0.5">
                    Seed starter products, categories, coupons, and Barharia store settings in one click.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setBusyMessage('Seeding Barharia catalog...');
                    try {
                      await adminSeedStarterCatalog();
                      setFeedback({ tone: 'emerald', text: 'Starter catalog, categories & coupons seeded.' });
                    } finally {
                      setBusyMessage(null);
                    }
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Seed Starter Catalog</span>
                </button>
              </div>
            )}

            {/* Dynamic Category Manager */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-emerald-700" />
                Dynamic Store Categories ({categories.length})
              </h2>
              <form
                onSubmit={(e) => void handleSaveCategory(e)}
                className="grid grid-cols-1 sm:grid-cols-4 gap-2.5"
              >
                <input
                  type="text"
                  placeholder="Category Name (e.g. Dairy & Bakery)"
                  value={catLabel}
                  onChange={(e) => setCatLabel(e.target.value)}
                  className="min-h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <input
                  type="text"
                  placeholder="Short Tab Label (e.g. Dairy)"
                  value={catShort}
                  onChange={(e) => setCatShort(e.target.value)}
                  className="min-h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <input
                  type="text"
                  placeholder="Short Description"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  className="min-h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <button
                  type="submit"
                  className="min-h-10 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                >
                  Add Category
                </button>
              </form>
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs flex items-center gap-2"
                  >
                    <span className="font-bold text-slate-800">{c.label}</span>
                    <span className="text-[11px] font-mono text-slate-400">({c.id})</span>
                    {!['grocery', 'personal_care', 'home_essentials', 'electronics'].includes(c.id) && (
                      <button
                        type="button"
                        onClick={() => void adminDeleteCategory(c.id)}
                        className="text-rose-600 hover:text-rose-800"
                        aria-label={`Delete ${c.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Add / Edit Product Form */}
            <form
              onSubmit={(e) => void handleSaveProduct(e)}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  {prodForm.id ? 'Edit Product' : 'Add New Product'}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={aiAutofilling}
                    onClick={() => void handleAiAutofillProduct()}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    title="Type a product name first, then auto-fill Hindi name, brand, unit & description"
                  >
                    {aiAutofilling ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                    )}
                    <span>{aiAutofilling ? 'Generating...' : 'AI Auto-Fill from Name'}</span>
                  </button>
                  <label className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                    <span>AI Scan Pack Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={aiAutofilling}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void handleAiAutofillProduct(file);
                      }}
                      className="hidden"
                    />
                  </label>
                  {prodForm.id && (
                    <button
                      type="button"
                      onClick={() => setProdForm(EMPTY_PRODUCT_FORM)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  placeholder="Product Name *"
                  value={prodForm.name}
                  onChange={(e) => setProdForm((p) => ({ ...p, name: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Hindi Name (e.g. अरहर दाल)"
                  value={prodForm.hindiName}
                  onChange={(e) => setProdForm((p) => ({ ...p, hindiName: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Brand (e.g. Fortune, Bajaj)"
                  value={prodForm.brand}
                  onChange={(e) => setProdForm((p) => ({ ...p, brand: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <select
                  value={prodForm.category}
                  onChange={(e) =>
                    setProdForm((p) => ({ ...p, category: e.target.value as ProductCategory }))
                  }
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  placeholder="Selling Price (₹) *"
                  value={prodForm.price}
                  onChange={(e) => setProdForm((p) => ({ ...p, price: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="MRP (₹) *"
                  value={prodForm.mrp}
                  onChange={(e) => setProdForm((p) => ({ ...p, mrp: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Pack Size (e.g. 5 kg, 1 L)"
                  value={prodForm.unit}
                  onChange={(e) => setProdForm((p) => ({ ...p, unit: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Stock Qty"
                  value={prodForm.stockQty}
                  onChange={(e) => setProdForm((p) => ({ ...p, stockQty: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
              </div>

              <textarea
                rows={2}
                placeholder="Product description shown on product detail view..."
                value={prodForm.description}
                onChange={(e) => setProdForm((p) => ({ ...p, description: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <input
                  type="text"
                  placeholder="Image URL or upload file via Firebase Storage →"
                  value={prodForm.image}
                  onChange={(e) => setProdForm((p) => ({ ...p, image: e.target.value }))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <label className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-2 cursor-pointer">
                  {uploadingImage ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4 text-emerald-700" />
                  )}
                  <span>{uploadingImage ? 'Uploading...' : 'Upload Product Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleProductImageUpload(e)}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prodForm.inStock}
                      onChange={(e) => setProdForm((p) => ({ ...p, inStock: e.target.checked }))}
                      className="w-4 h-4 accent-emerald-700"
                    />
                    <span>In Stock</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prodForm.featured}
                      onChange={(e) => setProdForm((p) => ({ ...p, featured: e.target.checked }))}
                      className="w-4 h-4 accent-emerald-700"
                    />
                    <span>Featured</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prodForm.popular}
                      onChange={(e) => setProdForm((p) => ({ ...p, popular: e.target.checked }))}
                      className="w-4 h-4 accent-emerald-700"
                    />
                    <span>Popular</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setBusyMessage('Restoring starter catalog...');
                      try {
                        await adminSeedStarterCatalog();
                        setFeedback({ tone: 'emerald', text: 'Starter catalog synced to Firestore.' });
                      } finally {
                        setBusyMessage(null);
                      }
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    Sync Starter Catalog
                  </button>
                  <button
                    type="submit"
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{prodForm.id ? 'Update Product' : 'Save Product'}</span>
                  </button>
                </div>
              </div>
            </form>

            {/* Product List */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {products.map((product) => (
                <div
                  key={product.id}
                  className="bg-white rounded-2xl border border-slate-200 p-3.5 flex items-center gap-3"
                >
                  <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                    <ProductImage product={product} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {product.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {product.unit} · ₹{product.price} (MRP ₹{product.mrp}) ·{' '}
                      <span
                        className={
                          product.inStock
                            ? 'text-emerald-700 font-semibold'
                            : 'text-rose-600 font-semibold'
                        }
                      >
                        {product.inStock
                          ? `In Stock${typeof product.stockQty === 'number' ? ` (${product.stockQty})` : ''}`
                          : 'Out of Stock'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void adminSaveProduct({
                          ...product,
                          inStock: !product.inStock,
                        })
                      }
                      className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {product.inStock ? 'Mark Out' : 'Restock'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setProdForm({
                          id: product.id,
                          name: product.name,
                          hindiName: product.hindiName,
                          brand: product.brand || '',
                          description: product.description || '',
                          category: product.category,
                          price: String(product.price),
                          mrp: String(product.mrp),
                          unit: product.unit,
                          stockQty: String(product.stockQty ?? 50),
                          image: product.image || '',
                          fallbackTone: product.fallbackTone,
                          inStock: product.inStock,
                          featured: Boolean(product.featured),
                          popular: Boolean(product.popular),
                        })
                      }
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                      aria-label={`Edit ${product.name}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void adminDeleteProduct(product.id)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                      aria-label={`Delete ${product.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: CONTROLLED DELIVERY PARTNER MANAGEMENT */}
        {tab === 'team' && adminPermissions.manageDeliveryPartners && (
          <div className="space-y-5">
            {/* Controlled Email Invitation (Primary Secure Onboarding) */}
            <form
              onSubmit={(e) => void handleInviteDeliveryPartner(e)}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
            >
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-emerald-700" />
                Invite Delivery Partner (Controlled Onboarding)
              </h2>
              <p className="text-xs text-slate-500">
                No unrestricted public rider signup exists. Invite a verified Barharia rider by Google email; they accept inside their Account screen to activate Delivery Partner access.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="email"
                  placeholder="Rider Google Email *"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Partner Full Name *"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="tel"
                  placeholder="Mobile (10 digits)"
                  value={invitePhone}
                  onChange={(e) => setInvitePhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Vehicle (e.g. Splendor Bike)"
                  value={inviteVehicle}
                  onChange={(e) => setInviteVehicle(e.target.value)}
                  className="min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
              </div>
              <button
                type="submit"
                className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" />
                <span>Send Controlled Delivery Invite</span>
              </button>

              {deliveryInvites.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <p className="text-xs font-bold text-slate-700">Delivery Invitations</p>
                  {deliveryInvites.slice(0, 8).map((inv) => (
                    <div
                      key={inv.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-bold text-slate-900">{inv.displayName}</span> ·{' '}
                        <span className="font-mono text-slate-600">{inv.email}</span> ·{' '}
                        <span className="font-bold uppercase text-[11px]">{inv.status}</span>
                      </div>
                      {inv.status === 'pending' && firebaseUser && firebaseUser.email && (
                        <button
                          type="button"
                          onClick={() =>
                            void revokeStaffInvitation({
                              inviteId: inv.id,
                              actorUid: firebaseUser.uid,
                              actorEmail: firebaseUser.email || '',
                              actorRole: effectiveRole,
                            })
                          }
                          className="min-h-8 px-2.5 rounded-lg border border-rose-200 bg-white text-rose-700 font-bold text-[11px]"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </form>

            {/* Active Delivery Fleet */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Delivery Partners ({riders.length})
              </h3>
              {riders.length === 0 ? (
                <p className="text-xs text-slate-500">No delivery partners onboarded yet.</p>
              ) : (
                <div className="space-y-2">
                  {riders.map((r) => (
                    <div
                      key={r.uid}
                      className="p-3 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">
                          {r.name} ·{' '}
                          <span className={r.isOnline ? 'text-emerald-700' : 'text-slate-500'}>
                            {r.isOnline ? 'Online' : 'Offline'}
                          </span>
                          {r.isSuspended && (
                            <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] text-rose-700">
                              SUSPENDED
                            </span>
                          )}
                        </p>
                        <p className="text-slate-500 font-mono text-[11px]">
                          {r.email ? `${r.email} · ` : ''}+91 {r.phone} · {r.vehicleInfo || 'Rider'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void adminApproveOrUpdateDeliveryBoy({
                              ...r,
                              isSuspended: !r.isSuspended,
                            })
                          }
                          className="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold border border-amber-300 text-amber-900 hover:bg-amber-50"
                        >
                          {r.isSuspended ? 'Reactivate' : 'Suspend'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void adminApproveOrUpdateDeliveryBoy({
                              ...r,
                              isApproved: !r.isApproved,
                            })
                          }
                          className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                            r.isApproved
                              ? 'border-rose-300 text-rose-700 hover:bg-rose-50'
                              : 'border-emerald-700 text-emerald-800 hover:bg-emerald-50'
                          }`}
                        >
                          {r.isApproved ? 'Revoke' : 'Approve'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Direct Approve Existing User by UID */}
            <form
              onSubmit={(e) => void handleSaveRider(e)}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Direct Approve Existing Registered Customer as Delivery Partner
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  placeholder="User UID *"
                  value={riderUid}
                  onChange={(e) => setRiderUid(e.target.value)}
                  className="min-h-[40px] px-3 text-xs font-mono rounded-xl border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Full Name *"
                  value={riderName}
                  onChange={(e) => setRiderName(e.target.value)}
                  className="min-h-[40px] px-3 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="tel"
                  placeholder="Phone"
                  value={riderPhone}
                  onChange={(e) => setRiderPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  className="min-h-[40px] px-3 text-xs rounded-xl border border-slate-300"
                />
                <input
                  type="text"
                  placeholder="Vehicle"
                  value={riderVehicle}
                  onChange={(e) => setRiderVehicle(e.target.value)}
                  className="min-h-[40px] px-3 text-xs rounded-xl border border-slate-300"
                />
              </div>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-slate-900 text-white text-xs font-bold"
              >
                Approve by UID
              </button>
              <div className="pt-2 space-y-1.5">
                {users
                  .filter((u) => u.role === 'customer')
                  .slice(0, 8)
                  .map((u) => (
                    <div
                      key={u.uid}
                      className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 flex items-center justify-between text-xs"
                    >
                      <span className="truncate">
                        <strong>{u.displayName}</strong> ({u.email})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRiderUid(u.uid);
                          setRiderName(u.displayName);
                        }}
                        className="text-emerald-700 font-bold hover:underline shrink-0 ml-2"
                      >
                        Select
                      </button>
                    </div>
                  ))}
              </div>
            </form>
          </div>
        )}

        {/* TAB 4: STORE SETTINGS & COUPONS */}
        {tab === 'settings' && adminPermissions.manageStoreSettings && (
          <div className="space-y-5">
            <form
              onSubmit={(e) => void handleSaveSettings(e)}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
            >
              <h2 className="text-base font-bold text-slate-900">
                Store Availability, Delivery Fees &amp; Barharia Service Areas
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Store Name</label>
                  <input
                    type="text"
                    value={settingsForm.storeName}
                    onChange={(e) => setSettingsForm((s) => ({ ...s, storeName: e.target.value }))}
                    className="w-full min-h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div className="flex items-end">
                  <label className="inline-flex items-center gap-2 min-h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50 w-full cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={settingsForm.isStoreOpen}
                      onChange={(e) =>
                        setSettingsForm((s) => ({ ...s, isStoreOpen: e.target.checked }))
                      }
                      className="w-4 h-4 accent-emerald-700"
                    />
                    <span>Store Open for Customer Orders</span>
                  </label>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Local Delivery Charge (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={settingsForm.deliveryFee}
                    onChange={(e) =>
                      setSettingsForm((s) => ({ ...s, deliveryFee: e.target.value }))
                    }
                    className="w-full min-h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Free Delivery Minimum Order (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={settingsForm.freeDeliveryThreshold}
                    onChange={(e) =>
                      setSettingsForm((s) => ({ ...s, freeDeliveryThreshold: e.target.value }))
                    }
                    className="w-full min-h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Unassigned Order Timeout Alert (seconds)
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={3600}
                    value={settingsForm.acceptTimeoutSeconds}
                    onChange={(e) =>
                      setSettingsForm((s) => ({ ...s, acceptTimeoutSeconds: e.target.value }))
                    }
                    className="w-full min-h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Top Banner Offer Title
                  </label>
                  <input
                    type="text"
                    value={settingsForm.activeOfferTitle}
                    onChange={(e) =>
                      setSettingsForm((s) => ({ ...s, activeOfferTitle: e.target.value }))
                    }
                    className="w-full min-h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                {/* Delivery Settings: Simple Maximum Delivery Radius (KM) */}
                <div className="sm:col-span-2 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-emerald-950">
                        Delivery Settings
                      </h3>
                      <p className="text-[11px] text-emerald-900/80 mt-0.5">
                        Customers are automatically checked by GPS Haversine distance from Sainik Canteen Barharia. No locality list or PIN code rules required.
                      </p>
                    </div>
                    <span className="text-[11px] font-bold text-emerald-800 bg-white border border-emerald-200 px-2.5 py-1 rounded-lg tabular-nums">
                      Origin: {(settings.canteenLat ?? 26.2784).toFixed(4)}, {(settings.canteenLng ?? 84.4267).toFixed(4)}
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <label
                      htmlFor="admin-max-delivery-radius"
                      className="text-xs font-bold text-slate-800 shrink-0"
                    >
                      Maximum Delivery Radius:
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="admin-max-delivery-radius"
                        type="number"
                        step="0.5"
                        min={0.5}
                        max={100}
                        value={settingsForm.maxDeliveryRadiusKm}
                        onChange={(e) =>
                          setSettingsForm((s) => ({
                            ...s,
                            maxDeliveryRadiusKm: e.target.value,
                          }))
                        }
                        className="w-28 min-h-10 px-3 rounded-xl border border-emerald-300 bg-white text-sm font-extrabold text-slate-900 tabular-nums focus:outline-none focus:border-emerald-700"
                      />
                      <span className="text-xs font-extrabold text-emerald-900">KM</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[3, 5, 8, 10].map((presetKm) => (
                        <button
                          key={presetKm}
                          type="button"
                          onClick={() =>
                            setSettingsForm((s) => ({
                              ...s,
                              maxDeliveryRadiusKm: String(presetKm),
                            }))
                          }
                          className={`min-h-8 px-2.5 rounded-lg text-[11px] font-bold border transition-colors tabular-nums ${
                            Number(settingsForm.maxDeliveryRadiusKm) === presetKm
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                          }`}
                        >
                          {presetKm} KM
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600 tabular-nums">
                    Inclusive boundary: customer distance &le;{' '}
                    <strong>{settingsForm.maxDeliveryRadiusKm || '5'} KM</strong> = Delivery Available; distance &gt;{' '}
                    <strong>{settingsForm.maxDeliveryRadiusKm || '5'} KM</strong> = Unserviceable.
                  </p>
                </div>
              </div>
              <button
                type="submit"
                className="min-h-11 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
              >
                Save Store &amp; Delivery Settings
              </button>
            </form>

            {/* Promotional Coupons Manager */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Tag className="w-4 h-4 text-emerald-700" />
                Promotional Coupons ({coupons.length})
              </h2>
              <form
                onSubmit={(e) => void handleSaveCoupon(e)}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2.5"
              >
                <input
                  type="text"
                  placeholder="Code (e.g. DIWALI10)"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  className="min-h-10 px-3 rounded-xl border border-slate-300 text-xs font-mono uppercase"
                />
                <input
                  type="text"
                  placeholder="Offer Title"
                  value={couponTitle}
                  onChange={(e) => setCouponTitle(e.target.value)}
                  className="sm:col-span-2 min-h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={80}
                    placeholder="% Off"
                    value={couponPct}
                    onChange={(e) => setCouponPct(e.target.value)}
                    className="min-h-10 px-2.5 rounded-xl border border-slate-300 text-xs"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Min ₹"
                    value={couponMin}
                    onChange={(e) => setCouponMin(e.target.value)}
                    className="min-h-10 px-2.5 rounded-xl border border-slate-300 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-10 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                >
                  Save Coupon
                </button>
              </form>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {coupons.map((cp) => (
                  <div
                    key={cp.code}
                    className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-mono font-bold text-emerald-800">
                        {cp.code} · {cp.discountPercent}% OFF
                      </p>
                      <p className="text-slate-600">
                        {cp.title} · Min order ₹{cp.minOrderAmount}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void adminDeleteCoupon(cp.code)}
                      className="min-h-8 min-w-8 flex items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                      aria-label={`Delete coupon ${cp.code}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: COD SETTLEMENT VERIFICATION & FINANCIAL REPORTS */}
        {tab === 'reports' && (adminPermissions.viewReports || adminPermissions.verifyCod) && (
          <div className="space-y-5">
            {/* COD Verification Desk */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Banknote className="w-4 h-4 text-emerald-700" />
                    COD Cash Settlement Verification Desk
                  </h2>
                  <p className="text-xs text-slate-500">
                    Rider cash amounts are backend-locked to exact order totals. Verify cash handed over at Sainik Canteen Barharia counter.
                  </p>
                </div>
                <div className="text-xs font-bold flex items-center gap-3 tabular-nums">
                  <span className="text-amber-800">Pending: ₹{codSummary.pendingVerify}</span>
                  <span className="text-emerald-700">Settled: ₹{codSummary.settled}</span>
                </div>
              </div>

              <div className="space-y-2">
                {orders
                  .filter((o) => o.status === 'Delivered' || codMap[o.id])
                  .slice(0, 20)
                  .map((order) => {
                    const cod = codMap[order.id];
                    return (
                      <div
                        key={order.id}
                        className="rounded-xl border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-mono font-bold text-slate-900">
                            {order.id} · ₹{order.total} ·{' '}
                            <span className="font-sans text-slate-600">
                              {order.assignedDeliveryBoyName || 'Store Counter'}
                            </span>
                          </p>
                          <p className="text-slate-500">
                            {order.locality} · {order.paymentMethod} ·{' '}
                            {cod
                              ? cod.status === 'verified_settled'
                                ? `Settled by ${cod.verifiedByEmail || 'Admin'}`
                                : 'Cash logged by rider — awaiting verification'
                              : 'Delivered — COD not logged by rider yet'}
                          </p>
                        </div>

                        {cod?.status === 'verified_settled' ? (
                          <span className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-emerald-800 font-bold">
                            Verified &amp; Settled
                          </span>
                        ) : (
                          adminPermissions.verifyCod &&
                          firebaseUser &&
                          firebaseUser.email && (
                            <button
                              type="button"
                              onClick={async () => {
                                setBusyMessage(`Verifying COD for ${order.id}...`);
                                try {
                                  await adminVerifyCodSettlement({
                                    order,
                                    existingCod: cod,
                                    adminUid: firebaseUser.uid,
                                    adminEmail: firebaseUser.email || '',
                                    adminRole: effectiveRole,
                                    notes: 'Verified at Barharia Canteen Cash Counter',
                                  });
                                  setFeedback({
                                    tone: 'emerald',
                                    text: `COD ₹${order.total} verified & settled for ${order.id}.`,
                                  });
                                } finally {
                                  setBusyMessage(null);
                                }
                              }}
                              className="min-h-9 px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold whitespace-nowrap"
                            >
                              Verify &amp; Settle ₹{order.total}
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Customer Order Feedback & Ratings Desk */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <MessageSquareHeart className="w-4 h-4 text-emerald-700" />
                    <span>Customer Order Feedback &amp; Ratings ({feedbackSummary.count})</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Post-delivery customer ratings across Barharia localities. Reply directly to close service issues.
                  </p>
                </div>

                {feedbackSummary.count > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 font-bold text-amber-900 inline-flex items-center gap-1">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                      <span>{feedbackSummary.avgOverall}/5 Overall</span>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 font-semibold text-slate-700">
                      Delivery {feedbackSummary.avgDelivery}/5
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 font-semibold text-slate-700">
                      Quality {feedbackSummary.avgProduct}/5
                    </span>
                  </div>
                )}
              </div>

              {orderFeedbackList.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `All (${feedbackSummary.count})` },
                      {
                        id: 'pending_reply',
                        label: `Pending Reply (${feedbackSummary.pendingReplyCount})`,
                      },
                      {
                        id: 'low',
                        label: `Needs Attention ≤3★ (${feedbackSummary.lowRatingCount})`,
                      },
                      {
                        id: 'five_star',
                        label: `5★ Reviews (${orderFeedbackList.filter((f) => f.overallRating === 5).length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFeedbackFilter(f.id)}
                      className={`min-h-8 px-3 rounded-lg text-xs font-bold border transition-colors ${
                        feedbackFilter === f.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              {visibleFeedbackList.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {orderFeedbackList.length === 0
                    ? 'No delivered order feedback submitted yet.'
                    : 'No feedback entries match this filter.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {visibleFeedbackList.slice(0, 25).map((item) => {
                    const draft = replyDrafts[item.orderId] ?? item.adminResponse ?? '';
                    const isReplying = replyingOrderId === item.orderId;
                    return (
                      <div
                        key={item.orderId}
                        className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
                          item.overallRating <= 3
                            ? 'border-amber-200 bg-amber-50/40'
                            : 'border-slate-200 bg-slate-50/50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">
                              {item.orderId}
                            </span>
                            <span className="text-slate-600 font-semibold">
                              {item.customerFirstName} · {item.locality}
                            </span>
                            {item.deliveryPartnerName && (
                              <span className="text-[11px] text-slate-500">
                                · Partner: {item.deliveryPartnerName}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-0.5 text-amber-500 font-bold tabular-nums">
                              {[1, 2, 3, 4, 5].map((s) => (
                                <Star
                                  key={s}
                                  className={`w-3.5 h-3.5 ${
                                    s <= item.overallRating
                                      ? 'fill-amber-400 text-amber-500'
                                      : 'text-slate-300'
                                  }`}
                                />
                              ))}
                              <span className="ml-1 text-slate-900">{item.overallRating}/5</span>
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {formatFirestoreTime(item.createdAt)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 tabular-nums">
                          <span>Delivery: <strong>{item.deliveryRating}/5</strong></span>
                          <span>Product Quality: <strong>{item.productQualityRating}/5</strong></span>
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-semibold text-slate-700"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>

                        {item.comment && (
                          <p className="text-slate-800 bg-white rounded-lg border border-slate-200/80 p-2.5 leading-relaxed">
                            “{item.comment}”
                          </p>
                        )}

                        {item.adminResponse && (
                          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-emerald-950">
                            <p className="text-[11px] font-bold text-emerald-800">
                              Store Reply ({item.adminRespondedByEmail || 'Admin'})
                            </p>
                            <p className="mt-0.5 leading-relaxed">{item.adminResponse}</p>
                          </div>
                        )}

                        {firebaseUser?.email && (
                          <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            <input
                              type="text"
                              maxLength={400}
                              value={draft}
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({
                                  ...prev,
                                  [item.orderId]: e.target.value,
                                }))
                              }
                              placeholder={
                                item.adminResponse
                                  ? 'Update store response...'
                                  : 'Write a helpful Sainik Canteen Barharia reply...'
                              }
                              className="flex-1 min-h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-emerald-700"
                            />
                            <button
                              type="button"
                              disabled={isReplying || draft.trim().length < 2}
                              onClick={async () => {
                                setReplyingOrderId(item.orderId);
                                setFeedback(null);
                                try {
                                  await adminReplyToOrderFeedback({
                                    orderId: item.orderId,
                                    responseText: draft,
                                    adminUid: firebaseUser.uid,
                                    adminEmail: firebaseUser.email || '',
                                    adminRole: effectiveRole,
                                  });
                                  setFeedback({
                                    tone: 'emerald',
                                    text: `Store reply saved for order ${item.orderId}.`,
                                  });
                                } catch (err) {
                                  setFeedback({
                                    tone: 'rose',
                                    text:
                                      err instanceof Error
                                        ? err.message
                                        : 'Failed to save store reply.',
                                  });
                                } finally {
                                  setReplyingOrderId(null);
                                }
                              }}
                              className="min-h-9 px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                            >
                              {isReplying ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Send className="w-3.5 h-3.5" />
                              )}
                              <span>{item.adminResponse ? 'Update Reply' : 'Send Reply'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* AI Store Operations & Inventory Copilot (PII-Free) */}
            <div className="bg-white rounded-2xl border border-emerald-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-700" />
                    <span>AI Store Operations &amp; Inventory Copilot</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Analyzes aggregated orders, COD reconciliation, Barharia locality demand, and low-stock risk (zero customer phone/address PII shared).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={aiInsightsLoading}
                  onClick={() => void handleGenerateBusinessInsights()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                >
                  {aiInsightsLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Analyzing Store...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {aiInsights ? 'Refresh AI Briefing' : 'Generate Barharia Store Briefing'}
                      </span>
                    </>
                  )}
                </button>
              </div>

              {aiInsightsError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {aiInsightsError}
                </div>
              )}

              {aiInsights && (
                <div className="space-y-4 pt-1">
                  <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5 space-y-1">
                    <p className="text-sm font-extrabold text-emerald-950">
                      {aiInsights.headline}
                    </p>
                    <p className="text-xs text-emerald-950/85 leading-relaxed">
                      {aiInsights.summary}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                      <p className="text-xs font-bold text-slate-900">Restock Priorities</p>
                      {aiInsights.restockPriorities.length === 0 ? (
                        <p className="text-xs text-slate-500">No urgent restock flags right now.</p>
                      ) : (
                        aiInsights.restockPriorities.map((r, idx) => (
                          <div
                            key={`${r.itemName}_${idx}`}
                            className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">{r.itemName}</span>
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                                {r.urgency}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 mt-0.5">{r.reason}</p>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="space-y-3">
                      <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
                        <p className="text-xs font-bold text-slate-900">
                          Barharia Locality &amp; Fleet Insights
                        </p>
                        {aiInsights.localityInsights.map((insight, idx) => (
                          <p key={idx} className="text-xs text-slate-700 leading-relaxed">
                            • {insight}
                          </p>
                        ))}
                      </div>

                      <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
                        <p className="text-xs font-bold text-slate-900">Recommended Next Steps</p>
                        {aiInsights.actionItems.map((step, idx) => (
                          <p key={idx} className="text-xs text-emerald-950 leading-relaxed">
                            {idx + 1}. {step}
                          </p>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Low Stock & Inventory Health */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Inventory Health &amp; Low-Stock Alerts ({lowStockProducts.length})
              </h3>
              {lowStockProducts.length === 0 ? (
                <p className="text-xs text-emerald-700 font-medium">
                  All products are well-stocked.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {lowStockProducts.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 text-xs flex items-center justify-between gap-2"
                    >
                      <span className="font-semibold text-slate-900 truncate">{p.name}</span>
                      <span className="font-bold text-rose-700 tabular-nums shrink-0">
                        {p.inStock ? `${p.stockQty ?? 0} left` : 'Out'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 6: OWNER-ONLY SECURITY, ADMINS, AUDIT LOGS & OWNERSHIP TRANSFER */}
        {tab === 'owner_security' && isOwner && <OwnerSecurityPanel />}
      </main>
    </div>
  );
}
