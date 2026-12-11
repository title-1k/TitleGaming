import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Minus,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  Send,
  Shuffle,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  clearDriveAccessToken,
  getDriveAccessToken,
  subscribeDriveTokenStatus,
} from '../lib/firebase';
import {
  enableDrivePictureLinkViewing,
  getDriveFallbackImageUrl,
  pickPictureFromGoogleDrive,
  SelectedDrivePicture,
  uploadPictureToDrive,
} from '../services/driveService';
import {
  createJigsawLevel,
  deleteJigsawLevel,
  normalizeAnswers,
  saveUserLevelProgress,
  subscribeOwnerLevels,
  subscribePlayableLevels,
  subscribeUserLevelProgress,
  updateJigsawLevel,
} from '../services/levelsService';
import {
  BoardAspect,
  JigsawLevel,
  JigsawLevelDraft,
  JigsawLevelProgress,
} from '../types/level';
import { ConfirmModal } from './ConfirmModal';
import { GoogleSignInButton } from './GoogleSignInButton';

type AppMode = 'player' | 'editor';

interface JigsawPiece {
  index: number;
  row: number;
  col: number;
  path: string;
  centerX: number;
  centerY: number;
}

const LEGACY_SOLVED_STORAGE_KEY = 'cartridge_jigsaw_solved_v1';
const PROGRESS_STORAGE_PREFIX = 'cartridge_jigsaw_progress_v1_';

const ASPECT_DIMENSIONS: Record<BoardAspect, { w: number; h: number; cssClass: string }> = {
  '4:3': { w: 1200, h: 900, cssClass: 'aspect-[4/3]' },
  '1:1': { w: 1000, h: 1000, cssClass: 'aspect-square' },
  '3:4': { w: 900, h: 1200, cssClass: 'aspect-[3/4]' },
};

const ASPECT_CONTAINER_FIT: Record<BoardAspect, string> = {
  '1:1': 'w-[min(100cqw,100cqh)] h-[min(100cqw,100cqh)]',
  '4:3': 'w-[min(100cqw,calc(100cqh*4/3))] h-[min(100cqh,calc(100cqw*3/4))]',
  '3:4': 'w-[min(100cqw,calc(100cqh*3/4))] h-[min(100cqh,calc(100cqw*4/3))]',
};

const PIECE_PRESETS: { label: string; cols: number; rows: number }[] = [
  { label: '4', cols: 2, rows: 2 },
  { label: '9', cols: 3, rows: 3 },
  { label: '16', cols: 4, rows: 4 },
  { label: '25', cols: 5, rows: 5 },
  { label: '36', cols: 6, rows: 6 },
  { label: '49', cols: 7, rows: 7 },
  { label: '64', cols: 8, rows: 8 },
  { label: '100', cols: 10, rows: 10 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function generateJigsawPieces(
  width: number,
  height: number,
  cols: number,
  rows: number
): JigsawPiece[] {
  const cw = width / cols;
  const ch = height / rows;

  const pieces: JigsawPiece[] = [];
  let index = 1;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * cw;
      const y0 = r * ch;
      const x1 = x0 + cw;
      const y1 = y0 + ch;

      const d = `M ${x0.toFixed(2)} ${y0.toFixed(2)} L ${x1.toFixed(2)} ${y0.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x0.toFixed(2)} ${y1.toFixed(2)} Z`;

      pieces.push({
        index,
        row: r,
        col: c,
        path: d,
        centerX: x0 + cw / 2,
        centerY: y0 + ch / 2,
      });
      index += 1;
    }
  }

  return pieces;
}

function emptyDraft(nextLevelNumber = 1): JigsawLevelDraft {
  return {
    levelNumber: nextLevelNumber,
    title: `Level ${nextLevelNumber}`,
    driveFileId: '',
    imageUrl: '',
    aspect: '1:1',
    cols: 7,
    rows: 7,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    acceptedAnswers: [],
    published: true,
    allowedEmail: '',
  };
}

function readLocalProgress(uid: string): Record<string, JigsawLevelProgress> {
  try {
    const raw = localStorage.getItem(`${PROGRESS_STORAGE_PREFIX}${uid}`);
    const parsed = raw ? (JSON.parse(raw) as Record<string, JigsawLevelProgress>) : {};
    const legacyRaw = localStorage.getItem(LEGACY_SOLVED_STORAGE_KEY);
    if (legacyRaw) {
      const legacyIds = JSON.parse(legacyRaw) as string[];
      for (const id of legacyIds) {
        if (!parsed[id]) {
          parsed[id] = {
            userId: uid,
            levelId: id,
            passed: true,
            piecesOpenedToSolve: 0,
            lastPiecesOpened: 0,
            totalPieces: 49,
          };
        }
      }
    }
    return parsed;
  } catch {
    return {};
  }
}

function writeLocalProgress(uid: string, map: Record<string, JigsawLevelProgress>): void {
  try {
    localStorage.setItem(`${PROGRESS_STORAGE_PREFIX}${uid}`, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

interface JigsawGuessGameProps {
  user: User | null;
  authReady: boolean;
  onRequireSignIn: (requestDrive?: boolean) => Promise<void>;
  onBack?: () => void;
}

export function JigsawGuessGame({
  user,
  authReady,
  onRequireSignIn,
  onBack,
}: JigsawGuessGameProps) {
  const [mode, setMode] = useState<AppMode>('player');
  const [muted, setMuted] = useState(false);

  // Player Mode state
  const [playableLevels, setPlayableLevels] = useState<JigsawLevel[]>([]);
  const [loadingPlayable, setLoadingPlayable] = useState(false);
  const [selectedPlayerLevelId, setSelectedPlayerLevelId] = useState<string | null>(null);
  const [revealedHistory, setRevealedHistory] = useState<number[]>([]);
  const [guessInput, setGuessInput] = useState('');
  const [guessFeedback, setGuessFeedback] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [wonCurrentRun, setWonCurrentRun] = useState(false);
  const [progressByLevelId, setProgressByLevelId] = useState<Record<string, JigsawLevelProgress>>(
    {}
  );
  const [playerImageFallback, setPlayerImageFallback] = useState(false);
  const [cardImageFallbacks, setCardImageFallbacks] = useState<Record<string, boolean>>({});

  // Editor Workspace state (passwordless)
  const [hasDriveToken, setHasDriveToken] = useState<boolean>(() => Boolean(getDriveAccessToken()));
  const [ownerLevels, setOwnerLevels] = useState<JigsawLevel[]>([]);
  const [editingLevelId, setEditingLevelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<JigsawLevelDraft>(() => emptyDraft(1));
  const [newAnswerInput, setNewAnswerInput] = useState('');
  const [editorImageFallback, setEditorImageFallback] = useState(false);
  const [pickingDrive, setPickingDrive] = useState(false);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [connectingDrive, setConnectingDrive] = useState(false);
  const [savingLevel, setSavingLevel] = useState(false);
  const [editorMessage, setEditorMessage] = useState<{ type: 'error' | 'ok'; text: string } | null>(
    null
  );
  const [copiedLink, setCopiedLink] = useState(false);

  // Confirmation modals (link sharing permission & level delete)
  const [pendingSharePic, setPendingSharePic] = useState<SelectedDrivePicture | null>(null);
  const [sharingBusy, setSharingBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const editorStageRef = useRef<HTMLDivElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const transformRef = useRef({
    scale: draft.scale,
    offsetX: draft.offsetX,
    offsetY: draft.offsetY,
  });
  transformRef.current = {
    scale: draft.scale,
    offsetX: draft.offsetX,
    offsetY: draft.offsetY,
  };

  useEffect(() => {
    return subscribeDriveTokenStatus(setHasDriveToken);
  }, []);

  useEffect(() => {
    if (!user) {
      setOwnerLevels([]);
      setPlayableLevels([]);
      setProgressByLevelId({});
      return;
    }

    setProgressByLevelId(readLocalProgress(user.uid));
    setLoadingPlayable(true);

    const unsubPlayable = subscribePlayableLevels(
      user.email,
      (levels) => {
        setPlayableLevels(levels);
        setLoadingPlayable(false);
      },
      () => {
        setLoadingPlayable(false);
      }
    );

    const unsubOwner = subscribeOwnerLevels(
      user.uid,
      (levels) => {
        setOwnerLevels(levels);
      },
      () => {}
    );

    const unsubProgress = subscribeUserLevelProgress(
      user.uid,
      (remoteMap) => {
        setProgressByLevelId((prev) => {
          const merged = { ...prev, ...remoteMap };
          writeLocalProgress(user.uid, merged);
          return merged;
        });
      },
      () => {}
    );

    return () => {
      unsubPlayable();
      unsubOwner();
      unsubProgress();
    };
  }, [user]);

  const playSound = useCallback(
    (freq: number, dur = 0.09) => {
      if (muted) return;
      try {
        if (!audioCtxRef.current) {
          const Ctx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          audioCtxRef.current = new Ctx();
        }
        const ctx = audioCtxRef.current;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + dur);
      } catch {
        // Ignore audio errors
      }
    },
    [muted]
  );

  // Attach iOS-safe non-passive touch, pinch, Safari gesture, mouse drag & wheel zoom handlers in Editor Mode
  useEffect(() => {
    const el = editorStageRef.current;
    if (mode !== 'editor' || !el || !draft.imageUrl) return;

    let panStart: { x: number; y: number; ox: number; oy: number } | null = null;
    let pinchStart: {
      dist: number;
      scale: number;
      midX: number;
      midY: number;
      ox: number;
      oy: number;
    } | null = null;
    let mouseDragging = false;

    const getTouchDist = (t0: Touch, t1: Touch) =>
      Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    const getTouchMid = (t0: Touch, t1: Touch) => ({
      x: (t0.clientX + t1.clientX) / 2,
      y: (t0.clientY + t1.clientY) / 2,
    });

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        pinchStart = null;
        panStart = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          ox: transformRef.current.offsetX,
          oy: transformRef.current.offsetY,
        };
      } else if (e.touches.length >= 2) {
        e.preventDefault();
        panStart = null;
        const mid = getTouchMid(e.touches[0], e.touches[1]);
        pinchStart = {
          dist: Math.max(10, getTouchDist(e.touches[0], e.touches[1])),
          scale: transformRef.current.scale,
          midX: mid.x,
          midY: mid.y,
          ox: transformRef.current.offsetX,
          oy: transformRef.current.offsetY,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      if (e.touches.length >= 2 && pinchStart) {
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const mid = getTouchMid(e.touches[0], e.touches[1]);
        const nextScale = clamp(pinchStart.scale * (dist / pinchStart.dist), 0.3, 5);
        const dxPct = ((mid.x - pinchStart.midX) / rect.width) * 100;
        const dyPct = ((mid.y - pinchStart.midY) / rect.height) * 100;
        setDraft((prev) => ({
          ...prev,
          scale: Number(nextScale.toFixed(3)),
          offsetX: clamp(pinchStart!.ox + dxPct, -120, 120),
          offsetY: clamp(pinchStart!.oy + dyPct, -120, 120),
        }));
      } else if (e.touches.length === 1 && panStart) {
        const dxPct = ((e.touches[0].clientX - panStart.x) / rect.width) * 100;
        const dyPct = ((e.touches[0].clientY - panStart.y) / rect.height) * 100;
        setDraft((prev) => ({
          ...prev,
          offsetX: clamp(panStart!.ox + dxPct, -120, 120),
          offsetY: clamp(panStart!.oy + dyPct, -120, 120),
        }));
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        pinchStart = null;
        panStart = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          ox: transformRef.current.offsetX,
          oy: transformRef.current.offsetY,
        };
      } else if (e.touches.length === 0) {
        pinchStart = null;
        panStart = null;
      }
    };

    const preventGesture = (e: Event) => {
      e.preventDefault();
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      mouseDragging = true;
      panStart = {
        x: e.clientX,
        y: e.clientY,
        ox: transformRef.current.offsetX,
        oy: transformRef.current.offsetY,
      };
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!mouseDragging || !panStart) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dxPct = ((e.clientX - panStart.x) / rect.width) * 100;
      const dyPct = ((e.clientY - panStart.y) / rect.height) * 100;
      setDraft((prev) => ({
        ...prev,
        offsetX: clamp(panStart!.ox + dxPct, -120, 120),
        offsetY: clamp(panStart!.oy + dyPct, -120, 120),
      }));
    };

    const onMouseUp = () => {
      mouseDragging = false;
      panStart = null;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = -e.deltaY * 0.0015;
      setDraft((prev) => ({
        ...prev,
        scale: Number(clamp(prev.scale + delta, 0.3, 5).toFixed(3)),
      }));
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', onTouchEnd, { passive: false });
    el.addEventListener('gesturestart', preventGesture, { passive: false });
    el.addEventListener('gesturechange', preventGesture, { passive: false });
    el.addEventListener('gestureend', preventGesture, { passive: false });
    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('gesturestart', preventGesture);
      el.removeEventListener('gesturechange', preventGesture);
      el.removeEventListener('gestureend', preventGesture);
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      el.removeEventListener('wheel', onWheel);
    };
  }, [mode, draft.imageUrl]);

  // Active Player Level & Jigsaw Pieces
  const selectedPlayerLevel = useMemo(
    () => playableLevels.find((l) => l.id === selectedPlayerLevelId) || null,
    [playableLevels, selectedPlayerLevelId]
  );

  const playerDims = ASPECT_DIMENSIONS[selectedPlayerLevel?.aspect || '1:1'];
  const playerTotalPieces = selectedPlayerLevel
    ? selectedPlayerLevel.cols * selectedPlayerLevel.rows
    : 0;

  const playerPieces = useMemo(() => {
    if (!selectedPlayerLevel) return [];
    return generateJigsawPieces(
      playerDims.w,
      playerDims.h,
      selectedPlayerLevel.cols,
      selectedPlayerLevel.rows
    );
  }, [playerDims.w, playerDims.h, selectedPlayerLevel]);

  const revealedSet = useMemo(() => new Set(revealedHistory), [revealedHistory]);

  // Editor Jigsaw Pieces
  const editorDims = ASPECT_DIMENSIONS[draft.aspect];
  const editorTotalPieces = draft.cols * draft.rows;
  const editorPieces = useMemo(
    () => generateJigsawPieces(editorDims.w, editorDims.h, draft.cols, draft.rows),
    [editorDims.w, editorDims.h, draft.cols, draft.rows]
  );

  const updateProgressRecord = useCallback(
    (level: JigsawLevel, nextRecord: JigsawLevelProgress) => {
      if (!user) return;
      setProgressByLevelId((prev) => {
        const nextMap = { ...prev, [level.id]: nextRecord };
        writeLocalProgress(user.uid, nextMap);
        return nextMap;
      });
      saveUserLevelProgress(user.uid, {
        levelId: level.id,
        passed: nextRecord.passed,
        piecesOpenedToSolve: nextRecord.piecesOpenedToSolve,
        lastPiecesOpened: nextRecord.lastPiecesOpened,
        totalPieces: nextRecord.totalPieces,
      }).catch(() => {});
    },
    [user]
  );

  const persistCurrentPlayBeforeLeaving = useCallback(() => {
    if (!user || !selectedPlayerLevel || wonCurrentRun) return;
    const opened = revealedHistory.length;
    if (opened <= 0) return;

    const existing = progressByLevelId[selectedPlayerLevel.id];
    const totalPieces = selectedPlayerLevel.cols * selectedPlayerLevel.rows;
    if (existing && existing.lastPiecesOpened === opened) return;

    updateProgressRecord(selectedPlayerLevel, {
      userId: user.uid,
      levelId: selectedPlayerLevel.id,
      passed: existing?.passed ?? false,
      piecesOpenedToSolve: existing?.piecesOpenedToSolve ?? 0,
      lastPiecesOpened: opened,
      totalPieces,
    });
  }, [user, selectedPlayerLevel, wonCurrentRun, revealedHistory.length, progressByLevelId, updateProgressRecord]);

  const selectPlayerLevel = (level: JigsawLevel) => {
    persistCurrentPlayBeforeLeaving();
    setSelectedPlayerLevelId(level.id);
    setRevealedHistory([]);
    setGuessInput('');
    setGuessFeedback('idle');
    setWonCurrentRun(false);
    setPlayerImageFallback(false);
    playSound(520, 0.1);
  };

  const handleReturnToLevels = () => {
    persistCurrentPlayBeforeLeaving();
    setSelectedPlayerLevelId(null);
  };

  const handleOpenPiece = (pieceIndex: number) => {
    if (revealedSet.has(pieceIndex)) return;
    setRevealedHistory((prev) => [...prev, pieceIndex]);
    playSound(440 + (pieceIndex % 8) * 35, 0.08);
  };

  const handleRevealRandom = () => {
    const remaining = playerPieces.filter((p) => !revealedSet.has(p.index));
    if (remaining.length === 0) return;
    const pick = remaining[Math.floor(Math.random() * remaining.length)];
    handleOpenPiece(pick.index);
  };

  const handleUndo = () => {
    setRevealedHistory((prev) => prev.slice(0, -1));
    playSound(310, 0.07);
  };

  const handleRevealAll = () => {
    setRevealedHistory(playerPieces.map((p) => p.index));
    playSound(660, 0.14);
  };

  const handleHideAll = () => {
    setRevealedHistory([]);
    setGuessFeedback('idle');
    setWonCurrentRun(false);
    playSound(360, 0.09);
  };

  const handleCheckGuess = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayerLevel || !guessInput.trim()) return;
    const normalizedGuess = guessInput.trim().replace(/\s+/g, ' ').toLowerCase();
    const validAnswers =
      selectedPlayerLevel.acceptedAnswers.length > 0
        ? selectedPlayerLevel.acceptedAnswers
        : selectedPlayerLevel.secretAnswer.trim()
          ? [selectedPlayerLevel.secretAnswer.trim()]
          : [];
    const matched = validAnswers.some(
      (ans) => ans.trim().replace(/\s+/g, ' ').toLowerCase() === normalizedGuess
    );
    if (matched) {
      const openedBeforeWin = revealedHistory.length;
      setGuessFeedback('correct');
      if (!wonCurrentRun && user) {
        setWonCurrentRun(true);
        const totalPieces = selectedPlayerLevel.cols * selectedPlayerLevel.rows;
        updateProgressRecord(selectedPlayerLevel, {
          userId: user.uid,
          levelId: selectedPlayerLevel.id,
          passed: true,
          piecesOpenedToSolve: openedBeforeWin,
          lastPiecesOpened: openedBeforeWin,
          totalPieces,
        });
      }
      setRevealedHistory(playerPieces.map((p) => p.index));
      playSound(740, 0.18);
    } else {
      setGuessFeedback('wrong');
      playSound(220, 0.12);
    }
  };

  // Editor level selection & Google Drive Picker
  const loadLevelIntoEditor = (level: JigsawLevel) => {
    setEditingLevelId(level.id);
    setDraft({
      levelNumber: level.levelNumber,
      title: level.title,
      driveFileId: level.driveFileId,
      imageUrl: level.imageUrl,
      aspect: level.aspect,
      cols: level.cols,
      rows: level.rows,
      scale: level.scale,
      offsetX: level.offsetX,
      offsetY: level.offsetY,
      acceptedAnswers: level.acceptedAnswers,
      published: level.published,
      allowedEmail: level.allowedEmail,
    });
    setNewAnswerInput('');
    setEditorImageFallback(false);
    setEditorMessage(null);
  };

  const startNewLevel = () => {
    const maxNum = ownerLevels.reduce((max, l) => Math.max(max, l.levelNumber), 0);
    setEditingLevelId(null);
    setDraft(emptyDraft(maxNum + 1));
    setNewAnswerInput('');
    setEditorImageFallback(false);
    setEditorMessage(null);
  };

  const handleAddAcceptedAnswer = () => {
    const trimmed = newAnswerInput.trim().replace(/\s+/g, ' ');
    if (!trimmed) return;
    setDraft((prev) => ({
      ...prev,
      acceptedAnswers: normalizeAnswers([...prev.acceptedAnswers, trimmed]),
    }));
    setNewAnswerInput('');
  };

  const handleRemoveAcceptedAnswer = (indexToRemove: number) => {
    setDraft((prev) => ({
      ...prev,
      acceptedAnswers: prev.acceptedAnswers.filter((_, idx) => idx !== indexToRemove),
    }));
  };

  const applyPickedPicture = (picked: SelectedDrivePicture) => {
    setDraft((prev) => ({
      ...prev,
      driveFileId: picked.driveFileId,
      imageUrl: picked.imageUrl,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    }));
    setEditorImageFallback(false);
    setEditorMessage({
      type: 'ok',
      text: `Selected "${picked.name}" from Google Drive.`,
    });
  };

  const handleSelectFromDrive = async () => {
    setEditorMessage(null);
    let token = getDriveAccessToken();
    if (!user || !token) {
      try {
        await onRequireSignIn(true);
      } catch {
        return;
      }
      token = getDriveAccessToken();
    }
    if (!token) {
      setEditorMessage({
        type: 'error',
        text: 'Connect Google Drive first to select a picture.',
      });
      return;
    }

    setPickingDrive(true);
    try {
      const picked = await pickPictureFromGoogleDrive(token);
      if (!picked) {
        return;
      }
      if (picked.isPublicReadable) {
        applyPickedPicture(picked);
      } else {
        setPendingSharePic(picked);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not open Google Drive Picker.';
      if (
        message.toLowerCase().includes('session expired') ||
        message.includes('401') ||
        message.includes('403') ||
        message.toLowerCase().includes('insufficient')
      ) {
        clearDriveAccessToken();
      }
      setEditorMessage({ type: 'error', text: message });
    } finally {
      setPickingDrive(false);
    }
  };

  const handleUploadAlbumFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const token = getDriveAccessToken();
    if (!user || !token) {
      setEditorMessage({
        type: 'error',
        text: 'Connect Google Drive first to upload pictures.',
      });
      return;
    }

    setUploadingDrive(true);
    setEditorMessage(null);
    try {
      const uploaded = await uploadPictureToDrive(
        token,
        file,
        draft.title || `Level ${draft.levelNumber}`
      );
      setDraft((prev) => ({
        ...prev,
        driveFileId: uploaded.driveFileId,
        imageUrl: uploaded.imageUrl,
        scale: 1,
        offsetX: 0,
        offsetY: 0,
      }));
      setEditorImageFallback(false);
      setEditorMessage({
        type: 'ok',
        text: 'Picture uploaded to Google Drive folder "TitleGames".',
      });
    } catch (err) {
      setEditorMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to upload picture to Google Drive.',
      });
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleOpenEditorMode = async () => {
    persistCurrentPlayBeforeLeaving();
    setMode('editor');
    if (!user || !getDriveAccessToken()) {
      setConnectingDrive(true);
      try {
        await onRequireSignIn(true);
      } finally {
        setConnectingDrive(false);
      }
    }
  };

  const handleConfirmShareDrivePicture = async () => {
    const picked = pendingSharePic;
    if (!picked) return;
    const token = getDriveAccessToken();
    if (!token) {
      setPendingSharePic(null);
      setEditorMessage({
        type: 'error',
        text: 'Google Drive session expired. Please reconnect Google Drive.',
      });
      return;
    }

    setSharingBusy(true);
    try {
      await enableDrivePictureLinkViewing(token, picked.driveFileId);
      setPendingSharePic(null);
      applyPickedPicture({ ...picked, isPublicReadable: true });
    } catch (err) {
      setPendingSharePic(null);
      setEditorMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not enable link viewing on this Google Drive file.',
      });
    } finally {
      setSharingBusy(false);
    }
  };

  const handleSaveLevel = async () => {
    if (!user) {
      await onRequireSignIn(true);
      return;
    }
    if (!draft.imageUrl || !draft.driveFileId) {
      setEditorMessage({ type: 'error', text: 'Select a picture from Google Drive first.' });
      return;
    }
    const mergedAnswers = normalizeAnswers([
      ...draft.acceptedAnswers,
      ...(newAnswerInput.trim() ? [newAnswerInput] : []),
    ]);
    if (mergedAnswers.length === 0) {
      setEditorMessage({ type: 'error', text: 'Add at least 1 correct place answer.' });
      return;
    }
    const nextDraft: JigsawLevelDraft = {
      ...draft,
      acceptedAnswers: mergedAnswers,
    };
    setDraft(nextDraft);
    setNewAnswerInput('');

    setSavingLevel(true);
    setEditorMessage(null);
    try {
      if (editingLevelId) {
        await updateJigsawLevel(user.uid, editingLevelId, nextDraft);
        setEditorMessage({ type: 'ok', text: `Level ${nextDraft.levelNumber} updated.` });
      } else {
        const newId = await createJigsawLevel(user.uid, nextDraft);
        setEditingLevelId(newId);
        setEditorMessage({ type: 'ok', text: `Level ${nextDraft.levelNumber} created.` });
      }
    } catch (err) {
      setEditorMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save level.',
      });
    } finally {
      setSavingLevel(false);
    }
  };

  const handleConfirmDeleteLevel = async () => {
    if (!editingLevelId) return;
    setDeletingBusy(true);
    setEditorMessage(null);
    try {
      await deleteJigsawLevel(editingLevelId);
      setConfirmDeleteOpen(false);
      startNewLevel();
      setEditorMessage({ type: 'ok', text: 'Level deleted.' });
    } catch (err) {
      setEditorMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not delete level.',
      });
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleCopyPlayerLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}?game=jigsaw`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const playerPieceFontSize = Math.max(
    18,
    Math.min(
      54,
      Math.round(
        Math.min(
          playerDims.w / (selectedPlayerLevel?.cols || 7),
          playerDims.h / (selectedPlayerLevel?.rows || 7)
        ) * 0.28
      )
    )
  );

  const nextPlayerLevel = useMemo(() => {
    if (!selectedPlayerLevel) return null;
    const idx = playableLevels.findIndex((l) => l.id === selectedPlayerLevel.id);
    if (idx === -1 || idx + 1 >= playableLevels.length) return null;
    return playableLevels[idx + 1];
  }, [playableLevels, selectedPlayerLevel]);

  const activePlayerProgress = selectedPlayerLevel
    ? progressByLevelId[selectedPlayerLevel.id]
    : undefined;

  const isMobilePlayingLevel = mode === 'player' && Boolean(selectedPlayerLevel);

  return (
    <section className="flex-1 min-h-0 flex flex-col gap-2 sm:gap-3">
      {/* Compact Header with Mode Toggle (hidden on mobile during active puzzle to maximize picture size) */}
      <div
        className={`${
          isMobilePlayingLevel ? 'hidden lg:flex' : 'flex'
        } flex-wrap items-center justify-between gap-2.5 shrink-0`}
      >
        <div className="flex items-center gap-2.5">
          {onBack && (
            <button
              type="button"
              onClick={() => {
                persistCurrentPlayBeforeLeaving();
                onBack();
              }}
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              aria-label="Back to My Games"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Jigsaw Picture Guess
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <div className="inline-flex p-0.5 bg-slate-200/80 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setMode('player')}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'player'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Play className="h-3.5 w-3.5" />
              <span>Player Mode</span>
            </button>
            <button
              type="button"
              onClick={handleOpenEditorMode}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'editor'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Editor Mode</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="min-h-[38px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span>{muted ? 'Off' : 'On'}</span>
          </button>
        </div>
      </div>

      {/* ================= PLAYER MODE ================= */}
      {mode === 'player' && (
        <div className="flex-1 min-h-0 flex flex-col">
          {!authReady ? (
            <div className="flex-1 bg-white border border-slate-200 rounded-2xl flex items-center justify-center p-8">
              <div className="h-8 w-40 bg-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : !user ? (
            <div className="flex-1 bg-white border border-slate-200 rounded-2xl flex flex-col items-center justify-center p-6 text-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Layers className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-xl font-bold text-slate-900">
                  Sign in with Google to Play
                </h2>
                <p className="text-xs text-slate-500">
                  Use your Gmail account to view and play jigsaw levels.
                </p>
              </div>
              <GoogleSignInButton onClick={() => onRequireSignIn(false)} />
            </div>
          ) : !selectedPlayerLevel ? (
            /* Player Level Selection Main Page */
            <div className="flex-1 min-h-0 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col gap-4 overflow-hidden">
              <div className="flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-indigo-600" />
                  <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
                    Select a Level
                  </h2>
                </div>
                <span className="text-xs font-mono font-medium text-slate-500 tabular-nums">
                  {playableLevels.length} {playableLevels.length === 1 ? 'level' : 'levels'}
                </span>
              </div>

              {loadingPlayable ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-44 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : playableLevels.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-6">
                  <p className="text-sm font-medium text-slate-700">No levels published yet.</p>
                  <button
                    type="button"
                    onClick={handleOpenEditorMode}
                    className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                  >
                    Open Editor Mode
                  </button>
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 pb-2">
                    {playableLevels.map((level) => {
                      const progress = progressByLevelId[level.id];
                      const passed = Boolean(progress?.passed);
                      const count = level.cols * level.rows;
                      const openedCount = passed
                        ? progress?.piecesOpenedToSolve ?? 0
                        : progress?.lastPiecesOpened ?? 0;
                      const hasPlayed = passed || openedCount > 0;
                      const useFallback = Boolean(cardImageFallbacks[level.id]);

                      return (
                        <button
                          key={level.id}
                          type="button"
                          onClick={() => selectPlayerLevel(level)}
                          className="group text-left bg-slate-50 hover:bg-white border border-slate-200 hover:border-indigo-400 rounded-xl overflow-hidden flex flex-col transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-indigo-600"
                        >
                          <div className="relative aspect-square w-full bg-slate-900 overflow-hidden flex flex-col items-center justify-center">
                            {passed ? (
                              <>
                                <div
                                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                                  style={{
                                    transform: `translate3d(${level.offsetX}%, ${level.offsetY}%, 0) scale(${level.scale})`,
                                    transformOrigin: 'center center',
                                  }}
                                >
                                  <img
                                    src={
                                      useFallback && level.driveFileId
                                        ? getDriveFallbackImageUrl(level.driveFileId)
                                        : level.imageUrl
                                    }
                                    alt={level.title}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setCardImageFallbacks((prev) => ({
                                        ...prev,
                                        [level.id]: true,
                                      }))
                                    }
                                    draggable={false}
                                    className="max-w-full max-h-full w-full h-full object-contain select-none"
                                  />
                                </div>
                                <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-slate-950/75 text-white tabular-nums">
                                  #{level.levelNumber}
                                </span>
                                <span className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500 text-white shadow-xs">
                                  <Check className="h-3 w-3" />
                                  Passed
                                </span>
                              </>
                            ) : (
                              <div className="flex flex-col items-center justify-center p-3 text-center">
                                <span className="font-mono text-2xl font-bold text-white tabular-nums">
                                  #{level.levelNumber}
                                </span>
                                <span className="mt-1 text-[11px] font-mono text-slate-300 tabular-nums">
                                  {count} pieces ({level.cols}×{level.rows})
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="p-3 flex items-center justify-between gap-2 w-full">
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-slate-900 truncate">
                                {level.title}
                              </div>
                              {hasPlayed ? (
                                <div className="text-[11px] font-mono font-medium text-indigo-600 tabular-nums mt-0.5">
                                  Opened {openedCount} / {count} pcs
                                </div>
                              ) : (
                                <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                                  {count} pcs ({level.aspect})
                                </div>
                              )}
                            </div>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 shrink-0">
                              <Play className="h-3.5 w-3.5" />
                              {passed ? 'Replay' : 'Play'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Active Player Level Stage */
            <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 gap-2 lg:gap-4 items-stretch">
              <div className="flex-1 min-h-0 lg:col-span-8 lg:bg-white lg:border lg:border-slate-200 lg:rounded-2xl lg:p-4 flex flex-col justify-between gap-1.5 sm:gap-3">
                {/* Compact Level Bar */}
                <div className="flex items-center justify-between gap-2 shrink-0 px-0.5 lg:px-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={handleReturnToLevels}
                      className="min-h-[34px] px-2.5 inline-flex items-center gap-1 text-xs font-medium text-slate-700 bg-white lg:bg-slate-100 border border-slate-200 lg:border-0 hover:bg-slate-100 lg:hover:bg-slate-200 rounded-lg cursor-pointer shrink-0"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Levels</span>
                    </button>
                    <span className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                      L{selectedPlayerLevel.levelNumber}: {selectedPlayerLevel.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={revealedHistory.length === 0}
                      className="lg:hidden min-h-[32px] min-w-[32px] inline-flex items-center justify-center text-slate-700 bg-white border border-slate-200 disabled:opacity-40 rounded-lg cursor-pointer"
                      aria-label="Undo last opened piece"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-xs font-mono font-semibold text-slate-700 bg-white lg:bg-transparent border border-slate-200 lg:border-0 px-2 py-1 lg:p-0 rounded-lg tabular-nums">
                      {revealedHistory.length}/{playerTotalPieces}
                    </span>
                  </div>
                </div>

                {/* Maximum-Size Jigsaw Canvas (container-sized to fill full page on iPhone) */}
                <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden [container-type:size]">
                  <div
                    style={{ touchAction: 'manipulation' }}
                    className={`relative ${ASPECT_CONTAINER_FIT[selectedPlayerLevel.aspect]} bg-slate-950 rounded-xl overflow-hidden border border-slate-800 select-none shadow-sm`}
                  >
                    <div
                      className="absolute inset-0 flex items-center justify-center pointer-events-none"
                      style={{
                        transform: `translate3d(${selectedPlayerLevel.offsetX}%, ${selectedPlayerLevel.offsetY}%, 0) scale(${selectedPlayerLevel.scale})`,
                        transformOrigin: 'center center',
                      }}
                    >
                      <img
                        src={
                          playerImageFallback && selectedPlayerLevel.driveFileId
                            ? getDriveFallbackImageUrl(selectedPlayerLevel.driveFileId)
                            : selectedPlayerLevel.imageUrl
                        }
                        alt={`Level ${selectedPlayerLevel.levelNumber}`}
                        referrerPolicy="no-referrer"
                        onError={() => setPlayerImageFallback(true)}
                        draggable={false}
                        className="max-w-full max-h-full w-full h-full object-contain pointer-events-none select-none"
                      />
                    </div>

                    <svg viewBox={`0 0 ${playerDims.w} ${playerDims.h}`} className="absolute inset-0 w-full h-full">
                      {playerPieces.map((piece) => {
                        const isOpen = revealedSet.has(piece.index);
                        return (
                          <g
                            key={piece.index}
                            onClick={() => handleOpenPiece(piece.index)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleOpenPiece(piece.index);
                              }
                            }}
                            role="button"
                            tabIndex={isOpen ? -1 : 0}
                            aria-label={isOpen ? `Piece ${piece.index} revealed` : `Reveal piece ${piece.index}`}
                            style={{
                              opacity: isOpen ? 0 : 1,
                              transform: isOpen ? 'scale(0.94)' : 'scale(1)',
                              transformOrigin: `${piece.centerX}px ${piece.centerY}px`,
                              transition: 'opacity 200ms ease, transform 200ms ease',
                              pointerEvents: isOpen ? 'none' : 'auto',
                              cursor: isOpen ? 'default' : 'pointer',
                            }}
                          >
                            <path
                              d={piece.path}
                              fill="#1e293b"
                              stroke="#94a3b8"
                              strokeWidth={3}
                              className="hover:fill-indigo-900 transition-colors"
                            />
                            <text
                              x={piece.centerX}
                              y={piece.centerY}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill="#f8fafc"
                              fontSize={playerPieceFontSize}
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                              style={{ pointerEvents: 'none' }}
                            >
                              {piece.index}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                </div>

                {/* Desktop Tile Controls */}
                <div className="hidden lg:flex pt-2 flex-wrap items-center justify-between gap-2 border-t border-slate-100 shrink-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleRevealRandom}
                      disabled={revealedHistory.length >= playerTotalPieces}
                      className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg transition-colors cursor-pointer"
                    >
                      <Shuffle className="h-4 w-4" />
                      <span>Reveal Random</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={revealedHistory.length === 0}
                      className="min-h-[42px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors cursor-pointer"
                    >
                      <Undo2 className="h-4 w-4" />
                      <span>Undo</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleHideAll}
                      disabled={revealedHistory.length === 0}
                      className="min-h-[42px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors cursor-pointer"
                    >
                      <EyeOff className="h-4 w-4" />
                      <span>Hide All</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRevealAll}
                      disabled={revealedHistory.length >= playerTotalPieces}
                      className="min-h-[42px] px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-900 bg-amber-400 hover:bg-amber-300 disabled:opacity-40 rounded-lg transition-colors cursor-pointer"
                    >
                      <Eye className="h-4 w-4" />
                      <span>Reveal Full</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Mobile Compact Answer Bar at Bottom Only */}
              <form
                onSubmit={handleCheckGuess}
                className="lg:hidden shrink-0 bg-white border border-slate-200 rounded-xl p-2 space-y-1.5"
              >
                {(guessFeedback === 'correct' || activePlayerProgress?.passed) && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-700">
                    <span>
                      Passed! ({activePlayerProgress?.piecesOpenedToSolve ?? revealedHistory.length}/{playerTotalPieces} pcs)
                    </span>
                    {nextPlayerLevel && (
                      <button
                        type="button"
                        onClick={() => selectPlayerLevel(nextPlayerLevel)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer shrink-0"
                      >
                        <span>Next</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                )}
                {guessFeedback === 'wrong' && (
                  <div className="px-2.5 py-1 bg-rose-50 border border-rose-200 rounded-lg text-xs font-medium text-rose-700">
                    Incorrect place — keep guessing!
                  </div>
                )}
                <div className="flex gap-1.5">
                  <input
                    id="player-guess-mobile"
                    type="text"
                    value={guessInput}
                    onChange={(e) => {
                      setGuessInput(e.target.value);
                      if (guessFeedback !== 'idle') setGuessFeedback('idle');
                    }}
                    placeholder="Type the place name..."
                    aria-label="Place answer"
                    className="flex-1 min-w-0 min-h-[42px] px-3 py-1.5 text-base bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <button
                    type="submit"
                    disabled={!guessInput.trim()}
                    className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg cursor-pointer shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Answer</span>
                  </button>
                </div>
              </form>

              {/* Desktop Right Panel */}
              <aside className="hidden lg:flex lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 flex-col justify-between gap-4 overflow-y-auto">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Guess What&apos;s Behind
                    </h2>
                    {activePlayerProgress?.passed && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Passed
                      </span>
                    )}
                  </div>

                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>Pieces Opened</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {revealedHistory.length} / {playerTotalPieces}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 transition-all duration-200"
                        style={{
                          width: `${playerTotalPieces ? (revealedHistory.length / playerTotalPieces) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>

                  <form onSubmit={handleCheckGuess} className="space-y-2.5">
                    <label htmlFor="player-guess" className="block text-xs font-medium text-slate-700">
                      Place Answer (required to pass)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="player-guess"
                        type="text"
                        value={guessInput}
                        onChange={(e) => {
                          setGuessInput(e.target.value);
                          if (guessFeedback !== 'idle') setGuessFeedback('idle');
                        }}
                        placeholder="Type the place name..."
                        className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="submit"
                        disabled={!guessInput.trim()}
                        className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg cursor-pointer shrink-0"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>Check</span>
                      </button>
                    </div>

                    {(guessFeedback === 'correct' || activePlayerProgress?.passed) && (
                      <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-700">
                        Level Passed! Answered with{' '}
                        {activePlayerProgress?.piecesOpenedToSolve ?? revealedHistory.length} /{' '}
                        {playerTotalPieces} pieces opened.
                      </div>
                    )}
                    {guessFeedback === 'wrong' && (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs font-medium text-rose-700">
                        Incorrect place — keep guessing!
                      </div>
                    )}
                  </form>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleReturnToLevels}
                    className="flex-1 min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                  >
                    <Layers className="h-4 w-4" />
                    <span>All Levels</span>
                  </button>
                  {nextPlayerLevel && (
                    <button
                      type="button"
                      onClick={() => selectPlayerLevel(nextPlayerLevel)}
                      className="flex-1 min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl cursor-pointer"
                    >
                      <span>Next Level</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </aside>
            </div>
          )}
        </div>
      )}

      {/* ================= EDITOR MODE (NO PASSWORD) ================= */}
      {mode === 'editor' && (
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {/* Google Drive & Share Status Bar */}
          <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              {connectingDrive ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600">
                  <span>Connecting Google Drive...</span>
                </span>
              ) : !user || !hasDriveToken ? (
                <GoogleSignInButton
                  compact
                  label={user ? 'Connect Google Drive' : 'Sign in & Connect Google Drive'}
                  onClick={() => onRequireSignIn(true)}
                />
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Google Drive Connected</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyPlayerLink}
                className="min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedLink ? 'Copied Link' : 'Copy Player Link'}</span>
              </button>
            </div>
          </div>

          {editorMessage && (
            <div
              className={`px-3.5 py-2 rounded-xl text-xs font-medium shrink-0 border ${
                editorMessage.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              }`}
            >
              {editorMessage.text}
            </div>
          )}

          {/* Split Editor Stage + Level Settings */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch overflow-y-auto lg:overflow-hidden">
            {/* Left Interactive Picture Stage */}
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 flex flex-col justify-between gap-3 min-h-0">
              <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="text-xs font-medium text-slate-600 tabular-nums flex items-center gap-2">
                  <Pencil className="h-3.5 w-3.5 text-indigo-600" />
                  <span>
                    {editingLevelId ? `Editing Level ${draft.levelNumber}` : `New Level ${draft.levelNumber}`} · {editorTotalPieces} pcs ({draft.cols}×{draft.rows}) · {Math.round(draft.scale * 100)}%
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {hasDriveToken && user && (
                    <label
                      className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer ${
                        uploadingDrive || pickingDrive ? 'opacity-50 pointer-events-none' : ''
                      }`}
                    >
                      <CloudUpload className="h-4 w-4" />
                      <span>{uploadingDrive ? 'Uploading...' : 'Upload Photo'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingDrive || pickingDrive}
                        onChange={handleUploadAlbumFile}
                        className="sr-only"
                      />
                    </label>
                  )}

                  <button
                    type="button"
                    onClick={handleSelectFromDrive}
                    disabled={pickingDrive || uploadingDrive}
                    className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    <FolderOpen className="h-4 w-4" />
                    <span>
                      {pickingDrive
                        ? 'Opening Drive...'
                        : 'Select from Drive'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-[220px] flex items-center justify-center overflow-hidden">
                <div
                  ref={editorStageRef}
                  style={{ touchAction: draft.imageUrl ? 'none' : 'manipulation' }}
                  className={`relative max-h-full ${
                    draft.aspect === '3:4' || draft.aspect === '1:1'
                      ? 'h-full max-h-[48dvh] lg:max-h-[54dvh] w-auto'
                      : 'w-full max-w-2xl max-h-[48dvh] lg:max-h-[54dvh]'
                  } ${editorDims.cssClass} bg-slate-950 rounded-xl overflow-hidden border border-slate-800 select-none`}
                >
                  {!draft.imageUrl ? (
                    hasDriveToken && user ? (
                      <div className="absolute inset-0 w-full h-full flex flex-col items-center justify-center p-6 text-center gap-3">
                        <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-700 flex items-center justify-center text-indigo-400">
                          <CloudUpload className="h-7 w-7" />
                        </div>
                        <p className="font-display text-base font-semibold text-white">
                          {uploadingDrive
                            ? 'Uploading to "TitleGames"...'
                            : 'Upload Photo or Pick from Drive'}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                          <label
                            className={`min-h-[38px] px-4 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer ${
                              uploadingDrive || pickingDrive ? 'opacity-50 pointer-events-none' : ''
                            }`}
                          >
                            <CloudUpload className="h-4 w-4" />
                            <span>{uploadingDrive ? 'Uploading...' : 'Upload from Album'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingDrive || pickingDrive}
                              onChange={handleUploadAlbumFile}
                              className="sr-only"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={handleSelectFromDrive}
                            disabled={pickingDrive || uploadingDrive}
                            className="min-h-[38px] px-4 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-600 disabled:opacity-50 rounded-lg cursor-pointer"
                          >
                            <FolderOpen className="h-4 w-4" />
                            <span>{pickingDrive ? 'Opening...' : 'Select from Drive'}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-3">
                        <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-700 flex items-center justify-center text-indigo-400">
                          <FolderOpen className="h-7 w-7" />
                        </div>
                        <p className="font-display text-base font-semibold text-white">
                          Connect Google Drive to Upload or Select
                        </p>
                        <GoogleSignInButton
                          compact
                          label="Connect Google Drive"
                          onClick={() => onRequireSignIn(true)}
                        />
                      </div>
                    )
                  ) : (
                    <>
                      <div
                        className="absolute inset-0 flex items-center justify-center pointer-events-none"
                        style={{
                          transform: `translate3d(${draft.offsetX}%, ${draft.offsetY}%, 0) scale(${draft.scale})`,
                          transformOrigin: 'center center',
                        }}
                      >
                        <img
                          src={
                            editorImageFallback && draft.driveFileId
                              ? getDriveFallbackImageUrl(draft.driveFileId)
                              : draft.imageUrl
                          }
                          alt="Level subject"
                          referrerPolicy="no-referrer"
                          onError={() => setEditorImageFallback(true)}
                          draggable={false}
                          className="max-w-full max-h-full w-full h-full object-contain pointer-events-none select-none"
                        />
                      </div>

                      <svg
                        viewBox={`0 0 ${editorDims.w} ${editorDims.h}`}
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      >
                        {editorPieces.map((piece) => (
                          <path
                            key={piece.index}
                            d={piece.path}
                            fill="rgba(15, 23, 42, 0.08)"
                            stroke="rgba(255, 255, 255, 0.72)"
                            strokeWidth={2.5}
                          />
                        ))}
                      </svg>
                    </>
                  )}
                </div>
              </div>

              {draft.imageUrl && (
                <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 shrink-0">
                  <span className="text-xs text-slate-500">Pinch to zoom · Drag to move</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          scale: Number(clamp(prev.scale - 0.15, 0.3, 5).toFixed(2)),
                        }))
                      }
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                      aria-label="Shrink picture"
                    >
                      <ZoomOut className="h-4 w-4" />
                    </button>
                    <input
                      type="range"
                      min={0.3}
                      max={4}
                      step={0.05}
                      value={draft.scale}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, scale: Number(e.target.value) }))
                      }
                      aria-label="Picture zoom"
                      className="w-24 sm:w-32 accent-indigo-600 cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          scale: Number(clamp(prev.scale + 0.15, 0.3, 5).toFixed(2)),
                        }))
                      }
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                      aria-label="Expand picture"
                    >
                      <ZoomIn className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, scale: 1, offsetX: 0, offsetY: 0 }))
                      }
                      className="min-h-[38px] px-2.5 inline-flex items-center gap-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right Level Builder Panel */}
            <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3 overflow-y-auto">
              <div className="space-y-3">
                {/* Level Switcher Strip */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Levels</span>
                    <button
                      type="button"
                      onClick={startNewLevel}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>New Level</span>
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ownerLevels.map((lvl) => {
                      const active = editingLevelId === lvl.id;
                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() => loadLevelIntoEditor(lvl)}
                          className={`min-h-[32px] px-2.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                            active
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              lvl.published ? 'bg-emerald-500' : 'bg-amber-400'
                            }`}
                          />
                          <span className="font-mono">L{lvl.levelNumber}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Level Number & Title */}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label htmlFor="lvl-num" className="block text-xs font-medium text-slate-700 mb-1">
                      Level #
                    </label>
                    <input
                      id="lvl-num"
                      type="number"
                      min={1}
                      max={999}
                      value={draft.levelNumber}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          levelNumber: clamp(Number(e.target.value) || 1, 1, 999),
                        }))
                      }
                      className="w-full min-h-[38px] px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                  <div className="col-span-2">
                    <label htmlFor="lvl-title" className="block text-xs font-medium text-slate-700 mb-1">
                      Title
                    </label>
                    <input
                      id="lvl-title"
                      type="text"
                      maxLength={100}
                      value={draft.title}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, title: e.target.value }))
                      }
                      className="w-full min-h-[38px] px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>

                {/* Frame Shape */}
                <div className="space-y-1">
                  <span className="block text-xs font-medium text-slate-700">Frame Shape</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(Object.keys(ASPECT_DIMENSIONS) as BoardAspect[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, aspect: key }))}
                        className={`min-h-[34px] text-xs font-medium rounded-lg border cursor-pointer ${
                          draft.aspect === key
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {key}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Jigsaw Pieces */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700">Jigsaw Pieces</span>
                    <span className="text-xs font-mono font-semibold text-indigo-600 tabular-nums">
                      {editorTotalPieces} pcs ({draft.cols}×{draft.rows})
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {PIECE_PRESETS.map((preset) => {
                      const active = draft.cols === preset.cols && draft.rows === preset.rows;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              cols: preset.cols,
                              rows: preset.rows,
                            }))
                          }
                          className={`min-h-[32px] text-xs font-medium rounded-lg border cursor-pointer tabular-nums ${
                            active
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                      <span className="text-xs text-slate-600">Cols</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, cols: clamp(prev.cols - 1, 2, 10) }))
                          }
                          className="h-7 w-7 inline-flex items-center justify-center bg-white border border-slate-300 rounded cursor-pointer"
                          aria-label="Decrease columns"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="font-mono text-xs font-semibold w-5 text-center tabular-nums">
                          {draft.cols}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, cols: clamp(prev.cols + 1, 2, 10) }))
                          }
                          className="h-7 w-7 inline-flex items-center justify-center bg-white border border-slate-300 rounded cursor-pointer"
                          aria-label="Increase columns"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                      <span className="text-xs text-slate-600">Rows</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, rows: clamp(prev.rows - 1, 2, 10) }))
                          }
                          className="h-7 w-7 inline-flex items-center justify-center bg-white border border-slate-300 rounded cursor-pointer"
                          aria-label="Decrease rows"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="font-mono text-xs font-semibold w-5 text-center tabular-nums">
                          {draft.rows}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, rows: clamp(prev.rows + 1, 2, 10) }))
                          }
                          className="h-7 w-7 inline-flex items-center justify-center bg-white border border-slate-300 rounded cursor-pointer"
                          aria-label="Increase rows"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Multiple Accepted Place Answers */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="lvl-answer-add" className="text-xs font-medium text-slate-700">
                      Correct Place Answers
                    </label>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {draft.acceptedAnswers.length}/20
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      id="lvl-answer-add"
                      type="text"
                      maxLength={120}
                      value={newAnswerInput}
                      onChange={(e) => setNewAnswerInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddAcceptedAnswer();
                        }
                      }}
                      placeholder="Add accepted place name..."
                      className="flex-1 min-w-0 min-h-[38px] px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                    <button
                      type="button"
                      onClick={handleAddAcceptedAnswer}
                      disabled={!newAnswerInput.trim() || draft.acceptedAnswers.length >= 20}
                      className="min-h-[38px] px-3 inline-flex items-center gap-1 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg cursor-pointer shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </div>

                  {draft.acceptedAnswers.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {draft.acceptedAnswers.map((ans, idx) => (
                        <span
                          key={`${ans}-${idx}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg max-w-full"
                        >
                          <span className="truncate">{ans}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveAcceptedAnswer(idx)}
                            className="text-indigo-500 hover:text-rose-600 cursor-pointer shrink-0"
                            aria-label={`Remove answer ${ans}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Optional Player Gmail */}
                <div>
                  <label htmlFor="lvl-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Player Gmail (Optional)
                  </label>
                  <input
                    id="lvl-email"
                    type="email"
                    maxLength={120}
                    value={draft.allowedEmail}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, allowedEmail: e.target.value }))
                    }
                    placeholder="Leave blank for any signed-in Gmail"
                    className="w-full min-h-[38px] px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                </div>

                {/* Published Toggle */}
                <label className="flex items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                  <span className="text-xs font-medium text-slate-700">Published in Player Mode</span>
                  <input
                    type="checkbox"
                    checked={draft.published}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, published: e.target.checked }))
                    }
                    className="h-4 w-4 accent-indigo-600 cursor-pointer"
                  />
                </label>
              </div>

              {/* Save & Delete Actions */}
              <div className="flex items-center gap-2 pt-2 border-t border-slate-100 shrink-0">
                {editingLevelId && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    disabled={savingLevel}
                    className="min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl cursor-pointer"
                    aria-label="Delete level"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSaveLevel}
                  disabled={savingLevel || pickingDrive || uploadingDrive || !draft.imageUrl}
                  className="flex-1 min-h-[42px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-xl cursor-pointer"
                >
                  <Save className="h-4 w-4" />
                  <span>{savingLevel ? 'Saving...' : editingLevelId ? 'Update Level' : 'Save Level'}</span>
                </button>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Enabling Link Viewing on Private Drive Picture */}
      <ConfirmModal
        isOpen={Boolean(pendingSharePic)}
        title="Allow Players to View Picture?"
        message={`"${pendingSharePic?.name || 'This picture'}" is currently private in your Google Drive. Turn on "Anyone with the link can view" so players can see it in Player Mode?`}
        confirmLabel="Allow Link Viewing"
        busy={sharingBusy}
        onCancel={() => setPendingSharePic(null)}
        onConfirm={handleConfirmShareDrivePicture}
      />

      {/* Confirmation Modal for Deleting Level (keeps Google Drive picture intact) */}
      <ConfirmModal
        isOpen={confirmDeleteOpen}
        title={`Delete Level ${draft.levelNumber}?`}
        message="This will permanently delete this level from the game. Your picture in Google Drive will not be deleted."
        confirmLabel="Delete Level"
        destructive
        busy={deletingBusy}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmDeleteLevel}
      />
    </section>
  );
}
