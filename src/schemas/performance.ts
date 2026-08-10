import { z } from "zod";

export const MarketingPlatformEnum = z.enum(["google-ads", "meta-ads", "overall"]);

export const MarketingPerformanceSchema = z.object({
  id: z.string().optional(),
  campaignId: z.string().optional(),
  platform: z.union([MarketingPlatformEnum, z.string()]).optional(),
  date: z.string().optional(),
  spend: z.number({ required_error: "spend is required" }).min(0, "spend must be non-negative"),
  roas: z.number({ required_error: "roas is required" }).min(0, "roas must be non-negative"),
  conversions: z.number({ required_error: "conversions is required" }).min(0, "conversions must be non-negative"),
  impressions: z.number().min(0).optional(),
  clicks: z.number().min(0).optional(),
  ctr: z.number().min(0).optional(),
  cpa: z.number().min(0).optional(),
  revenue: z.number().min(0).optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const MarketingPerformancePartialSchema = MarketingPerformanceSchema.partial();

export const CreateMarketingPerformanceSchema = MarketingPerformanceSchema;

export const MarketingPerformanceQuerySchema = z.object({
  campaignId: z.string().optional(),
  platform: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  limit: z.coerce.number().min(1).max(1000).optional(),
  offset: z.coerce.number().min(0).optional(),
});

export type MarketingPerformance = {
  id?: string | undefined;
  campaignId?: string | undefined;
  platform?: "google-ads" | "meta-ads" | "overall" | string | undefined;
  date?: string | undefined;
  spend: number;
  roas: number;
  conversions: number;
  impressions?: number | undefined;
  clicks?: number | undefined;
  ctr?: number | undefined;
  cpa?: number | undefined;
  revenue?: number | undefined;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
};

export type MarketingPerformanceInput = z.infer<typeof CreateMarketingPerformanceSchema>;
export type MarketingPerformanceQuery = z.infer<typeof MarketingPerformanceQuerySchema>;

export function validateMarketingPerformance(data: unknown): MarketingPerformance {
  return MarketingPerformanceSchema.parse(data) as MarketingPerformance;
}

export function validatePartialMarketingPerformance(data: unknown): Partial<MarketingPerformance> {
  return MarketingPerformancePartialSchema.parse(data) as Partial<MarketingPerformance>;
}

export function safeValidateMarketingPerformance(data: unknown) {
  return MarketingPerformanceSchema.safeParse(data);
}
