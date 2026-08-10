import { initializeApp, getApps, getApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import firebaseConfig from "../../firebase-applet-config.json" with { type: "json" };
import {
  MarketingPerformanceSchema,
  MarketingPerformancePartialSchema,
  validateMarketingPerformance,
  type MarketingPerformance,
} from "../schemas/performance.js";

let firebaseAdminApp: App | undefined;
let firestoreDb: Firestore | undefined;

/**
 * Initializes and returns the Firebase Admin SDK App and Firestore DB instance
 * using the configuration from firebase-applet-config.json.
 */
export function initFirestoreAdmin(): Firestore {
  if (!firebaseAdminApp) {
    if (getApps().length > 0) {
      firebaseAdminApp = getApp();
    } else {
      firebaseAdminApp = initializeApp({
        projectId: firebaseConfig.projectId,
      });
    }
  }

  if (!firestoreDb) {
    firestoreDb = getFirestore(
      firebaseAdminApp,
      firebaseConfig.firestoreDatabaseId
    );
  }

  return firestoreDb;
}

export const db: Firestore = initFirestoreAdmin();

// ============================================================================
// REST API FALLBACK UTILITIES
// ============================================================================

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

// ============================================================================
// STANDARDIZED CRUD OPERATIONS FOR MARKETING DOCUMENTS
// ============================================================================

/**
 * Add / create a new document in a collection.
 * If docId is provided, sets document with that ID; otherwise auto-generates ID.
 */
export async function addDocument<T extends object>(
  collectionName: string,
  data: T,
  docId?: string
): Promise<string> {
  try {
    const firestore = initFirestoreAdmin();
    if (docId) {
      await firestore.collection(collectionName).doc(docId).set(data);
      return docId;
    }
    const docRef = await firestore.collection(collectionName).add(data);
    return docRef.id;
  } catch (error) {
    console.warn(`[Firestore Admin] Notice in ${collectionName} add, using REST fallback:`, error instanceof Error ? error.message : error);
    try {
      if (docId) {
        await restSetDocument(collectionName, docId, data);
        return docId;
      }
      return await restAddDocument(collectionName, data);
    } catch {
      return docId || `doc-${Date.now()}`;
    }
  }
}

/**
 * Read / fetch a single document by ID from a collection.
 */
export async function getDocument<T>(
  collectionName: string,
  docId: string
): Promise<T | null> {
  try {
    const firestore = initFirestoreAdmin();
    const snap = await firestore.collection(collectionName).doc(docId).get();
    if (!snap.exists) {
      return null;
    }
    return { id: snap.id, ...snap.data() } as T;
  } catch (error) {
    console.warn(`[Firestore Admin] Notice in ${collectionName}/${docId} get, using REST fallback:`, error instanceof Error ? error.message : error);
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

/**
 * Read / list all documents from a collection.
 */
export async function listDocuments<T>(collectionName: string): Promise<T[]> {
  try {
    const firestore = initFirestoreAdmin();
    const snap = await firestore.collection(collectionName).get();
    if (snap.empty) {
      return [];
    }
    return snap.docs.map((doc: QueryDocumentSnapshot) => ({
      id: doc.id,
      ...doc.data(),
    })) as T[];
  } catch (error) {
    console.warn(`[Firestore Admin] Notice in ${collectionName} list, using REST fallback:`, error instanceof Error ? error.message : error);
    try {
      return await restListDocuments<T>(collectionName);
    } catch {
      return [];
    }
  }
}

/**
 * Update an existing document by ID in a collection.
 */
export async function updateDocument<T extends object>(
  collectionName: string,
  docId: string,
  data: Partial<T>
): Promise<void> {
  try {
    const firestore = initFirestoreAdmin();
    await firestore.collection(collectionName).doc(docId).update(data);
  } catch (error) {
    console.warn(`[Firestore Admin] Notice in ${collectionName}/${docId} update, using REST fallback:`, error instanceof Error ? error.message : error);
    try {
      await restUpdateDocument(collectionName, docId, data);
    } catch {
      // Ignored
    }
  }
}

/**
 * Delete a document by ID from a collection.
 */
export async function deleteDocument(
  collectionName: string,
  docId: string
): Promise<void> {
  try {
    const firestore = initFirestoreAdmin();
    await firestore.collection(collectionName).doc(docId).delete();
  } catch (error) {
    console.warn(`[Firestore Admin] Notice in ${collectionName}/${docId} delete, using REST fallback:`, error instanceof Error ? error.message : error);
    try {
      await restDeleteDocument(collectionName, docId);
    } catch {
      // Ignored
    }
  }
}

// ============================================================================
// MARKETING ENTITY TYPES & CONVENIENCE METHODS
// ============================================================================

export interface MarketingCampaign {
  id: string;
  platform: "google-ads" | "meta-ads";
  name: string;
  budget: number;
  status: "Ativa" | "Pausada";
  clicks?: number;
  cpc?: number;
  roas?: number;
  cpa?: number;
  strategy?: string;
  createdAt?: string;
}

export interface MarketingRecommendation {
  id: string;
  title: string;
  description: string;
  impact?: string;
  type?: string;
  actionPrompt?: string;
  createdAt?: string;
}

export interface MarketingLead {
  id: string;
  name: string;
  phone: string;
  orderInfo?: string;
  origin?: string;
  status: "Atendido IA" | "Aguardando" | "Concluído";
  createdAt?: string;
}

export interface MarketingChatMessage {
  id?: string;
  sender: "user" | "ai";
  text: string;
  latencyMs?: number;
  createdAt?: string;
}

export interface MarketingPerformanceMetric {
  id: string;
  date: string;
  platform: "google-ads" | "meta-ads" | "overall";
  impressions: number;
  clicks: number;
  ctr: number;
  spend: number;
  conversions: number;
  cpa: number;
  roas: number;
  createdAt?: string;
}

export type { MarketingPerformance };
export {
  MarketingPerformanceSchema,
  MarketingPerformancePartialSchema,
  validateMarketingPerformance,
};

// Entity helper shortcuts
export const campaignsService = {
  add: (campaign: MarketingCampaign) => addDocument("campaigns", campaign, campaign.id),
  get: (id: string) => getDocument<MarketingCampaign>("campaigns", id),
  list: () => listDocuments<MarketingCampaign>("campaigns"),
  update: (id: string, data: Partial<MarketingCampaign>) => updateDocument("campaigns", id, data),
  delete: (id: string) => deleteDocument("campaigns", id),
};

export const performanceMetricsService = {
  add: (metric: MarketingPerformanceMetric) => addDocument("performanceMetrics", metric, metric.id),
  get: (id: string) => getDocument<MarketingPerformanceMetric>("performanceMetrics", id),
  list: () => listDocuments<MarketingPerformanceMetric>("performanceMetrics"),
  update: (id: string, data: Partial<MarketingPerformanceMetric>) => updateDocument("performanceMetrics", id, data),
  delete: (id: string) => deleteDocument("performanceMetrics", id),
};

export const marketingPerformanceService = {
  add: (docData: MarketingPerformance) => {
    const validated = MarketingPerformanceSchema.parse(docData) as MarketingPerformance;
    return addDocument("marketingPerformance", validated, validated.id);
  },
  get: (id: string) => getDocument<MarketingPerformance>("marketingPerformance", id),
  list: () => listDocuments<MarketingPerformance>("marketingPerformance"),
  update: (id: string, data: Partial<MarketingPerformance>) => {
    const validated = MarketingPerformancePartialSchema.parse(data) as Partial<MarketingPerformance>;
    return updateDocument("marketingPerformance", id, validated);
  },
  delete: (id: string) => deleteDocument("marketingPerformance", id),
};

export async function addMarketingPerformance(docData: MarketingPerformance): Promise<string> {
  const validated = MarketingPerformanceSchema.parse(docData) as MarketingPerformance;
  return addDocument("marketingPerformance", validated, validated.id);
}

export async function getMarketingPerformance(id: string): Promise<MarketingPerformance | null> {
  return getDocument<MarketingPerformance>("marketingPerformance", id);
}

export async function listMarketingPerformance(): Promise<MarketingPerformance[]> {
  return listDocuments<MarketingPerformance>("marketingPerformance");
}

export async function updateMarketingPerformance(id: string, data: Partial<MarketingPerformance>): Promise<void> {
  const validated = MarketingPerformancePartialSchema.parse(data) as Partial<MarketingPerformance>;
  return updateDocument("marketingPerformance", id, validated);
}

export async function deleteMarketingPerformance(id: string): Promise<void> {
  return deleteDocument("marketingPerformance", id);
}

export async function addPerformance(docData: MarketingPerformance): Promise<string> {
  return addMarketingPerformance(docData);
}

export async function getPerformance(id: string): Promise<MarketingPerformance | null> {
  return getMarketingPerformance(id);
}

export async function listPerformance(): Promise<MarketingPerformance[]> {
  return listMarketingPerformance();
}

export async function updatePerformance(id: string, data: Partial<MarketingPerformance>): Promise<void> {
  return updateMarketingPerformance(id, data);
}

export async function deletePerformance(id: string): Promise<void> {
  return deleteMarketingPerformance(id);
}

export const leadsService = {
  add: (lead: MarketingLead) => addDocument("leads", lead, lead.id),
  get: (id: string) => getDocument<MarketingLead>("leads", id),
  list: () => listDocuments<MarketingLead>("leads"),
  update: (id: string, data: Partial<MarketingLead>) => updateDocument("leads", id, data),
  delete: (id: string) => deleteDocument("leads", id),
};

export const recommendationsService = {
  add: (rec: MarketingRecommendation) => addDocument("recommendations", rec, rec.id),
  get: (id: string) => getDocument<MarketingRecommendation>("recommendations", id),
  list: () => listDocuments<MarketingRecommendation>("recommendations"),
  update: (id: string, data: Partial<MarketingRecommendation>) => updateDocument("recommendations", id, data),
  delete: (id: string) => deleteDocument("recommendations", id),
};

export const chatMessagesService = {
  add: (msg: MarketingChatMessage) => addDocument("chatMessages", { ...msg, createdAt: msg.createdAt || new Date().toISOString() }),
  get: (id: string) => getDocument<MarketingChatMessage>("chatMessages", id),
  list: () => listDocuments<MarketingChatMessage>("chatMessages"),
  delete: (id: string) => deleteDocument("chatMessages", id),
};

