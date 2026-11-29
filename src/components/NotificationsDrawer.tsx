import { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Package,
  Send,
  Truck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  formatFirestoreTime,
  markNotificationRead,
} from '../services/canteenDataService';
import type { NotificationItem } from '../types/canteen';
import type { BrowserNotificationPermission } from '../utils/orderStatusNotifications';

interface NotificationsDrawerProps {
  isOpen: boolean;
  uid: string | null;
  notifications: NotificationItem[];
  notifPermission: BrowserNotificationPermission;
  soundEnabled: boolean;
  onRequestBrowserPermission: () => Promise<BrowserNotificationPermission>;
  onToggleSound: () => void;
  onTriggerTestAlert: () => void;
  onClose: () => void;
  onSelectOrderNotification?: (notif: NotificationItem) => void;
}

export function NotificationsDrawer({
  isOpen,
  uid,
  notifications,
  notifPermission,
  soundEnabled,
  onRequestBrowserPermission,
  onToggleSound,
  onTriggerTestAlert,
  onClose,
  onSelectOrderNotification,
}: NotificationsDrawerProps) {
  const [pushStatus, setPushStatus] = useState<string | null>(null);

  if (!isOpen) return null;

  const unreadList = uid
    ? notifications.filter((n) => !n.readBy?.includes(uid))
    : [];

  const handleEnableBrowserAlerts = async () => {
    const perm = await onRequestBrowserPermission();
    if (perm === 'unsupported') {
      setPushStatus('Browser notifications are not supported on this device. Live in-app alerts remain active.');
    } else if (perm === 'granted') {
      setPushStatus('Browser alerts enabled! You will be alerted automatically when an order is Accepted or Out for Delivery.');
    } else {
      setPushStatus('Browser permission declined. Live in-app alerts & chime remain active.');
    }
  };

  const handleMarkAllRead = async () => {
    if (!uid) return;
    await Promise.all(unreadList.map((n) => markNotificationRead(n.id, uid)));
  };

  const renderIcon = (type: NotificationItem['type']) => {
    if (type === 'admin_timeout_alert') {
      return <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />;
    }
    if (type === 'new_order_broadcast') {
      return <Truck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />;
    }
    if (type === 'order_taken') {
      return <Check className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />;
    }
    return <Package className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Notifications"
    >
      <div className="w-full max-w-md bg-white h-full flex flex-col border-l border-slate-200 shadow-2xl">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Bell className="w-5 h-5 text-emerald-700" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Notifications</h2>
              <p className="text-xs text-slate-500">
                {unreadList.length} unread · Auto alerts for Accepted &amp; Out for Delivery
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close notifications"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Automated Browser Alerts Controls */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-slate-600">
              Automated Browser Alerts:{' '}
              <span
                className={
                  notifPermission === 'granted'
                    ? 'text-emerald-700 font-bold'
                    : notifPermission === 'denied'
                      ? 'text-amber-700 font-bold'
                      : 'text-slate-800 font-bold'
                }
              >
                {notifPermission === 'granted'
                  ? 'Active'
                  : notifPermission === 'denied'
                    ? 'Blocked (In-App Active)'
                    : notifPermission === 'unsupported'
                      ? 'In-App Only'
                      : 'Off (Tap to Enable)'}
              </span>
            </p>
            <button
              type="button"
              onClick={onToggleSound}
              className="min-h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
              title={soundEnabled ? 'Mute alert chime' : 'Enable alert chime'}
            >
              {soundEnabled ? (
                <>
                  <Volume2 className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Sound On</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                  <span>Muted</span>
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
                <button
                  type="button"
                  onClick={() => void handleEnableBrowserAlerts()}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                >
                  <BellRing className="w-3.5 h-3.5" />
                  <span>Enable Browser Alerts</span>
                </button>
              )}

              <button
                type="button"
                onClick={onTriggerTestAlert}
                className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 bg-white hover:bg-emerald-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5 text-emerald-700" />
                <span>Test Alert</span>
              </button>
            </div>

            {unreadList.length > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold text-emerald-800 hover:underline inline-flex items-center gap-1"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>
        </div>

        {pushStatus && (
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-100 text-[11px] text-emerald-900">
            {pushStatus}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {!uid ? (
            <p className="text-xs text-slate-500 text-center py-10">
              Sign in to receive real-time order updates and delivery broadcast alerts.
            </p>
          ) : notifications.length === 0 ? (
            <div className="text-center py-12">
              <Bell className="w-9 h-9 text-slate-300 mx-auto mb-2" strokeWidth={1.5} />
              <p className="text-sm font-semibold text-slate-700">All caught up</p>
              <p className="text-xs text-slate-500 mt-1">
                New order confirmations, broadcasts, and status updates appear here automatically.
              </p>
            </div>
          ) : (
            notifications.map((notif) => {
              const isRead = notif.readBy?.includes(uid);
              return (
                <button
                  key={notif.id}
                  type="button"
                  onClick={() => {
                    if (!isRead) void markNotificationRead(notif.id, uid);
                    onSelectOrderNotification?.(notif);
                  }}
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors flex items-start gap-2.5 ${
                    isRead
                      ? 'bg-white border-slate-200 hover:bg-slate-50'
                      : 'bg-emerald-50/60 border-emerald-300 hover:bg-emerald-50'
                  }`}
                >
                  {renderIcon(notif.type)}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {notif.title}
                      </p>
                      {!isRead && (
                        <span className="text-[10px] font-bold text-emerald-800 shrink-0">
                          New
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      {notif.body}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-1">
                      {formatFirestoreTime(notif.createdAt)}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
