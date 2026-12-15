<?php
namespace Mosa2\DayVolume;
use DateTimeImmutable;
use DateTimeZone;
use PDO;

function cpuProbe():?float {
    if (!function_exists('getrusage')) return null;
    $s=getrusage();
    if (!$s) return null;
    return ($s['ru_utime.tv_sec']+$s['ru_stime.tv_sec'])*1000+($s['ru_utime.tv_usec']+$s['ru_stime.tv_usec'])/1000;
}

function inGroups(PDO $db,array $requests,int $limit):array {
    $out=[];
    foreach (array_chunk($requests,4,true) as $chunk) $out+=probeArchives($db,$chunk,$limit);
    return $out;
}

function limitsProbe(PDO $db,string $folder):array {
    if (PHP_SAPI!=='cli' || !$db->inTransaction()) throw new \RuntimeException('scope');
    $now=new DateTimeImmutable('now',new DateTimeZone('Europe/Berlin'));
    $day=$now->format('Y-m-d');
    $assets=\Mosa2\ObservationRead\registeredAssets($db);
    $members=volumeGroup($assets);
    $labels=[];
    foreach ($assets as $i=>$a) $labels[$a['isin']]=match($a['name']){
        'Rheinmetall'=>'RHM','Max Power Mining'=>'MAX','Rigetti Computing'=>'RGTI',default=>'S'.$i};
    $q=$db->prepare("SELECT i.normalized_value isin,v.asset_id,v.venue,v.source_id,v.session_date,v.pieces,
        v.observed_at,v.basis,SUBSTRING(s.source_key,10) provider FROM m2_asset_identifiers i
        JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id JOIN m2_sources s ON s.id=v.source_id
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        AND v.session_date BETWEEN ? AND ? ORDER BY v.session_date DESC,i.normalized_value,v.venue");
    $q->execute([$now->modify('-30 days')->format('Y-m-d'),$day]);
    $sessions=$prepared=$wanted=$prior=[];
    foreach ($q as $r) {
        $id=$r['isin'];$mic=$r['venue'];$d=$r['session_date'];
        if (!isset($labels[$id])) continue;
        if ($d!==$day && $labels[$id]==='RHM' && $r['basis']==='executions') $prior[$mic]??=$r;
        if ($d!==$day && !isset($sessions[$id][$day][$mic])) continue;
        if ($d===$day && !isset(EXECUTION_FORMATS[$r['provider']]) && $r['provider']!=='boerse_frankfurt_api') continue;
        $sessions[$id][$d][$mic]=$r;
        $prepared[$id][$d][$mic]=preparedBins($folder,$r);
        if ($d===$day && $r['pieces']>0 && needsPressure($r,'test')) $wanted[]=[$id,$r,volumeCutoff($now,[$r])[1]];
    }
    if (!$wanted || count($wanted)>100) throw new \RuntimeException('scope');
    $result=['time'=>$now->format('c'),'members'=>count($members),'all'=>count($assets),'profiles'=>count($wanted)];
    $previous=[];
    foreach($prior as $r) $previous[]=[$r['isin'],$r,'previous'];
    foreach (['today'=>$wanted,'prior'=>$previous] as $set=>$requests) {
        if (!$requests) continue;
        $all=inGroups($db,$requests,8193);
        foreach ($requests as $k=>[$id,$r]) {
            $files=$all[$k]??[];
            $post=count(array_filter($files,static fn($f)=>!str_contains($f['parser_key'],'-pretrade-')));
            $result[$set][$labels[$id].'/'.$r['venue']]=[count($files),$post,$r['session_date']];
        }
        unset($all,$files);
    }
    $start=hrtime(true);
    foreach ([512,1024,2048,4096,4096,2048,1024,512] as $cap) {
        if (hrtime(true)-$start>120e9) break;
        gc_collect_cycles();
        if (function_exists('memory_reset_peak_usage')) memory_reset_peak_usage();
        $base=memory_get_usage();$cpu=cpuProbe();$t=hrtime(true);
        $flows=$times=$retry=$focus=$qualified=$bad=[];
        $counts=['books'=>0,'exec'=>0,'blocked'=>0,'files'=>0,'matched'=>0,'total'=>0,'ticks'=>0];
        $part=$bins=null;
        foreach ([true,false] as $books) {
            $requests=$books?$wanted:$retry;
            if (!$requests) continue;
            $files=inGroups($db,$requests,$cap+1);
            foreach ($requests as $k=>[$id,$r,$before]) {
                $reports=$files[$k]??[];
                $mic=$r['venue'];
                if (count($reports)>$cap) {
                    if ($books) $retry[]=[$id,$r,null];
                    else $counts['blocked']++;
                    continue;
                }
                $part=EMPTY_FLOW;
                [$slot,$cut]=volumeCutoff($now,[$r]);
                $bins=probeIntervals($db,$folder,(string)$r['asset_id'],$id,$r,true,$part,$cut,$reports,$times);
                $counts['files']+=count($reports);
                if ($bins===null || array_sum($bins)!==(int)$r['pieces']) {
                    $bad[]=$labels[$id].'/'.$mic;
                    continue;
                }
                $counts[$books?'books':'exec']++;
                $flows[$id][$mic]=[$bins,$part];
                $total=array_sum(array_filter($bins,static fn($k)=>$k<$slot,ARRAY_FILTER_USE_KEY));
                $v=venueFlow($part,$slot,$total,$r['basis']);
                $counts['matched']+=$v['buy']+$v['sell'];$counts['total']+=$total;$counts['ticks']+=$v['ticks'];
                if (in_array($labels[$id],['RHM','MAX','RGTI'],true))
                    $focus[$labels[$id].'/'.$mic]=[$slot,$v['count'],$v['trades'],$v['covered'],$v['buy'],$v['sell'],$v['ticks'],$v['reason']];
            }
            unset($files,$reports);
        }
        $depot=0;
        foreach ($sessions as $id=>$days) {
            $resolve=static function($r)use($id,$day,&$flows,&$prepared){
                $d=$r['session_date']; $m=$r['venue'];
                if ($d===$day && isset($flows[$id][$m])) return $flows[$id][$m];
                return [$prepared[$id][$d][$m]??null,null];
            };
            $read=static function($r,&$flow=null)use($resolve){[$bins,$flow]=$resolve($r);return $bins;};
            $item=['rating'=>evaluateSessions($now,$days,$resolve)];
            if (!$item['rating']) $item=venueComparison($now,$days,$read);
            latestPressure($item,$now,$days[$day],$read);
            $view=$item['pressureView']??$item['rating'];
            $p=$view['pressure']??$view['venuePressure']??null;
            if ($p) {
                if (in_array($id,$members,true)) $depot++;
                $qualified[$labels[$id]]=[$view['until'],$p['mic']??'combined',$p['covered'],$p['level'],round(100*$p['buy']/($p['buy']+$p['sell']),1)];
            }
        }
        $ms=round((hrtime(true)-$t)/1e6,1);
        $cpu=$cpu===null?null:round(cpuProbe()-$cpu,1);
        $peak=memory_get_peak_usage();
        $result['runs'][]=[$cap,$ms,$cpu,round($peak/1048576,2),round(($peak-$base)/1048576,2),$depot,count($qualified),$counts,$bad];
        $result['details'][$cap]=[$focus,$qualified];
        unset($flows,$times,$part,$bins,$read,$resolve);
    }
    return $result;
}
