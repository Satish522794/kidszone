import React, { useState } from 'react';
import { useStore } from '../context/StoreContext';

const POLICY_CONTENT: Record<string, { title: string; paragraphs: string[] }> = {
  'privacy-policy': {
    title: 'Privacy Policy',
    paragraphs: [
      'KidsZoon values your privacy and protects your personal contact and delivery details.',
      'Information collected during checkout (name, mobile number, email, and delivery address) is used solely to process your orders, arrange courier delivery, and send order updates.',
      'All online payments are processed over encrypted payment gateways. KidsZoon never stores card or UPI PIN credentials.',
    ],
  },
  'refund-return-policy': {
    title: 'Refund & Return Policy',
    paragraphs: [
      'We offer an easy 15-day exchange and return policy on unworn, unwashed items with original tags intact.',
      'If the size does not fit or you received a damaged product, reach out via KidsZoon Help chat or our Contact Us page within 15 days of delivery with your order reference number.',
      'Approved refunds are credited back to the original payment method within 5–7 business days.',
    ],
  },
  'shipping-policy': {
    title: 'Shipping Policy',
    paragraphs: [
      'Shipping is FREE on every order across India — no minimum order value required.',
      'Orders are dispatched within 24–48 hours and delivered within 3–5 business days across major cities and towns.',
      'You can track your order anytime using your registered mobile number in the Account section or via KidsZoon Help chat.',
    ],
  },
  'terms-and-conditions': {
    title: 'Terms & Conditions',
    paragraphs: [
      'By shopping on KidsZoon, you agree to provide accurate delivery information and contact numbers so our courier partners can complete delivery smoothly.',
      'Our Buy 3 Get 1 FREE promotion automatically makes the lowest-priced item free for every 4 items added to the cart.',
      'All prices are listed in Indian Rupees (INR) and are inclusive of applicable taxes.',
    ],
  },
  'contact-us': {
    title: 'Contact Us',
    paragraphs: [
      'Have a question about sizing, your order, or an exchange? Our KidsZoon support team is happy to help.',
      'Support Hours: Monday to Saturday, 10:00 AM – 7:00 PM IST.',
      'Use the form below or click the Chat button at the bottom right to message our team directly.',
    ],
  },
};

export const HelpPage: React.FC<{ slug?: string }> = ({ slug }) => {
  const { navigate, showToast } = useStore();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');

  if (slug && POLICY_CONTENT[slug]) {
    const info = POLICY_CONTENT[slug];
    return (
      <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '65vh' }}>
        <div className="hz-page">
          <a
            href="/help"
            className="muted"
            style={{ textDecoration: 'underline' }}
            onClick={(e) => {
              e.preventDefault();
              navigate('/help');
            }}
          >
            ← Help
          </a>
          <h1 className="h2" style={{ marginTop: 12 }}>
            {info.title}
          </h1>
          <div className="hz-rte" style={{ lineHeight: 1.75, fontSize: 15 }}>
            {info.paragraphs.map((p, idx) => (
              <p key={idx} style={{ marginBottom: 14 }}>
                {p}
              </p>
            ))}
          </div>

          {slug === 'contact-us' && (
            <form
              style={{ marginTop: 28, maxWidth: 480 }}
              onSubmit={(e) => {
                e.preventDefault();
                showToast('Message sent! Our team will reply shortly.');
                setName('');
                setPhone('');
                setMessage('');
              }}
            >
              <div className="hz-field">
                <label className="form-label">Your Name</label>
                <input
                  type="text"
                  className="form-control"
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
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              <div className="hz-field">
                <label className="form-label">Message</label>
                <textarea
                  className="form-control"
                  rows={4}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </div>
              <button type="submit" className="hz-btn">
                Send message
              </button>
            </form>
          )}
        </div>
      </main>
    );
  }

  const links = [
    { label: 'Track my order', href: '/account/orders' },
    { label: 'Privacy Policy', href: '/help/privacy-policy' },
    { label: 'Refund & Return Policy', href: '/help/refund-return-policy' },
    { label: 'Shipping Policy', href: '/help/shipping-policy' },
    { label: 'Terms & Conditions', href: '/help/terms-and-conditions' },
    { label: 'Contact Us', href: '/help/contact-us' },
  ];

  return (
    <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '65vh' }}>
      <div className="hz-page">
        <h1 className="h2">Help</h1>
        <p className="muted">Find answers about orders, shipping and returns.</p>
        <div className="hz-list" style={{ marginTop: 24 }}>
          {links.map((item) => (
            <a
              key={item.href}
              href={item.href}
              onClick={(e) => {
                e.preventDefault();
                navigate(item.href);
              }}
            >
              <span>{item.label}</span>
              <span>→</span>
            </a>
          ))}
        </div>
      </div>
    </main>
  );
};
