export interface SendMessageInput {
  to: string;
  body: string;
  templateName?: string;
  templateParams?: string[];
}

export interface SendMessageResult {
  messageId: string;
  to: string;
  status: "sent" | "queued" | "scheduled";
  body: string;
  sentAt: string;
}

export interface WhatsAppService {
  sendMessage(input: SendMessageInput): Promise<SendMessageResult>;
}

export interface WhatsAppServiceOptions {
  token: string;
  phoneNumberId: string;
  apiVersion?: string;
  logger?: {
    error: (msg: string, meta?: Record<string, unknown>) => void;
    info?: (msg: string, meta?: Record<string, unknown>) => void;
  };
}

export function createWhatsAppService(options: WhatsAppServiceOptions): WhatsAppService {
  const { token, phoneNumberId, apiVersion = "v21.0", logger } = options;

  return {
    async sendMessage(input: SendMessageInput): Promise<SendMessageResult> {
      const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

      const payload = input.templateName
        ? {
            messaging_product: "whatsapp",
            to: input.to,
            type: "template",
            template: {
              name: input.templateName,
              language: { code: "pt_BR" },
              components: input.templateParams?.length
                ? [
                    {
                      type: "body",
                      parameters: input.templateParams.map((text) => ({
                        type: "text",
                        text,
                      })),
                    },
                  ]
                : [],
            },
          }
        : {
            messaging_product: "whatsapp",
            to: input.to,
            type: "text",
            text: { body: input.body },
          };

      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const rawBody = await response.text();
        logger?.error(`WhatsApp API error (${response.status}): ${rawBody}`, { url, recipient: input.to });
        throw new Error(`WhatsApp API error (${response.status}): ${rawBody}`);
      }

      const data = (await response.json()) as { messages?: Array<{ id: string }> };
      const messageId = data.messages?.[0]?.id ?? `wa_${Date.now()}`;

      logger?.info?.(`Mensagem do WhatsApp enviada com sucesso para ${input.to}`, { messageId });

      return {
        messageId,
        to: input.to,
        status: "sent",
        body: input.body,
        sentAt: new Date().toISOString(),
      };
    },
  };
}

export function createStubWhatsAppService(): WhatsAppService {
  return {
    async sendMessage(input: SendMessageInput): Promise<SendMessageResult> {
      return {
        messageId: `stub_${Date.now()}`,
        to: input.to,
        status: "sent",
        body: input.body,
        sentAt: new Date().toISOString(),
      };
    },
  };
}
