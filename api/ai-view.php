<?php
declare(strict_types=1);
// Only the static AI laboratory view is part of the ordinary personal M2 login.
require_once __DIR__.'/nova_chat_store.php';
header('Cache-Control: no-store, private, max-age=0');
header('Content-Type: text/html; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET' || !\Mosa2\NovaChat\trustedChatRoute($_SERVER, false)) {
    http_response_code(403);
    exit('Für diese Ansicht ist eine persönliche M2-Anmeldung erforderlich.');
}
define('M2_AI_PERSONAL_VIEW', true);
$view = require __DIR__.'/s01/ai-content.php';
if (PHP_SAPI !== 'cli') \Mosa2\NovaChat\personalActivity('access');
?>
<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>MOSA 2 · Nutzung und Kontingente</title>
  <link rel="stylesheet" href="/assets/css/main.css?v=e0eeb6e097fc">
  <link rel="stylesheet" href="/assets/css/ai-access.css?v=2">
  <script defer src="/assets/js/display_mode.js?v=2"></script>
</head>
<body class="ai-page ai-window">
<?= $view ?>
</body>
</html>
