<?php
/**
 * Puente inverso ligero para DreamHost -> Samsung A21s (Termux).
 * Incluye sincronización automática de frontend (/_bridge/sync-web).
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
    json_response(500, ['error' => 'Falta .bridge_secret.php en DreamHost. Sube el ZIP generado o crea .bridge_secret.php.']);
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
        json_response(400, ['error' => 'tunnel_url inválido (debe empezar con https://)']);
    }
    $record = [
        'tunnel_url' => rtrim($tunnelUrl, '/'),
        'updated_at' => gmdate('c'),
    ];
    $tmp = TARGET_FILE . '.tmp';
    file_put_contents($tmp, json_encode($record), LOCK_EX);
    @rename($tmp, TARGET_FILE);
    json_response(200, ['ok' => true, 'updated_at' => $record['updated_at']]);
}

// 2) Sincronización automática de web/dist desde Termux al actualizar por GitHub
if ($path === '/_bridge/sync-web' && $method === 'POST') {
    $expected = load_bridge_secret();
    $secret = $_SERVER['HTTP_X_BRIDGE_SECRET'] ?? '';
    if (!hash_equals($expected, $secret)) {
        json_response(401, ['error' => 'Secreto de puente inválido']);
    }
    $raw = file_get_contents('php://input') ?: '';
    $data = json_decode($raw, true);
    if (!is_array($data) || !isset($data['files']) || !is_array($data['files'])) {
        json_response(400, ['error' => 'Payload inválido: se espera { version, files }']);
    }

    $assetsDir = __DIR__ . '/assets';
    if (!is_dir($assetsDir) && !@mkdir($assetsDir, 0755, true)) {
        json_response(500, ['error' => 'No se pudo crear la carpeta assets/']);
    }

    $keptAssets = [];
    $written = 0;

    // Escribir primero assets/* y al final index.html para evitar referencias rotas
    $files = $data['files'];
    uksort($files, static function (string $a, string $b): int {
        if ($a === 'index.html') return 1;
        if ($b === 'index.html') return -1;
        return strcmp($a, $b);
    });

    foreach ($files as $rel => $b64) {
        if (!is_string($rel) || !is_string($b64)) continue;
        if (!preg_match('#^(index\.html|favicon\.svg|assets/[a-zA-Z0-9._-]+)$#', $rel)) {
            json_response(400, ['error' => 'Ruta de archivo no permitida: ' . $rel]);
        }
        $bytes = base64_decode($b64, true);
        if ($bytes === false) {
            json_response(400, ['error' => 'Base64 inválido en: ' . $rel]);
        }
        $dest = __DIR__ . '/' . $rel;
        $tmp = $dest . '.tmp';
        if (file_put_contents($tmp, $bytes, LOCK_EX) === false || !@rename($tmp, $dest)) {
            json_response(500, ['error' => 'No se pudo escribir: ' . $rel]);
        }
        if (str_starts_with($rel, 'assets/')) {
            $keptAssets[basename($rel)] = true;
        }
        $written++;
    }

    // Limpiar bundles viejos de assets/
    if (is_dir($assetsDir)) {
        $existing = scandir($assetsDir) ?: [];
        foreach ($existing as $name) {
            if ($name === '.' || $name === '..') continue;
            if (!isset($keptAssets[$name]) && is_file($assetsDir . '/' . $name)) {
                @unlink($assetsDir . '/' . $name);
            }
        }
    }

    $version = isset($data['version']) && is_string($data['version']) ? trim($data['version']) : '';
    if ($version !== '') {
        file_put_contents(VERSION_FILE, $version, LOCK_EX);
    }

    json_response(200, ['ok' => true, 'updated_files' => $written, 'version' => $version]);
}

// 3) Estado rápido del enlace (sin exponer la URL interna)
if ($path === '/_bridge/status' && $method === 'GET') {
    $version = is_file(VERSION_FILE) ? trim((string)file_get_contents(VERSION_FILE)) : null;
    if (!is_file(TARGET_FILE)) {
        json_response(200, ['ok' => true, 'connected' => false, 'version' => $version]);
    }
    $info = json_decode((string)file_get_contents(TARGET_FILE), true);
    json_response(200, [
        'ok' => true,
        'connected' => is_array($info) && !empty($info['tunnel_url']),
        'updated_at' => $info['updated_at'] ?? null,
        'version' => $version,
    ]);
}

// 4) Proxy inverso de /api/* y /files/* hacia el A21s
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

if ($rawBody !== false && $rawBody !== '' && !in_array($method, ['GET', 'HEAD'], true)) {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $rawBody);
}

$respHeaders = [];
curl_setopt($ch, CURLOPT_HEADERFUNCTION, static function ($curl, string $headerLine) use (&$respHeaders): int {
    $len = strlen($headerLine);
    $parts = explode(':', $headerLine, 2);
    if (count($parts) === 2) {
        $name = strtolower(trim($parts[0]));
        $value = trim($parts[1]);
        if (in_array($name, ['content-type', 'content-disposition', 'cache-control'], true)) {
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
    ]);
}

$statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

http_response_code($statusCode ?: 200);
foreach ($respHeaders as $k => $v) {
    header($k . ': ' . $v);
}
echo $respBody;
