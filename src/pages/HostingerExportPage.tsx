import React from 'react';
import { useStore } from '../context/StoreContext';
import { HostingerExportPanel } from '../components/HostingerExportPanel';

export const HostingerExportPage: React.FC = () => {
  const { adminToken, navigate, showToast } = useStore();

  return (
    <main id="main" style={{ background: 'var(--kz-paper)', minHeight: '76vh', padding: '32px 0 72px' }}>
      <div className="page-width" style={{ maxWidth: 1080 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 14,
            marginBottom: 20,
            paddingBottom: 16,
            borderBottom: '1px solid var(--c2)',
          }}
        >
          <div>
            <h1 className="h3" style={{ margin: 0 }}>
              Hostinger Download Center
            </h1>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Download complete Hostinger ZIP + MySQL database directly without Firebase sign-in.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="hz-btn hz-btn--secondary"
              onClick={() => navigate('/admin')}
            >
              Owner Admin Sign In
            </button>
            <button
              type="button"
              className="hz-btn"
              onClick={() => navigate('/')}
            >
              View Storefront
            </button>
          </div>
        </div>

        <HostingerExportPanel adminToken={adminToken} showToast={showToast} />
      </div>
    </main>
  );
};
