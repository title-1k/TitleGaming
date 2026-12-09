import { useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import { CoverTheme, GameGenre } from '../types/game';

interface CartridgeArtworkProps {
  title: string;
  genre: GameGenre;
  coverImage?: string;
  coverTheme: CoverTheme;
  className?: string;
}

const THEME_STYLES: Record<CoverTheme, { bg: string; grid: string; accent: string }> = {
  indigo: {
    bg: 'from-indigo-950 via-slate-900 to-indigo-900',
    grid: 'rgba(129, 140, 248, 0.16)',
    accent: 'text-indigo-300',
  },
  emerald: {
    bg: 'from-emerald-950 via-slate-900 to-teal-900',
    grid: 'rgba(52, 211, 153, 0.16)',
    accent: 'text-emerald-300',
  },
  amber: {
    bg: 'from-amber-950 via-slate-900 to-orange-950',
    grid: 'rgba(251, 191, 36, 0.16)',
    accent: 'text-amber-300',
  },
  rose: {
    bg: 'from-rose-950 via-slate-900 to-pink-950',
    grid: 'rgba(251, 113, 133, 0.16)',
    accent: 'text-rose-300',
  },
  cyan: {
    bg: 'from-cyan-950 via-slate-900 to-sky-950',
    grid: 'rgba(34, 211, 238, 0.16)',
    accent: 'text-cyan-300',
  },
  slate: {
    bg: 'from-slate-900 via-slate-800 to-slate-950',
    grid: 'rgba(148, 163, 184, 0.16)',
    accent: 'text-slate-300',
  },
};

export function CartridgeArtwork({
  title,
  genre,
  coverImage,
  coverTheme,
  className = '',
}: CartridgeArtworkProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const theme = THEME_STYLES[coverTheme] || THEME_STYLES.indigo;

  if (coverImage && !imgFailed) {
    return (
      <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
        <img
          src={coverImage}
          alt={`${title} cover artwork`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br ${theme.bg} flex flex-col justify-between p-5 ${className}`}
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 h-full w-full opacity-60 pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern id={`grid-${coverTheme}-${genre.replace(/\W/g, '')}`} width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke={theme.grid} strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#grid-${coverTheme}-${genre.replace(/\W/g, '')})`} />
      </svg>

      <div className="relative flex items-center justify-between">
        <span className={`text-xs font-mono ${theme.accent}`}>{genre}</span>
        <Gamepad2 className={`h-5 w-5 ${theme.accent} opacity-80`} />
      </div>

      <div className="relative">
        <p className="font-display text-lg font-semibold text-white leading-snug line-clamp-2">
          {title}
        </p>
      </div>
    </div>
  );
}
