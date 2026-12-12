import React, { Component, ErrorInfo, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COLLECTIONS, formatINR, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import {
  FirestoreAdminOrderSummary,
  OWNER_ADMIN_EMAIL,
  auth,
  getFirebaseUserEmail,
  getFreshOwnerToken,
  isVerifiedOwnerUser,
  savePublicStoreSettings,
  signInOwnerWithGoogle,
  signOutOwner,
  subscribeAdminOrders,
  syncAdminOrderToFirestore,
  upsertFirestoreProduct,
} from '../lib/firebase';
import {
  AdminCashfreeSettings,
  AdminPixelSettings,
  Order,
  Product,
  SupportChatMessage,
} from '../types';

function makeAdminHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'X-Admin-Token': token,
    ...(extra || {}),
  };
}

type AdminTab = 'cashfree' | 'orders' | 'products' | 'chat' | 'hostinger';

interface HostingerExportStatus {
  zipReady: boolean;
  zipSizeBytes: number;
  sqlReady: boolean;
  sqlSizeBytes: number;
  readmeReady: boolean;
}

const ORDER_STATUS_OPTIONS = [
  'Awaiting Cashfree Payment',
  'Confirmed · Preparing Shipment (Est. 3-5 days)',
  'Packed · Ready for Pickup',
  'Shipped · In Transit',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];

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
                Unable to complete an admin database operation. Please verify you are signed in with the owner Google account ({OWNER_ADMIN_EMAIL}) and try again.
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

const AdminPageInner: React.FC = () => {
  const {
    adminToken,
    adminEmail,
    setAdminSession,
    lastAdminEventTick,
    products: liveStoreProducts,
    showToast,
    navigate,
  } = useStore();

  const [authError, setAuthError] = useState<string | null>(null);
  const [backendAuthError, setBackendAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard state
  const [tab, setTab] = useState<AdminTab>('cashfree');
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

  const [nodeOrders, setNodeOrders] = useState<Order[]>([]);
  const [fsOrders, setFsOrders] = useState<Order[]>([]);
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);
  const syncedOrderSigRef = useRef<Map<string, string>>(new Map());

  const [chatMsgs, setChatMsgs] = useState<SupportChatMessage[]>([]);
  const [activePhone, setActivePhone] = useState<string>('');
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const [adminProducts, setAdminProducts] = useState<Product[]>(liveStoreProducts);
  const [prodSearch, setProdSearch] = useState('');
  const [prodLimit, setProdLimit] = useState(24);
  const [newProdTitle, setNewProdTitle] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('shirt-short');
  const [newProdPrice, setNewProdPrice] = useState('599');
  const [newProdMrp, setNewProdMrp] = useState('1499');
  const [newProdImage, setNewProdImage] = useState('');
  const [newProdOnHome, setNewProdOnHome] = useState(true);
  const [savingProdId, setSavingProdId] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<HostingerExportStatus>({
    zipReady: false,
    zipSizeBytes: 0,
    sqlReady: false,
    sqlSizeBytes: 0,
    readmeReady: false,
  });
  const [downloadingExport, setDownloadingExport] = useState<'zip' | 'sql' | 'readme' | 'custom' | null>(null);
  const [hxUrl, setHxUrl] = useState('');
  const [hxDbName, setHxDbName] = useState('');
  const [hxDbUser, setHxDbUser] = useState('');
  const [hxDbPass, setHxDbPass] = useState('');
  const [hxCfAppId, setHxCfAppId] = useState('');
  const [hxCfSecret, setHxCfSecret] = useState('');
  const [hxPixelId, setHxPixelId] = useState('');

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

  const loadAdminData = useCallback(async (overrideToken?: string) => {
    const activeToken = overrideToken || adminToken;
    if (!activeToken) return;

    const fetchAll = (tok: string) => {
      const headers = makeAdminHeaders(tok);
      return Promise.all([
        fetch('/api/admin/cashfree', { headers }),
        fetch('/api/admin/pixel', { headers }),
        fetch('/api/admin/orders', { headers }),
        fetch('/api/admin/chats', { headers }),
        fetch('/api/admin/products', { headers }),
        fetch('/api/admin/export/status', { headers }),
      ]);
    };

    try {
      let [cfRes, pxRes, ordRes, chatRes, prodRes, expRes] = await fetchAll(activeToken);

      if (cfRes.status === 401 || ordRes.status === 401) {
        const freshToken = await getFreshOwnerToken(true);
        if (freshToken) {
          setAdminSession(
            freshToken,
            getFirebaseUserEmail(auth.currentUser) || adminEmail || OWNER_ADMIN_EMAIL
          );
          [cfRes, pxRes, ordRes, chatRes, prodRes, expRes] = await fetchAll(freshToken);
        }
      }

      if (cfRes.status === 401 || ordRes.status === 401) {
        const failedRes = cfRes.status === 401 ? cfRes : ordRes;
        const errPayload = await failedRes.json().catch(() => ({} as { error?: string }));
        const errMsg =
          (typeof errPayload?.error === 'string' && errPayload.error) ||
          'Backend could not verify admin token (HTTP 401).';

        if (!isVerifiedOwnerUser(auth.currentUser)) {
          setAdminSession(null, null);
          setAuthError(errMsg);
          return;
        }

        setBackendAuthError(errMsg);
        return;
      }

      setBackendAuthError(null);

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
          for (const ord of loaded) {
            const sig = `${ord.status}|${ord.paymentStatus || ''}`;
            if (syncedOrderSigRef.current.get(ord.ref) !== sig) {
              syncedOrderSigRef.current.set(ord.ref, sig);
              void syncAdminOrderToFirestore(ord).catch(() => {});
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
        if (Array.isArray(prodData.products)) setAdminProducts(prodData.products as Product[]);
      }
      if (expRes.ok) {
        const expData = (await expRes.json()) as HostingerExportStatus;
        setExportStatus(expData);
      }
    } catch {
      // ignore transient errors
    }
  }, [adminToken, adminEmail, setAdminSession]);

  useEffect(() => {
    if (!adminToken) return;
    loadAdminData();
    const unsubOrders = subscribeAdminOrders((fsList) => {
      setFsOrders(fsList.map(firestoreSummaryToOrder));
    });
    return () => unsubOrders();
  }, [adminToken, lastAdminEventTick, loadAdminData]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setBackendAuthError(null);
    setAuthSubmitting(true);
    try {
      const fbUser = await signInOwnerWithGoogle();
      const token = await fbUser.getIdToken(true);
      setAdminSession(token, getFirebaseUserEmail(fbUser) || OWNER_ADMIN_EMAIL);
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
    await signOutOwner().catch(() => {});
    setAdminSession(null, null);
    showToast('Signed out');
  };

  const handleSaveCashfree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setCfSaving(true);
    setCfBanner(null);

    try {
      const resp = await fetch('/api/admin/cashfree', {
        method: 'PUT',
        headers: makeAdminHeaders(adminToken, { 'Content-Type': 'application/json' }),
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
      await savePublicStoreSettings({
        cashfreeEnabled: savedCf.enabled,
        cashfreeEnv: savedCf.env,
        facebookPixelEnabled: pixelSettings.enabled,
        facebookPixelId: pixelSettings.pixelId,
      }).catch(() => {});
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
    if (!adminToken) return;
    setCfTesting(true);
    setCfBanner(null);
    try {
      const resp = await fetch('/api/admin/cashfree/test', {
        method: 'POST',
        headers: makeAdminHeaders(adminToken),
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
    if (!adminToken) return;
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
      const resp = await fetch('/api/admin/pixel', {
        method: 'PUT',
        headers: makeAdminHeaders(adminToken, { 'Content-Type': 'application/json' }),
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
      await savePublicStoreSettings({
        cashfreeEnabled: cfSettings.enabled,
        cashfreeEnv: cfSettings.env,
        facebookPixelEnabled: savedPx.enabled,
        facebookPixelId: savedPx.pixelId,
      }).catch(() => {});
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

  const handleUpdateOrderStatus = async (orderId: string, nextStatus: string) => {
    if (!adminToken) return;
    try {
      const resp = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: makeAdminHeaders(adminToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.order) {
        const updatedOrder = data.order as Order;
        setNodeOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)));
        await syncAdminOrderToFirestore(updatedOrder).catch(() => {});
        showToast('Order status updated live');
      } else {
        showToast(data.error || 'Could not update order');
      }
    } catch {
      showToast('Network error updating order');
    }
  };

  const handleSyncPayment = async (orderId: string) => {
    if (!adminToken) return;
    setSyncingOrderId(orderId);
    try {
      const resp = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/sync-payment`, {
        method: 'POST',
        headers: makeAdminHeaders(adminToken),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.order) {
        const updatedOrder = data.order as Order;
        setNodeOrders((prev) => prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)));
        await syncAdminOrderToFirestore(updatedOrder).catch(() => {});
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

  const handleSendAdminReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || !activePhone || !replyText.trim()) return;
    setSendingReply(true);
    try {
      const resp = await fetch('/api/admin/chats/reply', {
        method: 'POST',
        headers: makeAdminHeaders(adminToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ phone: activePhone, body: replyText.trim() }),
      });
      if (resp.ok) {
        setReplyText('');
        loadAdminData();
      }
    } finally {
      setSendingReply(false);
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setSavingProdId('__NEW__');
    try {
      const resp = await fetch('/api/admin/products', {
        method: 'POST',
        headers: makeAdminHeaders(adminToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: newProdTitle.trim(),
          category: newProdCategory,
          price: Number(newProdPrice),
          mrp: Number(newProdMrp),
          image: newProdImage.trim(),
          onHome: newProdOnHome,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.product) {
        const added = data.product as Product;
        setAdminProducts((prev) => [added, ...prev]);
        await upsertFirestoreProduct(added).catch(() => {});
        setNewProdTitle('');
        setNewProdImage('');
        showToast('Product published live to storefront');
      } else {
        showToast(data.error || 'Could not add product');
      }
    } finally {
      setSavingProdId(null);
    }
  };

  const handlePatchProduct = async (productId: string, patch: Record<string, unknown>) => {
    if (!adminToken) return;
    setSavingProdId(productId);
    try {
      const resp = await fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        headers: makeAdminHeaders(adminToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(patch),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.product) {
        const updated = data.product as Product;
        setAdminProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        await upsertFirestoreProduct(updated).catch(() => {});
        showToast('Product updated in real time');
      } else {
        showToast(data.error || 'Update failed');
      }
    } finally {
      setSavingProdId(null);
    }
  };

  const handleDownloadExport = async (kind: 'zip' | 'sql' | 'readme', filename: string) => {
    if (!adminToken) return;
    setDownloadingExport(kind);
    try {
      const resp = await fetch(`/api/admin/export/${kind}`, {
        headers: makeAdminHeaders(adminToken),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        showToast(err.error || `Could not download ${filename}`);
        return;
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`${filename} downloaded`);
    } catch {
      showToast('Download failed');
    } finally {
      setDownloadingExport(null);
    }
  };

  const handleBuildReadyZip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setDownloadingExport('custom');
    try {
      const resp = await fetch('/api/admin/export/custom-zip', {
        method: 'POST',
        headers: makeAdminHeaders(adminToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          appUrl: hxUrl.trim(),
          dbName: hxDbName.trim(),
          dbUser: hxDbUser.trim(),
          dbPass: hxDbPass,
          cashfreeAppId: hxCfAppId.trim() || cfSettings.appId,
          cashfreeSecretKey: hxCfSecret.trim(),
          cashfreeEnv: cfSettings.env,
          facebookPixelId: hxPixelId.trim() || pixelSettings.pixelId,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        showToast(err.error || 'Could not generate ready ZIP');
        return;
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'kidszoon-hostinger-ready.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Ready-to-drop kidszoon-hostinger-ready.zip downloaded!');
    } catch {
      showToast('Failed to build Hostinger ready ZIP');
    } finally {
      setDownloadingExport(null);
    }
  };

  const filteredAdminProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    if (!q) return adminProducts;
    return adminProducts.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.categoryLabel.toLowerCase().includes(q)
    );
  }, [adminProducts, prodSearch]);

  const chatPhones = useMemo(() => {
    const map = new Map<string, { phone: string; name: string; lastBody: string; time: string }>();
    for (const m of chatMsgs) {
      map.set(m.phone, {
        phone: m.phone,
        name: m.customerName || 'Shopper',
        lastBody: m.body,
        time: m.createdAt,
      });
    }
    return Array.from(map.values()).reverse();
  }, [chatMsgs]);

  const activeChatThread = useMemo(
    () => chatMsgs.filter((m) => m.phone === activePhone),
    [chatMsgs, activePhone]
  );

  const paidRevenue = useMemo(
    () =>
      adminOrders
        .filter((o) => o.paymentStatus === 'PAID')
        .reduce((sum, o) => sum + (o.total || 0), 0),
    [adminOrders]
  );

  const webhookUrl = `${window.location.origin}/api/payments/cashfree/webhook`;

  if (!adminToken) {
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '72vh', padding: '44px 0 72px' }}>
        <div className="page-width" style={{ maxWidth: 480 }}>
          <div className="acc-card">
            <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>
              Owner Admin Sign In
            </h1>
            <p className="muted" style={{ marginBottom: 20, fontSize: 13.5 }}>
              Restricted to the store owner Google account ({OWNER_ADMIN_EMAIL}). Sign in to manage Cashfree keys, live orders, products, and Facebook Pixel.
            </p>

            {authError && <div className="kzx-msg error" style={{ marginBottom: 14 }}>{authError}</div>}

            <button
              type="button"
              className="hz-btn hz-btn--block"
              disabled={authSubmitting}
              onClick={handleGoogleSignIn}
            >
              {authSubmitting ? 'Signing in…' : 'Sign in with Google'}
            </button>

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

  return (
    <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '76vh', padding: '32px 0 72px' }}>
      <div className="page-width" style={{ maxWidth: 1120 }}>
        {/* Admin Top Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 16,
            marginBottom: 24,
            paddingBottom: 18,
            borderBottom: '1px solid var(--c2)',
          }}
        >
          <div>
            <h1 className="h3" style={{ margin: 0 }}>
              KidsZoon Owner Admin
            </h1>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Signed in as <strong>{adminEmail}</strong>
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
            <span>{backendAuthError}</span>
            <button
              type="button"
              className="hz-btn hz-btn--secondary"
              style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
              onClick={async () => {
                const fresh = await getFreshOwnerToken(true);
                await loadAdminData(fresh || undefined);
              }}
            >
              Retry Session
            </button>
          </div>
        )}

        {/* Metrics Strip */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 14,
            marginBottom: 24,
          }}
        >
          <div className="acc-card" style={{ margin: 0, background: 'var(--kz-yellow)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.8 }}>Cashfree Gateway</div>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4 }}>
              {cfSettings.appId && cfSettings.hasSecretKey
                ? cfSettings.enabled
                  ? `Active (${cfSettings.env.toUpperCase()})`
                  : 'Paused'
                : 'Add API Keys'}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              Hosted payment link flow (2022-01-01)
            </div>
          </div>

          <div className="acc-card" style={{ margin: 0, background: 'var(--kz-teal)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.8 }}>Live Orders</div>
            <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{adminOrders.length}</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>Real-time order updates</div>
          </div>

          <div className="acc-card" style={{ margin: 0, background: 'var(--kz-blush)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.8 }}>Facebook (Meta) Pixel</div>
            <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4, wordBreak: 'break-all' }}>
              {pixelSettings.pixelId
                ? pixelSettings.enabled
                  ? pixelSettings.pixelId
                  : 'Paused'
                : 'Not Set'}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              Paid Revenue: {formatINR(paidRevenue)} · {adminProducts.filter((p) => !p.hidden).length} items
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 22 }}>
          <button
            type="button"
            className={`hz-pill ${tab === 'cashfree' ? 'is-active' : ''}`}
            onClick={() => setTab('cashfree')}
          >
            Cashfree &amp; Facebook Pixel
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'orders' ? 'is-active' : ''}`}
            onClick={() => setTab('orders')}
          >
            Live Orders ({adminOrders.length})
          </button>
          <button
            type="button"
            className={`hz-pill ${tab === 'products' ? 'is-active' : ''}`}
            onClick={() => setTab('products')}
          >
            Products ({adminProducts.length})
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
            className={`hz-pill ${tab === 'hostinger' ? 'is-active' : ''}`}
            onClick={() => setTab('hostinger')}
          >
            Hostinger Export (ZIP + SQL)
          </button>
        </div>

        {/* TAB 1: CASHFREE GATEWAY (PUBLIC KEY + SECRET KEY ONLY) */}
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
                  Enter your Cashfree Public Key (App ID) and Secret Key to enable instant hosted Cashfree checkout.
                </p>
              </div>
              {cfSettings.lastVerifyStatus && (
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '5px 12px',
                    borderRadius: 99,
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
                <strong>Real-Time Sync Active (Only API Key &amp; Secret Key needed):</strong>
                <p className="muted" style={{ margin: '4px 0 8px', fontSize: 12.5 }}>
                  For serverless hosting (Netlify), also set <code>CASHFREE_APP_ID</code>, <code>CASHFREE_SECRET_KEY</code>, and <code>CASHFREE_ENV=production</code> in Environment Variables so cold checkout lambdas stay ready. Callback webhook URL:
                </p>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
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

            {/* FACEBOOK / META PIXEL CARD INSIDE SETTINGS */}
            <div
              style={{
                marginTop: 32,
                paddingTop: 28,
                borderTop: '2px dashed var(--c2)',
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
                    Add or change your Facebook Pixel ID here — storefront PageView, ViewContent, AddToCart, InitiateCheckout &amp; Purchase events update in real time.
                  </p>
                </div>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '5px 12px',
                    borderRadius: 99,
                    background:
                      pixelSettings.pixelId && pixelSettings.enabled ? '#e6f7ee' : '#fff4e5',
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

                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <button type="submit" className="hz-btn" disabled={pixelSaving}>
                    {pixelSaving ? 'Saving…' : 'Save Facebook Pixel'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* TAB 2: LIVE ORDERS */}
        {tab === 'orders' && (
          <div className="acc-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 16 }}>
              Real-Time Orders &amp; Cashfree Payments
            </h2>
            {adminOrders.length === 0 ? (
              <p className="muted">
                No orders yet. Orders placed on checkout will appear here live via WebSocket.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {adminOrders.map((ord) => (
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
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            padding: '4px 10px',
                            borderRadius: 99,
                            background:
                              ord.paymentStatus === 'PAID'
                                ? '#e6f7ee'
                                : ord.paymentStatus === 'FAILED'
                                  ? '#fdecea'
                                  : '#fff4e5',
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
                        <strong style={{ fontSize: 16 }}>{formatINR(ord.total)}</strong>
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
                          <strong>{formatINR(it.lineTotal ?? it.price * it.qty)}</strong>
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
                          onChange={(e) => handleUpdateOrderStatus(ord.id, e.target.value)}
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
                        onClick={() => handleSyncPayment(ord.id)}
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

        {/* TAB 3: LIVE CHAT */}
        {tab === 'chat' && (
          <div className="acc-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 16 }}>
              Real-Time Customer Chat Inbox
            </h2>
            {chatPhones.length === 0 ? (
              <p className="muted">
                No customer messages yet. Messages sent via the storefront Chat widget appear here immediately.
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

        {/* TAB 4: LIVE PRODUCTS CATALOG */}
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
                  Live Storefront Catalog ({adminProducts.length} products)
                </h2>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Changes sync instantly in real time across Home, Category, Product pages &amp; Cashfree Checkout.
                </p>
              </div>
              <input
                type="search"
                className="form-control"
                style={{ maxWidth: 280 }}
                placeholder="Search products or category…"
                value={prodSearch}
                onChange={(e) => {
                  setProdSearch(e.target.value);
                  setProdLimit(24);
                }}
              />
            </div>

            <form
              onSubmit={handleAddProduct}
              style={{
                background: '#faf9f4',
                border: '1px solid var(--c2)',
                borderRadius: 10,
                padding: 16,
                marginBottom: 20,
              }}
            >
              <strong style={{ display: 'block', marginBottom: 12, fontSize: 14 }}>
                + Add New Product Live
              </strong>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 10,
                }}
              >
                <input
                  className="form-control"
                  placeholder="Product Title"
                  required
                  value={newProdTitle}
                  onChange={(e) => setNewProdTitle(e.target.value)}
                />
                <select
                  className="form-select"
                  value={newProdCategory}
                  onChange={(e) => setNewProdCategory(e.target.value)}
                >
                  {COLLECTIONS.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  className="form-control"
                  placeholder="Price (₹)"
                  required
                  value={newProdPrice}
                  onChange={(e) => setNewProdPrice(e.target.value)}
                />
                <input
                  type="number"
                  min={1}
                  className="form-control"
                  placeholder="MRP (₹)"
                  required
                  value={newProdMrp}
                  onChange={(e) => setNewProdMrp(e.target.value)}
                />
                <input
                  className="form-control"
                  placeholder="Image URL (https://... or /assets/...)"
                  required
                  value={newProdImage}
                  onChange={(e) => setNewProdImage(e.target.value)}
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
                    checked={newProdOnHome}
                    onChange={(e) => setNewProdOnHome(e.target.checked)}
                  />
                  Show on Home Page
                </label>
                <button type="submit" className="hz-btn" disabled={savingProdId === '__NEW__'}>
                  {savingProdId === '__NEW__' ? 'Publishing…' : 'Publish Product Live'}
                </button>
              </div>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredAdminProducts.slice(0, prodLimit).map((p) => (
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
                    opacity: p.hidden ? 0.65 : 1,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 240, flex: '1 1 300px' }}>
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
                      <span className="muted" style={{ fontSize: 12 }}>
                        {p.categoryLabel} · {formatINR(p.price)}{' '}
                        {p.mrp > p.price ? `(MRP ${formatINR(p.mrp)})` : ''} · {p.images.length} photos
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
                      {p.hidden ? 'Show Product' : 'Hide'}
                    </button>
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
              ))}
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

        {/* TAB 5: HOSTINGER EXPORT (ZIP + SQL) */}
        {tab === 'hostinger' && (
          <div className="acc-card">
            <div style={{ marginBottom: 18 }}>
              <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
                Hostinger Full-Stack Export (Frontend + PHP Backend + MySQL)
              </h2>
              <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
                Download both files below to run the complete KidsZoon storefront, Cashfree checkout, real-time order updates, live customer chat, Facebook Pixel, and Owner Admin on your Hostinger web hosting.
              </p>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: 14,
                marginBottom: 20,
              }}
            >
              <div
                style={{
                  border: '1px solid var(--c2)',
                  borderRadius: 10,
                  padding: 16,
                  background: '#faf9f4',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>STEP 1 FILE · PUBLIC_HTML</div>
                <strong style={{ display: 'block', fontSize: 16, margin: '4px 0' }}>
                  kidszoon-hostinger.zip
                </strong>
                <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
                  Compiled storefront + PHP 8 API router (<code>api/index.php</code>) + Apache <code>.htaccess</code> rules.{' '}
                  {exportStatus.zipReady
                    ? `(${(exportStatus.zipSizeBytes / (1024 * 1024)).toFixed(2)} MB)`
                    : '(Not built)'}
                </p>
                <button
                  type="button"
                  className="hz-btn"
                  disabled={!exportStatus.zipReady || downloadingExport !== null}
                  onClick={() => handleDownloadExport('zip', 'kidszoon-hostinger.zip')}
                >
                  {downloadingExport === 'zip' ? 'Downloading…' : 'Download Website ZIP'}
                </button>
              </div>

              <div
                style={{
                  border: '1px solid var(--c2)',
                  borderRadius: 10,
                  padding: 16,
                  background: '#faf9f4',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>STEP 2 FILE · PHPMYADMIN</div>
                <strong style={{ display: 'block', fontSize: 16, margin: '4px 0' }}>
                  kidszoon_database.sql
                </strong>
                <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
                  MySQL tables (<code>store_settings</code>, <code>products</code>, <code>orders</code>, <code>chat_messages</code>) + full catalog seeded.{' '}
                  {exportStatus.sqlReady
                    ? `(${(exportStatus.sqlSizeBytes / 1024).toFixed(1)} KB)`
                    : '(Not built)'}
                </p>
                <button
                  type="button"
                  className="hz-btn"
                  disabled={!exportStatus.sqlReady || downloadingExport !== null}
                  onClick={() => handleDownloadExport('sql', 'kidszoon_database.sql')}
                >
                  {downloadingExport === 'sql' ? 'Downloading…' : 'Download MySQL SQL'}
                </button>
              </div>
            </div>

            <form
              onSubmit={handleBuildReadyZip}
              style={{
                border: '1px solid var(--c2)',
                borderRadius: 10,
                padding: 18,
                background: '#faf9f4',
                marginBottom: 20,
              }}
            >
              <strong style={{ display: 'block', fontSize: 16, marginBottom: 4 }}>
                Zero-Edit Drag &amp; Drop Builder (Recommended)
              </strong>
              <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
                Enter your Hostinger MySQL details below to download <code>kidszoon-hostinger-ready.zip</code> with <code>api/config.php</code> already configured inside — just drag &amp; drop into Hostinger <code>public_html/</code> and Extract!
              </p>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 12,
                  marginBottom: 14,
                }}
              >
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="hxUrl">Hostinger Website URL</label>
                  <input
                    id="hxUrl"
                    type="url"
                    className="form-control"
                    placeholder="https://yourdomain.com"
                    value={hxUrl}
                    onChange={(e) => setHxUrl(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="hxDbName">MySQL Database Name *</label>
                  <input
                    id="hxDbName"
                    type="text"
                    className="form-control"
                    placeholder="u123456789_kidszoon"
                    required
                    value={hxDbName}
                    onChange={(e) => setHxDbName(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="hxDbUser">MySQL Username *</label>
                  <input
                    id="hxDbUser"
                    type="text"
                    className="form-control"
                    placeholder="u123456789_admin"
                    required
                    value={hxDbUser}
                    onChange={(e) => setHxDbUser(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="hxDbPass">MySQL Password *</label>
                  <input
                    id="hxDbPass"
                    type="password"
                    className="form-control"
                    placeholder="Database password"
                    required
                    value={hxDbPass}
                    onChange={(e) => setHxDbPass(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="hxCfAppId">Cashfree App ID (Optional)</label>
                  <input
                    id="hxCfAppId"
                    type="text"
                    className="form-control"
                    placeholder={cfSettings.appId || 'Uses saved Cashfree App ID'}
                    value={hxCfAppId}
                    onChange={(e) => setHxCfAppId(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="hxCfSecret">Cashfree Secret Key (Optional)</label>
                  <input
                    id="hxCfSecret"
                    type="password"
                    className="form-control"
                    placeholder={cfSettings.hasSecretKey ? 'Leave blank to use saved Secret' : 'cfsk_ma_prod_...'}
                    value={hxCfSecret}
                    onChange={(e) => setHxCfSecret(e.target.value)}
                  />
                </div>
                <div className="hz-field" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="hxPixelId">Facebook Pixel ID (Optional)</label>
                  <input
                    id="hxPixelId"
                    type="text"
                    inputMode="numeric"
                    className="form-control"
                    placeholder={pixelSettings.pixelId || 'Uses saved Pixel ID'}
                    value={hxPixelId}
                    onChange={(e) => setHxPixelId(e.target.value.replace(/[^\d]/g, ''))}
                  />
                </div>
              </div>

              <button
                type="submit"
                className="hz-btn"
                disabled={!exportStatus.zipReady || downloadingExport !== null}
              >
                {downloadingExport === 'custom'
                  ? 'Building Ready ZIP…'
                  : 'Build & Download Ready-to-Drop ZIP'}
              </button>
            </form>

            <div
              style={{
                border: '1px solid var(--c2)',
                borderRadius: 10,
                padding: 16,
                background: '#fff',
                fontSize: 13.5,
                lineHeight: 1.65,
              }}
            >
              <strong style={{ display: 'block', fontSize: 15, marginBottom: 8 }}>
                Hostinger Drag &amp; Drop Steps (5 Minutes)
              </strong>
              <ol style={{ margin: 0, paddingLeft: 20 }}>
                <li>
                  <strong>Hostinger hPanel → Databases → Management:</strong> Create a new MySQL database, username, and password.
                </li>
                <li>
                  <strong>Open phpMyAdmin:</strong> Select your new database → click <em>Import</em> → upload <code>kidszoon_database.sql</code> → click <em>Go</em>.
                </li>
                <li>
                  <strong>File Manager → <code>public_html/</code>:</strong> Upload <code>kidszoon-hostinger.zip</code> and extract it directly inside <code>public_html/</code> (ensure <code>.htaccess</code>, <code>index.html</code>, and <code>api/</code> sit at root).
                </li>
                <li>
                  <strong>Configure <code>public_html/api/config.php</code>:</strong> Rename <code>api/config.example.php</code> to <code>api/config.php</code> and enter your Hostinger MySQL credentials, domain <code>APP_URL</code>, random <code>APP_ENC_KEY</code>, and Cashfree Production keys.
                </li>
                <li>
                  <strong>Firebase Auth:</strong> Add your Hostinger domain to Firebase Console → Authentication → Settings → Authorized domains so Google Sign-In for <code>/admin</code> works on your custom domain.
                </li>
              </ol>
              {exportStatus.readmeReady && (
                <div style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="hz-btn hz-btn--secondary"
                    style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                    disabled={downloadingExport !== null}
                    onClick={() => handleDownloadExport('readme', 'README_HOSTINGER.txt')}
                  >
                    {downloadingExport === 'readme' ? 'Downloading…' : 'Download Setup Guide (TXT)'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
