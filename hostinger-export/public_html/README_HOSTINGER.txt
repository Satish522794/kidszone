====================================================================
KIDSZOON — HOSTINGER FULL-STACK DEPLOYMENT GUIDE (PHP 8 + MYSQL)
====================================================================

Included Files:
1. kidszoon_database.sql  -> MySQL database schema + full live product catalog
2. kidszoon-hostinger.zip -> Compiled frontend + PHP 8 API backend + .htaccess

STEP 1: Create MySQL Database on Hostinger
- Login to Hostinger hPanel -> Websites -> Manage -> Databases -> Management.
- Create a new MySQL Database and User (note down DB Name, Username, Password).

STEP 2: Import the SQL File
- Open phpMyAdmin for that database from Hostinger hPanel.
- Click the "Import" tab, select `kidszoon_database.sql`, and click "Import / Go".
- Verify that 4 tables appear: `store_settings`, `products`, `orders`, `chat_messages`.

STEP 3: Upload & Extract Website Files
- Open Hostinger File Manager -> `public_html/`.
- Clear any default placeholder `default.php` if present.
- Upload `kidszoon-hostinger.zip` into `public_html/` and click "Extract".
- Make sure `index.html`, `.htaccess`, `assets/`, and `api/` are directly inside `public_html/` (if extracted into a subfolder `public_html/public_html/`, move contents up one level into `public_html/`).

STEP 4: Configure API & Cashfree Keys
- Inside `public_html/api/`, rename or copy `config.example.php` to `config.php`.
- Edit `config.php` and fill in:
  * DB_NAME, DB_USER, DB_PASS
  * APP_URL (e.g. https://yourdomain.com)
  * APP_ENC_KEY (any random 32+ character string)
  * CASHFREE_APP_ID & CASHFREE_SECRET_KEY (and CASHFREE_ENV = 'production')
- Save `config.php`. Direct HTTP access to `config.php` is blocked by `.htaccess`.

STEP 5: Enable Owner Google Sign-In on Your Hostinger Domain (/admin)
- Open Firebase Console -> Authentication -> Settings -> Authorized domains.
- Click "Add domain" and enter your Hostinger domain (e.g. yourdomain.com).
- Visit `https://yourdomain.com/admin` and sign in with `kidezonewestyle1@gmail.com`.
- From `/admin` you can update Cashfree keys, test connection, view live orders, reply to customer chat in real time, edit/add products, and update Facebook Pixel ID.

Notes:
- Real-time features (live payment verification, live orders, live customer chat, live products, live Pixel updates) work automatically over Hostinger MySQL + real-time sync.
- Direct Database Updates (phpMyAdmin): You can also edit Cashfree (`cashfree_app_id`, `cashfree_secret_key`, `cashfree_env`, `cashfree_enabled`), Facebook Pixel (`facebook_pixel_enabled`, `facebook_pixel_id`), SMB UPI, or `products` rows directly in phpMyAdmin and changes go live on the storefront within seconds.
- Tip: Always use Hostinger's `Enter phpMyAdmin -> Import` tab to import `kidszoon_database.sql` for the cleanest import experience.
- Make sure PHP version in Hostinger hPanel -> Advanced -> PHP Configuration is 8.1 or 8.2+ with `pdo_mysql`, `curl`, and `openssl` enabled (enabled by default on Hostinger).

