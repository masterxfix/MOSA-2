<?php
declare(strict_types=1);
namespace Mosa2\ObservationRead;
use RuntimeException;
require_once __DIR__.'/market_core/selection.php';
const FIELDS=\Mosa2\QuoteSelection\FIELDS;
/** Latest explicit user decision for asset alias a. Older assets may have none. */
const TRACKING_SQL = "(SELECT ev.metadata_json->>'$.state' FROM m2_events ev
    WHERE ev.entity_id=a.entity_id AND ev.event_type='market_tracking'
    ORDER BY ev.occurred_at DESC,ev.id DESC LIMIT 1)";
function checked(bool $ok): void {if(!$ok)throw new RuntimeException('observation_binding');}
/** The frozen unit definitions are identical for all quotes in the same request. */
function unitCatalog(): array {
    static $catalog;
    return $catalog??=\Mosa2\QuoteSelection\catalog();
}
function strings(array $row): array {foreach($row as &$v)if($v!==null)$v=(string)$v;return $row;}
function canonical(array $value): string {
    ksort($value,SORT_STRING);foreach($value as &$v)if(is_array($v))$v=json_decode(canonical($v),true,32,JSON_THROW_ON_ERROR);
    return json_encode($value,JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
}
/** Verify the existing Phase-3D ISIN/venue route key; never construct a new route. */
function externalKey(string $isin): string {
    return 'market-v1:'.hash('sha256','route:'.canonical([
        'asset'=>'isin:'.$isin,'provider'=>'boerse_frankfurt_api','venue'=>'boerse_frankfurt','currency'=>'EUR',
        'quote_variant'=>null,'series'=>'snapshot','kind'=>'market_quote',
        'external'=>['isin'=>$isin,'venue'=>'boerse_frankfurt']]));
}
function binding(array $r,string $isin,bool $published=false): array {
    checked(preg_match('/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/D',$isin)===1&&$r['isin']===$isin&&$r['asset_status']==='active');
    foreach(['asset_id','source_id','route_id','route_revision'] as $k)checked(is_string($r[$k])&&preg_match('/^[1-9][0-9]*$/D',$r[$k])===1);
    checked($r['route_type']==='quote'&&$r['priority']==='0'&&in_array($r['enabled'],['0','1'],true));
    if(!$published||$r['source_key']==='provider:boerse_frankfurt_api')
        checked($r['source_key']==='provider:boerse_frankfurt_api'&&$r['external_key']===externalKey($isin));
    else checked(preg_match('/^provider:[a-z0-9_]+$/D',$r['source_key'])===1
        &&preg_match('/^market-v1:[a-f0-9]{64}$/D',$r['external_key'])===1);
    $physical=$r+['id'=>$r['route_id']];
    \Mosa2\QuoteSelection\route($physical,unitCatalog());
    checked($r['source_enabled']==='1'&&$r['source_type']==='market_data');
    $unit=\Mosa2\QuoteSelection\unit(unitCatalog(),$r['quote_unit_key'],$r['quote_unit_version']);
    foreach(['status','monetary_currency_code','dimension_key','base_unit_key','base_unit_version','scale_numerator','scale_denominator'] as $i=>$key){
        $column=['unit_status','unit_currency','unit_dimension','unit_base','unit_base_version','unit_scale_numerator','unit_scale_denominator'][$i];
        checked($r[$column]===$unit[$key]);
    }
    return $r;
}
function sourceDetails(string $source): array {
    if(preg_match('/^provider:(mifir|euronext|nasdaq|lseg)_([a-z0-9]{4})_(quote|trade)_[a-z]{3}$/D',$source,$match))
        return ['venue'=>(['lseg'=>'London Stock Exchange','euronext'=>'Euronext','nasdaq'=>'Nasdaq','mifir'=>'Deutsche Börse'][$match[1]]).' · '.strtoupper($match[2]),
            'quote_type'=>$match[3]==='quote'?'Mid (Geld/Brief, verzögert)':'Letzter Handel (verzögert)'];
    return match($source){
        'provider:boerse_frankfurt_api'=>['venue'=>'Börse Frankfurt · XFRA','quote_type'=>'Letzter Handel'],
        'provider:tradegate_bsx_mid'=>['venue'=>'Tradegate BSX','quote_type'=>'Mid (Geld/Brief)'],
        'provider:lang_schwarz'=>['venue'=>'Lang & Schwarz · TradeCenter','quote_type'=>'Mid (Geld/Brief)'],
        'provider:tradegate_bsx'=>['venue'=>'Tradegate BSX','quote_type'=>'Mid (Geld/Brief)'],
        'provider:gettex_mund_delayed'=>['venue'=>'gettex · MUND','quote_type'=>'Letzter Handel (verzögert)'],
        default=>['venue'=>'—','quote_type'=>'Gespeicherter Kurs'],
    };
}
function scopeSql(): string {
    return "SELECT /*+ MAX_EXECUTION_TIME(1500) */ i.normalized_value AS isin,a.entity_id AS asset_id,a.asset_class,a.status AS asset_status,
        s.id AS source_id,s.source_key,s.display_name AS source_name,s.enabled AS source_enabled,s.source_type,r.id AS route_id,r.route_revision,r.route_type,r.external_key,r.priority,r.enabled,
        r.unit_contract_version,r.quote_unit_key,r.quote_unit_version,r.quantity_basis_unit_key,r.quantity_basis_unit_version,r.quantity_basis_amount,r.volume_unit_key,r.volume_unit_version,
        u.status AS unit_status,u.monetary_currency_code AS unit_currency,u.dimension_key AS unit_dimension,u.base_unit_key AS unit_base,u.base_unit_version AS unit_base_version,
        u.scale_numerator AS unit_scale_numerator,u.scale_denominator AS unit_scale_denominator
        FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
        JOIN m2_sources s ON s.source_key='provider:boerse_frankfurt_api'
        JOIN m2_asset_source_routes r ON r.asset_id=a.entity_id AND r.source_id=s.id AND r.route_type='quote'
        LEFT JOIN m2_units u ON u.unit_key=r.quote_unit_key AND u.unit_version=r.quote_unit_version AND u.unit_contract_version=r.unit_contract_version
        WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.scope_key='' AND i.valid_to IS NULL
        ORDER BY r.route_revision DESC LIMIT 2";
}

/** Publication starts only from an explicitly projected Current row, never the registry. */
function publishedSql(bool $after=false): string {
    $sql=scopeSql();
    $select=substr($sql,0,strpos($sql,'FROM m2_asset_identifiers'));
    $select=str_replace('a.asset_class,','a.asset_class,a.display_name,e.status AS entity_status,',$select);
    return $select."FROM m2_market_current c
        LEFT JOIN m2_assets a ON a.entity_id=c.asset_id
        LEFT JOIN m2_entities e ON e.id=a.entity_id AND e.entity_type='asset'
        LEFT JOIN m2_asset_identifiers i ON i.asset_id=a.entity_id AND i.identifier_type='isin' AND i.scope_key='' AND i.is_primary=1 AND i.valid_to IS NULL
        LEFT JOIN m2_sources s ON s.id=c.source_id
        LEFT JOIN m2_asset_source_routes r ON r.id=c.route_id AND r.asset_id=c.asset_id AND r.source_id=c.source_id
        LEFT JOIN m2_units u ON u.unit_key=r.quote_unit_key AND u.unit_version=r.quote_unit_version AND u.unit_contract_version=r.unit_contract_version
        WHERE NOT (a.status <=> 'archived' AND e.status <=> 'archived')
        ".($after?"AND c.asset_id > ?":"")." ORDER BY c.asset_id LIMIT 11";
}
function readTransaction(\PDO $p,callable $reader): mixed {
    $p->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    $p->exec('SET SESSION TRANSACTION READ ONLY');checked($p->beginTransaction()&&$p->inTransaction());
    try {
        checked((string)$p->query('SELECT @@session.transaction_read_only')->fetchColumn()==='1');
        return $reader();
    }finally{if($p->inTransaction())$p->rollBack();}
}
