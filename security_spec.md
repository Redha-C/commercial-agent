# MissionDesk Firestore Security Specification

## 1. Data Invariants
1. **Strict Private Ownership & PII Isolation**: Every `users/{userId}` document contains personal PII (`email`, `phone`, work history) and MUST only be readable or writable by `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. **Master Gate on Missions**: Every mission under `users/{userId}/missions/{missionId}` MUST belong to an existing parent `users/{userId}` profile document (`exists(...)` on single-doc create/update) and MUST carry `ownerId == userId == request.auth.uid`.
3. **Immutable Identity & Timestamps**: `ownerId` and `createdAt` can NEVER be altered after creation; `createdAt` (on create) and `updatedAt` (on create/update) MUST equal `request.time`.
4. **Terminal State Lock**: Once a mission reaches `status == 'applied'`, its status and CV revisions are locked against tampering (only deletion is permitted by the owner).
5. **Strict Key & Volumetric Boundaries**: No shadow/ghost fields allowed on create (`hasOnly`) or update (`affectedKeys().hasOnly(...)`). Every string and array enforces explicit `.size()` limits and document IDs match `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: `GET /users/uidA` with `auth = null`.
2. **Cross-Tenant PII Read**: `GET /users/uidA` authenticated as `uidB` (`email_verified: true`).
3. **Unverified Email Write**: `CREATE /users/uidA` with `auth.uid == uidA` but `email_verified: false`.
4. **Owner Spoofing on Create**: `CREATE /users/uidA/missions/m1` with `ownerId: "uidB"`.
5. **Shadow Ghost Field Injection**: `CREATE /users/uidA` including `isAdmin: true`.
6. **Oversized Document ID Poisoning**: `CREATE /users/uidA/missions/<200-char-invalid-id>` with spaces/symbols.
7. **Denial-of-Wallet String Bomb**: `CREATE /users/uidA` with `summary` length > 4000 chars.
8. **Unbounded Array Bomb**: `CREATE /users/uidA/missions/m1` with `revisions.size() > 20` or `stack.size() > 25`.
9. **Client Timestamp Forgery**: `CREATE /users/uidA/missions/m1` with `createdAt` != `request.time`.
10. **Immortal Field Tampering**: `UPDATE /users/uidA/missions/m1` changing `ownerId` or `createdAt`.
11. **Terminal State Tampering**: `UPDATE /users/uidA/missions/m1` when `existing().status == 'applied'` trying to revert `status` to `'discovered'`.
12. **Cross-Tenant List Scraping**: `LIST /users/uidA/missions` authenticated as `uidB`.
