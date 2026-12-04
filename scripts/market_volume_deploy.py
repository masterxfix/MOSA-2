"""Deploy only the revised market list and reader to their verified M2 baseline."""
import sys
import subprocess
from pathlib import Path
import market_release_check as release

baseline = "8c63ca61c0825e76248d97789c9a55cffa96190a"
names = ["api/market_day_volume.php","api/market.php","assets/js/isin_quotes.js","assets/main-market.html","marktdaten.html"]
if sys.argv[1:] == ["stock-origin"]:
    baseline = "c0b5b4dc17be3e2d3c0b2cfb3dfc3faf5c5ad0d7"
    names = ["api/market.php","assets/js/isin_quotes.js","marktdaten.html"]
files = [(name,Path(name).read_bytes()) for name in names]
with release.ssh.ssh_client(release.testsite.configuration(),{},release.paramiko) as transport:
    with release.paramiko.SFTPClient.from_transport(transport) as sftp:
        root=release.web.TEST_ROOT
        for name,data in files:
            try:
                with sftp.open(root+"/"+name,"rb") as stream:
                    live=stream.read()
            except FileNotFoundError:
                if name=="api/market_day_volume.php":
                    continue
                raise
            if live!=data and (name=="api/market_day_volume.php" or live!=subprocess.check_output(["git","show",baseline+":"+name])):
                raise ValueError("deployed baseline differs: "+name)
        release.web.upload(sftp,root,files,profile="test")
        for name,data in files:
            with sftp.open(root+"/"+name,"rb") as stream:
                if stream.read()!=data:
                    raise RuntimeError("readback: "+name)
