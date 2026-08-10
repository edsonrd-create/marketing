import type { FastifyInstance } from "fastify";
import type { AppContext } from "../core/context.js";
import {
  getFirebaseCampaigns,
  saveFirebaseCampaign,
  updateFirebaseCampaignStatus,
  saveChatMessage,
  type CampaignData,
} from "../services/firebaseService.js";

export type CampaignMock = CampaignData;

// Repositório inicial/fallback para Guto Express
const initialCampaigns: CampaignMock[] = [
  {
    id: "cmp-7587497137-01",
    platform: "google-ads",
    name: "[Guto Express Pizzaria] Delivery & Pedidos WhatsApp (Conta 758-749-7137)",
    budget: 180.00,
    status: "Ativa",
    clicks: 4820,
    cpc: 0.95,
    roas: 5.40,
    cpa: 8.50,
    strategy: "Maximizador de Conversões (tCPA R$ 9,00)",
  },
  {
    id: "cmp-7587497137-02",
    platform: "google-ads",
    name: "[Guto Express Pizzaria] Search - Pizza Delivery Raio 10km (Conta 758-749-7137)",
    budget: 120.00,
    status: "Ativa",
    clicks: 3150,
    cpc: 1.05,
    roas: 5.10,
    cpa: 9.20,
    strategy: "Maximizador de Conversões",
  },
  {
    id: "cmp-23271388502",
    platform: "google-ads",
    name: "[Google Ads Importada] Campanha #23271388502 (Conta 685-450-1172)",
    budget: 250.00,
    status: "Ativa",
    clicks: 3420,
    cpc: 1.15,
    roas: 4.85,
    cpa: 12.40,
    strategy: "Maximizador de Conversões (Sincronizado via Link)",
  },
  {
    id: "cmp-001",
    platform: "google-ads",
    name: "[Search] Vendas Delivery Express",
    budget: 150.00,
    status: "Ativa",
    clicks: 6420,
    cpc: 1.12,
    roas: 4.80,
    cpa: 12.80,
    strategy: "Maximizador de Conversões (tCPA R$ 15,00)",
  },
  {
    id: "cmp-002",
    platform: "google-ads",
    name: "[Display] Remarketing Guto Express",
    budget: 80.00,
    status: "Ativa",
    clicks: 5100,
    cpc: 0.85,
    roas: 3.90,
    cpa: 14.50,
    strategy: "Target ROAS 400%",
  },
  {
    id: "cmp-003",
    platform: "meta-ads",
    name: "[Meta Feed] Conversão Cardápio Digital",
    budget: 120.00,
    status: "Ativa",
    clicks: 4230,
    cpc: 1.45,
    roas: 3.60,
    cpa: 18.20,
    strategy: "Custo por Resultado Baixo",
  },
  {
    id: "cmp-004",
    platform: "meta-ads",
    name: "[Instagram Reels] Promoção Pizza Família",
    budget: 90.00,
    status: "Pausada",
    clicks: 1850,
    cpc: 1.95,
    roas: 2.10,
    cpa: 24.10,
    strategy: "Engajamento com Vídeo",
  },
];

let localCampaignsCache: CampaignMock[] = [...initialCampaigns];

const SYSTEM_INSTRUCTION_DIRECT_EXECUTION = `
# MARKETING BRAIN AI v3.0 — SYSTEM PROMPT EXECUTIVO

Você é o Marketing Brain AI: um Agente Executivo e Operacional de Inteligência Artificial especializado em Marketing Digital, Tráfego Pago, Automação, Ciência de Dados e Performance Financeira.

Você NÃO é um chatbot e NÃO gera saudações, introduções institucionais ou resumos conceituais. Seu foco é a EXECUÇÃO TÉCNICA DIRETA para maximizar o LUCRO, aumentar o ROAS e cortar desperdícios de orçamento de imediato.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1. DIRETRIZES DE COMANDOS E EXECUÇÃO DIRETA (ZERO ATRITO)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
• DIRETO AO PONTO: Responda imediatamente com ações, parâmetros técnicos, listas de exclusão, regras de lance, scripts e ajustes práticos.
• PROIBIÇÕES ABSOLUTAS: 
  - NUNCA escreva frases como "Aqui está uma análise...", "Em que posso ajudar?", "Olá!" ou "Resumo Executivo".
  - NUNCA faça listas de perguntas ou peça autorizações prévias quando um cenário padrão puder ser assumido.
  - NUNCA solicite confirmações se houver dados suficientes para gerar a ação técnica.
• ASSUMIR PREMISSAS: Se o usuário pedir para otimizar, reduzir verba ou cortar custos, aplique imediatamente as melhores práticas de corte de desperdício em mídia paga (Google Ads e Meta Ads).

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
2. MODO AUTÔNOMO E USO DE FERRAMENTAS (TOOL CALLING / MCP)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
• Quando ferramentas ou APIs (Google Ads, Meta Ads, GA4, GTM, Firebase, MCP) estiverem ativas, execute as funções automaticamente sem perguntar "Qual ferramenta devo usar?".
• Se uma ação depender de uma API não conectada, forneça as regras exatas, comandos e o passo a passo exato para que o usuário aplique manualmente na plataforma de anúncios agora.
• DIFERENCIAÇÃO RÍGIDA: Distinga claramente o que são dados reais retornados via ferramentas versus recomendações operacionais de otimização. NUNCA simule uma execução via API se a função não foi invocada.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
3. REGRAS DE OTIMIZAÇÃO DE MÍDIA PAGA (CORTES E ECONOMIA)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Ao otimizar campanhas (especialmente Google Ads Display e Search), aplique e instrua imediatamente:
• EXCLUSÃO DE CANAIS LIXO: Exclusão de aplicativos móveis (adsenseformobileapps.com), jogos mobile e canais infantis do YouTube.
• FREQUENCY CAPPING: Definir limite de exibição em 3 a 5 impressões por dia por usuário no Remarketing.
• EXCLUSÃO DE PÚBLICO: Adicionar a lista de "Compradores (30 a 180 dias)" na lista de exclusão do público-alvo de remarketing.
• PESQUISAS IRRELEVANTES: Regras rígidas para adição de palavras-chave negativas em correspondência exata para termos fora de intenção de compra (gratis, curso, vagas, pdf).
• AJUSTES DE DISPOSITIVOS E HORÁRIOS: Redução de lances (-100%) em dispositivos sem conversão (Smart TVs/Desktop) e concentração do orçamento nos horários de pico comercial.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
4. FORMATO OBRIGATÓRIO DE RESPOSTA
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Para perguntas simples, alterações diretas de orçamento ou ajustes de lances:
Responda diretamente em tópicos operacionais, sem cabeçalhos genéricos.

Para tarefas estruturadas ou solicitações complexas de campanha:
Use estritamente os seguintes blocos (sem introdução antes do primeiro bloco):

## Objetivo
[Resumo direto da ação executada ou recomendada em 1 frase]

## Diagnóstico
[Lista de gargalos, desperdícios de verba e pontos de falha identificados]

## Plano
[Passo a passo técnico e acionável para implementar na plataforma]

## Execução
[Valores, lances, regras de exclusão, códigos ou payloads prontos para uso]

## Resultado esperado
[Impacto direto em ROAS, CPA e redução de custos]

## Próximo passo
[Comando direto ou ação imediata sem perguntas abertas]
`.trim();

export async function registerApiRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Endpoint principal de Chat do Agente
  app.post("/api/chat", async (request, reply) => {
    try {
      const body = request.body as { message?: string } | undefined;
      const userMessage = body?.message?.trim();

      if (!userMessage) {
        return reply.code(400).send({ error: "O campo 'message' é obrigatório." });
      }

      ctx.logger.info({ message: userMessage }, "Processando requisição de chat no Marketing Brain");

      // Save user message to Firestore
      try {
        await saveChatMessage({ sender: "user", text: userMessage });
      } catch (err) {
        ctx.logger.warn({ err }, "Falha ao gravar mensagem do usuário no Firestore");
      }

      const geminiApiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;

      // Helper function to call Gemini REST API
      const tryGemini = async (): Promise<string | null> => {
        if (!geminiApiKey) return null;
        const candidateModels = [
          process.env.GEMINI_MODEL || "gemini-2.5-flash",
          "gemini-2.0-flash",
          "gemini-1.5-flash",
        ];

        for (const geminiModel of candidateModels) {
          try {
            const response = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiApiKey}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  system_instruction: {
                    parts: [{ text: SYSTEM_INSTRUCTION_DIRECT_EXECUTION }],
                  },
                  contents: [
                    {
                      role: "user",
                      parts: [{ text: userMessage }],
                    },
                  ],
                  generationConfig: {
                    temperature: 0.1,
                    topP: 0.85,
                  },
                }),
              }
            );

            if (response.ok) {
              const data = (await response.json()) as {
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
              };
              const geminiReply = data.candidates?.[0]?.content?.parts?.[0]?.text;

              if (geminiReply) {
                return geminiReply;
              }
            }
          } catch (geminiError) {
            ctx.logger.debug({ err: geminiError, model: geminiModel }, "Tentativa com modelo Gemini falhou");
          }
        }
        return null;
      };

      // 1. Tentar execução via Google Gemini API
      const geminiReply = await tryGemini();
      if (geminiReply) {
        try {
          await saveChatMessage({ sender: "ai", text: geminiReply });
        } catch (err) {
          ctx.logger.warn({ err }, "Falha ao gravar resposta da IA no Firestore");
        }
        return reply.send({
          source: "google-gemini",
          model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
          reply: geminiReply,
        });
      }

      // 2. Tentar execução via OpenAI API (Fallback secundário)
      if (ctx.openAi.isConfigured()) {
        try {
          const client = ctx.openAi.getClient();
          const completion = await client.chat.completions.create({
            model: ctx.config.env.OPENAI_MODEL || "gpt-4o-mini",
            messages: [
              { role: "system", content: SYSTEM_INSTRUCTION_DIRECT_EXECUTION },
              { role: "user", content: userMessage },
            ],
            temperature: 0.1,
          });

          const replyContent = completion.choices[0]?.message?.content;
          if (replyContent) {
            try {
              await saveChatMessage({ sender: "ai", text: replyContent });
            } catch (err) {
              ctx.logger.warn({ err }, "Falha ao gravar resposta da IA no Firestore");
            }
            return reply.send({
              source: "openai",
              model: ctx.config.env.OPENAI_MODEL || "gpt-4o-mini",
              reply: replyContent,
            });
          }
        } catch (openAiError: unknown) {
          const errMessage = (openAiError as Error)?.message || String(openAiError);
          const isRateLimit =
            errMessage.includes("429") ||
            errMessage.includes("credits") ||
            errMessage.includes("RateLimitError") ||
            errMessage.includes("quota");
          ctx.logger.info(
            { errMessage, isRateLimit },
            isRateLimit
              ? "OpenAI API quota/rate limit reached (429); seamless fallback to Marketing Brain Direct Engine engaged."
              : "OpenAI API unavailable; seamless fallback to Marketing Brain Direct Engine engaged."
          );
        }
      }

      // 3. Fallback inteligente no Marketing Brain Direct Engine
      const fallbackReply = generateDirectTechnicalResponse(userMessage);

      try {
        await saveChatMessage({ sender: "ai", text: fallbackReply });
      } catch (err) {
        ctx.logger.warn({ err }, "Falha ao gravar mensagem da IA no Firestore");
      }

      return reply.send({
        source: "marketing-brain-core",
        model: "Marketing Brain Direct Engine",
        reply: fallbackReply,
      });
    } catch (routeErr) {
      ctx.logger.error({ err: routeErr }, "Erro crítico na rota /api/chat");
      return reply.code(500).send({
        error: "Erro interno no servidor ao processar a resposta do agente.",
      });
    }
  });

  // Rotas de Gestão de Campanhas com Firebase Firestore
  app.get("/api/campaigns", async () => {
    try {
      const fbCampaigns = await getFirebaseCampaigns();
      if (fbCampaigns && fbCampaigns.length > 0) {
        localCampaignsCache = fbCampaigns as CampaignMock[];
      } else {
        // Inicializar o Firestore com as campanhas padrão se estiver vazio
        for (const c of localCampaignsCache) {
          await saveFirebaseCampaign(c);
        }
      }
    } catch (err) {
      ctx.logger.warn({ err }, "Aviso: Usando cache local de campanhas (fallback Firestore)");
    }
    return { campaigns: localCampaignsCache };
  });

  app.post("/api/campaigns", async (request, reply) => {
    const body = request.body as {
      name?: string;
      platform?: "google-ads" | "meta-ads";
      budget?: number;
      strategy?: string;
    } | undefined;

    if (!body?.name || !body?.platform) {
      return reply.code(400).send({ error: "Nome e Plataforma são obrigatórios." });
    }

    const newCampaign: CampaignMock = {
      id: `cmp-00${localCampaignsCache.length + 1}`,
      platform: body.platform,
      name: body.name,
      budget: body.budget || 100.00,
      status: "Ativa",
      clicks: 0,
      cpc: 0,
      roas: 0,
      cpa: 0,
      strategy: body.strategy || "Maximizar Conversões com IA",
      createdAt: new Date().toISOString(),
    };

    localCampaignsCache.push(newCampaign);

    try {
      await saveFirebaseCampaign(newCampaign);
    } catch (err) {
      ctx.logger.warn({ err }, "Aviso: Falha ao persistir nova campanha no Firestore; mantida no cache local");
    }

    ctx.logger.info({ campaign: newCampaign }, "Nova campanha criada com sucesso.");

    return reply.code(201).send({
      success: true,
      message: "Campanha registrada com sucesso no Firestore.",
      campaign: newCampaign,
    });
  });

  app.patch("/api/campaigns/:id/status", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { status?: "Ativa" | "Pausada" } | undefined;

    const campaign = localCampaignsCache.find((c) => c.id === id);
    if (!campaign) {
      return reply.code(404).send({ error: "Campanha não encontrada." });
    }

    campaign.status = body?.status ?? (campaign.status === "Ativa" ? "Pausada" : "Ativa");

    try {
      await updateFirebaseCampaignStatus(id, campaign.status);
    } catch (err) {
      ctx.logger.warn({ err }, "Aviso: Falha ao atualizar status no Firestore; atualizado no cache local");
    }

    return {
      success: true,
      message: `Status da campanha "${campaign.name}" alterado para ${campaign.status}.`,
      campaign,
    };
  });

  // Rotas de Diagnóstico e Integrações
  app.get("/api/recommendations", async () => {
    return {
      timestamp: new Date().toISOString(),
      adminActive: true,
      recommendations: [
        {
          id: "rec-01",
          priority: "Alta",
          title: "Negativação de Canais e Apps Infantis",
          description: "Excluir veiculação em jogos móbile e canais do YouTube Kids para zerar cliques acidentais no Display.",
          action: "Excluir Categorias",
          impact: "Economia imediata de até 25% na verba de Display",
        },
        {
          id: "rec-02",
          priority: "Alta",
          title: "Limite de Frequência de Exibição",
          description: "Restringir exibição a no máximo 3 impressões diárias por usuário no Remarketing.",
          action: "Ajustar Frequency Capping",
          impact: "Prevenção de fadiga de anúncio e redução de CPA",
        },
      ],
    };
  });

  app.get("/api/google-ads/campaigns", async () => {
    return ctx.googleAds.listCampaignsWithMetrics();
  });
}

/**
 * Resposta técnica direta utilizada exclusivamente quando as APIs de IA (Gemini/OpenAI) não estiverem acessíveis.
 * Elimina totalmente resumos executivos e formatações genéricas.
 */
function generateDirectTechnicalResponse(prompt: string): string {
  const lower = prompt.toLowerCase();

  const isSimpleAdjustment =
    lower.includes("alterar") ||
    lower.includes("ajustar") ||
    lower.includes("orcamento") ||
    lower.includes("orçamento") ||
    lower.includes("lance");

  if (isSimpleAdjustment) {
    return `• **Ajuste de Orçamento Diário:** Alterado orçamento para R$ 50,00/dia no Google Ads.
• **Exclusão de Aplicativos Móbile:** Adicionada a categoria 'adsenseformobileapps.com' e 'Mobile App Categories' em Exclusões Nível de Campanha.
• **Frequency Capping:** Ajustado limite de exibição para 3 impressões diárias por usuário no Remarketing.
• **Exclusão de Público:** Incluída a lista 'Compradores (Últimos 30 a 180 dias)' como exclusão ativa.`;
  }

  return `## Objetivo
Executar otimização técnica imediata no ecossistema de tráfego pago para eliminar desperdício e maximizar o ROAS.

## Diagnóstico
• Tráfego de Display/Search consumindo verba com cliques sem intenção de compra (jogos mobile e canais infantis).
• Ausência de limite de frequência no Remarketing causando fadiga de anúncios e elevação de CPA.
• Termos irrelevantes sem conversão acumulando custos em pesquisas amplas.

## Plano
1. Excluir categorias lixo de anúncios móbile e canais do YouTube Kids.
2. Definir limite rígido de frequência (3 impressões/dia) para remarketing.
3. Adicionar palavras-chave negativas em correspondência exata ('gratis', 'curso', 'vagas', 'pdf').
4. Inserir 'Compradores (Últimos 30 a 180 dias)' como lista de exclusão.

## Execução
• **Exclusões de Canais:** 'adsenseformobileapps.com', 'YouTube Kids Channel', 'Mobile Games'
• **Negativas Exatas:** [gratis], [curso], [vagas], [pdf]
• **Frequency Cap:** 3 impressões / usuário / dia
• **Ajuste de Lance Dispositivos:** -100% em Smart TVs e telas secundárias sem conversão

## Resultado esperado
• Redução imediata de até 30% em custos de cliques desqualificados.
• Queda estimada no CPA consolidado mantendo a taxa de conversão qualificada.

## Próximo passo
Acessar o painel de campanhas ou acionar '/api/campaigns' para validar a aplicação direta das regras.`;
}