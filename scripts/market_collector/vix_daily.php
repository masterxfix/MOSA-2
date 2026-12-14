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

// Tallac free historical minute quotes. Only the private periodic job holds the key.
// https://www.tallacoptions.com/Apis — quote times are US market clock times.
function minutePoints(array $rows, string $date, int $now): array
{
    $zone = new \DateTimeZone('America/New_York');
    $points = [];
    if (!array_is_list($rows) || count($rows) > 1440) return [];
    foreach ($rows as $row) {
        $clock = $row['Time'] ?? null;
        $value = $row['Last'] ?? null;
        if (!is_string($clock) || !preg_match('/^\d\d:[0-5]\d:00$/D', $clock)
            || $clock < '09:30:00' || $clock > '16:15:00'
            || (!is_float($value) && !is_int($value)) || !is_finite($value) || $value <= 0) continue;
        $stamp = new \DateTimeImmutable("$date $clock", $zone);
        $t = $stamp->getTimestamp();
        if ($t > $now || $stamp->format('Y-m-d') !== $date || $stamp->format('N') > 5) continue;
        if (isset($points[$t]) && $points[$t] !== (float)$value) return [];
        $points[$t] = (float)$value;
    }
    ksort($points, SORT_NUMERIC);
    return array_map(null, array_keys($points), array_values($points));
}

function requestJson(string $path): array
{
    $client = curl_init('https://www.tallacoptions.com/api/'.$path);
    $body = '';
    $caption = '';
    curl_setopt_array($client, [
        CURLOPT_CONNECTTIMEOUT => 2, CURLOPT_TIMEOUT => 4, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_HEADERFUNCTION => static function ($client, string $line) use (&$caption): int {
            if (stripos($line, 'Caption:') === 0) $caption = trim(substr($line, 8));
            return strlen($line);
        },
        CURLOPT_HTTPHEADER => ['Accept: application/json'],
        CURLOPT_WRITEFUNCTION => static function ($client, string $chunk) use (&$body): int {
            if (strlen($body) + strlen($chunk) > 262144) return 0;
            $body .= $chunk;
            return strlen($chunk);
        },
    ]);
    if (!curl_exec($client) || curl_getinfo($client, CURLINFO_RESPONSE_CODE) !== 200) {
        throw new \RuntimeException('minute_transport');
    }
    if (str_starts_with($path, 'intraday/')) {
        $date = explode('/', $path)[3];
        if (!preg_match('/\bVIX\b/i', $caption) || !str_contains($caption, $date)) {
            throw new \RuntimeException('minute_identity');
        }
    }
    return json_decode($body, true, 12, JSON_THROW_ON_ERROR);
}

function collectMinutes(string $state, string $key, int $now, ?callable $get = null): string
{
    $get ??= requestJson(...);
    $guid = '/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iD';
    if (!preg_match($guid, $key)) return 'not_configured';
    $file = $state.'/m2_vix_minutes.json';
    $attempt = $state.'/m2_vix_minutes.attempt';
    $local = (new \DateTimeImmutable('@'.$now))->setTimezone(new \DateTimeZone('America/New_York'));
    $inSession = $local->format('N') <= 5 && $local->format('H:i') >= '09:30';
    $daily = \Mosa2\MarketVix\snapshot($state.'/m2_vix_daily.csv', false);
    $latest = substr($daily['source_as_of'] ?? '', 0, 10);
    $today = $local->format('Y-m-d');
    $old = \Mosa2\MarketVix\minutes($file, $now);
    $last = $old['key'] ?? '';
    clearstatcache(true, $attempt);
    $lastAttempt = is_file($attempt) ? filemtime($attempt) : 0;
    $interval = $inSession && $local->format('H:i') < '17:30' ? 300 : 3600;
    if ($lastAttempt > $now - $interval) return 'not_due';
    // One session per attempt (token + history, max. three requests per minute).
    // If today's minutes were unavailable, try the latest confirmed date once next.
    $date = $inSession ? $today : $latest;
    if ($latest && $last < $latest && $latest < $today && $lastAttempt
        && file_get_contents($attempt, false, null, 0, 11) === $today) {
        $date = $latest;
    }
    if (!$date || $date < $last || $date > $today) return 'not_due';
    if ($last === $date && $date < $today) {
        $lastTime = (new \DateTimeImmutable('@'.$old['points'][array_key_last($old['points'])][0]))
            ->setTimezone($local->getTimezone());
        if ($lastTime->format('H:i') === '16:15' && count($old['points']) >= 405) return 'not_due';
    }
    if (file_put_contents($attempt, $date, LOCK_EX) !== 10 || !touch($attempt, $now)) {
        throw new \RuntimeException('minute_attempt');
    }
    $token = $get('tokens/generate/'.$key)['Key'] ?? '';
    if (!is_string($token) || !preg_match($guid, $token)) return 'unavailable';
    $points = minutePoints($get('intraday/quotes/VIX/'.$date.'/60/'.$token), $date, $now);
    if (!$points) return 'unavailable';
    if ($last === $date) {
        $byTime = array_column(array_merge($old['points'], $points), 1, 0);
        ksort($byTime, SORT_NUMERIC);
        $points = array_map(null, array_keys($byTime), array_values($byTime));
    }
    $json = json_encode(['key'=>$date, 'points'=>$points, 'fetched'=>$now], JSON_THROW_ON_ERROR);
    $stage = tempnam($state, '.minutes-');
    if (!$stage) throw new \RuntimeException('minute_stage');
    try {
        if (dirname($stage) !== realpath($state) || file_put_contents($stage, $json) !== strlen($json) || !rename($stage, $file)) {
            throw new \RuntimeException('minute_publish');
        }
        return 'stored';
    } finally {
        if (is_file($stage)) unlink($stage);
    }
}

// Feargreedflow publishes a VIX reading with its own timestamp, separate from the sentiment score.
function storeReading(string $state, array $response, int $now): string
{
    $item = $response['indicators']['market_volatility_vix'] ?? null;
    $dates = $item['dates'] ?? null;
    $values = $item['values'] ?? null;
    $milliseconds = $item['asOf'] ?? null;
    if (!is_int($milliseconds) || !is_array($dates) || !array_is_list($dates) || !$dates ||
        count($dates)>5000 || !is_array($values) || !array_is_list($values) || count($values)!==count($dates)) return 'invalid';
    $stamp = intdiv($milliseconds,1000);
    $tz = new \DateTimeZone('America/New_York');
    $date = (new \DateTimeImmutable('@'.$stamp))->setTimezone($tz);
    $key = $date->format('Y-m-d');
    $value = end($values);
    if ($stamp>$now || $now-$stamp>10800 || end($dates)!==$key || $date->format('N')>5 ||
        $date->format('H:i')<'09:30' || $date->format('H:i')>'16:15') return 'outside_session';
    if ((!is_int($value) && !is_float($value)) || !is_finite($value) || $value<=0 || $value>500) return 'invalid';
    $file = $state.'/m2_vix_readings.json';
    $old = \Mosa2\MarketVix\minutes($file,$now,true);
    $points = $old['points'] ?? [];
    if ($points && end($points)[0]>$stamp) return 'older';
    if (($old['key']??null)!==$key) $points=[];
    $repeat=$points && end($points)[0]===$stamp;
    if ($repeat && (float)end($points)[1]!== (float)$value) return 'conflict';
    if (!$repeat) $points[]=[$stamp,$value];
    $json=json_encode(['key'=>$key,'points'=>$points,'fetched'=>$now,'source'=>'Feargreedflow'],JSON_THROW_ON_ERROR);
    $tmp=tempnam($state,'.vix-reading-');
    if (!$tmp) return 'write_failed';
    try {
        if (dirname($tmp)!==realpath($state) || file_put_contents($tmp,$json)!==strlen($json)
            || !\Mosa2\MarketVix\minutes($tmp,$now,true) || !rename($tmp,$file)) return 'write_failed';
        return $repeat ? 'unchanged' : 'stored';
    } finally { if (is_file($tmp)) unlink($tmp); }
}
