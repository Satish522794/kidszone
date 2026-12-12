import React, { useCallback, useEffect, useState } from 'react';

export interface HostingerExportStatus {
  zipReady: boolean;
  zipSizeBytes: number;
  sqlReady: boolean;
  sqlSizeBytes: number;
  readmeReady: boolean;
  downloadUrls?: {
    zip?: string;
    sql?: string;
    readme?: string;
  };
}

interface HostingerExportPanelProps {
  adminToken?: string | null;
  adminCsrfToken?: string | null;
  defaultCashfreeAppId?: string;
  defaultCashfreeEnv?: 'production' | 'sandbox';
  defaultHasSecret?: boolean;
  defaultPixelId?: string;
  showToast: (msg: string) => void;
}

function triggerNativeDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const HostingerExportPanel: React.FC<HostingerExportPanelProps> = ({
  adminToken,
  adminCsrfToken,
  defaultCashfreeAppId = '',
  defaultCashfreeEnv = 'production',
  defaultHasSecret = false,
  defaultPixelId = '',
  showToast,
}) => {
  const [exportStatus, setExportStatus] = useState<HostingerExportStatus>({
    zipReady: false,
    zipSizeBytes: 0,
    sqlReady: false,
    sqlSizeBytes: 0,
    readmeReady: false,
  });
  const [exportError, setExportError] = useState<string | null>(null);
  const [buildingExports, setBuildingExports] = useState(false);
  const [downloadingExport, setDownloadingExport] = useState<'zip' | 'sql' | 'readme' | 'custom' | null>(null);
  const [readyZipResult, setReadyZipResult] = useState<{ downloadUrl: string; sizeBytes: number } | null>(null);

  const [hxUrl, setHxUrl] = useState('');
  const [hxDbName, setHxDbName] = useState('');
  const [hxDbUser, setHxDbUser] = useState('');
  const [hxDbPass, setHxDbPass] = useState('');
  const [hxCfAppId, setHxCfAppId] = useState('');
  const [hxCfSecret, setHxCfSecret] = useState('');
  const [hxCfEnv, setHxCfEnv] = useState<'production' | 'sandbox'>(defaultCashfreeEnv);
  const [hxPixelId, setHxPixelId] = useState('');
  const [hxAdminPass, setHxAdminPass] = useState('');

  useEffect(() => {
    setHxCfEnv(defaultCashfreeEnv);
  }, [defaultCashfreeEnv]);

  const loadExportStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/admin/export/status');
      const data = (await resp.json().catch(() => ({}))) as HostingerExportStatus & { error?: string };
      if (!resp.ok) {
        setExportError(data.error || `Could not check Hostinger export files (HTTP ${resp.status}).`);
        return;
      }
      setExportStatus(data);
      setExportError(null);
    } catch {
      setExportError('Could not connect to export server.');
    }
  }, []);

  useEffect(() => {
    void loadExportStatus();
  }, [loadExportStatus]);

  const handleRebuildExports = async (
    autoKind?: 'zip' | 'sql' | 'readme',
    autoFilename?: string
  ) => {
    setBuildingExports(true);
    setExportError(null);
    try {
      const resp = await fetch('/api/admin/export/build', { method: 'POST' });
      const data = (await resp.json().catch(() => ({}))) as HostingerExportStatus & { error?: string };
      if (!resp.ok) {
        const msg = data.error || `Could not build Hostinger export (HTTP ${resp.status}).`;
        setExportError(msg);
        showToast(msg);
        return;
      }
      setExportStatus(data);
      setExportError(null);
      showToast('Hostinger ZIP & SQL files are ready to download!');
      if (autoKind && autoFilename) {
        const url = data.downloadUrls?.[autoKind] || `/api/admin/export/${autoKind}`;
        triggerNativeDownload(url, autoFilename);
      }
    } catch {
      setExportError('Network error building Hostinger export.');
      showToast('Network error building Hostinger export');
    } finally {
      setBuildingExports(false);
    }
  };

  const handleDownloadExport = async (kind: 'zip' | 'sql' | 'readme', filename: string) => {
    const directUrl = exportStatus.downloadUrls?.[kind] || `/api/admin/export/${kind}`;
    if (exportStatus[`${kind}Ready` as 'zipReady' | 'sqlReady' | 'readmeReady']) {
      triggerNativeDownload(directUrl, filename);
      showToast(`Starting ${filename} download…`);
      return;
    }
    setDownloadingExport(kind);
    try {
      await handleRebuildExports(kind, filename);
    } finally {
      setDownloadingExport(null);
    }
  };

  const handleBuildReadyZip = async (e: React.FormEvent) => {
    e.preventDefault();
    setDownloadingExport('custom');
    setReadyZipResult(null);
    setExportError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (adminCsrfToken) {
        headers['X-CSRF-Token'] = adminCsrfToken;
      }
      if (adminToken) {
        headers.Authorization = `Bearer ${adminToken}`;
        headers['X-Admin-Token'] = adminToken;
      }
      const resp = await fetch('/api/admin/export/custom-zip?mode=ticket', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          mode: 'ticket',
          appUrl: hxUrl.trim(),
          dbName: hxDbName.trim(),
          dbUser: hxDbUser.trim(),
          dbPass: hxDbPass,
          cashfreeAppId: hxCfAppId.trim() || defaultCashfreeAppId,
          cashfreeSecretKey: hxCfSecret.trim(),
          cashfreeEnv: hxCfEnv,
          facebookPixelId: hxPixelId.trim() || defaultPixelId,
          adminPassword: hxAdminPass,
        }),
      });
      const data = await resp
        .json()
        .catch(() => ({} as { ok?: boolean; downloadUrl?: string; sizeBytes?: number; error?: string }));
      if (!resp.ok || !data.downloadUrl) {
        const errMsg = data.error || 'Could not generate ready ZIP';
        setExportError(errMsg);
        showToast(errMsg);
        return;
      }
      setReadyZipResult({
        downloadUrl: data.downloadUrl,
        sizeBytes: Number(data.sizeBytes || 0),
      });
      triggerNativeDownload(data.downloadUrl, 'kidszoon-hostinger-ready.zip');
      showToast('Ready-to-drop kidszoon-hostinger-ready.zip generated!');
    } catch {
      showToast('Failed to build Hostinger ready ZIP');
    } finally {
      setDownloadingExport(null);
    }
  };

  return (
    <div className="acc-card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 18,
        }}
      >
        <div style={{ maxWidth: 720 }}>
          <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>
            Hostinger Full-Stack Export (Frontend + PHP Backend + MySQL)
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Direct download without login — upload <code>kidszoon-hostinger.zip</code> into Hostinger{' '}
            <code>public_html/</code> and import <code>kidszoon_database.sql</code> in phpMyAdmin.
          </p>
        </div>
        <button
          type="button"
          className="hz-btn hz-btn--secondary"
          style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
          disabled={buildingExports}
          onClick={() => handleRebuildExports()}
        >
          {buildingExports ? 'Building Export…' : 'Rebuild Fresh ZIP + SQL'}
        </button>
      </div>

      {exportError && (
        <div
          className="kzx-msg error"
          style={{
            marginBottom: 16,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <span>{exportError}</span>
          <button
            type="button"
            className="hz-btn hz-btn--secondary"
            style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
            onClick={() => loadExportStatus()}
          >
            Refresh Status
          </button>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: 14,
          marginBottom: 20,
        }}
      >
        <div
          style={{
            border: '1px solid var(--c2)',
            borderRadius: 10,
            padding: 16,
            background: '#faf9f4',
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>STEP 1 FILE · PUBLIC_HTML</div>
          <strong style={{ display: 'block', fontSize: 16, margin: '4px 0' }}>
            kidszoon-hostinger.zip
          </strong>
          <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
            Compiled storefront + PHP 8 API router (<code>api/index.php</code>) + Apache <code>.htaccess</code> rules.{' '}
            {exportStatus.zipReady
              ? `(${(exportStatus.zipSizeBytes / (1024 * 1024)).toFixed(2)} MB · Ready)`
              : '(Click below to build & download)'}
          </p>
          {exportStatus.zipReady ? (
            <a
              className="hz-btn"
              href={exportStatus.downloadUrls?.zip || '/api/admin/export/zip'}
              download="kidszoon-hostinger.zip"
              style={{ textDecoration: 'none' }}
              onClick={() => showToast('Downloading kidszoon-hostinger.zip…')}
            >
              Download Website ZIP
            </a>
          ) : (
            <button
              type="button"
              className="hz-btn"
              disabled={buildingExports || downloadingExport !== null}
              onClick={() => handleDownloadExport('zip', 'kidszoon-hostinger.zip')}
            >
              {buildingExports || downloadingExport === 'zip'
                ? 'Building ZIP…'
                : 'Build & Download Website ZIP'}
            </button>
          )}
        </div>

        <div
          style={{
            border: '1px solid var(--c2)',
            borderRadius: 10,
            padding: 16,
            background: '#faf9f4',
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>STEP 2 FILE · PHPMYADMIN</div>
          <strong style={{ display: 'block', fontSize: 16, margin: '4px 0' }}>
            kidszoon_database.sql
          </strong>
          <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
            MySQL tables (<code>store_settings</code>, <code>products</code>, <code>orders</code>, <code>chat_messages</code>) + full catalog seeded.{' '}
            {exportStatus.sqlReady
              ? `(${(exportStatus.sqlSizeBytes / 1024).toFixed(1)} KB · Ready)`
              : '(Click below to build & download)'}
          </p>
          {exportStatus.sqlReady ? (
            <a
              className="hz-btn"
              href={exportStatus.downloadUrls?.sql || '/api/admin/export/sql'}
              download="kidszoon_database.sql"
              style={{ textDecoration: 'none' }}
              onClick={() => showToast('Downloading kidszoon_database.sql…')}
            >
              Download MySQL SQL
            </a>
          ) : (
            <button
              type="button"
              className="hz-btn"
              disabled={buildingExports || downloadingExport !== null}
              onClick={() => handleDownloadExport('sql', 'kidszoon_database.sql')}
            >
              {buildingExports || downloadingExport === 'sql'
                ? 'Building SQL…'
                : 'Build & Download MySQL SQL'}
            </button>
          )}
        </div>
      </div>

      <form
        onSubmit={handleBuildReadyZip}
        style={{
          border: '1px solid var(--c2)',
          borderRadius: 10,
          padding: 18,
          background: '#faf9f4',
          marginBottom: 20,
        }}
      >
        <strong style={{ display: 'block', fontSize: 16, marginBottom: 4 }}>
          Zero-Edit Drag &amp; Drop Builder (Recommended)
        </strong>
        <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
          Enter your Hostinger MySQL &amp; Cashfree details below to download{' '}
          <code>kidszoon-hostinger-ready.zip</code> with <code>api/config.php</code> already configured inside — just drag &amp; drop into Hostinger{' '}
          <code>public_html/</code> and Extract!
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxUrl">Hostinger Website URL</label>
            <input
              id="hxUrl"
              type="url"
              className="form-control"
              placeholder="https://yourdomain.com"
              value={hxUrl}
              onChange={(e) => setHxUrl(e.target.value)}
            />
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxDbName">MySQL Database Name *</label>
            <input
              id="hxDbName"
              type="text"
              className="form-control"
              placeholder="u123456789_kidszoon"
              required
              value={hxDbName}
              onChange={(e) => setHxDbName(e.target.value)}
            />
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxDbUser">MySQL Username *</label>
            <input
              id="hxDbUser"
              type="text"
              className="form-control"
              placeholder="u123456789_admin"
              required
              value={hxDbUser}
              onChange={(e) => setHxDbUser(e.target.value)}
            />
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxDbPass">MySQL Password *</label>
            <input
              id="hxDbPass"
              type="password"
              className="form-control"
              placeholder="Database password"
              required
              value={hxDbPass}
              onChange={(e) => setHxDbPass(e.target.value)}
            />
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxCfAppId">Cashfree App ID (Optional)</label>
            <input
              id="hxCfAppId"
              type="text"
              className="form-control"
              placeholder={defaultCashfreeAppId || 'Cashfree Public Key / App ID'}
              value={hxCfAppId}
              onChange={(e) => setHxCfAppId(e.target.value)}
            />
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxCfSecret">Cashfree Secret Key (Optional)</label>
            <input
              id="hxCfSecret"
              type="password"
              className="form-control"
              placeholder={defaultHasSecret && adminToken ? 'Leave blank to use saved Secret' : 'cfsk_ma_prod_...'}
              value={hxCfSecret}
              onChange={(e) => setHxCfSecret(e.target.value)}
            />
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxCfEnv">Cashfree Environment</label>
            <select
              id="hxCfEnv"
              className="form-select"
              value={hxCfEnv}
              onChange={(e) => setHxCfEnv(e.target.value === 'sandbox' ? 'sandbox' : 'production')}
            >
              <option value="production">Production</option>
              <option value="sandbox">Sandbox</option>
            </select>
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxPixelId">Facebook Pixel ID (Optional)</label>
            <input
              id="hxPixelId"
              type="text"
              inputMode="numeric"
              className="form-control"
              placeholder={defaultPixelId || 'e.g. 1146580841571722'}
              value={hxPixelId}
              onChange={(e) => setHxPixelId(e.target.value.replace(/[^\d]/g, ''))}
            />
          </div>
          <div className="hz-field" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="hxAdminPass">Owner /admin Password (Recommended)</label>
            <input
              id="hxAdminPass"
              type="password"
              minLength={8}
              className="form-control"
              placeholder="Min 8 chars — hashed securely (Argon2id/bcrypt)"
              value={hxAdminPass}
              onChange={(e) => setHxAdminPass(e.target.value)}
            />
          </div>
        </div>

        <button
          type="submit"
          className="hz-btn"
          disabled={downloadingExport === 'custom' || buildingExports}
        >
          {downloadingExport === 'custom'
            ? 'Building Ready ZIP…'
            : 'Build & Download Ready-to-Drop ZIP'}
        </button>

        {readyZipResult && (
          <div
            className="kzx-msg info"
            style={{
              marginTop: 14,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span>
              Ready ZIP built (
              {readyZipResult.sizeBytes > 0
                ? `${(readyZipResult.sizeBytes / (1024 * 1024)).toFixed(2)} MB`
                : 'Ready'}
              ). If download did not start automatically, click here:
            </span>
            <a
              className="hz-btn"
              href={readyZipResult.downloadUrl}
              download="kidszoon-hostinger-ready.zip"
              style={{ textDecoration: 'none', minHeight: 36, padding: '0 16px', fontSize: 13 }}
            >
              Download kidszoon-hostinger-ready.zip
            </a>
          </div>
        )}
      </form>

      <div
        style={{
          border: '1px solid var(--c2)',
          borderRadius: 10,
          padding: 16,
          background: '#fff',
          fontSize: 13.5,
          lineHeight: 1.65,
        }}
      >
        <strong style={{ display: 'block', fontSize: 15, marginBottom: 8 }}>
          Hostinger Drag &amp; Drop Steps (5 Minutes)
        </strong>
        <ol style={{ margin: 0, paddingLeft: 20 }}>
          <li>
            <strong>Hostinger hPanel → Databases → Management:</strong> Create a new MySQL database, username, and password.
          </li>
          <li>
            <strong>Open phpMyAdmin:</strong> Select your new database → click <em>Import</em> → upload <code>kidszoon_database.sql</code> → click <em>Go</em>.
          </li>
          <li>
            <strong>File Manager → <code>public_html/</code>:</strong> Upload <code>kidszoon-hostinger.zip</code> (or <code>kidszoon-hostinger-ready.zip</code>) and extract it directly inside <code>public_html/</code>.
          </li>
          <li>
            <strong>Configure <code>public_html/api/config.php</code>:</strong> If you used the standard ZIP, rename <code>api/config.example.php</code> to <code>api/config.php</code> and enter your MySQL &amp; Cashfree keys. (Skipped automatically if you used the Ready-to-Drop Builder!)
          </li>
          <li>
            <strong>Firebase Auth:</strong> Add your Hostinger domain to Firebase Console → Authentication → Settings → Authorized domains so Google Sign-In for <code>/admin</code> works on your custom domain.
          </li>
        </ol>
        <div
          style={{
            marginTop: 12,
            padding: '10px 12px',
            borderRadius: 8,
            background: '#fff8e1',
            border: '1px solid #f0d78c',
            fontSize: 12.5,
          }}
        >
          <strong>Seeing &ldquo;Coming soon&rdquo; or blank page after connecting GitHub to Hostinger?</strong>{' '}
          Hostinger Single Web Hosting (PHP) does not run <code>npm run build</code> on raw GitHub code, and keeps a placeholder{' '}
          <code>default.php</code> inside <code>public_html/</code>. Delete <code>default.php</code>, create a MySQL database where Hostinger says{' '}
          <code>Database: None</code>, import <code>kidszoon_database.sql</code> in phpMyAdmin, and either extract{' '}
          <code>kidszoon-hostinger-ready.zip</code> directly in <code>public_html/</code> (recommended) or deploy the updated GitHub repo containing{' '}
          <code>.htaccess</code> and <code>hostinger-export/</code> + add <code>api/config.php</code>.
        </div>
        <div style={{ marginTop: 12 }}>
          <a
            className="hz-btn hz-btn--secondary"
            style={{ minHeight: 34, padding: '0 14px', fontSize: 12, textDecoration: 'none' }}
            href={exportStatus.downloadUrls?.readme || '/api/admin/export/readme'}
            download="README_HOSTINGER.txt"
          >
            Download Setup Guide (TXT)
          </a>
        </div>
      </div>
    </div>
  );
};
