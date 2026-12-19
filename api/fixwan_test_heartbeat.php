<?php
declare(strict_types=1);
namespace Mosa2\FixwanTest;

const RUN = 'm024a-58639fa7a2d3';
const MAX_BODY = 512;
const KINDS = [1=>'online', 2=>'simulated_gap', 3=>'recovered'];
const NORMAL_COUNT = 6;
const REPLAY_COUNT = 108;
const PROBES = ['lan', 'outside_a', 'outside_b'];

function privateFile(string $path): bool {
    return is_file($path) && !is_link($path) && (fileperms($path) & 0077) === 0;
}
function readJson(string $path): array {
    if (!privateFile($path)) throw new \RuntimeException('private_file');
    $raw = file_get_contents($path, false, null, 0, 16385);
    if ($raw === false || strlen($raw) > 16384) throw new \RuntimeException('read');
    $data = json_decode($raw, true, 16, JSON_THROW_ON_ERROR);
    if (!is_array($data)) throw new \RuntimeException('object');
    return $data;
}
function writeState(string $dir, array $state): void {
    $path = $dir.'/state.json';
    if (!privateFile($path)) throw new \RuntimeException('state_file');
    $tmp = tempnam($dir, '.state-');
    if ($tmp === false || dirname($tmp) !== $dir) throw new \RuntimeException('temp_file');
    try {
        $raw = json_encode($state, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
        if (!chmod($tmp, 0600) || file_put_contents($tmp, $raw) !== strlen($raw) || !rename($tmp, $path))
            throw new \RuntimeException('write');
    } finally {
        if (is_file($tmp)) unlink($tmp);
    }
}
function result(int $code, string $message): array {
    return [$code, ['status'=>$message]];
}
function handle(string $dir, string $method, bool $authenticated, string $body, int $now): array {
    if (!$authenticated) return result(403, 'server_auth_required');
    if (!in_array($method, ['GET','POST'], true)) return result(405, 'method');
    if ($method === 'POST' && strlen($body) > MAX_BODY) return result(413, 'body_limit');
    if (is_link($dir) || realpath($dir) !== $dir || !is_dir($dir) || (fileperms($dir)&0077)!==0)
        return result(410, 'test_inactive');
    try {
        $session = readJson($dir.'/session.json');
        if (($session['run']??null)!==RUN || !is_int($session['issued']??null) || !is_int($session['expires']??null)
            || $session['issued'] > $now+10 || $session['expires'] < $now || $session['expires']-$session['issued'] > 7200)
            return result(410, 'test_inactive');
        $mode=$session['mode']??'gap';
        if (!in_array($mode, ['normal','gap','replay'], true)) return result(410, 'test_inactive');
        $withProbes=$mode!=='gap';
        $limit=$mode==='replay' ? REPLAY_COUNT : ($withProbes ? NORMAL_COUNT : count(KINDS));
        $lockPath=$dir.'/state.lock';
        if (!privateFile($lockPath)) throw new \RuntimeException('lock_file');
        $lock=fopen($lockPath,'r+');
        if ($lock===false) throw new \RuntimeException('lock_open');
        try {
            if (!flock($lock, LOCK_EX|LOCK_NB)) return result(503,'busy');
            $state=readJson($dir.'/state.json');
            if (($state['run']??null)!==RUN || !is_array($state['events']??null) || count($state['events'])>$limit
                || ($withProbes && (!is_int($state['duplicates']??null) || $state['duplicates']<0)))
                throw new \RuntimeException('state');
            $events=$state['events'];
            $last=count($events)?$events[count($events)-1]:null;
            if ($method==='GET') return [200,['status'=>'test_active','run'=>RUN,
                'count'=>count($events),'last'=> $last, 'server_utc'=>$now, 'mode'=>$mode]];
            try {$data=json_decode($body,true,8,JSON_THROW_ON_ERROR);}
            catch (\JsonException $e) {return result(400,'invalid_json');}
            if (!is_array($data) || count($data)!==($withProbes ? 7 : 4) || ($data['run']??null)!==RUN
                || !is_int($data['seq']??null) || !is_int($data['observed_utc']??null)
                || $data['seq']<1 || $data['seq']>$limit
                || ($data['kind']??null)!==($withProbes ? $mode : KINDS[$data['seq']]))
                return result(400,'invalid_sample');
            $seq=$data['seq']; $sample=['seq'=>$seq,'kind'=>$data['kind'],'observed_utc'=>$data['observed_utc']];
            if ($withProbes) {
                foreach (PROBES as $probe) {
                    if (!is_bool($data[$probe]??null)) return result(400,'invalid_sample');
                    $sample[$probe]=$data[$probe];
                }
            }
            // Exact retries must never advance the cloud receipt time.
            if ($seq <= count($events)) {
                $old=$events[$seq-1];
                if ($old===($sample+['received_utc'=>$old['received_utc']])) {
                    if ($withProbes) {
                        $state['duplicates']++;
                        writeState($dir,$state);
                    }
                    return [200,['status'=>'duplicate','event'=>$old]];
                }
                return result(409,'sequence_conflict');
            }
            if ($seq!==count($events)+1 ||
                ($withProbes && ($sample['observed_utc']<$session['issued']-2 ||
                    ($last!==null && $sample['observed_utc']<=$last['observed_utc']))) ||
                $sample['observed_utc'] < $session['issued']-60 || $sample['observed_utc'] > $now+10 ||
                ($last!==null && $sample['observed_utc'] < $last['observed_utc']))
                return result(409,'sequence_or_time');
            $sample['received_utc']=$now;
            $state['events'][]=$sample;
            writeState($dir,$state);
            return [201,['status'=>'accepted','event'=>$sample]];
        } finally {flock($lock, LOCK_UN); fclose($lock);}
    } catch (\Throwable $e) {
        return result(503,'test_storage_unavailable');
    }
}
function serve(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    $method=$_SERVER['REQUEST_METHOD']??'';
    $body='';
    // Only the server-established authenticated identity, never an arbitrary client header.
    $auth=isset($_SERVER['REMOTE_USER']) && is_string($_SERVER['REMOTE_USER']) && $_SERVER['REMOTE_USER']!=='';
    if (!$auth) [$code,$data]=result(403,'server_auth_required');
    elseif ($method==='POST' && strtolower(trim(explode(';',$_SERVER['CONTENT_TYPE']??'')[0]))!=='application/json')
        [$code,$data]=result(415,'content_type');
    else {
        if ($method==='POST') {
            $body=file_get_contents('php://input',false,null,0,MAX_BODY+1);
            if ($body===false) $body='';
        }
        [$code,$data]=handle(dirname(__DIR__,2).'/mosa2-fixwan-test-'.RUN.'-private', $method,$auth,$body,time());
    }
    if ($code===405) header('Allow: GET, POST');
    http_response_code($code);
    echo json_encode($data,JSON_THROW_ON_ERROR);
}
if (PHP_SAPI !== 'cli') serve();
