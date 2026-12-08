# ParkAlert Admin Staff Management & Server-Assigned Role Provisioning

*   **Author:** BrahimMasmoudi
*   **Status:** Proposed
*   **Date:** 2026-12-08

--------------------------------------------------------------------------------

## Overview

ParkAlert currently allows any newly signed-in user to choose their own role (`agent`, `police`, or `owner`) on `/onboarding` via the `setUserRole` Cloud Function. This design replaces self-selected role onboarding with server-assigned role provisioning on Google Sign-In and introduces a dedicated `/admin` staff management workspace for managing `agent` and `police` personnel.

## The Problem

1. **Unrestricted Role Self-Assignment:** Any user signing in with Google can currently claim `agent` or `police` privileges on `/onboarding` without administrative approval, gaining access to vehicle lookups, parking violation reports, and fine issuance.
2. **No Staff Lifecycle Management:** Administrators have no interface to pre-authorize `agent` or `police` emails before first sign-in, switch or revoke a staff member's enforcement role, or disable a compromised/departed staff account without deleting historical enforcement records.
3. **No Active-Session Revocation:** Role changes or account disablements are not reflected in active sessions or enforced consistently across Firebase Auth, `firestore.rules`, and Cloud Functions.

## Goals

*   Eliminate self-selected role onboarding (`/onboarding` and `setUserRole`) and assign roles server-side on sign-in using verified, normalized Google email matching (`['agent', 'owner']`, `['police', 'owner']`, or default `['owner']`).
*   Support a manually provisioned `admin` role (`['admin']`) that routes directly to `/admin` and cannot be granted, revoked, or self-disabled through the `/admin` UI.
*   Provide an `/admin` workspace with a Nuxt UI Data Table displaying active and pending `agent` and `police` accounts (excluding `owner`-only citizen accounts), supporting pre-registration by email, role editing (`agent` / `police` / revoke to `owner`), and account disable/re-enable without deleting historical data.
*   Enforce disabled account status across Firebase Auth, `firestore.rules`, and Cloud Functions, and sign out active disabled sessions with a disabled-account notice.
*   Notify active `agent` or `police` users with an explanatory modal and redirect them to `/owner` when their enforcement role is revoked.
*   Backfill `status: 'active'` on all existing `users` documents via a `fireway` migration and record immutable audit logs for all provisioning and admin mutations.

## Non-Goals

*   Listing, adding, or editing `owner`-only citizen accounts or personal profile fields (`fullName`, `identityNumber`, `birthDate`, `phone`, `email`) on `/admin`.
*   Adding email/password authentication or self-service admin registration (Google Sign-In remains the sole auth provider).
*   Hard-deleting user documents or historical enforcement records (`reports`, `fines`, `cars`).
*   Managing or creating `admin` accounts from the `/admin` UI.
*   Modifying `storage.rules` for per-request Firestore status checks (Storage relies on Firebase Auth `disabled: true` + `revokeRefreshTokens(uid)`, subject to the up-to-1-hour ID token TTL).

## Open Questions

None.

## Critical User Journeys (CUJs)

### CUJ 1: Pre-Registered Staff First Sign-In
*   **Given**: An admin has pre-registered `officer@city.gov` as `police` in `/admin`, creating a pending record. The officer has never signed in to ParkAlert.
*   **When**: The officer signs in with Google using `officer@city.gov`.
*   **Then**: The server verifies the Google email, claims the pending record in a transaction, creates `users/{uid}` with `roles: ['police', 'owner']` and `status: 'active'`, deletes the pending record, and routes the officer to `/select-role` to choose between Police and Owner workspaces.

### CUJ 2: Default Citizen Sign-In (No Pre-Registration)
*   **Given**: `citizen@gmail.com` is not in the pre-registration list and has no `users/{uid}` document.
*   **When**: The citizen signs in with Google.
*   **Then**: The server provisions `users/{uid}` with `roles: ['owner']` and `status: 'active'`, and routes the citizen directly to `/owner` without showing `/onboarding` or `/select-role`.

### CUJ 3: Admin Promotes Existing Owner or Pre-Registers New Staff
*   **Given**: An admin is signed in on `/admin`.
*   **When**: The admin adds `user@example.com` with role `agent`.
*   **Then**: If Firebase Auth and `users` already have an active account for `user@example.com`, its `roles` field updates to `['agent', 'owner']` and the user appears in the `/admin` table; if the account is `disabled`, the request is rejected until re-enabled; otherwise a record is created in `pre_registrations` and appears in the `/admin` table with a `Pending` badge.

### CUJ 4: Admin Revokes Staff Role During Active Session
*   **Given**: An active user with `['agent', 'owner']` is currently working on `/agent`.
*   **When**: An admin revokes their `agent` role (reverting them to `['owner']`).
*   **Then**: The user's `users/{uid}` listener detects the removal of `agent`, tears down agent queries, displays an explanatory modal, and redirects the user to `/owner`. The user no longer appears in the `/admin` staff table.

### CUJ 5: Admin Disables a Staff Account
*   **Given**: An active `police` user is signed in.
*   **When**: An admin disables the account on `/admin`.
*   **Then**: The backend sets `disabled: true` in Firebase Auth, revokes refresh tokens, and sets `status: 'disabled'` on `users/{uid}`. `firestore.rules` and Cloud Functions reject further operational requests, the active client signs out with a disabled-account notice, and future Google Sign-In attempts display an account-disabled error. Historical `reports`, `fines`, and `cars` remain intact.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Data Model & Firestore Collections

*   **`users/{uid}` (Modified):**
    *   Add `status?: 'active' | 'disabled'` (default `'active'` when omitted).
    *   Extend `roles: UserRole[]` where `UserRole = 'admin' | 'agent' | 'police' | 'owner'`.
    *   `admin` accounts are single-role (`['admin']`) and provisioned manually out-of-band (creating `users/{uid}` with `roles: ['admin']` and `status: 'active'` via Firebase Console or admin script).
    *   `email` is stored normalized (`trim().toLowerCase()`) from `request.auth.token.email` on provisioning and is not editable via `updateUserProfile`.
*   **`pre_registrations/{normalizedEmail}` (New, Server-Only):**
    *   Document ID is `email.trim().toLowerCase()`.
    *   Fields: `{ email: string, role: 'agent' | 'police', createdAt: Timestamp, createdBy: string }`.
*   **`enforcement_audit_logs/{logId}` (Reused, Server-Only):**
    *   Reuse existing `EnforcementAuditPort` / `EnforcementAuditHelper` for immutable audit entries (`USER_PROVISIONED`, `PRE_REGISTER_STAFF`, `CANCEL_PRE_REGISTRATION`, `UPDATE_STAFF_ROLE`, `DISABLE_USER`, `ENABLE_USER`).

### 2. Provisioning & Staff Management Flow

```text
Google Sign-In (loginWithGoogle)
       │
       ▼
role.global.ts ──► !userDoc.exists()? ──► onCall: provisionUser
                                                │
                        ┌───────────────────────┴───────────────────────┐
                        ▼                                               ▼
        pre_registrations/{email} exists?                        Not pre-registered
                        │                                               │
                        ▼                                               ▼
      Create users/{uid} with ['agent'|'police', 'owner']     Create users/{uid} with ['owner']
      Delete pre_registrations/{email}                        status: 'active'
      status: 'active'                                        Return { roles, status }
```

### 3. Backend Cloud Functions & DTOs (`functions/`)

*   **`provisionUser` (`onCall`, replaces `setUserRole`):**
    *   Input: `{}` (optional `{ name?: string, phone?: string, photoURL?: string }` fallback if absent from token).
    *   Output: `{ ok: true, uid: string, roles: UserRole[], status: 'active' | 'disabled' }`.
    *   Requires `request.auth?.uid` and `request.auth.token.email_verified === true`. Ignores client-supplied email; normalizes `request.auth.token.email` (`trim().toLowerCase()`).
    *   Inside a Firestore transaction: if `users/{uid}` already exists, returns `{ ok: true, uid, roles, status }`; otherwise checks `pre_registrations/{normalizedEmail}`, creates `users/{uid}` with `['agent', 'owner']`, `['police', 'owner']`, or `['owner']`, `email: normalizedEmail`, `status: 'active'`, deletes any claimed `pre_registrations` doc, and logs `USER_PROVISIONED`.
*   **Admin Staff Endpoints (all guarded by `assertHasRole(actor, 'admin', ...)`):**
    *   `listStaffUsers`:
        *   Input: `{ limit?: number }` (default 200, max 500).
        *   Output: `{ items: StaffUserRow[] }` where `StaffUserRow = { uid: string | null, email: string, name: string | null, roles: UserRole[], status: 'active' | 'disabled' | 'pending', createdAt: string | null }`.
        *   Queries `users` (`roles array-contains-any ['agent', 'police']`) and `pre_registrations`, merging them into `StaffUserRow[]`.
    *   `upsertStaffMember`:
        *   Input: `{ email: string, role: 'agent' | 'police' | 'owner' }` (`'owner'` revokes enforcement roles on active staff or cancels a `pending` pre-registration).
        *   Output: `{ ok: true, targetType: 'user' | 'pre_registration', targetId: string, roles: UserRole[] }`.
        *   Normalizes email. Resolves existing Auth user via `getAuth().getUserByEmail(normalizedEmail)` (catching `auth/user-not-found`).
        *   If an Auth user + `users/{uid}` doc exists: rejects if target holds `'admin'`, if `uid === actorUid`, or if `user.status === 'disabled'` (must re-enable first). Updates `roles` (`['agent', 'owner']`, `['police', 'owner']`, or `['owner']`) and logs `UPDATE_STAFF_ROLE`.
        *   If no `users/{uid}` exists: if `role === 'owner'`, deletes `pre_registrations/{normalizedEmail}` (`CANCEL_PRE_REGISTRATION`); otherwise creates/updates `pre_registrations/{normalizedEmail}` (`PRE_REGISTER_STAFF`) and re-checks `getUserByEmail` to prevent concurrent sign-in race.
    *   `setStaffAccountStatus`:
        *   Input: `{ uid: string, disabled: boolean }`.
        *   Output: `{ ok: true, uid: string, status: 'active' | 'disabled' }`.
        *   Rejects `pending` targets (missing `uid` / `users/{uid}`), `uid === actorUid`, and targets holding `'admin'`.
        *   Execution order (not distributed-atomic across Auth and Firestore): first updates Firebase Auth (`getAuth().updateUser(uid, { disabled })`, plus `revokeRefreshTokens(uid)` when `disabled === true`), then updates `users/{uid}.status` and writes `DISABLE_USER` / `ENABLE_USER` audit log inside a Firestore transaction. If the Firestore transaction fails, rolls back Firebase Auth `disabled` state and throws `internal` so the admin can retry.
*   **Authorization Guard (`user-authorization.ts`):**
    *   Update `assertHasRole` to reject `user.status === 'disabled'` with `PERMISSION_DENIED` across all Cloud Functions.

### 4. Firestore Security Rules & Migration

*   **`firestore.rules`:**
    *   Add `isActiveUser(userData)` checking `userData.get('status', 'active') != 'disabled'` and enforce it in `hasRole(role)`.
    *   Restrict `users/{userId}` reads to `request.auth.uid == userId || hasRole('admin') || hasRole('police')` (keeping `police` reads for existing `fetchUser` lookups in police views).
    *   Add `match /pre_registrations/{email} { allow read, write: if false; }` (all reads/writes go through `listStaffUsers` and `upsertStaffMember`).
*   **`fireway` Migration:**
    *   Add `functions/migrations/v6__user_status_active.ts` using 500-operation Firestore batches to backfill `status: 'active'` on existing `users` documents.

### 5. Frontend (`front/app/`)

*   **Role Config & Middleware (`utils/roles.ts`, `middleware/role.global.ts`, `pages/select-role.vue`):**
    *   Add `'admin'` to `UserRole`, `VALID_ROLES`, and `rolePaths` (`admin: '/admin'`). Keep `select-role.vue` `roleDefinitions` typed as `Exclude<UserRole, 'admin'>`.
    *   Remove `/onboarding` routing; when `!userDoc.exists()`, invoke `provisionUser` and use the returned `{ roles, status }` directly (with error toast + retry/sign-out fallback if `provisionUser` fails).
*   **Auth & Session Watcher (`stores/auth.ts`, `stores/user.ts`, `layouts/default.vue`):**
    *   Surface a disabled-account error message in `loginWithGoogle` on `auth/user-disabled`.
    *   Remove `setRole` from `user.ts`.
    *   Watch `userStore.userProfile` in `default.vue`, guarded by `Boolean(authStore.currentUser && userStore.userProfile)`:
        *   If `userProfile.status === 'disabled'`, notify the user and call `authStore.logout()`.
        *   If `userProfile.status !== 'disabled'` and `route.meta.role` (`'agent' | 'police'`) is no longer in `userStore.roles`, open an explanatory `UModal` and redirect to `/owner` upon acknowledgment (or immediately if dismissed).
*   **Admin Page (`pages/admin/index.vue`):**
    *   `definePageMeta({ role: 'admin', title: 'Admin' })`.
    *   Single Nuxt UI `UTable` displaying active and pending `agent` and `police` staff with role/status filter pills (`All`, `Agent`, `Police`, `Pending`, `Disabled`), email/name search, Add Staff modal, Edit Role modal, and Disable/Re-enable action.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Firebase Auth Blocking Functions (`beforeUserCreated` / `beforeUserSignedIn`)
*   **Pros**: Runs automatically during Firebase Auth sign-in without a client-triggered `provisionUser` call.
*   **Cons**: Requires upgrading the Firebase project to Identity Platform (GCIP), adds cold-start latency to every sign-in, and does not cover already-registered `['owner']` accounts that are later promoted by an admin.
*   **Reason for Rejection**: Synchronous `provisionUser` `onCall` achieves transactional provisioning on existing Firebase Auth without GCIP lock-in.

### Alternative B: Separate Nuxt UI Tabs for Agent, Police, and Owner
*   **Pros**: Isolates each role into its own dedicated list view.
*   **Cons**: Forces multi-role staff (`['agent', 'owner']`, `['police', 'owner']`) to appear across multiple tabs or hides their combined roles, and adds `owner` management complexity.
*   **Reason for Rejection**: Rejected by author in favor of a single Data Table scoped to `agent` and `police` staff with role badges and filter pills.

### Alternative C: Managing `owner`-Only Accounts and Personal Profile Metadata in `/admin`
*   **Pros**: Gives admins a single directory of every citizen account and profile field.
*   **Cons**: Introduces unbounded `users` collection queries at scale, duplicates `updateUserProfile` (`front/app/stores/user.ts`), and risks desyncing `email` from Google Auth.
*   **Reason for Rejection**: Rejected by author because `/admin` is for managing `agent` and `police` staff; owners self-provision on sign-in and manage their own profile metadata.

### Alternative D: Storing Pending Pre-Registrations Inside the `users` Collection
*   **Pros**: Avoids a second Firestore collection (`pre_registrations`).
*   **Cons**: `users/{uid}` is keyed by Firebase Auth `uid` across `firestore.rules`, `role.global.ts`, and `user.ts`; mixing email-keyed pending records into `users` risks `uid` collisions and exposes pre-registered staff emails under `users` reads.
*   **Reason for Rejection**: Separating `pre_registrations/{normalizedEmail}` from `users/{uid}` preserves `uid` key invariants and server-only isolation.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:** `provisionUser` requires `enforceAppCheck: true` and `email_verified === true`; admin mutations require `enforceAppCheck: true` and `assertHasRole(actor, 'admin', ...)`. `users` collection reads are restricted to own profile, `admin`, and `police`.
*   **Rollout & Backward Compatibility:** `fireway` backfills `status: 'active'` before cutover; `firestore.rules` treats missing `status` as `'active'` as a fallback; `setUserRole` is removed at cutover so stale clients cannot self-assign roles.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify/Delete

#### 1. `functions/src/domain/entities/user.entity.ts` (Modify)
*   **Type / Scope**: Backend Domain Entity
*   **Proposed Changes**: Extend `UserRole` to `'admin' | 'agent' | 'police' | 'owner'`, add `UserStatus = 'active' | 'disabled'`, and add `status?: UserStatus` to `User` (defaulting to `'active'` when absent). Define `PreRegistration` (`email`, `role: 'agent' | 'police'`, `createdAt`, `createdBy`) and `StaffUserRow`.

#### 2. `functions/src/domain/entities/report.entity.ts` & `functions/src/domain/repositories/enforcement-audit.port.ts` (Modify)
*   **Type / Scope**: Backend Audit Types & Port
*   **Proposed Changes**: Extend `EnforcementAuditAction` and `targetType` to support `'USER_PROVISIONED' | 'PRE_REGISTER_STAFF' | 'CANCEL_PRE_REGISTRATION' | 'UPDATE_STAFF_ROLE' | 'DISABLE_USER' | 'ENABLE_USER'` on `'user' | 'pre_registration'`.

#### 3. `functions/src/domain/repositories/user.repository.ts` & `functions/src/infrastructure/adapters/persistence/FirestoreUserRepository.ts` (Modify)
*   **Type / Scope**: Backend User Repository Port & Adapter
*   **Proposed Changes**: Update `VALID_ROLES` in `extractUserRoles` to include `'admin'`, map `status` (defaulting missing to `'active'`), add `tx?: TransactionContext` to `update`, and add `listStaffUsers(limit?: number)` (`roles array-contains-any ['agent', 'police']`). Keep `UserRepository` scoped to `users`.

#### 4. `functions/src/domain/repositories/pre-registration.repository.ts` & `functions/src/infrastructure/adapters/persistence/FirestorePreRegistrationRepository.ts` (Create)
*   **Type / Scope**: Backend Pre-Registration Repository Port & Adapter
*   **Proposed Changes**: Implement `getByEmail(normalizedEmail, tx?)`, `upsert(record, tx?)`, `delete(normalizedEmail, tx?)`, and `listAll()` against `pre_registrations/{normalizedEmail}`.

#### 5. `functions/src/application/usecases/shared/user-authorization.ts` (Modify)
*   **Type / Scope**: Backend Authorization Helper
*   **Proposed Changes**: Update `assertHasRole` to reject `user.status === 'disabled'` with `PERMISSION_DENIED` across all Cloud Functions.

#### 6. `functions/src/application/usecases/user/provision-user.ts` (Create) & `functions/src/application/usecases/user/set-user-role.ts` (Delete)
*   **Type / Scope**: Backend UseCase
*   **Proposed Changes**: Replace `SetUserRoleUseCase` with `ProvisionUserUseCase`: inside a Firestore transaction, return existing `users/{uid}` idempotently if present; otherwise require verified email, normalize it, check `pre_registrations/{normalizedEmail}`, create `users/{uid}` with `['agent', 'owner']`, `['police', 'owner']`, or `['owner']`, `email: normalizedEmail`, and `status: 'active'`, delete any claimed `pre_registrations` doc, write `USER_PROVISIONED` via `EnforcementAuditPort`, and return `{ ok: true, uid, roles, status }`.

#### 7. `functions/src/application/usecases/admin/` (`list-staff-users.ts`, `upsert-staff-member.ts`, `set-staff-status.ts`) (Create)
*   **Type / Scope**: Backend Admin UseCases
*   **Proposed Changes**: Implement admin-only staff management use cases guarded by `assertHasRole(actor, 'admin', ...)`, blocking `'admin'` target mutations and self-modification (`targetUid === actorUid`), resolving existing Auth users via `getAuth().getUserByEmail`, rejecting `disabled` users in `upsertStaffMember`, syncing Firebase Auth `disabled` + `revokeRefreshTokens` with `users/{uid}.status` (with Auth rollback on Firestore failure), and logging via `EnforcementAuditPort`.

#### 8. `functions/src/infrastructure/entry-points/user/provision-user.ts` (Create), `functions/src/infrastructure/entry-points/user/set-user-role.ts` (Delete), `functions/src/infrastructure/entry-points/admin/` (Create), `functions/src/infrastructure/entry-points/index.ts` (Modify), `functions/src/infrastructure/entry-points/endpoints.ts` (Modify), `functions/src/index.ts` (Modify)
*   **Type / Scope**: Backend DI Root & Cloud Function Entry Points
*   **Proposed Changes**: Wire `preRegistrationRepository` in `entry-points/index.ts`. Expose `provisionUser`, `listStaffUsers`, `upsertStaffMember`, and `setStaffAccountStatus` (`onCall`, `region: 'europe-west3'`, `enforceAppCheck: true`) in `endpoints.ts`, and remove `setUserRole`.

#### 9. `functions/migrations/v6__user_status_active.ts` (Create)
*   **Type / Scope**: `fireway` Database Migration
*   **Proposed Changes**: Backfill `status: 'active'` on existing `users` documents using 500-operation Firestore batches.

#### 10. `firestore.rules` (Modify)
*   **Type / Scope**: Security Rules
*   **Proposed Changes**: Add `isActiveUser(userData)` (`userData.get('status', 'active') != 'disabled'`) inside `hasRole(role)`, restrict `users/{userId}` reads to `request.auth.uid == userId || hasRole('admin') || hasRole('police')`, and add `match /pre_registrations/{email} { allow read, write: if false; }`.

#### 11. `front/app/utils/roles.ts`, `front/app/components/AppHeader.vue`, & `front/app/pages/select-role.vue` (Modify)
*   **Type / Scope**: Frontend Role Contract, Header, & Workspace Picker
*   **Proposed Changes**: Add `'admin'` to `UserRole`, `VALID_ROLES`, and `AppHeader.vue` `roleConfig`. Keep `select-role.vue` `roleDefinitions` typed as `Exclude<UserRole, 'admin'>`.

#### 12. `front/app/middleware/role.global.ts` & `front/app/pages/onboarding.vue` (Modify / Delete)
*   **Type / Scope**: Frontend Routing Middleware & Page Removal
*   **Proposed Changes**: Delete `onboarding.vue`. In `role.global.ts`, add `admin: '/admin'` to `rolePaths`; if `!userDoc.exists()`, invoke `provisionUser` and route using its returned `{ roles, status }` (with error fallback on failure); if `status === 'disabled'`, sign out and route to `/login`.

#### 13. `front/app/stores/auth.ts`, `front/app/stores/user.ts`, & `front/app/layouts/default.vue` (Modify)
*   **Type / Scope**: Frontend State & Session Revocation Watcher
*   **Proposed Changes**: Handle `auth/user-disabled` in `auth.ts`; remove `setRole` from `user.ts`; add a reactive `userProfile` watcher in `default.vue` (guarded by `Boolean(authStore.currentUser && userStore.userProfile)`) that signs out disabled sessions and opens an explanatory `UModal` + redirects to `/owner` when `route.meta.role` (`'agent' | 'police'`) is revoked mid-session.

#### 14. `front/app/pages/admin/index.vue` & `front/app/components/organisms/` (`AdminStaffModal.vue`, `AdminStaffStatusModal.vue`) (Create)
*   **Type / Scope**: Frontend Admin UI (Nuxt UI)
*   **Proposed Changes**: Build `/admin` (`definePageMeta({ role: 'admin', title: 'Admin' })`) with a Nuxt UI `UTable` of active and pending `agent` and `police` accounts, filter pills (`All`, `Agent`, `Police`, `Pending`, `Disabled`), search input, Add/Edit Staff modal (`email`, `role: 'agent' | 'police' | 'owner'`), and Disable/Enable confirmation modal.

#### 15. `front/i18n/locales/en.json`, `front/i18n/locales/fr.json`, `front/i18n/locales/ar.json` (Modify)
*   **Type / Scope**: Localization
*   **Proposed Changes**: Add translation keys for `/admin` table columns, filters, modals, `roles.admin`, revocation modal, and disabled-account errors; remove obsolete `onboarding.*` keys.

#### 16. Backend & Security Rules Tests (`functions/tests/unit/provision-user.test.ts`, `functions/tests/unit/admin-staff.test.ts`, `functions/tests/emulator/admin-staff.rules.test.ts`) (Create)
*   **Type / Scope**: Automated Tests
*   **Proposed Changes**: Add unit tests for `ProvisionUserUseCase`, `UpsertStaffMemberUseCase`, `SetStaffAccountStatusUseCase` (including peer-admin, self-lockout, and disabled-account guards), `assertHasRole` disabled rejection, and emulator tests for `firestore.rules` read/disabled checks.

### Verification Plan

*   **Compilation/Build**: `pnpm --filter functions build` and `pnpm --filter front build`
*   **Unit Tests**: `pnpm --filter functions test:unit`
*   **Emulator Integration**: `pnpm --filter functions test:emulator`
*   **Static Analysis & Linting**: `pnpm --filter functions lint` and `pnpm --filter front lint`

--------------------------------------------------------------------------------

*Drafted with EGM*
