import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { COLLECTIONS, formatINR, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import {
  AdminCashfreeSettings,
  AdminPixelSettings,
  AdminSmbUpiSettings,
  Order,
  Product,
  SupportChatMessage,
} from '../types';

type AdminTab = 'cashfree' | 'orders' | 'products' | 'chat';

const ORDER_STATUS_OPTIONS = [
  'Awaiting UPI Payment',
  'Awaiting Cashfree Payment',
  'Confirmed · Preparing Shipment (Est. 3-5 days)',
  'Packed · Ready for Pickup',
  'Shipped · In Transit',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];

export const AdminPage: React.FC = () => {
  const {
    adminToken,
    adminEmail,
    setAdminSession,
    wsConnected,
    lastAdminEventTick,
    products: liveStoreProducts,
    showToast,
    navigate,
  } = useStore();

  const [checkingStatus, setCheckingStatus] = useState(true);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [suggestedEmail, setSuggestedEmail] = useState('');

  // Auth form state
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard state
  const [tab, setTab] = useState<AdminTab>('cashfree');
  const [smbupiSettings, setSmbupiSettings] = useState<AdminSmbUpiSettings>({
    enabled: true,
    apiKey: '',
    hasApiSecret: false,
    updatedAt: '',
  });
  const [smbupiSecretInput, setSmbupiSecretInput] = useState('');
  const [smbupiWebhookInput, setSmbupiWebhookInput] = useState('');
  const [smbupiSaving, setSmbupiSaving] = useState(false);
  const [smbupiTesting, setSmbupiTesting] = useState(false);
  const [smbupiBanner, setSmbupiBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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

  const [adminOrders, setAdminOrders] = useState<Order[]>([]);
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);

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

  useEffect(() => {
    fetch('/api/admin/status')
      .then((r) => r.json())
      .then((data) => {
        setAdminConfigured(Boolean(data.configured));
        if (data.claimedEmail) {
          setSuggestedEmail(data.claimedEmail);
          setEmailInput((prev) => prev || data.claimedEmail);
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => setCheckingStatus(false));
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!adminToken) return;
    const headers = { Authorization: `Bearer ${adminToken}` };
    try {
      const [smbRes, cfRes, pxRes, ordRes, chatRes, prodRes] = await Promise.all([
        fetch('/api/admin/smbupi', { headers }),
        fetch('/api/admin/cashfree', { headers }),
        fetch('/api/admin/pixel', { headers }),
        fetch('/api/admin/orders', { headers }),
        fetch('/api/admin/chats', { headers }),
        fetch('/api/admin/products', { headers }),
      ]);

      if (cfRes.status === 401 || smbRes.status === 401 || ordRes.status === 401) {
        setAdminSession(null, null);
        return;
      }

      if (smbRes.ok) {
        const smbData = (await smbRes.json()) as AdminSmbUpiSettings;
        setSmbupiSettings(smbData);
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
        if (Array.isArray(ordData.orders)) setAdminOrders(ordData.orders);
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
    } catch {
      // ignore transient errors
    }
  }, [adminToken, setAdminSession]);

  useEffect(() => {
    if (adminToken) {
      loadAdminData();
    }
  }, [adminToken, lastAdminEventTick, loadAdminData]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (!adminConfigured && passwordInput !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const endpoint = adminConfigured ? '/api/admin/login' : '/api/admin/claim';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailInput.trim(),
          password: passwordInput,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.token) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }

      setAdminConfigured(true);
      setAdminSession(data.token, data.admin?.email || emailInput.trim());
      setPasswordInput('');
      setConfirmPassword('');
      showToast(adminConfigured ? 'Signed in to Admin Panel' : 'Admin account created & signed in');
    } catch {
      setAuthError('Network error signing in.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSaveSmbUpi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setSmbupiSaving(true);
    setSmbupiBanner(null);

    try {
      const resp = await fetch('/api/admin/smbupi', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          apiKey: smbupiSettings.apiKey,
          apiSecret: smbupiSecretInput.trim() || undefined,
          webhookSecret: smbupiWebhookInput.trim() || undefined,
          enabled: smbupiSettings.enabled,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setSmbupiBanner({ type: 'err', text: data.error || 'Could not save SMB UPI keys.' });
        return;
      }
      setSmbupiSettings(data as AdminSmbUpiSettings);
      setSmbupiSecretInput('');
      setSmbupiWebhookInput('');
      setSmbupiBanner({
        type: 'ok',
        text: 'SMB UPI gateway saved and activated live on checkout.',
      });
      showToast('SMB UPI gateway saved');
    } catch {
      setSmbupiBanner({ type: 'err', text: 'Network error saving SMB UPI settings.' });
    } finally {
      setSmbupiSaving(false);
    }
  };

  const handleTestSmbUpi = async () => {
    if (!adminToken) return;
    setSmbupiTesting(true);
    setSmbupiBanner(null);
    try {
      const resp = await fetch('/api/admin/smbupi/test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await resp.json().catch(() => ({}));
      if (data.settings) setSmbupiSettings(data.settings);
      if (!resp.ok || !data.ok) {
        setSmbupiBanner({ type: 'err', text: data.error || 'SMB UPI verification failed.' });
      } else {
        setSmbupiBanner({ type: 'ok', text: data.message || 'SMB UPI API keys verified!' });
      }
    } catch {
      setSmbupiBanner({ type: 'err', text: 'Failed to reach SMB UPI verification endpoint.' });
    } finally {
      setSmbupiTesting(false);
    }
  };

  const handleSaveCashfree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setCfSaving(true);
    setCfBanner(null);

    try {
      const resp = await fetch('/api/admin/cashfree', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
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
      setCfSettings(data as AdminCashfreeSettings);
      setCfSecretInput('');
      setCfBanner({
        type: 'ok',
        text: 'Payment gateway updated successfully.',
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
        headers: { Authorization: `Bearer ${adminToken}` },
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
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
      setPixelSettings(data as AdminPixelSettings);
      setPixelBanner({
        type: 'ok',
        text: cleanId
          ? `Facebook Pixel ${cleanId} updated live on storefront!`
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.order) {
        setAdminOrders((prev) => prev.map((o) => (o.id === data.order.id ? data.order : o)));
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
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.order) {
        setAdminOrders((prev) => prev.map((o) => (o.id === data.order.id ? data.order : o)));
        showToast(`${data.order.paymentMethod || 'Payment'} status: ${data.order.paymentStatus}`);
      } else {
        showToast(data.error || 'Could not sync payment status');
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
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
        setAdminProducts((prev) => [data.product as Product, ...prev]);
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(patch),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.product) {
        const updated = data.product as Product;
        setAdminProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        showToast('Product updated in real time');
      } else {
        showToast(data.error || 'Update failed');
      }
    } finally {
      setSavingProdId(null);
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

  const smbWebhookUrl = `${window.location.origin}/api/payments/smbupi/webhook`;
  const webhookUrl = `${window.location.origin}/api/payments/cashfree/webhook`;

  if (!adminToken) {
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '72vh', padding: '44px 0 72px' }}>
        <div className="page-width" style={{ maxWidth: 480 }}>
          <div className="acc-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  letterSpacing: '.06em',
                  padding: '4px 10px',
                  borderRadius: 99,
                  background: 'var(--kz-yellow)',
                }}
              >
                KidsZoon Store Admin
              </span>
              <span style={{ fontSize: 12, color: wsConnected ? '#0a7a42' : '#76705a', fontWeight: 700 }}>
                {wsConnected ? '● Realtime Connected' : 'Connecting…'}
              </span>
            </div>

            {checkingStatus ? (
              <p className="muted">Checking admin setup…</p>
            ) : (
              <>
                <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>
                  {adminConfigured ? 'Admin Sign In' : 'Set Up Your Store Admin'}
                </h1>
                <p className="muted" style={{ marginBottom: 20, fontSize: 13.5 }}>
                  {adminConfigured
                    ? 'Enter your Admin Email ID and Password to manage SMB UPI / Cashfree API keys and view live orders.'
                    : 'Create your Admin Email ID and Password once to unlock Payment Gateway setup & live orders.'}
                </p>

                <form onSubmit={handleAuthSubmit}>
                  <div className="hz-field">
                    <label className="form-label" htmlFor="admEmail">
                      Admin Email ID
                    </label>
                    <input
                      id="admEmail"
                      type="email"
                      className="form-control"
                      required
                      placeholder={suggestedEmail || 'you@example.com'}
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                    />
                  </div>

                  <div className="hz-field">
                    <label className="form-label" htmlFor="admPass">
                      Password
                    </label>
                    <input
                      id="admPass"
                      type="password"
                      className="form-control"
                      required
                      minLength={6}
                      placeholder={adminConfigured ? 'Enter password' : 'Create password (min 6 chars)'}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                    />
                  </div>

                  {!adminConfigured && (
                    <div className="hz-field">
                      <label className="form-label" htmlFor="admPass2">
                        Confirm Password
                      </label>
                      <input
                        id="admPass2"
                        type="password"
                        className="form-control"
                        required
                        minLength={6}
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                      />
                    </div>
                  )}

                  {authError && <div className="kzx-msg error" style={{ marginBottom: 14 }}>{authError}</div>}

                  <button type="submit" className="hz-btn hz-btn--block" disabled={authSubmitting}>
                    {authSubmitting
                      ? 'Please wait…'
                      : adminConfigured
                        ? 'Sign in to Admin Panel'
                        : 'Save Admin & Continue'}
                  </button>
                </form>
              </>
            )}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 className="h3" style={{ margin: 0 }}>
                KidsZoon Admin Panel
              </h1>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  padding: '4px 10px',
                  borderRadius: 99,
                  background: wsConnected ? '#e6f7ee' : '#fff4e5',
                  color: wsConnected ? '#0a7a42' : '#8a5300',
                }}
              >
                {wsConnected ? '● Live Realtime Sync' : 'Reconnecting…'}
              </span>
            </div>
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
              onClick={() => setAdminSession(null, null)}
            >
              Sign out
            </button>
          </div>
        </div>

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
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.8 }}>SMB UPI Gateway</div>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4 }}>
              {smbupiSettings.apiKey && smbupiSettings.hasApiSecret
                ? smbupiSettings.enabled
                  ? 'Active (LIVE)'
                  : 'Paused'
                : 'Add API Keys'}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              Instant UPI checkout &amp; webhook sync
            </div>
          </div>

          <div className="acc-card" style={{ margin: 0, background: '#f5efe6' }}>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.8 }}>Cashfree Gateway</div>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4 }}>
              {cfSettings.appId && cfSettings.hasSecretKey
                ? cfSettings.enabled
                  ? `Active (${cfSettings.env.toUpperCase()})`
                  : 'Paused'
                : 'Not Set'}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              Cards, Net banking &amp; UPI fallback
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
            Payment Gateways &amp; Pixel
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
        </div>

        {/* TAB 1: PAYMENT GATEWAYS (SMB UPI + CASHFREE) & FACEBOOK PIXEL */}
        {tab === 'cashfree' && (
          <div className="acc-card">
            {/* SMB UPI PRIMARY GATEWAY */}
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
                  SMB UPI Payment Gateway (Primary)
                </h2>
                <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
                  Paste your Production <code>X-API-Key</code> and <code>X-API-Secret</code> from smbupi.com to enable real-time instant UPI checkout.
                </p>
              </div>
              {smbupiSettings.lastVerifyStatus && (
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '5px 12px',
                    borderRadius: 99,
                    background: smbupiSettings.lastVerifyStatus.startsWith('Connected') ? '#e6f7ee' : '#fdecea',
                    color: smbupiSettings.lastVerifyStatus.startsWith('Connected') ? '#0a7a42' : '#b3261e',
                  }}
                >
                  {smbupiSettings.lastVerifyStatus}
                </span>
              )}
            </div>

            <form onSubmit={handleSaveSmbUpi}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 16,
                }}
              >
                <div className="hz-field">
                  <label className="form-label" htmlFor="smbApiKey">
                    Production API Key (X-API-Key)
                  </label>
                  <input
                    id="smbApiKey"
                    type="text"
                    className="form-control"
                    placeholder="pi_live_..."
                    required
                    value={smbupiSettings.apiKey}
                    onChange={(e) =>
                      setSmbupiSettings((prev) => ({ ...prev, apiKey: e.target.value }))
                    }
                  />
                </div>

                <div className="hz-field">
                  <label className="form-label" htmlFor="smbApiSecret">
                    Production API Secret (X-API-Secret){' '}
                    {smbupiSettings.hasApiSecret && (
                      <strong style={{ color: '#0a7a42', marginLeft: 6 }}>✓ Saved securely</strong>
                    )}
                  </label>
                  <input
                    id="smbApiSecret"
                    type="password"
                    className="form-control"
                    placeholder={
                      smbupiSettings.hasApiSecret
                        ? '•••••••••••••••• (leave blank to keep current)'
                        : 'sk_live_...'
                    }
                    required={!smbupiSettings.hasApiSecret}
                    value={smbupiSecretInput}
                    onChange={(e) => setSmbupiSecretInput(e.target.value)}
                  />
                </div>

                <div className="hz-field">
                  <label className="form-label" htmlFor="smbWebhookSecret">
                    Webhook Secret (X-Webhook-Signature){' '}
                    {smbupiSettings.hasWebhookSecret && (
                      <strong style={{ color: '#0a7a42', marginLeft: 6 }}>✓ Active</strong>
                    )}
                  </label>
                  <input
                    id="smbWebhookSecret"
                    type="password"
                    className="form-control"
                    placeholder="Optional (defaults to API Secret)"
                    value={smbupiWebhookInput}
                    onChange={(e) => setSmbupiWebhookInput(e.target.value)}
                  />
                </div>

                <div className="hz-field" style={{ display: 'flex', alignItems: 'center', paddingTop: 22 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', margin: 0, fontWeight: 700, fontSize: 14 }}>
                    <input
                      type="checkbox"
                      checked={smbupiSettings.enabled}
                      onChange={(e) =>
                        setSmbupiSettings((prev) => ({ ...prev, enabled: e.target.checked }))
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
                <strong>Real-Time UPI Sync + Webhook URL:</strong>
                <p className="muted" style={{ margin: '4px 0 8px', fontSize: 12.5 }}>
                  Orders verify automatically in real time on return, via background polling, and via SMB UPI webhooks. Paste this URL in smbupi.com → Webhooks:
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
                    {smbWebhookUrl}
                  </code>
                  <button
                    type="button"
                    className="hz-btn hz-btn--secondary"
                    style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                    onClick={() => {
                      navigator.clipboard?.writeText(smbWebhookUrl);
                      showToast('SMB UPI Webhook URL copied');
                    }}
                  >
                    Copy URL
                  </button>
                </div>
              </div>

              {smbupiBanner && (
                <div
                  className={`kzx-msg ${smbupiBanner.type === 'err' ? 'error' : 'info'}`}
                  style={{ marginBottom: 16 }}
                >
                  {smbupiBanner.text}
                </div>
              )}

              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <button type="submit" className="hz-btn" disabled={smbupiSaving}>
                  {smbupiSaving ? 'Saving…' : 'Save SMB UPI Gateway'}
                </button>
                <button
                  type="button"
                  className="hz-btn hz-btn--secondary"
                  disabled={smbupiTesting || !smbupiSettings.apiKey || !smbupiSettings.hasApiSecret}
                  onClick={handleTestSmbUpi}
                >
                  {smbupiTesting ? 'Testing Keys…' : 'Test SMB UPI Connection'}
                </button>
              </div>
            </form>

            {/* CASHFREE GATEWAY CARD */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: 12,
                marginTop: 32,
                marginBottom: 20,
                paddingTop: 28,
                paddingBottom: 16,
                borderTop: '2px dashed var(--c2)',
                borderBottom: '1px solid var(--c2)',
              }}
            >
              <div>
                <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
                  Cashfree Payment Gateway (Optional / Cards &amp; NetBanking)
                </h2>
                <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
                  Enter your Cashfree Public Key (App ID) and Secret Key to also accept cards, net banking &amp; wallets.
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
                  No separate webhook secret required. Live payments auto-sync every few seconds using your API Key &amp; Secret Key, and each order also passes this callback URL automatically:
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
              Real-Time Orders &amp; Payments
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
                          {ord.utr ? ` · UTR ${ord.utr}` : ''}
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
                      (+91 {ord.address.number}) — {ord.address.flat}, {ord.address.area},{' '}
                      {ord.address.city}, {ord.address.state} - {ord.address.pin}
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
                        {syncingOrderId === ord.id ? 'Checking…' : 'Sync Live Payment'}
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
                  Changes sync instantly in real time across Home, Category, Product pages &amp; Checkout.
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
      </div>
    </main>
  );
};
