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
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { Order, Product } from '../types';

export const OWNER_ADMIN_EMAIL = 'kidezonewestyle1@gmail.com';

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
      `Access denied (${email || 'unknown email'}). Please sign in with owner account (${OWNER_ADMIN_EMAIL}).`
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

export interface FirestorePublicStoreSettings {
  cashfreeEnabled: boolean;
  cashfreeEnv: 'production' | 'sandbox';
  facebookPixelEnabled: boolean;
  facebookPixelId: string;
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
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export async function savePublicStoreSettings(settings: FirestorePublicStoreSettings): Promise<void> {
  const path = 'storeSettings/public';
  const cleanPixelId = /^\d{10,22}$/.test(settings.facebookPixelId.trim())
    ? settings.facebookPixelId.trim()
    : '';
  try {
    await setDoc(doc(db, 'storeSettings', 'public'), {
      cashfreeEnabled: Boolean(settings.cashfreeEnabled),
      cashfreeEnv: settings.cashfreeEnv === 'sandbox' ? 'sandbox' : 'production',
      facebookPixelEnabled: Boolean(settings.facebookPixelEnabled),
      facebookPixelId: cleanPixelId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface FirestoreProductOverride {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  price: number;
  mrp: number;
  images: string[];
  onHome: boolean;
  hidden: boolean;
  isCustom: boolean;
}

export function subscribeFirestoreProducts(
  onData: (items: FirestoreProductOverride[]) => void
): () => void {
  const path = 'products';
  const q = query(collection(db, path), limit(200));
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

const VALID_CATEGORIES = new Set(['shirt-short', 'boys-sets', 'hoodie-set', 'girls-set']);

export async function upsertFirestoreProduct(prod: Product): Promise<void> {
  const id = String(prod.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  if (!id) return;
  const path = `products/${id}`;
  const docRef = doc(db, 'products', id);
  const category = VALID_CATEGORIES.has(prod.category) ? prod.category : 'shirt-short';
  const categoryLabel = String(prod.categoryLabel || category).slice(0, 40) || 'Shirt & Short';
  const price = Math.max(1, Math.round(Number(prod.price || 1)));
  const mrp = Math.max(price, Math.round(Number(prod.mrp || price)));
  const safeImages = (prod.images || [])
    .map((u) => String(u).trim().slice(0, 500))
    .filter((u) => u.startsWith('/assets/') || /^https?:\/\//i.test(u))
    .slice(0, 10);
  if (safeImages.length === 0) return;

  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) {
      await setDoc(docRef, {
        id,
        title: String(prod.title || 'KidsZoon Outfit').trim().slice(0, 140),
        category,
        categoryLabel,
        price,
        mrp,
        images: safeImages,
        onHome: Boolean(prod.onHome),
        hidden: Boolean(prod.hidden),
        isCustom: Boolean(prod.isCustom),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        title: String(prod.title || 'KidsZoon Outfit').trim().slice(0, 140),
        category,
        categoryLabel,
        price,
        mrp,
        images: safeImages,
        onHome: Boolean(prod.onHome),
        hidden: Boolean(prod.hidden),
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
