<?php
declare(strict_types=1);
// CLI: seed an isolated scratch folder. Serve only under the loopback PHP test server.
namespace Mosa2\DayVolume;
require __DIR__.'/test_volume_batch.php';
use DateTimeImmutable;
$work=getenv('M2_VOLUME_FIXTURE');
if (!$work || !is_file($work.'/old.php')) exit;
if (PHP_SAPI==='cli') {
    foreach (['profiles','raw','next','prepared','prepared-next'] as $mode) foreach ([23,50,100,250] as $n) {
        $base=$work.'/'.$mode.$n;
        mkdir($base,0700);
        $db=fixtureDb($base.'/session.sqlite');
        $next=str_ends_with($mode,'next');
        file_put_contents($base.'/response.json',json_encode(fixtures($db,$base,$n,$mode==='raw',$next)));
        if (str_starts_with($mode,'prepared')) {
            $active=[];
            foreach ($db->query("SELECT *,SUBSTRING(source_key,10) AS provider FROM m2_market_session_volumes
                JOIN m2_sources ON source_id=id WHERE session_date='2026-12-11'") as $row) {
                $active[sprintf('DE%010d',$row['asset_id'])][$row['venue']]=$row;
            }
            $at=new DateTimeImmutable($next?'2026-12-11T12:15:00':'2026-12-11T12:14:00',new \DateTimeZone('Europe/Berlin'));
            [$items,$queries,$ms]=measure(fn()=>batchRatings($db,$base,$at,$active,true));
            ensure(count(array_filter($items,static fn($r)=>isset($r['rating']['pressure'])))===$n,'prepared fixture');
            echo "$mode $n collector SQL/ms $queries/$ms\n";
        }
    }
    exit;
}
if (PHP_SAPI!=='cli-server' || $_SERVER['REMOTE_ADDR']!=='127.0.0.1') exit;
header("Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
header('Cache-Control: no-store');
$path=parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH);
if (!preg_match('#^/(old|new)/(23|50|100|250)/(profiles|raw|next|switch|prepared|prepared-next|prepared-switch)/(.+)$#D',$path,$m)) {http_response_code(404);exit;}
[, $version,$n,$mode,$name]=$m;
if ($mode==='prepared-switch') $mode=isset($_GET['volume_seen'])?'prepared-next':'prepared';
if ($mode==='switch') $mode=isset($_GET['volume_seen'])?'next':'profiles';
$root=dirname(__DIR__);
$old=$version==='old';
if ($name==='marktdaten.html') { readfile($root.'/marktdaten.html');exit; }
if (preg_match('#^assets/[a-zA-Z0-9_/-]+\.(js|css|svg|html)$#D',$name,$ext) && is_file("$root/$name")) {
    header('Content-Type: '.['js'=>'text/javascript','css'=>'text/css','svg'=>'image/svg+xml','html'=>'text/html'][$ext[1]]);
    readfile($old && $name==='assets/js/isin_bundle.js'?$work.'/old.js':"$root/$name");
    exit;
}
header('Content-Type: application/json');
if ($name!=='api/market.php') {echo '{}';exit;}
$base=$work.'/'.$mode.$n;
$db=fixtureDb($base.'/session.sqlite');
$db->exec('PRAGMA query_only=ON');
$now=new DateTimeImmutable(str_ends_with($mode,'next')?'2026-12-11T11:15:00Z':'2026-12-11T11:14:00Z');
$view=$_GET['view']??'';
$response=null;
usleep(40000);
if ($view==='registered') {
    usleep(190000);
    $response=json_decode(file_get_contents($base.'/response.json'),true);
} elseif ($view!=='volume_rating' || !$old) {http_response_code(400);exit;}
if ($old) require $work.'/old.php';
[$data,$queries,$ms]=measure(static function()use($view,$old,$db,$base,$now,$response){
    if ($view==='volume_rating') {
        $isin=$_GET['isin'];
        return ['status'=>'ok','isin'=>$isin,'rating'=>\Legacy\DayVolume\rating($db,$base,$now,$isin)];
    }
    if ($old) {
        $q=$db->prepare("SELECT DISTINCT i.normalized_value FROM m2_asset_identifiers i
            JOIN m2_market_session_volumes v ON v.asset_id=i.asset_id AND v.session_date=?
            WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL");
        $q->execute(['2026-12-11']);
        $sessions=array_flip($q->fetchAll(\PDO::FETCH_COLUMN));
        foreach ($response['registered'] as &$asset) $asset['has_session_volume']=isset($sessions[$asset['isin']]);
    } else {
        $response['volume']=registeredRatings($db,$base,$now,$response['registered'],$_GET['volume_seen']??'');
    }
    return $response;
});
file_put_contents($work.'/metrics.csv',"$version-$mode,$n,$view,$queries,$ms\n",FILE_APPEND|LOCK_EX);
echo json_encode($data,JSON_THROW_ON_ERROR);
