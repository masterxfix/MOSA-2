<?php
declare(strict_types=1);
require __DIR__.'/../scripts/market_collector/nasdaq_monthly.php';
use function Mosa2\NasdaqMonthly\{workbook,symbols,collect};

function ok($result): void { if (!$result) throw new RuntimeException('Unexpected Nasdaq monthly result'); }
function sample($path, $series, $ticker, $amount): void {
    $z = new ZipArchive();
    ok($z->open($path, ZipArchive::CREATE|ZipArchive::OVERWRITE) === true);
    $z->addFromString('xl/sharedStrings.xml', '<sst><si><t>Issue</t></si><si><t>NASDAQ Matched Volume</t></si><si><t>'.$ticker.'</t></si></sst>');
    $sheets=$rels='';
    foreach (\Mosa2\NasdaqMonthly\SERIES[$series] as $i=>$sheet) {
        $id=$i+1;
        $sheets.='<sheet name="'.$sheet.'" r:id="rId'.$id.'"/>';
        $rels.='<Relationship Id="rId'.$id.'" Target="worksheets/sheet'.$id.'.xml"/>';
        $z->addFromString('xl/worksheets/sheet'.$id.'.xml','<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
            .($i===0?'<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>'.$amount.'</v></c><c r="C2"><v>123456</v></c></row>':'').'</sheetData></worksheet>');
    }
    $z->addFromString('xl/workbook.xml','<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'.$sheets.'</sheets></workbook>');
    $z->addFromString('xl/_rels/workbook.xml.rels','<Relationships>'.$rels.'</Relationships>');
    $z->close();
}
$d=sys_get_temp_dir().DIRECTORY_SEPARATOR.'m2-month-'.bin2hex(random_bytes(5));
mkdir($d,0700);
try {
    $calls=0;
    $fetch=function($url,$path) use (&$calls) {
        $calls++;
        if (str_contains($url,'202611')) return false;
        $series=str_contains($url,'NASDAQ')?'NASDAQ':'Listed';
        sample($path,$series,'UNIT',0);
        return true;
    };
    $now=new DateTimeImmutable('2026-12-08T22:00:00Z');
    ok(collect($d,$now,$fetch)==='available' && $calls===4);
    ok(collect($d,$now,$fetch)==='cached' && $calls===4);
    $file=$d.'/nasdaq-monthly/NASDAQ202610.xlsx';
    ok(workbook($file,'NASDAQ','UNIT')===0.0 && workbook($file,'NASDAQ','MISSING')===null);
    $doc=['request'=>['idType'=>'ID_ISIN','idValue'=>'ISIN'],'mapping'=>['data'=>[['ticker'=>'UNIT','marketSector'=>'Equity','exchCode'=>'US']]]];
    ok(symbols($doc,'ISIN')===['UNIT'] && symbols($doc,'OTHER')===[]);
    $doc['mapping']['data'][]=['ticker'=>'OTHER','marketSector'=>'Equity','exchCode'=>'US'];
    ok(symbols($doc,'ISIN')===[]);
} finally {
    foreach(glob($d.'/nasdaq-monthly/*') as $file)unlink($file);
    rmdir($d.'/nasdaq-monthly');rmdir($d);
}
echo "Nasdaq monthly source, month fallback, scope and identity passed\n";
