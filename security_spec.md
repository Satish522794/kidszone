# KidsZoon Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **StorePublicSettings (`/storeSettings/{settingId}`)**:
   - Only document ID `'public'` may be written by the verified store owner (`kidezonewestyle1@gmail.com` with `email_verified == true` or verified `/admins/{uid}` doc).
   - Contains **zero PII** and **zero secret keys** (Cashfree Secret Key stays strictly in server-side `process.env` / encrypted server storage).
   - `facebookPixelId` matches `^(\d{10,22})?$` (`size() <= 22`).
   - `cashfreeEnv` is strictly `'production'` or `'sandbox'`.
   - Optional storefront branding/announcement fields (`storeName`, `tagline`, `announcementText`, `offerHeadline`, `supportEmail`, `supportPhone`, `shippingNote`, `footerCopyright`) are strictly type- and length-bounded.
   - `updatedAt` equals `request.time`.

2. **CatalogCategory (`/categories/{categorySlug}`)**:
   - `categorySlug` matches `^[a-z0-9-]+$` (`2 <= size() <= 64`).
   - Publicly readable so navigation, home cards, and filters sync live across devices.
   - Strictly writable/deletable ONLY by verified Admin (`isAdmin()`).
   - `colorTheme` strictly in `['yellow', 'teal', 'blush', 'coral']`.
   - `createdAt` is immutable on update and equals `request.time` on create; `updatedAt == request.time`.

3. **CatalogProduct (`/products/{productId}`)**:
   - `productId` matches `^[a-zA-Z0-9_\-]+$` (`size() <= 80`).
   - Only verified Admin can create, update, or delete.
   - `category` matches `^[a-z0-9-]+$` (`2 <= size() <= 64`) to support dynamic Firestore categories.
   - `images` array is bounded (`1 <= size() <= 10`) and `images[0]` is a valid `/assets/...` or `https?://...` string (`size() <= 500`).
   - Optional `stockQty` (`>= 0 && <= 100000`), `inStock` (bool), `sku` (`size() <= 64`), `sizes` (`size() <= 20`, first element string if non-empty), `description` (`size() <= 2000`).
   - `price >= 1` and `mrp >= price`.
   - `createdAt` is immutable on update and equals `request.time` on create; `updatedAt == request.time`.

4. **AdminAccount (`/admins/{userId}`)**:
   - Client writes are strictly denied (`false`) to prevent self-assigned admin escalation.
   - Users may only read their own document (`request.auth.uid == userId`).

5. **AdminOrderRecord (`/adminOrders/{orderRef}`)**:
   - Contains customer delivery PII (`customerName`, `customerMobile`, `customerCity`, `customerState`, `customerPin`).
   - Strictly readable, queryable, creatable, updatable, and deletable **ONLY** by verified Admin (`isAdmin()`).
   - All fields validated by `isValidAdminOrder`, bounded sizes, valid `paymentStatus` enum, and server timestamps (`request.time`).

6. **AdminChatMessage (`/adminChats/{messageId}`)**:
   - Contains customer phone PII (`phone`).
   - Strictly readable, queryable, creatable, updatable, and deletable **ONLY** by verified Admin (`isAdmin()`).
   - `sender` strictly in `['customer', 'admin']`; `phone` matches `^[6-9]\d{9}$`; `body` length `1..1000`.
   - `createdAt` equals `request.time`.

7. **UserOrderRecord (`/users/{userId}/orders/{orderRef}`)**:
   - Strictly isolated per authenticated, email-verified owner (`request.auth.uid == userId && incoming().ownerId == request.auth.uid`) or `isAdmin()`.
   - Customers cannot update `paymentStatus` or `total` after creation (`update` restricted to `isAdmin()`).
   - `list` queries explicitly enforce `resource.data.ownerId == request.auth.uid` or `isAdmin()`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Shadow Field Injection on `/storeSettings/public`**: Admin/user sends `{ cashfreeEnabled: true, ..., shadowFlag: true }` -> Blocked by `hasOnly(...)`.
2. **Spoofed Email Unverified Admin**: Request has `auth.token.email = 'kidezonewestyle1@gmail.com'` with `email_verified = false` -> Blocked by `email_verified == true`.
3. **Client-Side Self-Admin Escalation**: Signed-in user attempts `create` on `/admins/{uid}` with `{ role: 'admin' }` -> Blocked by `allow write: if false`.
4. **Cross-User PII Read on `/adminOrders/{orderRef}`**: Authenticated shopper reads another customer's order in `/adminOrders` -> Blocked by `isAdmin()`.
5. **Blanket List Scraping on `/adminOrders` or `/adminChats`**: Non-admin calls `list` on `/adminOrders` or `/adminChats` -> Blocked by `isAdmin()`.
6. **Cross-Tenant Order Creation on `/users/{otherUid}/orders/{ref}`**: Signed-in user sets `ownerId = otherUid` or targets another `userId` -> Blocked by `isOwner(userId)` & `ownerId == request.auth.uid`.
7. **Shopper Self-Marking Order as PAID**: Verified owner attempts `update` on `/users/{uid}/orders/{ref}` changing `paymentStatus: 'PAID'` -> Blocked (`update` requires `isAdmin()`).
8. **XSS / JavaScript Scheme in Product Image**: Attacker or malformed client sends `images: ['javascript:alert(1)']` -> Blocked by regex `^(/assets/|https?://).*`.
9. **Oversized ID Poisoning**: Request targets `/products/<2000-char-id>` or `/categories/<200-char-slug>` -> Blocked by `isValidId()` / `isValidCategorySlug()`.
10. **Denial-of-Wallet Unbounded Array**: Product payload with 500 image URLs in `images` or 500 sizes in `sizes` -> Blocked by `images.size() <= 10` / `sizes.size() <= 20`.
11. **Backdated Timestamp Spoofing**: Payload sends `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> Blocked by `incoming().createdAt == request.time`.
12. **Immutable `createdAt` Mutation**: Update payload alters `createdAt` -> Blocked by `incoming().createdAt == existing().createdAt`.
