# Security Specification — Sainik Canteen Barharia

## 1. Data Invariants
1. **Verified Single-Owner Hierarchy**: Only ONE active Owner exists at `/settings/ownership` (bootstrapped strictly to `surendra.sharma0312@gmail.com` with `email_verified == true` until transferred). Normal Admins can NEVER modify `/settings/ownership`, initiate `/ownership_transfers`, or create/edit/delete `/admins/{uid}`.
2. **No Self-Escalation**: A user registering at `/users/{uid}` can only initialize `role == 'customer'`. Staff onboarding requires an explicit Owner-issued (for Admin) or Owner/Admin-issued (for Delivery Partner) invitation in `/staff_invitations/{inviteId}` matching the recipient's verified email, or direct creation by the authorized authority.
3. **Granular Admin Permissions**: Non-owner Admins are gated per-collection by Owner-assigned boolean permission flags (`manageProducts`, `manageOrders`, `manageDeliveryPartners`, `manageStoreSettings`, `viewReports`, `verifyCod`) and instantly blocked when `isSuspended == true`.
4. **PII Isolation**: Customer full name, phone number, street address, and landmark reside exclusively in `/orders/{orderId}/private/deliveryDetails` and `/users/{uid}/private/contact`. Broadcasted `/orders/{orderId}` documents contain zero street address or phone PII.
5. **Strict First-Accept-Wins Assignment**: Only an approved, non-suspended Delivery Partner can transition an order from `status == 'Broadcasted'` (with `assignedDeliveryBoyId == null`) to `status == 'Assigned'` with `assignedDeliveryBoyId == request.auth.uid`. Any concurrent second rider gets `PERMISSION_DENIED` or transaction conflict.
6. **Assigned-Only PII Reveal**: Only the customer owner, the single assigned Delivery Partner, or an authorized Admin/Owner can read `/orders/{orderId}/private/deliveryDetails`.
7. **COD Anti-Tampering**: Delivery Partners can record COD collection ONLY for their own assigned orders, ONLY with `collectedAmount == expectedAmount == order.total`, and ONLY to `'collected_pending_verification'`. Only Owner or Admin with `verifyCod` permission can verify and settle (`'verified_settled'`).
8. **Atomic Ownership Transfer**: Only the current verified Owner can create a `pending_recipient` transfer. Only the designated verified recipient can accept it, and acceptance atomically updates `/settings/ownership` (`currentOwnerUid == request.auth.uid`) in the same transaction, immediately revoking the previous Owner's owner authority.
9. **Append-Only Audit Logs**: `/audit_logs/{logId}` strictly denies `update` and `delete` for ALL roles (including Owner).
10. **Terminal State Lock & Delivered-Only Rating**: Once an order reaches `Delivered` or `Cancelled`, no rider can mutate its status or fields, and a customer can never alter `status`, amounts, or items; on `Delivered` orders ONLY, the owning customer may update strictly `customerRating` (int 1–5), `customerReview` (<=500 chars), `ratedAt == request.time`, and `updatedAt == request.time`.
11. **Strict Active-Delivery Location Privacy**: `/active_delivery_locations/{orderId}` can ONLY be created or updated by the assigned approved Delivery Partner while the corresponding `/orders/{orderId}` has `status == 'Out for Delivery'` AND `assignedDeliveryBoyId == request.auth.uid`. Reads (`get`) are strictly restricted to the order's customer (`customerId == request.auth.uid` while `status == 'Out for Delivery'`), the assigned delivery partner, or an authorized Admin (`hasAdminPerm('manageOrders')`). `list` is restricted strictly to Admins (`hasAdminPerm('manageOrders')`). Sessions are deleted immediately when an order transitions to `Delivered`, `Cancelled`, or is reassigned.
12. **Verified Delivered-Order Feedback Integrity**: `/order_feedback/{orderId}` is keyed 1:1 by `orderId` so each delivered order can receive at most one customer feedback record. Creation strictly verifies `orders/{orderId}` exists, belongs to `request.auth.uid`, and has `status == 'Delivered'`. Customers cannot inject `adminResponse` fields, cannot forge ratings outside 1–5, cannot submit non-allowlisted tags or comments over 500 chars, and cannot edit feedback once an Admin/Owner has responded. Only Owner or Admins with `manageOrders` or `viewReports` can post an `adminResponse`.

## 2. Adversarial Security Test Cases (All Must Fail with PERMISSION_DENIED)
1. **Self-Admin Escalation**: Customer sends `setDoc(/users/{uid}, { role: 'admin', ... })`.
2. **Normal Admin Self-Owner Escalation**: Normal Admin tries `setDoc(/settings/ownership, { currentOwnerUid: adminUid })` or `create /ownership_transfers/{id}`.
3. **Normal Admin Creating Another Admin**: Normal Admin tries `setDoc(/admins/otherUid, ...)`.
4. **Shadow Field Injection**: Customer creates order with extra `isPaidVerified: true` ghost field (`keys().hasOnly(...)` rejects).
5. **Unassigned Rider PII Snooping**: Approved delivery partner tries `getDoc(/orders/{orderId}/private/deliveryDetails)` while order is still `'Broadcasted'` or assigned to another rider.
6. **Stealing an Already-Assigned Order**: Rider B tries updating `orders/{orderId}` from `Assigned` (Rider A) to `Assigned` (Rider B).
7. **Rider Tampering COD Amount**: Assigned Rider writes `cod_collections/{orderId}` with `collectedAmount: 1` when `order.total == 500`, or sets `status: 'verified_settled'`.
8. **Customer Cancelling Delivered Order**: Customer tries updating `status: 'Cancelled'` when `existing().status == 'Delivered'`.
9. **Audit Log Tampering / Deletion**: Even Owner or Admin attempts `updateDoc` or `deleteDoc` on `/audit_logs/{logId}`.
10. **Client-Spoofed Timestamp**: Client sends `createdAt: Timestamp(2020-01-01)` instead of `request.time`.
11. **ID Poisoning**: Client writes document with 200-character ID or invalid characters `../../admins/evil`.
12. **Blanket List Scraping**: Customer calls `getDocs(collection(db, 'orders'))` without scoping to `customerId == uid`.
13. **Unverified Email Spoof**: User with `email: 'surendra.sharma0312@gmail.com'` and `email_verified: false` attempts Owner write.
14. **Suspended Admin Write**: Suspended Admin (`admins/{uid}.isSuspended == true`) attempts product or order mutation.
15. **Rider Publishing Location Before Out for Delivery**: Assigned Rider attempts `setDoc(/active_delivery_locations/{orderId}, ...)` while order status is `Assigned`, `Preparing`, `Picked Up`, `Delivered`, or `Cancelled`.
16. **Cross-Customer Live Location Snooping**: Customer B attempts `getDoc(/active_delivery_locations/{orderIdOfCustomerA})` or `list /active_delivery_locations`.
17. **Unassigned Rider Spoofing Live Location**: Rider B attempts writing `/active_delivery_locations/{orderIdAssignedToRiderA}`.
18. **Feedback on Non-Delivered or Foreign Order**: Customer submits `/order_feedback/{orderId}` when `orders/{orderId}` is still `'Broadcasted'` or belongs to another customer.
19. **Feedback Admin-Reply Spoofing & Rating Poisoning**: Customer creates `/order_feedback/{orderId}` with `overallRating: 99`, an invalid tag, or a spoofed `adminResponse` field.
20. **Cross-Customer Feedback Scraping**: Customer B calls `getDoc(/order_feedback/{orderIdOfCustomerA})` or unscoped `list /order_feedback`.
21. **Rating Non-Delivered Order or Tampering Total During Rating**: Customer updates `orders/{orderId}` with `customerRating: 6` or tries updating `total` while rating a delivered order.
