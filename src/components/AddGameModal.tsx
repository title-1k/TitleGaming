import React, { useState } from 'react';
import { X, Upload } from 'lucide-react';
import {
  COVER_THEMES,
  CoverTheme,
  GAME_GENRES,
  GAME_STATUSES,
  GameDraftInput,
  GameGenre,
  GameSourceType,
  GameStatus,
} from '../types/game';

interface AddGameModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (draft: GameDraftInput) => Promise<void>;
  isSignedIn: boolean;
  onRequireSignIn: () => void;
}

const AI_TOOL_SUGGESTIONS = [
  'Gemini 4 Hydrogen',
  'Gemini 4 Neon',
  'Claude',
  'ChatGPT',
  'Custom Engine',
];

export function AddGameModal({
  isOpen,
  onClose,
  onSave,
  isSignedIn,
  onRequireSignIn,
}: AddGameModalProps) {
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [genre, setGenre] = useState<GameGenre>('Arcade');
  const [aiTool, setAiTool] = useState('Gemini 4 Hydrogen');
  const [status, setStatus] = useState<GameStatus>('Playable');
  const [sourceType, setSourceType] = useState<GameSourceType>('html');
  const [htmlCode, setHtmlCode] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [prompt, setPrompt] = useState('');
  const [controls, setControls] = useState('');
  const [notes, setNotes] = useState('');
  const [version, setVersion] = useState('1.0');
  const [tagsRaw, setTagsRaw] = useState('');
  const [coverTheme, setCoverTheme] = useState<CoverTheme>('indigo');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 240_000) {
      setError('HTML file exceeds the 240 KB build size limit.');
      return;
    }
    const text = await file.text();
    setSourceType('html');
    setHtmlCode(text);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.(html|htm)$/i, '').slice(0, 100));
    }
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSignedIn) {
      onRequireSignIn();
      return;
    }
    if (!title.trim()) {
      setError('Please enter a game title.');
      return;
    }
    if (sourceType === 'url' && externalUrl.trim()) {
      try {
        const parsed = new URL(externalUrl.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          setError('External URL must start with http:// or https://');
          return;
        }
      } catch {
        setError('Please enter a valid external URL.');
        return;
      }
    }

    setSaving(true);
    setError('');
    try {
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8);

      await onSave({
        title: title.trim(),
        summary: summary.trim(),
        genre,
        aiTool: aiTool.trim() || 'AI',
        status,
        prompt,
        notes,
        controls,
        sourceType,
        htmlCode: sourceType === 'html' ? htmlCode : '',
        externalUrl: sourceType === 'url' ? externalUrl.trim() : '',
        coverImage: '',
        coverTheme,
        favorite: false,
        version: version.trim() || '1.0',
        tags,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save game.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-game-heading"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 id="add-game-heading" className="font-display text-xl font-semibold text-slate-900">
            Add Game to Collection
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="add-title" className="block text-xs font-medium text-slate-700 mb-1.5">
                Game Title
              </label>
              <input
                id="add-title"
                type="text"
                required
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Neon Brick Breaker"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-transparent"
              />
            </div>

            <div>
              <label htmlFor="add-ai-tool" className="block text-xs font-medium text-slate-700 mb-1.5">
                AI Tool / Model Used
              </label>
              <input
                id="add-ai-tool"
                type="text"
                maxLength={60}
                list="ai-tool-suggestions"
                value={aiTool}
                onChange={(e) => setAiTool(e.target.value)}
                placeholder="e.g., Gemini 4, Claude, ChatGPT"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-transparent"
              />
              <datalist id="ai-tool-suggestions">
                {AI_TOOL_SUGGESTIONS.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="add-genre" className="block text-xs font-medium text-slate-700 mb-1.5">
                Genre
              </label>
              <select
                id="add-genre"
                value={genre}
                onChange={(e) => setGenre(e.target.value as GameGenre)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              >
                {GAME_GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="add-status" className="block text-xs font-medium text-slate-700 mb-1.5">
                Build Status
              </label>
              <select
                id="add-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as GameStatus)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              >
                {GAME_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="add-version" className="block text-xs font-medium text-slate-700 mb-1.5">
                Version
              </label>
              <input
                id="add-version"
                type="text"
                maxLength={24}
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.0"
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="add-summary" className="block text-xs font-medium text-slate-700 mb-1.5">
              Short Summary
            </label>
            <input
              id="add-summary"
              type="text"
              maxLength={500}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="One-line pitch of how the game plays"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-700">Game Source</span>
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSourceType('html')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    sourceType === 'html'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  HTML5 / JS Code
                </button>
                <button
                  type="button"
                  onClick={() => setSourceType('url')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    sourceType === 'url'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  External URL
                </button>
              </div>
            </div>

            {sourceType === 'html' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">
                    Paste self-contained HTML/JS or import an .html file (leave blank for concept-only).
                  </span>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload .html</span>
                    <input
                      type="file"
                      accept=".html,.htm"
                      onChange={handleFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>
                <textarea
                  rows={6}
                  maxLength={250000}
                  value={htmlCode}
                  onChange={(e) => setHtmlCode(e.target.value)}
                  placeholder="<!DOCTYPE html>..."
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
                />
              </div>
            ) : (
              <input
                type="url"
                maxLength={500}
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                placeholder="https://your-ai-game.example.com"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            )}
          </div>

          <div>
            <label htmlFor="add-prompt" className="block text-xs font-medium text-slate-700 mb-1.5">
              Creation Prompt
            </label>
            <textarea
              id="add-prompt"
              rows={3}
              maxLength={8000}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Paste the AI prompt you used to create or plan this game..."
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="add-controls" className="block text-xs font-medium text-slate-700 mb-1.5">
                Controls Guide
              </label>
              <input
                id="add-controls"
                type="text"
                maxLength={500}
                value={controls}
                onChange={(e) => setControls(e.target.value)}
                placeholder="WASD to move, Space to jump"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>

            <div>
              <label htmlFor="add-tags" className="block text-xs font-medium text-slate-700 mb-1.5">
                Tags (comma-separated)
              </label>
              <input
                id="add-tags"
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="canvas, physics, retro"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="add-notes" className="block text-xs font-medium text-slate-700 mb-1.5">
                Creator Notes
              </label>
              <input
                id="add-notes"
                type="text"
                maxLength={4000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ideas for the next AI iteration"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Cartridge Color Theme
              </span>
              <div className="flex items-center gap-2 pt-1">
                {COVER_THEMES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setCoverTheme(t)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md capitalize border cursor-pointer transition-colors ${
                      coverTheme === t
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : isSignedIn ? 'Save to Collection' : 'Sign In to Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
