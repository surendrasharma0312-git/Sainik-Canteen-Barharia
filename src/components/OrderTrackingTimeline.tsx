import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Package,
  PackageCheck,
  Radio,
  Share2,
  Store,
  Truck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { formatFirestoreTime, getTimestampMillis } from '../services/canteenDataService';
import type { OrderStatus } from '../types/canteen';

export const ORDER_TRACKING_STEPS: Array<{
  status: OrderStatus;
  shortLabel: string;
  title: string;
  getDescription: (ctx: { locality: string; riderName?: string | null }) => string;
  icon: typeof Package;
}> = [
  {
    status: 'Broadcasted',
    shortLabel: 'Placed',
    title: 'Order Placed & Broadcasted',
    getDescription: () =>
      'Received at Sainik Canteen Barharia and broadcast to active local delivery partners.',
    icon: Store,
  },
  {
    status: 'Assigned',
    shortLabel: 'Assigned',
    title: 'Delivery Partner Assigned',
    getDescription: ({ riderName }) =>
      riderName
        ? `${riderName} has accepted your order for doorstep delivery.`
        : 'A verified Barharia delivery partner has been assigned.',
    icon: UserCheck,
  },
  {
    status: 'Preparing',
    shortLabel: 'Packing',
    title: 'Packing at Sainik Canteen',
    getDescription: () =>
      'Your groceries and essentials are being freshly packed and verified at the store.',
    icon: Package,
  },
  {
    status: 'Picked Up',
    shortLabel: 'Picked Up',
    title: 'Picked Up from Store',
    getDescription: ({ riderName }) =>
      `${riderName || 'Your delivery partner'} has picked up your sealed basket from Barharia Canteen.`,
    icon: PackageCheck,
  },
  {
    status: 'Out for Delivery',
    shortLabel: 'On the Way',
    title: 'Out for Delivery · Live GPS Active',
    getDescription: ({ locality, riderName }) =>
      `${riderName || 'Delivery partner'} is heading toward ${locality}. Live GPS tracking is active below.`,
    icon: Truck,
  },
  {
    status: 'Delivered',
    shortLabel: 'Delivered',
    title: 'Delivered to Doorstep',
    getDescription: ({ locality }) =>
      `Order delivered safely in ${locality}. Thank you for shopping with Sainik Canteen Barharia.`,
    icon: CheckCircle2,
  },
];

const ETA_HINTS: Record<OrderStatus, string> = {
  Broadcasted: 'Est. 25–40 mins · Awaiting partner acceptance',
  Assigned: 'Est. 20–35 mins · Partner heading to store',
  Preparing: 'Est. 15–30 mins · Packing your items',
  'Picked Up': 'Est. 10–25 mins · Departing store shortly',
  'Out for Delivery': 'Arriving soon · Live map tracking active',
  Delivered: 'Completed',
  Cancelled: 'Order Cancelled',
};

interface OrderTrackingTimelineProps {
  orderId: string;
  status: OrderStatus;
  locality: string;
  riderName?: string | null;
  cancelReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  compact?: boolean;
  showShareActions?: boolean;
}

export function OrderTrackingTimeline({
  orderId,
  status,
  locality,
  riderName,
  cancelReason,
  createdAt,
  updatedAt,
  compact = false,
  showShareActions = true,
}: OrderTrackingTimelineProps) {
  const [copiedId, setCopiedId] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const currentIdx = ORDER_TRACKING_STEPS.findIndex((s) => s.status === status);
  const isCancelled = status === 'Cancelled';
  const isDelivered = status === 'Delivered';
  const isOutForDelivery = status === 'Out for Delivery';
  const progressPercent = isCancelled
    ? 0
    : Math.max(8, Math.round(((Math.max(0, currentIdx) + 1) / ORDER_TRACKING_STEPS.length) * 100));

  const elapsedMinutes = createdAt
    ? Math.max(0, Math.floor((Date.now() - getTimestampMillis(createdAt)) / 60000))
    : null;

  const handleCopyOrderId = async () => {
    try {
      await navigator.clipboard.writeText(orderId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleCopyShareLink = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('track', orderId);
      await navigator.clipboard.writeText(url.toString());
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  return (
    <div className="space-y-3">
      {/* Live Status Summary Strip */}
      <div
        className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
          isCancelled
            ? 'bg-rose-50 border-rose-200'
            : isDelivered
              ? 'bg-emerald-50/80 border-emerald-200'
              : isOutForDelivery
                ? 'bg-emerald-50 border-emerald-300'
                : 'bg-slate-50 border-slate-200'
        }`}
      >
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            {isCancelled ? (
              <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : isOutForDelivery ? (
              <Radio className="w-4 h-4 text-emerald-700 animate-pulse shrink-0" />
            ) : isDelivered ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <Clock className="w-4 h-4 text-emerald-700 shrink-0" />
            )}
            <span className={isCancelled ? 'text-rose-900' : 'text-slate-900'}>
              {ETA_HINTS[status]}
            </span>
          </div>
          <p className="text-[11px] text-slate-600">
            Last live update: <strong>{formatFirestoreTime(updatedAt || createdAt)}</strong>
            {!isDelivered && !isCancelled && elapsedMinutes !== null && elapsedMinutes < 1440 && (
              <span> · Placed {elapsedMinutes === 0 ? 'just now' : `${elapsedMinutes}m ago`}</span>
            )}
          </p>
        </div>

        {showShareActions && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyOrderId()}
              className="min-h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              {copiedId ? (
                <Check className="w-3 h-3 text-emerald-700" />
              ) : (
                <Copy className="w-3 h-3 text-slate-500" />
              )}
              <span>{copiedId ? 'ID Copied' : 'Copy ID'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className="min-h-8 px-2.5 rounded-lg border border-emerald-200 bg-white hover:bg-emerald-50 text-[11px] font-semibold text-emerald-800 inline-flex items-center gap-1"
            >
              {copiedLink ? (
                <Check className="w-3 h-3 text-emerald-700" />
              ) : (
                <Share2 className="w-3 h-3 text-emerald-700" />
              )}
              <span>{copiedLink ? 'Link Copied' : 'Share Track Link'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Cancelled Notice OR Progress Bar + Stepper */}
      {isCancelled ? (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium flex items-start gap-2">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Order <strong>{orderId}</strong> was cancelled
            {cancelReason ? `: ${cancelReason}` : ' before pickup.'}
          </span>
        </div>
      ) : (
        <>
          {/* Progress Bar */}
          <div className="space-y-1">
            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/70">
              <div
                className="h-full bg-emerald-700 transition-all duration-500 rounded-full"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <div className="grid grid-cols-6 gap-1 text-[10px] font-semibold text-center">
              {ORDER_TRACKING_STEPS.map((step, idx) => {
                const reached = currentIdx >= idx;
                const isCurrent = currentIdx === idx;
                return (
                  <span
                    key={step.status}
                    className={`truncate ${
                      isCurrent
                        ? 'text-emerald-800 font-extrabold'
                        : reached
                          ? 'text-emerald-700'
                          : 'text-slate-400'
                    }`}
                  >
                    {step.shortLabel}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Detailed Vertical Timeline */}
          {!compact && (
            <ol className="relative pl-5 space-y-3 before:absolute before:left-[9px] before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
              {ORDER_TRACKING_STEPS.map((step, idx) => {
                const Icon = step.icon;
                const completed = currentIdx > idx || (isDelivered && idx === ORDER_TRACKING_STEPS.length - 1);
                const isCurrent = currentIdx === idx && !isDelivered;
                return (
                  <li key={step.status} className="relative flex items-start gap-3">
                    <span
                      className={`-ml-5 relative z-10 h-5 w-5 rounded-full flex items-center justify-center border shrink-0 mt-0.5 ${
                        completed
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : isCurrent
                            ? 'bg-emerald-50 border-emerald-700 text-emerald-700 ring-4 ring-emerald-100'
                            : 'bg-white border-slate-300 text-slate-400'
                      }`}
                    >
                      {completed ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Icon className="w-3 h-3" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p
                          className={`text-xs font-bold ${
                            completed || isCurrent ? 'text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          {step.title}
                        </p>
                        {isCurrent && (
                          <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded">
                            In Progress
                          </span>
                        )}
                      </div>
                      {(completed || isCurrent) && (
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                          {step.getDescription({ locality, riderName })}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </div>
  );
}
