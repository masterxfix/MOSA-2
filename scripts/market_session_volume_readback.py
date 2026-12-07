import subprocess
import market_release_check as release

REVISION = "022d587b21715783748fae59ce3359b7e0bad346"
NAME = "api/market_day_volume.php"


def main():
    with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
        binary, _ = release.remote.capability(transport)
        counts = release.php(transport, binary, release.DB + '''
            $rows=$db->query("SELECT session_date,venue,COUNT(*) AS assets,SUM(pieces) AS pieces
                FROM m2_market_session_volumes GROUP BY session_date,venue ORDER BY session_date DESC,venue LIMIT 20")->fetchAll();
            echo json_encode($rows);
        ''')
        print("Volume readback", counts, flush=True)
        if not counts:
            raise RuntimeError("no persisted session volumes")
        base = subprocess.check_output(["git","show",REVISION+"^:"+NAME])
        desired = subprocess.check_output(["git","show",REVISION+":"+NAME])
        with release.paramiko.SFTPClient.from_transport(transport) as sftp:
            path = release.web.TEST_ROOT+"/"+NAME
            with sftp.open(path,"rb") as f:
                existing = f.read(1024*1024)
            release.web_revision(NAME,existing,base,desired)
            if existing != desired:
                release.web.upload(sftp,release.web.TEST_ROOT,[(NAME,desired)],profile="test")
            with sftp.open(path,"rb") as f:
                if f.read()!=desired:
                    raise RuntimeError("detail endpoint readback")
        print("Verified M2 detail endpoint",flush=True)


if __name__=="__main__":
    main()
