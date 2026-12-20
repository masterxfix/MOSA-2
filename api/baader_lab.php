<?php
declare(strict_types=1);
namespace Mosa2\BaaderLab;
use Throwable;
require_once __DIR__.'/market_source_engine.php';
require_once __DIR__.'/market_sources.php';

// Diagnostics are local to one manual request. Never return raw response headers.
function captureHeader(array &$headers,string $line):int {
    if(str_starts_with($line,'HTTP/'))$headers=[];
    elseif(str_contains($line,':')){
        [$name,$value]=explode(':',$line,2);
        $name=strtolower(trim($name));
        if(preg_match('/^(?:server|content-type|retry-after|(?:x-)?rate-?limit(?:-(?:limit|remaining|reset|policy|window))?)$/D',$name)){
            $headers[$name]=substr(trim(preg_replace('/[^\x20-\x7e]/',' ',$value)),0,180);
        }
    }
    return strlen($line);
}
function errorExcerpt(string $body,string $type):?string {
    if($body==='')return null;
    $type=strtolower(explode(';',$type)[0]);
    if(str_contains($type,'json')){
        $data=json_decode(substr($body,0,65536),true,12);
        $body='';
        foreach(['message','detail','title','error'] as $key){
            if(is_string($data[$key]??null)){$body=$data[$key];break;}
        }
    }elseif($type!==''&&!str_starts_with($type,'text/')&&$type!=='application/xhtml+xml')return null;
    $text=substr($body,0,32768);
    $text=preg_replace('~<(script|style|svg|noscript|template)\b[^>]*>.*?(?:</\1\s*>|\z)~is',' ',$text)??'';
    $text=html_entity_decode(strip_tags(str_replace('<',' <',$text)),ENT_QUOTES|ENT_HTML5|ENT_SUBSTITUTE,'UTF-8');
    $text=trim(preg_replace('/[\s\x00-\x1f]+/',' ',$text));
    $text=preg_replace(['~https?://\S+~i','~\b(?:authorization|cookie|token|password|secret|session|api[-_]?key)\b.*~i',
        '~\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[a-f0-9]{0,4}:){3,}[a-f0-9:]*|\S+@\S+|[a-z0-9_-]{24,}~i'],'[…]',$text);
    return $text===''?null:substr($text,0,420);
}
function page(string $path,string $step,array &$trace):array {
    $headers=[];
    $ch=curl_init('https://www.baadertrading.de'.$path);
    $body='';
    curl_setopt_array($ch,[CURLOPT_FOLLOWLOCATION=>false,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT_MS=>1500,CURLOPT_TIMEOUT_MS=>3500,CURLOPT_ENCODING=>'',
        CURLOPT_USERAGENT=>'MOSA2/1.0 manual quote comparison',
        CURLOPT_HEADERFUNCTION=>static function($ch,$line)use(&$headers){return captureHeader($headers,$line);},
        CURLOPT_WRITEFUNCTION=>static function($ch,$bytes)use(&$body){
            if(strlen($body)+strlen($bytes)>3500000)return 0;
            $body.=$bytes;return strlen($bytes);
        }]);
    $ok=curl_exec($ch);
    $http=(int)curl_getinfo($ch,CURLINFO_HTTP_CODE);
    $trace[]=['step'=>$step,'http'=>$http?:null,'headers'=>$headers,
        'duration_ms'=>(int)round(curl_getinfo($ch,CURLINFO_TOTAL_TIME)*1000),
        'bytes'=>strlen($body),'complete'=>$ok!==false,'curl_error'=>curl_errno($ch)?:null,
        'excerpt'=>$http>=400?errorExcerpt($body,$headers['content-type']??''):null];
    if(!$ok||$body===''||$http!==200)return [null,$http];
    $doc=new \DOMDocument();
    @$doc->loadHTML('<?xml encoding="UTF-8">'.$body,LIBXML_NONET|LIBXML_NOERROR|LIBXML_NOWARNING);
    return [new \DOMXPath($doc),$http];
}
function quote(string $isin,?string $path,array &$trace=[]):array {
    if(!$path){
        [$search,$code]=page('/?search=true&query='.$isin,'search',$trace);
        if(!$search)return ['state'=>'failed','http'=>$code];
        foreach($search->query('//tr[.//a]') as $row){
            if(!str_contains($row->textContent,$isin))continue;
            $href=$search->evaluate('string(.//a/@href)',$row);
            if(preg_match(PATH_RULE,$href)){$path=$href;break;}
        }
        if(!$path)return ['state'=>'browser','http'=>$code];
    }
    [$doc,$code]=page($path,'detail',$trace);
    if(!$doc)return ['state'=>'failed','http'=>$code];
    $marker=$doc->evaluate('string(//title)').' '.$doc->evaluate('string(//meta[@name="description"]/@content)');
    foreach($doc->query('//h1|//h2|//h3|//h4|//h5|//h6') as $h)$marker.=' '.$h->textContent;
    if(!preg_match('/\b'.$isin.'\b/',$marker))return ['state'=>'unverified','http'=>$code];
    foreach($doc->query('//script|//style|//noscript|//svg') as $node)$node->parentNode->removeChild($node);
    $text=preg_replace('/[\s\p{Z}]+/u',' ',$doc->evaluate('string(//body)'));
    if(!preg_match('~(?:MAX|\s)([0-9.]+,[0-9]{2,6}) *€ *[+−-] *[0-9.,]+ *€ *[+−-] *[0-9.,]+ *% *(\d{2}\.\d{2}\.\d{4} \d{2}:\d{2})~u',$text,$m))
        return ['state'=>'browser','http'=>$code];
    return ['state'=>'ok','price'=>$m[1].' €','time'=>$m[2],'path'=>$path,'http'=>$code];
}
const PATH_RULE='~^/(?:aktien|fonds|etfs)/[A-Za-z0-9._-]{1,48}-(?:GTX|DE)$~D';
function respond(int $status,array $body):never {
    http_response_code($status);
    echo json_encode($body,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
function main():void {
    ini_set('display_errors','0');ini_set('log_errors','0');
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');header('Referrer-Policy: no-referrer');
    $host=strtolower(explode(':',(string)($_SERVER['HTTP_HOST']??''),2)[0]);
    if(($_SERVER['HTTPS']??'')!=='on'||$host!=='mosa2-test.scharwerk.de'
        ||strtolower((string)($_SERVER['SERVER_NAME']??''))!=='mosa2-test.scharwerk.de')
        respond(403,['status'=>'error','code'=>'TESTSITE_ONLY']);
    if(($_SERVER['REQUEST_METHOD']??'')!=='POST')respond(405,['status'=>'error','code'=>'METHOD_NOT_ALLOWED']);
    if(!is_string($_SERVER['REMOTE_USER']??null)||$_SERVER['REMOTE_USER']==='')
        respond(401,['status'=>'error','code'=>'AUTH_REQUIRED']);
    if(($_SERVER['HTTP_ORIGIN']??'')!=='https://mosa2-test.scharwerk.de'
        ||($_SERVER['HTTP_X_REQUESTED_WITH']??'')!=='XMLHttpRequest'
        ||($_SERVER['HTTP_X_MOSA2_QUOTE_INTENT']??'')!=='manual'
        ||(isset($_SERVER['HTTP_SEC_FETCH_SITE'])&&!in_array($_SERVER['HTTP_SEC_FETCH_SITE'],['same-origin','none'],true))
        ||strtolower(trim(explode(';',(string)($_SERVER['CONTENT_TYPE']??''),2)[0]))!=='application/json')
        respond(403,['status'=>'error','code'=>'ORIGIN_DENIED']);
    if((int)($_SERVER['CONTENT_LENGTH']??0)>256)respond(413,['status'=>'error','code'=>'REQUEST_TOO_LARGE']);
    try{
        $input=json_decode((string)file_get_contents('php://input',false,null,0,257),
            true,4,JSON_THROW_ON_ERROR);
        if(!is_array($input)||!in_array(array_keys($input),[['isin'],['isin','path']],true)||!is_string($input['isin'])
            ||!\fixlabMosaMarketSourceLabIsinValid(strtoupper(trim($input['isin']))))
            respond(422,['status'=>'error','code'=>'INVALID_ISIN']);
        $isin=strtoupper(trim($input['isin']));
        $path=$input['path']??null;
        if($path!==null&&(!is_string($path)||!preg_match(PATH_RULE,$path)))respond(422,['status'=>'error']);
        session_name('M2BaaderLab');
        if(!session_start(['use_strict_mode'=>1,'use_only_cookies'=>1,'cookie_secure'=>true,
            'cookie_httponly'=>true,'cookie_samesite'=>'Strict',
            'cookie_path'=>'/api/baader_lab.php']))
            respond(503,['status'=>'error','code'=>'SESSION_UNAVAILABLE']);
        $at=microtime(true);
        if($at-($_SESSION[$path?'detail':'search']??0)<12){
            session_write_close();respond(429,['status'=>'error','code'=>'WAIT_BEFORE_RETRY']);
        }
        $_SESSION[$path?'detail':'search']=$at;
        session_write_close();
        $other=[];
        foreach(\Mosa2\MarketSources\catalog() as $item)
            if(($item['requests']??[])===[]&&in_array($item['status']??'',['active','on_demand'],true))$other[]=$item['name'];
        $trace=[];
        $result=quote($isin,$path,$trace);
        respond(200,$result+['other'=>$other,'diagnostics'=>$trace]);
    }catch(Throwable){
        respond(502,['status'=>'error','code'=>'SOURCE_LAB_UNAVAILABLE']);
    }finally{
        if(session_status()===PHP_SESSION_ACTIVE)session_write_close();
    }
}
if(realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__)main();
