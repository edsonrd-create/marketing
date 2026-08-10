import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { AppContext } from "../core/context.js";
import {
  createDocument,
  saveFirebaseLead,
  getWhatsAppWebhookLogs,
  purgeWhatsAppWebhookLogs,
  getFirebaseLeads,
  getWhatsAppConversationLabels,
  saveWhatsAppConversationLabels,
  deleteWhatsAppConversationLabels,
} from "../services/firebaseService.js";
import {
  createWhatsAppService,
  createStubWhatsAppService,
  type WhatsAppService,
} from "../services/whatsappService.js";
import {
  getFaqsFromFirestore,
  getKnowledgeBasePromptContext,
  findDirectKnowledgeBaseAnswer,
} from "../services/knowledgeBaseService.js";
import {
  aggregateWhatsAppSentiment,
  generateD3SentimentDonutChart,
  generateD3SentimentTrendBarChart,
  generateSentimentInsightsHtml,
} from "../services/whatsappInsightsService.js";
import {
  enqueueRetryTask,
  getRetryQueueTasks,
  processRetryTask,
  processAllPendingRetries,
  getRetryQueueStats,
} from "../services/whatsappRetryService.js";

export interface WhatsAppWebhookQuery {
  "hub.mode"?: string;
  "hub.verify_token"?: string;
  "hub.challenge"?: string;
}

export interface WhatsAppConversationsQuery {
  startDate?: string;
  endDate?: string;
  phone?: string;
  keyword?: string;
  label?: string;
  labels?: string;
  includeSummary?: string | boolean;
  exportFormat?: string;
  format?: string;
}

export interface PurgeLogsQueryOrBody {
  status?: string;
  statusCode?: string | number;
  status_code?: string | number;
  type?: string;
  eventType?: string;
  event_type?: string;
  beforeDate?: string;
  before_date?: string;
  before?: string;
  olderThanDays?: number | string;
  older_than_days?: number | string;
  days?: number | string;
}

export interface WhatsAppTextMessage {
  body?: string;
}

export interface WhatsAppMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: WhatsAppTextMessage;
  reaction?: { message_id: string; emoji: string };
  image?: { id: string; caption?: string };
  document?: { id: string; filename?: string };
}

export interface WhatsAppStatus {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestamp: string;
  recipient_id: string;
  errors?: Array<{ code: number; title: string }>;
}

export interface WhatsAppContact {
  profile?: { name?: string };
  wa_id: string;
}

export interface WhatsAppChangeValue {
  messaging_product?: string;
  metadata?: {
    display_phone_number?: string;
    phone_number_id?: string;
  };
  contacts?: WhatsAppContact[];
  messages?: WhatsAppMessage[];
  statuses?: WhatsAppStatus[];
}

export interface WhatsAppChange {
  value: WhatsAppChangeValue;
  field: string;
}

export interface WhatsAppWebhookEntry {
  id: string;
  changes: WhatsAppChange[];
}

export interface WhatsAppWebhookPayload {
  object?: string;
  entry?: WhatsAppWebhookEntry[];
}

export async function registerWhatsAppRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const verifyToken =
    process.env.WHATSAPP_VERIFY_TOKEN ||
    process.env.META_VERIFY_TOKEN ||
    "marketing-brain-verify-token";

  // Middleware to secure /api/webhooks/whatsapp endpoints using API key header check
  const verifyWebhookApiKey = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const configuredKey =
      process.env.WEBHOOK_API_KEY ||
      process.env.WHATSAPP_WEBHOOK_API_KEY ||
      process.env.API_KEY;

    // If no API key is set in environment, allow requests
    if (!configuredKey) {
      return;
    }

    const apiKeyHeader =
      (request.headers["x-api-key"] as string) ||
      (request.headers["x-webhook-api-key"] as string) ||
      (request.headers["authorization"] as string);

    let providedKey = apiKeyHeader;
    if (providedKey && providedKey.startsWith("Bearer ")) {
      providedKey = providedKey.slice(7).trim();
    }

    // Allow Meta GET webhook verification via hub.verify_token
    if (request.method === "GET") {
      const query = (request.query || {}) as Record<string, string | undefined>;
      const token = query["hub.verify_token"];
      if (token === verifyToken) {
        return;
      }
    }

    // Allow Meta Cloud API POST webhooks if x-hub-signature-256 header is present
    if (request.headers["x-hub-signature-256"]) {
      return;
    }

    if (providedKey && providedKey === configuredKey) {
      return;
    }

    ctx.logger.warn(
      { path: request.url, ip: request.ip },
      "Tentativa de acesso não autorizada ao webhook do WhatsApp: Chave de API inválida ou ausente",
    );

    return reply.code(401).send({
      success: false,
      error: "Unauthorized",
      message: "Acesso negado. O cabeçalho 'x-api-key' é obrigatório e deve ser válido para acessar este webhook.",
    });
  };

  // GET Verification Webhook Handler for Meta/WhatsApp Cloud API
  const handleVerification = async (
    request: FastifyRequest<{ Querystring: WhatsAppWebhookQuery }>,
    reply: FastifyReply,
  ) => {
    const query = request.query;
    const mode = query["hub.mode"];
    const token = query["hub.verify_token"];
    const challenge = query["hub.challenge"];

    ctx.logger.info({ mode, token, challenge }, "Recebido pedido de verificação do Webhook do WhatsApp");

    if (mode === "subscribe" && token === verifyToken) {
      ctx.logger.info("Webhook do WhatsApp verificado com sucesso");
      return reply.code(200).type("text/plain").send(challenge || "");
    }

    ctx.logger.warn({ mode, tokenReceived: token }, "Falha na verificação de token do Webhook do WhatsApp");
    return reply.code(403).send({ error: "Token de verificação do Webhook inválido" });
  };

  app.get<{ Querystring: WhatsAppWebhookQuery }>(
    "/api/webhooks/whatsapp",
    { preHandler: verifyWebhookApiKey },
    handleVerification,
  );
  app.get<{ Querystring: WhatsAppWebhookQuery }>(
    "/api/whatsapp/webhook",
    { preHandler: verifyWebhookApiKey },
    handleVerification,
  );

  // POST Event Handler for WhatsApp Incoming Messages and Statuses
  const handleWebhookEvent = async (
    request: FastifyRequest<{ Body: WhatsAppWebhookPayload }>,
    reply: FastifyReply,
  ) => {
    try {
      const payload = request.body;

      ctx.logger.info({ payload }, "Evento de Webhook do WhatsApp recebido");

      if (!payload || payload.object !== "whatsapp_business_account") {
        return reply
          .code(200)
          .send({ status: "ignored", reason: "Payload não pertence ao WhatsApp Business Account" });
      }

      const entries = payload.entry || [];
      const processedEvents: Array<Record<string, unknown>> = [];

      for (const entry of entries) {
        for (const change of entry.changes || []) {
          if (change.field !== "messages" || !change.value) {
            continue;
          }

          const val = change.value;
          const contactsMap = new Map<string, string>();
          (val.contacts || []).forEach((c) => {
            if (c.wa_id && c.profile?.name) {
              contactsMap.set(c.wa_id, c.profile.name);
            }
          });

          // Handle incoming messages
          if (val.messages && val.messages.length > 0) {
            // Instantiate WhatsAppService
            const whatsappToken = process.env.WHATSAPP_TOKEN || process.env.META_WHATSAPP_TOKEN;
            const whatsappPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.META_PHONE_NUMBER_ID;

            const whatsappService: WhatsAppService =
              whatsappToken && whatsappPhoneId
                ? createWhatsAppService({
                    token: whatsappToken,
                    phoneNumberId: whatsappPhoneId,
                    apiVersion: process.env.WHATSAPP_API_VERSION || "v21.0",
                    logger: {
                      error: (m, meta) => ctx.logger.error({ meta }, m),
                      info: (m, meta) => ctx.logger.info({ meta }, m),
                    },
                  })
                : createStubWhatsAppService();

            for (const msg of val.messages) {
              const senderName = contactsMap.get(msg.from) || "Cliente WhatsApp";
              const textContent = msg.text?.body || `[Mensagem tipo: ${msg.type}]`;

              ctx.logger.info(
                { from: msg.from, senderName, text: textContent, messageId: msg.id },
                "Mensagem recebida do WhatsApp",
              );

              // Analyze sentiment using OpenAI if configured
              let sentiment: "positive" | "neutral" | "negative" = "neutral";
              let sentimentFailed = false;

              if (ctx.openAi.isConfigured() && textContent) {
                try {
                  const client = ctx.openAi.getClient();
                  const sentimentCompletion = await client.chat.completions.create({
                    model: ctx.config.env.OPENAI_MODEL || "gpt-4o-mini",
                    messages: [
                      {
                        role: "system",
                        content:
                          "Você é um analisador de sentimento de mensagens do WhatsApp. Analise o texto do cliente e responda APENAS com uma destas três palavras em minúsculo: positive, neutral, ou negative.",
                      },
                      {
                        role: "user",
                        content: textContent,
                      },
                    ],
                    max_tokens: 10,
                    temperature: 0,
                  });

                  const rawSentiment = sentimentCompletion.choices[0]?.message?.content?.trim().toLowerCase();
                  if (rawSentiment === "positive" || rawSentiment === "neutral" || rawSentiment === "negative") {
                    sentiment = rawSentiment;
                  }
                } catch (sentimentErr) {
                  sentimentFailed = true;
                  ctx.logger.warn(
                    { err: sentimentErr },
                    "Falha ao analisar sentimento da mensagem via OpenAI, enfileirando para retentativa",
                  );
                }
              }

              const eventLog = {
                type: "incoming_message",
                messageId: msg.id,
                from: msg.from,
                senderName,
                text: textContent,
                messageType: msg.type,
                sentiment,
                timestamp: msg.timestamp || new Date().toISOString(),
                raw: msg,
                createdAt: new Date().toISOString(),
              };

              processedEvents.push(eventLog);

              // Persist incoming message event to Firestore
              let createdWebhookLogId: string | undefined;
              try {
                createdWebhookLogId = await createDocument("whatsapp_webhooks", eventLog);
              } catch (err) {
                ctx.logger.warn({ err }, "Falha ao salvar log de webhook no Firestore");
              }

              // Enqueue sentiment analysis retry if sentiment analysis failed
              if (sentimentFailed) {
                await enqueueRetryTask(
                  "sentiment_analysis",
                  {
                    text: textContent,
                    ...(createdWebhookLogId ? { webhookLogId: createdWebhookLogId } : {}),
                    senderName,
                    from: msg.from,
                  },
                  "Falha na API da OpenAI ao analisar sentimento",
                  60,
                );
              }

              // Automatically create or update lead entry
              try {
                await saveFirebaseLead({
                  id: `lead-wa-${msg.from}`,
                  name: senderName,
                  phone: msg.from,
                  orderInfo: textContent,
                  origin: "WhatsApp Webhook",
                  status: "Atendido IA",
                  createdAt: new Date().toISOString(),
                });
              } catch (err) {
                ctx.logger.warn({ err }, "Falha ao registrar Lead do WhatsApp no Firestore");
              }

              // Generate automated contextual response using OpenAI API and Knowledge Base FAQs
              let aiReplyText = "";
              let aiSource = "openai-knowledge-base";

              const knowledgeContext = await getKnowledgeBasePromptContext(textContent);

              if (ctx.openAi.isConfigured()) {
                try {
                  const client = ctx.openAi.getClient();
                  const completion = await client.chat.completions.create({
                    model: ctx.config.env.OPENAI_MODEL || "gpt-4o-mini",
                    messages: [
                      {
                        role: "system",
                        content: `Você é um assistente comercial e de atendimento inteligente do WhatsApp para o Marketing Brain.\n\n${knowledgeContext}\n\nInstruções:\n- Responda de forma cortês, objetiva, profissional e prestativa em português do Brasil.\n- Utilize prioritariamente as informações oficiais da Base de Conhecimento fornecida acima para fundamentar sua resposta.\n- Mantenha as respostas concisas e adequadas para o formato do WhatsApp.`,
                      },
                      {
                        role: "user",
                        content: `Cliente (${senderName}): ${textContent}`,
                      },
                    ],
                    max_tokens: 250,
                    temperature: 0.5,
                  });

                  aiReplyText = completion.choices[0]?.message?.content || "";
                } catch (openAiErr) {
                  ctx.logger.warn(
                    { err: openAiErr },
                    "Falha ou cota atingida na API da OpenAI; consultando a Base de Conhecimento diretamente",
                  );
                }
              }

              if (!aiReplyText) {
                const directAnswer = await findDirectKnowledgeBaseAnswer(textContent);
                if (directAnswer) {
                  aiSource = "knowledge-base-direct";
                  aiReplyText = `Olá ${senderName}! ${directAnswer}`;
                } else {
                  aiSource = "marketing-brain-fallback";
                  aiReplyText = `Olá ${senderName}! Seu atendimento foi recebido pelo assistente virtual do Marketing Brain. Em relação a "${textContent}", nosso sistema registrou seu pedido com sucesso.`;
                }
              }

              // Send automated reply back using WhatsAppService
              try {
                const sendResult = await whatsappService.sendMessage({
                  to: msg.from,
                  body: aiReplyText,
                });

                ctx.logger.info(
                  { to: msg.from, messageId: sendResult.messageId, aiSource },
                  "Resposta automática gerada e enviada via WhatsAppService",
                );

                const outgoingLog = {
                  type: "outgoing_ai_message",
                  messageId: sendResult.messageId,
                  to: msg.from,
                  recipientName: senderName,
                  text: aiReplyText,
                  source: aiSource,
                  timestamp: new Date().toISOString(),
                  createdAt: new Date().toISOString(),
                };

                processedEvents.push(outgoingLog);

                try {
                  await createDocument("whatsapp_webhooks", outgoingLog);
                } catch (err) {
                  ctx.logger.warn({ err }, "Falha ao salvar log de resposta enviada no Firestore");
                }
              } catch (sendErr) {
                ctx.logger.error(
                  { err: sendErr, to: msg.from },
                  "Erro ao enviar resposta automática via WhatsAppService, enfileirando para retentativa",
                );

                await enqueueRetryTask(
                  "outgoing_message",
                  {
                    to: msg.from,
                    text: aiReplyText,
                    senderName,
                    messageId: msg.id,
                    aiSource,
                  },
                  `Erro no envio da API do WhatsApp: ${sendErr instanceof Error ? sendErr.message : String(sendErr)}`,
                  60,
                );
              }
            }
          }

          // Handle message delivery/status updates
          if (val.statuses && val.statuses.length > 0) {
            for (const status of val.statuses) {
              ctx.logger.info(
                { statusId: status.id, status: status.status, recipient: status.recipient_id },
                "Atualização de status de mensagem do WhatsApp",
              );

              const statusLog = {
                type: "status_update",
                statusId: status.id,
                status: status.status,
                recipientId: status.recipient_id,
                timestamp: status.timestamp || new Date().toISOString(),
                errors: status.errors || [],
                createdAt: new Date().toISOString(),
              };

              processedEvents.push(statusLog);

              try {
                await createDocument("whatsapp_webhooks", statusLog);
              } catch (err) {
                ctx.logger.warn({ err }, "Falha ao salvar log de status de webhook no Firestore");
              }
            }
          }
        }
      }

      return reply.code(200).send({
        status: "ok",
        received: true,
        eventsCount: processedEvents.length,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao processar evento do Webhook do WhatsApp");
      return reply.code(200).send({
        status: "error",
        message: "Erro interno processando evento, porém recebimento foi confirmado.",
      });
    }
  };

  // GET Conversations History from Firestore
  const handleGetConversations = async (
    request: FastifyRequest<{ Querystring: WhatsAppConversationsQuery }>,
    reply: FastifyReply,
  ) => {
    try {
      const { startDate, endDate, phone, keyword, label, labels, includeSummary, exportFormat, format } = request.query || {};
      const requestedExport = (exportFormat || format || "").toString().toLowerCase().trim();
      const requestedLabel = (label || labels || "").toString().trim();

      let [webhookLogs, leads, conversationLabels] = await Promise.all([
        getWhatsAppWebhookLogs(),
        getFirebaseLeads(),
        getWhatsAppConversationLabels(),
      ]);

      const labelsMap = new Map<string, string[]>();
      for (const item of conversationLabels) {
        if (item.phone) {
          const clean = item.phone.trim();
          const digits = clean.replace(/\D/g, "");
          if (item.labels && item.labels.length > 0) {
            labelsMap.set(clean, item.labels);
            if (digits) labelsMap.set(digits, item.labels);
          }
        }
      }

      const leadPhones = new Set<string>();
      for (const l of leads) {
        if (l.phone) {
          leadPhones.add(l.phone.trim());
          const digits = l.phone.replace(/\D/g, "");
          if (digits) leadPhones.add(digits);
        }
      }

      // Filter by phone number if provided
      if (phone && phone.trim() !== "") {
        const targetPhone = phone.trim();
        const digitsOnly = targetPhone.replace(/\D/g, "");

        webhookLogs = webhookLogs.filter((log) => {
          const logFrom = log.from || "";
          const logRecipient = log.recipientId || "";
          if (logFrom.includes(targetPhone) || logRecipient.includes(targetPhone)) {
            return true;
          }
          if (digitsOnly && digitsOnly.length > 0) {
            const fromDigits = logFrom.replace(/\D/g, "");
            const recipientDigits = logRecipient.replace(/\D/g, "");
            return fromDigits.includes(digitsOnly) || recipientDigits.includes(digitsOnly);
          }
          return false;
        });

        leads = leads.filter((lead) => {
          const leadPhone = lead.phone || "";
          if (leadPhone.includes(targetPhone)) return true;
          if (digitsOnly && digitsOnly.length > 0) {
            return leadPhone.replace(/\D/g, "").includes(digitsOnly);
          }
          return false;
        });
      }

      // Filter by startDate if provided
      if (startDate && startDate.trim() !== "") {
        const startTime = new Date(startDate.trim()).getTime();
        if (!isNaN(startTime)) {
          webhookLogs = webhookLogs.filter((log) => {
            const rawTime = log.createdAt || log.timestamp;
            if (!rawTime) return false;
            const logTime =
              typeof rawTime === "number" || !isNaN(Number(rawTime))
                ? Number(rawTime) > 1e11
                  ? Number(rawTime)
                  : Number(rawTime) * 1000
                : new Date(rawTime).getTime();
            return !isNaN(logTime) && logTime >= startTime;
          });
        }
      }

      // Filter by endDate if provided
      if (endDate && endDate.trim() !== "") {
        const endTime = new Date(endDate.trim()).getTime();
        if (!isNaN(endTime)) {
          webhookLogs = webhookLogs.filter((log) => {
            const rawTime = log.createdAt || log.timestamp;
            if (!rawTime) return false;
            const logTime =
              typeof rawTime === "number" || !isNaN(Number(rawTime))
                ? Number(rawTime) > 1e11
                  ? Number(rawTime)
                  : Number(rawTime) * 1000
                : new Date(rawTime).getTime();
            return !isNaN(logTime) && logTime <= endTime;
          });
        }
      }

      // Filter by keyword if provided (full-text content search)
      if (keyword && keyword.trim() !== "") {
        const kw = keyword.trim().toLowerCase();
        webhookLogs = webhookLogs.filter((log) => {
          const text = (log.text || "").toLowerCase();
          const senderName = (log.senderName || "").toLowerCase();
          const from = (log.from || "").toLowerCase();
          const recipientId = (log.recipientId || "").toLowerCase();
          const type = (log.type || "").toLowerCase();
          return (
            text.includes(kw) ||
            senderName.includes(kw) ||
            from.includes(kw) ||
            recipientId.includes(kw) ||
            type.includes(kw)
          );
        });
      }

      const incomingMessages = webhookLogs.filter((log) => log.type === "incoming_message");

      const conversationsMap = new Map<
        string,
        {
          from: string;
          senderName: string;
          lastMessage: string;
          lastTimestamp: string;
          messageCount: number;
          status: string;
          labels: string[];
          summary?: string;
          messages: typeof incomingMessages;
        }
      >();

      for (const msg of incomingMessages) {
        const phone = msg.from || "desconhecido";
        if (!conversationsMap.has(phone)) {
          const digits = phone.replace(/\D/g, "");
          const explicitLabels = labelsMap.get(phone) || labelsMap.get(digits);

          let initialLabels: string[] = [];
          if (explicitLabels && explicitLabels.length > 0) {
            initialLabels = [...explicitLabels];
          } else {
            if (leadPhones.has(phone) || leadPhones.has(digits)) {
              initialLabels.push("Lead");
            }
          }

          conversationsMap.set(phone, {
            from: phone,
            senderName: msg.senderName || "Cliente WhatsApp",
            lastMessage: msg.text || "",
            lastTimestamp: msg.timestamp || msg.createdAt || new Date().toISOString(),
            messageCount: 0,
            status: "Atendido IA",
            labels: initialLabels,
            messages: [],
          });
        }
        const conv = conversationsMap.get(phone)!;
        conv.messageCount += 1;
        conv.messages.push(msg);

        // Auto infer labels if no explicit custom labels were saved
        const digits = phone.replace(/\D/g, "");
        const explicitLabels = labelsMap.get(phone) || labelsMap.get(digits);
        if (!explicitLabels) {
          if (msg.sentiment === "negative" && !conv.labels.includes("Important")) {
            conv.labels.push("Important");
          }
          const lowerText = (msg.text || "").toLowerCase();
          if (
            (lowerText.includes("suporte") ||
              lowerText.includes("ajuda") ||
              lowerText.includes("problema") ||
              lowerText.includes("duvida")) &&
            !conv.labels.includes("Support")
          ) {
            conv.labels.push("Support");
          }
        }
      }

      let conversations = Array.from(conversationsMap.values());

      // Filter conversations by label parameter if provided
      if (requestedLabel !== "") {
        const targetLabels = requestedLabel
          .split(",")
          .map((l) => l.trim().toLowerCase())
          .filter(Boolean);

        if (targetLabels.length > 0) {
          conversations = conversations.filter((conv) => {
            const convLabelsLower = conv.labels.map((l) => l.toLowerCase());
            return targetLabels.some((tl) => convLabelsLower.includes(tl));
          });
        }
      }

      const shouldIncludeSummary =
        includeSummary === true ||
        includeSummary === "true" ||
        includeSummary === "1";

      if (shouldIncludeSummary && conversations.length > 0) {
        if (ctx.openAi.isConfigured()) {
          try {
            const client = ctx.openAi.getClient();
            await Promise.all(
              conversations.map(async (conv) => {
                const messageList = conv.messages
                  .map((m) => `- ${m.senderName || 'Cliente'}: ${m.text || ''}`)
                  .join('\n');

                try {
                  const completion = await client.chat.completions.create({
                    model: ctx.config.env.OPENAI_MODEL || 'gpt-4o-mini',
                    messages: [
                      {
                        role: 'system',
                        content:
                          'Você é um assistente encarregado de criar resumos extremamente curtos, diretos e objetivos (máximo 2 frases) para históricos de conversas de atendimento no WhatsApp em português do Brasil.',
                      },
                      {
                        role: 'user',
                        content: `Cliente: ${conv.senderName} (${conv.from})\nHistórico de mensagens:\n${messageList}`,
                      },
                    ],
                    max_tokens: 150,
                    temperature: 0.5,
                  });

                  conv.summary =
                    completion.choices[0]?.message?.content?.trim() ||
                    `Atendimento registrado com ${conv.messageCount} mensagem(ns).`;
                } catch (sumErr) {
                  ctx.logger.warn(
                    { err: sumErr, phone: conv.from },
                    'Erro ao gerar resumo individual da conversa via OpenAI',
                  );
                  conv.summary = `Histórico com ${conv.messageCount} mensagem(ns) registradas.`;
                }
              }),
            );
          } catch (openAiErr) {
            ctx.logger.warn(
              { err: openAiErr },
              'Falha ao acessar OpenAI para resumos de conversas',
            );
            for (const conv of conversations) {
              conv.summary = `Atendimento automático contendo ${conv.messageCount} mensagem(ns).`;
            }
          }
        } else {
          for (const conv of conversations) {
            conv.summary = `Atendimento automático contendo ${conv.messageCount} mensagem(ns).`;
          }
        }
      }

      if (requestedExport === "json") {
        return reply
          .header("Content-Type", "application/json; charset=utf-8")
          .header("Content-Disposition", 'attachment; filename="whatsapp-conversations.json"')
          .code(200)
          .send(
            JSON.stringify(
              {
                exportedAt: new Date().toISOString(),
                totalConversations: conversations.length,
                filtersApplied: {
                  startDate: startDate || null,
                  endDate: endDate || null,
                  phone: phone || null,
                  keyword: keyword ? keyword.trim() : null,
                  label: requestedLabel || null,
                  includeSummary: shouldIncludeSummary,
                },
                conversations,
              },
              null,
              2,
            ),
          );
      }

      if (requestedExport === "csv") {
        const escapeCsvCell = (val: unknown): string => {
          if (val === null || val === undefined) return '""';
          const str = String(val).replace(/"/g, '""').replace(/\r?\n/g, " ");
          return `"${str}"`;
        };

        const headers = [
          "Phone",
          "Sender Name",
          "Labels",
          "Status",
          "Message Count",
          "Last Timestamp",
          "Summary",
          "Last Message",
        ];

        const rows = conversations.map((conv) =>
          [
            escapeCsvCell(conv.from),
            escapeCsvCell(conv.senderName),
            escapeCsvCell((conv.labels || []).join("; ")),
            escapeCsvCell(conv.status),
            escapeCsvCell(conv.messageCount),
            escapeCsvCell(conv.lastTimestamp),
            escapeCsvCell(conv.summary || ""),
            escapeCsvCell(conv.lastMessage || ""),
          ].join(","),
        );

        const csvContent = [
          headers.map((h) => `"${h}"`).join(","),
          ...rows,
        ].join("\n");

        return reply
          .header("Content-Type", "text/csv; charset=utf-8")
          .header("Content-Disposition", 'attachment; filename="whatsapp-conversations.csv"')
          .code(200)
          .send(csvContent);
      }

      return reply.code(200).send({
        success: true,
        filtersApplied: {
          startDate: startDate || null,
          endDate: endDate || null,
          phone: phone || null,
          keyword: keyword ? keyword.trim() : null,
          label: requestedLabel || null,
          includeSummary: shouldIncludeSummary,
          exportFormat: requestedExport || null,
        },
        totalLogs: webhookLogs.length,
        totalConversations: conversations.length,
        conversations,
        rawLogs: webhookLogs.slice(0, 50),
        leads,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao buscar conversas do WhatsApp do Firestore");
      return reply.code(500).send({
        success: false,
        error: "Erro ao carregar histórico de conversas do WhatsApp do Firestore",
      });
    }
  };

  app.get("/api/whatsapp/conversations", handleGetConversations);
  app.get("/api/webhooks/whatsapp/conversations", handleGetConversations);

  // Bulk CSV Export Endpoint for Conversation History with Metadata & Sentiment Labels
  const handleBulkCsvExport = async (
    request: FastifyRequest<{ Querystring: WhatsAppConversationsQuery }>,
    reply: FastifyReply,
  ) => {
    try {
      const { startDate, endDate, phone, keyword, label, labels } = request.query || {};
      const requestedLabel = (label || labels || "").toString().trim();

      let [webhookLogs, leads, conversationLabels] = await Promise.all([
        getWhatsAppWebhookLogs(),
        getFirebaseLeads(),
        getWhatsAppConversationLabels(),
      ]);

      const labelsMap = new Map<string, string[]>();
      for (const item of conversationLabels) {
        if (item.phone) {
          const clean = item.phone.trim();
          const digits = clean.replace(/\D/g, "");
          if (item.labels && item.labels.length > 0) {
            labelsMap.set(clean, item.labels);
            if (digits) labelsMap.set(digits, item.labels);
          }
        }
      }

      const leadPhones = new Set<string>();
      for (const l of leads) {
        if (l.phone) {
          leadPhones.add(l.phone.trim());
          const digits = l.phone.replace(/\D/g, "");
          if (digits) leadPhones.add(digits);
        }
      }

      // Filter by phone number if provided
      if (phone && phone.trim() !== "") {
        const targetPhone = phone.trim();
        const digitsOnly = targetPhone.replace(/\D/g, "");

        webhookLogs = webhookLogs.filter((log) => {
          const logFrom = log.from || "";
          const logRecipient = log.recipientId || "";
          if (logFrom.includes(targetPhone) || logRecipient.includes(targetPhone)) {
            return true;
          }
          if (digitsOnly && digitsOnly.length > 0) {
            const fromDigits = logFrom.replace(/\D/g, "");
            const recipientDigits = logRecipient.replace(/\D/g, "");
            return fromDigits.includes(digitsOnly) || recipientDigits.includes(digitsOnly);
          }
          return false;
        });
      }

      // Filter by startDate if provided
      if (startDate && startDate.trim() !== "") {
        const startTime = new Date(startDate.trim()).getTime();
        if (!isNaN(startTime)) {
          webhookLogs = webhookLogs.filter((log) => {
            const rawTime = log.createdAt || log.timestamp;
            if (!rawTime) return false;
            const logTime =
              typeof rawTime === "number" || !isNaN(Number(rawTime))
                ? Number(rawTime) > 1e11
                  ? Number(rawTime)
                  : Number(rawTime) * 1000
                : new Date(rawTime).getTime();
            return !isNaN(logTime) && logTime >= startTime;
          });
        }
      }

      // Filter by endDate if provided
      if (endDate && endDate.trim() !== "") {
        const endTime = new Date(endDate.trim()).getTime();
        if (!isNaN(endTime)) {
          webhookLogs = webhookLogs.filter((log) => {
            const rawTime = log.createdAt || log.timestamp;
            if (!rawTime) return false;
            const logTime =
              typeof rawTime === "number" || !isNaN(Number(rawTime))
                ? Number(rawTime) > 1e11
                  ? Number(rawTime)
                  : Number(rawTime) * 1000
                : new Date(rawTime).getTime();
            return !isNaN(logTime) && logTime <= endTime;
          });
        }
      }

      // Filter by keyword if provided
      if (keyword && keyword.trim() !== "") {
        const kw = keyword.trim().toLowerCase();
        webhookLogs = webhookLogs.filter((log) => {
          const text = (log.text || "").toLowerCase();
          const senderName = (log.senderName || "").toLowerCase();
          const from = (log.from || "").toLowerCase();
          const recipientId = (log.recipientId || "").toLowerCase();
          const type = (log.type || "").toLowerCase();
          return (
            text.includes(kw) ||
            senderName.includes(kw) ||
            from.includes(kw) ||
            recipientId.includes(kw) ||
            type.includes(kw)
          );
        });
      }

      const escapeCsvCell = (val: unknown): string => {
        if (val === null || val === undefined) return '""';
        const str = String(val).replace(/"/g, '""').replace(/\r?\n/g, " ");
        return `"${str}"`;
      };

      const headers = [
        "Message ID",
        "Phone Number",
        "Sender Name",
        "Timestamp",
        "Type / Direction",
        "Message Content",
        "Sentiment Label",
        "Conversation Labels",
        "Status",
      ];

      const rows: string[] = [];

      for (const log of webhookLogs) {
        const phoneNum = log.from || log.recipientId || "desconhecido";
        const digits = phoneNum.replace(/\D/g, "");
        const customLabels = labelsMap.get(phoneNum) || labelsMap.get(digits) || [];

        let inferredLabels = [...customLabels];
        if (inferredLabels.length === 0 && (leadPhones.has(phoneNum) || leadPhones.has(digits))) {
          inferredLabels.push("Lead");
        }

        // Check if label filter matches
        if (requestedLabel !== "") {
          const targetLabels = requestedLabel
            .split(",")
            .map((l) => l.trim().toLowerCase())
            .filter(Boolean);

          const lowerInferred = inferredLabels.map((l) => l.toLowerCase());
          const match = targetLabels.some((tl) => lowerInferred.includes(tl));
          if (!match) continue;
        }

        const msgId = log.id || log.messageId || ((log as unknown as Record<string, string>).wamid) || "";
        const senderName = log.senderName || "Cliente WhatsApp";
        const timestamp = log.timestamp || log.createdAt || "";
        const type = log.type || "message";
        const text = log.text || ((log as unknown as Record<string, string>).message) || "";
        const sentiment = log.sentiment || (text.toLowerCase().includes("obrigad") ? "positive" : text.toLowerCase().includes("ruim") || text.toLowerCase().includes("problema") ? "negative" : "neutral");
        const status = log.status || "Atendido IA";

        rows.push(
          [
            escapeCsvCell(msgId),
            escapeCsvCell(phoneNum),
            escapeCsvCell(senderName),
            escapeCsvCell(timestamp),
            escapeCsvCell(type),
            escapeCsvCell(text),
            escapeCsvCell(sentiment),
            escapeCsvCell(inferredLabels.join("; ")),
            escapeCsvCell(status),
          ].join(","),
        );
      }

      const csvContent = [
        headers.map((h) => `"${h}"`).join(","),
        ...rows,
      ].join("\n");

      return reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", 'attachment; filename="whatsapp-messages-history.csv"')
        .code(200)
        .send(csvContent);
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao gerar exportação em lote do CSV de histórico do WhatsApp");
      return reply.code(500).send({
        success: false,
        error: "Erro ao gerar arquivo CSV com histórico de mensagens do WhatsApp",
      });
    }
  };

  app.get<{ Querystring: WhatsAppConversationsQuery }>(
    "/api/whatsapp/conversations/export/csv",
    handleBulkCsvExport,
  );
  app.get<{ Querystring: WhatsAppConversationsQuery }>(
    "/api/whatsapp/export/csv",
    handleBulkCsvExport,
  );

  // Dedicated endpoint to purge old WhatsApp webhook logs from Firestore with status or eventType filtering
  const handlePurgeLogs = async (
    request: FastifyRequest<{ Querystring: PurgeLogsQueryOrBody; Body: PurgeLogsQueryOrBody }>,
    reply: FastifyReply,
  ) => {
    try {
      const q = (request.query || {}) as PurgeLogsQueryOrBody;
      const b = (request.body || {}) as PurgeLogsQueryOrBody;

      const statusFilter =
        b.status !== undefined && b.status !== ""
          ? String(b.status)
          : b.statusCode !== undefined && b.statusCode !== ""
          ? String(b.statusCode)
          : b.status_code !== undefined && b.status_code !== ""
          ? String(b.status_code)
          : q.status !== undefined && q.status !== ""
          ? String(q.status)
          : q.statusCode !== undefined && q.statusCode !== ""
          ? String(q.statusCode)
          : q.status_code !== undefined && q.status_code !== ""
          ? String(q.status_code)
          : undefined;

      const typeFilter =
        b.type !== undefined && b.type !== ""
          ? String(b.type)
          : b.eventType !== undefined && b.eventType !== ""
          ? String(b.eventType)
          : b.event_type !== undefined && b.event_type !== ""
          ? String(b.event_type)
          : q.type !== undefined && q.type !== ""
          ? String(q.type)
          : q.eventType !== undefined && q.eventType !== ""
          ? String(q.eventType)
          : q.event_type !== undefined && q.event_type !== ""
          ? String(q.event_type)
          : undefined;

      const beforeDateFilter =
        b.beforeDate || b.before_date || b.before || q.beforeDate || q.before_date || q.before;

      const olderThanDaysRaw =
        b.olderThanDays ?? b.older_than_days ?? b.days ?? q.olderThanDays ?? q.older_than_days ?? q.days;
      const olderThanDaysFilter =
        olderThanDaysRaw !== undefined && olderThanDaysRaw !== "" ? Number(olderThanDaysRaw) : undefined;

      const result = await purgeWhatsAppWebhookLogs({
        status: statusFilter,
        type: typeFilter,
        beforeDate: beforeDateFilter,
        olderThanDays: olderThanDaysFilter,
      });

      ctx.logger.info(
        {
          statusFilter,
          typeFilter,
          beforeDateFilter,
          olderThanDaysFilter,
          purgedCount: result.purgedCount,
          remainingCount: result.remainingCount,
        },
        "Expurgo de logs de webhook do WhatsApp executado no Firestore",
      );

      return reply.code(200).send({
        success: true,
        message: `Expurgo de logs concluído com sucesso. ${result.purgedCount} registro(s) removido(s).`,
        filtersApplied: {
          status: statusFilter || null,
          eventType: typeFilter || null,
          beforeDate: beforeDateFilter || null,
          olderThanDays: olderThanDaysFilter || null,
        },
        stats: {
          totalBefore: result.totalCount,
          purgedCount: result.purgedCount,
          remainingCount: result.remainingCount,
        },
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao expurgar logs de webhook do WhatsApp no Firestore");
      return reply.code(500).send({
        success: false,
        error: "Erro interno ao realizar o expurgo de logs no Firestore",
      });
    }
  };

  app.post<{ Querystring: PurgeLogsQueryOrBody; Body: PurgeLogsQueryOrBody }>(
    "/api/whatsapp/logs/purge",
    { preHandler: verifyWebhookApiKey },
    handlePurgeLogs,
  );
  app.delete<{ Querystring: PurgeLogsQueryOrBody; Body: PurgeLogsQueryOrBody }>(
    "/api/whatsapp/logs/purge",
    { preHandler: verifyWebhookApiKey },
    handlePurgeLogs,
  );
  app.post<{ Querystring: PurgeLogsQueryOrBody; Body: PurgeLogsQueryOrBody }>(
    "/api/webhooks/whatsapp/logs/purge",
    { preHandler: verifyWebhookApiKey },
    handlePurgeLogs,
  );
  app.delete<{ Querystring: PurgeLogsQueryOrBody; Body: PurgeLogsQueryOrBody }>(
    "/api/webhooks/whatsapp/logs/purge",
    { preHandler: verifyWebhookApiKey },
    handlePurgeLogs,
  );

  // Label management endpoints
  app.get("/api/whatsapp/labels", async (_req, reply) => {
    try {
      const labelsData = await getWhatsAppConversationLabels();
      const predefinedLabels = ["Important", "Lead", "Support", "Follow-up", "Urgent"];
      const usedLabels = new Set<string>(predefinedLabels);

      const labelCounts: Record<string, number> = {};
      for (const p of predefinedLabels) {
        labelCounts[p] = 0;
      }

      for (const item of labelsData) {
        for (const l of item.labels || []) {
          usedLabels.add(l);
          labelCounts[l] = (labelCounts[l] || 0) + 1;
        }
      }

      return reply.code(200).send({
        success: true,
        availableLabels: Array.from(usedLabels),
        labelCounts,
        savedLabelDocuments: labelsData,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao carregar lista de etiquetas do WhatsApp");
      return reply.code(500).send({
        success: false,
        error: "Erro ao buscar etiquetas de conversas",
      });
    }
  });

  app.get("/api/whatsapp/conversations/:phone/labels", async (request, reply) => {
    try {
      const { phone } = request.params as { phone: string };
      const labelsData = await getWhatsAppConversationLabels();
      const cleanPhone = phone.trim();
      const digitsOnly = cleanPhone.replace(/\D/g, "");

      const match = labelsData.find((l) => {
        const itemClean = (l.phone || "").trim();
        const itemDigits = itemClean.replace(/\D/g, "");
        return itemClean === cleanPhone || (digitsOnly && itemDigits === digitsOnly);
      });

      return reply.code(200).send({
        success: true,
        phone: cleanPhone,
        labels: match ? match.labels : [],
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao buscar etiquetas para número específico");
      return reply.code(500).send({
        success: false,
        error: "Erro ao buscar etiquetas do contato",
      });
    }
  });

  app.post("/api/whatsapp/conversations/:phone/labels", async (request, reply) => {
    try {
      const { phone } = request.params as { phone: string };
      const body = (request.body || {}) as { labels?: string[]; label?: string; addLabel?: string; removeLabel?: string };

      let targetLabels: string[] = [];
      if (Array.isArray(body.labels)) {
        targetLabels = body.labels;
      } else if (typeof body.label === "string") {
        targetLabels = [body.label];
      }

      if (body.addLabel || body.removeLabel) {
        const labelsData = await getWhatsAppConversationLabels();
        const cleanPhone = phone.trim();
        const digitsOnly = cleanPhone.replace(/\D/g, "");
        const match = labelsData.find((l) => {
          const itemClean = (l.phone || "").trim();
          return itemClean === cleanPhone || (digitsOnly && itemClean.replace(/\D/g, "") === digitsOnly);
        });

        const current = match ? [...match.labels] : [];
        if (body.addLabel && !current.includes(body.addLabel.trim())) {
          current.push(body.addLabel.trim());
        }
        if (body.removeLabel) {
          const rem = body.removeLabel.trim().toLowerCase();
          targetLabels = current.filter((l) => l.toLowerCase() !== rem);
        } else {
          targetLabels = current;
        }
      }

      const saved = await saveWhatsAppConversationLabels(phone, targetLabels);
      return reply.code(200).send({
        success: true,
        phone: saved.phone,
        labels: saved.labels,
        updatedAt: saved.updatedAt,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao salvar etiquetas da conversa no Firestore");
      return reply.code(500).send({
        success: false,
        error: "Erro ao atualizar etiquetas da conversa",
      });
    }
  });

  app.put("/api/whatsapp/conversations/:phone/labels", async (request, reply) => {
    try {
      const { phone } = request.params as { phone: string };
      const body = (request.body || {}) as { labels?: string[]; label?: string };
      const targetLabels = Array.isArray(body.labels) ? body.labels : body.label ? [body.label] : [];
      const saved = await saveWhatsAppConversationLabels(phone, targetLabels);
      return reply.code(200).send({
        success: true,
        phone: saved.phone,
        labels: saved.labels,
        updatedAt: saved.updatedAt,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao atualizar etiquetas da conversa via PUT");
      return reply.code(500).send({
        success: false,
        error: "Erro ao atualizar etiquetas da conversa",
      });
    }
  });

  app.delete("/api/whatsapp/conversations/:phone/labels", async (request, reply) => {
    try {
      const { phone } = request.params as { phone: string };
      await deleteWhatsAppConversationLabels(phone);
      return reply.code(200).send({
        success: true,
        phone,
        labels: [],
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao remover etiquetas da conversa no Firestore");
      return reply.code(500).send({
        success: false,
        error: "Erro ao excluir etiquetas da conversa",
      });
    }
  });

  app.get("/api/whatsapp/knowledge-base", async (_req, reply) => {
    try {
      const faqs = await getFaqsFromFirestore();
      return reply.code(200).send({
        success: true,
        totalItems: faqs.length,
        items: faqs,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao carregar base de conhecimento de FAQs");
      return reply.code(500).send({
        success: false,
        error: "Erro ao buscar base de conhecimento",
      });
    }
  });

  app.get("/api/whatsapp/insights", async (request, reply) => {
    try {
      const query = (request.query || {}) as { days?: string; format?: string };
      const days = Math.max(1, Math.min(365, parseInt(query.days || "30", 10) || 30));
      const requestedFormat = (query.format || "").toString().toLowerCase().trim();
      const acceptHeader = (request.headers.accept || "").toString().toLowerCase();

      const sentimentData = await aggregateWhatsAppSentiment(days);
      const donutSvg = generateD3SentimentDonutChart(sentimentData);
      const trendSvg = generateD3SentimentTrendBarChart(sentimentData);

      const isJsonRequest =
        requestedFormat === "json" ||
        (acceptHeader.includes("application/json") && requestedFormat !== "html");

      if (isJsonRequest) {
        return reply.code(200).send({
          success: true,
          insights: sentimentData,
          charts: {
            donutSvg,
            trendSvg,
          },
        });
      }

      const html = generateSentimentInsightsHtml(sentimentData, donutSvg, trendSvg);
      return reply.type("text/html; charset=utf-8").code(200).send(html);
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao gerar insights de sentimento do WhatsApp via D3");
      return reply.code(500).send({
        success: false,
        error: "Erro interno ao processar insights de sentimento",
      });
    }
  });

  app.get("/api/knowledge-base", async (_req, reply) => {
    try {
      const faqs = await getFaqsFromFirestore();
      return reply.code(200).send({
        success: true,
        totalItems: faqs.length,
        items: faqs,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao carregar base de conhecimento de FAQs");
      return reply.code(500).send({
        success: false,
        error: "Erro ao buscar base de conhecimento",
      });
    }
  });

  // ==========================================
  // RETRY QUEUE ENDPOINTS
  // ==========================================

  function getWhatsAppServiceInstance(): WhatsAppService {
    const whatsappToken = process.env.WHATSAPP_TOKEN || process.env.META_WHATSAPP_TOKEN;
    const whatsappPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.META_PHONE_NUMBER_ID;

    return whatsappToken && whatsappPhoneId
      ? createWhatsAppService({
          token: whatsappToken,
          phoneNumberId: whatsappPhoneId,
          apiVersion: process.env.WHATSAPP_API_VERSION || "v21.0",
          logger: {
            error: (m, meta) => ctx.logger.error({ meta }, m),
            info: (m, meta) => ctx.logger.info({ meta }, m),
          },
        })
      : createStubWhatsAppService();
  }

  app.get("/api/whatsapp/retry-queue", async (_req, reply) => {
    try {
      const stats = await getRetryQueueStats();
      return reply.code(200).send({
        success: true,
        ...stats,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao carregar estatísticas da fila de retentativas");
      return reply.code(500).send({
        success: false,
        error: "Erro ao carregar fila de retentativas",
      });
    }
  });

  app.post("/api/whatsapp/retry-queue/process", async (request, reply) => {
    try {
      const body = (request.body || {}) as { forceAll?: boolean };
      const service = getWhatsAppServiceInstance();

      const openAiClient = ctx.openAi.isConfigured()
        ? (ctx.openAi.getClient() as unknown as import("../services/whatsappRetryService.js").OpenAiLikeClient)
        : undefined;

      const result = await processAllPendingRetries({
        whatsappService: service,
        openAiClient,
        openAiModel: ctx.config.env.OPENAI_MODEL,
        forceAll: Boolean(body.forceAll),
      });

      return reply.code(200).send({
        success: true,
        ...result,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao processar lote de retentativas do WhatsApp");
      return reply.code(500).send({
        success: false,
        error: "Erro ao processar lote de retentativas",
      });
    }
  });

  app.post("/api/whatsapp/retry-queue/:id/retry", async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const service = getWhatsAppServiceInstance();

      const tasks = await getRetryQueueTasks();
      const task = tasks.find((t) => t.id === id);

      if (!task) {
        return reply.code(404).send({ success: false, error: "Tarefa de retentativa não encontrada." });
      }

      const openAiClient = ctx.openAi.isConfigured()
        ? (ctx.openAi.getClient() as unknown as import("../services/whatsappRetryService.js").OpenAiLikeClient)
        : undefined;

      const updated = await processRetryTask(task, {
        whatsappService: service,
        openAiClient,
        openAiModel: ctx.config.env.OPENAI_MODEL,
      });

      return reply.code(200).send({
        success: true,
        task: updated,
      });
    } catch (err) {
      ctx.logger.error({ err }, "Erro ao reprocessar tarefa individual");
      return reply.code(500).send({
        success: false,
        error: "Erro ao reprocessar tarefa",
      });
    }
  });

  // Background processor interval (runs every 60 seconds)
  setInterval(() => {
    const service = getWhatsAppServiceInstance();
    const openAiClient = ctx.openAi.isConfigured()
      ? (ctx.openAi.getClient() as unknown as import("../services/whatsappRetryService.js").OpenAiLikeClient)
      : undefined;

    processAllPendingRetries({
      whatsappService: service,
      openAiClient,
      openAiModel: ctx.config.env.OPENAI_MODEL,
    }).catch((err) => {
      ctx.logger.warn({ err }, "Erro no ciclo automático de reprocessamento da fila de retentativas");
    });
  }, 60000);

  app.post<{ Body: WhatsAppWebhookPayload }>(
    "/api/webhooks/whatsapp",
    { preHandler: verifyWebhookApiKey },
    handleWebhookEvent,
  );
  app.post<{ Body: WhatsAppWebhookPayload }>(
    "/api/whatsapp/webhook",
    { preHandler: verifyWebhookApiKey },
    handleWebhookEvent,
  );
}
