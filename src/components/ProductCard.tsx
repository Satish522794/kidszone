import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Heart, Zap } from 'lucide-react';
import { Product } from '../types';
import { formatCategoryLabel, formatINR, getDiscountPercent, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { useQuickBuy } from './QuickBuyModal';

export const ProductCard: React.FC<{ product: Product; priority?: boolean }> = ({
  product,
  priority = false,
}) => {
  const { navigate, isWishlisted, toggleWishlist } = useStore();
  const { openQuickBuy } = useQuickBuy();
  const [imgIndex, setImgIndex] = useState(0);
  const [fallbackMode, setFallbackMode] = useState<'thumb' | 'full' | 'webp'>('thumb');
  const [allFailed, setAllFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  const firstImg = product.images[0] || '';
  const wishlisted = isWishlisted(product.id);
  const offPct = getDiscountPercent(product.price, product.mrp);

  useEffect(() => {
    setImgIndex(0);
    setFallbackMode('thumb');
    setAllFailed(false);
    setLoaded(false);
  }, [product.id, firstImg]);

  const rawImg = product.images[imgIndex] || '';
  let displayImg = '';
  if (rawImg) {
    if (fallbackMode === 'thumb') {
      displayImg = toThumbUrl(rawImg);
    } else if (fallbackMode === 'full') {
      displayImg = rawImg;
    } else if (/\.(jpe?g|png)$/i.test(rawImg)) {
      displayImg = rawImg.replace(/\.(jpe?g|png)$/i, '.webp');
    } else {
      displayImg = rawImg;
    }
  }

  useLayoutEffect(() => {
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [displayImg]);

  const isSoldOut = product.inStock === false || product.stockQty === 0;
  const catLabel = formatCategoryLabel(product.categoryLabel || product.category);

  return (
    <article className="hz-card">
      <div className={`hz-card__media ${loaded || allFailed ? 'is-loaded' : ''}`}>
        <a
          href={`/product/${product.id}`}
          className="hz-card__media-link"
          aria-label={product.title}
          onClick={(e) => {
            e.preventDefault();
            navigate(`/product/${product.id}`);
          }}
        >
          {isSoldOut ? (
            <span className="hz-badge hz-badge--sold">Sold out</span>
          ) : offPct >= 20 ? (
            <span className="hz-badge">{offPct}% off</span>
          ) : null}

          {displayImg && !allFailed ? (
            <img
              ref={imgRef}
              src={displayImg}
              alt={product.title}
              width={400}
              height={400}
              loading={priority ? 'eager' : 'lazy'}
              decoding="async"
              fetchPriority={priority ? 'high' : 'auto'}
              referrerPolicy="no-referrer"
              className={`hz-card__img ${loaded ? 'is-loaded' : ''}`}
              onLoad={() => setLoaded(true)}
              onError={() => {
                if (fallbackMode === 'thumb' && toThumbUrl(rawImg) !== rawImg) {
                  setFallbackMode('full');
                  return;
                }
                if (fallbackMode !== 'webp' && /\.(jpe?g|png)$/i.test(rawImg)) {
                  setFallbackMode('webp');
                  return;
                }
                if (imgIndex + 1 < product.images.length) {
                  setFallbackMode('thumb');
                  setLoaded(false);
                  setImgIndex(imgIndex + 1);
                } else {
                  setAllFailed(true);
                }
              }}
            />
          ) : (
            <div className="hz-card__fallback">
              <span>{catLabel}</span>
            </div>
          )}
        </a>

        <button
          type="button"
          className={`hz-card__wish ${wishlisted ? 'is-active' : ''}`}
          aria-label={wishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleWishlist(product);
          }}
        >
          <Heart size={16} fill={wishlisted ? 'currentColor' : 'none'} />
        </button>
      </div>

      <div className="hz-card__info">
        <div className="hz-card__meta">
          <span>{catLabel}</span>
          {!isSoldOut && product.rating > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="hz-card__rating">★ {product.rating.toFixed(1)}</span>
            </>
          )}
        </div>

        <a
          href={`/product/${product.id}`}
          className="hz-card__title"
          onClick={(e) => {
            e.preventDefault();
            navigate(`/product/${product.id}`);
          }}
        >
          {product.title}
        </a>

        <div className="hz-card__bottom">
          <div className="hz-price">
            <span className="hz-price__now">{formatINR(product.price)}</span>
            {product.mrp > product.price && (
              <s className="hz-price__was">{formatINR(product.mrp)}</s>
            )}
          </div>

          <button
            type="button"
            className="hz-card__buy"
            disabled={isSoldOut}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openQuickBuy(product);
            }}
          >
            {isSoldOut ? (
              'Out of stock'
            ) : (
              <>
                <Zap size={13} aria-hidden="true" />
                Quick buy
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
};
