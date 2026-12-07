import React, { useEffect, useRef, useState } from 'react';
import { PRODUCTS, formatINR, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { Order, Product } from '../types';

interface ChatMsg {
  id: string;
  sender: 'bot' | 'me';
  text?: string;
  products?: Product[];
  searchQuery?: string;
  orders?: Order[];
}

const MAIN_CHIPS = [
  '📦 Track my order',
  '🎁 Buy 3 Get 1 offer',
  '🚚 Shipping',
  '🔄 Exchange',
  '💳 Payment',
  '📏 Size help',
  '💬 Talk to our team',
];

export const ChatWidget: React.FC = () => {
  const {
    navigate,
    orders,
    savedAddress,
    user,
    fetchOrdersByMobile,
    subscribeChatPhone,
    liveChatReplies,
  } = useStore();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'normal' | 'phone' | 'team' | 'team_phone'>('normal');
  const [pendingTeamText, setPendingTeamText] = useState('');
  const [activePhone, setActivePhone] = useState(
    () => user?.mobile || savedAddress?.number || ''
  );
  const [chips, setChips] = useState<string[]>(MAIN_CHIPS);
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: 'welcome',
      sender: 'bot',
      text: 'Hi there! 👋 Welcome to KidsZoon.\nAsk me about your order, sizes, shipping, exchanges — or tell me what you are looking for.',
    },
  ]);

  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seenServerReplyIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (open && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [messages, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Subscribe chat phone when available
  useEffect(() => {
    const clean = (user?.mobile || savedAddress?.number || activePhone).replace(/\D+/g, '').slice(-10);
    if (/^[6-9]\d{9}$/.test(clean)) {
      setActivePhone(clean);
      subscribeChatPhone(clean);
    }
  }, [user?.mobile, savedAddress?.number, activePhone, subscribeChatPhone]);

  // Receive live admin replies in real time via WebSocket
  useEffect(() => {
    for (const m of liveChatReplies) {
      if (seenServerReplyIds.current.has(m.id)) continue;
      seenServerReplyIds.current.add(m.id);
      if (m.sender === 'admin') {
        setMessages((prev) => [
          ...prev,
          { id: m.id, sender: 'bot', text: m.body },
        ]);
      }
    }
  }, [liveChatReplies]);

  const pushMsg = (msg: Omit<ChatMsg, 'id'>) => {
    setMessages((prev) => [...prev, { ...msg, id: String(Date.now()) + Math.random() }]);
  };

  const handleTrackPhone = async (phone: string) => {
    const clean = phone.replace(/\D+/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(clean)) {
      setMode('phone');
      pushMsg({ sender: 'bot', text: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    setMode('normal');
    setActivePhone(clean);
    subscribeChatPhone(clean);

    const serverMatched = await fetchOrdersByMobile(clean);
    const localMatched = orders.filter((o) => o.address.number === clean);
    const mergedMap = new Map<string, Order>();
    [...serverMatched, ...localMatched].forEach((o) => mergedMap.set(o.ref, o));
    const matched = Array.from(mergedMap.values());

    if (!matched.length) {
      pushMsg({
        sender: 'bot',
        text: 'I could not find an order with this number yet. Our team can check for you right here.',
      });
    } else {
      pushMsg({
        sender: 'bot',
        text: 'Here are your latest orders:',
        orders: matched,
      });
    }
    setChips(MAIN_CHIPS);
  };

  const sendToTeamBackend = async (phone: string, bodyText: string) => {
    subscribeChatPhone(phone);
    try {
      await fetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone,
          customerName: user?.name || savedAddress?.fname || 'Shopper',
          body: bodyText,
        }),
      });
    } catch {
      // ignore
    }
    pushMsg({
      sender: 'bot',
      text: 'Thanks! Your message has been sent live to the KidsZoon Admin Panel. Keep this chat open — replies appear here in real time.',
    });
    setChips(MAIN_CHIPS);
  };

  const ask = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    pushMsg({ sender: 'me', text });
    setInput('');

    const clean = text.replace(/^[^a-zA-Z0-9]+/, '').trim();
    const low = clean.toLowerCase();

    if (mode === 'phone') {
      await handleTrackPhone(clean);
      return;
    }

    if (mode === 'team_phone') {
      const cleanPhone = clean.replace(/\D+/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
        pushMsg({ sender: 'bot', text: 'Please enter a valid 10-digit mobile number.' });
        return;
      }
      setActivePhone(cleanPhone);
      setMode('normal');
      const msgBody = pendingTeamText || 'Customer requested team support';
      setPendingTeamText('');
      await sendToTeamBackend(cleanPhone, msgBody);
      return;
    }

    if (mode === 'team') {
      setMode('normal');
      const known = activePhone.replace(/\D+/g, '').slice(-10);
      if (/^[6-9]\d{9}$/.test(known)) {
        await sendToTeamBackend(known, text);
      } else {
        setPendingTeamText(text);
        setMode('team_phone');
        pushMsg({
          sender: 'bot',
          text: 'Please share your 10-digit mobile number so our team can reply directly to you.',
        });
      }
      return;
    }

    if (/track|status|order/.test(low)) {
      const known = (user?.mobile || savedAddress?.number || activePhone).replace(/\D+/g, '').slice(-10);
      if (/^[6-9]\d{9}$/.test(known)) {
        await handleTrackPhone(known);
        return;
      }
      setMode('phone');
      setChips([]);
      pushMsg({ sender: 'bot', text: 'Sure! Please type the mobile number you used while ordering.' });
      return;
    }

    if (/team|human|agent|talk|contact|support|help me/.test(low)) {
      setMode('team');
      setChips([]);
      pushMsg({
        sender: 'bot',
        text: 'Of course. Type your question below and it will go straight to our team in real time.',
      });
      return;
    }

    if (/offer|buy 3|free|discount|sale/.test(low)) {
      pushMsg({
        sender: 'bot',
        text: 'Buy 3 Get 1 FREE! Add any 4 items to your cart and the lowest-priced item becomes FREE automatically.',
      });
      setChips(MAIN_CHIPS);
      return;
    }

    if (/ship|deliver|days|courier/.test(low)) {
      pushMsg({
        sender: 'bot',
        text: 'Orders are delivered in 3-5 days across India. Shipping is free on every order.',
      });
      setChips(MAIN_CHIPS);
      return;
    }

    if (/return|exchange|refund/.test(low)) {
      pushMsg({
        sender: 'bot',
        text: 'Easy 15-day exchange. If the size does not fit, message us within 15 days of delivery with your order details and we will help you exchange it.',
      });
      setChips(MAIN_CHIPS);
      return;
    }

    if (/\bcod\b|cash/.test(low)) {
      pushMsg({
        sender: 'bot',
        text: 'Cash on Delivery is not available right now. You can pay safely online with Cashfree (UPI, cards, net banking or wallets).',
      });
      setChips(MAIN_CHIPS);
      return;
    }

    if (/pay|upi|card|payment|cashfree/.test(low)) {
      pushMsg({
        sender: 'bot',
        text: 'We accept UPI, debit/credit cards, net banking and wallets securely via Cashfree Checkout.',
      });
      setChips(MAIN_CHIPS);
      return;
    }

    if (/size|age|fit|year|month/.test(low)) {
      pushMsg({
        sender: 'bot',
        text: 'Every product page lists sizes from 3-6 Months up to 9-10 Years. For a relaxed fit or between sizes, we recommend picking one size up.',
      });
      setChips(MAIN_CHIPS);
      return;
    }

    if (/^(hi|hii|hello|hey|namaste)\b/.test(low)) {
      pushMsg({ sender: 'bot', text: 'Hi! 👋 How can I help you today?' });
      setChips(MAIN_CHIPS);
      return;
    }

    const terms = low.split(/\s+/).filter(Boolean);
    const found = PRODUCTS.filter((p) => {
      const hay = (p.title + ' ' + p.categoryLabel).toLowerCase();
      return terms.every((t) => hay.includes(t));
    }).slice(0, 6);

    if (!found.length) {
      pushMsg({
        sender: 'bot',
        text: 'I could not find matching products. Tap "Talk to our team" if you would like live help!',
      });
    } else {
      pushMsg({
        sender: 'bot',
        text: `Here is what I found for "${clean}":`,
        products: found,
        searchQuery: clean,
      });
    }
    setChips(MAIN_CHIPS);
  };

  return (
    <>
      {!open && (
        <button
          className="kzc-fab"
          type="button"
          aria-label="Open chat"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5h16v11H8l-4 4z" />
          </svg>
          <span>Chat</span>
        </button>
      )}

      {open && (
        <section className="kzc-panel" role="dialog" aria-label="KidsZoon chat">
          <header className="kzc-head">
            <div className="kzc-brand">
              <span className="kzc-logo">K</span>
              <div>
                <b>KidsZoon Help</b>
                <small>Live realtime support</small>
              </div>
            </div>
            <button
              type="button"
              className="kzc-x"
              aria-label="Close chat"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </header>

          <div className="kzc-body" ref={bodyRef} aria-live="polite">
            {messages.map((m) => (
              <React.Fragment key={m.id}>
                {m.text && <div className={`kzc-m ${m.sender}`}>{m.text}</div>}
                {m.orders && (
                  <div className="kzc-m bot">
                    <div className="kzc-orders">
                      {m.orders.map((o) => (
                        <div key={o.id} className="kzc-order">
                          <b>
                            #{o.ref} · {formatINR(o.total)} ({o.paymentStatus || 'PAID'})
                          </b>
                          {o.date}
                          <br />
                          {o.status}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {m.products && (
                  <>
                    <div className="kzc-prods">
                      {m.products.map((p) => (
                        <a
                          key={p.id}
                          href={`/product/${p.id}`}
                          className="kzc-prod"
                          onClick={(e) => {
                            e.preventDefault();
                            setOpen(false);
                            navigate(`/product/${p.id}`);
                          }}
                        >
                          <img
                            src={toThumbUrl(p.images[0] || '')}
                            alt={p.title}
                            width={120}
                            height={120}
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
                          />
                          <span>{p.title}</span>
                          <b>{formatINR(p.price)}</b>
                        </a>
                      ))}
                    </div>
                    <div className="kzc-m bot">
                      <a
                        href={`/category?q=${encodeURIComponent(m.searchQuery || '')}`}
                        style={{ textDecoration: 'underline' }}
                        onClick={(e) => {
                          e.preventDefault();
                          setOpen(false);
                          navigate(`/category?q=${encodeURIComponent(m.searchQuery || '')}`);
                        }}
                      >
                        See all results →
                      </a>
                    </div>
                  </>
                )}
              </React.Fragment>
            ))}
          </div>

          {chips.length > 0 && (
            <div className="kzc-chips">
              {chips.map((c) => (
                <button key={c} type="button" onClick={() => ask(c)}>
                  {c}
                </button>
              ))}
            </div>
          )}

          <form
            className="kzc-form"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <input
              ref={inputRef}
              maxLength={500}
              placeholder="Ask anything…"
              aria-label="Type your message"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="submit" aria-label="Send">
              <svg viewBox="0 0 24 24">
                <path d="M3 20l18-8L3 4v6l12 2-12 2z" />
              </svg>
            </button>
          </form>
        </section>
      )}
    </>
  );
};
