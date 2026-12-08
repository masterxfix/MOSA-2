<?php
declare(strict_types=1);
namespace Mosa2\NasdaqMonthly;

use PDO;
use RuntimeException;
use ZipArchive;

const SOURCE = 'https://www.nasdaqtrader.com/content/marketstatistics/marketshare/';
const SERIES = ['NASDAQ' => ['NASDAQ'], 'Listed' => ['NYSE', 'AMEX+Regionals']];
const FILE_LIMIT = 8388608;

function url(string $series, string $month): string {
    return SOURCE.substr($month, 0, 4).'/'.$series.$month.'.xlsx';
}

function symbols(array $doc, string $isin): array {
    if (($doc['request']['idType'] ?? '') !== 'ID_ISIN' || ($doc['request']['idValue'] ?? '') !== $isin) return [];
    $symbols = [];
    foreach ($doc['mapping']['data'] ?? [] as $listing) {
        $ticker = $listing['ticker'] ?? '';
        if (($listing['marketSector'] ?? '') !== 'Equity' || ($listing['exchCode'] ?? '') !== 'US'
            || !is_string($ticker) || !preg_match('/^[A-Z][A-Z0-9.\-]{0,11}$/D', $ticker)) continue;
        $symbols[$ticker] = true;
    }
    return count($symbols) === 1 ? array_keys($symbols) : [];
}

function member(ZipArchive $zip, string $name, int $limit): string {
    $stat = $zip->statName($name);
    if (!$stat || $stat['size'] < 1 || $stat['size'] > $limit) throw new RuntimeException('nasdaq_member');
    $xml = $zip->getFromName($name);
    if (!is_string($xml) || strlen($xml) !== $stat['size'] || str_contains($xml, '<!DOCTYPE'))
        throw new RuntimeException('nasdaq_xml');
    return $xml;
}

function xml(string $data): \SimpleXMLElement {
    $element = @simplexml_load_string($data, 'SimpleXMLElement', LIBXML_NONET);
    if ($element === false) throw new RuntimeException('nasdaq_xml');
    return $element;
}

/** Read the two verified columns of the original report. Header order and sheet identity are checked. */
function workbook(string $path, string $series, ?string $ticker): ?float {
    $zip = new ZipArchive();
    if ($zip->open($path, ZipArchive::RDONLY) !== true) throw new RuntimeException('nasdaq_archive');
    try {
        $strings = [];
        foreach (xml(member($zip, 'xl/sharedStrings.xml', 4194304))->si as $entry) $strings[] = (string)$entry->t;
        $indices = $ticker === null ? [] : array_keys($strings, $ticker, true);
        $targets = [];
        foreach (xml(member($zip, 'xl/_rels/workbook.xml.rels', 65536))->Relationship as $rel)
            $targets[(string)$rel['Id']] = (string)$rel['Target'];
        $sheets = [];
        foreach (xml(member($zip, 'xl/workbook.xml', 131072))->sheets->sheet as $sheet) {
            $id = (string)$sheet->attributes('http://schemas.openxmlformats.org/officeDocument/2006/relationships')['id'];
            $sheets[(string)$sheet['name']] = $targets[$id] ?? '';
        }
        if (array_keys($sheets) !== SERIES[$series]) throw new RuntimeException('nasdaq_sheets');
        $hits = [];
        foreach ($sheets as $target) {
            if (!preg_match('~^worksheets/sheet[0-9]+\.xml$~D', $target)) throw new RuntimeException('nasdaq_sheet');
            $sheet = member($zip, 'xl/'.$target, 16777216);
            if (!preg_match('~<row\b[^>]*\br="1"[^>]*>.*?</row>~s', $sheet, $match))
                throw new RuntimeException('nasdaq_header');
            $header = [];
            foreach (xml($match[0])->c as $cell) {
                if ((string)$cell['t'] === 's') $header[(string)$cell['r']] = trim(preg_replace('/\s+/', ' ', $strings[(int)$cell->v] ?? ''));
            }
            if (($header['A1'] ?? '') !== 'Issue' || ($header['B1'] ?? '') !== 'NASDAQ Matched Volume')
                throw new RuntimeException('nasdaq_columns');
            foreach ($indices as $index) {
                $pattern = '~<c\b(?=[^>]*\br="A(\d+)")(?=[^>]*\bt="s")[^>]*>\s*<v>'.$index.'</v>\s*</c>~';
                preg_match_all($pattern, $sheet, $found, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
                foreach ($found as [$cell, $row]) {
                    $start = $cell[1] + strlen($cell[0]);
                    $end = strpos($sheet, '</row>', $start);
                    if ($end === false || $end - $start > 32768) throw new RuntimeException('nasdaq_row');
                    $tail = xml('<row>'.substr($sheet, $start, $end - $start).'</row>');
                    foreach ($tail->c as $v) {
                        if ((string)$v['r'] !== 'B'.$row[0]) continue;
                        $n = (string)$v->v;
                        if (isset($v->f) || !in_array((string)$v['t'], ['', 'n'], true) || !is_numeric($n)
                            || !is_finite((float)$n) || (float)$n < 0 || (float)$n > 9007199254740991) throw new RuntimeException('nasdaq_volume');
                        $hits[] = (float)$n;
                    }
                }
            }
        }
        if (count($hits) > 1) throw new RuntimeException('nasdaq_ambiguous_symbol');
        return $hits[0] ?? null;
    } finally { $zip->close(); }
}

function detail(PDO $db, string $evidence, string $isin): ?array {
    require_once __DIR__.'/market_listing_hints.php';
    $symbols = \Mosa2\ListingHints\lookup($db, $evidence, [$isin], __NAMESPACE__.'\\symbols')[$isin] ?? [];
    if (count($symbols) !== 1) return null;
    $folder = dirname($evidence).'/nasdaq-monthly';
    $manifest = json_decode((string)@file_get_contents($folder.'/current.json'), true);
    if (!is_array($manifest)) return null;
    $hits = [];
    foreach (SERIES as $series => $_) {
        $month = $manifest[$series] ?? '';
        if (!is_string($month) || !preg_match('/^20\d{2}(0[1-9]|1[0-2])$/D', $month)) continue;
        $pieces = workbook($folder.'/'.$series.$month.'.xlsx', $series, $symbols[0]);
        if ($pieces !== null) $hits[] = ['mic'=>'XNAS','symbol'=>$symbols[0],'month'=>$month,
            'pieces'=>$pieces,'basis'=>'matched','source'=>url($series, $month)];
    }
    return count($hits) === 1 ? $hits[0] : null;
}
