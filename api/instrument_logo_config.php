<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

// Brandfetch Logo API browser client ID. Never expose a Brand API key here.
$clientId = getenv('M2_BRANDFETCH_LOGO_CLIENT_ID');
echo json_encode([
    'client_id' => is_string($clientId) && preg_match('/^[A-Za-z0-9_-]{6,200}$/D', $clientId)
        ? $clientId
        : null,
], JSON_THROW_ON_ERROR);
