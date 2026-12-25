<?php
declare(strict_types=1);
namespace Mosa2\NovaPress;

function incident(string $id,array $event,bool $test=false):array {
    [$at,$kind,$code,$ms]=$event;
    return compact('id','at','kind','code','ms','test')+['ref'=>bin2hex(random_bytes(6)),'steps'=>[]];
}

// Read the monitor's append-only transitions. A new failure after recovery is a new incident.
function ingest(array &$s,array $rows,int $now):void {
    foreach($rows as $id=>$row){
        foreach($row['events']??[] as $event){
            [$at,$kind,$code,$ms]=$event;
            if($at<=($s['cursor'][$id]??$s['since']) || $at>$now)continue;
            $s['cursor'][$id]=$at;
            $ref=$s['open'][$id]??null;
            if($kind==='ok'){
                if(isset($s['cases'][$ref])){
                    $c=&$s['cases'][$ref];
                    $c['back']=$at;
                    $c['backMs']=$ms;
                    logStep($s,$c,$now,'M2','Wieder erreichbar','ok');
                    unset($c);
                }
                unset($s['open'][$id]);
            }elseif(!$ref && isset(FAULTS[$kind])){
                $c=incident($id,$event);
                $c['baseline']=$s['last'][$id]??null;
                $s['cases'][$c['ref']]=$c;
                $s['open'][$id]=$c['ref'];
                logStep($s,$c,$now,'M2',FAULTS[$kind],'pending');
            }
        }
    }
}

function due(array $s,int $now):array {
    $out=[];
    foreach($s['cases'] as $ref=>$c){
        if($c['test'])continue;
        foreach(STEPS as $n){
            if($now<$c['at']+60*$n || isset($c['steps'][$n]))continue;
            $out[$c['id']][$ref][]=$n;
        }
    }
    return $out;
}

function record(array &$s,array &$case,int $n,int $now,array $obs,array $result):void {
    $old=$case['baseline']??null;
    $new=[];
    if(!isset($result['links']))$finding='Nicht prüfbar · '.$result['reason'];
    elseif(!$old){
        $case['baseline']=$result;
        $finding='Erster Vergleichsstand · kein früherer Abruf';
    }else{
        $new=array_values(array_diff($result['links'],$old['links']));
        $finding=($new?count($new).' neue Meldungslinks':'Keine neuen Meldungslinks').' seit '.when($old['at']);
    }
    $case['steps'][$n]=['time'=>$now,'state'=>'queued','job'=>bin2hex(random_bytes(16)),
        'finding'=>$finding,'links'=>array_slice($new,0,3)]+$obs;
    $s['pending']=true;
    logStep($s,$case,$now,'M2','+'. $n.' min · '.$finding,'info');
}

function tick(string $dir,string $base):void {
    $now=time();
    $rows=[];
    foreach(LABELS as $id=>$name){
        try {
            $r=\Mosa2\Health\load($base.'/availability/data/'.$id.'.json');
            if(isset($r['events'],$r['at'],$r['next'],$r['kind']) && $r['at']<=$now+2)$rows[$id]=$r;
        }catch(\Throwable){}
    }
    $s=update($dir,static function(&$s)use($rows,$now){
        if(!$s)throw new \RuntimeException('Not initialized');
        if($now-$s['tick']>=30)$s['tick']=$now;
        ingest($s,$rows,$now);
        foreach($s['cases'] as $ref=>$c){
            if(!isset($c['back']) || $now-$c['at']<7200)continue;
            if(count($s['cases'])>120 || $now-$c['at']>30*86400)unset($s['cases'][$ref]);
        }
        return $s;
    });
    foreach(due($s,$now) as $id=>$batch){
        $at=time();
        $obs=evidence($rows,\Mosa2\Health\pulse($base,$at),$id,$at);
        $pause=max($s['pause'][$id]??0,$rows[$id]['next']??0);
        try{
            $result=isset($rows[$id])?source($id,$pause,$at):['reason'=>'Messstand fehlt'];
        }catch(\Throwable){$result=['reason'=>'Inhaltsprüfung fehlgeschlagen'];}
        update($dir,static function(&$s)use($id,$batch,$at,$obs,$result){
            $s['pause'][$id]=$result['until']??$at+30;
            if(isset($result['links']))$s['last'][$id]=$result;
            foreach($batch as $ref=>$minutes){
                $case=&$s['cases'][$ref];
                $current=array_pop($minutes);
                foreach($minutes as $n){
                    $case['steps'][$n]=['time'=>$at,'state'=>'missed','finding'=>'Prüfzeit verpasst'];
                    logStep($s,$case,$at,'M2','+'. $n.' min · verpasst','stop');
                }
                record($s,$case,$current,$at,$obs,$result);
                unset($case);
            }
        });
    }
}
if(PHP_SAPI!=='cli' || realpath($_SERVER['SCRIPT_FILENAME']??'')!==__FILE__)return;
if($argc!==2 || $argv[1]!=='--run')exit(2);
umask(0077);
$dir=dirname(__DIR__);
$base=dirname($dir);
$web=dirname($base,3).'/mosa2-test.scharwerk.de';
require $web.'/api/health.php';
require $web.'/api/nova_press.php';
require __DIR__.'/monitor.php';
require __DIR__.'/nova_sources.php';
if($dir!==folder())exit(3);
$lock=fopen($dir.'/run.lock','c');
if(!$lock || !flock($lock,LOCK_EX|LOCK_NB))exit;
$end=time()+54;
do {
    tick($dir,$base);
    if(time()+4>$end)break;
    sleep(4);
}while(time()<=$end);
