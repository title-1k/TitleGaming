export type BoardAspect = '4:3' | '1:1' | '3:4';

export interface JigsawLevel {
  id: string;
  ownerId: string;
  levelNumber: number;
  title: string;
  driveFileId: string;
  imageUrl: string;
  aspect: BoardAspect;
  cols: number;
  rows: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  secretAnswer: string;
  published: boolean;
  allowedEmail: string;
  playerAccessKey: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface JigsawLevelDraft {
  levelNumber: number;
  title: string;
  driveFileId: string;
  imageUrl: string;
  aspect: BoardAspect;
  cols: number;
  rows: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  secretAnswer: string;
  published: boolean;
  allowedEmail: string;
}
