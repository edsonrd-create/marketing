import { z } from "zod";
import { structuredResult, withToolErrorHandling } from "@mcp-marketing/shared";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { MetaAdsService } from "../services/meta-ads.service.js";

type ToolHandler = (args: Record<string, unknown>) => Promise<CallToolResult>;
function toolHandler(handler: ToolHandler): ToolHandler {
  return withToolErrorHandling(handler) as ToolHandler;
}

const limitSchema = z.number().int().min(1).max(500).optional();
const datePresetSchema = z.enum(["today", "yesterday", "last_7d", "last_14d", "last_30d", "this_month", "last_month", "maximum"]).optional();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

export function registerMetaAdsTools(server: McpServer, service: MetaAdsService): void {
  server.tool(
    "test_connection",
    "Validate the live Meta Graph API connection and return the selected ad account metadata. Read-only.",
    {},
    toolHandler(async () => {
      const account = await service.getAccount();
      return structuredResult({ connected: true, account, apiVersion: service.getApiVersion() });
    }),
  );

  server.tool(
    "list_campaigns",
    "List real campaigns from the connected Meta Ads account. No mock or seeded data is returned. Read-only.",
    { limit: limitSchema },
    toolHandler(async ({ limit }) => {
      const campaigns = await service.listCampaigns(limit === undefined ? 100 : Number(limit));
      return structuredResult({ campaigns, adAccountId: service.getAdAccountId(), count: campaigns.length });
    }),
  );

  server.tool(
    "list_adsets",
    "List real Meta ad sets, including optimization goal, budget, attribution and targeting settings. Read-only.",
    { campaign_id: z.string().min(1).optional(), limit: limitSchema },
    toolHandler(async ({ campaign_id, limit }) => {
      const adsets = await service.listAdSets(campaign_id === undefined ? undefined : String(campaign_id), limit === undefined ? 100 : Number(limit));
      return structuredResult({ adsets, adAccountId: service.getAdAccountId(), count: adsets.length });
    }),
  );

  server.tool(
    "list_ads",
    "List real Meta ads and their effective delivery status. Read-only.",
    { campaign_id: z.string().min(1).optional(), limit: limitSchema },
    toolHandler(async ({ campaign_id, limit }) => {
      const ads = await service.listAds(campaign_id === undefined ? undefined : String(campaign_id), limit === undefined ? 100 : Number(limit));
      return structuredResult({ ads, adAccountId: service.getAdAccountId(), count: ads.length });
    }),
  );

  server.tool(
    "get_creative",
    "Inspect the real creative copy, destination URL, call to action and media references for one Meta ad. Read-only.",
    { ad_id: z.string().min(1) },
    toolHandler(async ({ ad_id }) => {
      const creative = await service.getCreative(String(ad_id));
      return structuredResult({ creative, adId: String(ad_id) });
    }),
  );

  server.tool(
    "list_pixels",
    "List Meta Pixels associated with the ad account and their last fired time. Read-only.",
    { limit: limitSchema },
    toolHandler(async ({ limit }) => {
      const pixels = await service.listPixels(limit === undefined ? 100 : Number(limit));
      return structuredResult({ pixels, adAccountId: service.getAdAccountId(), count: pixels.length });
    }),
  );

  server.tool(
    "get_insights",
    "Read Meta Ads performance metrics by account, campaign, ad set or ad. Includes spend, clicks, impressions, actions and action values. Do not sum overlapping action types; purchase counts prefer omni_purchase, then purchase, then pixel purchase.",
    {
      level: z.enum(["account", "campaign", "adset", "ad"]).default("campaign"),
      date_preset: datePresetSchema,
      since: dateSchema,
      until: dateSchema,
      object_id: z.string().min(1).optional(),
      time_increment: z.union([z.number().int().min(1).max(90), z.enum(["all_days", "monthly"])]).optional(),
      breakdowns: z.array(z.enum(["publisher_platform", "platform_position", "age", "gender", "country", "region", "impression_device"])).optional(),
      limit: limitSchema,
    },
    toolHandler(async (args) => {
      const input: {
        level: "account" | "campaign" | "adset" | "ad";
        datePreset?: string; since?: string; until?: string; objectId?: string;
        timeIncrement?: number | "all_days" | "monthly"; breakdowns?: string[]; limit?: number;
      } = { level: String(args.level ?? "campaign") as "account" | "campaign" | "adset" | "ad" };
      if (args.date_preset !== undefined) input.datePreset = String(args.date_preset);
      if (args.since !== undefined) input.since = String(args.since);
      if (args.until !== undefined) input.until = String(args.until);
      if (args.object_id !== undefined) input.objectId = String(args.object_id);
      if (args.time_increment !== undefined) input.timeIncrement = args.time_increment as number | "all_days" | "monthly";
      if (Array.isArray(args.breakdowns)) input.breakdowns = args.breakdowns.map(String);
      if (args.limit !== undefined) input.limit = Number(args.limit);
      const insights = await service.getInsights(input);
      return structuredResult(insights);
    }),
  );

  server.tool(
    "get_recommendations",
    "Generate evidence-based, read-only campaign recommendations from live Meta campaign settings and insights. Never changes budgets, status or ads.",
    { date_preset: datePresetSchema, since: dateSchema, until: dateSchema },
    toolHandler(async (args) => {
      const input: { datePreset?: string; since?: string; until?: string } = {};
      if (args.date_preset !== undefined) input.datePreset = String(args.date_preset);
      if (args.since !== undefined) input.since = String(args.since);
      if (args.until !== undefined) input.until = String(args.until);
      return structuredResult(await service.getRecommendations(input));
    }),
  );
}
