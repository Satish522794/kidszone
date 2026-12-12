import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HERO_BANNERS } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { CountdownTimer } from '../components/CountdownTimer';
import { ProductCard } from '../components/ProductCard';
import { CollectionInfo, Product } from '../types';

const INITIAL_BATCH = 12;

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
          setExpanded(true);
          obs.disconnect();
        }
      },
      { rootMargin: colIdx === 0 ? '400px' : '900px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [colIdx, sectionActive, expanded]);

  // Also smoothly hydrate full first section shortly after first paint so scrolling feels instant
  useEffect(() => {
    if (colIdx !== 0 || expanded) return;
    const t = setTimeout(() => setExpanded(true), 600);
    return () => clearTimeout(t);
  }, [colIdx, expanded]);

  const visibleItems = !sectionActive
    ? items.slice(0, 4)
    : expanded
      ? items
      : items.slice(0, INITIAL_BATCH);

  return (
    <section
      ref={sectionRef}
      className={`kz-cg kz-home-collection kz-home-collection--${col.colorTheme}`}
      aria-label={col.label}
    >
      <div className="kz-cg-head">
        <h2>{col.label}</h2>
        <a
          href={`/category/${col.slug}`}
          onClick={(e) => {
            e.preventDefault();
            navigate(`/category/${col.slug}`);
          }}
        >
          View all <span aria-hidden="true">→</span>
        </a>
      </div>

      <div className="kz-cg-grid hz-grid">
        {visibleItems.map((prod, idx) => (
          <ProductCard
            key={prod.id}
            product={prod}
            priority={colIdx === 0 && idx < 4}
          />
        ))}
      </div>

      <div className="kz-cg-foot">
        <a
          className="hz-btn kz-cg-all"
          href={`/category/${col.slug}`}
          aria-label={`View all ${col.label}`}
          onClick={(e) => {
            e.preventDefault();
            navigate(`/category/${col.slug}`);
          }}
        >
          View all <span aria-hidden="true">→</span>
        </a>
      </div>
    </section>
  );
};

export const HomePage: React.FC = () => {
  const { navigate, products, categories } = useStore();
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
    }, 4000);
    return () => clearTimeout(id);
  }, [slide]);

  const goToSlide = (idx: number) => {
    setSlide(idx);
    if (trackRef.current) {
      trackRef.current.scrollTo({
        left: idx * trackRef.current.clientWidth,
        behavior: 'smooth',
      });
    }
  };

  const collectionGroups = useMemo(() => {
    return categories
      .filter((col) => !col.hidden && col.showOnHome !== false)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((col) => ({
        col,
        items: products
          .filter((p) => !p.hidden && p.category === col.slug && p.onHome)
          .sort((a, b) => a.homeOrder - b.homeOrder),
      }));
  }, [categories, products]);

  return (
    <main id="main">
      {/* Hero Banner Carousel */}
      <section className="kz-banner" aria-label="Featured promotions">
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
              />
            </a>
          ))}
        </div>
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
      </section>

      {/* Sale Countdown Strip */}
      <CountdownTimer variant="banner" />

      {/* 4 Color-Coded Collection Grids */}
      {collectionGroups.map(({ col, items }, colIdx) => (
        <HomeCollectionSection
          key={col.slug}
          col={col}
          colIdx={colIdx}
          items={items}
          navigate={navigate}
        />
      ))}
    </main>
  );
};
