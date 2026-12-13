type FbqFn = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  push?: (...args: unknown[]) => void;
  loaded?: boolean;
  version?: string;
};

declare global {
  interface Window {
    fbq?: FbqFn;
    _fbq?: FbqFn;
  }
}

export const DEFAULT_META_PIXEL_ID = '29400591869609345';

const initializedPixels = new Set<string>(
  typeof window !== 'undefined' && typeof window.fbq === 'function' ? [DEFAULT_META_PIXEL_ID] : []
);
let scriptInjected =
  typeof document !== 'undefined' &&
  Boolean(document.querySelector('script[src*="connect.facebook.net/en_US/fbevents.js"]'));

export function isValidPixelId(pixelId: string): boolean {
  return /^\d{10,22}$/.test(pixelId.trim());
}

function ensureFbqLoaded(): FbqFn | null {
  if (typeof window === 'undefined') return null;
  if (!window.fbq) {
    const fbq: FbqFn = function (...args: unknown[]) {
      if (fbq.callMethod) {
        fbq.callMethod(...args);
      } else {
        fbq.queue?.push(args);
      }
    };
    if (!window._fbq) window._fbq = fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    window.fbq = fbq;
  }

  if (
    !scriptInjected &&
    !document.querySelector('script[src*="connect.facebook.net/en_US/fbevents.js"]')
  ) {
    scriptInjected = true;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
  }

  return window.fbq;
}

export function syncFacebookPixel(enabled: boolean, pixelId: string): boolean {
  const cleanId = pixelId.trim();
  if (!enabled || !isValidPixelId(cleanId)) return false;
  const fbq = ensureFbqLoaded();
  if (!fbq) return false;
  if (!initializedPixels.has(cleanId)) {
    fbq('init', cleanId);
    initializedPixels.add(cleanId);
  }
  return true;
}

export function trackPixelPageView(enabled: boolean, pixelId: string): void {
  const cleanId = pixelId.trim();
  if (!syncFacebookPixel(enabled, cleanId)) return;
  window.fbq?.('trackSingle', cleanId, 'PageView');
}

export function trackPixelEvent(
  enabled: boolean,
  pixelId: string,
  event: 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase',
  params?: Record<string, unknown>,
  dedupeKey?: string
): void {
  const cleanId = pixelId.trim();
  if (!syncFacebookPixel(enabled, cleanId)) return;

  if (dedupeKey) {
    try {
      const key = `kz_fbp_${cleanId}_${dedupeKey}`;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      // ignore storage errors
    }
  }

  window.fbq?.('trackSingle', cleanId, event, params || {});
}
