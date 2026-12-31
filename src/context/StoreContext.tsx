import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
} from 'react';
import {
  AccountUser,
  CartItem,
  CartSummary,
  CollectionInfo,
  Order,
  Product,
  PublicGatewayConfig,
  SavedAddress,
  SiteSettings,
  SupportChatMessage,
} from '../types';
import { COLLECTIONS, PRODUCTS as INITIAL_PRODUCTS } from '../data/catalog';
import {
  DEFAULT_META_PIXEL_ID,
  syncFacebookPixel,
  trackPixelEvent,
  trackPixelPageView,
} from '../lib/facebookPixel';
import {
  FirestoreProductOverride,
  FirestorePublicStoreSettings,
  OWNER_ADMIN_EMAIL,
  auth,
  getFirebaseUserEmail,
  isVerifiedOwnerUser,
  subscribeFirestoreCategories,
  subscribeFirestoreProducts,
  subscribeOwnerAuth,
  subscribePublicStoreSettings,
} from '../lib/firebase';

export interface AdminStatusInfo {
  passwordLoginEnabled: boolean;
  bootstrapAllowed: boolean;
  backend: string;
  dbConnected: boolean;
  dbError?: string | null;
  ownerEmail: string;
}

interface StoreContextValue {
  route: string;
  navigate: (to: string) => void;
  products: Product[];
  categories: CollectionInfo[];
  getProductDetail: (productId: string) => Promise<Product | null>;
  cart: CartSummary;
  addToCart: (product: Product, size: string, qty?: number, color?: string, openDrawer?: boolean) => void;
  updateCartQty: (itemId: string, delta: number) => void;
  removeFromCart: (itemId: string) => void;
  clearCart: () => void;
  cartDrawerOpen: boolean;
  setCartDrawerOpen: (open: boolean) => void;
  menuDrawerOpen: boolean;
  setMenuDrawerOpen: (open: boolean) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  wishlist: Product[];
  isWishlisted: (productId: string) => boolean;
  toggleWishlist: (product: Product) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  savedAddress: SavedAddress | null;
  saveAddress: (addr: SavedAddress) => void;
  clearSavedAddress: () => void;
  user: AccountUser | null;
  loginUser: (mobile: string, password: string) => boolean;
  registerUser: (name: string, mobile: string, email?: string, password?: string) => boolean;
  logoutUser: () => void;
  orders: Order[];
  upsertOrder: (order: Order) => void;
  fetchOrdersByMobile: (mobile: string) => Promise<Order[]>;
  gatewayConfig: PublicGatewayConfig;
  siteSettings: SiteSettings;
  gatewayConfigLoaded: boolean;
  wsConnected: boolean;
  subscribeOrderRef: (orderRef: string) => void;
  subscribeChatPhone: (phone: string) => void;
  liveChatReplies: SupportChatMessage[];
  adminAuthenticated: boolean;
  adminStatusLoaded: boolean;
  adminStatusInfo: AdminStatusInfo;
  adminCsrfToken: string | null;
  adminToken: string | null;
  adminEmail: string | null;
  adminAuthMode: 'firebase' | 'password' | null;
  setAdminSession: (
    token: string | null,
    email: string | null,
    mode?: 'firebase' | 'password' | null,
    csrfToken?: string | null
  ) => void;
  refreshAdminStatus: () => Promise<void>;
  lastAdminEventTick: number;
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  storeName: 'KidsZoon',
  tagline: 'Vibrant everyday clothing for happy kids',
  announcementText: '🎁 Buy 3 Get 1 FREE · 🚚 Free Shipping · 💖 Easy Returns · ⭐ Loved by Happy Parents',
  offerHeadline: 'Buy 3 Get 1 FREE',
  supportEmail: 'kidezonewestyle1@gmail.com',
  supportPhone: '',
  shippingNote: 'Taxes included. Shipping calculated at checkout.',
  footerCopyright: '© 2026, KidsZoon',
};

const StoreContext = createContext<StoreContextValue | null>(null);

function computeCartSummary(rawItems: CartItem[]): CartSummary {
  const totalQty = rawItems.reduce((sum, i) => sum + i.qty, 0);
  const freeQty = Math.floor(totalQty / 4);
  const subtotal = rawItems.reduce((sum, i) => sum + i.price * i.qty, 0);

  const units: { id: string; price: number }[] = [];
  rawItems.forEach((item) => {
    for (let k = 0; k < item.qty; k++) {
      units.push({ id: item.id, price: item.price });
    }
  });
  units.sort((a, b) => a.price - b.price);

  const freeByItem: Record<string, { freeCount: number; saved: number }> = {};
  let discount = 0;
  for (let i = 0; i < freeQty; i++) {
    const u = units[i];
    if (!u) break;
    discount += u.price;
    if (!freeByItem[u.id]) freeByItem[u.id] = { freeCount: 0, saved: 0 };
    freeByItem[u.id].freeCount += 1;
    freeByItem[u.id].saved += u.price;
  }

  const items = rawItems.map((item) => {
    const f = freeByItem[item.id] || { freeCount: 0, saved: 0 };
    return {
      ...item,
      freeQty: f.freeCount,
      discount: f.saved,
      lineTotal: item.price * item.qty - f.saved,
    };
  });

  const rem = totalQty % 4;
  const offerRemaining = rem === 0 ? 4 : 4 - rem;

  return {
    items,
    totalQty,
    subtotal,
    discount,
    grandTotal: Math.max(0, subtotal - discount),
    freeQty,
    offerRemaining,
  };
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [route, setRoute] = useState<string>(() => window.location.pathname + window.location.search);
  const [rawCart, setRawCart] = useState<CartItem[]>(() => readStorage<CartItem[]>('kz_cart_v1', []));
  const [wishlist, setWishlist] = useState<Product[]>(() => readStorage<Product[]>('kz_wish_v1', []));
  const [savedAddress, setSavedAddress] = useState<SavedAddress | null>(() =>
    readStorage<SavedAddress | null>('address', null)
  );
  const [user, setUser] = useState<AccountUser | null>(() => readStorage<AccountUser | null>('kz_user_v1', null));
  const [orders, setOrders] = useState<Order[]>(() => readStorage<Order[]>('kz_orders_v1', []));
  const [products, setProducts] = useState<Product[]>(() => INITIAL_PRODUCTS.filter((p) => !p.hidden));
  const [categories, setCategories] = useState<CollectionInfo[]>(() => COLLECTIONS);

  const [gatewayConfig, setGatewayConfig] = useState<PublicGatewayConfig>({
    activeGateway: 'cashfree',
    smbupiEnabled: false,
    smbupiConfigured: false,
    cashfreeEnabled: true,
    cashfreeConfigured: false,
    cashfreeEnv: 'production',
    facebookPixelEnabled: true,
    facebookPixelId: DEFAULT_META_PIXEL_ID,
  });
  const [gatewayConfigLoaded, setGatewayConfigLoaded] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [liveChatReplies, setLiveChatReplies] = useState<SupportChatMessage[]>([]);

  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [adminAuthMode, setAdminAuthMode] = useState<'firebase' | 'password' | null>(null);
  const [adminCsrfToken, setAdminCsrfToken] = useState<string | null>(null);
  const [adminAuthenticated, setAdminAuthenticated] = useState<boolean>(false);
  const [adminStatusLoaded, setAdminStatusLoaded] = useState<boolean>(false);
  const [adminStatusInfo, setAdminStatusInfo] = useState<AdminStatusInfo>({
    passwordLoginEnabled: false,
    bootstrapAllowed: false,
    backend: 'node',
    dbConnected: true,
    dbError: null,
    ownerEmail: OWNER_ADMIN_EMAIL,
  });
  const [lastAdminEventTick, setLastAdminEventTick] = useState(0);

  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const adminTokenRef = useRef<string | null>(null);
  const adminAuthModeRef = useRef<'firebase' | 'password' | null>(null);
  const adminAuthenticatedRef = useRef<boolean>(false);
  const subscribedOrdersRef = useRef<Set<string>>(new Set());
  const subscribedPhonesRef = useRef<Set<string>>(new Set());
  const productDetailCacheRef = useRef<Map<string, Product>>(new Map());
  const productDetailPendingRef = useRef<Map<string, Promise<Product | null>>>(new Map());
  const baseProductsRef = useRef<Product[]>(INITIAL_PRODUCTS);
  const firestoreOverridesRef = useRef<FirestoreProductOverride[]>([]);
  const productsSigRef = useRef<string>('');
  const categoriesSigRef = useRef<string>('');
  const hostingerBackendRef = useRef(false);
  const lastTrackedPageRef = useRef<string>(
    typeof window !== 'undefined' && typeof window.fbq === 'function'
      ? `${window.location.pathname + window.location.search}|${DEFAULT_META_PIXEL_ID}`
      : ''
  );

  const setAdminSession = useCallback(
    (
      token: string | null,
      email: string | null,
      mode?: 'firebase' | 'password' | null,
      csrfToken?: string | null
    ) => {
      const hasSession = Boolean(token || email);
      const nextMode: 'firebase' | 'password' | null = hasSession ? mode || 'password' : null;
      adminTokenRef.current = token;
      adminAuthModeRef.current = nextMode;
      adminAuthenticatedRef.current = hasSession;
      setAdminToken(token);
      setAdminEmail(email);
      setAdminAuthMode(nextMode);
      setAdminCsrfToken(hasSession ? csrfToken ?? null : null);
      setAdminAuthenticated(hasSession);
      if (token && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'auth:admin', token }));
      }
    },
    []
  );

  const refreshAdminStatus = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (adminTokenRef.current && adminAuthModeRef.current === 'firebase') {
        headers.Authorization = `Bearer ${adminTokenRef.current}`;
      }
      const resp = await fetch('/api/admin/status', {
        credentials: 'include',
        headers,
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as {
          error?: string;
          dbError?: string | null;
          dbConnected?: boolean;
          backend?: string;
          ownerEmail?: string;
        };
        if (resp.status === 503 || errData.dbConnected === false) {
          if (errData.backend === 'hostinger-mysql') {
            hostingerBackendRef.current = true;
          }
          setAdminStatusInfo({
            passwordLoginEnabled: false,
            bootstrapAllowed: false,
            backend: String(errData.backend || 'hostinger-mysql'),
            dbConnected: false,
            dbError:
              errData.dbError ||
              errData.error ||
              'Hostinger MySQL database is not connected yet.',
            ownerEmail: String(errData.ownerEmail || OWNER_ADMIN_EMAIL),
          });
        }
        return;
      }
      const data = (await resp.json()) as {
        authenticated?: boolean;
        adminEmail?: string | null;
        authMode?: 'firebase' | 'password' | null;
        csrfToken?: string | null;
        passwordLoginEnabled?: boolean;
        bootstrapAllowed?: boolean;
        backend?: string;
        dbConnected?: boolean;
        dbError?: string | null;
        ownerEmail?: string;
      };
      setAdminStatusInfo({
        passwordLoginEnabled: Boolean(data.passwordLoginEnabled),
        bootstrapAllowed: Boolean(data.bootstrapAllowed),
        backend: String(data.backend || 'node'),
        dbConnected: data.dbConnected !== false,
        dbError: data.dbError ?? null,
        ownerEmail: String(data.ownerEmail || OWNER_ADMIN_EMAIL),
      });
      if (data.backend === 'hostinger-mysql') {
        hostingerBackendRef.current = true;
      }
      if (data.authenticated && data.adminEmail) {
        const nextMode = data.authMode || 'password';
        adminAuthModeRef.current = nextMode;
        adminAuthenticatedRef.current = true;
        setAdminAuthenticated(true);
        setAdminEmail(data.adminEmail);
        setAdminAuthMode(nextMode);
        setAdminCsrfToken(data.csrfToken || null);
      } else if (!adminTokenRef.current) {
        adminAuthenticatedRef.current = false;
        adminAuthModeRef.current = null;
        setAdminAuthenticated(false);
        setAdminEmail(null);
        setAdminAuthMode(null);
        setAdminCsrfToken(null);
      }
    } catch {
      // ignore transient offline errors
    } finally {
      setAdminStatusLoaded(true);
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      setRoute(window.location.pathname + window.location.search);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const pathname = route.split('?')[0];
    const titles: Record<string, string> = {
      '/': 'KidsZoon — Kids Clothing & Co-ord Sets',
      '/category': 'Shop all — KidsZoon',
      '/cart': 'Your Cart — KidsZoon',
      '/address': 'Checkout — KidsZoon',
      '/wishlist': 'Wishlist — KidsZoon',
      '/account': 'Account — KidsZoon',
      '/account/login': 'Login — KidsZoon',
      '/account/register': 'Create Account — KidsZoon',
      '/account/orders': 'Your Orders — KidsZoon',
      '/help': 'Help — KidsZoon',
    };
    if (titles[pathname]) {
      document.title = titles[pathname];
    } else if (pathname.startsWith('/category/')) {
      document.title = `${pathname.replace('/category/', '')} — KidsZoon`;
    } else if (pathname.startsWith('/help/')) {
      document.title = 'Help & Policies — KidsZoon';
    } else if (pathname.startsWith('/product/')) {
      // ProductPage updates document.title with exact product name
    } else {
      document.title = 'KidsZoon — Kids Clothing & Co-ord Sets';
    }

    if (gatewayConfig.facebookPixelEnabled && gatewayConfig.facebookPixelId) {
      const pageKey = `${route}|${gatewayConfig.facebookPixelId}`;
      if (lastTrackedPageRef.current !== pageKey) {
        lastTrackedPageRef.current = pageKey;
        trackPixelPageView(gatewayConfig.facebookPixelEnabled, gatewayConfig.facebookPixelId);
      }
    }
  }, [route, gatewayConfig.facebookPixelEnabled, gatewayConfig.facebookPixelId]);

  // Keep Meta Pixel script synced whenever gateway config updates
  useEffect(() => {
    if (gatewayConfig.facebookPixelEnabled && gatewayConfig.facebookPixelId) {
      syncFacebookPixel(gatewayConfig.facebookPixelEnabled, gatewayConfig.facebookPixelId);
    }
  }, [gatewayConfig.facebookPixelEnabled, gatewayConfig.facebookPixelId]);

  const reconcileProducts = useCallback(() => {
    const base = baseProductsRef.current;
    const overrides = firestoreOverridesRef.current;
    const overrideMap = new Map<string, FirestoreProductOverride>();
    for (const ov of overrides) {
      overrideMap.set(ov.id, ov);
    }

    const baseIds = new Set(base.map((p) => p.id));
    const customFromFs: Product[] = overrides
      .filter((ov) => ov.isCustom && !baseIds.has(ov.id) && !ov.hidden)
      .map((ov) => ({
        id: ov.id,
        title: ov.title,
        category: ov.category,
        categoryLabel: ov.categoryLabel,
        price: ov.price,
        mrp: ov.mrp,
        ...(typeof ov.stockQty === 'number' ? { stockQty: ov.stockQty } : {}),
        ...(typeof ov.inStock === 'boolean' ? { inStock: ov.inStock } : {}),
        ...(typeof ov.sku === 'string' ? { sku: ov.sku } : {}),
        ...(Array.isArray(ov.sizes) && ov.sizes.length > 0 ? { sizes: ov.sizes } : {}),
        ...(ov.description
          ? { descriptionBlocks: ov.description.split(/\n+/).filter(Boolean).map((t) => ({ type: 'p' as const, text: t })) }
          : {}),
        images: ov.images,
        rating: 4.9,
        reviewCount: 18,
        onHome: ov.onHome,
        homeOrder: 0,
        catOrder: 0,
        hidden: ov.hidden,
        isCustom: true,
      }));

    const mergedBase = base
      .map((p) => {
        const ov = overrideMap.get(p.id);
        if (!ov) return p;
        return {
          ...p,
          title: ov.title || p.title,
          category: ov.category || p.category,
          categoryLabel: ov.categoryLabel || p.categoryLabel,
          price: ov.price > 0 ? ov.price : p.price,
          mrp: ov.mrp > 0 ? ov.mrp : p.mrp,
          ...(typeof ov.stockQty === 'number' ? { stockQty: ov.stockQty } : {}),
          ...(typeof ov.inStock === 'boolean' ? { inStock: ov.inStock } : {}),
          ...(typeof ov.sku === 'string' ? { sku: ov.sku } : {}),
          ...(Array.isArray(ov.sizes) && ov.sizes.length > 0 ? { sizes: ov.sizes } : {}),
          ...(ov.description
            ? { descriptionBlocks: ov.description.split(/\n+/).filter(Boolean).map((t) => ({ type: 'p' as const, text: t })) }
            : {}),
          images: ov.images.length > 0 ? ov.images : p.images,
          onHome: ov.onHome,
          hidden: ov.hidden,
        };
      })
      .filter((p) => !p.hidden);

    const combined = hostingerBackendRef.current ? base.filter((p) => !p.hidden) : [...customFromFs, ...mergedBase];
    const sig = combined
      .map(
        (p) =>
          `${p.id}:${p.title}:${p.category}:${p.categoryLabel}:${p.price}:${p.mrp}:${p.stockQty ?? ''}:${p.inStock === false ? 0 : 1}:${p.sku || ''}:${p.onHome ? 1 : 0}:${p.hidden ? 1 : 0}:${p.images?.[0] || ''}`
      )
      .join('|');
    if (sig === productsSigRef.current) return;
    productsSigRef.current = sig;
    productDetailCacheRef.current.clear();
    setProducts(combined);
  }, []);

  const applyServerCategories = useCallback((incoming: CollectionInfo[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const sorted = [...incoming].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const sig = sorted
      .map(
        (c) =>
          `${c.slug}:${c.label}:${c.colorTheme}:${c.sortOrder ?? 0}:${c.showOnHome !== false ? 1 : 0}:${c.hidden ? 1 : 0}`
      )
      .join('|');
    if (sig === categoriesSigRef.current) return;
    categoriesSigRef.current = sig;
    setCategories(sorted);
  }, []);

  const applyServerProducts = useCallback(
    (incoming: Product[], incomingCategories?: CollectionInfo[]) => {
      baseProductsRef.current = incoming;
      if (Array.isArray(incomingCategories) && incomingCategories.length > 0) {
        applyServerCategories(incomingCategories);
      }
      reconcileProducts();
    },
    [reconcileProducts, applyServerCategories]
  );

  const getProductDetail = useCallback(async (productId: string): Promise<Product | null> => {
    const cached = productDetailCacheRef.current.get(productId);
    if (cached) return cached;

    const inflight = productDetailPendingRef.current.get(productId);
    if (inflight) return inflight;

    const task = (async () => {
      try {
        const resp = await fetch(`/api/products/${encodeURIComponent(productId)}`);
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.product) {
            const full = data.product as Product;
            productDetailCacheRef.current.set(productId, full);
            return full;
          }
        }
      } catch {
        // fallback below
      }
      try {
        const mod = await import('../data/products.json');
        const list = (mod.default || []) as Product[];
        const found = list.find((p) => p.id === productId) || null;
        if (found) {
          productDetailCacheRef.current.set(productId, found);
        }
        return found;
      } catch {
        return null;
      } finally {
        productDetailPendingRef.current.delete(productId);
      }
    })();

    productDetailPendingRef.current.set(productId, task);
    return task;
  }, []);

  // Initial payment gateway config & live summary product catalog load
  useEffect(() => {
    fetch('/api/payments/config')
      .then((r) => (r.ok || r.status === 503 ? r.json().catch(() => null) : null))
      .then((data) => {
        if (data && data.backend === 'hostinger-mysql') {
          hostingerBackendRef.current = true;
        }
        if (data && typeof data.cashfreeEnabled === 'boolean') {
          setGatewayConfig((prev) => ({
            ...prev,
            ...(data as PublicGatewayConfig),
          }));
        }
      })
      .catch(() => {
        // ignore network hiccups on boot
      })
      .finally(() => {
        setGatewayConfigLoaded(true);
      });

      fetch('/api/products?view=summary')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.products) && data.products.length > 0) {
            applyServerProducts(
              data.products as Product[],
              Array.isArray(data.categories) ? (data.categories as CollectionInfo[]) : undefined
            );
          } else if (data && Array.isArray(data.categories)) {
            applyServerCategories(data.categories as CollectionInfo[]);
          }
        })
        .catch(() => {
          // fallback to bundled summary catalog
        });

      void refreshAdminStatus();
    }, [applyServerProducts, applyServerCategories, refreshAdminStatus]);

  // Firebase Owner Auth + Real-Time Firestore public settings & live product catalog sync
  useEffect(() => {
    let authSettled = false;
    const unsubAuth = subscribeOwnerAuth(async (fbUser) => {
      if (isVerifiedOwnerUser(fbUser) && fbUser) {
        authSettled = true;
        try {
          const token = await fbUser.getIdToken();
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
            // fallback to Bearer Firebase token in memory
          }
          setAdminSession(token, ownerEmail, 'firebase', csrf);
        } catch {
          // Keep current session if token refresh fails transiently
        }
      } else if (adminAuthModeRef.current === 'password') {
        // Keep active Hostinger/Node password cookie session intact when Firebase user is absent
      } else if (authSettled || !isVerifiedOwnerUser(auth.currentUser)) {
        if (!adminTokenRef.current && !adminAuthenticatedRef.current) {
          setAdminSession(null, null);
        }
      }
    });

    const unsubSettings = subscribePublicStoreSettings((fsSettings: FirestorePublicStoreSettings) => {
      if (hostingerBackendRef.current) return;
      setGatewayConfig((prev) => {
        const resolvedPixelId =
          fsSettings.facebookPixelId || prev.facebookPixelId || DEFAULT_META_PIXEL_ID;
        const resolvedPixelEnabled = fsSettings.facebookPixelId
          ? fsSettings.facebookPixelEnabled
          : prev.facebookPixelEnabled;
        const nextSiteSettings: SiteSettings = {
          ...DEFAULT_SITE_SETTINGS,
          ...(prev.siteSettings || {}),
          ...(fsSettings.storeName !== undefined ? { storeName: fsSettings.storeName } : {}),
          ...(fsSettings.tagline !== undefined ? { tagline: fsSettings.tagline } : {}),
          ...(fsSettings.announcementText !== undefined ? { announcementText: fsSettings.announcementText } : {}),
          ...(fsSettings.offerHeadline !== undefined ? { offerHeadline: fsSettings.offerHeadline } : {}),
          ...(fsSettings.supportEmail !== undefined ? { supportEmail: fsSettings.supportEmail } : {}),
          ...(fsSettings.supportPhone !== undefined ? { supportPhone: fsSettings.supportPhone } : {}),
          ...(fsSettings.shippingNote !== undefined ? { shippingNote: fsSettings.shippingNote } : {}),
          ...(fsSettings.footerCopyright !== undefined ? { footerCopyright: fsSettings.footerCopyright } : {}),
        };
        return {
          ...prev,
          cashfreeEnabled: fsSettings.cashfreeEnabled,
          cashfreeEnv: fsSettings.cashfreeEnv,
          facebookPixelEnabled: resolvedPixelEnabled,
          facebookPixelId: resolvedPixelEnabled ? resolvedPixelId : '',
          siteSettings: nextSiteSettings,
        };
      });
    });

    const unsubCategories = subscribeFirestoreCategories((fsCats) => {
      if (hostingerBackendRef.current || fsCats.length === 0) return;
      applyServerCategories(fsCats.filter((c) => !c.hidden));
    });

    const unsubProducts = subscribeFirestoreProducts((items) => {
      if (hostingerBackendRef.current) return;
      firestoreOverridesRef.current = items;
      reconcileProducts();
    });

    return () => {
      unsubAuth();
      unsubSettings();
      unsubCategories();
      unsubProducts();
    };
  }, [setAdminSession, reconcileProducts, applyServerCategories]);

  const upsertOrder = useCallback((incoming: Order) => {
    setOrders((prev) => {
      const idx = prev.findIndex((o) => o.id === incoming.id || o.ref === incoming.ref);
      if (idx === -1) return [incoming, ...prev];
      const next = [...prev];
      next[idx] = { ...next[idx], ...incoming };
      return next;
    });
  }, []);

  // Real-time WebSocket connection with automatic HTTP polling fallback (for serverless hosts like Netlify)
  useEffect(() => {
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let fastPollTimer: ReturnType<typeof setInterval> | null = null;
    let failedAttempts = 0;

    const syncPublicFromApi = () => {
      fetch('/api/payments/config')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && typeof data.cashfreeEnabled === 'boolean') {
            if (data.backend === 'hostinger-mysql') {
              hostingerBackendRef.current = true;
            }
            setGatewayConfig((prev) => ({
              ...prev,
              ...(data as PublicGatewayConfig),
            }));
            setGatewayConfigLoaded(true);
          }
        })
        .catch(() => {});

      fetch('/api/products?view=summary')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.products) && data.products.length > 0) {
            applyServerProducts(
              data.products as Product[],
              Array.isArray(data.categories) ? (data.categories as CollectionInfo[]) : undefined
            );
          } else if (data && Array.isArray(data.categories)) {
            applyServerCategories(data.categories as CollectionInfo[]);
          }
        })
        .catch(() => {});
    };

    const startPollingFallback = () => {
      if (pollTimer || closed) return;
      pollTimer = setInterval(syncPublicFromApi, 5000);

      fastPollTimer = setInterval(() => {
        if (adminAuthenticatedRef.current || adminTokenRef.current) {
          setLastAdminEventTick((t) => t + 1);
        }
        subscribedPhonesRef.current.forEach((phone) => {
          fetch(`/api/chat/messages?phone=${encodeURIComponent(phone)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data && Array.isArray(data.messages)) {
                setLiveChatReplies((prev) => {
                  const existingIds = new Set(prev.map((x) => x.id));
                  const added = (data.messages as SupportChatMessage[]).filter(
                    (m) => !existingIds.has(m.id)
                  );
                  return added.length > 0 ? [...prev, ...added] : prev;
                });
              }
            })
            .catch(() => {});
        });
      }, 3500);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncPublicFromApi();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const connect = () => {
      if (closed) return;
      if (hostingerBackendRef.current) {
        startPollingFallback();
        return;
      }
      let opened = false;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        opened = true;
        failedAttempts = 0;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (fastPollTimer) {
          clearInterval(fastPollTimer);
          fastPollTimer = null;
        }
        setWsConnected(true);
        if (adminTokenRef.current) {
          ws.send(JSON.stringify({ type: 'auth:admin', token: adminTokenRef.current }));
        }
        subscribedOrdersRef.current.forEach((orderRef) => {
          ws.send(JSON.stringify({ type: 'subscribe:order', orderRef }));
        });
        subscribedPhonesRef.current.forEach((phone) => {
          ws.send(JSON.stringify({ type: 'subscribe:chat', phone }));
        });
      };

      ws.onmessage = (ev) => {
        try {
          const payload = JSON.parse(String(ev.data));
          const { event, data } = payload;
          if (event === 'gateway:updated' && data) {
            setGatewayConfig(data as PublicGatewayConfig);
            setGatewayConfigLoaded(true);
            setLastAdminEventTick((t) => t + 1);
          } else if (event === 'admin:cashfree_updated' || event === 'admin:pixel_updated') {
            setLastAdminEventTick((t) => t + 1);
          } else if (event === 'products:updated' && data) {
            if (Array.isArray(data)) {
              applyServerProducts(data as Product[]);
            } else if (
              typeof data === 'object' &&
              Array.isArray((data as { products?: Product[] }).products)
            ) {
              const obj = data as { products: Product[]; categories?: CollectionInfo[] };
              applyServerProducts(obj.products, obj.categories);
            }
            setLastAdminEventTick((t) => t + 1);
          } else if (
            (event === 'order:created' ||
              event === 'payment:updated' ||
              event === 'order:status_changed') &&
            data
          ) {
            const ord = data as Order;
            upsertOrder(ord);
            setLastAdminEventTick((t) => t + 1);
          } else if (event === 'chat:message' && data) {
            const msg = data as SupportChatMessage;
            setLiveChatReplies((prev) => {
              if (prev.some((x) => x.id === msg.id)) return prev;
              return [...prev, msg];
            });
            setLastAdminEventTick((t) => t + 1);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        wsRef.current = null;
        if (closed) return;
        if (!opened) failedAttempts += 1;
        if (failedAttempts >= 2 || hostingerBackendRef.current) {
          startPollingFallback();
          return;
        }
        reconnectTimer = setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (fastPollTimer) clearInterval(fastPollTimer);
      wsRef.current?.close();
    };
  }, [upsertOrder, applyServerProducts, applyServerCategories]);

  // Persist user cart, wishlist, and orders locally for quick session restore
  useEffect(() => {
    try {
      localStorage.setItem('kz_cart_v1', JSON.stringify(rawCart));
    } catch {
      // ignore storage quota errors
    }
  }, [rawCart]);

  useEffect(() => {
    try {
      localStorage.setItem('kz_wish_v1', JSON.stringify(wishlist));
    } catch {
      // ignore
    }
  }, [wishlist]);

  useEffect(() => {
    try {
      localStorage.setItem('kz_orders_v1', JSON.stringify(orders));
    } catch {
      // ignore
    }
  }, [orders]);

  const subscribeOrderRef = useCallback((orderRef: string) => {
    if (!orderRef) return;
    subscribedOrdersRef.current.add(orderRef);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'subscribe:order', orderRef }));
    }
  }, []);

  const subscribeChatPhone = useCallback((phone: string) => {
    const clean = phone.replace(/\D+/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(clean)) return;
    subscribedPhonesRef.current.add(clean);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'subscribe:chat', phone: clean }));
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 2600);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const navigate = useCallback((to: string) => {
    const target = to.startsWith('/') ? to : `/${to}`;
    if (target !== window.location.pathname + window.location.search) {
      window.history.pushState({}, '', target);
      setRoute(target);
    }
    setCartDrawerOpen(false);
    setMenuDrawerOpen(false);
    setSearchOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const cart = useMemo(() => computeCartSummary(rawCart), [rawCart]);

  const addToCart = useCallback(
    (product: Product, size: string, qty = 1, color?: string, openDrawer = true) => {
      const availableStock =
        typeof product.stockQty === 'number' ? Math.max(0, product.stockQty) : null;
      if (product.inStock === false || availableStock === 0) {
        showToast('This item is currently out of stock');
        return;
      }
      const itemId = `${product.id}__${size}__${color || ''}`;
      let clampedOut = false;
      setRawCart((prev) => {
        const existing = prev.find((x) => x.id === itemId);
        const currentProductQty = prev
          .filter((x) => x.productId === product.id)
          .reduce((sum, x) => sum + x.qty, 0);
        let allowedAdd = qty;
        if (availableStock !== null && currentProductQty + qty > availableStock) {
          allowedAdd = Math.max(0, availableStock - currentProductQty);
          clampedOut = true;
        }
        if (allowedAdd <= 0) {
          return prev;
        }
        if (existing) {
          return prev.map((x) => (x.id === itemId ? { ...x, qty: x.qty + allowedAdd } : x));
        }
        return [
          ...prev,
          {
            id: itemId,
            productId: product.id,
            title: product.title,
            price: product.price,
            mrp: product.mrp,
            image: product.images[0] || '',
            size,
            color,
            qty: allowedAdd,
          },
        ];
      });
      if (clampedOut) {
        showToast(`Only ${availableStock} left in stock`);
      }
      if (openDrawer) {
        setCartDrawerOpen(true);
      }
      trackPixelEvent(
        gatewayConfig.facebookPixelEnabled,
        gatewayConfig.facebookPixelId,
        'AddToCart',
        {
          content_ids: [product.id],
          content_name: product.title,
          content_type: 'product',
          value: product.price * qty,
          currency: 'INR',
        }
      );
      if (!clampedOut) {
        showToast('Added to cart');
      }
    },
    [showToast, gatewayConfig.facebookPixelEnabled, gatewayConfig.facebookPixelId]
  );

  const updateCartQty = useCallback(
    (itemId: string, delta: number) => {
      setRawCart((prev) =>
        prev
          .map((x) => {
            if (x.id !== itemId) return x;
            const nextQty = x.qty + delta;
            if (delta > 0) {
              const prod = products.find((p) => p.id === x.productId);
              if (prod && typeof prod.stockQty === 'number') {
                const otherQty = prev
                  .filter((o) => o.productId === x.productId && o.id !== itemId)
                  .reduce((sum, o) => sum + o.qty, 0);
                const maxForItem = Math.max(0, prod.stockQty - otherQty);
                if (nextQty > maxForItem) {
                  showToast(`Only ${prod.stockQty} available in stock`);
                  return { ...x, qty: Math.max(x.qty, maxForItem) };
                }
              }
            }
            return { ...x, qty: nextQty };
          })
          .filter((x) => x.qty > 0)
      );
    },
    [products, showToast]
  );

  const removeFromCart = useCallback((itemId: string) => {
    setRawCart((prev) => prev.filter((x) => x.id !== itemId));
  }, []);

  const clearCart = useCallback(() => {
    setRawCart([]);
  }, []);

  const isWishlisted = useCallback(
    (productId: string) => wishlist.some((p) => p.id === productId),
    [wishlist]
  );

  const toggleWishlist = useCallback(
    (product: Product) => {
      setWishlist((prev) => {
        const exists = prev.some((p) => p.id === product.id);
        if (exists) {
          showToast('Removed from wishlist');
          return prev.filter((p) => p.id !== product.id);
        }
        showToast('Saved to wishlist');
        return [product, ...prev];
      });
    },
    [showToast]
  );

  const saveAddress = useCallback((addr: SavedAddress) => {
    setSavedAddress(addr);
    try {
      localStorage.setItem('address', JSON.stringify(addr));
    } catch {
      // ignore
    }
  }, []);

  const clearSavedAddress = useCallback(() => {
    setSavedAddress(null);
    try {
      localStorage.removeItem('address');
    } catch {
      // ignore
    }
  }, []);

  const loginUser = useCallback(
    (mobile: string, _password: string) => {
      const cleanMobile = mobile.replace(/\D+/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
        showToast('Enter a valid 10-digit mobile number');
        return false;
      }
      const nextUser: AccountUser = {
        name: savedAddress?.name || 'KidsZoon Shopper',
        mobile: cleanMobile,
        email: savedAddress?.email || '',
      };
      setUser(nextUser);
      localStorage.setItem('kz_user_v1', JSON.stringify(nextUser));
      showToast('Logged in successfully');
      return true;
    },
    [savedAddress, showToast]
  );

  const registerUser = useCallback(
    (name: string, mobile: string, email?: string) => {
      if (name.trim().length < 2) {
        showToast('Please enter your name');
        return false;
      }
      const cleanMobile = mobile.replace(/\D+/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
        showToast('Enter a valid 10-digit mobile number');
        return false;
      }
      const nextUser: AccountUser = { name: name.trim(), mobile: cleanMobile, email: email?.trim() };
      setUser(nextUser);
      localStorage.setItem('kz_user_v1', JSON.stringify(nextUser));
      showToast('Account created');
      return true;
    },
    [showToast]
  );

  const logoutUser = useCallback(() => {
    setUser(null);
    localStorage.removeItem('kz_user_v1');
    showToast('Logged out');
  }, [showToast]);

  const fetchOrdersByMobile = useCallback(
    async (mobile: string): Promise<Order[]> => {
      const clean = mobile.replace(/\D+/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(clean)) return [];
      try {
        const resp = await fetch(`/api/orders?mobile=${encodeURIComponent(clean)}`);
        if (!resp.ok) return orders.filter((o) => o.address.number === clean);
        const data = await resp.json();
        const serverOrders = Array.isArray(data.orders) ? (data.orders as Order[]) : [];
        serverOrders.forEach((o) => {
          subscribeOrderRef(o.ref);
          upsertOrder(o);
        });
        return serverOrders;
      } catch {
        return orders.filter((o) => o.address.number === clean);
      }
    },
    [orders, subscribeOrderRef, upsertOrder]
  );

  const siteSettings = useMemo<SiteSettings>(
    () => ({
      ...DEFAULT_SITE_SETTINGS,
      ...(gatewayConfig.siteSettings || {}),
    }),
    [gatewayConfig.siteSettings]
  );

  return (
    <StoreContext.Provider
      value={{
        route,
        navigate,
        products,
        categories,
        getProductDetail,
        cart,
        addToCart,
        updateCartQty,
        removeFromCart,
        clearCart,
        cartDrawerOpen,
        setCartDrawerOpen,
        menuDrawerOpen,
        setMenuDrawerOpen,
        searchOpen,
        setSearchOpen,
        wishlist,
        isWishlisted,
        toggleWishlist,
        toastMessage,
        showToast,
        savedAddress,
        saveAddress,
        clearSavedAddress,
        user,
        loginUser,
        registerUser,
        logoutUser,
        orders,
        upsertOrder,
        fetchOrdersByMobile,
        gatewayConfig,
        siteSettings,
        gatewayConfigLoaded,
        wsConnected,
        subscribeOrderRef,
        subscribeChatPhone,
        liveChatReplies,
        adminAuthenticated,
        adminStatusLoaded,
        adminStatusInfo,
        adminCsrfToken,
        adminToken,
        adminEmail,
        adminAuthMode,
        setAdminSession,
        refreshAdminStatus,
        lastAdminEventTick,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
