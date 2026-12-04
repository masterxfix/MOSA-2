<?php
require __DIR__.'/../api/market_listing_hints.php';
use function Mosa2\ListingHints\venues;
$isin='NO0010081235';
function listing($code,$figi,$sector='Equity'){
    return ['marketSector'=>$sector,'exchCode'=>$code,'figi'=>$figi];
}
$doc=['request'=>['idType'=>'ID_ISIN','idValue'=>$isin],'mapping'=>['data'=>[
    listing('NO','BBG000C33229'),listing('NO','BBG000C33229'),
    listing('GR','BBG000R3X523'),listing('GF','BBG000R3X5W0'),
    listing('UN','invalid'),listing('GY','BBG000R3X5W0','Corp'),
]]];
if(array_column(venues($doc,$isin),'name')!==['Frankfurt','Oslo Børs']
    ||venues($doc,'DE000A0JBPG2')!==[])throw new RuntimeException('Listing hints');
echo "PASS deduplication, composite, sector, FIGI and ISIN binding\n";
