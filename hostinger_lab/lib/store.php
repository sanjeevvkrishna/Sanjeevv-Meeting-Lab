<?php
declare(strict_types=1);

// Tiny file store. The file starts with a PHP line that stops execution, so even if the web server
// ever served it as text the JSON below that line would not be shown.
const STORE_GUARD = "<?php http_response_code(404); exit; ?>\n";

function data_dir(): string
{
    static $dir = null;
    if ($dir === null) {
        $dir = rtrim(env_or('LAB_DATA_DIR', __DIR__ . '/../data'), '/\\');
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        $htaccess = $dir . '/.htaccess';
        if (!is_file($htaccess)) {
            @file_put_contents($htaccess, "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
        }
    }
    return $dir;
}

function store_default(): array
{
    return ['password_hash' => null, 'pwv' => '', 'token' => null, 'limits' => [], 'working_models' => []];
}

function store_read(): array
{
    $path = data_dir() . '/store.php';
    $raw = is_file($path) ? @file_get_contents($path) : false;
    if ($raw === false || strlen($raw) <= strlen(STORE_GUARD)) {
        return store_default();
    }
    $data = json_decode(substr($raw, strlen(STORE_GUARD)), true);
    return is_array($data) ? $data + store_default() : store_default();
}

function store_update(callable $change)
{
    $lock = fopen(data_dir() . '/store.lock', 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        json_out(500, ['error' => 'Server storage is not writable.']);
    }
    try {
        $state = store_read();
        $result = $change($state);
        $path = data_dir() . '/store.php';
        $temp = $path . '.tmp';
        if (@file_put_contents($temp, STORE_GUARD . json_encode($state)) === false || !@rename($temp, $path)) {
            json_out(500, ['error' => 'Server storage is not writable.']);
        }
        @chmod($path, 0600);
        return $result;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function recent_hits(array $times, int $window): array
{
    $now = time();
    return array_values(array_filter($times, fn($t) => $now - $t < $window));
}

function rate_blocked(string $key, int $max, int $window): bool
{
    $limits = store_read()['limits'];
    return count(recent_hits($limits[$key] ?? [], $window)) >= $max;
}

function rate_hit(string $key, int $window): void
{
    store_update(function (array &$state) use ($key, $window) {
        $state['limits'][$key] = recent_hits($state['limits'][$key] ?? [], $window);
        $state['limits'][$key][] = time();
        foreach ($state['limits'] as $name => $times) {
            if (!recent_hits($times, 3600)) {
                unset($state['limits'][$name]);
            }
        }
    });
}
