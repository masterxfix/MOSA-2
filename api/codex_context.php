<?php
declare(strict_types=1);

namespace Mosa2\CodexContext;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use RuntimeException;

require_once __DIR__.'/observations_read.php';

const VERSION = 'mosa2_codex_context_v1';

/**
 * Return only the published, user-visible market fields. Database identifiers,
 * evidence hashes and connection details never enter a Codex job.
 */
function marketItem(array $item): array
{
    $keys = ['name', 'isin', 'status', 'price', 'unit', 'currency', 'quote_type',
        'venue', 'market_at', 'observed_at'];
    return array_intersect_key($item, array_flip($keys));
}

function registeredItem(array $item): array
{
    return array_intersect_key($item, array_flip(['name', 'isin', 'asset_class']));
}

/**
 * Compatibility line for the current NOVA worker, which only forwards the
 * navigation array to its local inference process. The structured context is
 * still also sent as its own job field for updated workers.
 */
function navigationLine(array $context): string
{
    try {
        $json = json_encode($context, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (strlen($json) > 12000) throw new RuntimeException('context_limit');
        return 'Aktueller M2-Lesekontext (schreibgeschützt, keine Aktionen): '.$json;
    } catch (\Throwable) {
        return 'Aktueller M2-Lesekontext (schreibgeschützt): {"version":"'.VERSION.'","market":{"status":"unavailable"}}';
    }
}

/**
 * Build a bounded, read-only M2 snapshot for the separate Codex text run.
 * Failure is represented as unavailable context so chat transport remains
 * usable without turning a database error into a published exception.
 */
function read(): array
{
    $empty = ['status' => 'unavailable', 'registered_isins' => null, 'registered' => [], 'items' => []];
    try {
        $path = dirname(__DIR__, 2).'/mosa2-market-read-private/access.php';
        if (!is_file($path) || is_link($path) || (fileperms($path) & 0077) !== 0) {
            throw new RuntimeException('private_config');
        }
        $config = require $path;
        if (!is_array($config) || !is_string($config['dsn'] ?? null)
            || !is_string($config['user'] ?? null) || !is_string($config['password'] ?? null)
            || !is_int($config['stale_seconds'] ?? null)) {
            throw new RuntimeException('private_config');
        }
        $pdo = new PDO($config['dsn'], $config['user'], $config['password'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_TIMEOUT => 3,
        ]);
        unset($config['password']);
        $now = (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
        $data = \Mosa2\ObservationRead\read($pdo, $config, $now, true, true);
        $pdo = null;
        $registered = array_values(array_map(__NAMESPACE__.'\\registeredItem', $data['registered'] ?? []));
        $items = array_values(array_map(__NAMESPACE__.'\\marketItem', $data['items'] ?? []));
        return [
            'version' => VERSION,
            'as_of' => $data['as_of'] ?? $now.'Z',
            'market' => [
                'status' => 'ok',
                'registered_isins' => count($registered),
                'registered' => $registered,
                'items' => $items,
            ],
        ];
    } catch (\Throwable) {
        return ['version' => VERSION, 'market' => $empty];
    }
}
