import React, { useState } from 'react';
import { useStore } from '../context/StoreContext';

export const Footer: React.FC = () => {
  const { navigate, showToast, route } = useStore();
  const [email, setEmail] = useState('');

  if (route.split('?')[0] === '/address') {
    return null;
  }

  const handleSubscribe = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    showToast('Email subscriptions are not available yet.');
    setEmail('');
  };

  return (
    <footer className="kz-footer">
      <div className="kz-footer-main">
        <div>
          <h2>KidsZoon Policy</h2>
          <nav className="kz-footer-links" aria-label="Footer menu">
            <a
              href="/help/privacy-policy"
              onClick={(e) => {
                e.preventDefault();
                navigate('/help/privacy-policy');
              }}
            >
              Privacy Policy
            </a>
            <a
              href="/help/refund-return-policy"
              onClick={(e) => {
                e.preventDefault();
                navigate('/help/refund-return-policy');
              }}
            >
              Refund &amp; Return Policy
            </a>
            <a
              href="/help/shipping-policy"
              onClick={(e) => {
                e.preventDefault();
                navigate('/help/shipping-policy');
              }}
            >
              Shipping Policy
            </a>
            <a
              href="/help/terms-and-conditions"
              onClick={(e) => {
                e.preventDefault();
                navigate('/help/terms-and-conditions');
              }}
            >
              Terms &amp; Conditions
            </a>
            <a
              href="/help/contact-us"
              onClick={(e) => {
                e.preventDefault();
                navigate('/help/contact-us');
              }}
            >
              Contact Us
            </a>
            <a
              href="/help"
              onClick={(e) => {
                e.preventDefault();
                navigate('/help');
              }}
            >
              Contact
            </a>
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                navigate('/admin');
              }}
            >
              Admin Panel
            </a>
          </nav>
        </div>
        <div>
          <h2>Stay vibrant together</h2>
          <form className="kz-newsletter" onSubmit={handleSubscribe}>
            <label className="hz-sr-only" htmlFor="kzEmail">
              Email
            </label>
            <input
              id="kzEmail"
              type="email"
              required
              placeholder="Email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button type="submit" aria-label="Subscribe">
              →
            </button>
          </form>
        </div>
      </div>
      <div className="kz-footer-bottom">
        <span>© 2026, KidsZoon</span>
        <span>India · INR</span>
      </div>
    </footer>
  );
};
