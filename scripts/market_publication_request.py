"""One private manual file request through the registered M2 market evidence writer."""
import csv
from datetime import datetime
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from urllib.request import build_opener

from market_collector import nordic_files, london_files
from market_collector.mifir_files import BASE, ISIN, ON_DEMAND, filenames, save_evidence

GETTEX='https://erdk.bayerische-boerse.de:8000/delayed-data/MUNC-MUND/'
REGISTRY="""
$r=$db->query("SELECT i.normalized_value FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
    JOIN m2_entities e ON e.id=i.asset_id WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key=''
    AND i.valid_to IS NULL AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP()) AND a.status='active' AND e.status='active'")->fetchAll(PDO::FETCH_COLUMN);
$db->rollBack();echo json_encode($r);
"""
STORE=r"""
require $mosa_input['release'].'/scripts/market_collector/mosa_tick.php';
$cfg=require '/var/www/vhosts/web213.server10.configcenter.info/mosa2-market-write-private/access.php';
if($cfg['user']!=='h29077_mosa2_test' || $cfg['dsn']!=='mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4')exit(2);
$db=\Mosa2\Phase2\connection($cfg['password']);unset($cfg);
if((int)$db->query("SELECT GET_LOCK('m2-collector-scheduler',15)")->fetchColumn()!==1)exit(3);
try{
    $db->beginTransaction();
    $provider=$mosa_input['provider'];
    if(!in_array($provider,['gettex_delayed','deutsche_boerse_delayed','nasdaq_nordic_delayed','london_stock_exchange_delayed'],true))exit(4);
    $catalog=\Mosa2\MarketSources\catalog()[$provider];
    $q=$db->prepare('SELECT id,enabled FROM m2_sources WHERE source_key=? FOR UPDATE');
    $q->execute(['provider:'.$provider]);$row=$q->fetch(PDO::FETCH_ASSOC);
    if(!$row){
        $q=$db->prepare("INSERT INTO m2_sources (source_key,source_type,display_name,base_url,enabled,created_at,updated_at)
            VALUES (?,'market_data',?,?,1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))");
        $q->execute(['provider:'.$provider,$catalog['name'],$catalog['url']]);$source=$db->lastInsertId();
    }else{
        if((int)$row['enabled']!==1)exit(5);
        $source=(string)$row['id'];
    }
    $id=$db->prepare("SELECT i.asset_id FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.valid_to IS NULL AND i.scope_key='' AND a.status='active' AND i.normalized_value=?");
    $count=0;
    foreach($mosa_input['assets'] as $isin=>$data){
        $id->execute([$isin]);$asset=$id->fetchColumn();
        if($asset===false)continue;
        \Mosa2\MarketFiles\store($db,$source,(string)$asset,$isin,$mosa_input['file'],$data,$mosa_input['folder']);
        $count++;
    }
    $db->commit();echo json_encode(['assets'=>$count]);
}finally{
    if($db->inTransaction())$db->rollBack();
    $db->query("SELECT RELEASE_LOCK('m2-collector-scheduler')");
}
"""


def selection(feed, slot, fetch):
    if slot!='latest':
        dt=datetime.strptime(slot,'%Y-%m-%dT%H:%M')
        if dt.strftime('%Y-%m-%dT%H:%M')!=slot:
            raise ValueError('UTC minute required')
    if feed in ON_DEMAND:
        listing=json.loads(fetch(BASE+feed,2*1024**2))
        name=(filenames(feed,listing,None) or [None])[0] if slot=='latest' else feed+'-'+dt.strftime('%Y-%m-%dT%H_%M')+'.json.gz'
        if name is None or name not in listing['CurrentFiles']:
            raise ValueError('requested slot not published')
        return 'deutsche_boerse_delayed',name,BASE+'download/'+name
    if feed in london_files.STREAMS:
        listed=london_files.files(london_files.listing(fetch),feed)
        name=max(listed,default=None) if slot=='latest' else feed+'-'+dt.strftime('%Y-%m-%dT%H_%M')+'.csv'
        if name not in listed:raise ValueError('requested slot not published')
        return 'london_stock_exchange_delayed',name,london_files.download_url(listed[name],fetch)
    if feed in nordic_files.ON_DEMAND:
        prefix, names = nordic_files.listing(feed,fetch)
        name = (names[-1] if names else None) if slot=='latest' else feed+'-'+dt.strftime('%Y-%m-%dT%H%M')
        if not name or name not in names:
            raise ValueError('requested slot not published')
        return 'nasdaq_nordic_delayed',name,prefix+name
    match=re.fullmatch(r'gettex-(mund|munc)-(pretrade|posttrade)',feed)
    if not match:
        raise ValueError('unknown feed')
    market,kind=match.groups()
    html=fetch('https://www.gettex.de/handel/delayed-data/'+kind+'-data/',2*1024**2).decode()
    pattern=re.escape(GETTEX+kind+'/')+re.escape(kind)+r'\.\d{8}\.\d{2}\.\d{2}\.'+market+r'\.csv\.gz'
    listed=sorted(set(re.findall(pattern,html)))
    if slot!='latest':
        name=f'{kind}.{dt.strftime("%Y%m%d.%H.%M")}.{market}.csv.gz'
        listed=[url for url in listed if url.endswith('/'+name)]
    if not listed:
        raise ValueError('requested slot not published')
    url=listed[-1]
    return 'gettex_delayed',url.rsplit('/',1)[1],url


def extract(path, feed, name, isins):
    if feed in london_files.STREAMS:
        with path.open('r',encoding='utf-8-sig',newline='') as stream:
            return london_files.extract(stream,set(isins))
    if feed in nordic_files.ON_DEMAND:
        with path.open('r',encoding='utf-8-sig',newline='') as stream:
            return nordic_files.extract_csv(stream,set(isins))
    selected={}
    ids={s.encode():s for s in isins}
    expanded=0
    with gzip.open(path,'rb') as raw:
        while line:=raw.readline(1024**2+1):
            expanded+=len(line)
            if len(line)>1024**2 or expanded>12*1024**3:
                raise ValueError('publication expansion limit')
            if feed in ON_DEMAND:
                match=ISIN.search(line)
                if not match or match[1] not in ids:
                    continue
                isin=ids[match[1]]
                if json.loads(line).get('instrumentIdentificationCode')!=isin:
                    raise ValueError('source identity')
                evidence=line.rstrip(b'\r\n')+b'\n'
            else:
                isin=ids.get(line.partition(b',')[0])
                if isin is None:
                    continue
                fields=next(csv.reader([line.decode('utf-8').strip()]))
                if len(fields)<5 or fields[0]!=isin:
                    raise ValueError('source CSV')
                # Keep positional source fields unaltered even if the venue extends its CSV.
                evidence=json.dumps(dict(isin=isin,feed=feed,publication=name,fields=fields),separators=(',',':')).encode()+b'\n'
            selected.setdefault(isin,bytearray()).extend(evidence)
    return selected


def main():
    import paramiko
    from market_release_check import DB, php
    import collector_actions as ssh
    import collector_db_locality as remote
    import deploy_market_collector as releases
    import deploy_test_sftp as web
    from market_collector.http_transport import OfficialDownload
    feed=os.environ['INPUT_FEED'];slot=os.environ['INPUT_SLOT']
    client=build_opener(OfficialDownload)
    def fetch(url,limit):
        with client.open(url,timeout=20) as res:
            data=res.read(limit+1)
            if len(data)>limit:raise ValueError('listing size')
            return data
    provider,name,url=selection(feed,slot,fetch)
    with ssh.ssh_client(web.configuration(),{},paramiko) as transport,tempfile.TemporaryDirectory() as work:
        binary,_=remote.capability(transport)
        isins=php(transport,binary,DB+REGISTRY)
        if not isins:raise ValueError('no active M2 registrations')
        folder=Path(work);path=folder/'publication'
        digest=hashlib.sha256();size=0
        with client.open(url,timeout=60) as res,path.open('wb') as out:
            while block:=res.read(1024**2):
                size+=len(block)
                if size>2*1024**3:raise ValueError('publication size')
                digest.update(block);out.write(block)
        result={isin:save_evidence(folder,lines) for isin,lines in extract(path,feed,name,isins).items()}
        if not result:
            print('Complete file scanned; no registered instrument matched.');return
        home=releases.PERIODIC+'/state/market-evidence'
        with paramiko.SFTPClient.from_transport(transport) as sftp:
            releases.directory(sftp,home)
            for meta in result.values():
                sha=meta['sha'];key=sha[:2]+'/'+sha+'.ndjson.gz'
                releases.directory(sftp,home+'/'+sha[:2])
                releases.write(sftp,home+'/'+key,(folder/key).read_bytes())
        rc,cron,err,_=remote.remote_call(transport,'/usr/bin/crontab -l',timeout=12)
        pins=re.findall(rb'/releases/([a-f0-9]{40})/scripts/market_collector/mosa_tick.php',cron)
        if rc or err or len(pins)!=1:raise RuntimeError('active collector identity')
        active=releases.PERIODIC+'/releases/'+pins[0].decode()
        report=php(transport,binary,STORE,release=active,folder=home,provider=provider,
            file=dict(name=name,sha=digest.hexdigest(),bytes=size,
                      mime='text/csv' if feed in nordic_files.ON_DEMAND or feed in london_files.STREAMS else 'application/gzip'),assets=result)
        print('M2 manual source file verified:',feed,name,'registered assets',report['assets'],'records',sum(x['records'] for x in result.values()))


if __name__=='__main__':
    main()
