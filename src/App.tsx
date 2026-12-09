import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { Play, Plus, LogOut, Puzzle } from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import {
  createGameEntry,
  deleteGameEntry,
  incrementGamePlayCount,
  subscribeUserGames,
  toggleFavoriteGame,
  updateGameEntry,
} from './services/gamesService';
import { GameDraftInput, GameEntry } from './types/game';
import { GameCard } from './components/GameCard';
import { AddGameModal } from './components/AddGameModal';
import { GamePlayerModal } from './components/GamePlayerModal';
import { JigsawGuessGame } from './components/JigsawGuessGame';

type ActiveView = 'collection' | 'jigsaw';

function GoogleLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [userGames, setUserGames] = useState<GameEntry[]>([]);
  const [loadingGames, setLoadingGames] = useState(false);
  const [syncError, setSyncError] = useState('');

  const [activeView, setActiveView] = useState<ActiveView>('collection');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [activePlayerGameId, setActivePlayerGameId] = useState<string | null>(null);
  const [playerInitialTab, setPlayerInitialTab] = useState<'details' | 'code' | 'history'>('details');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setUserGames([]);
      setLoadingGames(false);
      return;
    }

    setLoadingGames(true);
    setSyncError('');
    const unsub = subscribeUserGames(
      user.uid,
      (items) => {
        setUserGames(items);
        setLoadingGames(false);
      },
      (err) => {
        setSyncError(err.message);
        setLoadingGames(false);
      }
    );
    return unsub;
  }, [authReady, user]);

  const activePlayerGame = userGames.find((g) => g.id === activePlayerGameId) || null;

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setSyncError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOut(auth);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleOpenGame = (game: GameEntry, tab: 'details' | 'code' | 'history' = 'details') => {
    setPlayerInitialTab(tab);
    setActivePlayerGameId(game.id);
    if (tab === 'details' && user) {
      incrementGamePlayCount(game.id).catch(() => {});
    }
  };

  const handleToggleFavorite = async (game: GameEntry) => {
    if (!user) return;
    await toggleFavoriteGame(game.id, !game.favorite);
  };

  const handleCreateGame = async (draft: GameDraftInput) => {
    if (!user) {
      await handleGoogleSignIn();
      return;
    }
    const id = await createGameEntry(user.uid, draft);
    setActiveView('collection');
    setActivePlayerGameId(id);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveView('collection')}
            className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cartridge
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveView('collection')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === 'collection'
                  ? 'border-indigo-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              My Games
            </button>
            <button
              type="button"
              onClick={() => setActiveView('jigsaw')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === 'jigsaw'
                  ? 'border-indigo-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Jigsaw Guess
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Add Game</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <GoogleLogo />
                <span>{authBusy ? 'Signing In...' : 'Sign in with Google'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {syncError && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
            {syncError}
          </div>
        )}

        {activeView === 'jigsaw' ? (
          <JigsawGuessGame onBack={() => setActiveView('collection')} />
        ) : (
          <>
            {/* Collection Header & Google Account Bar */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
              <div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                  My Built Games
                </h1>
                <p className="mt-1.5 text-sm sm:text-base text-slate-600">
                  Your personal collection of games built and imported here.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                {authReady && user ? (
                  <div className="flex items-center gap-3 bg-white border border-slate-200 rounded-xl px-3.5 py-2">
                    <div className="text-left">
                      <p className="text-xs font-semibold text-slate-900 leading-tight">
                        {user.displayName || 'Google Account'}
                      </p>
                      <p className="text-xs text-slate-500 leading-tight">{user.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      disabled={authBusy}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={authBusy}
                    className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <GoogleLogo />
                    <span>{authBusy ? 'Signing In...' : 'Sign in with Google'}</span>
                  </button>
                )}

                {!user && (
                  <button
                    type="button"
                    onClick={() => setAddModalOpen(true)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Add Game</span>
                  </button>
                )}
              </div>
            </div>

            {/* Built Games Grid — Only user-built games (starting with Jigsaw Picture Guess) */}
            {loadingGames ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden animate-pulse">
                  <div className="aspect-[4/3] bg-slate-200" />
                  <div className="p-5 space-y-3">
                    <div className="h-5 bg-slate-200 rounded w-2/3" />
                    <div className="h-4 bg-slate-100 rounded w-full" />
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {/* Jigsaw Picture Guess Card */}
                <article className="group bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col transition-colors hover:border-slate-300">
                  <button
                    type="button"
                    onClick={() => setActiveView('jigsaw')}
                    className="relative aspect-[4/3] w-full text-left overflow-hidden bg-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-indigo-600"
                    aria-label="Open Jigsaw Picture Guess"
                  >
                    <svg
                      viewBox="0 0 400 300"
                      className="w-full h-full"
                      aria-hidden="true"
                    >
                      <defs>
                        <linearGradient id="jigsawSky" x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0%" stopColor="#4f46e5" />
                          <stop offset="100%" stopColor="#0ea5e9" />
                        </linearGradient>
                      </defs>
                      <rect width="400" height="300" fill="url(#jigsawSky)" />
                      <circle cx="290" cy="95" r="36" fill="#fbbf24" opacity="0.9" />
                      <path d="M0 240 L110 150 L210 220 L310 135 L400 215 L400 300 L0 300 Z" fill="#0f172a" opacity="0.45" />
                      {/* Covered Jigsaw Tiles Overlay */}
                      <rect x="0" y="0" width="133" height="150" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
                      <rect x="133" y="0" width="134" height="150" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
                      <rect x="267" y="150" width="133" height="150" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
                      <rect x="0" y="150" width="133" height="150" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
                      <text x="66" y="80" textAnchor="middle" fill="#f8fafc" fontSize="26" fontWeight="700" fontFamily="monospace">1</text>
                      <text x="200" y="80" textAnchor="middle" fill="#f8fafc" fontSize="26" fontWeight="700" fontFamily="monospace">2</text>
                      <text x="66" y="232" textAnchor="middle" fill="#f8fafc" fontSize="26" fontWeight="700" fontFamily="monospace">4</text>
                      <text x="333" y="232" textAnchor="middle" fill="#f8fafc" fontSize="26" fontWeight="700" fontFamily="monospace">6</text>
                    </svg>
                  </button>

                  <div className="p-5 flex-1 flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display text-lg font-semibold text-slate-900 truncate">
                          Jigsaw Picture Guess
                        </h3>
                        <p className="mt-1 text-xs text-slate-500 truncate">
                          Puzzle · Pinch &amp; Reveal
                        </p>
                      </div>
                      <Puzzle className="h-4 w-4 text-indigo-600 shrink-0 mt-1" />
                    </div>

                    <p className="text-sm text-slate-600 leading-relaxed flex-1">
                      Import any picture, pinch to expand or shrink it, choose the number of jigsaw pieces, and let players guess what is behind.
                    </p>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                      <span className="text-xs font-mono text-slate-500">
                        Touch &amp; Desktop
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveView('jigsaw')}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Play</span>
                      </button>
                    </div>
                  </div>
                </article>

                {/* User's Saved Custom Games from Firestore */}
                {userGames.map((game) => (
                  <GameCard
                    key={game.id}
                    game={game}
                    onPlay={(g) => handleOpenGame(g, 'details')}
                    onInspect={(g) => handleOpenGame(g, 'code')}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>

      <AddGameModal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSave={handleCreateGame}
        isSignedIn={Boolean(user)}
        onRequireSignIn={handleGoogleSignIn}
      />

      <GamePlayerModal
        game={activePlayerGame}
        initialTab={playerInitialTab}
        onClose={() => setActivePlayerGameId(null)}
        isSignedIn={Boolean(user)}
        onRequireSignIn={handleGoogleSignIn}
        onUpdateGame={async (gameId, draft, saveRev, revNote) => {
          if (!user) return;
          await updateGameEntry(user.uid, gameId, draft, saveRev, revNote);
        }}
        onDeleteGame={deleteGameEntry}
      />
    </div>
  );
}
