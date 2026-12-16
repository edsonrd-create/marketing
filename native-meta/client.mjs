import http from 'node:http';
const [op,...args]=process.argv.slice(2);
let data={op};
if(op==='list'&&['campaigns','adsets','ads','adspixels'].includes(args[0]))data.kind=args[0];
else if(op==='insights'&&['account','campaign','adset','ad'].includes(args[0])&&['7','30'].includes(args[1])){data.level=args[0];data.days=Number(args[1]);}
else if(op==='draft'&&/^\d{5,32}$/.test(args[0]??'')&&args[1]==='daily_budget'&&/^\d+$/.test(args[2]??'')){data.id=args[0];data.field=args[1];data.valueCents=Number(args[2]);}
else if(op==='draft'&&/^\d{5,32}$/.test(args[0]??'')&&args[1]==='pause'){data.id=args[0];data.field='status';data.value='PAUSED';}
else if(op==='apply'&&/^[a-f0-9-]{36}$/.test(args[0]??'')&&args[1]==='APROVAR'){data.draftId=args[0];data.confirmation='APROVAR '+args[0];}
else if(!['health','account','active'].includes(op)){console.log(JSON.stringify({ok:false,error:'INVALID_COMMAND'}));process.exit(2);}
const body=JSON.stringify(data);
const req=http.request({socketPath:process.env.GUTO_ADS_SOCKET||'/run/guto-ads-intelligence/ads.sock',path:'/invoke',method:'POST',headers:{'content-type':'application/json','content-length':Buffer.byteLength(body)}},res=>{
 let response='';res.on('data',c=>{response+=c;if(response.length>2e6)req.destroy();});res.on('end',()=>{try{const x=JSON.parse(response);console.log(JSON.stringify(x));process.exitCode=x.ok?0:1;}catch{console.log(JSON.stringify({ok:false,error:'INVALID_SERVICE_RESPONSE'}));process.exitCode=1;}});
});
req.setTimeout(90000,()=>req.destroy());req.on('error',()=>{console.log(JSON.stringify({ok:false,error:'NATIVE_SERVICE_UNAVAILABLE'}));process.exitCode=1;});req.end(body);

