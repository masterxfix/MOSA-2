<?php
declare(strict_types=1);
namespace Mosa2\NasdaqMonthly;
require_once dirname(__DIR__,2).'/api/nasdaq_monthly.php';

use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;

/** Fetch a bounded, unaltered private copy. Missing reports may be HTML or redirect to Nasdaq's error page. */
function download(string $url, string $target): bool {
    $handle = curl_init($url);
    $out = fopen($target, 'wb');
    try {
        $size = 0;
        curl_setopt_array($handle, [CURLOPT_CONNECTTIMEOUT=>3, CURLOPT_TIMEOUT=>10, CURLOPT_FOLLOWLOCATION=>false,
            CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS, CURLOPT_USERAGENT=>'MOSA2/1.0 private monthly statistics',
            CURLOPT_WRITEFUNCTION=>static function($ch, string $chunk) use ($out, &$size): int {
                $size += strlen($chunk);
                return $size <= FILE_LIMIT ? fwrite($out, $chunk) : 0;
            }]);
        $ok = curl_exec($handle);
        $code = curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        if ($ok === false) throw new RuntimeException('nasdaq_transport');
        if (in_array($code, [404, 410], true)) return false;
        if ($code >= 300 && $code < 400 && str_contains(strtolower((string)curl_getinfo($handle, CURLINFO_REDIRECT_URL)), 'id=http404')) return false;
        if ($code !== 200) throw new RuntimeException('nasdaq_http_'.$code);
        return true;
    } finally { fclose($out); }
}

function collect(string $state, ?DateTimeImmutable $now=null, ?callable $fetch=null): string {
    $now = ($now ?? new DateTimeImmutable())->setTimezone(new DateTimeZone('America/New_York'));
    $folder = $state.'/nasdaq-monthly';
    if (!is_dir($folder) && !mkdir($folder, 0700)) throw new RuntimeException('nasdaq_directory');
    $today = $now->format('Y-m-d');
    $checkpoint = $folder.'/attempt';
    if (is_file($checkpoint) && trim((string)file_get_contents($checkpoint)) === $today) return 'cached';
    if (file_put_contents($checkpoint, $today, LOCK_EX) !== strlen($today)) throw new RuntimeException('nasdaq_checkpoint');
    $manifestFile = $folder.'/current.json';
    $manifest = is_file($manifestFile) ? json_decode(file_get_contents($manifestFile),true,8,JSON_THROW_ON_ERROR) : [];
    $first = $now->modify('first day of this month');
    $error = null;
    foreach (SERIES as $series => $_) {
        try {
            for ($n=1; $n<=3; $n++) {
                $month = $first->modify("-$n months")->format('Ym');
                $path = $folder.'/'.$series.$month.'.xlsx';
                if (is_file($path)) { $manifest[$series]=$month; break; }
                if (($manifest[$series] ?? '') > $month) break;
                $temp = tempnam($folder, '.report-');
                try {
                    $loaded = ($fetch ?? __NAMESPACE__.'\\download')(url($series,$month), $temp);
                    if (!$loaded) continue;
                    workbook($temp, $series, null);
                    if (!rename($temp, $path)) throw new RuntimeException('nasdaq_save');
                    $manifest[$series]=$month;
                    break;
                } finally { if (is_file($temp)) unlink($temp); }
            }
        } catch (\Throwable $e) { $error = $e; }
    }
    if ($manifest) {
        $temp=tempnam($folder,'.manifest-');
        try {
            $json=json_encode($manifest, JSON_THROW_ON_ERROR);
            if (file_put_contents($temp,$json)!==strlen($json) || !rename($temp,$manifestFile)) throw new RuntimeException('nasdaq_manifest');
        } finally { if (is_file($temp)) unlink($temp); }
    }
    if ($error !== null) throw $error;
    return $manifest ? 'available' : 'unpublished';
}
