<?php
/**
 * Puente inverso ligero para DreamHost -> Samsung A21s (Termux).
 * Sirve index.html siempre fresco desde Termux y auto-cachea /assets/* en GET.
 * Subdominio: https://scrollwpp.acochoba.com
 */
declare(strict_types=1);

const TARGET_FILE = __DIR__ . '/.bridge_target.json';
const VERSION_FILE = __DIR__ . '/.web_version.txt';
const SECRET_FILE = __DIR__ . '/.bridge_secret.php';

function json_response(int $code, array $payload): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

function load_bridge_secret(): string {
    if (is_file(SECRET_FILE)) {
        $val = require SECRET_FILE;
        if (is_string($val) && $val !== '') return $val;
    }
    $envVal = getenv('BRIDGE_SECRET');
    if (is_string($envVal) && $envVal !== '') return $envVal;
    json_response(500, ['error' => 'Falta .bridge_secret.php en DreamHost.']);
    return '';
}

$uri = $_SERVER['REQUEST_URI'] ?? '/';
$path = parse_url($uri, PHP_URL_PATH) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

// 1) Registro automático del túnel enviado desde Termux en el A21s
if ($path === '/_bridge/register' && $method === 'POST') {
    $expected = load_bridge_secret();
    $secret = $_SERVER['HTTP_X_BRIDGE_SECRET'] ?? '';
    if (!hash_equals($expected, $secret)) {
        json_response(401, ['error' => 'Secreto de puente inválido']);
    }
    $raw = file_get_contents('php://input') ?: '';
    $data = json_decode($raw, true);
    $tunnelUrl = is_array($data) ? trim((string)($data['tunnel_url'] ?? '')) : '';
    if (!preg_match('#^https://[a-zA-Z0-9.-]+$#', $tunnelUrl)) {
        json_response(400, ['error' => 'tunnel_url inválido']);
    }
    $record = [
        'tunnel_url' => rtrim($tunnelUrl, '/'),
        'updated_at' => gmdate('c'),
    ];
    $tmp = TARGET_FILE . '.tmp';
    $encoded = json_encode($record);
    if (file_put_contents($tmp, $encoded, LOCK_EX) === false) {
        @unlink($tmp);
        json_response(500, ['error' => 'DreamHost no pudo guardar el túnel; verifica permisos de escritura.']);
    }
    if (!@rename($tmp, TARGET_FILE)) {
        @unlink($tmp);
        json_response(500, ['error' => 'DreamHost no pudo activar el nuevo túnel.']);
    }
    json_response(200, ['ok' => true, 'updated_at' => $record['updated_at']]);
}

// 2) Estado rápido del enlace (sin exponer la URL interna)
if ($path === '/_bridge/status' && $method === 'GET') {
    $version = is_file(VERSION_FILE) ? trim((string)file_get_contents(VERSION_FILE)) : null;
    if (!is_file(TARGET_FILE)) {
        json_response(200, [
            'ok' => true,
            'configured' => false,
            'connected' => false,
            'reachable' => false,
            'version' => $version,
        ]);
    }
    $info = json_decode((string)file_get_contents(TARGET_FILE), true);
    $tunnelUrl = is_array($info) ? rtrim((string)($info['tunnel_url'] ?? ''), '/') : '';
    $reachable = false;
    if ($tunnelUrl !== '') {
        $probe = curl_init($tunnelUrl . '/api/health');
        curl_setopt_array($probe, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_TIMEOUT => 6,
            CURLOPT_CONNECTTIMEOUT => 4,
        ]);
        $probeBody = curl_exec($probe);
        $probeStatus = (int)curl_getinfo($probe, CURLINFO_HTTP_CODE);
        curl_close($probe);
        $reachable = $probeStatus === 200 && is_string($probeBody) && strpos($probeBody, '"ok":true') !== false;
    }
    $updatedAt = is_array($info) ? ($info['updated_at'] ?? null) : null;
    $updatedTs = is_string($updatedAt) ? strtotime($updatedAt) : false;
    json_response(200, [
        'ok' => true,
        'configured' => $tunnelUrl !== '',
        'connected' => $reachable,
        'reachable' => $reachable,
        'updated_at' => $updatedAt,
        'age_seconds' => $updatedTs ? max(0, time() - $updatedTs) : null,
        'version' => $version,
    ]);
}

// 3) Proxy inverso completo (API + SPA + assets) hacia el A21s
if (!is_file(TARGET_FILE)) {
    json_response(503, [
        'error' => 'Servidor en teléfono A21s desconectado temporalmente. Verifica Termux (scroll-status).',
    ]);
}

$targetData = json_decode((string)file_get_contents(TARGET_FILE), true);
$baseUrl = is_array($targetData) ? rtrim((string)($targetData['tunnel_url'] ?? ''), '/') : '';
if (!$baseUrl) {
    json_response(503, ['error' => 'Túnel aún no registrado desde Termux.']);
}

$targetUrl = $baseUrl . $uri;
$ch = curl_init($targetUrl);
$rawBody = file_get_contents('php://input');

$reqHeaders = [
    'ngrok-skip-browser-warning: 1',
    'X-Forwarded-Host: ' . ($_SERVER['HTTP_HOST'] ?? 'scrollwpp.acochoba.com'),
    'X-Forwarded-Proto: https',
];

$authHeader = $_SERVER['HTTP_AUTHORIZATION']
    ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION']
    ?? '';
if ($authHeader !== '') {
    $reqHeaders[] = 'Authorization: ' . $authHeader;
}
if (!empty($_SERVER['CONTENT_TYPE'])) {
    $reqHeaders[] = 'Content-Type: ' . $_SERVER['CONTENT_TYPE'];
}
if (!empty($_SERVER['HTTP_ACCEPT'])) {
    $reqHeaders[] = 'Accept: ' . $_SERVER['HTTP_ACCEPT'];
}

curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_TIMEOUT => 90,
    CURLOPT_CONNECTTIMEOUT => 15,
    CURLOPT_HTTPHEADER => $reqHeaders,
]);

if (!empty($_FILES) && !in_array($method, ['GET', 'HEAD'], true)) {
    $postFields = $_POST;
    foreach ($_FILES as $fieldName => $fileInfo) {
        if (!is_array($fileInfo) || empty($fileInfo['tmp_name'])) continue;
        $postFields[$fieldName] = new CURLFile(
            $fileInfo['tmp_name'],
            $fileInfo['type'] ?? 'application/octet-stream',
            $fileInfo['name'] ?? 'upload.bin'
        );
    }
    // Eliminar Content-Type multipart previo para que cURL genere su propio boundary
    $reqHeaders = array_values(array_filter(
        $reqHeaders,
        static fn(string $h): bool => stripos($h, 'Content-Type:') !== 0
    ));
    curl_setopt($ch, CURLOPT_HTTPHEADER, $reqHeaders);
    curl_setopt($ch, CURLOPT_POSTFIELDS, $postFields);
} elseif ($rawBody !== false && $rawBody !== '' && !in_array($method, ['GET', 'HEAD'], true)) {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $rawBody);
}

$respHeaders = [];
curl_setopt($ch, CURLOPT_HEADERFUNCTION, static function ($curl, string $headerLine) use (&$respHeaders): int {
    $len = strlen($headerLine);
    $parts = explode(':', $headerLine, 2);
    if (count($parts) === 2) {
        $name = strtolower(trim($parts[0]));
        $value = trim($parts[1]);
        if (in_array($name, ['content-type', 'content-disposition', 'cache-control', 'pragma', 'expires'], true)) {
            $respHeaders[$name] = $value;
        }
    }
    return $len;
});

$respBody = curl_exec($ch);
if ($respBody === false) {
    $err = curl_error($ch);
    curl_close($ch);
    json_response(502, [
        'error' => 'No se pudo conectar con el servidor en tu teléfono A21s: ' . $err,
        'hint' => 'El túnel trycloudflare puede haber caducado. En Termux ejecuta: scroll-start',
    ]);
}

$statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

// Auto-cachear /assets/* en disco cuando responden 200 para acelerar futuras cargas
if ($method === 'GET' && $statusCode === 200 && preg_match('#^/assets/[a-zA-Z0-9._-]+$#', $path)) {
    $assetsDir = __DIR__ . '/assets';
    if (!is_dir($assetsDir)) @mkdir($assetsDir, 0755, true);
    @file_put_contents(__DIR__ . $path, $respBody, LOCK_EX);
}

if (!preg_match('#^/assets/#', $path) && empty($respHeaders['cache-control'])) {
    $respHeaders['cache-control'] = 'no-store, no-cache, must-revalidate, max-age=0';
    $respHeaders['pragma'] = 'no-cache';
    $respHeaders['expires'] = '0';
}

http_response_code($statusCode ?: 200);
foreach ($respHeaders as $k => $v) {
    header($k . ': ' . $v);
}
echo $respBody;
