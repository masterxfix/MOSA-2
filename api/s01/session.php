<?php
declare(strict_types=1);
// Ephemeral lab identity only. No account data, broker APIs or M2 access tokens.
use M2\S01\Presence;
use lbuchs\WebAuthn\WebAuthn;

ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function respond(array $body, int $code=200): never {
    http_response_code($code);
    echo json_encode($body, JSON_THROW_ON_ERROR);
    exit;
}
$demo = PHP_SAPI === 'cli-server' && getenv('S01_CI') === '1';
$host = $demo ? 'localhost:8176' : 'mosa2-test.scharwerk.de';
$origin = ($demo ? 'http://' : 'https://').$host;
if (($_SERVER['HTTP_HOST'] ?? '') !== $host || ($_SERVER['HTTP_ORIGIN'] ?? '') !== $origin
    || ($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST'
    || ($_SERVER['CONTENT_TYPE'] ?? '') !== 'application/json'
    || ($_SERVER['HTTP_X_S01_LAB'] ?? '') !== '1') respond(['error'=>'origin'],403);
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0)>32768) respond(['error'=>'size'],413);
ini_set('session.use_strict_mode','1');
ini_set('session.use_only_cookies','1');
session_name($demo ? 'S01LAB' : '__Host-M2S01Lab');
session_set_cookie_params(['lifetime'=>0,'path'=>'/','secure'=>!$demo,'httponly'=>true,'samesite'=>'Strict']);
session_cache_limiter('');
if (!session_start()) respond(['error'=>'session'],503);
function clearLab(): void {
    if (isset($_SESSION['aiBinding'])) {
        require_once __DIR__.'/AiTestKey.php';
        \M2\S01\AiTestKey::revoke();
    }
    $_SESSION=[];
    if (!session_regenerate_id(true)) respond(['error'=>'session'],503);
}
// Disposable usability exercise only. This namespace cannot authorize M2 data.
// A fresh UV assertion, never the reader or the old S1 login, starts a tap session.
function tapActive(): bool {
    return isset($_SESSION['key']) && ($_SESSION['tapUntil'] ?? 0)>time()
        && ($_SESSION['end'] ?? 0)>time();
}
function report(string $event): never {
    $tap=tapActive();
    $until=$tap ? $_SESSION['tapUntil'] : ($_SESSION['until'] ?? 0);
    respond(['event'=>$event,'registered'=>isset($_SESSION['key']),
        'registeredUntil'=>isset($_SESSION['key']) ? $_SESSION['end'] : null,
        'level'=>$tap ? 'S2' : ($until>time() ? 'S1' : 'S0'),
        'remaining'=>max(0,$until-time()),
        'example'=>$tap ? ['name'=>'Muster AG','units'=>10,'cost'=>40,'price'=>43] : null]);
}
// A tab may display a fictitious journal while reporting contact. This input
// is unsigned. Never reuse this function as an authorization or device proof.
function journalPreview(string $op, array $in): never {
    $previous=$_SESSION['preview'] ?? null;
    $now=hrtime(true);
    if (!tapActive()) {
        unset($_SESSION['preview']);
        respond(['error'=>'closed'],409);
    }
    if ($op==='previewStart') {
        if ($previous && $now<$previous['end']) respond(['error'=>'busy'],409);
    } else {
        $ticket=$in['ticket'] ?? null;
        if (!$previous || !is_string($ticket) || !hash_equals($previous['ticket'],$ticket))
            respond(['error'=>'closed'],409);
    }
    unset($_SESSION['preview']);
    if ($op==='previewStop') respond(['closed'=>true]);
    if (($in['contact'] ?? null)!==true || ($op==='previewNext' &&
        ($now<$previous['start'] || $now>=$previous['end']))) respond(['error'=>'closed'],409);
    $ticket=bin2hex(random_bytes(24));
    $_SESSION['preview']=['ticket'=>$ticket,'start'=>$now, 'end'=>$now+850_000_000];
    respond(['ticket'=>$ticket,'example'=>'Kauf · 10 Stück Muster AG · 400,00 €']);
}
function unpack64(string $s): string {
    if (!preg_match('/^[A-Za-z0-9_-]+$/D',$s)) throw new RuntimeException();
    $v=base64_decode(strtr($s,'-_','+/'),true);
    if ($v===false) throw new RuntimeException();
    return $v;
}
if (isset($_SESSION['end']) && $_SESSION['end']<=time()) clearLab();
// The only device authority is a disposable fixture in the loopback CI server.
$fixture = $demo ? getenv('S01_FIXTURE_DEVICE') : false;
$binding = $demo && is_string($fixture) && preg_match('/^[0-9a-f]{64}$/D',$fixture)===1;
if ($binding) require_once __DIR__.'/Presence.php';
try {
    $in=json_decode(file_get_contents('php://input',false,null,0,32769),true,12,JSON_THROW_ON_ERROR);
    $op=$in['op'] ?? '';
    if ($binding && in_array($op,['presence','viewFixture','removed'],true)) {
        if ($op==='removed') Presence::revoke($_SESSION);
        if ($op==='presence') Presence::accept($_SESSION,$in['proof'] ?? [],
            hex2bin($fixture),hash('sha256','fixture-reader'));
        $level=Presence::level($_SESSION);
        $fields=[];
        if ($level>=1) $fields[]='synthetic_market';
        if ($level>=2) $fields[]='synthetic_portfolio';
        if ($level>=3) $fields[]='synthetic_journal';
        respond(['level'=>'S'.$level,'fields'=>$fields,'nonce'=>$_SESSION['presence']['nonce']??null]);
    }
    if ($op==='status') report('status');
    if (in_array($op,['previewStart','previewNext','previewStop'],true)) journalPreview($op,$in);
    unset($_SESSION['tapUntil'],$_SESSION['preview']);
    unset($_SESSION['presence']);
    if ($op==='reset') { clearLab(); report('reset'); }
    if ($op==='cancel' || $op==='lock') {
        unset($_SESSION['pending'],$_SESSION['until']);
        report($op);
    }
    require_once __DIR__.'/lib/WebAuthn.php';
    $wa=new WebAuthn('M2 S01 Labor', $demo ? 'localhost' : $host, ['none'], true);
    if (in_array($op,['enroll','login','nativeLogin','tapLogin','cancelTest'],true)) {
        unset($_SESSION['until'],$_SESSION['pending']);
        if ((in_array($op,['login','nativeLogin','tapLogin'],true) && !isset($_SESSION['key'])) || ($op==='enroll' && isset($_SESSION['key'])))
            respond(['error'=>'sequence'],409);
        if ($op==='enroll') {
            $args=$wa->getCreateArgs(random_bytes(32),'s01-test','M2 Test',60,false,'preferred',true);
            $args->publicKey->authenticatorSelection->residentKey='discouraged';
        } else {
            $id=in_array($op,['login','nativeLogin','tapLogin'],true) ? $_SESSION['key']['id'] : random_bytes(32);
            $args=$wa->getGetArgs([$id],60,true,true,false,false,false,in_array($op,['nativeLogin','tapLogin'],true)?'required':'preferred');
        }
        $_SESSION['pending']=[$op,$wa->getChallenge()->getBinaryString(),time()+60];
        respond(['options'=>$args->publicKey]);
    }
    if ($op!=='finish' || empty($_SESSION['pending'])) respond(['error'=>'sequence'],409);
    [$kind,$challenge,$expiry]=$_SESSION['pending'];
    unset($_SESSION['pending'],$_SESSION['until']);
    if ($expiry<=time() || $kind==='cancelTest') respond(['error'=>'closed'],409);
    $cred=$in['credential'];
    if ($cred['type']!=='public-key' || ($cred['authenticatorAttachment']??'cross-platform')!=='cross-platform')
        throw new RuntimeException();
    $response=$cred['response'];
    $client=unpack64($response['clientDataJSON']);
    $meta=json_decode($client,true,12,JSON_THROW_ON_ERROR);
    if ($meta['origin']!==$origin || ($meta['crossOrigin']??false)!==false) throw new RuntimeException();
    $id=unpack64($cred['rawId']);
    if ($kind==='enroll') {
        $result=$wa->processCreate($client,unpack64($response['attestationObject']),$challenge,false,true);
        if (!hash_equals($result->credentialId,$id)) throw new RuntimeException();
        if (!session_regenerate_id(true)) throw new RuntimeException();
        // Keep only the test association, never the S1 authorization, for a work session.
        $_SESSION['end']=time()+8*3600;
        $_SESSION['key']=['id'=>$id,'pem'=>$result->credentialPublicKey,'count'=>$result->signatureCounter];
        report('enrolled');
    }
    $key=$_SESSION['key'];
    if (!hash_equals($key['id'],$id)) throw new RuntimeException();
    $wa->processGet($client,unpack64($response['authenticatorData']),unpack64($response['signature']),
                    $key['pem'],$challenge,$key['count'],in_array($kind,['nativeLogin','tapLogin'],true),true);
    if (!session_regenerate_id(true)) throw new RuntimeException();
    $_SESSION['key']['count']=$wa->getSignatureCounter();
    if ($kind==='tapLogin') {
        if ($_SESSION['end']<=time()) { clearLab(); report('reset'); }
        $_SESSION['tapUntil']=$_SESSION['end'];
        report('verified');
    }
    $_SESSION['until']=min(time()+60,$_SESSION['end']);
    if ($binding && $kind==='nativeLogin') {
        Presence::start($_SESSION,$id,hash('sha256',unpack64($response['signature']),true));
        respond(['event'=>'verified','registered'=>true,'level'=>'S1','registeredUntil'=>$_SESSION['end'],
            'nonce'=>$_SESSION['presence']['nonce']??null]);
    }
    report('verified');
} catch (Throwable $e) {
    unset($_SESSION['presence'],$_SESSION['tapUntil'],$_SESSION['preview']);
    unset($_SESSION['pending'],$_SESSION['until']);
    respond(['error'=>'verification'],400);
}
