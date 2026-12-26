<?php
declare(strict_types=1);
namespace Mosa2\ObservationRead;
use PDO;
use RuntimeException;
use function Mosa2\MarketRead\{present,timestamp};
use function Mosa2\MarketClock\{germanSession,openingTimes};
require_once __DIR__.'/read_model.php';
require_once __DIR__.'/market_clock.php';

require_once __DIR__.'/qualified_scope.php';
require_once __DIR__.'/market_focus_facts.php';
/** Bounded candidate set. The 101st row is a completeness sentinel, not displayed. */
function latest(array $rows,array $route,string $isin,string $now,int $stale,bool $withHistory=false): array {
    checked(count($rows)<=101);
    $base=['name'=>$route['display_name'],'isin'=>$isin,'source'=>$route['source_name'],]+sourceDetails($route['source_key']);
    $facts=[];
    foreach(array_slice($rows,0,100) as $raw){
        $r=strings($raw);
        if($r['observation_format_version']===null)continue;
        $r['dedupe_key']=$r['dedupe_hex'];$facts[]=$r;
    }
    $selection=\Mosa2\QuoteSelection\select($facts,$route+['id'=>$route['route_id']],$now,null,unitCatalog());
    $r=$selection['fact'];
    if(count($rows)===101){
        // The sentinel must be strictly older; never hide an unexamined tie.
        checked($r!==null&&$rows[100]['market_at']<$r['market_at']);
    }
    if($r===null)return $base+['status'=>'missing'];
    $item=present($r+['display_name'=>$base['name'],'source_name'=>$route['source_name'],'venue'=>$base['venue'],'valid_binding'=>'1'],$now,$stale);
    if($withHistory && $r['price']!==null){
        // Reuse the bounded facts already validated by select(), on the winning route.
        $berlin=new \DateTimeZone('Europe/Berlin');
        $start=timestamp($r['market_at'])->setTimezone($berlin)->setTime(0,0)
            ->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');
        $byTime=[];
        foreach($facts as $fact){
            $time=$fact['market_at'];
            if($time<$start || (isset($byTime[$time]) && $byTime[$time]['observed_at']>=$fact['observed_at']))continue;
            $byTime[$time]=$fact;
        }
        ksort($byTime,SORT_STRING);
        $item['history']=[];
        foreach($byTime as $time=>$fact){
            if($fact['price']!==null)$item['history'][]=[timestamp($time)->getTimestamp(),$fact['price']];
        }
    }
    return $base+$item+['observation_id'=>$r['id'],'age_seconds'=>\Mosa2\QuoteSelection\age($r,$now)];
}

function registeredAssets(PDO $p): array {
    return $p->query("SELECT /*+ MAX_EXECUTION_TIME(1500) */ i.normalized_value AS isin, a.display_name AS name, a.asset_class,"
        .TRACKING_SQL." AS tracking
        FROM m2_asset_identifiers i
        JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
        JOIN m2_entities e ON e.id=a.entity_id AND e.entity_type='asset' AND e.status='active'
        WHERE i.identifier_type='isin' AND i.scope_key='' AND i.is_primary=1
          AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6)) AND i.valid_to IS NULL
        ORDER BY a.display_name,i.normalized_value")->fetchAll(PDO::FETCH_ASSOC);
}

/** Sample each holding at the latest quote at or before each five-minute boundary. */
function portfolioPoints(array $holdings,float $base,int $last): array {
    $values=[];$samples=[];
    foreach($holdings as $index=>$holding){
        foreach($holding['rows'] as $row){
            $time=timestamp($row['market_at'])->getTimestamp();
            $tick=min($last,(int)(ceil($time/300)*300));
            $samples[$tick][$index]=$holding['quantity']*(float)$row['price'];
        }
    }
    ksort($samples,SORT_NUMERIC);
    $points=[];
    if(!$samples)return $points;
    for($tick=(int)array_key_first($samples);;$tick=min($last,$tick+300)){
        foreach($samples[$tick]??[] as $index=>$value)$values[$index]=$value;
        if(count($values)===count($holdings))$points[]=[$tick,(array_sum($values)/$base-1)*100];
        if($tick===$last)break;
    }
    return $points;
}

/** Combine each position's pair of consecutive saved closes at its current quantity. */
function portfolioDailyReturns(array $positions,int $total,array &$coverage=[]): array {
    $dates=[];
    foreach($positions as $position){
        $previous=null;
        foreach($position['closes'] as $date=>$close){
            $value=$position['quantity']*$close;
            if($previous!==null && (int)(new \DateTimeImmutable($date))->format('N')<=5){
                $dates[$date]??=['base'=>0.0,'value'=>0.0,'covered'=>0];
                $dates[$date]['base']+=$previous;
                $dates[$date]['value']+=$value;
                $dates[$date]['covered']++;
            }
            $previous=$value;
        }
    }
    ksort($dates,SORT_STRING);
    $returns=[];
    foreach($dates as $date=>$day){
        $coverage[$date]=$day['covered'];
        if($day['covered']===$total && $day['base']>0)$returns[$date]=$day['value']/$day['base']-1;
    }
    return $returns;
}

/** Shared EUR close. The weekly reader correlates the indexed lookup with each asset. */
function priorEuroSql(bool $batch=false,bool $sameRoute=false):string {
    $columns=$batch?'o.price':'o.price,o.market_at';
    $asset=$batch?'i.asset_id':'?';
    $route=$sameRoute?' AND o.source_id=c.source_id AND o.route_id=c.route_id':'';
    // An inactive historical route still identifies its own immutable EUR observations.
    // A standalone lookup can seek to the prior day on the existing asset/time index.
    // Keep the correlated weekly lookup free to choose its own join order.
    $seek=$batch?'':' JOIN_PREFIX(o) INDEX(o ix_market_observations_asset_time)';
    return "SELECT /*+ MAX_EXECUTION_TIME(1000){$seek} */ {$columns}
        FROM m2_market_observations o
        JOIN m2_asset_source_routes r ON r.id=o.route_id AND r.asset_id=o.asset_id AND r.source_id=o.source_id
            AND r.route_type='quote' AND r.quote_unit_key=o.quote_unit_key AND r.quote_unit_version=o.quote_unit_version
        JOIN m2_sources s ON s.id=r.source_id AND s.enabled=1 AND s.source_type='market_data'
        WHERE o.asset_id={$asset} AND o.market_at<? AND o.observed_at<=? AND o.market_at<=o.observed_at
          AND o.observation_format_version=2 AND o.quote_unit_key='EUR' AND o.quote_unit_version=1
          AND o.currency='EUR' AND o.price>0{$route}
        ORDER BY o.market_at DESC,o.id DESC LIMIT 1";
}

/** Price return of today's holdings, valued in EUR at the prior and latest quotes. */
function portfolioDay(PDO $db,array $registered,array $published,array $items,string $now,bool $withChart=false,bool $withDays=false): array {
    $berlin=new \DateTimeZone('Europe/Berlin');
    $utc=new \DateTimeZone('UTC');
    $today=timestamp($now)->setTimezone($berlin)->setTime(0,0);
    $cutoff=$today->setTimezone($utc)->format('Y-m-d H:i:s.u');
    $depotPrior=$db->prepare(priorEuroSql());
    // Watchlist performance requires an EUR quote on the same route and in the same unit.
    $prior=$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(1000) */ price,market_at FROM m2_market_observations
        WHERE asset_id=? AND source_id=? AND route_id=? AND market_at<?
          AND observation_format_version=2 AND quote_unit_key=? AND quote_unit_version=?
          AND currency=? AND price>0
        ORDER BY market_at DESC,id DESC LIMIT 1");
    $intraday=$withChart?$db->prepare("SELECT /*+ MAX_EXECUTION_TIME(1000) */ market_at,price
        FROM m2_market_observations WHERE asset_id=? AND source_id=? AND route_id=?
        AND market_at>=? AND market_at<=? AND observation_format_version=2
        AND quote_unit_key=? AND quote_unit_version=? AND currency='EUR' AND price>0
        ORDER BY market_at,observed_at,id"):null;
    $holdings=[];$history=[];$composition=[];$changes=[];$last=0;
    $routes=array_column(array_column($published,'route'),null,'isin');
    $quotes=array_column($items,null,'isin');
    $invested=array_filter($registered,static fn($asset)=>$asset['tracking']!=='watch');
    $investedRoutes=array_intersect_key($routes,array_flip(array_column($invested,'isin')));
    $positions=\Mosa2\MarketFocus\positionSnapshots($db,array_column($investedRoutes,'asset_id'),$now);
    $showEuro=\Mosa2\MarketFocus\canShowHoldings();
    $total=0;$covered=0;$base=0.0;$gain=0.0;
    $marketValues=[];
    foreach($invested as $asset){
        $total++;
        $isin=$asset['isin'];
        $changes[$isin]=['daily_return'=>null,'contribution'=>null,'weight'=>null];
        $route=$routes[$isin]??null;
        $q=$quotes[$isin]??null;
        if(!$route)continue;
        $quantity=\Mosa2\MarketFocus\heldUnits($positions[$route['asset_id']]??[]);
        if($quantity===null)continue;
        $binding=[$route['asset_id'],$route['source_id'],$route['route_id']];
        $composition[$isin]=[$route['asset_id'],$quantity];
        $live=($q['unit']??null)==='EUR' && ($q['currency']??null)==='EUR'
            && (string)($q['unit_version']??'')==='1' && ($q['price']??0)>0 && isset($q['market_at']);
        // Value all holdings at their latest EUR quote, even before today's first trade.
        // Never substitute estimated quantities or today's contribution weights.
        if($showEuro && $live && isset($positions[$route['asset_id']]['position_quantity'])){
            $value=$quantity*(float)$q['price'];
            if(is_finite($value) && $value>0)$marketValues[$isin]=$value;
        }
        $marketAt=$live?substr($q['market_at'],0,-1):'';
        if(!$withDays && $marketAt<$cutoff)continue;
        $before=$cutoff;
        $closes=[];
        $close=null;
        do{
            $depotPrior->execute([$route['asset_id'],$before,$now]);
            $row=$depotPrior->fetch(PDO::FETCH_ASSOC);
            if(!$row)break;
            $close??=(float)$row['price'];
            if(!$withDays)break;
            // Seek directly to each preceding Berlin day on the asset's market_at index.
            $midnight=timestamp($row['market_at'])->setTimezone($berlin)->setTime(0,0);
            $closes[$midnight->format('Y-m-d')]=(float)$row['price'];
            $before=$midnight->setTimezone($utc)->format('Y-m-d H:i:s.u');
        }while(true);
        if($withDays)$history[]=['quantity'=>$quantity,'closes'=>array_reverse($closes,true)];
        if($close===null || $marketAt<$cutoff)continue;
        $positionBase=$quantity*$close;
        $base+=$positionBase;
        $priceChange=(float)$q['price']-$close;
        $positionGain=$quantity*$priceChange;
        $gain+=$positionGain;
        $changes[$isin]=['daily_return'=>$priceChange/$close,'contribution'=>$positionGain,'weight'=>$positionBase];
        if($showEuro){
            // Restore the DECIMAL(28,10) quote precision after subtraction, then round the whole holding once.
            $changes[$isin]['daily_eur']=round($quantity*round($priceChange,10),2,PHP_ROUND_HALF_UP);
            $changes[$isin]['estimated']=!isset($positions[$route['asset_id']]['position_quantity']);
        }
        $covered++;
        if($intraday){
            $intraday->execute([$route['asset_id'],$route['source_id'],$route['route_id'],$cutoff,$marketAt,$q['unit'],$q['unit_version']]);
            $holdings[]=['quantity'=>$quantity,'rows'=>$intraday->fetchAll(PDO::FETCH_ASSOC)];
            $last=max($last,timestamp($marketAt)->getTimestamp());
        }
    }
    $result=['total'=>$total,'covered'=>$covered,'euro_available'=>$showEuro,'date'=>$today->format('Y-m-d'),
        'history_key'=>hash('sha256',json_encode([$today->format('Y-m-d'),$total,$composition],JSON_THROW_ON_ERROR)),
        'return'=>$covered===$total && $base>0?$gain/$base:null];
    // Contributions share the covered EUR base. Only the portfolio return needs full coverage.
    foreach($changes as $isin=>$position){
        if($position['weight']===null)continue;
        $changes[$isin]['weight']=$base>0?$position['weight']/$base:null;
        $changes[$isin]['contribution']=$base>0?$position['contribution']/$base:null;
    }
    if($showEuro){
        $result['market_covered']=count($marketValues);
        $sum=array_sum($marketValues);
        if(count($marketValues)===$total && $sum>0 && is_finite($sum)){
            foreach($marketValues as $isin=>$marketValue)$changes[$isin]['market_weight']=$marketValue/$sum;
        }
    }
    $result['positions']=(object)$changes;
    $watchReturns=[];
    foreach($registered as $asset){
        if($asset['tracking']!=='watch')continue;
        $isin=$asset['isin'];
        $watchReturns[$isin]=null;
        $route=$routes[$isin]??null;
        $q=$quotes[$isin]??null;
        if(!$route || !isset($q['unit'],$q['unit_version'],$q['currency'],$q['market_at'])
            || $q['unit']!=='EUR' || $q['currency']!=='EUR'
            || ($q['price']??0)<=0 || substr($q['market_at'],0,-1)<$cutoff)continue;
        $prior->execute([$route['asset_id'],$route['source_id'],$route['route_id'],$cutoff,
            $q['unit'],$q['unit_version'],$q['currency']]);
        $row=$prior->fetch(PDO::FETCH_ASSOC);
        if($row)$watchReturns[$isin]=((float)$q['price']-(float)$row['price'])/(float)$row['price'];
    }
    $result['watch_returns']=(object)$watchReturns;
    if($withDays){
        $coverage=[];
        $result['days']=(object)portfolioDailyReturns($history,$total,$coverage);
        $result['day_coverage']=(object)$coverage;
    }
    if($withChart){
        $nyOpen=timestamp($now)->setTimezone(new \DateTimeZone('America/New_York'))->setTime(9,30);
        $result['ny_reference']=$nyOpen->format('N')<=5?$nyOpen->getTimestamp():null;
        $result['points']=$result['return']!==null?portfolioPoints($holdings,$base,$last):[];
    }
    return $result;
}

function read(PDO $p,array $config,string $now,bool $preferCurrent=false,bool $includeRegistry=false,bool $withChart=false,bool $withDays=false): array {
    $stale=$config['stale_seconds']??null;checked(is_int($stale)&&$stale>=60&&$stale<=86400);timestamp($now);
    require_once __DIR__.'/current_read.php';
    $result=readTransaction($p,static function()use($p,$now,$stale,$preferCurrent,$includeRegistry,$withChart,$withDays){
        $published=\Mosa2\CurrentRead\published($p,$now,$stale);
        $facts=$p->prepare('SELECT /*+ MAX_EXECUTION_TIME(1500) */ id,'.implode(',',FIELDS).',observation_format_version,HEX(dedupe_key) AS dedupe_hex
            FROM m2_market_observations WHERE asset_id=? AND source_id=? AND route_id=? ORDER BY market_at DESC,id DESC LIMIT 101');
        $items=[];
        $newer=[];
        foreach($published as $entry){
            $r=$entry['route'];$facts->execute([$r['asset_id'],$r['source_id'],$r['route_id']]);
            $observation=latest($facts->fetchAll(PDO::FETCH_ASSOC),$r,$r['isin'],$now,$stale);
            if(!$preferCurrent){$items[]=$observation;continue;}
            $current=$entry['item']+['isin'=>$r['isin']]+sourceDetails($r['source_key']);
            // Current can trail a validated observation for one collector cycle.
            // Admit only that specific winner beyond the usual history boundary.
            if (isset($observation['observation_id'],$current['market_at'])
                && $observation['market_at']>$current['market_at'])
                $newer[]=$observation['observation_id'];
            $items[]=($observation['market_at']??'')>=($current['market_at']??'')?$observation:$current;
        }
        $result=['items'=>$items];
        if($includeRegistry){
            $assets=array_column(array_column($published,'route'),'asset_id','isin');
            dailyCourses($p,$items,$now,$newer,$assets);
            $result['items']=$items;
            $result['registered']=registeredAssets($p);
            $result['portfolio_day']=portfolioDay($p,$result['registered'],$published,$items,$now,$withChart,$withDays);
        }
        return $result;
    });
    return ['status'=>'ok','as_of'=>$now.'Z','stale_seconds'=>$stale]+$result;
}


/** Reduce the drawing to pixel-scale extrema, preserving endpoints and their order. */
function chartSeries(array $points,array $keep=[]): array {
    $count=count($points);
    if($count<=800)return ['points'=>$points,'count'=>$count];
    $sample=[0=>$points[0],$count-1=>$points[$count-1]];
    foreach($keep as $index)$sample[$index]=$points[$index];
    $width=(int)ceil($count/($keep?max(1,intdiv(800-count($sample),2)):400));
    for($start=0;$start<$count;$start+=$width){
        $low=$high=$start;
        for($i=$start+1;$i<min($count,$start+$width);$i++){
            if($points[$i][1]<$points[$low][1])$low=$i;
            if($points[$i][1]>$points[$high][1])$high=$i;
        }
        $sample[$low]=$points[$low];
        $sample[$high]=$points[$high];
    }
    ksort($sample,SORT_NUMERIC);
    return ['points'=>array_values($sample),'count'=>$count];
}

/** Reuse the collector's stored selections. Never mix trades, quotes, currencies or denominations. */
function courseRows(PDO $db,array $isins,string $now,?string $from=null,array $newer=[],array $assetIds=[]): \Generator {
    if (!$isins) return;
    $params=array_values($isins);
    $marks=implode(',',array_fill(0,count($params),'?'));
    $params[]=$now;
    $ceiling='o.market_at<=c.market_at';
    if ($from!==null && $newer) {
        $ceiling='('.$ceiling.' OR o.id IN ('.implode(',',array_fill(0,count($newer),'?')).'))';
        array_push($params,...$newer);
    }
    $lower='';
    if ($from!==null) {
        $lower=' AND o.market_at>=?';
        $params[]=$from;
    }
    // The registered reader has already resolved these bindings in the same transaction.
    // Supplying the asset IDs as constants lets MySQL seek to today's rows per instrument.
    $seek='';
    if($from!==null && count($assetIds)===count($isins)){
        $lower.=" AND o.asset_id IN ($marks)";
        array_push($params,...array_values($assetIds));
        $seek=' JOIN_PREFIX(o) INDEX(o ix_market_observations_asset_time)';
    }
    $sql="SELECT /*+ MAX_EXECUTION_TIME(1500){$seek} */ i.normalized_value isin,o.market_at,o.price,
            s.source_key origin,cs.source_key selected
        FROM m2_asset_identifiers i
        JOIN m2_market_current c ON c.asset_id=i.asset_id
        JOIN m2_sources cs ON cs.id=c.source_id
        JOIN m2_market_observations o ON o.asset_id=c.asset_id
            AND o.quote_unit_key=c.quote_unit_key AND o.quote_unit_version=c.quote_unit_version
            AND o.currency=c.currency AND o.unit_contract_version=c.unit_contract_version
            AND o.quantity_basis_unit_key<=>c.quantity_basis_unit_key
            AND o.quantity_basis_unit_version<=>c.quantity_basis_unit_version
            AND o.quantity_basis_amount<=>c.quantity_basis_amount
        JOIN m2_asset_source_routes r ON r.id=o.route_id AND r.asset_id=o.asset_id AND r.source_id=o.source_id
        JOIN m2_sources s ON s.id=o.source_id AND s.source_type='market_data'
        WHERE i.identifier_type='isin' AND i.normalized_value IN ($marks) AND i.scope_key=''
            AND i.is_primary=1 AND i.valid_to IS NULL AND o.observation_format_version=2
            AND c.currency='EUR' AND c.quote_unit_key='EUR'
            AND o.price>0 AND o.market_at<=? AND $ceiling $lower
        ORDER BY i.normalized_value,o.market_at,(o.id=c.observation_id) DESC,
            r.priority ASC,o.observed_at DESC,o.id DESC";
    $q=$db->prepare($sql);
    $q->execute($params);
    $types=[];
    $previous=[];
    while ($row=$q->fetch(PDO::FETCH_ASSOC)) {
        $isin=$row['isin'];
        $origin=$row['origin'];
        $selected=$row['selected'];
        if ($origin!==$selected) {
            $type=$types[$origin]??=sourceDetails($origin)['quote_type'];
            $current=$types[$selected]??=sourceDetails($selected)['quote_type'];
            if ($type==='Gespeicherter Kurs'||$type!==$current) continue;
        }
        if (($previous[$isin]??null)===$row['market_at']) continue;
        $previous[$isin]=$row['market_at'];
        yield $row;
    }
}

/** One bounded read for all visible instruments, including the last trading day after midnight. */
function dailyCourses(PDO $db,array &$items,string $now,array $newer=[],array $assets=[]): void {
    $berlin=new \DateTimeZone('Europe/Berlin');
    $utc=new \DateTimeZone('UTC');
    $starts=[];
    foreach ($items as $item) {
        if (empty($item['market_at'])) continue;
        $starts[$item['isin']]=timestamp(rtrim($item['market_at'],'Z'))->setTimezone($berlin)
            ->setTime(0,0)->setTimezone($utc)->format('Y-m-d H:i:s.u');
    }
    if (!$starts) return;
    $series=[];
    $ids=array_intersect_key($assets,$starts);
    foreach (courseRows($db,array_keys($starts),$now,min($starts),$newer,$ids) as $row) {
        $key=$row['isin'];
        if ($row['market_at']>=$starts[$key])
            $series[$key][]=[timestamp($row['market_at'])->getTimestamp(),(float)$row['price']];
    }
    foreach ($items as &$item) {
        $key=$item['isin'];
        if (!isset($starts[$key]))continue;
        $item['history']=chartSeries($series[$key]??[])['points'];
        if($item['history'])$item['chart_open']=chartOpen($item['history'][0][0]);
    }
}

function chartOpen(int $stamp):array {
    $day=(new \DateTimeImmutable('@'.$stamp))->setTimezone(new \DateTimeZone('Europe/Berlin'))->format('Y-m-d');
    [$de,$us]=openingTimes($day);
    return ['date'=>$day,'de'=>germanSession($day)?$de->getTimestamp():null,'us'=>$us->getTimestamp()];
}

/** Find the fifth most recent regular date with prices. Retain every intervening quote. */
function chartRanges(array $days):array {
    $regular=[];
    foreach(array_reverse(array_keys($days)) as $key){
        if(germanSession($key)!==false)$regular[]=$key;
        if(count($regular)===5)break;
    }
    $five=count($regular)<5?$days:array_slice($days,array_search($regular[4],array_keys($days),true));
    $week=[];
    if($days){
        $last=new \DateTimeImmutable(array_key_last($days),new \DateTimeZone('Europe/Berlin'));
        $monday=$last->modify('monday this week');
        $friday=$monday->modify('+4 days')->format('Y-m-d');
        $week=array_filter($days,static fn($day)=>$day>=$monday->format('Y-m-d')&&$day<=$friday,ARRAY_FILTER_USE_KEY);
    }
    // Reserve both ends of recent dates before thinning. Even a lone Sunday quote survives.
    // Bound the reserve for instruments that have only weekend data over a long period.
    $keep=[];$offset=0;
    foreach(array_slice($five,-32) as $rows){
        $keep[]=$offset;
        $offset+=count($rows);
        $keep[]=$offset-1;
    }
    $ranges=[];
    foreach(['day'=>array_slice($days,-1),'five'=>$five,'week'=>$week,'all'=>$days] as $key=>$set){
        $points=array_merge(...array_values($set));
        $base=count($points)-$offset;
        $pin=in_array($key,['five','all'],true)?array_map(static fn($n)=>$base+$n,$keep):[];
        $ranges[$key]=chartSeries($points,$pin);
    }
    $ranges['five']['sessions']=array_reverse($regular);
    if($days)$ranges['day']['chart_open']=chartOpen($ranges['day']['points'][0][0]);
    return $ranges;
}

function chart(PDO $p,string $isin,string $now): array {
    $berlin=new \DateTimeZone('Europe/Berlin');
    $pilot=false;
    if(($_SERVER['HTTP_X_M2_FORECAST']??'')==='week'){
        require_once __DIR__.'/market_forecast.php';
        $pilot=\Mosa2\MarketForecast\enabled($isin,$_SERVER);
    }
    // One read and one server timestamp. Never merge prices across instruments.
    $series=[];
    $keys=$pilot?\Mosa2\MarketForecast\PILOTS:[$isin];
    foreach (courseRows($p,$keys,$now) as $row) {
        $last=timestamp($row['market_at'])->setTimezone($berlin);
        $series[$row['isin']][$last->format('Y-m-d')][]=[$last->getTimestamp(),(float)$row['price']];
    }
    $ranges=chartRanges($series[$isin]??[]);
    if($pilot){
        $ranges['week']['forecast']=\Mosa2\MarketForecast\experiment($isin,$series,timestamp($now)->getTimestamp(),
            dirname(__DIR__,2).'/mosa2-forecast-private');
    }
    return ['status'=>'ok','isin'=>$isin,'ranges'=>$ranges];
}

/** Display only. Trading venue, currency and source selection use their own profiles. */
function isinFlagCountry(array $asset): ?string {
    if (($asset['asset_class'] ?? null) !== 'equity'
        || preg_match('/\b(?:ADR|GDR|ADS|depositary|depository|Hinterlegungsschein)\b/iu', $asset['name'] ?? '')) return null;
    $isin = $asset['isin'] ?? '';
    if (!\fixlabMosaMarketSourceLabIsinValid($isin)) return null;
    // ISO 3166-1 alpha-2. Excludes special ISIN prefixes such as XS.
    static $codes = null;
    $codes ??= array_fill_keys(explode(' ', 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'), true);
    $code = substr($isin, 0, 2);
    return isset($codes[$code]) ? $code : null;
}
