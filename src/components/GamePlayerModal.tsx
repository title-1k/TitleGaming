import React, { useEffect, useState } from 'react';
import {
  X,
  RotateCcw,
  Download,
  Copy,
  Check,
  ExternalLink,
  Trash2,
  Save,
  Upload,
} from 'lucide-react';
import {
  COVER_THEMES,
  CoverTheme,
  GAME_GENRES,
  GAME_STATUSES,
  GameDraftInput,
  GameEntry,
  GameGenre,
  GameRevision,
  GameSourceType,
  GameStatus,
} from '../types/game';
import { loadGameRevisions } from '../services/gamesService';

type InspectorTab = 'details' | 'code' | 'history';
type StageFrame = 'fill' | '16:9' | '4:3' | 'mobile';

interface GamePlayerModalProps {
  game: GameEntry | null;
  initialTab?: InspectorTab;
  onClose: () => void;
  isSignedIn: boolean;
  onRequireSignIn: () => void;
  onUpdateGame: (
    gameId: string,
    draft: GameDraftInput,
    saveRevision: boolean,
    revisionNote: string
  ) => Promise<void>;
  onDeleteGame: (gameId: string) => Promise<void>;
}

function getSafeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function GamePlayerModal({
  game,
  initialTab = 'details',
  onClose,
  isSignedIn,
  onRequireSignIn,
  onUpdateGame,
  onDeleteGame,
}: GamePlayerModalProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>(initialTab);
  const [stageFrame, setStageFrame] = useState<StageFrame>('fill');
  const [reloadKey, setReloadKey] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [genre, setGenre] = useState<GameGenre>('Arcade');
  const [aiTool, setAiTool] = useState('');
  const [status, setStatus] = useState<GameStatus>('Playable');
  const [prompt, setPrompt] = useState('');
  const [notes, setNotes] = useState('');
  const [controls, setControls] = useState('');
  const [sourceType, setSourceType] = useState<GameSourceType>('html');
  const [htmlCode, setHtmlCode] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [coverTheme, setCoverTheme] = useState<CoverTheme>('indigo');
  const [version, setVersion] = useState('1.0');
  const [tagsRaw, setTagsRaw] = useState('');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [revisions, setRevisions] = useState<GameRevision[]>([]);
  const [loadingRevisions, setLoadingRevisions] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!game) return;
    setActiveTab(initialTab);
    setTitle(game.title);
    setSummary(game.summary);
    setGenre(game.genre);
    setAiTool(game.aiTool);
    setStatus(game.status);
    setPrompt(game.prompt);
    setNotes(game.notes);
    setControls(game.controls);
    setSourceType(game.sourceType);
    setHtmlCode(game.htmlCode);
    setExternalUrl(game.externalUrl);
    setCoverTheme(game.coverTheme);
    setVersion(game.version);
    setTagsRaw(game.tags.join(', '));
    setFeedback('');
    setError('');
    setConfirmDelete(false);
    setReloadKey((k) => k + 1);
  }, [game, initialTab]);

  useEffect(() => {
    if (!game || activeTab !== 'history' || !isSignedIn) return;
    let active = true;
    setLoadingRevisions(true);
    loadGameRevisions(game.id)
      .then((list) => {
        if (active) setRevisions(list);
      })
      .catch(() => {
        if (active) setRevisions([]);
      })
      .finally(() => {
        if (active) setLoadingRevisions(false);
      });
    return () => {
      active = false;
    };
  }, [game, activeTab, isSignedIn]);

  if (!game) return null;

  const safeUrl = sourceType === 'url' ? getSafeExternalUrl(externalUrl) : null;

  const buildDraft = (): GameDraftInput => ({
    title: title.trim() || 'Untitled Game',
    summary: summary.trim(),
    genre,
    aiTool: aiTool.trim() || 'Custom',
    status,
    prompt,
    notes,
    controls,
    sourceType,
    htmlCode: sourceType === 'html' ? htmlCode : '',
    externalUrl: sourceType === 'url' ? externalUrl.trim() : '',
    coverImage: game.coverImage,
    coverTheme,
    favorite: game.favorite,
    version: version.trim() || '1.0',
    tags: tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 8),
  });

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      setError('Could not copy to clipboard.');
    }
  };

  const handleDownloadHtml = () => {
    if (!htmlCode.trim()) return;
    const blob = new Blob([htmlCode], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveChanges = async (saveSnapshot = false, snapshotNote = '') => {
    if (!isSignedIn) {
      onRequireSignIn();
      return;
    }
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const draft = buildDraft();
      await onUpdateGame(game.id, draft, saveSnapshot, snapshotNote);
      setFeedback(saveSnapshot ? `Saved snapshot v${draft.version}.` : 'Changes saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleCodeUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 240_000) {
      setError('HTML file exceeds the 240 KB build size limit.');
      return;
    }
    const text = await file.text();
    setSourceType('html');
    setHtmlCode(text);
    setReloadKey((k) => k + 1);
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      await onDeleteGame(game.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete game.');
      setSaving(false);
    }
  };

  const stageContainerClass =
    stageFrame === 'fill'
      ? 'w-full h-full'
      : stageFrame === '16:9'
        ? 'w-full max-w-4xl aspect-video'
        : stageFrame === '4:3'
          ? 'w-full max-w-2xl aspect-[4/3]'
          : 'w-[375px] max-w-full h-[667px] max-h-full';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={`${game.title} game player`}
    >
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold text-slate-900 truncate">
            {title}
          </h2>
          <p className="text-xs text-slate-500 truncate">
            <span>{genre}</span>
            <span aria-hidden="true"> · </span>
            <span>{aiTool}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">v{version}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex items-center p-0.5 bg-slate-100 rounded-lg mr-1">
            {(['fill', '16:9', '4:3', 'mobile'] as StageFrame[]).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setStageFrame(preset)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  stageFrame === preset
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {preset === 'fill' ? 'Fit Stage' : preset === 'mobile' ? 'Mobile' : preset}
              </button>
            ))}
          </div>

          {sourceType === 'html' && htmlCode.trim() && (
            <>
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadHtml}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download .html</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            aria-label="Close player"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div className="flex-1 bg-slate-950 p-3 sm:p-5 flex items-center justify-center min-h-[340px] overflow-hidden">
          {sourceType === 'html' ? (
            htmlCode.trim() ? (
              <div className={`${stageContainerClass} bg-slate-900 rounded-xl overflow-hidden border border-slate-800`}>
                <iframe
                  key={reloadKey}
                  srcDoc={htmlCode}
                  sandbox="allow-scripts allow-pointer-lock"
                  title={title}
                  className="w-full h-full border-0"
                />
              </div>
            ) : (
              <div className="max-w-md text-center space-y-3 p-6">
                <p className="font-display text-lg font-semibold text-white">
                  No HTML build attached yet
                </p>
                <p className="text-sm text-slate-400">
                  Paste or upload an HTML5 game file in the Code tab on the right.
                </p>
              </div>
            )
          ) : safeUrl ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-4">
              <div className={`${stageContainerClass} bg-white rounded-xl overflow-hidden border border-slate-800`}>
                <iframe
                  key={reloadKey}
                  src={safeUrl}
                  sandbox="allow-scripts allow-same-origin allow-forms"
                  title={title}
                  className="w-full h-full border-0"
                />
              </div>
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white underline"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open external game in new tab</span>
              </a>
            </div>
          ) : (
            <div className="max-w-md text-center p-6 text-slate-400 text-sm">
              Enter a valid https:// game URL in the Details tab to launch this external game.
            </div>
          )}
        </div>

        <aside className="w-full lg:w-[400px] xl:w-[430px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col max-h-[45vh] lg:max-h-full shrink-0">
          <div className="px-4 pt-3 pb-2 border-b border-slate-200 flex items-center gap-1 overflow-x-auto">
            {(
              [
                ['details', 'Details'],
                ['code', 'Code'],
                ['history', 'History'],
              ] as [InspectorTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {error && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                {error}
              </div>
            )}
            {feedback && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                {feedback}
              </div>
            )}

            {activeTab === 'details' && (
              <div className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Genre</label>
                    <select
                      value={genre}
                      onChange={(e) => setGenre(e.target.value as GameGenre)}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {GAME_GENRES.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as GameStatus)}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {GAME_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">AI Model</label>
                    <input
                      type="text"
                      maxLength={60}
                      value={aiTool}
                      onChange={(e) => setAiTool(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Version</label>
                    <input
                      type="text"
                      maxLength={24}
                      value={version}
                      onChange={(e) => setVersion(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Summary</label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Prompt / Notes</label>
                  <textarea
                    rows={3}
                    maxLength={8000}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Controls</label>
                  <input
                    type="text"
                    maxLength={500}
                    value={controls}
                    onChange={(e) => setControls(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tags</label>
                  <input
                    type="text"
                    value={tagsRaw}
                    onChange={(e) => setTagsRaw(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1">Theme</span>
                  <div className="flex flex-wrap gap-1.5">
                    {COVER_THEMES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setCoverTheme(t)}
                        className={`px-2 py-1 text-xs rounded border capitalize cursor-pointer ${
                          coverTheme === t
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 text-slate-600'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                {sourceType === 'url' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">External URL</label>
                    <input
                      type="url"
                      maxLength={500}
                      value={externalUrl}
                      onChange={(e) => setExternalUrl(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                {isSignedIn && (
                  <div className="pt-3 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>
                        {confirmDelete ? 'Click again to permanently delete game' : 'Delete from Collection'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'code' && (
              <div className="space-y-3 h-full flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex p-0.5 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setSourceType('html')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        sourceType === 'html' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      HTML5 Code
                    </button>
                    <button
                      type="button"
                      onClick={() => setSourceType('url')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        sourceType === 'url' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      External URL
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      <span>Load .html</span>
                      <input type="file" accept=".html,.htm" onChange={handleCodeUpload} className="sr-only" />
                    </label>
                    {htmlCode && (
                      <button
                        type="button"
                        onClick={() => handleCopy(htmlCode, 'code')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                      >
                        {copiedKey === 'code' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedKey === 'code' ? 'Copied' : 'Copy'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {sourceType === 'html' ? (
                  <textarea
                    rows={15}
                    maxLength={250000}
                    value={htmlCode}
                    onChange={(e) => setHtmlCode(e.target.value)}
                    className="w-full flex-1 min-h-[260px] p-3 text-xs font-mono bg-slate-950 text-slate-100 border border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    spellCheck={false}
                  />
                ) : (
                  <input
                    type="url"
                    maxLength={500}
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                )}
              </div>
            )}

            {activeTab === 'history' && (
              <div className="space-y-3">
                {!isSignedIn ? (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Sign in with Google to track snapshots across versions.
                  </p>
                ) : loadingRevisions ? (
                  <p className="text-xs text-slate-500">Loading build snapshots...</p>
                ) : revisions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No saved revision snapshots yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {revisions.map((rev) => (
                      <div key={rev.id} className="p-3 bg-white space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono font-medium text-slate-900">
                            v{rev.version} · {rev.aiTool}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setHtmlCode(rev.htmlCode);
                              setPrompt(rev.prompt);
                              setVersion(rev.version);
                              setSourceType('html');
                              setReloadKey((k) => k + 1);
                              setFeedback(`Loaded v${rev.version} onto stage.`);
                            }}
                            className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
                          >
                            Restore
                          </button>
                        </div>
                        <p className="text-xs text-slate-600 line-clamp-2">{rev.notes || rev.prompt}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleSaveChanges(true, `Snapshot v${version}`)}
              disabled={saving}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Save Snapshot
            </button>
            <button
              type="button"
              onClick={() => handleSaveChanges(false)}
              disabled={saving}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
