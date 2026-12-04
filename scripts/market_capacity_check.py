"""Read aggregate M2 storage and recent arrivals without locking writes."""
import json
import shlex
import market_release_check as release

SQL = release.DB + """
$r=[];
$r['clock']=$db->query('SELECT UTC_TIMESTAMP()')->fetchColumn();
$r['sizes']=$db->query('SELECT table_name,data_length,index_length FROM information_schema.tables WHERE table_schema=DATABASE() ORDER BY data_length+index_length DESC')->fetchAll(PDO::FETCH_NUM);
foreach(['m2_files','m2_provider_fetches','m2_market_observations'] as $name){
    $r[$name]=$db->query("SELECT COUNT(*),MIN(created_at),MAX(created_at) FROM $name")->fetch(PDO::FETCH_NUM);
    $r[$name.'_days']=$db->query("SELECT DATE(created_at),COUNT(*) FROM $name WHERE created_at>=UTC_DATE()-INTERVAL 14 DAY GROUP BY DATE(created_at) ORDER BY 1")->fetchAll(PDO::FETCH_NUM);
}
$r['assets']=$db->query('SELECT COUNT(*) FROM m2_market_current')->fetchColumn();
$r['archive']=$db->query("SELECT DATE(first_at),COUNT(*),SUM(bytes),SUM(4096*CEIL(bytes/4096)) FROM (SELECT storage_key,MIN(created_at) first_at,MAX(byte_size) bytes FROM m2_files WHERE storage_backend='dogado_private_market_ndjson_gzip_v1' GROUP BY storage_key) files GROUP BY DATE(first_at) ORDER BY 1 DESC LIMIT 15")->fetchAll(PDO::FETCH_NUM);
echo json_encode($r);
"""
with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
    binary, _ = release.remote.capability(transport)
    result = release.php(transport, binary, SQL)
    print("CAPACITY",json.dumps(result),flush=True)
    path=shlex.quote(release.releases.PERIODIC+"/state/market-evidence")
    print("ARCHIVE_BLOCK_KIB",release.run(transport,"du -sk "+path).split()[0].decode(),flush=True)
