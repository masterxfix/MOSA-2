<?php
declare(strict_types=1);
require_once __DIR__.'/../api/market_source_engine.php';
require_once __DIR__.'/../api/observations_read.php';
use function Mosa2\ObservationRead\isinFlagCountry;
foreach ([
    ['KYG4602S1057','Horizon Robotics','equity','KY'],
    ['KYG9830T1067','Xiaomi','equity','KY'],
    ['US46222L1089','IonQ','equity','US'],
    ['KYG4602S1058','Invalid','equity',null],
    ['KYG4602S1057','Example ADR','equity',null],
    ['KYG4602S1057','Fund','etf',null],
    ['XS0971721963','International','equity',null],
] as [$isin,$name,$asset_class,$expected]) {
    if (isinFlagCountry(compact('isin','name','asset_class')) !== $expected) throw new RuntimeException($name);
}
