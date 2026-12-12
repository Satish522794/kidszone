import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatINR, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { CartOfferBanner } from './CartOfferBanner';

export const Header: React.FC = () => {
  const {
    route,
    navigate,
    categories,
    cart,
    updateCartQty,
    removeFromCart,
    cartDrawerOpen,
    setCartDrawerOpen,
    menuDrawerOpen,
    setMenuDrawerOpen,
    searchOpen,
    setSearchOpen,
    siteSettings,
  } = useStore();

  const visibleCategories = useMemo(
    () =>
      categories
        .filter((c) => !c.hidden)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [categories]
  );

  const [scrolled, setScrolled] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const collectionsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  }, [searchOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCartDrawerOpen(false);
        setMenuDrawerOpen(false);
        setCollectionsOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (collectionsRef.current && !collectionsRef.current.contains(e.target as Node)) {
        setCollectionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [setCartDrawerOpen, setMenuDrawerOpen]);

  const pathname = route.split('?')[0];
  const isCheckout = pathname === '/address';

  if (isCheckout) {
    return (
      <header className="hz-co-head">
        <div className="page-width">
          <a
            href="/"
            className="hz-logo"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          >
            <img src="/assets/theme/img/kidzzone-logo.png" alt="KidsZoon" width={108} height={36} decoding="sync" />
          </a>
          <a
            href="/cart"
            aria-label="Back to Cart"
            onClick={(e) => {
              e.preventDefault();
              navigate('/cart');
            }}
          >
            <svg className="hz-icon" viewBox="0 0 24 24">
              <path d="M5 8h14l-1 12H6L5 8Z" />
              <path d="M9 8V6a3 3 0 0 1 6 0v2" />
            </svg>
          </a>
        </div>
      </header>
    );
  }

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    setSearchOpen(false);
    navigate(q ? `/category?q=${encodeURIComponent(q)}` : '/category');
  };

  const parsedMarquee = (siteSettings.announcementText || '')
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean);
  const marqueeItems =
    parsedMarquee.length > 0
      ? parsedMarquee
      : [
          '🎁 Buy 3 Get 1 FREE',
          '🚚 Free Shipping',
          '💖 Easy Returns',
          '⭐ Loved by Happy Parents',
        ];

  return (
    <>
      <a href="#main" className="hz-skip">
        Skip to content
      </a>

      <div className="kz-offer" role="region" aria-label="Offer">
        <div className="kz-marquee" aria-hidden="true">
          <div className="kz-marquee-track">
            {[...marqueeItems, ...marqueeItems, ...marqueeItems, ...marqueeItems].map((txt, idx) => (
              <span key={idx}>{txt}</span>
            ))}
          </div>
        </div>
      </div>

      <header className={`hz-header ${scrolled ? 'is-scrolled' : ''}`} id="hzHeader">
        <div className="page-width hz-header__inner">
          <button
            className="hz-burger"
            type="button"
            aria-label="Open menu"
            aria-expanded={menuDrawerOpen}
            onClick={() => setMenuDrawerOpen(true)}
          >
            <svg className="hz-icon" viewBox="0 0 24 24">
              <path d="M3 7h18M3 12h18M3 17h18" />
            </svg>
          </button>

          <a
            href="/"
            className="hz-logo"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          >
            <img src="/assets/theme/img/kidzzone-logo.png" alt={siteSettings.storeName || 'KidsZoon'} width={108} height={36} decoding="sync" />
          </a>

          <nav className="hz-nav" aria-label="Primary navigation">
            <a
              href="/"
              className={pathname === '/' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
              }}
            >
              Home
            </a>
            <a
              href="/category"
              className={pathname === '/category' ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                navigate('/category');
              }}
            >
              Shop all
            </a>

            <details
              ref={collectionsRef}
              className="hz-nav-collections"
              open={collectionsOpen}
              onToggle={(e) => setCollectionsOpen((e.target as HTMLDetailsElement).open)}
            >
              <summary
                onClick={(e) => {
                  e.preventDefault();
                  setCollectionsOpen((o) => !o);
                }}
              >
                Collections{' '}
                <svg className="hz-icon" viewBox="0 0 24 24">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </summary>
              {collectionsOpen && (
                <div className="hz-nav-collections__menu">
                  {visibleCategories.map((col) => (
                    <a
                      key={col.slug}
                      href={`/category/${col.slug}`}
                      onClick={(e) => {
                        e.preventDefault();
                        setCollectionsOpen(false);
                        navigate(`/category/${col.slug}`);
                      }}
                    >
                      {col.label}
                    </a>
                  ))}
                </div>
              )}
            </details>

            <a
              href="/help"
              className={pathname.startsWith('/help') ? 'active' : ''}
              onClick={(e) => {
                e.preventDefault();
                navigate('/help');
              }}
            >
              Help
            </a>
          </nav>

          <div className="hz-actions">
            <button
              type="button"
              aria-label="Search"
              aria-expanded={searchOpen}
              onClick={() => setSearchOpen(!searchOpen)}
            >
              <svg className="hz-icon" viewBox="0 0 24 24">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
            </button>

            <a
              href="/account"
              className="hz-hide-sm"
              aria-label="Account"
              onClick={(e) => {
                e.preventDefault();
                navigate('/account');
              }}
            >
              <svg className="hz-icon" viewBox="0 0 24 24">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
              </svg>
            </a>

            <a
              href="/cart"
              aria-label="Cart"
              aria-expanded={cartDrawerOpen}
              onClick={(e) => {
                e.preventDefault();
                if (pathname === '/cart') return;
                setCartDrawerOpen(true);
              }}
            >
              <svg className="hz-icon" viewBox="0 0 24 24">
                <path d="M5 8h14l-1 12H6L5 8Z" />
                <path d="M9 8V6a3 3 0 0 1 6 0v2" />
              </svg>
              {cart.totalQty > 0 && <span className="hz-count">{cart.totalQty}</span>}
            </a>
          </div>
        </div>

        {searchOpen && (
          <div className="hz-search" id="hzSearch">
            <div className="page-width">
              <form onSubmit={handleSearchSubmit}>
                <input
                  ref={searchInputRef}
                  className="hz-input"
                  type="search"
                  name="q"
                  placeholder="Search products"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <button className="hz-btn" type="submit">
                  Search
                </button>
              </form>
            </div>
          </div>
        )}
      </header>

      {/* Backdrop */}
      <div
        className={`hz-drawer-bg ${menuDrawerOpen || cartDrawerOpen ? 'open' : ''}`}
        onClick={() => {
          setMenuDrawerOpen(false);
          setCartDrawerOpen(false);
        }}
      />

      {/* Mobile Menu Drawer */}
      <aside
        className={`hz-drawer hz-drawer--left ${menuDrawerOpen ? 'open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-hidden={!menuDrawerOpen}
        aria-label="Menu"
      >
        <div className="hz-drawer__head">
          <h3>{siteSettings.storeName || 'KidsZoon'}</h3>
          <button type="button" onClick={() => setMenuDrawerOpen(false)} aria-label="Close">
            <svg className="hz-icon" viewBox="0 0 24 24">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="hz-drawer__body hz-menu-list">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          >
            Home
          </a>
          <a
            href="/category"
            onClick={(e) => {
              e.preventDefault();
              navigate('/category');
            }}
          >
            Shop all
          </a>
          {visibleCategories.map((col) => (
            <a
              key={col.slug}
              href={`/category/${col.slug}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(`/category/${col.slug}`);
              }}
            >
              {col.label}
            </a>
          ))}
          <a
            href="/wishlist"
            onClick={(e) => {
              e.preventDefault();
              navigate('/wishlist');
            }}
          >
            Wishlist
          </a>
          <a
            href="/account"
            onClick={(e) => {
              e.preventDefault();
              navigate('/account');
            }}
          >
            Account
          </a>
          <a
            href="/help"
            onClick={(e) => {
              e.preventDefault();
              navigate('/help');
            }}
          >
            Help
          </a>
        </div>
      </aside>

      {/* Slide-out Cart Drawer */}
      <aside
        className={`hz-drawer hz-drawer--right ${cartDrawerOpen ? 'open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-hidden={!cartDrawerOpen}
        aria-label="Cart"
      >
        <div className="hz-drawer__head">
          <h3>
            Cart{' '}
            {cart.totalQty > 0 && (
              <span className="muted" style={{ fontSize: 16 }}>
                ({cart.totalQty})
              </span>
            )}
          </h3>
          <button type="button" onClick={() => setCartDrawerOpen(false)} aria-label="Close">
            <svg className="hz-icon" viewBox="0 0 24 24">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <div className="hz-drawer__body">
          <CartOfferBanner />
          {cart.items.length === 0 ? (
            <div className="hz-empty">
              <h3 className="h4">Your cart is empty</h3>
              <p>Looks like you haven&apos;t added anything yet.</p>
              <a
                href="/category"
                className="hz-btn"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/category');
                }}
              >
                Continue shopping
              </a>
            </div>
          ) : (
            <div>
              {cart.items.map((item) => {
                const meta = [
                  item.size ? `Size: ${item.size}` : null,
                  item.color ? `Color: ${item.color}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div key={item.id} className="hz-line">
                    <a
                      href={`/product/${item.productId}`}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(`/product/${item.productId}`);
                      }}
                    >
                      <img
                        src={toThumbUrl(item.image)}
                        alt={item.title}
                        width={84}
                        height={84}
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
                    </a>
                    <div className="hz-line__details">
                      <div className="hz-line__title">
                        <a
                          href={`/product/${item.productId}`}
                          onClick={(e) => {
                            e.preventDefault();
                            navigate(`/product/${item.productId}`);
                          }}
                        >
                          {item.title}
                        </a>
                      </div>
                      {meta && <div className="hz-line__meta">{meta}</div>}
                      <div className="hz-price" style={{ fontSize: 13 }}>
                        <span className="hz-price__now">{formatINR(item.price)}</span>
                        {item.mrp > item.price && (
                          <s className="hz-price__was" style={{ fontSize: 12 }}>
                            {formatINR(item.mrp)}
                          </s>
                        )}
                      </div>
                      {item.freeQty ? (
                        <span className="kz-offer-tag">
                          {item.freeQty} FREE · Saved {formatINR(item.discount || 0)}
                        </span>
                      ) : null}
                    </div>
                    <div className="hz-line__controls">
                      <div className="hz-qty">
                        <button
                          type="button"
                          aria-label="Decrease quantity"
                          onClick={() => updateCartQty(item.id, -1)}
                        >
                          −
                        </button>
                        <span aria-label="Quantity">{item.qty}</span>
                        <button
                          type="button"
                          aria-label="Increase quantity"
                          onClick={() => updateCartQty(item.id, 1)}
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        className="hz-remove"
                        aria-label={`Remove ${item.title}`}
                        onClick={() => removeFromCart(item.id)}
                      >
                        <svg className="hz-icon" viewBox="0 0 24 24">
                          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
                        </svg>
                      </button>
                    </div>
                    <strong className="hz-line__total">
                      {formatINR(item.lineTotal ?? item.price * item.qty)}
                    </strong>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {cart.items.length > 0 && (
          <div className="hz-drawer__foot">
            <div className="hz-sum-row">
              <span>Subtotal</span>
              <span>{formatINR(cart.subtotal)}</span>
            </div>
            {cart.discount > 0 && (
              <div className="hz-sum-row" style={{ color: 'var(--kz-pink-ink)', fontWeight: 700 }}>
                <span>{siteSettings.offerHeadline || 'Buy 3 Get 1 FREE'}</span>
                <span>−{formatINR(cart.discount)}</span>
              </div>
            )}
            <div className="hz-total">
              <span>Estimated total</span>
              <span>{formatINR(cart.grandTotal)}</span>
            </div>
            <p className="hz-note">{siteSettings.shippingNote || 'Taxes included. Shipping calculated at checkout.'}</p>
            <a
              href="/address"
              className="hz-btn hz-btn--block"
              onClick={(e) => {
                e.preventDefault();
                navigate('/address');
              }}
            >
              Check out
            </a>
          </div>
        )}
      </aside>
    </>
  );
};
