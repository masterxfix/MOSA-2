<?php
declare(strict_types=1);
if (PHP_SAPI!=='cli') exit;
require_once __DIR__.'/../api/market_focus_volume.php';
use function Mosa2\FocusVolume\ringData;
function verifyVolume(bool $ok):void { if (!$ok) throw new LogicException('volume fixture'); }
$one='DE0000000001';
$two='DE0000000002';
$members=[['isin'=>$one,'name'=>'A','tracking'=>'depot','asset_class'=>'equity','has_session_volume'=>true],
    ['isin'=>$two,'name'=>'B','tracking'=>null,'asset_class'=>'etf','has_session_volume'=>false]];
$group=['total'=>2,'known'=>1,'reported'=>100,'levels'=>[$one=>'high',$two=>'unknown']];
$item=['pieces'=>100,'coveredPieces'=>100,'intradayPieces'=>100,'pressureView'=>['buy'=>1],
    'rating'=>['until'=>'12:15','days'=>4,'level'=>'high','percent'=>150,'venues'=>['XETR'],'pressure'=>['buy'=>1]]];
$batch=['status'=>'ok','errors'=>0,'group'=>$group,'items'=>[$one=>$item]];
$v=ringData($members,$batch);
verifyVolume($v['group']===$group && count($v['members'])===2 && count($v['items'])===1);
verifyVolume(!str_contains(json_encode($v),'pressure') && !str_contains(json_encode($v),'tracking'));
verifyVolume($v['items'][$one]['rating']['days']===4 && $v['members'][1]['has_session_volume']===false);
foreach([[$members,['status'=>'partial']+$batch],[[['tracking'=>'watch']+$members[0],$members[1]],$batch],
    [[$members[0]],$batch]] as [$assets,$data]){
    try {ringData($assets,$data);}catch(RuntimeException){continue;}
    throw new LogicException('invalid response accepted');
}
verifyVolume(!\Mosa2\MarketFocus\canShowHoldings());
echo "PASS limited volume summary, incomplete session, errors and watch filter\n";
