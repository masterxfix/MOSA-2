<?php
declare(strict_types=1);
class WebScalar extends PDOStatement {public function fetchColumn(int $column=0):mixed{return '1';}}
class WebCurrentStatement extends PDOStatement {
    private array $params=[];
    public function __construct(private object $db,private string $sql){}
    public function execute(?array $params=null):bool{$this->params=$params??[];$this->db->parameters[]=$this->params;return true;}
    private function index():int {
                return (int)$this->params[str_contains($this->sql,'m2_market_observations')?1:0]-1100;
    }
    public function fetchAll(int $mode=PDO::FETCH_DEFAULT,mixed ...$args):array {
        $origin=str_contains($this->sql,'WHERE id IN');
        if($origin || str_contains($this->sql,'WHERE asset_id IN')){
            $rows=[];
            foreach(array_reverse($this->params) as $key){
                if($origin && $key==9000 && $this->db->case==='missing_origin')continue;
                $rows[]=$this->fixtureRow((int)$key-($origin?9000:1100),$origin);
            }
            return $rows;
        }
        $scope=\Mosa2\ObservationRead\SCOPE;
        if($this->db->case==='paginated'){
            for($i=0;$i<18;$i++)$scope[sprintf('DE%010d',$i)]='Registered '.$i;
        }
        if($this->db->case==='dynamic')$scope['DE0000000001']='Synthetic registered ETF';
        if($this->db->case==='empty')return [];
        $rows=[];foreach($scope as $isin=>$name){
            $i=count($rows);if($this->db->case==='missing'&&$isin===array_key_first($scope))continue;
            $r=routeRow($isin);$r+=['display_name'=>$name,'entity_status'=>'active'];
            $r['asset_id']=(string)(1100+$i);$r['route_id']=(string)(7100+$i);
            if($this->db->case==='dynamic'&&$name==='Synthetic registered ETF')$r['asset_class']='etf';
            if($i===0){
                if($this->db->case==='other_provider'){$r['source_key']='provider:yahoo_finance_chart';$r['external_key']='market-v1:'.str_repeat('a',64);}
                if(in_array($this->db->case,['route','scope_key'],true))$r['external_key']='wrong';
                if(in_array($this->db->case,['unit','scope_unit'],true))$r['unit_currency']='GBP';
                if(in_array($this->db->case,['source','source_disabled'],true))$r['source_enabled']='0';
                if($this->db->case==='source_type')$r['source_type']='other';
                if($this->db->case==='scope')$r['asset_status']='inactive';
                if($this->db->case==='generic_class')$r['asset_class']='index';
            }$rows[]=$r;
        }
        if(str_contains($this->sql,'FROM m2_market_current c')){
            return array_slice(array_values(array_filter($rows,fn($r)=>(int)$r['asset_id']>(int)($this->params[0]??0))),0,11);
        }
        return isset($this->params[0])&&str_contains($this->sql,'normalized_value')?array_values(array_filter($rows,fn($r)=>$r['isin']===$this->params[0])):$rows;
    }
    public function fetch(int $mode=PDO::FETCH_DEFAULT,int $orientation=PDO::FETCH_ORI_NEXT,int $offset=0):mixed {
        return $this->fixtureRow($this->index(),str_contains($this->sql,'m2_market_observations'));
    }
    private function fixtureRow(int $i,bool $origin):array {
        $f=fact((string)(9000+$i));$f['asset_id']=(string)(1100+$i);$f['route_id']=(string)(7100+$i);
        if($i===0&&$this->db->case==='decimal')$f['price']='123456789012345678.1234567890';
        if($this->db->case==='fresh'){$f['market_at']='2026-01-01 00:59:00.000000';$f['observed_at']='2026-01-01 00:59:01.000000';}
        $payload=array_intersect_key($f,array_flip(\Mosa2\QuoteSelection\FIELDS));
        $f['dedupe_key']=strtoupper(hash('sha256',"mosa2-observation-v2\n".json_encode($payload,JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE)));unset($f['dedupe_hex']);
        if($origin)return $f;
        $c=$f;unset($c['id'],$c['dedupe_key'],$c['volume'],$c['volume_unit_key'],$c['volume_unit_version']);
        $c+=['observation_id'=>$f['id'],'observation_dedupe_key'=>$f['dedupe_key'],'route_revision'=>'1','updated_at'=>'2026-01-01 00:59:10.000000'];
        if($i===0&&$this->db->case==='provenance')$c['observation_dedupe_key']=str_repeat('0',64);
        if($i===0&&$this->db->case==='current_price')$c['price']='3.0000000000';
        if($i===0&&$this->db->case==='current_source')$c['source_id']='999';
        return $c;
    }
}
class WebCurrentConnection extends PDO {
    public array $events=[],$sql=[],$parameters=[];private bool $active=false;
    public function __construct(public string $case='valid'){}
    public function prepare(string $sql,array $options=[]):PDOStatement|false {
        if(!str_starts_with($sql,'SELECT ')||preg_match('/\b(?:INSERT|UPDATE|DELETE|OUTFILE|DUMPFILE)\b/',$sql))throw new RuntimeException('mutation');
        $this->sql[]=$sql;return new WebCurrentStatement($this,$sql);
    }
    public function query(string $sql,?int $fetchMode=null,mixed ...$args):PDOStatement|false{$this->sql[]=$sql;return new WebScalar();}
    public function exec(string $sql):int|false {
        if(!in_array($sql,['SET SESSION TRANSACTION READ ONLY','SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ'],true))throw new RuntimeException('unsafe control');
        $this->events[]=$sql;return 0;
    }
    public function beginTransaction():bool{$this->active=true;$this->events[]='BEGIN';return true;}
    public function inTransaction():bool{return $this->active;}
    public function rollBack():bool{$this->active=false;$this->events[]='ROLLBACK';return true;}
}
