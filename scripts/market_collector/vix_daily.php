<?php
declare(strict_types=1);

namespace Mosa2\VixCollector;

require_once dirname(__DIR__, 2).'/api/market_vix.php';

function collect(string $state): string
{
    $file = $state.'/m2_vix_daily.csv';
    $attempt = $state.'/m2_vix_daily.attempt';
    if (is_file($attempt) && filemtime($attempt) > time() - 3600) {
        return 'not_due';
    }
    if (!touch($attempt)) {
        throw new \RuntimeException('vix_attempt');
    }
    $stage = tempnam($state, '.vix-');
    if ($stage === false) {
        throw new \RuntimeException('vix_stage');
    }
    try {
        $stream = fopen($stage, 'wb');
        if (!$stream) {
            throw new \RuntimeException('vix_open');
        }
        try {
            $client = curl_init('https://cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv');
            $bytes = 0;
            curl_setopt_array($client, [
                CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 15,
                CURLOPT_WRITEFUNCTION => static function ($client, string $chunk) use ($stream, &$bytes): int {
                    $bytes += strlen($chunk);
                    return $bytes > 1048576 ? 0 : (int)fwrite($stream, $chunk);
                },
            ]);
            $ok = curl_exec($client);
            if (!$ok || curl_getinfo($client, CURLINFO_RESPONSE_CODE) !== 200) {
                throw new \RuntimeException('vix_transport');
            }
        } finally {
            fclose($stream);
        }
        $next = \Mosa2\MarketVix\snapshot($stage, false);
        $previous = \Mosa2\MarketVix\snapshot($file, false);
        if (!isset($next['source_as_of']) || $next['source_as_of'] < ($previous['source_as_of'] ?? '')
            || !rename($stage, $file)) {
            throw new \RuntimeException('vix_publication');
        }
        return 'stored';
    } finally {
        if (is_file($stage)) {
            unlink($stage);
        }
    }
}
