<?php
declare(strict_types=1);
// Personal AI page. The approved key is account-bound, each browser has its own challenge.
// The reader is an unsigned UI signal, not a second cryptographic identity.
use M2\S01\AiTestKey;
require_once __DIR__.'/AiTestKey.php';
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
function denied(): never {
    global $activityAttempt,$approval;
    if (!empty($activityAttempt))
        \Mosa2\NovaChat\personalActivity($approval===null?'denied':'verify',$approval);
    reply(['ok'=>false],403);
}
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
if (!session_start()) denied();
try {
    $request=json_decode(file_get_contents('php://input',false,null,0,32769),true,12,JSON_THROW_ON_ERROR);
    $op=$request['op']??'';
    $approval=$request['approval']??null;
    $personal=AiTestKey::account();
    if ($op==='check' && $approval===null) {
        try {
            $active=hash_equals(AiTestKey::read()['account'],$personal);
        } catch (\UnderflowException $e) { $active=false; }
        // Setup hints are private to the current session. They grant no access.
        if (!$active && isset($_SESSION['key']) && ($_SESSION['end']??0)>time()) {
            reply(['registered'=>false,'setup'=>(($_SESSION['tapUntil']??0)>time()?'link':'login')]);
        }
        reply(['registered'=>$active]);
    }
    $slot=$approval===null?'aiPending':'novaAiPending';
    $pending=$_SESSION[$slot]??null;
    unset($_SESSION[$slot]);
    if ($approval!==null) {
        require_once dirname(__DIR__).'/nova_ai_approval.php';
        if (!is_string($approval) || !preg_match('/\A[a-f0-9]{32}\z/',$approval) ||
            !\Mosa2\NovaChat\trustedChatRoute($_SERVER,false)) denied();
        $account=hash('sha256',$_SERVER['REMOTE_USER']);
        $latest=\Mosa2\NovaChat\aiLatest(\Mosa2\NovaChat\snapshot(\Mosa2\NovaChat\privateDirectory()),$account);
        if (!$latest || $latest['id']!==$approval || $latest['phase']!=='waiting' || $latest['until']<=time()) denied();
    }
    if ($op==='close') reply(['ok'=>true]);
    require_once dirname(__DIR__).'/nova_chat_store.php';
    $activityAttempt=in_array($op,['start','begin','finish'],true);
    $revoke=$approval===null && ($request['revoke']??false)===true;
    $signal=$request['reader']??null;
    if (($signal['version']??null)!==1 || !in_array($op,['start','begin','finish'],true)) denied();
    // An empty reader may start an OS prompt, never authorize content.
    // Keep the old begin contract for clients which already have the page open.
    $position=$signal['state']??null;
    if ($position!=='fido2_contact' && !($op==='start' && $position==='no_card')) denied();
    $key=AiTestKey::read();
    if (!hash_equals($key['account'],$personal)) denied();
    require_once __DIR__.'/lib/WebAuthn.php';
    $wa=new WebAuthn('M2 AI',$test?'localhost':$host,['none'],true);
    if ($op==='start' || $op==='begin') {
        $args=$wa->getGetArgs([$key['id']],60,true,true,false,false,false,'required');
        $_SESSION[$slot]=[$wa->getChallenge()->getBinaryString(),min(time()+60,$key['end']),$key['generation']];
        $_SESSION[$slot]['revoke']=$revoke;
        if ($approval!==null) $_SESSION[$slot][3]=[\Mosa2\NovaChat\AI_PURPOSE,$approval,$account];
        reply(['options'=>$args->publicKey]);
    }
    if ($op!=='finish' || !$pending || ($pending['revoke']??null)!==$revoke || $pending[1]<=time() ||
        !hash_equals($pending[2],$key['generation'])) denied();
    if ($approval!==null && ($pending[3]??null)!==[\Mosa2\NovaChat\AI_PURPOSE,$approval,$account]) denied();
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
    if ($pending[1]<=time()) denied();
    $remaining=AiTestKey::commit($key,$wa->getSignatureCounter(),$revoke);
    if ($revoke) reply(['revoked'=>true]);
    if ($remaining<=0) denied();
    if ($approval!==null) {
        if (!\Mosa2\NovaChat\aiAuthorize($approval,$account,$key)) denied();
        reply(['approved'=>true]);
    }
    // Single response. No reusable AI unlock cookie or status endpoint.
    define('M2_AI_VERIFIED',true);
    $html=require __DIR__.'/ai-content.php';
    \Mosa2\NovaChat\personalActivity('key_access');
    reply(['html'=>$html,'seconds'=>$remaining]);
} catch (Throwable $e) { denied(); }
