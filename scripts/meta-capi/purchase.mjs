import { createHash } from "node:crypto";

const fail = (code) => { throw new Error(code); };
const hash = (v) => createHash("sha256").update(v).digest("hex");

// Only trusted, server-side payment records may be supplied by the future outbox.
export function buildPurchase(order, now = Date.now()) {
  if (!order || order.paymentStatus !== "paid" || order.cancelled !== false || order.isTest !== false)
    fail("PURCHASE_NOT_ELIGIBLE");
  if (order.attributionConsent !== true) fail("ATTRIBUTION_NOT_AUTHORIZED");
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(order.storeId ?? "") || !/^[a-zA-Z0-9_-]{1,80}$/.test(String(order.orderId ?? "")))
    fail("INVALID_ORDER_ID");
  if (!Number.isSafeInteger(order.totalCents) || order.totalCents <= 0) fail("INVALID_ORDER_VALUE");
  const paidAt = Date.parse(order.paidAt);
  if (!Number.isFinite(paidAt) || paidAt > now || now - paidAt >= 7 * 86400000) fail("INVALID_EVENT_TIME");
  // Only these sources are supported until their channel-specific contracts are validated.
  if (!["website", "physical_store"].includes(order.actionSource)) fail("UNSUPPORTED_SOURCE");
  const userData = {};
  if (typeof order.phoneE164 === "string" && /^\+55\d{10,11}$/.test(order.phoneE164))
    userData.ph = [hash(order.phoneE164.slice(1))];
  if (typeof order.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.email.trim()))
    userData.em = [hash(order.email.trim().toLowerCase())];
  if (order.actionSource === "website") {
    let url;
    try { url = new URL(order.eventSourceUrl); } catch { fail("INVALID_EVENT_SOURCE_URL"); }
    if (url.protocol !== "https:" || url.username || url.password) fail("INVALID_EVENT_SOURCE_URL");
    if (typeof order.clientUserAgent !== "string" || !order.clientUserAgent.trim() || order.clientUserAgent.length > 1024)
      fail("MISSING_CLIENT_USER_AGENT");
    if (typeof order.fbp === "string" && /^fb\.\d+\.\d+\.\d+$/.test(order.fbp)) userData.fbp = order.fbp;
    if (typeof order.fbc === "string" && /^fb\.\d+\.\d+\.[\w-]{1,512}$/.test(order.fbc)) userData.fbc = order.fbc;
    if (!Object.keys(userData).length) fail("MISSING_MATCH_DATA");
    userData.client_user_agent = order.clientUserAgent;
    // Avoid sending order details or identifiers embedded in URL paths/queries.
    url.search = ""; url.hash = "";
    return { event_name:"Purchase",event_time:Math.floor(paidAt/1000),event_id:"gx:"+order.storeId+":"+order.orderId+":purchase",
      action_source:"website",event_source_url:url.origin,user_data:userData,custom_data:{value:order.totalCents/100,currency:"BRL"} };
  }
  if (!Object.keys(userData).length) fail("MISSING_MATCH_DATA");
  return { event_name:"Purchase",event_time:Math.floor(paidAt/1000),event_id:"gx:"+order.storeId+":"+order.orderId+":purchase",
    action_source:order.actionSource,user_data:userData,custom_data:{value:order.totalCents/100,currency:"BRL"} };
}

// Disabled by default. No network calls in dry-run. No automatic retries:
// persist event_id and lease/retry state in the PDV outbox before enabling live delivery.
export async function deliverPurchase(order, config, fetchImpl = fetch, now = Date.now()) {
  const event = buildPurchase(order, now);
  if (config?.mode === "dry-run") return { status:"dry-run",eventId:event.event_id,value:event.custom_data.value };
  if (!["test","live"].includes(config?.mode)) fail("CAPI_DISABLED");
  if (config.mode === "live" && config.liveEnabled !== true) fail("CAPI_DISABLED");
  if (!/^\d{5,32}$/.test(config.pixelId ?? "") || !/^v\d+\.\d+$/.test(config.apiVersion ?? "") ||
      typeof config.accessToken !== "string" || !config.accessToken.trim()) fail("CAPI_CONFIGURATION_REQUIRED");
  if (config.mode === "test" && !/^[A-Za-z0-9_-]{4,100}$/.test(config.testEventCode ?? "")) fail("TEST_EVENT_CODE_REQUIRED");
  if (config.mode === "live" && config.testEventCode) fail("TEST_CODE_IN_LIVE_MODE");
  const body = { data:[event], ...(config.mode === "test" ? {test_event_code:config.testEventCode} : {}) };
  let response;
  try {
    response = await fetchImpl("https://graph.facebook.com/"+config.apiVersion+"/"+config.pixelId+"/events", {
      method:"POST",redirect:"error",headers:{Authorization:"Bearer "+config.accessToken,"Content-Type":"application/json"},
      signal:AbortSignal.timeout(10000),body:JSON.stringify(body)
    });
  } catch { fail("CAPI_TRANSPORT_ERROR"); }
  let result;
  try { result = await response.json(); } catch { fail("CAPI_INVALID_RESPONSE"); }
  if (!response.ok || result?.error || result?.events_received !== 1) fail("CAPI_NOT_ACKNOWLEDGED");
  return {status:config.mode === "test" ? "test-accepted" : "accepted",eventId:event.event_id,eventsReceived:1};
}

