import React, { Component, ErrorInfo, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COLLECTIONS, KIDS_SIZES, formatINR, toThumbUrl } from '../data/catalog';
import { DEFAULT_SITE_SETTINGS, useStore } from '../context/StoreContext';
import {
  ADMIN_LOGIN_ID,
  FIREBASE_DATABASE_ID,
  FIREBASE_PROJECT_ID,
  FirestoreAdminOrderSummary,
  FirestoreCollectionCounts,
  OWNER_ADMIN_EMAIL,
  auth,
  deleteFirestoreCategory,
  deleteFirestoreProduct,
  getFirebaseUserEmail,
  getFirestoreCounts,
  getFreshOwnerToken,
  isVerifiedOwnerUser,
  savePublicStoreSettings,
  signInOwnerWithGoogle,
  signOutOwner,
  subscribeAdminChats,
  subscribeAdminOrders,
  syncAdminChatToFirestore,
  syncAdminOrderToFirestore,
  syncProductsBatchToFirestore,
  upsertFirestoreCategory,
  upsertFirestoreProduct,
} from '../lib/firebase';
import { HostingerExportPanel } from '../components/HostingerExportPanel';
import {
  AdminCashfreeSettings,
  AdminCustomerSummary,
  AdminPixelSettings,
  CategoryTheme,
  CollectionInfo,
  Order,
  Product,
  SiteSettings,
  SupportChatMessage,
} from '../types';

type AdminTab =
  | 'products'
  | 'categories'
  | 'orders'
  | 'customers'
  | 'site'
  | 'cashfree'
  | 'chat'
  | 'database'
  | 'security'
  | 'hostinger';

const ORDER_STATUS_OPTIONS = [
  'Awaiting Cashfree Payment',
  'Awaiting UPI Payment',
  'Confirmed · Preparing Shipment (Est. 3-5 days)',
  'Packed · Ready for Pickup',
  'Shipped · In Transit',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];

const CATEGORY_THEMES: Array<{ value: CategoryTheme; label: string; swatch: string }> = [
  { value: 'yellow', label: 'Warm Yellow', swatch: '#ffe378' },
  { value: 'teal', label: 'Mint Teal', swatch: '#02c7b1' },
  { value: 'blush', label: 'Soft Blush', swatch: '#ffe6ec' },
  { value: 'coral', label: 'Coral Pink', swatch: '#ff6f61' },
];

const DEFAULT_SIZES_TEXT = KIDS_SIZES.slice(2, 9).join(', ');

function parseSizesText(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function productDescriptionToText(prod: Product): string {
  if (Array.isArray(prod.descriptionBlocks) && prod.descriptionBlocks.length > 0) {
    return prod.descriptionBlocks
      .map((b) => (b.type === 'ul' ? (b.items || []).join('\n') : b.text || ''))
      .filter(Boolean)
      .join('\n\n');
  }
  if (prod.descriptionHtml) {
    return prod.descriptionHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|li|div|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return '';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });
}

class AdminErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; errorMessage: string }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(err: Error) {
    return { hasError: true, errorMessage: err?.message || 'Unexpected admin error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('AdminPanel error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '72vh', padding: '44px 0 72px' }}>
          <div className="page-width" style={{ maxWidth: 540 }}>
            <div className="acc-card">
              <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>Admin Session Error</h1>
              <p className="muted" style={{ fontSize: 13.5, marginBottom: 16 }}>
                Unable to render the admin workspace cleanly. Please sign in again with the store owner account ({OWNER_ADMIN_EMAIL}).
              </p>
              <button
                type="button"
                className="hz-btn"
                onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              >
                Retry
              </button>
            </div>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

function firestoreSummaryToOrder(fs: FirestoreAdminOrderSummary): Order {
  return {
    id: fs.id,
    ref: fs.ref,
    date: fs.date,
    status: fs.status,
    paymentStatus: fs.paymentStatus,
    paymentGateway: fs.paymentMethod === 'SMB UPI' ? 'smbupi' : 'cashfree',
    items: [
      {
        id: `${fs.ref}_summary`,
        productId: 'summary',
        title: fs.itemsSummary || 'KidsZoon Order',
        price: fs.total,
        mrp: fs.total,
        image: '',
        size: 'Standard',
        qty: 1,
        lineTotal: fs.total,
      },
    ],
    subtotal: fs.subtotal,
    discount: fs.discount,
    total: fs.total,
    address: {
      number: fs.customerMobile,
      email: '',
      fname: fs.customerName.split(' ')[0] || fs.customerName,
      lname: fs.customerName.split(' ').slice(1).join(' '),
      name: fs.customerName,
      pin: fs.customerPin,
      flat: '',
      area: '',
      landmark: '',
      city: fs.customerCity,
      state: fs.customerState,
    },
    paymentMethod: fs.paymentMethod || 'Cashfree',
    createdAt: fs.createdAtIso,
    updatedAt: fs.updatedAtIso,
  };
}

export const AdminPage: React.FC = () => {
  return (
    <AdminErrorBoundary>
      <AdminPageInner />
    </AdminErrorBoundary>
  );
};

interface ProductEditDraft {
  id: string;
  title: string;
  category: string;
  price: string;
  mrp: string;
  stockQty: string;
  inStock: boolean;
  sku: string;
  sizesText: string;
  description: string;
  images: string[];
  onHome: boolean;
  hidden: boolean;
  loadingDetail?: boolean;
}

function escapePhpSingleQuote(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function generateRandomHex(bytesLen = 24): string {
  const bytes = new Uint8Array(bytesLen);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytesLen; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const AdminPageInner: React.FC = () => {
  const {
    adminAuthenticated,
    adminStatusLoaded,
    adminStatusInfo,
    adminCsrfToken,
    adminToken,
    adminEmail,
    adminAuthMode,
    gatewayConfig,
    setAdminSession,
    refreshAdminStatus,
    lastAdminEventTick,
    products: liveStoreProducts,
    categories: liveStoreCategories,
    getProductDetail,
    showToast,
    navigate,
  } = useStore();

  const csrfRef = useRef<string | null>(adminCsrfToken);
  const tokenRef = useRef<string | null>(adminToken);
  const authModeRef = useRef<'firebase' | 'password' | null>(adminAuthMode);

  useEffect(() => {
    csrfRef.current = adminCsrfToken;
  }, [adminCsrfToken]);

  useEffect(() => {
    tokenRef.current = adminToken;
  }, [adminToken]);

  useEffect(() => {
    authModeRef.current = adminAuthMode;
  }, [adminAuthMode]);

  const adminFetch = useCallback(
    async (
      url: string,
      options: RequestInit = {},
      overrideCsrf?: string | null,
      overrideToken?: string | null
    ): Promise<Response> => {
      const headers = new Headers(options.headers || {});
      const method = (options.method || 'GET').toUpperCase();
      const activeCsrf = overrideCsrf !== undefined ? overrideCsrf : csrfRef.current;
      const activeTok = overrideToken !== undefined ? overrideToken : tokenRef.current;

      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && activeCsrf) {
        headers.set('X-CSRF-Token', activeCsrf);
      }
      if (activeTok && authModeRef.current === 'firebase') {
        headers.set('Authorization', `Bearer ${activeTok}`);
        headers.set('X-Admin-Token', activeTok);
      }

      const resp = await fetch(url, {
        ...options,
        credentials: 'include',
        headers,
      });

      if (resp.status === 401 && isVerifiedOwnerUser(auth.currentUser)) {
        const fresh = await getFreshOwnerToken(true);
        if (fresh) {
          let nextCsrf: string | null = activeCsrf;
          try {
            const sessResp = await fetch('/api/admin/session', {
              method: 'POST',
              credentials: 'include',
              headers: { Authorization: `Bearer ${fresh}` },
            });
            if (sessResp.ok) {
              const sessData = (await sessResp.json()) as { csrfToken?: string };
              if (sessData.csrfToken) {
                nextCsrf = sessData.csrfToken;
                csrfRef.current = nextCsrf;
              }
            }
          } catch {
            // fallback to refreshed Firebase token
          }
          setAdminSession(
            fresh,
            getFirebaseUserEmail(auth.currentUser) || adminEmail || OWNER_ADMIN_EMAIL,
            'firebase',
            nextCsrf
          );
          const retryHeaders = new Headers(options.headers || {});
          if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && nextCsrf) {
            retryHeaders.set('X-CSRF-Token', nextCsrf);
          }
          retryHeaders.set('Authorization', `Bearer ${fresh}`);
          retryHeaders.set('X-Admin-Token', fresh);
          return fetch(url, {
            ...options,
            credentials: 'include',
            headers: retryHeaders,
          });
        }
      }

      return resp;
    },
    [adminEmail, setAdminSession]
  );

  // Auth / Login state
  const [authError, setAuthError] = useState<string | null>(null);
  const [backendAuthError, setBackendAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [loginEmail, setLoginEmail] = useState(ADMIN_LOGIN_ID);
  const [loginPassword, setLoginPassword] = useState('');
  const [bootstrapPassword, setBootstrapPassword] = useState('');
  const [bootstrapConfirm, setBootstrapConfirm] = useState('');

  const isFirebaseOwner =
    adminAuthMode === 'firebase' && Boolean(auth.currentUser && isVerifiedOwnerUser(auth.currentUser));
  const isHostingerMysql =
    gatewayConfig.backend === 'hostinger-mysql' || adminStatusInfo.backend === 'hostinger-mysql';

  // Dashboard navigation & settings state
  const [tab, setTab] = useState<AdminTab>('products');
  const [cfSettings, setCfSettings] = useState<AdminCashfreeSettings>({
    enabled: true,
    appId: '',
    hasSecretKey: false,
    env: 'production',
    updatedAt: '',
  });
  const [cfSecretInput, setCfSecretInput] = useState('');
  const [cfSaving, setCfSaving] = useState(false);
  const [cfTesting, setCfTesting] = useState(false);
  const [cfBanner, setCfBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [pixelSettings, setPixelSettings] = useState<AdminPixelSettings>({
    enabled: true,
    pixelId: '',
    updatedAt: '',
  });
  const [pixelSaving, setPixelSaving] = useState(false);
  const [pixelBanner, setPixelBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Orders state
  const [nodeOrders, setNodeOrders] = useState<Order[]>([]);
  const [fsOrders, setFsOrders] = useState<Order[]>([]);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderPayFilter, setOrderPayFilter] = useState<'ALL' | 'PAID' | 'PENDING' | 'FAILED'>('ALL');
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);
  const syncedOrderSigRef = useRef<Map<string, string>>(new Map());

  // Customer Chat state
  const [chatMsgs, setChatMsgs] = useState<SupportChatMessage[]>([]);
  const [fsChats, setFsChats] = useState<SupportChatMessage[]>([]);
  const [activePhone, setActivePhone] = useState<string>('');
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  // Firestore Database panel state
  const [fsCounts, setFsCounts] = useState<FirestoreCollectionCounts | null>(null);
  const [fsSyncing, setFsSyncing] = useState<string | null>(null);
  const [fsProgress, setFsProgress] = useState<string>('');
  const [fsStatusMsg, setFsStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Categories state
  const [adminCategories, setAdminCategories] = useState<CollectionInfo[]>(
    liveStoreCategories.length ? liveStoreCategories : COLLECTIONS
  );
  const [catDrafts, setCatDrafts] = useState<Record<string, CollectionInfo>>({});
  const [newCatLabel, setNewCatLabel] = useState('');
  const [newCatSlug, setNewCatSlug] = useState('');
  const [newCatTheme, setNewCatTheme] = useState<CategoryTheme>('yellow');
  const [newCatOrder, setNewCatOrder] = useState('5');
  const [newCatOnHome, setNewCatOnHome] = useState(true);
  const [savingCatSlug, setSavingCatSlug] = useState<string | null>(null);
  const [confirmDeleteCatSlug, setConfirmDeleteCatSlug] = useState<string | null>(null);
  const [catReassignMap, setCatReassignMap] = useState<Record<string, string>>({});

  // Products state
  const [adminProducts, setAdminProducts] = useState<Product[]>(liveStoreProducts);
  const [prodSearch, setProdSearch] = useState('');
  const [prodCatFilter, setProdCatFilter] = useState('ALL');
  const [prodStockFilter, setProdStockFilter] = useState<'ALL' | 'IN_STOCK' | 'LOW_OUT'>('ALL');
  const [prodLimit, setProdLimit] = useState(24);
  const [showCreateProduct, setShowCreateProduct] = useState(false);
  const [newProdTitle, setNewProdTitle] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('shirt-short');
  const [newProdPrice, setNewProdPrice] = useState('599');
  const [newProdMrp, setNewProdMrp] = useState('1499');
  const [newProdStockQty, setNewProdStockQty] = useState('100');
  const [newProdInStock, setNewProdInStock] = useState(true);
  const [newProdSku, setNewProdSku] = useState('');
  const [newProdSizes, setNewProdSizes] = useState(DEFAULT_SIZES_TEXT);
  const [newProdDesc, setNewProdDesc] = useState('');
  const [newProdImages, setNewProdImages] = useState<string[]>([]);
  const [newProdImageUrlInput, setNewProdImageUrlInput] = useState('');
  const [newProdOnHome, setNewProdOnHome] = useState(true);
  const [uploadingTarget, setUploadingTarget] = useState<'new' | 'edit' | null>(null);
  const [savingProdId, setSavingProdId] = useState<string | null>(null);
  const [confirmDeleteProdId, setConfirmDeleteProdId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<ProductEditDraft | null>(null);
  const [editImageUrlInput, setEditImageUrlInput] = useState('');
  const [quickEdits, setQuickEdits] = useState<
    Record<string, { price: string; mrp: string; stockQty: string }>
  >({});

  // Customers state
  const [adminCustomers, setAdminCustomers] = useState<AdminCustomerSummary[]>([]);
  const [custSearch, setCustSearch] = useState('');
  const [expandedCustomerMobile, setExpandedCustomerMobile] = useState<string | null>(null);

  // Website Settings state
  const [siteSettingsDraft, setSiteSettingsDraft] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);
  const [siteSaving, setSiteSaving] = useState(false);
  const [siteBanner, setSiteBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Local Hostinger config.php generator state (used only when MySQL DB isn't connected yet)
  const [cfgDbHost, setCfgDbHost] = useState('localhost');
  const [cfgDbName, setCfgDbName] = useState('');
  const [cfgDbUser, setCfgDbUser] = useState('');
  const [cfgDbPass, setCfgDbPass] = useState('');

  // Security password change state
  const [secCurrentPass, setSecCurrentPass] = useState('');
  const [secNewPass, setSecNewPass] = useState('');
  const [secConfirmPass, setSecConfirmPass] = useState('');
  const [secSaving, setSecSaving] = useState(false);
  const [secBanner, setSecBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const adminOrders = useMemo(() => {
    const byRef = new Map<string, Order>();
    for (const o of fsOrders) {
      byRef.set(o.ref, o);
    }
    for (const o of nodeOrders) {
      byRef.set(o.ref, o);
    }
    return Array.from(byRef.values()).sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return tb - ta;
    });
  }, [fsOrders, nodeOrders]);

  const syncCatDrafts = useCallback((cats: CollectionInfo[]) => {
    const sorted = [...cats].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    setAdminCategories(sorted);
    const nextDrafts: Record<string, CollectionInfo> = {};
    for (const c of sorted) {
      nextDrafts[c.slug] = {
        ...c,
        sortOrder: c.sortOrder ?? 0,
        showOnHome: c.showOnHome !== false,
        hidden: Boolean(c.hidden),
      };
    }
    setCatDrafts(nextDrafts);
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!adminAuthenticated && !adminToken) return;

    try {
      const [cfRes, pxRes, ordRes, chatRes, prodRes, catRes, custRes, siteRes] = await Promise.all([
        adminFetch('/api/admin/cashfree'),
        adminFetch('/api/admin/pixel'),
        adminFetch('/api/admin/orders'),
        adminFetch('/api/admin/chats'),
        adminFetch('/api/admin/products'),
        adminFetch('/api/admin/categories'),
        adminFetch('/api/admin/customers'),
        adminFetch('/api/admin/site-settings'),
      ]);

      if (cfRes.status === 401 || ordRes.status === 401 || prodRes.status === 401) {
        const failedRes = cfRes.status === 401 ? cfRes : ordRes.status === 401 ? ordRes : prodRes;
        const errPayload = await failedRes.json().catch(() => ({} as { error?: string }));
        const errMsg =
          (typeof errPayload?.error === 'string' && errPayload.error) ||
          'Admin session expired or could not be verified (HTTP 401).';

        if (!isVerifiedOwnerUser(auth.currentUser)) {
          setAdminSession(null, null, null, null);
          setAuthError(errMsg);
          return;
        }
        setBackendAuthError(errMsg);
        return;
      }

      const serverErrRes = [cfRes, pxRes, ordRes, chatRes, prodRes, catRes, custRes, siteRes].find(
        (r) => r.status >= 500
      );
      if (serverErrRes) {
        const errPayload = await serverErrRes.json().catch(() => ({} as { error?: string }));
        const errMsg =
          (typeof errPayload?.error === 'string' && errPayload.error) ||
          `Backend database error (HTTP ${serverErrRes.status}). Check api/config.php MySQL details.`;
        setBackendAuthError(errMsg);
      } else {
        setBackendAuthError(null);
      }

      if (cfRes.ok) {
        const cfData = (await cfRes.json()) as AdminCashfreeSettings;
        setCfSettings(cfData);
      }
      if (pxRes.ok) {
        const pxData = (await pxRes.json()) as AdminPixelSettings;
        setPixelSettings(pxData);
      }
      if (ordRes.ok) {
        const ordData = await ordRes.json();
        if (Array.isArray(ordData.orders)) {
          const loaded = ordData.orders as Order[];
          setNodeOrders(loaded);
          if (isFirebaseOwner) {
            for (const ord of loaded) {
              const sig = `${ord.status}|${ord.paymentStatus || ''}`;
              if (syncedOrderSigRef.current.get(ord.ref) !== sig) {
                syncedOrderSigRef.current.set(ord.ref, sig);
                void syncAdminOrderToFirestore(ord).catch(() => {});
              }
            }
          }
        }
      }
      if (chatRes.ok) {
        const chatData = await chatRes.json();
        if (Array.isArray(chatData.messages)) {
          setChatMsgs(chatData.messages);
          if (chatData.messages.length > 0) {
            setActivePhone((prev) => prev || chatData.messages[chatData.messages.length - 1].phone);
          }
        }
      }
      if (prodRes.ok) {
        const prodData = await prodRes.json();
        if (Array.isArray(prodData.products)) {
          setAdminProducts(prodData.products as Product[]);
        }
        if (Array.isArray(prodData.categories) && prodData.categories.length > 0) {
          syncCatDrafts(prodData.categories as CollectionInfo[]);
        }
      }
      if (catRes.ok) {
        const catData = await catRes.json();
        if (Array.isArray(catData.categories) && catData.categories.length > 0) {
          syncCatDrafts(catData.categories as CollectionInfo[]);
        }
      }
      if (custRes.ok) {
        const custData = await custRes.json();
        if (Array.isArray(custData.customers)) {
          setAdminCustomers(custData.customers as AdminCustomerSummary[]);
        }
      }
      if (siteRes.ok) {
        const siteData = await siteRes.json();
        const nextSite = siteData?.siteSettings || (siteData?.storeName ? siteData : null);
        if (nextSite) {
          setSiteSettingsDraft({
            ...DEFAULT_SITE_SETTINGS,
            ...(nextSite as SiteSettings),
          });
        }
      }

      if (!isHostingerMysql) {
        const counts = await getFirestoreCounts(isFirebaseOwner).catch(() => null);
        if (counts) setFsCounts(counts);
      }
    } catch {
      // ignore transient network errors
    }
  }, [adminAuthenticated, adminToken, isFirebaseOwner, isHostingerMysql, adminFetch, setAdminSession, syncCatDrafts]);

  useEffect(() => {
    if (!adminAuthenticated && !adminToken) return;
    void loadAdminData();
    if (!isFirebaseOwner) return;
    const unsubOrders = subscribeAdminOrders((fsList) => {
      setFsOrders(fsList.map(firestoreSummaryToOrder));
    });
    const unsubChats = subscribeAdminChats((list) => {
      setFsChats(list);
      if (list.length > 0) {
        setActivePhone((prev) => prev || list[list.length - 1].phone);
      }
    });
    return () => {
      unsubOrders();
      unsubChats();
    };
  }, [adminAuthenticated, adminToken, lastAdminEventTick, isFirebaseOwner, loadAdminData]);

  useEffect(() => {
    if (adminCategories.length > 0 && !adminCategories.some((c) => c.slug === newProdCategory)) {
      setNewProdCategory(adminCategories[0].slug);
    }
  }, [adminCategories, newProdCategory]);

  // Auth Handlers
  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBackendAuthError(null);
    setAuthSubmitting(true);
    try {
      const resp = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: loginPassword,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        setAuthError(data.error || `Admin sign-in failed (HTTP ${resp.status}).`);
        return;
      }
      setLoginPassword('');
      csrfRef.current = data.csrfToken || null;
      setAdminSession(null, data.email || OWNER_ADMIN_EMAIL, 'password', data.csrfToken || null);
      await refreshAdminStatus();
      showToast('Signed in to KidsZoon Admin');
    } catch {
      setAuthError('Could not connect to admin backend server.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleBootstrapPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBackendAuthError(null);
    if (bootstrapPassword.length < 8) {
      setAuthError('Admin password must be at least 8 characters.');
      return;
    }
    if (bootstrapPassword !== bootstrapConfirm) {
      setAuthError('Password and confirmation do not match.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const resp = await fetch('/api/admin/bootstrap-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: bootstrapPassword,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        setAuthError(data.error || `Setup failed (HTTP ${resp.status}).`);
        return;
      }
      setBootstrapPassword('');
      setBootstrapConfirm('');
      csrfRef.current = data.csrfToken || null;
      setAdminSession(null, data.email || OWNER_ADMIN_EMAIL, 'password', data.csrfToken || null);
      await refreshAdminStatus();
      showToast('Owner admin password saved & signed in');
    } catch {
      setAuthError('Could not connect to admin backend server.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setBackendAuthError(null);
    setAuthSubmitting(true);
    try {
      const fbUser = await signInOwnerWithGoogle();
      const token = await fbUser.getIdToken(true);
      const ownerEmail = getFirebaseUserEmail(fbUser) || OWNER_ADMIN_EMAIL;
      let csrf: string | null = null;
      try {
        const sessResp = await fetch('/api/admin/session', {
          method: 'POST',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (sessResp.ok) {
          const sessData = (await sessResp.json()) as { csrfToken?: string };
          csrf = sessData.csrfToken || null;
        }
      } catch {
        // fallback to Firebase token
      }
      csrfRef.current = csrf;
      setAdminSession(token, ownerEmail, 'firebase', csrf);
      await refreshAdminStatus();
      showToast('Signed in as store owner');
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : `Google sign-in failed. Please use ${OWNER_ADMIN_EMAIL}.`
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setBackendAuthError(null);
    await adminFetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
    await signOutOwner().catch(() => {});
    csrfRef.current = null;
    tokenRef.current = null;
    setAdminSession(null, null, null, null);
    await refreshAdminStatus();
    showToast('Signed out');
  };

  const handleLogoutAllDevices = async () => {
    setSecBanner(null);
    try {
      const resp = await adminFetch('/api/admin/logout-all', { method: 'POST' });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        setSecBanner({ type: 'err', text: err.error || 'Could not revoke sessions.' });
        return;
      }
      await signOutOwner().catch(() => {});
      csrfRef.current = null;
      tokenRef.current = null;
      setAdminSession(null, null, null, null);
      await refreshAdminStatus();
      showToast('All admin sessions signed out');
    } catch {
      setSecBanner({ type: 'err', text: 'Network error revoking active sessions.' });
    }
  };

  // Image Upload Helper
  const handleUploadFiles = async (files: FileList | null, target: 'new' | 'edit') => {
    if (!files || files.length === 0) return;
    setUploadingTarget(target);
    const uploadedUrls: string[] = [];
    try {
      for (const file of Array.from(files).slice(0, 6)) {
        if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
          showToast(`Skipped "${file.name}": use JPEG, PNG, or WebP`);
          continue;
        }
        if (file.size > 5 * 1024 * 1024) {
          showToast(`Skipped "${file.name}": max file size is 5 MB`);
          continue;
        }
        const dataUrl = await readFileAsDataUrl(file);
        const resp = await adminFetch('/api/admin/uploads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl }),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && typeof data.url === 'string') {
          uploadedUrls.push(data.url);
        } else {
          showToast(data.error || `Upload failed for ${file.name}`);
        }
      }
      if (uploadedUrls.length > 0) {
        if (target === 'new') {
          setNewProdImages((prev) => Array.from(new Set([...prev, ...uploadedUrls])).slice(0, 10));
        } else {
          setEditDraft((prev) =>
            prev ? { ...prev, images: Array.from(new Set([...prev.images, ...uploadedUrls])).slice(0, 10) } : prev
          );
        }
        showToast(`${uploadedUrls.length} image${uploadedUrls.length > 1 ? 's' : ''} uploaded`);
      }
    } catch {
      showToast('Error uploading image');
    } finally {
      setUploadingTarget(null);
    }
  };

  // Product Management Handlers
  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newProdImages.length === 0) {
      showToast('Upload at least 1 product photo or add an image URL');
      return;
    }
    setSavingProdId('__NEW__');
    try {
      const parsedStock = Math.max(0, Math.round(Number(newProdStockQty) || 0));
      const resp = await adminFetch('/api/admin/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newProdTitle.trim(),
          category: newProdCategory,
          price: Number(newProdPrice),
          mrp: Number(newProdMrp),
          stockQty: parsedStock,
          inStock: newProdInStock && parsedStock > 0,
          sku: newProdSku.trim(),
          sizes: parseSizesText(newProdSizes),
          description: newProdDesc.trim(),
          images: newProdImages,
          onHome: newProdOnHome,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.product) {
        const added = data.product as Product;
        setAdminProducts((prev) => [added, ...prev]);
        if (isFirebaseOwner && !isHostingerMysql) {
          await upsertFirestoreProduct(added).catch(() => {});
        }
        setNewProdTitle('');
        setNewProdStockQty('100');
        setNewProdInStock(true);
        setNewProdSku('');
        setNewProdDesc('');
        setNewProdImages([]);
        setNewProdImageUrlInput('');
        setShowCreateProduct(false);
        showToast('Product published live to storefront');
      } else {
        showToast(data.error || 'Could not add product');
      }
    } finally {
      setSavingProdId(null);
    }
  };

  const openEditProduct = async (p: Product) => {
    setEditImageUrlInput('');
    const currentStock = typeof p.stockQty === 'number' ? p.stockQty : 100;
    setEditDraft({
      id: p.id,
      title: p.title,
      category: p.category,
      price: String(p.price),
      mrp: String(p.mrp || p.price),
      stockQty: String(currentStock),
      inStock: p.inStock !== false && currentStock > 0,
      sku: p.sku || '',
      sizesText: p.sizes?.length ? p.sizes.join(', ') : DEFAULT_SIZES_TEXT,
      description: productDescriptionToText(p),
      images: [...(p.images || [])],
      onHome: Boolean(p.onHome),
      hidden: Boolean(p.hidden),
      loadingDetail: true,
    });
    const full = await getProductDetail(p.id).catch(() => null);
    if (full) {
      setEditDraft((cur) => {
        if (!cur || cur.id !== p.id) return cur;
        const fullStock = typeof full.stockQty === 'number' ? full.stockQty : Number(cur.stockQty || 100);
        return {
          ...cur,
          stockQty: String(fullStock),
          inStock: full.inStock !== undefined ? Boolean(full.inStock) : cur.inStock,
          sku: full.sku ?? cur.sku,
          sizesText: full.sizes?.length ? full.sizes.join(', ') : cur.sizesText,
          description: productDescriptionToText(full) || cur.description,
          images: full.images?.length ? [...full.images] : cur.images,
          loadingDetail: false,
        };
      });
    } else {
      setEditDraft((cur) => (cur && cur.id === p.id ? { ...cur, loadingDetail: false } : cur));
    }
  };

  const handleSaveEditProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDraft) return;
    if (editDraft.images.length === 0) {
      showToast('Keep at least 1 product image');
      return;
    }
    setSavingProdId(editDraft.id);
    try {
      const parsedStock = Math.max(0, Math.round(Number(editDraft.stockQty) || 0));
      const resp = await adminFetch(`/api/admin/products/${encodeURIComponent(editDraft.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editDraft.title.trim(),
          category: editDraft.category,
          price: Number(editDraft.price),
          mrp: Number(editDraft.mrp),
          stockQty: parsedStock,
          inStock: editDraft.inStock && parsedStock > 0,
          sku: editDraft.sku.trim(),
          sizes: parseSizesText(editDraft.sizesText),
          description: editDraft.description,
          images: editDraft.images,
          onHome: editDraft.onHome,
          hidden: editDraft.hidden,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.product) {
        const updated = data.product as Product;
        setAdminProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        if (isFirebaseOwner && !isHostingerMysql) {
          await upsertFirestoreProduct(updated).catch(() => {});
        }
        setEditDraft(null);
        showToast('Product updated live across storefront');
      } else {
        showToast(data.error || 'Could not save product changes');
      }
    } finally {
      setSavingProdId(null);
    }
  };

  const handlePatchProduct = async (productId: string, patch: Record<string, unknown>) => {
    setSavingProdId(productId);
    try {
      const resp = await adminFetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.product) {
        const updated = data.product as Product;
        setAdminProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        setQuickEdits((prev) => {
          if (!prev[productId]) return prev;
          const next = { ...prev };
          delete next[productId];
          return next;
        });
        if (isFirebaseOwner && !isHostingerMysql) {
          await upsertFirestoreProduct(updated).catch(() => {});
        }
        showToast('Product updated in real time');
      } else {
        showToast(data.error || 'Update failed');
      }
    } finally {
      setSavingProdId(null);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    setSavingProdId(productId);
    const target = adminProducts.find((p) => p.id === productId);
    try {
      const resp = await adminFetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
        method: 'DELETE',
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        setAdminProducts((prev) => prev.filter((p) => p.id !== productId));
        if (isFirebaseOwner && !isHostingerMysql) {
          if (target?.isCustom) {
            await deleteFirestoreProduct(productId).catch(() => {});
          } else if (target) {
            await upsertFirestoreProduct({ ...target, hidden: true }).catch(() => {});
          }
        }
        setConfirmDeleteProdId(null);
        if (editDraft?.id === productId) setEditDraft(null);
        showToast('Product deleted from live storefront');
      } else {
        showToast(data.error || 'Delete failed');
      }
    } finally {
      setSavingProdId(null);
    }
  };

  // Category Management Handlers
  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCatSlug('__NEW__');
    try {
      const resp = await adminFetch('/api/admin/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: newCatLabel.trim(),
          slug: newCatSlug.trim() || undefined,
          colorTheme: newCatTheme,
          sortOrder: Number(newCatOrder) || adminCategories.length + 1,
          showOnHome: newCatOnHome,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && Array.isArray(data.categories)) {
        const nextCats = data.categories as CollectionInfo[];
        syncCatDrafts(nextCats);
        if (isFirebaseOwner && !isHostingerMysql) {
          const targetSlug = (data.category?.slug || newCatSlug.trim() || newCatLabel.trim())
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-+|-+$/g, '');
          const createdCat =
            (data.category as CollectionInfo | undefined) ||
            nextCats.find((c) => c.slug === targetSlug) ||
            nextCats.find((c) => c.label.toLowerCase() === newCatLabel.trim().toLowerCase());
          if (createdCat) {
            await upsertFirestoreCategory(createdCat).catch(() => {});
          }
        }
        setNewCatLabel('');
        setNewCatSlug('');
        setNewCatOrder(String(nextCats.length + 1));
        showToast('Category added & synced live');
      } else {
        showToast(data.error || 'Could not create category');
      }
    } finally {
      setSavingCatSlug(null);
    }
  };

  const handleSaveCategory = async (slug: string) => {
    const draft = catDrafts[slug];
    if (!draft) return;
    setSavingCatSlug(slug);
    try {
      const resp = await adminFetch(`/api/admin/categories/${encodeURIComponent(slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: draft.label.trim(),
          colorTheme: draft.colorTheme,
          sortOrder: Number(draft.sortOrder ?? 0),
          showOnHome: draft.showOnHome !== false,
          hidden: Boolean(draft.hidden),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && Array.isArray(data.categories)) {
        const nextCats = data.categories as CollectionInfo[];
        syncCatDrafts(nextCats);
        setAdminProducts((prev) =>
          prev.map((p) => (p.category === slug ? { ...p, categoryLabel: draft.label.trim() } : p))
        );
        if (isFirebaseOwner && !isHostingerMysql) {
          const savedCat = nextCats.find((c) => c.slug === slug);
          if (savedCat) {
            await upsertFirestoreCategory(savedCat).catch(() => {});
          }
        }
        showToast('Category updated across navigation & home');
      } else {
        showToast(data.error || 'Could not update category');
      }
    } finally {
      setSavingCatSlug(null);
    }
  };

  const handleDeleteCategory = async (slug: string) => {
    const fallback =
      catReassignMap[slug] || adminCategories.find((c) => c.slug !== slug)?.slug || '';
    if (!fallback) {
      showToast('At least one category must remain active');
      return;
    }
    setSavingCatSlug(slug);
    try {
      const resp = await adminFetch(
        `/api/admin/categories/${encodeURIComponent(slug)}?reassignTo=${encodeURIComponent(fallback)}`,
        { method: 'DELETE' }
      );
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && Array.isArray(data.categories)) {
        const nextCats = data.categories as CollectionInfo[];
        syncCatDrafts(nextCats);
        const nextCat = nextCats.find((c) => c.slug === fallback);
        if (nextCat) {
          const affected: Product[] = [];
          setAdminProducts((prev) =>
            prev.map((p) => {
              if (p.category === slug) {
                const updatedProd = { ...p, category: nextCat.slug, categoryLabel: nextCat.label };
                affected.push(updatedProd);
                return updatedProd;
              }
              return p;
            })
          );
          if (isFirebaseOwner && !isHostingerMysql) {
            await deleteFirestoreCategory(slug).catch(() => {});
            if (affected.length > 0 && affected.length <= 200) {
              await syncProductsBatchToFirestore(affected).catch(() => {});
            }
          }
        } else if (isFirebaseOwner && !isHostingerMysql) {
          await deleteFirestoreCategory(slug).catch(() => {});
        }
        setConfirmDeleteCatSlug(null);
        showToast('Category deleted & products reassigned');
      } else {
        showToast(data.error || 'Could not delete category');
      }
    } finally {
      setSavingCatSlug(null);
    }
  };

  // Cashfree & Pixel Handlers
  const handleSaveCashfree = async (e: React.FormEvent) => {
    e.preventDefault();
    setCfSaving(true);
    setCfBanner(null);
    try {
      const resp = await adminFetch('/api/admin/cashfree', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appId: cfSettings.appId,
          secretKey: cfSecretInput.trim() || undefined,
          env: cfSettings.env,
          enabled: cfSettings.enabled,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setCfBanner({ type: 'err', text: data.error || 'Could not save Cashfree keys.' });
        return;
      }
      const savedCf = data as AdminCashfreeSettings;
      setCfSettings(savedCf);
      setCfSecretInput('');
      if (isFirebaseOwner && !isHostingerMysql) {
        await savePublicStoreSettings(
          {
            cashfreeEnabled: savedCf.enabled,
            cashfreeEnv: savedCf.env,
            facebookPixelEnabled: pixelSettings.enabled,
            facebookPixelId: pixelSettings.pixelId,
          },
          siteSettingsDraft
        ).catch(() => {});
      }
      setCfBanner({
        type: 'ok',
        text: 'Payment gateway updated & synced in real time.',
      });
      showToast('Cashfree gateway saved');
    } catch {
      setCfBanner({ type: 'err', text: 'Network error saving Cashfree settings.' });
    } finally {
      setCfSaving(false);
    }
  };

  const handleTestCashfree = async () => {
    setCfTesting(true);
    setCfBanner(null);
    try {
      const resp = await adminFetch('/api/admin/cashfree/test', {
        method: 'POST',
      });
      const data = await resp.json().catch(() => ({}));
      if (data.settings) setCfSettings(data.settings);
      if (!resp.ok || !data.ok) {
        setCfBanner({ type: 'err', text: data.error || 'Cashfree API verification failed.' });
      } else {
        setCfBanner({ type: 'ok', text: data.message || 'Cashfree API keys verified!' });
      }
    } catch {
      setCfBanner({ type: 'err', text: 'Failed to reach Cashfree verification endpoint.' });
    } finally {
      setCfTesting(false);
    }
  };

  const handleSavePixel = async (e: React.FormEvent) => {
    e.preventDefault();
    setPixelSaving(true);
    setPixelBanner(null);

    const cleanId = pixelSettings.pixelId.trim();
    if (cleanId && !/^\d{10,22}$/.test(cleanId)) {
      setPixelBanner({
        type: 'err',
        text: 'Facebook Pixel ID must be a 10 to 22 digit number (e.g. 1146580841571722).',
      });
      setPixelSaving(false);
      return;
    }

    try {
      const resp = await adminFetch('/api/admin/pixel', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pixelId: cleanId,
          enabled: pixelSettings.enabled,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setPixelBanner({ type: 'err', text: data.error || 'Could not save Facebook Pixel.' });
        return;
      }
      const savedPx = data as AdminPixelSettings;
      setPixelSettings(savedPx);
      if (isFirebaseOwner && !isHostingerMysql) {
        await savePublicStoreSettings(
          {
            cashfreeEnabled: cfSettings.enabled,
            cashfreeEnv: cfSettings.env,
            facebookPixelEnabled: savedPx.enabled,
            facebookPixelId: savedPx.pixelId,
          },
          siteSettingsDraft
        ).catch(() => {});
      }
      setPixelBanner({
        type: 'ok',
        text: cleanId
          ? `Facebook Pixel ${cleanId} updated live across storefront!`
          : 'Facebook Pixel cleared.',
      });
      showToast('Facebook Pixel updated live');
    } catch {
      setPixelBanner({ type: 'err', text: 'Network error saving Facebook Pixel.' });
    } finally {
      setPixelSaving(false);
    }
  };

  // Order Handlers
  const handleUpdateOrderStatus = async (orderId: string, nextStatus: string) => {
    try {
      const resp = await adminFetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.order) {
        const updatedOrder = data.order as Order;
        setNodeOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)));
        if (isFirebaseOwner && !isHostingerMysql) {
          await syncAdminOrderToFirestore(updatedOrder).catch(() => {});
        }
        showToast('Order status updated live');
      } else {
        showToast(data.error || 'Could not update order');
      }
    } catch {
      showToast('Network error updating order');
    }
  };

  const handleSyncPayment = async (orderId: string) => {
    setSyncingOrderId(orderId);
    try {
      const resp = await adminFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/sync-payment`, {
        method: 'POST',
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.order) {
        const updatedOrder = data.order as Order;
        setNodeOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)));
        if (isFirebaseOwner && !isHostingerMysql) {
          await syncAdminOrderToFirestore(updatedOrder).catch(() => {});
        }
        showToast(`Cashfree status: ${updatedOrder.paymentStatus}`);
      } else {
        showToast(data.error || 'Could not sync Cashfree status');
      }
    } catch {
      showToast('Sync request failed');
    } finally {
      setSyncingOrderId(null);
    }
  };

  // Chat Handlers
  const handleSendAdminReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePhone || !replyText.trim()) return;
    setSendingReply(true);
    try {
      const resp = await adminFetch('/api/admin/chats/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: activePhone, body: replyText.trim() }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        if (isFirebaseOwner && !isHostingerMysql && data?.message) {
          await syncAdminChatToFirestore(data.message as SupportChatMessage).catch(() => {});
        }
        setReplyText('');
        await loadAdminData();
      } else {
        showToast(data.error || 'Could not send reply');
      }
    } finally {
      setSendingReply(false);
    }
  };

  // Security Password Change
  const handleUpdateSecurityPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecBanner(null);
    if (secNewPass.length < 8) {
      setSecBanner({ type: 'err', text: 'New password must be at least 8 characters.' });
      return;
    }
    if (secNewPass !== secConfirmPass) {
      setSecBanner({ type: 'err', text: 'New password and confirmation do not match.' });
      return;
    }
    setSecSaving(true);
    try {
      const resp = await adminFetch('/api/admin/security/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: secCurrentPass,
          newPassword: secNewPass,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        setSecBanner({ type: 'err', text: data.error || 'Failed to update password.' });
        return;
      }
      if (data.csrfToken) {
        csrfRef.current = data.csrfToken;
        setAdminSession(tokenRef.current, adminEmail || OWNER_ADMIN_EMAIL, 'password', data.csrfToken);
      }
      setSecCurrentPass('');
      setSecNewPass('');
      setSecConfirmPass('');
      await refreshAdminStatus();
      setSecBanner({
        type: 'ok',
        text: data.message || 'Owner admin password updated securely and session rotated.',
      });
      showToast('Admin password updated');
    } catch {
      setSecBanner({ type: 'err', text: 'Network error updating admin password.' });
    } finally {
      setSecSaving(false);
    }
  };

  // Website Settings Save Handler
  const handleSaveSiteSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSiteSaving(true);
    setSiteBanner(null);
    try {
      const resp = await adminFetch('/api/admin/site-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(siteSettingsDraft),
      });
      const data = await resp.json().catch(() => ({}));
      const savedSite = data?.siteSettings || (data?.storeName ? data : null);
      if (!resp.ok || !savedSite) {
        setSiteBanner({ type: 'err', text: data.error || 'Could not save website settings.' });
        return;
      }
      const nextSite: SiteSettings = {
        ...DEFAULT_SITE_SETTINGS,
        ...(savedSite as SiteSettings),
      };
      setSiteSettingsDraft(nextSite);
      if (isFirebaseOwner && !isHostingerMysql) {
        await savePublicStoreSettings(
          {
            cashfreeEnabled: cfSettings.enabled,
            cashfreeEnv: cfSettings.env,
            facebookPixelEnabled: pixelSettings.enabled,
            facebookPixelId: pixelSettings.pixelId,
          },
          nextSite
        ).catch(() => {});
      }
      setSiteBanner({
        type: 'ok',
        text: 'Website settings saved & synced live across storefront.',
      });
      showToast('Website settings updated live');
    } catch {
      setSiteBanner({ type: 'err', text: 'Network error saving website settings.' });
    } finally {
      setSiteSaving(false);
    }
  };

  // Firestore Database Sync Helpers (Explicit User Actions)
  const refreshFirestoreCounts = async () => {
    setFsStatusMsg(null);
    const counts = await getFirestoreCounts(isFirebaseOwner).catch(() => null);
    if (counts) {
      setFsCounts(counts);
      showToast('Firestore document counts refreshed');
    } else {
      setFsStatusMsg({ type: 'err', text: 'Could not read Firestore counts right now.' });
    }
  };

  const requireGoogleOwnerForFirestore = (): boolean => {
    if (!isFirebaseOwner) {
      setFsStatusMsg({
        type: 'err',
        text: `Direct Firestore sync requires Google Sign-In with ${OWNER_ADMIN_EMAIL}. Click "Connect Google for Live Firestore Sync" above first.`,
      });
      return false;
    }
    return true;
  };

  const handleSyncSettingsToFirestore = async () => {
    if (!requireGoogleOwnerForFirestore()) return;
    setFsSyncing('settings');
    setFsStatusMsg(null);
    try {
      await savePublicStoreSettings(
        {
          cashfreeEnabled: cfSettings.enabled,
          cashfreeEnv: cfSettings.env,
          facebookPixelEnabled: pixelSettings.enabled,
          facebookPixelId: pixelSettings.pixelId,
        },
        siteSettingsDraft
      );
      await refreshFirestoreCounts();
      setFsStatusMsg({
        type: 'ok',
        text: 'Store settings, Meta Pixel, and Cashfree mode synced to /storeSettings/public.',
      });
      showToast('Settings & Pixel synced to Firestore');
    } catch (err) {
      setFsStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to sync store settings.',
      });
    } finally {
      setFsSyncing(null);
    }
  };

  const handleSyncCategoriesToFirestore = async () => {
    if (!requireGoogleOwnerForFirestore()) return;
    setFsSyncing('categories');
    setFsStatusMsg(null);
    try {
      for (const cat of adminCategories) {
        await upsertFirestoreCategory(cat);
      }
      await refreshFirestoreCounts();
      setFsStatusMsg({
        type: 'ok',
        text: `${adminCategories.length} categories synced to /categories.`,
      });
      showToast('Categories synced to Firestore');
    } catch (err) {
      setFsStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to sync categories.',
      });
    } finally {
      setFsSyncing(null);
    }
  };

  const handleSyncOrdersAndChatsToFirestore = async () => {
    if (!requireGoogleOwnerForFirestore()) return;
    setFsSyncing('orders');
    setFsStatusMsg(null);
    try {
      for (const ord of nodeOrders) {
        await syncAdminOrderToFirestore(ord);
      }
      for (const msg of chatMsgs) {
        await syncAdminChatToFirestore(msg);
      }
      await refreshFirestoreCounts();
      setFsStatusMsg({
        type: 'ok',
        text: `${nodeOrders.length} orders and ${chatMsgs.length} chat messages synced to Firestore.`,
      });
      showToast('Orders & chats synced to Firestore');
    } catch (err) {
      setFsStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to sync orders and chats.',
      });
    } finally {
      setFsSyncing(null);
    }
  };

  const handleSyncProductsToFirestore = async (onlyFeatured: boolean) => {
    if (!requireGoogleOwnerForFirestore()) return;
    const targets = onlyFeatured
      ? adminProducts.filter((p) => p.onHome || p.isCustom)
      : adminProducts;
    if (targets.length === 0) {
      setFsStatusMsg({ type: 'err', text: 'No matching products to sync.' });
      return;
    }
    setFsSyncing(onlyFeatured ? 'featured' : 'catalog');
    setFsProgress(`0 / ${targets.length}`);
    setFsStatusMsg(null);
    try {
      const written = await syncProductsBatchToFirestore(targets, (done, total) => {
        setFsProgress(`${done} / ${total}`);
      });
      await refreshFirestoreCounts();
      setFsStatusMsg({
        type: 'ok',
        text: `${written} products synced live to Firestore /products.`,
      });
      showToast(`${written} products synced to Firestore`);
    } catch (err) {
      setFsStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to sync products.',
      });
    } finally {
      setFsSyncing(null);
      setFsProgress('');
    }
  };

  // Filtered Lists
  const filteredAdminProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    return adminProducts.filter((p) => {
      if (prodCatFilter !== 'ALL' && p.category !== prodCatFilter) return false;
      const qty = typeof p.stockQty === 'number' ? p.stockQty : 100;
      const isAvail = p.inStock !== false && qty > 0;
      if (prodStockFilter === 'IN_STOCK' && !isAvail) return false;
      if (prodStockFilter === 'LOW_OUT' && isAvail && qty > 10) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.categoryLabel.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q)
      );
    });
  }, [adminProducts, prodSearch, prodCatFilter, prodStockFilter]);

  const filteredAdminCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    if (!q) return adminCustomers;
    return adminCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q)
    );
  }, [adminCustomers, custSearch]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return adminOrders.filter((ord) => {
      if (orderPayFilter !== 'ALL' && (ord.paymentStatus || 'PENDING') !== orderPayFilter) {
        return false;
      }
      if (!q) return true;
      const fullName = `${ord.address.fname || ''} ${ord.address.lname || ''}`.toLowerCase();
      return (
        ord.ref.toLowerCase().includes(q) ||
        fullName.includes(q) ||
        (ord.address.number || '').toLowerCase().includes(q) ||
        (ord.address.city || '').toLowerCase().includes(q)
      );
    });
  }, [adminOrders, orderSearch, orderPayFilter]);

  const categoryProductCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of adminProducts) {
      counts[p.category] = (counts[p.category] || 0) + 1;
    }
    return counts;
  }, [adminProducts]);

  const mergedChatMsgs = useMemo(() => {
    const byId = new Map<string, SupportChatMessage>();
    for (const m of fsChats) byId.set(m.id, m);
    for (const m of chatMsgs) byId.set(m.id, m);
    return Array.from(byId.values()).sort(
      (a, b) => (Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0)
    );
  }, [fsChats, chatMsgs]);

  const chatPhones = useMemo(() => {
    const map = new Map<string, { phone: string; name: string; lastBody: string; time: string }>();
    for (const m of mergedChatMsgs) {
      map.set(m.phone, {
        phone: m.phone,
        name: m.customerName || 'Shopper',
        lastBody: m.body,
        time: m.createdAt,
      });
    }
    return Array.from(map.values()).reverse();
  }, [mergedChatMsgs]);

  const activeChatThread = useMemo(
    () => mergedChatMsgs.filter((m) => m.phone === activePhone),
    [mergedChatMsgs, activePhone]
  );

  const paidRevenue = useMemo(
    () =>
      adminOrders
        .filter((o) => o.paymentStatus === 'PAID')
        .reduce((sum, o) => sum + (o.total || 0), 0),
    [adminOrders]
  );

  const webhookUrl = `${window.location.origin}/api/payments/cashfree/webhook`;

  // Sign-In Screen
  if (!adminAuthenticated && !adminToken) {
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '72vh', padding: '44px 0 72px' }}>
        <div className="page-width" style={{ maxWidth: 480 }}>
          <div className="acc-card">
            <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>
              Owner Admin Sign In
            </h1>
            <p className="muted" style={{ marginBottom: 14, fontSize: 13.5 }}>
              Protected by HTTP-only session cookies, CSRF validation, and salted password hashing.
            </p>
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: 12, fontSize: 13, marginBottom: 16, color: '#166534' }}>
              <strong>🔑 Default Admin Credentials:</strong><br />
              Admin ID: <code>kidezoneadmin</code><br />
              Password: <code>admin@123</code>
            </div>

            {!adminStatusInfo.dbConnected && (
              <div
                style={{
                  background: '#faf9f4',
                  border: '1px solid var(--c2)',
                  borderRadius: 10,
                  padding: 14,
                  marginBottom: 16,
                  fontSize: 13,
                }}
              >
                <strong style={{ display: 'block', marginBottom: 6, color: '#b3261e' }}>
                  Hostinger MySQL Not Connected Yet
                </strong>
                <p className="muted" style={{ margin: '0 0 10px', fontSize: 12.5 }}>
                  {adminStatusInfo.dbError ||
                    'Your MySQL details are not set in api/config.php yet. Enter your Hostinger MySQL details below to download ready-made config.php directly from your browser (nothing leaves your computer).'}
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                  <input
                    className="form-control"
                    placeholder="MySQL DB Name (u123_kidszoon)"
                    value={cfgDbName}
                    onChange={(e) => setCfgDbName(e.target.value)}
                  />
                  <input
                    className="form-control"
                    placeholder="MySQL User (u123_admin)"
                    value={cfgDbUser}
                    onChange={(e) => setCfgDbUser(e.target.value)}
                  />
                  <input
                    type="password"
                    className="form-control"
                    placeholder="MySQL Password"
                    value={cfgDbPass}
                    onChange={(e) => setCfgDbPass(e.target.value)}
                  />
                  <input
                    className="form-control"
                    placeholder="Host (localhost)"
                    value={cfgDbHost}
                    onChange={(e) => setCfgDbHost(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="hz-btn"
                    style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                    onClick={() => {
                      if (!cfgDbName.trim() || !cfgDbUser.trim()) {
                        showToast('Enter MySQL DB Name and Username first');
                        return;
                      }
                      const phpContent = [
                        '<?php',
                        'return [',
                        `    'DB_HOST' => '${escapePhpSingleQuote(cfgDbHost.trim() || 'localhost')}',`,
                        `    'DB_PORT' => '3306',`,
                        `    'DB_NAME' => '${escapePhpSingleQuote(cfgDbName.trim())}',`,
                        `    'DB_USER' => '${escapePhpSingleQuote(cfgDbUser.trim())}',`,
                        `    'DB_PASS' => '${escapePhpSingleQuote(cfgDbPass)}',`,
                        `    'ALLOWED_ORIGIN' => '',`,
                        `    'KZ_SESSION_SECRET' => '${generateRandomHex(24)}',`,
                        `    'KZ_OWNER_EMAIL' => '${escapePhpSingleQuote(OWNER_ADMIN_EMAIL)}',`,
                        `    'CASHFREE_ENV' => 'production',`,
                        `    'CASHFREE_APP_ID' => '',`,
                        `    'CASHFREE_SECRET_KEY' => '',`,
                        `    'FB_PIXEL_ID' => '',`,
                        '];',
                        '',
                      ].join('\n');
                      const blob = new Blob([phpContent], { type: 'application/x-php' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'config.php';
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                      showToast('Downloaded config.php — upload to public_html/api/config.php');
                    }}
                  >
                    Download config.php
                  </button>
                  <button
                    type="button"
                    className="hz-btn hz-btn--secondary"
                    style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                    onClick={() => void refreshAdminStatus()}
                  >
                    Re-check Database
                  </button>
                </div>
              </div>
            )}

            {adminStatusInfo.dbConnected && adminStatusInfo.dbError && (
              <div className="kzx-msg error" style={{ marginBottom: 14 }}>
                {adminStatusInfo.dbError}
              </div>
            )}

            {authError && <div className="kzx-msg error" style={{ marginBottom: 14 }}>{authError}</div>}

            {!adminStatusLoaded ? (
              <p className="muted" style={{ fontSize: 13.5, marginBottom: 18 }}>Checking admin session…</p>
            ) : adminStatusInfo.bootstrapAllowed ? (
              <form onSubmit={handleBootstrapPassword} style={{ marginBottom: 18 }}>
                <div
                  style={{
                    background: '#faf9f4',
                    border: '1px solid var(--c2)',
                    borderRadius: 8,
                    padding: 12,
                    fontSize: 12.5,
                    marginBottom: 14,
                  }}
                >
                  <strong>First-Time Admin Setup:</strong> Create your owner password below (stored securely with salted hashing — never plaintext).
                </div>
                <div className="hz-field" style={{ marginBottom: 10 }}>
                  <label className="form-label" htmlFor="admBootEmail">Admin ID / Username</label>
                  <input
                    id="admBootEmail"
                    type="text"
                    className="form-control"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ marginBottom: 10 }}>
                  <label className="form-label" htmlFor="admBootPass">Create Admin Password (min 8 chars)</label>
                  <input
                    id="admBootPass"
                    type="password"
                    minLength={8}
                    className="form-control"
                    placeholder="Choose a strong password"
                    required
                    value={bootstrapPassword}
                    onChange={(e) => setBootstrapPassword(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ marginBottom: 14 }}>
                  <label className="form-label" htmlFor="admBootPass2">Confirm Password</label>
                  <input
                    id="admBootPass2"
                    type="password"
                    minLength={8}
                    className="form-control"
                    placeholder="Re-enter password"
                    required
                    value={bootstrapConfirm}
                    onChange={(e) => setBootstrapConfirm(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  className="hz-btn hz-btn--block"
                  disabled={authSubmitting}
                >
                  {authSubmitting ? 'Setting up…' : 'Set Owner Password & Open Admin'}
                </button>
                <div style={{ textAlign: 'center', margin: '12px 0', fontSize: 12, opacity: 0.65 }}>
                  OR
                </div>
              </form>
            ) : adminStatusInfo.passwordLoginEnabled ? (
              <form onSubmit={handlePasswordSignIn} style={{ marginBottom: 18 }}>
                <div className="hz-field" style={{ marginBottom: 10 }}>
                  <label className="form-label" htmlFor="admEmail">Admin ID / Username</label>
                  <input
                    id="admEmail"
                    type="text"
                    className="form-control"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ marginBottom: 14 }}>
                  <label className="form-label" htmlFor="admPass">Owner Admin Password</label>
                  <input
                    id="admPass"
                    type="password"
                    className="form-control"
                    placeholder="Enter your /admin password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  className="hz-btn hz-btn--block"
                  disabled={authSubmitting}
                >
                  {authSubmitting ? 'Signing in…' : 'Open Admin Panel'}
                </button>
                <div style={{ textAlign: 'center', margin: '12px 0', fontSize: 12, opacity: 0.65 }}>
                  OR
                </div>
              </form>
            ) : null}

            <button
              type="button"
              className={
                adminStatusInfo.passwordLoginEnabled || adminStatusInfo.bootstrapAllowed
                  ? 'hz-btn hz-btn--secondary hz-btn--block'
                  : 'hz-btn hz-btn--block'
              }
              disabled={authSubmitting}
              onClick={handleGoogleSignIn}
            >
              {authSubmitting ? 'Signing in…' : 'Sign in with Google'}
            </button>

            <div style={{ marginTop: 12 }}>
              <button
                type="button"
                className="hz-btn hz-btn--secondary hz-btn--block"
                onClick={() => navigate('/hostinger')}
              >
                Download Hostinger ZIP + SQL (Without Login)
              </button>
            </div>

            <div style={{ marginTop: 14, textAlign: 'center' }}>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                style={{ fontSize: 13 }}
                onClick={() => navigate('/')}
              >
                Back to Storefront
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const visibleCatalogCount = adminProducts.filter((p) => !p.hidden).length;
  const visibleCategoryCount = adminCategories.filter((c) => !c.hidden).length;

  return (
    <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '76vh', padding: '32px 0 72px' }}>
      <div className="page-width" style={{ maxWidth: 1140 }}>
        {/* Admin Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 16,
            marginBottom: 22,
            paddingBottom: 16,
            borderBottom: '1px solid var(--c2)',
          }}
        >
          <div>
            <h1 className="h3" style={{ margin: 0 }}>
              KidsZoon Store Admin
            </h1>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Signed in as <strong>{adminEmail || OWNER_ADMIN_EMAIL}</strong> ·{' '}
              {isHostingerMysql ? 'Hostinger MySQL (Live Storefront Sync)' : 'Live Backend (Real-Time Sync)'}
            </p>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="hz-btn hz-btn--secondary"
              onClick={() => navigate('/')}
            >
              View Storefront
            </button>
            <button
              type="button"
              className="hz-btn"
              onClick={handleSignOut}
            >
              Sign out
            </button>
          </div>
        </div>

        {backendAuthError && (
          <div
            className="kzx-msg error"
            style={{
              marginBottom: 20,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <span>
              {backendAuthError}
              {adminEmail ? ` (${adminEmail})` : ''}
            </span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                onClick={async () => {
                  await refreshAdminStatus();
                  await loadAdminData();
                }}
              >
                Retry Session
              </button>
              <button
                type="button"
                className="hz-btn"
                style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                disabled={authSubmitting}
                onClick={handleGoogleSignIn}
              >
                {authSubmitting ? 'Signing in…' : 'Sign in again'}
              </button>
            </div>
          </div>
        )}

        {/* Metrics Strip (restrained hairline cards, tabular numbers) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
            marginBottom: 22,
          }}
        >
          <div className="acc-card" style={{ margin: 0, background: 'var(--kz-yellow)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.78 }}>Catalog &amp; Categories</div>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
              {visibleCatalogCount} Products · {visibleCategoryCount} Categories
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>Instant live storefront updates</div>
          </div>

          <div className="acc-card" style={{ margin: 0, background: 'var(--kz-teal)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.78 }}>Orders &amp; Paid Revenue</div>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
              {adminOrders.length} Orders · {formatINR(paidRevenue)}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>Real-time checkout tracking</div>
          </div>

          <div className="acc-card" style={{ margin: 0, background: 'var(--kz-blush)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.78 }}>Cashfree &amp; Meta Pixel</div>
            <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4, wordBreak: 'break-word' }}>
              {cfSettings.appId && cfSettings.hasSecretKey
                ? cfSettings.enabled
                  ? `Cashfree ${cfSettings.env.toUpperCase()}`
                  : 'Cashfree Paused'
                : 'Cashfree Setup Needed'}
            </div>
            <div style={{ fontSize: 12, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
              Pixel: {pixelSettings.pixelId ? (pixelSettings.enabled ? pixelSettings.pixelId : 'Paused') : 'Not Set'}
            </div>
          </div>
        </div>

        {/* Workspace Navigation Tabs */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
          <button
            type="button"
            className={`hz-pill ${tab === 'products' ? 'is-active' : ''}`}
            onClick={() => setTab('products')}
          >
            Products ({adminProducts.length})
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'categories' ? 'is-active' : ''}`}
            onClick={() => setTab('categories')}
          >
            Categories ({adminCategories.length})
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'orders' ? 'is-active' : ''}`}
            onClick={() => setTab('orders')}
          >
            Orders ({adminOrders.length})
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'customers' ? 'is-active' : ''}`}
            onClick={() => setTab('customers')}
          >
            Customers ({adminCustomers.length})
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'site' ? 'is-active' : ''}`}
            onClick={() => setTab('site')}
          >
            Website Settings
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'cashfree' ? 'is-active' : ''}`}
            onClick={() => setTab('cashfree')}
          >
            Cashfree &amp; Pixel
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'chat' ? 'is-active' : ''}`}
            onClick={() => setTab('chat')}
          >
            Customer Chat ({chatPhones.length})
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'database' ? 'is-active' : ''}`}
            onClick={() => {
              setTab('database');
              void refreshFirestoreCounts();
            }}
          >
            Database (Live)
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'security' ? 'is-active' : ''}`}
            onClick={() => setTab('security')}
          >
            Security
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'hostinger' ? 'is-active' : ''}`}
            onClick={() => setTab('hostinger')}
          >
            Hostinger Export
          </button>
        </div>

        {/* TAB: PRODUCTS MANAGEMENT (Create, Edit All Fields, Multi-Image Upload, Delete) */}
        {tab === 'products' && (
          <div className="acc-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 18,
              }}
            >
              <div>
                <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
                  Products Catalog ({filteredAdminProducts.length})
                </h2>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Create, edit, upload images, hide, or delete products — visible immediately to all shoppers without deploying.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  className="form-select"
                  style={{ width: 'auto', minWidth: 145 }}
                  value={prodCatFilter}
                  onChange={(e) => {
                    setProdCatFilter(e.target.value);
                    setProdLimit(24);
                  }}
                >
                  <option value="ALL">All Categories</option>
                  {adminCategories.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <select
                  className="form-select"
                  style={{ width: 'auto', minWidth: 135 }}
                  value={prodStockFilter}
                  onChange={(e) => {
                    setProdStockFilter(e.target.value as 'ALL' | 'IN_STOCK' | 'LOW_OUT');
                    setProdLimit(24);
                  }}
                >
                  <option value="ALL">All Stock</option>
                  <option value="IN_STOCK">In Stock</option>
                  <option value="LOW_OUT">Low / Out of Stock</option>
                </select>
                <input
                  type="search"
                  className="form-control"
                  style={{ width: 210 }}
                  placeholder="Search title, SKU, or ID…"
                  value={prodSearch}
                  onChange={(e) => {
                    setProdSearch(e.target.value);
                    setProdLimit(24);
                  }}
                />
                <button
                  type="button"
                  className="hz-btn"
                  onClick={() => setShowCreateProduct((v) => !v)}
                >
                  {showCreateProduct ? 'Close Form' : '+ Add Product'}
                </button>
              </div>
            </div>

            {showCreateProduct && (
              <form
                onSubmit={handleAddProduct}
                style={{
                  background: '#faf9f4',
                  border: '1px solid var(--c2)',
                  borderRadius: 10,
                  padding: 18,
                  marginBottom: 22,
                }}
              >
                <strong style={{ display: 'block', marginBottom: 12, fontSize: 15 }}>
                  Add New Product
                </strong>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: 12,
                  }}
                >
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPTitle">Product Title *</label>
                    <input
                      id="newPTitle"
                      className="form-control"
                      placeholder="e.g. Cotton Printed Boys Co-ord Set"
                      required
                      value={newProdTitle}
                      onChange={(e) => setNewProdTitle(e.target.value)}
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPCat">Category *</label>
                    <select
                      id="newPCat"
                      className="form-select"
                      value={newProdCategory}
                      onChange={(e) => setNewProdCategory(e.target.value)}
                    >
                      {adminCategories.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPPrice">Selling Price (₹) *</label>
                    <input
                      id="newPPrice"
                      type="number"
                      min={1}
                      className="form-control"
                      required
                      value={newProdPrice}
                      onChange={(e) => setNewProdPrice(e.target.value)}
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPMrp">MRP (₹) *</label>
                    <input
                      id="newPMrp"
                      type="number"
                      min={1}
                      className="form-control"
                      required
                      value={newProdMrp}
                      onChange={(e) => setNewProdMrp(e.target.value)}
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPStock">Stock Qty</label>
                    <input
                      id="newPStock"
                      type="number"
                      min={0}
                      className="form-control"
                      value={newProdStockQty}
                      onChange={(e) => setNewProdStockQty(e.target.value)}
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPSku">SKU (optional)</label>
                    <input
                      id="newPSku"
                      className="form-control"
                      placeholder="e.g. KZ-SHIRT-101"
                      value={newProdSku}
                      onChange={(e) => setNewProdSku(e.target.value)}
                    />
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                    gap: 12,
                    marginTop: 12,
                  }}
                >
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPSizes">Sizes (comma-separated)</label>
                    <input
                      id="newPSizes"
                      className="form-control"
                      value={newProdSizes}
                      onChange={(e) => setNewProdSizes(e.target.value)}
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="newPDesc">Description</label>
                    <textarea
                      id="newPDesc"
                      rows={2}
                      className="form-control"
                      placeholder="Fabric details, fit notes, wash care…"
                      value={newProdDesc}
                      onChange={(e) => setNewProdDesc(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <label className="form-label">Product Images (Upload JPEG/PNG/WebP up to 5 MB or Add URL)</label>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    <label
                      className="hz-btn hz-btn--secondary"
                      style={{ minHeight: 38, padding: '0 14px', fontSize: 13, cursor: 'pointer', margin: 0 }}
                    >
                      {uploadingTarget === 'new' ? 'Uploading…' : 'Upload Photos'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
                        hidden
                        disabled={uploadingTarget !== null}
                        onChange={(e) => {
                          void handleUploadFiles(e.target.files, 'new');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                    <input
                      className="form-control"
                      style={{ flex: '1 1 220px', maxWidth: 360 }}
                      placeholder="Or paste image URL (https://... or /assets/...)"
                      value={newProdImageUrlInput}
                      onChange={(e) => setNewProdImageUrlInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="hz-btn hz-btn--secondary"
                      style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                      onClick={() => {
                        const clean = newProdImageUrlInput.trim();
                        if (!clean.startsWith('/assets/') && !/^https?:\/\//i.test(clean)) {
                          showToast('Image URL must start with https:// or /assets/');
                          return;
                        }
                        setNewProdImages((prev) => Array.from(new Set([...prev, clean])).slice(0, 10));
                        setNewProdImageUrlInput('');
                      }}
                    >
                      Add URL
                    </button>
                  </div>

                  {newProdImages.length > 0 && (
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
                      {newProdImages.map((imgUrl, idx) => (
                        <div
                          key={imgUrl + idx}
                          style={{
                            position: 'relative',
                            width: 72,
                            height: 72,
                            border: '1px solid var(--c2)',
                            borderRadius: 6,
                            background: '#fff',
                            overflow: 'hidden',
                          }}
                        >
                          <img
                            src={toThumbUrl(imgUrl)}
                            alt={`Preview ${idx + 1}`}
                            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                          />
                          <button
                            type="button"
                            aria-label="Remove image"
                            onClick={() =>
                              setNewProdImages((prev) => prev.filter((_, i) => i !== idx))
                            }
                            style={{
                              position: 'absolute',
                              top: 2,
                              right: 2,
                              width: 20,
                              height: 20,
                              borderRadius: '50%',
                              background: 'rgba(20,20,20,0.8)',
                              color: '#fff',
                              fontSize: 12,
                              lineHeight: '20px',
                              textAlign: 'center',
                            }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                    marginTop: 16,
                  }}
                >
                  <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={newProdOnHome}
                        onChange={(e) => setNewProdOnHome(e.target.checked)}
                      />
                      Show on Home Page
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={newProdInStock}
                        onChange={(e) => setNewProdInStock(e.target.checked)}
                      />
                      In Stock
                    </label>
                  </div>
                  <button type="submit" className="hz-btn" disabled={savingProdId === '__NEW__'}>
                    {savingProdId === '__NEW__' ? 'Publishing…' : 'Publish Product Live'}
                  </button>
                </div>
              </form>
            )}

            {/* Full Edit Product Drawer/Panel */}
            {editDraft && (
              <form
                onSubmit={handleSaveEditProduct}
                style={{
                  background: '#fff',
                  border: '2px solid var(--kz-ink)',
                  borderRadius: 10,
                  padding: 18,
                  marginBottom: 22,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  <div>
                    <strong style={{ fontSize: 16 }}>Edit Product: {editDraft.title}</strong>
                    {editDraft.loadingDetail && (
                      <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                        Loading full product details…
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="hz-btn hz-btn--secondary"
                    style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                    onClick={() => setEditDraft(null)}
                  >
                    Cancel Edit
                  </button>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: 12,
                  }}
                >
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPTitle">Title *</label>
                    <input
                      id="editPTitle"
                      className="form-control"
                      required
                      value={editDraft.title}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                      }
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPCat">Category *</label>
                    <select
                      id="editPCat"
                      className="form-select"
                      value={editDraft.category}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, category: e.target.value } : prev))
                      }
                    >
                      {adminCategories.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPPrice">Selling Price (₹) *</label>
                    <input
                      id="editPPrice"
                      type="number"
                      min={1}
                      className="form-control"
                      required
                      value={editDraft.price}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, price: e.target.value } : prev))
                      }
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPMrp">MRP (₹) *</label>
                    <input
                      id="editPMrp"
                      type="number"
                      min={1}
                      className="form-control"
                      required
                      value={editDraft.mrp}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, mrp: e.target.value } : prev))
                      }
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPStock">Stock Qty</label>
                    <input
                      id="editPStock"
                      type="number"
                      min={0}
                      className="form-control"
                      value={editDraft.stockQty}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, stockQty: e.target.value } : prev))
                      }
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPSku">SKU</label>
                    <input
                      id="editPSku"
                      className="form-control"
                      placeholder="Optional SKU code"
                      value={editDraft.sku}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, sku: e.target.value } : prev))
                      }
                    />
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                    gap: 12,
                    marginTop: 12,
                  }}
                >
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPSizes">Sizes (comma-separated)</label>
                    <input
                      id="editPSizes"
                      className="form-control"
                      value={editDraft.sizesText}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, sizesText: e.target.value } : prev))
                      }
                    />
                  </div>
                  <div className="hz-field" style={{ margin: 0 }}>
                    <label className="form-label" htmlFor="editPDesc">Description</label>
                    <textarea
                      id="editPDesc"
                      rows={3}
                      className="form-control"
                      value={editDraft.description}
                      onChange={(e) =>
                        setEditDraft((prev) => (prev ? { ...prev, description: e.target.value } : prev))
                      }
                    />
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <label className="form-label">Product Images ({editDraft.images.length}/10)</label>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    <label
                      className="hz-btn hz-btn--secondary"
                      style={{ minHeight: 36, padding: '0 14px', fontSize: 12, cursor: 'pointer', margin: 0 }}
                    >
                      {uploadingTarget === 'edit' ? 'Uploading…' : '+ Upload Images'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
                        hidden
                        disabled={uploadingTarget !== null}
                        onChange={(e) => {
                          void handleUploadFiles(e.target.files, 'edit');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                    <input
                      className="form-control"
                      style={{ flex: '1 1 220px', maxWidth: 340 }}
                      placeholder="Add image URL (https://... or /assets/...)"
                      value={editImageUrlInput}
                      onChange={(e) => setEditImageUrlInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="hz-btn hz-btn--secondary"
                      style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
                      onClick={() => {
                        const clean = editImageUrlInput.trim();
                        if (!clean.startsWith('/assets/') && !/^https?:\/\//i.test(clean)) {
                          showToast('Image URL must start with https:// or /assets/');
                          return;
                        }
                        setEditDraft((prev) =>
                          prev
                            ? { ...prev, images: Array.from(new Set([...prev.images, clean])).slice(0, 10) }
                            : prev
                        );
                        setEditImageUrlInput('');
                      }}
                    >
                      Add URL
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
                    {editDraft.images.map((imgUrl, idx) => (
                      <div
                        key={imgUrl + idx}
                        style={{
                          width: 88,
                          border: idx === 0 ? '2px solid var(--kz-ink)' : '1px solid var(--c2)',
                          borderRadius: 6,
                          padding: 4,
                          background: '#fff',
                          textAlign: 'center',
                        }}
                      >
                        <img
                          src={toThumbUrl(imgUrl)}
                          alt={`Product ${idx + 1}`}
                          style={{ width: '100%', height: 64, objectFit: 'contain', display: 'block' }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, gap: 4 }}>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() =>
                              setEditDraft((prev) => {
                                if (!prev || idx === 0) return prev;
                                const copy = [...prev.images];
                                const [picked] = copy.splice(idx, 1);
                                copy.unshift(picked);
                                return { ...prev, images: copy };
                              })
                            }
                            style={{ fontSize: 11, padding: '1px 5px', border: '1px solid var(--c2)', borderRadius: 4 }}
                          >
                            {idx === 0 ? 'Main' : 'Make 1st'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditDraft((prev) =>
                                prev ? { ...prev, images: prev.images.filter((_, i) => i !== idx) } : prev
                              )
                            }
                            style={{ fontSize: 11, padding: '1px 6px', border: '1px solid var(--c2)', borderRadius: 4 }}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 12,
                    marginTop: 16,
                  }}
                >
                  <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={editDraft.onHome}
                        onChange={(e) =>
                          setEditDraft((prev) => (prev ? { ...prev, onHome: e.target.checked } : prev))
                        }
                      />
                      Show on Home Page
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={editDraft.inStock}
                        onChange={(e) =>
                          setEditDraft((prev) => (prev ? { ...prev, inStock: e.target.checked } : prev))
                        }
                      />
                      In Stock
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={editDraft.hidden}
                        onChange={(e) =>
                          setEditDraft((prev) => (prev ? { ...prev, hidden: e.target.checked } : prev))
                        }
                      />
                      Hidden from Storefront
                    </label>
                  </div>
                  <button type="submit" className="hz-btn" disabled={savingProdId === editDraft.id}>
                    {savingProdId === editDraft.id ? 'Saving…' : 'Save Product Changes'}
                  </button>
                </div>
              </form>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredAdminProducts.slice(0, prodLimit).map((p) => {
                const stockNum = typeof p.stockQty === 'number' ? p.stockQty : 100;
                const isAvail = p.inStock !== false && stockNum > 0;
                const qe = quickEdits[p.id] || {
                  price: String(p.price),
                  mrp: String(p.mrp || p.price),
                  stockQty: String(stockNum),
                };
                const hasQuickChanges =
                  Number(qe.price) !== p.price ||
                  Number(qe.mrp) !== (p.mrp || p.price) ||
                  Number(qe.stockQty) !== stockNum;

                return (
                  <div
                    key={p.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 12,
                      border: '1px solid var(--c2)',
                      borderRadius: 8,
                      padding: 10,
                      background: p.hidden ? '#f8f5f0' : '#fff',
                      opacity: p.hidden ? 0.68 : 1,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 230, flex: '1 1 280px' }}>
                      <img
                        src={toThumbUrl(p.images[0] || '')}
                        alt={p.title}
                        width={54}
                        height={54}
                        loading="lazy"
                        decoding="async"
                        onError={(e) => {
                          const img = e.currentTarget;
                          const orig = p.images[0] || '';
                          if (!img.dataset.fullTried && toThumbUrl(orig) !== orig) {
                            img.dataset.fullTried = '1';
                            img.src = orig;
                            return;
                          }
                          if (!img.dataset.webpTried && /\.(jpe?g|png)$/i.test(orig)) {
                            img.dataset.webpTried = '1';
                            img.src = orig.replace(/\.(jpe?g|png)$/i, '.webp');
                          }
                        }}
                        style={{
                          width: 54,
                          height: 54,
                          objectFit: 'contain',
                          borderRadius: 6,
                          border: '1px solid var(--c2)',
                          background: '#fff',
                        }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ display: 'block', fontSize: 13.5, lineHeight: 1.3 }}>
                          {p.title}
                        </strong>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 2 }}>
                          <span className="muted" style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                            {p.categoryLabel} {p.sku ? `· SKU: ${p.sku}` : ''} · {p.images.length} photos
                          </span>
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              padding: '1px 7px',
                              borderRadius: 5,
                              background: !isAvail ? '#fdecea' : stockNum <= 10 ? '#fff8e1' : '#e6f7ee',
                              color: !isAvail ? '#b3261e' : stockNum <= 10 ? '#8a5300' : '#0a7a42',
                            }}
                          >
                            {!isAvail ? 'Out of stock' : `${stockNum} in stock`}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Inline Quick Price & Stock Controls */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <label style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 2, margin: 0 }}>
                        <span className="muted">Price ₹</span>
                        <input
                          type="number"
                          min={1}
                          className="form-control"
                          style={{ width: 72, height: 30, padding: '2px 6px', fontSize: 12 }}
                          value={qe.price}
                          onChange={(e) =>
                            setQuickEdits((prev) => ({
                              ...prev,
                              [p.id]: { ...qe, price: e.target.value },
                            }))
                          }
                        />
                      </label>
                      <label style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 2, margin: 0 }}>
                        <span className="muted">MRP ₹</span>
                        <input
                          type="number"
                          min={1}
                          className="form-control"
                          style={{ width: 72, height: 30, padding: '2px 6px', fontSize: 12 }}
                          value={qe.mrp}
                          onChange={(e) =>
                            setQuickEdits((prev) => ({
                              ...prev,
                              [p.id]: { ...qe, mrp: e.target.value },
                            }))
                          }
                        />
                      </label>
                      <label style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 2, margin: 0 }}>
                        <span className="muted">Stock</span>
                        <input
                          type="number"
                          min={0}
                          className="form-control"
                          style={{ width: 66, height: 30, padding: '2px 6px', fontSize: 12 }}
                          value={qe.stockQty}
                          onChange={(e) =>
                            setQuickEdits((prev) => ({
                              ...prev,
                              [p.id]: { ...qe, stockQty: e.target.value },
                            }))
                          }
                        />
                      </label>
                      {hasQuickChanges && (
                        <button
                          type="button"
                          className="hz-btn"
                          style={{ minHeight: 30, padding: '0 10px', fontSize: 11, marginTop: 14 }}
                          disabled={savingProdId === p.id}
                          onClick={() => {
                            const nextStock = Math.max(0, Math.round(Number(qe.stockQty) || 0));
                            void handlePatchProduct(p.id, {
                              price: Math.max(1, Math.round(Number(qe.price) || p.price)),
                              mrp: Math.max(1, Math.round(Number(qe.mrp) || p.mrp)),
                              stockQty: nextStock,
                              inStock: nextStock > 0,
                            });
                          }}
                        >
                          Save
                        </button>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="hz-btn hz-btn--secondary"
                        style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                        onClick={() => void openEditProduct(p)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="hz-btn hz-btn--secondary"
                        style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                        disabled={savingProdId === p.id}
                        onClick={() => handlePatchProduct(p.id, { inStock: !isAvail })}
                      >
                        {isAvail ? 'Mark Out' : 'Mark In Stock'}
                      </button>
                      <button
                        type="button"
                        className="hz-btn hz-btn--secondary"
                        style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                        disabled={savingProdId === p.id}
                        onClick={() => handlePatchProduct(p.id, { onHome: !p.onHome })}
                      >
                        {p.onHome ? 'Home: ON' : 'Home: OFF'}
                      </button>
                      <button
                        type="button"
                        className="hz-btn hz-btn--secondary"
                        style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                        disabled={savingProdId === p.id}
                        onClick={() => handlePatchProduct(p.id, { hidden: !p.hidden })}
                      >
                        {p.hidden ? 'Show' : 'Hide'}
                      </button>
                      {confirmDeleteProdId === p.id ? (
                        <>
                          <button
                            type="button"
                            className="hz-btn"
                            style={{ minHeight: 32, padding: '0 10px', fontSize: 12, background: '#b3261e', color: '#fff' }}
                            disabled={savingProdId === p.id}
                            onClick={() => void handleDeleteProduct(p.id)}
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            className="hz-btn hz-btn--secondary"
                            style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                            onClick={() => setConfirmDeleteProdId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="hz-btn hz-btn--secondary"
                          style={{ minHeight: 32, padding: '0 10px', fontSize: 12, color: '#b3261e' }}
                          onClick={() => setConfirmDeleteProdId(p.id)}
                        >
                          Delete
                        </button>
                      )}
                      <button
                        type="button"
                        className="hz-btn hz-btn--secondary"
                        style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                        onClick={() => navigate(`/product/${p.id}`)}
                      >
                        View
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {filteredAdminProducts.length > prodLimit && (
              <div style={{ textAlign: 'center', marginTop: 16 }}>
                <button
                  type="button"
                  className="hz-btn hz-btn--secondary"
                  onClick={() => setProdLimit((l) => l + 36)}
                >
                  Show more ({filteredAdminProducts.length - prodLimit} remaining)
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB: CATEGORIES MANAGEMENT */}
        {tab === 'categories' && (
          <div className="acc-card">
            <div style={{ marginBottom: 18 }}>
              <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
                Categories &amp; Storefront Collections
              </h2>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Add, rename, reorder, theme, hide, or delete categories. Navigation menus and home page sections update live for all shoppers.
              </p>
            </div>

            <form
              onSubmit={handleCreateCategory}
              style={{
                background: '#faf9f4',
                border: '1px solid var(--c2)',
                borderRadius: 10,
                padding: 16,
                marginBottom: 20,
              }}
            >
              <strong style={{ display: 'block', marginBottom: 12, fontSize: 14 }}>
                + Add Category
              </strong>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                  gap: 10,
                }}
              >
                <input
                  className="form-control"
                  placeholder="Display Name (e.g. Party Wear)"
                  required
                  value={newCatLabel}
                  onChange={(e) => setNewCatLabel(e.target.value)}
                />
                <input
                  className="form-control"
                  placeholder="Slug (optional, e.g. party-wear)"
                  value={newCatSlug}
                  onChange={(e) => setNewCatSlug(e.target.value)}
                />
                <select
                  className="form-select"
                  value={newCatTheme}
                  onChange={(e) => setNewCatTheme(e.target.value as CategoryTheme)}
                >
                  {CATEGORY_THEMES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  className="form-control"
                  placeholder="Sort Order"
                  value={newCatOrder}
                  onChange={(e) => setNewCatOrder(e.target.value)}
                />
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                  marginTop: 12,
                }}
              >
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={newCatOnHome}
                    onChange={(e) => setNewCatOnHome(e.target.checked)}
                  />
                  Show section on Home Page
                </label>
                <button type="submit" className="hz-btn" disabled={savingCatSlug === '__NEW__'}>
                  {savingCatSlug === '__NEW__' ? 'Adding…' : 'Add Category'}
                </button>
              </div>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {adminCategories.map((c) => {
                const draft = catDrafts[c.slug] || c;
                const otherCats = adminCategories.filter((x) => x.slug !== c.slug);
                const count = categoryProductCounts[c.slug] || 0;
                return (
                  <div
                    key={c.slug}
                    style={{
                      border: '1px solid var(--c2)',
                      borderRadius: 10,
                      padding: 14,
                      background: draft.hidden ? '#f8f5f0' : '#fff',
                    }}
                  >
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                        gap: 10,
                        alignItems: 'center',
                      }}
                    >
                      <div>
                        <small className="muted" style={{ display: 'block', fontSize: 11 }}>
                          Slug: <code>{c.slug}</code> · {count} items
                        </small>
                        <input
                          className="form-control"
                          value={draft.label}
                          onChange={(e) =>
                            setCatDrafts((prev) => ({
                              ...prev,
                              [c.slug]: { ...draft, label: e.target.value },
                            }))
                          }
                        />
                      </div>

                      <div>
                        <small className="muted" style={{ display: 'block', fontSize: 11 }}>
                          Section Theme
                        </small>
                        <select
                          className="form-select"
                          value={draft.colorTheme}
                          onChange={(e) =>
                            setCatDrafts((prev) => ({
                              ...prev,
                              [c.slug]: { ...draft, colorTheme: e.target.value as CategoryTheme },
                            }))
                          }
                        >
                          {CATEGORY_THEMES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <small className="muted" style={{ display: 'block', fontSize: 11 }}>
                          Sort Order
                        </small>
                        <input
                          type="number"
                          className="form-control"
                          value={draft.sortOrder ?? 0}
                          onChange={(e) =>
                            setCatDrafts((prev) => ({
                              ...prev,
                              [c.slug]: { ...draft, sortOrder: Number(e.target.value) },
                            }))
                          }
                        />
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontSize: 12.5 }}>
                          <input
                            type="checkbox"
                            checked={draft.showOnHome !== false}
                            onChange={(e) =>
                              setCatDrafts((prev) => ({
                                ...prev,
                                [c.slug]: { ...draft, showOnHome: e.target.checked },
                              }))
                            }
                          />
                          Show on Home
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontSize: 12.5 }}>
                          <input
                            type="checkbox"
                            checked={Boolean(draft.hidden)}
                            onChange={(e) =>
                              setCatDrafts((prev) => ({
                                ...prev,
                                [c.slug]: { ...draft, hidden: e.target.checked },
                              }))
                            }
                          />
                          Hidden
                        </label>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                        marginTop: 12,
                        paddingTop: 10,
                        borderTop: '1px solid var(--c2)',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="hz-btn"
                          style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                          disabled={savingCatSlug === c.slug}
                          onClick={() => void handleSaveCategory(c.slug)}
                        >
                          {savingCatSlug === c.slug ? 'Saving…' : 'Save Category'}
                        </button>
                        <button
                          type="button"
                          className="hz-btn hz-btn--secondary"
                          style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                          onClick={() => navigate(`/category/${c.slug}`)}
                        >
                          View Page
                        </button>
                      </div>

                      {otherCats.length > 0 && (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                          {confirmDeleteCatSlug === c.slug ? (
                            <>
                              <span style={{ fontSize: 12 }}>Move items to:</span>
                              <select
                                className="form-select"
                                style={{ width: 'auto', height: 34, fontSize: 12 }}
                                value={catReassignMap[c.slug] || otherCats[0].slug}
                                onChange={(e) =>
                                  setCatReassignMap((prev) => ({ ...prev, [c.slug]: e.target.value }))
                                }
                              >
                                {otherCats.map((oc) => (
                                  <option key={oc.slug} value={oc.slug}>
                                    {oc.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="hz-btn"
                                style={{ minHeight: 32, padding: '0 12px', fontSize: 12, background: '#b3261e', color: '#fff' }}
                                disabled={savingCatSlug === c.slug}
                                onClick={() => void handleDeleteCategory(c.slug)}
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                className="hz-btn hz-btn--secondary"
                                style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                                onClick={() => setConfirmDeleteCatSlug(null)}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="hz-btn hz-btn--secondary"
                              style={{ minHeight: 34, padding: '0 12px', fontSize: 12, color: '#b3261e' }}
                              onClick={() => setConfirmDeleteCatSlug(c.slug)}
                            >
                              Delete Category
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB: ORDERS */}
        {tab === 'orders' && (
          <div className="acc-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 18,
              }}
            >
              <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>
                Orders &amp; Payments ({filteredOrders.length})
              </h2>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <select
                  className="form-select"
                  style={{ width: 'auto' }}
                  value={orderPayFilter}
                  onChange={(e) => setOrderPayFilter(e.target.value as 'ALL' | 'PAID' | 'PENDING' | 'FAILED')}
                >
                  <option value="ALL">All Payments</option>
                  <option value="PAID">Paid</option>
                  <option value="PENDING">Pending</option>
                  <option value="FAILED">Failed</option>
                </select>
                <input
                  type="search"
                  className="form-control"
                  style={{ width: 220 }}
                  placeholder="Order #, name, phone, city…"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                />
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <p className="muted">
                No matching orders found. New customer orders appear here in real time.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {filteredOrders.map((ord) => (
                  <div
                    key={ord.id}
                    style={{
                      border: '1px solid var(--c2)',
                      borderRadius: 10,
                      padding: 16,
                      background: '#fff',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                        marginBottom: 10,
                      }}
                    >
                      <div>
                        <strong style={{ fontSize: 16 }}>Order #{ord.ref}</strong>{' '}
                        <span className="muted" style={{ fontSize: 13 }}>
                          · {ord.date}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 700,
                            padding: '3px 9px',
                            borderRadius: 6,
                            border: '1px solid currentColor',
                            background:
                              ord.paymentStatus === 'PAID'
                                ? '#e6f7ee'
                                : ord.paymentStatus === 'FAILED'
                                  ? '#fdecea'
                                  : '#fff8e1',
                            color:
                              ord.paymentStatus === 'PAID'
                                ? '#0a7a42'
                                : ord.paymentStatus === 'FAILED'
                                  ? '#b3261e'
                                  : '#8a5300',
                          }}
                        >
                          {ord.paymentMethod} · {ord.paymentStatus || 'PENDING'}
                        </span>
                        <strong style={{ fontSize: 16, fontVariantNumeric: 'tabular-nums' }}>
                          {formatINR(ord.total)}
                        </strong>
                      </div>
                    </div>

                    <div style={{ fontSize: 13, marginBottom: 10 }}>
                      <strong>
                        {ord.address.fname} {ord.address.lname}
                      </strong>{' '}
                      {ord.address.number ? `(+91 ${ord.address.number}) — ` : ''}
                      {[ord.address.flat, ord.address.area, ord.address.city, ord.address.state]
                        .filter(Boolean)
                        .join(', ')}
                      {ord.address.pin ? ` - ${ord.address.pin}` : ''}
                    </div>

                    <div
                      style={{
                        fontSize: 12.5,
                        background: '#faf9f4',
                        padding: '8px 12px',
                        borderRadius: 6,
                        marginBottom: 12,
                      }}
                    >
                      {ord.items.map((it) => (
                        <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                          <span>
                            {it.title} ({it.size}
                            {it.color ? `, ${it.color}` : ''}) × {it.qty}
                          </span>
                          <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {formatINR(it.lineTotal ?? it.price * it.qty)}
                          </strong>
                        </div>
                      ))}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <label style={{ margin: 0, fontSize: 12, fontWeight: 700 }}>
                          Fulfillment Status:
                        </label>
                        <select
                          className="form-select"
                          style={{ height: 36, width: 'auto', fontSize: 13 }}
                          value={ord.status}
                          onChange={(e) => void handleUpdateOrderStatus(ord.id, e.target.value)}
                        >
                          {ORDER_STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>

                      <button
                        type="button"
                        className="hz-btn hz-btn--secondary"
                        style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
                        disabled={syncingOrderId === ord.id}
                        onClick={() => void handleSyncPayment(ord.id)}
                      >
                        {syncingOrderId === ord.id ? 'Checking…' : 'Sync Cashfree Payment'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: CUSTOMERS DIRECTORY */}
        {tab === 'customers' && (
          <div className="acc-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 18,
              }}
            >
              <div>
                <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>
                  Customers ({filteredAdminCustomers.length})
                </h2>
                <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  Customer profiles aggregated from live orders and support chats.
                </p>
              </div>
              <input
                type="search"
                className="form-control"
                style={{ width: 240 }}
                placeholder="Search name, phone, email, city…"
                value={custSearch}
                onChange={(e) => setCustSearch(e.target.value)}
              />
            </div>

            {filteredAdminCustomers.length === 0 ? (
              <p className="muted">
                No customers found yet. Customers appear automatically when shoppers place orders or message support.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {filteredAdminCustomers.map((c) => {
                  const isExpanded = expandedCustomerMobile === c.mobile;
                  return (
                    <div
                      key={c.mobile}
                      style={{
                        border: '1px solid var(--c2)',
                        borderRadius: 10,
                        padding: 14,
                        background: '#fff',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 10,
                        }}
                      >
                        <div>
                          <strong style={{ fontSize: 15 }}>{c.name || 'Shopper'}</strong>{' '}
                          <span className="muted" style={{ fontSize: 13 }}>
                            · +91 {c.mobile}
                            {c.email ? ` · ${c.email}` : ''}
                          </span>
                          {(c.addressLine || c.city || c.state || c.pin) && (
                            <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>
                              {[c.addressLine, c.city, c.state, c.pin].filter(Boolean).join(', ')}
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 700,
                              padding: '3px 9px',
                              borderRadius: 6,
                              background: '#faf9f4',
                              border: '1px solid var(--c2)',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {c.orderCount} Orders · {formatINR(c.totalSpent)} Spent
                          </span>
                          {c.chatCount > 0 && (
                            <button
                              type="button"
                              className="hz-btn hz-btn--secondary"
                              style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                              onClick={() => {
                                setActivePhone(c.mobile);
                                setTab('chat');
                              }}
                            >
                              Chat ({c.chatCount})
                            </button>
                          )}
                          {c.recentOrders.length > 0 && (
                            <button
                              type="button"
                              className="hz-btn hz-btn--secondary"
                              style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                              onClick={() =>
                                setExpandedCustomerMobile(isExpanded ? null : c.mobile)
                              }
                            >
                              {isExpanded ? 'Hide Orders' : 'Order History'}
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && c.recentOrders.length > 0 && (
                        <div
                          style={{
                            marginTop: 12,
                            paddingTop: 10,
                            borderTop: '1px solid var(--c2)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          {c.recentOrders.map((ro) => (
                            <div
                              key={ro.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: 8,
                                fontSize: 12.5,
                                background: '#faf9f4',
                                padding: '6px 10px',
                                borderRadius: 6,
                              }}
                            >
                              <span>
                                <strong>#{ro.ref}</strong> · {ro.date} · {ro.itemCount} item(s) · {ro.status}
                              </span>
                              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                                {ro.paymentStatus || 'PENDING'} · {formatINR(ro.total)}
                              </strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB: WEBSITE SETTINGS */}
        {tab === 'site' && (
          <div className="acc-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
              Website &amp; Storefront Settings
            </h2>
            <p className="muted" style={{ marginBottom: 20, fontSize: 13.5 }}>
              Update your brand title, top announcement bar, promo headline, support contact info, and footer — changes appear immediately on the live storefront.
            </p>

            <form onSubmit={handleSaveSiteSettings}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 14,
                }}
              >
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="siteStoreName">Store Name</label>
                  <input
                    id="siteStoreName"
                    className="form-control"
                    required
                    value={siteSettingsDraft.storeName}
                    onChange={(e) =>
                      setSiteSettingsDraft((prev) => ({ ...prev, storeName: e.target.value }))
                    }
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="siteTagline">Store Tagline</label>
                  <input
                    id="siteTagline"
                    className="form-control"
                    value={siteSettingsDraft.tagline}
                    onChange={(e) =>
                      setSiteSettingsDraft((prev) => ({ ...prev, tagline: e.target.value }))
                    }
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="siteOffer">Offer Headline</label>
                  <input
                    id="siteOffer"
                    className="form-control"
                    value={siteSettingsDraft.offerHeadline}
                    onChange={(e) =>
                      setSiteSettingsDraft((prev) => ({ ...prev, offerHeadline: e.target.value }))
                    }
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="siteEmail">Support Email</label>
                  <input
                    id="siteEmail"
                    type="email"
                    className="form-control"
                    value={siteSettingsDraft.supportEmail}
                    onChange={(e) =>
                      setSiteSettingsDraft((prev) => ({ ...prev, supportEmail: e.target.value }))
                    }
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="sitePhone">Support Phone / WhatsApp</label>
                  <input
                    id="sitePhone"
                    className="form-control"
                    placeholder="e.g. +91 9876543210"
                    value={siteSettingsDraft.supportPhone}
                    onChange={(e) =>
                      setSiteSettingsDraft((prev) => ({ ...prev, supportPhone: e.target.value }))
                    }
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="siteCopyright">Footer Copyright</label>
                  <input
                    id="siteCopyright"
                    className="form-control"
                    value={siteSettingsDraft.footerCopyright}
                    onChange={(e) =>
                      setSiteSettingsDraft((prev) => ({ ...prev, footerCopyright: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="hz-field" style={{ marginTop: 14 }}>
                <label className="form-label" htmlFor="siteAnnouncement">
                  Top Announcement Marquee (separate rotating items with ·)
                </label>
                <input
                  id="siteAnnouncement"
                  className="form-control"
                  value={siteSettingsDraft.announcementText}
                  onChange={(e) =>
                    setSiteSettingsDraft((prev) => ({ ...prev, announcementText: e.target.value }))
                  }
                />
              </div>

              <div className="hz-field" style={{ marginTop: 14 }}>
                <label className="form-label" htmlFor="siteShipNote">Cart &amp; Checkout Shipping Note</label>
                <input
                  id="siteShipNote"
                  className="form-control"
                  value={siteSettingsDraft.shippingNote}
                  onChange={(e) =>
                    setSiteSettingsDraft((prev) => ({ ...prev, shippingNote: e.target.value }))
                  }
                />
              </div>

              {siteBanner && (
                <div
                  className={`kzx-msg ${siteBanner.type === 'err' ? 'error' : 'info'}`}
                  style={{ marginTop: 14, marginBottom: 14 }}
                >
                  {siteBanner.text}
                </div>
              )}

              <button type="submit" className="hz-btn" style={{ marginTop: 10 }} disabled={siteSaving}>
                {siteSaving ? 'Saving…' : 'Save Website Settings'}
              </button>
            </form>
          </div>
        )}

        {/* TAB: CASHFREE & FACEBOOK PIXEL */}
        {tab === 'cashfree' && (
          <div className="acc-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 20,
                paddingBottom: 16,
                borderBottom: '1px solid var(--c2)',
              }}
            >
              <div>
                <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
                  Cashfree Payment Gateway
                </h2>
                <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
                  Secret keys stay encrypted server-side and are never returned in plaintext to browsers.
                </p>
              </div>
              {cfSettings.lastVerifyStatus && (
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '4px 10px',
                    borderRadius: 6,
                    background: cfSettings.lastVerifyStatus.startsWith('Connected') ? '#e6f7ee' : '#fdecea',
                    color: cfSettings.lastVerifyStatus.startsWith('Connected') ? '#0a7a42' : '#b3261e',
                  }}
                >
                  {cfSettings.lastVerifyStatus}
                </span>
              )}
            </div>

            <form onSubmit={handleSaveCashfree}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 16,
                }}
              >
                <div className="hz-field">
                  <label className="form-label" htmlFor="cfAppId">
                    Public Key / App ID
                  </label>
                  <input
                    id="cfAppId"
                    type="text"
                    className="form-control"
                    placeholder="Enter Cashfree Public Key (App ID)"
                    required
                    value={cfSettings.appId}
                    onChange={(e) => setCfSettings((prev) => ({ ...prev, appId: e.target.value }))}
                  />
                </div>

                <div className="hz-field">
                  <label className="form-label" htmlFor="cfSecret">
                    Secret Key{' '}
                    {cfSettings.hasSecretKey && (
                      <strong style={{ color: '#0a7a42', marginLeft: 6 }}>✓ Saved securely</strong>
                    )}
                  </label>
                  <input
                    id="cfSecret"
                    type="password"
                    className="form-control"
                    placeholder={
                      cfSettings.hasSecretKey
                        ? '•••••••••••••••• (leave blank to keep current)'
                        : 'Enter Cashfree Secret Key'
                    }
                    required={!cfSettings.hasSecretKey}
                    value={cfSecretInput}
                    onChange={(e) => setCfSecretInput(e.target.value)}
                  />
                </div>

                <div className="hz-field">
                  <label className="form-label" htmlFor="cfEnv">
                    Environment
                  </label>
                  <select
                    id="cfEnv"
                    className="form-select"
                    value={cfSettings.env}
                    onChange={(e) =>
                      setCfSettings((prev) => ({
                        ...prev,
                        env: e.target.value === 'sandbox' ? 'sandbox' : 'production',
                      }))
                    }
                  >
                    <option value="production">Production (api.cashfree.com)</option>
                    <option value="sandbox">Sandbox (sandbox.cashfree.com)</option>
                  </select>
                </div>

                <div className="hz-field" style={{ display: 'flex', alignItems: 'center', paddingTop: 22 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', margin: 0, fontWeight: 700, fontSize: 14 }}>
                    <input
                      type="checkbox"
                      checked={cfSettings.enabled}
                      onChange={(e) =>
                        setCfSettings((prev) => ({ ...prev, enabled: e.target.checked }))
                      }
                      style={{ width: 18, height: 18 }}
                    />
                    Active on Storefront Checkout
                  </label>
                </div>
              </div>

              <div
                style={{
                  background: '#faf9f4',
                  border: '1px solid var(--c2)',
                  borderRadius: 8,
                  padding: 14,
                  marginTop: 8,
                  marginBottom: 18,
                  fontSize: 13,
                }}
              >
                <strong>Callback Webhook URL:</strong>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                  <code
                    style={{
                      background: '#fff',
                      padding: '6px 10px',
                      borderRadius: 6,
                      border: '1px solid var(--c2)',
                      wordBreak: 'break-all',
                    }}
                  >
                    {webhookUrl}
                  </code>
                  <button
                    type="button"
                    className="hz-btn hz-btn--secondary"
                    style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                    onClick={() => {
                      navigator.clipboard?.writeText(webhookUrl);
                      showToast('Webhook URL copied');
                    }}
                  >
                    Copy URL
                  </button>
                </div>
              </div>

              {cfBanner && (
                <div
                  className={`kzx-msg ${cfBanner.type === 'err' ? 'error' : 'info'}`}
                  style={{ marginBottom: 16 }}
                >
                  {cfBanner.text}
                </div>
              )}

              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <button type="submit" className="hz-btn" disabled={cfSaving}>
                  {cfSaving ? 'Saving…' : 'Save Payment Gateway'}
                </button>
                <button
                  type="button"
                  className="hz-btn hz-btn--secondary"
                  disabled={cfTesting || !cfSettings.appId || !cfSettings.hasSecretKey}
                  onClick={handleTestCashfree}
                >
                  {cfTesting ? 'Testing Keys…' : 'Test API Connection'}
                </button>
              </div>
            </form>

            {/* Facebook Pixel Config */}
            <div
              style={{
                marginTop: 30,
                paddingTop: 26,
                borderTop: '1px dashed var(--c2)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                  gap: 12,
                  marginBottom: 18,
                }}
              >
                <div>
                  <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
                    Facebook (Meta) Pixel
                  </h2>
                  <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
                    Track PageView, ViewContent, AddToCart, InitiateCheckout, and Purchase events live on the storefront.
                  </p>
                </div>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '4px 10px',
                    borderRadius: 6,
                    background:
                      pixelSettings.pixelId && pixelSettings.enabled ? '#e6f7ee' : '#fff8e1',
                    color: pixelSettings.pixelId && pixelSettings.enabled ? '#0a7a42' : '#8a5300',
                  }}
                >
                  {pixelSettings.pixelId
                    ? pixelSettings.enabled
                      ? `Active (${pixelSettings.pixelId})`
                      : 'Paused'
                    : 'Not Configured'}
                </span>
              </div>

              <form onSubmit={handleSavePixel}>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: 16,
                  }}
                >
                  <div className="hz-field">
                    <label className="form-label" htmlFor="fbPixelId">
                      Facebook Pixel ID
                    </label>
                    <input
                      id="fbPixelId"
                      type="text"
                      inputMode="numeric"
                      className="form-control"
                      placeholder="e.g. 1146580841571722"
                      value={pixelSettings.pixelId}
                      onChange={(e) =>
                        setPixelSettings((prev) => ({
                          ...prev,
                          pixelId: e.target.value.replace(/[^\d]/g, ''),
                        }))
                      }
                    />
                  </div>

                  <div className="hz-field" style={{ display: 'flex', alignItems: 'center', paddingTop: 22 }}>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        cursor: 'pointer',
                        margin: 0,
                        fontWeight: 700,
                        fontSize: 14,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={pixelSettings.enabled}
                        onChange={(e) =>
                          setPixelSettings((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                        style={{ width: 18, height: 18 }}
                      />
                      Active on Storefront
                    </label>
                  </div>
                </div>

                {pixelBanner && (
                  <div
                    className={`kzx-msg ${pixelBanner.type === 'err' ? 'error' : 'info'}`}
                    style={{ marginBottom: 16 }}
                  >
                    {pixelBanner.text}
                  </div>
                )}

                <button type="submit" className="hz-btn" disabled={pixelSaving}>
                  {pixelSaving ? 'Saving…' : 'Save Facebook Pixel'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* TAB: CUSTOMER CHAT */}
        {tab === 'chat' && (
          <div className="acc-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 16 }}>
              Real-Time Customer Chat Inbox
            </h2>
            {chatPhones.length === 0 ? (
              <p className="muted">
                No customer messages yet. Messages sent from the storefront support widget appear here.
              </p>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(200px, 260px) minmax(0, 1fr)',
                  gap: 16,
                }}
              >
                <div style={{ borderRight: '1px solid var(--c2)', paddingRight: 12 }}>
                  {chatPhones.map((c) => (
                    <button
                      key={c.phone}
                      type="button"
                      onClick={() => setActivePhone(c.phone)}
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        padding: 10,
                        borderRadius: 8,
                        marginBottom: 6,
                        background: activePhone === c.phone ? 'var(--kz-yellow)' : '#fff',
                        border: '1px solid var(--c2)',
                      }}
                    >
                      <strong style={{ display: 'block', fontSize: 13 }}>
                        {c.name} · +91 {c.phone}
                      </strong>
                      <small className="muted" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.lastBody}
                      </small>
                    </button>
                  ))}
                </div>

                <div>
                  <div
                    style={{
                      minHeight: 240,
                      maxHeight: 360,
                      overflowY: 'auto',
                      border: '1px solid var(--c2)',
                      borderRadius: 8,
                      padding: 14,
                      background: '#faf9f4',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      marginBottom: 12,
                    }}
                  >
                    {activeChatThread.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          alignSelf: m.sender === 'admin' ? 'flex-end' : 'flex-start',
                          background: m.sender === 'admin' ? 'var(--kz-ink)' : '#fff',
                          color: m.sender === 'admin' ? '#fff' : 'var(--kz-ink)',
                          padding: '8px 12px',
                          borderRadius: 12,
                          maxWidth: '80%',
                          fontSize: 13.5,
                          border: m.sender === 'admin' ? 'none' : '1px solid var(--c2)',
                        }}
                      >
                        {m.body}
                      </div>
                    ))}
                  </div>

                  {activePhone && (
                    <form onSubmit={handleSendAdminReply} style={{ display: 'flex', gap: 10 }}>
                      <input
                        className="form-control"
                        placeholder={`Reply to +91 ${activePhone}…`}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                      />
                      <button type="submit" className="hz-btn" disabled={sendingReply}>
                        Send
                      </button>
                    </form>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB: SECURITY & PASSWORD */}
        {tab === 'security' && (
          <div className="acc-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>
              Admin Security &amp; Sessions
            </h2>
            <p className="muted" style={{ marginBottom: 18, fontSize: 13.5 }}>
              Admin sessions use HTTP-only cookies, origin + CSRF token verification, and salted password hashing. Database credentials and Cashfree secrets are never sent to the browser.
            </p>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 12,
                marginBottom: 22,
                padding: 14,
                borderRadius: 10,
                border: '1px solid var(--c2)',
                background: '#faf9f4',
                fontSize: 13,
              }}
            >
              <div>
                <small className="muted" style={{ display: 'block' }}>Signed-in Owner</small>
                <strong>{adminEmail || OWNER_ADMIN_EMAIL}</strong>
              </div>
              <div>
                <small className="muted" style={{ display: 'block' }}>Auth Session Mode</small>
                <strong>{adminAuthMode === 'firebase' ? 'Google + HTTP-only Cookie' : 'Password (Argon2id/bcrypt) + Cookie'}</strong>
              </div>
              <div>
                <small className="muted" style={{ display: 'block' }}>CSRF Protection</small>
                <strong>{adminCsrfToken ? 'Active (X-CSRF-Token)' : 'Bearer Session'}</strong>
              </div>
              <div>
                <small className="muted" style={{ display: 'block' }}>Primary Backend</small>
                <strong>{isHostingerMysql ? 'Hostinger MySQL' : 'Node Live Store'}</strong>
              </div>
            </div>

            <form onSubmit={handleUpdateSecurityPassword} style={{ maxWidth: 460 }}>
              <h3 style={{ fontSize: 16, fontWeight: 800, marginBottom: 12 }}>
                {adminStatusInfo.passwordLoginEnabled ? 'Change Owner Admin Password' : 'Set Owner Admin Password'}
              </h3>

              {adminStatusInfo.passwordLoginEnabled && adminAuthMode === 'password' && (
                <div className="hz-field" style={{ marginBottom: 10 }}>
                  <label className="form-label" htmlFor="secCur">Current Password</label>
                  <input
                    id="secCur"
                    type="password"
                    className="form-control"
                    required
                    value={secCurrentPass}
                    onChange={(e) => setSecCurrentPass(e.target.value)}
                  />
                </div>
              )}

              <div className="hz-field" style={{ marginBottom: 10 }}>
                <label className="form-label" htmlFor="secNew">New Password (min 8 chars)</label>
                <input
                  id="secNew"
                  type="password"
                  minLength={8}
                  className="form-control"
                  required
                  value={secNewPass}
                  onChange={(e) => setSecNewPass(e.target.value)}
                />
              </div>

              <div className="hz-field" style={{ marginBottom: 14 }}>
                <label className="form-label" htmlFor="secConf">Confirm New Password</label>
                <input
                  id="secConf"
                  type="password"
                  minLength={8}
                  className="form-control"
                  required
                  value={secConfirmPass}
                  onChange={(e) => setSecConfirmPass(e.target.value)}
                />
              </div>

              {secBanner && (
                <div
                  className={`kzx-msg ${secBanner.type === 'err' ? 'error' : 'info'}`}
                  style={{ marginBottom: 14 }}
                >
                  {secBanner.text}
                </div>
              )}

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="submit" className="hz-btn" disabled={secSaving}>
                  {secSaving ? 'Updating…' : 'Update Password'}
                </button>
                <button
                  type="button"
                  className="hz-btn hz-btn--secondary"
                  onClick={() => void handleLogoutAllDevices()}
                >
                  Sign Out All Devices
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TAB: FIRESTORE DATABASE (LIVE SYNC) */}
        {tab === 'database' && (
          <div className="acc-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: 18,
              }}
            >
              <div>
                <h2 className="h4" style={{ margin: 0 }}>
                  Firebase Firestore Database (Real-Time)
                </h2>
                <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  Project: <code>{FIREBASE_PROJECT_ID}</code> · Database:{' '}
                  <code>{FIREBASE_DATABASE_ID}</code>
                </p>
              </div>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                onClick={() => void refreshFirestoreCounts()}
              >
                Refresh Counts
              </button>
            </div>

            {!isFirebaseOwner ? (
              <div
                style={{
                  background: '#fffbeb',
                  border: '1px solid #fcd34d',
                  borderRadius: 10,
                  padding: 16,
                  marginBottom: 20,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div style={{ fontSize: 13, maxWidth: 640 }}>
                  <strong>Google Sign-In required for live Firestore writes:</strong> You are signed
                  in with password (<code>{adminEmail || ADMIN_LOGIN_ID}</code>), so changes save to
                  the Node server. Connect owner Google account (<code>{OWNER_ADMIN_EMAIL}</code>) to
                  enable direct real-time Firestore sync across all tabs and devices.
                </div>
                <button
                  type="button"
                  className="hz-btn"
                  disabled={authSubmitting}
                  onClick={handleGoogleSignIn}
                >
                  {authSubmitting ? 'Connecting…' : 'Connect Google for Live Firestore Sync'}
                </button>
              </div>
            ) : (
              <div
                style={{
                  background: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  borderRadius: 10,
                  padding: 14,
                  marginBottom: 20,
                  fontSize: 13,
                  color: '#166534',
                }}
              >
                <strong>Connected Live to Firestore:</strong> Verified owner{' '}
                <strong>{adminEmail || OWNER_ADMIN_EMAIL}</strong>. All product edits, categories,
                orders, chat replies, Cashfree mode, Meta Pixel, and website settings sync in real
                time.
              </div>
            )}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: 12,
                marginBottom: 20,
              }}
            >
              <div className="acc-card" style={{ margin: 0, background: '#faf9f4' }}>
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.72 }}>
                  storeSettings/public
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4 }}>
                  {fsCounts ? (fsCounts.hasPublicSettings ? 'Live' : 'Empty') : '—'}
                </div>
              </div>
              <div className="acc-card" style={{ margin: 0, background: '#faf9f4' }}>
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.72 }}>categories</div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 800,
                    marginTop: 4,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {fsCounts ? fsCounts.categories : '—'}
                </div>
              </div>
              <div className="acc-card" style={{ margin: 0, background: '#faf9f4' }}>
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.72 }}>products</div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 800,
                    marginTop: 4,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {fsCounts ? fsCounts.products : '—'}
                </div>
              </div>
              <div className="acc-card" style={{ margin: 0, background: '#faf9f4' }}>
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.72 }}>adminOrders</div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 800,
                    marginTop: 4,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {isFirebaseOwner && fsCounts ? fsCounts.orders : 'Google Auth'}
                </div>
              </div>
              <div className="acc-card" style={{ margin: 0, background: '#faf9f4' }}>
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.72 }}>adminChats</div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 800,
                    marginTop: 4,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {isFirebaseOwner && fsCounts ? fsCounts.chats : 'Google Auth'}
                </div>
              </div>
            </div>

            {fsStatusMsg && (
              <div
                className={`kzx-msg ${fsStatusMsg.type === 'err' ? 'error' : 'info'}`}
                style={{ marginBottom: 16 }}
              >
                {fsStatusMsg.text}
              </div>
            )}

            <h3 style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>
              One-Click Live Sync to Firestore
            </h3>
            <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
              No Cashfree secret keys are ever written to Firestore. Only public storefront config,
              catalog, categories, order summaries, and chat messages are stored in Firestore.
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="hz-btn"
                disabled={Boolean(fsSyncing)}
                onClick={() => void handleSyncSettingsToFirestore()}
              >
                {fsSyncing === 'settings' ? 'Syncing…' : 'Sync Store Settings & Pixel'}
              </button>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                disabled={Boolean(fsSyncing)}
                onClick={() => void handleSyncCategoriesToFirestore()}
              >
                {fsSyncing === 'categories'
                  ? 'Syncing…'
                  : `Sync Categories (${adminCategories.length})`}
              </button>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                disabled={Boolean(fsSyncing)}
                onClick={() => void handleSyncOrdersAndChatsToFirestore()}
              >
                {fsSyncing === 'orders'
                  ? 'Syncing…'
                  : `Sync Orders (${nodeOrders.length}) & Chats (${chatMsgs.length})`}
              </button>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                disabled={Boolean(fsSyncing)}
                onClick={() => void handleSyncProductsToFirestore(true)}
              >
                {fsSyncing === 'featured'
                  ? `Syncing ${fsProgress}…`
                  : 'Sync Featured Products (Home)'}
              </button>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                disabled={Boolean(fsSyncing)}
                onClick={() => void handleSyncProductsToFirestore(false)}
              >
                {fsSyncing === 'catalog'
                  ? `Syncing ${fsProgress}…`
                  : `Sync Full Catalog (${adminProducts.length} Products)`}
              </button>
            </div>
          </div>
        )}

        {/* TAB: HOSTINGER EXPORT */}
        {tab === 'hostinger' && (
          <HostingerExportPanel
            adminToken={adminToken}
            adminCsrfToken={adminCsrfToken}
            defaultCashfreeAppId={cfSettings.appId}
            defaultCashfreeEnv={cfSettings.env}
            defaultHasSecret={cfSettings.hasSecretKey}
            defaultPixelId={pixelSettings.pixelId}
            showToast={showToast}
          />
        )}
      </div>
    </main>
  );
};
