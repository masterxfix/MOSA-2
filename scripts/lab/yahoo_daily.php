<?php
declare(strict_types=1);
namespace Mosa2\Lab\YahooDaily;

require_once dirname(__DIR__, 2).'/api/nasdaq_monthly.php';
use function Mosa2\NasdaqMonthly\symbols;

// Offline only. Coverage and values refer to this exact closed US listing session.
// "unavailable" requires confirmed absence across all primary sources.
function missingFields(array $target, array $mapping): array
{
    $isin = $target['isin'] ?? '';
    $date = $target['session_date'] ?? '';
    if (!is_string($isin) || !preg_match('/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/D', $isin)
        || !is_string($date) || !preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date)
        || ($target['scope'] ?? null) !== 'us_listing_daily'
        || ($target['closed'] ?? null) !== true
        || !in_array($target['exchange'] ?? null, ['NYQ', 'NMS', 'NGM', 'NCM'], true)
        || !is_array($target['values'] ?? null) || !is_array($target['coverage'] ?? null)
        || !is_array($mapping['mapping']['data'] ?? null)
        || symbols($mapping, $isin) !== [$target['symbol'] ?? null]) return [];
    $fields = [];
    foreach (['volume', 'close'] as $field) {
        if (($target['coverage'][$field] ?? null) === 'unavailable'
            && ($target['values'][$field] ?? null) === null) $fields[] = $field;
    }
    return $fields;
}

// Parse a supplied MOSA-style chart response. No transport, persistence or venue assignment.
function supplement(array $target, array $mapping, array $payload): array
{
    $fields = missingFields($target, $mapping);
    $chart = $payload['chart'] ?? null;
    if (!$fields || !is_array($chart) || !array_key_exists('error', $chart) || $chart['error'] !== null
        || !is_array($chart['result'] ?? null) || array_keys($chart['result']) !== [0]) return [];
    $row = $chart['result'][0];
    $meta = $row['meta'] ?? [];
    $times = $row['timestamp'] ?? null;
    $quotes = $row['indicators']['quote'] ?? null;
    if (($meta['symbol'] ?? null) !== $target['symbol']
        || ($meta['exchangeName'] ?? null) !== $target['exchange']
        || ($meta['instrumentType'] ?? null) !== 'EQUITY'
        || ($meta['currency'] ?? null) !== 'USD'
        || ($meta['dataGranularity'] ?? null) !== '1d'
        || ($meta['exchangeTimezoneName'] ?? null) !== 'America/New_York'
        || !is_array($times) || !array_is_list($times)
        || !is_array($quotes) || array_keys($quotes) !== [0]) return [];
    $zone = new \DateTimeZone($meta['exchangeTimezoneName']);
    $index = null;
    foreach ($times as $i => $time) {
        if (!is_int($time) || $time <= 0 || $time > 253402300799) return [];
        $local = (new \DateTimeImmutable('@'.$time))->setTimezone($zone);
        if ($local->format('Y-m-d') !== $target['session_date']) continue;
        if ($index !== null || (int)$local->format('N') > 5) return [];
        $index = $i;
    }
    if ($index === null) return [];
    $out = [];
    foreach ($fields as $field) {
        $series = $quotes[0][$field] ?? null;
        if (!is_array($series) || !array_is_list($series) || count($series) !== count($times)) continue;
        $value = $series[$index];
        if ($field === 'volume' ? !is_int($value) || $value < 0
            : !(is_int($value) || is_float($value)) || !is_finite($value) || $value <= 0) continue;
        $out[$field] = ['value' => $value, 'unit' => $field === 'volume' ? 'shares' : 'USD',
            'source' => 'yahoo_finance_chart', 'isin' => $target['isin'], 'symbol' => $meta['symbol'],
            'exchange' => $meta['exchangeName'], 'scope' => $target['scope'],
            'session_date' => $target['session_date'], 'bar_timestamp' => $times[$index]];
    }
    return $out;
}
