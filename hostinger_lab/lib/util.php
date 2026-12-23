<?php
declare(strict_types=1);

const SESSION_SECONDS = 12 * 3600;
const TOKEN_SECONDS = 30 * 60;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

function cfg(string $key)
{
    static $config = null;
    if ($config === null) {
        $config = require __DIR__ . '/../config.php';
    }
    if ($key === 'site_url' && getenv('LAB_SITE_URL')) {
        return getenv('LAB_SITE_URL');
    }
    return $config[$key] ?? null;
}

function env_or(string $name, string $default): string
{
    $value = getenv($name);
    return ($value !== false && $value !== '') ? $value : $default;
}

function json_out(int $status, array $body, array $headers = []): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    foreach ($headers as $name => $value) {
        header("$name: $value");
    }
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function redirect(string $to): void
{
    http_response_code(302);
    header('Location: ' . $to);
    header('Cache-Control: no-store');
    exit;
}

function read_json_body(): array
{
    $length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($length <= 0 || $length > MAX_BODY_BYTES) {
        json_out(400, ['error' => 'Request body is missing or too large.']);
    }
    $data = json_decode((string) file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1), true);
    if (!is_array($data)) {
        json_out(400, ['error' => 'Invalid payload format.']);
    }
    return $data;
}

function is_https(): bool
{
    $https = $_SERVER['HTTPS'] ?? '';
    return ($https !== '' && strtolower($https) !== 'off') || strtolower($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
}

function client_ip(): string
{
    return (string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
}

// "/lab" when installed in public_html/lab, "" when served from a site root (local testing).
function base_path(): string
{
    $override = getenv('LAB_BASE_PATH');
    if ($override !== false) {
        return rtrim($override, '/');
    }
    $script = (string) ($_SERVER['SCRIPT_NAME'] ?? '');
    return basename($script) === 'router.php' ? rtrim(dirname($script), '/\\') : '';
}
