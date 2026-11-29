import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  MapPin,
  Minus,
  Plus,
  ShoppingCart,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { CartItem, CouponItem, StoreSettings } from '../types/canteen';
import {
  formatDistanceKm,
  type ActiveDeliveryLocationSelection,
  type DeliveryEligibilityResult,
} from '../utils/deliveryRadius';
import { ProductImage } from './ProductImage';

interface CartDrawerProps {
  isOpen: boolean;
  items: CartItem[];
  subtotal: number;
  savings: number;
  promoDiscount: number;
  appliedPromoCode: string | null;
  deliveryFee: number;
  finalTotal: number;
  settings: StoreSettings;
  coupons?: CouponItem[];
  selectedLocation?: ActiveDeliveryLocationSelection | null;
  deliveryEligibility?: DeliveryEligibilityResult;
  onChangeLocation?: () => void;
  onClose: () => void;
  onUpdateQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onApplyPromoCode: (code: string) => { ok: boolean; message: string };
  onRemovePromoCode: () => void;
  onProceedToCheckout: () => void;
}

export function CartDrawer({
  isOpen,
  items,
  subtotal,
  savings,
  promoDiscount,
  appliedPromoCode,
  deliveryFee,
  finalTotal,
  settings,
  coupons = [],
  selectedLocation = null,
  deliveryEligibility,
  onChangeLocation,
  onClose,
  onUpdateQty,
  onRemoveItem,
  onApplyPromoCode,
  onRemovePromoCode,
  onProceedToCheckout,
}: CartDrawerProps) {
  const [promoInput, setPromoInput] = useState('');
  const [promoFeedback, setPromoFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  if (!isOpen) return null;

  const isUnserviceable = deliveryEligibility?.status === 'unserviceable';

  const totalCount = items.reduce((acc, item) => acc + item.quantity, 0);
  const remainingForFreeDelivery = Math.max(0, settings.freeDeliveryThreshold - subtotal);
  const activeCoupons = coupons.filter((c) => c.isActive);

  const handleApplyPromo = (codeOverride?: string) => {
    const target = codeOverride ?? promoInput;
    const result = onApplyPromoCode(target);
    setPromoFeedback({ ok: result.ok, text: result.message });
    if (result.ok) {
      setPromoInput('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping Cart"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white h-full flex flex-col border-l border-slate-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShoppingCart className="w-5 h-5 text-emerald-700" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Your Canteen Basket</h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {totalCount} {totalCount === 1 ? 'item' : 'items'} · Barharia Local Delivery
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-700"
            aria-label="Close cart"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Store Closed Alert */}
        {!settings.isStoreOpen && (
          <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-800 font-medium">
            Store is currently closed for new orders. You can still prepare your basket.
          </div>
        )}

        {/* Selected Delivery Location Eligibility Banner */}
        {deliveryEligibility && (
          <div
            className={`px-4 py-2.5 border-b text-xs flex items-start justify-between gap-2.5 ${
              isUnserviceable
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : deliveryEligibility.status === 'available'
                  ? 'bg-emerald-50/70 border-emerald-100 text-emerald-950'
                  : 'bg-amber-50/70 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              {isUnserviceable ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              ) : deliveryEligibility.status === 'available' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <MapPin className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="font-bold truncate">
                  {selectedLocation
                    ? `Deliver to ${selectedLocation.label}`
                    : 'Delivery location not selected'}
                </p>
                <p className="text-[11px] leading-snug mt-0.5">
                  {isUnserviceable
                    ? `Unserviceable: ${formatDistanceKm(deliveryEligibility.distanceKm ?? 0)} away (Max ${deliveryEligibility.maxRadiusKm} km). Select another address to checkout.`
                    : deliveryEligibility.status === 'available'
                      ? `Delivery Available Now · ${formatDistanceKm(deliveryEligibility.distanceKm ?? 0)} away`
                      : `Select GPS or a saved address (within ${deliveryEligibility.maxRadiusKm} km) before checkout.`}
                </p>
              </div>
            </div>
            {onChangeLocation && (
              <button
                type="button"
                onClick={onChangeLocation}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-[11px] font-bold text-slate-800 hover:bg-slate-50"
              >
                Change
              </button>
            )}
          </div>
        )}

        {/* Delivery threshold & savings strip */}
        {items.length > 0 && (
          <div className="px-4 py-2.5 bg-emerald-50/70 border-b border-emerald-100 text-xs flex items-center justify-between gap-3">
            <span className="text-emerald-900 font-medium">
              {remainingForFreeDelivery === 0 ? (
                'Free Barharia delivery unlocked'
              ) : (
                <>
                  Add <strong className="tabular-nums">₹{remainingForFreeDelivery}</strong> for free delivery
                </>
              )}
            </span>
            {savings + promoDiscount > 0 && (
              <span className="text-emerald-800 font-semibold tabular-nums whitespace-nowrap">
                Saved ₹{savings + promoDiscount}
              </span>
            )}
          </div>
        )}

        {/* Cart items */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
              <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
                <ShoppingCart className="w-8 h-8 text-slate-400" strokeWidth={1.5} />
              </div>
              <h3 className="text-base font-semibold text-slate-900">Your basket is empty</h3>
              <p className="text-sm text-slate-500 mt-1 max-w-xs">
                Browse grocery staples, personal care, home essentials, and electronics to add items.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-5 min-h-[44px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl transition-colors"
              >
                Browse Products
              </button>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.product.id}
                className="flex items-start gap-3 pb-3 border-b border-slate-100 last:border-b-0"
              >
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                  <ProductImage product={item.product} />
                </div>

                <div className="flex-1 min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                    {item.product.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {item.product.unit} ·{' '}
                    <span className="tabular-nums font-medium text-slate-700">
                      ₹{item.product.price}
                    </span>{' '}
                    each
                  </p>

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <div className="inline-flex items-center border border-slate-200 rounded-xl bg-slate-50">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.product.id, -1)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-700 hover:bg-white rounded-l-xl transition-colors"
                        aria-label={`Decrease quantity of ${item.product.name}`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2.5 text-xs font-bold text-slate-900 tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.product.id, 1)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-700 hover:bg-white rounded-r-xl transition-colors"
                        aria-label={`Increase quantity of ${item.product.name}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 tabular-nums">
                        ₹{item.product.price * item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.product.id)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-lg transition-colors"
                        aria-label={`Remove ${item.product.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer totals + Coupons */}
        {items.length > 0 && (
          <div className="p-4 border-t border-slate-200 bg-white space-y-3">
            {(activeCoupons.length > 0 || (settings.activeOfferCode && (settings.activeOfferPercent ?? 0) > 0)) && (
              <div className="space-y-2">
                {appliedPromoCode ? (
                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                    <span className="font-semibold text-emerald-900 flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5" />
                      Code {appliedPromoCode} applied (-₹{promoDiscount})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onRemovePromoCode();
                        setPromoFeedback(null);
                      }}
                      className="text-rose-700 font-semibold hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                        placeholder={`Coupon code (e.g. ${activeCoupons[0]?.code || settings.activeOfferCode || 'SAINIK5'})`}
                        className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-mono uppercase focus:outline-none focus:border-emerald-700"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyPromo()}
                        className="min-h-[40px] px-3.5 rounded-xl border border-emerald-700 text-emerald-800 hover:bg-emerald-50 text-xs font-semibold transition-colors"
                      >
                        Apply
                      </button>
                    </div>
                    {activeCoupons.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {activeCoupons.slice(0, 3).map((cp) => (
                          <button
                            key={cp.code}
                            type="button"
                            onClick={() => handleApplyPromo(cp.code)}
                            className="rounded-lg border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 flex items-center gap-1"
                          >
                            <span className="font-mono font-bold">{cp.code}</span>
                            <span>
                              · {cp.discountPercent}% off
                              {cp.minOrderAmount > 0 ? ` (₹${cp.minOrderAmount}+)` : ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {promoFeedback && !appliedPromoCode && (
                  <p
                    className={`text-[11px] ${
                      promoFeedback.ok ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {promoFeedback.text}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-medium text-slate-900 tabular-nums">₹{subtotal}</span>
              </div>
              {promoDiscount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Offer Discount</span>
                  <span className="font-semibold tabular-nums">-₹{promoDiscount}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>Barharia Delivery</span>
                <span className="font-medium tabular-nums">
                  {deliveryFee === 0 ? (
                    <span className="text-emerald-700 font-semibold">Free</span>
                  ) : (
                    `₹${deliveryFee}`
                  )}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-100 text-base font-bold text-slate-900">
                <span>Total Payable</span>
                <span className="text-emerald-800 tabular-nums">₹{finalTotal}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={!settings.isStoreOpen || isUnserviceable}
              onClick={onProceedToCheckout}
              className="w-full min-h-[48px] bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 text-white font-semibold text-sm rounded-xl px-4 flex items-center justify-between transition-colors active:scale-[0.99]"
            >
              <span className="tabular-nums">Total ₹{finalTotal}</span>
              <span className="flex items-center gap-1">
                {!settings.isStoreOpen
                  ? 'Store Closed'
                  : isUnserviceable
                    ? 'Location Unserviceable'
                    : 'Proceed to Checkout'}
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
