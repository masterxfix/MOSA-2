<?php
declare(strict_types=1);
// Retired 2026-12-20. Stale clients must never trigger an external request.
http_response_code(410);
header('Cache-Control: no-store');
header('Content-Type: application/json; charset=utf-8');
echo '{"status":"retired","code":"PROVIDER_RETIRED"}';
