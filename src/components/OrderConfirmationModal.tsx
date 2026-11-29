import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MapPin,
  MessageSquareText,
  PackageCheck,
  Share2,
} from 'lucide-react';
import type { CustomerAddress, OrderSummary } from '../types/canteen';

interface OrderConfirmationModalProps {
  order: OrderSummary | null;
  deliveryAddress: CustomerAddress | null;
  onContinueShopping: () => void;
  onOpenMyOrders: (orderId?: string) => void;
}

export function OrderConfirmationModal({
  order,
  deliveryAddress,
  onContinueShopping,
  onOpenMyOrders,
}: OrderConfirmationModalProps) {
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  if (!order) return null;

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(order.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const copyTrackLink = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('track', order.id);
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Order Confirmation"
    >
      <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl overflow-hidden p-5 sm:p-6">
        <div className="text-center">
          <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-3">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
            Order Placed &amp; Broadcasted
          </p>
          <h2 className="text-xl font-bold text-slate-900 mt-1">
            Sainik Canteen Barharia
          </h2>
          <div className="mt-2 inline-flex flex-wrap items-center justify-center gap-1.5 text-sm text-slate-600">
            <span>Order ID:</span>
            <span className="font-mono font-semibold text-slate-900 select-all">
              {order.id}
            </span>
            <button
              type="button"
              onClick={() => void copyId()}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900"
              aria-label="Copy order ID"
              title="Copy Order ID"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void copyTrackLink()}
              className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-800 inline-flex items-center gap-1"
              aria-label="Copy live tracking link"
            >
              {copiedLink ? (
                <Check className="w-3 h-3 text-emerald-700" />
              ) : (
                <Share2 className="w-3 h-3 text-emerald-700" />
              )}
              <span>{copiedLink ? 'Link Copied' : 'Share Link'}</span>
            </button>
          </div>
        </div>

        <div className="mt-5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-600 font-medium">Live Status</span>
            <span className="font-semibold text-emerald-800">{order.status}</span>
          </div>
          <div className="flex items-center gap-1.5 text-slate-600">
            <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>
              Sent to all active Barharia delivery partners. First partner to accept will be assigned automatically.
            </span>
          </div>
          {deliveryAddress && (
            <div className="flex items-start gap-1.5 text-slate-600">
              <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                {deliveryAddress.address}, {deliveryAddress.locality} (Near{' '}
                {deliveryAddress.landmark})
              </span>
            </div>
          )}
          {order.orderInstructions && (
            <div className="flex items-start gap-1.5 text-amber-950 bg-amber-50 border border-amber-200 rounded-lg p-2">
              <MessageSquareText className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
              <span className="break-words">
                <strong>Instructions:</strong> {order.orderInstructions}
              </span>
            </div>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs">
          {deliveryAddress && (
            <div className="flex justify-between text-slate-600">
              <span>Customer</span>
              <span className="font-medium text-slate-900">
                {deliveryAddress.customerName} · +91 {deliveryAddress.phone}
              </span>
            </div>
          )}
          <div className="flex justify-between text-slate-600">
            <span>Items ({order.itemCount})</span>
            <span className="font-medium text-slate-900 text-right max-w-[200px] truncate">
              {order.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
            </span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Payment Mode</span>
            <span className="font-medium text-slate-900">{order.paymentMethod}</span>
          </div>
          {order.discountAmount > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Offer Discount</span>
              <span className="font-semibold tabular-nums">-₹{order.discountAmount}</span>
            </div>
          )}
          <div className="flex justify-between pt-2 border-t border-slate-100 text-sm font-bold text-slate-900">
            <span>Total Payable</span>
            <span className="text-emerald-800 tabular-nums">₹{order.total}</span>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onOpenMyOrders(order.id)}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
          >
            <PackageCheck className="w-4 h-4" />
            <span>Track Live Order</span>
          </button>
          <button
            type="button"
            onClick={onContinueShopping}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors"
          >
            Continue Shopping
          </button>
        </div>
      </div>
    </div>
  );
}
