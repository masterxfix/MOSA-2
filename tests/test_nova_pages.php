<?php
declare(strict_types=1);
namespace Mosa2\NovaChat;
require __DIR__.'/../api/nova_chat_store.php';

function checkRead(bool $ok, string $test): void {
    if (!$ok) throw new \RuntimeException($test);
}

checkRead(tabKey(ORIGIN.'/home.html?q=private')==='home' && tabKey(ORIGIN.'.invalid/home.html')===null,'Tab hints');
foreach (PAGES as $key=>[$name,$path]) {
    checkRead(pageSelection($name,null)===[$key],$key.' routing');
    $r=pageRead($key,'Überschrift',4100);
    checkRead($r['Status']==='gelesen' && strlen($r['Seitenauszug'])>20,$key.' read');
}
foreach (['ai','s01','../ai.html','https://invalid','api/s01/ai-content.php','unknown'] as $key)
    checkRead(pageRead($key,'',4000)===['Status'=>'gesperrt, Freigabe erforderlich'],'Deny by default');
checkRead(pageSelection('Was steht auf dieser Seite?', 'ai')===['ai'],'Protected tab');
checkRead(pageSelection('Zeige mir AI und Home',null)===['ai','home'],'Mixed permissions');
checkRead(pageSelection('Was ist ein Mainboard?',null)===[],'No AI substring');
checkRead(readRequest('M2_READ ../../invalid')===null && readRequest('M2_READ unknown')===[],'No arbitrary destination');
$sample='<main><h1>Titel</h1><p>Beispiel</p><script>leak</script><form>leak</form><!--leak--></main>';
checkRead(!str_contains(excerpt($sample,'home','',4096),'leak'),'No active content');
$d=pageRead('docs','Test Zugang AI M03.1 S01 Token',50000);
checkRead(!str_contains($d['Seitenauszug'],'14.784.865.834')&&!str_contains($d['Seitenauszug'],'Testkarte'),'Protected text in docs');
$h=pageRead('overview','Wie ist der nächste Schritt?',4100);
checkRead(str_contains($h['Seitenauszug'],'Fundament vor Erweiterung')&&str_contains($h['Seitenauszug'],'M02.7'),'Overview');
$w=weekSummary(['items'=>[['name'=>'Firma','prior_close'=>12,'private'=>'hidden',
    'quotes'=>[['last'=>10],null],'volume'=>[['partial'=>true,'pieces'=>55],null]]]],'Firma');
checkRead($w['Auszug']===[['Firma',12,[10,null],['55*',null]]],'Public weekly columns');
$now=1000;
$data=['seen'=>$now,'chats'=>[]];
$req=['id'=>str_repeat('a',32),'text'=>'Was tut sich bei uns?'];
checkRead(submit($data,'abc',$req,$now,'home')===202,'Submit');
$claim=worker($data,['action'=>'claim'],$now)[1]['job'];
prepareRead($claim);
checkRead(str_contains($claim['text'],'Home') && !isset($claim['tab']),'Page hint');
$op=['action'=>'complete','lease'=>$claim['lease'],'id'=>$claim['id'],'ok'=>true,'reply'=>'M2_READ overview,ai'];
checkRead(worker($data,['lease'=>str_repeat('c',32)]+$op,$now)[0]===404,'Reject foreign request');
checkRead(worker($data,$op,$now)[0]===200 && worker($data,$op,$now)[0]===200,'Idempotent read');
$next=worker($data,['action'=>'claim'],$now)[1]['job'];
checkRead($next['lease']!==$claim['lease'] && $next['text']===$req['text'],'Fresh lease and original question');
checkRead(worker($data,$op,$now)[0]===200 && running($data,$now),'Late retry');
$receipt=prepareRead($next);
checkRead(str_contains($receipt,'AI · gesperrt') && str_contains($next['text'],'Fundament vor Erweiterung'),'Follow-up read');
recordRead($data,$next,$receipt);
checkRead(worker($data,['lease'=>$next['lease']]+$op,$now)[0]===200 && !running($data,$now),'Limit recursion');
checkRead(worker($data,['action'=>'claim'],$now)[1]['job']===null,'No requeue');
$view=browserView($data,'abc',$now,'x')['messages'][0];
checkRead($view['text']===$req['text'] && str_contains($view['reply'],$receipt) && !str_contains(json_encode($data),'Fundament vor Erweiterung'),'No page dumps in history');
$long=['text'=>str_repeat('a',11950).' AI Home Doku Projektüberblick','history'=>recentHistory(array_fill(0,40,['question'=>str_repeat('x',1000),'answer'=>'yes']))];
prepareRead($long);
checkRead(strlen(json_encode($long,JSON_UNESCAPED_UNICODE))<95000,'Pi envelope');
echo "NOVA page access and bounded follow-up OK\n";
