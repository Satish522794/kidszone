import React, { useState } from 'react';
import { useStore } from '../context/StoreContext';
import { formatINR } from '../data/catalog';

export const AccountPage: React.FC<{ subRoute?: string }> = ({ subRoute }) => {
  const {
    user,
    loginUser,
    registerUser,
    logoutUser,
    orders,
    fetchOrdersByMobile,
    savedAddress,
    navigate,
  } = useStore();
  const isRegister = subRoute === 'register';

  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  React.useEffect(() => {
    if (user?.mobile) {
      fetchOrdersByMobile(user.mobile);
    }
  }, [user?.mobile, fetchOrdersByMobile]);

  if (user) {
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '65vh', padding: '40px 0 72px' }}>
        <div className="page-width" style={{ maxWidth: 840 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h1 className="h3">Welcome, {user.name}</h1>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                Mobile: +91 {user.mobile} {user.email ? `· ${user.email}` : ''}
              </p>
            </div>
            <button type="button" className="hz-btn hz-btn--secondary" onClick={logoutUser}>
              Log out
            </button>
          </div>

          <div className="acc-card">
            <h2 style={{ fontSize: 18, marginBottom: 14 }}>Your Orders</h2>
            {orders.length === 0 ? (
              <div style={{ padding: '16px 0' }}>
                <p className="muted" style={{ marginBottom: 14 }}>
                  You haven&apos;t placed any orders yet.
                </p>
                <button type="button" className="hz-btn" onClick={() => navigate('/category')}>
                  Start shopping
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {orders.map((ord) => (
                  <div
                    key={ord.id}
                    style={{
                      border: '1px solid var(--c2)',
                      borderRadius: 8,
                      padding: 16,
                      background: '#fff',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                      <strong>Order #{ord.ref}</strong>
                      <span>{ord.date}</span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--kz-pink-ink)', fontWeight: 700, marginBottom: 8 }}>
                      {ord.status}
                    </div>
                    <div style={{ fontSize: 13 }}>
                      {ord.items.map((it) => (
                        <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                          <span>
                            {it.title} ({it.size}) × {it.qty}
                          </span>
                          <span>{formatINR(it.lineTotal ?? it.price * it.qty)}</span>
                        </div>
                      ))}
                    </div>
                    <div style={{ borderTop: '1px solid var(--c2)', marginTop: 8, paddingTop: 8, display: 'flex', justifyContent: 'space-between', fontWeight: 700, flexWrap: 'wrap', gap: 8 }}>
                      <span>
                        Total ({ord.paymentMethod}
                        {ord.paymentStatus ? ` · ${ord.paymentStatus}` : ''}
                        {ord.utr ? ` · UTR ${ord.utr}` : ''})
                      </span>
                      <span>{formatINR(ord.total)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {savedAddress && (
            <div className="acc-card">
              <h2 style={{ fontSize: 18, marginBottom: 8 }}>Saved Delivery Address</h2>
              <p style={{ margin: 0, fontSize: 14 }}>
                <strong>
                  {savedAddress.fname} {savedAddress.lname}
                </strong>
                <br />
                {savedAddress.flat}, {savedAddress.area}
                {savedAddress.landmark ? `, ${savedAddress.landmark}` : ''}
                <br />
                {savedAddress.city}, {savedAddress.state} - {savedAddress.pin}
                <br />
                Phone: {savedAddress.number}
              </p>
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '65vh', padding: '40px 0 72px' }}>
      <div className="page-width" style={{ maxWidth: 520 }}>
        <div className="acc-card">
          {isRegister ? (
            <>
              <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Create Account</h1>
              <p className="muted" style={{ marginBottom: 18 }}>
                Create an account to save your details and track orders.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  registerUser(name, mobile, email, password);
                }}
              >
                <div className="hz-field">
                  <label className="form-label">Name</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Enter your name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="hz-field">
                  <label className="form-label">Mobile Number</label>
                  <input
                    type="tel"
                    className="form-control"
                    placeholder="Enter mobile number"
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                  />
                </div>
                <div className="hz-field">
                  <label className="form-label">Email (Optional)</label>
                  <input
                    type="email"
                    className="form-control"
                    placeholder="Enter email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="hz-field">
                  <label className="form-label">Password</label>
                  <input
                    type="password"
                    className="form-control"
                    placeholder="Create password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <button type="submit" className="hz-btn hz-btn--block">
                  Create Account
                </button>
              </form>
              <div style={{ marginTop: 16, fontSize: 14 }}>
                Already have an account?{' '}
                <a
                  href="/account/login"
                  style={{ textDecoration: 'underline' }}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/account/login');
                  }}
                >
                  Login
                </a>
              </div>
            </>
          ) : (
            <>
              <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Login</h1>
              <p className="muted" style={{ marginBottom: 18 }}>
                Login to your account to track orders and manage profile.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loginUser(mobile, password);
                }}
              >
                <div className="hz-field">
                  <label className="form-label">Mobile Number</label>
                  <input
                    type="tel"
                    className="form-control"
                    placeholder="Enter mobile number"
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                  />
                </div>
                <div className="hz-field">
                  <label className="form-label">Password</label>
                  <input
                    type="password"
                    className="form-control"
                    placeholder="Enter password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <button type="submit" className="hz-btn hz-btn--block">
                  Login
                </button>
              </form>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: 16,
                  fontSize: 14,
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <a
                  href="/account/register"
                  style={{ textDecoration: 'underline' }}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/account/register');
                  }}
                >
                  Create New Account
                </a>
                <span className="muted">(Forgot password: coming soon)</span>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
};
