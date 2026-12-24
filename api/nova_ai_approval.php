<?php
declare(strict_types=1);
namespace Mosa2\NovaChat;

require_once __DIR__.'/nova_chat_store.php';
require_once __DIR__.'/s01/AiTestKey.php';
use M2\S01\AiTestKey;

// This fixed test never accepts a URL, a field selection or a prompt from the worker.
const AI_WAIT = 180;
const AI_PURPOSE = 'ai-week-reset-messages-v1';
const AI_LABELS = [
    'waiting'=>'AI · Freigabe angefordert',
    'approved'=>'AI · Einmalig bestätigt. Übergabe an NOVA steht aus.',
    'sent'=>'AI · Drei Angaben an NOVA übergeben. Antwort steht aus.',
    'confirmed'=>'AI · NOVA hat alle drei Angaben korrekt zurückgemeldet.',
    'rejected'=>'AI · Abgelehnt. Keine Daten übergeben.',
    'expired'=>'AI · Freigabe abgelaufen. Keine Daten übergeben.',
    'unavailable'=>'AI · Auftrag beendet. Keine Daten übergeben.',
    'failed'=>'AI · Übergabe erfolgt. Antwort nicht bestätigt.'
];

function aiIntent(string $text): bool {
    return preg_match('~^/ai(?:\s|$)~iu', trim($text))===1 ||
        (preg_match('~\bAI\b~iu',$text)===1 &&
         preg_match('~\b(?:lies|auslesen|lesen|lese|hole?|öffne|zeige?|prüfe?|abrufen|ruf|nenn[e]?)\b~iu',$text)===1 &&
         preg_match('~\b(?:nicht|keine?\s+AI|niemals)\s+(?:die\s+)?(?:AI|lesen|auslesen|öffnen)\b~iu',$text)!==1);
}

function aiMark(array &$job, string $phase, int $now): void {
    $job['state']='ai_'.$phase; // Neither queued nor done: excluded from ordinary claim and history.
    $job['reply']=AI_LABELS[$phase];
    $job['audit'][$phase]=$now;
}

function aiExpire(array &$data, int $now): void {
    foreach ($data['chats'] as &$chat) foreach ($chat['messages'] as &$job) {
        if (!isset($job['ticket']) || $job['until']>$now) continue;
        if (in_array($job['state'],['ai_waiting','ai_approved'],true)) aiMark($job,'expired',$now);
        elseif ($job['state']==='ai_sent') aiMark($job,'failed',$now);
    }
}

function aiLatest(array $data,string $user): ?array {
    $last=null;
    foreach ($data['chats'] as $chat) foreach ($chat['messages'] as $job) {
        if (($job['account']??null)!==$user || !isset($job['ticket'])) continue;
        if ($last && $last['at']>$job['at']) continue;
        $last=['id'=>$job['ticket'],'at'=>$job['at'],'until'=>$job['until'],
               'phase'=>substr($job['state'],3),'message'=>$job['reply'],'audit'=>$job['audit']];
    }
    return $last;
}

function aiRequest(array &$data,string $owner,string $user,int $now): void {
    $jobs=&$data['chats'][$owner]['messages'];
    $job=&$jobs[array_key_last($jobs)];
    $prior=aiLatest($data,$user);
    if ($prior && (in_array($prior['phase'],['waiting','approved','sent'],true) || $prior['at']+15>$now)) {
        $job['state']='ai_duplicate';
        $job['reply']='AI · Es gibt bereits eine aktuelle Anfrage. Bitte kurz warten.';
        return;
    }
    $job['ticket']=bin2hex(random_bytes(16));
    $job['account']=$user;
    $job['until']=$now+AI_WAIT;
    aiMark($job,'waiting',$now);
}

function aiDecision(array &$data,string $user,string $ticket,int $now,?array $key): bool {
    foreach ($data['chats'] as &$chat) foreach ($chat['messages'] as &$job) {
        if (($job['ticket']??null)!==$ticket || $job['account']!==$user ||
            $job['state']!=='ai_waiting' || $job['until']<=$now) continue;
        if ($key===null) aiMark($job,'rejected',$now);
        else {
            if ($key['end']<=$now) return false;
            $job['generation']=$key['generation'];
            $job['until']=min($job['until'],$now+20,$key['end']);
            aiMark($job,'approved',$now);
        }
        $chat['updated']=$now;
        return true;
    }
    return false;
}

// Only the registered card verified by s01/ai.php can call the approval branch.
function aiAuthorize(string $ticket,string $user,array $key): bool {
    return transaction(privateDirectory(),static function(array &$data,int $now) use ($ticket,$user,$key) {
        aiExpire($data,$now);
        return [aiDecision($data,$user,$ticket,$now,$key)];
    })[0];
}

function aiProjection(string $html): array {
    $patterns=[
        'Wochenrest'=>'~aria-label="(\d{1,3}) Prozent des Wochenkontingents übrig"~u',
        'Reset-Guthaben gültig bis'=>'~<dt>Voller Reset verfügbar</dt><dd>\d+ · bis (\d{2}\.\d{2}\., \d\d:\d\d ME[S]?Z)</dd>~u',
        'Nachrichten in 7 Tagen'=>'~<strong>([\d.]{1,14})</strong> Nachrichten · 7 Tage~u'
    ];
    $out=[];
    foreach ($patterns as $k=>$re) {
        if (preg_match_all($re,$html,$m)!==1) throw new \RuntimeException();
        $out[$k]=$m[1][0];
    }
    if ((int)$out['Wochenrest']>100) throw new \RuntimeException();
    $out['Wochenrest'].=' %';
    return $out;
}

// Run under the existing private chat lock after authentication of the dedicated NOVA worker.
// Only a one-use lease and a digest of the expected answer are saved. No field or raw reply.
function aiClaim(array &$job,int $now,array $key,callable $read): array {
    if ($job['state']!=='ai_approved' || $job['until']<=$now || $key['end']<=$now ||
        !hash_equals($job['generation'],$key['generation'])) throw new \RuntimeException();
    $values=aiProjection($read());
    $job['proof']=hash('sha256',implode('|',array_values($values)));
    $job['delivery']=bin2hex(random_bytes(16));
    $job['until']=$now+MAX_RUN;
    aiMark($job,'sent',$now);
    return ['id'=>$job['ticket'],'lease'=>$job['delivery'],'history'=>[],'navigation'=>[],
        'text'=>'M2 · Einmaliger AI-Lesetest. Historische Laboranzeige. Antworte nur mit den drei Werten in der vorgegebenen Reihenfolge, unverändert und durch | getrennt. Keine Feldnamen oder weiteren Zeichen. '.json_encode($values,JSON_FLAGS)];
}

function aiWorker(array &$data,array $req,int $now): ?array {
    aiExpire($data,$now);
    $op=$req['action']??'';
    if ($op==='complete') {
        foreach ($data['chats'] as &$chat) foreach ($chat['messages'] as &$job) {
            if (!isset($job['ticket']) || $job['ticket']!==($req['id']??null)) continue;
            if (!isset($job['delivery']) || $job['delivery']!==($req['lease']??null)) return [404,[]];
            if ($job['state']!=='ai_sent') return [200,[]];
            $answer=$req['reply']??null;
            $ok=($req['ok']??null)===true && is_string($answer) && strlen($answer)<=MAX_REPLY_BYTES &&
                hash_equals($job['proof'],hash('sha256',preg_replace('/\s*\|\s*/','|',trim($answer))));
            unset($job['proof']);
            aiMark($job,$ok?'confirmed':'failed',$now);
            $chat['updated']=$data['seen']=$now;
            return [200,[]];
        }
    }
    if ($op!=='claim' || running($data,$now)) return null;
    $data['seen']=$now;
    foreach ($data['chats'] as $c) foreach ($c['messages'] as $j)
        if ($j['state']==='ai_sent') return [200,['job'=>null]];
    foreach ($data['chats'] as &$chat) foreach ($chat['messages'] as &$job) {
        if ($job['state']!=='ai_approved') continue;
        try {
            $key=AiTestKey::read();
            $offer=aiClaim($job,time(),$key,static function() {
                define('M2_AI_VERIFIED',true);
                return require __DIR__.'/s01/ai-content.php';
            });
            return [200,['job'=>$offer,'isolatedAi'=>true]];
        } catch (\Throwable) {
            aiMark($job,'unavailable',$now);
            return [200,['job'=>null]];
        }
    }
    return null;
}
