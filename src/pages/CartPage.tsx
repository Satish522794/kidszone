import React from 'react';
import { formatINR, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { CartOfferBanner } from '../components/CartOfferBanner';
import { ProductCard } from '../components/ProductCard';

export const CartPage: React.FC = () => {
  const { cart, navigate, updateCartQty, removeFromCart, products } = useStore();
  const recommendations = products.slice(0, 4);

  return (
    <main id="main">
      <div className="page-width">
        <div className="hz-cart">
          <div className="hz-cart__items">
            <h1>
              Cart{' '}
              {cart.totalQty > 0 && (
                <span className="cart-count-label muted" style={{ fontSize: 16 }}>
                  ({cart.totalQty})
                </span>
              )}
            </h1>

            <CartOfferBanner showNote />

            {cart.items.length > 0 && (
              <div className="hz-cart-headings">
                <span>Product</span>
                <span>Quantity</span>
                <span>Total</span>
              </div>
            )}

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
                          width={100}
                          height={100}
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
                          <span>{item.qty}</span>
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
            <aside className="hz-cart__sum" style={{ borderRadius: 16, border: '1px solid var(--kz-line)' }}>
              <div className="hz-sum-row">
                <span>Subtotal</span>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatINR(cart.subtotal)}</span>
              </div>
              {cart.discount > 0 && (
                <div className="hz-sum-row" style={{ color: 'var(--kz-accent)', fontWeight: 700 }}>
                  <span>Buy 3 Get 1 FREE</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>−{formatINR(cart.discount)}</span>
                </div>
              )}
              <div className="hz-sum-row total">
                <span>Estimated total</span>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatINR(cart.grandTotal)}</span>
              </div>
              <p className="hz-note">
                Free shipping &amp; taxes included. Offer applied automatically at checkout.
              </p>
              <a
                href="/address"
                className="hz-btn hz-btn--primary-buy hz-btn--block"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/address');
                }}
              >
                Checkout · {formatINR(cart.grandTotal)} →
              </a>
              <a
                href="/category"
                className="hz-cart-continue"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/category');
                }}
              >
                Continue shopping →
              </a>
            </aside>
          )}
        </div>
      </div>

      <section className="hz-recommendations hz-recommendations--cart">
        <div className="page-width">
          <div className="hz-recommendations__head">
            <h2>You may also like</h2>
            <a
              href="/category"
              onClick={(e) => {
                e.preventDefault();
                navigate('/category');
              }}
            >
              View all
            </a>
          </div>
          <div className="hz-grid">
            {recommendations.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </div>
      </section>
    </main>
  );
};
