import { listDocuments } from "./firebaseService.js";

export interface FaqItem {
  id?: string;
  category?: string;
  question: string;
  answer: string;
  keywords?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export const DEFAULT_FAQS: FaqItem[] = [
  {
    id: "faq-1",
    category: "Geral",
    question: "O que é o Marketing Brain?",
    answer: "O Marketing Brain é uma plataforma integrada de inteligência de marketing, automação de anúncios para Google Ads e Meta Ads, e CRM com atendimento inteligente via WhatsApp.",
    keywords: ["marketing", "brain", "plataforma", "sobre", "o que e"],
  },
  {
    id: "faq-2",
    category: "WhatsApp",
    question: "Como funciona a resposta automática no WhatsApp?",
    answer: "Nossa integração via Webhook recebe as mensagens, analisa o sentimento do cliente, consulta esta base de conhecimento oficial e gera respostas precisas e contextualizadas usando IA.",
    keywords: ["whatsapp", "integracao", "webhook", "resposta", "atendimento", "ia"],
  },
  {
    id: "faq-3",
    category: "Anúncios",
    question: "Quais plataformas de anúncios são suportadas?",
    answer: "Oferecemos gerenciamento e análises de desempenho automatizadas para Google Ads e Meta Ads (Facebook e Instagram), calculando métricas de ROAS, CPA e CPC em tempo real.",
    keywords: ["google", "meta", "facebook", "instagram", "ads", "anuncios", "campanhas"],
  },
  {
    id: "faq-4",
    category: "Suporte",
    question: "Como falar com um atendente humano?",
    answer: "Para solicitar atendimento humano, você pode solicitar a qualquer momento digitando 'suporte' ou 'atendente'. Nossa equipe comercial entrará em contato em breve.",
    keywords: ["suporte", "atendente", "humano", "contato", "falar", "comercial"],
  },
  {
    id: "faq-5",
    category: "Otimização",
    question: "Como são geradas as recomendações de campanha?",
    answer: "Nosso motor de IA analisa os dados históricos de cliques, conversões e orçamento das suas campanhas para sugerir realocações otimizadas e aumento de retorno sobre investimento.",
    keywords: ["otimizacao", "roas", "cpa", "recomendacao", "orcamento", "investimento"],
  },
];

/**
 * Loads FAQ items from Firestore ("faqs" or "knowledge_base" collections).
 * Falls back to DEFAULT_FAQS if Firestore has no records or fails.
 */
export async function getFaqsFromFirestore(): Promise<FaqItem[]> {
  try {
    const faqs = await listDocuments<FaqItem>("faqs");
    if (faqs && faqs.length > 0) {
      return faqs;
    }

    const kbItems = await listDocuments<FaqItem>("knowledge_base");
    if (kbItems && kbItems.length > 0) {
      return kbItems;
    }
  } catch (error) {
    console.warn("[KnowledgeBase] Aviso ao carregar FAQs do Firestore, utilizando base padrão:", error instanceof Error ? error.message : error);
  }

  return DEFAULT_FAQS;
}

/**
 * Generates formatted prompt context from the knowledge base for OpenAI system instructions.
 */
export async function getKnowledgeBasePromptContext(userQuery?: string): Promise<string> {
  const allFaqs = await getFaqsFromFirestore();

  let relevantFaqs = allFaqs;
  if (userQuery && userQuery.trim().length > 0) {
    const queryLower = userQuery.toLowerCase().trim();
    const filtered = allFaqs.filter((faq) => {
      const qMatch = faq.question.toLowerCase().includes(queryLower);
      const aMatch = faq.answer.toLowerCase().includes(queryLower);
      const kMatch = faq.keywords?.some((k) => queryLower.includes(k.toLowerCase()) || k.toLowerCase().includes(queryLower));
      return qMatch || aMatch || kMatch;
    });

    if (filtered.length > 0) {
      relevantFaqs = filtered;
    }
  }

  const formattedList = relevantFaqs
    .map((item, index) => `${index + 1}. [${item.category || "Geral"}] P: ${item.question}\n   R: ${item.answer}`)
    .join("\n\n");

  return `BASE DE CONHECIMENTO OFICIAL (FAQ):\nUse obrigatoriamente as informações abaixo para responder às dúvidas do cliente. Se a pergunta estiver coberta pela base, mantenha estrita fidelidade aos fatos listados:\n\n${formattedList}`;
}

/**
 * Checks for a direct match in the knowledge base if OpenAI is unconfigured or offline.
 */
export async function findDirectKnowledgeBaseAnswer(userQuery: string): Promise<string | null> {
  if (!userQuery || !userQuery.trim()) return null;

  const faqs = await getFaqsFromFirestore();
  const queryLower = userQuery.toLowerCase().trim();

  for (const faq of faqs) {
    if (faq.question.toLowerCase().includes(queryLower) || queryLower.includes(faq.question.toLowerCase())) {
      return faq.answer;
    }
    if (faq.keywords?.some((k) => queryLower.includes(k.toLowerCase()))) {
      return faq.answer;
    }
  }

  return null;
}
