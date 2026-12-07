import React, { useEffect, useMemo, useRef, useState } from 'react';
import { COLLECTIONS } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { ProductCard } from '../components/ProductCard';

export const CategoryPage: React.FC<{ slug?: string; searchQuery?: string }> = ({
  slug,
  searchQuery,
}) => {
  const { navigate, products } = useStore();
  const [visibleCount, setVisibleCount] = useState(24);
  const loaderRef = useRef<HTMLDivElement>(null);

  const collection = COLLECTIONS.find((c) => c.slug === slug);

  useEffect(() => {
    setVisibleCount(24);
  }, [slug, searchQuery]);

  const filtered = useMemo(() => {
    let list = products.filter((p) => !p.hidden);
    if (slug) {
      list = list.filter((p) => p.category === slug).sort((a, b) => a.catOrder - b.catOrder);
    }
    if (searchQuery && searchQuery.trim()) {
      const terms = searchQuery.trim().toLowerCase().split(/\s+/);
      list = list.filter((p) => {
        const hay = (p.title + ' ' + p.categoryLabel).toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    }
    return list;
  }, [products, slug, searchQuery]);

  const title = searchQuery
    ? `Search: "${searchQuery}"`
    : collection
      ? collection.label
      : 'Shop all';

  const visible = filtered.slice(0, visibleCount);
  const hasMore = visible.length < filtered.length;

  useEffect(() => {
    if (!hasMore || !loaderRef.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((c) => Math.min(filtered.length, c + 24));
        }
      },
      { rootMargin: '600px' }
    );
    obs.observe(loaderRef.current);
    return () => obs.disconnect();
  }, [hasMore, filtered.length]);

  return (
    <main id="main">
      <h1 className="kz-collection-title">{title}</h1>
      <section className="kz-collection-products">
        {filtered.length === 0 ? (
          <div className="hz-empty">
            <h3 className="h4">No products found</h3>
            <p>Try a different search.</p>
            <a
              className="hz-btn"
              href="/category"
              onClick={(e) => {
                e.preventDefault();
                navigate('/category');
              }}
            >
              View all
            </a>
          </div>
        ) : (
          <>
            <div className="hz-grid kz-collection-grid">
              {visible.map((prod, idx) => (
                <ProductCard key={prod.id} product={prod} priority={idx < 4} />
              ))}
            </div>
            {hasMore && (
              <div className="hz-loader" ref={loaderRef} style={{ flexDirection: 'column', gap: 14 }}>
                <div className="hz-spin" />
                <button
                  type="button"
                  className="hz-btn hz-btn--secondary"
                  onClick={() => setVisibleCount((c) => Math.min(filtered.length, c + 24))}
                >
                  Load more ({filtered.length - visible.length} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
};
