import {
  createDocument,
  listDocuments,
  updateDocument,
  saveFirebaseLead,
} from "./firebaseService.js";
import { type WhatsAppService } from "./whatsappService.js";
import {
  getKnowledgeBasePromptContext,
  findDirectKnowledgeBaseAnswer,
} from "./knowledgeBaseService.js";

export interface WhatsAppRetryTaskPayload {
  to?: string | undefined;
  from?: string | undefined;
  text?: string | undefined;
  senderName?: string | undefined;
  messageId?: string | undefined;
  rawEvent?: unknown;
  webhookLogId?: string | undefined;
  aiSource?: string | undefined;
}

export interface WhatsAppRetryTask {
  id?: string | undefined;
  type: "outgoing_message" | "sentiment_analysis" | "webhook_event";
  status: "pending" | "retrying" | "completed" | "failed";
  attempts: number;
  maxAttempts: number;
  lastAttemptAt?: string | undefined;
  nextAttemptAt: string;
  errorReason?: string | undefined;
  payload: WhatsAppRetryTaskPayload;
  createdAt: string;
  updatedAt: string;
}

export interface OpenAiLikeClient {
  chat: {
    completions: {
      create: (params: {
        model: string;
        messages: Array<{ role: string; content: string }>;
        max_tokens?: number;
        temperature?: number;
      }) => Promise<{
        choices: Array<{
          message?: {
            content?: string | null;
          };
        }>;
      }>;
    };
  };
}

/**
 * Enqueues a failed WhatsApp event or action for automatic background retry.
 */
export async function enqueueRetryTask(
  type: WhatsAppRetryTask["type"],
  payload: WhatsAppRetryTaskPayload,
  errorReason?: string,
  delaySeconds = 60,
): Promise<WhatsAppRetryTask> {
  const now = new Date();
  const nextAttempt = new Date(now.getTime() + delaySeconds * 1000);

  const taskId = `retry-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const task: WhatsAppRetryTask = {
    id: taskId,
    type,
    status: "pending",
    attempts: 0,
    maxAttempts: 5,
    nextAttemptAt: nextAttempt.toISOString(),
    errorReason: errorReason || "Initial delivery failure",
    payload,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  try {
    await createDocument("whatsapp_retry_queue", task, taskId);
  } catch (err) {
    console.warn("[WhatsApp Retry] Erro ao salvar tarefa no Firestore:", err instanceof Error ? err.message : err);
  }

  return task;
}

/**
 * Lists all tasks in the retry queue.
 */
export async function getRetryQueueTasks(): Promise<WhatsAppRetryTask[]> {
  const tasks = await listDocuments<WhatsAppRetryTask>("whatsapp_retry_queue");
  return tasks.sort((a, b) => {
    const timeA = new Date(a.createdAt || 0).getTime();
    const timeB = new Date(b.createdAt || 0).getTime();
    return timeB - timeA;
  });
}

/**
 * Executes retry logic for a single task.
 */
export async function processRetryTask(
  task: WhatsAppRetryTask,
  options: {
    whatsappService: WhatsAppService;
    openAiClient?: OpenAiLikeClient | undefined;
    openAiModel?: string | undefined;
  },
): Promise<WhatsAppRetryTask> {
  if (!task.id) return task;

  const now = new Date();
  const updatedAttempts = (task.attempts || 0) + 1;

  try {
    await updateDocument("whatsapp_retry_queue", task.id, {
      status: "retrying",
      attempts: updatedAttempts,
      lastAttemptAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
  } catch {
    // Ignore initial update error
  }

  let success = false;
  let lastError = "";

  try {
    if (task.type === "outgoing_message") {
      const recipient = task.payload.to || task.payload.from;
      const text = task.payload.text;

      if (!recipient || !text) {
        throw new Error("Payload inválido: destinatário ou texto ausentes.");
      }

      const sendResult = await options.whatsappService.sendMessage({
        to: recipient,
        body: text,
      });

      const outgoingLog = {
        type: "outgoing_ai_message_retry",
        messageId: sendResult.messageId,
        to: recipient,
        recipientName: task.payload.senderName || recipient,
        text,
        source: task.payload.aiSource || "retry-queue",
        timestamp: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };

      await createDocument("whatsapp_webhooks", outgoingLog);

      await saveFirebaseLead({
        id: `lead-wa-${recipient}`,
        name: task.payload.senderName || recipient,
        phone: recipient,
        orderInfo: text,
        origin: "WhatsApp Retry Queue",
        status: "Atendido IA",
        createdAt: new Date().toISOString(),
      });

      success = true;
    } else if (task.type === "sentiment_analysis") {
      const textContent = task.payload.text;
      if (!textContent) {
        throw new Error("Payload inválido: texto da mensagem ausente.");
      }

      let detectedSentiment = "neutral";

      if (options.openAiClient) {
        try {
          const completion = await options.openAiClient.chat.completions.create({
            model: options.openAiModel || "gpt-4o-mini",
            messages: [
              {
                role: "system",
                content:
                  "Classifique o sentimento da mensagem do cliente como 'positive', 'neutral' ou 'negative'. Responda APENAS com uma dessas três palavras.",
              },
              {
                role: "user",
                content: textContent,
              },
            ],
            max_tokens: 10,
            temperature: 0,
          });

          const raw = completion.choices[0]?.message?.content?.trim().toLowerCase();
          if (raw === "positive" || raw === "neutral" || raw === "negative") {
            detectedSentiment = raw;
          }
        } catch (openAiErr) {
          throw new Error(
            `OpenAI Sentiment API Error: ${openAiErr instanceof Error ? openAiErr.message : String(openAiErr)}`,
          );
        }
      }

      if (task.payload.webhookLogId) {
        await updateDocument("whatsapp_webhooks", task.payload.webhookLogId, {
          sentiment: detectedSentiment,
        });
      }

      success = true;
    } else if (task.type === "webhook_event") {
      const recipient = task.payload.to || task.payload.from;
      const textContent = task.payload.text;
      const senderName = task.payload.senderName || "Cliente";

      if (!recipient || !textContent) {
        throw new Error("Payload inválido para evento de webhook completo.");
      }

      let aiReplyText = "";
      let aiSource = "openai-knowledge-base";

      const knowledgeContext = await getKnowledgeBasePromptContext(textContent);

      if (options.openAiClient) {
        try {
          const completion = await options.openAiClient.chat.completions.create({
            model: options.openAiModel || "gpt-4o-mini",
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
        } catch {
          // Fall back to direct answer or template
        }
      }

      if (!aiReplyText) {
        const directAnswer = await findDirectKnowledgeBaseAnswer(textContent);
        if (directAnswer) {
          aiSource = "knowledge-base-direct";
          aiReplyText = `Olá ${senderName}! ${directAnswer}`;
        } else {
          aiSource = "marketing-brain-fallback";
          aiReplyText = `Olá ${senderName}! Seu atendimento foi recebido pelo assistente virtual do Marketing Brain. Registramos seu pedido com sucesso.`;
        }
      }

      const sendResult = await options.whatsappService.sendMessage({
        to: recipient,
        body: aiReplyText,
      });

      const outgoingLog = {
        type: "outgoing_ai_message_retry",
        messageId: sendResult.messageId,
        to: recipient,
        recipientName: senderName,
        text: aiReplyText,
        source: aiSource,
        timestamp: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };

      await createDocument("whatsapp_webhooks", outgoingLog);
      success = true;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  }

  const finishedAt = new Date().toISOString();

  if (success) {
    const updatedTask: WhatsAppRetryTask = {
      ...task,
      attempts: updatedAttempts,
      status: "completed",
      lastAttemptAt: finishedAt,
      updatedAt: finishedAt,
      errorReason: undefined,
    };
    await updateDocument("whatsapp_retry_queue", task.id, {
      attempts: updatedAttempts,
      status: "completed",
      lastAttemptAt: finishedAt,
      updatedAt: finishedAt,
      errorReason: "",
    });
    return updatedTask;
  } else {
    const max = task.maxAttempts || 5;
    const isFinalFailure = updatedAttempts >= max;
    const backoffSeconds = Math.pow(2, updatedAttempts) * 60;
    const nextAttemptAt = new Date(Date.now() + backoffSeconds * 1000).toISOString();

    const updatedTask: WhatsAppRetryTask = {
      ...task,
      attempts: updatedAttempts,
      status: isFinalFailure ? "failed" : "pending",
      lastAttemptAt: finishedAt,
      nextAttemptAt: isFinalFailure ? task.nextAttemptAt : nextAttemptAt,
      updatedAt: finishedAt,
      errorReason: lastError,
    };

    await updateDocument("whatsapp_retry_queue", task.id, {
      attempts: updatedAttempts,
      status: isFinalFailure ? "failed" : "pending",
      lastAttemptAt: finishedAt,
      nextAttemptAt: isFinalFailure ? task.nextAttemptAt : nextAttemptAt,
      updatedAt: finishedAt,
      errorReason: lastError,
    });

    return updatedTask;
  }
}

/**
 * Processes all pending due retry tasks in the queue.
 */
export async function processAllPendingRetries(options: {
  whatsappService: WhatsAppService;
  openAiClient?: OpenAiLikeClient | undefined;
  openAiModel?: string | undefined;
  forceAll?: boolean | undefined;
}): Promise<{
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  results: WhatsAppRetryTask[];
}> {
  const allTasks = await getRetryQueueTasks();
  const now = new Date().getTime();

  const dueTasks = allTasks.filter((t) => {
    if (t.status === "completed") return false;
    if (options.forceAll) return true;
    if (t.status === "failed") return false;
    const nextTime = new Date(t.nextAttemptAt || 0).getTime();
    return nextTime <= now;
  });

  let succeeded = 0;
  let failed = 0;
  const results: WhatsAppRetryTask[] = [];

  for (const task of dueTasks) {
    const res = await processRetryTask(task, options);
    results.push(res);
    if (res.status === "completed") {
      succeeded++;
    } else {
      failed++;
    }
  }

  return {
    total: allTasks.length,
    processed: dueTasks.length,
    succeeded,
    failed,
    results,
  };
}

/**
 * Gets aggregated queue statistics.
 */
export async function getRetryQueueStats() {
  const tasks = await getRetryQueueTasks();
  const pending = tasks.filter((t) => t.status === "pending").length;
  const retrying = tasks.filter((t) => t.status === "retrying").length;
  const completed = tasks.filter((t) => t.status === "completed").length;
  const failed = tasks.filter((t) => t.status === "failed").length;

  return {
    total: tasks.length,
    pending,
    retrying,
    completed,
    failed,
    tasks,
  };
}
