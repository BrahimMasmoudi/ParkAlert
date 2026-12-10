# HTTP Security Headers, Content Security Policy, and Loading Splash Simplification

*   **Author:** BrahimMasmoudi
*   **Status:** Approved
*   **Date:** 2026-12-10

--------------------------------------------------------------------------------

## Overview

ParkAlert's frontend (`front/`) is a client-rendered Nuxt 4 single-page application (`ssr: false`) compiled to static assets (`front/.output/public`) via `pnpm generate` and served from Firebase Hosting (`park-alert-staging` for pull requests, `my-park-alert` for merges to `main`). A penetration test recommended enabling HTTP security headers and a Content Security Policy (CSP).

This design adds HTTP security headers and CSP at the Firebase Hosting edge (`firebase.json`) for staging and production while keeping normal local development (`front/dev.sh`) unaffected, preserving all Firebase integrations (including Firebase Storage signed-URL photo reads), and simplifying `front/spa-loading-template.html` to a static parking-enforcement splash aligned with [gov-frontend-design](../../.agents/skills/frontend-design/SKILL.md).

## The Problem

1. **Missing HTTP security headers and CSP on deployed environments:** Firebase Hosting currently serves `front/.output/public` without `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, or `Permissions-Policy`.
2. **Why `nuxt-security` alone does not solve this:** Because `front/nuxt.config.ts` sets `ssr: false` and CI deploys static files via `pnpm generate`, there is no Nitro server runtime on Firebase Hosting. `nuxt-security` middleware does not execute on static Firebase Hosting responses, and `<meta>` CSP tags cannot enforce `frame-ancestors` or non-CSP HTTP headers.
3. **Risk of breaking Firebase and UI integrations:** Naive CSP or cross-origin headers (`img-src 'self'`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`) will break Firebase Storage signed-URL photo reads (`storage.googleapis.com` / `firebasestorage.googleapis.com`), Firebase Auth popups, App Check reCAPTCHA, Analytics, Cloud Functions (`europe-west3`), Google Fonts (`Noto Sans Arabic`), and `pdfmake` (`blob:`/`data:`).
4. **Heavy animated splash in `front/spa-loading-template.html`:** The 281-line loading splash includes blurred background orbs, pulse rings, and animated icon movement.

## Goals

*   Enforce the HTTP security headers recommended by the penetration test (`Strict-Transport-Security`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Content-Security-Policy` without `'unsafe-inline'` in `script-src`) on `park-alert-staging` and `my-park-alert`.
*   Keep normal local development (`front/dev.sh` running `pnpm nuxi dev` + Firestore/Auth/Functions/Storage emulators) unaffected.
*   Keep Firebase Storage signed-URL photo reads, Firebase Auth, Firestore, `europe-west3` Cloud Functions, App Check, Analytics, Google Fonts, and `pdfmake` PDF generation functional without CSP or cross-origin blocks.
*   Validate enforcing `Content-Security-Policy` on `park-alert-staging` via PR CI (Cypress `securitypolicyviolation` checks + header assertions) before merging to `main`.
*   Simplify `front/spa-loading-template.html` to a static, accessible parking-enforcement loading splash following [gov-frontend-design](../../.agents/skills/frontend-design/SKILL.md) with inline styles for zero-round-trip first paint.

## Non-Goals

*   Installing `nuxt-security` or converting the frontend from static SPA (`ssr: false`) to SSR or Cloud Functions solely for per-request CSP nonces.
*   Changing Firebase Storage IAM/security rules in `storage.rules` (photo authorization already uses backend-generated signed URLs).
*   Fixing the pre-existing `process.env.ENVIRONMENT!` emulator check in `front/nuxt.config.ts` (`!['production', 'staging'].includes(process.env.ENVIRONMENT!)` at lines 73, 78, 83; tracked separately; staging CI sets `ENVIRONMENT=staging` so emulators are disabled on staging).

## Critical User Journeys (CUJs)

### CUJ 1: Operator Views Vehicle Photos on Staging/Production

*   **Given**: The app is deployed to `park-alert-staging` or `my-park-alert` with HTTP security headers and CSP active, and an operator is signed in via Firebase Auth.
*   **When**: The operator opens an alert/report containing photos stored in Firebase Storage (served via backend signed URLs).
*   **Then**: The browser receives the security headers on the document response, loads the signed-URL photos without CSP or CORP/COEP blocks, and reports zero `securitypolicyviolation` errors.

### CUJ 2: First-Time Load with Simplified Parking-Enforcement Splash

*   **Given**: A user opens ParkAlert on a slow mobile connection while the static `ssr: false` JS bundle downloads.
*   **When**: `index.html` renders before Vue mounts.
*   **Then**: The simplified `spa-loading-template.html` displays a static, high-contrast parking-enforcement splash (no animated icon movement, instant inline styling) with `role="status"` and `aria-live="polite"`.

### CUJ 3: Developer Runs Local Dev Environment

*   **Given**: A developer runs `front/dev.sh` locally (`pnpm nuxi dev` on port `3000` with Firebase emulators on `127.0.0.1`).
*   **When**: The developer loads the app and interacts with local emulators.
*   **Then**: Firebase Hosting headers from `firebase.json` are not applied by `nuxi dev`, so HMR, Nuxt DevTools, and `127.0.0.1` emulator requests work without CSP friction.

## Technical Plan (Architecture)

### 1. Edge Delivery via `firebase.json` (`hosting.headers`)

All HTTP security headers are configured in `firebase.json` under `hosting.headers` so the Firebase Hosting CDN injects them on every response in `park-alert-staging` and `my-park-alert`. Local development (`front/dev.sh` running `pnpm nuxi dev` on port `3000` with `--only firestore,auth,functions,storage`) bypasses Firebase Hosting and is unaffected.

```text
Local Dev:
  Browser ──► nuxi dev (:3000) ──► No firebase.json headers (HMR + 127.0.0.1 emulators unblocked)

Staging / Production:
  CI Build (pnpm generate) ──► scripts/inject-csp-hashes.mjs extracts SHA-256 of inline <script>s into firebase.json
  Browser ──► Firebase Hosting CDN (firebase.json hosting.headers)
                ├── Serves front/.output/public (static SPA)
                ├── Injects HTTP Security Headers + enforcing CSP
                └── Browser connects to allowlisted Firebase / Fonts / Storage origins
```

### 2. HTTP Security Headers Inventory

Apply to `"source": "**"` in `firebase.json`:
*   **`Strict-Transport-Security`**: `max-age=300; includeSubDomains` for initial rollout (to keep client HSTS cache short while verifying production; raise to `max-age=31536000; includeSubDomains` in a follow-up once production is verified).
*   **`X-Content-Type-Options`**: `nosniff`
*   **`X-Frame-Options`**: `DENY` (paired with CSP `frame-ancestors 'none'`)
*   **`Referrer-Policy`**: `strict-origin-when-cross-origin`
*   **`Permissions-Policy`**: `camera=(), microphone=(), geolocation=(self), payment=()` (`getUserMedia` is unused in `front/`).
*   **`Cross-Origin-Opener-Policy`**: Omitted (`COOP` blocks Firebase Auth `signInWithPopup` `window.closed` / `window.close()` polling; omit `Cross-Origin-Embedder-Policy: require-corp` as well so signed-URL Firebase Storage photos load without CORP headers on the bucket).
*   **`Cache-Control`**: Set `no-cache` on `"source": "**"` (so SPA entry routes `/` and `/login` rewritten to `/index.html` never serve stale CSP/HTML) and override with `public, max-age=31536000, immutable` on `"source": "/_nuxt/**"`.

### 3. CSP Directive-to-Integration Mapping

| Directive | Allowed Sources | Purpose / Integration |
| :--- | :--- | :--- |
| `default-src` | `'self'` | Baseline fallback |
| `script-src` | `'self'`, build-time `'sha256-...'` hashes, `https://apis.google.com`, `https://www.googletagmanager.com`, `https://www.google.com/recaptcha/`, `https://www.gstatic.com/recaptcha/` | Static Nuxt SPA / `@nuxtjs/color-mode` inline scripts (hashed in CI), Firebase Auth (`apis.google.com`), Firebase Analytics, App Check reCAPTCHA |
| `style-src` | `'self'`, `'unsafe-inline'`, `https://fonts.googleapis.com` | App styles, Nuxt UI / Tailwind runtime styles, Google Fonts (`Noto Sans Arabic`), inline `spa-loading-template.html` styles |
| `font-src` | `'self'`, `https://fonts.gstatic.com`, `data:` | `Noto Sans Arabic` font files, embedded UI icon fonts |
| `img-src` | `'self'`, `data:`, `blob:`, `https://firebasestorage.googleapis.com`, `https://storage.googleapis.com`, `https://*.firebasestorage.app`, `https://*.googleusercontent.com` | Firebase Storage signed-URL photos, local image previews, Auth avatars |
| `connect-src` | `'self'`, `https://identitytoolkit.googleapis.com`, `https://securetoken.googleapis.com`, `https://firestore.googleapis.com`, `https://firebasestorage.googleapis.com`, `https://storage.googleapis.com`, `https://*.firebasestorage.app`, `https://firebase.googleapis.com`, `https://firebaseinstallations.googleapis.com`, `https://content-firebaseappcheck.googleapis.com`, `https://europe-west3-park-alert-staging.cloudfunctions.net`, `https://europe-west3-my-park-alert.cloudfunctions.net`, `https://www.google-analytics.com`, `https://*.google-analytics.com`, `https://analytics.google.com`, `https://www.google.com/recaptcha/`, `https://api.iconify.design` | Firebase Auth, Firestore, Storage, `europe-west3` Functions (pinned by project), Analytics, App Check, Nuxt Icon (`api.iconify.design`) |
| `frame-src` | `'self'`, `https://*.firebaseapp.com`, `https://www.google.com/recaptcha/`, `https://recaptcha.google.com/`, `blob:` | Firebase Auth handler, App Check reCAPTCHA, `pdfmake` PDF preview |
| `worker-src` | `'self'`, `blob:` | Web Workers / `pdfmake` workers if spawned |
| `object-src` | `'none'` | Block Flash/plugin embeds |
| `base-uri` | `'self'` | Prevent `<base>` tag injection |
| `form-action` | `'self'` | Restrict form submission targets |
| `frame-ancestors` | `'none'` | Prevent clickjacking (HTTP header only) |

### 4. Build-Time Script Hash Injection (`scripts/inject-csp-hashes.mjs`)

Because `front/nuxt.config.ts` uses `ssr: false` and `@nuxtjs/color-mode`, `pnpm generate` emits deterministic inline `<script>` tags in `front/.output/public/index.html`. A small Node script (`scripts/inject-csp-hashes.mjs`) parses inline `<script>` blocks from `front/.output/public/index.html`, computes their SHA-256 base64 digests (`'sha256-...'`), and injects them into the `script-src` directive in `firebase.json` during CI right before `firebase deploy` (keeping `firebase.json` in git clean with a placeholder token `__INLINE_SCRIPT_HASHES__` or base `script-src`).

### 5. Simplified `front/spa-loading-template.html`

Replace the 281-line animated orb/pulse splash with a static, high-contrast parking-enforcement splash aligned with [gov-frontend-design](../../.agents/skills/frontend-design/SKILL.md):
*   Retain the shield-check emblem without animated rings or blurred background orbs.
*   Use high-contrast slate/navy civic palette with `prefers-color-scheme: light` and `dark` support (matching `colorMode.preference: 'system'`).
*   Add `role="status"` and `aria-live="polite"` with concise bilingual/French-first status copy (`ParkAlert` / `Chargement…`).
*   Keep the minimal `<style>` inline inside `front/spa-loading-template.html` for instant first paint on slow mobile networks (allowed by `style-src 'unsafe-inline'`).

### 6. Staged Validation & CI Verification

1. **Staging PR Validation**: Open a PR so `.github/workflows/firebase-hosting-pull-request.yml` runs `inject-csp-hashes.mjs` and deploys enforcing `Content-Security-Policy` to `park-alert-staging`. Register a global `securitypolicyviolation` listener in `e2e/cypress/support/e2e.ts` (reusing its existing `window:before:load` hook) and assert HTTP security headers once in `e2e/cypress/e2e/smoke.cy.ts`. Manually verify login, signed-URL photo viewing, and `pdfmake` PDF generation on staging before merging.
2. **Production Deployment**: On merge to `main`, `.github/workflows/firebase-hosting-merge.yml` runs `inject-csp-hashes.mjs` before `firebase deploy`, then verifies HTTP response headers with a retry-protected `curl -sI` check using `grep -qi`.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Adding the `nuxt-security` Module

*   **Pros**: Familiar Nuxt module API with built-in defaults for CSP and security headers; supports SSG `<meta http-equiv="Content-Security-Policy">` generation with script hashes.
*   **Cons**: Because `front/nuxt.config.ts` sets `ssr: false` and CI deploys static files (`pnpm generate` -> `front/.output/public`) to Firebase Hosting, there is no Nitro server at request time. `nuxt-security` cannot emit HTTP response headers (`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, or `frame-ancestors`). Using `nuxt-security` alongside `firebase.json` creates dual-policy drift between TypeScript and JSON configs, and `nuxt-security`'s default `COEP: require-corp` / `COOP: same-origin` would break Firebase Storage photos and Auth popups unless overridden.
*   **Reason for Rejection**: Configuring `hosting.headers` directly in `firebase.json` enforces real HTTP headers at the CDN edge with zero extra dependencies and no dual-policy drift.

### Alternative B: Switching to SSR / Cloud Functions for Per-Request CSP Nonces

*   **Pros**: Enables dynamic per-request cryptographic nonces for inline scripts and styles without `'unsafe-inline'`.
*   **Cons**: Requires abandoning static `pnpm generate` hosting in favor of a Nitro server on Cloud Functions or Cloud Run, adding cold-start latency, Functions invocation cost, and losing static CDN caching.
*   **Reason for Rejection**: Disproportionate infrastructure and latency cost for a static SPA when build-time SHA-256 script hashes and `style-src 'unsafe-inline'` satisfy the security requirements on Firebase Hosting.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Rollout & Rollback**: Enforcing CSP is gated on staging PR verification (`park-alert-staging`) before reaching `main`. `Cache-Control: no-cache` on `"source": "**"` ensures HTML/CSP updates propagate immediately on rollback, and starting `Strict-Transport-Security` at `max-age=300` prevents long-term browser HSTS lock-in during initial rollout.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `firebase.json` (Modify)

*   **Type / Scope**: Firebase Hosting Configuration
*   **Proposed Changes**: Add a `hosting.headers` array containing:
    *   `"source": "**"` with `Strict-Transport-Security: max-age=300; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(self), payment=()`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Cache-Control: no-cache`, and `Content-Security-Policy` containing the directive allowlist and `__INLINE_SCRIPT_HASHES__` placeholder.
    *   `"source": "/_nuxt/**"` with `Cache-Control: public, max-age=31536000, immutable`.

#### 2. `scripts/inject-csp-hashes.mjs` (Create)

*   **Type / Scope**: CI Build Helper (Node ESM)
*   **Proposed Changes**: Read `front/.output/public/index.html`, extract all inline `<script>` contents (without `src=`), compute SHA-256 base64 hashes (`'sha256-...'`), and replace `__INLINE_SCRIPT_HASHES__` in `firebase.json` (fail if no `Content-Security-Policy` placeholder is found).

#### 3. `front/spa-loading-template.html` (Modify)

*   **Type / Scope**: Nuxt SPA Loading Splash Template
*   **Proposed Changes**: Replace the 281-line animated orb/pulse splash with a static, accessible (`role="status"`, `aria-live="polite"`) parking-enforcement splash following [gov-frontend-design](../../.agents/skills/frontend-design/SKILL.md) (static shield emblem, `prefers-color-scheme` dark/light tokens, French-first `Chargement…` status, minimal inline `<style>`).

#### 4. `e2e/cypress/support/e2e.ts` & `e2e/cypress/e2e/smoke.cy.ts` (Modify)

*   **Type / Scope**: Cypress Staging E2E Smoke Test
*   **Proposed Changes**:
    *   In `e2e/cypress/support/e2e.ts`, extend the existing `Cypress.on('window:before:load', ...)` hook to record any `securitypolicyviolation` events on `window`, and assert in `afterEach` that zero CSP violations occurred.
    *   In `e2e/cypress/e2e/smoke.cy.ts`, add a `cy.request('/')` test asserting lowercase HTTP/2 security headers (`strict-transport-security`, `x-content-type-options`, `x-frame-options`, `referrer-policy`, `permissions-policy`, `cross-origin-opener-policy`, `content-security-policy`).

#### 5. `.github/workflows/firebase-hosting-pull-request.yml` (Modify)

*   **Type / Scope**: Staging CI/CD Workflow
*   **Proposed Changes**: In the `deploy` job after `Generate Frontend`, run `node scripts/inject-csp-hashes.mjs` before `Deploy to Firebase`.

#### 6. `.github/workflows/firebase-hosting-merge.yml` (Modify)

*   **Type / Scope**: Production CI/CD Workflow
*   **Proposed Changes**: After `Build frontend`, run `node scripts/inject-csp-hashes.mjs` before `Deploy to Firebase`, and add a post-deploy retry-protected `curl -sI https://my-park-alert.web.app/` step using `grep -qi` to verify all security headers are served.

### Verification Plan

*   **Compilation/Build**: Run `cd front && pnpm generate` and `node scripts/inject-csp-hashes.mjs --dry-run` to verify static SPA generation and SHA-256 script hash extraction succeed.
*   **Unit Tests & Linting**: Run `cd front && pnpm lint` and `cd front && pnpm test` to confirm no regressions.
*   **Local Dev Check**: Confirm `front/dev.sh` / `pnpm dev` does not use `firebase.json` headers.
*   **Staging E2E & Manual Gate**: Push PR to trigger `.github/workflows/firebase-hosting-pull-request.yml`, verify Cypress `smoke.cy.ts` passes with zero `securitypolicyviolation` events and all security headers present, and manually verify login, Firebase Storage signed-URL photo reads, and `pdfmake` PDF generation on staging before merging to `main`.

--------------------------------------------------------------------------------

*Drafted with EGM*
