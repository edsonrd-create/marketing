import type { FastifyInstance } from "fastify";
import type { AppContext } from "../core/context.js";
import { getFirebaseCampaigns } from "../services/firebaseService.js";

export interface ScopeDetail {
  scope: string;
  name: string;
  purpose: string;
  required: boolean;
  category: "core" | "reporting" | "management" | "identity";
}

export interface PlatformOAuthConfig {
  platform: "google-ads" | "meta-ads";
  displayName: string;
  configured: boolean;
  status: "ready" | "partially_configured" | "pending_configuration";
  requiredScopes: ScopeDetail[];
  credentialsCheck: Record<string, boolean>;
  missingCredentials: string[];
  recommendations: string[];
}

export async function registerConfigRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const getOAuthConfig = async () => {
    const env = ctx.config.env;

    let campaignsCount = { googleAds: 0, metaAds: 0 };
    try {
      const campaigns = await getFirebaseCampaigns();
      campaignsCount.googleAds = campaigns.filter((c) => c.platform === "google-ads").length;
      campaignsCount.metaAds = campaigns.filter((c) => c.platform === "meta-ads").length;
    } catch {
      // Fallback
    }

    // --- GOOGLE ADS OAUTH SCOPES ANALYSIS ---
    const hasGoogleClientId = Boolean(env.GOOGLE_ADS_CLIENT_ID);
    const hasGoogleClientSecret = Boolean(env.GOOGLE_ADS_CLIENT_SECRET);
    const hasGoogleDeveloperToken = Boolean(env.GOOGLE_ADS_DEVELOPER_TOKEN);
    const hasGoogleRefreshToken = Boolean(env.GOOGLE_ADS_REFRESH_TOKEN);
    const hasGoogleCustomerId = Boolean(env.GOOGLE_ADS_CUSTOMER_ID);

    const googleMissing: string[] = [];
    if (!hasGoogleClientId) googleMissing.push("GOOGLE_ADS_CLIENT_ID");
    if (!hasGoogleClientSecret) googleMissing.push("GOOGLE_ADS_CLIENT_SECRET");
    if (!hasGoogleDeveloperToken) googleMissing.push("GOOGLE_ADS_DEVELOPER_TOKEN");
    if (!hasGoogleRefreshToken) googleMissing.push("GOOGLE_ADS_REFRESH_TOKEN");
    if (!hasGoogleCustomerId) googleMissing.push("GOOGLE_ADS_CUSTOMER_ID");

    const isGoogleFullyConfigured = googleMissing.length === 0;
    const isGooglePartiallyConfigured = !isGoogleFullyConfigured && (hasGoogleClientId || hasGoogleDeveloperToken);

    const googleScopes: ScopeDetail[] = [
      {
        scope: "https://www.googleapis.com/auth/adwords",
        name: "Google Ads API",
        purpose: "Acesso total para criar, alterar e gerenciar campanhas, grupos de anúncios, orçamentos e relatórios no Google Ads.",
        required: true,
        category: "management",
      },
      {
        scope: "https://www.googleapis.com/auth/userinfo.email",
        name: "Google Account Email",
        purpose: "Identificação do e-mail do usuário autenticado no ecossistema Google Ads.",
        required: false,
        category: "identity",
      },
      {
        scope: "https://www.googleapis.com/auth/userinfo.profile",
        name: "Google Account Profile",
        purpose: "Obtenção do perfil básico do operador autenticado no ecossistema.",
        required: false,
        category: "identity",
      },
    ];

    const googleOAuthConfig: PlatformOAuthConfig = {
      platform: "google-ads",
      displayName: "Google Ads API (OAuth 2.0)",
      configured: isGoogleFullyConfigured,
      status: isGoogleFullyConfigured
        ? "ready"
        : isGooglePartiallyConfigured
        ? "partially_configured"
        : "pending_configuration",
      requiredScopes: googleScopes,
      credentialsCheck: {
        hasClientId: hasGoogleClientId,
        hasClientSecret: hasGoogleClientSecret,
        hasDeveloperToken: hasGoogleDeveloperToken,
        hasRefreshToken: hasGoogleRefreshToken,
        hasCustomerId: hasGoogleCustomerId,
      },
      missingCredentials: googleMissing,
      recommendations: isGoogleFullyConfigured
        ? ["Escopos do Google Ads configurados e válidos. Prontos para execução."]
        : [
            `Credenciais ausentes: ${googleMissing.join(", ")}.`,
            "Verifique o escopo obrigatório 'https://www.googleapis.com/auth/adwords' no Google Cloud Console.",
          ],
    };

    // --- META ADS OAUTH SCOPES ANALYSIS ---
    const hasMetaAccessToken = Boolean(env.META_ACCESS_TOKEN);
    const hasMetaAdAccountId = Boolean(env.META_AD_ACCOUNT_ID);

    const metaMissing: string[] = [];
    if (!hasMetaAccessToken) metaMissing.push("META_ACCESS_TOKEN");
    if (!hasMetaAdAccountId) metaMissing.push("META_AD_ACCOUNT_ID");

    const isMetaFullyConfigured = metaMissing.length === 0;
    const isMetaPartiallyConfigured = !isMetaFullyConfigured && (hasMetaAccessToken || hasMetaAdAccountId);

    const metaScopes: ScopeDetail[] = [
      {
        scope: "ads_management",
        name: "Meta Ads Management",
        purpose: "Permissão para criar, editar, pausar e otimizar campanhas e conjuntos de anúncios na Meta Ads Graph API.",
        required: true,
        category: "management",
      },
      {
        scope: "ads_read",
        name: "Meta Ads Read Insights",
        purpose: "Permissão para leitura de métricas de desempenho, ROI, impressões e cliques do Meta Marketing API.",
        required: true,
        category: "reporting",
      },
      {
        scope: "business_management",
        name: "Meta Business Manager Access",
        purpose: "Acesso a contas de anúncios associadas ao Gerenciador de Negócios da Meta.",
        required: false,
        category: "core",
      },
    ];

    const metaOAuthConfig: PlatformOAuthConfig = {
      platform: "meta-ads",
      displayName: "Meta Marketing API (Graph API OAuth)",
      configured: isMetaFullyConfigured,
      status: isMetaFullyConfigured
        ? "ready"
        : isMetaPartiallyConfigured
        ? "partially_configured"
        : "pending_configuration",
      requiredScopes: metaScopes,
      credentialsCheck: {
        hasAccessToken: hasMetaAccessToken,
        hasAdAccountId: hasMetaAdAccountId,
      },
      missingCredentials: metaMissing,
      recommendations: isMetaFullyConfigured
        ? ["Permissões do Meta Ads configuradas e ativas."]
        : [
            `Credenciais ausentes: ${metaMissing.join(", ")}.`,
            "Certifique-se de que o User Access Token possui os escopos 'ads_management' e 'ads_read' concedidos na Meta App Dashboard.",
          ],
    };

    const overallReady = isGoogleFullyConfigured && isMetaFullyConfigured;

    return {
      timestamp: new Date().toISOString(),
      projectContext: {
        appName: ctx.config.profile.app || "Marketing Brain",
        environment: ctx.config.env.NODE_ENV,
        activeCampaignsInContext: campaignsCount,
        hasActiveGoogleAdsContext: campaignsCount.googleAds > 0 || isGoogleFullyConfigured,
        hasActiveMetaAdsContext: campaignsCount.metaAds > 0 || isMetaFullyConfigured,
      },
      platforms: {
        googleAds: googleOAuthConfig,
        metaAds: metaOAuthConfig,
      },
      integrationReadiness: {
        ready: overallReady,
        googleAdsReady: isGoogleFullyConfigured,
        metaAdsReady: isMetaFullyConfigured,
        summary: overallReady
          ? "Todas as integrações OAuth (Google e Meta Ads) estão com escopos e credenciais prontos para produção."
          : `Integrações pendentes de configuração: ${[
              !isGoogleFullyConfigured ? "Google Ads" : null,
              !isMetaFullyConfigured ? "Meta Ads" : null,
            ]
              .filter(Boolean)
              .join(" e ")}.`,
      },
    };
  };

  app.get("/api/config/oauth", getOAuthConfig);
  app.get("/api/config/oauth-scopes", getOAuthConfig);
  app.get("/api/oauth/scopes", getOAuthConfig);
  app.get("/api/whatsapp/config/scopes", getOAuthConfig);
}
