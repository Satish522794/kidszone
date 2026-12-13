<?php
/**
 * KidsZoon Hostinger Configuration
 *
 * SETUP:
 * 1. Rename/copy this file to `config.php` inside `public_html/api/`.
 * 2. Fill in your Hostinger MySQL Database details, Cashfree keys, and a random APP_ENC_KEY.
 * 3. NEVER share `config.php` publicly. Direct HTTP access is blocked by .htaccess.
 */

return [
    // Hostinger MySQL Database Credentials (from hPanel -> Databases -> Management)
    'DB_HOST' => 'localhost',
    'DB_PORT' => '3306',
    'DB_NAME' => 'YOUR_HOSTINGER_DB_NAME',
    'DB_USER' => 'YOUR_HOSTINGER_DB_USER',
    'DB_PASS' => 'YOUR_HOSTINGER_DB_PASSWORD',

    // Your Website URL (no trailing slash, e.g. https://kidszoneshop.com)
    'APP_URL' => '',

    // Random 32+ character secret for encrypting gateway secrets stored in MySQL
    'APP_ENC_KEY' => 'CHANGE_ME_TO_A_RANDOM_64_CHAR_HEX_STRING',

    // Owner Google Account authorized to open /admin
    'OWNER_ADMIN_EMAIL' => 'kidezonewestyle1@gmail.com',

    // Optional PBKDF2/bcrypt password hash for signing into /admin without Google popup (generated automatically by /hostinger Ready-ZIP Builder)
    'ADMIN_PASS_HASH' => '',

    // Firebase Project ID & Web API key for verifying Owner Google Sign-In tokens on /admin
    'FIREBASE_PROJECT_ID' => 'gen-lang-client-0855458711',
    'FIREBASE_WEB_API_KEY' => '',

    // Cashfree Production Credentials (also editable live inside /admin)
    'CASHFREE_APP_ID' => '',
    'CASHFREE_SECRET_KEY' => '',
    'CASHFREE_ENV' => 'production', // 'production' or 'sandbox'

    // Optional SMB UPI Gateway Credentials
    'SMBUPI_API_KEY' => '',
    'SMBUPI_API_SECRET' => '',
    'SMBUPI_WEBHOOK_SECRET' => '',

    // Optional Facebook (Meta) Pixel ID (also editable live inside /admin)
    'FACEBOOK_PIXEL_ID' => '29400591869609345',
];
