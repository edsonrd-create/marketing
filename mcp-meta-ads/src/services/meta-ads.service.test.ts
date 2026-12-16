import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@mcp-marketing/shared";
import { getPrimaryPurchaseMetrics, MetaAdsService } from "./meta-ads.service.js";

const TOKEN = "test-meta-token-never-in-url";
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

describe("MetaAdsService — live Graph API", () => {
  let fetchImpl: ReturnType<typeof vi.fn>;
  let service: MetaAdsService;

  beforeEach(() => {
    fetchImpl = vi.fn();
    service = new MetaAdsService({
      adAccountId: "act_123456789",
      accessToken: TOKEN,
      apiVersion: "v27.0",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
  });

  it("validates the account against the live Graph API", async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse({ id: "act_123456789", name: "Guto Express", currency: "BRL", timezone_name: "America/Sao_Paulo" }));
    const account = await service.getAccount();
    expect(account.currency).toBe("BRL");
    const [url, init] = fetchImpl.mock.calls[0] as [URL, RequestInit];
    expect(url.pathname).toBe("/v27.0/act_123456789");
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(url.toString()).not.toContain(TOKEN);
  });

  it("lists real campaigns and follows cursor pagination", async () => {
    fetchImpl
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "1", name: "Campanha A" }, { id: "2", name: "Campanha B" }], paging: { cursors: { after: "cursor-2" } } }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "3", name: "Campanha C" }] }));
    const campaigns = await service.listCampaigns(3);
    expect(campaigns.map((campaign) => campaign.id)).toEqual(["1", "2", "3"]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const secondUrl = fetchImpl.mock.calls[1]?.[0] as URL;
    expect(secondUrl.searchParams.get("after")).toBe("cursor-2");
  });

  it("reads custom insights dates and keeps the token out of the URL", async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse({ data: [{ spend: "100.00", impressions: "2000" }] }));
    const result = await service.getInsights({ level: "campaign", since: "2026-12-01", until: "2026-12-15" });
    expect(result.rows).toHaveLength(1);
    expect(result.dateRange).toEqual({ since: "2026-12-01", until: "2026-12-15" });
    const [url, init] = fetchImpl.mock.calls[0] as [URL, RequestInit];
    expect(url.searchParams.get("time_range")).toBe(JSON.stringify({ since: "2026-12-01", until: "2026-12-15" }));
    expect(url.searchParams.get("date_preset")).toBeNull();
    expect(url.toString()).not.toContain(TOKEN);
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("retrieves the real creative for an ad id", async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse({ id: "77", name: "Anúncio", creative: { id: "88", name: "Oferta Guto", body: "Peça pelo app", call_to_action_type: "ORDER_NOW", link_url: "https://example.com" } }));
    const creative = await service.getCreative("77");
    expect((creative.creative as Record<string, unknown>).call_to_action_type).toBe("ORDER_NOW");
    const [url] = fetchImpl.mock.calls[0] as [URL, RequestInit];
    expect(url.pathname).toBe("/v27.0/77");
  });

  it("paginates insights without dropping rows", async () => {
    fetchImpl
      .mockResolvedValueOnce(jsonResponse({ data: [{ campaign_id: "1", spend: "10" }], paging: { cursors: { after: "insight-cursor" } } }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ campaign_id: "2", spend: "20" }] }));
    const result = await service.getInsights({ level: "campaign", datePreset: "last_30d", limit: 2 });
    expect(result.rows.map((row) => row.campaign_id)).toEqual(["1", "2"]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const secondUrl = fetchImpl.mock.calls[1]?.[0] as URL;
    expect(secondUrl.searchParams.get("after")).toBe("insight-cursor");
  });

  it("prefers one canonical purchase action instead of summing overlapping Meta actions", () => {
    expect(getPrimaryPurchaseMetrics({
      actions: [{ action_type: "purchase", value: "5" }, { action_type: "omni_purchase", value: "3" }],
      action_values: [{ action_type: "purchase", value: "500" }, { action_type: "omni_purchase", value: "150" }],
    })).toEqual({ count: 3, value: 150, sourceActionType: "omni_purchase" });
  });

  it("maps expired or invalid tokens to an auth error without exposing the token", async () => {
    fetchImpl.mockResolvedValueOnce(jsonResponse({ error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190, fbtrace_id: "trace-1" } }, 401));
    const error = await service.getAccount().catch((value: unknown) => value);
    expect(error).toMatchObject({ code: "AUTH" });
    expect(String(error)).not.toContain(TOKEN);
  });

  it("rejects invalid or reversed date ranges before making an API call", async () => {
    await expect(service.getInsights({ level: "account", since: "2026-12-16", until: "2026-12-01" })).rejects.toBeInstanceOf(AppError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("creates evidence-based recommendations without changing campaigns", async () => {
    fetchImpl
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "10", name: "Tráfego", status: "PAUSED", objective: "OUTCOME_TRAFFIC" }] }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ campaign_id: "10", campaign_name: "Tráfego", spend: "90.00", actions: [{ action_type: "omni_purchase", value: "2" }], action_values: [{ action_type: "omni_purchase", value: "0" }] }] }));
    const result = await service.getRecommendations({ datePreset: "last_30d" });
    expect(result.recommendations.some((item) => item.type === "purchase_value_tracking")).toBe(true);
    expect(result.recommendations.some((item) => item.type === "objective_test")).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
