<?php
declare(strict_types=1);

require_once __DIR__.'/../api/observations_read.php';
use function Mosa2\ObservationRead\{portfolioDay,courseRows};

final class EuroScopeStatement extends PDOStatement {
    public function __construct(private bool $series) {}
    public function execute(?array $params=null):bool {
        if(!$this->series && array_slice($params,-3)!==['EUR',1,'EUR']){
            throw new RuntimeException('Unexpected non-euro comparison');
        }
        return true;
    }
    public function fetch(int $mode=PDO::FETCH_DEFAULT,int $cursorOrientation=PDO::FETCH_ORI_NEXT,int $cursorOffset=0):mixed {
        return $this->series?false:['price'=>'10.00'];
    }
}
final class EuroScopeReader extends PDO {
    public function __construct() {}
    public function prepare(string $query,array $options=[]):PDOStatement|false {
        $series=str_contains($query,'JOIN m2_market_current c');
        if($series)foreach(["c.currency='EUR'","c.quote_unit_key='EUR'","o.currency=c.currency","o.quote_unit_key=c.quote_unit_key"] as $guard){
            if(!str_contains($query,$guard))throw new RuntimeException('Missing series filter: '.$guard);
        }
        return new EuroScopeStatement($series);
    }
}
$db=new EuroScopeReader();
$now='2026-12-21 07:15:00.000000';
$ids=['AAA','BBB','CCC'];
$registered=$published=$items=[];
foreach($ids as $i=>$isin){
    $registered[]=['isin'=>$isin,'tracking'=>'watch'];
    $published[]=['route'=>['isin'=>$isin,'asset_id'=>$i+1,'source_id'=>1,'route_id'=>1]];
    $items[]=['isin'=>$isin,'price'=>'10.50','market_at'=>$now.'Z','unit_version'=>1,
        'unit'=>$i===0?'EUR':'HKD','currency'=>$i===1?'HKD':'EUR'];
}
$result=portfolioDay($db,$registered,$published,$items,$now);
$returns=(array)$result['watch_returns'];
if(count($returns)!==3 || abs($returns['AAA']-.05)>1e-10 || $returns['BBB']!==null || $returns['CCC']!==null)
    throw new RuntimeException('Watch returns must use EUR only');
iterator_to_array(courseRows($db,$ids,$now));
echo "PASS watch returns, chart and weekly currency guards\n";
