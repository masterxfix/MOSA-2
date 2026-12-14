<?php
declare(strict_types=1);

namespace Mosa2\MarketVix;

function snapshot(string $file, bool $withHistory): array
{
    $unavailable = ['status' => 'unavailable'];
    if (!is_file($file) || is_link($file)) {
        return $unavailable;
    }
    $size = filesize($file);
    if ($size === false || $size > 1048576) {
        return $unavailable;
    }
    $stream = fopen($file, 'rb');
    if ($stream === false) {
        return $unavailable;
    }
    $closes = [];
    $latestRange = null;
    $maxKey = 0;
    try {
        if (fgetcsv($stream, 1024, ',', '"', '') !== ['DATE', 'OPEN', 'HIGH', 'LOW', 'CLOSE']) {
            return $unavailable;
        }
        while (($row = fgetcsv($stream, 1024, ',', '"', '')) !== false) {
            if ($row === [null]) {
                continue;
            }
            $date = \DateTimeImmutable::createFromFormat('!m/d/Y', $row[0], new \DateTimeZone('America/New_York'));
            $close = $row[4] ?? null;
            if (count($row) !== 5 || !$date || $date->format('m/d/Y') !== $row[0]
                || !is_numeric($close) || !is_finite((float)$close) || (float)$close <= 0) {
                return $unavailable;
            }
            $key = $date->setTime(12, 0)->getTimestamp();
            if (isset($closes[$key]) && $closes[$key] !== (float)$close) {
                return $unavailable;
            }
            if ($withHistory && $key >= $maxKey) {
                $maxKey = $key;
                $latestRange = null;
                if (is_numeric($row[2]) && is_numeric($row[3]) && is_finite((float)$row[2])
                    && $row[3] > 0 && $row[3] <= $close && $close <= $row[2]) {
                    $latestRange = ['low'=>(float)$row[3], 'high'=>(float)$row[2]];
                }
            }
            $closes[$key] = (float)$close;
        }
    } finally {
        fclose($stream);
    }
    if (!$closes) {
        return $unavailable;
    }
    ksort($closes, SORT_NUMERIC);
    $last = array_key_last($closes);
    $latest = $closes[$last];
    $previous = array_slice($closes, -2, 1, true);
    $result = [
        'status' => time() - $last > 4 * 86400 ? 'stale' : 'current',
        'value' => $latest,
        'source_as_of' => gmdate(DATE_ATOM, $last),
        'change' => count($closes) > 1 ? $latest / reset($previous) - 1 : null,
    ];
    if ($withHistory) {
        $result['range'] = $latestRange;
        $result['history'] = [];
        foreach ($closes as $time => $close) {
            $result['history'][] = [$time, $close];
        }
    }
    return $result;
}

// Read only the bounded, normalized minute series. Never fetch a provider on page load.
function minutes(string $file, int $now, bool $readings=false): ?array
{
    if (!is_file($file) || is_link($file)) return null;
    $raw = @file_get_contents($file, false, null, 0, 32769);
    if (!$raw || strlen($raw) > 32768) return null;
    $data = json_decode($raw, true, 8);
    if ($readings && ($data['source']??null)!=='Feargreedflow') return null;
    $points = $data['points'] ?? null;
    $key = $data['key'] ?? null;
    $fetched = $data['fetched'] ?? null;
    if (!is_array($points) || !array_is_list($points) || !$points || count($points) > 406
        || !is_string($key) || !is_int($fetched) || $fetched > $now) return null;
    $zone = new \DateTimeZone('America/New_York');
    $previous = 0;
    foreach ($points as $pair) {
        if (!is_array($pair) || !array_is_list($pair) || count($pair) !== 2) return null;
        [$t, $v] = $pair;
        if (!is_int($t) || $t <= $previous || $t > $fetched || (!$readings && $t % 60 !== 0)
            || (!is_int($v) && !is_float($v)) || !is_finite($v) || $v <= 0) return null;
        $date = (new \DateTimeImmutable('@'.$t))->setTimezone($zone);
        if ($date->format('Y-m-d') !== $key || $date->format('N') > 5
            || $date->format('H:i') < '09:30' || $date->format('H:i') > '16:15') return null;
        $previous = $t;
    }
    return compact('key', 'points', 'fetched') + ($readings ? ['source'=>'Feargreedflow'] : []);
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
    $state = dirname(__DIR__, 2).'/private/mosa2-collector/periodic/state';
    $withHistory = ($_GET['history'] ?? null) === '1';
    $result = snapshot($state.'/m2_vix_daily.csv', $withHistory);
    if ($withHistory) {
        $series = minutes($state.'/m2_vix_minutes.json', time());
        $sample = minutes($state.'/m2_vix_readings.json', time(), true);
        if ($sample && (!$series || end($sample['points'])[0]>end($series['points'])[0])) $series=$sample;
        $result['intraday']=$series;
    }
    echo json_encode($result, JSON_THROW_ON_ERROR);
}
