<?php
declare(strict_types=1);
namespace Mosa2\Tickets;

require_once __DIR__.'/nova_chat_store.php';
require_once __DIR__.'/ticket_signals.php';

function allowed(array $server):bool {
    return \Mosa2\NovaChat\trustedChatRoute($server,false)
        && ($server['HTTP_X_M2_TICKETS']??'')==='1'
        && ($server['HTTP_SEC_FETCH_SITE']??'same-origin')==='same-origin'
        && (($server['REQUEST_METHOD']??'')==='GET' ||
            (($server['REQUEST_METHOD']??'')==='POST' &&
            ($server['HTTP_ORIGIN']??'')===\Mosa2\NovaChat\ORIGIN &&
            ($server['CONTENT_TYPE']??'')==='application/json'));
}
function serve():void {
    ini_set('display_errors','0');
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    if(!allowed($_SERVER)){http_response_code(403);return;}
    try {
        $db=database();
        $now=time();
        $id=null;
        if($_SERVER['REQUEST_METHOD']==='POST'){
            $raw=file_get_contents('php://input',false,null,0,16385);
            check(is_string($raw) && strlen($raw)<=16384);
            $request=json_decode($raw,true,6);
            check(is_array($request) && is_string($request['action']??null));
            if($request['action']==='market'){
                atomic($db,static fn($db)=>market($db,$request,$now));
                $result=dashboard($db,true);
            }else{
                $id=atomic($db,static fn($db)=>edit($db,$request,$now));
                $result=['saved'=>$id];
            }
        }elseif(isset($_GET['id'])){
            $id=filter_var($_GET['id'],FILTER_VALIDATE_INT);
            check(is_int($id) && $id>0);
            $result=detail($db,$id);
        }else{
            try{
                if(meta($db,'checked')<=$now-25){
                    $seen=\Mosa2\NovaChat\snapshot(\Mosa2\NovaChat\privateDirectory())['seen'];
                    collect($db,$now,$seen);
                }
            }catch(\Throwable){error_log('M2 ticket readings unavailable');}
            $limit=filter_var($_GET['limit']??60,FILTER_VALIDATE_INT);
            check(is_int($limit) && $limit>=1 && $limit<=500);
            $result=dashboard($db,isset($_GET['brief']),$limit);
        }
        echo json_encode($result,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
    }catch(\InvalidArgumentException){http_response_code(422);}
    catch(\DomainException){http_response_code(409);}
    catch(\Throwable){http_response_code(503);error_log('M2 ticket store unavailable');}
}
if(PHP_SAPI!=='cli' && realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__)serve();
