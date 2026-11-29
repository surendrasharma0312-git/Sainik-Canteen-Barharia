import type { OrderStatus } from '../types/canteen';

export type OrderAlertTransitionKind = 'accepted' | 'out_for_delivery';

export type BrowserNotificationPermission =
  | 'granted'
  | 'denied'
  | 'default'
  | 'unsupported';

export interface OrderStatusAlertEvent {
  id: string;
  orderId: string;
  kind: OrderAlertTransitionKind;
  previousStatus: string;
  nextStatus: string;
  title: string;
  body: string;
  riderName?: string | null;
  locality?: string;
  total?: number;
  createdAtMs: number;
  isTest?: boolean;
}

const SOUND_PREF_KEY = 'sainik_canteen_alert_sound_enabled';
const dispatchedAlertTags = new Set<string>();

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export function isAlertSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const stored = window.localStorage.getItem(SOUND_PREF_KEY);
    return stored === null ? true : stored === 'true';
  } catch {
    return true;
  }
}

export function setAlertSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage restrictions
  }
}

/**
 * Detects automated alert transitions:
 * - 'Broadcasted' -> 'Assigned' (Accepted by delivery partner) or 'Accepted'
 * - Any prior status (including 'Broadcasted', 'Assigned', 'Preparing', 'Picked Up') -> 'Out for Delivery'
 */
export function detectOrderStatusTransition(
  previousStatus: OrderStatus | string | undefined,
  nextStatus: OrderStatus | string,
): OrderAlertTransitionKind | null {
  if (!previousStatus || previousStatus === nextStatus) {
    return null;
  }

  if (
    previousStatus === 'Broadcasted' &&
    (nextStatus === 'Assigned' || nextStatus === 'Accepted')
  ) {
    return 'accepted';
  }

  if (
    nextStatus === 'Out for Delivery' &&
    previousStatus !== 'Delivered' &&
    previousStatus !== 'Cancelled'
  ) {
    return 'out_for_delivery';
  }

  return null;
}

export function buildOrderStatusAlertEvent(params: {
  orderId: string;
  kind: OrderAlertTransitionKind;
  previousStatus: string;
  nextStatus: string;
  riderName?: string | null;
  locality?: string;
  total?: number;
  isTest?: boolean;
}): OrderStatusAlertEvent {
  const riderFirstName = params.riderName?.trim().split(/\s+/)[0] || null;
  const tag = params.isTest
    ? `test_${params.orderId}_${params.kind}_${Date.now()}`
    : `order_status_${params.orderId}_${params.kind}`;

  if (params.kind === 'accepted') {
    return {
      id: tag,
      orderId: params.orderId,
      kind: 'accepted',
      previousStatus: params.previousStatus,
      nextStatus: params.nextStatus,
      title: `Order Accepted · ${params.orderId}`,
      body: riderFirstName
        ? `${riderFirstName} has accepted your Sainik Canteen Barharia order${params.locality ? ` for ${params.locality}` : ''} and will pick it up shortly.`
        : `A delivery partner has accepted your Sainik Canteen Barharia order${params.locality ? ` for ${params.locality}` : ''}.`,
      riderName: params.riderName,
      locality: params.locality,
      total: params.total,
      createdAtMs: Date.now(),
      isTest: params.isTest,
    };
  }

  return {
    id: tag,
    orderId: params.orderId,
    kind: 'out_for_delivery',
    previousStatus: params.previousStatus,
    nextStatus: params.nextStatus,
    title: `Out for Delivery · ${params.orderId}`,
    body: riderFirstName
      ? `${riderFirstName} is on the way to ${params.locality || 'your doorstep'}. Open Orders to track live delivery on the map.`
      : `Your Sainik Canteen Barharia order is now Out for Delivery${params.locality ? ` to ${params.locality}` : ''}. Tap to track live.`,
    riderName: params.riderName,
    locality: params.locality,
    total: params.total,
    createdAtMs: Date.now(),
    isTest: params.isTest,
  };
}

export function playOrderAlertChime(kind: OrderAlertTransitionKind): void {
  if (typeof window === 'undefined' || !isAlertSoundEnabled()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const notes =
      kind === 'out_for_delivery' ? [587.33, 783.99, 1046.5] : [523.25, 783.99];
    const now = ctx.currentTime;

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.22);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Autoplay policy or unsupported Web Audio API
  }
}

export function hasDispatchedOrderAlert(orderId: string, kind: OrderAlertTransitionKind): boolean {
  return dispatchedAlertTags.has(`order_status_${orderId}_${kind}`);
}

/**
 * Dispatches an automated browser notification (Web Notifications API + Service Worker fallback)
 * along with an optional audio chime. Safe inside iframes (never calls window.alert).
 */
export async function dispatchBrowserOrderAlert(
  event: OrderStatusAlertEvent,
  onClickOrder?: (orderId: string) => void,
): Promise<'native' | 'in_app_only'> {
  if (!event.isTest && dispatchedAlertTags.has(event.id)) {
    return 'in_app_only';
  }
  dispatchedAlertTags.add(event.id);
  if (dispatchedAlertTags.size > 200) {
    const first = dispatchedAlertTags.values().next().value;
    if (first) dispatchedAlertTags.delete(first);
  }

  playOrderAlertChime(event.kind);

  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return 'in_app_only';
  }

  const options: NotificationOptions = {
    body: event.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: event.id,
    requireInteraction: event.kind === 'out_for_delivery',
  };

  try {
    const notification = new Notification(event.title, options);
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus errors inside iframes
      }
      if (!event.isTest) {
        onClickOrder?.(event.orderId);
      }
      notification.close();
    };
    return 'native';
  } catch {
    // Fallback for mobile PWA browsers requiring ServiceWorkerRegistration.showNotification
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(event.title, options);
        return 'native';
      }
    } catch {
      // Ignore SW notification restrictions
    }
    return 'in_app_only';
  }
}
