<?php
declare(strict_types=1);

function auth_session_start(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $dir = data_dir() . '/sessions';
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    session_save_path($dir);
    session_name('lab_session');
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    ini_set('session.gc_maxlifetime', (string) SESSION_SECONDS);
    ini_set('session.gc_probability', '1');
    ini_set('session.gc_divisor', '50');
    session_set_cookie_params([
        'lifetime' => SESSION_SECONDS,
        'path' => base_path() === '' ? '/' : base_path(),
        'httponly' => true,
        'samesite' => 'Strict',
        'secure' => is_https(),
    ]);
    session_start();
}

function password_is_set(): bool
{
    return !empty(store_read()['password_hash']);
}

function auth_logged_in(): bool
{
    if (empty($_COOKIE['lab_session'])) {
        return false;
    }
    auth_session_start();
    $pwv = (string) store_read()['pwv'];
    return ($_SESSION['ok'] ?? false) === true
        && $pwv !== ''
        && hash_equals($pwv, (string) ($_SESSION['pwv'] ?? ''))
        && time() - (int) ($_SESSION['at'] ?? 0) < SESSION_SECONDS;
}

function same_email(string $a, string $b): bool
{
    return hash_equals(strtolower(trim($a)), strtolower(trim($b)));
}

function handle_login(array $body): void
{
    $ip = client_ip();
    if (rate_blocked("login:$ip", 5, 300)) {
        json_out(429, ['error' => 'Too many attempts. Try again in a few minutes.']);
    }
    $email = (string) ($body['email'] ?? $body['username'] ?? '');
    $password = (string) ($body['password'] ?? '');
    $stored = store_read();
    $hash = $stored['password_hash'];
    if (empty($hash)) {
        json_out(409, ['error' => 'No password has been created yet. Use "Create your password".', 'setupNeeded' => true]);
    }
    // Always run the hash check so the response time does not reveal whether the email matched.
    $passwordOk = password_verify($password, $hash);
    if (!(same_email($email, (string) cfg('allowed_email')) && $passwordOk)) {
        rate_hit("login:$ip", 300);
        json_out(401, ['error' => 'Wrong email or password.']);
    }
    auth_session_start();
    session_regenerate_id(true);
    $_SESSION = ['ok' => true, 'pwv' => $stored['pwv'], 'at' => time()];
    json_out(200, ['ok' => true]);
}

function handle_logout(): void
{
    if (!empty($_COOKIE['lab_session'])) {
        auth_session_start();
        $_SESSION = [];
        session_destroy();
    }
    $path = base_path() === '' ? '/' : base_path();
    setcookie('lab_session', '', ['expires' => 1, 'path' => $path, 'httponly' => true, 'samesite' => 'Strict', 'secure' => is_https()]);
    json_out(200, ['ok' => true]);
}

function send_mail(string $to, string $subject, string $text): bool
{
    $from = (string) cfg('mail_from');
    if (env_or('LAB_MAIL_MODE', 'mail') === 'file') {
        return @file_put_contents(data_dir() . '/outbox.log', json_encode(['to' => $to, 'subject' => $subject, 'text' => $text]) . "\n", FILE_APPEND) !== false;
    }
    $headers = implode("\r\n", [
        'From: ' . cfg('app_name') . ' <' . $from . '>',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
    ]);
    return @mail($to, '=?UTF-8?B?' . base64_encode($subject) . '?=', $text, $headers, '-f' . $from);
}

// Asks for a one-time link. The answer is always the same so it cannot be used to probe for the address.
function handle_link_request(array $body): void
{
    $ip = client_ip();
    if (rate_blocked("mail:$ip", 5, 3600) || rate_blocked('mail:all', 6, 3600)) {
        json_out(429, ['error' => 'Too many requests. Please try again later.']);
    }
    rate_hit("mail:$ip", 3600);
    $reply = ['ok' => true, 'message' => 'If that address is allowed, a link is on its way. Check your inbox and spam folder.'];
    if (!same_email((string) ($body['email'] ?? ''), (string) cfg('allowed_email'))) {
        json_out(200, $reply);
    }
    rate_hit('mail:all', 3600);
    $setup = !password_is_set();
    $token = bin2hex(random_bytes(32));
    store_update(function (array &$state) use ($token, $setup) {
        $state['token'] = ['hash' => hash('sha256', $token), 'expires' => time() + TOKEN_SECONDS, 'purpose' => $setup ? 'setup' : 'reset'];
    });
    $link = rtrim((string) cfg('site_url'), '/') . '/login?token=' . $token;
    $name = (string) cfg('app_name');
    $subject = $setup ? "Create your password - $name" : "Reset your password - $name";
    $text = ($setup ? "Use this link to create your password:\n\n" : "Use this link to choose a new password:\n\n")
        . $link . "\n\nThe link works once and expires in 30 minutes.\nIf you did not ask for this, you can ignore this email; nothing was changed.\n";
    send_mail((string) cfg('allowed_email'), $subject, $text);
    json_out(200, $reply);
}

function token_state(string $token): ?array
{
    $saved = store_read()['token'];
    if (!is_array($saved) || $token === '' || (int) $saved['expires'] < time()) {
        return null;
    }
    return hash_equals((string) $saved['hash'], hash('sha256', $token)) ? $saved : null;
}

function handle_token_check(string $token): void
{
    $ip = client_ip();
    if (rate_blocked("token:$ip", 10, 600)) {
        json_out(429, ['error' => 'Too many attempts. Try again later.']);
    }
    $saved = token_state($token);
    if ($saved === null) {
        rate_hit("token:$ip", 600);
    }
    json_out(200, ['valid' => $saved !== null, 'purpose' => $saved['purpose'] ?? null]);
}

function handle_password_set(array $body): void
{
    $ip = client_ip();
    if (rate_blocked("token:$ip", 10, 600)) {
        json_out(429, ['error' => 'Too many attempts. Try again later.']);
    }
    if (token_state((string) ($body['token'] ?? '')) === null) {
        rate_hit("token:$ip", 600);
        json_out(400, ['error' => 'This link is invalid or has expired. Request a new one.']);
    }
    $password = (string) ($body['password'] ?? '');
    if (strlen($password) < 10) {
        json_out(400, ['error' => 'Use at least 10 characters.']);
    }
    if (strlen($password) > 72) {
        json_out(400, ['error' => 'Use at most 72 characters.']);
    }
    if (same_email($password, (string) cfg('allowed_email'))) {
        json_out(400, ['error' => 'The password cannot be your email address.']);
    }
    $hash = password_hash($password, PASSWORD_DEFAULT);
    store_update(function (array &$state) use ($hash) {
        $state['password_hash'] = $hash;
        $state['pwv'] = bin2hex(random_bytes(8));
        $state['token'] = null;
        foreach (array_keys($state['limits']) as $key) {
            if (str_starts_with($key, 'login:')) {
                unset($state['limits'][$key]);
            }
        }
    });
    json_out(200, ['ok' => true]);
}
