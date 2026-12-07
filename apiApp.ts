import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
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

interface StoredAdmin {
  email: string;
  passwordHash: string;
  claimedAt: string;
}

interface StoredSmbUpi {
  enabled: boolean;
  apiKey: string;
  encryptedApiSecret: string;
  encryptedWebhookSecret?: string;
  updatedAt: string;
  lastVerifiedAt?: string;
  lastVerifyStatus?: string;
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

interface PersistentStore {
  admin: StoredAdmin | null;
  smbupi: StoredSmbUpi;
  cashfree: StoredCashfree;
  pixel: StoredPixel;
  orders: StoredOrder[];
  chats: StoredChatMsg[];
  productOverrides: Record<string, Partial<CatalogProduct>>;
  customProducts: CatalogProduct[];
}

interface RealtimeHooks {
  onGatewayUpdated?: (
    pub: ReturnType<typeof getPublicGatewayPayload>,
    adm: ReturnType<typeof getAdminCashfreePayload>,
    admSmbUpi: ReturnType<typeof getAdminSmbUpiPayload>,
    admPixel: ReturnType<typeof getAdminPixelPayload>
  ) => void;
  onOrderEvent?: (event: 'order:created' | 'payment:updated' | 'order:status_changed', order: StoredOrder) => void;
  onChatMessage?: (msg: StoredChatMsg) => void;
  onProductsUpdated?: (products: unknown[]) => void;
}

const PORT = Number(process.env.PORT || 3000);
const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT
);
const DATA_DIR = IS_SERVERLESS ? '/tmp/kidszoon-data' : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');

// Session & encryption key read from env or in-memory random fallback
const RUNTIME_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ENC_KEY = crypto.createHash('sha256').update(RUNTIME_SECRET).digest();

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

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signAdminToken(email: string): string {
  const exp = Date.now() + 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ email, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', RUNTIME_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminToken(token: string): { email: string } | null {
  try {
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expectedSig = crypto
      .createHmac('sha256', RUNTIME_SECRET)
      .update(payload)
      .digest('base64url');
    if (!safeEqualString(sig, expectedSig)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.email !== 'string' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return { email: parsed.email };
  } catch {
    return null;
  }
}

function loadStore(): PersistentStore {
  const defaultStore: PersistentStore = {
    admin: null,
    smbupi: {
      enabled: true,
      apiKey: '',
      encryptedApiSecret: '',
      encryptedWebhookSecret: '',
      updatedAt: new Date().toISOString(),
    },
    cashfree: {
      enabled: true,
      appId: '',
      encryptedSecretKey: '',
      env: process.env.CASHFREE_ENV === 'sandbox' ? 'sandbox' : 'production',
      envExplicit: false,
      updatedAt: new Date().toISOString(),
    },
    pixel: {
      enabled: true,
      pixelId: '',
      updatedAt: new Date().toISOString(),
    },
    orders: [],
    chats: [],
    productOverrides: {},
    customProducts: [],
  };
  try {
    if (!fs.existsSync(STORE_PATH)) return defaultStore;
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return {
      admin: parsed.admin || null,
      smbupi: { ...defaultStore.smbupi, ...(parsed.smbupi || {}) },
      cashfree: { ...defaultStore.cashfree, ...(parsed.cashfree || {}) },
      pixel: { ...defaultStore.pixel, ...(parsed.pixel || {}) },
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
let runtimeSmbUpiSecret = '';
let runtimeSmbUpiWebhookSecret = '';

function getEffectiveProducts(): CatalogProduct[] {
  const mergedCustom = store.customProducts.map((p) => ({
    ...p,
    ...(store.productOverrides[p.id] || {}),
    isCustom: true,
  }));
  const mergedBase = catalogRaw.map((p) => ({
    ...p,
    ...(store.productOverrides[p.id] || {}),
  }));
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

  // Admin Panel saved credentials take precedence over env defaults so Admin edits work live
  const appId = store.cashfree.appId.trim() || envAppId;
  const secretKey =
    runtimeCashfreeSecret || decryptText(store.cashfree.encryptedSecretKey) || envSecret;
  const envMode: 'sandbox' | 'production' = store.cashfree.envExplicit
    ? store.cashfree.env === 'sandbox'
      ? 'sandbox'
      : 'production'
    : process.env.CASHFREE_ENV === 'sandbox'
      ? 'sandbox'
      : process.env.CASHFREE_ENV === 'production'
        ? 'production'
        : store.cashfree.env === 'sandbox'
          ? 'sandbox'
          : 'production';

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
  const envApiKey = (process.env.SMBUPI_API_KEY || '').trim();
  const envApiSecret = (process.env.SMBUPI_API_SECRET || '').trim();
  const envWebhookSecret = (process.env.SMBUPI_WEBHOOK_SECRET || '').trim();

  // Admin Panel saved credentials take precedence over env defaults so Admin edits work live
  const apiKey = store.smbupi.apiKey.trim() || envApiKey;
  const apiSecret =
    runtimeSmbUpiSecret || decryptText(store.smbupi.encryptedApiSecret) || envApiSecret;
  const webhookSecret =
    runtimeSmbUpiWebhookSecret ||
    decryptText(store.smbupi.encryptedWebhookSecret || '') ||
    envWebhookSecret ||
    apiSecret;

  return {
    enabled: store.smbupi.enabled,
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

export function getPublicGatewayPayload() {
  const smb = getEffectiveSmbUpi();
  const cf = getEffectiveCashfree();
  const px = getEffectivePixel();
  const activeGateway: 'smbupi' | 'cashfree' =
    smb.enabled && smb.configured
      ? 'smbupi'
      : cf.enabled && cf.configured
        ? 'cashfree'
        : 'smbupi';

  return {
    activeGateway,
    smbupiEnabled: smb.enabled,
    smbupiConfigured: smb.configured,
    cashfreeEnabled: cf.enabled,
    cashfreeConfigured: cf.configured,
    cashfreeEnv: cf.env,
    facebookPixelEnabled: Boolean(px.enabled && px.pixelId),
    facebookPixelId: px.enabled ? px.pixelId : '',
  };
}

export function getAdminSmbUpiPayload() {
  const smb = getEffectiveSmbUpi();
  return {
    enabled: store.smbupi.enabled,
    apiKey: smb.apiKey,
    hasApiSecret: Boolean(smb.apiSecret),
    hasWebhookSecret: Boolean(smb.webhookSecret),
    updatedAt: store.smbupi.updatedAt,
    lastVerifiedAt: store.smbupi.lastVerifiedAt,
    lastVerifyStatus: store.smbupi.lastVerifyStatus,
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
): Promise<{ status: 'PAID' | 'PENDING' | 'FAILED' | 'UNKNOWN' | 'INVALID'; utr?: string }> {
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

  if (expectedAmount !== undefined && rawData && rawData.amount !== undefined) {
    const returnedAmount = Number(rawData.amount);
    if (Number.isFinite(returnedAmount) && Math.abs(returnedAmount - expectedAmount) > 1) {
      return { status: 'FAILED', utr };
    }
  }

  if (txStatus === 'success' || txStatus === 'paid' || txStatus === 'completed' || txStatus === 'captured') {
    return { status: 'PAID', utr };
  }
  if (
    txStatus === 'failed' ||
    txStatus === 'failure' ||
    txStatus === 'expired' ||
    txStatus === 'cancelled' ||
    txStatus === 'canceled' ||
    txStatus === 'rejected'
  ) {
    return { status: 'FAILED', utr };
  }
  if (
    txStatus === 'pending' ||
    txStatus === 'created' ||
    txStatus === 'initiated' ||
    txStatus === 'processing' ||
    txStatus === 'active'
  ) {
    return { status: 'PENDING', utr };
  }

  return { status: 'UNKNOWN', utr };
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

function computeAuthoritativeItems(
  requestedItems: Array<{ productId: string; size?: string; color?: string; qty?: number }>
) {
  if (!Array.isArray(requestedItems) || requestedItems.length === 0 || requestedItems.length > 50) {
    return null;
  }

  const normalized: StoredOrderItem[] = [];
  for (const reqItem of requestedItems) {
    if (!reqItem || typeof reqItem.productId !== 'string') return null;
    const prod = catalogMap.get(reqItem.productId);
    if (!prod) return null;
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
  const admSmbUpi = getAdminSmbUpiPayload();
  const admPixel = getAdminPixelPayload();
  realtimeHooks.onGatewayUpdated?.(pub, adm, admSmbUpi, admPixel);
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

function broadcastProductsUpdate() {
  syncCatalogMap();
  cachedSummaryCatalog = null;
  cachedFullCatalog = null;
  const visible = getEffectiveProducts().filter((p) => !p.hidden).map(toSummaryProduct);
  realtimeHooks.onProductsUpdated?.(visible);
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

function getEnvAdminCreds(): { email: string; password: string } | null {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  if (email && password) return { email, password };
  return null;
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: missing token' });
    return;
  }
  const verified = verifyAdminToken(auth.slice(7).trim());
  if (!verified) {
    res.status(401).json({ error: 'Unauthorized: invalid or expired session' });
    return;
  }
  (req as express.Request & { adminEmail?: string }).adminEmail = verified.email;
  next();
}

export function createApiApp(): express.Express {
  const app = express();

  // Normalize Netlify Function invocation paths (/.netlify/functions/api/... -> /api/...)
  app.use((req, _res, next) => {
    if (req.url.startsWith('/.netlify/functions/api')) {
      const rest = req.url.slice('/.netlify/functions/api'.length) || '/';
      req.url = rest.startsWith('/api') ? rest : `/api${rest.startsWith('/') ? rest : `/${rest}`}`;
    }
    next();
  });

  // Capture raw body for Cashfree webhook HMAC verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as http.IncomingMessage & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Public Payment Config
  app.get('/api/payments/config', (_req, res) => {
    res.json(getPublicGatewayPayload());
  });

  // Public Live Product Catalog (supports ?view=summary for fast ~25KB gzipped storefront payload)
  app.get('/api/products', (req, res) => {
    const isSummary = req.query.view === 'summary';
    if (isSummary) {
      if (!cachedSummaryCatalog) {
        const visible = getEffectiveProducts().filter((p) => !p.hidden).map(toSummaryProduct);
        cachedSummaryCatalog = buildCachedJson({ products: visible });
      }
      sendCachedJson(req, res, cachedSummaryCatalog, 'public, max-age=30, stale-while-revalidate=120');
      return;
    }
    if (!cachedFullCatalog) {
      const visible = getEffectiveProducts().filter((p) => !p.hidden);
      cachedFullCatalog = buildCachedJson({ products: visible });
    }
    sendCachedJson(req, res, cachedFullCatalog, 'public, max-age=30, stale-while-revalidate=120');
  });

  // Public Single Product Detail (full images, variants, reviews, description)
  app.get('/api/products/:id', (req, res) => {
    const id = req.params.id;
    const prod = catalogMap.get(id);
    if (!prod || prod.hidden) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    const payload = buildCachedJson({ product: prod });
    sendCachedJson(req, res, payload, 'public, max-age=60, stale-while-revalidate=300');
  });

  // Admin Status
  app.get('/api/admin/status', (_req, res) => {
    const envAdmin = getEnvAdminCreds();
    const configured = Boolean(envAdmin || store.admin);
    res.json({
      configured,
      envConfigured: Boolean(envAdmin),
      claimedEmail: store.admin?.email || envAdmin?.email || null,
    });
  });

  // First-Run Admin Claim
  app.post('/api/admin/claim', (req, res) => {
    const envAdmin = getEnvAdminCreds();
    if (envAdmin || store.admin) {
      res.status(409).json({ error: 'Admin account is already configured. Please sign in.' });
      return;
    }
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid admin email ID.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    store.admin = {
      email,
      passwordHash: hashPassword(password),
      claimedAt: new Date().toISOString(),
    };
    saveStore(store);
    res.json({ token: signAdminToken(email), admin: { email } });
  });

  // Admin Login
  app.post('/api/admin/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const envAdmin = getEnvAdminCreds();
    if (envAdmin) {
      if (safeEqualString(email, envAdmin.email) && safeEqualString(password, envAdmin.password)) {
        res.json({ token: signAdminToken(envAdmin.email), admin: { email: envAdmin.email } });
        return;
      }
      res.status(401).json({ error: 'Invalid email ID or password.' });
      return;
    }

    if (!store.admin) {
      res.status(400).json({ error: 'Admin account not set up yet.' });
      return;
    }
    if (safeEqualString(email, store.admin.email) && verifyPasswordHash(password, store.admin.passwordHash)) {
      res.json({ token: signAdminToken(store.admin.email), admin: { email: store.admin.email } });
      return;
    }
    res.status(401).json({ error: 'Invalid email ID or password.' });
  });

  // Admin SMB UPI Gateway Settings (X-API-Key + X-API-Secret)
  app.get('/api/admin/smbupi', requireAdmin, (_req, res) => {
    res.json(getAdminSmbUpiPayload());
  });

  app.put('/api/admin/smbupi', requireAdmin, (req, res) => {
    const body = req.body || {};
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : store.smbupi.apiKey;
    const apiSecret = typeof body.apiSecret === 'string' ? body.apiSecret.trim() : '';
    const webhookSecret =
      typeof body.webhookSecret === 'string' ? body.webhookSecret.trim() : '';
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : store.smbupi.enabled;

    if (enabled && !apiKey) {
      res.status(400).json({ error: 'API Key (X-API-Key) is required when activating SMB UPI.' });
      return;
    }

    store.smbupi.apiKey = apiKey;
    store.smbupi.enabled = enabled;
    store.smbupi.updatedAt = new Date().toISOString();

    if (apiSecret) {
      runtimeSmbUpiSecret = apiSecret;
      store.smbupi.encryptedApiSecret = encryptText(apiSecret);
    }
    if (webhookSecret) {
      runtimeSmbUpiWebhookSecret = webhookSecret;
      store.smbupi.encryptedWebhookSecret = encryptText(webhookSecret);
    }

    saveStore(store);
    broadcastGatewayUpdate();
    ensurePendingSyncLoop();
    res.json(getAdminSmbUpiPayload());
  });

  app.post('/api/admin/smbupi/test', requireAdmin, async (_req, res) => {
    const smb = getEffectiveSmbUpi();
    if (!smb.apiKey || !smb.apiSecret) {
      res.status(400).json({
        ok: false,
        error: 'SMB UPI API Key and API Secret are required.',
      });
      return;
    }

    const probe = await smbupiRequest('/check-status', { order_id: '__KZ_PING_CHECK__' });
    store.smbupi.lastVerifiedAt = new Date().toISOString();

    const msg = probe.message || '';
    const isOrderMissing = /order.*not.*found|not found|no order|does not exist/i.test(msg);
    const isAuthFailure =
      probe.status === 401 ||
      probe.status === 403 ||
      (!isOrderMissing && /invalid|unauthoriz|secret|api.?key|credential|forbidden|signature/i.test(msg));

    if (!isAuthFailure && probe.status !== 502 && (probe.ok || probe.status === 404 || isOrderMissing)) {
      store.smbupi.lastVerifyStatus = 'Connected (LIVE)';
      saveStore(store);
      broadcastGatewayUpdate();
      res.json({
        ok: true,
        message: 'SMB UPI API Key & API Secret verified live!',
        settings: getAdminSmbUpiPayload(),
      });
      return;
    }

    store.smbupi.lastVerifyStatus = `Auth Failed (${probe.status || 'ERR'})`;
    saveStore(store);
    broadcastGatewayUpdate();
    res.status(400).json({
      ok: false,
      error: msg || `SMB UPI rejected credentials (HTTP ${probe.status})`,
      settings: getAdminSmbUpiPayload(),
    });
  });

  // Admin Cashfree Gateway Settings (Public Key / App ID + Secret Key)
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

  // Admin Facebook Pixel Settings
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

  // Live Cashfree Connection Verification (tests x-client-id & x-client-secret)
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
    // Cashfree returns 404 (order not found) when auth credentials ARE valid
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

  // Authoritative Hosted Checkout (supports SMB UPI & Cashfree)
  app.post('/api/checkout/create-order', async (req, res) => {
    const smb = getEffectiveSmbUpi();
    const cf = getEffectiveCashfree();
    const body = req.body || {};

    const requestedGw =
      body.gateway === 'cashfree' ? 'cashfree' : body.gateway === 'smbupi' ? 'smbupi' : null;

    let selectedGateway: 'smbupi' | 'cashfree' | null = null;
    if (requestedGw === 'smbupi') {
      if (smb.enabled && smb.configured) selectedGateway = 'smbupi';
    } else if (requestedGw === 'cashfree') {
      if (cf.enabled && cf.configured) selectedGateway = 'cashfree';
    } else {
      if (smb.enabled && smb.configured) selectedGateway = 'smbupi';
      else if (cf.enabled && cf.configured) selectedGateway = 'cashfree';
    }

    if (!selectedGateway) {
      res.status(503).json({
        ok: false,
        message:
          'SMB UPI credentials are not configured on the server yet. Add SMBUPI_API_KEY and SMBUPI_API_SECRET in Secrets / Environment Variables, or configure them in /admin.',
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

    const computed = computeAuthoritativeItems(body.items);
    if (!computed || computed.total < 1) {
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

      store.orders.unshift(newOrder);
      saveStore(store);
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

    store.orders.unshift(newOrder);
    saveStore(store);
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

  // Admin Orders Management
  app.get('/api/admin/orders', requireAdmin, (_req, res) => {
    res.json({ orders: store.orders });
  });

  app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    const allowedStatuses = [
      'Awaiting UPI Payment',
      'Awaiting Cashfree Payment',
      'Payment Failed',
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
    const gw = order.paymentGateway || (order.paymentMethod === 'SMB UPI' ? 'smbupi' : 'cashfree');
    if (gw === 'smbupi') {
      const smbRes = await verifySmbUpiOrder(order.ref, order.total);
      if (smbRes.status === 'UNKNOWN' || smbRes.status === 'INVALID') {
        res.status(502).json({ error: 'Could not sync with SMB UPI API' });
        return;
      }
      applyPaymentStatus(order, smbRes.status, smbRes.utr);
      saveStore(store);
      broadcastOrderEvent('payment:updated', order);
      res.json({ order, gateway: 'smbupi', gatewayStatus: smbRes.status });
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
    res.json({ order, gateway: 'cashfree', cfStatus, gatewayStatus: cfStatus });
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

  // Admin Live Product Catalog Management
  const CATEGORY_LABELS: Record<string, string> = {
    'shirt-short': 'Shirt & Short',
    'boys-sets': 'boys-sets',
    'hoodie-set': 'Hoodie Set',
    'girls-set': 'girls-set',
  };

  function isSafeImageUrl(url: string): boolean {
    const u = url.trim();
    return u.startsWith('/assets/') || /^https?:\/\//i.test(u);
  }

  app.get('/api/admin/products', requireAdmin, (_req, res) => {
    res.json({ products: getEffectiveProducts() });
  });

  app.post('/api/admin/products', requireAdmin, (req, res) => {
    const body = req.body || {};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
    const category =
      typeof body.category === 'string' && CATEGORY_LABELS[body.category]
        ? body.category
        : 'shirt-short';
    const price = Math.round(Number(body.price || 0));
    const mrp = Math.max(price, Math.round(Number(body.mrp || price)));
    const image = typeof body.image === 'string' ? body.image.trim() : '';
    const onHome = typeof body.onHome === 'boolean' ? body.onHome : true;

    if (title.length < 3 || price < 1 || !isSafeImageUrl(image)) {
      res.status(400).json({
        error: 'Valid title (min 3 chars), price (>= 1), and image URL (/assets/... or https://...) required.',
      });
      return;
    }

    const newProduct: CatalogProduct = {
      id: `custom_${crypto.randomBytes(6).toString('hex')}`,
      title,
      category,
      categoryLabel: CATEGORY_LABELS[category],
      price,
      mrp,
      images: [image],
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
      sizes: [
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
      descriptionBlocks: [
        {
          type: 'p',
          text: 'Soft, breathable cotton-rich kids outfit crafted for all-day comfort and playful style.',
        },
      ],
      onHome,
      homeOrder: 0,
      catOrder: 0,
      hidden: false,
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
    if (typeof body.category === 'string' && CATEGORY_LABELS[body.category]) {
      patch.category = body.category;
      patch.categoryLabel = CATEGORY_LABELS[body.category];
    }
    if (typeof body.onHome === 'boolean') {
      patch.onHome = body.onHome;
    }
    if (typeof body.hidden === 'boolean') {
      patch.hidden = body.hidden;
    }
    if (typeof body.image === 'string' && body.image.trim() && isSafeImageUrl(body.image)) {
      const rest = (target.images || []).slice(1);
      patch.images = [body.image.trim(), ...rest];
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
      delete store.productOverrides[id];
    } else {
      delete store.productOverrides[id];
    }
    saveStore(store);
    broadcastProductsUpdate();
    res.json({ ok: true });
  });

  return app;
}
