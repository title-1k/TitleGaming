export const GAME_GENRES = [
  'Arcade',
  'Puzzle',
  'Strategy',
  'Action',
  'Simulation',
  'Word & Trivia',
  'Sandbox',
] as const;

export type GameGenre = (typeof GAME_GENRES)[number];

export const GAME_STATUSES = [
  'Concept',
  'Prototype',
  'Playable',
  'Shipped',
] as const;

export type GameStatus = (typeof GAME_STATUSES)[number];

export const COVER_THEMES = [
  'indigo',
  'emerald',
  'amber',
  'rose',
  'slate',
  'cyan',
] as const;

export type CoverTheme = (typeof COVER_THEMES)[number];

export type GameSourceType = 'html' | 'url';

export interface GameEntry {
  id: string;
  ownerId: string;
  title: string;
  summary: string;
  genre: GameGenre;
  aiTool: string;
  status: GameStatus;
  prompt: string;
  notes: string;
  controls: string;
  sourceType: GameSourceType;
  htmlCode: string;
  externalUrl: string;
  coverImage: string;
  coverTheme: CoverTheme;
  favorite: boolean;
  playCount: number;
  version: string;
  tags: string[];
  createdAtMs: number;
  updatedAtMs: number;
  isSample?: boolean;
}

export interface GameRevision {
  id: string;
  ownerId: string;
  version: string;
  prompt: string;
  htmlCode: string;
  aiTool: string;
  notes: string;
  createdAtMs: number;
}

export interface GameDraftInput {
  title: string;
  summary: string;
  genre: GameGenre;
  aiTool: string;
  status: GameStatus;
  prompt: string;
  notes: string;
  controls: string;
  sourceType: GameSourceType;
  htmlCode: string;
  externalUrl: string;
  coverImage: string;
  coverTheme: CoverTheme;
  favorite: boolean;
  version: string;
  tags: string[];
}
