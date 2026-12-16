<?php
declare(strict_types=1);
// Isolated fixture only. No DB configuration, market feeds or production paths.
namespace Mosa2\DayVolume;
if (!in_array(PHP_SAPI,['cli','cli-server'],true)) exit;
require_once __DIR__.'/../api/market_volume_batch.php';
use PDO;
use DateTimeImmutable;

class Meter extends \PDOStatement {
    public static int $queries=0;
    public function execute(?array $params=null):bool {
        self::$queries++;
        return parent::execute($params);
    }
}

function ensure(bool $condition,string $message):void {
    if (!$condition) throw new \LogicException($message);
}

function fixtureDb(string $file):PDO {
    $driver=class_exists('Pdo\\Sqlite') ? \Pdo\Sqlite::class : PDO::class;
    $db=new $driver('sqlite:'.$file,null,null,[PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,
        PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_STATEMENT_CLASS=>[Meter::class]]);
    $method=method_exists($db,'createFunction')?'createFunction':'sqliteCreateFunction';
    $db->$method('regexp',static fn($pattern,$text)=>preg_match('/'.$pattern.'/D',$text),2);
    return $db;
}

function archive(PDO $db,string $folder,int $i,int $src,string $parser,string $seen,array $records):void {
    $wire=gzencode(implode("\n",array_map('json_encode',$records)));
    $hash=hash('sha256',$wire);
    $dir=substr($hash,0,2);
    if (!is_dir("$folder/$dir")) mkdir("$folder/$dir",0700);
    $path="$dir/$hash.ndjson.gz";
    file_put_contents("$folder/$path",$wire);
    $db->prepare("INSERT INTO m2_files VALUES(NULL,?,?,?,X'$hash','dogado_private_market_ndjson_gzip_v1',?)")->execute([$i,$src,$path,strlen($wire)]);
    $db->prepare("INSERT INTO m2_provider_fetches VALUES(?,?,?,200,?,?)")->execute([$i,$src,$parser,$seen,$db->lastInsertId()]);
}

function fixtures(PDO $db,string $folder,int $n,bool $raw=false,bool $next=false):array {
    $db->exec("CREATE TABLE m2_sources(id INTEGER PRIMARY KEY,source_key TEXT);
        INSERT INTO m2_sources VALUES(1,'provider:deutsche_boerse_delayed'),(2,'provider:boerse_frankfurt_api');
        CREATE TABLE m2_asset_identifiers(asset_id INTEGER,normalized_value TEXT PRIMARY KEY,identifier_type TEXT,is_primary INTEGER,scope_key TEXT,valid_to TEXT);
        CREATE TABLE m2_market_session_volumes(asset_id INTEGER,venue TEXT,session_date TEXT,source_id INTEGER,pieces INTEGER,observed_at TEXT,basis TEXT,coverage TEXT DEFAULT 'partial',PRIMARY KEY(asset_id,session_date,venue));
        CREATE TABLE m2_provider_fetches(asset_id INTEGER,source_id INTEGER,parser_key TEXT,http_status INTEGER,observed_at TEXT,file_id INTEGER);
        CREATE INDEX ix_fetch ON m2_provider_fetches(asset_id,source_id,observed_at);
        CREATE TABLE m2_files(id INTEGER PRIMARY KEY,entity_id INTEGER,source_id INTEGER,storage_key TEXT,sha256 BLOB,storage_backend TEXT,byte_size INTEGER)");
    mkdir($folder.'/volume-profiles',0700);
    $session=$db->prepare('INSERT INTO m2_market_session_volumes(asset_id,venue,session_date,source_id,pieces,observed_at,basis) VALUES (?,?,?,?,?,?,?)');
    $items=$registered=[];
    $db->beginTransaction();
    for ($i=1;$i<=$n;$i++) {
        $isin=sprintf('DE%010d',$i);
        $db->prepare("INSERT INTO m2_asset_identifiers VALUES (?,?,'isin',1,'',NULL)")->execute([$i,$isin]);
        $registered[]=['isin'=>$isin,'name'=>"Test $i",'asset_class'=>$i%3?'equity':'etf','tracking'=>$i%3?'depot':'watch'];
        $history=[];
        for ($t=0;$t<25;$t++) $history[]=[1796983200+$t*60,50+($i+$t)%8];
        $items[]=['isin'=>$isin,'source'=>'Test','venue'=>'XETR','status'=>'stored','quote_type'=>'Mid','currency'=>'EUR',
            'price'=>'53.00','market_at'=>'2026-12-11 11:10:00.000000Z','observed_at'=>'2026-12-11 11:11:00.000000Z','history'=>$history];
        $qty=[60,100,150][$i%3];
        $trades=$books=[];
        for ($j=0;$j<13;$j++) {
            $time='2026-12-11T'.($j===12?'11:06:00':sprintf('10:%02d:00',$j*4));
            $key=['instrumentIdentificationCode'=>$isin,'priceCurrency'=>'EUR','priceNotation'=>'MONE'];
            $level=['quantity'=>500,'updateDateAndTime'=>$time.'.100Z'];
            $books[]=$key+['venue'=>'XETR','side'=>['BUYI'=>[['price'=>52]+$level],'SELL'=>[['price'=>53]+$level]]];
            $trades[]=$key+['venueOfExecution'=>'XETR','transactionIdentificationCode'=>"T$j",'quantity'=>$qty,
                'tradingDateAndTime'=>$time.'.500Z','price'=>$j<($i%2?9:3)?53:52,'flags'=>'ALGO'];
        }
        foreach (['pretrade'=>$books,'posttrade'=>$trades] as $kind=>$records) {
            archive($db,$folder,$i,1,"mifir_DETR-$kind-test",'2026-12-11 11:13:00',$records);
        }
        $date=new DateTimeImmutable('2026-12-11');
        for ($d=0;$d<=10;$d++,$date=$date->modify('-1 weekday')) {
            $day=$date->format('Y-m-d');
            $seen=$day.($d?' 16:00:00':($next?' 11:15:00':' 11:14:00'));
            foreach (['XETR'=>1,'XFRA'=>2] as $venue=>$src) {
                $basis=$src===1?'executions':'session_snapshot';
                $bins=$src===1?($d?[40=>1200,48=>100]:[40=>12*$qty,48=>$qty]):[40=>100];
                $total=array_sum($bins);
                $session->execute([$i,$venue,$day,$src,$total,$seen,$basis]);
                if ($raw) {
                    if ($src===1 && !$d) continue; // Today's execution reports already exist.
                    $parser=$src===1?'mifir_DETR-posttrade-test':'market_response_boerse_frankfurt_trade';
                    $records=[['request'=>'boerse_frankfurt_trade','isin'=>$isin,'evidence'=>['isin'=>$isin,
                        'mic'=>'XFRA','turnoverInPieces'=>100,'timestampLastPrice'=>$day.'T09:30:00Z']]];
                    if ($src===1) {
                        $records=$trades;
                        foreach ($records as &$record) {
                            $record['quantity']=100;
                            $record['tradingDateAndTime']=$day.substr($record['tradingDateAndTime'],10);
                        }
                        unset($record);
                    }
                    archive($db,$folder,$i,$src,$parser,$seen,$records);
                    continue;
                }
                $profile=['version'=>[(string)$src,$seen,(string)$total,$basis],'bins'=>$bins];
                file_put_contents(profileFile($folder,(string)$i,$venue,$day),json_encode($profile));
            }
        }
    }
    $db->commit();
    return compact('items','registered')+['status'=>'ok'];
}

function measure(callable $run):array {
    Meter::$queries=0;
    $start=hrtime(true);
    $data=$run();
    return [$data,Meter::$queries,round((hrtime(true)-$start)/1e6,2)];
}

function clearFixture(string $folder):void {
    foreach (new \FilesystemIterator($folder) as $entry) {
        if ($entry->isDir() && !$entry->isLink()) clearFixture($entry->getPathname());
        else unlink($entry->getPathname());
    }
    rmdir($folder);
}

if (PHP_SAPI!=='cli' || realpath($_SERVER['SCRIPT_FILENAME'])!==__FILE__) return;
$clock=new DateTimeImmutable('2026-12-11 12:16',new \DateTimeZone('Europe/Berlin'));
$sample=[];
foreach (['2026-12-11','2026-12-10'] as $date) {
    foreach (['AAA','BBB'] as $mic) {
        $sample[$date][$mic]=['venue'=>$mic,'source_id'=>1,'basis'=>'executions','session_date'=>$date,
            'observed_at'=>$date.' 11:15:00','pieces'=>$date==='2026-12-11'?200:100];
    }
}
$part=venueComparison($clock,$sample,static fn($r)=>$r['venue']==='BBB'?null:[42=>$r['pieces']]);
ensure($part['rating']['venues']===['AAA'] && $part['rating']['percent']===200 &&
    $part['rating']['current']===200 && $part['excluded']['BBB']==='profile','partial venue scope');
$none=venueComparison($clock,$sample,static fn($r)=>[49=>$r['pieces']]);
ensure($none['rating']===null,'open quarter is not zero');
$shared=venueComparison($clock,$sample,static fn($r)=>[42=>$r['pieces']]);
ensure($shared['rating']['current']===400 && $shared['rating']['percent']===200,'shared comparison');
$lag=$sample;
$lag['2026-12-11']['BBB']['observed_at']='2026-12-11 10:45:00';
$readBins=static fn($r)=>[42=>$r['pieces']];
$main=venueComparison($clock,$lag,$readBins);
describeComparison($main,$lag['2026-12-11'],$clock);
$latest=newerVenues($clock,$lag,$main['rating'],$readBins);
ensure($main['delayed'] && $main['rating']['until']==='11:45' && $main['coveredPieces']===400,'common clock');
ensure(array_keys($latest)===['AAA'] && $latest['AAA']['until']==='12:15' && $latest['AAA']['current']===200,'newer single venue');
describeComparison($part,$lag['2026-12-11'],$clock);
ensure(!$part['delayed'] && $part['coveredPieces']===200,'partial day scope');
// A stale secondary venue must not block a timely, sufficiently broad comparison.
$history=$lag;
foreach (['2026-12-09','2026-12-08'] as $date) {
    foreach ($sample['2026-12-10'] as $mic=>$row) {
        $history[$date][$mic]=array_replace($row,['observed_at'=>$date.' 11:15:00','session_date'=>$date]);
    }
}
$closing=$history;
foreach ($closing as $when=>$dayRows) {
    $closing[$when]['BBB']['coverage']='complete';
    $closing[$when]['BBB']['observed_at']=$when.' 10:45:00';
}
$case=['ABC'=>['markets'=>['AAA','BBB']]];
$closed=groupForTime($clock->setTime(12,15),['ABC'=>$closing],$case,$readBins);
ensure($closed['current']===400 && $closed['mean']===200.0 && $closed['covered']===400
    && $closed['finals']===['BBB'=>200] && $closed['activePieces']===200,'confirmed final plus running venue counted once');
$incomplete=$closing;
$incomplete['2026-12-10']['BBB']['coverage']='partial';
ensure(groupForTime($clock->setTime(12,15),['ABC'=>$incomplete],$case,$readBins)['current']===200,'three comparable finals required');
$incomplete=$closing;
$incomplete['2026-12-11']['BBB']['coverage']='partial';
ensure(groupForTime($clock->setTime(12,15),['ABC'=>$incomplete],$case,$readBins)['current']===200,'partial today cannot roll forward');
$ref=venueReferences($clock,['ABC'=>$incomplete],$readBins);
ensure(count($ref)===1 && $ref[0]['mic']==='BBB' && $ref[0]['until']==='11:45'
    && $ref[0]['current']===200 && $ref[0]['mean']===100.0,'show partial only at actual earlier cutoff');
ensure(!finalAtCut($closing['2026-12-11']['BBB'],$clock,static fn($r)=>[49=>200]),'no future bins');
ensure(!finalAtCut($closing['2026-12-11']['BBB'],$clock,static fn($r)=>[42=>199]),'inconsistent final');
$allClosed=groupForTime($clock->setTime(12,15),['ABC'=>array_map(static fn($v)=>['BBB'=>$v['BBB']],$closing)],$case,$readBins);
ensure(!sufficientGroup($allClosed,['reported'=>200,'total'=>1]),'no live verdict from finals alone');
ensure(volumeCutoff($clock,$closing['2026-12-11'])[0]===47,'original timestamps untouched');
echo "PASS confirmed finals, partial data, history, time and coverage guards\n";
$trial=freshComparison($clock,$history,$readBins,['pieces'=>400]+$main);
ensure($trial && $trial['rating']['until']==='12:15' && $trial['rating']['days']===3 &&
    $trial['rating']['venues']===['AAA'] && !$trial['delayed'] && $trial['coveredPieces']===200,'fresh half at same cutoff');
ensure(!freshComparison($clock,$history,$readBins,['pieces'=>401]+$main),'do not use a minority venue');
ensure(!freshComparison($clock,$lag,$readBins,['pieces'=>400]+$main),'one comparison day is insufficient');
ensure(!freshComparison($clock->modify('+30 minutes'),$history,$readBins,['pieces'=>400]+$main),'reject stale profiles');
ensure(freshComparison($clock->modify('+15 minutes'),$history,$readBins,['pieces'=>400]+$main)['rating']['until']==='12:15','previous quarter is allowed');
echo "PASS fresh partial comparison, age, coverage and history boundaries\n";
foreach ([23,50,100,250] as $n) {
    $folder=sys_get_temp_dir().'/m2-iso-'.bin2hex(random_bytes(10));
    mkdir($folder,0700);
    try {
        $db=fixtureDb(':memory:');
        $assets=fixtures($db,$folder,$n)['registered'];
        $now=new DateTimeImmutable('2026-12-11T11:14:00Z');
        $read=function($seen='')use($db,$folder,&$now,&$assets){return registeredRatings($db,$folder,$now,$assets,$seen);};
        $waiting=registeredRatings($db,$folder,$now,$assets,'',true);
        ensure(!$waiting['stamp'] && $waiting['items']['DE0000000001']['pieces']===1400 &&
            $waiting['items']['DE0000000001']['rating']['pressure']===null,'no archive processing on cold page load');
        [$cold,$queries,$ms]=measure($read);
        ensure($queries===2+(int)ceil($n/100) && count($cold['items'])===$n && !$cold['errors'],json_encode([$queries,$cold['errors'],$cold['items']['DE0000000001']]));
        foreach ($assets as $i=>$a) {
            $rating=$cold['items'][$a['isin']]['rating'];
            ensure($rating['days']===10 && $rating['until']==='12:00' && $rating['mean']==1300 &&
                $rating['level']===['normal','high','low'][$i%3] && $rating['pressure']['count']===12 &&
                $rating['pressure']['level']===($i%2?'sell_strong':'buy_strong'),'rating or pressure');
        }
        $members=volumeGroup($assets);
        $g=$cold['group'];
        ensure(count($g["levels"])===count($members) && !isset($g["levels"][$assets[2]["isin"]]) && $g["levels"][$members[0]]==="normal","group membership");
        // Every third test asset is watched. The other two trade 100 and 150 pieces per execution.
        $normal=intdiv($n+2,3);
        $high=intdiv($n+1,3);
        $expected=1300*$normal+1900*$high;
        ensure(count($members)===$n-intdiv($n,3) && $g['count']===count($members) && $g['total']===$g['count']
            && $g['current']===$expected && $g['mean']==1300*$g['count']
            && $g['reported']===1400*$normal+2050*$high && $g['counts']['normal']===$normal && $g['counts']['high']===$high,'exclude watch and compare sums');
        [$same,$warmQueries,$warmMs]=measure(fn()=>$read($cold['stamp']));
        ensure($same['status']==='unchanged' && $warmQueries===1,'same quarter');
        $now=$now->modify('+1 minute');
        // The quarter rolls over before the collector receives new venue data.
        $early=$read($cold['stamp']);
        ensure($early['status']==='ok' && $early['stamp']!==$cold['stamp'] &&
            $early['items']['DE0000000001']['rating']['until']==='12:00','delayed venue at boundary');
        $db->exec("UPDATE m2_market_session_volumes SET observed_at='2026-12-11 11:15:00' WHERE session_date='2026-12-11'");
        // The new snapshot changed only the observation time of the Frankfurt profile.
        foreach ($assets as $idx=>$asset) {
            $file=profileFile($folder,(string)($idx+1),'XFRA','2026-12-11');
            $p=json_decode(file_get_contents($file),true);
            $p['version'][1]='2026-12-11 11:15:00';
            file_put_contents($file,json_encode($p));
        }
        [$next,$nextQueries,$nextMs]=measure(fn()=>$read($early['stamp']));
        ensure($next['status']==='ok' && $next['stamp']!==$early['stamp'],'late data in same quarter');
        ensure($nextQueries===2+(int)ceil($n/100) && !$next['errors'] && $next['items']['DE0000000001']['rating']['until']==='12:15' &&
            $next['items']['DE0000000001']['rating']['pressure']['count']===13,'quarter transition');
        $rows=$db->query("SELECT *,SUBSTRING(source_key,10) AS provider FROM m2_market_session_volumes JOIN m2_sources ON source_id=id WHERE session_date='2026-12-11'");
        $active=[];
        foreach ($rows as $r) $active[sprintf('DE%010d',$r['asset_id'])][$r['venue']]=$r;
        batchRatings($db,$folder,$now->setTimezone(new \DateTimeZone('Europe/Berlin')),$active,true);
        [$cached,$cachedQueries,$cachedMs]=measure($read);
        ensure($cachedQueries===1 && $cached==$next,'collector readback');
        ensure(registeredRatings($db,$folder,$now,$assets,'',true)===$cached,'prepared web read');
        $changed=$assets;
        $changed[0]['tracking']='watch';
        $groupChange=registeredRatings($db,$folder,$now,$changed,$cached['stamp']);
        ensure($groupChange['status']==='ok' && $groupChange['group']['total']===count($members)-1,'tracking invalidates group');
        $mixed=$next['items'];
        $mixed[$members[0]]=$cold['items'][$members[0]];
        $berlin=$now->setTimezone(new \DateTimeZone('Europe/Berlin'));
        $common=groupAtCutoffs($db,$folder,$berlin,$active,$mixed,$members);
        ensure($common['until']==='12:15' && $common['current']===$g['reported']
            && $common['mean']===1400.0*count($members),'use new profiles despite an older rating');
        if ($n===23) {
            $stale=$active;
            foreach ($members as $id) {
                $stale[$id]['XFRA']['observed_at']='2026-12-11 11:10:00';
                $mixed[$id]['rating']=null;
            }
            $fresh=groupAtCutoffs($db,$folder,$berlin,$stale,$mixed,$members);
            ensure($fresh['until']==='12:15' && $fresh['partial']===count($members)
                && $fresh['covered']===$g['reported']-100*count($members)
                && $fresh['mean']===1300.0*count($members),'exclude late venue on both sides');
            $late=$stale;
            $added=$mixed;
            foreach ([32701134,18749840] as $i=>$amount) {
                $id=$members[$i];
                $late[$id]['TEST']=['provider'=>'daily_feed','pieces'=>$amount,'venue'=>'TEST',
                    'observed_at'=>'2026-12-11 08:00:00']+$active[$id]['XFRA'];
                $added[$id]['pieces']+=$amount;
                $added[$id]['markets'][]='TEST';
                $check=groupAtCutoffs($db,$folder,$berlin,$late,$added,$members);
                ensure($check['dayOnly']===($i?51450974:32701134)
                    && $check['reported']===$fresh['reported']+$check['dayOnly']
                    && sufficientGroup($check,$check),'daily totals separate from coverage');
                foreach (['until','current','mean','covered','levels'] as $key)
                    ensure($check[$key]===$fresh[$key],'late daily feed must not shift '.$key);
            }
            echo "PASS two late daily feeds and delayed intraday venue\n";
            $old=groupAtCutoffs($db,$folder,$berlin->modify('+30 minutes'),$active,$next['items'],$members);
            ensure($old['until']==='12:15' && $old['delayed'] && !$old['expired'],'warn at 30 minutes');
            $expired=groupAtCutoffs($db,$folder,$berlin->modify('+60 minutes'),$active,$next['items'],$members);
            ensure($expired['until']==='12:15' && $expired['expired'],'expired at 60 minutes');
            $recent=$expired['recentCoverage'];
            ensure($recent['until']==='13:15' && $recent['covered']===0 && $recent['count']===0
                && array_sum($recent['excludedPieces'])===$expired['reported']
                && $recent['excludedPieces']['XFRA']===100*count($members),'explain expired group with excluded day totals');
            $base=['reported'=>1000,'total'=>14];
            ensure(sufficientGroup(['mean'=>10,'count'=>7,'covered'=>800],$base)
                && !sufficientGroup(['mean'=>10,'count'=>7,'covered'=>799],$base)
                && !sufficientGroup(['mean'=>10,'count'=>6,'covered'=>1000],$base),'coverage gates');
            echo "PASS group freshness, venue exclusion and age thresholds\n";
        }
        // A book-heavy session exceeds the original 512-file cap. Still rate the executions.
        $db->exec("UPDATE m2_market_session_volumes SET observed_at='2026-12-11 11:15:01' WHERE asset_id=1 AND session_date='2026-12-11' AND venue='XETR'");
        for ($j=0;$j<512;$j++) {
            $db->exec("INSERT INTO m2_provider_fetches VALUES(1,1,'mifir_DETR-pretrade-".$j."',200,'2026-12-11 11:12:00',1)");
        }
        $busy=$read();
        $busyRating=$busy['items']['DE0000000001']['rating'];
        ensure(!$busy['errors'] && $busyRating['pressure']===null && $busyRating['level']==='normal','limit preserves volume');
        $db->exec("UPDATE m2_market_session_volumes SET pieces=1 WHERE asset_id=1 AND session_date='2026-12-11' AND venue='XETR'");
        $bad=$read($busy['stamp']);
        ensure($bad['errors']===1 && $bad['status']==='partial' && !$bad['stamp'] && $bad['items']['DE0000000002']==$next['items']['DE0000000002'],'isolation');
        echo "PASS $n SQL/ms cold $queries/$ms warm $warmQueries/$warmMs switch $nextQueries/$nextMs prepared $cachedQueries/$cachedMs\n";
    } finally { clearFixture($folder); }
}

$prints=[];
foreach ([10,11,11,10,9,10,11] as $i=>$price) {
    $time=sprintf("2026-12-11T09:%02d:00",$i);
    $prints[]=['slot'=>40,'stamp'=>$time.'.000000000','price'=>$price,'pieces'=>20,'book_key'=>'EUR'.$time];
}
$bins=tradeFlow(array_reverse($prints),[]);
ensure($bins[40]===['buy'=>80,'sell'=>40,'count'=>6,'ticks'=>120],'ordered ticks and unchanged price');
$prints[]=['slot'=>41,'stamp'=>'2026-12-11T09:18:00.000000000','price'=>12,'pieces'=>40,'book_key'=>'EUR2026-12-11T09:18:00'];
ensure(tradeFlow($prints,[])===$bins,'long gap resets tick');
$prints[]=array_replace($prints[1],['price'=>12]);
ensure(tradeFlow($prints,[])[40]['count']===4,'ambiguous simultaneous trades');

$diag=[];
$flow=tradeFlow($prints,[],$diag);
$v=venueFlow(['slots'=>$flow,'audit'=>$diag],41,160,'executions');
ensure($v['trades']===8 && $v['count']===4 && $v['noTick']===80 && $v['reason']==='count','audit cutoff and ties');
$one=venueFlow(['slots'=>[40=>['buy'=>12000,'sell'=>5000,'count'=>7,'ticks'=>9000]]],41,19919,'executions');
$other=venueFlow(null,41,17573,'session_snapshot');
$p=pressureSummary(['XFRA'=>$other,'XGAT'=>$one],37492);
ensure($p['pressure']===null && $p['venuePressure']['mic']==='XGAT' && $one['unknown']===2919 &&
    $other['reason']==='snapshot' && $p['venuePressure']['covered']==85.3,'independent venue denominator');
$p=pressureSummary(['XGAT'=>$one,'XFRA'=>venueFlow(null,41,14081,'session_snapshot')],34000);
ensure($p['pressure']['limited'] && $p['venuePressure']===null,'overall threshold inclusive');
ensure(pressureSummary(['XGAT'=>$v],160)['venuePressure']===null,'never lower trade threshold');

$venues=$lag['2026-12-11'];
$venues['AAA']['observed_at']='2026-12-11 11:15:00';
$readFlow=static function($r,&$flow){
    $flow=['slots'=>[46=>['buy'=>10,'sell'=>10,'count'=>2,'ticks'=>20],
        48=>['buy'=>70,'sell'=>10,'count'=>4,'ticks'=>80],
        49=>['buy'=>0,'sell'=>500,'count'=>12,'ticks'=>500]]];
    return [46=>100,48=>100,49=>500];
};
$test=['rating'=>$main['rating'],'delayed'=>true];
latestPressure($test,$clock,$venues,$readFlow);
ensure($test['rating']===$main['rating'] && $test['delayed'] && !$test['pressureView']['delayed'] &&
    $test['pressureView']['until']==='12:15' && $test['pressureView']['venuePressure']['buy']===80 &&
    $test['recentFlows']['AAA']['total']===200,'independent pressure clock excludes open quarter');
$test=['rating'=>null];
latestPressure($test,$clock,$venues,$readFlow);
ensure($test['pressureView']['venuePressure']['count']===6,'pressure without history');
$test=['rating'=>['until'=>'12:00','pressure'=>null]];
latestPressure($test,$clock,$venues,$readFlow);
ensure($test['pressureView']['until']==='12:15','one quarter ahead is enough');
$test=['rating'=>['until'=>'12:00','pressure'=>['count'=>8]]];
latestPressure($test,$clock,$venues,static function($r,&$flow){
    $flow=['slots'=>[48=>['buy'=>10,'sell'=>20,'count'=>6,'ticks'=>30]]];
    return [48=>100];
});
ensure(!isset($test['pressureView']) && $test['recentFlows']['AAA']['reason']==='coverage','retain qualified base on weak newer volume');

// Post-trade archive checkpoints are private to one asset and Berlin session.
$folder=sys_get_temp_dir().'/m2-ledger-'.bin2hex(random_bytes(10));
mkdir($folder,0700);
try {
    $db=fixtureDb(':memory:');
    fixtures($db,$folder,1,true);
    $isin='DE0000000001';
    $date='2026-12-11';
    $filesFor=static fn()=> $db->query("SELECT 'DE0000000001' AS isin,'deutsche_boerse_delayed' AS provider,
        f.parser_key,f.observed_at,d.storage_key,LOWER(HEX(d.sha256)) AS sha FROM m2_provider_fetches f
        JOIN m2_files d ON d.id=f.file_id WHERE f.parser_key LIKE 'mifir_%posttrade%' AND f.observed_at>='2026-12-11'
        ORDER BY f.observed_at,f.rowid")->fetchAll(PDO::FETCH_ASSOC);
    $files=$filesFor();
    $reads=0;
    $cold=executionLedger($folder,'1',$date,$files,true,$reads);
    ensure($reads===1 && array_sum($cold[$isin]['XETR']['bins'])===1300,'initial ledger');
    ensure(executionLedger($folder,'1',$date,$files,true,$reads)===$cold && !$reads,'warm ledger');
    $base=['instrumentIdentificationCode'=>$isin,'venueOfExecution'=>'XETR','transactionIdentificationCode'=>'T13',
        'quantity'=>25,'tradingDateAndTime'=>'2026-12-11T11:16:00Z','flags'=>'ALGO'];
    archive($db,$folder,1,1,'mifir_DETR-posttrade-new','2026-12-11 11:17:00',[$base,$base]);
    archive($db,$folder,1,1,'mifir_DGAT-posttrade-new','2026-12-11 11:17:00',[['venueOfExecution'=>'XGAT']+$base]);
    $next=executionLedger($folder,'1',$date,$filesFor(),true,$reads);
    ensure($reads===2 && $next[$isin]['XETR']['bins'][49]===25 && $next[$isin]['XGAT']['bins']===[49=>25],'new files only and separate venues');
    archive($db,$folder,1,1,'mifir_DETR-posttrade-cancel','2026-12-11 11:18:00',[['flags'=>'CANC']+$base,$base]);
    $cancelled=executionLedger($folder,'1',$date,$filesFor(),true,$reads);
    ensure($reads===1 && $cancelled[$isin]['XETR']['bins']===$cold[$isin]['XETR']['bins'],'cancel once');
    $files=$filesFor();
    array_splice($files,1,0,[$files[0]]);
    $replayed=executionLedger($folder,'1',$date,$files,true,$reads);
    ensure($reads===5 && $replayed===$cancelled,'changed archive prefix');
    $row=$db->query("SELECT *, 'deutsche_boerse_delayed' AS provider FROM m2_market_session_volumes
        WHERE venue='XETR' AND session_date='2026-12-11'")->fetch();
    $bins=$cold[$isin]['XETR']['bins'];
    publishVolume(profileFile($folder,'1','XETR',$date),['version'=>profileVersion($row),'bins'=>$bins]);
    $insert=$db->prepare("INSERT INTO m2_provider_fetches VALUES(1,1,?,200,'2026-12-11 11:13:00',?)");
    foreach (EXECUTION_FORMATS as $source=>$format) {
        foreach ($format['venues'] as $feed=>$aliases) foreach ($aliases as $mic) {
            $pattern=venueArchivePattern($source,$mic,true);
            foreach ($format['venues'] as $other=>$_) {
                $parser='mifir_'.$other.($source==='euronext_delayed'?'-EQUITIES-':'-pretrade-').'test';
                ensure((bool)preg_match('/'.$pattern.'/D',$parser)===($feed===$other),'venue alias routing');
            }
        }
    }
    $request=[[$isin,$row,'2026-12-11T11:00:00']];
    for ($i=0;$i<520;$i++) $insert->execute(['mifir_DGAT-posttrade-'.$i,2]);
    ensure(count(archiveBatch($db,$request,true)[0])===2,'Tradegate excluded before Xetra ranking');
    ensure(array_sum(intervals($db,$folder,'1',$isin,$row,true))===1300,'cross-venue traffic does not exhaust web limit');
    for ($i=0;$i<511;$i++) $insert->execute(['mifir_DETR-posttrade-'.$i,2]);
    ensure(array_sum(intervals($db,$folder,'1',$isin,$row,true))===1300,'web accepts exactly 512 files');
    for ($i=511;$i<2046;$i++) $insert->execute(['mifir_DETR-posttrade-'.$i,2]);
    ensure(intervals($db,$folder,'1',$isin,$row,true)===null,'direct request stays bounded');
    ensure(count(archiveBatch($db,$request)[0])===513,'web sentinel');
    ensure(count(archiveBatch($db,$request,true)[0])===2048,'collector accepts 2048 including book');
    $out=rebuildProfiles($db,$folder,$request,[],true);
    ensure($out[$isin][$date]['XETR'][1]['slots'][44]['count']>0,'book-based pressure at limit');
    $insert->execute(['mifir_DETR-posttrade-2046',2]);
    ensure(count(archiveBatch($db,$request,true)[0])===2049,'collector sentinel');
    $out=rebuildProfiles($db,$folder,$request,[],true);
    ensure(isset($out[$isin][$date]['XETR'][1]['audit']) && array_sum($out[$isin][$date]['XETR'][0])===1300,'execution-only retry');
    $insert->execute(['mifir_DETR-posttrade-2047',2]);
    $out=rebuildProfiles($db,$folder,$request,[],true);
    ensure($out[$isin][$date]['XETR']===[$bins,null] && preparedBins($folder,$row)===$bins,'busy venue retains exact volume without pressure');
    echo "PASS venue routing and 512/2048 archive boundaries with both fallbacks\n";
    $row['pieces']++;
    ensure(preparedBins($folder,$row)===null,'stale profile');
    echo "PASS incremental execution profiles, replay, busy venues and cancellations\n";
} finally { clearFixture($folder); }

// Exercise the whole registered reader, including revision reuse and the
// collector's real gap handling. Do not write to a live journal.
require_once __DIR__.'/../scripts/market_collector/session_close.php';
$folder=sys_get_temp_dir().'/m2-quiet-'.bin2hex(random_bytes(10));
mkdir($folder,0700);
try {
    $db=fixtureDb(':memory:');
    $assets=fixtures($db,$folder,1)['registered'];
    $id=$assets[0]['isin'];
    $now=new DateTimeImmutable('2026-12-11T11:46:00Z');
    $db->exec("INSERT INTO m2_sources VALUES(3,'provider:daily_only');
        INSERT INTO m2_market_session_volumes VALUES(1,'DAY','2026-12-11',3,30000000,'2026-12-11 08:00:00','session_snapshot','complete');
        UPDATE m2_provider_fetches SET parser_key='mifir_DETR-posttrade-2026-12-11T11_10',
        observed_at='2026-12-11 11:14:00' WHERE parser_key LIKE '%-posttrade-%'");
    $read=function($seen='')use($db,$folder,$now,&$assets){return registeredRatings($db,$folder,$now,$assets,$seen);};
    $cold=$read();
    $entry=$cold['items'][$id];
    $legacy=$entry['rating'];
    unset($legacy['historyTotal'],$legacy['exactPercent']);
    $current=[];
    foreach ($db->query("SELECT *,SUBSTRING(source_key,10) AS provider FROM m2_market_session_volumes JOIN m2_sources ON source_id=id WHERE session_date='2026-12-11' AND venue!='DAY'") as $r) $current[$r['venue']]=$r;
    $version=ratingRevision($now,$id,$current);
    publishVolume($folder.'/volume-profiles/rating-'.hash('sha256',$id).'.json',['revision'=>$version,'rating'=>$legacy]);
    $web=registeredRatings($db,$folder,$now,$assets,'',true);
    ensure($web['items'][$id]['rating']['historyTotal']===13000 && $web['items'][$id]['rating']['exactPercent']==100,'old rounded cache refreshed using prepared bins');
    ensure(volumeRating(796,[1000,1000,1000])['exactPercent']===79.6,'precision before display rounding');
    ensure($entry['intradayPieces']===1400 && $entry['dayOnly']===30000000 && $entry['pieces']===30001400
        && $entry['delayed'] && $entry['rating']['until']==='12:00','separate daily-only; no journal, no advance');
    $feed='DETR-posttrade';
    $path=\Mosa2\SessionClose\path($folder,$feed);
    $log=[];
    $add=static fn($prior,$i)=>\Mosa2\SessionClose\advance($prior,$feed,[
        'name'=>sprintf('%s-2026-12-11T11_%02d.json.gz',$feed,$i),'sha'=>hash('sha256',(string)$i)],[$id=>['id'=>1]]);
    for($i=10;$i<=30;$i++) $log=$add($log,$i);
    publishVolume($path,$log);
    $fresh=$read($cold['stamp']);
    Meter::$queries=0;
    $shared=registeredRatings($db,$folder,$now,$assets,'',true);
    ensure(Meter::$queries===3 && $shared['group']===$fresh['group']
        && $shared['items'][$id]['rating']===$fresh['items'][$id]['rating'],
        'one history query shared by group and individual comparisons, plus current and proof');
    $e=$fresh['items'][$id];
    ensure($e['quietMarkets']===['XETR'] && $e['rating']['until']==='12:30' && !$e['delayed']
        && $e['rating']['days']===10 && $e['rating']['current']===1300 && $e['rating']['mean']==1300
        && $e['rating']['percent']===100 && $e['coveredPieces']===1300 && $e['rating']['pressure']===null,
        'verified quiet period uses new historic cutoff; no fabricated pressure');
    ensure($read($fresh['stamp'])['status']==='unchanged','same proof can be reused');
    ensure($db->query("SELECT observed_at FROM m2_market_session_volumes WHERE venue='XETR' AND session_date='2026-12-11'")->fetchColumn()==='2026-12-11 11:14:00','observation time preserved');
    foreach ([$add($log,32),array_replace($log,['day'=>'2026-12-10']),array_replace($log,['since'=>[]]),
        array_replace($log,['last'=>$now->getTimestamp()+60])] as $bad) {
        publishVolume($path,$bad);
        ensure($read($fresh['stamp'])['items'][$id]['delayed'],'missing minute, wrong day, missing instrument or future');
    }
    publishVolume($path,$log);
    $db->exec("INSERT INTO m2_provider_fetches VALUES(1,1,'mifir_DETR-posttrade-2026-12-11T11_29',200,'2026-12-11 11:45:00',999)");
    ensure($read($fresh['stamp'])['items'][$id]['delayed'],'new pending execution prevents a false quiet period');
    $db->exec("UPDATE m2_market_session_volumes SET coverage='complete' WHERE session_date='2026-12-11' AND venue!='DAY'");
    $closed=$read($fresh['stamp'])['items'][$id];
    ensure(!$closed['rating'] && !$closed['intradayPieces'] && count($closed['closedMarkets'])===2
        && $closed['pieces']===30001400,'confirmed closures retain volume without a live signal');
    // Exercise the real composite index shape, overflow across two chunk
    // boundaries and isolation from other feeds and earlier reports.
    $db->exec('DROP INDEX ix_fetch; CREATE INDEX ix_fetch_asset_time ON m2_provider_fetches(asset_id,observed_at)');
    $insert=$db->prepare('INSERT INTO m2_provider_fetches VALUES(?,1,?,200,?,1)');
    $active=[];
    for ($i=2;$i<=202;$i++) {
        $key=sprintf('DE%010d',$i);
        $log['since'][$key.'-'.$i]=$log['since'][$id.'-1'];
        $active[$key]['XETR']=array_replace($current['XETR'],['asset_id'=>$i]);
        $insert->execute([$i,'mifir_DETR-posttrade-2026-12-11T11_09','2026-12-11 11:13:59']);
        $insert->execute([$i,'mifir_DGAT-posttrade-2026-12-11T11_12','2026-12-11 11:19:00']);
        $insert->execute([$i,'mifir_DETR-posttrade-2026-12-11T11_10','2026-12-11 11:14:00']);
        if ($i===101 || $i===102) $insert->execute([$i,'mifir_DETR-posttrade-2026-12-11T11_10','2026-12-11 11:14:00']);
    }
    publishVolume($path,$log);
    Meter::$queries=0;
    $verified=quietCutoffs($db,$folder,$now->setTimezone(new \DateTimeZone('Europe/Berlin')),$active);
    ensure(Meter::$queries===3 && count($verified)===199 && isset($verified['DE0000000202']['XETR'])
        && !isset($verified['DE0000000101']) && !isset($verified['DE0000000102']),'bounded proof batches, duplicates isolated');
    echo "PASS daily scope, quiet proof, gaps, cache, pending trades, pressure isolation and close\n";
} finally { clearFixture($folder); }
