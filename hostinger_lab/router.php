<?php
declare(strict_types=1);

require __DIR__ . '/lib/util.php';
require __DIR__ . '/lib/store.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/relay.php';

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Frame-Options: DENY');

const MIME = [
    'html' => 'text/html; charset=utf-8', 'js' => 'text/javascript; charset=utf-8', 'css' => 'text/css; charset=utf-8',
    'json' => 'application/json', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'svg' => 'image/svg+xml',
    'ico' => 'image/x-icon', 'webp' => 'image/webp', 'txt' => 'text/plain; charset=utf-8',
];

function static_root(): string
{
    foreach ([__DIR__ . '/static', __DIR__ . '/../static'] as $dir) {
        if (is_dir($dir)) {
            return realpath($dir);
        }
    }
    return '';
}

function serve_file(string $path): void
{
    $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
    header('Content-Type: ' . MIME[$ext]);
    header('Cache-Control: no-store');
    header('Content-Length: ' . filesize($path));
    readfile($path);
    exit;
}

function not_found(): void
{
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not found';
    exit;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uri = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$base = base_path();
if ($base !== '' && ($uri === $base)) {
    redirect($base . '/' . (isset($_SERVER['QUERY_STRING']) && $_SERVER['QUERY_STRING'] !== '' ? '?' . $_SERVER['QUERY_STRING'] : ''));
}
if ($base !== '' && str_starts_with($uri, $base . '/')) {
    $uri = substr($uri, strlen($base));
}
$path = rawurldecode($uri);
if ($path === '' || $path[0] !== '/' || str_contains($path, "\0")) {
    not_found();
}

if ($method === 'POST') {
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '' && strcasecmp((string) parse_url($origin, PHP_URL_HOST) . ((($p = parse_url($origin, PHP_URL_PORT)) !== null) ? ':' . $p : ''), (string) ($_SERVER['HTTP_HOST'] ?? '')) !== 0) {
        json_out(403, ['error' => 'Cross-site request blocked.']);
    }
}

// Public auth endpoints
if ($path === '/api/auth/state' && $method === 'GET') {
    json_out(200, ['passwordSet' => password_is_set()]);
}
if ($path === '/api/auth/request' && $method === 'POST') {
    handle_link_request(read_json_body());
}
if ($path === '/api/auth/token' && $method === 'GET') {
    handle_token_check((string) ($_GET['token'] ?? ''));
}
if ($path === '/api/auth/reset' && $method === 'POST') {
    handle_password_set(read_json_body());
}
if ($path === '/api/login' && $method === 'POST') {
    handle_login(read_json_body());
}
if ($path === '/api/logout' && $method === 'POST') {
    handle_logout();
}

$loggedIn = auth_logged_in();

if ($path === '/api/session') {
    json_out(200, ['authRequired' => true, 'authenticated' => $loggedIn]);
}
if ($path === '/login' || $path === '/login.html') {
    if ($loggedIn && !isset($_GET['token'])) {
        redirect('./');
    }
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    readfile(__DIR__ . '/login.html');
    exit;
}
if ($path === '/banner.jpg' && $method === 'GET') {
    $banner = static_root() !== '' ? realpath(static_root() . '/banner.jpg') : false;
    if ($banner !== false && is_file($banner)) {
        serve_file($banner);
    }
    not_found();
}
if (!$loggedIn) {
    if (str_starts_with($path, '/api/')) {
        json_out(401, ['error' => 'Please sign in first.']);
    }
    redirect($base . '/login');
}

if ($path === '/api/commands') {
    json_out(200, ['commands' => []]);
}
if ($path === '/api/meeting-status') {
    json_out(200, new stdClass());
}
if ($path === '/api/chat' && $method === 'POST') {
    relay_chat(read_json_body());
}
if ($path === '/api/transcribe' && $method === 'POST') {
    relay_transcribe(read_json_body());
}
if (str_starts_with($path, '/api/')) {
    not_found();
}

// Static files
if ($path === '/') {
    $path = '/index.html';
}
$root = static_root();
$ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
$real = $root !== '' ? realpath($root . $path) : false;
if ($real === false || !isset(MIME[$ext]) || !is_file($real) || !str_starts_with($real, $root . DIRECTORY_SEPARATOR)
    || basename($real) === 'login.html') {
    not_found();
}
serve_file($real);
