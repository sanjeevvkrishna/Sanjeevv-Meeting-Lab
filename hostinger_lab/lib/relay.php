<?php
declare(strict_types=1);

const FALLBACK_CODES = [400, 404, 429, 500, 502, 503, 504];
const NON_CHAT_WORDS = ['embed', 'whisper', 'tts', 'image', 'vision-preview', 'audio', 'live', 'guard', 'moderation',
    'imagen', 'veo', 'aqa', 'robotics', 'computer-use', 'transcribe', 'dall', 'davinci', 'babbage'];

function public_ip(string $ip): bool
{
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
        return false;
    }
    return !str_starts_with(strtolower($ip), '::ffff:');
}

// Returns connection info for a public https provider, or null. Only public addresses are allowed, so this
// server cannot be pointed at private or internal addresses.
function provider_check(string $baseUrl): ?array
{
    $parts = parse_url($baseUrl);
    if (!is_array($parts) || empty($parts['host']) || empty($parts['scheme'])) {
        return null;
    }
    $scheme = strtolower($parts['scheme']);
    $port = (int) ($parts['port'] ?? ($scheme === 'https' ? 443 : 80));
    if (env_or('LAB_TEST_ALLOW_HTTP_UPSTREAM', '') === '1') { // automated tests only
        return in_array($scheme, ['http', 'https'], true) ? ['pin' => null, 'test' => true] : null;
    }
    $host = strtolower(trim($parts['host'], '[]'));
    if ($scheme !== 'https' || $host === 'localhost' || str_ends_with($host, '.localhost')
        || str_ends_with($host, '.local') || str_ends_with($host, '.internal')) {
        return null;
    }
    $isIp = filter_var($host, FILTER_VALIDATE_IP) !== false;
    $ips = [];
    if ($isIp) {
        $ips = [$host];
    } else {
        $ips = gethostbynamel($host) ?: [];
        foreach (@dns_get_record($host, DNS_AAAA) ?: [] as $record) {
            if (!empty($record['ipv6'])) {
                $ips[] = $record['ipv6'];
            }
        }
    }
    if (!$ips) {
        return null;
    }
    foreach ($ips as $ip) {
        if (!public_ip($ip)) {
            return null;
        }
    }
    $v4 = array_values(array_filter($ips, fn($ip) => filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false));
    return ['pin' => (!$isIp && $v4) ? "$host:$port:" . implode(',', $v4) : null, 'test' => false];
}

function stream_headers(): void
{
    while (ob_get_level() > 0) {
        ob_end_flush();
    }
    http_response_code(200);
    header('Content-Type: text/event-stream');
    header('Cache-Control: no-cache');
    header('X-Accel-Buffering: no');
    header('X-LiteSpeed-Buffering: no');
}

function upstream_request(array $check, string $url, array $headers, $postFields, int $timeout, bool $streamOut = false): array
{
    $code = 0;
    $buffer = '';
    $started = false;
    $options = [
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_USERAGENT => 'practice-lab/1.0',
        CURLOPT_PROTOCOLS => $check['test'] ? (CURLPROTO_HTTP | CURLPROTO_HTTPS) : CURLPROTO_HTTPS,
        CURLOPT_HEADERFUNCTION => function ($handle, string $line) use (&$code) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $match)) {
                $code = (int) $match[1];
            }
            return strlen($line);
        },
        CURLOPT_WRITEFUNCTION => function ($handle, string $data) use (&$code, &$buffer, &$started, $streamOut) {
            if ($streamOut && $code === 200) {
                if (!$started) {
                    stream_headers();
                    $started = true;
                }
                echo $data;
                flush();
            } elseif (strlen($buffer) < MAX_BODY_BYTES) {
                $buffer .= $data;
            }
            return strlen($data);
        },
    ];
    if ($postFields !== null) {
        $options[CURLOPT_POST] = true;
        $options[CURLOPT_POSTFIELDS] = $postFields;
    }
    if (!empty($check['pin'])) {
        $options[CURLOPT_RESOLVE] = [$check['pin']];
    }
    $handle = curl_init($url);
    curl_setopt_array($handle, $options);
    $ok = curl_exec($handle);
    $error = $ok === false ? curl_error($handle) : '';
    curl_close($handle);
    return ['code' => $code, 'body' => $buffer, 'started' => $started, 'error' => $error];
}

function model_rank(string $id): array
{
    $name = strtolower($id);
    preg_match_all('/\d+/', $name, $found);
    $numbers = array_map('intval', array_slice($found[0], 0, 2));
    $stable = !(str_contains($name, 'preview') || str_contains($name, 'exp') || str_contains($name, 'latest-') || str_contains($name, '-0'));
    $speed = (str_contains($name, 'flash') && !str_contains($name, 'lite')) ? 2 : ((str_contains($name, 'lite') || str_contains($name, 'mini')) ? 1 : 0);
    return [$stable ? 1 : 0, $speed, $numbers];
}

function compare_rank(array $a, array $b): int
{
    foreach ([0, 1] as $i) {
        if ($a[$i] !== $b[$i]) {
            return $a[$i] <=> $b[$i];
        }
    }
    $count = min(count($a[2]), count($b[2]));
    for ($i = 0; $i < $count; $i++) {
        if ($a[2][$i] !== $b[2][$i]) {
            return $a[2][$i] <=> $b[2][$i];
        }
    }
    return count($a[2]) <=> count($b[2]);
}

function pick_models(array $check, string $baseUrl, string $apiKey, string $exclude = '', int $limit = 4): array
{
    $reply = upstream_request($check, $baseUrl . '/models', ['Authorization: Bearer ' . $apiKey], null, 15);
    $rows = [];
    if ($reply['code'] === 200) {
        $decoded = json_decode($reply['body'], true);
        $rows = is_array($decoded) && is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
    }
    $gemini = str_contains($baseUrl, 'generativelanguage');
    if (!$rows && $gemini) {
        $rows = array_map(fn($id) => ['id' => $id], ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite']);
    }
    $ids = [];
    foreach ($rows as $row) {
        $name = is_array($row) ? (string) ($row['id'] ?? '') : '';
        $name = str_starts_with($name, 'models/') ? substr($name, 7) : $name;
        if ($name === '' || $name === $exclude) {
            continue;
        }
        foreach (NON_CHAT_WORDS as $word) {
            if (str_contains(strtolower($name), $word)) {
                continue 2;
            }
        }
        if (!$gemini || str_starts_with($name, 'gemini')) {
            $ids[] = $name;
        }
    }
    $ids = array_values(array_unique($ids));
    usort($ids, fn($a, $b) => compare_rank(model_rank($b), model_rank($a)));
    return array_slice($ids, 0, $limit);
}

function relay_chat(array $payload): void
{
    foreach (['api_key', 'base_url', 'model', 'messages'] as $key) {
        if (!array_key_exists($key, $payload)) {
            json_out(400, ['error' => 'Invalid payload format.']);
        }
    }
    $apiKey = trim((string) $payload['api_key']);
    $baseUrl = rtrim(trim((string) $payload['base_url']), '/');
    $model = trim((string) $payload['model']);
    $messages = $payload['messages'];
    $stream = (bool) ($payload['stream'] ?? false);
    if ($apiKey === '' || $model === '' || !is_array($messages) || !$messages) {
        json_out(400, ['error' => 'API key, model, and messages are required.']);
    }
    $check = provider_check($baseUrl);
    if ($check === null) {
        json_out(400, ['error' => 'The base URL must be an https URL.']);
    }
    set_time_limit(150);

    $headers = ['Content-Type: application/json', 'Authorization: Bearer ' . $apiKey];
    $call = fn(string $name) => upstream_request($check, $baseUrl . '/chat/completions', $headers,
        json_encode(['model' => $name, 'messages' => $messages, 'stream' => $stream], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        120, $stream);
    $fail = fn(int $code, string $body) => json_out($code, ['error' => "Provider returned $code: " . substr($body, 0, 500)]);

    $cacheKey = $baseUrl . '|' . $model;
    $reply = $call(store_read()['working_models'][$cacheKey] ?? $model);
    if ($reply['code'] === 0) {
        json_out(502, ['error' => 'Could not reach the provider: ' . $reply['error']]);
    }
    if ($reply['code'] !== 200) {
        if (!in_array($reply['code'], FALLBACK_CODES, true)) {
            $fail($reply['code'], $reply['body']);
        }
        $body = $reply['body'];
        $lastCode = $reply['code'];
        // Providers often name the replacement model in the error itself; try it first.
        preg_match_all('/use\s+(?:models\/)?([A-Za-z0-9._\-]+)/', $body, $found);
        $candidates = array_merge($found[1], pick_models($check, $baseUrl, $apiKey, $model));
        if (str_contains($baseUrl, 'generativelanguage')) {
            array_push($candidates, 'gemini-3.8-flash', 'gemini-flash-latest');
        }
        $reply = null;
        foreach (array_unique($candidates) as $candidate) {
            if ($candidate === $model) {
                continue;
            }
            $try = $call($candidate);
            if ($try['code'] === 200) {
                store_update(function (array &$state) use ($cacheKey, $candidate) {
                    $state['working_models'][$cacheKey] = $candidate;
                });
                $reply = $try;
                break;
            }
            if ($try['code'] === 0) {
                continue;
            }
            if (!in_array($try['code'], FALLBACK_CODES, true)) {
                $fail($try['code'], $try['body']);
            }
            $body = $try['body'];
            $lastCode = $try['code'];
        }
        if ($reply === null) {
            $fail($lastCode, $body);
        }
    }

    if ($stream) {
        if (!$reply['started']) {
            stream_headers();
        }
        exit;
    }
    $decoded = json_decode($reply['body'], true);
    $text = $decoded['choices'][0]['message']['content'] ?? null;
    if (!is_string($text)) {
        json_out(502, ['error' => 'Unexpected response from the provider.']);
    }
    json_out(200, ['text' => $text]);
}

function relay_transcribe(array $payload): void
{
    $apiKey = trim((string) ($payload['api_key'] ?? ''));
    $baseUrl = rtrim(trim((string) ($payload['base_url'] ?? '')), '/');
    $model = trim((string) ($payload['model'] ?? ''));
    $audio = base64_decode((string) ($payload['audio_base64'] ?? ''), true);
    $language = trim((string) ($payload['language'] ?? ''));
    if ($audio === false || !isset($payload['api_key'], $payload['base_url'], $payload['model'], $payload['audio_base64'])) {
        json_out(400, ['error' => 'Send api_key, base_url, model, and audio_base64.']);
    }
    $check = provider_check($baseUrl);
    if ($apiKey === '' || $model === '' || $audio === '' || $check === null) {
        json_out(400, ['error' => 'A key, model, audio and an https base URL are required.']);
    }
    set_time_limit(100);
    $file = tempnam(sys_get_temp_dir(), 'aud');
    file_put_contents($file, $audio);
    try {
        $fields = ['model' => $model, 'response_format' => 'json', 'file' => new CURLFile($file, 'audio/wav', 'audio.wav')];
        if ($language !== '') {
            $fields['language'] = $language;
        }
        $reply = upstream_request($check, $baseUrl . '/audio/transcriptions', ['Authorization: Bearer ' . $apiKey], $fields, 60);
    } finally {
        @unlink($file);
    }
    if ($reply['code'] === 0) {
        json_out(502, ['error' => 'Could not reach the provider: ' . $reply['error']]);
    }
    if ($reply['code'] !== 200) {
        json_out($reply['code'], ['error' => "Provider returned {$reply['code']}: " . substr($reply['body'], 0, 500)]);
    }
    $decoded = json_decode($reply['body'], true);
    if (!is_array($decoded)) {
        json_out(502, ['error' => 'Unexpected response from the provider.']);
    }
    json_out(200, ['text' => (string) ($decoded['text'] ?? '')]);
}
