import React, { useEffect, useMemo, useState } from 'react';
import { INDIAN_STATES, PinSuggestion, formatINR, lookupPinSuggestions, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { Order, PaymentGatewayId, SavedAddress } from '../types';
import { trackPixelEvent } from '../lib/facebookPixel';

export const AddressPage: React.FC = () => {
  const {
    cart,
    savedAddress,
    saveAddress,
    clearSavedAddress,
    clearCart,
    upsertOrder,
    orders,
    gatewayConfig,
    gatewayConfigLoaded,
    subscribeOrderRef,
    navigate,
  } = useStore();

  const [form, setForm] = useState<SavedAddress>(() => ({
    number: savedAddress?.number || '',
    email: savedAddress?.email || '',
    fname: savedAddress?.fname || '',
    lname: savedAddress?.lname || '',
    pin: savedAddress?.pin || '',
    flat: savedAddress?.flat || '',
    area: savedAddress?.area || '',
    landmark: savedAddress?.landmark || '',
    city: savedAddress?.city || '',
    state: savedAddress?.state || '',
  }));

  const [saveInfo, setSaveInfo] = useState(true);
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [mobSumOpen, setMobSumOpen] = useState(false);
  const [showSug, setShowSug] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [pendingPollRef, setPendingPollRef] = useState<string | null>(null);
  const [activeOrderRef, setActiveOrderRef] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [upiModal, setUpiModal] = useState<{
    orderRef: string;
    amount: number;
    paymentUrl?: string;
    qrImageUrl?: string;
    upiIntent?: string;
    paytmIntent?: string;
    upiId?: string;
    payeeName?: string;
  } | null>(null);
  const [qrNotice, setQrNotice] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'upi' | 'amount' | null>(null);
  const [sharingQr, setSharingQr] = useState(false);
  const [selectedGateway, setSelectedGateway] = useState<PaymentGatewayId>(
    gatewayConfig.activeGateway || 'smbupi'
  );

  useEffect(() => {
    const smbAvail = gatewayConfig.smbupiEnabled && gatewayConfig.smbupiConfigured;
    const cfAvail = gatewayConfig.cashfreeEnabled && gatewayConfig.cashfreeConfigured;
    if (selectedGateway === 'smbupi' && !smbAvail && cfAvail) {
      setSelectedGateway('cashfree');
    } else if (selectedGateway === 'cashfree' && !cfAvail && smbAvail) {
      setSelectedGateway('smbupi');
    }
  }, [gatewayConfig, selectedGateway]);

  const pinSuggestions: PinSuggestion[] = useMemo(() => {
    return lookupPinSuggestions(form.pin);
  }, [form.pin]);

  const pinValid = /^[1-9][0-9]{5}$/.test(form.pin);

  // Sync live updates to confirmedOrder if webhook updates status
  useEffect(() => {
    if (!activeOrderRef) return;
    const updated = orders.find((o) => o.ref === activeOrderRef);
    if (updated) {
      setConfirmedOrder(updated);
      if (updated.paymentStatus === 'PAID') {
        setPendingPollRef(null);
        setUpiModal(null);
        clearCart();
        trackPixelEvent(
          gatewayConfig.facebookPixelEnabled,
          gatewayConfig.facebookPixelId,
          'Purchase',
          {
            value: updated.total,
            currency: 'INR',
            content_type: 'product',
            content_ids: updated.items.map((i) => i.productId),
            num_items: updated.items.reduce((s, i) => s + i.qty, 0),
          },
          updated.ref
        );
      } else if (updated.paymentStatus === 'FAILED') {
        setPendingPollRef(null);
        setUpiModal(null);
      }
    }
  }, [
    orders,
    activeOrderRef,
    clearCart,
    gatewayConfig.facebookPixelEnabled,
    gatewayConfig.facebookPixelId,
  ]);

  const verifyHostedOrder = async (orderRef: string, silent = false) => {
    if (!silent) {
      setVerifying(true);
      setErrorBanner(null);
    }
    subscribeOrderRef(orderRef);
    setActiveOrderRef(orderRef);
    try {
      const resp = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderRef }),
      });
      const data = await resp.json().catch(() => ({}));
      let verified: Order | null = (data.order as Order | undefined) || null;
      if (!verified && (data.paymentStatus === 'PAID' || data.paymentStatus === 'PENDING' || data.paymentStatus === 'FAILED')) {
        const localExisting = orders.find((o) => o.ref === orderRef);
        const serverStatus = data.paymentStatus as 'PAID' | 'PENDING' | 'FAILED';
        const serverAmt = typeof data.amount === 'number' ? data.amount : undefined;
        const amountMismatch =
          localExisting && serverAmt !== undefined && Math.abs(serverAmt - localExisting.total) > 1;
        const finalPayStatus: 'PAID' | 'PENDING' | 'FAILED' = amountMismatch ? 'FAILED' : serverStatus;
        if (localExisting) {
          verified = {
            ...localExisting,
            paymentStatus: finalPayStatus,
            utr: typeof data.utr === 'string' && data.utr ? data.utr : localExisting.utr,
            status:
              finalPayStatus === 'PAID'
                ? 'Confirmed · Preparing Shipment (Est. 3-5 days)'
                : finalPayStatus === 'FAILED'
                  ? 'Payment Failed'
                  : localExisting.status,
          };
        } else if (finalPayStatus === 'PAID') {
          verified = {
            id: `ord_${Date.now()}`,
            ref: orderRef,
            date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
            status: 'Confirmed · Preparing Shipment (Est. 3-5 days)',
            paymentStatus: 'PAID',
            paymentGateway: data.gateway === 'cashfree' ? 'cashfree' : 'smbupi',
            utr: typeof data.utr === 'string' ? data.utr : undefined,
            items: cart.items,
            subtotal: cart.subtotal,
            discount: cart.discount,
            total: serverAmt ?? cart.grandTotal,
            address: form,
            paymentMethod: data.gateway === 'cashfree' ? 'Cashfree' : 'SMB UPI',
          };
        }
      }

      if (verified) {
        upsertOrder(verified);
        if (verified.paymentStatus === 'PAID') {
          setPendingPollRef(null);
          setUpiModal(null);
          clearCart();
          setConfirmedOrder(verified);
          setErrorBanner(null);
          trackPixelEvent(
            gatewayConfig.facebookPixelEnabled,
            gatewayConfig.facebookPixelId,
            'Purchase',
            {
              value: verified.total,
              currency: 'INR',
              content_type: 'product',
              content_ids: verified.items.map((i) => i.productId),
              num_items: verified.items.reduce((s, i) => s + i.qty, 0),
            },
            verified.ref
          );
        } else if (verified.paymentStatus === 'PENDING') {
          setConfirmedOrder(null);
          setPendingPollRef(orderRef);
          if (!silent) {
            setErrorBanner('Payment is still confirming in real time. Please complete payment in your UPI app and wait a moment.');
          }
        } else {
          setConfirmedOrder(null);
          setPendingPollRef(null);
          if (!silent) {
            setErrorBanner('Payment was not completed. Please try again.');
          }
        }
      } else if (!silent && !resp.ok && data.error) {
        setErrorBanner(data.error);
      }
    } catch {
      if (!silent) {
        setErrorBanner('Could not reach payment verification server. Please retry.');
      }
    } finally {
      if (!silent) setVerifying(false);
    }
  };

  // Handle hosted checkout redirect return (?order_id=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnedOrderId = params.get('order_id');
    const returnedGateway = params.get('gateway');
    if (returnedGateway === 'smbupi' || returnedGateway === 'cashfree') {
      setSelectedGateway(returnedGateway);
    }
    if (returnedOrderId) {
      verifyHostedOrder(returnedOrderId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gentle real-time fallback poll while an order is PENDING (up to ~3.5 minutes)
  useEffect(() => {
    if (!pendingPollRef) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > 60) {
        clearInterval(timer);
        setPendingPollRef(null);
        return;
      }
      verifyHostedOrder(pendingPollRef, true);
    }, 3500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPollRef]);

  if (verifying && !confirmedOrder) {
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: 'calc(100vh - 73px)' }}>
        <div className="page-width" style={{ maxWidth: 520, padding: '72px var(--gut)', textAlign: 'center' }}>
          <div className="hz-loader" style={{ padding: '0 0 18px' }}>
            <div className="hz-spin" />
          </div>
          <h1 className="h3" style={{ marginBottom: 8 }}>Verifying Payment…</h1>
          <p className="muted">Checking live payment confirmation in real time.</p>
        </div>
      </main>
    );
  }

  if (confirmedOrder && confirmedOrder.paymentStatus === 'PAID') {
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: 'calc(100vh - 73px)' }}>
        <div className="page-width" style={{ maxWidth: 640, padding: '56px var(--gut)', textAlign: 'center' }}>
          <div
            style={{
              width: 64,
              height: 64,
              margin: '0 auto 20px',
              borderRadius: '50%',
              border: '2px solid var(--kz-ink)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--kz-yellow)',
              fontSize: 28,
            }}
          >
            ✓
          </div>
          <h1 className="h2" style={{ marginBottom: 10 }}>
            Order #{confirmedOrder.ref} Confirmed
          </h1>
          <p className="muted" style={{ marginBottom: 24 }}>
            Thank you, {confirmedOrder.address.fname}! {confirmedOrder.status}.
          </p>

          <div
            style={{
              textAlign: 'left',
              border: '1px solid var(--c2)',
              borderRadius: 10,
              padding: 20,
              background: '#fff',
              marginBottom: 24,
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
              <div>
                <small className="muted">Delivering to</small>
                <div style={{ fontWeight: 600 }}>
                  {confirmedOrder.address.fname} {confirmedOrder.address.lname}
                </div>
                <div style={{ fontSize: 13 }}>
                  {confirmedOrder.address.flat}, {confirmedOrder.address.area}, {confirmedOrder.address.city},{' '}
                  {confirmedOrder.address.state} - {confirmedOrder.address.pin}
                </div>
              </div>
              <div>
                <small className="muted">Payment &amp; Total</small>
                <div style={{ fontWeight: 700, fontSize: 18 }}>{formatINR(confirmedOrder.total)}</div>
                <div style={{ fontSize: 13 }}>
                  {confirmedOrder.paymentMethod} · <strong style={{ color: '#0a7a42' }}>PAID</strong>
                </div>
                {confirmedOrder.utr && (
                  <div style={{ fontSize: 12, color: '#76705a', marginTop: 2 }}>
                    UTR: {confirmedOrder.utr}
                  </div>
                )}
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--c2)', paddingTop: 12 }}>
              {confirmedOrder.items.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 13,
                    padding: '6px 0',
                  }}
                >
                  <span>
                    {item.title} ({item.size}) × {item.qty}
                  </span>
                  <strong>{formatINR(item.lineTotal ?? item.price * item.qty)}</strong>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="hz-btn" onClick={() => navigate('/')}>
              Continue shopping
            </button>
            <button
              type="button"
              className="hz-btn hz-btn--secondary"
              onClick={() => navigate('/account')}
            >
              View my orders
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (cart.items.length === 0) {
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: 'calc(100vh - 73px)' }}>
        <div className="page-width">
          <div className="hz-empty">
            <h1 className="h3">Your cart is empty</h1>
            <p>Add cute outfits to your cart before checking out.</p>
            <button type="button" className="hz-btn" onClick={() => navigate('/category')}>
              Shop all products
            </button>
          </div>
        </div>
      </main>
    );
  }

  const updateField = (key: keyof SavedAddress, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: false }));
    setErrorBanner(null);
  };

  const applyPinSuggestion = (sug: PinSuggestion) => {
    setForm((prev) => ({
      ...prev,
      city: sug.city,
      state: sug.state,
      area: prev.area.trim() ? prev.area : sug.area,
    }));
    setErrors((prev) => ({ ...prev, city: false, state: false }));
    setShowSug(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = form.number.replace(/\D+/g, '').slice(-10);
    const nextErrors: Record<string, boolean> = {
      number: !/^[6-9][0-9]{9}$/.test(cleanPhone),
      email: Boolean(form.email.trim()) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()),
      fname: form.fname.trim().length < 1,
      lname: form.lname.trim().length < 1,
      pin: !/^[1-9][0-9]{5}$/.test(form.pin.trim()),
      flat: form.flat.trim().length < 2,
      area: form.area.trim().length < 2,
      city: form.city.trim().length < 2,
      state: !form.state,
    };

    const hasBad = Object.values(nextErrors).some(Boolean);
    if (hasBad) {
      setErrors(nextErrors);
      setErrorBanner('Please check the highlighted fields.');
      return;
    }

    const finalAddr: SavedAddress = {
      ...form,
      number: cleanPhone,
      name: `${form.fname.trim()} ${form.lname.trim()}`.trim(),
    };
    if (saveInfo) {
      saveAddress(finalAddr);
    } else {
      clearSavedAddress();
    }

    setSubmitting(true);
    setErrorBanner(null);

    trackPixelEvent(
      gatewayConfig.facebookPixelEnabled,
      gatewayConfig.facebookPixelId,
      'InitiateCheckout',
      {
        value: cart.grandTotal,
        currency: 'INR',
        num_items: cart.totalQty,
        content_type: 'product',
        content_ids: cart.items.map((i) => i.productId),
      }
    );

    try {
      const resp = await fetch('/api/checkout/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gateway: selectedGateway,
          address: finalAddr,
          items: cart.items.map((it) => ({
            productId: it.productId,
            size: it.size,
            color: it.color,
            qty: it.qty,
          })),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      const hasRedirect = Boolean(data.redirect_url || data.payment_url);
      const hasInlineUpi = Boolean(data.qr_image_url || data.upi_intent);

      if (!resp.ok || !data.ok || (!hasRedirect && !hasInlineUpi)) {
        setErrorBanner(
          data.message ||
            data.error ||
            'Online payment is temporarily unavailable. Please try again shortly.'
        );
        setSubmitting(false);
        return;
      }

      if (data.order) {
        upsertOrder(data.order as Order);
        subscribeOrderRef((data.order as Order).ref);
      }

      const redirectTarget =
        typeof data.redirect_url === 'string' && /^https?:\/\//i.test(data.redirect_url)
          ? data.redirect_url
          : typeof data.payment_url === 'string' && /^https?:\/\//i.test(data.payment_url)
            ? data.payment_url
            : '';

      if (hasInlineUpi) {
        const orderRef = String(data.order_id || data.order?.ref || '');
        const safeQr =
          typeof data.qr_image_url === 'string' &&
          /^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,)/i.test(data.qr_image_url)
            ? data.qr_image_url
            : undefined;
        const safeUpi =
          typeof data.upi_intent === 'string' && /^upi:\/\/pay\?/i.test(data.upi_intent)
            ? data.upi_intent
            : undefined;
        const safePaytm =
          typeof data.paytm_intent === 'string' && /^paytmmp:\/\/cash_wallet\?/i.test(data.paytm_intent)
            ? data.paytm_intent
            : undefined;

        setActiveOrderRef(orderRef);
        setPendingPollRef(orderRef);
        setQrNotice(null);
        setCopiedField(null);
        setSubmitting(false);
        setUpiModal({
          orderRef,
          amount: cart.grandTotal,
          paymentUrl: redirectTarget || undefined,
          qrImageUrl: safeQr,
          upiIntent: safeUpi,
          paytmIntent: safePaytm,
          upiId: typeof data.upi_id === 'string' ? data.upi_id : undefined,
          payeeName: typeof data.payee_name === 'string' ? data.payee_name : undefined,
        });
        return;
      }

      // Redirect customer directly to hosted payment URL (SMB UPI / Cashfree)
      if (redirectTarget) {
        window.location.assign(redirectTarget);
      }
    } catch {
      setErrorBanner('Network error connecting to checkout server. Please try again.');
      setSubmitting(false);
    }
  };

  const fetchQrPngBlob = async (qrUrl: string): Promise<Blob | null> => {
    try {
      const direct = await fetch(qrUrl);
      if (direct.ok) {
        return await direct.blob();
      }
    } catch {
      // Fallback to same-origin QR proxy below
    }
    if (qrUrl.startsWith('https://api.qrserver.com/')) {
      try {
        const proxied = await fetch(`/api/payments/qr-image?url=${encodeURIComponent(qrUrl)}`);
        if (proxied.ok) {
          return await proxied.blob();
        }
      } catch {
        // Ignore proxy failure
      }
    }
    return null;
  };

  const triggerQrDownload = (blob: Blob, orderRef: string) => {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `kidszoon-upi-${orderRef}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  };

  const handleShareQrToUpiApp = async () => {
    if (!upiModal?.qrImageUrl) return;
    setSharingQr(true);
    setQrNotice(null);
    try {
      const blob = await fetchQrPngBlob(upiModal.qrImageUrl);
      if (!blob) {
        setQrNotice('Take a screenshot of this QR or copy the UPI ID below to pay in PhonePe.');
        return;
      }
      const qrFile = new File([blob], `kidszoon-upi-${upiModal.orderRef}.png`, {
        type: blob.type || 'image/png',
      });
      const navShare = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof navigator.share === 'function' && (!navShare.canShare || navShare.canShare({ files: [qrFile] }))) {
        try {
          await navigator.share({
            files: [qrFile],
            title: `Pay ₹${upiModal.amount.toFixed(2)} via UPI`,
            text: `Order #${upiModal.orderRef}`,
          });
          setQrNotice('Select PhonePe or GPay from the share sheet to complete payment.');
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return;
          }
        }
      }
      triggerQrDownload(blob, upiModal.orderRef);
      setQrNotice('QR saved! Open PhonePe → Scan any QR → Select this QR image from Gallery.');
    } finally {
      setSharingQr(false);
    }
  };

  const handleDownloadQr = async () => {
    if (!upiModal?.qrImageUrl) return;
    setQrNotice(null);
    const blob = await fetchQrPngBlob(upiModal.qrImageUrl);
    if (!blob) {
      setQrNotice('Long-press the QR code to save, or copy the UPI ID below.');
      return;
    }
    triggerQrDownload(blob, upiModal.orderRef);
    setQrNotice('QR saved! Open PhonePe → Scan any QR → Pick QR from Gallery.');
  };

  const handleCopyValue = async (text: string, field: 'upi' | 'amount') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField((cur) => (cur === field ? null : cur)), 2000);
    } catch {
      setQrNotice(`Copy manually: ${text}`);
    }
  };

  return (
    <main id="main">
      {upiModal && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(18, 17, 12, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            overflowY: 'auto',
          }}
        >
          <div
            style={{
              background: '#fff',
              borderRadius: 14,
              maxWidth: 430,
              width: '100%',
              padding: 20,
              textAlign: 'center',
              boxShadow: '0 20px 50px rgba(0,0,0,0.24)',
              border: '1px solid var(--c2)',
              maxHeight: 'calc(100vh - 32px)',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong style={{ fontSize: 16 }}>Complete UPI Payment</strong>
              <button
                type="button"
                aria-label="Close payment modal"
                onClick={() => {
                  setPendingPollRef(null);
                  setUpiModal(null);
                }}
                style={{
                  border: 'none',
                  background: 'transparent',
                  fontSize: 22,
                  cursor: 'pointer',
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, marginBottom: 4 }}>
              {formatINR(upiModal.amount)}
            </div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                fontWeight: 600,
                color: '#0a7a42',
                background: '#eefaf3',
                border: '1px solid #bfe6ce',
                borderRadius: 6,
                padding: '4px 10px',
                marginBottom: 14,
              }}
            >
              <span>●</span> Order #{upiModal.orderRef} · Live confirmation active
            </div>

            {upiModal.qrImageUrl && (
              <div style={{ marginBottom: 14 }}>
                <img
                  src={upiModal.qrImageUrl}
                  alt="Scan UPI QR Code to Pay"
                  style={{
                    width: 204,
                    height: 204,
                    margin: '0 auto',
                    borderRadius: 10,
                    border: '1px solid var(--c2)',
                    padding: 8,
                    background: '#fff',
                  }}
                />
                <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                  Scan with PhonePe, GPay, Paytm, or BHIM
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {upiModal.qrImageUrl && (
                <button
                  type="button"
                  className="hz-btn hz-btn--block"
                  disabled={sharingQr}
                  onClick={handleShareQrToUpiApp}
                >
                  {sharingQr ? 'Preparing QR…' : 'Pay via PhonePe / GPay (Share QR)'}
                </button>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: upiModal.qrImageUrl && (upiModal.paytmIntent || upiModal.upiIntent) ? '1fr 1fr' : '1fr', gap: 8 }}>
                {upiModal.qrImageUrl && (
                  <button
                    type="button"
                    className="hz-btn hz-btn--secondary"
                    style={{ fontSize: 13 }}
                    onClick={handleDownloadQr}
                  >
                    Save QR Image
                  </button>
                )}
                {(upiModal.paytmIntent || upiModal.upiIntent) && (
                  <a
                    href={upiModal.paytmIntent || upiModal.upiIntent}
                    className="hz-btn hz-btn--secondary"
                    style={{
                      fontSize: 13,
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {upiModal.paytmIntent ? 'Open Paytm App' : 'Open UPI App'}
                  </a>
                )}
              </div>

              {upiModal.paytmIntent && upiModal.upiIntent && (
                <a
                  href={upiModal.upiIntent}
                  className="hz-btn hz-btn--secondary hz-btn--block"
                  style={{
                    fontSize: 13,
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  Other UPI Apps (BHIM / Amazon Pay / CRED)
                </a>
              )}

              {upiModal.upiId && (
                <div
                  style={{
                    border: '1px solid var(--c2)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    background: '#faf8f1',
                    textAlign: 'left',
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div className="muted" style={{ fontSize: 11 }}>
                        UPI ID {upiModal.payeeName ? `(${upiModal.payeeName})` : ''}
                      </div>
                      <strong style={{ wordBreak: 'break-all' }}>{upiModal.upiId}</strong>
                    </div>
                    <button
                      type="button"
                      className="hz-btn hz-btn--secondary"
                      style={{ minHeight: 30, padding: '0 10px', fontSize: 12, flexShrink: 0 }}
                      onClick={() => handleCopyValue(upiModal.upiId!, 'upi')}
                    >
                      {copiedField === 'upi' ? 'Copied' : 'Copy UPI ID'}
                    </button>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                    Tip for PhonePe: Tap <b>Pay via PhonePe / GPay</b> above, or in PhonePe tap <b>Scan any QR → Gallery</b> / <b>To UPI ID</b> and enter exact amount{' '}
                    <button
                      type="button"
                      onClick={() => handleCopyValue(upiModal.amount.toFixed(2), 'amount')}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        textDecoration: 'underline',
                        fontWeight: 700,
                        cursor: 'pointer',
                        color: 'inherit',
                      }}
                    >
                      {copiedField === 'amount' ? 'Amount copied' : `₹${upiModal.amount.toFixed(2)}`}
                    </button>
                    .
                  </div>
                </div>
              )}

              {qrNotice && (
                <div
                  style={{
                    fontSize: 12,
                    color: '#1b4332',
                    background: '#eefaf3',
                    border: '1px solid #bfe6ce',
                    borderRadius: 8,
                    padding: '8px 10px',
                  }}
                >
                  {qrNotice}
                </div>
              )}

              <button
                type="button"
                className="hz-btn hz-btn--secondary hz-btn--block"
                onClick={() => verifyHostedOrder(upiModal.orderRef)}
              >
                I have paid · Verify Now
              </button>
            </div>
          </div>
        </div>
      )}
      <button
        className="hz-mob-sum"
        type="button"
        onClick={() => setMobSumOpen((o) => !o)}
      >
        <span>{mobSumOpen ? 'Hide order summary ▴' : 'Show order summary ▾'}</span>
        <strong>{formatINR(cart.grandTotal)}</strong>
      </button>

      <div className="hz-co">
        <div className="hz-co__main">
          <div className="kzx">
            <form onSubmit={handleSubmit} noValidate>
              <div className="kzx-sec">
                <h2>Contact</h2>
                <div className={`kzx-f ${errors.number ? 'bad' : ''}`}>
                  <input
                    type="tel"
                    id="number"
                    placeholder=" "
                    maxLength={16}
                    inputMode="tel"
                    value={form.number}
                    onChange={(e) => updateField('number', e.target.value)}
                  />
                  <label htmlFor="number">Mobile number</label>
                  <div className="kzx-err">Enter a valid 10-digit mobile number</div>
                </div>
                <div className={`kzx-f ${errors.email ? 'bad' : ''}`}>
                  <input
                    type="email"
                    id="email"
                    placeholder=" "
                    value={form.email}
                    onChange={(e) => updateField('email', e.target.value)}
                  />
                  <label htmlFor="email">Email (for order receipt)</label>
                  <div className="kzx-err">Enter a valid email</div>
                </div>
              </div>

              <div className="kzx-sec">
                <h2>Delivery</h2>
                <div className="kzx-f">
                  <select disabled value="India">
                    <option>India</option>
                  </select>
                  <label>Country/Region</label>
                </div>

                <div className="kzx-row">
                  <div className={`kzx-f ${errors.fname ? 'bad' : ''}`}>
                    <input
                      id="fname"
                      placeholder=" "
                      value={form.fname}
                      onChange={(e) => updateField('fname', e.target.value)}
                    />
                    <label htmlFor="fname">First name</label>
                    <div className="kzx-err">Enter a first name</div>
                  </div>
                  <div className={`kzx-f ${errors.lname ? 'bad' : ''}`}>
                    <input
                      id="lname"
                      placeholder=" "
                      value={form.lname}
                      onChange={(e) => updateField('lname', e.target.value)}
                    />
                    <label htmlFor="lname">Last name</label>
                    <div className="kzx-err">Enter a last name</div>
                  </div>
                </div>

                <div className={`kzx-f ${errors.pin ? 'bad' : ''}`}>
                  <input
                    id="pin"
                    placeholder=" "
                    maxLength={6}
                    inputMode="numeric"
                    value={form.pin}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D+/g, '');
                      updateField('pin', val);
                      if (/^[1-9][0-9]{5}$/.test(val)) {
                        setShowSug(true);
                        const sugs = lookupPinSuggestions(val);
                        if (sugs.length) {
                          setForm((prev) => ({
                            ...prev,
                            pin: val,
                            city: sugs[0].city,
                            state: sugs[0].state,
                            area: prev.area.trim() ? prev.area : sugs[0].area,
                          }));
                        }
                      } else {
                        setShowSug(false);
                      }
                    }}
                  />
                  <label htmlFor="pin">PIN code</label>
                  <svg className="kzx-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.5-3.5" />
                  </svg>
                  <div className="kzx-err">Enter a valid 6-digit PIN code</div>
                </div>

                {showSug && pinSuggestions.length > 0 && (
                  <div className="kzx-sug">
                    <div className="kzx-sug__h">Suggested addresses for {form.pin}</div>
                    {pinSuggestions.map((p, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => applyPinSuggestion(p)}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M12 22s7-7.2 7-12a7 7 0 1 0-14 0c0 4.8 7 12 7 12z" />
                          <circle cx="12" cy="10" r="2.5" />
                        </svg>
                        <span>
                          <b>{p.area}</b>, {p.city}, {p.state} {form.pin}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className={`kzx-f ${errors.flat ? 'bad' : ''}`}>
                  <input
                    id="flat"
                    placeholder=" "
                    value={form.flat}
                    onChange={(e) => updateField('flat', e.target.value)}
                  />
                  <label htmlFor="flat">House no., building, street</label>
                  <div className="kzx-err">Enter your house or building</div>
                </div>

                <div className={`kzx-f ${errors.area ? 'bad' : ''}`}>
                  <input
                    id="area"
                    placeholder=" "
                    value={form.area}
                    onChange={(e) => updateField('area', e.target.value)}
                  />
                  <label htmlFor="area">Area, colony, village</label>
                  <div className="kzx-err">Enter your area</div>
                </div>

                <div className="kzx-f">
                  <input
                    id="landmark"
                    placeholder=" "
                    value={form.landmark}
                    onChange={(e) => updateField('landmark', e.target.value)}
                  />
                  <label htmlFor="landmark">Landmark (optional)</label>
                </div>

                <div className="kzx-row3">
                  <div className={`kzx-f ${errors.city ? 'bad' : ''}`}>
                    <input
                      id="city"
                      placeholder=" "
                      value={form.city}
                      onChange={(e) => updateField('city', e.target.value)}
                    />
                    <label htmlFor="city">City</label>
                    <div className="kzx-err">Enter a city</div>
                  </div>
                  <div className={`kzx-f ${errors.state ? 'bad' : ''}`}>
                    <select
                      id="state"
                      value={form.state}
                      onChange={(e) => updateField('state', e.target.value)}
                    >
                      <option value="">Select</option>
                      {INDIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                    <label htmlFor="state">State</label>
                    <div className="kzx-err">Select a state</div>
                  </div>
                  <div className="kzx-f">
                    <input value="India" disabled placeholder=" " readOnly />
                    <label>Country</label>
                  </div>
                </div>

                <label className="kzx-chk">
                  <input
                    type="checkbox"
                    checked={saveInfo}
                    onChange={(e) => setSaveInfo(e.target.checked)}
                  />
                  Save this information for next time
                </label>
              </div>

              <div className="kzx-sec">
                <h2>Shipping method</h2>
                {pinValid ? (
                  <div className="kzx-ship">
                    <div>
                      <b>Standard delivery</b>
                      <small>3-5 business days</small>
                    </div>
                    <b>Free</b>
                  </div>
                ) : (
                  <div className="kzx-ship wait">
                    Enter your PIN code to view available shipping methods.
                  </div>
                )}
              </div>

              <div className="kzx-sec">
                <h2 style={{ marginBottom: 2 }}>Payment</h2>
                <p style={{ margin: '0 0 12px', fontSize: 12.5, color: '#76705a' }}>
                  All transactions are secure and encrypted.
                </p>
                <div className="kzx-pay">
                  {(gatewayConfig.smbupiEnabled || !gatewayConfig.cashfreeConfigured) && (
                    <div
                      role="button"
                      tabIndex={0}
                      className={`kzx-pay__o ${selectedGateway === 'smbupi' ? 'on' : ''}`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedGateway('smbupi')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedGateway('smbupi');
                        }
                      }}
                    >
                      <span className="kzx-rad" />
                      <span className="kzx-pay__t">
                        SMB UPI · Instant UPI (GPay, PhonePe, Paytm, BHIM)
                        {gatewayConfig.smbupiConfigured && gatewayConfig.smbupiEnabled && (
                          <small style={{ display: 'block', color: '#0a7a42', fontWeight: 700, fontSize: 11 }}>
                            Instant UPI QR &amp; App Redirect Ready
                          </small>
                        )}
                      </span>
                      <span className="kzx-logos">
                        <img src="/assets/theme/pay/upi.svg" alt="UPI" />
                        <img src="/assets/theme/pay/paytm.svg" alt="Paytm" />
                      </span>
                    </div>
                  )}

                  {gatewayConfig.cashfreeEnabled && gatewayConfig.cashfreeConfigured && (
                    <div
                      role="button"
                      tabIndex={0}
                      className={`kzx-pay__o ${selectedGateway === 'cashfree' ? 'on' : ''}`}
                      style={{ cursor: 'pointer', borderTop: '1px solid var(--ln)' }}
                      onClick={() => setSelectedGateway('cashfree')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedGateway('cashfree');
                        }
                      }}
                    >
                      <span className="kzx-rad" />
                      <span className="kzx-pay__t">
                        Cashfree · UPI, Cards, Net banking &amp; Wallets
                        <small style={{ display: 'block', color: '#0a7a42', fontWeight: 700, fontSize: 11 }}>
                          {gatewayConfig.cashfreeEnv === 'production'
                            ? 'Live Hosted Checkout Ready'
                            : 'Sandbox Test Mode Active'}
                        </small>
                      </span>
                      <span className="kzx-logos">
                        <img src="/assets/theme/pay/upi.svg" alt="UPI" />
                        <img src="/assets/theme/pay/visa.svg" alt="Visa" />
                        <img src="/assets/theme/pay/master.svg" alt="Mastercard" />
                      </span>
                    </div>
                  )}

                  <div className="kzx-pay__info">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <rect x="3" y="5" width="18" height="13" rx="2" />
                      <path d="M3 9h18M7 14h3" />
                    </svg>
                    <div>
                      {selectedGateway === 'smbupi' ? (
                        !gatewayConfigLoaded ? (
                          <>Checking live UPI payment gateway status…</>
                        ) : gatewayConfig.smbupiConfigured && gatewayConfig.smbupiEnabled ? (
                          <>
                            Pay instantly via QR scan, PhonePe, GPay, Paytm, or any UPI app with real-time confirmation.
                          </>
                        ) : (
                          <>
                            Online UPI payment is currently unavailable on this server. Please check back shortly.
                          </>
                        )
                      ) : !gatewayConfigLoaded ? (
                        <>Checking live payment gateway status…</>
                      ) : gatewayConfig.cashfreeConfigured && gatewayConfig.cashfreeEnabled ? (
                        <>You&apos;ll be redirected securely to Cashfree Hosted Checkout to complete your purchase.</>
                      ) : (
                        <>
                          This payment method is currently unavailable. Please select another available option.
                        </>
                      )}
                      <div className="kzx-pay__all">
                        <img src="/assets/theme/pay/upi.svg" alt="UPI" />
                        <img src="/assets/theme/pay/paytm.svg" alt="Paytm" />
                        <img src="/assets/theme/pay/visa.svg" alt="Visa" />
                        <img src="/assets/theme/pay/master.svg" alt="Mastercard" />
                        <img src="/assets/theme/pay/netbanking.svg" alt="Net banking" />
                        <img src="/assets/theme/pay/mobikwik.svg" alt="MobiKwik" />
                        <img src="/assets/theme/pay/airtel_money.svg" alt="Airtel Money" />
                      </div>
                    </div>
                  </div>
                  <div className="kzx-pay__o off">
                    <span className="kzx-rad" />
                    <span>
                      Cash on Delivery <small style={{ color: '#76705a' }}>· not available</small>
                    </span>
                  </div>
                </div>
              </div>

              {(() => {
                const smbReady = gatewayConfig.smbupiEnabled && gatewayConfig.smbupiConfigured;
                const cfReady = gatewayConfig.cashfreeEnabled && gatewayConfig.cashfreeConfigured;
                const selectedReady =
                  selectedGateway === 'smbupi' ? smbReady : cfReady;
                const notConfiguredYet = gatewayConfigLoaded && !smbReady && !cfReady;

                return (
                  <>
                    <button
                      className="kzx-btn"
                      type="submit"
                      disabled={submitting || !gatewayConfigLoaded || !selectedReady}
                    >
                      {!gatewayConfigLoaded
                        ? 'Checking payment gateway…'
                        : notConfiguredYet
                          ? 'Online payment temporarily unavailable'
                          : submitting
                            ? selectedGateway === 'smbupi'
                              ? 'Starting SMB UPI…'
                              : 'Redirecting to Cashfree…'
                            : `Pay now · ${formatINR(cart.grandTotal)}`}
                    </button>
                    {notConfiguredYet && (
                      <div
                        className="kzx-msg"
                        style={{
                          marginTop: 10,
                          background: '#fff8e1',
                          border: '1px solid #f0d58c',
                          color: '#5c4300',
                        }}
                      >
                        Online UPI payment is currently unavailable on this deployment. Please try again shortly.
                      </div>
                    )}
                  </>
                );
              })()}

              {errorBanner && (
                <div className="kzx-msg error" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span>{errorBanner}</span>
                  {activeOrderRef && (
                    <button
                      type="button"
                      className="hz-btn hz-btn--secondary"
                      style={{ minHeight: 32, padding: '0 12px', fontSize: 12 }}
                      onClick={() => verifyHostedOrder(activeOrderRef)}
                    >
                      Check Status Again
                    </button>
                  )}
                </div>
              )}

              <div className="kzx-trust">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                Secured by {selectedGateway === 'smbupi' ? 'SMB UPI' : 'Cashfree'} · Delivery in 3-5 days · 15-day exchange
              </div>

              <div className="kzx-foot">
                <a
                  href="/cart"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/cart');
                  }}
                >
                  ‹ Return to cart
                </a>
                <a
                  href="/help/shipping-policy"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/help/shipping-policy');
                  }}
                >
                  Shipping policy
                </a>
                <a
                  href="/help/refund-return-policy"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/help/refund-return-policy');
                  }}
                >
                  Return policy
                </a>
              </div>
            </form>
          </div>
        </div>

        {/* Right Yellow Order Summary Sidebar */}
        <aside className={`hz-co__side ${mobSumOpen ? 'open' : ''}`}>
          <div>
            {cart.items.map((item) => {
              const meta = [item.size, item.color].filter(Boolean).join(' / ');
              return (
                <div key={item.id} className="hz-sum-line">
                  <div className="thumb">
                    <img
                      src={toThumbUrl(item.image)}
                      alt={item.title}
                      width={64}
                      height={64}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.dataset.fullTried && toThumbUrl(item.image) !== item.image) {
                          img.dataset.fullTried = '1';
                          img.src = item.image;
                          return;
                        }
                        if (!img.dataset.webpTried && /\.(jpe?g|png)$/i.test(item.image)) {
                          img.dataset.webpTried = '1';
                          img.src = item.image.replace(/\.(jpe?g|png)$/i, '.webp');
                        }
                      }}
                    />
                    <i>{item.qty}</i>
                  </div>
                  <div>
                    <div className="hz-sum-line-title">{item.title}</div>
                    {meta && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {meta}
                      </div>
                    )}
                  </div>
                  <div style={{ fontWeight: 600 }}>
                    {formatINR(item.lineTotal ?? item.price * item.qty)}
                  </div>
                </div>
              );
            })}

            <div className="hz-sum-row" style={{ borderTop: '1px solid var(--c2)', paddingTop: 14 }}>
              <span>Subtotal</span>
              <span>{formatINR(cart.subtotal)}</span>
            </div>
            {cart.discount > 0 && (
              <div className="hz-sum-row" style={{ color: 'var(--kz-pink-ink)', fontWeight: 700 }}>
                <span>Buy 3 Get 1 FREE</span>
                <span>−{formatINR(cart.discount)}</span>
              </div>
            )}
            <div className="hz-sum-row">
              <span>Shipping</span>
              <span>Free</span>
            </div>
            <div className="hz-sum-row total">
              <span>Total</span>
              <span>
                <small>INR</small>
                {formatINR(cart.grandTotal)}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
};
