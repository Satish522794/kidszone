import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Product } from '../types';
import { formatINR, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';

export const ProductCard: React.FC<{ product: Product; priority?: boolean }> = ({
  product,
  priority = false,
}) => {
  const { navigate } = useStore();
  const [imgIndex, setImgIndex] = useState(0);
  const [fallbackMode, setFallbackMode] = useState<'thumb' | 'full' | 'webp'>('thumb');
  const [allFailed, setAllFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  const firstImg = product.images[0] || '';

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

  return (
    <a
      href={`/product/${product.id}`}
      className="hz-card"
      onClick={(e) => {
        e.preventDefault();
        navigate(`/product/${product.id}`);
      }}
    >
      <div className={`hz-card__media ${loaded || allFailed ? 'is-loaded' : ''}`}>
        <span className="hz-badge">{isSoldOut ? 'Sold out' : 'Sale'}</span>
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
          <div
            className="hz-card__img is-loaded"
            style={{
              display: 'grid',
              placeItems: 'center',
              background: '#f7f4eb',
              color: '#76705a',
              fontSize: 12,
              fontWeight: 700,
              padding: 12,
              textAlign: 'center',
            }}
          >
            {product.categoryLabel || 'KidsZoon'}
          </div>
        )}
      </div>
      <div className="hz-card__info">
        <h3 className="hz-card__title">{product.title}</h3>
        <div className="hz-price">
          <span className="hz-price__now">{formatINR(product.price)}</span>
          {product.mrp > product.price && (
            <s className="hz-price__was">{formatINR(product.mrp)}</s>
          )}
        </div>
      </div>
    </a>
  );
};
