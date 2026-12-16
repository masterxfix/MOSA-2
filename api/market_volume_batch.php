<?php
declare(strict_types=1);
namespace Mosa2\DayVolume;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

require_once __DIR__.'/market_day_volume.php';

const EMPTY_FLOW=['buy'=>0,'sell'=>0,'count'=>0];

function needsPressure(array $row,?string $before):bool {
    return $before!==null && $row['basis']==='executions' && isset(EXECUTION_FORMATS[$row['provider']]);
}

function volumeCutoff(DateTimeImmutable $local,array $venues):?array {
    $berlin=$local->getTimezone();
    $today=$local->format('Y-m-d');
    $utc=new DateTimeZone('UTC');
    $cutoff=$local;
    foreach ($venues as $row) {
        $seen=(new DateTimeImmutable($row['verifiedUntil']??$row['observed_at'],$utc))->setTimezone($berlin);
        if (!empty($row['groupFinal'])) continue;
        if ($seen<$cutoff) $cutoff=$seen;
    }
    if ($cutoff->format('Y-m-d')!==$today) return null;
    $slot=(int)$cutoff->format('G')*4+intdiv((int)$cutoff->format('i'),15);
    $before=$cutoff->setTime(intdiv($slot,4),($slot%4)*15)->setTimezone($utc)->format('Y-m-d\TH:i:s');
    return [$slot,$before];
}

/** Match the exact session revision. No partial result may become a cache hit. */
function ratingRevision(DateTimeImmutable $local,string $isin,array $venues):string {
    ksort($venues);
    return hash('sha256',json_encode(['v4',intdiv($local->getTimestamp(),900),$isin,
        array_map(static fn($r)=>[(string)$r['asset_id'],$r['provider'],profileVersion($r)],$venues)],JSON_THROW_ON_ERROR));
}

function publishVolume(string $file,array $payload):void {
    $dir=dirname($file);
    if (!is_dir($dir) || !is_writable($dir)) throw new \RuntimeException('volume_profile_dir');
    $temp=tempnam($dir,'rating-');
    if ($temp===false) throw new \RuntimeException('volume_temp');
    try {
        $json=json_encode($payload,JSON_THROW_ON_ERROR);
        if (file_put_contents($temp,$json)!==strlen($json) || !rename($temp,$file)) {
            throw new \RuntimeException('volume_cache');
        }
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}

/** Same group as the table's "other" filter, independent of the currently displayed rows. */
function volumeGroup(array $assets):array {
    $members=[];
    foreach ($assets as $a) if (($a['tracking']??null)!=='watch') $members[]=$a['isin'];
    sort($members,SORT_STRING);
    return $members;
}

// Only the common volume comparison may carry forward a confirmed final total.
// Require a matching profile and keep observation and pressure clocks unchanged.
function finalAtCut(array $row,DateTimeImmutable $cut,callable $read):bool {
    if (($row['coverage']??null)!=='complete') return false;
    $seen=(new DateTimeImmutable($row['observed_at'],new DateTimeZone('UTC')))->setTimezone($cut->getTimezone());
    if ($seen->format('Y-m-d')!==$row['session_date'] || $seen->format('H:i:s.u')>$cut->format('H:i:s.u')) return false;
    $bins=$read($row);
    return is_array($bins) && array_sum($bins)===(int)$row['pieces']
        && (!$bins || max(array_keys($bins))<quarterSlot($cut));
}

/** Compare the same venues and Berlin cutoff on both sides, using prepared profiles only. */
function groupForTime(DateTimeImmutable $cut,array $sessions,array $items,callable $read):array {
    $day=$cut->format('Y-m-d');
    $parts=$missing=$finals=[];
    $activePieces=0;
    $time=$cut->format('H:i');
    foreach ($sessions as $id=>$days) {
        $eligible=[];
        foreach ($days[$day] as $mic=>$row) {
            $end=volumeCutoff($cut,[$row]);
            if ($end && $end[0]===quarterSlot($cut)) {
                $eligible[$mic]=$row;
            } elseif (finalAtCut($row,$cut,$read)) {
                $eligible[$mic]=['groupFinal'=>true]+$row;
                foreach ($days as $date=>$history) {
                    if ($date===$day || !isset($history[$mic])) continue;
                    if (finalAtCut($history[$mic],$cut,$read)) $days[$date][$mic]['groupFinal']=true;
                    else unset($days[$date][$mic]);
                }
            }
        }
        $all=$days[$day];
        $days[$day]=$eligible;
        $rating=$eligible ? venueComparison($cut,$days,$read)['rating'] : null;
        // A final must not displace a better supported intraday comparison.
        if ($rating && $rating['days']<3 && array_column($eligible,'groupFinal')) {
            $rating=venueComparison($cut,$days,$read,3)['rating'];
        }
        $included=[];
        if ($rating && $rating['until']===$time) {
            $parts[$id]=$rating;
            $included=array_intersect_key($eligible,array_flip($rating['venues']));
            foreach ($included as $mic=>$row) {
                if (!empty($row['groupFinal'])) $finals[$mic]=($finals[$mic]??0)+(int)$row['pieces'];
                else $activePieces+=(int)$row['pieces'];
            }
            $items[$id]['coveredPieces']=array_sum(array_column($included,'pieces'));
        }
        // Excluded day totals describe the coverage gate, never the trading volume at the cutoff.
        foreach (array_diff_key($all,$included) as $mic=>$row) {
            if ($row['pieces']>0) $missing[$mic]=($missing[$mic]??0)+(int)$row['pieces'];
        }
    }
    arsort($missing,SORT_NUMERIC);
    return sumGroup($parts,$items)+['excludedPieces'=>$missing,'finals'=>$finals,'activePieces'=>$activePieces];
}

// Dated reference only. Never pool different cutoffs or feed this into the live verdict.
function venueReferences(DateTimeImmutable $local,array $sessions,callable $read):array {
    $today=$local->format('Y-m-d');
    $refs=[];
    foreach ($sessions as $days) foreach ($days[$today] as $mic=>$row) {
        $cut=volumeCutoff($local,[$row]);
        if (!$cut || $cut[0]>=quarterSlot($local)-1 || !$row['pieces']) continue;
        $single=[];
        foreach ($days as $date=>$venues) if (isset($venues[$mic])) $single[$date]=[$mic=>$venues[$mic]];
        $r=venueComparison($local,$single,$read,3)['rating'];
        if (!$r || !$r['mean']) continue;
        $key=$mic.'-'.$r['until'];
        $refs[$key]??=['mic'=>$mic,'until'=>$r['until'],'current'=>0,'mean'=>0,'titles'=>0];
        $refs[$key]['current']+=$r['current'];
        $refs[$key]['mean']+=$r['mean'];
        $refs[$key]['titles']++;
    }
    usort($refs,static fn($a,$b)=>$b['current']<=>$a['current']);
    return $refs;
}

function sufficientGroup(array $g,array $base):bool {
    $intraday=$base['reported']-($base['dayOnly']??0);
    return (empty($g['finals']) || $g['activePieces']>0) && $intraday>0 && $g['mean']>0 && 2*$g['count']>=$base['total']
        && 5*$g['covered']>=4*$intraday;
}

function groupClock(int $slot,int $now):array {
    return ['until'=>sprintf('%02d:%02d',intdiv($slot,4),($slot%4)*15),
        'delayed'=>$now-$slot>=2,'expired'=>$now-$slot>=4];
}

/** Latest sufficiently covered quarter. Use earlier venue cutoffs only as dated context. */
function groupAtCutoffs(PDO $db,string $folder,DateTimeImmutable $local,array $active,array $items,array $members):array {
    $today=$local->format('Y-m-d');
    $now=quarterSlot($local);
    $slots=array_fill_keys(range(max(0,$now-4),$now),true);
    $ratings=$sessions=$ids=[];
    $reported=$known=$dayOnly=0;
    foreach ($members as $id) {
        $item=$items[$id]??[];
        if (isset($item['pieces'])) { $reported+=$item['pieces']; $known++; }
        if (empty($active[$id]) || empty($item['pieces'])) continue;
        // Match intervals() source capabilities. Missing or late profiles still count toward the gate.
        $venues=[];
        foreach ($active[$id] as $mic=>$row) {
            $supported=intradayVenue($row);
            if ($supported) $venues[$mic]=$row;
            else $dayOnly+=(int)$row['pieces'];
        }
        if (!$venues || !empty($item['error'])) continue;
        $sessions[$id]=[$today=>$venues];
        $ids[(string)reset($venues)['asset_id']]=$id;
        foreach ($venues as $row) {
            $cut=volumeCutoff($local,[$row]);
            if ($cut) $slots[$cut[0]]=true;
        }
        $r=$item['rating']??null;
        if ($r && empty($item['quietMarkets']) && comparisonSlot($r)===$now && count($r['venues'])===count($venues) && !array_diff($r['venues'],array_keys($venues))) $ratings[$id]=$r;
    }
    $base=['total'=>count($members),'known'=>$known,'reported'=>$reported,'dayOnly'=>$dayOnly];
    $levels=array_fill_keys($members,'unknown');
    if (!$sessions) return $base+['levels'=>$levels];
    if (count($ratings)===count($sessions)) {
        $g=sumGroup($ratings,$items);
        if (sufficientGroup($g,$base)) {
            $g['levels']+=$levels;
            return $base+$g+groupClock($now,$now);
        }
    }
    if ($ids) {
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $q=$db->prepare("SELECT asset_id,venue,source_id,session_date,pieces,observed_at,basis,coverage
            FROM m2_market_session_volumes WHERE asset_id IN ($marks) AND session_date>=? AND session_date<?
            ORDER BY session_date DESC");
        $q->execute([...array_keys($ids),$local->modify('-30 days')->format('Y-m-d'),$today]);
        foreach ($q as $r) {
            $id=$ids[$r['asset_id']];
            $mic=$r['venue'];
            $row=$sessions[$id][$today][$mic]??null;
            if ($row && $row['source_id']==$r['source_id'] && $row['basis']===$r['basis'])
                $sessions[$id][$r['session_date']][$mic]=$r;
        }
    }
    $cache=[];
    $read=static function($r)use($folder,&$cache){
        $key=$r['asset_id'].'/'.$r['venue'].'/'.$r['session_date'];
        if (!array_key_exists($key,$cache)) $cache[$key]=preparedBins($folder,$r);
        return $cache[$key];
    };
    krsort($slots,SORT_NUMERIC);
    $best=$recent=null;
    foreach (array_keys($slots) as $slot) {
        $cut=$local->setTime(intdiv($slot,4),($slot%4)*15);
        $g=groupForTime($cut,$sessions,$items,$read)+groupClock($slot,$now);
        if (!empty($g['finals']) && !$g['activePieces']) continue;
        if ($now-$slot<2 && (!$recent || $g['covered']>$recent['covered'])) {
            $recent=array_intersect_key($g,array_flip(['until','covered','count','excludedPieces']));
        }
        unset($g['excludedPieces']);
        if (sufficientGroup($g,$base)) { $best=$g; break; }
        if (!$best || $g['covered']>$best['covered']) $best=$g;
    }
    if (!$best) return $base+['levels'=>$levels];
    if ($best['delayed'] || !sufficientGroup($best,$base)) $best['venueReferences']=venueReferences($local,$sessions,$read);
    if ($recent && $best['until']!==$recent['until']) $best['recentCoverage']=$recent;
    $best['levels']+=$levels;
    return $base+$best;
}

function sumGroup(array $parts,array $items):array {
    $levels=[];
    $counts=['high'=>0,'normal'=>0,'low'=>0];
    $current=$mean=$covered=$short=$partial=0;
    foreach ($parts as $id=>$r) {
        $current+=$r['current'];
        $mean+=$r['mean'];
        $covered+=$items[$id]['coveredPieces'];
        $levels[$id]=$r['level'];
        $counts[$r['level']]++;
        if ($r['days']<3) $short++;
        if (count($r['venues'])<count($items[$id]['markets'])) $partial++;
    }
    $count=count($parts);
    return compact('current','mean','covered','counts','levels','count','short','partial');
}

/** A daily report has no historical quarter curve. A confirmed close is a separate
 * result, not a live venue. Missing profiles of live venues still count against coverage. */
function intradayVenue(array $row):bool {
    return $row['basis']==='session_snapshot'
        ? $row['provider']==='boerse_frankfurt_api'
        : $row['basis']==='executions' && isset(EXECUTION_FORMATS[$row['provider']]);
}

// Reuse the collector's per-instrument contiguous file journal. A successful poll,
// a quote or a quiet clock alone is never evidence of unchanged volume.
function quietCutoffs(PDO $db,string $folder,DateTimeImmutable $local,array $active):array {
    $day=$local->format('Y-m-d');
    $utc=new DateTimeZone('UTC');
    $candidates=[];
    foreach (EXECUTION_FORMATS['deutsche_boerse_delayed']['venues'] as $segment=>$aliases) {
        $feed=$segment.'-posttrade';
        $path=$folder.'/session-'.hash('sha256',$feed).'.json';
        if (!is_file($path) || is_link($path) || filesize($path)>1048576) continue;
        $log=json_decode((string)@file_get_contents($path),true);
        $last=$log['last']??null;
        if (($log['day']??null)!==$day || !is_int($last) || $last%60 || $last>$local->getTimestamp()) continue;
        $through=$local->setTimestamp($last);
        if ($through->format('Y-m-d')!==$day || quarterSlot($local)-quarterSlot($through)>=2) continue;
        foreach ($active as $isin=>$venues) foreach ($aliases as $mic) {
            $r=$venues[$mic]??null;
            if (!$r || $r['provider']!=='deutsche_boerse_delayed' || $r['basis']!=='executions'
                || $r['coverage']==='complete' || !$r['pieces']) continue;
            $since=$log['since'][$isin.'-'.$r['asset_id']]??null;
            $seen=(new DateTimeImmutable($r['observed_at'],$utc))->setTimezone($local->getTimezone());
            if (!is_int($since) || $since%60 || $since>$last || $seen->format('Y-m-d')!==$day
                || quarterSlot($seen)>=quarterSlot($through)) continue;
            $candidates[$r['asset_id']][$mic]=[$isin,$feed,$since,$through,$r];
        }
    }
    if (!$candidates) return [];
    // Give ix_fetch_asset_time constant bounds for each stream. A join on
    // observed_at >= v.observed_at can scan the entire history of each asset.
    // Two matching files already disqualify a stream (duplicate or pending).
    $streams=[];
    foreach ($candidates as $venues) foreach ($venues as $mic=>$candidate) {
        $streams[]=[$mic,...$candidate];
    }
    $proof=$blocked=[];
    foreach (array_chunk($streams,100) as $batch) {
        $parts=$params=[];
        foreach ($batch as $index=>[$mic,$isin,$feed,$since,$through,$r]) {
            $parts[]="SELECT $index AS stream_index, parser_key, observed_at FROM (
                SELECT parser_key, observed_at FROM m2_provider_fetches
                WHERE asset_id=? AND observed_at>=? AND source_id=? AND http_status=200
                  AND parser_key LIKE ? ESCAPE '!' LIMIT 2
            ) AS evidence";
            array_push($params,$r['asset_id'],$r['observed_at'],$r['source_id'],'mifir!_'.$feed.'-%');
        }
        $q=$db->prepare(implode(' UNION ALL ',$parts));
        $q->execute($params);
        foreach ($q as $file) {
            [$mic,$isin,$feed,$since,$through,$r]=$batch[$file['stream_index']];
            $n=$isin.'-'.$mic;
            $prefix='mifir_'.$feed.'-';
            if (!str_starts_with($file['parser_key'],$prefix)) { $blocked[$n]=true; continue; }
            if ($file['observed_at']!==$r['observed_at'] || isset($proof[$n])) { $blocked[$n]=true; continue; }
            $stamp=substr($file['parser_key'],strlen($prefix));
            $minute=DateTimeImmutable::createFromFormat('!Y-m-d\TH_i',$stamp,$utc);
            if (!$minute || $minute->format('Y-m-d\TH_i')!==$stamp || $minute->getTimestamp()<$since
                || $minute>new DateTimeImmutable($r['observed_at'],$utc)
                || $minute->setTimezone($local->getTimezone())->format('Y-m-d')!==$day) { $blocked[$n]=true; continue; }
            $proof[$n]=[$isin,$mic,quarterSlot($through)];
        }
    }
    $result=[];
    foreach (array_diff_key($proof,$blocked) as [$isin,$mic,$slot]) $result[$isin][$mic]=$slot;
    return $result;
}

/** Enrich the registered response, retaining the existing has_session_volume contract. */
function registeredRatings(PDO $db,string $folder,DateTimeImmutable $now,array &$assets,string $seen='',bool $preparedOnly=false):array {
    $local=$now->setTimezone(new DateTimeZone('Europe/Berlin'));
    $wanted=array_fill_keys(array_column($assets,'isin'),true);
    $active=[];
    try {
        $q=$db->prepare("SELECT i.normalized_value AS isin,v.asset_id,v.venue,v.source_id,v.session_date,
                v.pieces,v.observed_at,v.basis,v.coverage,SUBSTRING(s.source_key,10) AS provider
            FROM m2_asset_identifiers i JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id AND v.session_date=?
            JOIN m2_sources s ON s.id=v.source_id
            WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
            ORDER BY i.normalized_value,v.venue");
        $q->execute([$local->format('Y-m-d')]);
        foreach ($q as $r) if (isset($wanted[$r['isin']])) $active[$r['isin']][$r['venue']]=$r;
    } catch (\Throwable) {
        foreach ($assets as &$a) $a['has_session_volume']=null;
        return ['status'=>'error','items'=>[],'errors'=>count($assets)];
    }
    foreach ($assets as &$asset) $asset['has_session_volume']=isset($active[$asset['isin']]);
    // A venue may cross the cutoff after the first request of a new quarter.
    // Reuse only the exact source revisions, using the rows already in memory.
    $versions=[];
    foreach ($active as $isin=>$venues) $versions[$isin]=ratingRevision($local,$isin,$venues);
    $members=volumeGroup($assets);
    $coverage=[];
    foreach ($active as $isin=>$venues) $coverage[$isin]=array_column($venues,'coverage','venue');
    try { $quiet=quietCutoffs($db,$folder,$local,$active); }
    catch (\Throwable) { $quiet=[]; }
    $stamp=hash('sha256',json_encode(['v13',$members,$versions,$coverage,$quiet],JSON_THROW_ON_ERROR));
    if ($active && hash_equals($stamp,$seen)) return ['status'=>'unchanged','stamp'=>$stamp,'errors'=>0];
    // HTTP reads must never decompress the trade archive while the collector is catching up.
    $ready=true;
    $items=batchRatings($db,$folder,$local,$active,false,$preparedOnly,$ready);
    enrichVolumes($db,$folder,$local,$active,$items,$quiet);
    foreach ($active as $isin=>$venues) {
        if (!empty($items[$isin]['error'])) continue;
        if (in_array('profile',$items[$isin]['excluded']??[],true)) $ready=false;
        try {
            latestPressure($items[$isin],$local,$venues,
                static fn($r,&$part)=>preparedBins($folder,$r,$part));
        } catch (\Throwable) { $ready=false; } // A bad profile must not hide a valid benchmark.
    }
    try { $group=groupAtCutoffs($db,$folder,$local,$active,$items,$members); }
    catch (\Throwable) { $group=['error'=>true]; }
    $errors=(int)!empty($group['error'])+count(array_filter($items,static fn($entry)=>isset($entry['error'])));
    return ['status'=>$errors?'partial':'ok','items'=>$items,'group'=>$group,'errors'=>$errors,'stamp'=>$active && $ready && !$errors?$stamp:null];
}

/** Read only version-matched collector profiles. No archive scans on the fallback path. */
function preparedBins(string $folder,array $row,?array &$flow=null):?array {
    if ((int)$row['pieces']===0) return [];
    $path=profileFile($folder,(string)$row['asset_id'],$row['venue'],$row['session_date']);
    $p=is_file($path)?json_decode((string)@file_get_contents($path),true):null;
    if (($p['version']??null)!==profileVersion($row) || !is_array($p['bins']??null)) return null;
    foreach ($p['bins'] as $slot=>$qty) {
        if (!is_int($slot) || $slot<0 || $slot>=96 || !is_int($qty) || $qty<0) return null;
    }
    if (array_sum($p['bins'])!==(int)$row['pieces']) return null;
    if (isset($p['flow']['slots'])) $flow=$p['flow'];
    return $p['bins'];
}

/** Start with the largest comparable venue. Expand only with a common clock and shared dates. */
function venueComparison(DateTimeImmutable $local,array $sessions,callable $read,int $minDays=1):array {
    $today=$local->format('Y-m-d');
    $venues=$sessions[$today];
    uasort($venues,static fn($a,$b)=>(int)$b['pieces']<=>(int)$a['pieces']);
    $chosen=$profiles=$reasons=[];
    $best=null;
    $resolve=static function($row)use(&$profiles,$read){
        $day=$row['session_date']; $mic=$row['venue'];
        if (!isset($profiles[$day][$mic])) {
            $flow=null;
            $bins=$read($row,$flow);
            $profiles[$day][$mic]=[$bins,$flow];
        }
        return $profiles[$day][$mic];
    };
    foreach ($venues as $mic=>$row) {
        $cut=volumeCutoff($local,[$row]);
        $bins=$resolve($row)[0];
        if ($bins===null) { $reasons[$mic]='profile'; continue; }
        if (!$cut || ((int)$row['pieces']>0 && (!$bins || min(array_keys($bins))>=$cut[0]))) {
            $reasons[$mic]='interval'; continue;
        }
        if (!$chosen && (int)$row['pieces']===0) { $reasons[$mic]='interval'; continue; }
        $candidate=$chosen+[$mic=>$row];
        $subset=[];
        foreach ($sessions as $date=>$rows) $subset[$date]=array_intersect_key($rows,$candidate);
        $rating=evaluateSessions($local,$subset,$resolve);
        if (!$rating || $rating['days']<$minDays) { $reasons[$mic]='history'; continue; }
        $chosen=$candidate;
        $best=$rating;
    }
    return ['rating'=>$best,'excluded'=>$reasons];
}

/** A venue's share refers to its reported day total, not the earlier comparison cutoff. */
function describeComparison(array &$item,array $venues,DateTimeImmutable $local):void {
    $rating=$item['rating']??null;
    if (!$rating) return;
    $included=array_intersect_key($venues,array_flip($rating['venues']));
    $item['coveredPieces']=array_sum(array_column($included,'pieces'));
    $item['delayed']=quarterSlot($local)-comparisonSlot($rating)>=2;
}

function comparisonSlot(array $rating):int {
    [$hour,$minute]=array_map('intval',explode(':',$rating['until']));
    return 4*$hour+intdiv($minute,15);
}

// A quote comparison needs matching historical sessions. Trade direction only needs
// the current day's closed quarters. Never pool volumes with different cutoffs.
function latestPressure(array &$item,DateTimeImmutable $local,array $venues,callable $read):void {
    $base=empty($item['quietMarkets'])?($item['rating']??null):null;
    $slot=$base?comparisonSlot($base):-1;
    $hasBase=isset($base['pressure']) || isset($base['venuePressure']);
    $recent=[];
    $best=null;
    $latest=-1;
    ksort($venues);
    foreach ($venues as $mic=>$row) {
        if ($row['basis']!=='executions' || (int)$row['pieces']<=0 ||
            $row['session_date']!==$local->format('Y-m-d')) continue;
        $cut=volumeCutoff($local,[$row]);
        if (!$cut || ($cut[0]<=$slot && ($hasBase || isset($base['pressureVenues'][$mic])))) continue;
        $end=$cut[0];
        $part=null;
        $bins=$read($row,$part);
        if ($bins===null || !isset($part['slots'])) continue;
        $total=0;
        foreach ($bins as $k=>$qty) if ($k<$end) $total+=$qty;
        if (!$total) continue;
        $v=venueFlow($part,$end,$total,$row['basis']);
        $v['until']=sprintf('%02d:%02d',intdiv($end,4),15*($end%4));
        $recent[$mic]=$v;
        $latest=max($latest,$end);
        if ($v['reason']!==null) continue;
        $p=pressureLevel($v,$total);
        if (!$p) continue;
        $rank=[$end,$v['buy']+$v['sell']];
        if (!$best || $rank>$best['rank']) $best=['rank'=>$rank,'pressure'=>$p+['mic'=>$mic]];
    }
    if (!$recent) return;
    $item['recentFlows']=$recent;
    if (!$best && ($hasBase || $latest<$slot)) return;
    $selected=$best['rank'][0]??$latest;
    $item['pressureView']=[
        'until'=>sprintf('%02d:%02d',intdiv($selected,4),15*($selected%4)),
        'delayed'=>quarterSlot($local)-$selected>=2,
        'venues'=>array_keys($recent),'venuePressure'=>$best['pressure']??null,
    ];
}

/** Leave the common benchmark unchanged. Compare newer venues only against themselves. */
function newerVenues(DateTimeImmutable $local,array $sessions,array $rating,callable $read):array {
    $newer=[];
    $base=comparisonSlot($rating);
    foreach ($sessions[$local->format('Y-m-d')] as $mic=>$row) {
        $cut=volumeCutoff($local,[$row]);
        if (!$cut || $cut[0]<=$base || (int)$row['pieces']===0) continue;
        $single=[];
        foreach ($sessions as $date=>$rows) if (isset($rows[$mic])) $single[$date]=[$mic=>$rows[$mic]];
        $part=evaluateSessions($local,$single,static function($r)use($read){
            $flow=null;
            $bins=$read($r,$flow);
            return [$bins,$flow];
        });
        if ($part) $newer[$mic]=$part;
    }
    return $newer;
}

/** Only a qualified comparison may replace the broader historical context.
 * Check closed quarters newest first, never pool different end times.
 * Only live intraday venues form the denominator. The display keeps all reported pieces.
 */
function freshComparison(DateTimeImmutable $local,array $sessions,callable $read,array $item):?array {
    $day=$local->format('Y-m-d');
    $now=quarterSlot($local);
    $prior=$item['rating']??null;
    $basis=$item['intradayPieces']??$item['pieces'];
    if (!$basis) return null;
    $floor=$prior && $prior['days']>=3 && 2*$item['coveredPieces'] >= $basis
        && !array_diff($prior['venues'],array_keys($sessions[$day])) ? comparisonSlot($prior) : -1;
    for ($slot=$now;$slot>=max(0,$now-1) && $slot>$floor;$slot--) {
        $cut=$local->setTime(intdiv($slot,4),15*($slot%4));
        $eligible=[];
        foreach ($sessions[$day] as $mic=>$row) {
            $end=volumeCutoff($local,[$row]);
            if ($end && $end[0]>=$slot) $eligible[$mic]=$row;
            elseif (($row['quietThrough']??-1)>=$slot) {
                $eligible[$mic]=$row+['verifiedUntil'=>$cut->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s')];
            }
        }
        if (!$eligible || 2*array_sum(array_column($eligible,'pieces'))<$basis) continue;
        $candidate=$sessions;
        $candidate[$day]=$eligible;
        $part=venueComparison($cut,$candidate,$read,3);
        if (!$part['rating'] || comparisonSlot($part['rating'])!==$slot) continue;
        describeComparison($part,$sessions[$day],$local);
        if (2*$part['coveredPieces'] < $basis) continue;
        $part['quietMarkets']=array_values(array_intersect($part['rating']['venues'],
            array_keys(array_filter($eligible,static fn($r)=>isset($r['verifiedUntil'])))));
        if ($part['quietMarkets']) {
            // The journal validates volume only. Do not advance a pressure timestamp.
            unset($part['rating']['pressureVenues'],$part['rating']['venuePressure']);
            $part['rating']['pressure']=null;
        }
        return $part;
    }
    return null;
}

/** Preserve today's reported quantities even when the relative comparison is unavailable. */
function enrichVolumes(PDO $db,string $folder,DateTimeImmutable $local,array $active,array &$items,array $quiet=[]):void {
    $today=$local->format('Y-m-d');
    $ids=$pending=[];
    foreach ($active as $isin=>$venues) {
        $pieces=array_sum(array_column($venues,'pieces'));
        $items[$isin]['pieces']=$pieces;
        $items[$isin]['markets']=array_keys($venues);
        $intraday=array_filter($venues,static fn($r)=>intradayVenue($r));
        $live=array_filter($intraday,static fn($r)=>($r['coverage']??'')!=='complete');
        $basis=array_sum(array_column($live,'pieces'));
        $items[$isin]['intradayPieces']=$basis;
        $items[$isin]['dayOnly']=$pieces-array_sum(array_column($intraday,'pieces'));
        $items[$isin]['closedMarkets']=array_keys(array_diff_key($intraday,$live));
        $r=$items[$isin]['rating']??null;
        if ($r && array_diff($r['venues'],array_keys($live))) {
            $items[$isin]['rating']=null;
            $r=null;
        }
        describeComparison($items[$isin],$live,$local);
        $pendingProfile=!empty($items[$isin]['pending']);
        unset($items[$isin]['pending']);
        if (!empty($items[$isin]['error']) || !$basis) continue;
        if ($r && $r['days']>=3 && 2*$items[$isin]['coveredPieces'] >= $basis
            && comparisonSlot($r)===quarterSlot($local)) continue;
        if (count($venues)<2 && !$pendingProfile && empty($quiet[$isin])) continue;
        $venues=$live;
        foreach ($quiet[$isin]??[] as $mic=>$slot) {
            if (isset($venues[$mic])) $venues[$mic]['quietThrough']=$slot;
        }
        $ids[(string)reset($venues)['asset_id']]=$isin;
        $pending[$isin]=[$today=>$venues];
    }
    if (!$pending) return;
    try {
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $q=$db->prepare("SELECT asset_id,venue,source_id,session_date,pieces,observed_at,basis
            FROM m2_market_session_volumes WHERE asset_id IN ($marks) AND session_date>=? AND session_date<?
            ORDER BY session_date DESC");
        $q->execute([...array_keys($ids),$local->modify('-30 days')->format('Y-m-d'),$today]);
        foreach ($q as $r) {
            $isin=$ids[$r['asset_id']];
            $mic=$r['venue'];
            $now=$pending[$isin][$today][$mic]??null;
            if ($now && $now['source_id']==$r['source_id'] && $now['basis']===$r['basis'])
                $pending[$isin][$r['session_date']][$mic]=$r;
        }
    } catch (\Throwable) {
        foreach ($pending as $isin=>$_) if (!isset($items[$isin]['rating'])) $items[$isin]['error']=true;
        return;
    }
    foreach ($pending as $isin=>$sessions) {
        try {
            $cache=[];
            $read=static function($r,?array &$flow=null)use($folder,&$cache){
                $key=$r['venue'].'/'.$r['session_date'];
                if (!isset($cache[$key])) {
                    $part=null;
                    $bins=preparedBins($folder,$r,$part);
                    $cache[$key]=[$bins,$part];
                }
                $flow=$cache[$key][1];
                return $cache[$key][0];
            };
            if (!isset($items[$isin]['rating'])) {
                $items[$isin]=array_replace($items[$isin],venueComparison($local,$sessions,$read));
                describeComparison($items[$isin],$sessions[$today],$local);
            }
            $fresh=freshComparison($local,$sessions,$read,$items[$isin]);
            if ($fresh) $items[$isin]=array_replace($items[$isin],$fresh);
            if (!empty($items[$isin]['delayed'])) {
                $items[$isin]['newer']=newerVenues($local,$sessions,$items[$isin]['rating'],$read);
            }
        } catch (\Throwable) {
            if (!isset($items[$isin]['rating'])) $items[$isin]['error']=true;
        }
    }
}

function batchRatings(PDO $db,string $folder,DateTimeImmutable $local,array $active,bool $publish=false,bool $preparedOnly=false,bool &$ready=true):array {
    $today=$local->format('Y-m-d');
    $items=$pending=$keys=$files=$ids=[];
    foreach ($active as $isin=>$venues) {
        try {
            $venues=array_filter($venues,static fn($r)=>isset(EXECUTION_FORMATS[$r['provider']]) || $r['provider']==='boerse_frankfurt_api');
            if (!$venues) { $items[$isin]=['rating'=>null]; continue; }
            $version=$keys[$isin]=ratingRevision($local,$isin,$venues);
            $file=$files[$isin]=$folder.'/volume-profiles/rating-'.hash('sha256',$isin).'.json';
            $cached=is_file($file)?json_decode((string)@file_get_contents($file),true):null;
            if (($cached['revision']??null)===$version && array_key_exists('rating',$cached)) {
                // Older collectors publish rounded percentages only. Recompute from
                // prepared bins once per revision rather than rounding before the median.
                if ($cached['rating']===null || isset($cached['rating']['historyTotal'],$cached['rating']['exactPercent'])) {
                    $items[$isin]=['rating'=>$cached['rating']];
                    continue;
                }
                if ($preparedOnly) {
                    $items[$isin]=['rating'=>null,'pending'=>true];
                    continue;
                }
            }
            if ($preparedOnly) {
                $ready=false;
                $items[$isin]=['rating'=>null,'pending'=>true];
                continue;
            }
            $asset=(string)reset($venues)['asset_id'];
            $ids[$asset]=$isin;
            $pending[$isin]=[$today=>$venues];
        } catch (\Throwable) { $items[$isin]=['error'=>true]; }
    }
    if (!$pending) return $items;
    try {
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $history=$db->prepare("SELECT asset_id,venue,source_id,session_date,pieces,observed_at,basis
            FROM m2_market_session_volumes WHERE asset_id IN ($marks) AND session_date>=? AND session_date<?
            ORDER BY session_date DESC");
        $history->execute([...array_keys($ids),$local->modify('-30 days')->format('Y-m-d'),$today]);
        foreach ($history as $row) {
            $isin=$ids[$row['asset_id']];
            $venue=$row['venue'];
            $basis=$pending[$isin][$today][$venue]??null;
            if (!$basis || $basis['source_id']!=$row['source_id'] || $basis['basis']!==$row['basis']) continue;
            $row['provider']=$basis['provider'];
            $pending[$isin][$row['session_date']][$venue]=$row;
        }
    } catch (\Throwable) {
        return $items+array_fill_keys(array_keys($pending),['error'=>true]);
    }
    $profiles=loadProfiles($db,$folder,$local,$pending,$publish);
    foreach ($pending as $isin=>$sessions) {
        try {
            $resolve=static function($r)use($profiles,$isin){
                $data=$profiles[$isin][$r['session_date']][$r['venue']]??null;
                if ($data===null) throw new \RuntimeException('volume_profile');
                return $data;
            };
            $rating=evaluateSessions($local,$sessions,$resolve);
            $items[$isin]=['rating'=>$rating];
            if ($publish) publishVolume($files[$isin],['revision'=>$keys[$isin],'rating'=>$rating]);
        } catch (\Throwable) { $items[$isin]=['error'=>true]; }
    }
    return $items;
}

/** Collector profiles survive an empty PHP/HTTP cache. Only missing evidence needs a grouped archive read. */
function loadProfiles(PDO $db,string $folder,DateTimeImmutable $local,array $pending,bool $publish=false):array {
    $out=$missing=[];
    $today=$local->format('Y-m-d');
    foreach ($pending as $isin=>$sessions) {
        try {
            $venues=$sessions[$today];
            $cutoff=volumeCutoff($local,$venues);
            if (!$cutoff) continue;
            [$slot,$before]=$cutoff;
            $complete=0;
            foreach ($sessions as $date=>$rows) {
                if (!comparableRows($rows,$venues,$date,$slot,$local->getTimezone())) continue;
                $comparable=true;
                foreach ($rows as $venue=>$row) {
                    $pressure=$today===$date && needsPressure($row,$before);
                    $file=profileFile($folder,(string)$row['asset_id'],$venue,$date);
                    $profile=is_file($file)?json_decode((string)@file_get_contents($file),true):null;
                    $same=($profile['version']??null)===profileVersion($row);
                    $currentBudget=($profile['archiveLimit']??null)===archiveLimit($publish);
                    if ($same && ($profile['limit']??false) && (!$publish || $currentBudget)) {
                        $out[$isin][$date][$venue]=[null,null];
                        $comparable=false;
                        continue;
                    }
                    if (!$same || !is_array($profile['bins']??null)
                        || ($pressure && (($publish && !$currentBudget) || ($profile['before']??null)!==$before || !isset($profile['flow']['slots'],$profile['flow']['audit'])))) {
                        if ((int)$row['pieces']===0) { $out[$isin][$date][$venue]=[[],null]; continue; }
                        $missing[]=[$isin,$row,$pressure?$before:null];
                        $comparable=false;
                        continue;
                    }
                    $bins=$profile['bins'];
                    $out[$isin][$date][$venue]=[$bins,$pressure?$profile['flow']:null];
                    if ((int)$row['pieces']>0 && (!$bins || min(array_keys($bins))>=$slot)) $comparable=false;
                }
                if ($comparable && ++$complete===11) break;
            }
        } catch (\Throwable) { unset($out[$isin]); }
    }
    return rebuildProfiles($db,$folder,$missing,$out,$publish);
}

/** Keep the original distinction between insufficient pressure coverage and missing volume. */
function rebuildProfiles(PDO $db,string $folder,array $missing,array $out,bool $publish):array {
    $volumeOnly=$times=[];
    $budget=archiveLimit($publish);
    // Keep collector memory and query latency bounded on a cold quarter.
    foreach (array_chunk($missing,$publish?4:100) as $chunk) {
        try { $files=archiveBatch($db,$chunk,$publish); }
        catch (\Throwable) { continue; }
        foreach ($chunk as $k=>$request) {
            [$isin,$row,$before]=$request;
            try {
                $reports=$files[$k]??[];
                $limit=count($reports)>$budget;
                if ($limit && $before!==null) {
                    // A book-heavy session can still have a complete set of executions.
                    $volumeOnly[]=[$isin,$row,null,$before];
                    continue;
                }
                $before=$request[3]??$before;
                $part=$before!==null?EMPTY_FLOW:null;
                $asset=(string)$row['asset_id'];
                $date=$row['session_date'];
                $venue=$row['venue'];
                // A large source may exceed the pressure budget even without order books.
                // Keep the collector's exact execution bins, never infer pressure from them.
                if ($limit && $publish && ($ready=preparedBins($folder,$row))!==null) {
                    $out[$isin][$date][$venue]=[$ready,null];
                    continue;
                }
                $bins=$limit?null:intervals($db,$folder,$asset,$isin,$row,true,$part,$before,$reports,$times,$publish);
                if (!$limit && $bins===null) continue;
                if ($publish) {
                    publishVolume(profileFile($folder,$asset,$venue,$date),[
                        'version'=>profileVersion($row),'bins'=>$bins,'limit'=>$limit,'archiveLimit'=>$budget,
                        'before'=>$request[3]??$before,'flow'=>$part,
                    ]);
                }
                $out[$isin][$date][$venue]=[$bins,$part];
            } catch (\Throwable) { /* Only this profile is unavailable. */ }
        }
        unset($files);
    }
    return $volumeOnly?rebuildProfiles($db,$folder,$volumeOnly,$out,$publish):$out;
}

/** One extra row detects overflow. Never evaluate a truncated archive. */
function archiveBatch(PDO $db,array $chunk,bool $collector=false):array {
    $sentinel=archiveLimit($collector)+1;
    $utc=new DateTimeZone('UTC');
    $zone=new DateTimeZone('Europe/Berlin');
    $parts=$params=$files=[];
    foreach ($chunk as $k=>[, $row,$before]) {
        $parts[]="SELECT $k AS idx, ? AS asset, ? AS src, ? AS first_seen, ? AS last_seen, ? AS pattern";
        $parser=$row['basis']==='session_snapshot'?'^market_response_boerse_frankfurt_trade$':venueArchivePattern($row['provider'],$row['venue'],$before!==null);
        $start=(new DateTimeImmutable($row['session_date'],$zone))->setTimezone($utc);
        array_push($params,$row['asset_id'],$row['source_id'],$start->format('Y-m-d H:i:s'),$row['observed_at'],$parser);
    }
    $sql=implode(' UNION ALL ',$parts);
    $query=$db->prepare("WITH wanted AS ($sql), ranked AS (
        SELECT w.idx,f.parser_key,d.storage_key,LOWER(HEX(d.sha256)) AS sha,MAX(f.observed_at) AS seen,
            ROW_NUMBER() OVER (PARTITION BY w.idx ORDER BY d.storage_key,f.parser_key) AS rn
        FROM wanted w JOIN m2_provider_fetches f ON f.asset_id=w.asset AND f.source_id=w.src
        JOIN m2_files d ON d.id=f.file_id AND d.entity_id=f.asset_id AND d.source_id=f.source_id
        WHERE f.parser_key REGEXP w.pattern AND f.http_status=200 AND f.observed_at BETWEEN w.first_seen AND w.last_seen
        AND d.storage_backend='dogado_private_market_ndjson_gzip_v1' AND d.byte_size BETWEEN 1 AND 65536
        GROUP BY w.idx,f.parser_key,d.storage_key,d.sha256)
        SELECT idx,parser_key,storage_key,sha,seen FROM ranked WHERE rn<=$sentinel");
    $query->execute($params);
    foreach ($query as $r) $files[$r['idx']][]=$r;
    return $files;
}
