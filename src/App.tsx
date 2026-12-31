import React, { Suspense, lazy } from 'react';
import { StoreProvider, useStore } from './context/StoreContext';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { ChatWidget } from './components/ChatWidget';
import { HomePage } from './pages/HomePage';
import { CategoryPage } from './pages/CategoryPage';
import { ProductPage } from './pages/ProductPage';
import { CartPage } from './pages/CartPage';
import { AddressPage } from './pages/AddressPage';
import { WishlistPage } from './pages/WishlistPage';
import { AccountPage } from './pages/AccountPage';
import { HelpPage } from './pages/HelpPage';
import { QuickBuyProvider } from './components/QuickBuyModal';

const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }))
);
const HostingerExportPage = lazy(() =>
  import('./pages/HostingerExportPage').then((m) => ({ default: m.HostingerExportPage }))
);

const AppRouter: React.FC = () => {
  const { route, toastMessage } = useStore();
  const [rawPathname, search] = route.split('?');
  const trimmedPath = (rawPathname || '/').replace(/\/+$/, '') || '/';
  const pathname = trimmedPath.toLowerCase();
  const params = new URLSearchParams(search || '');
  const q = params.get('q') || '';
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const isHostingerRoute = pathname === '/hostinger' || pathname.startsWith('/hostinger/');

  const renderPage = () => {
    if (pathname === '/' || pathname === '') {
      return <HomePage />;
    }
    if (pathname === '/category') {
      return <CategoryPage searchQuery={q} />;
    }
    if (pathname.startsWith('/category/')) {
      const slug = trimmedPath.slice('/category/'.length).split('/')[0];
      return <CategoryPage slug={slug} searchQuery={q} />;
    }
    if (pathname.startsWith('/product/')) {
      const productId = trimmedPath.slice('/product/'.length).split('/')[0];
      return <ProductPage productId={productId} />;
    }
    if (pathname === '/cart') {
      return <CartPage />;
    }
    if (pathname === '/address') {
      return <AddressPage />;
    }
    if (pathname === '/wishlist') {
      return <WishlistPage />;
    }
    if (pathname === '/account' || pathname.startsWith('/account/')) {
      const sub = pathname.slice('/account'.length).replace(/^\//, '');
      return <AccountPage subRoute={sub} />;
    }
    if (isAdminRoute) {
      return (
        <Suspense
          fallback={
            <main id="main" style={{ padding: '72px 16px', textAlign: 'center' }}>
              <div className="hz-spin" />
            </main>
          }
        >
          <AdminPage />
        </Suspense>
      );
    }
    if (isHostingerRoute) {
      return (
        <Suspense
          fallback={
            <main id="main" style={{ padding: '72px 16px', textAlign: 'center' }}>
              <div className="hz-spin" />
            </main>
          }
        >
          <HostingerExportPage />
        </Suspense>
      );
    }
    if (pathname.startsWith('/help/') || pathname === '/help') {
      const slug = pathname.slice('/help'.length).replace(/^\//, '');
      return <HelpPage slug={slug || undefined} />;
    }
    return <HomePage />;
  };

  return (
    <>
      <Header />
      {renderPage()}
      <Footer />
      {!isAdminRoute && !isHostingerRoute && <ChatWidget />}
      <div
        className={`hz-toast ${toastMessage ? 'show' : ''}`}
        role="status"
        aria-live="polite"
      >
        {toastMessage}
      </div>
    </>
  );
};

export default function App() {
  return (
    <StoreProvider>
      <QuickBuyProvider>
        <AppRouter />
      </QuickBuyProvider>
    </StoreProvider>
  );
}
