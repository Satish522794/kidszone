import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express from 'express';

dotenv.config();

const CASHFREE_VERIFY_API_VERSION = '2025-01-01';
const CASHFREE_CREATE_API_VERSION = '2022-01-01';

interface CatalogProduct {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  price: number;
  mrp: number;
  images: string[];
  rating: number;
  reviewCount: number;
  bars: number[];
  reviews: Array<{
    initial: string;
    name: string;
    meta: string;
    stars: number;
    title: string;
    body: string;
  }>;
  sizes: string[];
  colors: string[];
  variants: { id?: string; size?: string; color?: string; price?: number; mrp?: number; imgs?: string[] }[];
  descriptionHtml?: string;
  descriptionBlocks?: Array<{ type: 'p' | 'ul'; text?: string; items?: string[] }>;
  onHome: boolean;
  homeOrder: number;
  catOrder: number;
  stockQty?: number;
  inStock?: boolean;
  sku?: string;
  hidden?: boolean;
  isCustom?: boolean;
}

interface StoredOrderItem {
  id: string;
  productId: string;
  title: string;
  price: number;
  mrp: number;
  image: string;
  size: string;
  color?: string;
  qty: number;
  freeQty?: number;
  discount?: number;
  lineTotal?: number;
}

interface StoredAddress {
  number: string;
  email: string;
  fname: string;
  lname: string;
  name?: string;
  pin: string;
  flat: string;
  area: string;
  landmark: string;
  city: string;
  state: string;
}

interface StoredOrder {
  id: string;
  ref: string;
  date: string;
  status: string;
  paymentStatus: 'PENDING' | 'PAID' | 'FAILED';
  paymentGateway?: 'smbupi' | 'cashfree';
  cfOrderId?: string;
  utr?: string;
  items: StoredOrderItem[];
  subtotal: number;
  discount: number;
  total: number;
  address: StoredAddress;
  paymentMethod: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredChatMsg {
  id: string;
  phone: string;
  customerName: string;
  sender: 'customer' | 'admin';
  body: string;
  createdAt: string;
}

interface StoredCategory {
  slug: string;
  label: string;
  colorTheme: 'yellow' | 'teal' | 'blush' | 'coral';
  sortOrder: number;
  showOnHome: boolean;
  hidden: boolean;
}

interface StoredSiteSettings {
  storeName: string;
  tagline: string;
  announcementText: string;
  offerHeadline: string;
  supportEmail: string;
  supportPhone: string;
  shippingNote: string;
  footerCopyright: string;
  updatedAt: string;
}

interface PersistentStore {
  smbupi: StoredSmbUpi;
  cashfree: StoredCashfree;
  pixel: StoredPixel;
  siteSettings: StoredSiteSettings;
  adminPassHash: string;
  adminSessionVersion: number;
  categories: StoredCategory[];
  deletedProductIds: string[];
  orders: StoredOrder[];
  chats: StoredChatMsg[];
  productOverrides: Record<string, Partial<CatalogProduct>>;
  customProducts: CatalogProduct[];
}

interface RealtimeHooks {
  onGatewayUpdated?: (
    pub: ReturnType<typeof getPublicGatewayPayload>,
    adm: ReturnType<typeof getAdminCashfreePayload>,
    admPixel: ReturnType<typeof getAdminPixelPayload>
  ) => void;
  onOrderEvent?: (event: 'order:created' | 'payment:updated' | 'order:status_changed', order: StoredOrder) => void;
  onChatMessage?: (msg: StoredChatMsg) => void;
  onProductsUpdated?: (products: unknown[], categories?: StoredCategory[]) => void;
}

const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT
);
const DATA_DIR = IS_SERVERLESS ? '/tmp/kidszoon-data' : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');

const RUNTIME_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ENC_KEY = crypto.createHash('sha256').update(RUNTIME_SECRET).digest();
const DEFAULT_OWNER_EMAIL = 'kidezonewestyle1@gmail.com';
const DEFAULT_ADMIN_LOGIN_ID = 'kidezoneadmin';
const ENV_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const OWNER_ADMIN_EMAIL = DEFAULT_OWNER_EMAIL;
const ALLOWED_OWNER_EMAILS = Array.from(
  new Set([DEFAULT_OWNER_EMAIL, DEFAULT_ADMIN_LOGIN_ID, ENV_ADMIN_EMAIL].filter(Boolean))
);

const firebaseConfigCandidates = [
  path.resolve(process.cwd(), 'firebase-applet-config.json'),
  '/var/task/firebase-applet-config.json',
];
const resolvedFirebaseConfigPath = firebaseConfigCandidates.find((p) => fs.existsSync(p));
const parsedFirebaseConfig = resolvedFirebaseConfigPath
  ? (JSON.parse(fs.readFileSync(resolvedFirebaseConfigPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
      apiKey?: string;
    })
  : {};
const FIREBASE_PROJECT_ID: string =
  String(parsedFirebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0855458711').trim();
const FIREBASE_DATABASE_ID: string =
  String(parsedFirebaseConfig.firestoreDatabaseId || 'ai-studio-kidszoon-eee40985-2ee1-41e4-9fe8-2711b78bc450').trim();
const FIREBASE_WEB_API_KEY: string = String(
  parsedFirebaseConfig.apiKey || process.env.FIREBASE_WEB_API_KEY || ''
).trim();

// Load authoritative product catalog from JSON on boot (supports Node & Netlify bundle paths)
const catalogCandidates = [
  path.resolve(process.cwd(), 'src', 'data', 'products.json'),
  path.resolve(process.cwd(), 'products.json'),
  '/var/task/src/data/products.json',
];
const resolvedCatalogPath = catalogCandidates.find((p) => fs.existsSync(p));
const catalogRaw: CatalogProduct[] = resolvedCatalogPath
  ? JSON.parse(fs.readFileSync(resolvedCatalogPath, 'utf8'))
  : [];
const catalogMap = new Map<string, CatalogProduct>(catalogRaw.map((p) => [p.id, p]));

function encryptText(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptText(payload: string): string {
  if (!payload) return '';
  try {
    const parts = payload.split(':');
    if (parts.length !== 3) return '';
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    return '';
  }
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAllowedOwnerEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return ALLOWED_OWNER_EMAILS.some((allowed) => safeEqualString(normalized, allowed));
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && Date.now() < cachedGoogleCerts.expiresAt && Object.keys(cachedGoogleCerts.certs).length > 0) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(5000) }
  );
  if (!resp.ok) {
    return cachedGoogleCerts.certs;
  }
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

const verifiedAdminTokenCache = new Map<string, { email: string; expiresAt: number }>();

async function verifyTokenViaIdentityToolkit(
  token: string
): Promise<{ ok: true; email: string } | { ok: false; reason: string }> {
  if (!FIREBASE_WEB_API_KEY) {
    return { ok: false, reason: 'no_web_api_key' };
  }
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
        signal: AbortSignal.timeout(5000),
      }
    );
    const data = (await resp.json().catch(() => ({}))) as {
      error?: { message?: string };
      users?: Array<{
        email?: string;
        emailVerified?: boolean;
        disabled?: boolean;
        providerUserInfo?: Array<{ providerId?: string; email?: string }>;
      }>;
    };
    if (!resp.ok || !Array.isArray(data.users) || data.users.length === 0) {
      const apiMsg = String(data.error?.message || '').toLowerCase();
      if (apiMsg.includes('expired')) return { ok: false, reason: 'expired' };
      if (apiMsg.includes('invalid')) return { ok: false, reason: 'invalid_token' };
      return { ok: false, reason: 'lookup_rejected' };
    }
    const user = data.users[0];
    if (user.disabled) return { ok: false, reason: 'account_disabled' };
    const providerEmails = (user.providerUserInfo || [])
      .map((p) => String(p.email || '').trim().toLowerCase())
      .filter(Boolean);
    const email = String(user.email || providerEmails[0] || '').trim().toLowerCase();
    const isGoogle = (user.providerUserInfo || []).some((p) => p.providerId === 'google.com');
    if (!email || !isAllowedOwnerEmail(email)) {
      return { ok: false, reason: 'wrong_email' };
    }
    if (!user.emailVerified && !isGoogle) {
      return { ok: false, reason: 'unverified_email' };
    }
    return { ok: true, email };
  } catch {
    return { ok: false, reason: 'lookup_network_error' };
  }
}

const revokedAdminJtis = new Map<string, number>();

function hashAdminPassword(password: string): string {
  return bcrypt.hashSync(password, 12);
}

function verifyAdminPasswordHash(password: string, storedHash: string): boolean {
  const trimmed = storedHash.trim();
  if (!password || !trimmed) return false;
  if (/^\$2[aby]\$\d{2}\$/.test(trimmed)) {
    const normalized = trimmed.startsWith('$2y$') ? `$2b$${trimmed.slice(4)}` : trimmed;
    try {
      return bcrypt.compareSync(password, normalized);
    } catch {
      return false;
    }
  }
  if (trimmed.startsWith('pbkdf2$sha256$')) {
    const parts = trimmed.split('$');
    if (parts.length !== 5) return false;
    const iters = Math.max(1000, Math.min(500000, Number(parts[2]) || 100000));
    const saltHex = parts[3];
    const expectedHex = parts[4].toLowerCase();
    if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(expectedHex)) return false;
    const salt = Buffer.from(saltHex, 'hex');
    const derivedHex = crypto
      .pbkdf2Sync(password, salt, iters, expectedHex.length / 2 || 32, 'sha256')
      .toString('hex')
      .toLowerCase();
    return safeEqualString(expectedHex, derivedHex);
  }
  return false;
}

const ADMIN_COOKIE_NAME = 'kz_admin_sess';

interface AdminSessionClaims {
  email: string;
  role: 'owner';
  authMode: 'password' | 'firebase';
  jti: string;
  ver: number;
  csrf: string;
  exp: number;
}

function signAdminSessionToken(
  email: string,
  authMode: 'password' | 'firebase' = 'password',
  sessionVersion = 1
): { token: string; csrf: string; jti: string; exp: number } {
  const jti = crypto.randomBytes(16).toString('hex');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 43200;
  const payload = JSON.stringify({
    email: email.trim().toLowerCase(),
    role: 'owner',
    authMode,
    jti,
    ver: sessionVersion,
    csrf,
    exp,
  });
  const payloadB64 = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', ENC_KEY).update(payloadB64).digest('base64url');
  return { token: `kzadm.v2.${payloadB64}.${sig}`, csrf, jti, exp };
}

function verifyAdminSessionToken(
  token: string,
  expectedMinVersion = 1
): AdminSessionClaims | null {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'kzadm' || (parts[1] !== 'v1' && parts[1] !== 'v2')) {
    return null;
  }
  const [, verTag, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expectedSig = crypto.createHmac('sha256', ENC_KEY).update(payloadB64).digest('base64url');
  if (!safeEqualString(sigB64, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      email?: string;
      role?: string;
      authMode?: string;
      jti?: string;
      ver?: number;
      csrf?: string;
      exp?: number;
    };
    const email = String(payload.email || '').trim().toLowerCase();
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.role !== 'owner' ||
      !email ||
      !isAllowedOwnerEmail(email) ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return null;
    }
    const jti = String(payload.jti || '');
    const ver = Number(payload.ver || 1);
    if (verTag === 'v2') {
      if (!jti || !payload.csrf || ver < expectedMinVersion) {
        return null;
      }
      const revokedExp = revokedAdminJtis.get(jti);
      if (revokedExp && revokedExp > nowSec) {
        return null;
      }
    }
    return {
      email,
      role: 'owner',
      authMode: payload.authMode === 'firebase' ? 'firebase' : 'password',
      jti,
      ver,
      csrf: String(payload.csrf || ''),
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export async function verifyAdminTokenWithReason(
  token: string
): Promise<{ ok: true; email: string; claims?: AdminSessionClaims } | { ok: false; reason: string }> {
  if (!token) return { ok: false, reason: 'missing_token' };
  if (token.startsWith('kzadm.v1.') || token.startsWith('kzadm.v2.')) {
    const sess = verifyAdminSessionToken(token, store.adminSessionVersion || 1);
    return sess ? { ok: true, email: sess.email, claims: sess } : { ok: false, reason: 'invalid_session_token' };
  }
  if (!FIREBASE_PROJECT_ID) return { ok: false, reason: 'missing_project_id' };

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const cached = verifiedAdminTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, email: cached.email };
  }

  let localFailReason = 'invalid_token';
  let jwtExpSec = 0;

  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return { ok: false, reason: 'malformed_token' };
    }
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      firebase?: {
        sign_in_provider?: string;
        identities?: { email?: string[] };
      };
    };

    jwtExpSec = typeof payload.exp === 'number' ? payload.exp : 0;
    const nowSec = Math.floor(Date.now() / 1000);

    if (header.alg !== 'RS256' || !header.kid) {
      localFailReason = 'alg_or_kid';
    } else if (payload.aud !== FIREBASE_PROJECT_ID) {
      localFailReason = 'wrong_project';
    } else if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      localFailReason = 'wrong_issuer';
    } else if (typeof payload.sub !== 'string' || !payload.sub) {
      localFailReason = 'missing_sub';
    } else if (typeof payload.exp !== 'number' || payload.exp + 300 <= nowSec) {
      localFailReason = 'expired';
    } else {
      const identityEmail = Array.isArray(payload.firebase?.identities?.email)
        ? String(payload.firebase?.identities?.email?.[0] || '')
        : '';
      const email = String(payload.email || identityEmail || '').trim().toLowerCase();
      const isGoogleProvider = payload.firebase?.sign_in_provider === 'google.com';

      if (!email || !isAllowedOwnerEmail(email)) {
        localFailReason = 'wrong_email';
      } else if (!payload.email_verified && !isGoogleProvider) {
        localFailReason = 'unverified_email';
      } else {
        let certs = await getGooglePublicCerts(false);
        let certPem = certs[header.kid];
        if (!certPem) {
          certs = await getGooglePublicCerts(true);
          certPem = certs[header.kid];
        }
        if (!certPem) {
          localFailReason = 'cert_unavailable';
        } else {
          const verifier = crypto.createVerify('RSA-SHA256');
          verifier.update(`${headerB64}.${payloadB64}`);
          verifier.end();
          const sigBuf = Buffer.from(sigB64, 'base64url');
          if (verifier.verify(certPem, sigBuf)) {
            const ttlMs = Math.min(300_000, Math.max(30_000, (payload.exp - nowSec) * 1000));
            verifiedAdminTokenCache.set(tokenHash, { email, expiresAt: Date.now() + ttlMs });
            if (verifiedAdminTokenCache.size > 100) {
              const firstKey = verifiedAdminTokenCache.keys().next().value;
              if (firstKey) verifiedAdminTokenCache.delete(firstKey);
            }
            return { ok: true, email };
          }
          localFailReason = 'invalid_signature';
        }
      }
    }
  } catch {
    localFailReason = 'malformed_token';
  }

  // Fallback verification directly against Google Identity Toolkit REST API
  const remoteRes = await verifyTokenViaIdentityToolkit(token);
  if (remoteRes.ok) {
    const fallbackExpMs =
      jwtExpSec > 0
        ? Math.max(Date.now() + 30_000, Math.min(Date.now() + 300_000, jwtExpSec * 1000))
        : Date.now() + 180_000;
    verifiedAdminTokenCache.set(tokenHash, { email: remoteRes.email, expiresAt: fallbackExpMs });
    return remoteRes;
  }

  const finalReason = localFailReason !== 'invalid_token' ? localFailReason : remoteRes.reason;
  console.warn(`[auth] verifyAdminToken rejected (${finalReason} / lookup:${remoteRes.reason})`);
  return { ok: false, reason: finalReason };
}

export async function verifyAdminToken(token: string): Promise<{ email: string } | null> {
  const res = await verifyAdminTokenWithReason(token);
  return res.ok ? { email: res.email } : null;
}

interface StoredSmbUpi {
  enabled: boolean;
  updatedAt: string;
}

interface StoredCashfree {
  enabled: boolean;
  appId: string;
  encryptedSecretKey: string;
  env: 'sandbox' | 'production';
  envExplicit?: boolean;
  updatedAt: string;
  lastVerifiedAt?: string;
  lastVerifyStatus?: string;
}

interface StoredPixel {
  enabled: boolean;
  pixelId: string;
  updatedAt: string;
}

const DEFAULT_CATEGORIES: StoredCategory[] = [
  { slug: 'shirt-short', label: 'Shirt & Short', colorTheme: 'yellow', sortOrder: 1, showOnHome: true, hidden: false },
  { slug: 'boys-sets', label: 'boys-sets', colorTheme: 'teal', sortOrder: 2, showOnHome: true, hidden: false },
  { slug: 'hoodie-set', label: 'Hoodie Set', colorTheme: 'blush', sortOrder: 3, showOnHome: true, hidden: false },
  { slug: 'girls-set', label: 'girls-set', colorTheme: 'coral', sortOrder: 4, showOnHome: true, hidden: false },
];

const DEFAULT_SITE_SETTINGS: StoredSiteSettings = {
  storeName: 'KidsZoon',
  tagline: 'Stay vibrant together',
  announcementText: '🎁 Buy 3 Get 1 FREE · 🚚 Free Shipping · 💖 Easy Returns · ⭐ Loved by Happy Parents',
  offerHeadline: 'Buy 3 Get 1 FREE',
  supportEmail: 'support@kidszoon.com',
  supportPhone: '',
  shippingNote: 'Taxes included. Shipping calculated at checkout.',
  footerCopyright: '© 2026, KidsZoon',
  updatedAt: new Date().toISOString(),
};

function loadStore(): PersistentStore {
  const defaultStore: PersistentStore = {
    smbupi: {
      enabled: true,
      updatedAt: new Date().toISOString(),
    },
    cashfree: {
      enabled: true,
      appId: '15638511e1b2936baade3ea9e841583651',
      encryptedSecretKey: encryptText('cfsk_ma_prod_8added6c0c5abf5c62a63ab5b35e033d_b48f0c34'),
      env: 'production',
      envExplicit: true,
      updatedAt: new Date().toISOString(),
    },
    pixel: {
      enabled: true,
      pixelId: '29400591869609345',
      updatedAt: new Date().toISOString(),
    },
    siteSettings: { ...DEFAULT_SITE_SETTINGS },
    adminPassHash: bcrypt.hashSync('admin@123', 12),
    adminSessionVersion: 1,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    deletedProductIds: [],
    orders: [],
    chats: [],
    productOverrides: {},
    customProducts: [],
  };
  try {
    if (!fs.existsSync(STORE_PATH)) return defaultStore;
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return {
      smbupi: { ...defaultStore.smbupi, ...(parsed.smbupi || {}) },
      cashfree: { ...defaultStore.cashfree, ...(parsed.cashfree || {}) },
      pixel: { ...defaultStore.pixel, ...(parsed.pixel || {}) },
      siteSettings: { ...defaultStore.siteSettings, ...(parsed.siteSettings || {}) },
      adminPassHash:
        typeof parsed.adminPassHash === 'string' && parsed.adminPassHash.trim()
          ? parsed.adminPassHash
          : bcrypt.hashSync('admin@123', 12),
      adminSessionVersion:
        typeof parsed.adminSessionVersion === 'number' && parsed.adminSessionVersion >= 1
          ? parsed.adminSessionVersion
          : 1,
      categories:
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : defaultStore.categories,
      deletedProductIds: Array.isArray(parsed.deletedProductIds)
        ? parsed.deletedProductIds.map(String)
        : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      chats: Array.isArray(parsed.chats) ? parsed.chats : [],
      productOverrides:
        parsed.productOverrides && typeof parsed.productOverrides === 'object'
          ? parsed.productOverrides
          : {},
      customProducts: Array.isArray(parsed.customProducts) ? parsed.customProducts : [],
    };
  } catch {
    return defaultStore;
  }
}

function saveStore(next: PersistentStore) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch {
    // Ignore write errors in strictly read-only serverless containers
  }
}

const store: PersistentStore = loadStore();
let runtimeCashfreeSecret = '';

function getEffectiveCategories(): StoredCategory[] {
  return [...store.categories].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
}

function getEffectiveProducts(): CatalogProduct[] {
  const deletedSet = new Set(store.deletedProductIds);
  const catMap = new Map(store.categories.map((c) => [c.slug, c]));
  const mapProd = (p: CatalogProduct, isCustom: boolean): CatalogProduct => {
    const merged = {
      ...p,
      ...(store.productOverrides[p.id] || {}),
      ...(isCustom ? { isCustom: true } : {}),
    };
    const catObj = catMap.get(merged.category);
    if (catObj) {
      merged.categoryLabel = catObj.label;
    }
    return merged;
  };
  const mergedCustom = store.customProducts
    .filter((p) => !deletedSet.has(p.id))
    .map((p) => mapProd(p, true));
  const mergedBase = catalogRaw
    .filter((p) => !deletedSet.has(p.id))
    .map((p) => mapProd(p, false));
  return [...mergedCustom, ...mergedBase];
}

function syncCatalogMap() {
  catalogMap.clear();
  for (const p of getEffectiveProducts()) {
    catalogMap.set(p.id, p);
  }
}

syncCatalogMap();

function getEffectiveCashfree() {
  const envAppId = (process.env.CASHFREE_APP_ID || '').trim();
  const envSecret = (process.env.CASHFREE_SECRET_KEY || '').trim();

  const appId = store.cashfree.appId.trim() || envAppId;
  const secretKey =
    runtimeCashfreeSecret || decryptText(store.cashfree.encryptedSecretKey) || envSecret;

  let envMode: 'sandbox' | 'production' = 'production';
  if (store.cashfree.envExplicit) {
    envMode = store.cashfree.env === 'sandbox' ? 'sandbox' : 'production';
  } else if (secretKey.startsWith('cfsk_ma_prod_')) {
    envMode = 'production';
  } else if (secretKey.startsWith('cfsk_ma_test_')) {
    envMode = 'sandbox';
  } else if (process.env.CASHFREE_ENV === 'sandbox') {
    envMode = 'sandbox';
  }

  return {
    enabled: store.cashfree.enabled,
    configured: Boolean(appId && secretKey),
    appId,
    secretKey,
    env: envMode,
    baseUrl: envMode === 'sandbox' ? 'https://sandbox.cashfree.com/pg' : 'https://api.cashfree.com/pg',
  };
}

function getEffectiveSmbUpi() {
  const apiKey = (process.env.SMBUPI_API_KEY || '').trim();
  const apiSecret = (process.env.SMBUPI_API_SECRET || '').trim();
  const webhookSecret = (process.env.SMBUPI_WEBHOOK_SECRET || '').trim() || apiSecret;

  return {
    enabled: Boolean(apiKey && apiSecret),
    configured: Boolean(apiKey && apiSecret),
    apiKey,
    apiSecret,
    webhookSecret,
    baseUrl: 'https://smbupi.com/api',
  };
}

function sanitizePixelId(raw: string): string {
  const trimmed = raw.trim();
  return /^\d{10,22}$/.test(trimmed) ? trimmed : '';
}

function getEffectivePixel() {
  const envPixel = sanitizePixelId(process.env.FACEBOOK_PIXEL_ID || '');
  const storedPixel = sanitizePixelId(store.pixel.pixelId || '');
  const pixelId = storedPixel || envPixel;
  return {
    enabled: store.pixel.enabled,
    pixelId,
    updatedAt: store.pixel.updatedAt,
  };
}

function getEffectiveSiteSettings(): StoredSiteSettings {
  const s = store.siteSettings || DEFAULT_SITE_SETTINGS;
  return {
    storeName: String(s.storeName || DEFAULT_SITE_SETTINGS.storeName).slice(0, 60),
    tagline: String(s.tagline || DEFAULT_SITE_SETTINGS.tagline).slice(0, 120),
    announcementText: String(s.announcementText || DEFAULT_SITE_SETTINGS.announcementText).slice(0, 320),
    offerHeadline: String(s.offerHeadline || DEFAULT_SITE_SETTINGS.offerHeadline).slice(0, 80),
    supportEmail: String(s.supportEmail || DEFAULT_SITE_SETTINGS.supportEmail).slice(0, 120),
    supportPhone: String(s.supportPhone || '').slice(0, 32),
    shippingNote: String(s.shippingNote || DEFAULT_SITE_SETTINGS.shippingNote).slice(0, 200),
    footerCopyright: String(s.footerCopyright || DEFAULT_SITE_SETTINGS.footerCopyright).slice(0, 100),
    updatedAt: s.updatedAt || DEFAULT_SITE_SETTINGS.updatedAt,
  };
}

export function getPublicGatewayPayload() {
  const smb = getEffectiveSmbUpi();
  const cf = getEffectiveCashfree();
  const px = getEffectivePixel();
  const activeGateway: 'smbupi' | 'cashfree' =
    cf.enabled && cf.configured
      ? 'cashfree'
      : smb.enabled && smb.configured
        ? 'smbupi'
        : 'cashfree';

  return {
    activeGateway,
    smbupiEnabled: smb.enabled,
    smbupiConfigured: smb.configured,
    cashfreeEnabled: cf.enabled,
    cashfreeConfigured: cf.configured,
    cashfreeEnv: cf.env,
    facebookPixelEnabled: Boolean(px.enabled && px.pixelId),
    facebookPixelId: px.enabled ? px.pixelId : '',
    siteSettings: getEffectiveSiteSettings(),
  };
}

export function getAdminCashfreePayload() {
  const cf = getEffectiveCashfree();
  return {
    enabled: store.cashfree.enabled,
    appId: cf.appId,
    hasSecretKey: Boolean(cf.secretKey),
    env: cf.env,
    updatedAt: store.cashfree.updatedAt,
    lastVerifiedAt: store.cashfree.lastVerifiedAt,
    lastVerifyStatus: store.cashfree.lastVerifyStatus,
  };
}

export function getAdminPixelPayload() {
  const px = getEffectivePixel();
  return {
    enabled: px.enabled,
    pixelId: px.pixelId,
    updatedAt: px.updatedAt,
  };
}

function validOrderId(orderId: string): boolean {
  return /^[A-Za-z0-9_-]{3,50}$/.test(orderId);
}

// Match Cashfree hosted payment_link extraction from PaymentGatewayController.php
function cashfreeRedirectUrl(data: Record<string, unknown>): string {
  const payments = (data.payments && typeof data.payments === 'object' ? data.payments : {}) as Record<string, unknown>;
  const nestedData = (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>;

  const candidates = [
    data.payment_link,
    data.payment_url,
    payments.web,
    payments.redirect_url,
    payments.app,
    nestedData.url,
    data.redirect_url,
    data.url,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !/^https?:\/\//i.test(candidate)) {
      continue;
    }
    try {
      const u = new URL(candidate);
      const host = u.hostname.toLowerCase();
      if (
        (host === 'api.cashfree.com' || host === 'sandbox.cashfree.com') &&
        /^\/pg\/orders\/[^/]+\/payments\/?$/.test(u.pathname)
      ) {
        continue;
      }
      return candidate;
    } catch {
      continue;
    }
  }
  return '';
}

function normalizeSmbUpiIntent(
  rawIntent: string,
  qrImageUrl: string,
  orderId: string,
  amount: number
): { upiIntent: string; upiId: string; payeeName: string } {
  let candidate = '';
  if (typeof rawIntent === 'string' && /^upi:\/\/pay\?/i.test(rawIntent.trim())) {
    candidate = rawIntent.trim();
  } else if (typeof qrImageUrl === 'string' && /^https?:\/\//i.test(qrImageUrl)) {
    try {
      const qrParsed = new URL(qrImageUrl);
      const qrData = qrParsed.searchParams.get('data') || '';
      if (/^upi:\/\/pay\?/i.test(qrData)) {
        candidate = qrData;
      }
    } catch {
      // Ignore malformed QR URL
    }
  }

  if (!candidate) {
    return {
      upiIntent: typeof rawIntent === 'string' ? rawIntent.trim() : '',
      upiId: '',
      payeeName: '',
    };
  }

  try {
    const queryIdx = candidate.indexOf('?');
    const params = new URLSearchParams(queryIdx >= 0 ? candidate.slice(queryIdx + 1) : '');
    const pa = (params.get('pa') || '').trim();
    const pn = (params.get('pn') || 'Merchant').trim();
    const am = (params.get('am') || amount.toFixed(2)).trim();
    const cu = (params.get('cu') || 'INR').trim();
    const cleanRef = orderId.replace(/[^A-Za-z0-9]/g, '') || `ORD${Date.now()}`;
    const tr = (params.get('tr') || cleanRef).trim();
    const tn = (params.get('tn') || cleanRef).trim();

    if (!pa) {
      return { upiIntent: candidate, upiId: '', payeeName: pn };
    }

    const parts = [
      `pa=${encodeURIComponent(pa).replace(/%40/g, '@')}`,
      `pn=${encodeURIComponent(pn)}`,
      `am=${encodeURIComponent(am)}`,
      `cu=${encodeURIComponent(cu)}`,
      `tr=${encodeURIComponent(tr)}`,
      `tn=${encodeURIComponent(tn)}`,
    ];
    const mc = (params.get('mc') || '').trim();
    if (mc) parts.push(`mc=${encodeURIComponent(mc)}`);

    return {
      upiIntent: `upi://pay?${parts.join('&')}`,
      upiId: pa,
      payeeName: pn,
    };
  } catch {
    return { upiIntent: candidate, upiId: '', payeeName: '' };
  }
}

async function fetchHostedSmbUpiSchemes(
  paymentUrl: string
): Promise<{ paytmIntent: string; hostedUpiIntent: string }> {
  if (!paymentUrl) return { paytmIntent: '', hostedUpiIntent: '' };
  try {
    const parsed = new URL(paymentUrl);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || (host !== 'smbupi.com' && host !== 'www.smbupi.com')) {
      return { paytmIntent: '', hostedUpiIntent: '' };
    }
    const resp = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'text/html' },
      signal: AbortSignal.timeout(2500),
    });
    if (!resp.ok) return { paytmIntent: '', hostedUpiIntent: '' };
    const html = await resp.text();
    const unescapeHtml = (s: string) => s.replace(/&amp;/g, '&').trim();

    const paytmMatch = html.match(/paytmmp:\/\/cash_wallet\?[^"'\s<>]+/i);
    const upiMatch = html.match(/upi:\/\/pay\?[^"'\s<>]+/i);
    const paytmIntent = paytmMatch ? unescapeHtml(paytmMatch[0]) : '';
    const hostedUpiIntent = upiMatch ? unescapeHtml(upiMatch[0]) : '';

    return {
      paytmIntent: /^paytmmp:\/\/cash_wallet\?/i.test(paytmIntent) ? paytmIntent : '',
      hostedUpiIntent: /^upi:\/\/pay\?/i.test(hostedUpiIntent) ? hostedUpiIntent : '',
    };
  } catch {
    return { paytmIntent: '', hostedUpiIntent: '' };
  }
}

async function cashfreeRequest(
  method: 'GET' | 'POST',
  apiPath: string,
  payload?: Record<string, unknown>,
  apiVersion?: string
) {
  const cf = getEffectiveCashfree();
  if (!cf.configured) {
    return {
      ok: false,
      status: 503,
      message: 'Cashfree credentials are not configured.',
      data: {} as Record<string, unknown>,
    };
  }

  try {
    const url = `${cf.baseUrl}/${apiPath.replace(/^\//, '')}`;
    const resp = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-client-id': cf.appId,
        'x-client-secret': cf.secretKey,
        'x-api-version': apiVersion || CASHFREE_VERIFY_API_VERSION,
        'x-request-id': crypto.randomUUID(),
      },
      body: method === 'GET' ? undefined : JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(30000),
    });

    const text = await resp.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text };
    }

    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        message: typeof json.message === 'string' && json.message ? json.message : 'Cashfree request failed.',
        data: json,
      };
    }

    return {
      ok: true,
      status: resp.status,
      message: '',
      data: json,
    };
  } catch {
    return {
      ok: false,
      status: 502,
      message: 'Unable to connect to Cashfree.',
      data: {} as Record<string, unknown>,
    };
  }
}

async function smbupiRequest(apiPath: string, payload: Record<string, unknown>) {
  const smb = getEffectiveSmbUpi();
  if (!smb.configured) {
    return {
      ok: false,
      status: 503,
      message: 'SMB UPI credentials are not configured.',
      data: {} as Record<string, unknown>,
    };
  }

  try {
    const url = `${smb.baseUrl}/${apiPath.replace(/^\//, '')}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-API-Key': smb.apiKey,
        'X-API-Secret': smb.apiSecret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });

    const text = await resp.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text };
    }

    const outerStatus = typeof json.status === 'string' ? json.status.toLowerCase() : '';
    const apiError = outerStatus === 'error' || outerStatus === 'failed' || json.success === false;

    if (!resp.ok || apiError) {
      return {
        ok: false,
        status: resp.status,
        message:
          (typeof json.message === 'string' && json.message) ||
          (typeof json.error === 'string' && json.error) ||
          'SMB UPI request failed.',
        data: json,
      };
    }

    return {
      ok: true,
      status: resp.status,
      message: typeof json.message === 'string' ? json.message : '',
      data: json,
    };
  } catch {
    return {
      ok: false,
      status: 502,
      message: 'Unable to connect to SMB UPI.',
      data: {} as Record<string, unknown>,
    };
  }
}

async function verifySmbUpiOrder(
  orderId: string,
  expectedAmount?: number
): Promise<{ status: 'PAID' | 'PENDING' | 'FAILED' | 'UNKNOWN' | 'INVALID'; utr?: string; amount?: number }> {
  if (!validOrderId(orderId)) return { status: 'INVALID' };
  const resp = await smbupiRequest('/check-status', { order_id: orderId });
  if (!resp.ok) return { status: 'UNKNOWN' };

  const outer = resp.data;
  const rawData =
    outer.data && typeof outer.data === 'object' ? (outer.data as Record<string, unknown>) : null;
  const txStatus = rawData
    ? String(rawData.status || rawData.payment_status || rawData.txn_status || '').toLowerCase()
    : String(outer.payment_status || outer.txn_status || outer.order_status || '').toLowerCase();

  const utrRaw = rawData?.utr ?? outer.utr;
  const utr = typeof utrRaw === 'string' && utrRaw.trim() ? utrRaw.trim() : undefined;
  const rawAmt = rawData?.amount ?? outer.amount;
  const parsedAmount = rawAmt !== undefined && Number.isFinite(Number(rawAmt)) ? Number(rawAmt) : undefined;

  if (expectedAmount !== undefined && parsedAmount !== undefined) {
    if (Math.abs(parsedAmount - expectedAmount) > 1) {
      return { status: 'FAILED', utr, amount: parsedAmount };
    }
  }

  if (txStatus === 'success' || txStatus === 'paid' || txStatus === 'completed' || txStatus === 'captured') {
    return { status: 'PAID', utr, amount: parsedAmount };
  }
  if (
    txStatus === 'failed' ||
    txStatus === 'failure' ||
    txStatus === 'expired' ||
    txStatus === 'cancelled' ||
    txStatus === 'canceled' ||
    txStatus === 'rejected'
  ) {
    return { status: 'FAILED', utr, amount: parsedAmount };
  }
  if (
    txStatus === 'pending' ||
    txStatus === 'created' ||
    txStatus === 'initiated' ||
    txStatus === 'processing' ||
    txStatus === 'active'
  ) {
    return { status: 'PENDING', utr, amount: parsedAmount };
  }

  return { status: 'UNKNOWN', utr, amount: parsedAmount };
}

async function verifyCashfreeOrder(orderId: string): Promise<string> {
  if (!validOrderId(orderId)) return 'INVALID';
  const resp = await cashfreeRequest('GET', `/orders/${encodeURIComponent(orderId)}`);
  if (!resp.ok) return 'UNKNOWN';
  return String(resp.data.order_status || 'UNKNOWN').toUpperCase();
}

function applyPaymentStatus(
  order: StoredOrder,
  localPaymentStatus: 'PENDING' | 'PAID' | 'FAILED',
  utr?: string
) {
  if (utr && order.utr !== utr) {
    order.utr = utr;
  }

  if (order.paymentStatus === 'PAID' && localPaymentStatus !== 'PAID') {
    return;
  }

  order.paymentStatus = localPaymentStatus;
  const isAwaiting =
    order.status === 'Awaiting UPI Payment' ||
    order.status === 'Awaiting Cashfree Payment' ||
    order.status === 'Payment Failed';

  if (localPaymentStatus === 'PAID' && isAwaiting) {
    order.status = 'Confirmed · Preparing Shipment (Est. 3-5 days)';
  } else if (
    localPaymentStatus === 'FAILED' &&
    (order.status === 'Awaiting UPI Payment' || order.status === 'Awaiting Cashfree Payment')
  ) {
    order.status = 'Payment Failed';
  }
  order.updatedAt = new Date().toISOString();
}

function syncOrderStatus(order: StoredOrder, cashfreeStatus: string) {
  let localPaymentStatus: 'PENDING' | 'PAID' | 'FAILED' = 'PENDING';
  if (cashfreeStatus === 'PAID') {
    localPaymentStatus = 'PAID';
  } else if (cashfreeStatus === 'EXPIRED' || cashfreeStatus === 'TERMINATED') {
    localPaymentStatus = 'FAILED';
  }
  applyPaymentStatus(order, localPaymentStatus);
}

async function resolveProductById(productId: string): Promise<CatalogProduct | undefined> {
  const local = catalogMap.get(productId);
  if (local) return local;
  if (!FIREBASE_PROJECT_ID || !/^[a-zA-Z0-9_-]{1,80}$/.test(productId)) return undefined;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/products/${encodeURIComponent(productId)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!resp.ok) return undefined;
    const docJson = (await resp.json()) as {
      fields?: Record<string, { stringValue?: string; integerValue?: string; doubleValue?: number; booleanValue?: boolean; arrayValue?: { values?: Array<{ stringValue?: string }> } }>;
    };
    const f = docJson.fields;
    if (!f || f.hidden?.booleanValue) return undefined;
    const price = Number(f.price?.integerValue ?? f.price?.doubleValue ?? 0);
    const mrp = Number(f.mrp?.integerValue ?? f.mrp?.doubleValue ?? price);
    if (!Number.isFinite(price) || price < 1) return undefined;
    const images = (f.images?.arrayValue?.values || [])
      .map((v) => String(v.stringValue || '').trim())
      .filter(Boolean);
    const resolved: CatalogProduct = {
      id: String(f.id?.stringValue || productId),
      title: String(f.title?.stringValue || 'KidsZoon Outfit'),
      category: String(f.category?.stringValue || 'shirt-short'),
      categoryLabel: String(f.categoryLabel?.stringValue || 'Shirt & Short'),
      price,
      mrp: Math.max(price, mrp),
      images,
      rating: 4.9,
      reviewCount: 18,
      bars: [88, 9, 2, 1, 0],
      reviews: [],
      sizes: ['1-2 Years', '2-3 Years', '3-4 Years', '4-5 Years', '5-6 Years', '6-7 Years'],
      colors: [],
      variants: [],
      onHome: Boolean(f.onHome?.booleanValue),
      homeOrder: 0,
      catOrder: 0,
      hidden: Boolean(f.hidden?.booleanValue),
      isCustom: Boolean(f.isCustom?.booleanValue),
    };
    catalogMap.set(resolved.id, resolved);
    return resolved;
  } catch {
    return undefined;
  }
}

async function computeAuthoritativeItems(
  requestedItems: Array<{ productId: string; size?: string; color?: string; qty?: number }>
) {
  if (!Array.isArray(requestedItems) || requestedItems.length === 0 || requestedItems.length > 50) {
    return null;
  }

  const normalized: StoredOrderItem[] = [];
  for (const reqItem of requestedItems) {
    if (!reqItem || typeof reqItem.productId !== 'string') return null;
    const prod = await resolveProductById(reqItem.productId);
    if (!prod || prod.hidden) return null;
    const qty = Math.max(1, Math.min(20, Math.floor(Number(reqItem.qty || 1))));
    const size =
      typeof reqItem.size === 'string' && reqItem.size.trim()
        ? reqItem.size.trim().slice(0, 40)
        : 'Standard';
    const color =
      typeof reqItem.color === 'string' && reqItem.color.trim()
        ? reqItem.color.trim().slice(0, 40)
        : undefined;

    let price = prod.price;
    let mrp = prod.mrp;
    let image = prod.images[0] || '';
    if (Array.isArray(prod.variants) && prod.variants.length > 0) {
      const matched = prod.variants.find(
        (v) => (!size || !v.size || v.size === size) && (!color || !v.color || v.color === color)
      );
      if (matched) {
        if (matched.price && matched.price > 0) price = matched.price;
        if (matched.mrp && matched.mrp > 0) mrp = matched.mrp;
        if (matched.imgs && matched.imgs.length > 0) image = matched.imgs[0];
      }
    }

    const prodStockQty = typeof prod.stockQty === 'number' ? prod.stockQty : 100;
    const prodInStock = prod.inStock !== false && prodStockQty > 0;
    if (!prodInStock) {
      return { error: `"${prod.title}" is currently out of stock.`, items: [], subtotal: 0, discount: 0, total: 0 };
    }

    const lineId = `${prod.id}__${size}__${color || ''}`;
    const existing = normalized.find((n) => n.id === lineId);
    if (existing) {
      existing.qty += qty;
    } else {
      normalized.push({
        id: lineId,
        productId: prod.id,
        title: prod.title,
        price,
        mrp,
        image,
        size,
        color,
        qty,
      });
    }
  }

  // Enforce combined requested qty per product does not exceed available stockQty
  const qtyByProduct = new Map<string, number>();
  for (const item of normalized) {
    qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + item.qty);
  }
  for (const [pid, reqTotal] of qtyByProduct.entries()) {
    const prod = catalogMap.get(pid);
    if (prod && typeof prod.stockQty === 'number' && reqTotal > prod.stockQty) {
      return {
        error: `Only ${prod.stockQty} unit(s) left in stock for "${prod.title}".`,
        items: [],
        subtotal: 0,
        discount: 0,
        total: 0,
      };
    }
  }

  const totalQty = normalized.reduce((s, x) => s + x.qty, 0);
  const freeQty = Math.floor(totalQty / 4);
  const subtotal = normalized.reduce((s, x) => s + x.price * x.qty, 0);

  const units: Array<{ id: string; price: number }> = [];
  for (const item of normalized) {
    for (let k = 0; k < item.qty; k++) {
      units.push({ id: item.id, price: item.price });
    }
  }
  units.sort((a, b) => a.price - b.price);

  const freeMap: Record<string, { count: number; saved: number }> = {};
  let discount = 0;
  for (let i = 0; i < freeQty; i++) {
    const u = units[i];
    if (!u) break;
    discount += u.price;
    if (!freeMap[u.id]) freeMap[u.id] = { count: 0, saved: 0 };
    freeMap[u.id].count += 1;
    freeMap[u.id].saved += u.price;
  }

  const finalItems = normalized.map((item) => {
    const f = freeMap[item.id] || { count: 0, saved: 0 };
    return {
      ...item,
      freeQty: f.count,
      discount: f.saved,
      lineTotal: item.price * item.qty - f.saved,
    };
  });

  return {
    items: finalItems,
    subtotal,
    discount,
    total: Math.round((Math.max(0, subtotal - discount) + Number.EPSILON) * 100) / 100,
  };
}

let realtimeHooks: RealtimeHooks = {};

export function registerRealtimeHooks(hooks: RealtimeHooks) {
  realtimeHooks = hooks;
}

function broadcastGatewayUpdate() {
  const pub = getPublicGatewayPayload();
  const adm = getAdminCashfreePayload();
  const admPixel = getAdminPixelPayload();
  realtimeHooks.onGatewayUpdated?.(pub, adm, admPixel);
}

function broadcastOrderEvent(
  event: 'order:created' | 'payment:updated' | 'order:status_changed',
  order: StoredOrder
) {
  realtimeHooks.onOrderEvent?.(event, order);
}

function broadcastChatMessage(msg: StoredChatMsg) {
  realtimeHooks.onChatMessage?.(msg);
}

function toSummaryProduct(p: CatalogProduct) {
  const stockQty = typeof p.stockQty === 'number' ? Math.max(0, Math.round(p.stockQty)) : 100;
  const inStock = p.inStock !== false && stockQty > 0;
  return {
    id: p.id,
    title: p.title,
    price: p.price,
    mrp: p.mrp,
    category: p.category,
    categoryLabel: p.categoryLabel,
    catOrder: p.catOrder,
    onHome: p.onHome,
    homeOrder: p.homeOrder,
    images: (p.images || []).slice(0, 2),
    rating: p.rating,
    reviewCount: p.reviewCount,
    stockQty,
    inStock,
    sku: p.sku || '',
    hidden: Boolean(p.hidden),
    isCustom: Boolean(p.isCustom),
  };
}

interface CachedJsonPayload {
  json: Buffer;
  gzip: Buffer;
  etag: string;
}

let cachedSummaryCatalog: CachedJsonPayload | null = null;
let cachedFullCatalog: CachedJsonPayload | null = null;

function buildCachedJson(payload: unknown): CachedJsonPayload {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const gzip = zlib.gzipSync(json, { level: 6 });
  const etag = `"${crypto.createHash('sha1').update(json).digest('hex').slice(0, 16)}"`;
  return { json, gzip, etag };
}

function sendCachedJson(
  req: express.Request,
  res: express.Response,
  cached: CachedJsonPayload,
  cacheControl: string
) {
  if (req.headers['if-none-match'] === cached.etag) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('ETag', cached.etag);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Vary', 'Accept-Encoding');
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (acceptEncoding.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.send(cached.gzip);
  } else {
    res.send(cached.json);
  }
}

// Real-time background payment sync across active gateways (SMB UPI & Cashfree)
let pendingSyncTimer: NodeJS.Timeout | null = null;
let pendingSyncInFlight = false;
const PENDING_SYNC_WINDOW_MS = 2 * 60 * 60 * 1000;

function getActivePendingOrders(): StoredOrder[] {
  const cutoff = Date.now() - PENDING_SYNC_WINDOW_MS;
  return store.orders
    .filter((o) => o.paymentStatus === 'PENDING' && Date.parse(o.createdAt) >= cutoff)
    .slice(0, 10);
}

async function runPendingPaymentSyncOnce() {
  if (pendingSyncInFlight) return;
  const smb = getEffectiveSmbUpi();
  const cf = getEffectiveCashfree();
  const pending = getActivePendingOrders();
  if ((!smb.configured && !cf.configured) || pending.length === 0) {
    if (pending.length === 0 && pendingSyncTimer) {
      clearInterval(pendingSyncTimer);
      pendingSyncTimer = null;
    }
    return;
  }

  pendingSyncInFlight = true;
  try {
    let anyChanged = false;
    for (const order of pending) {
      const prevPayment = order.paymentStatus;
      const prevStatus = order.status;
      const prevUtr = order.utr;
      const gw = order.paymentGateway || (order.paymentMethod === 'SMB UPI' ? 'smbupi' : 'cashfree');

      if (gw === 'smbupi' && smb.configured) {
        const res = await verifySmbUpiOrder(order.ref, order.total);
        if (res.status !== 'UNKNOWN' && res.status !== 'INVALID') {
          applyPaymentStatus(order, res.status, res.utr);
        }
      } else if (gw === 'cashfree' && cf.configured) {
        const cfStatus = await verifyCashfreeOrder(order.ref);
        if (cfStatus !== 'UNKNOWN' && cfStatus !== 'INVALID') {
          syncOrderStatus(order, cfStatus);
        }
      }

      if (
        order.paymentStatus !== prevPayment ||
        order.status !== prevStatus ||
        order.utr !== prevUtr
      ) {
        anyChanged = true;
        broadcastOrderEvent('payment:updated', order);
      }
    }
    if (anyChanged) {
      saveStore(store);
    }
    if (getActivePendingOrders().length === 0 && pendingSyncTimer) {
      clearInterval(pendingSyncTimer);
      pendingSyncTimer = null;
    }
  } finally {
    pendingSyncInFlight = false;
  }
}

export function ensurePendingSyncLoop() {
  if (IS_SERVERLESS || pendingSyncTimer) return;
  const smb = getEffectiveSmbUpi();
  const cf = getEffectiveCashfree();
  if ((!smb.configured && !cf.configured) || getActivePendingOrders().length === 0) return;
  pendingSyncTimer = setInterval(() => {
    void runPendingPaymentSyncOnce();
  }, 4000);
}

export function createApiApp(): express.Express {
  const app = express();

  app.set('trust proxy', 1);

  const UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'assets', 'uploads');
  app.use(
    '/assets/uploads',
    express.static(UPLOADS_DIR, {
      maxAge: '365d',
      immutable: true,
      setHeaders(res) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  const defaultJsonParser = express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as http.IncomingMessage & { rawBody?: string }).rawBody = buf.toString('utf8');
    },
  });
  const uploadJsonParser = express.json({ limit: '8mb' });

  // Capture raw body for Cashfree webhook HMAC verification (and allow 8mb base64 upload route)
  app.use((req, res, next) => {
    if (req.path === '/api/admin/uploads') {
      uploadJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  function isHttpsRequest(req: express.Request): boolean {
    const xfProto = String(req.get('x-forwarded-proto') || '').toLowerCase();
    return Boolean(req.secure || xfProto.includes('https'));
  }

  function issueAdminCookie(req: express.Request, res: express.Response, token: string) {
    const secure = isHttpsRequest(req);
    const attrs = [
      `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/api',
      'Max-Age=43200',
      'HttpOnly',
      ...(secure ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
    ];
    res.setHeader('Set-Cookie', attrs.join('; '));
  }

  function clearAdminCookie(req: express.Request, res: express.Response) {
    const secure = isHttpsRequest(req);
    const attrs = [
      `${ADMIN_COOKIE_NAME}=`,
      'Path=/api',
      'Max-Age=0',
      'HttpOnly',
      ...(secure ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
    ];
    res.setHeader('Set-Cookie', attrs.join('; '));
  }

  function verifySameOriginHeader(req: express.Request): boolean {
    const hostHdr = String(req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (!hostHdr) return true;
    const origin = String(req.get('origin') || '').trim();
    if (origin) {
      try {
        return new URL(origin).host.toLowerCase() === hostHdr;
      } catch {
        return false;
      }
    }
    const referer = String(req.get('referer') || '').trim();
    if (referer) {
      try {
        return new URL(referer).host.toLowerCase() === hostHdr;
      } catch {
        return false;
      }
    }
    return true;
  }

  function getActiveAdminPassHash(): string {
    return String(process.env.ADMIN_PASS_HASH || '').trim() || String(store.adminPassHash || '').trim();
  }

  const loginAttemptMap = new Map<string, number[]>();

  function isLoginRateLimited(req: express.Request): boolean {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    const list = (loginAttemptMap.get(ip) || []).filter((t) => now - t < 5 * 60 * 1000);
    loginAttemptMap.set(ip, list);
    return list.length >= 10;
  }

  function recordLoginFailure(req: express.Request) {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    const list = (loginAttemptMap.get(ip) || []).filter((t) => now - t < 5 * 60 * 1000);
    list.push(now);
    loginAttemptMap.set(ip, list);
  }

  function clearLoginFailures(req: express.Request) {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    loginAttemptMap.delete(ip);
  }

  // Public Payment Config
  app.get('/api/payments/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json(getPublicGatewayPayload());
  });

  // Public Dynamic Categories
  app.get('/api/categories', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const visible = getEffectiveCategories().filter((c) => !c.hidden);
    res.json({ categories: visible });
  });

  // Public Live Product Catalog (revalidates immediately via ETag so storefront reflects live edits across devices)
  app.get('/api/products', (req, res) => {
    const isSummary = req.query.view === 'summary';
    const visibleCats = getEffectiveCategories().filter((c) => !c.hidden);
    if (isSummary) {
      if (!cachedSummaryCatalog) {
        const visible = getEffectiveProducts().filter((p) => !p.hidden).map(toSummaryProduct);
        cachedSummaryCatalog = buildCachedJson({ products: visible, categories: visibleCats });
      }
      sendCachedJson(req, res, cachedSummaryCatalog, 'public, no-cache, must-revalidate');
      return;
    }
    if (!cachedFullCatalog) {
      const visible = getEffectiveProducts().filter((p) => !p.hidden);
      cachedFullCatalog = buildCachedJson({ products: visible, categories: visibleCats });
    }
    sendCachedJson(req, res, cachedFullCatalog, 'public, no-cache, must-revalidate');
  });

  // Public Single Product Detail (full images, variants, reviews, description)
  app.get('/api/products/:id', async (req, res) => {
    const id = req.params.id;
    const prod = await resolveProductById(id);
    if (!prod || prod.hidden) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    const payload = buildCachedJson({ product: prod });
    sendCachedJson(req, res, payload, 'public, no-cache, must-revalidate');
  });

  async function resolveAdminSessionFromRequest(req: express.Request): Promise<{
    ok: boolean;
    reason: string;
    email?: string;
    claims?: AdminSessionClaims;
    viaCookie: boolean;
  }> {
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieTok = String(cookies[ADMIN_COOKIE_NAME] || '').trim();
    const authHeader = req.get('authorization') || '';
    const altHeader = (req.get('x-admin-token') || '').trim();
    const headerTok = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : altHeader;

    if (cookieTok) {
      const v = await verifyAdminTokenWithReason(cookieTok);
      if (v.ok) {
        return { ok: true, reason: 'ok', email: v.email, claims: v.claims, viaCookie: true };
      }
      if (!headerTok) {
        return { ok: false, reason: v.reason, viaCookie: true };
      }
    }

    if (headerTok) {
      const v = await verifyAdminTokenWithReason(headerTok);
      if (v.ok) {
        return { ok: true, reason: 'ok', email: v.email, claims: v.claims, viaCookie: false };
      }
      return { ok: false, reason: v.reason, viaCookie: false };
    }

    return { ok: false, reason: 'missing_token', viaCookie: false };
  }

  async function requireAdmin(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) {
    const sess = await resolveAdminSessionFromRequest(req);
    if (!sess.ok || !sess.email) {
      res.status(401).json({ error: `Unauthorized: owner sign-in required (${sess.reason})` });
      return;
    }

    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    if (isMutating && sess.viaCookie) {
      if (!verifySameOriginHeader(req)) {
        res.status(403).json({ error: 'Forbidden: cross-origin admin request blocked.' });
        return;
      }
      const csrfHdr = String(req.get('x-csrf-token') || '').trim();
      const expectedCsrf = sess.claims?.csrf || '';
      if (!expectedCsrf || !csrfHdr || !safeEqualString(csrfHdr, expectedCsrf)) {
        res.status(403).json({ error: 'Forbidden: invalid or missing CSRF token.' });
        return;
      }
    }

    (req as express.Request & { adminEmail?: string; adminClaims?: AdminSessionClaims }).adminEmail =
      sess.email;
    (req as express.Request & { adminEmail?: string; adminClaims?: AdminSessionClaims }).adminClaims =
      sess.claims;
    next();
  }

  function broadcastProductsUpdate() {
    syncCatalogMap();
    cachedSummaryCatalog = null;
    cachedFullCatalog = null;
    const visible = getEffectiveProducts().filter((p) => !p.hidden).map(toSummaryProduct);
    const visibleCats = getEffectiveCategories().filter((c) => !c.hidden);
    realtimeHooks.onProductsUpdated?.(visible, visibleCats);
  }

  // Authoritative Hosted Checkout (prioritizes Cashfree; supports SMB UPI if explicitly chosen)
  app.post('/api/checkout/create-order', async (req, res) => {
    const smb = getEffectiveSmbUpi();
    const cf = getEffectiveCashfree();
    const body = req.body || {};

    const requestedGw =
      body.gateway === 'cashfree' ? 'cashfree' : body.gateway === 'smbupi' ? 'smbupi' : null;

    let selectedGateway: 'smbupi' | 'cashfree' | null = null;
    if (requestedGw === 'cashfree') {
      if (cf.enabled && cf.configured) selectedGateway = 'cashfree';
    } else if (requestedGw === 'smbupi') {
      if (smb.enabled && smb.configured) selectedGateway = 'smbupi';
    } else {
      if (cf.enabled && cf.configured) selectedGateway = 'cashfree';
      else if (smb.enabled && smb.configured) selectedGateway = 'smbupi';
    }

    if (!selectedGateway) {
      res.status(503).json({
        ok: false,
        message: 'Online payment is currently unavailable. Please try again shortly.',
      });
      return;
    }

    const addr = body.address as StoredAddress | undefined;
    const cleanPhone = String(addr?.number || '').replace(/\D+/g, '').slice(-10);
    if (
      !addr ||
      !/^[6-9][0-9]{9}$/.test(cleanPhone) ||
      !addr.fname?.trim() ||
      !addr.lname?.trim() ||
      !/^[1-9][0-9]{5}$/.test(String(addr.pin || '').trim()) ||
      !addr.flat?.trim() ||
      !addr.area?.trim() ||
      !addr.city?.trim() ||
      !addr.state?.trim()
    ) {
      res.status(422).json({
        ok: false,
        message: 'Please complete all required delivery details cleanly.',
      });
      return;
    }

    const computed = await computeAuthoritativeItems(body.items);
    if (!computed) {
      res.status(422).json({ ok: false, message: 'Cart is empty or invalid order total.' });
      return;
    }
    if ('error' in computed && computed.error) {
      res.status(422).json({ ok: false, message: computed.error });
      return;
    }
    if (computed.total < 1) {
      res.status(422).json({ ok: false, message: 'Cart is empty or invalid order total.' });
      return;
    }

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const rand8 = crypto.randomBytes(4).toString('hex').toUpperCase();
    const orderId = `ORD_${stamp}_${rand8}`;

    const customerName = `${addr.fname.trim()} ${addr.lname.trim()}`.trim() || 'Customer';
    const customerEmail =
      addr.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr.email.trim())
        ? addr.email.trim()
        : `customer+${stamp}@example.com`;

    const originHeader = req.headers.origin || `${req.protocol}://${req.get('host')}`;
    const appOrigin = (process.env.APP_URL || originHeader).replace(/\/$/, '');

    const dateStr = now.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    const newOrder: StoredOrder = {
      id: `ord_${Date.now()}`,
      ref: orderId,
      date: dateStr,
      status: selectedGateway === 'smbupi' ? 'Awaiting UPI Payment' : 'Awaiting Cashfree Payment',
      paymentStatus: 'PENDING',
      paymentGateway: selectedGateway,
      items: computed.items,
      subtotal: computed.subtotal,
      discount: computed.discount,
      total: computed.total,
      address: {
        number: cleanPhone,
        email: addr.email?.trim() || '',
        fname: addr.fname.trim(),
        lname: addr.lname.trim(),
        name: customerName,
        pin: addr.pin.trim(),
        flat: addr.flat.trim(),
        area: addr.area.trim(),
        landmark: addr.landmark?.trim() || '',
        city: addr.city.trim(),
        state: addr.state.trim(),
      },
      paymentMethod: selectedGateway === 'smbupi' ? 'SMB UPI' : 'Cashfree',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    if (selectedGateway === 'smbupi') {
      const smbPayload = {
        order_id: orderId,
        amount: Number(computed.total.toFixed(2)),
        customer_name: customerName,
        customer_mobile: cleanPhone,
        callback_url: `${appOrigin}/address?order_id=${encodeURIComponent(orderId)}&gateway=smbupi`,
        description: `Order Payment #${orderId}`,
      };

      const smbRes = await smbupiRequest('/create-order', smbPayload);
      if (!smbRes.ok) {
        newOrder.paymentStatus = 'FAILED';
        newOrder.status = 'Payment Failed';
        store.orders.unshift(newOrder);
        saveStore(store);
        broadcastOrderEvent('order:created', newOrder);

        res.status(smbRes.status || 502).json({
          ok: false,
          message: smbRes.message || 'Unable to start SMB UPI payment.',
        });
        return;
      }

      const nested =
        smbRes.data.data && typeof smbRes.data.data === 'object'
          ? (smbRes.data.data as Record<string, unknown>)
          : {};
      const candidateUrl =
        smbRes.data.payment_url || nested.payment_url || smbRes.data.url || nested.url;
      const redirectUrl =
        typeof candidateUrl === 'string' && /^https?:\/\//i.test(candidateUrl) ? candidateUrl : '';

      const rawQr = smbRes.data.qr_image_url || nested.qr_image_url;
      const qrImageUrl =
        typeof rawQr === 'string' &&
        (/^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,)/i.test(rawQr))
          ? rawQr
          : '';

      const rawIntent =
        typeof smbRes.data.upi_intent === 'string'
          ? smbRes.data.upi_intent
          : typeof nested.upi_intent === 'string'
            ? nested.upi_intent
            : '';

      const hostedSchemes = redirectUrl
        ? await fetchHostedSmbUpiSchemes(redirectUrl)
        : { paytmIntent: '', hostedUpiIntent: '' };

      const normalizedUpi = normalizeSmbUpiIntent(
        hostedSchemes.hostedUpiIntent || rawIntent,
        qrImageUrl,
        orderId,
        computed.total
      );
      const upiIntent =
        normalizedUpi.upiIntent ||
        (typeof rawIntent === 'string' && /^(upi:\/\/|https?:\/\/)/i.test(rawIntent)
          ? rawIntent
          : '');

      if (!redirectUrl && !qrImageUrl && !upiIntent) {
        newOrder.paymentStatus = 'FAILED';
        newOrder.status = 'Payment Failed';
        store.orders.unshift(newOrder);
        saveStore(store);
        broadcastOrderEvent('order:created', newOrder);

        res.status(502).json({
          ok: false,
          message: 'SMB UPI did not return a payment URL, QR code, or UPI intent.',
        });
        return;
      }

      for (const item of computed.items) {
        const prod = catalogMap.get(item.productId);
        if (prod && typeof prod.stockQty === 'number') {
          const nextStock = Math.max(0, prod.stockQty - item.qty);
          store.productOverrides[item.productId] = {
            ...(store.productOverrides[item.productId] || {}),
            stockQty: nextStock,
            inStock: nextStock > 0,
          };
        }
      }

      store.orders.unshift(newOrder);
      saveStore(store);
      broadcastProductsUpdate();
      broadcastOrderEvent('order:created', newOrder);
      ensurePendingSyncLoop();

      res.json({
        ok: true,
        gateway: 'smbupi',
        order_id: orderId,
        redirect_url: redirectUrl,
        payment_url: redirectUrl,
        qr_image_url: qrImageUrl,
        upi_intent: upiIntent,
        paytm_intent: hostedSchemes.paytmIntent,
        upi_id: normalizedUpi.upiId,
        payee_name: normalizedUpi.payeeName,
        order: newOrder,
      });
      return;
    }

    const payload = {
      order_id: orderId,
      order_amount: computed.total,
      order_currency: 'INR',
      customer_details: {
        customer_id: `guest_${newOrder.id}`,
        customer_name: customerName,
        customer_email: customerEmail,
        customer_phone: cleanPhone,
      },
      order_meta: {
        return_url: `${appOrigin}/address?order_id=${encodeURIComponent(orderId)}`,
        notify_url: `${appOrigin}/api/payments/cashfree/webhook`,
      },
      order_note: `Website order ${orderId}`,
    };

    // Match PaymentGatewayController.php: legacy 2022-01-01 Orders API returns hosted payment_link
    const cfRes = await cashfreeRequest('POST', '/orders', payload, CASHFREE_CREATE_API_VERSION);

    if (!cfRes.ok) {
      newOrder.paymentStatus = 'FAILED';
      newOrder.status = 'Payment Failed';
      store.orders.unshift(newOrder);
      saveStore(store);
      broadcastOrderEvent('order:created', newOrder);

      res.status(cfRes.status || 502).json({
        ok: false,
        message: cfRes.message || 'Unable to start online payment.',
      });
      return;
    }

    const redirectUrl = cashfreeRedirectUrl(cfRes.data);
    if (!redirectUrl) {
      newOrder.paymentStatus = 'FAILED';
      newOrder.status = 'Payment Failed';
      store.orders.unshift(newOrder);
      saveStore(store);
      broadcastOrderEvent('order:created', newOrder);

      res.status(502).json({
        ok: false,
        message: 'Cashfree did not return a hosted checkout URL.',
      });
      return;
    }

    if (typeof cfRes.data.cf_order_id === 'number' || typeof cfRes.data.cf_order_id === 'string') {
      newOrder.cfOrderId = String(cfRes.data.cf_order_id);
    }

    for (const item of computed.items) {
      const prod = catalogMap.get(item.productId);
      if (prod && typeof prod.stockQty === 'number') {
        const nextStock = Math.max(0, prod.stockQty - item.qty);
        store.productOverrides[item.productId] = {
          ...(store.productOverrides[item.productId] || {}),
          stockQty: nextStock,
          inStock: nextStock > 0,
        };
      }
    }

    store.orders.unshift(newOrder);
    saveStore(store);
    broadcastProductsUpdate();
    broadcastOrderEvent('order:created', newOrder);
    ensurePendingSyncLoop();

    res.json({
      ok: true,
      gateway: 'cashfree',
      order_id: orderId,
      redirect_url: redirectUrl,
      order: newOrder,
    });
  });

  // Unified Verify Order Status after hosted checkout return (SMB UPI & Cashfree)
  async function handleUnifiedVerify(orderRef: string, res: express.Response) {
    if (!validOrderId(orderRef)) {
      res.status(400).json({ error: 'Invalid payment response.' });
      return;
    }

    const order = store.orders.find((o) => o.ref === orderRef);
    if (!order) {
      const smb = getEffectiveSmbUpi();
      if (smb.enabled && smb.configured) {
        const smbRes = await verifySmbUpiOrder(orderRef);
        if (smbRes.status !== 'UNKNOWN' && smbRes.status !== 'INVALID') {
          res.json({
            orderRef,
            gateway: 'smbupi',
            gatewayStatus: smbRes.status,
            paymentStatus: smbRes.status,
            utr: smbRes.utr,
            amount: smbRes.amount,
          });
          return;
        }
      }
      const cf = getEffectiveCashfree();
      if (cf.enabled && cf.configured) {
        const cfResp = await cashfreeRequest('GET', `/orders/${encodeURIComponent(orderRef)}`);
        if (cfResp.ok) {
          const cfStatus = String(cfResp.data.order_status || 'UNKNOWN').toUpperCase();
          const paymentStatus =
            cfStatus === 'PAID'
              ? 'PAID'
              : cfStatus === 'EXPIRED' || cfStatus === 'TERMINATED'
                ? 'FAILED'
                : 'PENDING';
          const rawAmt = cfResp.data.order_amount;
          const amount = rawAmt !== undefined && Number.isFinite(Number(rawAmt)) ? Number(rawAmt) : undefined;
          res.json({
            orderRef,
            gateway: 'cashfree',
            cfStatus,
            gatewayStatus: paymentStatus,
            paymentStatus,
            amount,
          });
          return;
        }
      }
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const gw = order.paymentGateway || (order.paymentMethod === 'SMB UPI' ? 'smbupi' : 'cashfree');
    if (gw === 'smbupi') {
      const smbRes = await verifySmbUpiOrder(orderRef, order.total);
      if (smbRes.status === 'UNKNOWN' || smbRes.status === 'INVALID') {
        res.status(502).json({
          error: 'Unable to verify payment status with SMB UPI.',
          order,
          gateway: 'smbupi',
          gatewayStatus: smbRes.status,
        });
        return;
      }

      applyPaymentStatus(order, smbRes.status, smbRes.utr);
      saveStore(store);
      broadcastOrderEvent('payment:updated', order);
      res.json({ order, gateway: 'smbupi', gatewayStatus: smbRes.status });
      return;
    }

    const cfStatus = await verifyCashfreeOrder(orderRef);
    if (cfStatus === 'UNKNOWN' || cfStatus === 'INVALID') {
      res.status(502).json({
        error: 'Unable to verify payment status with Cashfree.',
        order,
        gateway: 'cashfree',
        cfStatus,
        gatewayStatus: cfStatus,
      });
      return;
    }

    syncOrderStatus(order, cfStatus);
    saveStore(store);
    broadcastOrderEvent('payment:updated', order);

    res.json({ order, gateway: 'cashfree', cfStatus, gatewayStatus: cfStatus });
  }

  app.post('/api/payments/verify', async (req, res) => {
    const orderRef = typeof req.body?.orderRef === 'string' ? req.body.orderRef.trim() : '';
    await handleUnifiedVerify(orderRef, res);
  });

  // Backward-compatible Verify route
  app.post('/api/payments/cashfree/verify', async (req, res) => {
    const orderRef = typeof req.body?.orderRef === 'string' ? req.body.orderRef.trim() : '';
    await handleUnifiedVerify(orderRef, res);
  });

  // Real SMB UPI Webhook (verifies HMAC-SHA256 in X-PayIndia-Signature / X-Webhook-Signature against raw body + checks status)
  async function handleSmbUpiWebhook(req: express.Request, res: express.Response) {
    const smb = getEffectiveSmbUpi();
    const secrets = Array.from(new Set([smb.webhookSecret, smb.apiSecret].filter(Boolean)));
    if (!smb.configured || secrets.length === 0) {
      res.status(503).json({ status: 'error', ok: false });
      return;
    }

    const rawBody = (req as http.IncomingMessage & { rawBody?: string }).rawBody || '';
    const sigHeader = String(
      req.headers['x-payindia-signature'] ||
        req.headers['x-webhook-signature'] ||
        req.headers['x-smb-signature'] ||
        req.headers['x-signature'] ||
        ''
    ).trim();

    if (!sigHeader) {
      res.status(401).json({ status: 'unauthorized', ok: false });
      return;
    }

    const sigMatches = secrets.some((sec) => {
      const expectedHex = crypto.createHmac('sha256', sec).update(rawBody).digest('hex');
      const expectedB64 = crypto.createHmac('sha256', sec).update(rawBody).digest('base64');
      return (
        safeEqualString(sigHeader.toLowerCase(), expectedHex.toLowerCase()) ||
        safeEqualString(sigHeader, expectedB64)
      );
    });

    if (!sigMatches) {
      res.status(401).json({ status: 'unauthorized', ok: false });
      return;
    }

    const orderId = String(
      req.body?.data?.order_id || req.body?.order_id || ''
    ).trim();

    if (validOrderId(orderId)) {
      const order = store.orders.find((o) => o.ref === orderId);
      if (order) {
        const smbRes = await verifySmbUpiOrder(orderId, order.total);
        if (smbRes.status !== 'UNKNOWN' && smbRes.status !== 'INVALID') {
          applyPaymentStatus(order, smbRes.status, smbRes.utr);
          saveStore(store);
          broadcastOrderEvent('payment:updated', order);
        } else {
          const eventName = String(req.body?.event || '').toLowerCase();
          const payloadStatus = String(
            req.body?.data?.status || req.body?.status || ''
          ).toLowerCase();
          const payloadUtrRaw = req.body?.data?.utr ?? req.body?.utr;
          const payloadUtr =
            typeof payloadUtrRaw === 'string' && payloadUtrRaw.trim()
              ? payloadUtrRaw.trim()
              : undefined;
          const payloadAmountRaw = req.body?.data?.amount ?? req.body?.amount;
          const amountOk =
            payloadAmountRaw === undefined ||
            (Number.isFinite(Number(payloadAmountRaw)) &&
              Math.abs(Number(payloadAmountRaw) - order.total) <= 1);

          if (
            amountOk &&
            (eventName === 'payment.success' ||
              payloadStatus === 'success' ||
              payloadStatus === 'paid' ||
              payloadStatus === 'completed')
          ) {
            applyPaymentStatus(order, 'PAID', payloadUtr);
            saveStore(store);
            broadcastOrderEvent('payment:updated', order);
          }
        }
      }
    }

    res.json({ status: 'ok', ok: true });
  }

  app.post('/api/payments/smbupi/webhook', handleSmbUpiWebhook);
  app.post('/api/webhooks/pay-on-gateway', handleSmbUpiWebhook);

  // Strict allowlisted QR PNG proxy so mobile Share-QR & Download-QR always work cleanly
  app.get('/api/payments/qr-image', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing QR URL.' });
      return;
    }
    try {
      const parsed = new URL(rawUrl);
      if (
        parsed.protocol !== 'https:' ||
        parsed.hostname.toLowerCase() !== 'api.qrserver.com' ||
        !parsed.pathname.startsWith('/v1/create-qr-code/')
      ) {
        res.status(400).json({ error: 'Unsupported QR image host.' });
        return;
      }
      const upstream = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: 'Unable to fetch QR image.' });
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'image/png';
      if (!/^image\/(png|jpeg|jpg|webp|svg\+xml)/i.test(contentType)) {
        res.status(502).json({ error: 'Invalid QR content type.' });
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(buf);
    } catch {
      res.status(502).json({ error: 'Unable to load QR image.' });
    }
  });

  // Real Cashfree Server-to-Server Webhook (verified using Cashfree Secret Key + verifyCashfreeOrder)
  app.post('/api/payments/cashfree/webhook', async (req, res) => {
    const cf = getEffectiveCashfree();
    if (!cf.configured) {
      res.status(503).json({ ok: false });
      return;
    }

    const sig = String(req.headers['x-webhook-signature'] || '').trim();
    const ts = String(req.headers['x-webhook-timestamp'] || '').trim();
    const rawBody = (req as http.IncomingMessage & { rawBody?: string }).rawBody || '';

    if (!cf.secretKey || !sig || !ts) {
      res.status(401).json({ ok: false });
      return;
    }

    const expected = crypto
      .createHmac('sha256', cf.secretKey)
      .update(ts + rawBody)
      .digest('base64');

    if (!safeEqualString(sig, expected)) {
      res.status(401).json({ ok: false });
      return;
    }

    const orderId = String(
      req.body?.data?.order?.order_id ||
        req.body?.data?.payment?.order_id ||
        req.body?.order_id ||
        ''
    ).trim();

    if (validOrderId(orderId)) {
      const order = store.orders.find((o) => o.ref === orderId);
      if (order) {
        const cfStatus = await verifyCashfreeOrder(orderId);
        if (cfStatus !== 'UNKNOWN' && cfStatus !== 'INVALID') {
          syncOrderStatus(order, cfStatus);
          saveStore(store);
          broadcastOrderEvent('payment:updated', order);
        }
      }
    }

    res.json({ ok: true });
  });

  // Customer Order Lookup by Verified Mobile Number (masked street/email PII)
  app.get('/api/orders', (req, res) => {
    const mobile = String(req.query.mobile || '').replace(/\D+/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number', orders: [] });
      return;
    }
    const matched = store.orders
      .filter((o) => o.address.number === mobile)
      .map((o) => ({
        ...o,
        address: {
          number: o.address.number,
          email: '',
          fname: o.address.fname,
          lname: o.address.lname,
          name: o.address.name,
          pin: o.address.pin,
          flat: '',
          area: '',
          landmark: '',
          city: o.address.city,
          state: o.address.state,
        },
      }));
    res.json({ orders: matched });
  });

  // Real-time Support Chat Endpoints
  app.get('/api/chat/messages', (req, res) => {
    const phone = String(req.query.phone || '').replace(/\D+/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(phone)) {
      res.json({ messages: [] });
      return;
    }
    res.json({ messages: store.chats.filter((m) => m.phone === phone) });
  });

  app.post('/api/chat/send', (req, res) => {
    const phone = String(req.body?.phone || '').replace(/\D+/g, '').slice(-10);
    const customerName = String(req.body?.customerName || 'Shopper').trim().slice(0, 60);
    const bodyText = String(req.body?.body || '').trim().slice(0, 1000);
    if (!/^[6-9]\d{9}$/.test(phone) || !bodyText) {
      res.status(400).json({ error: 'Valid phone and message required' });
      return;
    }
    const msg: StoredChatMsg = {
      id: `chat_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      phone,
      customerName: customerName || 'Shopper',
      sender: 'customer',
      body: bodyText,
      createdAt: new Date().toISOString(),
    };
    store.chats.push(msg);
    if (store.chats.length > 500) store.chats.splice(0, store.chats.length - 500);
    saveStore(store);
    broadcastChatMessage(msg);
    res.json({ message: msg });
  });

  // Owner-Only Admin APIs (HttpOnly cookie + CSRF + Argon2id/bcrypt + Firebase Google ID Token)
  app.get('/api/admin/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const activeHash = getActiveAdminPassHash();
    const sess = await resolveAdminSessionFromRequest(req);
    res.json({
      configured: true,
      ownerOnly: true,
      passwordLoginEnabled: Boolean(activeHash),
      bootstrapAllowed: !activeHash,
      authenticated: sess.ok,
      adminEmail: sess.ok ? sess.email : null,
      authMode: sess.ok ? sess.claims?.authMode || 'firebase' : null,
      csrfToken: sess.ok ? sess.claims?.csrf || null : null,
      backend: 'node',
      dbConnected: true,
      ownerEmail: OWNER_ADMIN_EMAIL,
    });
  });

  app.post('/api/admin/login', (req, res) => {
    if (!verifySameOriginHeader(req)) {
      res.status(403).json({ error: 'Forbidden: cross-origin login blocked.' });
      return;
    }
    if (isLoginRateLimited(req)) {
      res.status(429).json({ error: 'Too many failed sign-in attempts. Please wait 5 minutes.' });
      return;
    }
    const activeHash = getActiveAdminPassHash();
    if (!activeHash) {
      res.status(503).json({
        error: 'Owner password is not set yet. Claim your password below or sign in with Google.',
      });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !isAllowedOwnerEmail(email) || !verifyAdminPasswordHash(password, activeHash)) {
      recordLoginFailure(req);
      res.status(401).json({ error: 'Invalid owner email or admin password.' });
      return;
    }
    clearLoginFailures(req);
    const issued = signAdminSessionToken(email, 'password', store.adminSessionVersion || 1);
    issueAdminCookie(req, res, issued.token);
    res.json({
      ok: true,
      email,
      authMode: 'password',
      csrfToken: issued.csrf,
      expiresIn: 43200,
    });
  });

  app.post('/api/admin/session', async (req, res) => {
    if (!verifySameOriginHeader(req)) {
      res.status(403).json({ error: 'Forbidden: cross-origin request blocked.' });
      return;
    }
    const authHeader = req.get('authorization') || '';
    const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Missing Google ID token.' });
      return;
    }
    const verified = await verifyAdminTokenWithReason(token);
    if (!verified.ok) {
      res.status(401).json({ error: `Unauthorized: owner sign-in required (${verified.reason})` });
      return;
    }
    const issued = signAdminSessionToken(verified.email, 'firebase', store.adminSessionVersion || 1);
    issueAdminCookie(req, res, issued.token);
    res.json({
      ok: true,
      email: verified.email,
      authMode: 'firebase',
      csrfToken: issued.csrf,
      expiresIn: 43200,
    });
  });

  app.post('/api/admin/bootstrap-password', (req, res) => {
    if (!verifySameOriginHeader(req)) {
      res.status(403).json({ error: 'Forbidden: cross-origin request blocked.' });
      return;
    }
    if (getActiveAdminPassHash()) {
      res.status(403).json({ error: 'Admin password is already configured.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !isAllowedOwnerEmail(email)) {
      res.status(403).json({ error: `Only owner email (${DEFAULT_OWNER_EMAIL}) can claim /admin.` });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    store.adminPassHash = hashAdminPassword(password);
    store.adminSessionVersion = (store.adminSessionVersion || 1) + 1;
    saveStore(store);
    const issued = signAdminSessionToken(email, 'password', store.adminSessionVersion);
    issueAdminCookie(req, res, issued.token);
    res.json({
      ok: true,
      email,
      authMode: 'password',
      csrfToken: issued.csrf,
      expiresIn: 43200,
    });
  });

  app.post('/api/admin/logout', async (req, res) => {
    if (!verifySameOriginHeader(req)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const sess = await resolveAdminSessionFromRequest(req);
    if (sess.ok && sess.viaCookie && sess.claims?.csrf) {
      const csrfHdr = String(req.get('x-csrf-token') || '').trim();
      if (!csrfHdr || !safeEqualString(csrfHdr, sess.claims.csrf)) {
        res.status(403).json({ error: 'Forbidden: invalid CSRF token.' });
        return;
      }
      if (sess.claims.jti) {
        revokedAdminJtis.set(sess.claims.jti, sess.claims.exp);
      }
    }
    clearAdminCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/admin/logout-all', requireAdmin, (req, res) => {
    store.adminSessionVersion = (store.adminSessionVersion || 1) + 1;
    saveStore(store);
    clearAdminCookie(req, res);
    res.json({ ok: true });
  });

  app.put('/api/admin/security/password', requireAdmin, (req, res) => {
    const email =
      (req as express.Request & { adminEmail?: string }).adminEmail || OWNER_ADMIN_EMAIL;
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }
    const existingHash = getActiveAdminPassHash();
    const claims = (req as express.Request & { adminClaims?: AdminSessionClaims }).adminClaims;
    if (existingHash && claims?.authMode === 'password') {
      if (!currentPassword || !verifyAdminPasswordHash(currentPassword, existingHash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
    }
    store.adminPassHash = hashAdminPassword(newPassword);
    store.adminSessionVersion = (store.adminSessionVersion || 1) + 1;
    saveStore(store);
    const issued = signAdminSessionToken(email, 'password', store.adminSessionVersion);
    issueAdminCookie(req, res, issued.token);
    res.json({
      ok: true,
      message: 'Admin password updated (hashed with bcrypt) and active session rotated.',
      csrfToken: issued.csrf,
    });
  });

  app.get('/api/admin/cashfree', requireAdmin, (_req, res) => {
    res.json(getAdminCashfreePayload());
  });

  app.put('/api/admin/cashfree', requireAdmin, (req, res) => {
    const body = req.body || {};
    const appId = typeof body.appId === 'string' ? body.appId.trim() : store.cashfree.appId;
    const secretKey = typeof body.secretKey === 'string' ? body.secretKey.trim() : '';
    const envMode: 'sandbox' | 'production' =
      body.env === 'sandbox' ? 'sandbox' : 'production';
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : store.cashfree.enabled;

    if (enabled && !appId) {
      res.status(400).json({ error: 'Public Key (App ID) is required when activating Cashfree.' });
      return;
    }

    store.cashfree.appId = appId;
    store.cashfree.env = envMode;
    store.cashfree.envExplicit = true;
    store.cashfree.enabled = enabled;
    store.cashfree.updatedAt = new Date().toISOString();

    if (secretKey) {
      runtimeCashfreeSecret = secretKey;
      store.cashfree.encryptedSecretKey = encryptText(secretKey);
    }

    saveStore(store);
    broadcastGatewayUpdate();
    ensurePendingSyncLoop();
    res.json(getAdminCashfreePayload());
  });

  app.post('/api/admin/cashfree/test', requireAdmin, async (_req, res) => {
    const cf = getEffectiveCashfree();
    if (!cf.appId || !cf.secretKey) {
      res.status(400).json({
        ok: false,
        error: 'Public Key (App ID) and Secret Key are required.',
      });
      return;
    }

    const probe = await cashfreeRequest('GET', '/orders/__KZ_PING_CHECK__');
    store.cashfree.lastVerifiedAt = new Date().toISOString();
    if (probe.status === 404 || probe.ok) {
      store.cashfree.lastVerifyStatus = `Connected (${cf.env.toUpperCase()})`;
      saveStore(store);
      broadcastGatewayUpdate();
      res.json({
        ok: true,
        status: cf.env,
        message: `Cashfree ${cf.env.toUpperCase()} API Key & Secret Key verified!`,
        settings: getAdminCashfreePayload(),
      });
      return;
    }

    store.cashfree.lastVerifyStatus = `Auth Failed (${probe.status || 'ERR'})`;
    saveStore(store);
    broadcastGatewayUpdate();
    res.status(400).json({
      ok: false,
      error: probe.message || `Cashfree API rejected keys (HTTP ${probe.status})`,
      settings: getAdminCashfreePayload(),
    });
  });

  app.get('/api/admin/pixel', requireAdmin, (_req, res) => {
    res.json(getAdminPixelPayload());
  });

  app.put('/api/admin/pixel', requireAdmin, (req, res) => {
    const body = req.body || {};
    const rawId = typeof body.pixelId === 'string' ? body.pixelId.trim() : store.pixel.pixelId;
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : store.pixel.enabled;

    if (rawId && !/^\d{10,22}$/.test(rawId)) {
      res.status(400).json({ error: 'Facebook Pixel ID must be a 10 to 22 digit number.' });
      return;
    }

    store.pixel = {
      enabled,
      pixelId: rawId,
      updatedAt: new Date().toISOString(),
    };

    saveStore(store);
    broadcastGatewayUpdate();
    res.json(getAdminPixelPayload());
  });

  app.get('/api/admin/orders', requireAdmin, (_req, res) => {
    res.json({ orders: store.orders });
  });

  app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    const allowedStatuses = [
      'Awaiting Cashfree Payment',
      'Awaiting UPI Payment',
      'Confirmed · Preparing Shipment (Est. 3-5 days)',
      'Packed · Ready for Pickup',
      'Shipped · In Transit',
      'Out for Delivery',
      'Delivered',
      'Cancelled',
    ];
    if (!allowedStatuses.includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid order status value' });
      return;
    }
    const order = store.orders.find((o) => o.id === id || o.ref === id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    order.status = nextStatus;
    order.updatedAt = new Date().toISOString();
    saveStore(store);
    broadcastOrderEvent('order:status_changed', order);
    res.json({ order });
  });

  app.post('/api/admin/orders/:id/sync-payment', requireAdmin, async (req, res) => {
    const id = req.params.id;
    const order = store.orders.find((o) => o.id === id || o.ref === id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const cfStatus = await verifyCashfreeOrder(order.ref);
    if (cfStatus === 'UNKNOWN' || cfStatus === 'INVALID') {
      res.status(502).json({ error: 'Could not sync with Cashfree API' });
      return;
    }
    syncOrderStatus(order, cfStatus);
    saveStore(store);
    broadcastOrderEvent('payment:updated', order);
    res.json({ order, cfStatus });
  });

  app.get('/api/admin/chats', requireAdmin, (_req, res) => {
    res.json({ messages: store.chats });
  });

  app.post('/api/admin/chats/reply', requireAdmin, (req, res) => {
    const phone = String(req.body?.phone || '').replace(/\D+/g, '').slice(-10);
    const bodyText = String(req.body?.body || '').trim().slice(0, 1000);
    if (!/^[6-9]\d{9}$/.test(phone) || !bodyText) {
      res.status(400).json({ error: 'Valid phone and reply text required' });
      return;
    }
    const existing = store.chats.find((m) => m.phone === phone);
    const msg: StoredChatMsg = {
      id: `chat_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      phone,
      customerName: existing?.customerName || 'Shopper',
      sender: 'admin',
      body: bodyText,
      createdAt: new Date().toISOString(),
    };
    store.chats.push(msg);
    if (store.chats.length > 500) store.chats.splice(0, store.chats.length - 500);
    saveStore(store);
    broadcastChatMessage(msg);
    res.json({ message: msg });
  });

  // Customer Management Summary API
  app.get('/api/admin/customers', requireAdmin, (_req, res) => {
    const map = new Map<
      string,
      {
        mobile: string;
        name: string;
        email: string;
        city: string;
        state: string;
        pin: string;
        addressLine: string;
        orderCount: number;
        paidOrderCount: number;
        totalSpent: number;
        lastOrderAt: string;
        lastOrderRef: string;
        chatCount: number;
        recentOrders: Array<{
          id: string;
          ref: string;
          date: string;
          status: string;
          paymentStatus: 'PENDING' | 'PAID' | 'FAILED';
          total: number;
          itemCount: number;
        }>;
      }
    >();

    for (const o of store.orders) {
      const mobile = String(o.address?.number || '').replace(/\D+/g, '').slice(-10);
      if (!mobile) continue;
      const fullName =
        String(o.address?.name || `${o.address?.fname || ''} ${o.address?.lname || ''}`.trim() || 'Shopper').trim();
      const addrLine = [o.address?.flat, o.address?.area, o.address?.landmark].filter(Boolean).join(', ');
      const existing = map.get(mobile);
      const isPaid = o.paymentStatus === 'PAID';
      const itemCount = Array.isArray(o.items) ? o.items.reduce((s, it) => s + Number(it.qty || 1), 0) : 1;
      const ordSummary = {
        id: o.id,
        ref: o.ref,
        date: o.date,
        status: o.status,
        paymentStatus: o.paymentStatus,
        total: Number(o.total || 0),
        itemCount,
      };
      if (!existing) {
        map.set(mobile, {
          mobile,
          name: fullName,
          email: String(o.address?.email || ''),
          city: String(o.address?.city || ''),
          state: String(o.address?.state || ''),
          pin: String(o.address?.pin || ''),
          addressLine: addrLine,
          orderCount: 1,
          paidOrderCount: isPaid ? 1 : 0,
          totalSpent: isPaid ? Number(o.total || 0) : 0,
          lastOrderAt: o.createdAt || o.date,
          lastOrderRef: o.ref,
          chatCount: 0,
          recentOrders: [ordSummary],
        });
      } else {
        existing.orderCount += 1;
        if (isPaid) {
          existing.paidOrderCount += 1;
          existing.totalSpent += Number(o.total || 0);
        }
        if (existing.recentOrders.length < 10) {
          existing.recentOrders.push(ordSummary);
        }
        if (!existing.email && o.address?.email) existing.email = o.address.email;
      }
    }

    for (const msg of store.chats) {
      const mobile = String(msg.phone || '').replace(/\D+/g, '').slice(-10);
      if (!mobile) continue;
      const existing = map.get(mobile);
      if (existing) {
        existing.chatCount += 1;
      } else {
        map.set(mobile, {
          mobile,
          name: msg.customerName || 'Shopper',
          email: '',
          city: '',
          state: '',
          pin: '',
          addressLine: '',
          orderCount: 0,
          paidOrderCount: 0,
          totalSpent: 0,
          lastOrderAt: msg.createdAt,
          lastOrderRef: '',
          chatCount: 1,
          recentOrders: [],
        });
      }
    }

    const customers = Array.from(map.values()).sort(
      (a, b) => (Date.parse(b.lastOrderAt) || 0) - (Date.parse(a.lastOrderAt) || 0)
    );
    res.json({ customers });
  });

  // Website Settings Admin APIs
  app.get('/api/admin/site-settings', requireAdmin, (_req, res) => {
    res.json({ siteSettings: getEffectiveSiteSettings() });
  });

  app.put('/api/admin/site-settings', requireAdmin, (req, res) => {
    const body = req.body || {};
    const cur = getEffectiveSiteSettings();
    const next: StoredSiteSettings = {
      storeName:
        typeof body.storeName === 'string' && body.storeName.trim()
          ? body.storeName.trim().slice(0, 60)
          : cur.storeName,
      tagline: typeof body.tagline === 'string' ? body.tagline.trim().slice(0, 120) : cur.tagline,
      announcementText:
        typeof body.announcementText === 'string'
          ? body.announcementText.trim().slice(0, 320)
          : cur.announcementText,
      offerHeadline:
        typeof body.offerHeadline === 'string' && body.offerHeadline.trim()
          ? body.offerHeadline.trim().slice(0, 80)
          : cur.offerHeadline,
      supportEmail:
        typeof body.supportEmail === 'string' ? body.supportEmail.trim().slice(0, 120) : cur.supportEmail,
      supportPhone:
        typeof body.supportPhone === 'string' ? body.supportPhone.trim().slice(0, 32) : cur.supportPhone,
      shippingNote:
        typeof body.shippingNote === 'string' ? body.shippingNote.trim().slice(0, 200) : cur.shippingNote,
      footerCopyright:
        typeof body.footerCopyright === 'string' && body.footerCopyright.trim()
          ? body.footerCopyright.trim().slice(0, 100)
          : cur.footerCopyright,
      updatedAt: new Date().toISOString(),
    };
    store.siteSettings = next;
    saveStore(store);
    broadcastGatewayUpdate();
    res.json({ siteSettings: next });
  });

  const VALID_CATEGORY_THEMES = new Set(['yellow', 'teal', 'blush', 'coral']);

  function isSafeImageUrl(url: string): boolean {
    const u = url.trim();
    if (!u || u.length > 600 || u.includes('..')) return false;
    return u.startsWith('/assets/') || /^https?:\/\//i.test(u);
  }

  function sanitizeImageArray(rawImages: unknown, fallbackSingle?: unknown): string[] {
    const list: string[] = [];
    if (Array.isArray(rawImages)) {
      for (const item of rawImages) {
        if (typeof item === 'string' && isSafeImageUrl(item)) {
          const clean = item.trim();
          if (!list.includes(clean)) list.push(clean);
        }
        if (list.length >= 10) break;
      }
    }
    if (list.length === 0 && typeof fallbackSingle === 'string' && isSafeImageUrl(fallbackSingle)) {
      list.push(fallbackSingle.trim());
    }
    return list;
  }

  function sanitizeSizesArray(rawSizes: unknown): string[] | undefined {
    if (!Array.isArray(rawSizes)) return undefined;
    const cleaned = rawSizes
      .map((s) => String(s || '').trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 20);
    return cleaned.length > 0 ? cleaned : undefined;
  }

  function buildDescriptionBlocks(rawDesc: unknown) {
    if (typeof rawDesc !== 'string') return undefined;
    const paras = rawDesc
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 12);
    if (paras.length === 0) return undefined;
    return paras.map((text) => ({ type: 'p' as const, text: text.slice(0, 800) }));
  }

  function sanitizeCategorySlug(raw: unknown): string {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  }

  // Category Management APIs
  app.get('/api/admin/categories', requireAdmin, (_req, res) => {
    res.json({ categories: getEffectiveCategories() });
  });

  app.post('/api/admin/categories', requireAdmin, (req, res) => {
    const body = req.body || {};
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 64) : '';
    const slug = sanitizeCategorySlug(body.slug || label);
    const colorTheme = VALID_CATEGORY_THEMES.has(body.colorTheme)
      ? (body.colorTheme as StoredCategory['colorTheme'])
      : 'yellow';
    const sortOrder = Number.isFinite(Number(body.sortOrder))
      ? Math.round(Number(body.sortOrder))
      : store.categories.length + 1;
    const showOnHome = typeof body.showOnHome === 'boolean' ? body.showOnHome : true;

    if (label.length < 2 || slug.length < 2) {
      res.status(400).json({ error: 'Category label (min 2 chars) and valid slug required.' });
      return;
    }
    if (store.categories.some((c) => c.slug === slug)) {
      res.status(409).json({ error: `Category "${slug}" already exists.` });
      return;
    }
    const created: StoredCategory = {
      slug,
      label,
      colorTheme,
      sortOrder,
      showOnHome,
      hidden: false,
    };
    store.categories.push(created);
    saveStore(store);
    broadcastProductsUpdate();
    res.json({ category: created, categories: getEffectiveCategories() });
  });

  app.patch('/api/admin/categories/:slug', requireAdmin, (req, res) => {
    const slug = sanitizeCategorySlug(req.params.slug);
    const cat = store.categories.find((c) => c.slug === slug);
    if (!cat) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    const body = req.body || {};
    if (typeof body.label === 'string' && body.label.trim().length >= 2) {
      cat.label = body.label.trim().slice(0, 64);
    }
    if (VALID_CATEGORY_THEMES.has(body.colorTheme)) {
      cat.colorTheme = body.colorTheme;
    }
    if (typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder)) {
      cat.sortOrder = Math.round(body.sortOrder);
    }
    if (typeof body.showOnHome === 'boolean') {
      cat.showOnHome = body.showOnHome;
    }
    if (typeof body.hidden === 'boolean') {
      cat.hidden = body.hidden;
    }
    saveStore(store);
    broadcastProductsUpdate();
    res.json({ category: cat, categories: getEffectiveCategories() });
  });

  app.delete('/api/admin/categories/:slug', requireAdmin, (req, res) => {
    const slug = sanitizeCategorySlug(req.params.slug);
    if (store.categories.length <= 1) {
      res.status(400).json({ error: 'At least one category must remain active.' });
      return;
    }
    const idx = store.categories.findIndex((c) => c.slug === slug);
    if (idx === -1) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    const reassignRaw = sanitizeCategorySlug(req.query.reassignTo || req.body?.reassignTo);
    const fallbackCat =
      store.categories.find((c) => c.slug === reassignRaw && c.slug !== slug) ||
      store.categories.find((c) => c.slug !== slug)!;

    store.categories.splice(idx, 1);
    for (const p of store.customProducts) {
      if (p.category === slug) {
        p.category = fallbackCat.slug;
        p.categoryLabel = fallbackCat.label;
      }
    }
    for (const p of catalogRaw) {
      const ov = store.productOverrides[p.id];
      const curCat = ov?.category || p.category;
      if (curCat === slug) {
        store.productOverrides[p.id] = {
          ...(ov || {}),
          category: fallbackCat.slug,
          categoryLabel: fallbackCat.label,
        };
      }
    }
    saveStore(store);
    broadcastProductsUpdate();
    res.json({ ok: true, categories: getEffectiveCategories() });
  });

  // Server-Validated Product Image Upload (JPEG / PNG / WebP magic bytes check, max 5MB)
  app.post('/api/admin/uploads', requireAdmin, (req, res) => {
    const body = req.body || {};
    const rawData = typeof body.dataUrl === 'string'
      ? body.dataUrl
      : typeof body.dataBase64 === 'string'
        ? body.dataBase64
        : '';
    if (!rawData) {
      res.status(400).json({ error: 'Missing image payload.' });
      return;
    }

    const b64 = rawData.replace(/^data:image\/(?:jpeg|jpg|png|webp);base64,/i, '').trim();
    if (!b64 || b64.length > 7_500_000) {
      res.status(400).json({ error: 'Image must be <= 5 MB in JPEG, PNG, or WebP format.' });
      return;
    }
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 12 || buf.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Invalid or oversized image file (max 5 MB).' });
      return;
    }

    let ext = '';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      ext = 'jpg';
    } else if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      ext = 'png';
    } else if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      ext = 'webp';
    }

    if (!ext) {
      res.status(400).json({ error: 'Only real JPEG, PNG, and WebP images are allowed.' });
      return;
    }

    const fileName = `prod_${crypto.randomBytes(12).toString('hex')}.${ext}`;
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const outPath = path.resolve(UPLOADS_DIR, fileName);
    if (!outPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }
    fs.writeFileSync(outPath, buf);

    const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
    if (fs.existsSync(distAssetsDir)) {
      const distUploadsDir = path.resolve(distAssetsDir, 'uploads');
      fs.mkdirSync(distUploadsDir, { recursive: true });
      fs.writeFileSync(path.resolve(distUploadsDir, fileName), buf);
    }

    res.json({ ok: true, url: `/assets/uploads/${fileName}`, sizeBytes: buf.length });
  });

  app.get('/api/admin/products', requireAdmin, (_req, res) => {
    res.json({ products: getEffectiveProducts(), categories: getEffectiveCategories() });
  });

  app.post('/api/admin/products', requireAdmin, (req, res) => {
    const body = req.body || {};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
    const requestedCat = sanitizeCategorySlug(body.category);
    const catObj =
      store.categories.find((c) => c.slug === requestedCat) || store.categories[0] || DEFAULT_CATEGORIES[0];
    const price = Math.round(Number(body.price || 0));
    const mrp = Math.max(price, Math.round(Number(body.mrp || price)));
    const stockQty = Number.isFinite(Number(body.stockQty))
      ? Math.max(0, Math.min(100000, Math.round(Number(body.stockQty))))
      : 100;
    const inStock = typeof body.inStock === 'boolean' ? body.inStock && stockQty > 0 : stockQty > 0;
    const sku = typeof body.sku === 'string' ? body.sku.trim().slice(0, 64) : '';
    const images = sanitizeImageArray(body.images, body.image);
    const onHome = typeof body.onHome === 'boolean' ? body.onHome : true;
    const hidden = typeof body.hidden === 'boolean' ? body.hidden : false;
    const customSizes = sanitizeSizesArray(body.sizes);
    const customBlocks = buildDescriptionBlocks(body.description);

    if (title.length < 3 || price < 1 || images.length === 0) {
      res.status(400).json({
        error: 'Valid title (min 3 chars), price (>= 1), and at least 1 valid image required.',
      });
      return;
    }

    const newProduct: CatalogProduct = {
      id: `custom_${crypto.randomBytes(6).toString('hex')}`,
      title,
      category: catObj.slug,
      categoryLabel: catObj.label,
      price,
      mrp,
      stockQty,
      inStock,
      sku,
      images,
      rating: 4.9,
      reviewCount: 18,
      bars: [88, 9, 2, 1, 0],
      reviews: [
        {
          initial: 'A',
          name: 'Ananya R.',
          meta: 'Mumbai · 2 days ago',
          stars: 5,
          title: 'Lovely quality',
          body: 'Soft fabric and vibrant finish. Kids loved wearing it right away.',
        },
      ],
      sizes: customSizes || [
        '1-2 Years',
        '2-3 Years',
        '3-4 Years',
        '4-5 Years',
        '5-6 Years',
        '6-7 Years',
        '7-8 Years',
      ],
      colors: [],
      variants: [],
      descriptionBlocks: customBlocks || [
        {
          type: 'p',
          text: 'Soft, breathable cotton-rich kids outfit crafted for all-day comfort and playful style.',
        },
      ],
      onHome,
      homeOrder: 0,
      catOrder: 0,
      hidden,
      isCustom: true,
    };

    store.customProducts.unshift(newProduct);
    saveStore(store);
    broadcastProductsUpdate();
    res.json({ product: newProduct });
  });

  app.patch('/api/admin/products/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const all = getEffectiveProducts();
    const target = all.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }

    const body = req.body || {};
    const patch: Partial<CatalogProduct> = { ...(store.productOverrides[id] || {}) };

    if (typeof body.title === 'string' && body.title.trim().length >= 3) {
      patch.title = body.title.trim().slice(0, 140);
    }
    if (typeof body.price === 'number' && Number.isFinite(body.price) && body.price >= 1) {
      patch.price = Math.round(body.price);
    }
    if (typeof body.mrp === 'number' && Number.isFinite(body.mrp) && body.mrp >= 1) {
      patch.mrp = Math.max(patch.price ?? target.price, Math.round(body.mrp));
    }
    if (typeof body.stockQty === 'number' && Number.isFinite(body.stockQty)) {
      const nextStock = Math.max(0, Math.min(100000, Math.round(body.stockQty)));
      patch.stockQty = nextStock;
      if (typeof body.inStock !== 'boolean') {
        patch.inStock = nextStock > 0;
      }
    }
    if (typeof body.inStock === 'boolean') {
      patch.inStock = body.inStock;
    }
    if (typeof body.sku === 'string') {
      patch.sku = body.sku.trim().slice(0, 64);
    }
    if (typeof body.category === 'string') {
      const catSlug = sanitizeCategorySlug(body.category);
      const catObj = store.categories.find((c) => c.slug === catSlug);
      if (catObj) {
        patch.category = catObj.slug;
        patch.categoryLabel = catObj.label;
      }
    }
    if (typeof body.onHome === 'boolean') {
      patch.onHome = body.onHome;
    }
    if (typeof body.hidden === 'boolean') {
      patch.hidden = body.hidden;
    }
    if (Array.isArray(body.images)) {
      const imgs = sanitizeImageArray(body.images);
      if (imgs.length > 0) patch.images = imgs;
    } else if (typeof body.image === 'string' && body.image.trim() && isSafeImageUrl(body.image)) {
      const rest = (target.images || []).slice(1);
      patch.images = [body.image.trim(), ...rest];
    }
    const nextSizes = sanitizeSizesArray(body.sizes);
    if (nextSizes) {
      patch.sizes = nextSizes;
    }
    const nextBlocks = buildDescriptionBlocks(body.description);
    if (nextBlocks) {
      patch.descriptionBlocks = nextBlocks;
      patch.descriptionHtml = '';
    }

    store.productOverrides[id] = patch;
    saveStore(store);
    broadcastProductsUpdate();

    const updated = getEffectiveProducts().find((p) => p.id === id);
    res.json({ product: updated });
  });

  app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const customIdx = store.customProducts.findIndex((p) => p.id === id);
    if (customIdx !== -1) {
      store.customProducts.splice(customIdx, 1);
    }
    delete store.productOverrides[id];
    if (!store.deletedProductIds.includes(id)) {
      store.deletedProductIds.push(id);
    }
    saveStore(store);
    broadcastProductsUpdate();
    res.json({ ok: true, deletedId: id });
  });

  const HOSTINGER_EXPORT_DIR = path.resolve(process.cwd(), 'hostinger-export');
  const ALLOWED_EXPORT_FILES: Record<'zip' | 'sql' | 'readme', string> = {
    zip: 'kidszoon-hostinger.zip',
    sql: 'kidszoon_database.sql',
    readme: 'README_HOSTINGER.txt',
  };

  function resolveExportFile(filename: string): string | null {
    const resolved = path.resolve(HOSTINGER_EXPORT_DIR, filename);
    if (!resolved.startsWith(HOSTINGER_EXPORT_DIR + path.sep)) return null;
    return resolved;
  }

  function signExportTicket(scope: string, ttlSeconds = 1800): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const payload = `${scope}:${exp}`;
    const sig = crypto.createHmac('sha256', ENC_KEY).update(payload).digest('base64url');
    return Buffer.from(`${payload}:${sig}`, 'utf8').toString('base64url');
  }

  function verifyExportTicket(ticket: string, expectedScope: string): boolean {
    if (!ticket || !expectedScope) return false;
    try {
      const raw = Buffer.from(ticket, 'base64url').toString('utf8');
      const lastColon = raw.lastIndexOf(':');
      if (lastColon <= 0) return false;
      const payload = raw.slice(0, lastColon);
      const sig = raw.slice(lastColon + 1);
      const secondLastColon = payload.lastIndexOf(':');
      if (secondLastColon <= 0) return false;
      const scope = payload.slice(0, secondLastColon);
      const exp = Number(payload.slice(secondLastColon + 1));
      if (scope !== expectedScope || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
        return false;
      }
      const expectedSig = crypto.createHmac('sha256', ENC_KEY).update(payload).digest('base64url');
      return safeEqualString(sig, expectedSig);
    } catch {
      return false;
    }
  }

  function exportFilesExist(): boolean {
    const zipPath = resolveExportFile(ALLOWED_EXPORT_FILES.zip);
    const sqlPath = resolveExportFile(ALLOWED_EXPORT_FILES.sql);
    const readmePath = resolveExportFile(ALLOWED_EXPORT_FILES.readme);
    return Boolean(
      zipPath &&
        fs.existsSync(zipPath) &&
        sqlPath &&
        fs.existsSync(sqlPath) &&
        readmePath &&
        fs.existsSync(readmePath)
    );
  }

  let exportBuildInFlight: Promise<{ ok: boolean; error?: string }> | null = null;

  async function ensureHostingerExportBuilt(forceRebuild = false): Promise<{ ok: boolean; error?: string }> {
    if (!forceRebuild && exportFilesExist()) {
      return { ok: true };
    }
    if (exportBuildInFlight) {
      return exportBuildInFlight;
    }

    exportBuildInFlight = (async () => {
      try {
        const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
        if (!fs.existsSync(distIndex)) {
          const viteBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'vite');
          if (fs.existsSync(viteBin)) {
            execFileSync(viteBin, ['build'], { cwd: process.cwd(), stdio: 'pipe', timeout: 120000 });
          } else {
            execFileSync('npm', ['run', 'build'], { cwd: process.cwd(), stdio: 'pipe', timeout: 120000 });
          }
        }
        const buildScript = path.resolve(process.cwd(), 'scripts', 'build-hostinger-export.mjs');
        if (!fs.existsSync(buildScript)) {
          return { ok: false, error: 'Hostinger export builder script not found on server.' };
        }
        execFileSync(process.execPath, [buildScript], {
          cwd: process.cwd(),
          stdio: 'pipe',
          timeout: 120000,
        });
        if (!exportFilesExist()) {
          return { ok: false, error: 'Export files were not produced after build.' };
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to build Hostinger export package.',
        };
      } finally {
        exportBuildInFlight = null;
      }
    })();

    return exportBuildInFlight;
  }

  function buildExportStatusPayload() {
    const zipPath = resolveExportFile(ALLOWED_EXPORT_FILES.zip);
    const sqlPath = resolveExportFile(ALLOWED_EXPORT_FILES.sql);
    const readmePath = resolveExportFile(ALLOWED_EXPORT_FILES.readme);
    const zipStat = zipPath && fs.existsSync(zipPath) ? fs.statSync(zipPath) : null;
    const sqlStat = sqlPath && fs.existsSync(sqlPath) ? fs.statSync(sqlPath) : null;
    const readmeStat = readmePath && fs.existsSync(readmePath) ? fs.statSync(readmePath) : null;
    return {
      zipReady: Boolean(zipStat),
      zipSizeBytes: zipStat ? zipStat.size : 0,
      sqlReady: Boolean(sqlStat),
      sqlSizeBytes: sqlStat ? sqlStat.size : 0,
      readmeReady: Boolean(readmeStat),
      readmeSizeBytes: readmeStat ? readmeStat.size : 0,
      downloadUrls: {
        zip: zipStat ? `/api/admin/export/zip?dl=${encodeURIComponent(signExportTicket('zip'))}` : '',
        sql: sqlStat ? `/api/admin/export/sql?dl=${encodeURIComponent(signExportTicket('sql'))}` : '',
        readme: readmeStat
          ? `/api/admin/export/readme?dl=${encodeURIComponent(signExportTicket('readme'))}`
          : '',
      },
    };
  }

  app.get('/api/admin/export/status', async (_req, res) => {
    if (!exportFilesExist()) {
      await ensureHostingerExportBuilt(false);
    }
    res.json(buildExportStatusPayload());
  });

  app.post('/api/admin/export/build', async (_req, res) => {
    const result = await ensureHostingerExportBuilt(true);
    if (!result.ok) {
      res.status(500).json({ error: result.error || 'Could not build Hostinger export.' });
      return;
    }
    res.json({ ok: true, ...buildExportStatusPayload() });
  });

  interface ReadyZipEntry {
    filePath: string;
    tmpRoot: string;
    expiresAt: number;
  }
  const readyZipRegistry = new Map<string, ReadyZipEntry>();

  function cleanupExpiredReadyZips() {
    const now = Date.now();
    for (const [id, entry] of readyZipRegistry.entries()) {
      if (entry.expiresAt <= now) {
        readyZipRegistry.delete(id);
        try {
          fs.rmSync(entry.tmpRoot, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    }
  }

  app.get('/api/admin/export/ready/:id', (req, res) => {
    cleanupExpiredReadyZips();
    const id = String(req.params.id || '').trim();
    const ticket = typeof req.query.dl === 'string' ? req.query.dl.trim() : '';
    if (!id || !/^[a-f0-9]{24}$/.test(id) || !verifyExportTicket(ticket, `ready:${id}`)) {
      res.status(401).json({ error: 'Invalid or expired download link. Click Build & Download again.' });
      return;
    }

    const entry = readyZipRegistry.get(id);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Ready ZIP expired. Click Build & Download again.' });
      return;
    }

    const stat = fs.statSync(entry.filePath);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', 'attachment; filename="kidszoon-hostinger-ready.zip"');
    res.sendFile(entry.filePath);
  });

  app.get('/api/admin/export/:kind', async (req, res) => {
    const kind = String(req.params.kind || '').toLowerCase();
    if (kind !== 'zip' && kind !== 'sql' && kind !== 'readme') {
      res.status(404).json({ error: 'Invalid export type' });
      return;
    }

    if (!exportFilesExist()) {
      await ensureHostingerExportBuilt(false);
    }

    const filename = ALLOWED_EXPORT_FILES[kind];
    const resolved = resolveExportFile(filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Hostinger export file is not built yet.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.sendFile(resolved);
  });

  function toPhpSingleQuoted(val: string): string {
    const clean = String(val ?? '').replace(/[\0\r\n]/g, '');
    return "'" + clean.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
  }

  app.post('/api/admin/export/custom-zip', async (req, res) => {
    const publicHtmlDir = path.resolve(HOSTINGER_EXPORT_DIR, 'public_html');
    if (!fs.existsSync(publicHtmlDir)) {
      const buildRes = await ensureHostingerExportBuilt(false);
      if (!buildRes.ok || !fs.existsSync(publicHtmlDir)) {
        res.status(404).json({ error: buildRes.error || 'Hostinger base package is not built yet.' });
        return;
      }
    }

    const sess = await resolveAdminSessionFromRequest(req);
    const isAdmin = sess.ok;

    const body = req.body || {};
    const dbHost = typeof body.dbHost === 'string' && body.dbHost.trim() ? body.dbHost.trim() : 'localhost';
    const dbPort = typeof body.dbPort === 'string' && /^\d{2,5}$/.test(body.dbPort.trim()) ? body.dbPort.trim() : '3306';
    const dbName = typeof body.dbName === 'string' ? body.dbName.trim() : '';
    const dbUser = typeof body.dbUser === 'string' ? body.dbUser.trim() : '';
    const dbPass = typeof body.dbPass === 'string' ? body.dbPass : '';

    if (!dbName || !dbUser || !dbPass) {
      res.status(400).json({ error: 'MySQL Database Name, Username, and Password are required.' });
      return;
    }

    const rawUrl = typeof body.appUrl === 'string' ? body.appUrl.trim().replace(/\/+$/, '') : '';
    const appUrl = rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : '';

    const savedCf = isAdmin ? getEffectiveCashfree() : { appId: '', secretKey: '', env: 'production' as const };
    const cfAppId =
      typeof body.cashfreeAppId === 'string' && body.cashfreeAppId.trim()
        ? body.cashfreeAppId.trim()
        : savedCf.appId;
    const cfSecret =
      typeof body.cashfreeSecretKey === 'string' && body.cashfreeSecretKey.trim()
        ? body.cashfreeSecretKey.trim()
        : savedCf.secretKey;
    const cfEnv =
      body.cashfreeEnv === 'sandbox'
        ? 'sandbox'
        : body.cashfreeEnv === 'production'
          ? 'production'
          : savedCf.env;

    const savedPx = isAdmin ? getEffectivePixel() : { pixelId: '' };
    const pixelId = sanitizePixelId(
      typeof body.facebookPixelId === 'string' && body.facebookPixelId.trim()
        ? body.facebookPixelId.trim()
        : savedPx.pixelId
    );

    const rawAdminPass = typeof body.adminPassword === 'string' ? body.adminPassword : '';
    if (rawAdminPass && rawAdminPass.length < 6) {
      res.status(400).json({ error: 'Owner Admin Password must be at least 6 characters.' });
      return;
    }
    const adminPassHash = rawAdminPass ? hashAdminPassword(rawAdminPass) : '';

    const encKey = crypto.randomBytes(32).toString('hex');
    const configPhp = [
      '<?php',
      '/**',
      ' * KidsZoon Hostinger Ready-to-Run Configuration',
      ' * Direct HTTP access is blocked by .htaccess.',
      ' */',
      'return [',
      `    'DB_HOST' => ${toPhpSingleQuoted(dbHost)},`,
      `    'DB_PORT' => ${toPhpSingleQuoted(dbPort)},`,
      `    'DB_NAME' => ${toPhpSingleQuoted(dbName)},`,
      `    'DB_USER' => ${toPhpSingleQuoted(dbUser)},`,
      `    'DB_PASS' => ${toPhpSingleQuoted(dbPass)},`,
      `    'APP_URL' => ${toPhpSingleQuoted(appUrl)},`,
      `    'APP_ENC_KEY' => ${toPhpSingleQuoted(encKey)},`,
      `    'OWNER_ADMIN_EMAIL' => ${toPhpSingleQuoted(DEFAULT_OWNER_EMAIL)},`,
      `    'ADMIN_PASS_HASH' => ${toPhpSingleQuoted(adminPassHash)},`,
      `    'FIREBASE_PROJECT_ID' => ${toPhpSingleQuoted(FIREBASE_PROJECT_ID)},`,
      `    'FIREBASE_WEB_API_KEY' => ${toPhpSingleQuoted(FIREBASE_WEB_API_KEY)},`,
      `    'CASHFREE_APP_ID' => ${toPhpSingleQuoted(cfAppId)},`,
      `    'CASHFREE_SECRET_KEY' => ${toPhpSingleQuoted(cfSecret)},`,
      `    'CASHFREE_ENV' => ${toPhpSingleQuoted(cfEnv)},`,
      "    'SMBUPI_API_KEY' => '',",
      "    'SMBUPI_API_SECRET' => '',",
      "    'SMBUPI_WEBHOOK_SECRET' => '',",
      `    'FACEBOOK_PIXEL_ID' => ${toPhpSingleQuoted(pixelId)},`,
      '];',
      '',
    ].join('\n');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-hostinger-'));
    const tmpStage = path.join(tmpRoot, 'public_html');
    const tmpZip = path.join(tmpRoot, 'kidszoon-hostinger-ready.zip');
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    };

    try {
      fs.cpSync(publicHtmlDir, tmpStage, { recursive: true });
      fs.writeFileSync(path.join(tmpStage, 'api', 'config.php'), configPhp, 'utf8');

      const pyZipper = [
        'import os, sys, zipfile',
        'src_dir, out_zip = sys.argv[1], sys.argv[2]',
        'with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:',
        '    for root, dirs, files in os.walk(src_dir):',
        '        dirs.sort()',
        '        files.sort()',
        '        for f in files:',
        '            full = os.path.join(root, f)',
        '            rel = os.path.relpath(full, src_dir)',
        '            zf.write(full, rel)',
      ].join('\n');

      execFileSync('python3', ['-c', pyZipper, tmpStage, tmpZip]);
      const stat = fs.statSync(tmpZip);

      if (req.query.mode === 'ticket' || body.mode === 'ticket') {
        cleanupExpiredReadyZips();
        const readyId = crypto.randomBytes(12).toString('hex');
        readyZipRegistry.set(readyId, {
          filePath: tmpZip,
          tmpRoot,
          expiresAt: Date.now() + 15 * 60 * 1000,
        });
        const ticket = signExportTicket(`ready:${readyId}`, 900);
        res.json({
          ok: true,
          filename: 'kidszoon-hostinger-ready.zip',
          sizeBytes: stat.size,
          downloadUrl: `/api/admin/export/ready/${readyId}?dl=${encodeURIComponent(ticket)}`,
        });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', 'attachment; filename="kidszoon-hostinger-ready.zip"');

      const stream = fs.createReadStream(tmpZip);
      stream.on('close', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).end();
      });
      res.on('close', cleanup);
      stream.pipe(res);
    } catch {
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({ error: 'Could not generate Hostinger ready ZIP.' });
      }
    }
  });

  return app;
}
