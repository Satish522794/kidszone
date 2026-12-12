import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  KIDS_SIZES,
  SAMPLE_REVIEWS,
  formatINR,
  getDiscountPercent,
  toThumbUrl,
} from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { CountdownTimer } from '../components/CountdownTimer';
import { ProductCard } from '../components/ProductCard';
import { DescriptionBlock, Product } from '../types';
import { trackPixelEvent } from '../lib/facebookPixel';

function parseHtmlToBlocks(rawHtml: string): DescriptionBlock[] {
  if (!rawHtml) return [];
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const blocks: DescriptionBlock[] = [];
  const children = Array.from(doc.body.childNodes);

  for (const node of children) {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent?.trim();
      if (txt) blocks.push({ type: 'p', text: txt });
      continue;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        const items = Array.from(el.querySelectorAll('li'))
          .map((li) => li.textContent?.trim() || '')
          .filter(Boolean);
        if (items.length) blocks.push({ type: 'ul', items });
      } else {
        const txt = el.textContent?.trim();
        if (txt) blocks.push({ type: 'p', text: txt });
      }
    }
  }
  return blocks;
}

export const ProductPage: React.FC<{ productId: string }> = ({ productId }) => {
  const { navigate, addToCart, products, getProductDetail, gatewayConfig, siteSettings } = useStore();

  const summaryProduct = useMemo(
    () => products.find((p) => p.id === productId) || products[0],
    [products, productId]
  );

  const [detailProduct, setDetailProduct] = useState<Product | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDetailProduct(null);
    getProductDetail(summaryProduct.id).then((full) => {
      if (!cancelled && full) {
        setDetailProduct(full);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [summaryProduct.id, getProductDetail]);

  const product = detailProduct && detailProduct.id === summaryProduct.id ? detailProduct : summaryProduct;

  const sizesList = product.sizes && product.sizes.length ? product.sizes : KIDS_SIZES;
  const colorsList = product.colors || [];

  const [selectedSize, setSelectedSize] = useState<string>(sizesList[0] || '');
  const [selectedColor, setSelectedColor] = useState<string>(colorsList[0] || '');
  const [qty, setQty] = useState(1);
  const [galleryIdx, setGalleryIdx] = useState(0);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [stickyVisible, setStickyVisible] = useState(false);

  const galleryRef = useRef<HTMLDivElement>(null);
  const buyBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const firstVariant = product.variants && product.variants[0];
    setSelectedSize(firstVariant?.size || (product.sizes?.[0] ?? KIDS_SIZES[0]));
    setSelectedColor(firstVariant?.color || (product.colors?.[0] ?? ''));
    setQty(1);
    setGalleryIdx(0);
    setZoomImg(null);
    setStickyVisible(false);
    document.title = `${product.title} — KidsZoon`;
    if (galleryRef.current) galleryRef.current.scrollLeft = 0;
    trackPixelEvent(
      gatewayConfig.facebookPixelEnabled,
      gatewayConfig.facebookPixelId,
      'ViewContent',
      {
        content_ids: [product.id],
        content_name: product.title,
        content_type: 'product',
        value: product.price,
        currency: 'INR',
      }
    );
  }, [summaryProduct.id, product.id, product.title, product.price, gatewayConfig.facebookPixelEnabled, gatewayConfig.facebookPixelId]);

  useEffect(() => {
    if (!detailProduct) return;
    const firstVariant = detailProduct.variants && detailProduct.variants[0];
    setSelectedSize(firstVariant?.size || (detailProduct.sizes?.[0] ?? KIDS_SIZES[0]));
    setSelectedColor(firstVariant?.color || (detailProduct.colors?.[0] ?? ''));
  }, [detailProduct]);

  useEffect(() => {
    if (!zoomImg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomImg(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomImg]);

  useEffect(() => {
    if (!buyBoxRef.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const e = entries[0];
        if (e) {
          setStickyVisible(!e.isIntersecting && e.boundingClientRect.bottom < 0);
        }
      },
      { threshold: 0 }
    );
    obs.observe(buyBoxRef.current);
    return () => obs.disconnect();
  }, [product]);

  const activeVariant = useMemo(() => {
    if (!product.variants || !product.variants.length) return null;
    return (
      product.variants.find(
        (v) =>
          (!selectedSize || !v.size || v.size === selectedSize) &&
          (!selectedColor || !v.color || v.color === selectedColor)
      ) ||
      product.variants.find((v) => !selectedColor || v.color === selectedColor) ||
      product.variants[0]
    );
  }, [product.variants, selectedSize, selectedColor]);

  const activePrice =
    activeVariant && activeVariant.price > 0 ? activeVariant.price : product.price;
  const activeMrp =
    activeVariant && activeVariant.mrp > 0 ? activeVariant.mrp : product.mrp;
  const activeImages =
    activeVariant && activeVariant.imgs && activeVariant.imgs.length > 0
      ? activeVariant.imgs
      : product.images;

  const descriptionBlocks = useMemo(() => {
    if (product.descriptionBlocks && product.descriptionBlocks.length > 0) {
      return product.descriptionBlocks;
    }
    if (product.descriptionHtml) {
      return parseHtmlToBlocks(product.descriptionHtml);
    }
    return [];
  }, [product.descriptionBlocks, product.descriptionHtml]);

  const related = useMemo(() => {
    const visibleProducts = products.filter((p) => !p.hidden && p.id !== product.id);
    const sameCat = visibleProducts.filter((p) => p.category === product.category);
    const others = visibleProducts.filter((p) => p.category !== product.category);
    return [...sameCat, ...others].slice(0, 4);
  }, [products, product]);

  const offPct = getDiscountPercent(activePrice, activeMrp);
  const reviewsToShow =
    product.reviews && product.reviews.length > 0
      ? product.reviews
      : SAMPLE_REVIEWS.map((r) => ({
          initial: r.initial,
          name: r.name,
          meta: `${r.city} · ${r.time}`,
          stars: r.stars,
          title: r.title,
          body: r.body,
        }));
  const bars = product.bars && product.bars.length === 5 ? product.bars : [83, 10, 5, 1, 1];

  const availableStock =
    typeof product.stockQty === 'number' ? Math.max(0, product.stockQty) : null;
  const isSoldOut = product.inStock === false || availableStock === 0;
  const maxSelectableQty = availableStock !== null ? Math.max(1, Math.min(10, availableStock)) : 10;

  const handleAdd = () => {
    if (isSoldOut) return;
    addToCart(
      { ...product, price: activePrice, mrp: activeMrp, images: activeImages },
      selectedSize,
      qty,
      selectedColor || undefined,
      true
    );
  };

  const handleBuyNow = () => {
    if (isSoldOut) return;
    addToCart(
      { ...product, price: activePrice, mrp: activeMrp, images: activeImages },
      selectedSize,
      qty,
      selectedColor || undefined,
      false
    );
    navigate('/address');
  };

  return (
    <main id="main" className={`hz-has-sticky ${stickyVisible ? 'has-sticky-visible' : ''}`}>
      <section className="hz-pdp-band">
        <div className="page-width">
          <div className="hz-pdp">
            {/* Gallery */}
            <div>
              <div
                className="hz-gallery"
                ref={galleryRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (el.clientWidth > 0) {
                    setGalleryIdx(Math.round(el.scrollLeft / el.clientWidth));
                  }
                }}
              >
                {activeImages.map((src, i) => {
                  const thumb = toThumbUrl(src);
                  return (
                    <figure
                      key={src + i}
                      style={
                        i === 0 && thumb !== src
                          ? {
                              backgroundImage: `url("${thumb}")`,
                              backgroundSize: 'contain',
                              backgroundPosition: 'center',
                              backgroundRepeat: 'no-repeat',
                            }
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        className="hz-zoom-open"
                        aria-label="Zoom product image"
                        onClick={() => setZoomImg(src)}
                      >
                        <img
                          src={src}
                          alt={product.title}
                          width={760}
                          height={760}
                          loading={i === 0 ? 'eager' : 'lazy'}
                          decoding="async"
                          fetchPriority={i === 0 ? 'high' : 'low'}
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.webpTried && /\.(jpe?g|png)$/i.test(src)) {
                              img.dataset.webpTried = '1';
                              img.src = src.replace(/\.(jpe?g|png)$/i, '.webp');
                            }
                          }}
                        />
                      </button>
                    </figure>
                  );
                })}
              </div>
              {activeImages.length > 1 && (
                <div className="hz-gallery-dots">
                  {activeImages.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      className={galleryIdx === i ? 'on' : ''}
                      aria-label={`Product image ${i + 1}`}
                      onClick={() => {
                        setGalleryIdx(i);
                        if (galleryRef.current) {
                          galleryRef.current.scrollTo({
                            left: i * galleryRef.current.clientWidth,
                            behavior: 'smooth',
                          });
                        }
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Contiguous Purchase Info */}
            <div className="hz-info">
              <h1>{product.title}</h1>

              <a href="#kzReviews" className="kz-rating">
                <span className="kz-stars" role="img" aria-label={`${product.rating} out of 5 stars`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <svg
                      key={n}
                      viewBox="0 0 20 20"
                      className={n <= Math.round(product.rating) ? 'on' : ''}
                      aria-hidden="true"
                    >
                      <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L10 14.9l-5.2 2.8 1-5.9L1.5 7.7l5.9-.8z" />
                    </svg>
                  ))}
                </span>
                <b>{product.rating.toFixed(1)}</b>
                <span>{product.reviewCount} reviews</span>
              </a>

              <div className="hz-price">
                <span className="hz-price__now">{formatINR(activePrice)}</span>
                {activeMrp > activePrice && (
                  <s className="hz-price__was">{formatINR(activeMrp)}</s>
                )}
                {offPct > 0 && <span className="hz-off">{offPct}% off</span>}
              </div>

              <div className="kz-deal">
                <div className="kz-product-offer">
                  <span className="kz-deal-icon" aria-hidden="true">
                    🎁
                  </span>
                  <div>
                    <strong>{siteSettings.offerHeadline || 'Buy 3 Get 1 FREE'}</strong>
                    <p>Add any 4 — the lowest-priced one is free</p>
                  </div>
                  <span className="kz-deal-chip">Auto applied</span>
                </div>
                <CountdownTimer variant="pdp" />
              </div>

              {colorsList.length > 0 && (
                <div className="hz-opt">
                  <div className="hz-opt__label">
                    Color: <b>{selectedColor}</b>
                  </div>
                  <div className="hz-pills">
                    {colorsList.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`hz-pill ${selectedColor === c ? 'is-active' : ''}`}
                        onClick={() => {
                          setSelectedColor(c);
                          setGalleryIdx(0);
                          if (galleryRef.current) galleryRef.current.scrollLeft = 0;
                        }}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {sizesList.length > 0 && (
                <div className="hz-opt">
                  <div className="hz-opt__label">
                    Size: <b>{selectedSize}</b>
                  </div>
                  <div className="hz-pills">
                    {sizesList.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        className={`hz-pill ${selectedSize === sz ? 'is-active' : ''}`}
                        onClick={() => setSelectedSize(sz)}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="hz-opt">
                <div className="hz-opt__label">
                  Quantity
                  {isSoldOut ? (
                    <span style={{ color: '#b3261e', fontWeight: 700, marginLeft: 10 }}>
                      Out of stock
                    </span>
                  ) : availableStock !== null && availableStock <= 10 ? (
                    <span className="muted" style={{ marginLeft: 10 }}>
                      Only {availableStock} left in stock
                    </span>
                  ) : null}
                </div>
                <div className="hz-qty">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    disabled={isSoldOut}
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                  >
                    −
                  </button>
                  <span>{qty}</span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={isSoldOut}
                    onClick={() => setQty((q) => Math.min(maxSelectableQty, q + 1))}
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="hz-buy" ref={buyBoxRef}>
                <div className="hz-buy__row">
                  <button
                    type="button"
                    className="hz-btn hz-btn--secondary"
                    disabled={isSoldOut}
                    onClick={handleAdd}
                  >
                    {isSoldOut ? 'Out of stock' : 'Add to cart'}
                  </button>
                </div>
                <button
                  type="button"
                  className="hz-btn"
                  disabled={isSoldOut}
                  onClick={handleBuyNow}
                >
                  {isSoldOut ? 'Currently unavailable' : 'Buy it now'}
                </button>
              </div>

              <div className="hz-acc">
                <details open>
                  <summary>Product details</summary>
                  <div className="hz-acc__body hz-description">
                    {descriptionBlocks.length > 0 ? (
                      descriptionBlocks.map((b, idx) =>
                        b.type === 'ul' ? (
                          <ul key={idx}>
                            {b.items?.map((li, j) => (
                              <li key={j}>{li}</li>
                            ))}
                          </ul>
                        ) : (
                          <p key={idx} style={{ marginBottom: 10 }}>
                            {b.text}
                          </p>
                        )
                      )
                    ) : (
                      <p>
                        Soft, breathable kids outfit crafted for all-day comfort, playdates, and
                        everyday wear.
                      </p>
                    )}
                  </div>
                </details>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Customer Reviews */}
      <section className="kz-reviews" id="kzReviews" aria-labelledby="kzReviewsTitle">
        <div className="page-width">
          <div className="kz-reviews-head">
            <h2 id="kzReviewsTitle">Customer reviews</h2>
          </div>
          <div className="kz-reviews-grid">
            <div className="kz-reviews-sum">
              <div className="kz-reviews-score">
                <b>{product.rating.toFixed(1)}</b>
                <div>
                  <span className="kz-stars">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <svg key={n} viewBox="0 0 20 20" className="on" aria-hidden="true">
                        <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L10 14.9l-5.2 2.8 1-5.9L1.5 7.7l5.9-.8z" />
                      </svg>
                    ))}
                  </span>
                  <span>Based on {product.reviewCount} reviews</span>
                </div>
              </div>
              {['5★', '4★', '3★', '2★', '1★'].map((label, idx) => (
                <div key={label} className="kz-reviews-bar">
                  <span>{label}</span>
                  <i>
                    <em style={{ width: `${bars[idx]}%` }} />
                  </i>
                  <span>{bars[idx]}%</span>
                </div>
              ))}
            </div>

            <div className="kz-reviews-list">
              {reviewsToShow.map((rev, idx) => (
                <article key={idx} className="kz-review">
                  <div className="kz-review-top">
                    <span className="kz-review-avatar" aria-hidden="true">
                      {rev.initial}
                    </span>
                    <div>
                      <b>{rev.name}</b>
                      <span>{rev.meta}</span>
                    </div>
                    <span className="kz-review-verified">✓ Verified buyer</span>
                  </div>
                  <span className="kz-stars" role="img" aria-label={`${rev.stars} out of 5 stars`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <svg
                        key={n}
                        viewBox="0 0 20 20"
                        className={n <= rev.stars ? 'on' : ''}
                        aria-hidden="true"
                      >
                        <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L10 14.9l-5.2 2.8 1-5.9L1.5 7.7l5.9-.8z" />
                      </svg>
                    ))}
                  </span>
                  <h3>{rev.title}</h3>
                  <p>{rev.body}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* You may also like */}
      <section className="hz-recommendations">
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
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </div>
      </section>

      {/* Mobile Sticky Buy Bar */}
      <div className={`hz-sticky-buy ${stickyVisible ? 'is-visible' : ''}`}>
        <button
          type="button"
          className="hz-btn hz-btn--secondary"
          disabled={isSoldOut}
          onClick={handleAdd}
        >
          {isSoldOut ? 'Out of stock' : 'Add to cart'}
        </button>
        <button type="button" className="hz-btn" disabled={isSoldOut} onClick={handleBuyNow}>
          {isSoldOut ? 'Unavailable' : 'Buy it now'}
        </button>
      </div>

      {/* Image Zoom Lightbox */}
      {zoomImg && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100,
            background: 'rgba(0,0,0,0.85)',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
          }}
          onClick={() => setZoomImg(null)}
        >
          <button
            type="button"
            aria-label="Close zoom"
            onClick={() => setZoomImg(null)}
            style={{
              position: 'absolute',
              top: 16,
              right: 20,
              color: '#fff',
              fontSize: 32,
              lineHeight: 1,
            }}
          >
            ×
          </button>
          <img
            src={zoomImg}
            alt={product.title}
            decoding="async"
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.dataset.webpTried && /\.(jpe?g|png)$/i.test(zoomImg)) {
                img.dataset.webpTried = '1';
                img.src = zoomImg.replace(/\.(jpe?g|png)$/i, '.webp');
              }
            }}
            style={{
              maxWidth: '90vw',
              maxHeight: '88vh',
              objectFit: 'contain',
              background: '#fff',
              borderRadius: 8,
            }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </main>
  );
};
