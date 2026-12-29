<?php
declare(strict_types=1);
namespace Mosa2\Tickets;
use PDO;

const AREAS=['Marktdaten','Collector','Kursanbieter','Datenbank','WAN','Kapazität','NOVA','M2'];
const STATES=['Offen','In Analyse','Beobachtung','Geschlossen'];
const PEOPLE=['Frank','NOVA','ChatGPT','Codex'];
const PRIORITIES=['Hoch','Mittel','Niedrig'];
const SOURCES=[
    'market'=>['Marktdaten','Marktdaten · Abruf im Browser gestört','Mittel'],
    'pulse'=>['Collector','Collector · Lebenszeichen auffällig','Hoch'],
    'quotes'=>['Kursanbieter','Kursanbieter · HTTP-Fehler','Mittel'],
    'db'=>['Datenbank','Datenbank · Leseprüfung auffällig','Hoch'],
    'volume'=>['Marktdaten','Volumen · Speicherung oder Bewertung gestört','Mittel'],
    'reader'=>['M2','Marktdaten · Serverprüfung auffällig','Mittel'],
    'nova'=>['NOVA','NOVA · Kontakt zum Pi unterbrochen','Mittel'],
    'capacity'=>['Kapazität','Hosting · Mindestens 90 % belegt','Hoch']
];

function query(PDO $db,string $sql,array $args=[]): \PDOStatement {
    $q=$db->prepare($sql);
    $q->execute($args);
    return $q;
}
function row(PDO $db,string $sql,array $args=[]):?array {
    return query($db,$sql,$args)->fetch()?:null;
}
function atomic(PDO $db,callable $fn):mixed {
    $db->exec('BEGIN IMMEDIATE');
    try {
        $result=$fn($db);
        $db->exec('COMMIT');
        return $result;
    } catch(\Throwable $e) {
        $db->exec('ROLLBACK');
        throw $e;
    }
}
function folder():string {
    return dirname(__DIR__,2).'/private/mosa2-collector/periodic/tickets';
}
function database(?string $dir=null):PDO {
    $dir??=folder();
    $file=$dir.'/journal.sqlite';
    $mask=umask(0077);
    try {
        if(!is_dir($dir) && !@mkdir($dir,0700) && !is_dir($dir))throw new \RuntimeException();
        if(realpath($dir)!==$dir || (fileperms($dir)&0777)!==0700 || is_link($file)
          || (file_exists($file) && (!is_file($file) || (fileperms($file)&0077))))throw new \RuntimeException();
        $db=new PDO('sqlite:'.$file,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_TIMEOUT=>1]);
        $db->exec('PRAGMA foreign_keys=ON');
        $version=(int)$db->query('PRAGMA user_version')->fetchColumn();
        if($version>1)throw new \RuntimeException();
        if(!$version)atomic($db,static function($db){
            $db->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS tickets(
 id INTEGER PRIMARY KEY, area TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
 source TEXT, priority TEXT NOT NULL, state TEXT NOT NULL, owner TEXT NOT NULL,
 created INTEGER NOT NULL, updated INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
 ref TEXT NOT NULL UNIQUE, request TEXT UNIQUE);
CREATE UNIQUE INDEX IF NOT EXISTS one_active ON tickets(source) WHERE state <> 'Geschlossen';
CREATE INDEX IF NOT EXISTS archive ON tickets(area,created);
CREATE TABLE IF NOT EXISTS events(
 id INTEGER PRIMARY KEY,ticket INTEGER NOT NULL REFERENCES tickets(id),at INTEGER NOT NULL,
 actor TEXT NOT NULL,kind TEXT NOT NULL,note TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS timeline ON events(ticket,at);
CREATE INDEX IF NOT EXISTS activities ON events(at);
CREATE TABLE IF NOT EXISTS signals(
 source TEXT PRIMARY KEY, at INTEGER NOT NULL, bad INTEGER NOT NULL, first INTEGER,
 detail TEXT, stable INTEGER, stream TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS singles(
 id INTEGER PRIMARY KEY,source TEXT NOT NULL,at INTEGER NOT NULL,detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(
 id TEXT PRIMARY KEY,ticket INTEGER NOT NULL REFERENCES tickets(id),created INTEGER NOT NULL,
 state TEXT NOT NULL,started INTEGER,lease TEXT,summary INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_analysis ON jobs(ticket) WHERE state IN ('queued','running');
CREATE INDEX IF NOT EXISTS queue ON jobs(state,created);
CREATE INDEX IF NOT EXISTS job_ticket ON jobs(ticket,created);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v INTEGER NOT NULL);
PRAGMA user_version=1;
SQL);
        });
        return $db;
    }finally{umask($mask);}
}
function check(bool $valid):void {
    if(!$valid)throw new \InvalidArgumentException();
}
function value(mixed $v,int $size,bool $optional=false):string {
    check(is_string($v) && preg_match('/\A.{0,'.$size.'}\z/us',$v)===1 &&
        !preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/',$v) && ($optional || trim($v)!==''));
    return trim($v);
}
function choice(mixed $v,array $choices):string {
    check(in_array($v,$choices,true));
    return $v;
}
function stamp(int $time):string {
    return (new \DateTimeImmutable('@'.$time))->setTimezone(new \DateTimeZone('Europe/Berlin'))->format('d.m.Y H:i:s');
}
function event(PDO $db,int $id,int $at,string $who,string $kind,string $note):void {
    query($db,'INSERT INTO events(ticket,at,actor,kind,note) VALUES(?,?,?,?,?)',[$id,$at,$who,$kind,$note]);
    query($db,'UPDATE tickets SET updated=max(updated,?),revision=revision+1 WHERE id=?',[$at,$id]);
}
function enqueue(PDO $db,int $id,int $now,bool $summary=false):void {
    $q=query($db,"INSERT OR IGNORE INTO jobs(id,ticket,created,state,summary) VALUES(?,?,?,'queued',?)",
        [bin2hex(random_bytes(16)),$id,$now,(int)$summary]);
    if($q->rowCount())event($db,$id,$now,'M2','queue',$summary?'Abschlussbericht angefordert':'NOVA-Analyse angefordert');
}
function create(PDO $db,int $now,string $area,string $title,string $body,string $priority,string $owner,
                ?string $source=null,?string $request=null):int {
    query($db,"INSERT INTO tickets(area,title,body,priority,owner,state,source,created,updated,ref,request)
        VALUES(?,?,?,?,?,'Offen',?,?,?,?,?)",
        [$area,$title,$body,$priority,$owner,$source,$now,$now,bin2hex(random_bytes(6)),$request]);
    $id=(int)$db->lastInsertId();
    event($db,$id,$now,$source?'M2':'Frank','open',$source?'Zweite auffällige Messung · Ticket eröffnet':'Manuell eröffnet');
    if($source || $owner==='NOVA')enqueue($db,$id,$now);
    return $id;
}
function edit(PDO $db,array $r,int $now):int {
    if($r['action']==='create'){
        check(is_string($r['key']??null) && preg_match('/\A[a-f0-9]{32}\z/',$r['key'])===1);
        $old=row($db,'SELECT id FROM tickets WHERE request=?',[$r['key']]);
        if($old)return $old['id'];
        return create($db,$now,choice($r['area']??null,AREAS),value($r['title']??null,120),
            value($r['body']??'',1500,true),choice($r['priority']??null,PRIORITIES),
            choice($r['owner']??null,PEOPLE),null,$r['key']);
    }
    $id=$r['id']??null;
    check(is_int($id) && $id>0);
    $t=row($db,'SELECT * FROM tickets WHERE id=?',[$id]);
    check((bool)$t);
    if(($r['revision']??null)!==$t['revision'])throw new \DomainException();
    if($r['action']==='analyse'){
        enqueue($db,$id,$now,$t['state']==='Geschlossen');
        return $id;
    }
    check($r['action']==='update');
    $changes=[];
    $oldOwner=$t['owner'];
    foreach(['state'=>STATES,'priority'=>PRIORITIES,'owner'=>PEOPLE] as $key=>$list){
        $next=choice($r[$key]??null,$list);
        if($next===$t[$key])continue;
        if($key==='state' && $t['source'] && $t['state']==='Geschlossen' &&
           row($db,"SELECT id FROM tickets WHERE source=? AND state<>'Geschlossen'",[$t['source']]))
            throw new \DomainException();
        $changes[]=$t[$key].' → '.$next;
        $t[$key]=$next;
    }
    $note=value($r['note']??'',1200,true);
    check((bool)$changes || $note!=='');
    if($changes){
        query($db,'UPDATE tickets SET state=?,priority=?,owner=? WHERE id=?',[$t['state'],$t['priority'],$t['owner'],$id]);
        event($db,$id,$now,'Frank','edit',implode(' · ',$changes));
        if($t['owner']==='NOVA' && $oldOwner!=='NOVA')enqueue($db,$id,$now);
    }
    if($note!=='')event($db,$id,$now,'Frank','note',$note);
    return $id;
}
function related(PDO $db,array $t):array {
    return query($db,'SELECT id,created,state FROM tickets WHERE id<? AND area=? AND source IS ? ORDER BY id DESC LIMIT 5',
        [$t['id'],$t['area'],$t['source']])->fetchAll();
}
function counts(PDO $db):array {
    $counts=array_fill_keys(STATES,0);
    foreach($db->query('SELECT state,count(*) AS n FROM tickets GROUP BY state') as $r)$counts[$r['state']]=$r['n'];
    return $counts;
}
function dashboard(PDO $db,bool $brief,int $limit=60):array {
    $counts=counts($db);
    $signals=$db->query('SELECT source,at,bad,stable FROM signals')->fetchAll();
    $result=['counts'=>$counts,'signals'=>$signals,'now'=>time()];
    if($brief)return $result;
    $fields='id,title,area,source,priority,owner,state,updated,created,revision';
    $list=$db->query("SELECT $fields FROM tickets ORDER BY state='Geschlossen',updated DESC,id DESC LIMIT ".$limit)->fetchAll();
    return $result+['items'=>$list,'areas'=>AREAS,'people'=>PEOPLE,'priorities'=>PRIORITIES,
        'singles'=>$db->query('SELECT source,at,detail FROM singles ORDER BY id DESC LIMIT 12')->fetchAll()];
}
function detail(PDO $db,int $id):array {
    $t=row($db,'SELECT id,title,area,source,priority,owner,state,updated,created,revision,body FROM tickets WHERE id=?',[$id]);
    check((bool)$t);
    return $t+['events'=>query($db,'SELECT at,actor,kind,note FROM events WHERE ticket=? ORDER BY at,id',[$id])->fetchAll(),
        'related'=>related($db,$t),'job'=>row($db,'SELECT state FROM jobs WHERE ticket=? ORDER BY rowid DESC LIMIT 1',[$id])['state']??null];
}
