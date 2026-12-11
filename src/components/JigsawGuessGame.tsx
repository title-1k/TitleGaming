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
  ImagePlus,
  Layers,
  Lock,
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
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  getDriveAccessToken,
  subscribeDriveTokenStatus,
} from '../lib/firebase';
import {
  deleteDrivePicture,
  getDriveFallbackImageUrl,
  uploadPictureToDrive,
} from '../services/driveService';
import {
  EditorAuthStatus,
  fetchEditorStatus,
  setupEditorPassword,
  unlockEditorWithPassword,
  verifyEditorSession,
} from '../services/editorAuthService';
import {
  createJigsawLevel,
  deleteJigsawLevel,
  subscribeOwnerLevels,
  subscribePlayableLevels,
  updateJigsawLevel,
} from '../services/levelsService';
import { BoardAspect, JigsawLevel, JigsawLevelDraft } from '../types/level';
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

const SOLVED_STORAGE_KEY = 'cartridge_jigsaw_solved_v1';

const ASPECT_DIMENSIONS: Record<BoardAspect, { w: number; h: number; cssClass: string }> = {
  '4:3': { w: 1200, h: 900, cssClass: 'aspect-[4/3]' },
  '1:1': { w: 1000, h: 1000, cssClass: 'aspect-square' },
  '3:4': { w: 900, h: 1200, cssClass: 'aspect-[3/4]' },
};

const PIECE_PRESETS: { label: string; cols: number; rows: number }[] = [
  { label: '4', cols: 2, rows: 2 },
  { label: '6', cols: 3, rows: 2 },
  { label: '9', cols: 3, rows: 3 },
  { label: '12', cols: 4, rows: 3 },
  { label: '16', cols: 4, rows: 4 },
  { label: '20', cols: 5, rows: 4 },
  { label: '25', cols: 5, rows: 5 },
  { label: '36', cols: 6, rows: 6 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  sign: number,
  tabSize: number
): string {
  if (sign === 0) {
    return `L ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len === 0) return '';

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy * sign;
  const ny = ux * sign;

  const pt = (t: number, n: number) =>
    `${(x1 + dx * t + nx * n).toFixed(2)} ${(y1 + dy * t + ny * n).toFixed(2)}`;

  return [
    `L ${pt(0.35, 0)}`,
    `C ${pt(0.39, tabSize * 0.12)}, ${pt(0.28, tabSize * 0.85)}, ${pt(0.5, tabSize * 0.96)}`,
    `C ${pt(0.72, tabSize * 0.85)}, ${pt(0.61, tabSize * 0.12)}, ${pt(0.65, 0)}`,
    `L ${pt(1, 0)}`,
  ].join(' ');
}

function generateJigsawPieces(
  width: number,
  height: number,
  cols: number,
  rows: number
): JigsawPiece[] {
  const cw = width / cols;
  const ch = height / rows;
  const tab = Math.min(cw, ch) * 0.21;

  const hSign = (r: number, c: number) => ((r * 7 + c * 13) % 2 === 0 ? 1 : -1);
  const vSign = (r: number, c: number) => ((r * 11 + c * 5) % 2 === 0 ? 1 : -1);

  const pieces: JigsawPiece[] = [];
  let index = 1;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * cw;
      const y0 = r * ch;
      const x1 = x0 + cw;
      const y1 = y0 + ch;

      const topSign = r === 0 ? 0 : hSign(r, c);
      const rightSign = c === cols - 1 ? 0 : vSign(r, c + 1);
      const bottomSign = r === rows - 1 ? 0 : -hSign(r + 1, c);
      const leftSign = c === 0 ? 0 : -vSign(r, c);

      const d = [
        `M ${x0.toFixed(2)} ${y0.toFixed(2)}`,
        buildEdgePath(x0, y0, x1, y0, topSign, tab),
        buildEdgePath(x1, y0, x1, y1, rightSign, tab),
        buildEdgePath(x1, y1, x0, y1, bottomSign, tab),
        buildEdgePath(x0, y1, x0, y0, leftSign, tab),
        'Z',
      ].join(' ');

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
    aspect: '4:3',
    cols: 4,
    rows: 3,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    secretAnswer: '',
    published: true,
    allowedEmail: '',
  };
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
  const [showPlayerAnswer, setShowPlayerAnswer] = useState(false);
  const [solvedLevelIds, setSolvedLevelIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SOLVED_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [playerImageFallback, setPlayerImageFallback] = useState(false);

  // Editor Auth state (in-memory Bearer token only)
  const [editorToken, setEditorToken] = useState<string | null>(null);
  const [editorStatus, setEditorStatus] = useState<EditorAuthStatus | null>(null);
  const [loadingEditorStatus, setLoadingEditorStatus] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);

  // Editor Workspace state
  const [hasDriveToken, setHasDriveToken] = useState<boolean>(() => Boolean(getDriveAccessToken()));
  const [ownerLevels, setOwnerLevels] = useState<JigsawLevel[]>([]);
  const [editingLevelId, setEditingLevelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<JigsawLevelDraft>(() => emptyDraft(1));
  const [editorImageFallback, setEditorImageFallback] = useState(false);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [savingLevel, setSavingLevel] = useState(false);
  const [editorMessage, setEditorMessage] = useState<{ type: 'error' | 'ok'; text: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Confirmation modal state for Drive / Delete mutations
  const [pendingReplaceFile, setPendingReplaceFile] = useState<File | null>(null);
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
      return;
    }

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

    return () => {
      unsubPlayable();
      unsubOwner();
    };
  }, [user]);

  // Verify editor session if switching to editor mode
  useEffect(() => {
    if (mode !== 'editor') return;
    let cancelled = false;

    const loadStatus = async () => {
      setLoadingEditorStatus(true);
      if (editorToken) {
        const stillValid = await verifyEditorSession(editorToken);
        if (!cancelled && !stillValid) {
          setEditorToken(null);
        }
      }
      const status = await fetchEditorStatus();
      if (!cancelled) {
        setEditorStatus(status);
        setLoadingEditorStatus(false);
      }
    };

    loadStatus();
    return () => {
      cancelled = true;
    };
  }, [mode, editorToken]);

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
    if (mode !== 'editor' || !editorToken || !el || !draft.imageUrl) return;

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
  }, [mode, editorToken, draft.imageUrl]);

  // Active Player Level & Jigsaw Pieces
  const selectedPlayerLevel = useMemo(
    () => playableLevels.find((l) => l.id === selectedPlayerLevelId) || null,
    [playableLevels, selectedPlayerLevelId]
  );

  const playerDims = ASPECT_DIMENSIONS[selectedPlayerLevel?.aspect || '4:3'];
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

  const selectPlayerLevel = (level: JigsawLevel) => {
    setSelectedPlayerLevelId(level.id);
    setRevealedHistory([]);
    setGuessInput('');
    setGuessFeedback('idle');
    setShowPlayerAnswer(false);
    setPlayerImageFallback(false);
    playSound(520, 0.1);
  };

  const markLevelSolved = (levelId: string) => {
    setSolvedLevelIds((prev) => {
      if (prev.includes(levelId)) return prev;
      const next = [...prev, levelId];
      try {
        localStorage.setItem(SOLVED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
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
    setShowPlayerAnswer(false);
    setGuessFeedback('idle');
    playSound(360, 0.09);
  };

  const handleCheckGuess = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayerLevel || !guessInput.trim()) return;
    const normalizedGuess = guessInput.trim().toLowerCase();
    const normalizedAnswer = selectedPlayerLevel.secretAnswer.trim().toLowerCase();
    if (normalizedAnswer && normalizedGuess === normalizedAnswer) {
      setGuessFeedback('correct');
      setShowPlayerAnswer(true);
      setRevealedHistory(playerPieces.map((p) => p.index));
      markLevelSolved(selectedPlayerLevel.id);
      playSound(740, 0.18);
    } else {
      setGuessFeedback('wrong');
      playSound(220, 0.12);
    }
  };

  // Editor password handlers
  const handlePasswordSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    if (passwordInput.length < 4) {
      setPasswordError('Use at least 4 characters.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setPasswordError('Passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      const token = await setupEditorPassword(passwordInput);
      setEditorToken(token);
      setPasswordInput('');
      setConfirmPasswordInput('');
      setEditorStatus({ configured: true, source: 'claimed' });
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to set password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const handlePasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    if (!passwordInput) {
      setPasswordError('Enter your editor password.');
      return;
    }
    setPasswordBusy(true);
    try {
      const token = await unlockEditorWithPassword(passwordInput);
      setEditorToken(token);
      setPasswordInput('');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Incorrect password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  // Editor level selection & upload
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
      secretAnswer: level.secretAnswer,
      published: level.published,
      allowedEmail: level.allowedEmail,
    });
    setEditorImageFallback(false);
    setEditorMessage(null);
  };

  const startNewLevel = () => {
    const maxNum = ownerLevels.reduce((max, l) => Math.max(max, l.levelNumber), 0);
    setEditingLevelId(null);
    setDraft(emptyDraft(maxNum + 1));
    setEditorImageFallback(false);
    setEditorMessage(null);
  };

  const performDriveUpload = async (file: File, previousDriveFileId?: string) => {
    const token = getDriveAccessToken();
    if (!token) {
      setEditorMessage({ type: 'error', text: 'Connect Google Drive first to upload pictures.' });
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
      if (previousDriveFileId && previousDriveFileId !== uploaded.driveFileId) {
        await deleteDrivePicture(token, previousDriveFileId).catch(() => {});
      }
      setDraft((prev) => ({
        ...prev,
        driveFileId: uploaded.driveFileId,
        imageUrl: uploaded.imageUrl,
        scale: 1,
        offsetX: 0,
        offsetY: 0,
      }));
      setEditorImageFallback(false);
      setEditorMessage({ type: 'ok', text: 'Picture saved to Google Drive.' });
    } catch (err) {
      setEditorMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to upload picture to Google Drive.',
      });
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (draft.driveFileId) {
      setPendingReplaceFile(file);
      return;
    }

    await performDriveUpload(file);
  };

  const handleSaveLevel = async () => {
    if (!user) {
      await onRequireSignIn(true);
      return;
    }
    if (!draft.imageUrl || !draft.driveFileId) {
      setEditorMessage({ type: 'error', text: 'Upload a picture to Google Drive first.' });
      return;
    }
    setSavingLevel(true);
    setEditorMessage(null);
    try {
      if (editingLevelId) {
        await updateJigsawLevel(user.uid, editingLevelId, draft);
        setEditorMessage({ type: 'ok', text: `Level ${draft.levelNumber} updated.` });
      } else {
        const newId = await createJigsawLevel(user.uid, draft);
        setEditingLevelId(newId);
        setEditorMessage({ type: 'ok', text: `Level ${draft.levelNumber} created.` });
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
      const token = getDriveAccessToken();
      if (token && draft.driveFileId) {
        await deleteDrivePicture(token, draft.driveFileId).catch(() => {});
      }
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
    22,
    Math.min(54, Math.round(Math.min(playerDims.w / (selectedPlayerLevel?.cols || 4), playerDims.h / (selectedPlayerLevel?.rows || 3)) * 0.28))
  );

  const nextPlayerLevel = useMemo(() => {
    if (!selectedPlayerLevel) return null;
    const idx = playableLevels.findIndex((l) => l.id === selectedPlayerLevel.id);
    if (idx === -1 || idx + 1 >= playableLevels.length) return null;
    return playableLevels[idx + 1];
  }, [playableLevels, selectedPlayerLevel]);

  return (
    <section className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Compact Header with Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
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
              onClick={() => setMode('editor')}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'editor'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {editorToken ? <Unlock className="h-3.5 w-3.5 text-emerald-600" /> : <Lock className="h-3.5 w-3.5" />}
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
            /* Player Level Selection UI */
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
                    <div key={n} className="h-40 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : playableLevels.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-6">
                  <p className="text-sm font-medium text-slate-700">No levels published yet.</p>
                  <button
                    type="button"
                    onClick={() => setMode('editor')}
                    className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                  >
                    Open Editor Mode
                  </button>
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 pb-2">
                    {playableLevels.map((level) => {
                      const solved = solvedLevelIds.includes(level.id);
                      const count = level.cols * level.rows;
                      return (
                        <button
                          key={level.id}
                          type="button"
                          onClick={() => selectPlayerLevel(level)}
                          className="group text-left bg-slate-50 hover:bg-white border border-slate-200 hover:border-indigo-400 rounded-xl overflow-hidden flex flex-col transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-indigo-600"
                        >
                          <div className="relative aspect-[16/10] w-full bg-slate-900 flex flex-col items-center justify-center p-3">
                            <span className="font-mono text-2xl font-bold text-white tabular-nums">
                              #{level.levelNumber}
                            </span>
                            <span className="mt-1 text-[11px] font-mono text-slate-300 tabular-nums">
                              {count} pieces ({level.cols}×{level.rows})
                            </span>
                            {solved && (
                              <span className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500 text-white">
                                <Check className="h-3 w-3" />
                                Solved
                              </span>
                            )}
                          </div>
                          <div className="p-3 flex items-center justify-between gap-2 w-full">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {level.title}
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 shrink-0">
                              <Play className="h-3.5 w-3.5" />
                              Play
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
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 flex flex-col justify-between gap-3 min-h-0">
                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedPlayerLevelId(null)}
                      className="min-h-[34px] px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Levels</span>
                    </button>
                    <span className="font-display text-sm font-semibold text-slate-900">
                      Level {selectedPlayerLevel.levelNumber}: {selectedPlayerLevel.title}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-slate-600 tabular-nums">
                    Revealed {revealedHistory.length} / {playerTotalPieces}
                  </span>
                </div>

                <div className="flex-1 min-h-[240px] flex items-center justify-center overflow-hidden">
                  <div
                    style={{ touchAction: 'manipulation' }}
                    className={`relative max-h-full ${
                      selectedPlayerLevel.aspect === '3:4' || selectedPlayerLevel.aspect === '1:1'
                        ? 'h-full max-h-[52dvh] lg:max-h-[60dvh] w-auto'
                        : 'w-full max-w-2xl max-h-[52dvh] lg:max-h-[60dvh]'
                    } ${playerDims.cssClass} bg-slate-950 rounded-xl overflow-hidden border border-slate-800 select-none`}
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

                <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 shrink-0">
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

              {/* Player Right Panel */}
              <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-4 overflow-y-auto">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Guess What&apos;s Behind
                    </h2>
                    {solvedLevelIds.includes(selectedPlayerLevel.id) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Solved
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
                        style={{ width: `${playerTotalPieces ? (revealedHistory.length / playerTotalPieces) * 100 : 0}%` }}
                      />
                    </div>
                  </div>

                  {selectedPlayerLevel.secretAnswer.trim() && (
                    <form onSubmit={handleCheckGuess} className="space-y-2.5">
                      <label htmlFor="player-guess" className="block text-xs font-medium text-slate-700">
                        Your Guess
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
                          placeholder="Type your guess..."
                          className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                        />
                        <button
                          type="submit"
                          className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer shrink-0"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>Check</span>
                        </button>
                      </div>

                      {guessFeedback === 'correct' && (
                        <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-700">
                          Correct! Answer: {selectedPlayerLevel.secretAnswer}
                        </div>
                      )}
                      {guessFeedback === 'wrong' && (
                        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs font-medium text-rose-700">
                          Not quite — open another piece!
                        </div>
                      )}

                      {!showPlayerAnswer ? (
                        <button
                          type="button"
                          onClick={() => setShowPlayerAnswer(true)}
                          className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          Reveal Answer
                        </button>
                      ) : (
                        guessFeedback !== 'correct' && (
                          <div className="p-2.5 bg-slate-100 rounded-lg text-xs text-slate-800">
                            Answer: <span className="font-semibold">{selectedPlayerLevel.secretAnswer}</span>
                          </div>
                        )
                      )}
                    </form>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setSelectedPlayerLevelId(null)}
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

      {/* ================= EDITOR MODE ================= */}
      {mode === 'editor' && (
        <div className="flex-1 min-h-0 flex flex-col">
          {!editorToken ? (
            /* Password Gate */
            <div className="flex-1 bg-white border border-slate-200 rounded-2xl flex items-center justify-center p-6">
              {loadingEditorStatus ? (
                <div className="h-36 w-full max-w-sm bg-slate-100 rounded-xl animate-pulse" />
              ) : editorStatus?.source === 'unavailable' ? (
                <div className="max-w-sm text-center space-y-3">
                  <div className="w-11 h-11 mx-auto rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                    <Lock className="h-5 w-5" />
                  </div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Editor Server Unavailable
                  </h2>
                  <p className="text-xs text-slate-600">
                    Editor Mode password verification requires the Express backend server.
                  </p>
                </div>
              ) : editorStatus?.source === 'unconfigured' ? (
                <form onSubmit={handlePasswordSetup} className="w-full max-w-sm space-y-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                      <Lock className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        Set Editor Password
                      </h2>
                      <p className="text-xs text-slate-500">
                        Protect level creation before sharing.
                      </p>
                    </div>
                  </div>

                  {passwordError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                      {passwordError}
                    </div>
                  )}

                  <div className="space-y-3">
                    <div>
                      <label htmlFor="setup-pw" className="block text-xs font-medium text-slate-700 mb-1">
                        New Password
                      </label>
                      <input
                        id="setup-pw"
                        type="password"
                        required
                        minLength={4}
                        maxLength={128}
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        className="w-full min-h-[42px] px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                    </div>
                    <div>
                      <label htmlFor="setup-pw-confirm" className="block text-xs font-medium text-slate-700 mb-1">
                        Confirm Password
                      </label>
                      <input
                        id="setup-pw-confirm"
                        type="password"
                        required
                        minLength={4}
                        maxLength={128}
                        value={confirmPasswordInput}
                        onChange={(e) => setConfirmPasswordInput(e.target.value)}
                        className="w-full min-h-[42px] px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={passwordBusy}
                    className="w-full min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl cursor-pointer"
                  >
                    {passwordBusy ? 'Setting...' : 'Set Password & Open Editor'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handlePasswordUnlock} className="w-full max-w-sm space-y-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                      <Lock className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        Enter Editor Password
                      </h2>
                    </div>
                  </div>

                  {passwordError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                      {passwordError}
                    </div>
                  )}

                  <div>
                    <label htmlFor="unlock-pw" className="block text-xs font-medium text-slate-700 mb-1">
                      Password
                    </label>
                    <input
                      id="unlock-pw"
                      type="password"
                      required
                      maxLength={128}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Enter editor password"
                      className="w-full min-h-[42px] px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={passwordBusy}
                    className="w-full min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl cursor-pointer"
                  >
                    {passwordBusy ? 'Checking...' : 'Unlock Editor Mode'}
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* Unlocked Editor Workspace */
            <div className="flex-1 min-h-0 flex flex-col gap-3">
              {/* Google Drive & Share Status Bar */}
              <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  {!user || !hasDriveToken ? (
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
                  <button
                    type="button"
                    onClick={() => {
                      setEditorToken(null);
                      setMode('player');
                    }}
                    className="min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Lock Editor</span>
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
              <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                {/* Left Interactive Picture Stage */}
                <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 flex flex-col justify-between gap-3 min-h-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="text-xs font-medium text-slate-600 tabular-nums flex items-center gap-2">
                      <Pencil className="h-3.5 w-3.5 text-indigo-600" />
                      <span>
                        {editingLevelId ? `Editing Level ${draft.levelNumber}` : `New Level ${draft.levelNumber}`} · {editorTotalPieces} pcs · {Math.round(draft.scale * 100)}%
                      </span>
                    </div>

                    {hasDriveToken && user ? (
                      <label className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer">
                        <CloudUpload className="h-4 w-4" />
                        <span>
                          {uploadingDrive
                            ? 'Uploading to Drive...'
                            : draft.imageUrl
                              ? 'Change Picture'
                              : 'Upload to Drive'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={uploadingDrive}
                          onChange={handleFileInputChange}
                          className="sr-only"
                        />
                      </label>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onRequireSignIn(true)}
                        className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                      >
                        <CloudUpload className="h-4 w-4" />
                        <span>Connect Drive to Upload</span>
                      </button>
                    )}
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
                          <label className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center cursor-pointer hover:bg-slate-900/60 transition-colors">
                            <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-700 flex items-center justify-center text-indigo-400 mb-3">
                              <ImagePlus className="h-7 w-7" />
                            </div>
                            <p className="font-display text-base font-semibold text-white">
                              {uploadingDrive ? 'Uploading to Google Drive...' : 'Upload Level Picture'}
                            </p>
                            <span className="mt-3 px-4 py-2 text-xs font-medium text-white bg-indigo-600 rounded-lg">
                              {uploadingDrive ? 'Please wait...' : 'Choose Picture'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingDrive}
                              onChange={handleFileInputChange}
                              className="sr-only"
                            />
                          </label>
                        ) : (
                          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-3">
                            <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-700 flex items-center justify-center text-indigo-400">
                              <CloudUpload className="h-7 w-7" />
                            </div>
                            <p className="font-display text-base font-semibold text-white">
                              Connect Google Drive to Upload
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
                          {editorTotalPieces} pcs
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

                    {/* Secret Answer */}
                    <div>
                      <label htmlFor="lvl-answer" className="block text-xs font-medium text-slate-700 mb-1">
                        Secret Answer (Optional)
                      </label>
                      <input
                        id="lvl-answer"
                        type="text"
                        maxLength={120}
                        value={draft.secretAnswer}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, secretAnswer: e.target.value }))
                        }
                        placeholder="e.g., Golden Gate Bridge"
                        className="w-full min-h-[38px] px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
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
                      disabled={savingLevel || uploadingDrive || !draft.imageUrl}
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
        </div>
      )}

      {/* Confirmation Modal for Replacing Google Drive Picture */}
      <ConfirmModal
        isOpen={Boolean(pendingReplaceFile)}
        title="Replace Google Drive Picture?"
        message={`This will upload "${pendingReplaceFile?.name || 'selected image'}" to your Google Drive and replace the current picture for Level ${draft.levelNumber}.`}
        confirmLabel="Replace Picture"
        busy={uploadingDrive}
        onCancel={() => setPendingReplaceFile(null)}
        onConfirm={async () => {
          const file = pendingReplaceFile;
          const prevId = draft.driveFileId;
          setPendingReplaceFile(null);
          if (file) {
            await performDriveUpload(file, prevId);
          }
        }}
      />

      {/* Confirmation Modal for Deleting Level & Drive File */}
      <ConfirmModal
        isOpen={confirmDeleteOpen}
        title={`Delete Level ${draft.levelNumber}?`}
        message="This will permanently delete this level and remove its uploaded picture from your Google Drive."
        confirmLabel="Delete Level"
        destructive
        busy={deletingBusy}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmDeleteLevel}
      />
    </section>
  );
}
