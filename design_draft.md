# Cross-Role Staging E2E Suite (park-alert-staging)

* **Author:** BrahimMasmoudi
* **Status:** Draft
* **Date:** 2026-12-10

--------------------------------------------------------------------------------

## Overview

This design expands ParkAlert's live staging end-to-end (E2E) Cypress suite ([smoke.cy.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/e2e/smoke.cy.ts)) from a single smoke test into a cross-role verification suite covering all four application roles (`owner`, `agent`, `police`, and `admin`) on `https://park-alert-staging.web.app/`.

While existing Vitest suites test frontend utilities (`front/tests/`) and Cloud Function use cases (`functions/tests/`) in isolation, they do not verify that the static Nuxt 4 client, Firebase Authentication, Firestore security rules, Storage uploads, and deployed Cloud Functions work together across role boundaries. This suite tests the real handoffs between roles using ephemeral `e2e-<run_id>-*` accounts and deletes all created Auth, Firestore, and Storage data collection-by-collection after every run.

## The Problem

1. **Single-spec coverage gap:** `e2e/cypress/e2e/smoke.cy.ts` only checks HTTP security headers, public page rendering, and `/select-role` hydration for a single user. It never exercises vehicle registration, photo uploads, violation reporting, police triage, fine payments, disputes, or admin staff management.
2. **Untested cross-role handoffs:** Core ParkAlert workflows span multiple roles—an Owner registers a vehicle, Police approves it, an Agent submits a violation alert with photos, Police accepts or refuses the alert, and the Owner receives and acts on the resulting fine. Regressions in Firestore rules, Storage rules, Cloud Functions triggers, or role-guard redirects can break these handoffs without failing unit tests.
3. **Broken multi-role E2E foundations:**
   * `createEphemeralUser` in [cypress.config.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress.config.ts) writes a singular `role` string instead of the `roles` array and `status` field required by [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules).
   * Neither `cypress.config.ts` nor [cleanup.mjs](file:///Users/utilisateur/projects/ParkAlert/e2e/scripts/cleanup.mjs) configures `storageBucket`, preventing Admin SDK cleanup of uploaded photos and documents.
   * [cleanup.mjs](file:///Users/utilisateur/projects/ParkAlert/e2e/scripts/cleanup.mjs) (to be replaced with `e2e/scripts/cleanup.ts`) only deletes `users/{uid}` and the Auth user, leaving orphaned documents in `cars`, `reports`, `fines` (including the `receipt/summary` subcollection), `pre_registrations`, `police_audit_logs`, `enforcement_audit_logs`, and Storage.

## Goals

* **Cross-role staging E2E coverage:** Verify end-to-end workflows across `owner`, `agent`, `police`, and `admin` against live `park-alert-staging`, including multi-role switching.
* **Real file upload and mocked camera input:** Exercise `<input type="file" capture="environment">` using Cypress `cy.selectFile` with valid image/PDF fixtures, verifying client-side image compression and Staging Storage uploads for Owner Carte Grise documents (`< 10 MB`) and Agent violation photos (`< 1.5 MB`).
* **Strict per-run isolation:** Scope all ephemeral Auth users, emails, and license plates to `E2E_RUN_ID` so concurrent or repeated runs do not collide or modify real staging accounts.
* **Deterministic collection-by-collection cleanup:** Delete every created Auth user, Firestore document (including nested subcollections and server-only audit collections), and Storage object in `if: always()` teardown, backed by a 24-hour TTL sweep for hard-killed CI jobs.

## Non-Goals

* Testing physical camera hardware (`getUserMedia`) in headless Linux CI (ParkAlert uses `<input type="file" capture="environment">` and enforces `Permissions-Policy: camera=()`).
* Duplicating exhaustive form-validation or unit-level edge-case permutations already covered by `front/tests/` and `functions/tests/`.
* Running E2E tests against production (`my-park-alert`).

## Open Questions

* **Question 1:** Is `FIREBASE_APPCHECK_DEBUG_TOKEN` already configured in GitHub Actions staging secrets for callable Cloud Functions (`addCar`, `createReport`, `issueFine`, `payFine`, `disputeFine`, `upsertStaffMember`)?
* **Question 2:** Should `retries` in `e2e/cypress.config.ts` be set to `0` for sequential cross-role specs (relying on `cy.intercept` and deterministic state polling) or kept at `1` with per-attempt unique plate suffixes?

## Critical User Journeys (CUJs)

### CUJ 1: Owner Vehicle Registration & Police Approval
* **Given:** Ephemeral `owner` and `police` accounts exist for `E2E_RUN_ID` and a unique run-scoped license plate is generated.
* **When:** The Owner logs in, submits a new vehicle with a Carte Grise fixture file, and then the Police user logs in and approves the vehicle.
* **Then:** The uploaded Carte Grise is stored in Staging Storage, the vehicle transitions to approved status in Firestore, and the Owner sees the approved vehicle.

### CUJ 2: Agent Violation Alert -> Police Triage -> Owner Fine Lifecycle
* **Given:** An approved run-scoped vehicle owned by the ephemeral Owner, plus ephemeral `agent` and `police` accounts.
* **When:** The Agent submits two violation alerts with fixture photos (`cy.selectFile` + client compression). Police accepts the first alert (issuing a fine) and refuses/dismisses the second. The Owner logs in, views both outcomes, disputes or pays the issued fine, and Police resolves the dispute (when disputed).
* **Then:** Compressed photos upload to `reports/{agentId}/`, Police sees both alerts in the queue, `fines` and `fines/{fineId}/receipt/summary` are created on acceptance, the dismissed alert does not create a fine, and the Owner sees the updated fine/payment/dispute status.

### CUJ 3: Admin Staff Management & Multi-Role Switching
* **Given:** An ephemeral `admin` account and a synthetic `e2e-<run_id>-target` user account.
* **When:** The Admin searches for the synthetic target user, assigns multiple roles (e.g., `['agent', 'owner']`), toggles their status between `disabled` and `active`, and the target user logs in and switches active roles via `/select-role`.
* **Then:** Only synthetic `e2e-<run_id>-*` accounts are modified, disabled status blocks access, and active multi-role switching routes cleanly between role dashboards without stale redirects.

### CUJ 4: Targeted Staging Teardown (Per-Spec & Post-Run)
* **Given:** A Cypress run completes, fails, or is cancelled after creating staging records.
* **When:** Each spec's `after()` hook (`cy.task`) runs, and `e2e/scripts/cleanup.ts` runs in the `if: always()` CI step.
* **Then:** Only the Auth users, Storage objects (`reports/`, `carteGrise/`, `transfers/`), and Firestore documents (`users`, `pre_registrations`, `cars`, `reports`, `fines` including `receipt/summary`, `police_audit_logs`, `enforcement_audit_logs`) created for `E2E_RUN_ID`—plus any `isE2E: true` / `e2e-*` records older than 24 hours—are deleted.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Ephemeral Multi-Role Identity & Role Switching
* **User provisioning schema:** Update `createEphemeralUser` in [cypress.config.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress.config.ts) to accept `{ uid, email, roles, status }` (defaulting `status` to `'active'`) and write `{ uid, email, roles, status, isE2E: true, updatedAt }` to `users/{uid}` alongside custom claims. This aligns with `hasRoleInData` in [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules).
* **Run-scoped personas:** Each CI run provisions five isolated identities under `e2e-${E2E_RUN_ID}-*`: `owner`, `agent`, `police`, `admin`, and `target` (for admin role-assignment and multi-role switching tests).
* **Clean session handoff:** Add a Cypress custom command in [commands.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/support/commands.ts) that clears local/session storage and signs out any prior Firebase session before calling `cy.login(uid)` and navigating, preventing stale Pinia store state or role-middleware redirects across role switches.

### 2. Spec Decomposition & Cross-Role Flow

```mermaid
flowchart LR
  Smoke["smoke.cy.ts (Headers, /, /login, /select-role)"]
  OwnerReg["Owner: Register Car + Carte Grise (cy.selectFile)"] --> PoliceApprove["Police: Approve Car"]
  PoliceApprove --> AgentAlert["Agent: Submit 2 Alerts + Photo Compression"]
  AgentAlert --> PoliceTriage["Police: Accept #1 (Fine) & Dismiss #2"]
  PoliceTriage --> OwnerFine["Owner: View Fine/Dismissal, Dispute/Pay"]
  OwnerFine --> PoliceResolve["Police: Resolve Dispute"]
  Admin["admin-role-management.cy.ts (Staff CRUD + /select-role switch)"]
```

* **`smoke.cy.ts`:** Retains baseline HTTP security header, CSP, public route, and `/select-role` checks.
* **`vehicle-and-enforcement-handoff.cy.ts`:** Executes the Owner -> Police -> Agent -> Police -> Owner sequential workflow using a deterministic run-scoped license plate derived from `E2E_RUN_ID` and real image/PDF fixtures in `e2e/cypress/fixtures/`. Uses `retries: 0` (or per-attempt plate suffixes) so mid-flow retries do not collide with already-created plates or reports.
* **`admin-role-management.cy.ts`:** Exercises Admin staff search/upsert/status toggling strictly against `e2e-${E2E_RUN_ID}-target`, verifies disabled-user blocking, and tests multi-role switching via `/select-role`.

### 3. Targeted Per-Run & Storage Teardown (`cleanup.ts`)
* **TypeScript only (no `.mjs`):** Replace `e2e/scripts/cleanup.mjs` with `e2e/scripts/cleanup.ts` (executed natively by Node 24, matching `e2e/cypress.config.ts`) and share the cleanup logic with a `cy.task('cleanupRunData')` helper.
* **Both per-spec and post-run cleanup:**
  * **After each spec (`after()` hook):** Calls `cy.task('cleanupRunData')` so local runs and normal CI runs clean up their created records immediately after each spec.
  * **Before run & `if: always()` CI step (`e2e/scripts/cleanup.ts`):** Runs unconditionally after Cypress exits to catch any records left by a mid-test crash or timeout, and sweeps any `isE2E === true` / `e2e-*` records older than 24 hours from prior hard-killed jobs.
* **Strict non-destructive scope:** Cleanup NEVER wipes or truncates collections. Every deletion is filtered strictly to records created by the E2E run (matching `e2e-${E2E_RUN_ID}-*` UIDs, `e2e-${E2E_RUN_ID}-*@park-alert-staging.test` emails, and the run-scoped license plates) so existing staging data is untouched.
* **Admin Storage initialization:** Configure `storageBucket` (from `NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET` or `${serviceAccount.project_id}.firebasestorage.app`) in `initFirebaseAdmin()` inside both [cypress.config.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress.config.ts) and `e2e/scripts/cleanup.ts`.
* **Ordered document-by-document deletion:**
  1. Delete only Auth users whose `uid` starts with `e2e-${E2E_RUN_ID}`.
  2. Delete only `users/e2e-${E2E_RUN_ID}*` and `pre_registrations` docs matching `e2e-${E2E_RUN_ID}-*@park-alert-staging.test`.
  3. Query each collection (`cars`, `reports`, `fines`, `police_audit_logs`, `enforcement_audit_logs`) strictly by the run's `uid`s and normalized run-scoped plates, and delete only those matched documents one by one (using `admin.firestore().recursiveDelete(docRef)` on matched `fines` docs so nested `receipt/summary` subcollections are removed).
  4. Delete only Storage objects under the run-scoped prefixes `reports/e2e-${E2E_RUN_ID}-*`, `carteGrise/e2e-${E2E_RUN_ID}-*`, and `transfers/e2e-${E2E_RUN_ID}-*`.
  5. Run the 24-hour TTL sweep filtered strictly to `isE2E === true` (or `e2e-*` UID/prefix) records.

### 4. Server-Only Verification & Failure Diagnostics
* Keep [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules) and [storage.rules](file:///Users/utilisateur/projects/ParkAlert/storage.rules) strict; add read-only `cy.task` helpers using `firebase-admin` when assertions need to inspect server-only collections (`enforcement_audit_logs`, `pre_registrations`).
* Intercept Cloud Function HTTP requests (`cy.intercept`) and log created resource IDs (`carId`, `reportId`, `fineId`) via `cy.log` so CI screenshots and logs pinpoint backend failures.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Single-Role Isolated Cypress Specs With Mocked Firestore/Functions
* **Pros:** Faster test execution, zero staging data pollution, and no multi-user identity switching inside a single spec.
* **Cons:** Misses cross-role state transitions (Agent alert -> Police triage -> Owner fine/dispute/payment) and skips real Cloud Functions, Firestore rules, and Storage upload behavior.
* **Reason for Rejection:** Rejected by author: cross-role handoffs and live Firebase integration are the primary gaps not covered by existing Vitest suites.

### Alternative B: Client-Side Teardown in Cypress `after()` / `afterEach()` Hooks Only
* **Pros:** Requires no external CI cleanup script or `firebase-admin` TTL sweep.
* **Cons:** Crashed, timed-out, or cancelled CI runs skip Cypress `after()` hooks, and `storage.rules` (`allow update, delete: if false` on `reports/`) plus `firestore.rules` (server-only audit logs) block client-side deletion.
* **Reason for Rejection:** Rejected by author: client hooks cannot delete immutable Storage objects or server-only collections and do not run when CI aborts mid-spec.

### Alternative C: Emulator-Only E2E Instead of Live Staging
* **Pros:** Full per-PR isolation with zero staging data risk or cleanup complexity.
* **Cons:** Does not validate the deployed `park-alert-staging` Hosting build, live Cloud Functions, App Check behavior, or `fireway` migrations.
* **Reason for Rejection:** Rejected by author: tests must validate the live `park-alert-staging` environment after deployment.

--------------------------------------------------------------------------------

## Non-Functional Requirements

* **Staging Data Isolation & Hygiene:** All test identities (`e2e-<run_id>-*`), emails (`@park-alert-staging.test`), and license plates are scoped to `E2E_RUN_ID`. Cleanup deletes only matched run records (never whole collections), backed by a 24-hour TTL sweep for `isE2E === true` / `e2e-*` leftovers.
* **Security Rules Integrity:** [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules) and [storage.rules](file:///Users/utilisateur/projects/ParkAlert/storage.rules) remain unchanged; privileged teardown and server-only audit reads run exclusively through `firebase-admin` in Node.
* **Concurrency:** PR workflows continue using the `park-alert-staging` concurrency group (`cancel-in-progress: false`) so concurrent PRs do not overwrite staging mid-E2E.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify/Delete

#### 1. `e2e/scripts/cleanup.mjs` (Delete)
* **Type / Scope:** Teardown Script
* **Proposed Changes:** Remove the `.mjs` cleanup script to keep all `e2e` Node tooling in TypeScript.

#### 2. `e2e/scripts/run-cleanup.ts` (Create)
* **Type / Scope:** Shared Teardown Module (`firebase-admin`)
* **Proposed Changes:** Initialize `firebase-admin` in memory with `storageBucket` (`NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET` or `${project_id}.firebasestorage.app`). Export `cleanupRunData({ runId, plates })` and `sweepStaleE2E({ maxAgeHours })`. Both functions strictly query and delete only records matching `e2e-${runId}-*` UIDs, `@park-alert-staging.test` emails, run-scoped plates, or `isE2E === true` (never wiping collections):
  1. Auth users matching `e2e-${runId}*`.
  2. `users` and `pre_registrations` docs matching `e2e-${runId}*`.
  3. Matched docs in `cars`, `reports`, `fines` (using `recursiveDelete` for `receipt/summary`), `police_audit_logs`, and `enforcement_audit_logs`.
  4. Storage objects under `reports/e2e-${runId}-*`, `carteGrise/e2e-${runId}-*`, and `transfers/e2e-${runId}-*`.

#### 3. `e2e/scripts/cleanup.ts` (Create)
* **Type / Scope:** CI Teardown CLI Entry Point
* **Proposed Changes:** Read `E2E_RUN_ID` and `FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING`, invoke `cleanupRunData` for `E2E_RUN_ID`, and run `sweepStaleE2E({ maxAgeHours: 24 })`.

#### 4. `e2e/package.json` (Modify)
* **Type / Scope:** Package Scripts
* **Proposed Changes:** Update `"cleanup"` script from `"node scripts/cleanup.mjs"` to `"node scripts/cleanup.ts"`.

#### 5. `e2e/cypress.config.ts` (Modify)
* **Type / Scope:** Cypress & `cypress-firebase` Plugin Config
* **Proposed Changes:** Add `storageBucket` to `initFirebaseAdmin()`. Update `createEphemeralUser` task signature to `{ uid: string; email: string; roles: string[]; status?: 'active' | 'disabled' }` writing `{ uid, email, roles, status, isE2E: true, updatedAt }` to `users/{uid}` and matching custom claims. Register `cleanupRunData` (delegating to `e2e/scripts/run-cleanup.ts`) and `readServerCollection` (read-only Admin SDK query for server-only audit assertions) tasks.

#### 6. `e2e/cypress/support/commands.ts` (Modify)
* **Type / Scope:** Cypress Custom Commands
* **Proposed Changes:** Add `cy.switchRoleUser(uid)` to clear local/session storage and sign out any active Firebase session before calling `cy.login(uid)`, and `cy.generateRunPlate(suffix)` to produce deterministic run-scoped license plates from `E2E_RUN_ID`.

#### 7. `e2e/cypress/fixtures/violation-sample.jpg` & `e2e/cypress/fixtures/carte-grise-sample.jpg` (Create)
* **Type / Scope:** Test Fixtures
* **Proposed Changes:** Add valid lightweight JPEG fixtures (`< 1.5 MB`) so `cy.selectFile` exercises client-side compression and Staging Storage uploads.

#### 8. `e2e/cypress/e2e/vehicle-and-enforcement-handoff.cy.ts` (Create)
* **Type / Scope:** Cross-Role E2E Spec (`retries: 0`)
* **Proposed Changes:** Provision `e2e-${runId}-owner`, `e2e-${runId}-agent`, and `e2e-${runId}-police`. Verify: Owner registers car + Carte Grise (`cy.selectFile`) -> Police approves car -> Agent submits two violation reports with compressed photo (`cy.selectFile`) -> Police accepts report #1 (fine issued) and dismisses report #2 -> Owner verifies fine and dismissal, disputes/pays fine -> Police resolves dispute -> `after()` calls `cy.task('cleanupRunData')`.

#### 9. `e2e/cypress/e2e/admin-role-management.cy.ts` (Create)
* **Type / Scope:** Cross-Role E2E Spec (`retries: 0`)
* **Proposed Changes:** Provision `e2e-${runId}-admin` and `e2e-${runId}-target`. Verify: Admin searches `e2e-${runId}-target`, assigns `['agent', 'owner']`, toggles `disabled`/`active`, confirms disabled access is blocked, and `target` switches roles cleanly via `/select-role` -> `after()` calls `cy.task('cleanupRunData')`.

#### 10. `.github/workflows/firebase-hosting-pull-request.yml` (Modify)
* **Type / Scope:** CI Workflow
* **Proposed Changes:** Ensure `NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET` and `FIREBASE_APPCHECK_DEBUG_TOKEN` are passed to both the `e2e` and `cleanup` steps.

### Verification Plan

* **Static Analysis & Type Check:** Run TypeScript type checking in `e2e/` (`pnpm tsc --noEmit`).
* **E2E Execution (Staging):** Run `E2E_RUN_ID=<id> pnpm cypress run` in `e2e/` against `https://park-alert-staging.web.app/` and confirm all 3 specs (`smoke.cy.ts`, `vehicle-and-enforcement-handoff.cy.ts`, `admin-role-management.cy.ts`) pass.
* **Teardown Verification:** Run `E2E_RUN_ID=<id> pnpm cleanup` in `e2e/` and confirm zero remaining Auth users, Firestore docs (including `fines/*/receipt/summary`), or Storage objects for `e2e-<id>-*`.

--------------------------------------------------------------------------------

*Drafted with EGM*
