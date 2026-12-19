<?php
declare(strict_types=1);
namespace Mosa2\Health;
require_once __DIR__.'/../api/health.php';
require_once __DIR__.'/../api/health_capacity.php';
umask(0077);
$base=sys_get_temp_dir().'/m2-cap-'.bin2hex(random_bytes(6));
$dir=$base.'/storage/data';
$file=$dir.'/capacity.json';
mkdir($dir,0700,true);
try{
    $day='2026-12-22';
    $initial=capacity($base,$day);
    check($initial===HOSTING_READING);
    // Mock values independent of the stored live reading.
    $custom=['day'=>'2026-12-19','limitGB'=>150,'oneHomeGB'=>7.58,'pleskGB'=>18.3,
        'slots'=>50,'databases'=>5,'m2Bytes'=>400000000,'extra'=>'OMIT'];
    file_put_contents($file,json_encode($custom));
    $view=capacity($base,$day);
    check(!isset($view['extra']) && $view['m2Bytes']===400000000);
    foreach([['day'=>'2026-12-23'],['day'=>'2026-12-32'],['day'=>'bad'],['limitGB'=>0],
        ['slots'=>0],['m2Bytes'=>0],['databases'=>-1],['pleskGB'=>'10'],['oneHomeGB'=>null]] as $bad){
        file_put_contents($file,json_encode($bad+$custom));
        check(capacity($base,$day)===(HOSTING_READING+['fallback'=>true]));
    }
    file_put_contents($file,'{');
    check(capacity($base,$day)['fallback']===true);
    file_put_contents($file,json_encode($custom));
    chmod($file,0644);
    clearstatcache();
    check(capacity($base,$day)['fallback']===true);
    if(in_array('--fixture',$argv,true))echo json_encode($view);
    else echo "PASS hosting limits, private refresh, whitelist, invalid, future and fallback\n";
}finally{
    unlink($file);rmdir($dir);rmdir(dirname($dir));rmdir($base);
}
