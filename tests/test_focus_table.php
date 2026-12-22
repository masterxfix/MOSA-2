<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit;
require_once __DIR__.'/../api/market_focus_table.php';
use Mosa2\FocusTable\Reader;
use function Mosa2\FocusTable\tableData;
$db=new Reader('sqlite::memory:','','');
if($db->query('SELECT 1')->fetchColumn()!==1 || $db->meter->ns<=0)throw new RuntimeException('query');
$before=$db->meter->ns;
$stmt=$db->prepare('SELECT ?');
if($db->meter->ns<=$before)throw new RuntimeException('prepare');
$before=$db->meter->ns;
$stmt->execute(['test']);
if($stmt->fetchColumn()!=='test' || $db->meter->ns<=$before)throw new RuntimeException('execute');
$input=['items'=>[], 'portfolio_day'=>['positions'=>(object)['AAA'=>['daily_return'=>0.02,'weight'=>0.5,'daily_eur'=>10]],'watch_returns'=>(object)['BBB'=>-0.01],'total'=>1]];
$output=tableData($input);
if((array)$output['portfolio_day']['positions']!==['AAA'=>['daily_return'=>0.02]] ||
   $output['portfolio_day']['watch_returns']->BBB!==-0.01 || count($output['portfolio_day'])!==2)throw new RuntimeException('returns');
echo "PASS time reader, statements, daily return scope\n";
