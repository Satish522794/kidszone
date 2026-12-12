# KidsZoon Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **StorePublicSettings (`/storeSettings/{settingId}`)**:
   - Only document ID `'public'` may be written by the verified store owner (`kidezonewestyle1@gmail.com` with `email_verified == true` or verified `/admins/{uid}` doc).
   - Contains **zero PII** and **zero secret keys** (Cashfree Secret Key stays strictly in server-side `process.env` / encrypted server storage).
   - `facebookPixelId` matches `^(\d{10,22})?$` (`size() <= 22`).
   - `cashfreeEnv` is strictly `'production'` or `'sandbox'`.
   - `updatedAt` equals `request.time`.

2. **CatalogProduct (`/products/{productId}`)**:
   - `productId` matches `^[a-zA-Z0-9_\-]+$` (`size() <= 80`).
   - Only verified Admin can create, update, or delete.
   - `images` array is bounded (`1 <= size() <= 10`) and `images[0]` is a valid `/assets/...` or `https?://...` string (`size() <= 500`).
   - `price >= 1` and `mrp >= price`.
   - `createdAt` is immutable on update and equals `request.time` on create; `updatedAt == request.time`.

3. **AdminAccount (`/admins/{userId}`)**:
   - Client writes are strictly denied (`false`) to prevent self-assigned admin escalation.
   - Users may only read their own document (`request.auth.uid == userId`).

4. **AdminOrderRecord (`/adminOrders/{orderRef}`)**:
   - Contains customer delivery PII (`customerName`, `customerMobile`, `customerCity`, `customerState`, `customerPin`).
   - Strictly readable, queryable, creatable, updatable, and deletable **ONLY** by verified Admin (`isAdmin()`).
   - All fields validated by `isValidAdminOrder`, bounded sizes, valid `paymentStatus` enum, and server timestamps (`request.time`).

5. **UserOrderRecord (`/users/{userId}/orders/{orderRef}`)**:
   - Strictly isolated per authenticated, email-verified owner (`request.auth.uid == userId && incoming().ownerId == request.auth.uid`) or `isAdmin()`.
   - Customers cannot update `paymentStatus` or `total` after creation (`update` restricted to `isAdmin()`).
   - `list` queries explicitly enforce `resource.data.ownerId == request.auth.uid` or `isAdmin()`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Shadow Field Injection on `/storeSettings/public`**: Admin/user sends `{ cashfreeEnabled: true, ..., shadowFlag: true }` -> Blocked by `hasOnly(...)`.
2. **Spoofed Email Unverified Admin**: Request has `auth.token.email = 'kidezonewestyle1@gmail.com'` with `email_verified = false` -> Blocked by `email_verified == true`.
3. **Client-Side Self-Admin Escalation**: Signed-in user attempts `create` on `/admins/{uid}` with `{ role: 'admin' }` -> Blocked by `allow write: if false`.
4. **Cross-User PII Read on `/adminOrders/{orderRef}`**: Authenticated shopper reads another customer's order in `/adminOrders` -> Blocked by `isAdmin()`.
5. **Blanket List Scraping on `/adminOrders`**: Non-admin calls `list` on `/adminOrders` -> Blocked by `isAdmin()`.
6. **Cross-Tenant Order Creation on `/users/{otherUid}/orders/{ref}`**: Signed-in user sets `ownerId = otherUid` or targets another `userId` -> Blocked by `isOwner(userId)` & `ownerId == request.auth.uid`.
7. **Shopper Self-Marking Order as PAID**: Verified owner attempts `update` on `/users/{uid}/orders/{ref}` changing `paymentStatus: 'PAID'` -> Blocked (`update` requires `isAdmin()`).
8. **XSS / JavaScript Scheme in Product Image**: Attacker or malformed client sends `images: ['javascript:alert(1)']` -> Blocked by regex `^(/assets/|https?://).*`.
9. **Oversized ID Poisoning**: Request targets `/products/<2000-char-id>` -> Blocked by `isValidId()` (`size() <= 128`).
10. **Denial-of-Wallet Unbounded Array**: Product payload with 500 image URLs in `images` -> Blocked by `images.size() <= 10`.
11. **Backdated Timestamp Spoofing**: Payload sends `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> Blocked by `incoming().createdAt == request.time`.
12. **Immutable `createdAt` Mutation**: Update payload alters `createdAt` -> Blocked by `incoming().createdAt == existing().createdAt`.
