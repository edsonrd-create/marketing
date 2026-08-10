import {
  AppError,
  ErrorCode,
  ExternalApiError,
  ValidationError,
  isAppError,
} from "@mcp-marketing/shared";

export { AppError, ErrorCode, ExternalApiError, ValidationError, isAppError };

export class AuthenticationError extends AppError {
  constructor(message = "Authentication failed", details?: unknown, cause?: unknown) {
    super({
      code: ErrorCode.AUTH,
      message,
      details,
      cause,
      statusCode: 401,
    });
    this.name = "AuthenticationError";
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found", details?: unknown, cause?: unknown) {
    super({
      code: ErrorCode.NOT_FOUND,
      message,
      details,
      cause,
      statusCode: 404,
    });
    this.name = "NotFoundError";
  }
}

export class RateLimitError extends AppError {
  constructor(message = "Rate limit exceeded", details?: unknown, cause?: unknown) {
    super({
      code: ErrorCode.EXTERNAL,
      message,
      details,
      cause,
      statusCode: 429,
    });
    this.name = "RateLimitError";
  }
}

export class GoogleAdsError extends ExternalApiError {
  readonly googleErrorCode?: string | undefined;

  constructor(message: string, details?: unknown, cause?: unknown, googleErrorCode?: string) {
    super("Google Ads", message, details, cause);
    this.name = "GoogleAdsError";
    this.googleErrorCode = googleErrorCode;
  }
}

export class MetaAdsError extends ExternalApiError {
  readonly fbCode?: number | undefined;
  readonly fbSubcode?: number | undefined;
  readonly fbTraceId?: string | undefined;

  constructor(
    message: string,
    details?: unknown,
    cause?: unknown,
    fbCode?: number,
    fbSubcode?: number,
    fbTraceId?: string,
  ) {
    super("Meta Ads", message, details, cause);
    this.name = "MetaAdsError";
    this.fbCode = fbCode;
    this.fbSubcode = fbSubcode;
    this.fbTraceId = fbTraceId;
  }
}

/**
 * Maps raw error response/object from Meta Graph API / Meta Ads SDK
 * into a standardized application error.
 */
export function mapMetaAdsError(rawError: unknown): AppError {
  if (isAppError(rawError)) {
    return rawError;
  }

  const errObj = rawError as Record<string, unknown> | null | undefined;
  const responseData = errObj?.response as Record<string, unknown> | undefined;
  const metaError = (responseData?.data as Record<string, unknown> | undefined)?.error || errObj?.error || errObj;

  if (metaError && typeof metaError === "object") {
    const errorRecord = metaError as Record<string, unknown>;
    const message = (typeof errorRecord.message === "string" ? errorRecord.message : undefined) || (typeof errObj?.message === "string" ? errObj.message : undefined) || "Meta Ads API Error";
    const code = typeof errorRecord.code === "number" ? errorRecord.code : undefined;
    const subcode = typeof errorRecord.error_subcode === "number" ? errorRecord.error_subcode : undefined;
    const traceId = typeof errorRecord.fbtrace_id === "string" ? errorRecord.fbtrace_id : undefined;
    const type = typeof errorRecord.type === "string" ? errorRecord.type : undefined;

    // Auth / OAuth errors
    if (code === 190 || code === 102 || type === "OAuthException" || subcode === 463 || subcode === 467) {
      return new AuthenticationError(`Meta Ads Auth Error: ${message}`, { code, subcode, traceId }, rawError);
    }

    // Rate Limiting (codes 4, 17, 32, 613)
    if (code === 4 || code === 17 || code === 32 || code === 613) {
      return new RateLimitError(`Meta Ads Rate Limit Exceeded: ${message}`, { code, subcode, traceId }, rawError);
    }

    // Validation Error (code 100)
    if (code === 100) {
      return new ValidationError(`Meta Ads Validation Error: ${message}`, { code, subcode, traceId }, rawError);
    }

    return new MetaAdsError(message, { code, subcode, traceId, type }, rawError, code, subcode, traceId);
  }

  const fallbackMsg = rawError instanceof Error ? rawError.message : String(rawError || "Unknown Meta Ads error");
  return new MetaAdsError(fallbackMsg, { rawError }, rawError);
}

/**
 * Maps raw error response/object from Google Ads API / SDK
 * into a standardized application error.
 */
export function mapGoogleAdsError(rawError: unknown): AppError {
  if (isAppError(rawError)) {
    return rawError;
  }

  const errObj = rawError as Record<string, unknown> | null | undefined;
  const responseObj = errObj?.response as Record<string, unknown> | undefined;
  const responseData = responseObj?.data as Record<string, unknown> | undefined;
  const googleFailure = errObj?.errors || responseData?.error || errObj?.details;

  let message = (typeof errObj?.message === "string" ? errObj.message : undefined) || "Google Ads API Error";
  let errorCodeStr: string | undefined;

  if (Array.isArray(googleFailure) && googleFailure.length > 0) {
    const firstError = googleFailure[0] as Record<string, unknown>;
    if (typeof firstError.message === "string") {
      message = firstError.message;
    }
    if (firstError.errorCode && typeof firstError.errorCode === "object") {
      const errorCodeObj = firstError.errorCode as Record<string, unknown>;
      const keys = Object.keys(errorCodeObj);
      if (keys.length > 0) {
        const key = keys[0];
        errorCodeStr = `${key}.${String(errorCodeObj[key])}`;
      }
    }
  } else if (errObj?.status || errObj?.code) {
    const status = errObj.status || errObj.code;
    const statusStr = String(status);
    if (status === 16 || status === 401 || status === 403 || statusStr.includes("UNAUTHENTICATED")) {
      return new AuthenticationError(`Google Ads Auth Error: ${message}`, { status }, rawError);
    }
    if (status === 8 || status === 429 || statusStr.includes("RESOURCE_EXHAUSTED")) {
      return new RateLimitError(`Google Ads Quota Exceeded: ${message}`, { status }, rawError);
    }
    if (status === 3 || status === 400 || statusStr.includes("INVALID_ARGUMENT")) {
      return new ValidationError(`Google Ads Validation Error: ${message}`, { status }, rawError);
    }
    if (status === 5 || status === 404 || statusStr.includes("NOT_FOUND")) {
      return new NotFoundError(`Google Ads Resource Not Found: ${message}`, { status }, rawError);
    }
  }

  if (errorCodeStr?.toLowerCase().includes("authentication") || errorCodeStr?.toLowerCase().includes("authorization")) {
    return new AuthenticationError(`Google Ads Auth Error: ${message}`, { googleErrorCode: errorCodeStr }, rawError);
  }

  if (errorCodeStr?.toLowerCase().includes("quota") || errorCodeStr?.toLowerCase().includes("rate")) {
    return new RateLimitError(`Google Ads Rate Limit Exceeded: ${message}`, { googleErrorCode: errorCodeStr }, rawError);
  }

  return new GoogleAdsError(message, { errorCode: errorCodeStr }, rawError, errorCodeStr);
}

/**
 * Translates raw API errors from third-party services into standardized application-specific errors.
 */
export function mapThirdPartyError(provider: string, rawError: unknown): AppError {
  if (isAppError(rawError)) {
    return rawError;
  }

  const providerLower = provider.toLowerCase();
  if (providerLower.includes("meta") || providerLower.includes("facebook")) {
    return mapMetaAdsError(rawError);
  }
  if (providerLower.includes("google")) {
    return mapGoogleAdsError(rawError);
  }

  // Generic HTTP / Axios / Fetch status code mapping
  const errObj = rawError as Record<string, unknown> | null | undefined;
  const responseObj = errObj?.response as Record<string, unknown> | undefined;
  const responseData = responseObj?.data as Record<string, unknown> | undefined;
  const status = errObj?.status || errObj?.statusCode || responseObj?.status;
  const msg =
    (typeof errObj?.message === "string" ? errObj.message : undefined) ||
    (typeof responseData?.message === "string" ? responseData.message : undefined) ||
    `${provider} API Error`;

  if (status === 401 || status === 403) {
    return new AuthenticationError(`${provider} Auth Error: ${msg}`, { status }, rawError);
  }
  if (status === 404) {
    return new NotFoundError(`${provider} Not Found: ${msg}`, { status }, rawError);
  }
  if (status === 400 || status === 422) {
    return new ValidationError(`${provider} Validation Error: ${msg}`, { status }, rawError);
  }
  if (status === 429) {
    return new RateLimitError(`${provider} Rate Limit Exceeded: ${msg}`, { status }, rawError);
  }

  return new ExternalApiError(provider, msg, { status, details: responseData }, rawError);
}
