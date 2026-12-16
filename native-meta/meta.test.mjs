import test from 'node:test';
import assert from 'node:assert/strict';
import { createMeta,createController } from './meta.mjs';
const id='120254933638210195',account='act_1385766392968681';
const base={accountId:account,version:'v27.0',token:'unit-test-token',writes:true};
const res=(o,status=200)=>Response.json(o,{status});
test('direct Graph API uses auth header, pagination cursor and no token in URL',async()=>{
 let calls=0;
 const m=createMeta(base,async(url,init)=>{calls++;assert.equal(url.hostname,'graph.facebook.com');assert.equal(init.headers.Authorization,'Bearer unit-test-token');assert.ok(!url.href.includes(base.token));if(calls===1)return res({data:[{id:'1'}],paging:{next:'https://invalid.example',cursors:{after:'abc'}}});assert.equal(url.searchParams.get('after'),'abc');return res({data:[{id:'2'}]});});
 assert.deepEqual(await m.list('campaigns'),{rows:[{id:'1'},{id:'2'}],truncated:false});
});
test('missing credential fails closed',async()=>{
 const m=createMeta({...base,token:''},()=>assert.fail('unexpected fetch'));
 assert.equal(m.configured,false);await assert.rejects(m.accountInfo(),/META_TOKEN_NOT_CONFIGURED/);
});
test('active campaign is distinguished from active children',async()=>{
 const m={configured:true,account,list:async(k)=>({rows:k==='campaigns'?[{id,status:'ACTIVE',effective_status:'ACTIVE'}]:[],truncated:false})};
 const r=await createController(m)({op:'active'});assert.equal(r.campaigns[0].activeAds,0);
});
function fake(){
 let budget=6297,writes=0,status='ACTIVE';
 const m={campaign:async()=>({id,name:'pizza',status,effective_status:status,daily_budget:budget}),accountInfo:async()=>({currency:'BRL'}),writeCampaign:async(i,f,v)=>{writes++;if(f==='daily_budget')budget=v;else status=v;return m.campaign();}};
 return {m,getWrites:()=>writes,setBudget:n=>budget=n};
}
test('budget reduction requires exact draft approval and rejects repeat',async()=>{
 const f=fake(),invoke=createController(f.m);
 const d=await invoke({op:'draft',id,field:'daily_budget',valueCents:5000});
 assert.equal(d.before,6297);await assert.rejects(invoke({op:'apply',draftId:d.id,confirmation:'yes'}),/INVALID_OR_EXPIRED_APPROVAL/);
 assert.equal(f.getWrites(),0);
 assert.equal((await invoke({op:'apply',draftId:d.id,confirmation:'APROVAR '+d.id})).after,5000);
 await assert.rejects(invoke({op:'apply',draftId:d.id,confirmation:'APROVAR '+d.id}),/INVALID_OR_EXPIRED_APPROVAL/);
});
test('reject increase, excessive reduction, drift and expired draft',async()=>{
 const f=fake();let now=0;const invoke=createController(f.m,{now:()=>now});
 for(const v of [7000,2000])await assert.rejects(invoke({op:'draft',id,field:'daily_budget',valueCents:v}),/ONLY_DAILY/);
 const d=await invoke({op:'draft',id,field:'daily_budget',valueCents:5000});f.setBudget(6000);
 await assert.rejects(invoke({op:'apply',draftId:d.id,confirmation:'APROVAR '+d.id}),/STALE_DRAFT/);
 const d2=await invoke({op:'draft',id,field:'daily_budget',valueCents:5000});now=600001;
 await assert.rejects(invoke({op:'apply',draftId:d2.id,confirmation:'APROVAR '+d2.id}),/INVALID_OR_EXPIRED/);assert.equal(f.getWrites(),0);
});
test('cross-account campaign rejected and writes disabled by default',async()=>{
 const m=createMeta({...base,writes:false},async()=>res({id,account_id:'999999'}));
 await assert.rejects(m.campaign(id),/ACCOUNT_MISMATCH/);await assert.rejects(m.writeCampaign(id,'status','PAUSED'),/WRITES_DISABLED/);
});
test('provider error does not echo credential or remote body',async()=>{
 const m=createMeta(base,async()=>res({error:{code:190,message:'unit-test-token'}},401));
 await assert.rejects(m.accountInfo(),{message:'META_API_ERROR:401:190'});
});

