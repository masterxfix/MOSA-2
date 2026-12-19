<?php
declare(strict_types=1);
namespace Mosa2\Operations;
require __DIR__.'/../scripts/m027/monitor.php';
use DateTimeImmutable;

function at(string $s):int{return (new DateTimeImmutable($s))->getTimestamp();}
$before=at('2026-12-20T22:59:59Z');
ensure(!clockInfo($before)['live'] && clockInfo($before+1)['live']);
ensure(clockInfo($before+1)['day']==='2026-12-21');
ensure(offset($before+1)===25 && offset($before+3)===23 && offset($before+58)===0);
ensure(clockInfo(at('2026-12-21T07:45Z'))['de_window']);
ensure(clockInfo(at('2026-12-21T14:30Z'))['us_window']);
ensure(clockInfo(at('2027-03-17T13:30Z'))['us_window']);
ensure(!clockInfo(at('2026-12-26T14:30Z'))['us_window']);
ensure(fullRead(clockInfo($before+60),$before+60,true,false));
ensure(!fullRead(clockInfo($before+61),$before+61,false,false));
$h=['started'=>gmdate('c',$before-10),'utc'=>gmdate('c',$before),'due'=>5,'registered'=>25,'stored'=>5,
    'ratings'=>1,'errors'=>0,'feeds'=>[]];
ensure(heartbeat($h,$before+181)['age_s']===181);
foreach([['utc'=>'bad'],['started'=>gmdate('c',$before+1)],['utc'=>gmdate('c',$before+1)],['due'=>26],['stored'=>6]] as $fault){
    $rejected=false;
    try{heartbeat($fault+$h,$before);}catch(\Throwable){$rejected=true;}
    ensure($rejected);
}
$t=['start'=>$h['started'],'end'=>$h['utc'],'items'=>[
    ['result'=>'PASS','http'=>['source'=>[302,200]]],['result'=>'UNAVAILABLE','http'=>['a'=>[429,null]]],
    ['result'=>'write_failed','http'=>[]],['result'=>'UNCHANGED','http'=>[]]]];
$r=audit([$t],0,$before)[0];
ensure($r['http']===4&&$r['http_failed']===2&&$r['unavailable']===1&&$r['failed']===1&&$r['titles']===4);
ensure(audit([$t],$r['start'],$before)===[]);
$market='2026-12-21 09:11:00.000000';
$row=['origin'=>4,'market_at'=>$market,'observed_at'=>$market,'price'=>'10.0000000000',
    'currency'=>'EUR','quote_unit_key'=>'EUR','created_at'=>$market];
$q=['isin'=>'A','market_at'=>$market.'Z','observed_at'=>$market.'Z','price'=>$row['price'],
    'currency'=>'EUR','unit'=>'EUR','observation_id'=>'4'];
$check=static fn(array $change)=>compareView(['items'=>[$change+$q],'volume'=>['status'=>'ok'],
    'registered'=>[['isin'=>'A']]],['A'=>$row],$before+1);
ensure($check([])['matched']===1&&$check([])['today']===1);
ensure($check(['observation_id'=>6])['mismatch']===1);
ensure($check(['price'=>'11'])['mismatch']===1);
ensure($check(['market_at'=>'2026-12-21 09:12:00.000000Z'])['advanced']===1);
umask(0077);
$dir=sys_get_temp_dir().'/m027-'.bin2hex(random_bytes(5));
mkdir($dir,0700);
try{
    $p=['time'=>$before+1,'day'=>'2026-12-21','audit_until'=>0,'confirmed'=>null,'problems'=>[],'event'=>null];
    persist($dir,$p);
    persist($dir,$p);
    persist($dir,['time'=>$before+61]+$p);
    $filename=$dir.'/2026-12-21-00-+0100.json.gz';
    ensure(count(json_decode(gzdecode(file_get_contents($filename)),true))===2);
    ensure((fileperms($filename)&0777)===0600 && jsonFile($dir.'/last.json')['time']===$before+61);
    file_put_contents($dir.'/preserve.txt','ok');
    persist($dir,['time'=>at('2027-01-11T00:07:00+01:00')]+$p);
    ensure(!file_exists($filename)&&file_exists($dir.'/preserve.txt'));
}finally{foreach(glob($dir.'/*') as $f)unlink($f);rmdir($dir);}
echo "M027_PASS Berlin Monday, NY DST, heartbeat, error separation, deduplication, origin, private archive and retention\n";
