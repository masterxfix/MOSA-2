<?php
declare(strict_types=1);
namespace Mosa2\Tickets;
use PDO;

require_once __DIR__.'/ticket_store.php';
require_once __DIR__.'/health.php';

// A sample is evidence, never a timer. Missing measurements cannot recover a ticket.
function observe(PDO $db,string $key,int $at,bool $bad,string $detail,string $stream='server'):void {
    [$area,$title,$priority]=SOURCES[$key];
    $prev=row($db,'SELECT * FROM signals WHERE source=?',[$key]);
    $gap=$at-($prev['at']??0);
    $browser=$key==='market';
    if($prev && $gap<=0)return; // idempotent on delivery retries
    $same=$prev && $stream===$prev['stream'];
    if($prev && $gap<($browser?12:20) && ($prev['bad']>0)===$bad)return;
    if($browser && $prev && !$same && $prev['bad'] && !$bad && $gap<=48)return;
    $continuous=$same && $gap<=($browser?48:90);
    if($same && in_array($key,['reader','volume'],true)){
        // A sparse read may span fully recorded minutes when no full read was due.
        $continuous=$gap<=330 && meta($db,'covered_'.$key)===intdiv($at,60)-1;
    }
    $t=row($db,"SELECT id,state FROM tickets WHERE source=? AND state<>'Geschlossen'",[$key]);
    $first=$stable=null;
    $n=0;
    $proof=$detail;
    if($bad){
        $n=1+($continuous?$prev['bad']:0);
        $first=$n>1?$prev['first']:$at;
        $proof=$n>1?$prev['detail']:$detail;
        if($n===1){
            query($db,'INSERT INTO singles(source,at,detail) VALUES(?,?,?)',[$key,$at,$detail]);
            $db->exec('DELETE FROM singles WHERE id NOT IN (SELECT id FROM singles ORDER BY id DESC LIMIT 500)');
        }
        if(!$t && $n===2){
            $id=create($db,$at,$area,$title,'Erste Auffälligkeit am '.stamp($first).' · '.$proof,$priority,'NOVA',$key);
            event($db,$id,$at,'M2','measure',$detail);
        }elseif($t && ($prev['stable']!==null || $t['state']==='Beobachtung')){
            query($db,"UPDATE tickets SET state='Offen' WHERE id=?",[$t['id']]);
            event($db,$t['id'],$at,'M2','relapse','Erneut auffällig · '.$detail);
        }elseif($t && $n>0 && $n%10===0){
            event($db,$t['id'],$at,'M2','measure',$n.' auffällige Messungen in Folge · '.$detail);
        }
    }elseif($t){
        // A healthy second tab cannot cancel the reporting tab's fault.
        if($browser && !$same && $gap<=48)return;
        $stable=$continuous?($prev['stable']??$at):$at;
        if($stable===$at){
            query($db,"UPDATE tickets SET state='Beobachtung' WHERE id=?",[$t['id']]);
            event($db,$t['id'],$at,'M2','back',($prev['stable']!==null?'Messpause · Beobachtung neu gestartet':'Wieder unauffällig').' · '.$detail);
        }elseif($at-$stable>=300){
            query($db,"UPDATE tickets SET state='Geschlossen' WHERE id=?",[$t['id']]);
            event($db,$t['id'],$at,'M2','close','Mindestens fünf Minuten unauffällige Messungen · '.$detail);
            enqueue($db,$t['id'],$at,true);
            $stable=null;
        }
    }
    query($db,'INSERT OR REPLACE INTO signals(source,at,bad,first,detail,stable,stream) VALUES(?,?,?,?,?,?,?)',
        [$key,$at,$n,$first,$proof,$stable,$stream]);
}
function market(PDO $db,array $data,int $now):void {
    $labels=['ok'=>'Abruf erfolgreich','read'=>'Abruf fehlgeschlagen','timeout'=>'Zeitüberschreitung',
        'old'=>'Ältere oder doppelte Antwort','volume'=>'Volumen unvollständig','access'=>'Zugriff unterbrochen'];
    check(is_array($data['samples']??null) && count($data['samples'])>=1 && count($data['samples'])<=40);
    foreach($data['samples'] as $s){
        check(is_array($s) && is_string($s['stream']??null) && preg_match('/\A[a-f0-9]{32}\z/',$s['stream'])===1);
        $at=$s['at']??null;$http=$s['http']??null;$ms=$s['ms']??null;$last=$s['last']??null;
        $kind=choice($s['kind']??null,array_keys($labels));
        check(is_int($at) && $at<=$now+30 && $at>=$now-86400 && is_int($http) && ($http===0 || ($http>=100 && $http<=599))
            && is_int($ms) && $ms>=0 && $ms<=3600000 && ($last===null || (is_int($last) && $last>0 && $last<=$now+60)));
        if($kind==='ok')check($http>=200 && $http<300 && $last!==null);
        $msg=$labels[$kind].' · '.($http?'HTTP '.$http:'kein HTTP-Status').' · '.$ms.' ms';
        if($last!==null)$msg.=' · Datenstand '.stamp($last);
        observe($db,'market',$at,$kind!=='ok',$msg,$s['stream']);
    }
}
function minute(PDO $db,array $m):void {
    $at=$m['time'];$errors=$m['problems'];
    check(is_int($at) && is_array($errors));
    $has=static fn($code)=>in_array($code,$errors,true);
    $age=$m['heartbeat']['age_s']??null;
    if(is_int($age) || $has('heartbeat'))observe($db,'pulse',$at,$has('heartbeat') || $age>180,
        is_int($age)?'Letztes Lebenszeichen vor '.$age.' s':'Lebenszeichen nicht lesbar');
    if($has('database') || is_array($m['db']??null)){
        $ms=\Mosa2\Health\duration($m['db_ms']??null);
        if($ms!==null || $has('database'))observe($db,'db',$at,$has('database') || $ms>2000,
            ($has('database')?'DB-Lesefehler':'DB-Lesezeit').($ms===null?'':' · '.$ms.' ms'));
    }
    $slot=intdiv($at,60);
    $local=\Mosa2\Health\berlin($at);
    $ny=$local->setTimezone(new \DateTimeZone('America/New_York'));
    $deTime=$local->format('Hi');$usTime=$ny->format('Hi');
    $window=(int)$local->format('N')<=5 &&
        (($deTime>='0845' && $deTime<'0930') || ($usTime>='0830' && $usTime<'1030'));
    $due=$window || $slot%5===0 || meta($db,'extra_read')===$slot;
    mark($db,'extra_read',$errors?$slot+1:0);
    $volumeRead=$has('volume') || $has('rating') || (is_array($m['heartbeat']??null) && is_array($m['view']??null));
    if($volumeRead){
        $fail=$has('volume') || $has('rating');
        observe($db,'volume',$at,$fail,$fail?'Volumen- oder Bewertungsfehler':'Speicherung und Bewertung unauffällig');
    }
    $serverRead=false;
    if($has('reader') || $has('projection') || is_array($m['view']??null)){
        $fail=$has('reader') || $has('projection');
        $ms=\Mosa2\Health\duration($m['reader_ms']??null);
        $serverRead=$ms!==null || $fail;
        if($serverRead)observe($db,'reader',$at,$fail || $ms>2000,
            ($fail?'Abruf oder Datenabgleich fehlgeschlagen':'Serverabruf').($ms===null?'':' · '.$ms.' ms'));
    }
    // Carry coverage only over scheduled gaps with a valid minute, never a skipped slot,
    // a missing expected probe, a broken reader or an unconfirmed volume measurement.
    foreach(['reader'=>$serverRead,'volume'=>$volumeRead] as $source=>$read){
        $key='covered_'.$source;
        $between=!$due && !$errors && is_array($m['heartbeat']??null) && is_array($m['db']??null)
            && !isset($m['reader_ms']) && meta($db,$key)===$slot-1;
        mark($db,$key,$read || $between?$slot:0);
    }
    $http=$failed=0;
    foreach($m['ticks']??[] as $tick){
        $http+=\Mosa2\Health\natural($tick['http']);
        $failed+=\Mosa2\Health\natural($tick['http_failed']);
    }
    if($http && $failed<=$http)observe($db,'quotes',$at,$failed>0,$failed.' von '.$http.' HTTP-Anfragen fehlgeschlagen');
}
function meta(PDO $db,string $key):int {
    return (int)query($db,'SELECT v FROM meta WHERE k=?',[$key])->fetchColumn();
}
function mark(PDO $db,string $key,int $value):void {
    query($db,'INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)',[$key,$value]);
}
// Consume only existing measurements. No queries to providers, financial DB or WAN test paths.
function collect(PDO $db,int $now,?int $seen):void {
    if(meta($db,'checked')>$now-25)return;
    atomic($db,static function($db)use($now,$seen){
        if(meta($db,'checked')>$now-25)return;
        mark($db,'checked',$now);
        if($seen && $seen<=$now)observe($db,'nova',$now,$now-$seen>180,'Letzter Pi-Kontakt vor '.($now-$seen).' s');
        $base=dirname(folder());
        $cap=$base.'/storage/data/capacity.json';
        if(is_file($cap)){
            require_once __DIR__.'/health_capacity.php';
            $today=\Mosa2\Health\berlin($now)->format('Y-m-d');
            $c=\Mosa2\Health\capacity($base,$today);
            if(empty($c['fallback']) && $c['day']===$today && filemtime($cap)>$now-90){
                $p=round(100*$c['pleskGB']/$c['limitGB'],2);
                observe($db,'capacity',filemtime($cap),$p>=90,'Plesk · '.$p.' % belegt');
            }
        }
        $dir=$base.'/m027/data';
        if(!is_file($dir.'/last.json'))return;
        $latest=\Mosa2\Health\load($dir.'/last.json')['time']??null;
        $last=meta($db,'m027');
        if(!is_int($latest) || $latest<=$last || $latest>$now || $latest<$now-180)return;
        $start=$last?max($last+1,$latest-600):$latest;
        $files=[];
        foreach([$start,$latest] as $at)$files[$dir.'/'.\Mosa2\Health\berlin($at)->format('Y-m-d-H-O').'.json.gz']=true;
        foreach($files as $file=>$unused){
            if(!is_file($file))continue;
            $rows=\Mosa2\Health\load($file,true);
            check(count($rows)<=60);
            ksort($rows,SORT_NUMERIC);
            foreach($rows as $slot=>$m){
                $at=$m['time']??null;
                if(!is_int($at) || $at<$start || $at>$latest || intdiv($at,60)!==$slot)continue;
                minute($db,$m);
                mark($db,'m027',$at);
            }
        }
    });
}
