<?php
declare(strict_types=1);

namespace Mosa2\MarketSentiment;

/** The central collector is the only writer. A page request only reads its local snapshot. */
function snapshot(string $file, int $now, bool $withHistory = false): array
{
    $missing = ['status' => 'unavailable'];
    if (!is_file($file) || is_link($file)) return $missing;
    $raw = @file_get_contents($file, false, null, 0, 1048577);
    if ($raw === false || strlen($raw) > 1048576) return $missing;
    $store = json_decode($raw, true);
    if (($store['contract_version'] ?? null) !== 'm2_fear_greed_v1') return $missing;
    $value = $store['current']['value'] ?? null;
    $rating = $store['current']['rating'] ?? null;
    $asOf = $store['current']['source_as_of'] ?? '';
    $fetched = $store['current']['fetched_at'] ?? '';
    if ((!is_float($value) && !is_int($value)) || $value < 0 || $value > 100
        || !in_array($rating, ['Extreme Fear', 'Fear', 'Neutral', 'Greed', 'Extreme Greed'], true)
        || !is_string($asOf) || !is_string($fetched)) return $missing;
    $sourceTime = strtotime($asOf);
    $fetchTime = strtotime($fetched);
    if ($sourceTime === false || $fetchTime === false) return $missing;
    $stale = $now - $sourceTime > 129600 || $now - $fetchTime > 7200;
    $result = [
        'status' => !empty($store['last_error_code']) ? 'fetch_failed' : ($stale ? 'stale' : 'current'),
        'value' => $value, 'rating' => $rating, 'source_as_of' => $asOf,
    ];
    if ($withHistory) {
        $result['history'] = [];
        foreach ($store['history'] ?? [] as $point) {
            $date = $point['fetched_at'] ?? null;
            $score = $point['value'] ?? null;
            if (is_string($date) && strtotime($date) !== false &&
                (is_int($score) || is_float($score)) && $score >= 0 && $score <= 100) {
                $result['history'][] = [strtotime($date), $score];
            }
        }
    }
    return $result;
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
        http_response_code(405);
        header('Allow: GET');
        exit;
    }
    echo json_encode(snapshot(dirname(__DIR__, 2).'/private/mosa2-collector/periodic/state/m2_fear_greed.json', time(),
        ($_GET['history'] ?? null) === '1'), JSON_THROW_ON_ERROR);
}
