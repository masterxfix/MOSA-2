<?php
require __DIR__.'/../api/baader_lab.php';
use function Mosa2\BaaderLab\captureHeader;
use function Mosa2\BaaderLab\errorExcerpt;
$h=[];
foreach(["Server: proxy","HTTP/2 429","Set-Cookie: private","Server: test","Retry-After: 30","X-RateLimit-Remaining: 0","RateLimit: 5","Content-Type: text/html; charset=utf-8"] as $line){
    if(captureHeader($h,$line)!==strlen($line))throw new RuntimeException('header length');
}
if($h!==['server'=>'test','retry-after'=>'30','x-ratelimit-remaining'=>'0','ratelimit'=>'5','content-type'=>'text/html; charset=utf-8'])throw new RuntimeException('header filter');
$text=errorExcerpt('<h1>Too many requests</h1><script>hidden</script><style>hidden</style> 192.0.2.1 token=private','text/html');
if(!str_contains($text,'Too many requests')||preg_match('/hidden|private|192\.0/',$text))throw new RuntimeException('excerpt');
if(errorExcerpt('{"message":"Wait","private":"secret"}','application/json')!=='Wait'||errorExcerpt('binary','image/png')!==null||strlen(errorExcerpt(str_repeat('a ',600),'text/plain'))>420)throw new RuntimeException('bounds');
echo "Diagnostics OK\n";
