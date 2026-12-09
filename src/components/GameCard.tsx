import { Play, Star, Code2, ExternalLink } from 'lucide-react';
import { GameEntry } from '../types/game';
import { CartridgeArtwork } from './CartridgeArtwork';

interface GameCardProps {
  game: GameEntry;
  onPlay: (game: GameEntry) => void;
  onInspect: (game: GameEntry) => void;
  onToggleFavorite: (game: GameEntry) => void;
}

export function GameCard({ game, onPlay, onInspect, onToggleFavorite }: GameCardProps) {
  const hasPlayableBuild =
    (game.sourceType === 'html' && game.htmlCode.trim().length > 0) ||
    (game.sourceType === 'url' && game.externalUrl.trim().length > 0);

  return (
    <article className="group bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col transition-colors hover:border-slate-300">
      <button
        type="button"
        onClick={() => onPlay(game)}
        className="relative aspect-[4/3] w-full text-left overflow-hidden focus-visible:outline-2 focus-visible:outline-indigo-600 cursor-pointer"
        aria-label={`Launch ${game.title}`}
      >
        <CartridgeArtwork
          title={game.title}
          genre={game.genre}
          coverImage={game.coverImage}
          coverTheme={game.coverTheme}
          className="h-full w-full"
        />
      </button>

      <div className="p-5 flex-1 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-semibold text-slate-900 truncate">
              {game.title}
            </h3>
            <p className="mt-1 text-xs text-slate-500 truncate">
              <span>{game.genre}</span>
              <span aria-hidden="true"> · </span>
              <span>{game.aiTool}</span>
              <span aria-hidden="true"> · </span>
              <span>{game.status}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onToggleFavorite(game)}
            className={`p-2 rounded-lg transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-indigo-600 ${
              game.favorite
                ? 'text-amber-500 hover:bg-amber-50'
                : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
            }`}
            aria-label={game.favorite ? `Remove ${game.title} from favorites` : `Favorite ${game.title}`}
            title={game.favorite ? 'Remove from favorites' : 'Favorite'}
          >
            <Star className="h-4 w-4" fill={game.favorite ? 'currentColor' : 'none'} />
          </button>
        </div>

        {game.summary.trim() && (
          <p className="text-sm text-slate-600 leading-relaxed line-clamp-2 flex-1">
            {game.summary}
          </p>
        )}

        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
          <div className="text-xs font-mono text-slate-500 tabular-nums truncate">
            <span>v{game.version}</span>
            <span aria-hidden="true"> · </span>
            <span>{game.playCount} {game.playCount === 1 ? 'play' : 'plays'}</span>
            {game.isSample && (
              <>
                <span aria-hidden="true"> · </span>
                <span>Starter</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onInspect(game)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Inspect</span>
            </button>
            <button
              type="button"
              onClick={() => onPlay(game)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {game.sourceType === 'url' ? (
                <ExternalLink className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>{hasPlayableBuild ? 'Play' : 'Open'}</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
