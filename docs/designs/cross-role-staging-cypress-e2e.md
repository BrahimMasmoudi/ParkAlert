# Cross-Role Staging E2E Suite (park-alert-staging)

* **Author:** BrahimMasmoudi
* **Status:** Proposed
* **Date:** 2026-12-10

--------------------------------------------------------------------------------

## Overview

This design expands ParkAlert's live staging end-to-end (E2E) Cypress suite ([smoke.cy.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/e2e/smoke.cy.ts)) from a single smoke test into a cross-role verification suite covering all four application roles (`owner`, `agent`, `police`, and `admin`) on `https://park-alert-staging.web.app/`.

While existing Vitest suites test frontend utilities (`front/tests/`) and Cloud Function use cases (`functions/tests/`) in isolation, they do not verify that the static Nuxt 4 client, Firebase Authentication, Firestore security rules, Storage uploads, and deployed Cloud Functions work together across role boundaries. This suite tests the real handoffs between roles using ephemeral `e2e-<run_id>*` accounts and deletes only the Auth, Firestore, and Storage data it creates after every run.

--------------------------------------------------------------------------------

## The Problem

1. **Single-spec coverage gap:** [smoke.cy.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/e2e/smoke.cy.ts) only checks HTTP security headers, public page rendering, and `/select-role` hydration for a single user. It never exercises vehicle registration, photo uploads, violation reporting, police triage, fine payments, disputes, or admin staff management.
2. **Untested cross-role handoffs:** Core ParkAlert workflows span multiple roles—an Owner registers a vehicle, Police approves it, an Agent submits a violation alert with photos, Police accepts or refuses the alert, and the Owner receives and acts on the resulting fine. Regressions in Firestore rules, Storage rules, Cloud Functions triggers, or role-guard redirects can break these handoffs without failing unit tests.
3. **Broken multi-role E2E foundations:**
   * `createEphemeralUser` in [cypress.config.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress.config.ts) writes a singular `role` string instead of the `roles` array and `status` field checked by `hasAnyRole` in [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules).
   * Neither [cypress.config.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress.config.ts) nor [cleanup.mjs](file:///Users/utilisateur/projects/ParkAlert/e2e/scripts/cleanup.mjs) configures `storageBucket`, preventing Admin SDK cleanup of uploaded photos and documents.
   * [cleanup.mjs](file:///Users/utilisateur/projects/ParkAlert/e2e/scripts/cleanup.mjs) (to be replaced with `e2e/scripts/cleanup.ts`) only deletes `users/{uid}` and the Auth user, leaving orphaned documents in `cars`, `reports`, `fines` (including the `receipt/summary` subcollection), `pre_registrations` (staff email pre-registrations), `police_audit_logs`, `enforcement_audit_logs`, and Storage.

--------------------------------------------------------------------------------

## Goals

* **Cross-role staging E2E coverage:** Verify end-to-end workflows across `owner`, `agent`, `police`, and `admin` against live `park-alert-staging`, including multi-role switching.
* **Real file upload and fixture file selection:** Exercise `<input type="file" capture="environment">` using Cypress `cy.selectFile` with valid `.jpg` fixtures, verifying client-side image compression and Staging Storage uploads for Owner Carte Grise (vehicle registration document) uploads (`< 10 MB`) and Agent violation photos (`< 1.5 MB`).
* **Strict per-run isolation:** Scope all ephemeral Auth users, emails, and deterministic SIV license plates to `E2E_RUN_ID` (defaulting to `local-${Date.now()}` locally) so concurrent or repeated runs do not collide or modify real staging accounts.
* **Targeted per-run cleanup:** Delete only the Auth users, Firestore documents (including nested subcollections and server-only audit entries), and Storage objects created by the E2E run—both after each spec and in the `if: always()` CI step, backed by a 24-hour TTL sweep for hard-killed CI jobs.

--------------------------------------------------------------------------------

## Non-Goals

* Testing physical camera hardware (`getUserMedia`) in headless Linux CI (ParkAlert uses `<input type="file" capture="environment">` and enforces `Permissions-Policy: camera=()`).
* Duplicating exhaustive form-validation or unit-level edge-case permutations already covered by `front/tests/` and `functions/tests/`.
* Running E2E tests against production (`my-park-alert`).

--------------------------------------------------------------------------------

## Critical User Journeys (CUJs)

### CUJ 1: Owner Vehicle Registration & Police Approval

* **Given:** Ephemeral `owner` and `police` accounts exist for `E2E_RUN_ID` and a unique run-scoped French SIV license plate is generated.
* **When:** The Owner logs in, submits a new vehicle with a `.jpg` Carte Grise fixture file, and then the Police user logs in and approves the vehicle.
* **Then:** The uploaded Carte Grise is stored in Staging Storage, the vehicle transitions to approved status in Firestore, and the Owner sees the approved vehicle.

### CUJ 2: Agent Violation Alert -> Police Triage -> Owner Fine Lifecycle

* **Given:** An approved run-scoped vehicle owned by the ephemeral Owner, plus ephemeral `agent` and `police` accounts.
* **When:** The Agent submits two violation alerts with two `.jpg` fixture photos (`#photo-input-context` and `#photo-input-plate`) and stubbed geolocation. Police accepts the first alert (issuing a fine) and refuses/dismisses the second. The Agent verifies the dismissed report status, while the Owner verifies the issued fine (and absence of a second fine), disputes the fine, Police resolves the dispute, and the Owner pays the fine.
* **Then:** Compressed photos upload to `reports/{agentId}/`, Police sees both alerts in the queue, `fines` and `fines/{fineId}/receipt/summary` are created on acceptance, the dismissed alert is visible to Agent/Police without creating a fine, and the Owner sees the updated dispute and payment status.

### CUJ 3: Admin Staff Management & Multi-Role Switching

* **Given:** An ephemeral `admin` account and a synthetic `e2e-<run_id>-target` user account initialized with `['owner']`.
* **When:** The Admin searches for the synthetic target user, assigns the `agent` staff role (resulting in `['agent', 'owner']`), toggles their status to `disabled` (verifying `auth/user-disabled` blocks login) and back to `active`, and the target user logs in and switches active roles via `/select-role`.
* **Then:** Only synthetic `e2e-<run_id>*` accounts are modified, disabled status blocks authentication, and active multi-role switching routes cleanly between role dashboards without stale redirects.

### CUJ 4: Targeted Staging Teardown (Per-Spec & Post-Run)

* **Given:** A Cypress run completes, fails, or is cancelled after creating staging records.
* **When:** Each spec's `after()` hook (`cy.task`) runs, and `e2e/scripts/cleanup.ts` runs in the `if: always()` CI step.
* **Then:** Only the Auth users, Storage objects (`reports/`, `carteGrise/`), and Firestore documents (`users`, `pre_registrations`, `cars`, `reports`, `fines` including `receipt/summary`, `police_audit_logs`, `enforcement_audit_logs`) created for `E2E_RUN_ID`—plus any stale `e2e-*` user runs older than 24 hours—are deleted.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Ephemeral Multi-Role Identity & Role Switching

* **User provisioning schema:** Update `createEphemeralUser` in [cypress.config.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress.config.ts) to accept `{ uid: string; email: string; roles?: string[]; status?: 'active' | 'disabled' }` (defaulting `status` to `'active'`). Always write `uid`, `email`, `name: 'E2E ' + uid`, `status`, `isE2E: true`, and `updatedAt` to `users/{uid}` (overwriting `roles`/`status` even if the Auth user already exists). Only write `roles` to `users/{uid}` and custom claims (`{ roles }`) when `roles` is provided, preserving [smoke.cy.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/e2e/smoke.cy.ts) which tests `/select-role` without triggering `role.global.ts`'s single-role redirect (`hasAnyRole` in [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules)).
* **Run-scoped personas:** Each CI run provisions five isolated identities under `e2e-${E2E_RUN_ID}-*`: `owner`, `agent`, `police`, `admin`, and `target` (plus `e2e-${E2E_RUN_ID}` for `smoke.cy.ts`). When `E2E_RUN_ID` is unset locally, default to `local-${Date.now()}` to avoid developer collisions.
* **Clean session handoff & App Check:** Add `cy.switchRoleUser(uid)` in [commands.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/support/commands.ts) to clear `localStorage`, `sessionStorage`, and Firebase v11's IndexedDB database (`firebaseLocalStorageDb`) on the app origin, sign out any active Firebase session, call `cy.login(uid)`, and assert the hydrated UID matches `uid`. Browser App Check injection is already handled by `Cypress.on('window:before:load')` in [e2e.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/support/e2e.ts#L17-L21).

### 2. Spec Decomposition & Cross-Role Flow

```mermaid
flowchart LR
  Smoke["smoke.cy.ts (Headers, /, /login, /select-role)"]
  subgraph Handoff["vehicle-and-enforcement-handoff.cy.ts"]
    OwnerReg["Owner: Register Car + Carte Grise (.jpg)"] --> PoliceApprove["Police: Approve Car"]
    PoliceApprove --> AgentAlert["Agent: Submit 2 Alerts + 2 Photos + Geo"]
    AgentAlert --> PoliceTriage["Police: Accept #1 (Fine) & Dismiss #2"]
    PoliceTriage --> AgentCheck["Agent: Verify Dismissed Report"]
    AgentCheck --> OwnerDispute["Owner: View Fine & Dispute"]
    OwnerDispute --> PoliceResolve["Police: Resolve Dispute"]
    PoliceResolve --> OwnerPay["Owner: Pay Fine"]
  end
  Admin["admin-role-management.cy.ts (Staff CRUD + /select-role switch)"]
```

* **`smoke.cy.ts`:** Retains baseline HTTP security header, CSP, public route, and `/select-role` checks.
* **`vehicle-and-enforcement-handoff.cy.ts`:** Executes the sequential cross-role workflow with suite-level `{ retries: 0 }` (preventing mid-flow plate/report retry collisions) and a plain TypeScript helper `generateRunPlate(runId, suffix)` that deterministically maps `E2E_RUN_ID` into a valid French SIV plate (`^[A-Z]{2}\d{3}[A-Z]{2}$`).
* **`admin-role-management.cy.ts`:** Executes Admin staff search, `upsertStaffMember` (`role: 'agent'`), status toggle (`disabled` -> `auth/user-disabled` check -> `active`), and `/select-role` multi-role switching strictly against `e2e-${E2E_RUN_ID}-target`, with `{ retries: 0 }`.

### 3. Targeted Per-Run & Storage Teardown (`cleanup.ts`)

* **Single TypeScript module (Node 24):** Replace [cleanup.mjs](file:///Users/utilisateur/projects/ParkAlert/e2e/scripts/cleanup.mjs) with a single `e2e/scripts/cleanup.ts` executed natively by Node 24 (`"node scripts/cleanup.ts"`), exporting `cleanupRunData` and `sweepStaleE2E` for shared use by `cy.task('cleanupRunData')` and the CI CLI entry point. Update `e2e/tsconfig.json` to include `scripts/**/*.ts` with `allowImportingTsExtensions: true` and `noEmit: true`.
* **Dual-phase execution:** Each spec's `after()` hook calls `cy.task('cleanupRunData')` for immediate per-spec cleanup, and `pnpm cleanup` runs in the `if: always()` CI step after Cypress exits to catch records from crashed or timed-out runs.
* **Strict non-destructive scope:** Cleanup never wipes or truncates collections. Every deletion is filtered strictly to records matching `e2e-${E2E_RUN_ID}` (with or without a trailing hyphen, covering `smoke.cy.ts` and multi-role personas), `e2e-${E2E_RUN_ID}*@park-alert-staging.test`, and the run's normalized SIV plates.
* **Admin Storage initialization:** Configure `storageBucket` (from `NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET` or `${serviceAccount.project_id}.firebasestorage.app`) in `initFirebaseAdmin()` inside both [cypress.config.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress.config.ts) and `e2e/scripts/cleanup.ts`.
* **Ordered document-by-document deletion:**
  1. List Auth users matching prefix `e2e-${E2E_RUN_ID}` and delete them after domain cleanup.
  2. Query `cars` (`where('ownerId', 'in', uids)`), `reports` (`where('agentId', 'in', uids)` and `where('plateNumberNormalized', 'in', plates)`), `fines` (`ownerId`, `agentId`, `plateNumberNormalized`, using `admin.firestore().recursiveDelete(docRef)` to remove nested `receipt/summary` subcollections), `police_audit_logs` (`actorId`, `targetId`), `enforcement_audit_logs` (`actorId`, `ownerId`), and `pre_registrations` (`e2e-${E2E_RUN_ID}*@park-alert-staging.test`), batching `in` queries in chunks of 30.
  3. Delete Storage objects under `reports/e2e-${E2E_RUN_ID}*` and `carteGrise/e2e-${E2E_RUN_ID}*`.
  4. Delete `users/e2e-${E2E_RUN_ID}*` documents and Auth users.
  5. **24-hour TTL sweep:** Query stale `users` (`isE2E == true` filtered in memory by `updatedAt < cutoff`) and Auth users (`uid.startsWith('e2e-')` with `creationTime < cutoff`) first, cascade-delete their domain docs and Storage prefixes, then delete the stale `users` and Auth records.

### 4. Failure Diagnostics

* Intercept Cloud Function HTTP requests (`cy.intercept`) and log created resource IDs (`carId`, `reportId`, `fineId`, `plate`) via `cy.log` so CI screenshots and logs pinpoint backend failures without relaxing [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules) or [storage.rules](file:///Users/utilisateur/projects/ParkAlert/storage.rules).

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Single-Role Isolated Cypress Specs With Mocked Firestore/Functions

* **Pros:** Faster test execution, zero staging data pollution, and no multi-user identity switching inside a single spec.
* **Cons:** Misses cross-role state transitions (Agent alert -> Police triage -> Owner fine/dispute/payment) and skips real Cloud Functions, Firestore rules, and Storage upload behavior.
* **Reason for Rejection:** Cross-role handoffs and live Firebase integration are the primary gaps not covered by existing Vitest suites.

### Alternative B: Client-Side Teardown in Cypress `after()` / `afterEach()` Hooks Only

* **Pros:** Requires no external CI cleanup script or `firebase-admin` TTL sweep.
* **Cons:** Crashed, timed-out, or cancelled CI runs skip Cypress `after()` hooks, and [storage.rules](file:///Users/utilisateur/projects/ParkAlert/storage.rules) (`allow update, delete: if false` on `reports/`) plus [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules) (server-only audit logs) block client-side deletion.
* **Reason for Rejection:** Client hooks cannot delete immutable Storage objects or server-only collections and do not run when CI aborts mid-spec.

### Alternative C: Emulator-Only E2E Instead of Live Staging

* **Pros:** Full per-PR isolation with zero staging data risk or cleanup complexity.
* **Cons:** Does not validate the deployed `park-alert-staging` Hosting build, live Cloud Functions, App Check behavior, or `fireway` (Firestore schema migration tool) migrations.
* **Reason for Rejection:** Tests must validate the live `park-alert-staging` environment after deployment.

--------------------------------------------------------------------------------

## Non-Functional Requirements

* **Runtime Prerequisite:** Node 24 is required in CI and local `e2e/` runs for native TypeScript execution of `scripts/cleanup.ts`.
* **Staging Data Isolation & Hygiene:** All test identities (`e2e-<run_id>*`), emails (`@park-alert-staging.test`), and SIV plates are scoped to `E2E_RUN_ID`. Cleanup deletes only matched run records (never whole collections), backed by a 24-hour user-cascaded TTL sweep.
* **Security Rules Integrity:** [firestore.rules](file:///Users/utilisateur/projects/ParkAlert/firestore.rules) and [storage.rules](file:///Users/utilisateur/projects/ParkAlert/storage.rules) remain unchanged; privileged teardown runs exclusively through `firebase-admin` in Node.
* **Concurrency:** PR workflows continue using the `park-alert-staging` concurrency group (`cancel-in-progress: false`) so concurrent PRs do not overwrite staging mid-E2E.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify/Delete

#### 1. `e2e/scripts/cleanup.mjs` (Delete)

* **Type / Scope:** Legacy Teardown Script
* **Proposed Changes:** Remove the `.mjs` cleanup script to keep all `e2e` Node tooling in TypeScript.

#### 2. `e2e/scripts/cleanup.ts` (Create)

* **Type / Scope:** Shared Teardown Module & CLI Entry Point (`firebase-admin`, erasable TypeScript syntax)
* **Proposed Changes:** Initialize `firebase-admin` in memory with `storageBucket` (`NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET` or `${project_id}.firebasestorage.app`). Export `cleanupRunData({ runId, plates })` and `sweepStaleE2E({ maxAgeHours })` using prefix `e2e-${runId}`, batched `in` queries (size 30) across `cars` (`ownerId`), `reports` (`agentId`, `plateNumberNormalized`), `fines` (`ownerId`, `agentId`, `plateNumberNormalized` + `recursiveDelete` for `receipt/summary`), `police_audit_logs` (`actorId`, `targetId`), `enforcement_audit_logs` (`actorId`, `ownerId`), `pre_registrations` (`e2e-${runId}*@park-alert-staging.test`), `users`, Storage prefixes (`reports/e2e-${runId}*`, `carteGrise/e2e-${runId}*`), and Auth users. Guard CLI execution (`import.meta.url`) so `pnpm cleanup` runs `cleanupRunData` + `sweepStaleE2E({ maxAgeHours: 24 })`.

#### 3. `e2e/package.json` & `e2e/tsconfig.json` (Modify)

* **Type / Scope:** Package Scripts & TypeScript Config
* **Proposed Changes:** Update `"cleanup"` in `e2e/package.json` to `"node scripts/cleanup.ts"`. In `e2e/tsconfig.json`, add `"scripts/**/*.ts"` to `"include"` and enable `"allowImportingTsExtensions": true` and `"noEmit": true`.

#### 4. `e2e/cypress.config.ts` (Modify)

* **Type / Scope:** Cypress & `cypress-firebase` Plugin Config
* **Proposed Changes:** Default `E2E_RUN_ID` to `local-${Date.now()}` when unset. Add `storageBucket` to `initFirebaseAdmin()`. Update `createEphemeralUser` task signature to `{ uid: string; email: string; roles?: string[]; status?: 'active' | 'disabled' }` writing `uid`, `email`, `name`, `status` (default `'active'`), `isE2E: true`, `updatedAt` (and `roles` + `{ roles }` custom claims only when `roles` is provided). Register `cleanupRunData` task delegating to `./scripts/cleanup.ts`.

#### 5. `e2e/cypress/support/commands.ts` & `e2e/cypress/support/e2e.ts` (Modify / Reuse)

* **Type / Scope:** Cypress Custom Commands & Helpers
* **Proposed Changes:** Add `cy.switchRoleUser(uid)` with `Cypress.Chainable` TypeScript declarations to clear `localStorage`, `sessionStorage`, and IndexedDB `firebaseLocalStorageDb`, sign out active Firebase sessions, call `cy.login(uid)`, and assert the hydrated UID. Export a plain TypeScript helper `generateRunPlate(runId, suffix)` producing a valid French SIV plate (`^[A-Z]{2}\d{3}[A-Z]{2}$`). Reuse existing `FIREBASE_APPCHECK_DEBUG_TOKEN` `window:before:load` injection in [e2e.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/support/e2e.ts#L17-L21).

#### 6. `e2e/cypress/fixtures/violation-sample.jpg` & `e2e/cypress/fixtures/carte-grise-sample.jpg` (Create)

* **Type / Scope:** Test Fixtures
* **Proposed Changes:** Add valid lightweight `.jpg` fixtures (`< 1.5 MB`) so `cy.selectFile` exercises client-side compression and Staging Storage uploads.

#### 7. `e2e/cypress/e2e/vehicle-and-enforcement-handoff.cy.ts` (Create)

* **Type / Scope:** Cross-Role E2E Spec (`{ retries: 0 }`)
* **Proposed Changes:** Provision `e2e-${runId}-owner`, `e2e-${runId}-agent`, and `e2e-${runId}-police` and generate a deterministic SIV plate via `generateRunPlate`. Verify: Owner registers car + `.jpg` Carte Grise -> Police approves car -> Agent submits two violation reports with two `.jpg` photos (`#photo-input-context`, `#photo-input-plate`) and stubbed geolocation -> Police accepts report #1 (fine issued) and dismisses report #2 -> Agent verifies dismissed report #2 -> Owner verifies fine #1 (and no second fine) and disputes it -> Police resolves dispute -> Owner pays fine -> `after()` calls `cy.task('cleanupRunData')`.

#### 8. `e2e/cypress/e2e/admin-role-management.cy.ts` (Create)

* **Type / Scope:** Cross-Role E2E Spec (`{ retries: 0 }`)
* **Proposed Changes:** Provision `e2e-${runId}-admin` and `e2e-${runId}-target` (`roles: ['owner']`). Verify: Admin searches `e2e-${runId}-target`, assigns `agent` via `upsertStaffMember` (resulting in `['agent', 'owner']`), toggles status to `disabled` (verifying `auth/user-disabled` rejection on login) and back to `active`, and `target` switches roles cleanly via `/select-role` -> `after()` calls `cy.task('cleanupRunData')`.

#### 9. `.github/workflows/firebase-hosting-pull-request.yml` (Modify)

* **Type / Scope:** CI Workflow
* **Proposed Changes:** Pass `NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET: ${{ secrets.FIREBASE_STORAGE_BUCKET }}` to both the `e2e` and `cleanup` steps.

### Verification Plan

* **Static Analysis & Type Check:** Run `pnpm typecheck` (`tsc --noEmit`) in `e2e/`.
* **E2E Execution (Staging):** Run `E2E_RUN_ID=<id> pnpm test:e2e` (`cypress run`) in `e2e/` against `https://park-alert-staging.web.app/` and confirm all 3 specs (`smoke.cy.ts`, `vehicle-and-enforcement-handoff.cy.ts`, `admin-role-management.cy.ts`) pass.
* **Teardown Verification:** Run `E2E_RUN_ID=<id> pnpm cleanup` in `e2e/` and confirm zero remaining Auth users, Firestore docs (including `fines/*/receipt/summary`), or Storage objects for `e2e-<id>*`.

--------------------------------------------------------------------------------

*Drafted with EGM*
