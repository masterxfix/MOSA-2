<?php
declare(strict_types=1);
namespace Mosa2\NovaChat;

// Compact, bounded metadata committed by the same locked rename as the chat transition.
// The reference is independent of the approval ticket, lease and WebAuthn challenge.
const LOG_LIMIT=1000;
const LOG_AGE=7*86400;
const LOG_BYTES=160000;
const EVENTS=[
    'waiting'=>['NOVA','AI lesen','Angefragt','pending'],
    'approved'=>['Frank','AI · FIDO','Freigegeben','ok'],
    'sent'=>['M2','AI · 3 Angaben','Übergeben','info'],
    'confirmed'=>['NOVA','AI · Rückmeldung','3 von 3 korrekt','ok'],
    'expired'=>['M2','AI · Freigabe','Abgelaufen','stop'],
    'rejected'=>['Frank','AI · Freigabe','Abgelehnt','stop'],
    'failed'=>['M2','AI · Rückmeldung','Unbestätigt','stop'],
    'unavailable'=>['M2','AI · Übergabe','Gestoppt','stop'],
    'duplicate'=>['M2','AI · Anfrage','Bereits offen','info'],
    'view'=>['Frank','AI · Seitenaufruf','Aufgerufen','info'],
    'key_access'=>['Frank','AI · FIDO-Zugang','Freigegeben','ok'],
    'access'=>['Frank','AI · Zugang','Freigegeben','ok'],
    'denied'=>['M2','AI · Zugang','Verweigert','stop'],
    'verify'=>['M2','AI · FIDO','Unbestätigt','stop'],
    'read'=>['NOVA','Seite lesen','Gelesen','ok'],
    'blocked'=>['NOVA','Seite lesen','Gesperrt','stop'],
    'missing'=>['NOVA','Seite lesen','Nicht verfügbar','stop'],
    'queued'=>['','Chat','Angefragt','pending'],
    'done'=>['','Chat','Beantwortet','ok'],
    'error'=>['','Chat','Fehlgeschlagen','stop']
];

function logEntry(array &$data,string $user,string $ref,int $at,string $event,string $page=''): void {
    if (!isset(EVENTS[$event]) || !preg_match('/\A[a-f0-9]{64}\z/',$user) ||
        !preg_match('/\A[a-f0-9]{12}\z/',$ref) ||
        ($page!=='' && $page!=='ai' && !isset(PAGES[$page]))) return;
    $data['activity'][]=[$at,$user,$ref,$event,$page];
}
function trimActivity(array &$data,int $now): void {
    if (empty($data['activity'])) return;
    $data['activity']=array_slice(array_values(array_filter($data['activity'],
        static fn($e)=>$e[0]>$now-LOG_AGE)),-LOG_LIMIT);
}

function collectActivity(array &$data,int $now): void {
    foreach ($data['chats'] as &$chat) foreach ($chat['messages'] as &$job) {
        $user=$job['account']??'';
        if (!$user) continue;
        $ref=$job['logRef']??=bin2hex(random_bytes(6));
        if (isset($job['ticket'])) {
            // Backfill only actual timestamps of existing account-bound AI requests.
            $audit=$job['audit']??[];
            foreach (array_slice($audit,$job['logged']??0,null,true) as $code=>$at)
                logEntry($data,$user,$ref,$at,$code);
            $job['logged']=count($audit);
            continue;
        }
        if (!isset($job['logged'])) {
            logEntry($data,$user,$ref,$job['at'],$job['state']==='ai_duplicate'?'duplicate':'queued');
            $job['logged']=0;
        }
        if ($job['logged']===-1) continue;
        if (!empty($job['sources'])) {
            $parts=explode('  /  ',$job['sources']);
            foreach (array_slice($parts,$job['logged']) as $receipt) {
                [$name,$state]=array_pad(explode(' · ',$receipt,2),2,'');
                $key=$name==='AI'?'ai':array_search($name,array_column(PAGES,0),true);
                if (is_int($key)) $key=array_keys(PAGES)[$key];
                if (!$key) continue;
                $code=$state==='gelesen'?'read':(str_starts_with($state,'gesperrt')?'blocked':'missing');
                logEntry($data,$user,$ref,$now,$code,$key);
            }
            $job['logged']=count($parts);
        }
        if (in_array($job['state'],['done','error'],true)) {
            logEntry($data,$user,$ref,$now,$job['state']);
            $job['logged']=-1;
        }
    }
    trimActivity($data,$now);
}

function personalActivity(string $code,?string $ticket=null): void {
    if (!trustedChatRoute($_SERVER,false)) return;
    $user=hash('sha256',$_SERVER['REMOTE_USER']);
    try {
        transaction(privateDirectory(),static function(array &$data,int $now) use ($code,$user,$ticket) {
            $ref=bin2hex(random_bytes(6));
            if ($ticket!==null) {
                $ref=null;
                foreach ($data['chats'] as $chat) foreach ($chat['messages'] as $job)
                    if (($job['ticket']??null)===$ticket && $job['account']===$user && $job['state']==='ai_waiting')
                        $ref=$job['logRef']??null;
                if (!$ref) return [];
            }
            logEntry($data,$user,$ref,$now,$code);
            return [];
        });
    } catch (\Throwable) { error_log('M2 activity write unavailable'); }
}

function activityRows(array $data,string $user,string $channel,int $now): array {
    $out=[];
    foreach ($data['activity']??[] as [$at,$account,$ref,$event,$page]) {
        if ($account!==$user || $at<=$now-LOG_AGE || !isset(EVENTS[$event])) continue;
        [$actor,$action,$result,$tone]=EVENTS[$event];
        if ($page!=='') $action=($page==='ai'?'AI':(PAGES[$page][0]??'Seite')).' lesen';
        $out[]=['time'=>$at,'who'=>$actor?:$channel,'action'=>$action,'result'=>$result,'tone'=>$tone,
            'group'=>in_array($event,['queued','done','error'],true)?'chat':($page!=='' || $event==='view'?'read':'ai'),
            'ref'=>$ref];
    }
    return $out;
}
