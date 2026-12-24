<?php
declare(strict_types=1);
namespace Mosa2\NovaChat;
require __DIR__.'/../api/nova_ai_approval.php';

function check(bool $ok): void {
    if (!$ok) throw new \RuntimeException('Approval test failed');
}
function sample(): array {
    $d=['seen'=>1000,'chats'=>[]];
    check(submit($d,'owner',['id'=>str_repeat('c',32),'text'=>'/ai'],1000)===202);
    aiRequest($d,'owner','frank',1000);
    return $d;
}
check(aiIntent('/ai') && aiIntent('Lies die AI-Seite') && !aiIntent('Was ist ein Mainboard?'));
$d=sample();
$id=aiLatest($d,'frank')['id'];
check(aiLatest($d,'other')===null && !aiDecision($d,'other',$id,1002,null));
check(aiWorker($d,['action'=>'claim'],1002)===null && worker($d,['action'=>'claim'],1002)[1]['job']===null);
check(submit($d,'tab2',['id'=>str_repeat('a',32),'text'=>'/ai'],1003)===202);
aiRequest($d,'tab2','frank',1003);
check($d['chats']['tab2']['messages'][0]['state']==='ai_duplicate');
$key=['end'=>5000,'generation'=>'a'];
check(aiDecision($d,'frank',$id,1004,null) && !aiDecision($d,'frank',$id,1004,$key));
check(aiLatest($d,'frank')['phase']==='rejected');
$d=sample();
$id=aiLatest($d,'frank')['id'];
check(!aiDecision($d,'frank',$id,1180,$key));
aiExpire($d,1180);
check(aiLatest($d,'frank')['phase']==='expired');
$d=sample();
$id=aiLatest($d,'frank')['id'];
check(aiDecision($d,'frank',$id,1020,$key) && !aiDecision($d,'frank',$id,1021,$key));
$job=&$d['chats']['owner']['messages'][0];
foreach ([[1040,$key],[1022,['generation'=>'b','end'=>5000]]] as [$at,$candidate]) {
    try { aiClaim($job,$at,$candidate,fn()=>throw new \Error('unexpected read')); throw new \Error(); }
    catch (\RuntimeException) {}
}
$read=fn()=>'<svg aria-label="11 Prozent des Wochenkontingents übrig"><dt>Voller Reset verfügbar</dt><dd>1 · bis 31.12., 18:25 MEZ</dd><strong>1.234</strong> Nachrichten · 7 Tage';
$offer=aiClaim($job,1023,$key,$read);
check($offer['history']===[] && $offer['id']===$id && !str_contains($offer['text'],'/ai'));
check(aiWorker($d,['action'=>'claim'],1024)[1]['job']===null);
$request=['action'=>'complete','id'=>$id,'ok'=>true,'reply'=>'11 %|31.12., 18:25 MEZ|1.234'];
check(aiWorker($d,$request,1025)[0]===404);
$request['lease']=$offer['lease'];
check(aiWorker($d,$request,1026)[0]===200 && aiLatest($d,'frank')['phase']==='confirmed');
check(!str_contains(json_encode($d),'18:25 MEZ'));
check(submit($d,'owner',['id'=>str_repeat('b',32),'text'=>'Hallo'],1027)===202);
check(worker($d,['action'=>'claim'],1027)[1]['job']['history']===[]);
define('M2_AI_VERIFIED',true);
check(count(aiProjection(require __DIR__.'/../api/s01/ai-content.php'))===3);
echo "NOVA approval isolation, scope, expiry and receipt PASS\n";
