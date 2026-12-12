"""Deploy only the revised market list and reader to their verified M2 baseline."""
import sys
import subprocess
from pathlib import Path
import market_release_check as release

baseline = "8c63ca61c0825e76248d97789c9a55cffa96190a"
names = ["api/market_day_volume.php","api/market.php","assets/js/isin_bundle.js","assets/main-market.html","marktdaten.html"]
if sys.argv[1:] == ["stock-origin"]:
    baseline = "c0b5b4dc17be3e2d3c0b2cfb3dfc3faf5c5ad0d7"
    names = ["api/market.php","assets/js/isin_bundle.js","marktdaten.html"]
if sys.argv[1:] == ["reference-venues"]:
    baseline = "a5854e27634ae5dbbe002b9356a45f48550bcb72"
    names = ["api/market_reference_venues.php","api/market.php","assets/js/isin_bundle.js","assets/main-market.html","marktdaten.html"]
if sys.argv[1:] == ["venue-coverage"]:
    baseline = "4fb78f30ac5010560f717437a1fdf3c62d1c1bbe"
    names = ["api/market_listing_hints.php","api/market_day_volume.php","api/market.php","assets/js/isin_bundle.js","assets/main-market.html","marktdaten.html"]
new_files = {"api/market_day_volume.php","api/market_reference_venues.php"}
if sys.argv[1:] == ["venue-coverage"]:
    new_files = {"api/market_listing_hints.php"}
files = [(name,Path(name).read_bytes()) for name in names]
with release.ssh.ssh_client(release.testsite.configuration(),{},release.paramiko) as transport:
    with release.paramiko.SFTPClient.from_transport(transport) as sftp:
        root=release.web.TEST_ROOT
        for name,data in files:
            try:
                with sftp.open(root+"/"+name,"rb") as stream:
                    live=stream.read()
            except FileNotFoundError:
                if name in new_files:
                    continue
                raise
            if live!=data and (name in new_files or live!=subprocess.check_output(["git","show",baseline+":"+name])):
                raise ValueError("deployed baseline differs: "+name)
        release.web.upload(sftp,root,files,profile="test")
        for name,data in files:
            with sftp.open(root+"/"+name,"rb") as stream:
                if stream.read()!=data:
                    raise RuntimeError("readback: "+name)

    if sys.argv[1:] == ["venue-coverage"]:
        binary,_=release.remote.capability(transport)
        probe=release.DB + """
            require $mosa_input["helper"];
            $out=\Mosa2\ListingHints\lookup($db,$mosa_input["folder"],["NO0010081235"]);
            echo json_encode(array_column($out["NO0010081235"]??[],"name"));
        """
        hints=release.php(transport,binary,probe,helper=root+"/api/market_listing_hints.php",folder=release.releases.PERIODIC+"/state/market-evidence")
        print("Read-only NEL archive lookup:",hints,flush=True)
