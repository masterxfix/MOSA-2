"""Read-only qualification of the existing five public press sources on the M2 test host."""
import market_release_check as r

CHECK=r"""
require $mosa_input['web'].'/api/health.php';
require $mosa_input['monitor'];
$info=[];
foreach(\Mosa2\Availability\TARGETS as $key=>$url){
    $sample=\Mosa2\Health\pressSample($mosa_input['base'],time(),$key);
    if(!$sample || $sample['next']>time()){ $info[$key]='pause'; continue; }
    $h=curl_init($url);
    curl_setopt_array($h,[CURLOPT_TIMEOUT=>5,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_ENCODING=>'',
        CURLOPT_USERAGENT=>\Mosa2\Availability\AGENT,CURLOPT_RETURNTRANSFER=>true,CURLOPT_MAXFILESIZE=>2500000]);
    $html=curl_exec($h)?:'';
    $doc=new DOMDocument();
    $list=[];
    if($html && @$doc->loadHTML($html,LIBXML_NONET)){
        foreach($doc->getElementsByTagName('a') as $a){
            $path=parse_url($a->getAttribute('href'),PHP_URL_PATH);
            if($path && preg_match('~(?:news|release|media|202[56]|/post/|/blog/)~i',$path)){
                $list[substr($path,0,85)]=min(999,strlen(trim($a->textContent)));
            }
        }
    }
    $info[$key]=[curl_getinfo($h,CURLINFO_RESPONSE_CODE),strlen($html),array_slice($list,0,12)];
}
echo json_encode($info,JSON_INVALID_UTF8_SUBSTITUTE);
"""
if __name__=='__main__':
    import hashlib
    from pathlib import Path
    config=r.testsite.configuration()
    with r.ssh.ssh_client(config,{},r.paramiko) as transport:
        binary,_=r.remote.capability(transport)
        digest=hashlib.sha256(Path('scripts/availability/monitor.php').read_bytes()).hexdigest()[:16]
        base=r.releases.PERIODIC
        script=base+'/availability/press-'+digest+'.php'
        if script.encode() not in r.run(transport,'/usr/bin/crontab -l'):
            raise RuntimeError('Check active monitor version')
        for k,v in r.php(transport,binary,CHECK,web=r.web.TEST_ROOT,base=base,monitor=script).items():
            print('SOURCE',k,v)
