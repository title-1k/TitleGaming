import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  COVER_THEMES,
  CoverTheme,
  GAME_GENRES,
  GAME_STATUSES,
  GameDraftInput,
  GameEntry,
  GameGenre,
  GameRevision,
  GameStatus,
} from '../types/game';

const GAMES_COLLECTION = 'games';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

function sanitizeTags(tags: string[]): string[] {
  return tags
    .map((t) => t.trim().slice(0, 32))
    .filter((t) => t.length > 0)
    .slice(0, 8);
}

function sanitizeDraft(input: GameDraftInput, ownerId: string) {
  const genre: GameGenre = GAME_GENRES.includes(input.genre) ? input.genre : 'Arcade';
  const status: GameStatus = GAME_STATUSES.includes(input.status) ? input.status : 'Playable';
  const coverTheme: CoverTheme = COVER_THEMES.includes(input.coverTheme) ? input.coverTheme : 'indigo';
  const title = input.title.trim().slice(0, 100) || 'Untitled Game';

  return {
    ownerId: ownerId.slice(0, 128),
    title,
    summary: input.summary.trim().slice(0, 500),
    genre,
    aiTool: input.aiTool.trim().slice(0, 60) || 'Gemini 4 Hydrogen',
    status,
    prompt: input.prompt.slice(0, 8000),
    notes: input.notes.slice(0, 4000),
    controls: input.controls.trim().slice(0, 500),
    sourceType: input.sourceType === 'url' ? ('url' as const) : ('html' as const),
    htmlCode: input.sourceType === 'html' ? input.htmlCode.slice(0, 250000) : '',
    externalUrl: input.sourceType === 'url' ? input.externalUrl.trim().slice(0, 500) : '',
    coverImage: input.coverImage.trim().slice(0, 500),
    coverTheme,
    favorite: Boolean(input.favorite),
    version: input.version.trim().slice(0, 24) || '1.0',
    tags: sanitizeTags(input.tags),
  };
}

function mapGameDoc(id: string, data: Record<string, unknown>): GameEntry {
  return {
    id,
    ownerId: String(data.ownerId ?? ''),
    title: String(data.title ?? 'Untitled Game'),
    summary: String(data.summary ?? ''),
    genre: (GAME_GENRES.includes(data.genre as GameGenre) ? data.genre : 'Arcade') as GameGenre,
    aiTool: String(data.aiTool ?? 'AI'),
    status: (GAME_STATUSES.includes(data.status as GameStatus) ? data.status : 'Playable') as GameStatus,
    prompt: String(data.prompt ?? ''),
    notes: String(data.notes ?? ''),
    controls: String(data.controls ?? ''),
    sourceType: data.sourceType === 'url' ? 'url' : 'html',
    htmlCode: String(data.htmlCode ?? ''),
    externalUrl: String(data.externalUrl ?? ''),
    coverImage: String(data.coverImage ?? ''),
    coverTheme: (COVER_THEMES.includes(data.coverTheme as CoverTheme) ? data.coverTheme : 'indigo') as CoverTheme,
    favorite: Boolean(data.favorite),
    playCount: typeof data.playCount === 'number' ? data.playCount : 0,
    version: String(data.version ?? '1.0'),
    tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : [],
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function generateSafeId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${randomPart}`;
}

export function subscribeUserGames(
  uid: string,
  onData: (games: GameEntry[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!db) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, GAMES_COLLECTION),
    where('ownerId', '==', uid),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapGameDoc(d.id, d.data()))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, GAMES_COLLECTION);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createGameEntry(uid: string, input: GameDraftInput): Promise<string> {
  if (!db) throw new Error('Firebase is not configured.');
  const gameId = generateSafeId('game');
  const docRef = doc(db, GAMES_COLLECTION, gameId);
  const sanitized = sanitizeDraft(input, uid);

  try {
    await setDoc(docRef, {
      ...sanitized,
      playCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (sanitized.htmlCode || sanitized.prompt) {
      const revId = generateSafeId('rev');
      const revRef = doc(db, GAMES_COLLECTION, gameId, 'revisions', revId);
      await setDoc(revRef, {
        ownerId: uid,
        version: sanitized.version,
        prompt: sanitized.prompt,
        htmlCode: sanitized.htmlCode,
        aiTool: sanitized.aiTool,
        notes: sanitized.notes || 'Initial build saved',
        createdAt: serverTimestamp(),
      });
    }

    return gameId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${GAMES_COLLECTION}/${gameId}`);
  }
}

export async function importMultipleGames(uid: string, inputs: GameDraftInput[]): Promise<number> {
  if (!db) throw new Error('Firebase is not configured.');
  const subset = inputs.slice(0, 10);
  if (subset.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const input of subset) {
      const gameId = generateSafeId('game');
      const docRef = doc(db, GAMES_COLLECTION, gameId);
      const sanitized = sanitizeDraft(input, uid);
      batch.set(docRef, {
        ...sanitized,
        playCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return subset.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, GAMES_COLLECTION);
  }
}

export async function updateGameEntry(
  uid: string,
  gameId: string,
  input: GameDraftInput,
  saveRevisionSnapshot = false,
  revisionNote = ''
): Promise<void> {
  if (!db) throw new Error('Firebase is not configured.');
  const docRef = doc(db, GAMES_COLLECTION, gameId);
  const sanitized = sanitizeDraft(input, uid);

  try {
    await updateDoc(docRef, {
      title: sanitized.title,
      summary: sanitized.summary,
      genre: sanitized.genre,
      aiTool: sanitized.aiTool,
      status: sanitized.status,
      prompt: sanitized.prompt,
      notes: sanitized.notes,
      controls: sanitized.controls,
      sourceType: sanitized.sourceType,
      htmlCode: sanitized.htmlCode,
      externalUrl: sanitized.externalUrl,
      coverImage: sanitized.coverImage,
      coverTheme: sanitized.coverTheme,
      version: sanitized.version,
      tags: sanitized.tags,
      updatedAt: serverTimestamp(),
    });

    if (saveRevisionSnapshot) {
      const revId = generateSafeId('rev');
      const revRef = doc(db, GAMES_COLLECTION, gameId, 'revisions', revId);
      await setDoc(revRef, {
        ownerId: uid,
        version: sanitized.version,
        prompt: sanitized.prompt,
        htmlCode: sanitized.htmlCode,
        aiTool: sanitized.aiTool,
        notes: revisionNote.slice(0, 4000) || `Saved v${sanitized.version}`,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${GAMES_COLLECTION}/${gameId}`);
  }
}

export async function toggleFavoriteGame(gameId: string, favorite: boolean): Promise<void> {
  if (!db) throw new Error('Firebase is not configured.');
  const docRef = doc(db, GAMES_COLLECTION, gameId);
  try {
    await updateDoc(docRef, {
      favorite,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${GAMES_COLLECTION}/${gameId}`);
  }
}

export async function incrementGamePlayCount(gameId: string): Promise<void> {
  if (!db) return;
  const docRef = doc(db, GAMES_COLLECTION, gameId);
  try {
    await updateDoc(docRef, {
      playCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${GAMES_COLLECTION}/${gameId}`);
  }
}

export async function deleteGameEntry(gameId: string): Promise<void> {
  if (!db) throw new Error('Firebase is not configured.');
  const docRef = doc(db, GAMES_COLLECTION, gameId);
  try {
    const revSnap = await getDocs(query(collection(db, GAMES_COLLECTION, gameId, 'revisions'), limit(50)));
    if (!revSnap.empty) {
      const batch = writeBatch(db);
      revSnap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(docRef);
      await batch.commit();
    } else {
      await deleteDoc(docRef);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${GAMES_COLLECTION}/${gameId}`);
  }
}

export async function loadGameRevisions(gameId: string): Promise<GameRevision[]> {
  if (!db) return [];
  const path = `${GAMES_COLLECTION}/${gameId}/revisions`;
  try {
    const q = query(collection(db, GAMES_COLLECTION, gameId, 'revisions'), orderBy('createdAt', 'desc'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? ''),
        version: String(data.version ?? '1.0'),
        prompt: String(data.prompt ?? ''),
        htmlCode: String(data.htmlCode ?? ''),
        aiTool: String(data.aiTool ?? ''),
        notes: String(data.notes ?? ''),
        createdAtMs: toMillis(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
