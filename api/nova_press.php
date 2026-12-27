<?php
declare(strict_types=1);
namespace Mosa2\NovaPress;

// One shared mechanical incident journal, separate from personal chats and approvals.
const LABELS=['nel'=>'Nel','rhm'=>'Rheinmetall','ionq'=>'IonQ','drone'=>'DroneShield','max'=>'Max Power Mining'];
const STEPS=[0,5,15,60];
const FAULTS=['timeout'=>'Zeitüberschreitung','connection'=>'Verbindungsfehler','server'=>'Serverfehler',
 'limited'=>'Drosselung','blocked'=>'Zugriff gesperrt','unsupported'=>'HEAD nicht unterstützt',
 'redirect'=>'Weiterleitung','unexpected'=>'Unerwartete Antwort'];

function folder(): string {
    return dirname(__DIR__,2).'/private/mosa2-collector/periodic/nova-press';
}

function state(string $dir): array {
    $file=$dir.'/journal.json';
    if(realpath($dir)!==$dir || (fileperms($dir)&0777)!==0700 || is_link($file))throw new \RuntimeException();
    if(!is_file($file))return [];
    $s=json_decode(file_get_contents($file,false,null,0,8388609),true,24,JSON_THROW_ON_ERROR);
    if(!isset($s['since'],$s['cases'],$s['log']))throw new \RuntimeException();
    return $s;
}

function update(string $dir,callable $work): mixed {
    $mask=umask(0077);
    try {
        if(realpath($dir)!==$dir || is_link($dir.'/journal.lock'))throw new \RuntimeException();
        $lock=fopen($dir.'/journal.lock','c');
        if(!$lock || !flock($lock,LOCK_EX))throw new \RuntimeException();
        $s=state($dir);
        $before=$s;
        $result=$work($s);
        if($before!==$s){
            $raw=json_encode($s,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
            if(strlen($raw)>8388608)throw new \RuntimeException();
            $tmp=tempnam($dir,'.press-');
            if(!$tmp || file_put_contents($tmp,$raw)!==strlen($raw) || !rename($tmp,$dir.'/journal.json'))
                throw new \RuntimeException();
        }
        return $result;
    }finally{
        if(!empty($tmp) && is_file($tmp))unlink($tmp);
        if(isset($lock) && is_resource($lock))fclose($lock);
        umask($mask);
    }
}

function logStep(array &$s,array $case,int $now,string $who,string $text,string $tone='info'):void {
    $s['log'][]=['time'=>$now,'who'=>$who,'group'=>'press','tone'=>$tone,'ref'=>$case['ref'],
        'action'=>($case['test']?'Test · ':'').'Presse · '.LABELS[$case['id']],'result'=>$text];
    $s['log']=array_slice($s['log'],-1000);
}
function when(int $ts):string {
    return (new \DateTimeImmutable('@'.$ts))->setTimezone(new \DateTimeZone('Europe/Berlin'))->format('d.m. H:i:s');
}
function prompt(array $case,array $step):string {
    return 'Schreibe den NOVA-Kurzbericht auf Deutsch in höchstens 30 Wörtern. Zwei kurze Sätze ohne Überschrift. '
        .'Erstens aktueller Zustand der Presseseite. Zweitens Ergebnis des Linkvergleichs. '
        .'Zahlen, Uhrzeiten und fehlerfreie Kontrollmessungen stehen bereits daneben. Lass sie weg. '
        .'Ein erster Vergleichsstand erlaubt keine Aussage über Änderungen. Neue Links sind kein Beleg für Ursache oder Publikationszeit. '
        .'Nutze nur die folgenden Daten, ohne Vermutungen, Empfehlungen oder Aufträge. '
        .json_encode(['Unternehmen'=>LABELS[$case['id']],'Anlass'=>FAULTS[$case['kind']],'Messung'=>when($case['at']),
            'Millisekunden'=>$case['ms'],'Rückkehr gemessen'=>isset($case['back'])?when($case['back']):'offen',
            'Prüfung'=>when($step['time']),'aktuell'=>$step['status'],'andere Seiten'=>$step['peers'],
            'M2-Sammler'=>$step['pulse'],'Linkvergleich'=>$step['finding'],'Test'=>$case['test']],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
}

// A report uses stored evidence only. No extra source check or monitoring action.
function readyForSummary(array $c):bool {
    if($c['test'] || isset($c['steps']['summary']))return false;
    foreach(STEPS as $n)if(!in_array($c['steps'][$n]['state']??'',['done','error','missed'],true))return false;
    return true;
}
function needsSummary(array $s):bool {
    foreach($s['cases']??[] as $c)if(readyForSummary($c))return true;
    return false;
}
function priorEvents(array $case,array $cases,array $events):array {
    $past=[];
    foreach($cases as $c){
        if($c['test']||$c['id']!==$case['id']||$c['at']>=$case['at'])continue;
        $past[$c['at']]=[when($c['at']),FAULTS[$c['kind']],$c['ms'],isset($c['back'])?$c['back']-$c['at']:null];
    }
    // The local history also covers measurements before NOVA started. Count one per recovery.
    $start=null;
    foreach($events as $e){
        if($e[0]>=$case['at'])break;
        if(isset(FAULTS[$e[1]]))$start??=$e;
        if($e[1]!=='ok'||!$start)continue;
        $known=false;
        foreach($past as $at=>$entry)if($entry[3]!==null && $at+$entry[3]===$e[0])$known=true;
        if(!$known)$past[$start[0]]=[when($start[0]),FAULTS[$start[1]],$start[3],$e[0]-$start[0]];
        $start=null;
    }
    krsort($past);
    return array_slice(array_values($past),0,3);
}
function summaryPrompt(array $c,array $cases):string {
    $events=[];
    try{
        require_once __DIR__.'/health.php';
        $events=\Mosa2\Health\pressSample(dirname(folder()),time(),$c['id'])['events']??[];
    }catch(\Throwable){}
    $checks=[];
    foreach(STEPS as $n){
        $step=$c['steps'][$n];
        $checks[]=['Minute'=>$n,'Status'=>$step['status']??'offen','Links'=>$step['finding']??'offen'];
    }
    $previous=priorEvents($c,$cases,$events);
    return 'Schreibe nur eine deutsche Abschlussmeldung für '.LABELS[$c['id']].' in maximal 55 Wörtern. '
        .'Ordne die Beobachtung vorsichtig ein. Vergleiche frühere Messungen nur desselben Unternehmens, falls vorhanden. '
        .'Ende mit einer konkreten Empfehlung zur Verringerung möglicher Fehlalarme ohne Verlust wichtiger Hinweise. '
        .'Bei dünner Datenlage weiter beobachten und Grenzen beibehalten. Keine Ursachen erfinden, keinen Fehlalarm behaupten. '
        .'Zeit bis zur nächsten Erfolgsmessung ist keine Ausfalldauer. Keine Änderungen ausführen oder als erfolgt darstellen. '
        .json_encode(['Anlass'=>FAULTS[$c['kind']],'Messdauer_ms'=>$c['ms'],
            'Nächster Erfolg nach Sekunden'=>isset($c['back'])?$c['back']-$c['at']:null,
            'Vorher [Zeit, Fehler, ms, Sekunden bis Erfolg]'=>$previous,'Prüfungen'=>$checks],
            JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
}

// Called only after worker authentication. No user prompts, personal history or M2_READ.
function dispatch(array &$s,array $req,int $now):?array {
    if(!$s)return null;
    $claim=($req['action']??'')==='claim';
    if(!$claim && ($req['action']??'')!=='complete')return null;
    $pick=null;
    foreach($s['cases'] as $ref=>&$case){
        foreach($case['steps'] as $n=>&$step){
            if($claim){
                if($step['state']==='running'){
                    if($now-$step['started']<100)return [200,['job'=>null]];
                    $step['state']='error';
                    logStep($s,$case,$now,'M2','Antwortfrist abgelaufen','stop');
                }
                if($step['state']==='queued' && $pick===null)$pick=[$ref,$n];
                continue;
            }
            if(!isset($step['lease']) || $step['job']!==($req['id']??null))continue;
            if(!is_string($req['lease']??null)|| !hash_equals($step['lease'],$req['lease']))return [404,[]];
            if($step['state']!=='running')return [200,[]];
            $answer=is_string($req['reply']??null)?trim($req['reply']):'';
            $ok=($req['ok']??false)===true && $now-$step['started']<100 &&
                preg_match('/\A.{1,640}\z/us',$answer) && !preg_match('~M2_READ|https?://|<[^>]+>~i',$answer);
            $step['state']=$ok?'done':'error';
            if($ok)$step['answer']=preg_replace('/\s+/u',' ',$answer);
            if($n==='summary'){
                $step['time']=$now;
                logStep($s,$case,$now,'NOVA',$ok?'Abschlussmeldung · '.$step['answer']:'Abschlussmeldung nicht verfügbar',$ok?'info':'stop');
            }else logStep($s,$case,$now,'NOVA',$ok?'Kurzbericht gespeichert':'Keine verwertbare Antwort',$ok?'ok':'stop');
            return [200,[]];
        }
        unset($step);
    }
    unset($case);
    if(!$pick && $claim)foreach($s['cases'] as $k=>$candidate){
        if(!readyForSummary($candidate))continue;
        $s['cases'][$k]['steps']['summary']=['time'=>$now,'state'=>'queued','job'=>bin2hex(random_bytes(16))];
        $s['pending']=true;
        $pick=[$k,'summary'];
        break;
    }
    if(!$pick)return null;
    [$ref,$n]=$pick;
    $case=&$s['cases'][$ref];
    $step=&$case['steps'][$n];
    $step['state']='running';
    $step['lease']=bin2hex(random_bytes(16));
    $step['started']=$now;
    if($n!=='summary')logStep($s,$case,$now,'NOVA','Prüfung übernommen · +'.$n.' min','pending');
    return [200,['job'=>['id'=>$step['job'],'lease'=>$step['lease'],'history'=>[],'navigation'=>[],
        'text'=>$n==='summary'?summaryPrompt($case,$s['cases']):prompt($case,$step)],'pressOnly'=>true]];
}

function route(array $req,int $now):?array {
    try {
        $dir=folder();
        if(!is_file($dir.'/journal.json'))return null;
        $snapshot=state($dir);
        if(($req['action']??'')==='claim' && empty($snapshot['pending']) && !needsSummary($snapshot))return null;
        return update($dir,static function(&$s)use($req,$now){
            $result=dispatch($s,$req,$now);
            if(($req['action']??'')==='claim' && $result===null)$s['pending']=false;
            return $result;
        });
    }catch(\Throwable){error_log('M2 NOVA press journal unavailable');return null;}
}

function reports(int $now):array {
    $s=state(folder());
    if(!$s)return [];
    $out=[];
    foreach(array_reverse($s['cases']) as $c){
        $id=$c['id'];
        if(count($out[$id]??[])>=5)continue;
        $row=array_intersect_key($c,array_flip(['at','kind','ref','test','ms','code','back','backMs']));
        $row['checks']=[];
        foreach($c['steps'] as $n=>$step){
            if($n==='summary'){
                $row['summary']=array_intersect_key($step,array_flip(['time','state','answer']));
                continue;
            }
            $row['checks'][]=['minute'=>$n]+array_intersect_key($step,array_flip(
                ['time','finding','status','peers','pulse','state','answer','links']));
        }
        $out[$id][]=$row;
    }
    return ['alive'=>$now-$s['tick']<90,'cases'=>$out];
}
