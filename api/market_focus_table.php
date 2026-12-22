<?php
declare(strict_types=1);

namespace Mosa2\FocusTable;

use PDO;
use PDOStatement;
use function Mosa2\ObservationRead\{checked,registeredAssets,readTransaction};
use function Mosa2\MarketRead\timestamp;

require_once __DIR__.'/market_focus_volume.php';
require_once __DIR__.'/market_archive_price.php';

// Time the actual, buffered PDO calls without retaining SQL, bindings or rows.
final class Meter {
    public int $ns=0;
    public function measure(callable $run): mixed {
        $start=hrtime(true);
        try { return $run(); }
        finally { $this->ns+=hrtime(true)-$start; }
    }
}
final class Statement extends PDOStatement {
    protected function __construct(private Meter $meter){}
    public function execute(?array $params=null): bool {
        return $this->meter->measure(fn()=>parent::execute($params));
    }
}
final class Reader extends PDO {
    public Meter $meter;
    public function __construct(string $dsn,string $user,string $password){
        $this->meter=new Meter();
        parent::__construct($dsn,$user,$password,[
            PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_EMULATE_PREPARES=>false,
            PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_TIMEOUT=>2,
            PDO::ATTR_STATEMENT_CLASS=>[Statement::class,[$this->meter]]]);
    }
    public function prepare(string $query,array $options=[]): PDOStatement|false {
        return $this->meter->measure(fn()=>parent::prepare($query,$options));
    }
    public function query(string $query,?int $fetchMode=null,mixed ...$fetchModeArgs): PDOStatement|false {
        return $this->meter->measure(fn()=>$fetchMode===null ? parent::query($query) :
            parent::query($query,$fetchMode,...$fetchModeArgs));
    }
}

// One prepared volume batch for both the original ring and all table rows.
function volume(PDO $db,string $folder,string $now,int $stale): array {
    return readTransaction($db,static function()use($db,$folder,$now,$stale){
        $assets=registeredAssets($db);
        $batch=\Mosa2\DayVolume\registeredRatings($db,$folder,timestamp($now),$assets,'',true);
        $members=array_values(array_filter($assets,static fn($a)=>$a['tracking']!=='watch'));
        $ring=\Mosa2\FocusVolume\ringData($members,$batch);
        // Keep only a single copy of each rating. The ring still uses just its members.
        $ring['items']=$batch['items'];
        $ring['sessions']=(object)array_column($assets,'has_session_volume','isin');
        $ring['as_of']=timestamp($now)->getTimestamp();
        $ring['trends']=\Mosa2\FocusVolume\trends($db,$members,$now,$stale);
        return $ring;
    });
}

// Never return quantities, purchase prices or a second set of euro contributions.
function tableData(array $result):array {
    $day=$result['portfolio_day'];
    $returns=[];
    foreach($day['positions'] as $isin=>$position)$returns[$isin]=['daily_return'=>$position['daily_return']];
    $result['portfolio_day']=['positions'=>(object)$returns,'watch_returns'=>$day['watch_returns']];
    return $result;
}
function quotes(PDO $db,string $folder,string $now,int $stale):array {
    $result=\Mosa2\ObservationRead\read($db,['stale_seconds'=>$stale],$now,true,true);
    try { \Mosa2\ArchivePrice\attach($db,$folder,timestamp($now),$result); }
    catch(\Throwable) { /* Optional references must not hide verified quotes. */ }
    return tableData($result);
}

if(realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__){
    $start=hrtime(true);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    if(($_SERVER['REQUEST_METHOD']??'')!=='GET'){
        http_response_code(405);
        header('Allow: GET');
        exit;
    }
    if(!\Mosa2\MarketFocus\canShowHoldings()){
        http_response_code(403);
        exit;
    }
    $part=$_GET['part']??'quotes';
    if(!in_array($part,['quotes','volume'],true)){
        http_response_code(400);
        exit;
    }
    try{
        $path=dirname(__DIR__,2).'/mosa2-market-read-private/access.php';
        checked(is_file($path) && !is_link($path) && (fileperms($path)&0077)===0);
        $config=require $path;
        $before=hrtime(true);
        $db=new Reader($config['dsn'],$config['user'],$config['password']);
        $connect=hrtime(true)-$before;
        unset($config['password']);
        $now=(new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
        $folder=dirname(__DIR__,2).'/private/mosa2-collector/periodic/state/market-evidence';
        $data=$part==='quotes'?quotes($db,$folder,$now,$config['stale_seconds']):
            volume($db,$folder,$now,$config['stale_seconds']);
        $json=json_encode($data,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
        header(sprintf('Server-Timing: db;dur=%.2F, connect;dur=%.2F, app;dur=%.2F',
            $db->meter->ns/1e6,$connect/1e6,(hrtime(true)-$start)/1e6));
        echo $json;
    }catch(\Throwable){
        http_response_code(503);
        echo '{"status":"error"}';
    }
}
