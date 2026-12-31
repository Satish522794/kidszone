import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { X, ArrowRight, ShoppingBag, ShieldCheck, Truck, RotateCcw } from 'lucide-react';
import { KIDS_SIZES, formatCategoryLabel, formatINR, getDiscountPercent, toThumbUrl } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { Product } from '../types';

interface QuickBuyContextValue {
  openQuickBuy: (product: Product) => void;
  closeQuickBuy: () => void;
}

const QuickBuyContext = createContext<QuickBuyContextValue>({
  openQuickBuy: () => {},
  closeQuickBuy: () => {},
});

export function useQuickBuy(): QuickBuyContextValue {
  return useContext(QuickBuyContext);
}

export const QuickBuyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { addToCart, navigate, getProductDetail, siteSettings } = useStore();
  const [product, setProduct] = useState<Product | null>(null);
  const [fullProduct, setFullProduct] = useState<Product | null>(null);
  const [selectedSize, setSelectedSize] = useState('');
  const [selectedColor, setSelectedColor] = useState('');
  const [qty, setQty] = useState(1);

  const openQuickBuy = useCallback(
    (p: Product) => {
      setProduct(p);
      setFullProduct(null);
      setSelectedSize(p.sizes?.[0] || KIDS_SIZES[2] || '1-2 Years');
      setSelectedColor(p.colors?.[0] || '');
      setQty(1);
      void getProductDetail(p.id).then((detail) => {
        if (detail && detail.id === p.id) {
          setFullProduct(detail);
          setSelectedSize(detail.variants?.[0]?.size || detail.sizes?.[0] || KIDS_SIZES[2] || '1-2 Years');
          setSelectedColor(detail.variants?.[0]?.color || detail.colors?.[0] || '');
        }
      });
    },
    [getProductDetail]
  );

  const closeQuickBuy = useCallback(() => {
    setProduct(null);
    setFullProduct(null);
  }, []);

  useEffect(() => {
    if (!product) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeQuickBuy();
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [product, closeQuickBuy]);

  const activeProd = fullProduct && product && fullProduct.id === product.id ? fullProduct : product;
  const sizesList = activeProd?.sizes?.length ? activeProd.sizes : KIDS_SIZES.slice(2, 10);
  const colorsList = activeProd?.colors || [];
  const price = activeProd?.price || 0;
  const mrp = activeProd?.mrp || price;
  const offPct = getDiscountPercent(price, mrp);
  const savings = Math.max(0, (mrp - price) * qty);
  const isSoldOut = activeProd ? activeProd.inStock === false || activeProd.stockQty === 0 : false;
  const rawImg = activeProd?.images?.[0] || '';

  const handleAdd = () => {
    if (!activeProd || isSoldOut) return;
    addToCart(activeProd, selectedSize || sizesList[0], qty, selectedColor || undefined, true);
    closeQuickBuy();
  };

  const handleBuyNow = () => {
    if (!activeProd || isSoldOut) return;
    addToCart(activeProd, selectedSize || sizesList[0], qty, selectedColor || undefined, false);
    closeQuickBuy();
    navigate('/address');
  };

  return (
    <QuickBuyContext.Provider value={{ openQuickBuy, closeQuickBuy }}>
      {children}
      {activeProd && (
        <div
          className="kz-qb-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Quick buy ${activeProd.title}`}
          onClick={closeQuickBuy}
        >
          <div className="kz-qb-sheet" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="kz-qb-close"
              aria-label="Close quick buy"
              onClick={closeQuickBuy}
            >
              <X size={20} />
            </button>

            <div className="kz-qb-top">
              <div className="kz-qb-thumb">
                {rawImg ? (
                  <img
                    src={toThumbUrl(rawImg)}
                    alt={activeProd.title}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fullTried && toThumbUrl(rawImg) !== rawImg) {
                        img.dataset.fullTried = '1';
                        img.src = rawImg;
                      }
                    }}
                  />
                ) : null}
              </div>
              <div className="kz-qb-meta">
                <div className="kz-qb-cat">{formatCategoryLabel(activeProd.categoryLabel || activeProd.category)}</div>
                <h3 className="kz-qb-title">{activeProd.title}</h3>
                <div className="kz-qb-price">
                  <span className="kz-qb-now">{formatINR(price)}</span>
                  {mrp > price && <s className="kz-qb-was">{formatINR(mrp)}</s>}
                  {offPct > 0 && <span className="kz-qb-save">{offPct}% off</span>}
                </div>
                {savings > 0 && (
                  <div className="kz-qb-savings-note">
                    You save {formatINR(savings)} · {siteSettings.offerHeadline || 'Buy 3 Get 1 FREE'}
                  </div>
                )}
              </div>
            </div>

            {colorsList.length > 0 && (
              <div className="kz-qb-section">
                <div className="kz-qb-label">
                  Color: <strong>{selectedColor}</strong>
                </div>
                <div className="kz-qb-sizes">
                  {colorsList.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`kz-qb-opt ${selectedColor === c ? 'is-active' : ''}`}
                      onClick={() => setSelectedColor(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="kz-qb-section">
              <div className="kz-qb-label-row">
                <div className="kz-qb-label">
                  Select size: <strong>{selectedSize}</strong>
                </div>
                <button
                  type="button"
                  className="kz-qb-link"
                  onClick={() => {
                    closeQuickBuy();
                    navigate(`/product/${activeProd.id}`);
                  }}
                >
                  Full details →
                </button>
              </div>
              <div className="kz-qb-sizes">
                {sizesList.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`kz-qb-opt ${selectedSize === sz ? 'is-active' : ''}`}
                    onClick={() => setSelectedSize(sz)}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <div className="kz-qb-qty-row">
              <span className="kz-qb-label" style={{ margin: 0 }}>Quantity</span>
              <div className="hz-qty kz-qty-clean">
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
                  onClick={() => setQty((q) => Math.min(10, q + 1))}
                >
                  +
                </button>
              </div>
            </div>

            <div className="kz-qb-actions">
              <button
                type="button"
                className="hz-btn hz-btn--primary-buy"
                disabled={isSoldOut}
                onClick={handleBuyNow}
              >
                {isSoldOut ? 'Out of stock' : `Buy now · ${formatINR(price * qty)}`}
                {!isSoldOut && <ArrowRight size={17} />}
              </button>
              <button
                type="button"
                className="hz-btn hz-btn--secondary"
                disabled={isSoldOut}
                onClick={handleAdd}
              >
                <ShoppingBag size={16} />
                Add to bag
              </button>
            </div>

            <div className="kz-qb-trust">
              <span><Truck size={14} /> Free Shipping</span>
              <span><RotateCcw size={14} /> Easy Exchange</span>
              <span><ShieldCheck size={14} /> Secure UPI &amp; Cards</span>
            </div>
          </div>
        </div>
      )}
    </QuickBuyContext.Provider>
  );
};
