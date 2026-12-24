<?php
// CLI-only fixture in the isolated CI copy. Never published.
if (PHP_SAPI!=='cli-server' || getenv('NOVA_APPROVAL_CI')!=='1' || ($_SERVER['HTTP_HOST']??'')!=='localhost:8176') exit;
$_SERVER['HTTPS']='on';
$_SERVER['SERVER_NAME']='localhost:8176';
$_SERVER['REMOTE_USER']=($_SERVER['REQUEST_URI']==='/api/nova-transport/worker.php')?'mosa2-nova-worker':'fixture';
return false;
