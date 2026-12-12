export interface ProductVariant {
  id: string;
  size: string;
  color: string;
  price: number;
  mrp: number;
  imgs: string[];
}

export interface ProductReview {
  initial: string;
  name: string;
  meta: string;
  stars: number;
  title: string;
  body: string;
}

export interface DescriptionBlock {
  type: 'p' | 'ul';
  text?: string;
  items?: string[];
}

export interface Product {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  price: number;
  mrp: number;
  images: string[];
  rating: number;
  reviewCount: number;
  bars?: number[];
  reviews?: ProductReview[];
  sizes?: string[];
  colors?: string[];
  variants?: ProductVariant[];
  descriptionHtml?: string;
  descriptionBlocks?: DescriptionBlock[];
  onHome: boolean;
  homeOrder: number;
  catOrder: number;
  stockQty?: number;
  inStock?: boolean;
  sku?: string;
  hidden?: boolean;
  isCustom?: boolean;
}

export interface CartItem {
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

export interface CartSummary {
  items: CartItem[];
  totalQty: number;
  subtotal: number;
  discount: number;
  grandTotal: number;
  freeQty: number;
  offerRemaining: number;
}

export interface SavedAddress {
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

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED';
export type PaymentGatewayId = 'smbupi' | 'cashfree';

export interface Order {
  id: string;
  ref: string;
  date: string;
  status: string;
  paymentStatus?: PaymentStatus;
  paymentGateway?: PaymentGatewayId;
  cfOrderId?: string;
  utr?: string;
  items: CartItem[];
  subtotal: number;
  discount: number;
  total: number;
  address: SavedAddress;
  paymentMethod: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AccountUser {
  name: string;
  mobile: string;
  email?: string;
}

export type CollectionSlug = string;
export type CategoryTheme = 'yellow' | 'teal' | 'blush' | 'coral';

export interface CollectionInfo {
  slug: CollectionSlug;
  label: string;
  colorTheme: CategoryTheme;
  sortOrder?: number;
  showOnHome?: boolean;
  hidden?: boolean;
}

export interface SiteSettings {
  storeName: string;
  tagline: string;
  announcementText: string;
  offerHeadline: string;
  supportEmail: string;
  supportPhone: string;
  shippingNote: string;
  footerCopyright: string;
  updatedAt?: string;
}

export interface PublicGatewayConfig {
  activeGateway: PaymentGatewayId;
  smbupiEnabled: boolean;
  smbupiConfigured: boolean;
  cashfreeEnabled: boolean;
  cashfreeConfigured: boolean;
  cashfreeEnv: 'sandbox' | 'production';
  facebookPixelEnabled: boolean;
  facebookPixelId: string;
  siteSettings?: SiteSettings;
  backend?: string;
}

export interface AdminCashfreeSettings {
  enabled: boolean;
  appId: string;
  hasSecretKey: boolean;
  env: 'sandbox' | 'production';
  updatedAt: string;
  lastVerifiedAt?: string;
  lastVerifyStatus?: string;
}

export interface AdminPixelSettings {
  enabled: boolean;
  pixelId: string;
  updatedAt: string;
}

export interface AdminCustomerOrderSummary {
  id: string;
  ref: string;
  date: string;
  status: string;
  paymentStatus?: PaymentStatus;
  total: number;
  itemCount: number;
}

export interface AdminCustomerSummary {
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
  recentOrders: AdminCustomerOrderSummary[];
}

export interface SupportChatMessage {
  id: string;
  phone: string;
  customerName: string;
  sender: 'customer' | 'admin';
  body: string;
  createdAt: string;
}
