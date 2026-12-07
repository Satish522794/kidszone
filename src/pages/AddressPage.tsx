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
  } | null>(null);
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
      if (data.order) {
        const verified = data.order as Order;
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
          setErrorBanner('Payment is still confirming in real time. Please wait a moment or retry.');
        } else {
          setConfirmedOrder(null);
          setPendingPollRef(null);
          setErrorBanner('Payment was not completed. Please try again.');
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

  // Gentle real-time fallback poll while an order returned as PENDING
  useEffect(() => {
    if (!pendingPollRef) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > 12) {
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
            'Unable to start online payment. Configure SMB UPI or Cashfree keys in Admin Panel (/admin).'
        );
        setSubmitting(false);
        return;
      }

      if (data.order) {
        upsertOrder(data.order as Order);
        subscribeOrderRef((data.order as Order).ref);
      }

      const redirectTarget = String(data.redirect_url || data.payment_url || '');
      if (hasInlineUpi) {
        const orderRef = String(data.order_id || data.order?.ref || '');
        setActiveOrderRef(orderRef);
        setPendingPollRef(orderRef);
        setSubmitting(false);
        setUpiModal({
          orderRef,
          amount: cart.grandTotal,
          paymentUrl: redirectTarget || undefined,
          qrImageUrl: data.qr_image_url ? String(data.qr_image_url) : undefined,
          upiIntent: data.upi_intent ? String(data.upi_intent) : undefined,
        });
        return;
      }

      // Redirect customer directly to hosted payment URL (SMB UPI / Cashfree)
      window.location.assign(redirectTarget);
    } catch {
      setErrorBanner('Network error connecting to checkout server. Please try again.');
      setSubmitting(false);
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
            background: 'rgba(18, 17, 12, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              background: '#fff',
              borderRadius: 14,
              maxWidth: 420,
              width: '100%',
              padding: 24,
              textAlign: 'center',
              boxShadow: '0 20px 50px rgba(0,0,0,0.22)',
              border: '1px solid var(--c2)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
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
                  fontSize: 20,
                  cursor: 'pointer',
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>
              {formatINR(upiModal.amount)}
            </div>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 16 }}>
              Order #{upiModal.orderRef} · Live confirmation active
            </div>

            {upiModal.qrImageUrl && (
              <div style={{ marginBottom: 16 }}>
                <img
                  src={upiModal.qrImageUrl}
                  alt="Scan UPI QR Code to Pay"
                  style={{
                    width: 220,
                    height: 220,
                    margin: '0 auto',
                    borderRadius: 10,
                    border: '1px solid var(--c2)',
                    padding: 8,
                    background: '#fff',
                  }}
                />
                <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                  Scan with GPay, PhonePe, Paytm, or BHIM
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {upiModal.upiIntent && (
                <a
                  href={upiModal.upiIntent}
                  className="hz-btn hz-btn--block"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  Open UPI App (GPay / PhonePe / Paytm)
                </a>
              )}
              {upiModal.paymentUrl && (
                <button
                  type="button"
                  className="hz-btn hz-btn--secondary hz-btn--block"
                  onClick={() => window.location.assign(upiModal.paymentUrl!)}
                >
                  Open Hosted Payment Page →
                </button>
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
                        gatewayConfig.smbupiConfigured && gatewayConfig.smbupiEnabled ? (
                          <>
                            You&apos;ll be redirected securely to SMB UPI to pay via GPay, PhonePe, Paytm, or any UPI app with instant confirmation.
                          </>
                        ) : (
                          <>
                            SMB UPI API Key &amp; Secret are not configured yet.{' '}
                            <a
                              href="/admin"
                              style={{ textDecoration: 'underline', fontWeight: 700 }}
                              onClick={(e) => {
                                e.preventDefault();
                                navigate('/admin');
                              }}
                            >
                              Add Keys in Admin Panel →
                            </a>
                          </>
                        )
                      ) : gatewayConfig.cashfreeConfigured && gatewayConfig.cashfreeEnabled ? (
                        <>You&apos;ll be redirected securely to Cashfree Hosted Checkout to complete your purchase.</>
                      ) : (
                        <>
                          Payment gateway keys are not configured yet.{' '}
                          <a
                            href="/admin"
                            style={{ textDecoration: 'underline', fontWeight: 700 }}
                            onClick={(e) => {
                              e.preventDefault();
                              navigate('/admin');
                            }}
                          >
                            Add Keys in Admin Panel →
                          </a>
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

              <button className="kzx-btn" type="submit" disabled={submitting}>
                {submitting
                  ? selectedGateway === 'smbupi'
                    ? 'Redirecting to SMB UPI…'
                    : 'Redirecting to Cashfree…'
                  : `Pay now · ${formatINR(cart.grandTotal)}`}
              </button>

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
