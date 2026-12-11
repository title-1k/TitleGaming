/**
 * Dirty Dozen adversarial payload test matrix for Cartridge Firestore rules.
 * Mirrors the invariants verified in security_spec.md and firestore.rules.
 */

export interface DirtyPayloadCase {
  id: string;
  description: string;
  expectedResult: 'PERMISSION_DENIED';
  operation: 'create' | 'get' | 'list' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyPayloadCase[] = [
  {
    id: 'DD-01',
    description: 'Unauthenticated create on /jigsawLevels',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/jigsawLevels/level_1',
    auth: null,
    payload: { ownerId: 'anon', title: 'Test' },
  },
  {
    id: 'DD-02',
    description: 'Unverified email write on /jigsawLevels',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/jigsawLevels/level_2',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: false },
    payload: { ownerId: 'user_1', title: 'Test' },
  },
  {
    id: 'DD-03',
    description: 'Identity spoofing: ownerId does not match auth.uid',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/jigsawLevels/level_3',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
    payload: { ownerId: 'user_2', title: 'Spoofed Level' },
  },
  {
    id: 'DD-04',
    description: 'Shadow ghost field injection (isAdmin: true)',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/jigsawLevels/level_4',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
    payload: { ownerId: 'user_1', title: 'Ghost', isAdmin: true },
  },
  {
    id: 'DD-05',
    description: 'Backdated client timestamp not matching request.time',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/jigsawLevels/level_5',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
    payload: { ownerId: 'user_1', createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 'DD-06',
    description: 'ID poisoning with invalid characters in document ID',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/jigsawLevels/bad$id',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
  },
  {
    id: 'DD-07',
    description: 'Blanket list query on /jigsawLevels without ownerId or playerAccessKey filter',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'list',
    path: '/jigsawLevels',
    auth: { uid: 'user_2', email: 'player@gmail.com', email_verified: true },
  },
  {
    id: 'DD-08',
    description: 'Reading unpublished draft or another email-locked level as non-owner',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'get',
    path: '/jigsawLevels/user_1_draft_level',
    auth: { uid: 'user_2', email: 'other@gmail.com', email_verified: true },
  },
  {
    id: 'DD-09',
    description: 'Owner transfer update attempt on /jigsawLevels',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'update',
    path: '/jigsawLevels/user_1_level',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
    payload: { ownerId: 'user_2' },
  },
  {
    id: 'DD-10',
    description: 'AccessKey forgery: unpublished draft marked with playerAccessKey=all',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/jigsawLevels/level_10',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
    payload: { ownerId: 'user_1', published: false, playerAccessKey: 'all' },
  },
  {
    id: 'DD-11',
    description: 'Value poisoning: javascript: imageUrl scheme or out-of-range grid size',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'update',
    path: '/jigsawLevels/user_1_level',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
    payload: { imageUrl: 'javascript:alert(1)', cols: 99 },
  },
  {
    id: 'DD-12',
    description: 'Orphaned or cross-tenant revision creation on /games',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/user_2_game/revisions/rev_1',
    auth: { uid: 'user_1', email: 'u1@gmail.com', email_verified: true },
    payload: { ownerId: 'user_1', version: '1.0' },
  },
];
