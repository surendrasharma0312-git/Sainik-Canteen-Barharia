import { BellRing, CheckCircle2, Radio, X } from 'lucide-react';
import type {
  BrowserNotificationPermission,
  OrderStatusAlertEvent,
} from '../utils/orderStatusNotifications';

interface OrderStatusAlertBannerProps {
  alerts: OrderStatusAlertEvent[];
  notifPermission: BrowserNotificationPermission;
  onDismiss: (alertId: string) => void;
  onTrackOrder: (orderId: string) => void;
  onEnableBrowserNotifications: () => void;
}

export function OrderStatusAlertBanner({
  alerts,
  notifPermission,
  onDismiss,
  onTrackOrder,
  onEnableBrowserNotifications,
}: OrderStatusAlertBannerProps) {
  if (alerts.length === 0) return null;

  return (
    <div
      aria-live="assertive"
      aria-atomic="true"
      className="fixed top-16 sm:top-20 right-3 left-3 sm:left-auto sm:w-[400px] z-50 space-y-2.5 pointer-events-none"
    >
      {alerts.map((alert) => {
        const isOutForDelivery = alert.kind === 'out_for_delivery';

        return (
          <div
            key={alert.id}
            role="alert"
            className={`pointer-events-auto rounded-2xl border shadow-2xl p-3.5 sm:p-4 transition-all ${
              isOutForDelivery
                ? 'bg-emerald-950 border-emerald-700 text-white'
                : 'bg-white border-emerald-500 text-slate-900 ring-2 ring-emerald-100'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                  isOutForDelivery
                    ? 'bg-emerald-700 text-white'
                    : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {isOutForDelivery ? (
                  <Radio className="w-5 h-5 animate-pulse" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[11px] font-extrabold uppercase tracking-wider ${
                      isOutForDelivery ? 'text-emerald-300' : 'text-emerald-700'
                    }`}
                  >
                    {isOutForDelivery
                      ? 'Live Alert · Out for Delivery'
                      : 'Live Alert · Order Accepted'}
                    {alert.isTest ? ' (Test)' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDismiss(alert.id)}
                    className={`p-1 rounded-lg transition-colors ${
                      isOutForDelivery
                        ? 'text-emerald-200 hover:bg-emerald-900 hover:text-white'
                        : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                    }`}
                    aria-label="Dismiss order alert"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <p className="text-sm font-bold leading-snug mt-0.5">
                  {alert.title}
                </p>
                <p
                  className={`text-xs mt-1 leading-relaxed ${
                    isOutForDelivery ? 'text-emerald-100' : 'text-slate-600'
                  }`}
                >
                  {alert.body}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {!alert.isTest && (
                    <button
                      type="button"
                      onClick={() => {
                        onTrackOrder(alert.orderId);
                        onDismiss(alert.id);
                      }}
                      className={`min-h-8 px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                        isOutForDelivery
                          ? 'bg-white text-emerald-950 hover:bg-emerald-50'
                          : 'bg-emerald-700 text-white hover:bg-emerald-800'
                      }`}
                    >
                      {isOutForDelivery ? 'Open Live Map' : 'Track Order'}
                    </button>
                  )}

                  {notifPermission === 'default' && (
                    <button
                      type="button"
                      onClick={onEnableBrowserNotifications}
                      className={`min-h-8 px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors ${
                        isOutForDelivery
                          ? 'border-emerald-600 bg-emerald-900/70 text-emerald-100 hover:bg-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50'
                      }`}
                    >
                      <BellRing className="w-3 h-3" />
                      <span>Enable Desktop Alerts</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
