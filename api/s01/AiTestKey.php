<?php
declare(strict_types=1);
namespace M2\S01;

// Personal AI registration is independent of the disposable S01 session.
final class AiTestKey {
    // Public, non-bearer commitment, approved out of band after matching the owner.
    private const APPROVED='3b50f5b4f0a6e83a6456895cec7dfbc60032136e05a6a2599603c8157c68adf6';

    private static function test(): bool {
        return PHP_SAPI==='cli-server' && getenv('S01_CI')==='1';
    }
    public static function account(): string {
        if (self::test()) return hash('sha256','ci');
        require_once dirname(__DIR__).'/nova_chat_store.php';
        if (!\Mosa2\NovaChat\trustedChatRoute($_SERVER,false)) throw new \RuntimeException();
        return hash('sha256',$_SERVER['REMOTE_USER']);
    }
    public static function reference(): string {
        $key=$_SESSION['key']??null;
        if (!isset($key['id'],$key['pem']) || ($_SESSION['end']??0)<=time() ||
            ($_SESSION['tapUntil']??0)<=time()) throw new \RuntimeException();
        $binding=$_SESSION['aiBinding']??=random_bytes(32);
        return hash_hmac('sha256',serialize([self::account(),$key['id'],$key['pem']]),$binding);
    }
    public static function owner(): bool {
        $pinned=self::test()?($_SESSION['ciApproved']??''):self::APPROVED;
        return $pinned!=='' && hash_equals($pinned,hash('sha256',self::reference()));
    }

    private static function path(): string {
        $root=self::test()?sys_get_temp_dir():dirname(__DIR__,3);
        $dir=$root.'/mosa2-ai-'.(self::test()?'ci-'.getmypid():'private');
        if (!is_dir($dir)) @mkdir($dir,0700);
        clearstatcache(true,$dir);
        if (is_link($dir) || !is_dir($dir) || (fileperms($dir)&0077)!==0 ||
            fileowner($dir)!==getmyuid()) throw new \RuntimeException();
        return $dir.'/card.json';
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
                if (!is_array($record) || empty($record['reference'])) throw new \RuntimeException();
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
        if (!self::owner()) return false;
        return self::transact(static function (&$record) {
            $reference=self::reference();
            // No replacement. A revoked reference cannot be activated again.
            if ($record!==null && (isset($record['id']) || $record['reference']===$reference)) return false;
            $key=$_SESSION['key'];
            $record=['id'=>base64_encode($key['id']),'pem'=>$key['pem'],'count'=>$key['count'],
                'account'=>self::account(),'reference'=>$reference,'generation'=>bin2hex(random_bytes(16))];
            return true;
        });
    }

    public static function read(): array {
        return self::transact(static function ($record) {
            if (!isset($record['id'])) throw new \UnderflowException();
            $record['id']=base64_decode($record['id'],true);
            if (!$record['id']) throw new \RuntimeException();
            // Compatibility with NOVA's separate, single-use time limits. Never persist a login.
            $record['end']=time()+8*3600;
            return $record;
        });
    }

    public static function commit(array $key, ?int $counter, bool $revoke=false): int {
        return self::transact(static function (&$record) use ($key,$counter,$revoke) {
            if (!isset($record['id']) || $record['generation']!==$key['generation'] ||
                $record['count']!==$key['count'] || !hash_equals($record['account'],self::account()))
                throw new \RuntimeException();
            if ($revoke) {
                $record=['reference'=>$record['reference']];
                return 0;
            }
            $record['count']=$counter;
            return 8*3600;
        });
    }
}
