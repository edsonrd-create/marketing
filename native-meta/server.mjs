import http from 'node:http';
import { chmodSync, readFileSync, appendFileSync, existsSync, lstatSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createMeta, createController } from './meta.mjs';
const socket=process.env.GUTO_ADS_SOCKET||'/run/guto-ads-intelligence/ads.sock';
const tokenPath=process.env.CREDENTIALS_DIRECTORY?join(process.env.CREDENTIALS_DIRECTORY,'meta_token'):null;
const token=tokenPath?readFileSync(tokenPath,'utf8').trim():'';
const meta=createMeta({accountId:process.env.META_AD_ACCOUNT_ID,version:process.env.META_API_VERSION,token,writes:process.env.GUTO_ADS_WRITES==='true'});
const auditPath=join(process.env.STATE_DIRECTORY||'/var/lib/guto-ads-intelligence','audit.jsonl');
const invoke=createController(meta,{audit:x=>appendFileSync(auditPath,JSON.stringify({at:new Date().toISOString(),...x})+'\n',{mode:0o600})});
const send=(res,code,body)=>{res.writeHead(code,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
let inFlight=0;
const server=http.createServer(async(req,res)=>{
 if(req.method!=='POST'||req.url!=='/invoke')return send(res,404,{ok:false,error:'NOT_FOUND'});
 if(inFlight>=3)return send(res,429,{ok:false,error:'BUSY'});
 inFlight++;
 try {
  let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>8192){send(res,413,{ok:false,error:'REQUEST_TOO_LARGE'});return;}}
  const input=JSON.parse(text);
  const result=await invoke(input);
  send(res,200,{ok:true,result});
 }catch(e){const msg=String(e?.message||'ERROR');send(res,400,{ok:false,error:/^[A-Z_0-9:]+$/.test(msg)?msg:'REQUEST_FAILED'});}
 finally{inFlight--;}
});
server.requestTimeout=15000;server.headersTimeout=5000;
if(existsSync(socket)){if(!lstatSync(socket).isSocket())throw Error('SOCKET_PATH_OCCUPIED');unlinkSync(socket);}
server.listen(socket,()=>chmodSync(socket,0o660));
process.on('SIGTERM',()=>server.close(()=>process.exit(0)));

