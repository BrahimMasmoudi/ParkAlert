# PR Unit Tests and Live Staging Cypress E2E Pipeline

* **Author:** BrahimMasmoudi
* **Status:** Proposed
* **Date:** 2026-12-08

--------------------------------------------------------------------------------

## Overview

This design adds automated unit testing and live staging end-to-end (E2E) verification to ParkAlert's pull request workflow ([firebase-hosting-pull-request.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-pull-request.yml)) while keeping the production merge workflow ([firebase-hosting-merge.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-merge.yml)) deploy-only.

In the PR pipeline:
1. A **unit-test gate** runs between `install` and `deploy`, executing existing Vitest suites for both `front` (`pnpm test`) and `functions` (`pnpm test:unit`).
2. A **Cypress E2E suite** powered by `cypress-firebase` runs in a separate `e2e` job after `deploy` completes, creating and deleting a dedicated ephemeral test user (`e2e-<run_id>`) using `firebase-admin` and `FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING`.

## The Problem

Currently, [firebase-hosting-pull-request.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-pull-request.yml) only installs dependencies and deploys to `park-alert-staging`:
* Existing Vitest unit tests in `front` and `functions` are not executed in CI, allowing broken unit logic to reach staging.
* There are no browser E2E tests verifying the hydrated Nuxt 4 static application (`pnpm generate`), Firebase Authentication, Firestore interactions, or Cloud Functions on the deployed staging site.
* `front/nuxt.config.ts` enables `127.0.0.1` Functions and Storage emulators whenever `NODE_ENV !== 'production'`, which causes `NODE_ENV: staging` builds to target localhost emulators instead of live `europe-west3` staging services.
* Deploying straight to shared `park-alert-staging` without concurrency serialization or isolated test accounts risks cross-PR interference and leaked test data.

## Goals

* **Pre-deploy unit test gate:** Fail PRs before staging deployment if `front` (`pnpm test`) or `functions` (`pnpm test:unit`) Vitest suites fail.
* **Post-deploy live staging E2E:** Verify core user flows in a real browser against `https://park-alert-staging.web.app/` after deployment completes.
* **Isolated test identity with `cypress-firebase`:** Authenticate ephemeral run-scoped test users (`e2e-<run_id>`) via `cypress-firebase` custom tokens (bypassing Google `signInWithPopup`), with best-effort `if: always()` teardown so failed or cancelled runs clean up their test user and Firestore user document.
* **Staging concurrency:** Use workflow-level `concurrency` on `park-alert-staging` while keeping `deploy` and `e2e` as separate jobs so concurrent PR runs do not overwrite staging mid-test.
* **Deploy-only production:** Keep [firebase-hosting-merge.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-merge.yml) focused solely on building, migrating, and deploying to `my-park-alert`.

## Non-Goals

* Running unit tests or E2E tests in [firebase-hosting-merge.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-merge.yml) (production).
* Replacing Vitest unit or emulator tests with Cypress, or testing exhaustive UI edge-case permutations against live staging.
* Provisioning separate per-PR Firebase projects or Preview Channels for Functions/Firestore isolation.

## Open Questions

* **Question 1:** Is Firebase App Check enforced on `park-alert-staging`, or does CI need a `FIREBASE_APPCHECK_DEBUG_TOKEN`? (App Check is not currently wired in `front/` source, though `VITE_FIREBASE_APP_CHECK_SITE_KEY` is passed in the workflow.)

## Critical User Journeys (CUJs)

### CUJ 1: PR Unit-Test Gate Blocks Broken Code Before Staging Deploy

* **Given:** A developer opens or updates a pull request targeting `main`.
* **When:** `firebase-hosting-pull-request.yml` runs `install` followed by `unit-test-front` and `unit-test-functions`.
* **Then:** Both `front` (`pnpm nuxi prepare && pnpm test`) and `functions` (`pnpm test:unit`) execute; if either fails, `deploy` and `e2e` do not run and `park-alert-staging` remains untouched.

### CUJ 2: Post-Deploy Cypress E2E Verifies Live Staging With `cypress-firebase`

* **Given:** `unit-test-front` and `unit-test-functions` pass and `deploy` pushes Hosting, Functions, Rules, and `fireway` (Firestore schema migration tool) migrations to `park-alert-staging`.
* **When:** The `e2e` job polls `https://park-alert-staging.web.app/` for HTTP 200, creates an ephemeral `e2e-<run_id>` user, and runs Cypress via `cypress-firebase`.
* **Then:** Core public and authenticated routes (`/`, `/login`, `/select-role`) render and hydrate without uncaught exceptions, screenshots are uploaded on failure, and the ephemeral user and its `users/e2e-<run_id>` document are deleted in an `if: always()` cleanup step.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. CI Pipeline Topology

[firebase-hosting-pull-request.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-pull-request.yml) is structured into four stages, while [firebase-hosting-merge.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-merge.yml) remains deploy-only for `my-park-alert`:

```mermaid
flowchart LR
  Install["install (front, functions, e2e)"] --> UnitFront["unit-test-front (nuxi prepare + vitest)"]
  Install --> UnitFunc["unit-test-functions (vitest unit)"]
  UnitFront --> Deploy["deploy (park-alert-staging)"]
  UnitFunc --> Deploy
  Deploy --> E2E["e2e (Cypress vs park-alert-staging.web.app)"]
```

### 2. Unit-Test Gate (`unit-test-front` & `unit-test-functions`)

* **Split dependency caches:** The `install` job installs `front`, `functions`, and `e2e` dependencies using two separate `actions/cache@v5` entries:
  1. `front/node_modules` + `functions/node_modules` keyed on `front/pnpm-lock.yaml` and `functions/pnpm-lock.yaml`.
  2. `e2e/node_modules` + `~/.cache/Cypress` keyed strictly on `e2e/pnpm-lock.yaml` so `front`/`functions` updates do not invalidate the Cypress binary cache.
* **Parallel unit jobs:** `unit-test-front` and `unit-test-functions` run in parallel (`needs: install`) on `ubuntu-latest` with Node 24, `pnpm` 10, `timeout-minutes: 10`, and only restore the `front`/`functions` cache.
* **Nuxt prepare precondition:** Because `install` runs `pnpm install --frozen-lockfile --ignore-scripts` in `front`, `unit-test-front` runs `pnpm nuxi prepare` before `pnpm test` (`vitest run`) so `.nuxt/` generated types and auto-imports exist.
* **`functions` unit tests:** `unit-test-functions` runs `pnpm test:unit` (`vitest run tests/unit`).

### 3. Staging Build Fix (`front/nuxt.config.ts`), `deploy`, and `e2e`

* **Emulator flag fix:** `front/nuxt.config.ts` currently sets `enableEmulator: process.env.NODE_ENV !== 'production'` for `functions` and `storage`. Because `firebase-hosting-pull-request.yml` builds with `NODE_ENV: staging` and `ENVIRONMENT: staging`, `enableEmulator` must be changed to `!['production', 'staging'].includes(process.env.ENVIRONMENT!)` (matching `analytics.enable`) so staging builds target live `europe-west3` services.
* **Separate `deploy` and `e2e` jobs with workflow-level concurrency:** `deploy` (`needs: [unit-test-front, unit-test-functions]`, `environment: staging`) and `e2e` (`needs: deploy`, `environment: staging`, `timeout-minutes: 15`) remain separate jobs for clear PR check granularity, while workflow-level `concurrency: { group: park-alert-staging, cancel-in-progress: false }` prevents another PR from overwriting `park-alert-staging` between `deploy` and `e2e`.
* **Readiness poll:** At the start of `e2e`, poll `https://park-alert-staging.web.app/` with `curl` (up to 12 attempts, 5s interval, 60s max) until HTTP 200 is returned.

### 4. Dedicated `e2e/` Package & `cypress-firebase` Auth Lifecycle

* **Isolated package:** `cypress`, `cypress-firebase`, and `firebase-admin` live in `e2e/package.json` with `e2e/cypress.config.js` (or `.ts` executed natively on Node 24 without extra `tsx`/`ts-node` runners), keeping `front/` client dependencies isolated.
* **Authentication via `cypress-firebase`:** ParkAlert's `/login` page (`front/app/pages/login.vue`) only exposes Google `signInWithPopup` (`loginWithGoogle` in `front/app/stores/auth.ts`). `cypress-firebase` avoids UI popup flows by minting a custom token with `firebase-admin` in Node (`cy.login(uid)`) and authenticating the client SDK via `signInWithCustomToken`.
* **In-memory admin credentials:** `e2e/cypress.config.ts` initializes `firebase-admin` in memory from `FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING` (`JSON.parse`), failing fast with a clear error if unset. The existing `deploy` step's temporary `functions/service-account.json` file is removed via `rm -f functions/service-account.json` in an `if: always()` step.
* **Run-scoped user & single teardown path:** Each run creates a dedicated Auth user (`uid: e2e-${E2E_RUN_ID}`, `email: e2e-${E2E_RUN_ID}@park-alert-staging.test`) and an associated `users/e2e-${E2E_RUN_ID}` Firestore document if needed. A single Node cleanup script (`e2e/scripts/cleanup.mjs`) runs in an `if: always()` step after Cypress exits to delete `auth().deleteUser(uid)` and `firestore().doc('users/' + uid).delete()`.
* **Observability:** `video: false` and `screenshotOnRunFailure: true` are configured in `e2e/cypress.config.ts`. On failure (`if: failure()`), `actions/upload-artifact` uploads `e2e/cypress/screenshots`.

### 5. App Check & Production Merge Prerequisites

* **App Check:** If App Check enforcement is enabled on `park-alert-staging`, `e2e/cypress/support/e2e.ts` can inject `FIREBASE_APPCHECK_DEBUG_TOKEN` via `onBeforeLoad` from `Cypress.env('FIREBASE_APPCHECK_DEBUG_TOKEN')`.
* **Production safety (Prerequisite):** Keeping [firebase-hosting-merge.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-merge.yml) deploy-only requires configuring GitHub branch protection on `main` to require `unit-test-front`, `unit-test-functions`, `deploy`, and `e2e` status checks (with up-to-date branches) before merging.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Nuxt E2E (`@nuxt/test-utils`) Without Cypress or Playwright

* **Pros:** Avoids installing a browser binary (`~/.cache/Cypress`) and keeps E2E tooling within the Nuxt Vitest ecosystem.
* **Cons:** Without Playwright, `@nuxt/test-utils` only performs server/HTTP `$fetch` checks and cannot execute client-side Vue hydration, Pinia store state, or Firebase Auth client SDK flows on a `nuxt generate` static build.
* **Reason for Rejection:** Insufficient browser coverage for an interactive Nuxt 4 + Firebase client application; Cypress with `cypress-firebase` selected instead.

### Alternative B: Firebase Emulator-Only E2E Instead of Live Staging

* **Pros:** Full per-PR isolation with zero risk of concurrent PR collisions, no Firebase billing usage, and no orphaned staging accounts or cleanup scripts needed.
* **Cons:** Does not validate the real deployed `park-alert-staging` environment (Hosting rewrites, Cloud Functions deployment, `fireway` migrations, or staging Firebase Auth/Firestore rules) after `firebase deploy`.
* **Reason for Rejection:** Requirement is to test the live staging deployment (`https://park-alert-staging.web.app/`) after `deploy`.

### Alternative C: Running Unit Tests in `firebase-hosting-merge.yml` (Production)

* **Pros:** Guarantees `main` is tested even if a direct push or out-of-order merge occurs without strict branch protection.
* **Cons:** Adds test latency to production merges and duplicates checks already run on PRs.
* **Reason for Rejection:** Production workflow must stay install + build + migrate + deploy only, relying on PR staging checks before merge.

### Alternative D: Installing Cypress Inside `front/` Instead of `e2e/`

* **Pros:** Single `pnpm install` and `node_modules` cache for frontend unit tests and E2E.
* **Cons:** Couples Nuxt client dependencies with Cypress binary tooling, conflicts with `front`'s `--ignore-scripts` CI install step, and mixes `front`'s `firebase-admin` (`^13.10.0`) with test-runner dependencies.
* **Reason for Rejection:** A dedicated `e2e/` package keeps browser test tooling and admin scripts isolated from `front/`.

--------------------------------------------------------------------------------

## Non-Functional Requirements

* **Security & Privacy:** `FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING` is scoped strictly to `environment: staging` (`deploy`, `e2e`) and initialized in memory in Node (`e2e/cypress.config.ts` and `e2e/scripts/cleanup.mjs`). Admin credentials must never be exposed to `CYPRESS_*` browser environment variables or uploaded in failure artifacts.
* **Performance & Latency:** `unit-test-front` and `unit-test-functions` run in parallel to fail fast before `deploy`. Cypress binary (`~/.cache/Cypress`) and `e2e/node_modules` are cached separately on `e2e/pnpm-lock.yaml`. Live staging E2E specs are kept lean (critical-path smoke flows only) with `timeout-minutes: 15` on `e2e` and `retries: 1` in run mode to limit Firebase usage and runner time.
* **Rollout & Rollback:** Failed E2E tests block PR merge but do not auto-rollback `park-alert-staging` (since `fireway` migrations are forward-only); recovery on staging is forward-fix via a follow-up commit. Ephemeral `e2e-<run_id>` users and `users/e2e-<run_id>` documents are cleaned up on a best-effort basis in an `if: always()` step.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Prerequisites

* Configure GitHub branch protection on `main` to require `unit-test-front`, `unit-test-functions`, `deploy`, and `e2e` status checks (and up-to-date branches) before merging. [firebase-hosting-merge.yml](file:///Users/utilisateur/projects/ParkAlert/.github/workflows/firebase-hosting-merge.yml) remains unchanged.

### Target Files to Create/Modify

#### 1. `front/nuxt.config.ts` (Modify)
* **Type / Scope:** Nuxt runtime configuration.
* **Proposed Changes:** Update `runtimeConfig.public.firebase.functions.enableEmulator` and `runtimeConfig.public.firebase.storage.enableEmulator` from `process.env.NODE_ENV !== 'production'` to `!['production', 'staging'].includes(process.env.ENVIRONMENT!)` so `ENVIRONMENT=staging` builds target live `europe-west3` Cloud Functions and Storage instead of `127.0.0.1` emulators.

#### 2. `e2e/package.json` & `e2e/pnpm-lock.yaml` (Create)
* **Type / Scope:** Package manifest and lockfile for isolated E2E workspace.
* **Proposed Changes:** Set `"type": "module"`, add `cypress`, `cypress-firebase`, `firebase-admin`, and `typescript` as dependencies/devDependencies, and define scripts `test:e2e` (`cypress run`), `test:e2e:open` (`cypress open`), and `cleanup` (`node scripts/cleanup.mjs`). Commit `e2e/pnpm-lock.yaml` so `pnpm install --frozen-lockfile` succeeds in CI.

#### 3. `e2e/tsconfig.json` (Create)
* **Type / Scope:** TypeScript configuration for Cypress specs.
* **Proposed Changes:** Configure `types: ["cypress", "cypress-firebase", "node"]`, module resolution, and strict type-checking for `e2e/cypress.config.ts` and `e2e/cypress/**/*.ts`.

#### 4. `e2e/cypress.config.ts` (Create)
* **Type / Scope:** Cypress configuration and `cypress-firebase` Node plugin setup.
* **Proposed Changes:**
  * Set `baseUrl` from `CYPRESS_BASE_URL` (defaulting to `https://park-alert-staging.web.app/`), `retries: { runMode: 1, openMode: 0 }`, `video: false`, and `screenshotOnRunFailure: true`.
  * Initialize `firebase-admin` in memory using `JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING)` (fail fast with an explicit error if unset).
  * Wire `cypress-firebase`'s `plugin(on, config, admin)` in `setupNodeEvents`, plus a `createEphemeralUser({ uid, email, role })` task that ensures the `e2e-${E2E_RUN_ID}` Auth user and `users/${uid}` document exist before `cy.login(uid)`.

#### 5. `e2e/cypress/support/e2e.ts` & `e2e/cypress/support/commands.ts` (Create)
* **Type / Scope:** Cypress support hooks and `cypress-firebase` custom commands.
* **Proposed Changes:** Attach `cypress-firebase` custom commands (`attachCustomCommands({ Cypress, cy, firebase })`), register uncaught-exception / `console.error` failure hooks, and optionally inject `FIREBASE_APPCHECK_DEBUG_TOKEN` in `onBeforeLoad` when `Cypress.env('FIREBASE_APPCHECK_DEBUG_TOKEN')` is set.

#### 6. `e2e/cypress/e2e/smoke.cy.ts` (Create)
* **Type / Scope:** Initial live-staging critical-path E2E smoke suite.
* **Proposed Changes:**
  * Verify `/` and `/login` render and hydrate without uncaught exceptions or `console.error` output.
  * Create/authenticate the run-scoped ephemeral user via `cy.task('createEphemeralUser', ...)` + `cy.login(uid)` and verify `/select-role` (and role-gated redirect/navigation) works against live `park-alert-staging`.

#### 7. `e2e/scripts/cleanup.mjs` (Create)
* **Type / Scope:** Idempotent standalone teardown script (Node 24 ESM).
* **Proposed Changes:** Read `E2E_RUN_ID` and initialize `firebase-admin` in memory from `FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING`. Delete Auth user `e2e-${E2E_RUN_ID}` (ignoring `auth/user-not-found`) and delete Firestore document `users/e2e-${E2E_RUN_ID}`. Executed in GitHub Actions with `if: always()`.

#### 8. `.github/workflows/firebase-hosting-pull-request.yml` (Modify)
* **Type / Scope:** Pull request CI/CD workflow.
* **Proposed Changes:**
  * Add workflow-level `concurrency: { group: park-alert-staging, cancel-in-progress: false }` so `deploy` and `e2e` do not interleave across concurrent PRs.
  * Update `install` job to install `e2e/` (`cd e2e && pnpm install --frozen-lockfile`) and cache two independent keys: `front/node_modules` + `functions/node_modules` (keyed on `front/pnpm-lock.yaml`, `functions/pnpm-lock.yaml`) and `e2e/node_modules` + `~/.cache/Cypress` (keyed on `e2e/pnpm-lock.yaml`).
  * Add parallel `unit-test-front` (`needs: install`, `timeout-minutes: 10`, standard `checkout`/`setup-node@v6` Node 24/`pnpm@v5` v10/cache restore, runs `cd front && pnpm nuxi prepare && pnpm test`) and `unit-test-functions` (`needs: install`, `timeout-minutes: 10`, same setup, runs `cd functions && pnpm test:unit`).
  * Update `deploy` job to `needs: [unit-test-front, unit-test-functions]` and add `if: always()` `rm -f functions/service-account.json` cleanup after `pnpm migrate`.
  * Add `e2e` job (`needs: deploy`, `environment: staging`, `timeout-minutes: 15`) that:
    1. Checks out the repo, sets up Node 24 + pnpm 10, and restores the `e2e` + `~/.cache/Cypress` cache.
    2. Polls `https://park-alert-staging.web.app/` with `curl` (max 12 attempts, 5s interval) until HTTP 200.
    3. Runs `cd e2e && pnpm test:e2e` with `FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING` and `E2E_RUN_ID: ${{ github.run_id }}-${{ github.run_attempt }}`.
    4. Runs `cd e2e && pnpm cleanup` with `if: always()`.
    5. Uploads `e2e/cypress/screenshots` via `actions/upload-artifact` on `if: failure()`.

#### 9. `.gitignore` (Modify)
* **Type / Scope:** Git ignore rules.
* **Proposed Changes:** Ignore `e2e/cypress/screenshots` and `e2e/cypress/downloads` so local E2E runs do not pollute git status.

### Verification Plan

* **Compilation/Build:** `cd front && pnpm nuxi prepare && pnpm generate` (with staging/local `NUXT_PUBLIC_FIREBASE_*` env vars), `cd functions && pnpm build`, and `cd e2e && pnpm exec tsc --noEmit`.
* **Unit Tests:** `cd front && pnpm test` and `cd functions && pnpm test:unit` pass in CI before `deploy`.
* **E2E/Integration:** `cd e2e && pnpm test:e2e` passes against `https://park-alert-staging.web.app/` after deploy, and `cd e2e && pnpm cleanup` removes the `e2e-${E2E_RUN_ID}` Auth user and `users/e2e-${E2E_RUN_ID}` document from `park-alert-staging`.

--------------------------------------------------------------------------------

*Drafted with EGM*