import { AppError, ErrorCode } from "@mcp-marketing/shared";
import type { MetaAdsEnv } from "../config/env.js";

export class MetaAdsAuthService {
  private initialized = false;

  constructor(private readonly env: MetaAdsEnv) {}

  isInitialized(): boolean {
    return this.initialized;
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    if (!this.env.META_ACCESS_TOKEN || this.env.META_ACCESS_TOKEN.trim() === "") {
      throw new AppError({
        code: ErrorCode.CONFIG,
        message: "META_ACCESS_TOKEN is required",
      });
    }

    if (!this.env.META_AD_ACCOUNT_ID || this.env.META_AD_ACCOUNT_ID.trim() === "") {
      throw new AppError({
        code: ErrorCode.CONFIG,
        message: "META_AD_ACCOUNT_ID is required",
      });
    }

    // The server performs a live /act_{id} Graph API request after this
    // local configuration check. There is intentionally no production bypass.
    this.initialized = true;
  }

  getAuthorizationHeader(): string {
    return `Bearer ${this.env.META_ACCESS_TOKEN}`;
  }

  getAdAccountId(): string {
    return this.env.META_AD_ACCOUNT_ID;
  }
}
