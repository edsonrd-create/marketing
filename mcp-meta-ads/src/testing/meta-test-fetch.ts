/**
 * Deterministic Graph API transport used only by the MCP smoke harness.
 * Server startup rejects META_TEST_MODE outside NODE_ENV=test.
 */
export function createMetaAdsTestFetch(): typeof fetch {
  return (async (input: RequestInfo | URL): Promise<Response> => {
    const url = input instanceof URL ? input : new URL(String(input));
    const path = url.pathname;
    let payload: unknown;

    if (path.endsWith("/act_123456789")) {
      payload = { id: "act_123456789", name: "Meta Ads Smoke Account", currency: "BRL", timezone_name: "America/Sao_Paulo", account_status: 1 };
    } else if (path.endsWith("/act_123456789/campaigns")) {
      payload = { data: [{ id: "2001", name: "Smoke Campaign", status: "PAUSED", effective_status: "PAUSED", objective: "OUTCOME_TRAFFIC" }] };
    } else if (path.endsWith("/act_123456789/adsets")) {
      payload = { data: [{ id: "3001", name: "Smoke Ad Set", campaign_id: "2001", status: "PAUSED", optimization_goal: "LINK_CLICKS" }] };
    } else if (path.endsWith("/act_123456789/ads")) {
      payload = { data: [{ id: "4001", name: "Smoke Ad", campaign_id: "2001", adset_id: "3001", status: "PAUSED" }] };
    } else if (path.endsWith("/act_123456789/adspixels")) {
      payload = { data: [{ id: "5001", name: "Smoke Pixel", last_fired_time: "2026-12-15T20:00:00+0000" }] };
    } else if (path.endsWith("/4001")) {
      payload = { id: "4001", name: "Smoke Ad", creative: { id: "4002", name: "Smoke Creative", body: "Test only", call_to_action_type: "ORDER_NOW", link_url: "https://example.invalid" } };
    } else if (path.endsWith("/act_123456789/insights")) {
      payload = { data: [{ campaign_id: "2001", campaign_name: "Smoke Campaign", spend: "100.00", impressions: "1000", clicks: "40", actions: [{ action_type: "omni_purchase", value: "1" }], action_values: [{ action_type: "omni_purchase", value: "99.90" }] }] };
    } else {
      return new Response(JSON.stringify({ error: { message: "Unknown test endpoint", code: 100 } }), { status: 404, headers: { "Content-Type": "application/json" } });
    }

    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}
