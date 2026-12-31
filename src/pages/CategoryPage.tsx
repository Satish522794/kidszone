import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatCategoryLabel, getDiscountPercent } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { ProductCard } from '../components/ProductCard';

type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'discount';

export const CategoryPage: React.FC<{ slug?: string; searchQuery?: string }> = ({
  slug,
  searchQuery,
}) => {
  const { navigate, products, categories } = useStore();
  const [visibleCount, setVisibleCount] = useState(24);
  const [sortBy, setSortBy] = useState<SortOption>('featured');
  const loaderRef = useRef<HTMLDivElement>(null);

  const visibleCategories = useMemo(
    () =>
      categories
        .filter((c) => !c.hidden)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [categories]
  );

  const collection = visibleCategories.find((c) => c.slug === slug);

  useEffect(() => {
    setVisibleCount(24);
  }, [slug, searchQuery, sortBy]);

  const filtered = useMemo(() => {
    let list = products.filter((p) => !p.hidden);
    if (slug) {
      list = list.filter((p) => p.category === slug);
    }
    if (searchQuery && searchQuery.trim()) {
      const terms = searchQuery.trim().toLowerCase().split(/\s+/);
      list = list.filter((p) => {
        const hay = (p.title + ' ' + p.categoryLabel + ' ' + p.category).toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    }

    const sorted = [...list];
    if (sortBy === 'price-asc') {
      sorted.sort((a, b) => a.price - b.price);
    } else if (sortBy === 'price-desc') {
      sorted.sort((a, b) => b.price - a.price);
    } else if (sortBy === 'discount') {
      sorted.sort(
        (a, b) => getDiscountPercent(b.price, b.mrp) - getDiscountPercent(a.price, a.mrp)
      );
    } else if (slug) {
      sorted.sort((a, b) => a.catOrder - b.catOrder);
    }
    return sorted;
  }, [products, slug, searchQuery, sortBy]);

  const title = searchQuery
    ? `Results for "${searchQuery}"`
    : collection
      ? formatCategoryLabel(collection.label)
      : 'All Kids Outfits';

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
      <div className="kz-col-header">
        <div className="page-width">
          <div className="kz-col-header__top">
            <div>
              <h1 className="kz-collection-title">{title}</h1>
              <p className="kz-col-count">
                {filtered.length} {filtered.length === 1 ? 'style' : 'styles'} · Buy 3 Get 1 FREE · Free Shipping
              </p>
            </div>
            <label className="kz-sort-wrap">
              <span>Sort</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort products"
              >
                <option value="featured">Featured</option>
                <option value="price-asc">Price: Low to High</option>
                <option value="price-desc">Price: High to Low</option>
                <option value="discount">Biggest Discount</option>
              </select>
            </label>
          </div>

          <div className="kz-cat-strip kz-cat-strip--flush" aria-label="Filter by category">
            <button
              type="button"
              className={`kz-cat-btn ${!slug ? 'is-active' : ''}`}
              onClick={() => navigate('/category')}
            >
              All styles
            </button>
            {visibleCategories.map((col) => (
              <button
                key={col.slug}
                type="button"
                className={`kz-cat-btn ${slug === col.slug ? 'is-active' : ''}`}
                onClick={() => navigate(`/category/${col.slug}`)}
              >
                {formatCategoryLabel(col.label)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <section className="kz-collection-products">
        <div className="page-width">
          {filtered.length === 0 ? (
            <div className="hz-empty">
              <h3 className="h4">No products found</h3>
              <p>Try another keyword or browse our full collection.</p>
              <a
                className="hz-btn"
                href="/category"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/category');
                }}
              >
                View all styles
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
        </div>
      </section>
    </main>
  );
};
