<?php
declare(strict_types=1);
require_once __DIR__.'/../api/market_focus_facts.php';
use function Mosa2\MarketFocus\lossBudget;

$path=tempnam(sys_get_temp_dir(),'m2-position-');
function compareBudget(string $path,?array $expected):void {
    if(lossBudget($path)!==$expected)throw new RuntimeException('Unexpected budget or disclosure');
}
try {
    unset($_SERVER['HTTPS'],$_SERVER['REMOTE_USER']);
    $valid=['value'=>'825.16','currency'=>'EUR'];
    file_put_contents($path,json_encode($valid+['internal'=>'private']));
    compareBudget($path,null);
    $_SERVER['HTTPS']='on';
    compareBudget($path,null);
    $_SERVER['REMOTE_USER']='fixture';
    compareBudget($path,$valid);
    unset($_SERVER['HTTPS']);
    compareBudget($path,null);
    $_SERVER['HTTPS']='on';
    foreach(['','invalid','null',str_repeat(' ',520).json_encode($valid),
        '{"value":"10.00","currency":"USD"}','{"value":"0.00","currency":"EUR"}',
        '{"value":"-8.52","currency":"EUR"}','{"value":"1e5","currency":"EUR"}'] as $bad){
        file_put_contents($path,$bad);
        compareBudget($path,null);
    }
} finally {
    unlink($path);
}
compareBudget($path,null);
echo "PASS isolated budget, invalid values, missing file and authenticated HTTPS\n";
