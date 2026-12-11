# Country-Based License Plate UX (Smart Formatting & Soft Validation)

*   **Author:** BrahimMasmoudi
*   **Status:** Draft
*   **Date:** 2026-12-10

--------------------------------------------------------------------------------

## Overview

ParkAlert allows vehicle owners to register their cars, enforcement agents to report parking violations, and police officers to search vehicle and report records. Today, the application enforces French license plate rules everywhere: the frontend (`front/app/composables/useVehicleValidation.ts`) formats and validates only French SIV/FNI plates, and the backend (`functions/src/domain/value-objects/plate.ts`) rejects any plate that does not match French SIV or FNI patterns.

This design introduces a **plate type selector** (`France`, `Tunisia Standard`, `Tunisia RS`, and `Non-standard / Foreign`) across vehicle registration, violation reporting, and report plate correction. The selected plate type drives input placeholders, user guidance, display formatting, and non-blocking soft warnings, while keeping police search unrestricted across all plate origins.

## The Problem

1. **Blocked Tunisian and foreign vehicles:** ParkAlert is used in both France and Tunisia, where vehicles include Tunisian standard plates (`123 تونس 4567`), Tunisian *Régime Suspensif* (`RS`) plates, and foreign cars (for example, a French car parked in Tunisia). Strict French regex validation blocks owners and agents from submitting these plates.
2. **Input friction and silent data loss:** The current `normalizePlate` function strips all non-alphanumeric characters (`[^A-Z0-9]`), which silently removes Arabic `تونس` without guiding users on what to enter or handling `TUN`/`TN` prefixes consistently. Meanwhile, `formatFrenchPlate` rewrites the input on every keystroke and truncates SIV-like strings at 7 characters, causing cursor jumps on mobile keyboards and breaking input when a user switches plate types mid-entry.
3. **Cross-country collisions vs. missed lookups:** Using a bare normalized plate string as a unique identifier risks collisions between countries, whereas strictly scoping lookups by plate type would cause a mismatch if an agent in a hurry logs a Tunisian car under `Non-standard / Foreign` while the owner registered it as `Tunisia Standard`.

## Goals

*   **Multi-origin plate entry:** Support `France`, `Tunisia Standard`, `Tunisia RS`, and `Non-standard / Foreign` across owner registration, agent reporting, and report plate correction.
*   **Non-blocking soft validation:** Show a calm inline warning when a standard plate does not match the expected pattern, without blocking submission or forcing an extra photo upload.
*   **Friction-free input behavior:** Provide clear placeholders and Tunisian guidance (entering the numbers left and right of `تونس`), preview formatting live without mutating the cursor mid-edit, and apply canonical formatting on `blur`.
*   **Evidence-backed foreign/non-standard plates:** Require an attached document or photo (*carte grise* for owners, violation evidence photo for agents) when `Non-standard / Foreign` is selected.
*   **Reliable cross-origin search and matching:** Prevent duplicate registrations within the same plate type while still allowing police search and report-to-owner matching to find records if the wrong plate type was selected.
*   **Lightweight extensibility:** Centralize plate rules in a declarative, zero-dependency configuration so adding new countries later requires only adding a rule entry.

## Non-Goals

*   Encoding strict or soft validation regexes for every European or North African country on day one (handled by `Non-standard / Foreign` for now).
*   Automatic camera OCR or license plate recognition from uploaded photos.
*   Adding a separate physical plate photo upload field to owner registration (the required *carte grise* is sufficient proof).
*   Migrating all existing French Firestore vehicle document IDs if backward-compatible reads can preserve existing bare IDs.

## Open Questions

*   None remaining.

## Critical User Journeys (CUJs)

### CUJ 1: Owner Registers a Tunisian Standard Vehicle

*   **Given**: A vehicle owner opens the add-car modal (`OwnerAddCarModal.vue`) and has their *carte grise* ready to upload.
*   **When**: They select `Tunisia Standard`, see the placeholder and hint to enter the numbers left and right of `تونس`, type `123 TUN 4567` (or `123 4567`), and leave the input field.
*   **Then**: The input strips `TUN` and formats as `123 تونس 4567` (stored with `plateKey` `TN_STD__1234567` and `normalizedPlate` `1234567`), shows no blocking error, and allows registration to complete.

### CUJ 2: Agent Reports a Foreign or Non-Standard Vehicle

*   **Given**: An enforcement agent opens the new-report modal (`AgentNewReportModal.vue`) on the street for a Belgian or diplomatic car.
*   **When**: They select `Non-standard / Foreign`, enter the plate string, and attach a violation evidence photo.
*   **Then**: The form accepts the plate without pattern warnings, verifies that an evidence photo is attached, and submits the report with `plateType: 'OTHER'`.

### CUJ 3: Agent Submits a Mismatched Standard Plate

*   **Given**: An agent or owner selects `France` and types a legacy or unusual French plate that does not match SIV or FNI.
*   **When**: They leave the plate input field (`blur`).
*   **Then**: A calm amber inline hint asks them to double-check or switch plate type, while the Submit button remains enabled so they are never blocked.

### CUJ 4: Police Searches Across Misclassified Origins

*   **Given**: An owner registered `1234567` under `Tunisia Standard`, and an agent later logged a report for `1234567` under `Non-standard / Foreign`.
*   **When**: A police officer types `1234567` into `PoliceSearchBar.vue`.
*   **Then**: Search queries `normalizedPlate` without requiring a plate type or photo, returning both the vehicle and the report with their respective origin badges.

## Technical Plan (Architecture)

### 1. Shared Declarative Plate Rules (`plateRules.ts`)
A zero-dependency TypeScript registry defines all supported plate types in one place (mirrored or shared between `front/` and `functions/`):

*   `PlateType`: `'FR' | 'TN_STD' | 'TN_RS' | 'OTHER'`
*   `CountryCode`: `'FR' | 'TN' | 'OTHER'`
*   Each entry in `PLATE_RULES[plateType]` specifies:
    *   `countryCode`: `'FR' | 'TN' | 'OTHER'`
    *   `label`: display label (e.g., `France`, `Tunisia (Standard)`, `Tunisia (RS)`, `Non-standard / Foreign`)
    *   `placeholder`: example string (e.g., `AA-123-AA`, `123 تونس 4567`, `123456 RS`, `Enter plate`)
    *   `hint`: optional helper text (for `TN_STD`: *"Type only the numbers left and right of تونس; TUN/TN/تونس are stripped automatically."*)
    *   `stripTokens`: optional array of regexes applied **only** to that type before normalization (for `TN_STD`: Arabic `تونس` and word-boundary `\b(TUN|TN)\b`; for `TN_RS`: `\bRS\b` and Arabic `نت` / `ن ت` if entered)
    *   `softRegex`: optional regex tested against the normalized string on `blur` (`undefined` for `OTHER`)
    *   `formatDisplay(normalized)`: pure function returning the canonical display string (e.g., `AA-123-BB`, `123 تونس 4567`, `123456 RS`, or uppercase trimmed input for `OTHER`)
    *   `requiresPhoto`: `boolean` (`true` only for `OTHER`)

### 2. Input Normalization & Formatting Pipeline
To avoid mobile cursor jumps and character truncation when switching plate types mid-entry:

1.  **While typing:** The input stores the raw user text without injecting hyphens or slicing characters. A helper strips Unicode BiDi control characters (`\u200E`, `\u200F`, `\u202A–\u202E`) and shows a live formatted preview badge below the input using `PLATE_RULES[plateType].formatDisplay(normalized)`.
2.  **On `blur`:** The input applies `formatDisplay(normalized)` to the field if `normalized` is non-empty, and evaluates `softRegex`.
3.  **Soft validation:** If `softRegex` exists and fails on `blur`, an amber inline hint is shown (*"Does not match standard [Country] format. Double-check or switch type."*). The Submit button stays enabled.
4.  **Photo check for `OTHER`:**
    *   In `OwnerAddCarModal.vue`: the existing required `carteGrise` upload satisfies `requiresPhoto`.
    *   In `AgentNewReportModal.vue` and `update-report-plate.ts`: at least one attached violation/plate photo (`photos` array with a `'plate'` or `'context'`/`'extra'` photo) satisfies `requiresPhoto`.

### 3. Data Flow & Dual-Key Firestore Model

```text
  User Input + plateType
           |
           v
  [Strip BiDi + type-specific tokens (تونس, TUN, TN)]
           |
           v
  normalized = [A-Z0-9] uppercase (2..15 chars)
  plateKey   = "${plateType}__${normalized}"   (e.g. "TN_STD__1234567")
  display    = formatDisplay(normalized)        (e.g. "123 تونس 4567")
           |
           +---> Owner Add Car / Check Plate:
           |       Query cars where plateKey == "${plateType}__${normalized}"
           |       (Fallback for FR: query plateNumberNormalized == normalized
           |        or getById(normalized) for legacy docs lacking plateKey)
           |
           +---> Agent Report / Police Search:
                   Report stores plateType, countryCode, plateNumber (display),
                   plateNumberNormalized (unscoped), and plateKey (scoped).
                   PoliceSearchBar queries plateNumberNormalized (unscoped)
                   so misclassified plates still surface with origin badges.
```

*   **Entity fields (`Car` and `Report`):**
    *   Keep existing `plateNumber` (stores `displayPlate`) and `plateNumberNormalized` (stores unscoped `normalized` `[A-Z0-9]`) so existing queries, UI cards, and audit logs continue working.
    *   Add `plateType: PlateType` (defaulting to `'FR'` when absent on legacy documents), `countryCode: CountryCode` (defaulting to `'FR'`), and `plateKey: string` (`${plateType}__${plateNumberNormalized}`).
*   **Uniqueness & legacy compatibility:**
    *   `FirestoreCarRepository` adds `getByPlateKey(plateKey, tx)` for `check-plate` and `add-car` uniqueness checks (ignoring `archived` and `rejected` cars, matching current behavior). For `plateType === 'FR'`, if no `plateKey` match is found, it falls back to `plateNumberNormalized` / `getById(normalized)` so legacy French cars without `plateKey` are still respected.
    *   `getAllByPlateNumber` (used by report-to-owner matching and police search) continues querying `plateNumberNormalized` so an agent picking `OTHER` for a `TN_STD` car still links/surfaces the vehicle.
*   **Backend validation (`functions/src/domain/value-objects/plate.ts`):**
    *   Replace the hard `FRENCH_PLATE_NORMALIZED_REGEX` rejection in `add-car`, `create-report`, and `update-report-plate` with baseline bounds: `plateNumberNormalized` must be 2–15 `[A-Z0-9]` characters, and `plateType` must be a valid member of `PLATE_RULES`.
    *   When `plateType === 'OTHER'`, require a valid `carteGrisePath` (for cars) or at least one valid `reportPhotoPath` (for reports).

## Alternatives Considered

### Alternative A: As-You-Type Hyphen Injection (Current `formatFrenchPlate` Behavior)

*   **Pros**: Users see hyphens inserted immediately without waiting for `blur`.
*   **Cons**: Mutating the input value on every keystroke causes cursor jumps on mobile keyboards, makes backspacing over inserted hyphens frustrating, and truncates characters if the user types before selecting the right plate type.
*   **Reason for Rejection**: Rejected by author: live preview badge plus formatting on `blur` gives immediate visual feedback without fighting cursor edits or truncating input.

### Alternative B: Immediate Multi-Country European Rulebook (DE, BE, IT, ES, etc.)

*   **Pros**: Country-specific placeholders and soft warnings for every foreign car parked in Tunisia or France.
*   **Cons**: European plate formats differ significantly (`B-AB 1234` in Germany vs. `1-ABC-123` in Belgium vs. `AA-123-AA` in France), creating ongoing regex maintenance for low-volume edge cases.
*   **Reason for Rejection**: Rejected by author: starting with `France`, `Tunisia (Standard)`, `Tunisia (RS)`, and a photo-backed `Non-standard / Foreign` option covers foreign vehicles today without maintenance overhead.

### Alternative C: Scoped-Only Lookup (`plateKey` Only, No Unscoped `plateNumberNormalized` Index)

*   **Pros**: Eliminates all possibility of cross-origin match overlap in queries.
*   **Cons**: If an enforcement agent in a hurry logs a Tunisian car under `Non-standard / Foreign` (`OTHER__1234567`) while the owner registered it under `Tunisia Standard` (`TN_STD__1234567`), report-to-owner matching and filtered police searches miss the link.
*   **Reason for Rejection**: Rejected by author: storing both `plateKey` (scoped uniqueness) and `plateNumberNormalized` (unscoped search/matching) prevents registration collisions while preserving cross-origin lookup.

### Alternative D: `plateKey` as Deterministic `car.id` or Separate `plate_locks` Collection

*   **Pros**: Atomic uniqueness at the Firestore document level without relying on transaction query semantics.
*   **Cons**: Using `plateKey` as `car.id` collides when re-registering a previously `rejected` or `archived` plate; maintaining a separate `plate_locks` collection adds another collection that must be kept in sync across every rejection, archival, and deletion flow.
*   **Reason for Rejection**: Rejected by author: querying `plateKey` on `cars` with auto-generated `car.id` avoids migration of legacy French vehicles and requires no extra lock collection.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Input Bounds:** Backend Cloud Functions must enforce a strict 2–15 character `[A-Z0-9]` limit on `plateNumberNormalized`, validate `plateType` against the known enum, and verify storage path ownership (`carteGrise/<uid>/...` or `reports/<uid>/...`) whenever `plateType === 'OTHER'`.
*   **Backward Compatibility:** Legacy `cars` and `reports` documents without `plateType` or `plateKey` must be treated as `FR` on read, and `FirestoreCarRepository` must preserve its `plateNumberNormalized` and `getById(normalized)` fallbacks for existing French vehicles.
*   **Bundle Size:** `plateRules.ts` must remain zero-dependency TypeScript so adding new countries does not increase Nuxt client bundle size with external i18n/regex libraries.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `functions/src/domain/value-objects/plateRules.ts` (Create) & `front/app/utils/plateRules.ts` (Create)
*   **Type / Scope**: Shared declarative rule registry (mirrored zero-dependency TypeScript modules for Firebase Functions and Nuxt frontend).
*   **Proposed Changes**: Define `PlateType = 'FR' | 'TN_STD' | 'TN_RS' | 'OTHER'`, `CountryCode = 'FR' | 'TN' | 'OTHER'`, and `PLATE_RULES: Record<PlateType, PlateRule>`. Each rule provides `countryCode`, `labelKey` (i18n key), `placeholder`, `hintKey`, `stripTokens` (BiDi removal + `تونس` and `\b(TUN|TN)\b` for `TN_STD`; `\bRS\b` and `ن ت` / `نت` for `TN_RS`), `softRegex`, `formatDisplay(normalized)`, and `requiresPhoto`. Export `normalizePlateForType(raw, plateType)`, `buildPlateKey(plateType, normalized)`, and `validateSoftPlate(raw, plateType)`.

#### 2. `functions/src/domain/value-objects/plate.ts` (Modify)
*   **Type / Scope**: Backend domain value object.
*   **Proposed Changes**: Keep `normalizePlate(plateNumber)` for unscoped `[A-Z0-9]` normalization, and add `isValidPlateType(type)` and `isValidBaselinePlate(normalized)` enforcing 2–15 alphanumeric characters instead of `FRENCH_PLATE_NORMALIZED_REGEX`. Preserve existing storage path validators (`isValidRegistrationPath`, `isValidReportPath`).

#### 3. `functions/src/domain/entities/car.entity.ts` & `functions/src/domain/entities/report.entity.ts` (Modify)
*   **Type / Scope**: Domain entities.
*   **Proposed Changes**: Add optional `plateType?: PlateType`, `countryCode?: CountryCode`, and `plateKey?: string` to `Car` and `Report` interfaces (optional on read for backward compatibility with legacy `FR` documents).

#### 4. `functions/src/domain/repositories/car.repository.ts` & `functions/src/infrastructure/adapters/persistence/FirestoreCarRepository.ts` (Modify)
*   **Type / Scope**: Persistence port and Firestore adapter.
*   **Proposed Changes**: Add `getByPlateKey(plateKey: string, plateType: PlateType, normalizedPlate: string, tx?: TransactionContext): Promise<Car | null>`. Query `cars` by `where('plateKey', '==', plateKey)` excluding `archived` and `rejected`. When `plateType === 'FR'` and no `plateKey` match exists, fall back to `plateNumberNormalized` and `getById(normalizedPlate)` for legacy French cars. Keep `getAllByPlateNumber` querying `plateNumberNormalized` across all origins.

#### 5. `functions/src/application/usecases/car/add-car.ts` & `functions/src/application/usecases/car/check-plate.ts` (Modify)
*   **Type / Scope**: Car application use cases.
*   **Proposed Changes**: Accept `plateType` (default `'FR'`) in request payloads. Normalize via `normalizePlateForType`, enforce `isValidBaselinePlate`, require valid `carteGrisePath` when `plateType === 'OTHER'`, compute `plateKey` and `displayPlate`, and check uniqueness via `getByPlateKey`. Persist `plateType`, `countryCode`, `plateKey`, `plateNumber` (`displayPlate`), and `plateNumberNormalized`.

#### 6. `functions/src/application/usecases/report/create-report.ts` & `functions/src/application/usecases/report/update-report-plate.ts` (Modify)
*   **Type / Scope**: Report application use cases.
*   **Proposed Changes**: Accept `plateType` (default `'FR'`). Replace strict French regex checks with `isValidBaselinePlate` and `isValidPlateType`. When `plateType === 'OTHER'`, verify at least one valid evidence photo path is present on the report (including existing report photos during `update-report-plate`). Persist `plateType`, `countryCode`, `plateKey`, `plateNumber` (`displayPlate`), and `plateNumberNormalized`.

#### 7. `firestore.indexes.json` (Modify)
*   **Type / Scope**: Firestore index configuration.
*   **Proposed Changes**: Add a single-field or composite index on `cars.plateKey` (and `reports.plateKey` if filtered queries are added) so `getByPlateKey` queries execute without missing-index errors.

#### 8. `front/app/composables/useVehicleValidation.ts` (Modify)
*   **Type / Scope**: Nuxt validation composable.
*   **Proposed Changes**: Replace `formatFrenchPlate` and strict `isFrenchPlateValid` with `plateRules.ts`-backed helpers: `formatPlatePreview(raw, plateType)`, `formatPlateOnBlur(raw, plateType)`, `getSoftPlateWarning(raw, plateType)`, and `normalizePlateForType(raw, plateType)`.

#### 9. `front/app/components/molecules/PlateInputField.vue` (Create)
*   **Type / Scope**: Reusable Nuxt UI molecule.
*   **Proposed Changes**: Encapsulate the compact 4-option `plateType` selector (`France`, `Tunisia (Standard)`, `Tunisia (RS)`, `Non-standard / Foreign`), text input with dynamic placeholder and Tunisian helper hint, live formatted preview badge while typing, `onBlur` canonical formatting, and calm amber soft-warning message (non-blocking).

#### 10. `front/app/components/organisms/OwnerAddCarModal.vue` & `front/app/components/organisms/AgentNewReportModal.vue` (Modify)
*   **Type / Scope**: Owner and agent entry modals (plus report plate-edit modal if separate).
*   **Proposed Changes**: Replace the bare plate text input with `PlateInputField.vue`. Send `plateType` in API payloads (`checkPlate`, `addCar`, `createReport`, `updateReportPlate`). Gate submission on `plateType === 'OTHER'` only if the required `carteGrise` (owner) or evidence photo (agent) is missing.

#### 11. `front/app/components/molecules/PoliceSearchBar.vue` & Vehicle/Report Cards (Modify)
*   **Type / Scope**: Police search and display components.
*   **Proposed Changes**: Keep `PoliceSearchBar.vue` unrestricted (queries `plateNumberNormalized` without requiring `plateType` or photo). Render a small origin badge (`FR`, `TN`, `RS`, `Foreign`) on search results, car cards, and report cards based on `plateType` / `countryCode` (defaulting legacy docs to `FR`).

#### 12. `front/i18n/locales/*.json` (Modify)
*   **Type / Scope**: Frontend localization files.
*   **Proposed Changes**: Add translation keys for the 4 plate types, the Tunisian left/right-of-`تونس` helper text, soft-warning messages, and origin badges.

#### 13. Unit & Emulator Tests (Create / Modify)
*   **Type / Scope**: `functions/tests/unit/plate-rules.spec.ts` (Create), `functions/tests/unit/add-car.spec.ts` / `check-plate.spec.ts` / `create-report.spec.ts` / `update-report-plate.spec.ts` (Modify), and `front/tests/plateValidation.spec.ts` (Create).
*   **Proposed Changes**: Test BiDi stripping, `تونس`/`TUN`/`TN` token-boundary stripping (verifying foreign plates containing `TN` are untouched), `TN_RS` formatting, soft-warning edge cases, `OTHER` photo enforcement, `plateKey` uniqueness with `FR` legacy fallback, and cross-origin `plateNumberNormalized` search.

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
*   **E2E/Integration**:
    *   Emulator tests: `cd functions && npm run test:emulator` (`vitest run tests/emulator`) verifying `plateKey` queries and `firestore.indexes.json` compatibility.

--------------------------------------------------------------------------------

<!-- Provenance: Indicates initial structural drafting via EGM. -->

*Drafted with EGM*
