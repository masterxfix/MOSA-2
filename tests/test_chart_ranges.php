<?php
declare(strict_types=1);
require_once __DIR__.'/../api/observations_read.php';
use function Mosa2\ObservationRead\{chartRanges,chartOpen};

function expectChart(bool $ok,string $label):void {
    if(!$ok)throw new RuntimeException($label);
}
function epoch(string $day,string $time='08:00'):int {
    return (new DateTimeImmutable($day.' '.$time,new DateTimeZone('Europe/Berlin')))->getTimestamp();
}
$empty=chartRanges([]);
foreach($empty as $range)expectChart($range['points']===[] && $range['count']===0,'Empty series');
$dates=['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20','2026-12-21'];
$days=[];
foreach($dates as $date){
    $start=epoch($date);
    $n=match($date){'2026-12-19','2026-12-20'=>1,'2026-12-21'=>37,default=>680};
    for($i=0;$i<$n;$i++)$days[$date][]=[$start+60*$i,100+($i%11)];
}
$days['2026-12-14'][300][1]=555;
$days['2026-12-16'][400][1]=175;
$days['2026-12-18'][405][1]=75;
$r=chartRanges($days);
$sessions=['2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-21'];
expectChart($r['five']['sessions']===$sessions,'Regular sessions, not calendar days');
expectChart($r['five']['count']===4*680+2+37 && $r['all']['count']===5*680+2+37,'Raw count');
foreach(['five','all'] as $name){
    $points=$r[$name]['points'];
    $stamps=array_column($points,0);$sorted=$stamps;sort($sorted);
    expectChart(count($points)<=800 && $stamps===$sorted,'Bounded and chronological');
    expectChart($points[0]===$days[$name==='five'?$dates[1]:$dates[0]][0] && end($points)===end($days['2026-12-21']),'Endpoints');
    foreach(array_slice($dates,1) as $date){
        expectChart(in_array($days[$date][0],$points,true) && in_array(end($days[$date]),$points,true),'Boundary '.$date);
    }
    $values=array_column($points,1);
    expectChart(min($values)===75 && max($values)===($name==='five'?175:555),'Real extrema');
}
expectChart($r['day']['points']===$days['2026-12-21'] && $r['week']['points']===$days['2026-12-21'],'Unchanged day and week');
unset($days['2026-12-21']);
$sunday=chartRanges($days);
expectChart(count($sunday['five']['sessions'])===5 && $sunday['day']['chart_open']['de']===null,'Sunday is extra');
expectChart(end($sunday['five']['points'])===$days['2026-12-20'][0],'Keep current Sunday point');
$partial=chartRanges(array_slice($days,-2));
expectChart($partial['five']['sessions']===[] && $partial['five']['count']===2,'Only weekend available');
$holidays=[];
foreach([17,18,21,22,23,24,25,28] as $n){
    $day='2026-12-'.$n;
    $holidays[$day]=[[epoch($day),10]];
}
$h=chartRanges($holidays)['five'];
expectChart($h['sessions']===['2026-12-18','2026-12-21','2026-12-22','2026-12-23','2026-12-28'] && $h['count']===7,'DE exceptions do not displace sessions');
expectChart(chartOpen(epoch('2026-12-24'))['de']===null,'Christmas Eve');
foreach(['2026-03-16'=>'14:30','2026-10-26'=>'14:30','2026-12-21'=>'15:30'] as $date=>$time){
    $open=chartOpen(epoch($date,'00:03'));
    expectChart($open['date']===$date && $open['de']===epoch($date,'09:00') && $open['us']===epoch($date,$time),'Berlin midnight and offset '.$date);
}
echo "PASS five EUR sessions plus weekends, holidays, sampling, extremes, openings and DST\n";
