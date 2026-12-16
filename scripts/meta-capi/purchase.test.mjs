import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildPurchase, deliverPurchase } from "./purchase.mjs";

const now = Date.parse("2026-12-16T19:30:00Z");
const order = {storeId:"guto-1",orderId:123,paymentStatus:"paid",cancelled:false,isTest:false,
  attributionConsent:true,totalCents:4699,paidAt:"2026-12-16T19:29:00Z",
  actionSource:"physical_store",phoneE164:"+5541998765432"};
const config = {mode:"test",pixelId:"1591652472335986",apiVersion:"v25.0",accessToken:"fake-token-for-test",testEventCode:"TEST123"};
const never = async () => { assert.fail("unexpected network request"); };
test("real amount, currency, actual payment time, stable ID and hashed contact", () => {
  const a = buildPurchase(order,now);
  assert.equal(a.event_name,"Purchase");
  assert.equal(a.event_time,Math.floor(Date.parse(order.paidAt)/1000));
  assert.deepEqual(a.custom_data,{value:46.99,currency:"BRL"});
  assert.equal(a.event_id,buildPurchase(order,now+1000).event_id);
  assert.notEqual(a.event_id,buildPurchase({...order,storeId:"guto-2"},now).event_id);
  assert.equal(a.user_data.ph[0],createHash("sha256").update("5541998765432").digest("hex"));
  assert.ok(!JSON.stringify(a).includes(order.phoneE164));
});
test("rejects unpaid, cancelled, test, unknown and unauthorized orders", () => {
  for (const patch of [{paymentStatus:"pending"},{cancelled:true},{isTest:true},{isTest:undefined},{attributionConsent:false}])
    assert.throws(()=>buildPurchase({...order,...patch},now));
});
test("rejects invalid cents, future/stale dates, unsupported channel and absent match keys", () => {
  for (const patch of [{totalCents:0},{totalCents:1.5},{totalCents:-1},{paidAt:"2026-12-17T00:00:00Z"},{paidAt:"2026-11-01T00:00:00Z"},{actionSource:"business_messaging"},{phoneE164:"invalid"}])
    assert.throws(()=>buildPurchase({...order,...patch},now));
});
test("website requires real UA and match data; strips private URL details", () => {
  const web = {...order,actionSource:"website",eventSourceUrl:"https://example.invalid/pedido/123?email=private#x",clientUserAgent:"Test browser",fbp:"fb.1.123456789.12345"};
  assert.throws(()=>buildPurchase({...web,clientUserAgent:""},now));
  assert.throws(()=>buildPurchase({...web,eventSourceUrl:"http://example.invalid/"},now));
  const event = buildPurchase(web,now);
  assert.equal(event.event_source_url,"https://example.invalid");
  assert.equal(event.user_data.client_user_agent,"Test browser");
  assert.equal(event.user_data.fbp,web.fbp);
});
test("dry-run and disabled live do not reach network", async () => {
  assert.deepEqual(await deliverPurchase(order,{mode:"dry-run"},never,now),{status:"dry-run",eventId:"gx:guto-1:123:purchase",value:46.99});
  await assert.rejects(deliverPurchase(order,{},never,now),/CAPI_DISABLED/);
  await assert.rejects(deliverPurchase(order,{...config,mode:"live"},never,now),/CAPI_DISABLED/);
  await assert.rejects(deliverPurchase(order,{...config,testEventCode:""},never,now),/TEST_EVENT_CODE_REQUIRED/);
  await assert.rejects(deliverPurchase(order,{...config,mode:"live",liveEnabled:true},never,now),/TEST_CODE_IN_LIVE_MODE/);
});
test("test mode requests the correct pixel; never puts token in URL or result", async () => {
  const result = await deliverPurchase(order,config,async (url,init)=>{
    assert.equal(url,"https://graph.facebook.com/v25.0/1591652472335986/events");
    assert.equal(init.headers.Authorization,"Bearer "+config.accessToken);
    assert.equal(init.redirect,"error");
    const body = JSON.parse(init.body);
    assert.equal(body.test_event_code,config.testEventCode);
    assert.equal(body.data.length,1);
    return Response.json({events_received:1});
  },now);
  assert.equal(result.status,"test-accepted");
  assert.ok(!JSON.stringify(result).includes(config.accessToken));
});
test("provider failure, empty acknowledgement and transport failure fail closed", async () => {
  for (const response of [Response.json({error:{message:"secret"}},{status:400}),Response.json({events_received:0}),new Response("invalid")])
    await assert.rejects(deliverPurchase(order,config,async()=>response,now),/CAPI_(NOT_ACKNOWLEDGED|INVALID_RESPONSE)/);
  await assert.rejects(deliverPurchase(order,config,async()=>{throw Error("sensitive-token")},now),{message:"CAPI_TRANSPORT_ERROR"});
});

