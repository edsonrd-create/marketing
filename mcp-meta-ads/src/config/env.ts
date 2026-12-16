import { z } from "zod";
import { loadEnv } from "@mcp-marketing/shared";

const metaAdsEnvSchema = z.object({
  META_ACCESS_TOKEN: z.string().min(1),
  META_AD_ACCOUNT_ID: z.string().min(1),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v27.0"),
  META_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().max(60_000).default(15_000),
  META_TEST_MODE: z.enum(["true", "false"]).optional().transform((value) => value === "true"),
});

export type MetaAdsEnv = z.infer<typeof metaAdsEnvSchema>;

export function loadMetaAdsEnv(): MetaAdsEnv {
  return loadEnv({
    schema: metaAdsEnvSchema,
  });
}
