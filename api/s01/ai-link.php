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
function denyLink(): never {http_response_code(403); exit('Für die Einrichtung zuerst im S01-Labor mit Karte anmelden.');}
$test=PHP_SAPI==='cli-server' && getenv('S01_CI')==='1';
$host=$test?'localhost:8176':'mosa2-test.scharwerk.de';
$origin=($test?'http://':'https://').$host;
if (($_SERVER['HTTP_HOST']??'')!==$host) denyLink();
ini_set('session.use_only_cookies','1');
ini_set('session.use_strict_mode','1');
session_name($test?'S01LAB':'__Host-M2S01Lab');
session_set_cookie_params(['lifetime'=>0,'path'=>'/','secure'=>!$test,'httponly'=>true,'samesite'=>'Strict']);
session_cache_limiter('');
if (!isset($_COOKIE[session_name()]) || !session_start()) denyLink();
try {
    $reference=AiTestKey::reference();
    if (!AiTestKey::owner()) {
        header('Content-Type: text/html; charset=utf-8');
        echo '<!doctype html><html lang="de"><title>AI · Karte zuordnen</title><h1>AI · Karte zuordnen</h1>',
             '<p>Die Anmeldung im Labor ist bestätigt. Die unabhängige Freigabe für AI steht noch aus.</p>',
             '<p>Prüfwert für den Abgleich</p><code>',$reference,'</code>',
             '<p>Nach dem Abgleich diese Seite neu laden. Die Karte ist noch nicht für AI freigeschaltet.</p></html>';
        exit;
    }
} catch (Throwable $e) { denyLink(); }
if ($_SERVER['REQUEST_METHOD']==='GET') {
    $_SESSION['aiLinkOnce']=bin2hex(random_bytes(24));
    echo '<!doctype html><html lang="de"><title>M2 · AI · Karte zuordnen</title><h1>AI · Karte zuordnen</h1>',
        '<p>M2 speichert die Kartenkennung und den öffentlichen Prüfschlüssel bis zum Widerruf. Jede Anmeldung erfordert deine Bestätigung in Windows.</p>',
        '<form method="post"><input type="hidden" name="action" value="',$_SESSION['aiLinkOnce'],'">',
        '<button>Karte bis zum Widerruf für AI speichern</button></form></html>';
    exit;
}
if ($_SERVER['REQUEST_METHOD']!=='POST' || ($_SERVER['HTTP_ORIGIN']??'')!==$origin ||
    !isset($_SESSION['aiLinkOnce']) || !is_string($_POST['action']??null) ||
    !hash_equals($_SESSION['aiLinkOnce'],$_POST['action'])) denyLink();
unset($_SESSION['aiLinkOnce']);
try {
    if (!AiTestKey::prepare() || !hash_equals(AiTestKey::read()['id'],$_SESSION['key']['id'])) denyLink();
    echo 'Zuordnung bestätigt. Jetzt AI öffnen und in Windows bestätigen.';
} catch (Throwable $e) { denyLink(); }
