<?php
declare(strict_types=1);
// Temporary AI page test. No enrollment. Only a fixed, externally approved
// prior association in the original browser session can answer this challenge.
// The reader is an unsigned UI signal, not a second cryptographic identity.
use lbuchs\WebAuthn\WebAuthn;
ini_set('display_errors','0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private, max-age=0');
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
function reply(array $payload, int $code=200): never {
    http_response_code($code);
    echo json_encode($payload,JSON_THROW_ON_ERROR);
    exit;
}
function denied(): never { reply(['ok'=>false],403); }
function binaryField(mixed $v): string {
    if (!is_string($v) || !preg_match('/^[A-Za-z0-9_-]+$/D',$v)) denied();
    $s=base64_decode(strtr($v,'-_','+/'),true);
    if ($s===false) denied();
    return $s;
}
$test=PHP_SAPI==='cli-server' && getenv('S01_CI')==='1';
$host=$test ? 'localhost:8176' : 'mosa2-test.scharwerk.de';
$origin=($test?'http://':'https://').$host;
if (($_SERVER['HTTP_HOST']??'')!==$host || ($_SERVER['HTTP_ORIGIN']??'')!==$origin ||
    ($_SERVER['REQUEST_METHOD']??'')!=='POST' || ($_SERVER['CONTENT_TYPE']??'')!=='application/json' ||
    ($_SERVER['HTTP_X_M2_AI']??'')!=='1' || (int)($_SERVER['CONTENT_LENGTH']??0)>32768) denied();
ini_set('session.use_only_cookies','1');
ini_set('session.use_strict_mode','1');
session_name($test?'S01LAB':'__Host-M2S01Lab');
session_set_cookie_params(['lifetime'=>0,'path'=>'/','secure'=>!$test,'httponly'=>true,'samesite'=>'Strict']);
session_cache_limiter('');
if (!isset($_COOKIE[session_name()]) || !session_start()) denied();
try {
    $request=json_decode(file_get_contents('php://input',false,null,0,32769),true,12,JSON_THROW_ON_ERROR);
    $op=$request['op']??'';
    $pending=$_SESSION['aiPending']??null;
    unset($_SESSION['aiPending']);
    if ($op==='close') reply(['ok'=>true]);
    $key=$_SESSION['key']??null;
    if (!isset($key['id'],$key['pem']) || ($_SESSION['end']??0)<=time()) denied();
    $pinned='c2fc5fb9ea896bbe499f96ad3ca160d8fff072f0b508c9f03ba78a7e4916a4de';
    if ($test) $pinned=$_SESSION['ciApproved']??'';
    $binding=$_SESSION['aiBinding']??null;
    if (!is_string($binding) || strlen($binding)!==32 ||
        !hash_equals($pinned,hash_hmac('sha256',serialize([$key['id'],$key['pem']]),$binding))) denied();
    $signal=$request['reader']??null;
    if (($signal['version']??null)!==1 || ($signal['state']??null)!=='fido2_contact') denied();
    require_once __DIR__.'/lib/WebAuthn.php';
    $wa=new WebAuthn('M2 AI',$test?'localhost':$host,['none'],true);
    if ($op==='begin') {
        $args=$wa->getGetArgs([$key['id']],60,true,true,false,false,false,'required');
        $_SESSION['aiPending']=[$wa->getChallenge()->getBinaryString(),time()+60,hash('sha256',$key['id'])];
        reply(['options'=>$args->publicKey]);
    }
    if ($op!=='finish' || !$pending || $pending[1]<=time() ||
        !hash_equals($pending[2],hash('sha256',$key['id']))) denied();
    $cred=$request['credential']??[];
    if (($cred['type']??'')!=='public-key' || ($cred['authenticatorAttachment']??'')!=='cross-platform'
        || !hash_equals($key['id'],binaryField($cred['rawId']??null))) denied();
    $response=$cred['response'];
    $client=binaryField($response['clientDataJSON']??null);
    $meta=json_decode($client,true,12,JSON_THROW_ON_ERROR);
    if (($meta['origin']??'')!==$origin || ($meta['type']??'')!=='webauthn.get'
        || ($meta['crossOrigin']??false)!==false) denied();
    $wa->processGet($client,binaryField($response['authenticatorData']??null),
        binaryField($response['signature']??null),$key['pem'],$pending[0],$key['count'],true,true);
    if ($pending[1]<=time() || $_SESSION['end']<=time()) denied();
    $_SESSION['key']['count']=$wa->getSignatureCounter();
    // Single response. No reusable AI unlock cookie or status endpoint.
    define('M2_AI_VERIFIED',true);
    $html=require __DIR__.'/ai-content.php';
    reply(['html'=>$html,'seconds'=>min(300,$_SESSION['end']-time())]);
} catch (Throwable $e) { denied(); }
