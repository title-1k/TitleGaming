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
import { JigsawLevel, JigsawLevelDraft } from '../types/level';

const LEVELS_COLLECTION = 'jigsawLevels';

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
    throw new Error('Level picture must be saved to Google Drive first.');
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
    secretAnswer: draft.secretAnswer.trim().slice(0, 120),
    published,
    allowedEmail,
    playerAccessKey,
  };
}

function mapDocToLevel(id: string, data: Record<string, unknown>): JigsawLevel {
  const createdTs = data.createdAt as Timestamp | undefined;
  const updatedTs = data.updatedAt as Timestamp | undefined;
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
    secretAnswer: String(data.secretAnswer || ''),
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
