<?php
declare(strict_types=1);
namespace M2\S01;

// Isolated lab. No endpoint, enrollment, or production trust anchor.
// A trusted caller supplies the pinned device key, reader and verified credential.
// A browser must never configure them. One chain per locked PHP session.
final class Presence {
    private const TTL = 850_000_000; // ns, from issuance, never from receipt

    public static function revoke(array &$session): void {
        unset($session['presence']);
    }

    private static function issue(array &$p, int $now): void {
        $p['nonce'] = bin2hex(random_bytes(32));
        $p['issued'] = $now;
    }

    // Only after a fresh server-verified UV assertion and session rotation.
    public static function start(array &$session, string $credential, string $assertion): void {
        self::revoke($session);
        if (!isset($session['key']['id']) || !hash_equals($session['key']['id'], $credential)
            || ($session['until'] ?? 0) <= time() || strlen($assertion) !== 32) return;
        $p = ['card'=>hash('sha256',$credential),'assertion'=>bin2hex($assertion),
              'level'=>1,'chain'=>null];
        self::issue($p,hrtime(true));
        $session['presence'] = $p;
    }

    // Call before every protected response. Expired chains cannot be resumed.
    public static function level(array &$session): int {
        $base = ($session['until'] ?? 0) > time() && ($session['end'] ?? 0) > time()
            && isset($session['key']['id']) ? 1 : 0;
        $p = $session['presence'] ?? null;
        if (!$p) return $base;
        $now = hrtime(true);
        if (!$base || $now < $p['issued'] || $now >= ($p['validUntil'] ?? $p['issued']+self::TTL)
            || !hash_equals($p['card'],hash('sha256',$session['key']['id']))) {
            self::revoke($session);
            return $base;
        }
        return $p['level'];
    }

    public static function accept(array &$session, array $proof, string $publicKey, string $reader): bool {
        self::level($session);
        $p = $session['presence'] ?? null;
        // Consume on all outcomes, including malformed proofs and lost continuity.
        self::revoke($session);
        if (!$p || strlen($publicKey)!==SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES
            || !preg_match('/^[a-f0-9]{64}$/D',$reader)) return false;
        $route = $proof['route'] ?? null;
        $position = $proof['position'] ?? null;
        $level = match ([$route,$position]) {
            ['nfc','on_reader'] => 2,
            ['smart_card','inserted'] => 3,
            default => 0
        };
        $epoch = $proof['epoch'] ?? null;
        $sig = $proof['signature'] ?? null;
        if (!$level || !is_string($epoch) || !preg_match('/^[a-f0-9]{32}$/D',$epoch)
            || !is_string($sig) || !preg_match('/^[a-f0-9]{128}$/D',$sig)) return false;
        // The device must start a new epoch on any removal, reset, change or gap.
        $chain = [hash('sha256',$publicKey),$reader,$epoch,$route,$position];
        if ($p['chain']!==null && $chain!==$p['chain']) return false;
        $message = implode('|',['m2-s01-presence-v1',$p['nonce'],$p['card'],$p['assertion'],...$chain]);
        if (!sodium_crypto_sign_verify_detached(hex2bin($sig),$message,$publicKey)) return false;
        $now = hrtime(true);
        $expiry = $p['issued']+self::TTL;
        if ($now < $p['issued'] || $now >= $expiry || $now >= ($p['validUntil'] ?? $expiry)) return false;
        $p['chain']=$chain;
        $p['level']=$level;
        $p['validUntil']=$expiry;
        self::issue($p,$now);
        $session['presence']=$p;
        return self::level($session)===$level;
    }
}
