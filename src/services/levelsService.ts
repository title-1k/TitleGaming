import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { JigsawLevel, JigsawLevelDraft, JigsawLevelProgress } from '../types/level';

const LEVELS_COLLECTION = 'jigsawLevels';

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeAnswers(answers: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of answers) {
    const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
    if (cleaned.length >= 20) break;
  }
  return cleaned;
}

function sanitizeLevelPayload(ownerId: string, draft: JigsawLevelDraft) {
  const allowedEmail = draft.allowedEmail.trim().toLowerCase().slice(0, 120);
  const published = Boolean(draft.published);
  const playerAccessKey = !published
    ? 'draft'
    : allowedEmail
      ? `email:${allowedEmail}`
      : 'all';

  const imageUrl = draft.imageUrl.trim().slice(0, 1000);
  if (!imageUrl.startsWith('https://')) {
    throw new Error('Select a picture from Google Drive first.');
  }

  const acceptedAnswers = normalizeAnswers(draft.acceptedAnswers);
  if (acceptedAnswers.length === 0) {
    throw new Error('Add at least one correct place answer for this level.');
  }

  return {
    ownerId,
    levelNumber: Math.round(clampNum(draft.levelNumber, 1, 999)),
    title: (draft.title.trim() || `Level ${draft.levelNumber}`).slice(0, 100),
    driveFileId: draft.driveFileId.trim().slice(0, 200),
    imageUrl,
    aspect: draft.aspect,
    cols: Math.round(clampNum(draft.cols, 2, 10)),
    rows: Math.round(clampNum(draft.rows, 2, 10)),
    scale: Number(clampNum(draft.scale, 0.3, 5).toFixed(3)),
    offsetX: Number(clampNum(draft.offsetX, -120, 120).toFixed(2)),
    offsetY: Number(clampNum(draft.offsetY, -120, 120).toFixed(2)),
    secretAnswer: acceptedAnswers[0] || '',
    acceptedAnswers,
    published,
    allowedEmail,
    playerAccessKey,
  };
}

function mapDocToLevel(id: string, data: Record<string, unknown>): JigsawLevel {
  const createdTs = data.createdAt as Timestamp | undefined;
  const updatedTs = data.updatedAt as Timestamp | undefined;
  const primary = String(data.secretAnswer || '').trim();
  const rawList = Array.isArray(data.acceptedAnswers)
    ? data.acceptedAnswers.filter((v): v is string => typeof v === 'string')
    : [];
  const acceptedAnswers = normalizeAnswers(
    rawList.length > 0 ? rawList : primary ? [primary] : []
  );

  return {
    id,
    ownerId: String(data.ownerId || ''),
    levelNumber: Number(data.levelNumber || 1),
    title: String(data.title || 'Level 1'),
    driveFileId: String(data.driveFileId || ''),
    imageUrl: String(data.imageUrl || ''),
    aspect: (data.aspect as JigsawLevel['aspect']) || '4:3',
    cols: Number(data.cols || 4),
    rows: Number(data.rows || 3),
    scale: Number(data.scale || 1),
    offsetX: Number(data.offsetX || 0),
    offsetY: Number(data.offsetY || 0),
    secretAnswer: acceptedAnswers[0] || primary,
    acceptedAnswers,
    published: Boolean(data.published),
    allowedEmail: String(data.allowedEmail || ''),
    playerAccessKey: String(data.playerAccessKey || 'draft'),
    createdAt: createdTs?.toMillis?.() ?? Date.now(),
    updatedAt: updatedTs?.toMillis?.() ?? Date.now(),
  };
}

function sortLevels(levels: JigsawLevel[]): JigsawLevel[] {
  return [...levels].sort((a, b) => {
    if (a.levelNumber !== b.levelNumber) {
      return a.levelNumber - b.levelNumber;
    }
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

export function subscribeOwnerLevels(
  ownerId: string,
  onData: (levels: JigsawLevel[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!db) {
    onData([]);
    return () => {};
  }

  const q = query(
    collection(db, LEVELS_COLLECTION),
    where('ownerId', '==', ownerId),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => mapDocToLevel(d.id, d.data()));
      onData(sortLevels(items));
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, LEVELS_COLLECTION);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export function subscribePlayableLevels(
  userEmail: string | null | undefined,
  onData: (levels: JigsawLevel[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!db) {
    onData([]);
    return () => {};
  }

  const publicMap = new Map<string, JigsawLevel>();
  const targetedMap = new Map<string, JigsawLevel>();

  const emitMerged = () => {
    const merged = new Map<string, JigsawLevel>([...publicMap, ...targetedMap]);
    onData(sortLevels(Array.from(merged.values())));
  };

  const publicQuery = query(
    collection(db, LEVELS_COLLECTION),
    where('playerAccessKey', '==', 'all'),
    limit(100)
  );

  const unsubPublic = onSnapshot(
    publicQuery,
    (snapshot) => {
      publicMap.clear();
      snapshot.docs.forEach((d) => {
        publicMap.set(d.id, mapDocToLevel(d.id, d.data()));
      });
      emitMerged();
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, LEVELS_COLLECTION);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );

  let unsubTargeted: (() => void) | null = null;
  const normalizedEmail = (userEmail || '').trim().toLowerCase();
  if (normalizedEmail) {
    const targetedQuery = query(
      collection(db, LEVELS_COLLECTION),
      where('playerAccessKey', '==', `email:${normalizedEmail}`),
      limit(100)
    );
    unsubTargeted = onSnapshot(
      targetedQuery,
      (snapshot) => {
        targetedMap.clear();
        snapshot.docs.forEach((d) => {
          targetedMap.set(d.id, mapDocToLevel(d.id, d.data()));
        });
        emitMerged();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, LEVELS_COLLECTION);
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      }
    );
  }

  return () => {
    unsubPublic();
    if (unsubTargeted) unsubTargeted();
  };
}

export async function createJigsawLevel(
  ownerId: string,
  draft: JigsawLevelDraft
): Promise<string> {
  if (!db) throw new Error('Firestore is not configured.');
  const ref = doc(collection(db, LEVELS_COLLECTION));
  const payload = sanitizeLevelPayload(ownerId, draft);
  try {
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${LEVELS_COLLECTION}/${ref.id}`);
  }
}

export async function updateJigsawLevel(
  ownerId: string,
  levelId: string,
  draft: JigsawLevelDraft
): Promise<void> {
  if (!db) throw new Error('Firestore is not configured.');
  const ref = doc(db, LEVELS_COLLECTION, levelId);
  const payload = sanitizeLevelPayload(ownerId, draft);
  try {
    await updateDoc(ref, {
      levelNumber: payload.levelNumber,
      title: payload.title,
      driveFileId: payload.driveFileId,
      imageUrl: payload.imageUrl,
      aspect: payload.aspect,
      cols: payload.cols,
      rows: payload.rows,
      scale: payload.scale,
      offsetX: payload.offsetX,
      offsetY: payload.offsetY,
      secretAnswer: payload.secretAnswer,
      acceptedAnswers: payload.acceptedAnswers,
      published: payload.published,
      allowedEmail: payload.allowedEmail,
      playerAccessKey: payload.playerAccessKey,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${LEVELS_COLLECTION}/${levelId}`);
  }
}

export async function deleteJigsawLevel(levelId: string): Promise<void> {
  if (!db) throw new Error('Firestore is not configured.');
  const ref = doc(db, LEVELS_COLLECTION, levelId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${LEVELS_COLLECTION}/${levelId}`);
  }
}

export function subscribeUserLevelProgress(
  userId: string,
  onData: (progressByLevelId: Record<string, JigsawLevelProgress>) => void,
  onError: (err: Error) => void
): () => void {
  if (!db) {
    onData({});
    return () => {};
  }

  const progressPath = `users/${userId}/jigsawProgress`;
  const q = query(collection(db, 'users', userId, 'jigsawProgress'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const next: Record<string, JigsawLevelProgress> = {};
      snapshot.docs.forEach((d) => {
        const data = d.data();
        const updatedTs = data.updatedAt as Timestamp | undefined;
        next[d.id] = {
          userId: String(data.userId || userId),
          levelId: String(data.levelId || d.id),
          passed: Boolean(data.passed),
          piecesOpenedToSolve: Number(data.piecesOpenedToSolve || 0),
          lastPiecesOpened: Number(data.lastPiecesOpened || 0),
          totalPieces: Number(data.totalPieces || 49),
          updatedAt: updatedTs?.toMillis?.() ?? Date.now(),
        };
      });
      onData(next);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, progressPath);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export async function saveUserLevelProgress(
  userId: string,
  progress: Omit<JigsawLevelProgress, 'userId' | 'updatedAt'>
): Promise<void> {
  if (!db) return;
  const ref = doc(db, 'users', userId, 'jigsawProgress', progress.levelId);
  const path = `users/${userId}/jigsawProgress/${progress.levelId}`;
  try {
    await setDoc(ref, {
      userId,
      levelId: progress.levelId,
      passed: Boolean(progress.passed),
      piecesOpenedToSolve: Math.round(clampNum(progress.piecesOpenedToSolve, 0, 100)),
      lastPiecesOpened: Math.round(clampNum(progress.lastPiecesOpened, 0, 100)),
      totalPieces: Math.round(clampNum(progress.totalPieces, 4, 100)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
