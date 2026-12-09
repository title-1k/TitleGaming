import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ImagePlus,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Play,
  SlidersHorizontal,
  Shuffle,
  Undo2,
  Eye,
  EyeOff,
  ArrowLeft,
  Volume2,
  VolumeX,
  Minus,
  Plus,
} from 'lucide-react';

type BoardAspect = '4:3' | '1:1' | '3:4';
type GamePhase = 'setup' | 'play';

interface JigsawPiece {
  index: number;
  row: number;
  col: number;
  path: string;
  centerX: number;
  centerY: number;
}

interface SavedJigsawState {
  imageDataUrl: string | null;
  aspect: BoardAspect;
  cols: number;
  rows: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  secretAnswer: string;
}

const STORAGE_KEY = 'cartridge_jigsaw_guess_v1';

const ASPECT_DIMENSIONS: Record<BoardAspect, { w: number; h: number; cssClass: string; label: string }> = {
  '4:3': { w: 1200, h: 900, cssClass: 'aspect-[4/3]', label: '4:3 Landscape' },
  '1:1': { w: 1000, h: 1000, cssClass: 'aspect-square', label: '1:1 Square' },
  '3:4': { w: 900, h: 1200, cssClass: 'aspect-[3/4]', label: '3:4 Portrait' },
};

const PIECE_PRESETS: { label: string; cols: number; rows: number }[] = [
  { label: '4 (2×2)', cols: 2, rows: 2 },
  { label: '6 (3×2)', cols: 3, rows: 2 },
  { label: '9 (3×3)', cols: 3, rows: 3 },
  { label: '12 (4×3)', cols: 4, rows: 3 },
  { label: '16 (4×4)', cols: 4, rows: 4 },
  { label: '20 (5×4)', cols: 5, rows: 4 },
  { label: '25 (5×5)', cols: 5, rows: 5 },
  { label: '36 (6×6)', cols: 6, rows: 6 },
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

async function compressImportedImage(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    const maxDim = 1600;
    const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const targetW = Math.max(1, Math.round(img.naturalWidth * ratio));
    const targetH = Math.max(1, Math.round(img.naturalHeight * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return objectUrl;

    ctx.drawImage(img, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', 0.88);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface JigsawGuessGameProps {
  onBack?: () => void;
}

export function JigsawGuessGame({ onBack }: JigsawGuessGameProps) {
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [aspect, setAspect] = useState<BoardAspect>('4:3');
  const [cols, setCols] = useState<number>(4);
  const [rows, setRows] = useState<number>(3);
  const [scale, setScale] = useState<number>(1);
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [secretAnswer, setSecretAnswer] = useState<string>('');

  const [phase, setPhase] = useState<GamePhase>('setup');
  const [revealedHistory, setRevealedHistory] = useState<number[]>([]);
  const [showAnswer, setShowAnswer] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string>('');
  const [importing, setImporting] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Refs for gesture tracking without stale closures
  const transformRef = useRef({ scale, offsetX, offsetY });
  transformRef.current = { scale, offsetX, offsetY };

  // Load persisted round from localStorage if available
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SavedJigsawState>;
      if (parsed.imageDataUrl) setImageDataUrl(parsed.imageDataUrl);
      if (parsed.aspect && ASPECT_DIMENSIONS[parsed.aspect]) setAspect(parsed.aspect);
      if (typeof parsed.cols === 'number') setCols(clamp(parsed.cols, 2, 10));
      if (typeof parsed.rows === 'number') setRows(clamp(parsed.rows, 2, 10));
      if (typeof parsed.scale === 'number') setScale(clamp(parsed.scale, 0.3, 5));
      if (typeof parsed.offsetX === 'number') setOffsetX(parsed.offsetX);
      if (typeof parsed.offsetY === 'number') setOffsetY(parsed.offsetY);
      if (typeof parsed.secretAnswer === 'string') setSecretAnswer(parsed.secretAnswer);
    } catch {
      // Ignore invalid local state
    }
  }, []);

  // Persist lightweight state safely
  useEffect(() => {
    try {
      const payload: SavedJigsawState = {
        imageDataUrl,
        aspect,
        cols,
        rows,
        scale,
        offsetX,
        offsetY,
        secretAnswer,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota exceeded on large images
    }
  }, [imageDataUrl, aspect, cols, rows, scale, offsetX, offsetY, secretAnswer]);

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

  // Attach iOS-safe non-passive touch, pinch, Safari gesture, mouse drag & wheel zoom handlers
  useEffect(() => {
    const el = stageRef.current;
    if (!el || phase !== 'setup' || !imageDataUrl) return;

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
        setScale(Number(nextScale.toFixed(3)));
        setOffsetX(clamp(pinchStart.ox + dxPct, -120, 120));
        setOffsetY(clamp(pinchStart.oy + dyPct, -120, 120));
      } else if (e.touches.length === 1 && panStart) {
        const dxPct = ((e.touches[0].clientX - panStart.x) / rect.width) * 100;
        const dyPct = ((e.touches[0].clientY - panStart.y) / rect.height) * 100;
        setOffsetX(clamp(panStart.ox + dxPct, -120, 120));
        setOffsetY(clamp(panStart.oy + dyPct, -120, 120));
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

    // Prevent Safari WebKit gesture zoom inside the framing box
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
      setOffsetX(clamp(panStart.ox + dxPct, -120, 120));
      setOffsetY(clamp(panStart.oy + dyPct, -120, 120));
    };

    const onMouseUp = () => {
      mouseDragging = false;
      panStart = null;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = -e.deltaY * 0.0015;
      setScale((prev) => Number(clamp(prev + delta, 0.3, 5).toFixed(3)));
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
  }, [phase, imageDataUrl]);

  const dims = ASPECT_DIMENSIONS[aspect];
  const totalPieces = cols * rows;

  const pieces = useMemo(
    () => generateJigsawPieces(dims.w, dims.h, cols, rows),
    [dims.w, dims.h, cols, rows]
  );

  const revealedSet = useMemo(() => new Set(revealedHistory), [revealedHistory]);

  const handleImageImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setUploadError('');
    try {
      const dataUrl = await compressImportedImage(file);
      setImageDataUrl(dataUrl);
      setScale(1);
      setOffsetX(0);
      setOffsetY(0);
      setRevealedHistory([]);
      setPhase('setup');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not load image.');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const handleStartGame = () => {
    if (!imageDataUrl) return;
    setRevealedHistory([]);
    setShowAnswer(false);
    setPhase('play');
    playSound(520, 0.12);
  };

  const handleOpenPiece = (pieceIndex: number) => {
    if (revealedSet.has(pieceIndex)) return;
    setRevealedHistory((prev) => [...prev, pieceIndex]);
    playSound(440 + (pieceIndex % 8) * 35, 0.08);
  };

  const handleRevealRandom = () => {
    const remaining = pieces.filter((p) => !revealedSet.has(p.index));
    if (remaining.length === 0) return;
    const pick = remaining[Math.floor(Math.random() * remaining.length)];
    handleOpenPiece(pick.index);
  };

  const handleUndo = () => {
    setRevealedHistory((prev) => prev.slice(0, -1));
    playSound(310, 0.07);
  };

  const handleRevealAll = () => {
    setRevealedHistory(pieces.map((p) => p.index));
    playSound(660, 0.16);
  };

  const handleHideAll = () => {
    setRevealedHistory([]);
    setShowAnswer(false);
    playSound(360, 0.09);
  };

  const pieceFontSize = Math.max(22, Math.min(54, Math.round(Math.min(dims.w / cols, dims.h / rows) * 0.28)));

  return (
    <section className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              aria-label="Back to My Games"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Jigsaw Picture Guess
            </h1>
            <p className="text-sm text-slate-600">
              Import a picture, pinch or drag to frame it, choose how many jigsaw pieces, and let others guess what is behind it.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="min-h-[44px] px-3.5 inline-flex items-center gap-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span>{muted ? 'Sound Off' : 'Sound On'}</span>
          </button>

          <label className="min-h-[44px] px-4 inline-flex items-center gap-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0">
            <ImagePlus className="h-4 w-4" />
            <span>{importing ? 'Loading...' : imageDataUrl ? 'Change Picture' : 'Import Picture'}</span>
            <input
              type="file"
              accept="image/*"
              onChange={handleImageImport}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {uploadError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {uploadError}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Interactive Jigsaw Stage */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-medium text-slate-600 tabular-nums">
              {phase === 'setup' ? (
                <span>
                  Framing Mode · {totalPieces} pieces ({cols} × {rows}) · Zoom {Math.round(scale * 100)}%
                </span>
              ) : (
                <span>
                  Revealed {revealedHistory.length} / {totalPieces} pieces
                </span>
              )}
            </div>

            {phase === 'play' && (
              <button
                type="button"
                onClick={() => setPhase('setup')}
                className="min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Adjust Picture & Pieces</span>
              </button>
            )}
          </div>

          {/* Stage Container */}
          <div className="flex justify-center">
            <div
              ref={stageRef}
              style={{ touchAction: phase === 'setup' && imageDataUrl ? 'none' : 'manipulation' }}
              className={`relative w-full ${
                aspect === '3:4' ? 'max-w-md' : aspect === '1:1' ? 'max-w-xl' : 'max-w-2xl'
              } ${dims.cssClass} bg-slate-950 rounded-xl overflow-hidden border border-slate-800 select-none`}
            >
              {!imageDataUrl ? (
                <label className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center cursor-pointer hover:bg-slate-900/60 transition-colors">
                  <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-700 flex items-center justify-center text-indigo-400 mb-4">
                    <ImagePlus className="h-7 w-7" />
                  </div>
                  <p className="font-display text-lg font-semibold text-white">
                    Import a picture to begin
                  </p>
                  <p className="mt-1.5 text-sm text-slate-400 max-w-xs leading-relaxed">
                    Choose any photo from your iPhone, iPad, or computer. You can pinch to expand or shrink it before covering it with jigsaw pieces.
                  </p>
                  <span className="mt-5 px-4 py-2.5 text-xs font-medium text-white bg-indigo-600 rounded-lg">
                    Choose Picture
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleImageImport}
                    className="sr-only"
                  />
                </label>
              ) : (
                <>
                  {/* Underlying Framed Photo */}
                  <div
                    className="absolute inset-0 flex items-center justify-center pointer-events-none"
                    style={{
                      transform: `translate3d(${offsetX}%, ${offsetY}%, 0) scale(${scale})`,
                      transformOrigin: 'center center',
                    }}
                  >
                    <img
                      src={imageDataUrl}
                      alt="Hidden jigsaw subject"
                      draggable={false}
                      className="max-w-full max-h-full w-full h-full object-contain pointer-events-none select-none"
                    />
                  </div>

                  {/* SVG Jigsaw Overlay */}
                  <svg
                    viewBox={`0 0 ${dims.w} ${dims.h}`}
                    className={`absolute inset-0 w-full h-full ${
                      phase === 'setup' ? 'pointer-events-none' : ''
                    }`}
                  >
                    {pieces.map((piece) => {
                      const isOpen = revealedSet.has(piece.index);

                      if (phase === 'setup') {
                        return (
                          <path
                            key={piece.index}
                            d={piece.path}
                            fill="rgba(15, 23, 42, 0.08)"
                            stroke="rgba(255, 255, 255, 0.72)"
                            strokeWidth={2.5}
                          />
                        );
                      }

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
                          aria-label={
                            isOpen
                              ? `Piece ${piece.index} revealed`
                              : `Reveal jigsaw piece ${piece.index}`
                          }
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
                            fontSize={pieceFontSize}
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
                </>
              )}
            </div>
          </div>

          {/* Stage Footer Bar */}
          {imageDataUrl && phase === 'setup' && (
            <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
              <p className="text-xs text-slate-500">
                Pinch with two fingers (or scroll wheel) to expand/shrink · Drag with one finger to move
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setScale((s) => Number(clamp(s - 0.15, 0.3, 5).toFixed(2)));
                  }}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                  aria-label="Shrink picture"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <input
                  type="range"
                  min={0.3}
                  max={4}
                  step={0.05}
                  value={scale}
                  onChange={(e) => setScale(Number(e.target.value))}
                  aria-label="Picture zoom"
                  className="w-28 sm:w-36 accent-indigo-600 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => {
                    setScale((s) => Number(clamp(s + 0.15, 0.3, 5).toFixed(2)));
                  }}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                  aria-label="Expand picture"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScale(1);
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  className="min-h-[44px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              </div>
            </div>
          )}

          {imageDataUrl && phase === 'play' && (
            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRevealRandom}
                  disabled={revealedHistory.length >= totalPieces}
                  className="min-h-[44px] px-4 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Shuffle className="h-4 w-4" />
                  <span>Reveal Random Piece</span>
                </button>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={revealedHistory.length === 0}
                  className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                  className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <EyeOff className="h-4 w-4" />
                  <span>Hide All</span>
                </button>
                <button
                  type="button"
                  onClick={handleRevealAll}
                  disabled={revealedHistory.length >= totalPieces}
                  className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-900 bg-amber-400 hover:bg-amber-300 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Eye className="h-4 w-4" />
                  <span>Reveal Full Picture</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Controls Panel */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6">
          {phase === 'setup' ? (
            <>
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Jigsaw Setup
                </h2>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Adjust the frame shape and choose how many jigsaw pieces will cover your picture.
                </p>
              </div>

              {/* Aspect Ratio */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700">Frame Shape</span>
                <div className="grid grid-cols-3 gap-2">
                  {(Object.keys(ASPECT_DIMENSIONS) as BoardAspect[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setAspect(key)}
                      className={`min-h-[44px] px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        aspect === key
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {key}
                    </button>
                  ))}
                </div>
              </div>

              {/* Number of Jigsaw Pieces */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">Number of Jigsaw Pieces</span>
                  <span className="text-xs font-mono font-semibold text-indigo-600 tabular-nums">
                    {totalPieces} pieces
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
                  {PIECE_PRESETS.map((preset) => {
                    const active = cols === preset.cols && rows === preset.rows;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setCols(preset.cols);
                          setRows(preset.rows);
                        }}
                        className={`min-h-[44px] px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer tabular-nums ${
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

                {/* Custom Columns & Rows Steppers */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    <span className="block text-xs text-slate-600">Columns</span>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setCols((c) => clamp(c - 1, 2, 10))}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                        aria-label="Decrease columns"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {cols}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCols((c) => clamp(c + 1, 2, 10))}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                        aria-label="Increase columns"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    <span className="block text-xs text-slate-600">Rows</span>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setRows((r) => clamp(r - 1, 2, 10))}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                        aria-label="Decrease rows"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {rows}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRows((r) => clamp(r + 1, 2, 10))}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                        aria-label="Increase rows"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Optional Secret Answer */}
              <div>
                <label htmlFor="secret-answer" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Secret Answer / Clue (Optional)
                </label>
                <input
                  id="secret-answer"
                  type="text"
                  maxLength={120}
                  value={secretAnswer}
                  onChange={(e) => setSecretAnswer(e.target.value)}
                  placeholder="e.g., Golden Gate Bridge"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                />
              </div>

              <button
                type="button"
                onClick={handleStartGame}
                disabled={!imageDataUrl}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-xl transition-colors cursor-pointer"
              >
                <Play className="h-4 w-4" />
                <span>Cover with {totalPieces} Pieces & Play</span>
              </button>
            </>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Guess What&apos;s Behind
                </h2>
                <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                  Ask players to pick a piece number and tap it to reveal a clue. Keep opening pieces until someone guesses the picture!
                </p>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>Pieces Opened</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {revealedHistory.length} / {totalPieces}
                  </span>
                </div>
                <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 transition-all duration-200"
                    style={{ width: `${(revealedHistory.length / totalPieces) * 100}%` }}
                  />
                </div>
              </div>

              {secretAnswer.trim() && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700">Host Secret Answer</span>
                    <button
                      type="button"
                      onClick={() => setShowAnswer((s) => !s)}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
                    >
                      {showAnswer ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <p className="text-sm font-semibold text-slate-900">
                    {showAnswer ? secretAnswer : '••••••••••••'}
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={() => setPhase('setup')}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="h-4 w-4" />
                <span>Change Picture or Piece Count</span>
              </button>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
