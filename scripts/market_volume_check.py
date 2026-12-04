"""Read-only preflight for registered volume coverage and deployed UI versions."""
import hashlib
from pathlib import Path
import market_release_check as release

SQL = release.DB + """
$q=$db->query("SELECT s.source_key,COUNT(*) n,COUNT(DISTINCT f.asset_id) assets FROM m2_provider_fetches f JOIN m2_sources s ON s.id=f.source_id GROUP BY s.source_key");
$out=['providers'=>$q->fetchAll()];
$q=$db->query("SELECT f.asset_id,MAX(f.id) id FROM m2_provider_fetches f JOIN m2_sources s ON s.id=f.source_id WHERE s.source_key='provider:boerse_frankfurt_api' GROUP BY f.asset_id");
foreach($q->fetchAll() as $f){
  $file=$db->prepare('SELECT d.storage_key FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id WHERE f.id=?');
  $file->execute([$f['id']]);$key=$file->fetchColumn();
  if(!preg_match('~^[0-9a-f]{2}/[0-9a-f]{64}\\.ndjson\\.gz$~D',$key))continue;
  $doc=json_decode(gzdecode(file_get_contents($mosa_input['folder'].'/'.$key)),true);
  $e=$doc['evidence'];$out['frankfurt'][]=[$doc['isin'],$e['turnoverInPieces']??null,$e['timestampLastPrice']??null,array_keys($e)];
}
echo json_encode($out);
"""
with release.ssh.ssh_client(release.testsite.configuration(),{},release.paramiko) as transport:
    binary,_=release.remote.capability(transport)
    print("COVERAGE",release.php(transport,binary,SQL,folder=release.releases.PERIODIC+"/state/market-evidence"))
    with release.paramiko.SFTPClient.from_transport(transport) as sftp:
        for name in ("marktdaten.html","assets/js/isin_quotes.js","api/market.php"):
            with sftp.open(release.web.TEST_ROOT+"/"+name,"rb") as f:
                data=f.read()
            print("LIVE",name, hashlib.sha256(data).hexdigest(), "matches",data==Path(name).read_bytes())
            if name=="assets/js/isin_quotes.js":
                lines=data.decode().splitlines()
                for n,line in enumerate(lines):
                    if "Meine Liste" in line or "cell=row.cells[values.length]" in line:
                        print("JS section",n,lines[n-2:n+5])
