import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CheckCircle2,
  Crosshair,
  Crown,
  Download,
  Edit2,
  FileSpreadsheet,
  Heart,
  HelpCircle,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  Package,
  Phone,
  Plus,
  Search,
  Shield,
  ShoppingBag,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  acceptStaffInvitationAtomically,
  forceLogoutAllDevices,
  formatFirestoreTime,
  recipientAcceptOwnershipTransfer,
  recipientDeclineOwnershipTransfer,
  saveUserPrivateContact,
  updateUserDisplayName,
} from '../services/canteenDataService';
import type { OrderSummary, Product, SavedAddress, StoreSettings } from '../types/canteen';
import { AddressMapPicker } from './AddressMapPicker';
import { ProductImage } from './ProductImage';
import { PWAInstallButton } from './PWAInstallButton';
import { SpendingTrendsCard } from './SpendingTrendsCard';
import {
  evaluateDeliveryEligibility,
  formatDistanceKm,
  forwardGeocodeAddress,
  requestCurrentGpsLocation,
  reverseGeocodeCoords,
} from '../utils/deliveryRadius';

interface CustomerAccountPanelProps {
  products: Product[];
  orders: OrderSummary[];
  wishlistIds: string[];
  storeSettings: StoreSettings;
  onToggleWishlist: (productId: string) => void;
  onAddToCart: (product: Product) => void;
  onSelectProduct: (product: Product) => void;
  onOpenOrders: () => void;
}

export function CustomerAccountPanel({
  products,
  orders,
  wishlistIds,
  storeSettings,
  onToggleWishlist,
  onAddToCart,
  onSelectProduct,
  onOpenOrders,
}: CustomerAccountPanelProps) {
  const {
    firebaseUser,
    profile,
    privateInfo,
    effectiveRole,
    pendingStaffInvites,
    pendingOwnershipTransfers,
    authBusy,
    authError,
    signInWithGoogle,
    reauthenticateWithGoogle,
    signOutUser,
  } = useAuth();

  const [displayName, setDisplayName] = useState(
    profile?.displayName || firebaseUser?.displayName || '',
  );
  const [phone, setPhone] = useState(privateInfo?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add / Edit saved address form
  const [showAddAddress, setShowAddAddress] = useState(false);
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [addrLabel, setAddrLabel] = useState('Home');
  const [addrContactName, setAddrContactName] = useState(
    profile?.displayName || firebaseUser?.displayName || '',
  );
  const [addrHouseNumber, setAddrHouseNumber] = useState('');
  const [addrLine, setAddrLine] = useState('');
  const [addrLocality, setAddrLocality] = useState('Barharia');
  const [addrLandmark, setAddrLandmark] = useState('');
  const [addrPhone, setAddrPhone] = useState(privateInfo?.phone || '');
  const [addrCoords, setAddrCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingAddr, setLocatingAddr] = useState(false);
  const [showMapPinSelector, setShowMapPinSelector] = useState(false);
  const [savingAddr, setSavingAddr] = useState(false);

  // Pending invitation / ownership acceptance state
  const [processingActionId, setProcessingActionId] = useState<string | null>(null);

  // Order history CSV export filter
  const [exportFilter, setExportFilter] = useState<'all' | 'delivered' | 'active' | 'cancelled'>('all');

  const wishlistProducts = products.filter((p) => wishlistIds.includes(p.id));
  const savedAddresses = privateInfo?.savedAddresses || [];

  const exportableOrders = useMemo(() => {
    if (exportFilter === 'delivered') {
      return orders.filter((o) => o.status === 'Delivered');
    }
    if (exportFilter === 'active') {
      return orders.filter((o) => o.status !== 'Delivered' && o.status !== 'Cancelled');
    }
    if (exportFilter === 'cancelled') {
      return orders.filter((o) => o.status === 'Cancelled');
    }
    return orders;
  }, [orders, exportFilter]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSavingProfile(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const cleanName = displayName.trim() || firebaseUser.displayName || 'Customer';
      await updateUserDisplayName(firebaseUser.uid, cleanName);
      await saveUserPrivateContact(firebaseUser.uid, {
        phone: phone.replace(/\D/g, '').slice(0, 10),
        savedAddresses,
        wishlistIds,
      });
      setFeedback('Account profile updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const resetAddressForm = () => {
    setEditingAddrId(null);
    setAddrLabel('Home');
    setAddrContactName(profile?.displayName || firebaseUser?.displayName || '');
    setAddrHouseNumber('');
    setAddrLine('');
    setAddrLocality('Barharia');
    setAddrLandmark('');
    setAddrPhone(phone || privateInfo?.phone || '');
    setAddrCoords(null);
    setShowMapPinSelector(false);
    setShowAddAddress(false);
  };

  const openEditAddress = (addr: SavedAddress) => {
    setEditingAddrId(addr.id);
    setAddrLabel(addr.label || 'Home');
    setAddrContactName(addr.contactName || profile?.displayName || '');
    setAddrHouseNumber(addr.houseNumber || '');
    setAddrLine(addr.address || '');
    setAddrLocality(addr.locality || 'Barharia');
    setAddrLandmark(addr.landmark || '');
    setAddrPhone(addr.phone || phone || privateInfo?.phone || '');
    setAddrCoords(
      typeof addr.lat === 'number' && typeof addr.lng === 'number'
        ? { lat: addr.lat, lng: addr.lng }
        : null,
    );
    setShowMapPinSelector(typeof addr.lat === 'number' && typeof addr.lng === 'number');
    setShowAddAddress(true);
    setErrorMsg(null);
    setFeedback(null);
  };

  const handleUseCurrentGpsForSaved = async () => {
    setLocatingAddr(true);
    setErrorMsg(null);
    try {
      const gps = await requestCurrentGpsLocation();
      if (!gps.ok || !gps.coords) {
        setErrorMsg(
          gps.errorMessage || 'GPS unavailable. Enter your address and tap Locate on Map.',
        );
        return;
      }
      setAddrCoords(gps.coords);
      try {
        const rev = await reverseGeocodeCoords(gps.coords.lat, gps.coords.lng);
        setAddrLine(rev.formattedAddress);
        setAddrLocality(rev.locality || 'Barharia');
        if (rev.landmark && !addrLandmark.trim()) setAddrLandmark(rev.landmark);
      } catch {
        // Keep detected GPS coordinates even if reverse geocode fails
      }
    } finally {
      setLocatingAddr(false);
    }
  };

  const handleLocateSavedAddress = async () => {
    const query = [addrHouseNumber.trim(), addrLine.trim(), addrLandmark.trim()]
      .filter(Boolean)
      .join(', ');
    if (query.length < 4) {
      setErrorMsg('Enter your full address first, then tap Verify Coordinates.');
      return;
    }
    setLocatingAddr(true);
    setErrorMsg(null);
    try {
      const geo = await forwardGeocodeAddress(query);
      setAddrCoords({ lat: geo.lat, lng: geo.lng });
      setAddrLocality(geo.locality || 'Barharia');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to locate coordinates for this address.',
      );
    } finally {
      setLocatingAddr(false);
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (addrLine.trim().length < 5) {
      setErrorMsg('Please enter your complete delivery address (at least 5 characters).');
      return;
    }
    setSavingAddr(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      let resolvedCoords = addrCoords;
      let resolvedLocality = addrLocality.trim() || 'Barharia';

      if (!resolvedCoords) {
        try {
          const geo = await forwardGeocodeAddress(
            [addrLine.trim(), addrLandmark.trim()].filter(Boolean).join(', '),
          );
          resolvedCoords = { lat: geo.lat, lng: geo.lng };
          resolvedLocality = geo.locality || resolvedLocality;
          setAddrCoords(resolvedCoords);
        } catch {
          setErrorMsg(
            'Please verify GPS coordinates by tapping "Use Current GPS", "Verify Coordinates", or dropping a pin on the map.',
          );
          setSavingAddr(false);
          return;
        }
      }

      const cleanAddrPhone = addrPhone.replace(/\D/g, '').slice(0, 10);
      const entry: SavedAddress = {
        id: editingAddrId || `addr_${Date.now()}`,
        label: addrLabel.trim().slice(0, 40) || 'Home',
        address: addrLine.trim().slice(0, 240),
        locality: resolvedLocality.slice(0, 80) || 'Barharia',
        landmark: addrLandmark.trim().slice(0, 120) || 'Near Main Road',
        ...(addrContactName.trim() ? { contactName: addrContactName.trim().slice(0, 100) } : {}),
        ...(addrHouseNumber.trim() ? { houseNumber: addrHouseNumber.trim().slice(0, 60) } : {}),
        ...(cleanAddrPhone.length === 10 ? { phone: cleanAddrPhone } : {}),
        lat: Number(resolvedCoords.lat.toFixed(6)),
        lng: Number(resolvedCoords.lng.toFixed(6)),
      };

      const next: SavedAddress[] = editingAddrId
        ? savedAddresses.map((a) => (a.id === editingAddrId ? entry : a))
        : [...savedAddresses, entry].slice(-5);

      await saveUserPrivateContact(firebaseUser.uid, {
        phone: (phone || cleanAddrPhone || privateInfo?.phone || '').replace(/\D/g, '').slice(0, 10),
        savedAddresses: next,
        wishlistIds,
      });
      resetAddressForm();
      setFeedback(editingAddrId ? 'Delivery address updated.' : 'Delivery address saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save address.');
    } finally {
      setSavingAddr(false);
    }
  };

  const handleRemoveAddress = async (id: string) => {
    if (!firebaseUser) return;
    setErrorMsg(null);
    try {
      const next = savedAddresses.filter((a) => a.id !== id);
      await saveUserPrivateContact(firebaseUser.uid, {
        phone: (phone || privateInfo?.phone || '').replace(/\D/g, '').slice(0, 10),
        savedAddresses: next,
        wishlistIds,
      });
      if (editingAddrId === id) resetAddressForm();
      setFeedback('Address removed.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove address.');
    }
  };

  const handleForceLogoutAll = async () => {
    if (!firebaseUser || !firebaseUser.email) return;
    setErrorMsg(null);
    try {
      await forceLogoutAllDevices(firebaseUser.uid, {
        email: firebaseUser.email,
        role: effectiveRole,
      });
      await signOutUser();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to revoke sessions.');
    }
  };

  const handleExportOrdersCsv = () => {
    if (exportableOrders.length === 0) return;
    setErrorMsg(null);

    const escapeCsvCell = (raw: string | number | null | undefined): string => {
      const str = String(raw ?? '');
      // Prevent spreadsheet formula injection while keeping numeric values intact
      const safe =
        typeof raw === 'string' && /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      if (/[",\r\n]/.test(safe)) {
        return `"${safe.replace(/"/g, '""')}"`;
      }
      return safe;
    };

    const headers = [
      'Order ID',
      'Order Date',
      'Status',
      'Locality',
      'Payment Method',
      'Item Count',
      'Items',
      'Subtotal (INR)',
      'Delivery Fee (INR)',
      'Discount (INR)',
      'Total Payable (INR)',
      'Delivery Partner',
      'Rating (1-5)',
      'Cancel Reason',
    ];

    const rows = exportableOrders.map((order) => {
      const itemsSummary = order.items
        .map((item) => `${item.name} (${item.unit}) x${item.quantity}`)
        .join('; ');
      return [
        order.id,
        formatFirestoreTime(order.createdAt),
        order.status,
        order.locality,
        order.paymentMethod,
        order.itemCount,
        itemsSummary,
        order.subtotal,
        order.deliveryFee,
        order.discountAmount,
        order.total,
        order.assignedDeliveryBoyName || '',
        order.customerRating ?? '',
        order.cancelReason || '',
      ]
        .map((cell) => escapeCsvCell(cell))
        .join(',');
    });

    const csvContent = `\uFEFF${[headers.map((h) => escapeCsvCell(h)).join(','), ...rows].join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    const suffix = exportFilter === 'all' ? '' : `-${exportFilter}`;
    const link = document.createElement('a');
    link.href = url;
    link.download = `sainik-canteen-orders${suffix}-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    setFeedback(
      `Exported ${exportableOrders.length} ${exportableOrders.length === 1 ? 'order' : 'orders'} to CSV.`,
    );
  };

  const handleExportOrdersExcel = () => {
    if (exportableOrders.length === 0) return;
    setErrorMsg(null);

    const sanitizeExcelText = (raw: string | null | undefined): string => {
      const str = String(raw ?? '');
      return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    };

    // Sheet 1: Order History Summary
    const summaryRows = exportableOrders.map((order) => ({
      'Order ID': sanitizeExcelText(order.id),
      'Order Date': sanitizeExcelText(formatFirestoreTime(order.createdAt)),
      Status: sanitizeExcelText(order.status),
      Locality: sanitizeExcelText(order.locality),
      'Payment Method': sanitizeExcelText(order.paymentMethod),
      'Item Count': Number(order.itemCount || 0),
      Items: sanitizeExcelText(
        order.items.map((item) => `${item.name} (${item.unit}) x${item.quantity}`).join('; '),
      ),
      'Subtotal (INR)': Number(order.subtotal || 0),
      'Delivery Fee (INR)': Number(order.deliveryFee || 0),
      'Discount (INR)': Number(order.discountAmount || 0),
      'Total Payable (INR)': Number(order.total || 0),
      'Delivery Partner': sanitizeExcelText(order.assignedDeliveryBoyName || ''),
      'Rating (1-5)': order.customerRating ?? '',
      'Cancel Reason': sanitizeExcelText(order.cancelReason || ''),
    }));

    const totalsRow = {
      'Order ID': 'TOTAL',
      'Order Date': '',
      Status: `${exportableOrders.length} Orders`,
      Locality: '',
      'Payment Method': '',
      'Item Count': exportableOrders.reduce((s, o) => s + Number(o.itemCount || 0), 0),
      Items: '',
      'Subtotal (INR)': exportableOrders.reduce((s, o) => s + Number(o.subtotal || 0), 0),
      'Delivery Fee (INR)': exportableOrders.reduce((s, o) => s + Number(o.deliveryFee || 0), 0),
      'Discount (INR)': exportableOrders.reduce((s, o) => s + Number(o.discountAmount || 0), 0),
      'Total Payable (INR)': exportableOrders.reduce((s, o) => s + Number(o.total || 0), 0),
      'Delivery Partner': '',
      'Rating (1-5)': '',
      'Cancel Reason': '',
    };

    const summarySheet = XLSX.utils.json_to_sheet([...summaryRows, totalsRow]);
    summarySheet['!cols'] = [
      { wch: 18 }, // Order ID
      { wch: 20 }, // Order Date
      { wch: 17 }, // Status
      { wch: 18 }, // Locality
      { wch: 24 }, // Payment Method
      { wch: 11 }, // Item Count
      { wch: 44 }, // Items
      { wch: 15 }, // Subtotal
      { wch: 17 }, // Delivery Fee
      { wch: 15 }, // Discount
      { wch: 18 }, // Total Payable
      { wch: 20 }, // Delivery Partner
      { wch: 12 }, // Rating (1-5)
      { wch: 24 }, // Cancel Reason
    ];

    // Sheet 2: Itemized Line Items
    const itemizedRows = exportableOrders.flatMap((order) =>
      order.items.map((item) => ({
        'Order ID': sanitizeExcelText(order.id),
        'Order Date': sanitizeExcelText(formatFirestoreTime(order.createdAt)),
        Status: sanitizeExcelText(order.status),
        'Product Name': sanitizeExcelText(item.name),
        Unit: sanitizeExcelText(item.unit),
        'Unit Price (INR)': Number(item.price || 0),
        Quantity: Number(item.quantity || 0),
        'Line Total (INR)': Number(item.price || 0) * Number(item.quantity || 0),
      })),
    );

    const itemizedSheet = XLSX.utils.json_to_sheet(
      itemizedRows.length > 0
        ? itemizedRows
        : [
            {
              'Order ID': '',
              'Order Date': '',
              Status: '',
              'Product Name': 'No itemized entries',
              Unit: '',
              'Unit Price (INR)': 0,
              Quantity: 0,
              'Line Total (INR)': 0,
            },
          ],
    );
    itemizedSheet['!cols'] = [
      { wch: 18 },
      { wch: 20 },
      { wch: 17 },
      { wch: 32 },
      { wch: 14 },
      { wch: 16 },
      { wch: 10 },
      { wch: 16 },
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, summarySheet, 'Order History');
    XLSX.utils.book_append_sheet(workbook, itemizedSheet, 'Itemized Details');

    const wbArray = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbArray], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    const suffix = exportFilter === 'all' ? '' : `-${exportFilter}`;
    const link = document.createElement('a');
    link.href = url;
    link.download = `sainik-canteen-orders${suffix}-${today}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    setFeedback(
      `Exported ${exportableOrders.length} ${exportableOrders.length === 1 ? 'order' : 'orders'} to Excel (.xlsx).`,
    );
  };

  return (
    <section className="space-y-6 pb-8 max-w-4xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
            My Account
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900 mt-0.5">
            {firebaseUser ? profile?.displayName || firebaseUser.displayName || 'Customer Account' : 'Welcome to Sainik Canteen'}
          </h1>
          <p className="text-sm text-slate-600">
            {firebaseUser
              ? firebaseUser.email
              : 'Sign in to manage saved addresses, wishlist, and real-time order updates.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <PWAInstallButton />
          {firebaseUser && (
            <button
              type="button"
              onClick={signOutUser}
              disabled={authBusy}
              className="min-h-10 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
          )}
        </div>
      </div>

      {(feedback || errorMsg || authError) && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            errorMsg || authError
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {errorMsg || authError || feedback}
        </div>
      )}

      {/* PRIVATE VERIFIED INVITATION / OWNERSHIP TRANSFER CARDS (ONLY RENDERED IF BACKEND MATCH EXISTS FOR SIGNED-IN EMAIL) */}
      {firebaseUser && pendingOwnershipTransfers.length > 0 && (
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 space-y-3">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-amber-950">
                Ownership Transfer Verification Request
              </h2>
              <p className="text-xs text-amber-900 mt-0.5">
                {pendingOwnershipTransfers[0].fromOwnerEmail} has initiated a verified ownership transfer of Sainik Canteen Barharia to your account ({firebaseUser.email}).
              </p>
              <p className="text-xs text-amber-800 mt-1">
                Reason: <span className="font-semibold">{pendingOwnershipTransfers[0].reason}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              disabled={processingActionId === pendingOwnershipTransfers[0].id}
              onClick={async () => {
                if (!firebaseUser.email) return;
                setProcessingActionId(pendingOwnershipTransfers[0].id);
                setErrorMsg(null);
                try {
                  const ok = await reauthenticateWithGoogle();
                  if (!ok) return;
                  await recipientAcceptOwnershipTransfer({
                    transferId: pendingOwnershipTransfers[0].id,
                    recipientUid: firebaseUser.uid,
                    recipientEmail: firebaseUser.email,
                    recipientName: profile?.displayName || firebaseUser.displayName || 'Store Owner',
                  });
                  setFeedback('Ownership transfer completed. Switching to Owner workspace...');
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'Unable to accept transfer.');
                } finally {
                  setProcessingActionId(null);
                }
              }}
              className="min-h-11 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-bold flex items-center gap-2 disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              Re-Verify &amp; Accept Ownership
            </button>
            <button
              type="button"
              disabled={processingActionId === pendingOwnershipTransfers[0].id}
              onClick={async () => {
                if (!firebaseUser.email) return;
                setProcessingActionId(pendingOwnershipTransfers[0].id);
                setErrorMsg(null);
                try {
                  await recipientDeclineOwnershipTransfer({
                    transferId: pendingOwnershipTransfers[0].id,
                    recipientUid: firebaseUser.uid,
                    recipientEmail: firebaseUser.email,
                    recipientRole: effectiveRole,
                  });
                  setFeedback('Ownership transfer request declined.');
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'Unable to decline transfer.');
                } finally {
                  setProcessingActionId(null);
                }
              }}
              className="min-h-11 rounded-xl border border-amber-300 bg-white hover:bg-amber-100 text-amber-950 px-4 py-2 text-xs font-bold"
            >
              Decline Request
            </button>
          </div>
        </div>
      )}

      {firebaseUser && pendingStaffInvites.length > 0 && (
        <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-5 space-y-3">
          {pendingStaffInvites.map((invite) => (
            <div key={invite.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-sm font-extrabold text-emerald-950">
                    Verified Invitation: {invite.targetRole === 'admin' ? 'Store Admin' : 'Delivery Partner'}
                  </h2>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    Invited by {invite.invitedByEmail} for {invite.email}. Accepting activates your authorized workspace immediately.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={processingActionId === invite.id}
                onClick={async () => {
                  if (!firebaseUser.email) return;
                  setProcessingActionId(invite.id);
                  setErrorMsg(null);
                  try {
                    await acceptStaffInvitationAtomically({
                      invite,
                      uid: firebaseUser.uid,
                      email: firebaseUser.email,
                      displayName: profile?.displayName || firebaseUser.displayName || invite.displayName,
                    });
                    setFeedback('Invitation accepted! Redirecting to your authorized workspace...');
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Unable to accept invitation.');
                  } finally {
                    setProcessingActionId(null);
                  }
                }}
                className="min-h-11 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-bold whitespace-nowrap disabled:opacity-60"
              >
                {processingActionId === invite.id ? 'Activating...' : 'Accept & Activate Account'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* SIGN-IN CARD FOR GUESTS */}
      {!firebaseUser ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-4">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
            <UserIcon className="h-7 w-7" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h2 className="text-lg font-extrabold text-slate-900">
              Sign in to Sainik Canteen
            </h2>
            <p className="text-sm text-slate-600">
              Access your order history, one-tap Barharia delivery addresses, and saved wishlist items securely with Google.
            </p>
          </div>
          <button
            type="button"
            onClick={signInWithGoogle}
            disabled={authBusy}
            className="min-h-12 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-6 py-3 text-sm font-bold inline-flex items-center gap-2 transition-colors shadow-sm"
          >
            <LogIn className="h-4 w-4" />
            {authBusy ? 'Signing in...' : 'Continue with Google'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* PROFILE FORM */}
          <form
            onSubmit={handleSaveProfile}
            className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <UserIcon className="h-4 w-4 text-emerald-700" />
              Profile Information
            </h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Enter your name"
                  className="w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mobile Number (for Barharia delivery calls)
                </label>
                <div className="relative">
                  <Phone className="h-4 w-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="tel"
                    maxLength={10}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="10-digit mobile number"
                    className="w-full min-h-11 rounded-xl border border-slate-300 pl-10 pr-3.5 text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="min-h-11 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-bold transition-colors disabled:opacity-60"
            >
              {savingProfile ? 'Saving...' : 'Save Profile Changes'}
            </button>
          </form>

          {/* SAVED ADDRESSES */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <MapPin className="h-4 w-4 text-emerald-700" />
                Saved Addresses ({savedAddresses.length}/5)
              </h2>
              {savedAddresses.length < 5 && (
                <button
                  type="button"
                  onClick={() => {
                    if (showAddAddress) {
                      resetAddressForm();
                    } else {
                      setEditingAddrId(null);
                      setAddrPhone(phone || privateInfo?.phone || '');
                      setShowAddAddress(true);
                    }
                  }}
                  className="min-h-9 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100 flex items-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showAddAddress ? 'Close Form' : 'Add New'}
                </button>
              )}
            </div>

            {showAddAddress && (
              <form
                onSubmit={handleSaveAddress}
                className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-2.5"
              >
                <p className="text-xs font-extrabold text-emerald-950">
                  {editingAddrId ? 'Edit Saved Address' : 'Add New Delivery Address'}
                </p>

                {/* Label Presets (Home / Work / Other) + Custom */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['Home', 'Work', 'Other'] as const).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAddrLabel(preset)}
                      className={`min-h-8 px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                        addrLabel === preset
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <input
                    type="text"
                    value={addrLabel}
                    onChange={(e) => setAddrLabel(e.target.value.slice(0, 40))}
                    placeholder="Custom label"
                    className="flex-1 min-w-[90px] min-h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={addrContactName}
                    onChange={(e) => setAddrContactName(e.target.value.slice(0, 100))}
                    placeholder="Contact Name (Optional)"
                    className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  />
                  <input
                    type="tel"
                    maxLength={10}
                    value={addrPhone}
                    onChange={(e) => setAddrPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="10-digit Mobile (Optional)"
                    className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs tabular-nums"
                  />
                </div>

                <input
                  type="text"
                  value={addrHouseNumber}
                  onChange={(e) => setAddrHouseNumber(e.target.value.slice(0, 60))}
                  placeholder="House / Shop / Flat No. (Optional)"
                  className="w-full min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs"
                />

                <input
                  type="text"
                  value={addrLine}
                  onChange={(e) => setAddrLine(e.target.value.slice(0, 240))}
                  placeholder="Full Address (Street, Mohalla, Ward, Village) *"
                  className="w-full min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs"
                />

                <input
                  type="text"
                  value={addrLandmark}
                  onChange={(e) => setAddrLandmark(e.target.value.slice(0, 120))}
                  placeholder="Nearby landmark (Optional, e.g., Near Block Office)"
                  className="w-full min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs"
                />

                {/* GPS / Coordinate Verification Controls */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={locatingAddr}
                    onClick={() => void handleUseCurrentGpsForSaved()}
                    className="min-h-9 px-3 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    {locatingAddr ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Crosshair className="w-3.5 h-3.5" />
                    )}
                    <span>Use Current GPS</span>
                  </button>
                  <button
                    type="button"
                    disabled={locatingAddr}
                    onClick={() => void handleLocateSavedAddress()}
                    className="min-h-9 px-3 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Verify Coordinates</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMapPinSelector((v) => !v)}
                    className="text-xs font-bold text-emerald-800 hover:underline inline-flex items-center gap-1"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{showMapPinSelector ? 'Hide Map' : 'Map Pin'}</span>
                  </button>
                </div>

                {addrCoords && (() => {
                  const preview = evaluateDeliveryEligibility(addrCoords, storeSettings);
                  return (
                    <p
                      className={`text-[11px] font-bold tabular-nums ${
                        preview.eligible ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {preview.eligible
                        ? `Delivery Available Now (${formatDistanceKm(preview.distanceKm ?? 0)} away)`
                        : `Unserviceable — ${formatDistanceKm(preview.distanceKm ?? 0)} away (Max ${preview.maxRadiusKm} km)`}
                    </p>
                  );
                })()}

                {showMapPinSelector && (
                  <AddressMapPicker
                    value={addrCoords}
                    onChange={setAddrCoords}
                    heightClass="h-[220px]"
                  />
                )}

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={savingAddr}
                    className="min-h-9 rounded-lg bg-emerald-700 text-white px-3.5 text-xs font-bold"
                  >
                    {savingAddr ? 'Saving...' : editingAddrId ? 'Update Address' : 'Save Address'}
                  </button>
                  <button
                    type="button"
                    onClick={resetAddressForm}
                    className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {savedAddresses.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center rounded-xl bg-slate-50 border border-dashed border-slate-200">
                No saved addresses yet. Add your Home, Work, or Other address for faster checkout.
              </p>
            ) : (
              <div className="space-y-2.5">
                {savedAddresses.map((addr) => {
                  const addrElig = evaluateDeliveryEligibility(
                    typeof addr.lat === 'number' && typeof addr.lng === 'number'
                      ? { lat: addr.lat, lng: addr.lng }
                      : null,
                    storeSettings,
                  );
                  return (
                    <div
                      key={addr.id}
                      className="rounded-xl border border-slate-200 p-3 flex items-start justify-between gap-3"
                    >
                      <div className="text-xs space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-extrabold text-slate-900">{addr.label}</span>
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
                              GPS Pin Needed
                            </span>
                          )}
                        </div>
                        <p className="text-slate-700 break-words">
                          {addr.houseNumber ? `${addr.houseNumber}, ` : ''}
                          {addr.address}
                        </p>
                        <p className="text-slate-500">
                          {[
                            addr.landmark ? `Landmark: ${addr.landmark}` : '',
                            addr.contactName || '',
                            addr.phone ? `+91 ${addr.phone}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {typeof addr.lat === 'number' && typeof addr.lng === 'number' && (
                          <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1 pt-0.5 tabular-nums">
                            <MapPin className="w-3 h-3" />
                            <span>
                              GPS ({addr.lat.toFixed(4)}, {addr.lng.toFixed(4)})
                            </span>
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditAddress(addr)}
                          aria-label="Edit saved address"
                          className="min-h-9 min-w-9 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 flex items-center justify-center"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveAddress(addr.id)}
                          aria-label="Delete saved address"
                          className="min-h-9 min-w-9 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SPENDING TRENDS (LAST 6 MONTHS) & CSV EXPORT */}
      {firebaseUser && (
        <>
          <SpendingTrendsCard orders={orders} onOpenOrders={onOpenOrders} />

          <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                <span>Export Order History</span>
              </h2>
              <p className="text-xs text-slate-600">
                Download your Sainik Canteen Barharia order summary and itemized bills as a formatted Excel workbook (.xlsx) or CSV spreadsheet.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                aria-label="Filter orders to export"
                value={exportFilter}
                onChange={(e) =>
                  setExportFilter(e.target.value as 'all' | 'delivered' | 'active' | 'cancelled')
                }
                className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 focus:border-emerald-600 focus:outline-none"
              >
                <option value="all">All Orders ({orders.length})</option>
                <option value="delivered">
                  Delivered ({orders.filter((o) => o.status === 'Delivered').length})
                </option>
                <option value="active">
                  Active ({orders.filter((o) => o.status !== 'Delivered' && o.status !== 'Cancelled').length})
                </option>
                <option value="cancelled">
                  Cancelled ({orders.filter((o) => o.status === 'Cancelled').length})
                </option>
              </select>

              <button
                type="button"
                disabled={exportableOrders.length === 0}
                onClick={handleExportOrdersExcel}
                className="min-h-10 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 text-white px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Export Excel (.xlsx)</span>
              </button>

              <button
                type="button"
                disabled={exportableOrders.length === 0}
                onClick={handleExportOrdersCsv}
                className="min-h-10 rounded-xl border border-emerald-700 bg-white hover:bg-emerald-50 disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 text-emerald-800 px-3.5 py-2 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV ({exportableOrders.length})</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* WISHLIST SECTION */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Heart className="h-4 w-4 text-rose-500 fill-current" />
            My Wishlist ({wishlistProducts.length})
          </h2>
          <button
            type="button"
            onClick={onOpenOrders}
            className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1"
          >
            <Package className="h-3.5 w-3.5" />
            View My Orders
          </button>
        </div>

        {wishlistProducts.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center rounded-xl bg-slate-50 border border-dashed border-slate-200">
            Tap the heart icon on any product to save it here for quick reordering.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {wishlistProducts.map((product) => (
              <div
                key={product.id}
                className="rounded-xl border border-slate-200 p-3 flex flex-col justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectProduct(product)}
                  className="flex items-center gap-3 text-left"
                >
                  <div className="h-14 w-14 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                    <ProductImage product={product} className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{product.name}</p>
                    <p className="text-[11px] text-slate-500">{product.unit}</p>
                    <p className="text-xs font-extrabold text-emerald-700 tabular-nums mt-0.5">
                      ₹{product.price}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!product.inStock}
                    onClick={() => onAddToCart(product)}
                    className="flex-1 min-h-9 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    <ShoppingBag className="h-3.5 w-3.5" />
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleWishlist(product.id)}
                    className="min-h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* HELP, SUPPORT, PRIVACY & ACCOUNT SECURITY */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2.5">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-emerald-700" />
            Help &amp; Local Store Support
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            <strong>Sainik Canteen Barharia</strong> · Main Bazar Road, Barharia, Siwan, Bihar 841232.
          </p>
          <p className="text-xs text-slate-600">
            Delivery Hours: 7:00 AM – 9:30 PM daily · Cash on Delivery available across Barharia and nearby villages.
          </p>
          <a
            href="/privacy-policy.html"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:underline pt-1"
          >
            <Shield className="h-3.5 w-3.5" />
            Read Privacy Policy &amp; Data Protection
          </a>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2.5">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-700" />
            Account Security
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Your phone number and street address are isolated inside protected private storage and shared only with your assigned delivery partner.
          </p>
          {firebaseUser && (
            <button
              type="button"
              onClick={handleForceLogoutAll}
              className="min-h-10 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 px-3.5 py-2 text-xs font-bold"
            >
              Sign Out From All Devices
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
