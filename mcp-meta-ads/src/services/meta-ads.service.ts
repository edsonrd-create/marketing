import { AppError, ErrorCode } from "@mcp-marketing/shared";

export interface MetaAdsServiceOptions {
  adAccountId: string;
  accessToken: string;
  apiVersion?: string;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface MetaAccount {
  id: string;
  name?: string;
  account_status?: number;
  currency?: string;
  timezone_name?: string;
  timezone_offset_hours_utc?: number;
}

export interface MetaCampaign {
  id: string; name: string; status?: string; effective_status?: string;
  objective?: string; daily_budget?: string; lifetime_budget?: string;
  budget_remaining?: string; bid_strategy?: string; created_time?: string;
  updated_time?: string; [key: string]: unknown;
}
export interface MetaAdSet {
  id: string; name: string; campaign_id?: string; status?: string;
  effective_status?: string; optimization_goal?: string; billing_event?: string;
  daily_budget?: string; lifetime_budget?: string;
  promoted_object?: Record<string, unknown>; [key: string]: unknown;
}
export interface MetaAd {
  id: string; name: string; campaign_id?: string; adset_id?: string;
  status?: string; effective_status?: string; creative?: Record<string, unknown>;
  [key: string]: unknown;
}
export interface MetaPixel {
  id: string; name?: string; last_fired_time?: string; creation_time?: string;
  [key: string]: unknown;
}
export interface MetaInsightRow {
  campaign_id?: string; campaign_name?: string; adset_id?: string; adset_name?: string;
  ad_id?: string; ad_name?: string; spend?: string; impressions?: string;
  reach?: string; clicks?: string; inline_link_clicks?: string; ctr?: string;
  cpc?: string; cpm?: string;
  actions?: Array<{ action_type?: string; value?: string }>;
  action_values?: Array<{ action_type?: string; value?: string }>;
  purchase_roas?: Array<{ action_type?: string; value?: string }>;
  date_start?: string; date_stop?: string; [key: string]: unknown;
}
interface MetaEdgeResponse<T> { data?: T[]; paging?: { cursors?: { after?: string }; next?: string } }
interface MetaGraphError { error?: { message?: string; type?: string; code?: number; error_subcode?: number; fbtrace_id?: string } }

const DEFAULT_API_VERSION = "v27.0";
const DEFAULT_INSIGHT_FIELDS = [
  "campaign_id", "campaign_name", "adset_id", "adset_name", "ad_id", "ad_name",
  "spend", "impressions", "reach", "clicks", "inline_link_clicks", "ctr", "cpc", "cpm",
  "actions", "action_values", "purchase_roas", "cost_per_action_type", "date_start", "date_stop",
];
const ALLOWED_BREAKDOWNS = new Set(["publisher_platform", "platform_position", "age", "gender", "country", "region", "impression_device"]);
const ALLOWED_DATE_PRESETS = new Set(["today", "yesterday", "last_7d", "last_14d", "last_30d", "this_month", "last_month", "maximum"]);

function numeric(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}
function findAction(actions: MetaInsightRow["actions"], actionType: string[]): number | null {
  if (!Array.isArray(actions)) return null;
  for (const candidate of actionType) {
    const found = actions.find((item) => item.action_type === candidate);
    if (found) return numeric(found.value);
  }
  return null;
}
export function getPrimaryPurchaseMetrics(row: MetaInsightRow): { count: number | null; value: number | null; sourceActionType: string | null } {
  for (const actionType of ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"]) {
    const count = findAction(row.actions, [actionType]);
    if (count === null) continue;
    return { count, value: findAction(row.action_values, [actionType]), sourceActionType: actionType };
  }
  return { count: null, value: null, sourceActionType: null };
}
function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export class MetaAdsService {
  private readonly adAccountId: string;
  private readonly accessToken: string;
  private readonly apiVersion: string;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private accountMetadata: MetaAccount | undefined;

  constructor(options: MetaAdsServiceOptions) {
    const rawAccountId = options.adAccountId.trim();
    const digits = rawAccountId.startsWith("act_") ? rawAccountId.slice(4) : rawAccountId;
    if (!/^\d{1,32}$/.test(digits)) {
      throw new AppError({ code: ErrorCode.CONFIG, message: "META_AD_ACCOUNT_ID must be a numeric Meta ad account id." });
    }
    if (!options.accessToken.trim()) {
      throw new AppError({ code: ErrorCode.CONFIG, message: "META_ACCESS_TOKEN is required." });
    }
    const apiVersion = options.apiVersion ?? DEFAULT_API_VERSION;
    if (!/^v\d+\.\d+$/.test(apiVersion)) {
      throw new AppError({ code: ErrorCode.CONFIG, message: "META_API_VERSION must use the format vNN.N." });
    }
    this.adAccountId = `act_${digits}`;
    this.accessToken = options.accessToken.trim();
    this.apiVersion = apiVersion;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  getAdAccountId(): string { return this.adAccountId; }
  getApiVersion(): string { return this.apiVersion; }

  private async graphGet<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(`https://graph.facebook.com/${this.apiVersion}/${path.replace(/^\/+/, "")}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${this.accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new AppError({
        code: ErrorCode.EXTERNAL,
        message: timedOut ? "Meta Graph API request timed out." : "Could not reach Meta Graph API.",
        details: { provider: "meta", apiVersion: this.apiVersion, timedOut },
        cause: error,
      });
    }

    let payload: (T & MetaGraphError) | MetaGraphError;
    try {
      payload = (await response.json()) as (T & MetaGraphError) | MetaGraphError;
    } catch (error) {
      throw new AppError({ code: ErrorCode.EXTERNAL, message: "Meta Graph API returned an invalid JSON response.", details: { httpStatus: response.status }, cause: error });
    }

    const apiError = (payload as MetaGraphError).error;
    if (!response.ok || apiError) {
      const code = apiError?.code;
      const authFailure = response.status === 401 || response.status === 403 || code === 190;
      throw new AppError({
        code: authFailure ? ErrorCode.AUTH : ErrorCode.EXTERNAL,
        message: authFailure ? "Meta access token is invalid, expired, or lacks the required permission." : `Meta Graph API request failed${code ? ` (code ${code})` : ""}.`,
        details: {
          httpStatus: response.status, metaCode: code, metaSubcode: apiError?.error_subcode,
          metaType: apiError?.type, traceId: apiError?.fbtrace_id,
          retryable: code === 4 || code === 17 || code === 32 || code === 613 || response.status >= 500,
        },
      });
    }
    return payload as T;
  }

  async getAccount(): Promise<MetaAccount> {
    const account = await this.graphGet<MetaAccount>(this.adAccountId, {
      fields: "id,name,account_status,currency,timezone_name,timezone_offset_hours_utc",
    });
    this.accountMetadata = account;
    return account;
  }

  private async listEdge<T>(path: string, fields: string, limit = 100): Promise<T[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 500);
    const pageSize = Math.min(safeLimit, 100);
    const rows: T[] = [];
    let after: string | undefined;
    for (let page = 0; page < 5 && rows.length < safeLimit; page += 1) {
      const response = await this.graphGet<MetaEdgeResponse<T>>(path, {
        fields, limit: Math.min(pageSize, safeLimit - rows.length), after,
      });
      const data = Array.isArray(response.data) ? response.data : [];
      rows.push(...data);
      after = response.paging?.cursors?.after;
      if (!after || data.length === 0) break;
    }
    return rows.slice(0, safeLimit);
  }

  async listCampaigns(limit = 100): Promise<MetaCampaign[]> {
    return this.listEdge<MetaCampaign>(`${this.adAccountId}/campaigns`,
      "id,name,status,effective_status,objective,daily_budget,lifetime_budget,budget_remaining,bid_strategy,created_time,updated_time", limit);
  }
  async listAdSets(campaignId?: string, limit = 100): Promise<MetaAdSet[]> {
    const parent = campaignId ? this.validateObjectId(campaignId) : this.adAccountId;
    return this.listEdge<MetaAdSet>(`${parent}/adsets`,
      "id,name,campaign_id,status,effective_status,optimization_goal,billing_event,daily_budget,lifetime_budget,promoted_object,bid_strategy,attribution_spec,targeting", limit);
  }
  async listAds(campaignId?: string, limit = 100): Promise<MetaAd[]> {
    const parent = campaignId ? this.validateObjectId(campaignId) : this.adAccountId;
    return this.listEdge<MetaAd>(`${parent}/ads`,
      "id,name,campaign_id,adset_id,status,effective_status,creative,created_time,updated_time", limit);
  }
  async listPixels(limit = 100): Promise<MetaPixel[]> {
    return this.listEdge<MetaPixel>(`${this.adAccountId}/adspixels`,
      "id,name,last_fired_time,creation_time,is_unavailable", limit);
  }

  async getCreative(adId: string): Promise<Record<string, unknown>> {
    const id = this.validateObjectId(adId);
    return this.graphGet<Record<string, unknown>>(id, {
      fields: "id,name,creative{id,name,body,title,call_to_action_type,link_url,object_story_spec,thumbnail_url,image_url,video_id,asset_feed_spec}",
    });
  }

  async getInsights(input: {
    level: "account" | "campaign" | "adset" | "ad";
    datePreset?: string;
    since?: string;
    until?: string;
    objectId?: string;
    timeIncrement?: number | "all_days" | "monthly";
    breakdowns?: string[];
    limit?: number;
  }): Promise<{ accountId: string; currency: string | null; timezone: string | null; level: string; dateRange: Record<string, string>; rows: MetaInsightRow[] }> {
    const hasSince = Boolean(input.since);
    const hasUntil = Boolean(input.until);
    if (hasSince !== hasUntil) {
      throw new AppError({ code: ErrorCode.VALIDATION, message: "Provide both since and until for a custom date range." });
    }

    const dateRange: Record<string, string> = {};
    const safeLimit = Math.min(Math.max(Math.trunc(input.limit ?? 100), 1), 500);
    const params: Record<string, string | number | undefined> = {
      level: input.level,
      fields: DEFAULT_INSIGHT_FIELDS.join(","),
    };
    if (hasSince && hasUntil) {
      if (!validDate(input.since!) || !validDate(input.until!)) {
        throw new AppError({ code: ErrorCode.VALIDATION, message: "Custom dates must be valid YYYY-MM-DD dates." });
      }
      if (input.since! > input.until!) {
        throw new AppError({ code: ErrorCode.VALIDATION, message: "since must be on or before until." });
      }
      params.time_range = JSON.stringify({ since: input.since, until: input.until });
      dateRange.since = input.since!;
      dateRange.until = input.until!;
    } else {
      const preset = input.datePreset ?? "last_30d";
      if (!ALLOWED_DATE_PRESETS.has(preset)) {
        throw new AppError({ code: ErrorCode.VALIDATION, message: "Unsupported Meta date preset." });
      }
      params.date_preset = preset;
      dateRange.datePreset = preset;
    }
    if (input.timeIncrement !== undefined) params.time_increment = input.timeIncrement;
    if (input.breakdowns?.length) {
      const invalid = input.breakdowns.filter((value) => !ALLOWED_BREAKDOWNS.has(value));
      if (invalid.length) {
        throw new AppError({ code: ErrorCode.VALIDATION, message: `Unsupported breakdown: ${invalid.join(", ")}.` });
      }
      params.breakdowns = input.breakdowns.join(",");
    }
    const objectId = input.objectId ? this.validateObjectId(input.objectId) : this.adAccountId;
    const rows: MetaInsightRow[] = [];
    let after: string | undefined;
    for (let page = 0; page < 5 && rows.length < safeLimit; page += 1) {
      const response = await this.graphGet<MetaEdgeResponse<MetaInsightRow>>(`${objectId}/insights`, {
        ...params,
        limit: Math.min(100, safeLimit - rows.length),
        after,
      });
      const data = Array.isArray(response.data) ? response.data : [];
      rows.push(...data);
      after = response.paging?.cursors?.after;
      if (!after || data.length === 0) break;
    }
    return {
      accountId: this.adAccountId,
      currency: this.accountMetadata?.currency ?? null,
      timezone: this.accountMetadata?.timezone_name ?? null,
      level: input.level,
      dateRange,
      rows: rows.slice(0, safeLimit),
    };
  }

  async getRecommendations(input: { datePreset?: string; since?: string; until?: string } = {}): Promise<{
    accountId: string; currency: string | null; timezone: string | null;
    dateRange: Record<string, string>; recommendations: Array<Record<string, unknown>>;
  }> {
    const campaigns = await this.listCampaigns(200);
    const insightInput: {
      level: "campaign"; datePreset?: string; since?: string; until?: string; limit: number;
    } = { level: "campaign", limit: 500 };
    if (input.datePreset) insightInput.datePreset = input.datePreset;
    if (input.since) insightInput.since = input.since;
    if (input.until) insightInput.until = input.until;
    const insights = await this.getInsights(insightInput);
    const recommendations: Array<Record<string, unknown>> = [];

    if (campaigns.length > 0 && campaigns.every((campaign) => campaign.status === "PAUSED" || campaign.effective_status === "PAUSED" || campaign.effective_status === "CAMPAIGN_PAUSED")) {
      recommendations.push({
        priority: "info", type: "delivery_status", title: "Todas as campanhas estão pausadas",
        recommendation: "Não há entrega ativa neste momento. Não reative campanhas automaticamente; valide orçamento, oferta, rastreamento e autorização antes de retomar.",
        evidence: { campaigns: campaigns.length, activeCampaigns: 0 },
      });
    }

    for (const row of insights.rows) {
      const spend = numeric(row.spend);
      const purchase = getPrimaryPurchaseMetrics(row);
      const campaign = campaigns.find((item) => item.id === row.campaign_id);
      const campaignName = String(row.campaign_name ?? campaign?.name ?? row.campaign_id ?? "Campanha sem nome");
      const objective = String(campaign?.objective ?? "");
      if (spend > 0 && (purchase.count ?? 0) === 0) {
        recommendations.push({
          priority: "high", type: "conversion_diagnostic", campaignId: row.campaign_id, campaignName,
          title: "Investimento sem compra atribuída",
          recommendation: "Verifique evento Purchase, destino do anúncio, velocidade da página e etapa de checkout antes de reduzir ou pausar o orçamento.",
          evidence: { spend, purchases: purchase.count, dateRange: insights.dateRange },
        });
      }
      if ((purchase.count ?? 0) > 0 && (purchase.value === null || purchase.value <= 0)) {
        recommendations.push({
          priority: "critical", type: "purchase_value_tracking", campaignId: row.campaign_id, campaignName,
          title: "Compras sem valor financeiro confiável",
          recommendation: "Corrija o envio de value e currency no evento Purchase do Pixel/Conversions API. Não use o ROAS atual para decidir orçamento até validar os valores.",
          evidence: { purchases: purchase.count, purchaseValue: purchase.value, sourceActionType: purchase.sourceActionType },
        });
      }
      if ((purchase.count ?? 0) > 0 && objective.toUpperCase().includes("TRAFFIC")) {
        recommendations.push({
          priority: "medium", type: "objective_test", campaignId: row.campaign_id, campaignName,
          title: "Campanha de tráfego registrou compras",
          recommendation: "Considere um teste controlado de campanha com objetivo de vendas otimizada para Purchase. Preserve a campanha original e compare custo por compra e valor atribuído.",
          evidence: { objective, purchases: purchase.count, spend },
        });
      }
    }
    return {
      accountId: this.adAccountId,
      currency: insights.currency,
      timezone: insights.timezone,
      dateRange: insights.dateRange,
      recommendations,
    };
  }

  private validateObjectId(value: string): string {
    if (!/^\d{1,32}$/.test(value) && !/^act_\d{1,32}$/.test(value)) {
      throw new AppError({ code: ErrorCode.VALIDATION, message: "Meta object id must be numeric or use the act_ prefix." });
    }
    return value;
  }
}
