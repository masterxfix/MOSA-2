<?php
declare(strict_types=1);
namespace Mosa2\Health;

use DateTimeImmutable as Date;
use Throwable;

// Same-day panel readings, not part of the automatic storage journal. Exact byte reference
// for the M2-only scenario is from the first measurement of 19 Dec (18:28 Berlin).
const HOSTING_READING=[
    'day'=>'2026-12-19','limitGB'=>150,'pleskGB'=>18.3,'oneHomeGB'=>7.58,
    'databases'=>5,'slots'=>50,'m2Bytes'=>750094327
];

function hostingReading(array $input,string $today):array {
    $day=$input['day']??'';
    $date=Date::createFromFormat('!Y-m-d',$day);
    check($date && $date->format('Y-m-d')===$day && $day>=HOSTING_READING['day'] && $day<=$today);
    $out=['day'=>$day];
    foreach(['limitGB','pleskGB','oneHomeGB'] as $name){
        $n=$input[$name]??null;
        check((is_float($n)||is_int($n)) && is_finite((float)$n) && $n>=0 && $n<=1000000);
        $out[$name]=$n;
    }
    foreach(['databases','slots','m2Bytes'] as $key){
        $n=natural($input[$key]??null);
        check($n<9007199254740991);
        $out[$key]=$n;
    }
    check($out['limitGB']>0 && $out['slots']>0 && $out['m2Bytes']>0);
    return $out;
}
function capacity(string $base,string $today):array {
    // Optional, private, atomically replaced by the operator. Never accept browser writes.
    $path=$base.'/storage/data/capacity.json';
    if(!is_file($path) && !is_link($path))return hostingReading(HOSTING_READING,$today);
    try{
        check(realpath($path)===$path && (fileperms($path)&0077)===0 && filesize($path)<=2048);
        return hostingReading(load($path),$today);
    }catch(Throwable){
        return hostingReading(HOSTING_READING,$today)+['fallback'=>true];
    }
}
