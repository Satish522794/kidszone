import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  User,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  inMemoryPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { CollectionInfo, Order, Product, SiteSettings, SupportChatMessage } from '../types';

export const OWNER_ADMIN_EMAIL = 'kidezonewestyle1@gmail.com';
export const ADMIN_LOGIN_ID = 'kidezoneadmin';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

function createSafeAuth() {
  try {
    return initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
        inMemoryPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createSafeAuth();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function getFirebaseUserEmail(user: User | null): string {
  if (!user) return '';
  const direct = (user.email || '').trim().toLowerCase();
  if (direct) return direct;
  const fromProvider = user.providerData?.find((p) => p?.email)?.email || '';
  return fromProvider.trim().toLowerCase();
}

export function isVerifiedOwnerUser(user: User | null): boolean {
  if (!user) return false;
  const email = getFirebaseUserEmail(user);
  if (!email || email !== OWNER_ADMIN_EMAIL) return false;
  const isGoogle = user.providerData?.some((p) => p?.providerId === 'google.com');
  return Boolean(user.emailVerified || isGoogle);
}

export async function getFreshOwnerToken(forceRefresh = false): Promise<string | null> {
  const cur = auth.currentUser;
  if (!isVerifiedOwnerUser(cur) || !cur) return null;
  try {
    return await cur.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function signInOwnerWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  if (!isVerifiedOwnerUser(cred.user)) {
    const email = getFirebaseUserEmail(cred.user);
    await signOut(auth);
    throw new Error(
      `Access denied (${email || 'unknown email'}). Please sign in with owner Google account (${OWNER_ADMIN_EMAIL}).`
    );
  }
  return cred.user;
}

export async function signOutOwner(): Promise<void> {
  await signOut(auth);
}

export function subscribeOwnerAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

// ---------- Store Public Settings (/storeSettings/public) ----------

export interface FirestorePublicStoreSettings {
  cashfreeEnabled: boolean;
  cashfreeEnv: 'production' | 'sandbox';
  facebookPixelEnabled: boolean;
  facebookPixelId: string;
  storeName?: string;
  tagline?: string;
  announcementText?: string;
  offerHeadline?: string;
  supportEmail?: string;
  supportPhone?: string;
  shippingNote?: string;
  footerCopyright?: string;
}

export function subscribePublicStoreSettings(
  onData: (settings: FirestorePublicStoreSettings) => void
): () => void {
  const path = 'storeSettings/public';
  return onSnapshot(
    doc(db, 'storeSettings', 'public'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      onData({
        cashfreeEnabled: typeof d.cashfreeEnabled === 'boolean' ? d.cashfreeEnabled : true,
        cashfreeEnv: d.cashfreeEnv === 'sandbox' ? 'sandbox' : 'production',
        facebookPixelEnabled: Boolean(d.facebookPixelEnabled),
        facebookPixelId:
          typeof d.facebookPixelId === 'string' && /^\d{10,22}$/.test(d.facebookPixelId)
            ? d.facebookPixelId
            : '',
        ...(typeof d.storeName === 'string' ? { storeName: d.storeName } : {}),
        ...(typeof d.tagline === 'string' ? { tagline: d.tagline } : {}),
        ...(typeof d.announcementText === 'string' ? { announcementText: d.announcementText } : {}),
        ...(typeof d.offerHeadline === 'string' ? { offerHeadline: d.offerHeadline } : {}),
        ...(typeof d.supportEmail === 'string' ? { supportEmail: d.supportEmail } : {}),
        ...(typeof d.supportPhone === 'string' ? { supportPhone: d.supportPhone } : {}),
        ...(typeof d.shippingNote === 'string' ? { shippingNote: d.shippingNote } : {}),
        ...(typeof d.footerCopyright === 'string' ? { footerCopyright: d.footerCopyright } : {}),
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function savePublicStoreSettings(
  settings: FirestorePublicStoreSettings,
  siteSettings?: Partial<SiteSettings>
): Promise<void> {
  const path = 'storeSettings/public';
  const cleanPixelId = /^\d{10,22}$/.test(settings.facebookPixelId.trim())
    ? settings.facebookPixelId.trim()
    : '';
  const payload: Record<string, unknown> = {
    cashfreeEnabled: Boolean(settings.cashfreeEnabled),
    cashfreeEnv: settings.cashfreeEnv === 'sandbox' ? 'sandbox' : 'production',
    facebookPixelEnabled: Boolean(settings.facebookPixelEnabled),
    facebookPixelId: cleanPixelId,
    updatedAt: serverTimestamp(),
  };

  const mergedSite = {
    storeName: siteSettings?.storeName ?? settings.storeName,
    tagline: siteSettings?.tagline ?? settings.tagline,
    announcementText: siteSettings?.announcementText ?? settings.announcementText,
    offerHeadline: siteSettings?.offerHeadline ?? settings.offerHeadline,
    supportEmail: siteSettings?.supportEmail ?? settings.supportEmail,
    supportPhone: siteSettings?.supportPhone ?? settings.supportPhone,
    shippingNote: siteSettings?.shippingNote ?? settings.shippingNote,
    footerCopyright: siteSettings?.footerCopyright ?? settings.footerCopyright,
  };

  if (typeof mergedSite.storeName === 'string') {
    payload.storeName = mergedSite.storeName.trim().slice(0, 60);
  }
  if (typeof mergedSite.tagline === 'string') {
    payload.tagline = mergedSite.tagline.trim().slice(0, 120);
  }
  if (typeof mergedSite.announcementText === 'string') {
    payload.announcementText = mergedSite.announcementText.trim().slice(0, 320);
  }
  if (typeof mergedSite.offerHeadline === 'string') {
    payload.offerHeadline = mergedSite.offerHeadline.trim().slice(0, 80);
  }
  if (typeof mergedSite.supportEmail === 'string') {
    payload.supportEmail = mergedSite.supportEmail.trim().slice(0, 120);
  }
  if (typeof mergedSite.supportPhone === 'string') {
    payload.supportPhone = mergedSite.supportPhone.trim().slice(0, 32);
  }
  if (typeof mergedSite.shippingNote === 'string') {
    payload.shippingNote = mergedSite.shippingNote.trim().slice(0, 200);
  }
  if (typeof mergedSite.footerCopyright === 'string') {
    payload.footerCopyright = mergedSite.footerCopyright.trim().slice(0, 100);
  }

  try {
    await setDoc(doc(db, 'storeSettings', 'public'), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------- Dynamic Categories (/categories/{slug}) ----------

const VALID_THEMES = new Set(['yellow', 'teal', 'blush', 'coral']);

function cleanCategorySlug(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function subscribeFirestoreCategories(
  onData: (categories: CollectionInfo[]) => void
): () => void {
  const path = 'categories';
  const q = query(collection(db, path), orderBy('sortOrder', 'asc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) {
        onData([]);
        return;
      }
      const list: CollectionInfo[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const theme = VALID_THEMES.has(String(d.colorTheme))
          ? (String(d.colorTheme) as CollectionInfo['colorTheme'])
          : 'yellow';
        return {
          slug: String(d.slug || docSnap.id),
          label: String(d.label || docSnap.id),
          colorTheme: theme,
          sortOrder: Number(d.sortOrder ?? 0),
          showOnHome: d.showOnHome !== false,
          hidden: Boolean(d.hidden),
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function upsertFirestoreCategory(cat: CollectionInfo): Promise<void> {
  const slug = cleanCategorySlug(cat.slug || cat.label);
  if (slug.length < 2) return;
  const label = String(cat.label || slug).trim().slice(0, 64);
  if (label.length < 2) return;
  const colorTheme = VALID_THEMES.has(String(cat.colorTheme)) ? cat.colorTheme : 'yellow';
  const sortOrder = Math.max(0, Math.min(1000, Math.round(Number(cat.sortOrder ?? 0))));
  const path = `categories/${slug}`;
  const docRef = doc(db, 'categories', slug);

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(docRef, {
        slug,
        label,
        colorTheme,
        sortOrder,
        showOnHome: cat.showOnHome !== false,
        hidden: Boolean(cat.hidden),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        label,
        colorTheme,
        sortOrder,
        showOnHome: cat.showOnHome !== false,
        hidden: Boolean(cat.hidden),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreCategory(slugRaw: string): Promise<void> {
  const slug = cleanCategorySlug(slugRaw);
  if (slug.length < 2) return;
  const path = `categories/${slug}`;
  try {
    await deleteDoc(doc(db, 'categories', slug));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Products (/products/{id}) ----------

export interface FirestoreProductOverride {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  price: number;
  mrp: number;
  stockQty?: number;
  inStock?: boolean;
  sku?: string;
  sizes?: string[];
  description?: string;
  images: string[];
  onHome: boolean;
  hidden: boolean;
  isCustom: boolean;
}

export function subscribeFirestoreProducts(
  onData: (items: FirestoreProductOverride[]) => void
): () => void {
  const path = 'products';
  const q = query(collection(db, path), limit(400));
  return onSnapshot(
    q,
    (snap) => {
      const list: FirestoreProductOverride[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id || docSnap.id),
          title: String(d.title || ''),
          category: String(d.category || 'shirt-short'),
          categoryLabel: String(d.categoryLabel || 'Shirt & Short'),
          price: Number(d.price || 0),
          mrp: Number(d.mrp || d.price || 0),
          ...(typeof d.stockQty === 'number' ? { stockQty: d.stockQty } : {}),
          ...(typeof d.inStock === 'boolean' ? { inStock: d.inStock } : {}),
          ...(typeof d.sku === 'string' ? { sku: d.sku } : {}),
          ...(Array.isArray(d.sizes) ? { sizes: d.sizes.map(String).slice(0, 20) } : {}),
          ...(typeof d.description === 'string' ? { description: d.description } : {}),
          images: Array.isArray(d.images) ? d.images.map(String).slice(0, 10) : [],
          onHome: Boolean(d.onHome),
          hidden: Boolean(d.hidden),
          isCustom: Boolean(d.isCustom),
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

function buildSanitizedProductFields(prod: Product) {
  const id = String(prod.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  const category = cleanCategorySlug(prod.category || 'shirt-short') || 'shirt-short';
  const categoryLabel = String(prod.categoryLabel || category).trim().slice(0, 64) || 'Shirt & Short';
  const price = Math.max(1, Math.round(Number(prod.price || 1)));
  const mrp = Math.max(price, Math.round(Number(prod.mrp || price)));
  const stockQty =
    typeof prod.stockQty === 'number' && Number.isFinite(prod.stockQty)
      ? Math.max(0, Math.min(100000, Math.round(prod.stockQty)))
      : 100;
  const inStock = prod.inStock !== false && stockQty > 0;
  const sku = String(prod.sku || '').trim().slice(0, 64);
  const sizes = Array.isArray(prod.sizes)
    ? prod.sizes
        .map((s) => String(s || '').trim().slice(0, 32))
        .filter(Boolean)
        .slice(0, 20)
    : [];
  const rawDesc =
    Array.isArray(prod.descriptionBlocks) && prod.descriptionBlocks.length > 0
      ? prod.descriptionBlocks
          .map((b) => (b.type === 'ul' ? (b.items || []).join('\n') : b.text || ''))
          .filter(Boolean)
          .join('\n\n')
      : typeof prod.descriptionHtml === 'string'
        ? prod.descriptionHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        : '';
  const description = rawDesc.slice(0, 2000);
  const safeImages = (prod.images || [])
    .map((u) => String(u).trim().slice(0, 500))
    .filter((u) => u.startsWith('/assets/') || /^https?:\/\//i.test(u))
    .slice(0, 10);

  return {
    id,
    title: String(prod.title || 'KidsZoon Outfit').trim().slice(0, 140),
    category,
    categoryLabel,
    price,
    mrp,
    stockQty,
    inStock,
    sku,
    sizes,
    description,
    images: safeImages,
    onHome: Boolean(prod.onHome),
    hidden: Boolean(prod.hidden),
    isCustom: Boolean(prod.isCustom),
  };
}

export async function upsertFirestoreProduct(prod: Product): Promise<void> {
  const clean = buildSanitizedProductFields(prod);
  if (!clean.id || clean.title.length < 3 || clean.images.length === 0) return;
  const path = `products/${clean.id}`;
  const docRef = doc(db, 'products', clean.id);

  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) {
      await setDoc(docRef, {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        title: clean.title,
        category: clean.category,
        categoryLabel: clean.categoryLabel,
        price: clean.price,
        mrp: clean.mrp,
        stockQty: clean.stockQty,
        inStock: clean.inStock,
        sku: clean.sku,
        sizes: clean.sizes,
        description: clean.description,
        images: clean.images,
        onHome: clean.onHome,
        hidden: clean.hidden,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreProduct(productId: string): Promise<void> {
  const id = String(productId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  if (!id) return;
  const path = `products/${id}`;
  try {
    await deleteDoc(doc(db, 'products', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncProductsBatchToFirestore(
  products: Product[],
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  const valid = products
    .map(buildSanitizedProductFields)
    .filter((p) => p.id && p.title.length >= 3 && p.images.length > 0);
  const chunkSize = 100;
  let written = 0;

  for (let i = 0; i < valid.length; i += chunkSize) {
    const chunk = valid.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const clean of chunk) {
      batch.set(doc(db, 'products', clean.id), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
      written += chunk.length;
      onProgress?.(written, valid.length);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'products');
    }
  }
  return written;
}

// ---------- Admin Orders (/adminOrders/{orderRef}) ----------

export interface FirestoreAdminOrderSummary {
  id: string;
  ref: string;
  date: string;
  status: string;
  paymentStatus: 'PENDING' | 'PAID' | 'FAILED';
  paymentMethod: string;
  subtotal: number;
  discount: number;
  total: number;
  customerName: string;
  customerMobile: string;
  customerCity: string;
  customerState: string;
  customerPin: string;
  itemsSummary: string;
  createdAtIso: string;
  updatedAtIso: string;
}

function toIsoFromTimestamp(ts: unknown): string {
  if (ts instanceof Timestamp) return ts.toDate().toISOString();
  if (typeof ts === 'string') return ts;
  return new Date().toISOString();
}

export function subscribeAdminOrders(
  onData: (orders: FirestoreAdminOrderSummary[]) => void
): () => void {
  const path = 'adminOrders';
  const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list: FirestoreAdminOrderSummary[] = snap.docs.map((dSnap) => {
        const d = dSnap.data();
        return {
          id: String(d.id || dSnap.id),
          ref: String(d.ref || dSnap.id),
          date: String(d.date || ''),
          status: String(d.status || ''),
          paymentStatus:
            d.paymentStatus === 'PAID' || d.paymentStatus === 'FAILED'
              ? d.paymentStatus
              : 'PENDING',
          paymentMethod: String(d.paymentMethod || 'Cashfree'),
          subtotal: Number(d.subtotal || 0),
          discount: Number(d.discount || 0),
          total: Number(d.total || 0),
          customerName: String(d.customerName || ''),
          customerMobile: String(d.customerMobile || ''),
          customerCity: String(d.customerCity || ''),
          customerState: String(d.customerState || ''),
          customerPin: String(d.customerPin || ''),
          itemsSummary: String(d.itemsSummary || ''),
          createdAtIso: toIsoFromTimestamp(d.createdAt),
          updatedAtIso: toIsoFromTimestamp(d.updatedAt),
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function syncAdminOrderToFirestore(order: Order): Promise<void> {
  const ref = String(order.ref || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 50);
  if (ref.length < 3) return;
  const id = String(order.id || ref).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || ref;
  const path = `adminOrders/${ref}`;
  const docRef = doc(db, 'adminOrders', ref);

  const cleanMobile = String(order.address?.number || '').replace(/\D+/g, '').slice(-10);
  const validMobile = /^[6-9]\d{9}$/.test(cleanMobile) ? cleanMobile : '';
  const cleanPin = String(order.address?.pin || '').replace(/\D+/g, '').slice(0, 6);
  const validPin = /^[1-9]\d{5}$/.test(cleanPin) ? cleanPin : '';
  const itemsSummary = (order.items || [])
    .map((it) => `${it.title} (${it.size}) x${it.qty}`)
    .join(', ')
    .slice(0, 500);
  const paymentStatus: 'PENDING' | 'PAID' | 'FAILED' =
    order.paymentStatus === 'PAID' || order.paymentStatus === 'FAILED'
      ? order.paymentStatus
      : 'PENDING';

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(docRef, {
        id,
        ref,
        date: String(order.date || '').slice(0, 40),
        status: String(order.status || 'Awaiting Cashfree Payment').slice(0, 100),
        paymentStatus,
        paymentMethod: String(order.paymentMethod || 'Cashfree').slice(0, 40),
        subtotal: Math.max(0, Number(order.subtotal || order.total || 1)),
        discount: Math.max(0, Number(order.discount || 0)),
        total: Math.max(1, Number(order.total || 1)),
        customerName: `${order.address?.fname || ''} ${order.address?.lname || ''}`
          .trim()
          .slice(0, 120),
        customerMobile: validMobile,
        customerCity: String(order.address?.city || '').slice(0, 80),
        customerState: String(order.address?.state || '').slice(0, 80),
        customerPin: validPin,
        itemsSummary: itemsSummary || 'KidsZoon Order',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        status: String(order.status || 'Awaiting Cashfree Payment').slice(0, 100),
        paymentStatus,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------- Admin Support Chats (/adminChats/{messageId}) ----------

export function subscribeAdminChats(
  onData: (messages: SupportChatMessage[]) => void
): () => void {
  const path = 'adminChats';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list: SupportChatMessage[] = snap.docs
        .map((dSnap) => {
          const d = dSnap.data();
          return {
            id: String(d.id || dSnap.id),
            phone: String(d.phone || ''),
            customerName: String(d.customerName || 'Shopper'),
            sender: (d.sender === 'admin' ? 'admin' : 'customer') as 'admin' | 'customer',
            body: String(d.body || ''),
            createdAt:
              typeof d.createdAtIso === 'string' && d.createdAtIso
                ? d.createdAtIso
                : toIsoFromTimestamp(d.createdAt),
          };
        })
        .reverse();
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function syncAdminChatToFirestore(msg: SupportChatMessage): Promise<void> {
  const id = String(msg.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  const phone = String(msg.phone || '').replace(/\D+/g, '').slice(-10);
  const body = String(msg.body || '').trim().slice(0, 1000);
  if (!id || !/^[6-9]\d{9}$/.test(phone) || !body) return;
  const path = `adminChats/${id}`;
  const docRef = doc(db, 'adminChats', id);
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) return;
    await setDoc(docRef, {
      id,
      phone,
      customerName: String(msg.customerName || 'Shopper').trim().slice(0, 80) || 'Shopper',
      sender: msg.sender === 'admin' ? 'admin' : 'customer',
      body,
      createdAtIso: String(msg.createdAt || new Date().toISOString()).slice(0, 40),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------- Compact Database Counts (getCountFromServer) ----------

export interface FirestoreCollectionCounts {
  products: number;
  categories: number;
  orders: number;
  chats: number;
  hasPublicSettings: boolean;
}

export async function getFirestoreCounts(includeAdminCollections: boolean): Promise<FirestoreCollectionCounts> {
  const [prodCount, catCount, settingsSnap] = await Promise.all([
    getCountFromServer(collection(db, 'products')).catch(() => null),
    getCountFromServer(collection(db, 'categories')).catch(() => null),
    getDoc(doc(db, 'storeSettings', 'public')).catch(() => null),
  ]);

  let orders = 0;
  let chats = 0;
  if (includeAdminCollections) {
    const [ordCount, chatCount] = await Promise.all([
      getCountFromServer(collection(db, 'adminOrders')).catch(() => null),
      getCountFromServer(collection(db, 'adminChats')).catch(() => null),
    ]);
    orders = ordCount ? ordCount.data().count : 0;
    chats = chatCount ? chatCount.data().count : 0;
  }

  return {
    products: prodCount ? prodCount.data().count : 0,
    categories: catCount ? catCount.data().count : 0,
    orders,
    chats,
    hasPublicSettings: Boolean(settingsSnap && settingsSnap.exists()),
  };
}
