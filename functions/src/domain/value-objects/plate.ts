import { DomainError } from '../errors/domain.error';

export type PlateType = 'FR' | 'TN_STD' | 'TN_RS' | 'OTHER';
export type CountryCode = 'FR' | 'TN' | 'OTHER';

export interface NormalizedPlateResult {
  normalized: string;
  canonical: string;
  plateKey: string;
  displayPlate: string;
}

const VALID_PLATE_TYPES: ReadonlySet<string> = new Set<PlateType>(['FR', 'TN_STD', 'TN_RS', 'OTHER']);
const FRENCH_PLATE_NORMALIZED_REGEX = /^(?:[A-Z]{2}\d{3}[A-Z]{2}|\d{1,4}[A-Z]{2,3}\d{2,3})$/;
const BASELINE_PLATE_REGEX = /^[A-Z0-9]{2,15}$/;
const BIDI_CONTROL_REGEX = /[\u200E\u200F\u202A-\u202E]/g;
const TN_STD_TOKEN_REGEX = /(?:تونس|(?:\b|(?<=\d))(?:TUN|TN)(?:\b|(?=\d)))/gi;
const TN_RS_TOKEN_REGEX = /(?:ن\s*ت|نت|(?:\b|(?<=\d))RS(?:\b|(?=\d)))/gi;

/**
 * Checks whether a value is a supported PlateType.
 */
export function isValidPlateType(type: unknown): type is PlateType {
  return typeof type === 'string' && VALID_PLATE_TYPES.has(type);
}

/**
 * Derives the 1:1 CountryCode from a PlateType.
 */
export function deriveCountryCode(plateType: PlateType): CountryCode {
  if (plateType === 'FR') return 'FR';
  if (plateType === 'TN_STD' || plateType === 'TN_RS') return 'TN';
  return 'OTHER';
}

/**
 * Normalizes a license plate into an uppercase alphanumeric identifier.
 */
export function normalizePlate(plateNumber: string): string {
  return String(plateNumber).replace(BIDI_CONTROL_REGEX, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Validates that a normalized plate meets the baseline 2..15 alphanumeric bound.
 */
export function isValidBaselinePlate(normalized: string): boolean {
  return typeof normalized === 'string' && BASELINE_PLATE_REGEX.test(normalized);
}

/**
 * Normalizes and formats a plate according to its PlateType.
 */
export function normalizePlateForType(raw: string, plateType: PlateType = 'FR'): NormalizedPlateResult {
  const cleanedRaw = String(raw ?? '').replace(BIDI_CONTROL_REGEX, '').trim();
  const upperRaw = cleanedRaw.toUpperCase();

  if (plateType === 'TN_STD') {
    const withoutTokens = upperRaw.replace(TN_STD_TOKEN_REGEX, ' ').trim();
    const normalized = withoutTokens.replace(/[^A-Z0-9]/g, '');
    const numericGroups = withoutTokens.split(/[^0-9]+/).filter(Boolean);

    let left = '';
    let right = '';
    if (!/[A-Z]/.test(normalized)) {
      if (numericGroups.length >= 2) {
        left = numericGroups[0];
        right = numericGroups.slice(1).join('');
      } else if (/^\d{5,7}$/.test(normalized)) {
        left = normalized.slice(0, normalized.length - 4);
        right = normalized.slice(-4);
      }
    }

    const isStandardTn = /^\d{1,3}$/.test(left) && /^\d{1,4}$/.test(right);
    const canonical = isStandardTn ? `${left}-${right}` : normalized;
    const displayPlate = isStandardTn ? `${left} تونس ${right}` : upperRaw;
    return {
      normalized,
      canonical,
      plateKey: `${plateType}__${canonical}`,
      displayPlate,
    };
  }

  if (plateType === 'TN_RS') {
    const withoutTokens = upperRaw.replace(TN_RS_TOKEN_REGEX, ' ').trim();
    const normalized = withoutTokens.replace(/[^A-Z0-9]/g, '');
    const isStandardRs = /^\d{1,6}$/.test(normalized);
    const displayPlate = isStandardRs ? `${normalized} RS` : upperRaw;
    return {
      normalized,
      canonical: normalized,
      plateKey: `${plateType}__${normalized}`,
      displayPlate,
    };
  }

  const normalized = upperRaw.replace(/[^A-Z0-9]/g, '');
  if (plateType === 'FR') {
    let displayPlate = upperRaw;
    const sivMatch = normalized.match(/^([A-Z]{2})(\d{3})([A-Z]{2})$/);
    const fniMatch = normalized.match(/^(\d{1,4})([A-Z]{2,3})(\d{2,3})$/);
    if (sivMatch) {
      displayPlate = `${sivMatch[1]}-${sivMatch[2]}-${sivMatch[3]}`;
    } else if (fniMatch) {
      displayPlate = `${fniMatch[1]}-${fniMatch[2]}-${fniMatch[3]}`;
    }
    return {
      normalized,
      canonical: normalized,
      plateKey: `${plateType}__${normalized}`,
      displayPlate,
    };
  }

  return {
    normalized,
    canonical: normalized,
    plateKey: `${plateType}__${normalized}`,
    displayPlate: upperRaw,
  };
}

/**
 * Generates unique normalized search candidates across raw and token-stripped forms.
 */
export function extractSearchPlateCandidates(raw: string): string[] {
  const candidates = new Set<string>();
  const base = normalizePlate(raw);
  if (base) candidates.add(base);
  const tnStd = normalizePlateForType(raw, 'TN_STD').normalized;
  if (tnStd) candidates.add(tnStd);
  const tnRs = normalizePlateForType(raw, 'TN_RS').normalized;
  if (tnRs) candidates.add(tnRs);
  return Array.from(candidates);
}

/**
 * Validates that a license plate matches supported SIV or FNI formats after normalization.
 */
export function isValidPlateFormat(plateNumber: string): boolean {
  if (typeof plateNumber !== 'string') return false;
  const normalized = normalizePlate(plateNumber);
  return FRENCH_PLATE_NORMALIZED_REGEX.test(normalized);
}

/**
 * Validates that a Storage path belongs cleanly to the caller's authorized upload prefix.
 */
function isValidScopedStoragePath(
  path: unknown,
  prefix: 'carteGrise' | 'transfers' | 'reports',
  callerUid: string
): path is string {
  if (typeof path !== 'string' || path.trim() === '' || !callerUid) {
    return false;
  }
  const trimmed = path.trim();
  if (
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.includes('://') ||
    trimmed.startsWith('/')
  ) {
    return false;
  }
  const expectedPrefix = `${prefix}/${callerUid}/`;
  if (!trimmed.startsWith(expectedPrefix)) {
    return false;
  }
  const remainder = trimmed.slice(expectedPrefix.length);
  return remainder.length > 0 && !remainder.includes('/');
}

/**
 * Validates that a vehicle registration document path belongs to `carteGrise/<callerUid>/<file>`.
 */
export function isValidRegistrationPath(path: unknown, callerUid: string): path is string {
  return isValidScopedStoragePath(path, 'carteGrise', callerUid);
}

/**
 * Validates that a transfer document path belongs to `transfers/<callerUid>/<file>`.
 */
export function isValidTransferPath(path: unknown, callerUid: string): path is string {
  return isValidScopedStoragePath(path, 'transfers', callerUid);
}

/**
 * Validates that a report evidence photo path belongs to `reports/<callerUid>/<file>`.
 */
export function isValidReportPath(path: unknown, callerUid: string): path is string {
  return isValidScopedStoragePath(path, 'reports', callerUid);
}

/**
 * Validates a trimmed rejection reason falls within the allowed 3..500 character range.
 */
export function validateRejectionReason(reason: unknown): string {
  if (typeof reason !== 'string') {
    throw new DomainError('INVALID_ARGUMENT', 'reason is required');
  }
  const trimmed = reason.trim();
  if (trimmed.length < 3 || trimmed.length > 500) {
    throw new DomainError('INVALID_ARGUMENT', 'Rejection reason must be between 3 and 500 characters');
  }
  return trimmed;
}
