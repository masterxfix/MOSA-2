<?php
declare(strict_types=1);
namespace Mosa2\NovaChat;
ini_set('display_errors','0');
require_once __DIR__.'/nova_chat_store.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Cross-Origin-Resource-Policy: same-origin');
if (!trustedChatRoute($_SERVER,false) || ($_SERVER['REQUEST_METHOD']??'')!=='GET'
    || ($_SERVER['HTTP_X_M2_ACTIVITIES']??'')!=='1' || ($_SERVER['HTTP_SEC_FETCH_SITE']??'same-origin')!=='same-origin') {
    http_response_code(403); exit;
}
try {
    $now=time();
    $user=hash('sha256',$_SERVER['REMOTE_USER']);
    $rows=[];
    foreach (['NOVA','Codex'] as $channel) {
        $dir=dirname(__DIR__,2).'/mosa2-'.strtolower($channel).'-chat-private';
        if (!is_dir($dir) && $channel==='Codex') continue;
        if (is_link($dir) || !is_dir($dir) || (fileperms($dir)&0777)!==0700) throw new \RuntimeException();
        $data=snapshot($dir);
        // Re-read under the chat lock only when stored events need pruning.
        if (array_filter($data['activity']??[],static fn($e)=>$e[0]<=$now-LOG_AGE)) {
            lockedUpdate($dir,static function(array &$state,int $at): array {
                trimActivity($state,$at);
                return [];
            });
            $data=snapshot($dir);
        }
        collectActivity($data,$now);
        array_push($rows,...activityRows($data,$user,$channel,$now));
    }
    try {
        require_once __DIR__.'/nova_press.php';
        $press=\Mosa2\NovaPress\state(\Mosa2\NovaPress\folder());
        if (array_filter($press['log']??[],static fn($e)=>$e['time']<=$now-LOG_AGE)) {
            \Mosa2\NovaPress\update(\Mosa2\NovaPress\folder(),static function(&$state) use ($now) {
                if (isset($state['log'])) $state['log']=array_values(array_filter($state['log'],
                    static fn($e)=>$e['time']>$now-LOG_AGE));
            });
        }
        foreach($press['log']??[] as $row)if($row['time']>$now-LOG_AGE)$rows[]=$row;
    } catch (\Throwable) { error_log('M2 press activity unavailable'); }
    try {
        require_once __DIR__.'/ticket_nova.php';
        array_push($rows,...\Mosa2\Tickets\activities($now-LOG_AGE));
    } catch (\Throwable) { error_log('M2 ticket activity unavailable'); }
    // Preserve event order, even when approval and delivery share the same second.
    $rows=array_reverse($rows);
    usort($rows,static fn($a,$b)=>$b['time']<=>$a['time']);
    echo json_encode(['now'=>$now,'rows'=>$rows],JSON_FLAGS);
} catch (\Throwable) { http_response_code(503); }
