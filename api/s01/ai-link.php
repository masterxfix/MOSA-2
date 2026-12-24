<?php
declare(strict_types=1);
// Provision the existing test verification key only. No account or role changes.
use M2\S01\AiTestKey;
require_once __DIR__.'/AiTestKey.php';
ini_set('display_errors','0');
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
function denyLink(): never {http_response_code(403); exit('Nicht verfügbar.');}
$test=PHP_SAPI==='cli-server' && getenv('S01_CI')==='1';
$host=$test?'localhost:8176':'mosa2-test.scharwerk.de';
$origin=($test?'http://':'https://').$host;
if (($_SERVER['HTTP_HOST']??'')!==$host) denyLink();
ini_set('session.use_only_cookies','1');
ini_set('session.use_strict_mode','1');
session_name($test?'S01LAB':'__Host-M2S01Lab');
session_set_cookie_params(['lifetime'=>0,'path'=>'/','secure'=>!$test,'httponly'=>true,'samesite'=>'Strict']);
session_cache_limiter('');
if (!isset($_COOKIE[session_name()]) || !session_start() || !AiTestKey::owner() ||
    ($_SESSION['end']??0)<=time()) denyLink();
if ($_SERVER['REQUEST_METHOD']==='GET') {
    $_SESSION['aiLinkOnce']=bin2hex(random_bytes(24));
    echo '<!doctype html><html lang="de"><title>M2 · AI-Test</title><h1>AI-Test</h1>',
        '<p>Jeder Browser prüft die bereits zugeordnete Karte selbst. Die Testfrist bleibt unverändert.</p>',
        '<form method="post"><input type="hidden" name="action" value="',$_SESSION['aiLinkOnce'],'">',
        '<button>Testkarte für eigene Prüfung je Browser zuordnen</button></form></html>';
    exit;
}
if ($_SERVER['REQUEST_METHOD']!=='POST' || ($_SERVER['HTTP_ORIGIN']??'')!==$origin ||
    !isset($_SESSION['aiLinkOnce']) || !is_string($_POST['action']??null) ||
    !hash_equals($_SESSION['aiLinkOnce'],$_POST['action'])) denyLink();
unset($_SESSION['aiLinkOnce']);
try {
    if (!AiTestKey::prepare() || !hash_equals(AiTestKey::read()['id'],$_SESSION['key']['id'])) denyLink();
    echo 'Testzuordnung bestätigt. Jeder Browser benötigt eine eigene Bestätigung.';
} catch (Throwable $e) { denyLink(); }
