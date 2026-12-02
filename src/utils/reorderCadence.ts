import type { OrderSummary, Product } from '../types/canteen';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Trigger "Time to Reorder" once at least 85% of the customer's average
 * inter-purchase interval has elapsed since their most recent purchase.
 */
export const REORDER_DUE_THRESHOLD = 0.85;

export interface BuyAgainItem {
  product: Product;
  purchaseCount: number;
  lastPurchaseMs: number;
  /** Average days between consecutive purchases; null if purchased fewer than 2 times. */
  avgInterPurchaseDays: number | null;
  daysSinceLastPurchase: number | null;
  /** Ratio of elapsed time to average inter-purchase cycle (e.g. 1.0 = right on cycle). */
  reorderRatio: number;
  isTimeToReorder: boolean;
  cadenceLabel: string | null;
}

export function extractOrderTimestampMs(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.toMillis === 'function') {
      const ms = (obj.toMillis as () => number)();
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      const ms = obj.seconds * 1000 + Math.floor(nanos / 1_000_000);
      return ms > 0 ? ms : null;
    }
  }
  return null;
}

export function formatInterPurchaseCycle(days: number): string {
  const safeDays = Math.max(1, days);
  if (safeDays < 1.5) return 'Every ~1 day';
  if (safeDays < 28) return `Every ~${Math.round(safeDays)} days`;
  if (safeDays < 45) return 'Every ~1 month';
  const months = Math.max(2, Math.round(safeDays / 30));
  return `Every ~${months} months`;
}

/**
 * Calculates average inter-purchase intervals for frequent items across a
 * customer's non-cancelled order history and returns prioritized Buy Again items
 * with "Time to Reorder" eligibility flags.
 */
export function computeBuyAgainItems(
  orders: OrderSummary[],
  products: Product[],
  nowMs: number = Date.now(),
  maxItems = 8,
): BuyAgainItem[] {
  const inStockById = new Map<string, Product>();
  for (const product of products) {
    if (product.inStock) {
      inStockById.set(product.id, product);
    }
  }

  const purchaseTimestampsByProduct = new Map<string, number[]>();
  const purchaseCountByProduct = new Map<string, number>();

  for (const order of orders) {
    if (order.status === 'Cancelled') continue;
    const orderMs = extractOrderTimestampMs(order.createdAt);
    const seenInOrder = new Set<string>();

    for (const item of order.items) {
      const pid = item.productId;
      if (!inStockById.has(pid) || seenInOrder.has(pid)) continue;
      seenInOrder.add(pid);

      purchaseCountByProduct.set(pid, (purchaseCountByProduct.get(pid) || 0) + 1);
      if (orderMs !== null) {
        const list = purchaseTimestampsByProduct.get(pid);
        if (list) {
          list.push(orderMs);
        } else {
          purchaseTimestampsByProduct.set(pid, [orderMs]);
        }
      }
    }
  }

  const results: BuyAgainItem[] = [];

  for (const [productId, purchaseCount] of purchaseCountByProduct.entries()) {
    const product = inStockById.get(productId);
    if (!product) continue;

    const timestamps = (purchaseTimestampsByProduct.get(productId) || []).sort((a, b) => a - b);
    const lastPurchaseMs = timestamps.length > 0 ? timestamps[timestamps.length - 1] : 0;

    let avgInterPurchaseDays: number | null = null;
    let daysSinceLastPurchase: number | null = null;
    let reorderRatio = 0;
    let isTimeToReorder = false;
    let cadenceLabel: string | null = null;

    if (lastPurchaseMs > 0) {
      daysSinceLastPurchase = Math.max(0, (nowMs - lastPurchaseMs) / MS_PER_DAY);
    }

    if (timestamps.length >= 2 && daysSinceLastPurchase !== null) {
      let totalIntervalMs = 0;
      for (let i = 1; i < timestamps.length; i++) {
        totalIntervalMs += Math.max(0, timestamps[i] - timestamps[i - 1]);
      }
      const rawAvgDays = totalIntervalMs / ((timestamps.length - 1) * MS_PER_DAY);
      const effectiveCycleDays = Math.max(1, rawAvgDays);

      avgInterPurchaseDays = Math.round(effectiveCycleDays * 10) / 10;
      reorderRatio = daysSinceLastPurchase / effectiveCycleDays;
      isTimeToReorder = daysSinceLastPurchase >= effectiveCycleDays * REORDER_DUE_THRESHOLD;
      cadenceLabel = formatInterPurchaseCycle(effectiveCycleDays);
    }

    results.push({
      product,
      purchaseCount,
      lastPurchaseMs,
      avgInterPurchaseDays,
      daysSinceLastPurchase,
      reorderRatio,
      isTimeToReorder,
      cadenceLabel,
    });
  }

  results.sort((a, b) => {
    if (a.isTimeToReorder !== b.isTimeToReorder) {
      return a.isTimeToReorder ? -1 : 1;
    }
    if (a.isTimeToReorder && b.isTimeToReorder && b.reorderRatio !== a.reorderRatio) {
      return b.reorderRatio - a.reorderRatio;
    }
    if (b.purchaseCount !== a.purchaseCount) {
      return b.purchaseCount - a.purchaseCount;
    }
    return b.lastPurchaseMs - a.lastPurchaseMs;
  });

  return results.slice(0, maxItems);
}
