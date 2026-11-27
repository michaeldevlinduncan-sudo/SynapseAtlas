# SynapseAtlas Security Specification (Phase 0 — Payload-First Security TDD)

## 1. Data Invariants

1. **Dataset Ownership & Schema Integrity**: Every `/datasets/{datasetId}` document must declare an `ownerId` matching `request.auth.uid` on creation, pass strict `hasAll`/`hasOnly` key checks, carry a valid 64-hex `sha256` checksum, and maintain immutable `ownerId`, `accession`, and `createdAt` fields on updates.
2. **Master Gate on Subcollections**: No `/datasets/{datasetId}/annotations/{annotationId}` or `/datasets/{datasetId}/presence/{userId}` document may be created unless the parent `/datasets/{datasetId}` document exists and the child `datasetId` matches the path parameter. Likewise, `/studies/{studyId}/comments/{commentId}` requires parent `/studies/{studyId}` existence.
3. **Immutable Compliance Audit Trail**: Entries in `/auditLogs/{logId}` are strictly append-only (`allow update, delete: if false;`), require verified-email authorship (`actorId == request.auth.uid`), and require server timestamp parity (`createdAt == request.time`).
4. **PII Split Isolation**: Private researcher fields (`email`, `duaAccepted`, `apiKeyHash`) live exclusively under `/users/{userId}/private/account` and are readable/writable only by `userId == request.auth.uid`. Public profiles at `/users/{userId}/public/profile` contain zero PII.
5. **Query Enforcement Without Client Trust**: Every `allow list` rule evaluates `resource.data` directly (`visibility == 'public'` or owner match) with zero `get()`/`exists()` calls.
6. **Temporal Integrity**: All `createdAt`, `updatedAt`, and `lastSeenAt` timestamps must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)

1. **Identity Spoofing on Dataset Create**: Authenticated user `uid-A` submits a `/datasets/ds_1` document with `ownerId: "uid-B"`.
2. **Shadow / Ghost Field Injection**: Authenticated user appends `"isAdmin": true` or `"verifiedBySystem": true` to a `/datasets/ds_1` create payload.
3. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to publish a dataset or post an annotation.
4. **Admin Email Spoofing**: Attacker sets email to `MichaelDevlinDuncan@gmail.com` with `email_verified: false` and attempts to list another user's audit logs.
5. **Orphaned Subcollection Annotation**: User attempts to create `/datasets/nonexistent_999/annotations/note_1` where parent dataset does not exist.
6. **Path Variable Poisoning**: User attempts to write to `/datasets/a$b$c..bad!id` violating `^[a-zA-Z0-9_\-]+$`.
7. **Resource Exhaustion (Oversized String)**: User submits a 10KB `title` string (exceeding `maxLength: 180`) or a 100-element `sampleSeries` array (exceeding max 64).
8. **Immutable Field Tampering**: Owner attempts to update `ownerId` or `createdAt` on an existing dataset.
9. **Value Poisoning on Allowed Update Key**: Owner updates whitelisted field `summary` with a boolean `true` instead of a bounded string.
10. **Audit Log Erasure / Mutation**: Even the actor or an admin attempts to `update` or `delete` an entry in `/auditLogs/{logId}`.
11. **Cross-User PII Exfiltration**: Authenticated user `uid-B` attempts `get` on `/users/uid-A/private/account`.
12. **Client-Spoofed Timestamp**: User submits `createdAt: Timestamp.fromMillis(0)` instead of `serverTimestamp()` (`request.time`).
