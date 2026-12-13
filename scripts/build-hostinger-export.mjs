import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const TEMPLATES_DIR = path.resolve(ROOT_DIR, 'hostinger-templates');
const PRODUCTS_JSON = path.resolve(ROOT_DIR, 'src', 'data', 'products.json');
const EXPORT_DIR = path.resolve(ROOT_DIR, 'hostinger-export');
const PUBLIC_HTML_DIR = path.resolve(EXPORT_DIR, 'public_html');
const ZIP_PATH = path.resolve(EXPORT_DIR, 'kidszoon-hostinger.zip');
const SQL_PATH = path.resolve(EXPORT_DIR, 'kidszoon_database.sql');
const README_OUT_PATH = path.resolve(EXPORT_DIR, 'README_HOSTINGER.txt');

function sqlEscapeString(val) {
  const s = String(val ?? '');
  return (
    "'" +
    s
      .replace(/\\/g, '\\\\')
      .replace(/\0/g, '\\0')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\x1a/g, '\\Z')
      .replace(/'/g, "\\'") +
    "'"
  );
}

function generateSqlDump(products) {
  const lines = [
    '-- KidsZoon Hostinger MySQL / MariaDB Database Dump',
    '-- Safe for Hostinger Import Data & phpMyAdmin (utf8mb4).',
    '-- You can directly edit store_settings (Cashfree, Pixel, SMB UPI) and products in phpMyAdmin.',
    '',
    'SET NAMES utf8mb4;',
    '',
    'CREATE TABLE IF NOT EXISTS `store_settings` (',
    '  `id` TINYINT UNSIGNED NOT NULL DEFAULT 1 PRIMARY KEY,',
    "  `active_gateway` VARCHAR(32) NOT NULL DEFAULT 'cashfree',",
    '  `cashfree_enabled` TINYINT(1) NOT NULL DEFAULT 1,',
    "  `cashfree_app_id` VARCHAR(255) NOT NULL DEFAULT '',",
    "  `cashfree_secret_key` VARCHAR(255) NOT NULL DEFAULT '',",
    "  `cashfree_secret_enc` VARCHAR(1024) NOT NULL DEFAULT '',",
    "  `cashfree_env` VARCHAR(16) NOT NULL DEFAULT 'production',",
    '  `cashfree_last_verified_at` DATETIME NULL DEFAULT NULL,',
    "  `cashfree_last_verify_status` VARCHAR(64) NOT NULL DEFAULT '',",
    '  `smbupi_enabled` TINYINT(1) NOT NULL DEFAULT 0,',
    "  `smbupi_api_key` VARCHAR(255) NOT NULL DEFAULT '',",
    "  `smbupi_api_secret` VARCHAR(255) NOT NULL DEFAULT '',",
    '  `facebook_pixel_enabled` TINYINT(1) NOT NULL DEFAULT 1,',
    "  `facebook_pixel_id` VARCHAR(32) NOT NULL DEFAULT '',",
    "  `admin_pass_hash` VARCHAR(255) NOT NULL DEFAULT '',",
    '  `admin_session_version` INT NOT NULL DEFAULT 1,',
    '  `categories_seeded` TINYINT(1) NOT NULL DEFAULT 1,',
    '  `site_settings_json` LONGTEXT NULL,',
    '  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;',
    '',
    'INSERT INTO `store_settings` (`id`, `active_gateway`, `cashfree_enabled`, `cashfree_app_id`, `cashfree_secret_key`, `cashfree_env`, `smbupi_enabled`, `facebook_pixel_enabled`, `facebook_pixel_id`, `admin_session_version`, `categories_seeded`)',
    "VALUES (1, 'cashfree', 1, '', '', 'production', 0, 1, '29400591869609345', 1, 1)",
    'ON DUPLICATE KEY UPDATE `id` = `id`;',
    '',
    'CREATE TABLE IF NOT EXISTS `products` (',
    '  `id` VARCHAR(80) NOT NULL PRIMARY KEY,',
    '  `title` VARCHAR(255) NOT NULL,',
    "  `category` VARCHAR(64) NOT NULL DEFAULT 'shirt-short',",
    "  `category_label` VARCHAR(64) NOT NULL DEFAULT 'Shirt & Short',",
    '  `price` INT NOT NULL DEFAULT 0,',
    '  `mrp` INT NOT NULL DEFAULT 0,',
    '  `stock_qty` INT NOT NULL DEFAULT 100,',
    '  `in_stock` TINYINT(1) NOT NULL DEFAULT 1,',
    "  `sku` VARCHAR(64) NOT NULL DEFAULT '',",
    '  `images_json` LONGTEXT NULL,',
    '  `payload_json` LONGTEXT NULL,',
    '  `on_home` TINYINT(1) NOT NULL DEFAULT 0,',
    '  `home_order` INT NOT NULL DEFAULT 0,',
    '  `cat_order` INT NOT NULL DEFAULT 0,',
    '  `hidden` TINYINT(1) NOT NULL DEFAULT 0,',
    '  `is_custom` TINYINT(1) NOT NULL DEFAULT 0,',
    '  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,',
    '  KEY `idx_hidden_sort` (`hidden`, `is_custom`, `cat_order`, `home_order`),',
    '  KEY `idx_category` (`category`)',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;',
    '',
    'CREATE TABLE IF NOT EXISTS `orders` (',
    '  `id` VARCHAR(64) NOT NULL PRIMARY KEY,',
    '  `order_ref` VARCHAR(64) NOT NULL,',
    "  `order_date` VARCHAR(32) NOT NULL DEFAULT '',",
    "  `status` VARCHAR(128) NOT NULL DEFAULT 'Awaiting Cashfree Payment',",
    "  `payment_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',",
    "  `payment_gateway` VARCHAR(16) NOT NULL DEFAULT 'cashfree',",
    "  `cf_order_id` VARCHAR(128) NOT NULL DEFAULT '',",
    "  `utr` VARCHAR(128) NOT NULL DEFAULT '',",
    '  `items_json` LONGTEXT NULL,',
    '  `subtotal` DECIMAL(12,2) NOT NULL DEFAULT 0.00,',
    '  `discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,',
    '  `total` DECIMAL(12,2) NOT NULL DEFAULT 0.00,',
    "  `customer_mobile` VARCHAR(20) NOT NULL DEFAULT '',",
    '  `address_json` TEXT NULL,',
    "  `payment_method` VARCHAR(32) NOT NULL DEFAULT 'Cashfree',",
    '  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,',
    '  UNIQUE KEY `uniq_order_ref` (`order_ref`),',
    '  KEY `idx_mobile_created` (`customer_mobile`, `created_at`),',
    '  KEY `idx_payment_created` (`payment_status`, `created_at`)',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;',
    '',
    'CREATE TABLE IF NOT EXISTS `categories` (',
    '  `slug` VARCHAR(64) NOT NULL PRIMARY KEY,',
    '  `label` VARCHAR(80) NOT NULL,',
    "  `color_theme` VARCHAR(16) NOT NULL DEFAULT 'yellow',",
    '  `sort_order` INT NOT NULL DEFAULT 0,',
    '  `show_on_home` TINYINT(1) NOT NULL DEFAULT 1,',
    '  `hidden` TINYINT(1) NOT NULL DEFAULT 0,',
    '  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,',
    '  KEY `idx_cat_sort` (`hidden`, `sort_order`)',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;',
    '',
    'INSERT IGNORE INTO `categories` (`slug`, `label`, `color_theme`, `sort_order`, `show_on_home`, `hidden`) VALUES',
    "('shirt-short', 'Shirt & Short', 'yellow', 1, 1, 0),",
    "('boys-sets', 'boys-sets', 'teal', 2, 1, 0),",
    "('hoodie-set', 'Hoodie Set', 'blush', 3, 1, 0),",
    "('girls-set', 'girls-set', 'coral', 4, 1, 0);",
    '',
    'CREATE TABLE IF NOT EXISTS `chat_messages` (',
    '  `id` VARCHAR(64) NOT NULL PRIMARY KEY,',
    '  `phone` VARCHAR(20) NOT NULL,',
    "  `customer_name` VARCHAR(80) NOT NULL DEFAULT 'Shopper',",
    "  `sender` VARCHAR(16) NOT NULL DEFAULT 'customer',",
    '  `body` TEXT NULL,',
    '  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,',
    '  KEY `idx_phone_created` (`phone`, `created_at`)',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;',
    '',
  ];

  // Use 1 row per INSERT so statements stay compact (~2-3 KB) for every MySQL importer
  for (const p of products) {
    const id = String(p.id || '').slice(0, 80);
    const title = String(p.title || 'KidsZoon Outfit').slice(0, 255);
    const category = String(p.category || 'shirt-short').slice(0, 64);
    const categoryLabel = String(p.categoryLabel || 'Shirt & Short').slice(0, 64);
    const price = Math.max(0, Math.round(Number(p.price || 0)));
    const mrp = Math.max(price, Math.round(Number(p.mrp || price)));
    const stockQty = Math.max(0, Math.round(Number(p.stockQty ?? 100)));
    const inStock = p.inStock === false || stockQty === 0 ? 0 : 1;
    const sku = String(p.sku || '').slice(0, 64);
    const imagesJson = JSON.stringify(Array.isArray(p.images) ? p.images : []);
    const payloadJson = JSON.stringify(p);
    const onHome = p.onHome ? 1 : 0;
    const homeOrder = Math.round(Number(p.homeOrder || 0));
    const catOrder = Math.round(Number(p.catOrder || 0));
    const hidden = p.hidden ? 1 : 0;
    const isCustom = p.isCustom ? 1 : 0;

    lines.push(
      `INSERT IGNORE INTO \`products\` (\`id\`, \`title\`, \`category\`, \`category_label\`, \`price\`, \`mrp\`, \`stock_qty\`, \`in_stock\`, \`sku\`, \`images_json\`, \`payload_json\`, \`on_home\`, \`home_order\`, \`cat_order\`, \`hidden\`, \`is_custom\`) VALUES (${sqlEscapeString(id)}, ${sqlEscapeString(title)}, ${sqlEscapeString(category)}, ${sqlEscapeString(categoryLabel)}, ${price}, ${mrp}, ${stockQty}, ${inStock}, ${sqlEscapeString(sku)}, ${sqlEscapeString(imagesJson)}, ${sqlEscapeString(payloadJson)}, ${onHome}, ${homeOrder}, ${catOrder}, ${hidden}, ${isCustom});`
    );
  }
  lines.push('');

  return lines.join('\n');
}

function main() {
  if (!fs.existsSync(DIST_DIR) || !fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found. Run "npm run build" before building the Hostinger export.');
  }
  if (!fs.existsSync(PRODUCTS_JSON)) {
    throw new Error('src/data/products.json not found.');
  }

  const products = JSON.parse(fs.readFileSync(PRODUCTS_JSON, 'utf8'));
  if (!Array.isArray(products)) {
    throw new Error('src/data/products.json must contain an array.');
  }

  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  fs.rmSync(PUBLIC_HTML_DIR, { recursive: true, force: true });
  fs.mkdirSync(PUBLIC_HTML_DIR, { recursive: true });

  // 1. Write kidszoon_database.sql
  const sqlContent = generateSqlDump(products);
  fs.writeFileSync(SQL_PATH, sqlContent, 'utf8');

  // 2. Populate ready-to-drop public_html/ folder
  fs.cpSync(DIST_DIR, PUBLIC_HTML_DIR, { recursive: true });
  for (const netlifyFile of ['_headers', '_redirects']) {
    const p = path.join(PUBLIC_HTML_DIR, netlifyFile);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
  fs.copyFileSync(
    path.join(TEMPLATES_DIR, 'htaccess.root'),
    path.join(PUBLIC_HTML_DIR, '.htaccess')
  );

  const apiDir = path.join(PUBLIC_HTML_DIR, 'api');
  fs.mkdirSync(apiDir, { recursive: true });
  fs.copyFileSync(path.join(TEMPLATES_DIR, 'index.php'), path.join(apiDir, 'index.php'));
  fs.copyFileSync(
    path.join(TEMPLATES_DIR, 'config.example.php'),
    path.join(apiDir, 'config.example.php')
  );
  fs.copyFileSync(path.join(TEMPLATES_DIR, 'api.htaccess'), path.join(apiDir, '.htaccess'));
  fs.copyFileSync(
    path.join(TEMPLATES_DIR, 'README_HOSTINGER.txt'),
    path.join(PUBLIC_HTML_DIR, 'README_HOSTINGER.txt')
  );
  fs.copyFileSync(path.join(TEMPLATES_DIR, 'README_HOSTINGER.txt'), README_OUT_PATH);

  // 3. Create kidszoon-hostinger.zip using Python zipfile (fixed script args, no shell interpolation)
  if (fs.existsSync(ZIP_PATH)) {
    fs.unlinkSync(ZIP_PATH);
  }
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

  execFileSync('python3', ['-c', pyZipper, PUBLIC_HTML_DIR, ZIP_PATH], {
    stdio: 'inherit',
  });

  const zipBytes = fs.statSync(ZIP_PATH).size;
  const sqlBytes = fs.statSync(SQL_PATH).size;
  console.log(
    `Hostinger export built:\n` +
      ` - Folder (drag & drop): ${PUBLIC_HTML_DIR}\n` +
      ` - ZIP: ${ZIP_PATH} (${(zipBytes / (1024 * 1024)).toFixed(2)} MB)\n` +
      ` - SQL: ${SQL_PATH} (${(sqlBytes / 1024).toFixed(1)} KB, ${products.length} products)\n` +
      ` - README: ${README_OUT_PATH}`
  );
}

main();
