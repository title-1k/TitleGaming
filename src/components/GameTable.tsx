import { Play, Code2, Star } from 'lucide-react';
import { GameEntry } from '../types/game';

interface GameTableProps {
  games: GameEntry[];
  onPlay: (game: GameEntry) => void;
  onInspect: (game: GameEntry) => void;
  onToggleFavorite: (game: GameEntry) => void;
}

export function GameTable({ games, onPlay, onInspect, onToggleFavorite }: GameTableProps) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <th className="py-3 px-4 w-10">Fav</th>
              <th className="py-3 px-4">Title</th>
              <th className="py-3 px-4">Genre</th>
              <th className="py-3 px-4">AI Model</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Version</th>
              <th className="py-3 px-4 text-right">Plays</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {games.map((game) => (
              <tr key={game.id} className="hover:bg-slate-50/80 transition-colors">
                <td className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(game)}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      game.favorite ? 'text-amber-500' : 'text-slate-300 hover:text-slate-500'
                    }`}
                    aria-label={game.favorite ? `Unfavorite ${game.title}` : `Favorite ${game.title}`}
                  >
                    <Star className="h-4 w-4" fill={game.favorite ? 'currentColor' : 'none'} />
                  </button>
                </td>
                <td className="py-2.5 px-4 max-w-[260px]">
                  <button
                    type="button"
                    onClick={() => onPlay(game)}
                    className="font-medium text-slate-900 hover:text-indigo-600 truncate block text-left w-full cursor-pointer"
                  >
                    {game.title}
                  </button>
                </td>
                <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{game.genre}</td>
                <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{game.aiTool}</td>
                <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{game.status}</td>
                <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                  v{game.version}
                </td>
                <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                  {game.playCount}
                </td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onInspect(game)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      <span>Inspect</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlay(game)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-md transition-colors cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Play</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
