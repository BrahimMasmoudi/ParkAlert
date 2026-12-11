# Cross-Role Staging E2E Suite (park-alert-staging)

* **Author:** BrahimMasmoudi
* **Date:** 2026-12-10

## Overview

This proposal expands ParkAlert's live `park-alert-staging` Cypress suite from a single smoke file ([smoke.cy.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/e2e/smoke.cy.ts)) into a cross-role end-to-end (E2E) test suite. It verifies that real browser sessions across all four roles (`owner`, `agent`, `police`, and `admin`) work together against live staging Firebase Auth, Firestore, Storage, and Cloud Functions:

1. **Smoke & Security Headers (`smoke.cy.ts`):** Security headers, CSP, public routes, and `/select-role` hydration.
2. **Vehicle Registration & Police Approval:** Owner registers a vehicle with a Carte Grise upload (`< 10 MB`), and Police approves it.
3. **Agent Alert -> Police Triage -> Owner Fine Lifecycle:** Agent submits a parking violation report with a compressed photo upload (`< 1.5 MB`), Police accepts one report (issuing a fine) and refuses/dismisses another, and Owner receives the fine, pays it (generating a receipt), or disputes it for Police resolution.
4. **Admin Staff & Role Management:** Admin searches ephemeral users, assigns/updates staff roles, toggles staff active/disabled status, and confirms access enforcement.
5. **Multi-Role Switching:** A user holding multiple roles switches active roles cleanly without stale redirects.

Each CI run provisions isolated `e2e-<run_id>-*` accounts via `cypress-firebase` and `firebase-admin`, and deletes every created Auth user, Firestore document (including subcollections and server-only audit logs), and Storage object collection-by-collection in `if: always()` teardown.

## Analysis

Evaluating the proposal against the codebase across seven lenses surfaced four concrete blockers and two design contradictions:

### 1. Codebase Mismatches That Block Multi-Role E2E Today
* **User schema mismatch in `e2e/cypress.config.ts`:** `createEphemeralUser` currently writes a singular `role` string, whereas `firestore.rules` (`hasRoleInData`) checks `roles` (`list<string>`, such as `['owner']` or `['police', 'owner']`) and `status` (`'active' | 'disabled'`). `createEphemeralUser` must be updated to write `{ uid, email, roles, status: 'active', isE2E: true, updatedAt }`.
* **Missing `storageBucket` in Admin SDK setup:** Neither `e2e/cypress.config.ts` nor [cleanup.mjs](file:///Users/utilisateur/projects/ParkAlert/e2e/scripts/cleanup.mjs) passes `storageBucket` to `admin.initializeApp(...)`, so `admin.storage().bucket()` will fail during Storage teardown until configured.
* **Subcollections and server-only collections:** `fines/{fineId}/receipt/summary` is a nested subcollection. Deleting `fines/{fineId}` alone leaves orphaned subcollection documents; `cleanup.mjs` must use `recursiveDelete` (or delete `receipt/summary` explicitly). Cloud Functions also write to `pre_registrations`, `enforcement_audit_logs`, and `police_audit_logs`, which must be swept using run-scoped `uid` and normalized plate markers.
* **Immutable Storage rules:** `storage.rules` sets `allow update, delete: if false` on `reports/{agentId}/{fileName}` and `allow read: if false` on `reports`, `carteGrise`, and `transfers`. Client-side cleanup is impossible; Admin SDK cleanup in `cleanup.mjs` is mandatory.

### 2. Real Photo Pipeline vs. Physical Camera
* ParkAlert does not open a live `getUserMedia` camera stream (and `smoke.cy.ts` asserts `Permissions-Policy: camera=()`). Instead, [AgentNewReportModal.vue](file:///Users/utilisateur/projects/ParkAlert/front/app/components/organisms/AgentNewReportModal.vue) uses `<input type="file" capture="environment">`. Using a real JPEG/PNG fixture in `e2e/cypress/fixtures/` with `cy.selectFile` exercises the full browser compression pipeline and Staging Storage upload (`< 1.5 MB` limit) without requiring physical camera hardware in CI.

### 3. Stateful Retry Contradiction & Resolution
* **Contradiction:** `e2e/cypress.config.ts` enables `retries: { runMode: 1 }`, which conflicts with sequential multi-role handoffs because retrying mid-flow can collide with already-created plates or reports.
* **Resolution:** Derive unique run-scoped and test-scoped license plates from `E2E_RUN_ID`, or disable blind retries (`retries: 0`) on stateful handoff specs and use `cy.intercept` plus Firestore state assertions instead.

### 4. Strict Security Rules vs. Server-Only Verification
* **Contradiction:** E2E needs to verify that server-only side effects (`enforcement_audit_logs`, `pre_registrations`) happened, without weakening `firestore.rules` or `storage.rules`.
* **Resolution:** Keep security rules strict. Use `firebase-admin` in `cy.task` solely for read-only verification of server-only collections and in `cleanup.mjs` for teardown, while all user actions execute through the real UI.

### 5. Staging Isolation & Hard-Kill Hygiene
* `e2e/cypress/support/e2e.ts` relies on `FIREBASE_APPCHECK_DEBUG_TOKEN` for callable Cloud Functions when App Check is enforced.
* Admin tests must only query and modify synthetic `e2e-<run_id>-*` accounts so real staging staff accounts are never touched.
* If a CI runner is killed before `if: always()` runs, a secondary TTL sweep (deleting `isE2E: true` / `e2e-*` records older than 24 hours) prevents orphaned data from accumulating on `park-alert-staging`.

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Cross-role E2E coverage across `owner`, `agent`, `police`, and `admin` against live `park-alert-staging`.
  * Real file upload, client-side image compression, and Staging Storage upload verification for Carte Grise and violation report photos.
  * Deterministic collection-by-collection cleanup (`users`, `pre_registrations`, `cars`, `reports`, `fines` + `receipt/summary`, `police_audit_logs`, `enforcement_audit_logs`, and Storage prefixes `reports/`, `carteGrise/`, `transfers/`).
  * Per-run isolation via `e2e-<run_id>-*` UIDs and run-scoped license plates.
* **Out-of-Scope Non-Goals:**
  * Physical camera hardware (`getUserMedia`) testing in headless Linux CI.
  * Exhaustive form validation or unit-level edge-case permutations (already covered by `front/tests/` and `functions/tests/`).
  * Running E2E tests against production (`my-park-alert`).

## Alternatives Weighed

* **Single-role isolated Cypress specs with mocked Firestore/Functions:** Rejected by author because cross-role handoffs (Agent alert -> Police triage -> Owner fine/dispute/payment) and live Firebase wiring are the exact regressions missed by unit tests.
* **Client-side teardown in `afterEach` hooks only:** Rejected because crashed or cancelled CI runs skip Cypress hooks, and `storage.rules` / `firestore.rules` block client deletion of report photos and audit logs.
* **Emulator-only E2E:** Rejected because the goal is verifying the live `park-alert-staging` deployment (Hosting, Cloud Functions, Rules, and Storage).

## Key Decisions & Staging for Next Steps

1. **Four ephemeral accounts per run:** Provision `e2e-<run_id>-owner`, `e2e-<run_id>-agent`, `e2e-<run_id>-police`, and `e2e-<run_id>-admin` (plus a synthetic target user for admin staff tests) using `roles: string[]` and `status: 'active'`.
2. **Test decomposition:** Keep [smoke.cy.ts](file:///Users/utilisateur/projects/ParkAlert/e2e/cypress/e2e/smoke.cy.ts) for fast baseline checks, add `vehicle-and-enforcement-handoff.cy.ts` for the Owner <-> Agent <-> Police lifecycle, and add `admin-role-management.cy.ts` for Admin staff/role management and role switching.
3. **Collection-by-collection teardown:** Update `initFirebaseAdmin()` with `storageBucket`, use `recursiveDelete` on `fines` (covering `receipt/summary`), sweep all 7 Firestore collections + 3 Storage prefixes + Auth users in `cleanup.mjs`, and add a 24-hour TTL sweep for orphaned `e2e-*` records.
4. **State isolation between role switches:** Clear local auth/store state cleanly when switching `cy.login(uid)` between roles in a spec, and use unique run-scoped plates per test.
