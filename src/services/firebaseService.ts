import { getFirestoreAdminDb } from "../core/firebaseAdmin.js";
import type { QueryDocumentSnapshot, Firestore } from "firebase-admin/firestore";
import firebaseConfig from "../../firebase-applet-config.json" with { type: "json" };

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export const db: Firestore = getFirestoreAdminDb();

export interface CampaignData {
  id: string;
  platform: "google-ads" | "meta-ads";
  name: string;
  budget: number;
  status: "Ativa" | "Pausada";
  clicks: number;
  cpc: number;
  roas: number;
  cpa: number;
  strategy: string;
  createdAt?: string;
}

export interface RecommendationData {
  id: string;
  title: string;
  description: string;
  impact?: string;
  type?: string;
  actionPrompt?: string;
  createdAt?: string;
}

export interface LeadData {
  id: string;
  name: string;
  phone: string;
  orderInfo?: string;
  origin?: string;
  status: "Atendido IA" | "Aguardando" | "Concluído";
  createdAt?: string;
}

export interface ChatMessageData {
  id?: string;
  sender: "user" | "ai";
  text: string;
  latencyMs?: number;
  createdAt?: string;
}

// ==========================================
// REST API FALLBACK UTILITIES
// ==========================================

const REST_BASE_URL = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;

function encodeValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === "boolean") {
    return { booleanValue: val };
  }
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((v) => encodeValue(v)) } };
  }
  if (typeof val === "object") {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeValue(val: Record<string, unknown>): unknown {
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("booleanValue" in val) return val.booleanValue;
  if ("nullValue" in val) return null;
  if ("mapValue" in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {};
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = decodeValue(v);
    }
    return obj;
  }
  if ("arrayValue" in val) {
    const values = (val.arrayValue as { values?: Record<string, unknown>[] })?.values || [];
    return values.map((v) => decodeValue(v));
  }
  return null;
}

function decodeDoc(doc: { name: string; fields?: Record<string, Record<string, unknown>> }) {
  const parts = doc.name.split("/");
  const id = parts[parts.length - 1];
  const data: Record<string, unknown> = { id };
  if (doc.fields) {
    for (const [k, v] of Object.entries(doc.fields)) {
      data[k] = decodeValue(v);
    }
  }
  return data;
}

async function restListDocuments<T>(collectionName: string): Promise<T[]> {
  const url = `${REST_BASE_URL}/${collectionName}?key=${firebaseConfig.apiKey}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const body = (await res.json()) as { documents?: Array<{ name: string; fields?: Record<string, Record<string, unknown>> }> };
  if (!body.documents) return [];
  return body.documents.map((d) => decodeDoc(d) as T);
}

async function restSetDocument<T extends object>(collectionName: string, docId: string, data: T): Promise<void> {
  const url = `${REST_BASE_URL}/${collectionName}/${docId}?key=${firebaseConfig.apiKey}`;
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = encodeValue(v);
    }
  }
  await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
}

async function restAddDocument<T extends object>(collectionName: string, data: T): Promise<string> {
  const url = `${REST_BASE_URL}/${collectionName}?key=${firebaseConfig.apiKey}`;
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = encodeValue(v);
    }
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) return `doc-${Date.now()}`;
  const body = (await res.json()) as { name?: string };
  if (body.name) {
    const parts = body.name.split("/");
    return parts[parts.length - 1];
  }
  return `doc-${Date.now()}`;
}

async function restUpdateDocument<T extends object>(collectionName: string, docId: string, data: Partial<T>): Promise<void> {
  const maskParams = Object.keys(data).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  const url = `${REST_BASE_URL}/${collectionName}/${docId}?key=${firebaseConfig.apiKey}&${maskParams}`;
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = encodeValue(v);
    }
  }
  await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
}

async function restDeleteDocument(collectionName: string, docId: string): Promise<void> {
  const url = `${REST_BASE_URL}/${collectionName}/${docId}?key=${firebaseConfig.apiKey}`;
  await fetch(url, { method: "DELETE" });
}

// ==========================================
// GENERIC FIRESTORE CRUD OPERATIONS
// ==========================================

export async function createDocument<T extends object>(
  collectionName: string,
  data: T,
  docId?: string
): Promise<string> {
  try {
    const firestore = getFirestoreAdminDb();
    if (docId) {
      await firestore.collection(collectionName).doc(docId).set(data);
      return docId;
    }
    const ref = await firestore.collection(collectionName).add(data);
    return ref.id;
  } catch (error) {
    console.warn(`[Firebase Admin] Notice in ${collectionName} create, attempting REST fallback:`, error instanceof Error ? error.message : error);
    try {
      if (docId) {
        await restSetDocument(collectionName, docId, data);
        return docId;
      }
      return await restAddDocument(collectionName, data);
    } catch (fallbackError) {
      console.warn(`[Firebase REST] Notice in ${collectionName} create:`, fallbackError instanceof Error ? fallbackError.message : fallbackError);
      return docId || `local-${Date.now()}`;
    }
  }
}

export async function getDocument<T>(collectionName: string, docId: string): Promise<T | null> {
  try {
    const firestore = getFirestoreAdminDb();
    const snap = await firestore.collection(collectionName).doc(docId).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...snap.data() } as T;
  } catch (error) {
    console.warn(`[Firebase Admin] Notice in ${collectionName}/${docId} get, attempting REST fallback:`, error instanceof Error ? error.message : error);
    try {
      const url = `${REST_BASE_URL}/${collectionName}/${docId}?key=${firebaseConfig.apiKey}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const docData = (await res.json()) as { name: string; fields?: Record<string, Record<string, unknown>> };
      return decodeDoc(docData) as T;
    } catch {
      return null;
    }
  }
}

export async function listDocuments<T>(collectionName: string): Promise<T[]> {
  try {
    const firestore = getFirestoreAdminDb();
    const snap = await firestore.collection(collectionName).get();
    if (snap.empty) return [];
    return snap.docs.map((doc: QueryDocumentSnapshot) => ({
      id: doc.id,
      ...doc.data(),
    })) as T[];
  } catch (error) {
    console.warn(`[Firebase Admin] Notice in ${collectionName} list, attempting REST fallback:`, error instanceof Error ? error.message : error);
    try {
      return await restListDocuments<T>(collectionName);
    } catch (fallbackError) {
      console.warn(`[Firebase REST] Notice in ${collectionName} list:`, fallbackError instanceof Error ? fallbackError.message : fallbackError);
      return [];
    }
  }
}

export async function updateDocument<T extends object>(
  collectionName: string,
  docId: string,
  data: Partial<T>
): Promise<void> {
  try {
    const firestore = getFirestoreAdminDb();
    await firestore.collection(collectionName).doc(docId).update(data);
  } catch (error) {
    console.warn(`[Firebase Admin] Notice in ${collectionName}/${docId} update, attempting REST fallback:`, error instanceof Error ? error.message : error);
    try {
      await restUpdateDocument(collectionName, docId, data);
    } catch (fallbackError) {
      console.warn(`[Firebase REST] Notice in ${collectionName}/${docId} update:`, fallbackError instanceof Error ? fallbackError.message : fallbackError);
    }
  }
}

export async function deleteDocument(collectionName: string, docId: string): Promise<void> {
  try {
    const firestore = getFirestoreAdminDb();
    await firestore.collection(collectionName).doc(docId).delete();
  } catch (error) {
    console.warn(`[Firebase Admin] Notice in ${collectionName}/${docId} delete, attempting REST fallback:`, error instanceof Error ? error.message : error);
    try {
      await restDeleteDocument(collectionName, docId);
    } catch (fallbackError) {
      console.warn(`[Firebase REST] Notice in ${collectionName}/${docId} delete:`, fallbackError instanceof Error ? fallbackError.message : fallbackError);
    }
  }
}

// ==========================================
// ENTITY-SPECIFIC HELPER METHODS
// ==========================================

export async function getFirebaseCampaigns(): Promise<CampaignData[]> {
  return listDocuments<CampaignData>("campaigns");
}

export async function saveFirebaseCampaign(campaign: CampaignData): Promise<void> {
  await createDocument("campaigns", campaign, campaign.id);
}

export async function updateFirebaseCampaignStatus(id: string, status: "Ativa" | "Pausada"): Promise<void> {
  await updateDocument("campaigns", id, { status });
}

export async function deleteFirebaseCampaign(id: string): Promise<void> {
  await deleteDocument("campaigns", id);
}

export async function getFirebaseLeads(): Promise<LeadData[]> {
  return listDocuments<LeadData>("leads");
}

export async function saveFirebaseLead(lead: LeadData): Promise<void> {
  await createDocument("leads", lead, lead.id);
}

export async function updateFirebaseLeadStatus(id: string, status: LeadData["status"]): Promise<void> {
  await updateDocument("leads", id, { status });
}

export async function deleteFirebaseLead(id: string): Promise<void> {
  await deleteDocument("leads", id);
}

export async function getFirebaseRecommendations(): Promise<RecommendationData[]> {
  return listDocuments<RecommendationData>("recommendations");
}

export async function saveFirebaseRecommendation(rec: RecommendationData): Promise<void> {
  await createDocument("recommendations", rec, rec.id);
}

export async function deleteFirebaseRecommendation(id: string): Promise<void> {
  await deleteDocument("recommendations", id);
}

export async function saveChatMessage(msg: { sender: "user" | "ai"; text: string; latencyMs?: number }): Promise<void> {
  await createDocument("chatMessages", {
    ...msg,
    createdAt: new Date().toISOString(),
  });
}

export async function getChatMessages(): Promise<ChatMessageData[]> {
  return listDocuments<ChatMessageData>("chatMessages");
}

export interface WhatsAppWebhookLog {
  id?: string;
  type: "incoming_message" | "status_update" | string;
  messageId?: string;
  from?: string;
  senderName?: string;
  text?: string;
  messageType?: string;
  sentiment?: string;
  timestamp?: string;
  raw?: unknown;
  statusId?: string;
  status?: string;
  recipientId?: string;
  createdAt?: string;
}

export async function getWhatsAppWebhookLogs(): Promise<WhatsAppWebhookLog[]> {
  const logs = await listDocuments<WhatsAppWebhookLog>("whatsapp_webhooks");
  return logs.sort((a, b) => {
    const timeA = new Date(a.createdAt || a.timestamp || 0).getTime();
    const timeB = new Date(b.createdAt || b.timestamp || 0).getTime();
    return timeB - timeA;
  });
}

export interface PurgeWhatsAppLogsOptions {
  status?: string | undefined;
  statusCode?: string | number | undefined;
  type?: string | undefined;
  eventType?: string | undefined;
  beforeDate?: string | undefined;
  olderThanDays?: number | undefined;
}

export async function purgeWhatsAppWebhookLogs(
  options?: PurgeWhatsAppLogsOptions,
): Promise<{ purgedCount: number; totalCount: number; remainingCount: number }> {
  const logs = await getWhatsAppWebhookLogs();
  const totalCount = logs.length;
  let toDelete: WhatsAppWebhookLog[] = [...logs];

  if (options) {
    const { status, statusCode, type, eventType, beforeDate, olderThanDays } = options;

    const targetStatus = (
      status !== undefined && status !== ""
        ? String(status)
        : statusCode !== undefined && statusCode !== ""
        ? String(statusCode)
        : ""
    )
      .trim()
      .toLowerCase();

    if (targetStatus) {
      toDelete = toDelete.filter((log) => {
        const s = String(log.status || log.statusId || "").toLowerCase();
        let errorCodeStr = "";
        if (log.raw && typeof log.raw === "object" && "errors" in log.raw) {
          const rawObj = log.raw as Record<string, unknown>;
          const errs = rawObj["errors"];
          if (Array.isArray(errs)) {
            errorCodeStr = errs
              .map((e) => String((e as Record<string, unknown>)?.code || ""))
              .join(" ");
          }
        }
        return s === targetStatus || s.includes(targetStatus) || errorCodeStr.includes(targetStatus);
      });
    }

    const targetType = (
      type !== undefined && type !== ""
        ? String(type)
        : eventType !== undefined && eventType !== ""
        ? String(eventType)
        : ""
    )
      .trim()
      .toLowerCase();

    if (targetType) {
      toDelete = toDelete.filter((log) => {
        const t = String(log.type || log.messageType || "").toLowerCase();
        return t === targetType || t.includes(targetType);
      });
    }

    if (olderThanDays !== undefined && !isNaN(Number(olderThanDays)) && Number(olderThanDays) > 0) {
      const cutoff = Date.now() - Number(olderThanDays) * 86400000;
      toDelete = toDelete.filter((log) => {
        const rawTime = log.createdAt || log.timestamp;
        const time =
          typeof rawTime === "number" || (!isNaN(Number(rawTime)) && rawTime !== "")
            ? Number(rawTime) > 1e11
              ? Number(rawTime)
              : Number(rawTime) * 1000
            : new Date(rawTime || 0).getTime();
        return time > 0 && time < cutoff;
      });
    } else if (beforeDate && beforeDate.trim()) {
      const cutoff = new Date(beforeDate.trim()).getTime();
      if (!isNaN(cutoff)) {
        toDelete = toDelete.filter((log) => {
          const rawTime = log.createdAt || log.timestamp;
          const time =
            typeof rawTime === "number" || (!isNaN(Number(rawTime)) && rawTime !== "")
              ? Number(rawTime) > 1e11
                ? Number(rawTime)
                : Number(rawTime) * 1000
              : new Date(rawTime || 0).getTime();
          return time > 0 && time < cutoff;
        });
      }
    }
  }

  let purgedCount = 0;
  for (const log of toDelete) {
    if (log.id) {
      await deleteDocument("whatsapp_webhooks", log.id);
      purgedCount++;
    }
  }

  return {
    purgedCount,
    totalCount,
    remainingCount: totalCount - purgedCount,
  };
}

export interface WhatsAppConversationLabelData {
  id?: string | undefined;
  phone: string;
  labels: string[];
  updatedAt?: string | undefined;
}

export async function getWhatsAppConversationLabels(): Promise<WhatsAppConversationLabelData[]> {
  return listDocuments<WhatsAppConversationLabelData>("whatsapp_labels");
}

export async function saveWhatsAppConversationLabels(
  phone: string,
  labels: string[],
): Promise<WhatsAppConversationLabelData> {
  const cleanPhone = phone.trim();
  const digitsOnly = cleanPhone.replace(/\D/g, "");
  const docId = `label-${digitsOnly || cleanPhone}`;
  const now = new Date().toISOString();
  const uniqueLabels = Array.from(new Set(labels.map((l) => l.trim()).filter(Boolean)));
  const data: WhatsAppConversationLabelData = {
    id: docId,
    phone: cleanPhone,
    labels: uniqueLabels,
    updatedAt: now,
  };
  await createDocument("whatsapp_labels", data, docId);
  return data;
}

export async function deleteWhatsAppConversationLabels(phone: string): Promise<void> {
  const cleanPhone = phone.trim();
  const digitsOnly = cleanPhone.replace(/\D/g, "");
  const docId = `label-${digitsOnly || cleanPhone}`;
  await deleteDocument("whatsapp_labels", docId);
}

