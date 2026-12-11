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
        $result['history'] = [];
        foreach ($closes as $time => $close) {
            $result['history'][] = [$time, $close];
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
    echo json_encode(snapshot(dirname(__DIR__, 2).'/private/mosa2-collector/periodic/state/m2_vix_daily.csv',
        ($_GET['history'] ?? null) === '1'), JSON_THROW_ON_ERROR);
}
