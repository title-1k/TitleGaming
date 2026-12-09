# Security Specification & Dirty Dozen Payloads

## Data Invariants
1. **Strict Ownership**: Every document in `/games/{gameId}` belongs to a single verified `ownerId` matching `request.auth.uid`. Non-owners can never read, list, create, update, or delete another user's games.
2. **Master Gate Parent Integrity**: Every document in `/games/{gameId}/revisions/{revisionId}` can only be accessed or created if the parent `/games/{gameId}` document exists and its `ownerId` matches `request.auth.uid`.
3. **Immutable Ownership & Creation Time**: `ownerId` and `createdAt` can never be mutated after creation; `createdAt` on create and `updatedAt` on write must equal `request.time`.
4. **No Shadow Fields & Bounded Payloads**: `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` action branches on update reject any ghost fields or oversized payloads (`htmlCode <= 250000`, `prompt <= 8000`, `tags.size() <= 8`).
5. **Immutable Revisions**: Once written, revision snapshots cannot be updated (`allow update: if false`).

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Create**: Create `/games/g1` with `request.auth == null`.
2. **Unverified Email Write**: Create `/games/g1` with `request.auth.token.email_verified == false`.
3. **Identity Spoofing**: Create `/games/g1` where `ownerId` is another user's UID.
4. **Shadow Ghost Field**: Create `/games/g1` containing an extra key `isAdmin: true`.
5. **Client Timestamp Forgery**: Create `/games/g1` with a backdated `createdAt` not equal to `request.time`.
6. **ID Poisoning**: Create `/games/very_long_or_invalid$id` containing invalid characters or length > 128.
7. **Blanket List Query**: List `/games` without constraining `where('ownerId', '==', uid)` (matches documents owned by others).
8. **Cross-Tenant Read**: Get `/games/other_users_game` owned by another UID.
9. **Owner Transfer Update**: Update `/games/g1` changing `ownerId` to another UID.
10. **PlayCount Jump Abuse**: Update `/games/g1` setting `playCount` from `1` to `9999` instead of incrementing by `+1`.
11. **Value Poisoning / Size Exhaustion**: Update `/games/g1` with `title` length > 100 or `tags` length > 8 or non-string `tags[0]`.
12. **Orphaned / Cross-Tenant Revision**: Create `/games/other_users_game/revisions/r1` targeting a game owned by another user or a non-existent game.
