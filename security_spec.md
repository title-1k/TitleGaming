# Security Specification & Dirty Dozen Payloads

## Data Invariants
1. **Strict Ownership**: Every document in `/games/{gameId}` and `/jigsawLevels/{levelId}` belongs to a single verified `ownerId` matching `request.auth.uid`. Only the owner can create, update, or delete their documents.
2. **Master Gate Parent Integrity**: Every document in `/games/{gameId}/revisions/{revisionId}` can only be accessed or created if the parent `/games/{gameId}` document exists and its `ownerId` matches `request.auth.uid`.
3. **Immutable Ownership & Creation Time**: `ownerId` and `createdAt` can never be mutated after creation; `createdAt` on create and `updatedAt` on write must equal `request.time`.
4. **No Shadow Fields & Bounded Payloads**: `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` action branches on update reject any ghost fields or oversized payloads (`htmlCode <= 250000`, `prompt <= 8000`, `tags.size() <= 8`, `imageUrl <= 1000`, `cols/rows` in `2..10`).
5. **Immutable Revisions**: Once written, revision snapshots cannot be updated (`allow update: if false`).
6. **Jigsaw Player Access Key Integrity**: On `/jigsawLevels/{levelId}`, `playerAccessKey` must strictly match `'draft'` when `published == false`, `'all'` when `published == true && allowedEmail == ''`, or `'email:' + allowedEmail` when `published == true && allowedEmail != ''`. Non-owners can only read/list documents where `isVerifiedUser()` holds and `playerAccessKey` matches `'all'` or `'email:' + request.auth.token.email.lower()`.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Create**: Create `/games/g1` or `/jigsawLevels/l1` with `request.auth == null`.
2. **Unverified Email Write**: Create `/games/g1` or `/jigsawLevels/l1` with `request.auth.token.email_verified == false`.
3. **Identity Spoofing**: Create `/games/g1` or `/jigsawLevels/l1` where `ownerId` is another user's UID.
4. **Shadow Ghost Field**: Create `/games/g1` or `/jigsawLevels/l1` containing an extra key `isAdmin: true`.
5. **Client Timestamp Forgery**: Create `/games/g1` or `/jigsawLevels/l1` with a backdated `createdAt` not equal to `request.time`.
6. **ID Poisoning**: Create `/games/bad$id` or `/jigsawLevels/bad$id` containing invalid characters or length > 128.
7. **Blanket List Query**: List `/games` without `ownerId` filter, or list `/jigsawLevels` without `ownerId` or `playerAccessKey` filter (matches unpublished drafts or private levels).
8. **Cross-Tenant Draft Read**: Get `/jigsawLevels/unpublished_draft` (`playerAccessKey == 'draft'`) or `/jigsawLevels/other_email_level` as a different user.
9. **Owner Transfer Update**: Update `/games/g1` or `/jigsawLevels/l1` changing `ownerId` to another UID.
10. **PlayCount Jump Abuse / AccessKey Forgery**: Update `/games/g1` setting `playCount` from `1` to `9999`, or create `/jigsawLevels/l1` with `published: false` and `playerAccessKey: 'all'`.
11. **Value Poisoning / Unsafe URL Scheme**: Update `/jigsawLevels/l1` with `imageUrl: 'javascript:alert(1)'` or `cols: 99`, or `/games/g1` with `title` length > 100.
12. **Orphaned / Cross-Tenant Revision**: Create `/games/other_users_game/revisions/r1` targeting a game owned by another user or a non-existent game.
