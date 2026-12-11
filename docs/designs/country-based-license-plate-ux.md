# Country-Based License Plate UX (Origin-Based Formatting & Soft Validation)

*   **Author:** BrahimMasmoudi
*   **Status:** Draft (Review Findings Resolved)
*   **Date:** 2026-12-11

--------------------------------------------------------------------------------

## Overview

ParkAlert allows vehicle owners to register their cars, enforcement agents to report parking violations, and police officers to search vehicle and report records. Today, the application enforces French license plate rules everywhere: the frontend (`front/app/composables/useVehicleValidation.ts`) formats and validates only French SIV (*Système d'Immatriculation des Véhicules*, e.g. `AA-123-AA`) and FNI (*Fichier National des Immatriculations*, e.g. `1234 AB 56`) plates, and the backend (`functions/src/domain/value-objects/plate.ts`) rejects any plate that does not match French SIV or FNI patterns.

This design introduces a **plate type selector** (`France`, `Tunisia (Standard)`, `Tunisia (RS)`, and `Non-standard / Foreign`) across vehicle registration, violation reporting, report plate correction, and fine issuance. The selected plate type drives input placeholders, user guidance, display formatting, and non-blocking soft warnings, while keeping police search unrestricted across all plate origins.

## The Problem

1. **Blocked Tunisian and foreign vehicles:** ParkAlert is used in both France and Tunisia, where vehicles include Tunisian standard plates (`123 تونس 4567`), Tunisian *Régime Suspensif* (`RS` / `ن ت`) plates, and foreign cars (for example, a French car parked in Tunisia). Strict French regex validation blocks owners and agents from submitting these plates.
2. **Input friction and silent data loss:** The current `normalizePlate` function strips all non-alphanumeric characters (`[^A-Z0-9]`), which silently removes Arabic `تونس` without guiding users on what to enter or handling `TUN`/`TN` prefixes consistently. Meanwhile, `formatFrenchPlate` rewrites the input on every keystroke and truncates SIV-like strings at 7 characters, causing cursor jumps on mobile keyboards, preventing single-keystroke deletion past auto-inserted hyphens, and breaking input when a user switches plate types mid-entry.
3. **Cross-country collisions vs. missed lookups:** Using a bare normalized plate string as a unique Firestore document ID (`car.id = formattedPlate`) causes collisions between countries, whereas strictly scoping lookups by plate type would cause a mismatch if an agent erroneously logs a Tunisian car under `Non-standard / Foreign` while the owner registered it as `Tunisia (Standard)`.

## Goals

*   **Multi-origin plate entry:** Support `France`, `Tunisia (Standard)`, `Tunisia (RS)`, and `Non-standard / Foreign` across owner registration, agent reporting, report plate correction, and police fine issuance.
*   **Non-blocking soft validation:** Show a non-blocking amber inline warning when a standard plate does not match the expected pattern, without blocking submission (provided the baseline 2–15 alphanumeric character bound is met).
*   **Cursor-safe input formatting:** Provide clear placeholders and Tunisian guidance (entering the numbers left and right of `تونس`), preview formatting live without mutating the cursor mid-edit, and apply canonical formatting on `blur` only when the input matches the expected format.
*   **Evidence-backed records:** Rely on ParkAlert's existing unconditional upload requirements (*carte grise* registration certificate for owners; 2–3 violation photos for agents) so `Non-standard / Foreign` plates always have visual proof without extra gating logic.
*   **Reliable cross-origin search and matching:** Prevent duplicate registrations within the same plate type using `plateKey` while still allowing police search and report-to-owner matching to find records across misclassified origins via `plateNumberNormalized`.
*   **Centralized plate rules:** Keep backend normalization/keying minimal and pure, and centralize frontend formatting/soft-validation rules in a zero-dependency module.

## Non-Goals

*   Encoding strict or soft validation regexes for every European or North African country on day one (handled by `Non-standard / Foreign` for now).
*   Automatic camera OCR or license plate recognition from uploaded photos.
*   Adding a separate physical plate photo upload field to owner registration (the required *carte grise* is sufficient proof).
*   Migrating existing French Firestore vehicle document IDs (legacy bare IDs are preserved via fallback reads).

## Open Questions

*   None remaining.

## Critical User Journeys (CUJs)

### CUJ 1: Owner Registers a Tunisian Standard Vehicle

*   **Given**: A vehicle owner opens the add-car modal (`OwnerAddCarModal.vue`) and has their *carte grise* (vehicle registration certificate) ready to upload.
*   **When**: They select `Tunisia (Standard)`, see the placeholder and hint to enter the numbers left and right of `تونس`, type `123 TUN 4567` (or `123 4567`), and leave the input field (`blur`).
*   **Then**: The input strips `TUN` and formats as `123 تونس 4567` (stored with `plateKey` `TN_STD__123-4567` and `plateNumberNormalized` `1234567`), shows no blocking error, and allows registration to complete.

### CUJ 2: Agent Reports a Foreign or Non-Standard Vehicle

*   **Given**: An enforcement agent opens the new-report modal (`AgentNewReportModal.vue`) on the street for a Belgian or diplomatic car and attaches the required violation photos.
*   **When**: They select `Non-standard / Foreign` and enter the plate string.
*   **Then**: The form accepts the plate without pattern warnings and submits the report with `plateType: 'OTHER'`, preserving the uppercase trimmed display string.

### CUJ 3: Agent Submits a Mismatched Standard Plate

*   **Given**: An agent or owner selects `France` and types a legacy or unusual French plate (between 2 and 15 alphanumeric characters) that does not match SIV or FNI.
*   **When**: They leave the plate input field (`blur`).
*   **Then**: A non-blocking amber inline hint asks them to double-check or switch plate type, leaving the raw uppercase text unmangled so pattern mismatches do not block submission.

### CUJ 4: Police Searches Across Misclassified Origins

*   **Given**: An owner registered `123 تونس 4567` under `Tunisia (Standard)` (`plateNumberNormalized: '1234567'`), and an agent later logged a report for `123 TUN 4567` under `Non-standard / Foreign`.
*   **When**: A police officer types `123 TUN 4567` or `1234567` into `PoliceSearchBar.vue`.
*   **Then**: Search normalizes the query (matching both raw alphanumeric and token-stripped candidates against `plateNumberNormalized`) without requiring a plate type or photo, returning both the vehicle and the report with their respective origin badges.

## Technical Plan (Architecture)

### 1. Declarative Plate Rules & Minimal Backend Core

To avoid duplicating UI metadata in `functions/` while preventing normalization drift between frontend and backend:

*   **Types:**
    *   `PlateType`: `'FR' | 'TN_STD' | 'TN_RS' | 'OTHER'`
    *   `CountryCode` (derived 1:1 in UI/domain, **not** persisted in Firestore): `'FR' | 'TN' | 'OTHER'`
*   **Backend (`functions/src/domain/value-objects/plate.ts`):** Pure, zero-dependency functions for `isValidPlateType(type)`, `normalizePlateForType(raw, plateType)` (returning `{ normalized, canonical, plateKey, displayPlate }`), and `isValidBaselinePlate(normalized)` (enforcing 2–15 `[A-Z0-9]` characters).
*   **Frontend (`front/app/utils/plateRules.ts`):** References the same normalization/keying rules (verified by a cross-package unit parity test) and adds UI-only metadata: `labelKey`, `placeholder`, `hintKey`, and `softRegex`:
    *   `FR`: `softRegex` `/^(?:[A-Z]{2}\d{3}[A-Z]{2}|\d{1,4}[A-Z]{2,3}\d{2,3})$/` on `normalized`; formats SIV as `AA-123-AA` and FNI as `1234-AB-56`.
    *   `TN_STD`: strips BiDi chars, `تونس`, and digit-adjacent `TUN`/`TN` (`(?:\b|(?<=\d))(?:TUN|TN)(?:\b|(?=\d))`). Preserves the left/right group separator (`-`) in `canonical` (e.g., `12 تونس 3456` → `12-3456`, `123 تونس 456` → `123-456`; if entered without a separator and length is 5–7 digits, splits before the last 4 digits so `1234567` → `123-4567`). `softRegex` `/^\d{1,3}-\d{1,4}$/` on `canonical`; formats as `${left} تونس ${right}`.
    *   `TN_RS`: strips BiDi chars, `RS` (`(?:\b|(?<=\d))RS(?:\b|(?=\d))`), and Arabic `ن ت` / `نت`. `softRegex` `/^\d{1,6}$/` on `normalized`; formats as `${normalized} RS`.
    *   `OTHER`: no token stripping, no `softRegex`; `displayPlate` preserves `raw.trim().toUpperCase()`.

### 2. Input Normalization & Formatting Pipeline

1.  **While typing:** The input stores raw user text without injecting hyphens or slicing characters. A live preview badge below the input renders `formatDisplay(raw, plateType)` when `softRegex` matches.
2.  **On `blur`:** If `softRegex` matches (or for `OTHER`), the input updates to `displayPlate`; if `softRegex` fails, the input keeps `raw.trim().toUpperCase()` without mangling characters and displays a non-blocking amber inline hint.
3.  **Submission bounds:** Frontend and backend both enforce the 2–15 `[A-Z0-9]` baseline length bound on `plateNumberNormalized` before submitting. Existing unconditional upload checks (`carteGriseUrl` in `AddCarUseCase`; 2–3 `context`/`plate` photos in `CreateReportUseCase`) already cover `OTHER` without extra `requiresPhoto` flags.

### 3. Data Flow & Dual-Key Firestore Model

```text
  User Input + plateType
           |
           v
  [Strip BiDi + type-specific tokens: تونس/TUN/TN for TN_STD; RS/نت/ن ت for TN_RS]
           |
           v
  plateNumberNormalized = [A-Z0-9] uppercase (2..15 chars)
  plateKey              = "${plateType}__${canonical}"  (e.g. "TN_STD__12-3456")
  plateNumber (display) = formatDisplay(raw, plateType) (or raw.trim().toUpperCase() on mismatch)
           |
           +---> Owner Add Car / Check Plate:
           |       car.id = carRepository.generateId()
           |       Uniqueness: query cars where plateKey == plateKey (active-first, ignoring archived/rejected)
           |       (Fallback for FR: query plateNumberNormalized == normalized where plateType is absent or 'FR',
           |        or getById(normalized) for legacy French docs)
           |
           +---> Agent Report / Police Search:
                   Report stores plateType, plateKey, plateNumber (display), and plateNumberNormalized.
                   IssueFineUseCase / owner matching prefers exact plateKey first, falling back to
                   plateNumberNormalized only when no plateKey matches and only a single active car matches.
                   Police search normalizes queries with candidate token stripping against plateNumberNormalized.
```

## Alternatives Considered

### Alternative A: As-You-Type Hyphen Injection (Current `formatFrenchPlate` Behavior)

*   **Pros**: Users see hyphens inserted immediately without waiting for `blur`.
*   **Cons**: Mutating the input value on every keystroke causes cursor jumps on mobile keyboards, prevents single-keystroke deletion past auto-inserted hyphens, and truncates characters if the user types before selecting the right plate type.
*   **Reason for Rejection**: Live preview badge plus conditional formatting on `blur` gives immediate visual feedback without fighting cursor edits or truncating input.

### Alternative B: Immediate Multi-Country European Rulebook (DE, BE, IT, ES, etc.)

*   **Pros**: Country-specific placeholders and soft warnings for every foreign car parked in Tunisia or France.
*   **Cons**: European plate formats differ significantly (`B-AB 1234` in Germany vs. `1-ABC-123` in Belgium vs. `AA-123-AA` in France), creating ongoing regex maintenance for low-volume edge cases.
*   **Reason for Rejection**: Starting with `France`, `Tunisia (Standard)`, `Tunisia (RS)`, and `Non-standard / Foreign` covers foreign vehicles today without maintenance overhead.

### Alternative C: Scoped-Only Lookup (`plateKey` Only, No Unscoped `plateNumberNormalized` Index)

*   **Pros**: Prevents cross-origin match overlap in queries.
*   **Cons**: If an enforcement agent erroneously logs a Tunisian car under `Non-standard / Foreign` (`OTHER__1234567`) while the owner registered it under `Tunisia (Standard)` (`TN_STD__123-4567`), report-to-owner matching and police searches miss the link.
*   **Reason for Rejection**: Storing both `plateKey` (scoped uniqueness) and `plateNumberNormalized` (unscoped search/matching) prevents registration collisions while preserving cross-origin lookup.

### Alternative D: `plateKey` as Deterministic `car.id` or Separate `plate_locks` Collection

*   **Pros**: Atomic uniqueness at the Firestore document level without relying on transaction query semantics.
*   **Cons**: Using `plateKey` as `car.id` collides when re-registering a previously `rejected` or `archived` plate; maintaining a separate `plate_locks` collection adds another collection that must be kept in sync across every rejection, archival, and deletion flow.
*   **Reason for Rejection**: Querying `plateKey` on `cars` with auto-generated `car.id` avoids migration of legacy French vehicles and requires no extra lock collection.

## Non-Functional Requirements

*   **Security & Input Bounds:** Backend Cloud Functions enforce a 2–15 character `[A-Z0-9]` limit on `plateNumberNormalized` and validate `plateType` against the known enum. Existing `carteGriseUrl` and report photo path validations remain unconditional.
*   **Backward Compatibility:** Legacy `cars` and `reports` documents without `plateType`, `plateKey`, or `plateNumberNormalized` default to `plateType: 'FR'` on read, and `FirestoreCarRepository` preserves its `plateNumberNormalized` and `getById(normalized)` fallbacks for existing French vehicles (filtering out non-`'FR'` cars).
*   **Bundle Size:** `plateRules.ts` remains zero-dependency TypeScript so adding new countries does not add external libraries to the Nuxt client bundle.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `functions/src/domain/value-objects/plate.ts` (Modify)
*   **Type / Scope**: Backend domain value object.
*   **Proposed Changes**: Export `PlateType` (`'FR' | 'TN_STD' | 'TN_RS' | 'OTHER'`), `CountryCode` (`'FR' | 'TN' | 'OTHER'`), `isValidPlateType(type)`, `isValidBaselinePlate(normalized)` (2–15 `[A-Z0-9]` chars), `deriveCountryCode(plateType)`, and `normalizePlateForType(raw, plateType)` returning `{ normalized, canonical, plateKey, displayPlate }` (preserving `TN_STD` group boundaries and keeping `OTHER` raw trimmed uppercase). Keep `normalizePlate` and `isValidPlateFormat` (used for French format checks and legacy tests), plus all existing storage path validators.

#### 2. `front/app/utils/plateRules.ts` (Create) & `front/app/composables/useVehicleValidation.ts` (Modify)
*   **Type / Scope**: Frontend plate rule registry and Nuxt validation composable.
*   **Proposed Changes**: Define `PLATE_RULES` with `labelKey`, `placeholder`, `hintKey`, `softRegex`, and formatting/normalization helpers matching `functions/src/domain/value-objects/plate.ts`. Update `useVehicleValidation.ts` to expose `PLATE_RULES`, `normalizePlate` (kept for backward compatibility), `normalizePlateForType`, `formatPlateOnBlur`, `getPlatePreview`, `getSoftPlateWarning`, and `isBaselinePlateValid`.

#### 3. `functions/src/domain/entities/car.entity.ts` & `functions/src/domain/entities/report.entity.ts` (Modify)
*   **Type / Scope**: Backend domain entities.
*   **Proposed Changes**: Add optional `plateType?: PlateType` and `plateKey?: string` to `Car` and `Report`, and add optional `plateNumberNormalized?: string` to `Report`.

#### 4. `functions/src/domain/repositories/car.repository.ts` & `functions/src/infrastructure/adapters/persistence/FirestoreCarRepository.ts` (Modify)
*   **Type / Scope**: Persistence port and Firestore adapter.
*   **Proposed Changes**: Add `getByPlateKey(plateKey: string, plateType: PlateType, normalizedPlate: string, tx?: TransactionContext): Promise<Car | null>`. Query `cars` by `where('plateKey', '==', plateKey)` excluding `archived` and `rejected` (preferring `active` first, matching `getByPlateNumber`). When `plateType === 'FR'` and no `plateKey` match exists, fall back to `plateNumberNormalized` (ignoring docs with a non-`'FR'` `plateType`) and `getById(normalizedPlate)`. Keep `getAllByPlateNumber` querying `plateNumberNormalized` across all origins.

#### 5. `functions/src/application/usecases/car/add-car.ts` & `functions/src/application/usecases/car/check-plate.ts` (Modify)
*   **Type / Scope**: Car application use cases.
*   **Proposed Changes**: Accept optional `plateType?: PlateType` (default `'FR'`) in `AddCarRequest` and `CheckPlateAvailabilityUseCase`. Normalize via `normalizePlateForType`, enforce `isValidBaselinePlate`, check uniqueness via `getByPlateKey`, and in `AddCarUseCase` switch `car.id` to `this.carRepository.generateId()`. Persist `plateType`, `plateKey`, `plateNumber` (`displayPlate`), and `plateNumberNormalized` (keeping `carteGriseUrl` unconditional).

#### 6. `functions/src/application/usecases/report/create-report.ts`, `update-report-plate.ts`, & `fine/issue-fine.ts` (Modify)
*   **Type / Scope**: Report and fine application use cases.
*   **Proposed Changes**: Accept optional `plateType?: PlateType` (default `'FR'`) in `create-report.ts` and `update-report-plate.ts` (`UpdatePendingReportPlateUseCase`). Replace `isValidPlateFormat` with `isValidBaselinePlate` + `isValidPlateType`. In `update-report-plate.ts`, update the L54 no-op guard to also check `plateType !== (report.plateType ?? 'FR')`. Persist `plateType`, `plateKey`, `plateNumber`, and `plateNumberNormalized`. In `issue-fine.ts` (or vehicle matching helper), prefer exact `plateKey` match first before falling back to an unambiguous single-match `plateNumberNormalized`.

#### 7. `front/app/stores/cars.ts` & `front/app/stores/reports.ts` (Modify)
*   **Type / Scope**: Pinia stores and Firestore converters.
*   **Proposed Changes**: Add optional `plateType` and `plateKey` to frontend `Car`/`Report` interfaces (and `plateNumberNormalized` to `Report`), update `carConverter` and `normalizeReportFromFirestore`, pass `plateType` in `checkPlate`, `addCar`, and `updatePendingReportPlate`, and update `getCarByPlate` to query `plateNumberNormalized` using candidate token-stripped normalization.

#### 8. `front/app/components/molecules/PlateInputField.vue` (Create)
*   **Type / Scope**: Reusable Nuxt UI molecule.
*   **Proposed Changes**: Encapsulate the 4-option `plateType` selector (`FR`, `TN_STD`, `TN_RS`, `OTHER`), text input with dynamic placeholder and Tunisian helper hint, live formatted preview badge while typing, `onBlur` conditional formatting, baseline 2–15 char validation error, and amber non-blocking soft warning.

#### 9. `OwnerAddCarModal.vue`, `AgentNewReportModal.vue`, `front/app/pages/agent/index.vue`, & `front/app/pages/police/index.vue` (Modify)
*   **Type / Scope**: Frontend forms and police search/fine UI.
*   **Proposed Changes**: Integrate `PlateInputField.vue` into `OwnerAddCarModal.vue`, `AgentNewReportModal.vue`, the inline plate-edit modal in `front/app/pages/agent/index.vue`, and `fineForm.plateNumber` in `front/app/pages/police/index.vue`. Update `filterList` in `front/app/pages/police/index.vue` to normalize search terms (stripping `TUN`/`TN`/`تونس`/`RS` candidate tokens) against `plateNumberNormalized` and `plateNumber`.

#### 10. `OwnerCarCard.vue`, `OwnerFineCard.vue`, `PoliceReportsTab.vue`, `PoliceCarsTab.vue`, & `front/i18n/locales/*.json` (Modify)
*   **Type / Scope**: Origin badges and localization (`front/i18n/locales/en.json`, `front/i18n/locales/fr.json`).
*   **Proposed Changes**: Render an origin badge (`FR`, `TN`, `RS`, `Foreign`) derived from `plateType` (defaulting legacy docs to `FR`) and add i18n keys for plate type labels, Tunisian guidance, soft warnings, and badges.

#### 11. Unit & Cypress E2E Tests (Create / Modify)
*   **Type / Scope**:
    *   `functions/tests/unit/plate-rules.spec.ts` (Create) & `functions/tests/unit/add-car.spec.ts` (Create)
    *   `functions/tests/unit/check-plate.spec.ts`, `create-report.spec.ts`, `update-report-plate.spec.ts`, `car-repository-plate.spec.ts` (Modify)
    *   `front/tests/plateValidation.spec.ts` (Create — includes parity check against backend normalization/keying)
    *   `e2e/cypress/e2e/country-plate-ux.cy.ts` (Create) & `e2e/cypress/support/helpers.ts` (Modify if `cleanupRunData` needs `plateKey`/auto-ID cleanup support)
*   **Proposed Changes**: Unit tests cover BiDi stripping, `TN_STD` boundary preservation (`12-3456` vs `123-456`), spaceless `123TUN4567`, `TN_RS`, soft-warning non-blocking, `plateKey` uniqueness with `FR` fallback, and `plateKey`-first fine matching. Cypress E2E tests verify owner registration of Tunisian (`TN_STD`, `TN_RS`) and `Non-standard / Foreign` plates, soft-warning submission on mismatched `FR` plates, agent reporting/plate-editing across origins, and police cross-origin search.

### Verification Plan

*   **Compilation/Build**:
    *   Backend: `cd functions && npm run build` (`tsc`)
    *   Frontend: `cd front && npm run build` (`nuxt build`)
*   **Unit Tests**:
    *   Backend: `cd functions && npm run test:unit` (`vitest run tests/unit`)
    *   Frontend: `cd front && npm test` (`vitest run`)
*   **Static Analysis & Linting**:
    *   Backend: `cd functions && npm run lint` (`eslint .`)
    *   Frontend: `cd front && npm run lint` (`eslint .`)
*   **E2E / Cypress**:
    *   Cypress E2E: run `e2e/cypress/e2e/country-plate-ux.cy.ts` and existing `vehicle-registration-and-triage.cy.ts` / `vehicle-and-enforcement-handoff.cy.ts` specs against staging/local environment.

--------------------------------------------------------------------------------

<!-- Provenance: Indicates initial structural drafting via EGM. -->

*Drafted with EGM*
