/**
 * Optional Firebase Cloud Functions (Blaze Plan Reference Implementation)
 * Deploy with `firebase deploy --only functions` when upgrading to Firebase Blaze.
 * Handles:
 * 1. FCM push broadcast to all active approved delivery boys when an order is created.
 * 2. FCM push update to customer when order status changes.
 * 3. Server-side escalation alert to admin if an order remains Broadcasted past timeout.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export const cloudFunctionsBlueprint = {
  onOrderCreatedBroadcast: {
    trigger: 'onDocumentCreated("orders/{orderId}")',
    behavior:
      'Queries approved & online delivery_boys tokens, sends FCM multicast with orderId, locality, and total (no phone/address PII).',
  },
  onOrderStatusChangedNotify: {
    trigger: 'onDocumentUpdated("orders/{orderId}")',
    behavior:
      'Notifies customer FCM token on Assigned/Preparing/Picked Up/Out for Delivery/Delivered/Cancelled, and notifies other riders when order is taken.',
  },
  checkUnassignedOrderTimeouts: {
    trigger: 'onSchedule("every 1 minutes")',
    behavior:
      'Finds Broadcasted orders older than settings/store.acceptTimeoutSeconds and writes admin_timeout_alert notification + FCM alert.',
  },
};
