<?php
declare(strict_types=1);

/**
 * KidsZoon Hostinger PHP 8 + MySQL Backend Router
 * Handles all /api/* requests for storefront checkout, Cashfree, SMB UPI,
 * live products, customer support chat, and owner-only Admin endpoints.
 */

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-LiteSpeed-Cache-Control: no-cache');

// Strict CORS: allow same-origin only with credentials + CSRF header support
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$host = $_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? '';
$host = trim(explode(',', $host)[0]);
if ($origin !== '' && $host !== '') {
    $parsedOrigin = parse_url($origin);
    $originHost = ($parsedOrigin['host'] ?? '') . (isset($parsedOrigin['port']) ? ':' . $parsedOrigin['port'] : '');
    if (strcasecmp($originHost, $host) === 0) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Access-Control-Allow-Credentials: true');
        header('Vary: Origin');
        header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Admin-Token, X-CSRF-Token');
        header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Persistent fallback handler for uploaded product images across Hostinger GitHub redeployments
$earlyMethod = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$earlyPath = (string)(parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?? '/');
if ($earlyMethod === 'GET' && preg_match('#^/assets/uploads/(prod_[a-f0-9]{16,40}\.(?:jpg|jpeg|png|webp))$#i', $earlyPath, $upMatch)) {
    $upName = $upMatch[1];
    $candidates = [dirname(__DIR__) . '/assets/uploads/' . $upName];
    if (basename(dirname(__DIR__, 2)) === 'hostinger-export') {
        $candidates[] = dirname(__DIR__, 3) . '/storage/uploads/' . $upName;
    }
    foreach ($candidates as $candFile) {
        if (is_file($candFile)) {
            $ext = strtolower(pathinfo($candFile, PATHINFO_EXTENSION));
            $mime = $ext === 'png' ? 'image/png' : ($ext === 'webp' ? 'image/webp' : 'image/jpeg');
            header('Content-Type: ' . $mime, true);
            header('Cache-Control: public, max-age=31536000, immutable', true);
            header('X-Content-Type-Options: nosniff', true);
            header_remove('X-LiteSpeed-Cache-Control');
            readfile($candFile);
            exit;
        }
    }
    http_response_code(404);
    exit;
}

const CASHFREE_VERIFY_API_VERSION = '2025-01-01';
const CASHFREE_CREATE_API_VERSION = '2022-01-01';
const ADMIN_COOKIE_NAME = 'kz_admin_sess';

$configPath = __DIR__ . '/config.php';
if (!is_file($configPath) && basename(dirname(__DIR__, 2)) === 'hostinger-export') {
    $altConfig = dirname(__DIR__, 3) . '/api/config.php';
    if (is_file($altConfig)) {
        $configPath = $altConfig;
    }
}
if (!is_file($configPath)) {
    http_response_code(503);
    echo json_encode([
        'ok' => false,
        'error' => 'Backend config.php is missing. Copy api/config.example.php to api/config.php and fill in your Hostinger MySQL & Cashfree credentials.',
    ]);
    exit;
}

$cfg = require $configPath;
if (!is_array($cfg)) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Invalid api/config.php format.']);
    exit;
}

function sendJson(int $code, array $payload): void
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function getDb(array $cfg): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $host = trim((string)($cfg['DB_HOST'] ?? 'localhost'));
    $port = trim((string)($cfg['DB_PORT'] ?? '3306'));
    $name = trim((string)($cfg['DB_NAME'] ?? ''));
    $user = trim((string)($cfg['DB_USER'] ?? ''));
    $pass = (string)($cfg['DB_PASS'] ?? '');

    if ($name === '' || $name === 'YOUR_HOSTINGER_DB_NAME' || $user === '') {
        sendJson(503, ['ok' => false, 'error' => 'Database credentials are not configured in api/config.php.']);
    }

    $dsn = "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";
    try {
        $pdo = new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
    } catch (Throwable $e) {
        sendJson(503, ['ok' => false, 'error' => 'Could not connect to MySQL database.']);
    }
    return $pdo;
}

function getRawBody(): string
{
    static $raw = null;
    if ($raw === null) {
        $input = file_get_contents('php://input');
        $raw = $input === false ? '' : $input;
    }
    return $raw;
}

function getJsonBody(): array
{
    $raw = getRawBody();
    if ($raw === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function getEncKeyBytes(array $cfg): string
{
    $secret = (string)($cfg['APP_ENC_KEY'] ?? '');
    if ($secret === '' || $secret === 'CHANGE_ME_TO_A_RANDOM_64_CHAR_HEX_STRING') {
        $secret = (string)($cfg['DB_PASS'] ?? '') . '|' . (string)($cfg['FIREBASE_PROJECT_ID'] ?? 'kidszoon');
    }
    return hash('sha256', $secret, true);
}

function encryptSecret(string $plain, array $cfg): string
{
    if ($plain === '') {
        return '';
    }
    $key = getEncKeyBytes($cfg);
    $iv = random_bytes(12);
    $tag = '';
    $cipher = openssl_encrypt($plain, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, '', 16);
    if ($cipher === false) {
        return '';
    }
    return bin2hex($iv) . ':' . bin2hex($tag) . ':' . bin2hex($cipher);
}

function decryptSecret(string $payload, array $cfg): string
{
    if ($payload === '') {
        return '';
    }
    $parts = explode(':', $payload);
    if (count($parts) !== 3) {
        return '';
    }
    [$ivHex, $tagHex, $dataHex] = $parts;
    $iv = @hex2bin($ivHex);
    $tag = @hex2bin($tagHex);
    $cipher = @hex2bin($dataHex);
    if ($iv === false || $tag === false || $cipher === false) {
        return '';
    }
    $key = getEncKeyBytes($cfg);
    $plain = openssl_decrypt($cipher, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
    return $plain === false ? '' : $plain;
}

function base64UrlDecode(string $str): string
{
    $rem = strlen($str) % 4;
    if ($rem > 0) {
        $str .= str_repeat('=', 4 - $rem);
    }
    $decoded = base64_decode(strtr($str, '-_', '+/'), true);
    return $decoded === false ? '' : $decoded;
}

function base64UrlEncode(string $bin): string
{
    return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
}

function isHttpsRequest(): bool
{
    $https = $_SERVER['HTTPS'] ?? '';
    $xfProto = strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''));
    $xfSsl = strtolower((string)($_SERVER['HTTP_X_FORWARDED_SSL'] ?? ''));
    return ($https !== '' && strtolower($https) !== 'off') || strpos($xfProto, 'https') !== false || $xfSsl === 'on';
}

function issueAdminCookie(string $token): void
{
    $secure = isHttpsRequest();
    $attrs = [
        ADMIN_COOKIE_NAME . '=' . rawurlencode($token),
        'Path=/api',
        'Max-Age=43200',
        'HttpOnly',
    ];
    if ($secure) {
        $attrs[] = 'SameSite=None';
        $attrs[] = 'Secure';
        $attrs[] = 'Partitioned';
    } else {
        $attrs[] = 'SameSite=Lax';
    }
    header('Set-Cookie: ' . implode('; ', $attrs), false);
}

function clearAdminCookie(): void
{
    $secure = isHttpsRequest();
    $attrs = [
        ADMIN_COOKIE_NAME . '=',
        'Path=/api',
        'Max-Age=0',
        'HttpOnly',
    ];
    if ($secure) {
        $attrs[] = 'SameSite=None';
        $attrs[] = 'Secure';
        $attrs[] = 'Partitioned';
    } else {
        $attrs[] = 'SameSite=Lax';
    }
    header('Set-Cookie: ' . implode('; ', $attrs), false);
}

function verifySameOriginHeader(): bool
{
    $rawHost = (string)($_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? '');
    $hostHdr = strtolower(trim(explode(',', $rawHost)[0]));
    if ($hostHdr === '') {
        return true;
    }
    $origin = trim((string)($_SERVER['HTTP_ORIGIN'] ?? ''));
    if ($origin !== '') {
        $parsed = parse_url($origin);
        if (!is_array($parsed) || empty($parsed['host'])) {
            return false;
        }
        $oHost = strtolower((string)$parsed['host'] . (isset($parsed['port']) ? ':' . $parsed['port'] : ''));
        return strcasecmp($oHost, $hostHdr) === 0;
    }
    $referer = trim((string)($_SERVER['HTTP_REFERER'] ?? ''));
    if ($referer !== '') {
        $parsed = parse_url($referer);
        if (!is_array($parsed) || empty($parsed['host'])) {
            return false;
        }
        $rHost = strtolower((string)$parsed['host'] . (isset($parsed['port']) ? ':' . $parsed['port'] : ''));
        return strcasecmp($rHost, $hostHdr) === 0;
    }
    return true;
}

function getRevokedJtiPath(): string
{
    return rtrim(sys_get_temp_dir(), '/\\') . '/kz_revoked_jtis.json';
}

function loadRevokedJtis(): array
{
    $path = getRevokedJtiPath();
    if (!is_file($path)) {
        return [];
    }
    $raw = @file_get_contents($path);
    $decoded = $raw ? json_decode($raw, true) : null;
    if (!is_array($decoded)) {
        return [];
    }
    $now = time();
    $clean = [];
    foreach ($decoded as $jti => $exp) {
        if (is_string($jti) && is_numeric($exp) && (int)$exp > $now) {
            $clean[$jti] = (int)$exp;
        }
    }
    return $clean;
}

function isJtiRevoked(string $jti): bool
{
    if ($jti === '') {
        return false;
    }
    $map = loadRevokedJtis();
    return isset($map[$jti]);
}

function revokeJti(string $jti, int $exp): void
{
    if ($jti === '') {
        return;
    }
    $map = loadRevokedJtis();
    $map[$jti] = max(time() + 60, $exp);
    @file_put_contents(getRevokedJtiPath(), json_encode($map), LOCK_EX);
}

function signAdminSessionToken(string $email, array $cfg, string $authMode = 'password', int $sessionVersion = 1): array
{
    $jti = bin2hex(random_bytes(16));
    $csrf = base64UrlEncode(random_bytes(24));
    $exp = time() + 43200;
    $payload = json_encode([
        'email' => strtolower(trim($email)),
        'role' => 'owner',
        'authMode' => $authMode === 'firebase' ? 'firebase' : 'password',
        'jti' => $jti,
        'ver' => max(1, $sessionVersion),
        'csrf' => $csrf,
        'exp' => $exp,
    ], JSON_UNESCAPED_SLASHES);
    $payloadB64 = base64UrlEncode((string)$payload);
    $sig = hash_hmac('sha256', $payloadB64, getEncKeyBytes($cfg), true);
    return [
        'token' => 'kzadm.v2.' . $payloadB64 . '.' . base64UrlEncode($sig),
        'csrf' => $csrf,
        'jti' => $jti,
        'exp' => $exp,
    ];
}

function verifyAdminSessionToken(string $token, array $cfg, int $minVersion = 1): ?array
{
    $parts = explode('.', $token);
    if (count($parts) !== 4 || $parts[0] !== 'kzadm' || !in_array($parts[1], ['v1', 'v2'], true)) {
        return null;
    }
    [, $verTag, $payloadB64, $sigB64] = $parts;
    $sig = base64UrlDecode($sigB64);
    if ($sig === '') {
        return null;
    }
    $expected = hash_hmac('sha256', $payloadB64, getEncKeyBytes($cfg), true);
    if (!hash_equals($expected, $sig)) {
        return null;
    }
    $payload = json_decode(base64UrlDecode($payloadB64), true);
    if (!is_array($payload)) {
        return null;
    }
    $ownerEmail = strtolower(trim((string)($cfg['OWNER_ADMIN_EMAIL'] ?? 'kidezonewestyle1@gmail.com')));
    $email = strtolower(trim((string)($payload['email'] ?? '')));
    if (($payload['role'] ?? '') !== 'owner' || $email === '' || !hash_equals($ownerEmail, $email)) {
        return null;
    }
    if (!isset($payload['exp']) || (int)$payload['exp'] <= time()) {
        return null;
    }
    $jti = (string)($payload['jti'] ?? '');
    $ver = (int)($payload['ver'] ?? 1);
    $csrf = (string)($payload['csrf'] ?? '');
    if ($verTag === 'v2') {
        if ($jti === '' || $csrf === '' || $ver < $minVersion || isJtiRevoked($jti)) {
            return null;
        }
    }
    return [
        'email' => $email,
        'authMode' => ($payload['authMode'] ?? '') === 'firebase' ? 'firebase' : 'password',
        'jti' => $jti,
        'ver' => $ver,
        'csrf' => $csrf,
        'exp' => (int)$payload['exp'],
    ];
}

function hashAdminPassword(string $password): string
{
    if (defined('PASSWORD_ARGON2ID')) {
        $h = @password_hash($password, PASSWORD_ARGON2ID);
        if (is_string($h) && $h !== '') {
            return $h;
        }
    }
    $h = password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);
    if (!is_string($h) || $h === '') {
        sendJson(500, ['error' => 'Failed to hash admin password securely.']);
    }
    return $h;
}

function verifyAdminPasswordHash(string $password, string $storedHash): bool
{
    $stored = trim($storedHash);
    if ($password === '' || $stored === '') {
        return false;
    }
    if (strpos($stored, 'pbkdf2$sha256$') === 0) {
        $parts = explode('$', $stored);
        if (count($parts) !== 5) {
            return false;
        }
        $iters = max(1000, min(500000, (int)$parts[2]));
        $salt = @hex2bin($parts[3]);
        $expectedHex = strtolower($parts[4]);
        if ($salt === false || $expectedHex === '') {
            return false;
        }
        $derivedHex = strtolower(hash_pbkdf2('sha256', $password, $salt, $iters, (int)(strlen($expectedHex) / 2) ?: 32, false));
        return hash_equals($expectedHex, $derivedHex);
    }
    if (strpos($stored, '$2y$') === 0 || strpos($stored, '$2a$') === 0 || strpos($stored, '$2b$') === 0 || strpos($stored, '$argon2') === 0) {
        return password_verify($password, $stored);
    }
    return false;
}

function getAuthorizationHeader(): string
{
    $candidates = [
        $_SERVER['HTTP_AUTHORIZATION'] ?? '',
        $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '',
    ];
    if (function_exists('apache_request_headers')) {
        $hdrs = apache_request_headers();
        if (is_array($hdrs)) {
            foreach ($hdrs as $k => $v) {
                if (strcasecmp((string)$k, 'Authorization') === 0) {
                    $candidates[] = (string)$v;
                }
            }
        }
    }
    foreach ($candidates as $val) {
        $val = trim((string)$val);
        if ($val !== '') {
            return $val;
        }
    }
    return '';
}

function getGooglePublicCerts(bool $forceRefresh = false): array
{
    $cacheFile = rtrim(sys_get_temp_dir(), '/\\') . '/kz_google_certs_cache.json';
    if (!$forceRefresh && is_file($cacheFile)) {
        $raw = @file_get_contents($cacheFile);
        $cached = $raw ? json_decode($raw, true) : null;
        if (is_array($cached) && ($cached['expiresAt'] ?? 0) > time() && !empty($cached['certs'])) {
            return $cached['certs'];
        }
    }

    $ch = curl_init('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 8,
        CURLOPT_FOLLOWLOCATION => false,
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($status !== 200 || !is_string($body)) {
        return [];
    }
    $certs = json_decode($body, true);
    if (!is_array($certs)) {
        return [];
    }
    @file_put_contents($cacheFile, json_encode([
        'expiresAt' => time() + 3600,
        'certs' => $certs,
    ]));
    return $certs;
}

function verifyTokenViaIdentityToolkit(string $token, array $cfg): ?array
{
    $apiKey = trim((string)($cfg['FIREBASE_WEB_API_KEY'] ?? ''));
    $ownerEmail = strtolower(trim((string)($cfg['OWNER_ADMIN_EMAIL'] ?? 'kidezonewestyle1@gmail.com')));
    if ($apiKey === '' || $token === '') {
        return null;
    }
    $ch = curl_init('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' . rawurlencode($apiKey));
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode(['idToken' => $token]),
        CURLOPT_TIMEOUT => 6,
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($status !== 200 || !is_string($body)) {
        return null;
    }
    $json = json_decode($body, true);
    $user = $json['users'][0] ?? null;
    if (!is_array($user)) {
        return null;
    }
    $email = strtolower(trim((string)($user['email'] ?? '')));
    if ($email === '' || !hash_equals($ownerEmail, $email)) {
        return null;
    }
    if (empty($user['emailVerified'])) {
        return null;
    }
    return ['email' => $email, 'authMode' => 'firebase'];
}

function verifyAdminToken(string $token, array $cfg, int $minVersion = 1): ?array
{
    if ($token === '') {
        return null;
    }
    if (strpos($token, 'kzadm.v1.') === 0 || strpos($token, 'kzadm.v2.') === 0) {
        return verifyAdminSessionToken($token, $cfg, $minVersion);
    }

    $projectId = trim((string)($cfg['FIREBASE_PROJECT_ID'] ?? ''));
    $ownerEmail = strtolower(trim((string)($cfg['OWNER_ADMIN_EMAIL'] ?? 'kidezonewestyle1@gmail.com')));
    if ($projectId === '') {
        return null;
    }

    $parts = explode('.', $token);
    if (count($parts) === 3) {
        [$headerB64, $payloadB64, $sigB64] = $parts;
        $header = json_decode(base64UrlDecode($headerB64), true);
        $payload = json_decode(base64UrlDecode($payloadB64), true);
        $sig = base64UrlDecode($sigB64);

        if (is_array($header) && is_array($payload) && $sig !== '' && ($header['alg'] ?? '') === 'RS256' && !empty($header['kid'])) {
            $now = time();
            $email = strtolower(trim((string)($payload['email'] ?? '')));
            $isGoogleProvider = (($payload['firebase']['sign_in_provider'] ?? '') === 'google.com');
            if (
                ($payload['aud'] ?? '') === $projectId &&
                ($payload['iss'] ?? '') === "https://securetoken.google.com/{$projectId}" &&
                !empty($payload['sub']) &&
                isset($payload['exp']) &&
                ((int)$payload['exp'] + 120) > $now &&
                (!empty($payload['email_verified']) || $isGoogleProvider) &&
                $email !== '' &&
                hash_equals($ownerEmail, $email)
            ) {
                $certs = getGooglePublicCerts(false);
                $certPem = $certs[(string)$header['kid']] ?? '';
                if (!is_string($certPem) || $certPem === '') {
                    $certs = getGooglePublicCerts(true);
                    $certPem = $certs[(string)$header['kid']] ?? '';
                }
                if (is_string($certPem) && $certPem !== '') {
                    $pubKey = openssl_pkey_get_public($certPem);
                    if ($pubKey !== false && openssl_verify("{$headerB64}.{$payloadB64}", $sig, $pubKey, OPENSSL_ALGO_SHA256) === 1) {
                        return ['email' => $email, 'authMode' => 'firebase', 'csrf' => '', 'jti' => '', 'ver' => 1, 'exp' => (int)$payload['exp']];
                    }
                }
            }
        }
    }

    return verifyTokenViaIdentityToolkit($token, $cfg);
}

function getSessionVersion(PDO $pdo): int
{
    try {
        $row = getSettingsRow($pdo);
        return max(1, (int)($row['admin_session_version'] ?? 1));
    } catch (Throwable $e) {
        return 1;
    }
}

function resolveAdminSession(array $cfg, PDO $pdo): array
{
    $minVersion = getSessionVersion($pdo);
    $cookieTok = trim((string)($_COOKIE[ADMIN_COOKIE_NAME] ?? ''));
    $hdr = getAuthorizationHeader();
    $headerTok = '';
    if (stripos($hdr, 'Bearer ') === 0) {
        $headerTok = trim(substr($hdr, 7));
    } elseif (!empty($_SERVER['HTTP_X_ADMIN_TOKEN'])) {
        $headerTok = trim((string)$_SERVER['HTTP_X_ADMIN_TOKEN']);
    }

    if ($cookieTok !== '') {
        $verified = verifyAdminToken($cookieTok, $cfg, $minVersion);
        if ($verified !== null) {
            return ['ok' => true, 'viaCookie' => true, 'claims' => $verified];
        }
        if ($headerTok === '') {
            return ['ok' => false, 'viaCookie' => true, 'claims' => null];
        }
    }

    if ($headerTok !== '') {
        $verified = verifyAdminToken($headerTok, $cfg, $minVersion);
        if ($verified !== null) {
            return ['ok' => true, 'viaCookie' => false, 'claims' => $verified];
        }
    }

    return ['ok' => false, 'viaCookie' => false, 'claims' => null];
}

function requireAdmin(array $cfg, PDO $pdo): array
{
    $sess = resolveAdminSession($cfg, $pdo);
    if (empty($sess['ok']) || empty($sess['claims'])) {
        sendJson(401, ['error' => 'Unauthorized: owner sign-in required']);
    }
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    $isMutating = !in_array($method, ['GET', 'HEAD', 'OPTIONS'], true);
    if ($isMutating && !empty($sess['viaCookie'])) {
        if (!verifySameOriginHeader()) {
            sendJson(403, ['error' => 'Forbidden: cross-origin admin request blocked.']);
        }
        $csrfHdr = trim((string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ''));
        $expectedCsrf = (string)($sess['claims']['csrf'] ?? '');
        if ($expectedCsrf === '' || $csrfHdr === '' || !hash_equals($expectedCsrf, $csrfHdr)) {
            sendJson(403, ['error' => 'Forbidden: invalid or missing CSRF token.']);
        }
    }
    return $sess['claims'];
}

function ensureDatabaseSchema(PDO $pdo): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;

    try {
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS `store_settings` (
              `id` TINYINT UNSIGNED NOT NULL DEFAULT 1 PRIMARY KEY,
              `active_gateway` VARCHAR(32) NOT NULL DEFAULT 'cashfree',
              `cashfree_enabled` TINYINT(1) NOT NULL DEFAULT 1,
              `cashfree_app_id` VARCHAR(255) NOT NULL DEFAULT '',
              `cashfree_secret_key` VARCHAR(255) NOT NULL DEFAULT '',
              `cashfree_secret_enc` VARCHAR(1024) NOT NULL DEFAULT '',
              `cashfree_env` VARCHAR(16) NOT NULL DEFAULT 'production',
              `cashfree_last_verified_at` DATETIME NULL DEFAULT NULL,
              `cashfree_last_verify_status` VARCHAR(64) NOT NULL DEFAULT '',
              `smbupi_enabled` TINYINT(1) NOT NULL DEFAULT 0,
              `smbupi_api_key` VARCHAR(255) NOT NULL DEFAULT '',
              `smbupi_api_secret` VARCHAR(255) NOT NULL DEFAULT '',
              `facebook_pixel_enabled` TINYINT(1) NOT NULL DEFAULT 1,
              `facebook_pixel_id` VARCHAR(32) NOT NULL DEFAULT '',
              `admin_pass_hash` VARCHAR(255) NOT NULL DEFAULT '',
              `admin_session_version` INT NOT NULL DEFAULT 1,
              `categories_seeded` TINYINT(1) NOT NULL DEFAULT 0,
              `site_settings_json` LONGTEXT NULL,
              `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS `categories` (
              `slug` VARCHAR(64) NOT NULL PRIMARY KEY,
              `label` VARCHAR(80) NOT NULL,
              `color_theme` VARCHAR(16) NOT NULL DEFAULT 'yellow',
              `sort_order` INT NOT NULL DEFAULT 0,
              `show_on_home` TINYINT(1) NOT NULL DEFAULT 1,
              `hidden` TINYINT(1) NOT NULL DEFAULT 0,
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              KEY `idx_cat_sort` (`hidden`, `sort_order`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS `products` (
              `id` VARCHAR(80) NOT NULL PRIMARY KEY,
              `title` VARCHAR(255) NOT NULL,
              `category` VARCHAR(64) NOT NULL DEFAULT 'shirt-short',
              `category_label` VARCHAR(64) NOT NULL DEFAULT 'Shirt & Short',
              `price` INT NOT NULL DEFAULT 0,
              `mrp` INT NOT NULL DEFAULT 0,
              `stock_qty` INT NOT NULL DEFAULT 100,
              `in_stock` TINYINT(1) NOT NULL DEFAULT 1,
              `sku` VARCHAR(64) NOT NULL DEFAULT '',
              `images_json` LONGTEXT NULL,
              `payload_json` LONGTEXT NULL,
              `on_home` TINYINT(1) NOT NULL DEFAULT 0,
              `home_order` INT NOT NULL DEFAULT 0,
              `cat_order` INT NOT NULL DEFAULT 0,
              `hidden` TINYINT(1) NOT NULL DEFAULT 0,
              `is_custom` TINYINT(1) NOT NULL DEFAULT 0,
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              KEY `idx_hidden_sort` (`hidden`, `is_custom`, `cat_order`, `home_order`),
              KEY `idx_category` (`category`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS `orders` (
              `id` VARCHAR(64) NOT NULL PRIMARY KEY,
              `order_ref` VARCHAR(64) NOT NULL,
              `order_date` VARCHAR(32) NOT NULL DEFAULT '',
              `status` VARCHAR(128) NOT NULL DEFAULT 'Awaiting Cashfree Payment',
              `payment_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
              `payment_gateway` VARCHAR(16) NOT NULL DEFAULT 'cashfree',
              `cf_order_id` VARCHAR(128) NOT NULL DEFAULT '',
              `utr` VARCHAR(128) NOT NULL DEFAULT '',
              `items_json` LONGTEXT NULL,
              `subtotal` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
              `discount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
              `total` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
              `customer_mobile` VARCHAR(20) NOT NULL DEFAULT '',
              `address_json` TEXT NULL,
              `payment_method` VARCHAR(32) NOT NULL DEFAULT 'Cashfree',
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              UNIQUE KEY `uniq_order_ref` (`order_ref`),
              KEY `idx_mobile_created` (`customer_mobile`, `created_at`),
              KEY `idx_payment_created` (`payment_status`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS `chat_messages` (
              `id` VARCHAR(64) NOT NULL PRIMARY KEY,
              `phone` VARCHAR(20) NOT NULL,
              `customer_name` VARCHAR(80) NOT NULL DEFAULT 'Shopper',
              `sender` VARCHAR(16) NOT NULL DEFAULT 'customer',
              `body` TEXT NULL,
              `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
              KEY `idx_phone_created` (`phone`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");

        $cols = $pdo->query('SHOW COLUMNS FROM `store_settings`')->fetchAll(PDO::FETCH_COLUMN);
        $colSet = array_flip(is_array($cols) ? $cols : []);
        if (!isset($colSet['cashfree_secret_key'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `cashfree_secret_key` VARCHAR(255) NOT NULL DEFAULT '' AFTER `cashfree_app_id`");
        }
        if (!isset($colSet['smbupi_enabled'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `smbupi_enabled` TINYINT(1) NOT NULL DEFAULT 0 AFTER `cashfree_last_verify_status`");
        }
        if (!isset($colSet['smbupi_api_key'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `smbupi_api_key` VARCHAR(255) NOT NULL DEFAULT '' AFTER `smbupi_enabled`");
        }
        if (!isset($colSet['smbupi_api_secret'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `smbupi_api_secret` VARCHAR(255) NOT NULL DEFAULT '' AFTER `smbupi_api_key`");
        }
        if (!isset($colSet['admin_pass_hash'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `admin_pass_hash` VARCHAR(255) NOT NULL DEFAULT '' AFTER `facebook_pixel_id`");
        }
        if (!isset($colSet['admin_session_version'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `admin_session_version` INT NOT NULL DEFAULT 1 AFTER `admin_pass_hash`");
        }
        if (!isset($colSet['categories_seeded'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `categories_seeded` TINYINT(1) NOT NULL DEFAULT 0 AFTER `admin_session_version`");
        }
        if (!isset($colSet['site_settings_json'])) {
            $pdo->exec("ALTER TABLE `store_settings` ADD COLUMN `site_settings_json` LONGTEXT NULL AFTER `categories_seeded`");
        }

        $pCols = $pdo->query('SHOW COLUMNS FROM `products`')->fetchAll(PDO::FETCH_COLUMN);
        $pColSet = array_flip(is_array($pCols) ? $pCols : []);
        if (!isset($pColSet['stock_qty'])) {
            $pdo->exec("ALTER TABLE `products` ADD COLUMN `stock_qty` INT NOT NULL DEFAULT 100 AFTER `mrp`");
        }
        if (!isset($pColSet['in_stock'])) {
            $pdo->exec("ALTER TABLE `products` ADD COLUMN `in_stock` TINYINT(1) NOT NULL DEFAULT 1 AFTER `stock_qty`");
        }
        if (!isset($pColSet['sku'])) {
            $pdo->exec("ALTER TABLE `products` ADD COLUMN `sku` VARCHAR(64) NOT NULL DEFAULT '' AFTER `in_stock`");
        }

        $pdo->exec("INSERT IGNORE INTO store_settings (id, active_gateway, cashfree_enabled, cashfree_env, facebook_pixel_enabled, admin_session_version, categories_seeded) VALUES (1, 'cashfree', 1, 'production', 1, 1, 0)");
        $seeded = (int)$pdo->query('SELECT categories_seeded FROM store_settings WHERE id = 1 LIMIT 1')->fetchColumn();
        if ($seeded === 0) {
            $catCount = (int)$pdo->query('SELECT COUNT(*) FROM categories')->fetchColumn();
            if ($catCount === 0) {
                $pdo->exec("
                    INSERT IGNORE INTO `categories` (`slug`, `label`, `color_theme`, `sort_order`, `show_on_home`, `hidden`) VALUES
                    ('shirt-short', 'Shirt & Short', 'yellow', 1, 1, 0),
                    ('boys-sets', 'boys-sets', 'teal', 2, 1, 0),
                    ('hoodie-set', 'Hoodie Set', 'blush', 3, 1, 0),
                    ('girls-set', 'girls-set', 'coral', 4, 1, 0)
                ");
            }
            $pdo->exec('UPDATE store_settings SET categories_seeded = 1 WHERE id = 1');
        }
    } catch (Throwable $e) {
        // Ignore schema migration errors if DB permissions are restricted; queries below will report cleanly
    }
}

function getSettingsRow(PDO $pdo): array
{
    ensureDatabaseSchema($pdo);
    $stmt = $pdo->query('SELECT * FROM store_settings WHERE id = 1 LIMIT 1');
    $row = $stmt->fetch();
    if (!$row) {
        $pdo->exec("INSERT IGNORE INTO store_settings (id, active_gateway, cashfree_enabled, cashfree_env, facebook_pixel_enabled) VALUES (1, 'cashfree', 1, 'production', 1)");
        $stmt = $pdo->query('SELECT * FROM store_settings WHERE id = 1 LIMIT 1');
        $row = $stmt->fetch() ?: [];
    }
    return $row;
}

function getEffectiveCashfree(PDO $pdo, array $cfg): array
{
    $row = getSettingsRow($pdo);
    $dbAppId = trim((string)($row['cashfree_app_id'] ?? ''));
    $dbPlainSecret = trim((string)($row['cashfree_secret_key'] ?? ''));
    $rawEnc = trim((string)($row['cashfree_secret_enc'] ?? ''));
    $dbSecret = '';
    if ($dbPlainSecret !== '') {
        $dbSecret = $dbPlainSecret;
    } elseif ($rawEnc !== '') {
        $dbSecret = decryptSecret($rawEnc, $cfg);
        // Also allow pasting a raw Cashfree key directly into cashfree_secret_enc via phpMyAdmin
        if ($dbSecret === '' && !preg_match('/^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/i', $rawEnc)) {
            $dbSecret = $rawEnc;
        }
    }
    $envAppId = trim((string)($cfg['CASHFREE_APP_ID'] ?? ''));
    $envSecret = trim((string)($cfg['CASHFREE_SECRET_KEY'] ?? ''));

    $appId = $dbAppId !== '' ? $dbAppId : $envAppId;
    $secretKey = $dbSecret !== '' ? $dbSecret : $envSecret;

    $envMode = ((string)($row['cashfree_env'] ?? '')) === 'sandbox' ? 'sandbox' : 'production';
    if (strpos($secretKey, 'cfsk_ma_prod_') === 0) {
        $envMode = 'production';
    } elseif (strpos($secretKey, 'cfsk_ma_test_') === 0) {
        $envMode = 'sandbox';
    } elseif (trim((string)($cfg['CASHFREE_ENV'] ?? '')) === 'sandbox' && $dbAppId === '') {
        $envMode = 'sandbox';
    }

    return [
        'enabled' => (bool)((int)($row['cashfree_enabled'] ?? 1)),
        'configured' => $appId !== '' && $secretKey !== '',
        'appId' => $appId,
        'secretKey' => $secretKey,
        'hasSecretKey' => $secretKey !== '',
        'env' => $envMode,
        'baseUrl' => $envMode === 'sandbox' ? 'https://sandbox.cashfree.com/pg' : 'https://api.cashfree.com/pg',
        'updatedAt' => (string)($row['updated_at'] ?? ''),
        'lastVerifiedAt' => $row['cashfree_last_verified_at'] ?? null,
        'lastVerifyStatus' => (string)($row['cashfree_last_verify_status'] ?? ''),
    ];
}

function getEffectiveSmbUpi(PDO $pdo, array $cfg): array
{
    $row = getSettingsRow($pdo);
    $dbKey = trim((string)($row['smbupi_api_key'] ?? ''));
    $dbSecret = trim((string)($row['smbupi_api_secret'] ?? ''));
    $dbEnabled = isset($row['smbupi_enabled']) ? ((int)$row['smbupi_enabled'] === 1) : null;

    $apiKey = $dbKey !== '' ? $dbKey : trim((string)($cfg['SMBUPI_API_KEY'] ?? ''));
    $apiSecret = $dbSecret !== '' ? $dbSecret : trim((string)($cfg['SMBUPI_API_SECRET'] ?? ''));
    $webhookSecret = trim((string)($cfg['SMBUPI_WEBHOOK_SECRET'] ?? '')) ?: $apiSecret;
    $configured = $apiKey !== '' && $apiSecret !== '';
    $enabled = $configured && ($dbKey !== '' ? ($dbEnabled !== false) : ($dbEnabled === null ? true : $dbEnabled));

    return [
        'enabled' => $enabled,
        'configured' => $configured,
        'apiKey' => $apiKey,
        'apiSecret' => $apiSecret,
        'webhookSecret' => $webhookSecret,
        'baseUrl' => 'https://smbupi.com/api',
    ];
}

function sanitizePixelId(string $raw): string
{
    $trimmed = trim($raw);
    return preg_match('/^\d{10,22}$/', $trimmed) ? $trimmed : '';
}

function getEffectivePixel(PDO $pdo, array $cfg): array
{
    $row = getSettingsRow($pdo);
    $dbPixel = sanitizePixelId((string)($row['facebook_pixel_id'] ?? ''));
    $envPixel = sanitizePixelId((string)($cfg['FACEBOOK_PIXEL_ID'] ?? ''));
    $pixelId = $dbPixel !== '' ? $dbPixel : $envPixel;
    $enabled = (bool)((int)($row['facebook_pixel_enabled'] ?? 0));
    return [
        'enabled' => $enabled,
        'pixelId' => $pixelId,
        'updatedAt' => (string)($row['updated_at'] ?? ''),
    ];
}

function getDefaultSiteSettings(): array
{
    return [
        'storeName' => 'KidsZoon',
        'tagline' => 'Stay vibrant together',
        'announcementText' => '🎁 Buy 3 Get 1 FREE · 🚚 Free Shipping · 💖 Easy Returns · ⭐ Loved by Happy Parents',
        'offerHeadline' => 'Buy 3 Get 1 FREE',
        'supportEmail' => 'support@kidszoon.com',
        'supportPhone' => '',
        'shippingNote' => 'Taxes included. Shipping calculated at checkout.',
        'footerCopyright' => '© 2026, KidsZoon',
        'updatedAt' => gmdate('c'),
    ];
}

function getEffectiveSiteSettings(PDO $pdo): array
{
    $row = getSettingsRow($pdo);
    $defaults = getDefaultSiteSettings();
    $raw = trim((string)($row['site_settings_json'] ?? ''));
    $parsed = $raw !== '' ? json_decode($raw, true) : null;
    if (!is_array($parsed)) {
        return $defaults;
    }
    return [
        'storeName' => substr(trim((string)($parsed['storeName'] ?? $defaults['storeName'])) ?: $defaults['storeName'], 0, 60),
        'tagline' => substr(trim((string)($parsed['tagline'] ?? $defaults['tagline'])), 0, 120),
        'announcementText' => substr(trim((string)($parsed['announcementText'] ?? $defaults['announcementText'])), 0, 320),
        'offerHeadline' => substr(trim((string)($parsed['offerHeadline'] ?? $defaults['offerHeadline'])) ?: $defaults['offerHeadline'], 0, 80),
        'supportEmail' => substr(trim((string)($parsed['supportEmail'] ?? $defaults['supportEmail'])), 0, 120),
        'supportPhone' => substr(trim((string)($parsed['supportPhone'] ?? '')), 0, 32),
        'shippingNote' => substr(trim((string)($parsed['shippingNote'] ?? $defaults['shippingNote'])), 0, 200),
        'footerCopyright' => substr(trim((string)($parsed['footerCopyright'] ?? $defaults['footerCopyright'])) ?: $defaults['footerCopyright'], 0, 100),
        'updatedAt' => (string)($parsed['updatedAt'] ?? ($row['updated_at'] ?? gmdate('c'))),
    ];
}

function getPublicGatewayPayload(PDO $pdo, array $cfg): array
{
    $row = getSettingsRow($pdo);
    $cf = getEffectiveCashfree($pdo, $cfg);
    $smb = getEffectiveSmbUpi($pdo, $cfg);
    $px = getEffectivePixel($pdo, $cfg);

    $pref = strtolower(trim((string)($row['active_gateway'] ?? 'cashfree')));
    if ($pref === 'smbupi' && $smb['enabled'] && $smb['configured']) {
        $active = 'smbupi';
    } elseif ($cf['enabled'] && $cf['configured']) {
        $active = 'cashfree';
    } elseif ($smb['enabled'] && $smb['configured']) {
        $active = 'smbupi';
    } else {
        $active = 'cashfree';
    }

    return [
        'activeGateway' => $active,
        'smbupiEnabled' => $smb['enabled'],
        'smbupiConfigured' => $smb['configured'],
        'cashfreeEnabled' => $cf['enabled'],
        'cashfreeConfigured' => $cf['configured'],
        'cashfreeEnv' => $cf['env'],
        'facebookPixelEnabled' => $px['enabled'] && $px['pixelId'] !== '',
        'facebookPixelId' => $px['enabled'] ? $px['pixelId'] : '',
        'siteSettings' => getEffectiveSiteSettings($pdo),
        'backend' => 'hostinger-mysql',
    ];
}

function validOrderId(string $id): bool
{
    return (bool)preg_match('/^[A-Za-z0-9_-]{3,50}$/', $id);
}

function cashfreeRequest(PDO $pdo, array $cfg, string $method, string $apiPath, ?array $payload = null, ?string $apiVersion = null): array
{
    $cf = getEffectiveCashfree($pdo, $cfg);
    if (!$cf['configured']) {
        return ['ok' => false, 'status' => 503, 'message' => 'Cashfree credentials are not configured.', 'data' => []];
    }

    $url = $cf['baseUrl'] . '/' . ltrim($apiPath, '/');
    $ch = curl_init($url);
    $headers = [
        'Accept: application/json',
        'Content-Type: application/json',
        'x-client-id: ' . $cf['appId'],
        'x-client-secret: ' . $cf['secretKey'],
        'x-api-version: ' . ($apiVersion ?? CASHFREE_VERIFY_API_VERSION),
        'x-request-id: kz_' . bin2hex(random_bytes(8)),
    ];

    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_TIMEOUT => 30,
    ]);
    if ($method !== 'GET') {
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload ?? new stdClass()));
    }

    $text = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if (!is_string($text)) {
        return ['ok' => false, 'status' => 502, 'message' => 'Unable to connect to Cashfree.', 'data' => []];
    }
    $json = json_decode($text, true);
    if (!is_array($json)) {
        $json = ['message' => $text];
    }
    if ($status < 200 || $status >= 300) {
        return [
            'ok' => false,
            'status' => $status ?: 502,
            'message' => !empty($json['message']) ? (string)$json['message'] : 'Cashfree request failed.',
            'data' => $json,
        ];
    }
    return ['ok' => true, 'status' => $status, 'message' => '', 'data' => $json];
}

function cashfreeRedirectUrl(array $data): string
{
    $payments = isset($data['payments']) && is_array($data['payments']) ? $data['payments'] : [];
    $nested = isset($data['data']) && is_array($data['data']) ? $data['data'] : [];
    $candidates = [
        $data['payment_link'] ?? null,
        $data['payment_url'] ?? null,
        $payments['web'] ?? null,
        $payments['redirect_url'] ?? null,
        $payments['app'] ?? null,
        $nested['url'] ?? null,
        $data['redirect_url'] ?? null,
        $data['url'] ?? null,
    ];
    foreach ($candidates as $cand) {
        if (!is_string($cand) || !preg_match('#^https?://#i', $cand)) {
            continue;
        }
        $p = parse_url($cand);
        $h = strtolower((string)($p['host'] ?? ''));
        $path = (string)($p['path'] ?? '');
        if (($h === 'api.cashfree.com' || $h === 'sandbox.cashfree.com') && preg_match('#^/pg/orders/[^/]+/payments/?$#', $path)) {
            continue;
        }
        return $cand;
    }
    return '';
}

function smbupiRequest(PDO $pdo, array $cfg, string $apiPath, array $payload): array
{
    $smb = getEffectiveSmbUpi($pdo, $cfg);
    if (!$smb['configured']) {
        return ['ok' => false, 'status' => 503, 'message' => 'SMB UPI credentials are not configured.', 'data' => []];
    }
    $url = $smb['baseUrl'] . '/' . ltrim($apiPath, '/');
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => [
            'Accept: application/json',
            'Content-Type: application/json',
            'X-API-Key: ' . $smb['apiKey'],
            'X-API-Secret: ' . $smb['apiSecret'],
        ],
        CURLOPT_POSTFIELDS => json_encode($payload),
        CURLOPT_TIMEOUT => 30,
    ]);
    $text = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if (!is_string($text)) {
        return ['ok' => false, 'status' => 502, 'message' => 'Unable to connect to SMB UPI.', 'data' => []];
    }
    $json = json_decode($text, true);
    if (!is_array($json)) {
        $json = ['message' => $text];
    }
    $outerStatus = strtolower((string)($json['status'] ?? ''));
    if ($status < 200 || $status >= 300 || $outerStatus === 'error' || $outerStatus === 'failed' || ($json['success'] ?? null) === false) {
        return [
            'ok' => false,
            'status' => $status ?: 502,
            'message' => (string)($json['message'] ?? $json['error'] ?? 'SMB UPI request failed.'),
            'data' => $json,
        ];
    }
    return ['ok' => true, 'status' => $status, 'message' => (string)($json['message'] ?? ''), 'data' => $json];
}

function verifySmbUpiOrder(PDO $pdo, array $cfg, string $orderId, ?float $expectedAmount = null): array
{
    if (!validOrderId($orderId)) {
        return ['status' => 'INVALID'];
    }
    $resp = smbupiRequest($pdo, $cfg, '/check-status', ['order_id' => $orderId]);
    if (!$resp['ok']) {
        return ['status' => 'UNKNOWN'];
    }
    $outer = $resp['data'];
    $rawData = isset($outer['data']) && is_array($outer['data']) ? $outer['data'] : [];
    $txStatus = strtolower((string)($rawData['status'] ?? $rawData['payment_status'] ?? $rawData['txn_status'] ?? $outer['payment_status'] ?? $outer['txn_status'] ?? $outer['order_status'] ?? ''));
    $utr = trim((string)($rawData['utr'] ?? $outer['utr'] ?? ''));
    $rawAmt = $rawData['amount'] ?? $outer['amount'] ?? null;
    $amount = is_numeric($rawAmt) ? (float)$rawAmt : null;

    if ($expectedAmount !== null && $amount !== null && abs($amount - $expectedAmount) > 1.0) {
        return ['status' => 'FAILED', 'utr' => $utr ?: null, 'amount' => $amount];
    }
    if (in_array($txStatus, ['success', 'paid', 'completed', 'captured'], true)) {
        return ['status' => 'PAID', 'utr' => $utr ?: null, 'amount' => $amount];
    }
    if (in_array($txStatus, ['failed', 'failure', 'expired', 'cancelled', 'canceled', 'rejected'], true)) {
        return ['status' => 'FAILED', 'utr' => $utr ?: null, 'amount' => $amount];
    }
    if (in_array($txStatus, ['pending', 'created', 'initiated', 'processing', 'active'], true)) {
        return ['status' => 'PENDING', 'utr' => $utr ?: null, 'amount' => $amount];
    }
    return ['status' => 'UNKNOWN', 'utr' => $utr ?: null, 'amount' => $amount];
}

function rowToOrder(array $row): array
{
    $items = json_decode((string)($row['items_json'] ?? '[]'), true);
    $address = json_decode((string)($row['address_json'] ?? '{}'), true);
    return [
        'id' => (string)$row['id'],
        'ref' => (string)$row['order_ref'],
        'date' => (string)$row['order_date'],
        'status' => (string)$row['status'],
        'paymentStatus' => (string)$row['payment_status'],
        'paymentGateway' => (string)$row['payment_gateway'],
        'cfOrderId' => (string)($row['cf_order_id'] ?? ''),
        'utr' => (string)($row['utr'] ?? ''),
        'items' => is_array($items) ? $items : [],
        'subtotal' => (float)$row['subtotal'],
        'discount' => (float)$row['discount'],
        'total' => (float)$row['total'],
        'address' => is_array($address) ? $address : [],
        'paymentMethod' => (string)$row['payment_method'],
        'createdAt' => gmdate('c', strtotime((string)$row['created_at']) ?: time()),
        'updatedAt' => gmdate('c', strtotime((string)$row['updated_at']) ?: time()),
    ];
}

function rowToProduct(array $row, bool $summary = false): array
{
    $payload = json_decode((string)($row['payload_json'] ?? '{}'), true);
    if (!is_array($payload)) {
        $payload = [];
    }
    $rawImages = trim((string)($row['images_json'] ?? ''));
    $images = json_decode($rawImages !== '' ? $rawImages : '[]', true);
    if (!is_array($images)) {
        // Also support pasting a single plain URL or comma-separated URLs directly in phpMyAdmin
        if ($rawImages !== '' && (strpos($rawImages, '/') === 0 || stripos($rawImages, 'http') === 0)) {
            $images = array_values(array_filter(array_map('trim', explode(',', $rawImages))));
        } else {
            $images = [];
        }
    }
    if (count($images) === 0 && !empty($payload['images']) && is_array($payload['images'])) {
        $images = $payload['images'];
    }

    $cat = (string)($row['category'] ?? 'shirt-short');
    $catMap = [
        'shirt-short' => 'Shirt & Short',
        'boys-sets' => 'boys-sets',
        'hoodie-set' => 'Hoodie Set',
        'girls-set' => 'girls-set',
    ];
    $catLabel = trim((string)($row['category_label'] ?? ''));
    if ($catLabel === '') {
        $catLabel = $catMap[$cat] ?? 'Shirt & Short';
    }

    $stockQty = isset($row['stock_qty']) ? max(0, (int)$row['stock_qty']) : (int)($payload['stockQty'] ?? 100);
    $inStockFlag = isset($row['in_stock']) ? (bool)((int)$row['in_stock']) : ($payload['inStock'] ?? true);
    $inStock = $inStockFlag && $stockQty > 0;
    $sku = trim((string)($row['sku'] ?? ($payload['sku'] ?? '')));

    $base = [
        'id' => (string)$row['id'],
        'title' => (string)$row['title'],
        'price' => (int)$row['price'],
        'mrp' => max((int)$row['price'], (int)$row['mrp']),
        'stockQty' => $stockQty,
        'inStock' => $inStock,
        'sku' => $sku,
        'category' => $cat,
        'categoryLabel' => $catLabel,
        'catOrder' => (int)$row['cat_order'],
        'onHome' => (bool)((int)$row['on_home']),
        'homeOrder' => (int)$row['home_order'],
        'images' => $summary ? array_slice($images, 0, 2) : $images,
        'rating' => (float)($payload['rating'] ?? 4.9),
        'reviewCount' => (int)($payload['reviewCount'] ?? 18),
        'sizes' => !empty($payload['sizes']) && is_array($payload['sizes'])
            ? $payload['sizes']
            : ['1-2 Years', '2-3 Years', '3-4 Years', '4-5 Years', '5-6 Years', '6-7 Years', '7-8 Years'],
        'hidden' => (bool)((int)$row['hidden']),
        'isCustom' => (bool)((int)$row['is_custom']),
    ];
    if ($summary) {
        return $base;
    }
    return array_merge($payload, $base);
}

function applyPaymentStatusToOrder(PDO $pdo, array $orderRow, string $localPaymentStatus, ?string $utr = null): array
{
    $curPayment = (string)$orderRow['payment_status'];
    $curStatus = (string)$orderRow['status'];
    $nextUtr = ($utr !== null && $utr !== '') ? $utr : (string)($orderRow['utr'] ?? '');

    if ($curPayment === 'PAID' && $localPaymentStatus !== 'PAID') {
        if ($nextUtr !== (string)($orderRow['utr'] ?? '')) {
            $stmt = $pdo->prepare('UPDATE orders SET utr = ? WHERE id = ?');
            $stmt->execute([$nextUtr, $orderRow['id']]);
        }
        $stmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1');
        $stmt->execute([$orderRow['id']]);
        return rowToOrder($stmt->fetch() ?: $orderRow);
    }

    $isAwaiting = in_array($curStatus, ['Awaiting UPI Payment', 'Awaiting Cashfree Payment', 'Payment Failed'], true);
    $nextStatus = $curStatus;
    if ($localPaymentStatus === 'PAID' && $isAwaiting) {
        $nextStatus = 'Confirmed · Preparing Shipment (Est. 3-5 days)';
    } elseif ($localPaymentStatus === 'FAILED' && in_array($curStatus, ['Awaiting UPI Payment', 'Awaiting Cashfree Payment'], true)) {
        $nextStatus = 'Payment Failed';
    }

    $stmt = $pdo->prepare('UPDATE orders SET payment_status = ?, status = ?, utr = ? WHERE id = ?');
    $stmt->execute([$localPaymentStatus, $nextStatus, $nextUtr, $orderRow['id']]);

    $stmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1');
    $stmt->execute([$orderRow['id']]);
    return rowToOrder($stmt->fetch() ?: $orderRow);
}

function getAppOrigin(array $cfg): string
{
    $configured = trim((string)($cfg['APP_URL'] ?? ''));
    if ($configured !== '') {
        return rtrim($configured, '/');
    }
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    $scheme = $https ? 'https' : 'http';
    $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
    return "{$scheme}://{$host}";
}

function sanitizeCategorySlug(string $raw): string
{
    $slug = strtolower(trim($raw));
    $slug = (string)preg_replace('/[^a-z0-9-]+/', '-', $slug);
    $slug = trim($slug, '-');
    return substr($slug, 0, 60);
}

function getEffectiveCategories(PDO $pdo, bool $visibleOnly = false): array
{
    $sql = $visibleOnly
        ? 'SELECT * FROM categories WHERE hidden = 0 ORDER BY sort_order ASC, created_at ASC'
        : 'SELECT * FROM categories ORDER BY sort_order ASC, created_at ASC';
    $rows = $pdo->query($sql)->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $theme = (string)($r['color_theme'] ?? 'yellow');
        if (!in_array($theme, ['yellow', 'teal', 'blush', 'coral'], true)) {
            $theme = 'yellow';
        }
        $out[] = [
            'slug' => (string)$r['slug'],
            'label' => (string)$r['label'],
            'colorTheme' => $theme,
            'sortOrder' => (int)$r['sort_order'],
            'showOnHome' => (bool)((int)$r['show_on_home']),
            'hidden' => (bool)((int)$r['hidden']),
        ];
    }
    return $out;
}

function isSafeImageUrl(string $url): bool
{
    $u = trim($url);
    if ($u === '' || strlen($u) > 600 || strpos($u, '..') !== false) {
        return false;
    }
    return strpos($u, '/assets/') === 0 || (bool)preg_match('#^https?://#i', $u);
}

function sanitizeImageArray($rawImages, $fallbackSingle = null): array
{
    $list = [];
    if (is_array($rawImages)) {
        foreach ($rawImages as $item) {
            if (is_string($item) && isSafeImageUrl($item)) {
                $clean = trim($item);
                if (!in_array($clean, $list, true)) {
                    $list[] = $clean;
                }
            }
            if (count($list) >= 10) {
                break;
            }
        }
    }
    if (count($list) === 0 && is_string($fallbackSingle) && isSafeImageUrl($fallbackSingle)) {
        $list[] = trim($fallbackSingle);
    }
    return $list;
}

function sanitizeSizesArray($rawSizes): ?array
{
    if (!is_array($rawSizes)) {
        return null;
    }
    $cleaned = [];
    foreach ($rawSizes as $s) {
        $val = substr(trim((string)$s), 0, 32);
        if ($val !== '' && !in_array($val, $cleaned, true)) {
            $cleaned[] = $val;
        }
        if (count($cleaned) >= 20) {
            break;
        }
    }
    return count($cleaned) > 0 ? $cleaned : null;
}

function buildDescriptionBlocks($rawDesc): ?array
{
    if (!is_string($rawDesc)) {
        return null;
    }
    $lines = preg_split('/\R+/', $rawDesc) ?: [];
    $blocks = [];
    foreach ($lines as $line) {
        $t = trim($line);
        if ($t !== '') {
            $blocks[] = ['type' => 'p', 'text' => substr($t, 0, 800)];
        }
        if (count($blocks) >= 12) {
            break;
        }
    }
    return count($blocks) > 0 ? $blocks : null;
}

// Parse normalized path (strip query string and leading /api)
$reqUri = (string)($_SERVER['REQUEST_URI'] ?? '/');
$pathOnly = (string)(parse_url($reqUri, PHP_URL_PATH) ?? '/');
if (strpos($pathOnly, '/api/') === 0) {
    $route = substr($pathOnly, 4);
} elseif ($pathOnly === '/api') {
    $route = '/';
} else {
    $route = $pathOnly;
}
$route = '/' . ltrim($route, '/');
$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));

$pdo = getDb($cfg);
ensureDatabaseSchema($pdo);

// 1. Public Payment Config
if ($method === 'GET' && $route === '/payments/config') {
    sendJson(200, getPublicGatewayPayload($pdo, $cfg));
}

// 1b. Public Categories
if ($method === 'GET' && $route === '/categories') {
    sendJson(200, ['categories' => getEffectiveCategories($pdo, true)]);
}

// 2. Public Product Catalog (includes dynamic categories & ETag revalidation)
if ($method === 'GET' && $route === '/products') {
    $isSummary = (($_GET['view'] ?? '') === 'summary');
    $visibleCats = getEffectiveCategories($pdo, true);
    $catLabelMap = [];
    foreach ($visibleCats as $c) {
        $catLabelMap[$c['slug']] = $c['label'];
    }
    $stmt = $pdo->query('SELECT * FROM products WHERE hidden = 0 ORDER BY is_custom DESC, cat_order ASC, home_order ASC');
    $rows = $stmt->fetchAll();
    $list = array_map(function ($r) use ($isSummary, $catLabelMap) {
        $p = rowToProduct($r, $isSummary);
        if (isset($catLabelMap[$p['category']])) {
            $p['categoryLabel'] = $catLabelMap[$p['category']];
        }
        return $p;
    }, $rows);
    $payload = ['products' => $list, 'categories' => $visibleCats];
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $etag = '"' . substr(sha1((string)$json), 0, 16) . '"';
    if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) {
        header('ETag: ' . $etag);
        header('Cache-Control: public, no-cache, must-revalidate');
        http_response_code(304);
        exit;
    }
    header('ETag: ' . $etag);
    header('Cache-Control: public, no-cache, must-revalidate');
    echo $json;
    exit;
}

// 3. Public Single Product Detail
if ($method === 'GET' && preg_match('#^/products/([a-zA-Z0-9_-]{1,80})$#', $route, $m)) {
    $stmt = $pdo->prepare('SELECT * FROM products WHERE id = ? AND hidden = 0 LIMIT 1');
    $stmt->execute([$m[1]]);
    $row = $stmt->fetch();
    if (!$row) {
        sendJson(404, ['error' => 'Product not found']);
    }
    $prod = rowToProduct($row, false);
    $catStmt = $pdo->prepare('SELECT label FROM categories WHERE slug = ? LIMIT 1');
    $catStmt->execute([$prod['category']]);
    $catLbl = $catStmt->fetchColumn();
    if (is_string($catLbl) && $catLbl !== '') {
        $prod['categoryLabel'] = $catLbl;
    }
    sendJson(200, ['product' => $prod]);
}

// 4. Authoritative Checkout Create Order
if ($method === 'POST' && $route === '/checkout/create-order') {
    $body = getJsonBody();
    $cf = getEffectiveCashfree($pdo, $cfg);
    $smb = getEffectiveSmbUpi($pdo, $cfg);

    $requestedGw = ($body['gateway'] ?? '') === 'cashfree'
        ? 'cashfree'
        : (($body['gateway'] ?? '') === 'smbupi' ? 'smbupi' : null);

    $selectedGw = null;
    if ($requestedGw === 'cashfree') {
        if ($cf['enabled'] && $cf['configured']) {
            $selectedGw = 'cashfree';
        }
    } elseif ($requestedGw === 'smbupi') {
        if ($smb['enabled'] && $smb['configured']) {
            $selectedGw = 'smbupi';
        }
    } else {
        if ($cf['enabled'] && $cf['configured']) {
            $selectedGw = 'cashfree';
        } elseif ($smb['enabled'] && $smb['configured']) {
            $selectedGw = 'smbupi';
        }
    }

    if ($selectedGw === null) {
        sendJson(503, ['ok' => false, 'message' => 'Online payment is currently unavailable. Please try again shortly.']);
    }

    $addr = is_array($body['address'] ?? null) ? $body['address'] : [];
    $cleanPhone = substr((string)preg_replace('/\D+/', '', (string)($addr['number'] ?? '')), -10);
    $fname = trim((string)($addr['fname'] ?? ''));
    $lname = trim((string)($addr['lname'] ?? ''));
    $pin = trim((string)($addr['pin'] ?? ''));
    $flat = trim((string)($addr['flat'] ?? ''));
    $area = trim((string)($addr['area'] ?? ''));
    $city = trim((string)($addr['city'] ?? ''));
    $state = trim((string)($addr['state'] ?? ''));

    if (
        !preg_match('/^[6-9]\d{9}$/', $cleanPhone) ||
        $fname === '' ||
        $lname === '' ||
        !preg_match('/^[1-9]\d{5}$/', $pin) ||
        $flat === '' ||
        $area === '' ||
        $city === '' ||
        $state === ''
    ) {
        sendJson(422, ['ok' => false, 'message' => 'Please complete all required delivery details cleanly.']);
    }

    $reqItems = is_array($body['items'] ?? null) ? $body['items'] : [];
    if (count($reqItems) === 0 || count($reqItems) > 50) {
        sendJson(422, ['ok' => false, 'message' => 'Cart is empty or invalid order total.']);
    }

    $normalizedMap = [];
    $prodStockMap = [];
    $prodTitleMap = [];
    $prodStmt = $pdo->prepare('SELECT * FROM products WHERE id = ? AND hidden = 0 LIMIT 1');
    foreach ($reqItems as $reqItem) {
        if (!is_array($reqItem) || empty($reqItem['productId'])) {
            sendJson(422, ['ok' => false, 'message' => 'Invalid cart item.']);
        }
        $pid = (string)$reqItem['productId'];
        $prodStmt->execute([$pid]);
        $prodRow = $prodStmt->fetch();
        if (!$prodRow) {
            sendJson(422, ['ok' => false, 'message' => 'Selected product is no longer available.']);
        }
        $prod = rowToProduct($prodRow, false);
        if (empty($prod['inStock']) || (int)($prod['stockQty'] ?? 0) <= 0) {
            sendJson(422, ['ok' => false, 'message' => '"' . $prod['title'] . '" is currently out of stock.']);
        }
        $prodStockMap[$pid] = (int)($prod['stockQty'] ?? 0);
        $prodTitleMap[$pid] = (string)$prod['title'];
        $qty = max(1, min(20, (int)($reqItem['qty'] ?? 1)));
        $size = trim((string)($reqItem['size'] ?? 'Standard'));
        if ($size === '') {
            $size = 'Standard';
        }
        $size = substr($size, 0, 40);
        $color = trim((string)($reqItem['color'] ?? ''));
        $color = $color !== '' ? substr($color, 0, 40) : null;

        $price = (float)$prod['price'];
        $mrp = (float)$prod['mrp'];
        $image = (string)($prod['images'][0] ?? '');
        if (!empty($prod['variants']) && is_array($prod['variants'])) {
            foreach ($prod['variants'] as $v) {
                $matchSize = ($size === '' || empty($v['size']) || $v['size'] === $size);
                $matchColor = ($color === null || empty($v['color']) || $v['color'] === $color);
                if ($matchSize && $matchColor) {
                    if (!empty($v['price']) && (float)$v['price'] > 0) {
                        $price = (float)$v['price'];
                    }
                    if (!empty($v['mrp']) && (float)$v['mrp'] > 0) {
                        $mrp = (float)$v['mrp'];
                    }
                    if (!empty($v['imgs'][0])) {
                        $image = (string)$v['imgs'][0];
                    }
                    break;
                }
            }
        }

        $lineId = "{$pid}__{$size}__" . ($color ?? '');
        if (isset($normalizedMap[$lineId])) {
            $normalizedMap[$lineId]['qty'] += $qty;
        } else {
            $normalizedMap[$lineId] = [
                'id' => $lineId,
                'productId' => $pid,
                'title' => $prod['title'],
                'price' => $price,
                'mrp' => $mrp,
                'image' => $image,
                'size' => $size,
                'color' => $color,
                'qty' => $qty,
            ];
        }
    }

    $qtyByProd = [];
    foreach ($normalizedMap as $nm) {
        $qtyByProd[$nm['productId']] = ($qtyByProd[$nm['productId']] ?? 0) + (int)$nm['qty'];
    }
    foreach ($qtyByProd as $pid => $reqQty) {
        if ($reqQty > ($prodStockMap[$pid] ?? 0)) {
            sendJson(422, ['ok' => false, 'message' => 'Only ' . ($prodStockMap[$pid] ?? 0) . ' unit(s) left in stock for "' . ($prodTitleMap[$pid] ?? 'item') . '".']);
        }
    }

    $normalized = array_values($normalizedMap);
    $totalQty = 0;
    $subtotal = 0.0;
    $units = [];
    foreach ($normalized as $it) {
        $totalQty += $it['qty'];
        $subtotal += $it['price'] * $it['qty'];
        for ($k = 0; $k < $it['qty']; $k++) {
            $units[] = ['id' => $it['id'], 'price' => $it['price']];
        }
    }
    usort($units, fn($a, $b) => $a['price'] <=> $b['price']);
    $freeQty = intdiv($totalQty, 4);
    $freeMap = [];
    $discount = 0.0;
    for ($i = 0; $i < $freeQty; $i++) {
        $u = $units[$i] ?? null;
        if (!$u) {
            break;
        }
        $discount += $u['price'];
        if (!isset($freeMap[$u['id']])) {
            $freeMap[$u['id']] = ['count' => 0, 'saved' => 0.0];
        }
        $freeMap[$u['id']]['count'] += 1;
        $freeMap[$u['id']]['saved'] += $u['price'];
    }

    $finalItems = [];
    foreach ($normalized as $it) {
        $f = $freeMap[$it['id']] ?? ['count' => 0, 'saved' => 0.0];
        $it['freeQty'] = $f['count'];
        $it['discount'] = $f['saved'];
        $it['lineTotal'] = $it['price'] * $it['qty'] - $f['saved'];
        $finalItems[] = $it;
    }

    $total = round(max(0.0, $subtotal - $discount), 2);
    if ($total < 1.0) {
        sendJson(422, ['ok' => false, 'message' => 'Invalid order total.']);
    }

    $stamp = gmdate('YmdHis');
    $rand8 = strtoupper(bin2hex(random_bytes(4)));
    $orderRef = "ORD_{$stamp}_{$rand8}";
    $ordId = 'ord_' . (string)round(microtime(true) * 1000);
    $dateStr = date('d M Y');
    $customerName = trim("{$fname} {$lname}") ?: 'Customer';
    $rawEmail = trim((string)($addr['email'] ?? ''));
    $customerEmail = filter_var($rawEmail, FILTER_VALIDATE_EMAIL) ? $rawEmail : "customer+{$stamp}@example.com";
    $appOrigin = getAppOrigin($cfg);

    $cleanAddr = [
        'number' => $cleanPhone,
        'email' => $rawEmail,
        'fname' => $fname,
        'lname' => $lname,
        'name' => $customerName,
        'pin' => $pin,
        'flat' => $flat,
        'area' => $area,
        'landmark' => trim((string)($addr['landmark'] ?? '')),
        'city' => $city,
        'state' => $state,
    ];

    $statusText = $selectedGw === 'smbupi' ? 'Awaiting UPI Payment' : 'Awaiting Cashfree Payment';
    $paymentMethodLabel = $selectedGw === 'smbupi' ? 'SMB UPI' : 'Cashfree';

    $insStmt = $pdo->prepare(
        'INSERT INTO orders (id, order_ref, order_date, status, payment_status, payment_gateway, items_json, subtotal, discount, total, customer_mobile, address_json, payment_method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    $insStmt->execute([
        $ordId,
        $orderRef,
        $dateStr,
        $statusText,
        'PENDING',
        $selectedGw,
        json_encode($finalItems, JSON_UNESCAPED_SLASHES),
        $subtotal,
        $discount,
        $total,
        $cleanPhone,
        json_encode($cleanAddr, JSON_UNESCAPED_SLASHES),
        $paymentMethodLabel,
    ]);

    if ($selectedGw === 'smbupi') {
        $smbRes = smbupiRequest($pdo, $cfg, '/create-order', [
            'order_id' => $orderRef,
            'amount' => $total,
            'customer_name' => $customerName,
            'customer_mobile' => $cleanPhone,
            'callback_url' => "{$appOrigin}/address?order_id=" . urlencode($orderRef) . '&gateway=smbupi',
            'description' => "Order Payment #{$orderRef}",
        ]);
        if (!$smbRes['ok']) {
            $pdo->prepare("UPDATE orders SET payment_status = 'FAILED', status = 'Payment Failed' WHERE id = ?")->execute([$ordId]);
            sendJson((int)($smbRes['status'] ?: 502), ['ok' => false, 'message' => $smbRes['message'] ?: 'Unable to start SMB UPI payment.']);
        }
        $nested = isset($smbRes['data']['data']) && is_array($smbRes['data']['data']) ? $smbRes['data']['data'] : [];
        $redirectUrl = (string)($smbRes['data']['payment_url'] ?? $nested['payment_url'] ?? $smbRes['data']['url'] ?? $nested['url'] ?? '');
        $qrUrl = (string)($smbRes['data']['qr_image_url'] ?? $nested['qr_image_url'] ?? '');
        $upiIntent = (string)($smbRes['data']['upi_intent'] ?? $nested['upi_intent'] ?? '');

        if ($redirectUrl === '' && $qrUrl === '' && $upiIntent === '') {
            $pdo->prepare("UPDATE orders SET payment_status = 'FAILED', status = 'Payment Failed' WHERE id = ?")->execute([$ordId]);
            sendJson(502, ['ok' => false, 'message' => 'SMB UPI did not return a payment URL, QR code, or UPI intent.']);
        }

        $decStmt = $pdo->prepare('UPDATE products SET stock_qty = GREATEST(0, stock_qty - ?), in_stock = CASE WHEN GREATEST(0, stock_qty - ?) > 0 THEN 1 ELSE 0 END WHERE id = ?');
        foreach ($qtyByProd as $pid => $reqQty) {
            $decStmt->execute([(int)$reqQty, (int)$reqQty, $pid]);
        }

        $ordRowStmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1');
        $ordRowStmt->execute([$ordId]);
        sendJson(200, [
            'ok' => true,
            'gateway' => 'smbupi',
            'order_id' => $orderRef,
            'redirect_url' => $redirectUrl,
            'payment_url' => $redirectUrl,
            'qr_image_url' => $qrUrl,
            'upi_intent' => $upiIntent,
            'order' => rowToOrder($ordRowStmt->fetch()),
        ]);
    }

    // Cashfree Hosted Checkout (2022-01-01 payment_link)
    $cfPayload = [
        'order_id' => $orderRef,
        'order_amount' => $total,
        'order_currency' => 'INR',
        'customer_details' => [
            'customer_id' => "guest_{$ordId}",
            'customer_name' => $customerName,
            'customer_email' => $customerEmail,
            'customer_phone' => $cleanPhone,
        ],
        'order_meta' => [
            'return_url' => "{$appOrigin}/address?order_id=" . urlencode($orderRef),
            'notify_url' => "{$appOrigin}/api/payments/cashfree/webhook",
        ],
        'order_note' => "Website order {$orderRef}",
    ];

    $cfRes = cashfreeRequest($pdo, $cfg, 'POST', '/orders', $cfPayload, CASHFREE_CREATE_API_VERSION);
    if (!$cfRes['ok']) {
        $pdo->prepare("UPDATE orders SET payment_status = 'FAILED', status = 'Payment Failed' WHERE id = ?")->execute([$ordId]);
        sendJson((int)($cfRes['status'] ?: 502), ['ok' => false, 'message' => $cfRes['message'] ?: 'Unable to start online payment.']);
    }

    $redirectUrl = cashfreeRedirectUrl($cfRes['data']);
    if ($redirectUrl === '') {
        $pdo->prepare("UPDATE orders SET payment_status = 'FAILED', status = 'Payment Failed' WHERE id = ?")->execute([$ordId]);
        sendJson(502, ['ok' => false, 'message' => 'Cashfree did not return a hosted checkout URL.']);
    }

    $cfOrderId = isset($cfRes['data']['cf_order_id']) ? (string)$cfRes['data']['cf_order_id'] : '';
    if ($cfOrderId !== '') {
        $pdo->prepare('UPDATE orders SET cf_order_id = ? WHERE id = ?')->execute([$cfOrderId, $ordId]);
    }

    $decStmt = $pdo->prepare('UPDATE products SET stock_qty = GREATEST(0, stock_qty - ?), in_stock = CASE WHEN GREATEST(0, stock_qty - ?) > 0 THEN 1 ELSE 0 END WHERE id = ?');
    foreach ($qtyByProd as $pid => $reqQty) {
        $decStmt->execute([(int)$reqQty, (int)$reqQty, $pid]);
    }

    $ordRowStmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1');
    $ordRowStmt->execute([$ordId]);
    sendJson(200, [
        'ok' => true,
        'gateway' => 'cashfree',
        'order_id' => $orderRef,
        'redirect_url' => $redirectUrl,
        'order' => rowToOrder($ordRowStmt->fetch()),
    ]);
}

// 5. Payment Status Verify (Unified Cashfree + SMB UPI)
if ($method === 'POST' && ($route === '/payments/verify' || $route === '/payments/cashfree/verify')) {
    $body = getJsonBody();
    $orderRef = trim((string)($body['orderRef'] ?? ''));
    if (!validOrderId($orderRef)) {
        sendJson(400, ['error' => 'Invalid payment response.']);
    }

    $stmt = $pdo->prepare('SELECT * FROM orders WHERE order_ref = ? LIMIT 1');
    $stmt->execute([$orderRef]);
    $orderRow = $stmt->fetch();

    if (!$orderRow) {
        $cf = getEffectiveCashfree($pdo, $cfg);
        if ($cf['enabled'] && $cf['configured']) {
            $cfResp = cashfreeRequest($pdo, $cfg, 'GET', '/orders/' . urlencode($orderRef));
            if ($cfResp['ok']) {
                $cfStatus = strtoupper((string)($cfResp['data']['order_status'] ?? 'UNKNOWN'));
                $payStatus = $cfStatus === 'PAID' ? 'PAID' : (in_array($cfStatus, ['EXPIRED', 'TERMINATED'], true) ? 'FAILED' : 'PENDING');
                $amt = isset($cfResp['data']['order_amount']) && is_numeric($cfResp['data']['order_amount']) ? (float)$cfResp['data']['order_amount'] : null;
                sendJson(200, [
                    'orderRef' => $orderRef,
                    'gateway' => 'cashfree',
                    'cfStatus' => $cfStatus,
                    'gatewayStatus' => $payStatus,
                    'paymentStatus' => $payStatus,
                    'amount' => $amt,
                ]);
            }
        }
        sendJson(404, ['error' => 'Order not found.']);
    }

    $gw = (string)$orderRow['payment_gateway'];
    if ($gw === 'smbupi') {
        $smbRes = verifySmbUpiOrder($pdo, $cfg, $orderRef, (float)$orderRow['total']);
        if ($smbRes['status'] === 'UNKNOWN' || $smbRes['status'] === 'INVALID') {
            sendJson(502, ['error' => 'Unable to verify payment status with SMB UPI.', 'order' => rowToOrder($orderRow)]);
        }
        $updated = applyPaymentStatusToOrder($pdo, $orderRow, $smbRes['status'], $smbRes['utr'] ?? null);
        sendJson(200, ['order' => $updated, 'gateway' => 'smbupi', 'gatewayStatus' => $smbRes['status']]);
    }

    $cfResp = cashfreeRequest($pdo, $cfg, 'GET', '/orders/' . urlencode($orderRef));
    if (!$cfResp['ok']) {
        sendJson(502, ['error' => 'Unable to verify payment status with Cashfree.', 'order' => rowToOrder($orderRow)]);
    }
    $cfStatus = strtoupper((string)($cfResp['data']['order_status'] ?? 'UNKNOWN'));
    $localPay = $cfStatus === 'PAID' ? 'PAID' : (in_array($cfStatus, ['EXPIRED', 'TERMINATED'], true) ? 'FAILED' : 'PENDING');
    $updated = applyPaymentStatusToOrder($pdo, $orderRow, $localPay);
    sendJson(200, ['order' => $updated, 'gateway' => 'cashfree', 'cfStatus' => $cfStatus, 'gatewayStatus' => $cfStatus]);
}

// 6. Cashfree Server-to-Server Webhook
if ($method === 'POST' && $route === '/payments/cashfree/webhook') {
    $cf = getEffectiveCashfree($pdo, $cfg);
    if (!$cf['configured']) {
        sendJson(503, ['ok' => false]);
    }
    $sig = trim((string)($_SERVER['HTTP_X_WEBHOOK_SIGNATURE'] ?? ''));
    $ts = trim((string)($_SERVER['HTTP_X_WEBHOOK_TIMESTAMP'] ?? ''));
    $rawBody = getRawBody();

    if ($sig === '' || $ts === '' || $cf['secretKey'] === '') {
        sendJson(401, ['ok' => false]);
    }
    $expected = base64_encode(hash_hmac('sha256', $ts . $rawBody, $cf['secretKey'], true));
    if (!hash_equals($expected, $sig)) {
        sendJson(401, ['ok' => false]);
    }

    $body = getJsonBody();
    $orderRef = trim((string)($body['data']['order']['order_id'] ?? $body['data']['payment']['order_id'] ?? $body['order_id'] ?? ''));
    if (validOrderId($orderRef)) {
        $stmt = $pdo->prepare('SELECT * FROM orders WHERE order_ref = ? LIMIT 1');
        $stmt->execute([$orderRef]);
        $orderRow = $stmt->fetch();
        if ($orderRow) {
            $cfResp = cashfreeRequest($pdo, $cfg, 'GET', '/orders/' . urlencode($orderRef));
            if ($cfResp['ok']) {
                $cfStatus = strtoupper((string)($cfResp['data']['order_status'] ?? 'UNKNOWN'));
                $localPay = $cfStatus === 'PAID' ? 'PAID' : (in_array($cfStatus, ['EXPIRED', 'TERMINATED'], true) ? 'FAILED' : 'PENDING');
                applyPaymentStatusToOrder($pdo, $orderRow, $localPay);
            }
        }
    }
    sendJson(200, ['ok' => true]);
}

// 7. SMB UPI Webhook
if ($method === 'POST' && ($route === '/payments/smbupi/webhook' || $route === '/webhooks/pay-on-gateway')) {
    $smb = getEffectiveSmbUpi($pdo, $cfg);
    $secrets = array_values(array_unique(array_filter([$smb['webhookSecret'], $smb['apiSecret']])));
    if (!$smb['configured'] || count($secrets) === 0) {
        sendJson(503, ['status' => 'error', 'ok' => false]);
    }
    $rawBody = getRawBody();
    $sigHeader = trim((string)(
        $_SERVER['HTTP_X_PAYINDIA_SIGNATURE']
        ?? $_SERVER['HTTP_X_WEBHOOK_SIGNATURE']
        ?? $_SERVER['HTTP_X_SMB_SIGNATURE']
        ?? $_SERVER['HTTP_X_SIGNATURE']
        ?? ''
    ));
    if ($sigHeader === '') {
        sendJson(401, ['status' => 'unauthorized', 'ok' => false]);
    }
    $matched = false;
    foreach ($secrets as $sec) {
        $expHex = hash_hmac('sha256', $rawBody, $sec, false);
        $expB64 = base64_encode(hash_hmac('sha256', $rawBody, $sec, true));
        if (hash_equals(strtolower($expHex), strtolower($sigHeader)) || hash_equals($expB64, $sigHeader)) {
            $matched = true;
            break;
        }
    }
    if (!$matched) {
        sendJson(401, ['status' => 'unauthorized', 'ok' => false]);
    }
    $body = getJsonBody();
    $orderRef = trim((string)($body['data']['order_id'] ?? $body['order_id'] ?? ''));
    if (validOrderId($orderRef)) {
        $stmt = $pdo->prepare('SELECT * FROM orders WHERE order_ref = ? LIMIT 1');
        $stmt->execute([$orderRef]);
        $orderRow = $stmt->fetch();
        if ($orderRow) {
            $smbRes = verifySmbUpiOrder($pdo, $cfg, $orderRef, (float)$orderRow['total']);
            if ($smbRes['status'] !== 'UNKNOWN' && $smbRes['status'] !== 'INVALID') {
                applyPaymentStatusToOrder($pdo, $orderRow, $smbRes['status'], $smbRes['utr'] ?? null);
            }
        }
    }
    sendJson(200, ['status' => 'ok', 'ok' => true]);
}

// 8. QR Image Allowlisted Proxy
if ($method === 'GET' && $route === '/payments/qr-image') {
    $rawUrl = trim((string)($_GET['url'] ?? ''));
    $parsed = parse_url($rawUrl);
    if (
        !is_array($parsed) ||
        strtolower((string)($parsed['scheme'] ?? '')) !== 'https' ||
        strtolower((string)($parsed['host'] ?? '')) !== 'api.qrserver.com' ||
        strpos((string)($parsed['path'] ?? ''), '/v1/create-qr-code/') !== 0
    ) {
        sendJson(400, ['error' => 'Unsupported QR image host.']);
    }
    $ch = curl_init($rawUrl);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_TIMEOUT => 6,
    ]);
    $bin = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $ctype = (string)(curl_getinfo($ch, CURLINFO_CONTENT_TYPE) ?: 'image/png');
    curl_close($ch);
    if ($status !== 200 || !is_string($bin) || !preg_match('#^image/(png|jpeg|jpg|webp|svg\+xml)#i', $ctype)) {
        sendJson(502, ['error' => 'Unable to load QR image.']);
    }
    header('Content-Type: ' . $ctype);
    header('Cache-Control: private, max-age=300');
    echo $bin;
    exit;
}

// 9. Customer Order Lookup (masks street/email PII)
if ($method === 'GET' && $route === '/orders') {
    $mobile = substr((string)preg_replace('/\D+/', '', (string)($_GET['mobile'] ?? '')), -10);
    if (!preg_match('/^[6-9]\d{9}$/', $mobile)) {
        sendJson(400, ['error' => 'Enter a valid 10-digit mobile number', 'orders' => []]);
    }
    $stmt = $pdo->prepare('SELECT * FROM orders WHERE customer_mobile = ? ORDER BY created_at DESC LIMIT 50');
    $stmt->execute([$mobile]);
    $orders = [];
    foreach ($stmt->fetchAll() as $row) {
        $ord = rowToOrder($row);
        $ord['address'] = [
            'number' => $ord['address']['number'] ?? $mobile,
            'email' => '',
            'fname' => $ord['address']['fname'] ?? '',
            'lname' => $ord['address']['lname'] ?? '',
            'name' => $ord['address']['name'] ?? '',
            'pin' => $ord['address']['pin'] ?? '',
            'flat' => '',
            'area' => '',
            'landmark' => '',
            'city' => $ord['address']['city'] ?? '',
            'state' => $ord['address']['state'] ?? '',
        ];
        $orders[] = $ord;
    }
    sendJson(200, ['orders' => $orders]);
}

// 10. Customer Live Chat
if ($method === 'GET' && $route === '/chat/messages') {
    $phone = substr((string)preg_replace('/\D+/', '', (string)($_GET['phone'] ?? '')), -10);
    if (!preg_match('/^[6-9]\d{9}$/', $phone)) {
        sendJson(200, ['messages' => []]);
    }
    $stmt = $pdo->prepare('SELECT id, phone, customer_name AS customerName, sender, body, created_at AS createdAt FROM chat_messages WHERE phone = ? ORDER BY created_at ASC LIMIT 200');
    $stmt->execute([$phone]);
    $msgs = array_map(function ($m) {
        $m['createdAt'] = gmdate('c', strtotime((string)$m['createdAt']) ?: time());
        return $m;
    }, $stmt->fetchAll());
    sendJson(200, ['messages' => $msgs]);
}

if ($method === 'POST' && $route === '/chat/send') {
    $body = getJsonBody();
    $phone = substr((string)preg_replace('/\D+/', '', (string)($body['phone'] ?? '')), -10);
    $customerName = substr(trim((string)($body['customerName'] ?? 'Shopper')), 0, 60) ?: 'Shopper';
    $msgBody = substr(trim((string)($body['body'] ?? '')), 0, 1000);
    if (!preg_match('/^[6-9]\d{9}$/', $phone) || $msgBody === '') {
        sendJson(400, ['error' => 'Valid phone and message required']);
    }
    $id = 'chat_' . round(microtime(true) * 1000) . '_' . random_int(100, 999);
    $stmt = $pdo->prepare('INSERT INTO chat_messages (id, phone, customer_name, sender, body) VALUES (?, ?, ?, ?, ?)');
    $stmt->execute([$id, $phone, $customerName, 'customer', $msgBody]);
    sendJson(200, [
        'message' => [
            'id' => $id,
            'phone' => $phone,
            'customerName' => $customerName,
            'sender' => 'customer',
            'body' => $msgBody,
            'createdAt' => gmdate('c'),
        ],
    ]);
}

// 11. Owner-Only Admin APIs (HttpOnly cookie + CSRF + Argon2id/bcrypt + Firebase Google ID Token)
if ($method === 'GET' && $route === '/admin/status') {
    $row = getSettingsRow($pdo);
    $ownerEmail = strtolower(trim((string)($cfg['OWNER_ADMIN_EMAIL'] ?? 'kidezonewestyle1@gmail.com')));
    $storedHash = trim((string)($row['admin_pass_hash'] ?? '')) ?: trim((string)($cfg['ADMIN_PASS_HASH'] ?? ''));
    $sess = resolveAdminSession($cfg, $pdo);
    sendJson(200, [
        'configured' => true,
        'ownerOnly' => true,
        'passwordLoginEnabled' => $storedHash !== '',
        'bootstrapAllowed' => $storedHash === '',
        'authenticated' => !empty($sess['ok']),
        'adminEmail' => !empty($sess['ok']) ? ($sess['claims']['email'] ?? null) : null,
        'authMode' => !empty($sess['ok']) ? ($sess['claims']['authMode'] ?? 'firebase') : null,
        'csrfToken' => !empty($sess['ok']) ? ($sess['claims']['csrf'] ?? null) : null,
        'backend' => 'hostinger-mysql',
        'dbConnected' => true,
        'ownerEmail' => $ownerEmail,
    ]);
}

if ($method === 'POST' && $route === '/admin/login') {
    if (!verifySameOriginHeader()) {
        sendJson(403, ['error' => 'Forbidden: cross-origin login blocked.']);
    }
    $ip = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
    $rlFile = rtrim(sys_get_temp_dir(), '/\\') . '/kz_adm_rl_' . sha1($ip) . '.json';
    $now = time();
    $attempts = [];
    if (is_file($rlFile)) {
        $rawRl = @file_get_contents($rlFile);
        $parsedRl = $rawRl ? json_decode($rawRl, true) : null;
        if (is_array($parsedRl)) {
            $attempts = array_values(array_filter($parsedRl, fn($t) => is_int($t) && ($now - $t) < 300));
        }
    }
    if (count($attempts) >= 10) {
        sendJson(429, ['error' => 'Too many failed sign-in attempts. Please wait 5 minutes.']);
    }

    $body = getJsonBody();
    $email = strtolower(trim((string)($body['email'] ?? '')));
    $password = (string)($body['password'] ?? '');
    $ownerEmail = strtolower(trim((string)($cfg['OWNER_ADMIN_EMAIL'] ?? 'kidezonewestyle1@gmail.com')));

    $row = getSettingsRow($pdo);
    $storedHash = trim((string)($row['admin_pass_hash'] ?? '')) ?: trim((string)($cfg['ADMIN_PASS_HASH'] ?? ''));
    if ($storedHash === '') {
        sendJson(503, ['error' => 'Owner password is not set yet. Claim your password below or sign in with Google.']);
    }

    if ($email === '' || !hash_equals($ownerEmail, $email) || !verifyAdminPasswordHash($password, $storedHash)) {
        $attempts[] = $now;
        @file_put_contents($rlFile, json_encode($attempts));
        sendJson(401, ['error' => 'Invalid owner email or admin password.']);
    }

    @unlink($rlFile);
    $issued = signAdminSessionToken($ownerEmail, $cfg, 'password', max(1, (int)($row['admin_session_version'] ?? 1)));
    issueAdminCookie($issued['token']);
    sendJson(200, [
        'ok' => true,
        'email' => $ownerEmail,
        'authMode' => 'password',
        'csrfToken' => $issued['csrf'],
        'expiresIn' => 43200,
    ]);
}

if ($method === 'POST' && $route === '/admin/session') {
    if (!verifySameOriginHeader()) {
        sendJson(403, ['error' => 'Forbidden: cross-origin request blocked.']);
    }
    $hdr = getAuthorizationHeader();
    $token = stripos($hdr, 'Bearer ') === 0 ? trim(substr($hdr, 7)) : '';
    if ($token === '') {
        sendJson(401, ['error' => 'Missing Google ID token.']);
    }
    $verified = verifyAdminToken($token, $cfg, getSessionVersion($pdo));
    if ($verified === null) {
        sendJson(401, ['error' => 'Unauthorized: owner sign-in required']);
    }
    $issued = signAdminSessionToken($verified['email'], $cfg, 'firebase', getSessionVersion($pdo));
    issueAdminCookie($issued['token']);
    sendJson(200, [
        'ok' => true,
        'email' => $verified['email'],
        'authMode' => 'firebase',
        'csrfToken' => $issued['csrf'],
        'expiresIn' => 43200,
    ]);
}

if ($method === 'POST' && $route === '/admin/bootstrap-password') {
    if (!verifySameOriginHeader()) {
        sendJson(403, ['error' => 'Forbidden: cross-origin request blocked.']);
    }
    $row = getSettingsRow($pdo);
    $existing = trim((string)($row['admin_pass_hash'] ?? '')) ?: trim((string)($cfg['ADMIN_PASS_HASH'] ?? ''));
    if ($existing !== '') {
        sendJson(403, ['error' => 'Admin password is already configured.']);
    }
    $body = getJsonBody();
    $email = strtolower(trim((string)($body['email'] ?? '')));
    $password = (string)($body['password'] ?? '');
    $ownerEmail = strtolower(trim((string)($cfg['OWNER_ADMIN_EMAIL'] ?? 'kidezonewestyle1@gmail.com')));
    if ($email === '' || !hash_equals($ownerEmail, $email)) {
        sendJson(403, ['error' => "Only owner email ({$ownerEmail}) can claim /admin."]);
    }
    if (strlen($password) < 8 || strlen($password) > 128) {
        sendJson(400, ['error' => 'Password must be between 8 and 128 characters.']);
    }
    $hash = hashAdminPassword($password);
    $nextVer = max(1, (int)($row['admin_session_version'] ?? 1)) + 1;
    $pdo->prepare('UPDATE store_settings SET admin_pass_hash = ?, admin_session_version = ? WHERE id = 1')->execute([$hash, $nextVer]);
    $issued = signAdminSessionToken($ownerEmail, $cfg, 'password', $nextVer);
    issueAdminCookie($issued['token']);
    sendJson(200, [
        'ok' => true,
        'email' => $ownerEmail,
        'authMode' => 'password',
        'csrfToken' => $issued['csrf'],
        'expiresIn' => 43200,
    ]);
}

if ($method === 'POST' && $route === '/admin/logout') {
    if (!verifySameOriginHeader()) {
        sendJson(403, ['error' => 'Forbidden']);
    }
    $sess = resolveAdminSession($cfg, $pdo);
    if (!empty($sess['ok']) && !empty($sess['viaCookie'])) {
        $csrfHdr = trim((string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? ''));
        $expectedCsrf = (string)($sess['claims']['csrf'] ?? '');
        if ($expectedCsrf === '' || $csrfHdr === '' || !hash_equals($expectedCsrf, $csrfHdr)) {
            sendJson(403, ['error' => 'Forbidden: invalid CSRF token.']);
        }
        if (!empty($sess['claims']['jti'])) {
            revokeJti((string)$sess['claims']['jti'], (int)($sess['claims']['exp'] ?? (time() + 43200)));
        }
    }
    clearAdminCookie();
    sendJson(200, ['ok' => true]);
}

if ($method === 'POST' && $route === '/admin/logout-all') {
    requireAdmin($cfg, $pdo);
    $pdo->exec('UPDATE store_settings SET admin_session_version = admin_session_version + 1 WHERE id = 1');
    clearAdminCookie();
    sendJson(200, ['ok' => true]);
}

if ($method === 'PUT' && $route === '/admin/security/password') {
    $claims = requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $currentPassword = (string)($body['currentPassword'] ?? '');
    $newPassword = (string)($body['newPassword'] ?? '');
    if (strlen($newPassword) < 8 || strlen($newPassword) > 128) {
        sendJson(400, ['error' => 'New password must be between 8 and 128 characters.']);
    }
    $row = getSettingsRow($pdo);
    $existingHash = trim((string)($row['admin_pass_hash'] ?? '')) ?: trim((string)($cfg['ADMIN_PASS_HASH'] ?? ''));
    if ($existingHash !== '' && ($claims['authMode'] ?? '') === 'password') {
        if ($currentPassword === '' || !verifyAdminPasswordHash($currentPassword, $existingHash)) {
            sendJson(401, ['error' => 'Current password is incorrect.']);
        }
    }
    $hash = hashAdminPassword($newPassword);
    $nextVer = max(1, (int)($row['admin_session_version'] ?? 1)) + 1;
    $pdo->prepare('UPDATE store_settings SET admin_pass_hash = ?, admin_session_version = ? WHERE id = 1')->execute([$hash, $nextVer]);
    $issued = signAdminSessionToken($claims['email'], $cfg, 'password', $nextVer);
    issueAdminCookie($issued['token']);
    sendJson(200, [
        'ok' => true,
        'message' => 'Admin password updated (hashed securely) and active session rotated.',
        'csrfToken' => $issued['csrf'],
    ]);
}

if ($method === 'GET' && $route === '/admin/cashfree') {
    requireAdmin($cfg, $pdo);
    $cf = getEffectiveCashfree($pdo, $cfg);
    sendJson(200, [
        'enabled' => $cf['enabled'],
        'appId' => $cf['appId'],
        'hasSecretKey' => $cf['hasSecretKey'],
        'env' => $cf['env'],
        'updatedAt' => $cf['updatedAt'],
        'lastVerifiedAt' => $cf['lastVerifiedAt'],
        'lastVerifyStatus' => $cf['lastVerifyStatus'],
    ]);
}

if ($method === 'PUT' && $route === '/admin/cashfree') {
    requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $cur = getEffectiveCashfree($pdo, $cfg);
    $appId = isset($body['appId']) ? trim((string)$body['appId']) : $cur['appId'];
    $secretKey = isset($body['secretKey']) ? trim((string)$body['secretKey']) : '';
    $envMode = ($body['env'] ?? '') === 'sandbox' ? 'sandbox' : 'production';
    $enabled = isset($body['enabled']) ? (bool)$body['enabled'] : $cur['enabled'];

    if ($enabled && $appId === '') {
        sendJson(400, ['error' => 'Public Key (App ID) is required when activating Cashfree.']);
    }

    if ($secretKey !== '') {
        $enc = encryptSecret($secretKey, $cfg);
        $stmt = $pdo->prepare("UPDATE store_settings SET cashfree_enabled = ?, cashfree_app_id = ?, cashfree_secret_key = '', cashfree_secret_enc = ?, cashfree_env = ? WHERE id = 1");
        $stmt->execute([$enabled ? 1 : 0, $appId, $enc, $envMode]);
    } else {
        $stmt = $pdo->prepare('UPDATE store_settings SET cashfree_enabled = ?, cashfree_app_id = ?, cashfree_env = ? WHERE id = 1');
        $stmt->execute([$enabled ? 1 : 0, $appId, $envMode]);
    }

    $next = getEffectiveCashfree($pdo, $cfg);
    sendJson(200, [
        'enabled' => $next['enabled'],
        'appId' => $next['appId'],
        'hasSecretKey' => $next['hasSecretKey'],
        'env' => $next['env'],
        'updatedAt' => $next['updatedAt'],
        'lastVerifiedAt' => $next['lastVerifiedAt'],
        'lastVerifyStatus' => $next['lastVerifyStatus'],
    ]);
}

if ($method === 'POST' && $route === '/admin/cashfree/test') {
    requireAdmin($cfg, $pdo);
    $cf = getEffectiveCashfree($pdo, $cfg);
    if (!$cf['configured']) {
        sendJson(400, ['ok' => false, 'error' => 'Public Key (App ID) and Secret Key are required.']);
    }
    $probe = cashfreeRequest($pdo, $cfg, 'GET', '/orders/__KZ_PING_CHECK__');
    $ok = ($probe['status'] === 404 || $probe['ok']);
    $statusText = $ok ? 'Connected (' . strtoupper($cf['env']) . ')' : 'Auth Failed (' . ($probe['status'] ?: 'ERR') . ')';

    $pdo->prepare('UPDATE store_settings SET cashfree_last_verified_at = NOW(), cashfree_last_verify_status = ? WHERE id = 1')->execute([$statusText]);
    $next = getEffectiveCashfree($pdo, $cfg);
    $settingsPayload = [
        'enabled' => $next['enabled'],
        'appId' => $next['appId'],
        'hasSecretKey' => $next['hasSecretKey'],
        'env' => $next['env'],
        'updatedAt' => $next['updatedAt'],
        'lastVerifiedAt' => $next['lastVerifiedAt'],
        'lastVerifyStatus' => $next['lastVerifyStatus'],
    ];

    if ($ok) {
        sendJson(200, [
            'ok' => true,
            'status' => $cf['env'],
            'message' => 'Cashfree ' . strtoupper($cf['env']) . ' API Key & Secret Key verified!',
            'settings' => $settingsPayload,
        ]);
    }
    sendJson(400, [
        'ok' => false,
        'error' => $probe['message'] ?: 'Cashfree API rejected keys',
        'settings' => $settingsPayload,
    ]);
}

if ($method === 'GET' && $route === '/admin/pixel') {
    requireAdmin($cfg, $pdo);
    sendJson(200, getEffectivePixel($pdo, $cfg));
}

if ($method === 'PUT' && $route === '/admin/pixel') {
    requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $rawId = trim((string)($body['pixelId'] ?? ''));
    $enabled = isset($body['enabled']) ? (bool)$body['enabled'] : true;
    if ($rawId !== '' && !preg_match('/^\d{10,22}$/', $rawId)) {
        sendJson(400, ['error' => 'Facebook Pixel ID must be a 10 to 22 digit number.']);
    }
    $stmt = $pdo->prepare('UPDATE store_settings SET facebook_pixel_enabled = ?, facebook_pixel_id = ? WHERE id = 1');
    $stmt->execute([$enabled ? 1 : 0, $rawId]);
    sendJson(200, getEffectivePixel($pdo, $cfg));
}

if ($method === 'GET' && $route === '/admin/orders') {
    requireAdmin($cfg, $pdo);
    $stmt = $pdo->query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 200');
    $orders = array_map('rowToOrder', $stmt->fetchAll());
    sendJson(200, ['orders' => $orders]);
}

if ($method === 'PATCH' && preg_match('#^/admin/orders/([a-zA-Z0-9_-]{1,80})$#', $route, $m)) {
    requireAdmin($cfg, $pdo);
    $id = $m[1];
    $body = getJsonBody();
    $nextStatus = trim((string)($body['status'] ?? ''));
    $allowedStatuses = [
        'Awaiting Cashfree Payment',
        'Awaiting UPI Payment',
        'Confirmed · Preparing Shipment (Est. 3-5 days)',
        'Packed · Ready for Pickup',
        'Shipped · In Transit',
        'Out for Delivery',
        'Delivered',
        'Cancelled',
    ];
    if (!in_array($nextStatus, $allowedStatuses, true)) {
        sendJson(400, ['error' => 'Invalid order status value']);
    }
    $stmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? OR order_ref = ? LIMIT 1');
    $stmt->execute([$id, $id]);
    $row = $stmt->fetch();
    if (!$row) {
        sendJson(404, ['error' => 'Order not found']);
    }
    $pdo->prepare('UPDATE orders SET status = ? WHERE id = ?')->execute([$nextStatus, $row['id']]);
    $stmt->execute([$row['id'], $row['id']]);
    sendJson(200, ['order' => rowToOrder($stmt->fetch())]);
}

if ($method === 'POST' && preg_match('#^/admin/orders/([a-zA-Z0-9_-]{1,80})/sync-payment$#', $route, $m)) {
    requireAdmin($cfg, $pdo);
    $id = $m[1];
    $stmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? OR order_ref = ? LIMIT 1');
    $stmt->execute([$id, $id]);
    $row = $stmt->fetch();
    if (!$row) {
        sendJson(404, ['error' => 'Order not found']);
    }
    if (($row['payment_gateway'] ?? '') === 'smbupi') {
        $smbRes = verifySmbUpiOrder($pdo, $cfg, (string)$row['order_ref'], (float)$row['total']);
        if ($smbRes['status'] === 'UNKNOWN' || $smbRes['status'] === 'INVALID') {
            sendJson(502, ['error' => 'Could not sync with SMB UPI API']);
        }
        $updated = applyPaymentStatusToOrder($pdo, $row, $smbRes['status'], $smbRes['utr'] ?? null);
        sendJson(200, ['order' => $updated, 'gatewayStatus' => $smbRes['status']]);
    }
    $cfResp = cashfreeRequest($pdo, $cfg, 'GET', '/orders/' . urlencode((string)$row['order_ref']));
    if (!$cfResp['ok']) {
        sendJson(502, ['error' => 'Could not sync with Cashfree API']);
    }
    $cfStatus = strtoupper((string)($cfResp['data']['order_status'] ?? 'UNKNOWN'));
    $localPay = $cfStatus === 'PAID' ? 'PAID' : (in_array($cfStatus, ['EXPIRED', 'TERMINATED'], true) ? 'FAILED' : 'PENDING');
    $updated = applyPaymentStatusToOrder($pdo, $row, $localPay);
    sendJson(200, ['order' => $updated, 'cfStatus' => $cfStatus]);
}

if ($method === 'GET' && $route === '/admin/chats') {
    requireAdmin($cfg, $pdo);
    $stmt = $pdo->query('SELECT id, phone, customer_name AS customerName, sender, body, created_at AS createdAt FROM chat_messages ORDER BY created_at ASC LIMIT 500');
    $msgs = array_map(function ($m) {
        $m['createdAt'] = gmdate('c', strtotime((string)$m['createdAt']) ?: time());
        return $m;
    }, $stmt->fetchAll());
    sendJson(200, ['messages' => $msgs]);
}

if ($method === 'POST' && $route === '/admin/chats/reply') {
    requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $phone = substr((string)preg_replace('/\D+/', '', (string)($body['phone'] ?? '')), -10);
    $msgBody = substr(trim((string)($body['body'] ?? '')), 0, 1000);
    if (!preg_match('/^[6-9]\d{9}$/', $phone) || $msgBody === '') {
        sendJson(400, ['error' => 'Valid phone and reply text required']);
    }
    $nameStmt = $pdo->prepare('SELECT customer_name FROM chat_messages WHERE phone = ? LIMIT 1');
    $nameStmt->execute([$phone]);
    $custName = (string)($nameStmt->fetchColumn() ?: 'Shopper');

    $id = 'chat_' . round(microtime(true) * 1000) . '_' . random_int(100, 999);
    $pdo->prepare('INSERT INTO chat_messages (id, phone, customer_name, sender, body) VALUES (?, ?, ?, ?, ?)')->execute([$id, $phone, $custName, 'admin', $msgBody]);
    sendJson(200, [
        'message' => [
            'id' => $id,
            'phone' => $phone,
            'customerName' => $custName,
            'sender' => 'admin',
            'body' => $msgBody,
            'createdAt' => gmdate('c'),
        ],
    ]);
}

// Customer Management Summary API
if ($method === 'GET' && $route === '/admin/customers') {
    requireAdmin($cfg, $pdo);
    $ordRows = $pdo->query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 1000')->fetchAll();
    $chatRows = $pdo->query('SELECT phone, customer_name, created_at FROM chat_messages ORDER BY created_at DESC LIMIT 1000')->fetchAll();

    $custMap = [];
    foreach ($ordRows as $r) {
        $ord = rowToOrder($r);
        $addr = is_array($ord['address'] ?? null) ? $ord['address'] : [];
        $mobile = substr((string)preg_replace('/\D+/', '', (string)($addr['number'] ?? ($r['customer_mobile'] ?? ''))), -10);
        if ($mobile === '') {
            continue;
        }
        $fullName = trim((string)($addr['name'] ?? trim((string)($addr['fname'] ?? '') . ' ' . (string)($addr['lname'] ?? '')))) ?: 'Shopper';
        $addrParts = array_filter([
            trim((string)($addr['flat'] ?? '')),
            trim((string)($addr['area'] ?? '')),
            trim((string)($addr['landmark'] ?? '')),
        ]);
        $isPaid = ($ord['paymentStatus'] ?? '') === 'PAID';
        $itemCount = 0;
        foreach ($ord['items'] as $it) {
            $itemCount += max(1, (int)($it['qty'] ?? 1));
        }
        $ordSummary = [
            'id' => $ord['id'],
            'ref' => $ord['ref'],
            'date' => $ord['date'],
            'status' => $ord['status'],
            'paymentStatus' => $ord['paymentStatus'],
            'total' => (float)$ord['total'],
            'itemCount' => $itemCount ?: 1,
        ];
        if (!isset($custMap[$mobile])) {
            $custMap[$mobile] = [
                'mobile' => $mobile,
                'name' => $fullName,
                'email' => (string)($addr['email'] ?? ''),
                'city' => (string)($addr['city'] ?? ''),
                'state' => (string)($addr['state'] ?? ''),
                'pin' => (string)($addr['pin'] ?? ''),
                'addressLine' => implode(', ', $addrParts),
                'orderCount' => 1,
                'paidOrderCount' => $isPaid ? 1 : 0,
                'totalSpent' => $isPaid ? (float)$ord['total'] : 0.0,
                'lastOrderAt' => $ord['createdAt'],
                'lastOrderRef' => $ord['ref'],
                'chatCount' => 0,
                'recentOrders' => [$ordSummary],
            ];
        } else {
            $custMap[$mobile]['orderCount'] += 1;
            if ($isPaid) {
                $custMap[$mobile]['paidOrderCount'] += 1;
                $custMap[$mobile]['totalSpent'] += (float)$ord['total'];
            }
            if (count($custMap[$mobile]['recentOrders']) < 10) {
                $custMap[$mobile]['recentOrders'][] = $ordSummary;
            }
            if ($custMap[$mobile]['email'] === '' && !empty($addr['email'])) {
                $custMap[$mobile]['email'] = (string)$addr['email'];
            }
        }
    }

    foreach ($chatRows as $cr) {
        $mobile = substr((string)preg_replace('/\D+/', '', (string)($cr['phone'] ?? '')), -10);
        if ($mobile === '') {
            continue;
        }
        if (isset($custMap[$mobile])) {
            $custMap[$mobile]['chatCount'] += 1;
        } else {
            $custMap[$mobile] = [
                'mobile' => $mobile,
                'name' => (string)($cr['customer_name'] ?: 'Shopper'),
                'email' => '',
                'city' => '',
                'state' => '',
                'pin' => '',
                'addressLine' => '',
                'orderCount' => 0,
                'paidOrderCount' => 0,
                'totalSpent' => 0.0,
                'lastOrderAt' => gmdate('c', strtotime((string)$cr['created_at']) ?: time()),
                'lastOrderRef' => '',
                'chatCount' => 1,
                'recentOrders' => [],
            ];
        }
    }

    $customers = array_values($custMap);
    usort($customers, fn($a, $b) => strcmp((string)$b['lastOrderAt'], (string)$a['lastOrderAt']));
    sendJson(200, ['customers' => $customers]);
}

// Website Settings APIs
if ($method === 'GET' && $route === '/admin/site-settings') {
    requireAdmin($cfg, $pdo);
    sendJson(200, getEffectiveSiteSettings($pdo));
}

if ($method === 'PUT' && $route === '/admin/site-settings') {
    requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $cur = getEffectiveSiteSettings($pdo);
    $next = [
        'storeName' => isset($body['storeName']) && trim((string)$body['storeName']) !== '' ? substr(trim((string)$body['storeName']), 0, 60) : $cur['storeName'],
        'tagline' => isset($body['tagline']) ? substr(trim((string)$body['tagline']), 0, 120) : $cur['tagline'],
        'announcementText' => isset($body['announcementText']) ? substr(trim((string)$body['announcementText']), 0, 320) : $cur['announcementText'],
        'offerHeadline' => isset($body['offerHeadline']) && trim((string)$body['offerHeadline']) !== '' ? substr(trim((string)$body['offerHeadline']), 0, 80) : $cur['offerHeadline'],
        'supportEmail' => isset($body['supportEmail']) ? substr(trim((string)$body['supportEmail']), 0, 120) : $cur['supportEmail'],
        'supportPhone' => isset($body['supportPhone']) ? substr(trim((string)$body['supportPhone']), 0, 32) : $cur['supportPhone'],
        'shippingNote' => isset($body['shippingNote']) ? substr(trim((string)$body['shippingNote']), 0, 200) : $cur['shippingNote'],
        'footerCopyright' => isset($body['footerCopyright']) && trim((string)$body['footerCopyright']) !== '' ? substr(trim((string)$body['footerCopyright']), 0, 100) : $cur['footerCopyright'],
        'updatedAt' => gmdate('c'),
    ];
    $stmt = $pdo->prepare('UPDATE store_settings SET site_settings_json = ? WHERE id = 1');
    $stmt->execute([json_encode($next, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]);
    sendJson(200, $next);
}

// Category Management APIs
if ($method === 'GET' && $route === '/admin/categories') {
    requireAdmin($cfg, $pdo);
    sendJson(200, ['categories' => getEffectiveCategories($pdo, false)]);
}

if ($method === 'POST' && $route === '/admin/categories') {
    requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $label = substr(trim((string)($body['label'] ?? '')), 0, 64);
    $slug = sanitizeCategorySlug((string)($body['slug'] ?? $label));
    $theme = in_array(($body['colorTheme'] ?? ''), ['yellow', 'teal', 'blush', 'coral'], true) ? (string)$body['colorTheme'] : 'yellow';
    $sortOrder = isset($body['sortOrder']) && is_numeric($body['sortOrder'])
        ? (int)round((float)$body['sortOrder'])
        : (count(getEffectiveCategories($pdo, false)) + 1);
    $showOnHome = isset($body['showOnHome']) ? (bool)$body['showOnHome'] : true;

    if (strlen($label) < 2 || strlen($slug) < 2) {
        sendJson(400, ['error' => 'Category label (min 2 chars) and valid slug required.']);
    }
    $chk = $pdo->prepare('SELECT slug FROM categories WHERE slug = ? LIMIT 1');
    $chk->execute([$slug]);
    if ($chk->fetch()) {
        sendJson(409, ['error' => "Category \"{$slug}\" already exists."]);
    }
    $pdo->prepare('INSERT INTO categories (slug, label, color_theme, sort_order, show_on_home, hidden) VALUES (?, ?, ?, ?, ?, 0)')
        ->execute([$slug, $label, $theme, $sortOrder, $showOnHome ? 1 : 0]);
    sendJson(200, [
        'category' => ['slug' => $slug, 'label' => $label, 'colorTheme' => $theme, 'sortOrder' => $sortOrder, 'showOnHome' => $showOnHome, 'hidden' => false],
        'categories' => getEffectiveCategories($pdo, false),
    ]);
}

if ($method === 'PATCH' && preg_match('#^/admin/categories/([a-z0-9-]{2,64})$#', $route, $m)) {
    requireAdmin($cfg, $pdo);
    $slug = $m[1];
    $chk = $pdo->prepare('SELECT * FROM categories WHERE slug = ? LIMIT 1');
    $chk->execute([$slug]);
    $row = $chk->fetch();
    if (!$row) {
        sendJson(404, ['error' => 'Category not found']);
    }
    $body = getJsonBody();
    $label = (isset($body['label']) && strlen(trim((string)$body['label'])) >= 2) ? substr(trim((string)$body['label']), 0, 64) : (string)$row['label'];
    $theme = in_array(($body['colorTheme'] ?? ''), ['yellow', 'teal', 'blush', 'coral'], true) ? (string)$body['colorTheme'] : (string)$row['color_theme'];
    $sortOrder = isset($body['sortOrder']) && is_numeric($body['sortOrder']) ? (int)round((float)$body['sortOrder']) : (int)$row['sort_order'];
    $showOnHome = isset($body['showOnHome']) ? (bool)$body['showOnHome'] : (bool)((int)$row['show_on_home']);
    $hidden = isset($body['hidden']) ? (bool)$body['hidden'] : (bool)((int)$row['hidden']);

    $pdo->prepare('UPDATE categories SET label = ?, color_theme = ?, sort_order = ?, show_on_home = ?, hidden = ? WHERE slug = ?')
        ->execute([$label, $theme, $sortOrder, $showOnHome ? 1 : 0, $hidden ? 1 : 0, $slug]);
    $pdo->prepare('UPDATE products SET category_label = ? WHERE category = ?')->execute([$label, $slug]);
    sendJson(200, [
        'category' => ['slug' => $slug, 'label' => $label, 'colorTheme' => $theme, 'sortOrder' => $sortOrder, 'showOnHome' => $showOnHome, 'hidden' => $hidden],
        'categories' => getEffectiveCategories($pdo, false),
    ]);
}

if ($method === 'DELETE' && preg_match('#^/admin/categories/([a-z0-9-]{2,64})$#', $route, $m)) {
    requireAdmin($cfg, $pdo);
    $slug = $m[1];
    $allCats = getEffectiveCategories($pdo, false);
    if (count($allCats) <= 1) {
        sendJson(400, ['error' => 'At least one category must remain active.']);
    }
    $exists = false;
    foreach ($allCats as $c) {
        if ($c['slug'] === $slug) {
            $exists = true;
            break;
        }
    }
    if (!$exists) {
        sendJson(404, ['error' => 'Category not found']);
    }
    $body = getJsonBody();
    $reassignSlug = sanitizeCategorySlug((string)($_GET['reassignTo'] ?? ($body['reassignTo'] ?? '')));
    $fallbackCat = null;
    foreach ($allCats as $c) {
        if ($c['slug'] === $reassignSlug && $c['slug'] !== $slug) {
            $fallbackCat = $c;
            break;
        }
    }
    if ($fallbackCat === null) {
        foreach ($allCats as $c) {
            if ($c['slug'] !== $slug) {
                $fallbackCat = $c;
                break;
            }
        }
    }
    $pdo->prepare('DELETE FROM categories WHERE slug = ?')->execute([$slug]);
    if ($fallbackCat !== null) {
        $pdo->prepare('UPDATE products SET category = ?, category_label = ? WHERE category = ?')
            ->execute([$fallbackCat['slug'], $fallbackCat['label'], $slug]);
    }
    sendJson(200, ['ok' => true, 'categories' => getEffectiveCategories($pdo, false)]);
}

// Product Image Upload API (JPEG / PNG / WebP magic bytes + getimagesizefromstring, max 5MB)
if ($method === 'POST' && $route === '/admin/uploads') {
    requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $rawData = is_string($body['dataUrl'] ?? null)
        ? $body['dataUrl']
        : (is_string($body['dataBase64'] ?? null) ? $body['dataBase64'] : '');
    if ($rawData === '') {
        sendJson(400, ['error' => 'Missing image payload.']);
    }
    $b64 = trim((string)preg_replace('#^data:image/(?:jpeg|jpg|png|webp);base64,#i', '', $rawData));
    if ($b64 === '' || strlen($b64) > 7500000) {
        sendJson(400, ['error' => 'Image must be <= 5 MB in JPEG, PNG, or WebP format.']);
    }
    $bin = base64_decode($b64, true);
    if (!is_string($bin) || strlen($bin) < 12 || strlen($bin) > 5 * 1024 * 1024) {
        sendJson(400, ['error' => 'Invalid or oversized image file (max 5 MB).']);
    }

    $ext = '';
    if (substr($bin, 0, 3) === "\xFF\xD8\xFF") {
        $ext = 'jpg';
    } elseif (substr($bin, 0, 8) === "\x89PNG\r\n\x1A\n") {
        $ext = 'png';
    } elseif (substr($bin, 0, 4) === 'RIFF' && substr($bin, 8, 4) === 'WEBP') {
        $ext = 'webp';
    }
    $imgInfo = $ext !== '' ? @getimagesizefromstring($bin) : false;
    $allowedTypes = [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP];
    if ($ext === '' || !is_array($imgInfo) || !in_array($imgInfo[2] ?? 0, $allowedTypes, true)) {
        sendJson(400, ['error' => 'Only real JPEG, PNG, and WebP images are allowed.']);
    }

    $uploadsDir = dirname(__DIR__) . '/assets/uploads';
    if (!is_dir($uploadsDir) && !@mkdir($uploadsDir, 0755, true) && !is_dir($uploadsDir)) {
        sendJson(500, ['error' => 'Could not create uploads directory on server.']);
    }
    $htaccessUpload = $uploadsDir . '/.htaccess';
    if (!is_file($htaccessUpload)) {
        @file_put_contents(
            $htaccessUpload,
            "<IfModule mod_php.c>\n  php_flag engine off\n</IfModule>\n<FilesMatch \"\\.(php|phtml|php3|php4|php5|phar|pl|py|jsp|asp|sh|cgi|svg|html|htm)$\">\n  Require all denied\n</FilesMatch>\n"
        );
    }
    $fileName = 'prod_' . bin2hex(random_bytes(12)) . '.' . $ext;
    $destPath = $uploadsDir . '/' . $fileName;
    if (@file_put_contents($destPath, $bin) === false) {
        sendJson(500, ['error' => 'Could not save uploaded image to server disk.']);
    }
    if (basename(dirname(__DIR__, 2)) === 'hostinger-export') {
        $persistDir = dirname(__DIR__, 3) . '/storage/uploads';
        if (is_dir($persistDir) || @mkdir($persistDir, 0755, true)) {
            @file_put_contents($persistDir . '/' . $fileName, $bin);
        }
    }
    sendJson(200, ['ok' => true, 'url' => '/assets/uploads/' . $fileName, 'sizeBytes' => strlen($bin)]);
}

if ($method === 'GET' && $route === '/admin/products') {
    requireAdmin($cfg, $pdo);
    $cats = getEffectiveCategories($pdo, false);
    $catMap = [];
    foreach ($cats as $c) {
        $catMap[$c['slug']] = $c['label'];
    }
    $stmt = $pdo->query('SELECT * FROM products ORDER BY is_custom DESC, cat_order ASC, home_order ASC');
    $list = array_map(function ($r) use ($catMap) {
        $p = rowToProduct($r, false);
        if (isset($catMap[$p['category']])) {
            $p['categoryLabel'] = $catMap[$p['category']];
        }
        return $p;
    }, $stmt->fetchAll());
    sendJson(200, ['products' => $list, 'categories' => $cats]);
}

if ($method === 'POST' && $route === '/admin/products') {
    requireAdmin($cfg, $pdo);
    $body = getJsonBody();
    $title = substr(trim((string)($body['title'] ?? '')), 0, 140);
    $cats = getEffectiveCategories($pdo, false);
    $reqCat = sanitizeCategorySlug((string)($body['category'] ?? ''));
    $catObj = $cats[0] ?? ['slug' => 'shirt-short', 'label' => 'Shirt & Short'];
    foreach ($cats as $c) {
        if ($c['slug'] === $reqCat) {
            $catObj = $c;
            break;
        }
    }
    $price = (int)round((float)($body['price'] ?? 0));
    $mrp = max($price, (int)round((float)($body['mrp'] ?? $price)));
    $stockQty = isset($body['stockQty']) && is_numeric($body['stockQty']) ? max(0, min(100000, (int)round((float)$body['stockQty']))) : 100;
    $inStock = isset($body['inStock']) ? ((bool)$body['inStock'] && $stockQty > 0) : ($stockQty > 0);
    $sku = substr(trim((string)($body['sku'] ?? '')), 0, 64);
    $images = sanitizeImageArray($body['images'] ?? null, $body['image'] ?? null);
    $onHome = isset($body['onHome']) ? (bool)$body['onHome'] : true;
    $hidden = isset($body['hidden']) ? (bool)$body['hidden'] : false;
    $sizes = sanitizeSizesArray($body['sizes'] ?? null) ?? ['1-2 Years', '2-3 Years', '3-4 Years', '4-5 Years', '5-6 Years', '6-7 Years', '7-8 Years'];
    $descBlocks = buildDescriptionBlocks($body['description'] ?? null) ?? [[
        'type' => 'p',
        'text' => 'Soft, breathable cotton-rich kids outfit crafted for all-day comfort and playful style.',
    ]];

    if (strlen($title) < 3 || $price < 1 || count($images) === 0) {
        sendJson(400, ['error' => 'Valid title (min 3 chars), price (>= 1), and at least 1 valid image required.']);
    }

    $id = 'custom_' . bin2hex(random_bytes(6));
    $payload = [
        'id' => $id,
        'title' => $title,
        'category' => $catObj['slug'],
        'categoryLabel' => $catObj['label'],
        'price' => $price,
        'mrp' => $mrp,
        'stockQty' => $stockQty,
        'inStock' => $inStock,
        'sku' => $sku,
        'images' => $images,
        'rating' => 4.9,
        'reviewCount' => 18,
        'bars' => [88, 9, 2, 1, 0],
        'reviews' => [[
            'initial' => 'A',
            'name' => 'Ananya R.',
            'meta' => 'Mumbai · 2 days ago',
            'stars' => 5,
            'title' => 'Lovely quality',
            'body' => 'Soft fabric and vibrant finish. Kids loved wearing it right away.',
        ]],
        'sizes' => $sizes,
        'colors' => [],
        'variants' => [],
        'descriptionBlocks' => $descBlocks,
        'onHome' => $onHome,
        'homeOrder' => 0,
        'catOrder' => 0,
        'hidden' => $hidden,
        'isCustom' => true,
    ];

    $stmt = $pdo->prepare(
        'INSERT INTO products (id, title, category, category_label, price, mrp, stock_qty, in_stock, sku, images_json, payload_json, on_home, home_order, cat_order, hidden, is_custom) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1)'
    );
    $stmt->execute([
        $id,
        $title,
        $catObj['slug'],
        $catObj['label'],
        $price,
        $mrp,
        $stockQty,
        $inStock ? 1 : 0,
        $sku,
        json_encode($images, JSON_UNESCAPED_SLASHES),
        json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        $onHome ? 1 : 0,
        $hidden ? 1 : 0,
    ]);
    sendJson(200, ['product' => $payload]);
}

if ($method === 'PATCH' && preg_match('#^/admin/products/([a-zA-Z0-9_-]{1,80})$#', $route, $m)) {
    requireAdmin($cfg, $pdo);
    $id = $m[1];
    $stmt = $pdo->prepare('SELECT * FROM products WHERE id = ? LIMIT 1');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    if (!$row) {
        sendJson(404, ['error' => 'Product not found']);
    }
    $prod = rowToProduct($row, false);
    $body = getJsonBody();

    if (isset($body['title']) && strlen(trim((string)$body['title'])) >= 3) {
        $prod['title'] = substr(trim((string)$body['title']), 0, 140);
    }
    if (isset($body['price']) && is_numeric($body['price']) && (float)$body['price'] >= 1) {
        $prod['price'] = (int)round((float)$body['price']);
    }
    if (isset($body['mrp']) && is_numeric($body['mrp']) && (float)$body['mrp'] >= 1) {
        $prod['mrp'] = max((int)$prod['price'], (int)round((float)$body['mrp']));
    }
    if (isset($body['stockQty']) && is_numeric($body['stockQty'])) {
        $nextStock = max(0, min(100000, (int)round((float)$body['stockQty'])));
        $prod['stockQty'] = $nextStock;
        if (!isset($body['inStock'])) {
            $prod['inStock'] = $nextStock > 0;
        }
    }
    if (isset($body['inStock'])) {
        $prod['inStock'] = (bool)$body['inStock'];
    }
    if (isset($body['sku'])) {
        $prod['sku'] = substr(trim((string)$body['sku']), 0, 64);
    }
    if (isset($body['category'])) {
        $reqCat = sanitizeCategorySlug((string)$body['category']);
        foreach (getEffectiveCategories($pdo, false) as $c) {
            if ($c['slug'] === $reqCat) {
                $prod['category'] = $c['slug'];
                $prod['categoryLabel'] = $c['label'];
                break;
            }
        }
    }
    if (isset($body['onHome'])) {
        $prod['onHome'] = (bool)$body['onHome'];
    }
    if (isset($body['hidden'])) {
        $prod['hidden'] = (bool)$body['hidden'];
    }
    if (isset($body['images']) && is_array($body['images'])) {
        $imgs = sanitizeImageArray($body['images']);
        if (count($imgs) > 0) {
            $prod['images'] = $imgs;
        }
    } elseif (isset($body['image'])) {
        $img = trim((string)$body['image']);
        if (isSafeImageUrl($img)) {
            $rest = array_slice($prod['images'] ?? [], 1);
            $prod['images'] = array_merge([$img], $rest);
        }
    }
    $nextSizes = sanitizeSizesArray($body['sizes'] ?? null);
    if ($nextSizes !== null) {
        $prod['sizes'] = $nextSizes;
    }
    $nextBlocks = buildDescriptionBlocks($body['description'] ?? null);
    if ($nextBlocks !== null) {
        $prod['descriptionBlocks'] = $nextBlocks;
        $prod['descriptionHtml'] = '';
    }

    $upd = $pdo->prepare(
        'UPDATE products SET title = ?, category = ?, category_label = ?, price = ?, mrp = ?, stock_qty = ?, in_stock = ?, sku = ?, images_json = ?, payload_json = ?, on_home = ?, hidden = ? WHERE id = ?'
    );
    $upd->execute([
        $prod['title'],
        $prod['category'],
        $prod['categoryLabel'],
        (int)$prod['price'],
        (int)$prod['mrp'],
        (int)($prod['stockQty'] ?? 100),
        !empty($prod['inStock']) ? 1 : 0,
        (string)($prod['sku'] ?? ''),
        json_encode($prod['images'], JSON_UNESCAPED_SLASHES),
        json_encode($prod, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        !empty($prod['onHome']) ? 1 : 0,
        !empty($prod['hidden']) ? 1 : 0,
        $id,
    ]);
    sendJson(200, ['product' => $prod]);
}

if ($method === 'DELETE' && preg_match('#^/admin/products/([a-zA-Z0-9_-]{1,80})$#', $route, $m)) {
    requireAdmin($cfg, $pdo);
    $id = $m[1];
    $pdo->prepare('DELETE FROM products WHERE id = ?')->execute([$id]);
    sendJson(200, ['ok' => true, 'deletedId' => $id]);
}

sendJson(404, ['error' => 'API route not found']);
