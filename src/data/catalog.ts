import productsData from './products-summary.json';
import { CollectionInfo, Product } from '../types';

export const PRODUCTS: Product[] = productsData as Product[];

export function toThumbUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('/assets/products/')) {
    return url.replace('/assets/products/', '/assets/products-thumb/');
  }
  return url;
}

export const COLLECTIONS: CollectionInfo[] = [
  { slug: 'shirt-short', label: 'Shirt & Short', colorTheme: 'yellow' },
  { slug: 'boys-sets', label: 'Boys Sets', colorTheme: 'teal' },
  { slug: 'hoodie-set', label: 'Hoodie Set', colorTheme: 'blush' },
  { slug: 'girls-set', label: 'Girls Sets', colorTheme: 'coral' },
];

export function formatCategoryLabel(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return 'Kids Wear';
  const map: Record<string, string> = {
    'boys-sets': 'Boys Sets',
    'boys-set': 'Boys Sets',
    'girls-set': 'Girls Sets',
    'girls-sets': 'Girls Sets',
    'shirt-short': 'Shirt & Short',
    'hoodie-set': 'Hoodie Set',
  };
  const key = s.toLowerCase();
  if (map[key]) return map[key];
  if (s.includes('-') && s === s.toLowerCase()) {
    return s
      .split('-')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return s;
}

export const HERO_BANNERS = [
  {
    src: '/assets/theme/img/summer-styles.webp',
    alt: 'Summer Style for Little Stars — Buy 3 Get 1 FREE',
    href: '/category/shirt-short',
  },
  {
    src: '/assets/theme/img/boys-arrivals.webp',
    alt: 'New Arrivals for Boys — Explore Collection',
    href: '/category/boys-sets',
  },
  {
    src: '/assets/theme/img/cozy-coords.webp',
    alt: 'Cozy Co-ords, Big Smiles — Shop Co-ords',
    href: '/category/hoodie-set',
  },
];

export const KIDS_SIZES = [
  '3-6 Months',
  '6-12 Months',
  '1-2 Years',
  '2-3 Years',
  '3-4 Years',
  '4-5 Years',
  '5-6 Years',
  '6-7 Years',
  '7-8 Years',
  '8-9 Years',
  '9-10 Years',
];

export const INDIAN_STATES = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

export interface PinSuggestion {
  area: string;
  city: string;
  state: string;
}

const PIN_PREFIX_MAP: Record<string, PinSuggestion[]> = {
  '11': [
    { area: 'Connaught Place', city: 'New Delhi', state: 'Delhi' },
    { area: 'Lajpat Nagar', city: 'New Delhi', state: 'Delhi' },
  ],
  '12': [
    { area: 'DLF Phase 3', city: 'Gurugram', state: 'Haryana' },
    { area: 'Sector 14', city: 'Gurugram', state: 'Haryana' },
  ],
  '20': [
    { area: 'Sector 18', city: 'Noida', state: 'Uttar Pradesh' },
    { area: 'Indirapuram', city: 'Ghaziabad', state: 'Uttar Pradesh' },
  ],
  '30': [
    { area: 'Malviya Nagar', city: 'Jaipur', state: 'Rajasthan' },
    { area: 'Vaishali Nagar', city: 'Jaipur', state: 'Rajasthan' },
  ],
  '38': [
    { area: 'Navrangpura', city: 'Ahmedabad', state: 'Gujarat' },
    { area: 'Satellite', city: 'Ahmedabad', state: 'Gujarat' },
  ],
  '39': [
    { area: 'Adajan', city: 'Surat', state: 'Gujarat' },
    { area: 'Alkapuri', city: 'Vadodara', state: 'Gujarat' },
  ],
  '40': [
    { area: 'Andheri West', city: 'Mumbai', state: 'Maharashtra' },
    { area: 'Bandra West', city: 'Mumbai', state: 'Maharashtra' },
  ],
  '41': [
    { area: 'Kothrud', city: 'Pune', state: 'Maharashtra' },
    { area: 'Viman Nagar', city: 'Pune', state: 'Maharashtra' },
  ],
  '50': [
    { area: 'Banjara Hills', city: 'Hyderabad', state: 'Telangana' },
    { area: 'Madhapur', city: 'Hyderabad', state: 'Telangana' },
  ],
  '56': [
    { area: 'Indiranagar', city: 'Bengaluru', state: 'Karnataka' },
    { area: 'Koramangala', city: 'Bengaluru', state: 'Karnataka' },
  ],
  '60': [
    { area: 'T. Nagar', city: 'Chennai', state: 'Tamil Nadu' },
    { area: 'Anna Nagar', city: 'Chennai', state: 'Tamil Nadu' },
  ],
  '68': [
    { area: 'Edappally', city: 'Kochi', state: 'Kerala' },
    { area: 'MG Road', city: 'Ernakulam', state: 'Kerala' },
  ],
  '70': [
    { area: 'Salt Lake', city: 'Kolkata', state: 'West Bengal' },
    { area: 'Park Street', city: 'Kolkata', state: 'West Bengal' },
  ],
};

export function lookupPinSuggestions(pin: string): PinSuggestion[] {
  if (!/^[1-9][0-9]{5}$/.test(pin)) return [];
  const p2 = pin.slice(0, 2);
  if (PIN_PREFIX_MAP[p2]) return PIN_PREFIX_MAP[p2];
  const firstDigit = pin[0];
  const fallbackByRegion: Record<string, PinSuggestion> = {
    '1': { area: 'Main Market', city: 'Delhi', state: 'Delhi' },
    '2': { area: 'Gomti Nagar', city: 'Lucknow', state: 'Uttar Pradesh' },
    '3': { area: 'C-Scheme', city: 'Jaipur', state: 'Rajasthan' },
    '4': { area: 'Civil Lines', city: 'Mumbai', state: 'Maharashtra' },
    '5': { area: 'Jubilee Hills', city: 'Hyderabad', state: 'Telangana' },
    '6': { area: 'Adyar', city: 'Chennai', state: 'Tamil Nadu' },
    '7': { area: 'Ballygunge', city: 'Kolkata', state: 'West Bengal' },
    '8': { area: 'Boring Road', city: 'Patna', state: 'Bihar' },
    '9': { area: 'Sector 17', city: 'Chandigarh', state: 'Chandigarh' },
  };
  return [fallbackByRegion[firstDigit] || { area: 'Central Area', city: 'Mumbai', state: 'Maharashtra' }];
}

export const SAMPLE_REVIEWS = [
  {
    initial: 'P',
    name: 'Pooja D.',
    city: 'Hyderabad',
    time: '3 days ago',
    stars: 5,
    title: 'Highly recommend',
    body: 'Soft, breathable and looks premium. Received in 4 days.',
  },
  {
    initial: 'A',
    name: 'Anjali K.',
    city: 'Bengaluru',
    time: '1 week ago',
    stars: 4,
    title: 'Comfortable fit',
    body: 'Very comfortable for daily wear. Washed twice and it still looks new.',
  },
  {
    initial: 'S',
    name: 'Sneha P.',
    city: 'Ahmedabad',
    time: '2 weeks ago',
    stars: 4,
    title: 'Nice material',
    body: 'Good material and true colours. Size was just right.',
  },
  {
    initial: 'P',
    name: 'Priya S.',
    city: 'Mumbai',
    time: '1 month ago',
    stars: 5,
    title: 'Lovely quality',
    body: 'Fabric is soft and the stitching is neat. Fits exactly as per the size chart.',
  },
];

export function formatINR(amount: number): string {
  return '₹' + Math.round(amount).toLocaleString('en-IN');
}

export function getDiscountPercent(price: number, mrp: number): number {
  if (!mrp || mrp <= price) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}
