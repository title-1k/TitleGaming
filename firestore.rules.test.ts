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
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyPayloadCase[] = [
  {
    id: 'DD-01',
    description: 'Unauthenticated create on /games',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/game_1',
    auth: null,
    payload: { ownerId: 'anon', title: 'Test' },
  },
  {
    id: 'DD-02',
    description: 'Unverified email write on /games',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/game_2',
    auth: { uid: 'user_1', email_verified: false },
    payload: { ownerId: 'user_1', title: 'Test' },
  },
  {
    id: 'DD-03',
    description: 'Identity spoofing: ownerId does not match auth.uid',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/game_3',
    auth: { uid: 'user_1', email_verified: true },
    payload: { ownerId: 'user_2', title: 'Spoofed Game' },
  },
  {
    id: 'DD-04',
    description: 'Shadow ghost field injection (isAdmin: true)',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/game_4',
    auth: { uid: 'user_1', email_verified: true },
    payload: { ownerId: 'user_1', title: 'Ghost', isAdmin: true },
  },
  {
    id: 'DD-05',
    description: 'Backdated client timestamp not matching request.time',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/game_5',
    auth: { uid: 'user_1', email_verified: true },
    payload: { ownerId: 'user_1', createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 'DD-06',
    description: 'ID poisoning with invalid characters in document ID',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/bad$id/..',
    auth: { uid: 'user_1', email_verified: true },
  },
  {
    id: 'DD-07',
    description: 'Blanket list query without ownerId filter',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'list',
    path: '/games',
    auth: { uid: 'user_1', email_verified: true },
  },
  {
    id: 'DD-08',
    description: 'Cross-tenant single document get',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'get',
    path: '/games/user_2_private_game',
    auth: { uid: 'user_1', email_verified: true },
  },
  {
    id: 'DD-09',
    description: 'Owner transfer update attempt',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'update',
    path: '/games/user_1_game',
    auth: { uid: 'user_1', email_verified: true },
    payload: { ownerId: 'user_2' },
  },
  {
    id: 'DD-10',
    description: 'PlayCount jump abuse (+999 instead of +1)',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'update',
    path: '/games/user_1_game',
    auth: { uid: 'user_1', email_verified: true },
    payload: { playCount: 999 },
  },
  {
    id: 'DD-11',
    description: 'Value poisoning: oversized title (>100 chars) or >8 tags',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'update',
    path: '/games/user_1_game',
    auth: { uid: 'user_1', email_verified: true },
    payload: { title: 'A'.repeat(101), tags: Array(9).fill('tag') },
  },
  {
    id: 'DD-12',
    description: 'Orphaned or cross-tenant revision creation',
    expectedResult: 'PERMISSION_DENIED',
    operation: 'create',
    path: '/games/user_2_game/revisions/rev_1',
    auth: { uid: 'user_1', email_verified: true },
    payload: { ownerId: 'user_1', version: '1.0' },
  },
];
