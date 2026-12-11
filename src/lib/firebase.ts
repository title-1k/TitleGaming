import { initializeApp } from 'firebase/app';
import {
  Auth,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { doc, Firestore, getDocFromServer, getFirestore } from 'firebase/firestore';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const localConfigs = import.meta.glob('../../firebase-applet-config.json', {
  eager: true,
}) as Record<string, { default?: FirebaseAppletConfig } & Partial<FirebaseAppletConfig>>;
const firstLocalModule = Object.values(localConfigs)[0];
const localConfig = (firstLocalModule?.default ?? firstLocalModule) as
  | Partial<FirebaseAppletConfig>
  | undefined;

const cleanEnv = (val: unknown): string | undefined => {
  if (typeof val !== 'string') return undefined;
  const cleaned = val
    .trim()
    .replace(/,+$/, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
};

const envConfig: Partial<FirebaseAppletConfig> = {
  apiKey: cleanEnv(import.meta.env.VITE_FIREBASE_API_KEY),
  authDomain: cleanEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
  projectId: cleanEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID),
  storageBucket: cleanEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET),
  messagingSenderId: cleanEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID),
  appId: cleanEnv(import.meta.env.VITE_FIREBASE_APP_ID),
  firestoreDatabaseId: cleanEnv(import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID),
};

const firebaseConfig: FirebaseAppletConfig | null =
  envConfig.apiKey && envConfig.projectId
    ? (envConfig as FirebaseAppletConfig)
    : localConfig?.apiKey && localConfig?.projectId
      ? (localConfig as FirebaseAppletConfig)
      : null;

export const isFirebaseConfigured = Boolean(firebaseConfig);

export const missingFirebaseConfigHint = !firebaseConfig
  ? 'Missing GitHub Actions secrets: VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID, VITE_FIREBASE_FIRESTORE_DATABASE_ID.'
  : '';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

const DEFAULT_FIRESTORE_DATABASE_ID = 'ai-studio-dfcc122d-5530-42ee-aaf2-69df283b5f83';

const app = firebaseConfig ? initializeApp(firebaseConfig) : null;
export const db: Firestore | null = app
  ? getFirestore(
      app,
      firebaseConfig?.firestoreDatabaseId || DEFAULT_FIRESTORE_DATABASE_ID
    )
  : null;
export const auth: Auth | null = app ? getAuth(app) : null;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const driveGoogleProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  driveGoogleProvider.addScope(scope);
}
driveGoogleProvider.setCustomParameters({ prompt: 'select_account' });

// In-memory OAuth access token cache (never persisted to localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
const tokenListeners = new Set<(hasToken: boolean) => void>();

function notifyTokenListeners(): void {
  const hasToken = Boolean(cachedDriveAccessToken);
  tokenListeners.forEach((listener) => listener(hasToken));
}

export function subscribeDriveTokenStatus(listener: (hasToken: boolean) => void): () => void {
  tokenListeners.add(listener);
  listener(Boolean(cachedDriveAccessToken));
  return () => {
    tokenListeners.delete(listener);
  };
}

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearDriveAccessToken(): void {
  cachedDriveAccessToken = null;
  notifyTokenListeners();
}

export async function signInWithGoogle(requestDriveAccess = false): Promise<{
  user: User;
  accessToken: string | null;
}> {
  if (!auth) {
    throw new Error('Firebase config is missing. Add VITE_FIREBASE_* environment variables to enable Google Sign-In.');
  }
  let provider = googleProvider;
  if (requestDriveAccess) {
    const currentEmail = auth.currentUser?.email;
    if (currentEmail) {
      const hintProvider = new GoogleAuthProvider();
      for (const scope of SCOPES) {
        hintProvider.addScope(scope);
      }
      hintProvider.setCustomParameters({ login_hint: currentEmail });
      provider = hintProvider;
    } else {
      provider = driveGoogleProvider;
    }
  }
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (requestDriveAccess && credential?.accessToken) {
    cachedDriveAccessToken = credential.accessToken;
    notifyTokenListeners();
  } else if (!requestDriveAccess && credential?.accessToken && cachedDriveAccessToken) {
    // Keep existing Drive token if same user signed in without Drive scopes
    notifyTokenListeners();
  }
  return {
    user: result.user,
    accessToken: cachedDriveAccessToken,
  };
}

export async function signOutGoogle(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
  clearDriveAccessToken();
}

if (auth) {
  onAuthStateChanged(auth, (user) => {
    if (!user) {
      clearDriveAccessToken();
    }
  });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testConnection(): Promise<void> {
  if (connectionTested || !db) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();
