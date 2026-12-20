<?php
ob_start();
require __DIR__.'/../api/baader_lab.php';
$data=json_decode(ob_get_clean(),true);
if(http_response_code()!==410||$data['code']!=='PROVIDER_RETIRED')throw new RuntimeException('Baader must remain retired');
