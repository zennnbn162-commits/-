# NEXORA DIGITAL LAB — Firestore Security Spec (Phase 0)

## 1. Data Invariants
1. **Admin Identity**: Only a verified Firebase Auth user whose email matches `zennnbn162@gmail.com` (`email_verified == true`) has admin access (`isAdmin()`).
2. **PII Isolation**: Customer PII (`leads`, `leads/{leadId}/interactions`, `invoices`) can NEVER be read, listed, updated, or deleted by unauthenticated or non-admin callers.
3. **Public Lead Capture**: Unauthenticated public visitors may only `create` a `leads/{leadId}` document with `status == 'Новий'`, `source == 'Сайт NEXORA'`, `reminder_at == ''`, `ai_analysis == ''`, `potential_amount <= 10000000`, server `request.time` timestamps (`createdAt == request.time && updatedAt == request.time`), strict field allowlist, and bounded field lengths.
4. **Relational Integrity**: Every `leads/{leadId}/interactions/{interactionId}` requires its parent `/leads/{leadId}` to exist and `lead_id == leadId`; every `invoices/{invoiceId}` requires its referenced `/leads/$(incoming().lead_id)` to exist.
5. **Ad Budget Gate**: An `ad_campaigns` document cannot have `status == 'Активна'` unless `budget_confirmed == 1`.
6. **Immutability & Timestamps**: `createdAt` is immutable on update and must equal `request.time` on create; `updatedAt` must equal `request.time` on create and update. All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars).

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated `list` on `/leads` -> `PERMISSION_DENIED` (PII scrape blocked).
2. Unauthenticated `get` on `/leads/lead_1` -> `PERMISSION_DENIED` (PII leak blocked).
3. Unauthenticated public `create` on `/leads/lead_1` with `status: "Оплата"` -> `PERMISSION_DENIED` (state shortcutting blocked).
4. Unauthenticated public `create` on `/leads/lead_1` with ghost field `isAdmin: true` -> `PERMISSION_DENIED` (shadow field blocked).
5. Unauthenticated public `create` on `/leads/lead_1` with client-forged `createdAt` -> `PERMISSION_DENIED` (temporal integrity enforced).
6. Non-admin signed-in user (`other@example.com`, `email_verified: true`) attempting `list` on `/invoices` -> `PERMISSION_DENIED`.
7. Spoofed admin (`email: "zennnbn162@gmail.com"`, `email_verified: false`) attempting `create` on `/services/srv_1` -> `PERMISSION_DENIED`.
8. Admin attempting `create` on `/leads/bad$id` (invalid ID characters) -> `PERMISSION_DENIED` (ID poisoning blocked).
9. Admin attempting `create` on `/ad_campaigns/ad_1` with `status: "Активна", budget_confirmed: 0` -> `PERMISSION_DENIED` (budget gate enforced).
10. Admin attempting `create` on `/invoices/inv_1` referencing nonexistent `lead_id` -> `PERMISSION_DENIED` (relational integrity enforced).
11. Admin attempting `update` on `/leads/lead_1` changing `createdAt` -> `PERMISSION_DENIED` (immutable field protected).
12. Unauthenticated user attempting `create` on `/services/srv_x` -> `PERMISSION_DENIED`.
