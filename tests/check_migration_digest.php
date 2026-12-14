<?php
declare(strict_types=1);
// Only parse the checked-out bytes. No DB, DDL or credentials.
require_once __DIR__.'/../scripts/phase3k/unit_schema.php';
$root=__DIR__.'/../docs/database/migrations/';
$core=file_get_contents($root.'0001_core_asset_identity.sql');
\Mosa2\Phase2\contract($core);
\Mosa2\Phase2\contract(file_get_contents($root.'0002_market_current_history.sql'),
    \Mosa2\Phase3B\DIGEST,\Mosa2\Phase3B\MARKET);
\Mosa2\Phase3K\statements(file_get_contents($root.'0003_market_units.sql'));
foreach (glob($root.'*.sql') as $path) {
    if (str_contains(file_get_contents($path),"\r")) throw new RuntimeException('unexpected CR in '.basename($path));
}
try {
    \Mosa2\Phase2\contract(str_replace("\n","\r\n",$core));
    throw new RuntimeException('modified bytes accepted');
} catch (RuntimeException $error) {
    if ($error->getMessage()!=='migration_digest') throw $error;
}
echo "PASS migration_digest: 0001-0003 contracts, LF checkout and CRLF negative control\n";
