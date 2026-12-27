<?php
declare(strict_types=1);
namespace Mosa2\NovaChat;
if (($argv[1]??'')==='codex') define('MOSA2_CODEX_CHAT_ROUTE',true);
require __DIR__.'/../api/nova_ai_approval.php';
function test(bool $ok): void {
    if (!$ok) throw new \RuntimeException('Activity assertion failed');
}
$_SERVER=['HTTP_HOST'=>HOST,'SERVER_NAME'=>HOST,'HTTPS'=>'on','REMOTE_USER'=>'fixture'];
$user=hash('sha256','fixture');
$other=hash('sha256','other');
$now=3000000;
$data=['seen'=>$now,'chats'=>[]];
$token=str_repeat('d',32);
$job=['account'=>$user,'ticket'=>$token,'state'=>'ai_confirmed','text'=>'sensitive prompt','reply'=>'sensitive answer',
      'audit'=>['waiting'=>$now-15,'approved'=>$now-10,'sent'=>$now-10,'confirmed'=>$now-1]];
$data['chats']['expired']=['updated'=>$now-1,'messages'=>[$job]];
collectActivity($data,$now);
collectActivity($data,$now);
expire($data,$now+3601);
$rows=activityRows($data,$user,chatName(),$now+3601);
test(count($rows)===4 && empty($data['chats']) && count(array_unique(array_column($rows,'ref')))===1);
test(activityRows($data,$other,chatName(),$now)===[]);
test(activityRows($data,$user,chatName(),$now+LOG_AGE)===[]);
test(submit($data,'tab',['id'=>$token,'text'=>'sensitive prompt'],$now)===202);
collectActivity($data,$now);
[, $claim]=worker($data,['action'=>'claim'],$now);
if (chatName()==='NOVA') {
    recordRead($data,$claim['job'],'Gesundheitsmonitor · gelesen  /  AI · gesperrt, Freigabe erforderlich  /  secret · sensitive answer');
    collectActivity($data,$now);
}
worker($data,['action'=>'complete','id'=>$token,'ok'=>true,'lease'=>$claim['job']['lease'],'reply'=>'sensitive answer'],$now);
collectActivity($data,$now);
collectActivity($data,$now);
$rows=activityRows($data,$user,chatName(),$now);
test(count($rows)===(chatName()==='NOVA'?8:6));
test(end($rows)['result']==='Beantwortet' && end($rows)['who']===chatName());
if (chatName()==='NOVA') test($rows[5]['action']==='Gesundheitsmonitor lesen' && $rows[6]['result']==='Gesperrt');
foreach (['secret','sensitive',$token,'fixture',$claim['job']['lease']] as $value)
    test(!str_contains(json_encode($rows),$value) && !str_contains(json_encode($data['activity']),$value));
test(!str_contains(json_encode($rows),$user));
test(pageRead('activity','',200)===['Status'=>'gesperrt, Freigabe erforderlich']);
for($i=0;$i<=LOG_LIMIT;$i++)logEntry($data,$other,'a00000000000',$now,'denied');
trimActivity($data,$now);
test(count($data['activity'])===LOG_LIMIT && strlen(json_encode($data['activity']))<LOG_BYTES);
trimActivity($data,$now+LOG_AGE);
test($data['activity']===[]);
test(LOG_AGE===604800);
foreach (['view','key_access','access','approved','rejected'] as $event)
    logEntry($data,$user,'a00000000000',$now,$event);
trimActivity($data,$now+604799);
$rows=activityRows($data,$user,chatName(),$now+604799);
test(array_column($rows,'who')===array_fill(0,5,'Frank'));
test($rows[0]['group']==='read' && $rows[1]['group']==='ai' && $rows[0]['action']!==$rows[1]['action']);
trimActivity($data,$now+604800);
test($data['activity']===[]);
echo chatName()." activities, privacy, history, bounds and isolation PASS\n";
