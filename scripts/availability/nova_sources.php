<?php
declare(strict_types=1);
namespace Mosa2\NovaPress;
use const Mosa2\Availability\TARGETS;

function extractLinks(string $id,string $html):array {
    $paths=['nel'=>'/press-release/','rhm'=>'/de/media/news-watch/news/[0-9]{4}/[0-9]{2}/',
        'ionq'=>'/news/','drone'=>'/media/press-releases/','max'=>'/'];
    $host=parse_url(TARGETS[$id],PHP_URL_HOST);
    $doc=new \DOMDocument();
    if(!$html || !@$doc->loadHTML($html,LIBXML_NONET|LIBXML_NOERROR|LIBXML_NOWARNING))return [];
    $list=[];
    foreach($doc->getElementsByTagName('a') as $a){
        $href=trim($a->getAttribute('href'));
        $url=parse_url($href);
        if(!$url || isset($url['user']) || isset($url['port']) || ($url['scheme']??'https')!=='https'
            || preg_replace('/^www\./','',$url['host']??$host)!==preg_replace('/^www\./','',$host))continue;
        $path=rtrim($url['path']??'','/');
        if(!preg_match('~^'.$paths[$id].'[a-zA-Z0-9_%][-_.a-zA-Z0-9%]{8,260}$~D',$path))continue;
        if($id==='max' && (!str_contains($path,'-') || strlen($path)<32 || strlen(trim($a->textContent))<25))continue;
        $list['https://'.$host.$path.(str_ends_with($url['path'],'/')?'/':'')]=true;
        if(count($list)>=24)break;
    }
    return array_keys($list);
}

function source(string $id,int $pause,int $now):array {
    if($pause>$now)return ['reason'=>'Abrufpause bis '.when($pause),'until'=>$pause];
    $ch=curl_init(TARGETS[$id]);
    $html='';
    $retry=0;
    curl_setopt_array($ch,[CURLOPT_TIMEOUT_MS=>5000,CURLOPT_CONNECTTIMEOUT_MS=>3000,
        CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_ENCODING=>'',
        CURLOPT_USERAGENT=>\Mosa2\Availability\AGENT,
        CURLOPT_HEADERFUNCTION=>static function($ch,$line)use(&$retry,$now){
            $retry=max($retry,\Mosa2\Availability\retryDelay($line,$now));
            return strlen($line);
        },
        CURLOPT_WRITEFUNCTION=>static function($ch,$chunk)use(&$html){
            if(strlen($html)+strlen($chunk)>2500000)return 0;
            $html.=$chunk;
            return strlen($chunk);
        }]);
    $ok=curl_exec($ch);
    $code=curl_getinfo($ch,CURLINFO_RESPONSE_CODE);
    $pause=$now+max(30,$retry,match($code){429=>300,401,403,405,501=>3600,default=>0});
    if(!$ok || $code!==200)return ['reason'=>'Abruf fehlgeschlagen'.($code?' · HTTP '.$code:''),'until'=>$pause];
    $links=extractLinks($id,$html);
    if(!$links)return ['reason'=>'Keine Meldungslinks lesbar','until'=>$pause];
    return ['at'=>$now,'links'=>$links,'until'=>$pause];
}

function evidence(array $rows,?array $pulse,string $id,int $now):array {
    $good=$bad=$unknown=0;
    $status='Messung fehlt';
    foreach(LABELS as $key=>$name){
        $r=$rows[$key]??null;
        $fresh=$r && $now-$r['at']<=75;
        if($key===$id){
            if($fresh)$status=$r['kind']==='ok'?'HTTP 200':(FAULTS[$r['kind']]??'unklar');
        }elseif(!$fresh)$unknown++;
        elseif($r['kind']==='ok')$good++;
        else $bad++;
    }
    $collector=(!$pulse || $pulse['age']>180)?'kein aktuelles Lebenszeichen':
        ($pulse['errors'] || $pulse['lost']?'Fehler oder Lücken':'letzter Lauf ohne Fehler');
    return ['status'=>$status,'peers'=>"$good erreichbar · $bad auffällig · $unknown offen",'pulse'=>$collector];
}
