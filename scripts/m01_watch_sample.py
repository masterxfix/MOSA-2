"""M01 acceptance on the M2 test host. Use the existing registry and scheduler."""
import json
import sys
import time
import market_release_check as release

POOL = """DE0007164600 DE0007236101 DE0008404005 DE0005557508 DE000BASF111
DE000BAY0017 DE0007100000 DE0005190003 DE0007664039 DE0005140008
DE000CBK1001 DE0008430026 DE0006231004 DE000ENAG999 DE0007037129
DE0005552004 DE000A1EWWW0 DE0006048432 DE0006047004 DE0005810055
DE000PAG9113 DE000A1ML7J1 DE000A0D9PT0 US0378331005 US5949181045
US0231351067 US02079K3059 US30303M1027 US88160R1014 US0079031078
US4581401001 US11135F1012 US79466L3024 US17275R1023 US00724F1012
US64110L1061 US92826C8394 US57636Q1040 US46625H1005 US0605051046
US38141G1040 US0846707026 US1912161007 US7134481081 US7427181091
US4781601046 US5324571083 US7170811035 US58933Y1055 US91324P1021
US30233Q1085 US1667641005 US9311421039 US22160K1051 US5801351017
US8552441094 US4385162056 US2546871060 US0970231058 US1491231015
US2441991054 US9113121068 US4592001014 US8825081040 US7475251036
US5951121038 US5128073062 US0382221051 US09857L1089 US6907421019
US8085131055 US0258161092 US92343V1044 US00206R1023 US4370761029
US0865161014 US20030N1019""".split()

REGISTER = r"""
require $mosa_input['module'];
$root=dirname($mosa_input['module'],3);
$r=\Mosa2\MarketRegistry\connection('read',$root);
$w=\Mosa2\MarketRegistry\connection('write',$root);
$count=static fn()=> (int)$r->query("SELECT COUNT(*) FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
 WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL")->fetchColumn();
$todo=[];
foreach ($mosa_input['pool'] as $isin) {
    $id=\Mosa2\MarketRegistry\identity($r,\Mosa2\MarketRegistry\isin($isin));
    if (!$id) $todo[]=$isin;
    elseif ($id['tracking']!=='watch'||$id['status']!=='active') throw new RuntimeException('Scope changed');
}
$target=23+count($mosa_input['pool']);
if ($count()+count($todo)!==$target) throw new RuntimeException('Unexpected inventory');
$until=microtime(true)+25;
foreach ($todo as $isin) {
    if (microtime(true)>$until) break;
    try {
        $result=\Mosa2\MarketRegistry\register($w,$isin);
    } catch (RuntimeException $e) {
        if ($e->getMessage()!=='COLLECTOR_BUSY') throw $e;
        break;
    }
    if ($result['tracking']!=='watch'||!\Mosa2\MarketRegistry\verify($r,'register',$isin,$result))
        throw new RuntimeException('Independent readback failed');
}
echo json_encode(['active'=>$count(),'target'=>$target]);
"""

ARCHIVE = r"""
require $mosa_input['module'];
$root=dirname($mosa_input['module'],3);
$r=\Mosa2\MarketRegistry\connection('read',$root);
$w=\Mosa2\MarketRegistry\connection('write',$root);
$count=static fn()=> (int)$r->query("SELECT COUNT(*) FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
 WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL")->fetchColumn();
if (count($mosa_input['pool'])!==77) throw new RuntimeException('100 stage only');
$todo=[];
foreach ($mosa_input['pool'] as $isin) {
    $id=\Mosa2\MarketRegistry\identity($r,\Mosa2\MarketRegistry\isin($isin));
    if ($id && $id['status']==='archived') continue;
    if (!$id || $id['tracking']!=='watch'||$id['status']!=='active') throw new RuntimeException('Scope changed');
    $todo[]=$isin;
}
$target=23;
if ($count()-count($todo)!==$target) throw new RuntimeException('Unexpected inventory');
$until=microtime(true)+25;
foreach ($todo as $isin) {
    if (microtime(true)>$until) break;
    try {
        $result=\Mosa2\MarketRegistry\changeTracking($w,$isin,'archive');
    } catch (RuntimeException $e) {
        if ($e->getMessage()!=='COLLECTOR_BUSY') throw $e;
        break;
    }
    if ($result['tracking']!=='archive'||!\Mosa2\MarketRegistry\verify($r,'archive',$isin,$result))
        throw new RuntimeException('Independent readback failed');
}
echo json_encode(['active'=>$count(),'target'=>$target]);
"""

def main(target):
    restore = target == 23
    if restore:
        target = 100
    if target not in (50, 100) or len(set(POOL)) != 77:
        raise ValueError('Invalid scope')
    with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
        binary, _ = release.remote.capability(transport)
        for _ in range(46):
            result = release.php(transport, binary, ARCHIVE if restore else REGISTER, pool=POOL[:target-23],
                                 module=release.web.TEST_ROOT + '/api/market_registry_model.php')
            print('M01', json.dumps(result), flush=True)
            if result['active'] == (23 if restore else target):
                return
            time.sleep(2)
        raise TimeoutError('Check collector lock and inventory')

if __name__ == '__main__':
    main(int(sys.argv[1]))
