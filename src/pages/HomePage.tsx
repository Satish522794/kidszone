import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Gift,
  RotateCcw,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { HERO_BANNERS, SAMPLE_REVIEWS, formatCategoryLabel } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { CountdownTimer } from '../components/CountdownTimer';
import { ProductCard } from '../components/ProductCard';
import { CollectionInfo, Product } from '../types';

const INITIAL_BATCH = 8;

const HomeCollectionSection: React.FC<{
  col: CollectionInfo;
  colIdx: number;
  items: Product[];
  navigate: (to: string) => void;
}> = ({ col, colIdx, items, navigate }) => {
  const sectionRef = useRef<HTMLElement>(null);
  const [sectionActive, setSectionActive] = useState(colIdx === 0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (sectionActive && expanded) return;
    const el = sectionRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setSectionActive(true);
          obs.disconnect();
        }
      },
      { rootMargin: colIdx === 0 ? '400px' : '700px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [colIdx, sectionActive, expanded]);

  const visibleItems = !sectionActive
    ? items.slice(0, 4)
    : expanded
      ? items
      : items.slice(0, INITIAL_BATCH);

  const label = formatCategoryLabel(col.label);
  const remaining = items.length - visibleItems.length;

  return (
    <section
      ref={sectionRef}
      className={`kz-section kz-section--${col.colorTheme}`}
      aria-label={label}
    >
      <div className="page-width">
        <div className="kz-section-head">
          <div>
            <h2>{label}</h2>
            <p className="kz-section-sub">
              {items.length} curated styles · Soft breathable cotton
            </p>
          </div>
          <a
            href={`/category/${col.slug}`}
            className="kz-section-link"
            onClick={(e) => {
              e.preventDefault();
              navigate(`/category/${col.slug}`);
            }}
          >
            View all <ArrowRight size={15} />
          </a>
        </div>

        <div className="hz-grid">
          {visibleItems.map((prod, idx) => (
            <ProductCard
              key={prod.id}
              product={prod}
              priority={colIdx === 0 && idx < 4}
            />
          ))}
        </div>

        <div className="kz-section-foot">
          {remaining > 0 && !expanded ? (
            <button
              type="button"
              className="hz-btn hz-btn--secondary"
              onClick={() => setExpanded(true)}
            >
              Show {Math.min(remaining, items.length)} more styles
            </button>
          ) : null}
          <a
            className="hz-btn"
            href={`/category/${col.slug}`}
            aria-label={`Shop all ${label}`}
            onClick={(e) => {
              e.preventDefault();
              navigate(`/category/${col.slug}`);
            }}
          >
            Shop all {label}
            <ArrowRight size={15} />
          </a>
        </div>
      </div>
    </section>
  );
};

export const HomePage: React.FC = () => {
  const { navigate, products, categories, siteSettings } = useStore();
  const trackRef = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => {
      const next = (slide + 1) % HERO_BANNERS.length;
      setSlide(next);
      if (trackRef.current) {
        trackRef.current.scrollTo({
          left: next * trackRef.current.clientWidth,
          behavior: 'smooth',
        });
      }
    }, 4500);
    return () => clearTimeout(id);
  }, [slide]);

  const goToSlide = (idx: number) => {
    const safeIdx = (idx + HERO_BANNERS.length) % HERO_BANNERS.length;
    setSlide(safeIdx);
    if (trackRef.current) {
      trackRef.current.scrollTo({
        left: safeIdx * trackRef.current.clientWidth,
        behavior: 'smooth',
      });
    }
  };

  const visibleCategories = useMemo(
    () =>
      categories
        .filter((col) => !col.hidden && col.showOnHome !== false)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [categories]
  );

  const collectionGroups = useMemo(() => {
    return visibleCategories
      .map((col) => ({
        col,
        items: products
          .filter((p) => !p.hidden && p.category === col.slug && p.onHome)
          .sort((a, b) => a.homeOrder - b.homeOrder),
      }))
      .filter((g) => g.items.length > 0);
  }, [visibleCategories, products]);

  return (
    <main id="main">
      {/* Hero Campaign Carousel */}
      <section className="kz-hero-wrap" aria-label="Featured promotions">
        <div className="page-width">
          <div className="kz-banner">
            <div
              className="kz-banner-track"
              ref={trackRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.clientWidth > 0) {
                  const idx = Math.round(el.scrollLeft / el.clientWidth);
                  if (idx !== slide) setSlide(idx);
                }
              }}
            >
              {HERO_BANNERS.map((b, idx) => (
                <a
                  key={b.src}
                  className="kz-banner-slide"
                  href={b.href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(b.href);
                  }}
                >
                  <img
                    src={b.src}
                    alt={b.alt}
                    width={1920}
                    height={640}
                    loading={idx === 0 ? 'eager' : 'lazy'}
                    decoding={idx === 0 ? 'sync' : 'async'}
                    fetchPriority={idx === 0 ? 'high' : 'low'}
                    referrerPolicy="no-referrer"
                  />
                </a>
              ))}
            </div>

            <button
              type="button"
              className="kz-banner-arrow kz-banner-arrow--prev"
              aria-label="Previous slide"
              onClick={() => goToSlide(slide - 1)}
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              className="kz-banner-arrow kz-banner-arrow--next"
              aria-label="Next slide"
              onClick={() => goToSlide(slide + 1)}
            >
              <ChevronRight size={20} />
            </button>

            <div className="kz-banner-dots">
              {HERO_BANNERS.map((b, idx) => (
                <button
                  key={b.src}
                  type="button"
                  className={slide === idx ? 'on' : ''}
                  aria-label={`Slide ${idx + 1}`}
                  onClick={() => goToSlide(idx)}
                />
              ))}
            </div>
          </div>

          {/* Trust Assurance Row */}
          <div className="kz-trust-bar" aria-label="Shopping benefits">
            <div className="kz-trust-item">
              <Gift size={18} strokeWidth={1.75} />
              <div>
                <strong>{siteSettings.offerHeadline || 'Buy 3 Get 1 Free'}</strong>
                <span>Auto-applied in bag</span>
              </div>
            </div>
            <div className="kz-trust-item">
              <Truck size={18} strokeWidth={1.75} />
              <div>
                <strong>Free Shipping</strong>
                <span>3–5 days across India</span>
              </div>
            </div>
            <div className="kz-trust-item">
              <RotateCcw size={18} strokeWidth={1.75} />
              <div>
                <strong>7-Day Easy Exchange</strong>
                <span>Hassle-free size swap</span>
              </div>
            </div>
            <div className="kz-trust-item">
              <ShieldCheck size={18} strokeWidth={1.75} />
              <div>
                <strong>Secure Checkout</strong>
                <span>UPI, Cards &amp; NetBanking</span>
              </div>
            </div>
          </div>

          {/* Quick Category Switcher */}
          <div className="kz-cat-strip" aria-label="Shop by category">
            <button
              type="button"
              className="kz-cat-btn is-active"
              onClick={() => navigate('/category')}
            >
              Shop all styles
            </button>
            {visibleCategories.map((col) => (
              <button
                key={col.slug}
                type="button"
                className="kz-cat-btn"
                onClick={() => navigate(`/category/${col.slug}`)}
              >
                {formatCategoryLabel(col.label)}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Subtle Countdown Bar */}
      <CountdownTimer variant="banner" />

      {/* Editorial Collection Sections */}
      {collectionGroups.map(({ col, items }, colIdx) => (
        <HomeCollectionSection
          key={col.slug}
          col={col}
          colIdx={colIdx}
          items={items}
          navigate={navigate}
        />
      ))}

      {/* Parent Proof / Reviews Section */}
      <section className="kz-home-proof" aria-label="Parent reviews">
        <div className="page-width">
          <div className="kz-section-head">
            <div>
              <h2>Loved by parents across India</h2>
              <p className="kz-section-sub">
                4.8 average rating from verified orders · Fast dispatch in 24 hrs
              </p>
            </div>
            <a
              href="/category"
              className="kz-section-link"
              onClick={(e) => {
                e.preventDefault();
                navigate('/category');
              }}
            >
              Explore bestsellers <ArrowRight size={15} />
            </a>
          </div>
          <div className="kz-proof-grid">
            {SAMPLE_REVIEWS.map((rev, idx) => (
              <article key={idx} className="kz-review">
                <div className="kz-review-top">
                  <span className="kz-review-avatar" aria-hidden="true">
                    {rev.initial}
                  </span>
                  <div>
                    <b>{rev.name}</b>
                    <span>{rev.city} · {rev.time}</span>
                  </div>
                  <span className="kz-review-verified">Verified</span>
                </div>
                <div className="kz-stars" aria-label={`${rev.stars} out of 5 stars`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <svg key={n} viewBox="0 0 20 20" className={n <= rev.stars ? 'on' : ''} aria-hidden="true">
                      <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L10 14.9l-5.2 2.8 1-5.9L1.5 7.7l5.9-.8z" />
                    </svg>
                  ))}
                </div>
                <h3>{rev.title}</h3>
                <p>{rev.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
};
