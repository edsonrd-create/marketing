import { initializeApp, getApps, getApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import firebaseConfig from "../../firebase-applet-config.json" with { type: "json" };

let firebaseAdminApp: App | undefined;
let firestoreDb: Firestore | undefined;

export function initFirebaseAdmin(): { app: App; db: Firestore } {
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

  return { app: firebaseAdminApp, db: firestoreDb };
}

export function getFirestoreAdminDb(): Firestore {
  const { db } = initFirebaseAdmin();
  return db;
}
