<?php
declare(strict_types=1);
// Temporary test pairing. The displayed digest is not a bearer credential.
// Only the pre-existing PHP session holds the random binding and WebAuthn key.
ini_set('display_errors','0');
header('Cache-Control: no-store');
header('Content-Type: text/plain; charset=utf-8');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
if (($_SERVER['HTTP_HOST']??'')!=='mosa2-test.scharwerk.de' ||
    ($_SERVER['REQUEST_METHOD']??'')!=='GET' || !isset($_COOKIE['__Host-M2S01Lab'])) {
    http_response_code(403); exit;
}
ini_set('session.use_only_cookies','1');
ini_set('session.use_strict_mode','1');
session_name('__Host-M2S01Lab');
session_set_cookie_params(['lifetime'=>0,'path'=>'/','secure'=>true,'httponly'=>true,'samesite'=>'Strict']);
session_cache_limiter('');
if (!session_start() || !isset($_SESSION['key']['id'],$_SESSION['key']['pem'],$_SESSION['end']) ||
    $_SESSION['end']<=time() || gmdate('YmdHi',$_SESSION['end'])!=='202612241845') {
    http_response_code(403); exit('Keine passende Testzuordnung.');
}
$_SESSION['aiBinding'] ??= random_bytes(32);
echo 'AI · Öffentlicher Prüfabdruck für die Testzuordnung · ',
    hash_hmac('sha256',serialize([$_SESSION['key']['id'],$_SESSION['key']['pem']]),$_SESSION['aiBinding']);
