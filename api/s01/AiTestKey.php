<?php
declare(strict_types=1);
namespace M2\S01;

// Only the externally confirmed association can seed or clear this record.
// No session ID, browser secret, PIN, login state or assertion is shared.
final class AiTestKey {
    private const APPROVED='c2fc5fb9ea896bbe499f96ad3ca160d8fff072f0b508c9f03ba78a7e4916a4de';

    public static function owner(): bool {
        $key=$_SESSION['key']??null;
        $binding=$_SESSION['aiBinding']??null;
        if (!isset($key['id'],$key['pem']) || !is_string($binding) || strlen($binding)!==32) return false;
        $pinned=self::APPROVED;
        if (PHP_SAPI==='cli-server' && getenv('S01_CI')==='1') $pinned=$_SESSION['ciApproved']??'';
        return hash_equals($pinned,hash_hmac('sha256',serialize([$key['id'],$key['pem']]),$binding));
    }

    private static function path(): string {
        $root=realpath(sys_get_temp_dir());
        if (!$root || str_starts_with($root.'/',dirname(__DIR__,2).'/')) throw new \RuntimeException();
        $dir=$root.'/m2-ai-'.hash('sha256',__DIR__.self::APPROVED);
        if (!is_dir($dir)) @mkdir($dir,0700);
        clearstatcache(true,$dir);
        if (is_link($dir) || !is_dir($dir) || (fileperms($dir)&0077)!==0 ||
            fileowner($dir)!==getmyuid()) throw new \RuntimeException();
        return $dir.'/test-key.json';
    }

    // One lock for public-key lookup, assertion counter update and revocation.
    private static function transact(callable $change): mixed {
        $file=self::path();
        $lock=fopen($file.'.lock','c');
        if (!$lock || !flock($lock,LOCK_EX)) throw new \RuntimeException();
        try {
            clearstatcache(true,$file);
            $record=null;
            if (is_file($file)) {
                if (is_link($file)) throw new \RuntimeException();
                $record=json_decode(file_get_contents($file),true,5,JSON_THROW_ON_ERROR);
                if (($record['end']??0)<=time()) {
                    if (!unlink($file)) throw new \RuntimeException();
                    $record=null;
                }
            }
            $old=$record;
            $result=$change($record);
            if ($record!==$old) {
                if ($record===null) {
                    if (!unlink($file)) throw new \RuntimeException();
                } else {
                    $encoded=json_encode($record,JSON_THROW_ON_ERROR);
                    $tmp=$file.'.'.bin2hex(random_bytes(12));
                    try {
                        if (file_put_contents($tmp,$encoded)!==strlen($encoded) ||
                            !chmod($tmp,0600) || !rename($tmp,$file)) throw new \RuntimeException();
                    } finally { if (is_file($tmp)) unlink($tmp); }
                }
            }
            return $result;
        } finally { flock($lock,LOCK_UN); fclose($lock); }
    }

    public static function prepare(): bool {
        if (!self::owner() || ($_SESSION['end']??0)<=time()) return false;
        return self::transact(static function (&$record) {
            $key=$_SESSION['key'];
            $id=base64_encode($key['id']);
            if ($record===null) {
                $record=['id'=>$id,'pem'=>$key['pem'],'count'=>$key['count'],
                         'end'=>$_SESSION['end'],'generation'=>bin2hex(random_bytes(16))];
            }
            if ($record['id']!==$id || $record['pem']!==$key['pem'] || $record['end']!==$_SESSION['end']) return false;
            if (($key['count']??0)>($record['count']??0)) $record['count']=$key['count'];
            return true;
        });
    }

    public static function revoke(): void {
        if (!self::owner()) return;
        self::transact(static function (&$record) { $record=null; });
    }

    public static function read(): array {
        return self::transact(static function ($record) {
            if (!$record) throw new \RuntimeException();
            $record['id']=base64_decode($record['id'],true);
            if (!$record['id']) throw new \RuntimeException();
            return $record;
        });
    }

    public static function commit(array $key, ?int $counter): int {
        return self::transact(static function (&$record) use ($key,$counter) {
            if (!$record || $record['generation']!==$key['generation'] ||
                $record['count']!==$key['count'] || $record['end']<=time()) throw new \RuntimeException();
            $record['count']=$counter;
            if (self::owner()) $_SESSION['key']['count']=$counter;
            return $record['end']-time();
        });
    }
}
