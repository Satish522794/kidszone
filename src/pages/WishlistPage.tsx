import React from 'react';
import { useStore } from '../context/StoreContext';
import { ProductCard } from '../components/ProductCard';

export const WishlistPage: React.FC = () => {
  const { wishlist, toggleWishlist, navigate, products } = useStore();
  const liveWishlist = wishlist.map((w) => products.find((p) => p.id === w.id) || w);

  return (
    <main id="main" style={{ padding: '44px 0 64px', background: 'var(--kz-yellow)', minHeight: '60vh' }}>
      <div className="page-width">
        <div style={{ marginBottom: 24 }}>
          <h1 className="h2">Wishlist</h1>
        </div>

        {liveWishlist.length === 0 ? (
          <div className="hz-empty">
            <h3 className="h4">Your wishlist is empty</h3>
            <p>Save products you love to find them later.</p>
            <a
              className="hz-btn"
              href="/category"
              onClick={(e) => {
                e.preventDefault();
                navigate('/category');
              }}
            >
              Continue shopping
            </a>
          </div>
        ) : (
          <div className="hz-grid" style={{ gap: 16 }}>
            {liveWishlist.map((prod, idx) => (
              <div key={prod.id}>
                <ProductCard product={prod} priority={idx < 4} />
                <button
                  type="button"
                  className="hz-remove"
                  style={{ width: 'auto', height: 'auto', padding: '4px 10px', textDecoration: 'underline' }}
                  onClick={() => toggleWishlist(prod)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
};
