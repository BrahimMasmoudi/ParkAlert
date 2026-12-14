export type PlateType = 'FR' | 'TN_STD' | 'TN_RS' | 'OTHER'
export type CountryCode = 'FR' | 'TN' | 'OTHER'

export interface NormalizedPlateResult {
  normalized: string
  canonical: string
  plateKey: string
  displayPlate: string
}

export interface PlateRule {
  type: PlateType
  countryCode: CountryCode
  labelKey: string
  badgeLabel: string
  placeholder: string
  hintKey?: string
  softWarningKey?: string
  softRegex?: RegExp
}

const BIDI_CONTROL_REGEX = /[\u200E\u200F\u202A-\u202E]/g
const TN_STD_TOKEN_REGEX = /(?:تونس|(?:\b|(?<=\d))(?:TUN|TN)(?:\b|(?=\d)))/gi
const TN_RS_TOKEN_REGEX = /(?:ن\s*ت|نت|(?:\b|(?<=\d))RS(?:\b|(?=\d)))/gi
const BASELINE_PLATE_REGEX = /^[A-Z0-9]{2,15}$/

export const PLATE_RULES: Record<PlateType, PlateRule> = {
  FR: {
    type: 'FR',
    countryCode: 'FR',
    labelKey: 'plate.types.FR',
    badgeLabel: 'FR',
    placeholder: 'AB-123-CD',
    softWarningKey: 'plate.warnings.FR',
    softRegex: /^(?:[A-Z]{2}\d{3}[A-Z]{2}|\d{1,4}[A-Z]{2,3}\d{2,3})$/,
  },
  TN_STD: {
    type: 'TN_STD',
    countryCode: 'TN',
    labelKey: 'plate.types.TN_STD',
    badgeLabel: 'TN',
    placeholder: '9999 \u200Eتونس\u200E 123',
    hintKey: 'plate.hints.TN_STD',
    softWarningKey: 'plate.warnings.TN_STD',
    softRegex: /^\d{1,4}-\d{1,3}$/,
  },
  TN_RS: {
    type: 'TN_RS',
    countryCode: 'TN',
    labelKey: 'plate.types.TN_RS',
    badgeLabel: 'RS',
    placeholder: '123456 RS',
    hintKey: 'plate.hints.TN_RS',
    softWarningKey: 'plate.warnings.TN_RS',
    softRegex: /^\d{1,6}$/,
  },
  OTHER: {
    type: 'OTHER',
    countryCode: 'OTHER',
    labelKey: 'plate.types.OTHER',
    badgeLabel: 'INT',
    placeholder: 'B-AB 1234',
    hintKey: 'plate.hints.OTHER',
  },
}

export const PLATE_TYPE_OPTIONS: PlateType[] = ['FR', 'TN_STD', 'TN_RS', 'OTHER']

export function deriveCountryCode(plateType: PlateType = 'FR'): CountryCode {
  return PLATE_RULES[plateType]?.countryCode ?? 'FR'
}

export function normalizePlate(plate: string): string {
  return String(plate || '')
    .replace(BIDI_CONTROL_REGEX, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

export function isBaselinePlateValid(normalized: string): boolean {
  return BASELINE_PLATE_REGEX.test(normalized)
}

export function normalizePlateForType(raw: string, plateType: PlateType = 'FR'): NormalizedPlateResult {
  const cleanedRaw = String(raw ?? '').replace(BIDI_CONTROL_REGEX, '').trim()
  const upperRaw = cleanedRaw.toUpperCase()

  if (plateType === 'TN_STD') {
    const withoutTokens = upperRaw.replace(TN_STD_TOKEN_REGEX, ' ').trim()
    const normalized = withoutTokens.replace(/[^A-Z0-9]/g, '')
    const numericGroups = withoutTokens.split(/[^0-9]+/).filter(Boolean)

    let left = ''
    let right = ''
    if (!/[A-Z]/.test(normalized)) {
      if (numericGroups.length >= 2) {
        left = numericGroups[0] ?? ''
        right = numericGroups.slice(1).join('')
      } else if (/^\d{5,7}$/.test(normalized)) {
        left = normalized.slice(0, 4)
        right = normalized.slice(4)
      }
    }

    const isStandardTn = /^\d{1,4}$/.test(left) && /^\d{1,3}$/.test(right)
    const canonical = isStandardTn ? `${left}-${right}` : normalized
    const displayPlate = isStandardTn ? `${left} \u200Eتونس\u200E ${right}` : upperRaw
    return {
      normalized,
      canonical,
      plateKey: `${plateType}__${canonical}`,
      displayPlate,
    }
  }

  if (plateType === 'TN_RS') {
    const withoutTokens = upperRaw.replace(TN_RS_TOKEN_REGEX, ' ').trim()
    const normalized = withoutTokens.replace(/[^A-Z0-9]/g, '')
    const isStandardRs = /^\d{1,6}$/.test(normalized)
    const displayPlate = isStandardRs ? `${normalized} RS` : upperRaw
    return {
      normalized,
      canonical: normalized,
      plateKey: `${plateType}__${normalized}`,
      displayPlate,
    }
  }

  const normalized = upperRaw.replace(/[^A-Z0-9]/g, '')
  if (plateType === 'FR') {
    let displayPlate = upperRaw
    const sivMatch = normalized.match(/^([A-Z]{2})(\d{3})([A-Z]{2})$/)
    const fniMatch = normalized.match(/^(\d{1,4})([A-Z]{2,3})(\d{2,3})$/)
    if (sivMatch) {
      displayPlate = `${sivMatch[1]}-${sivMatch[2]}-${sivMatch[3]}`
    } else if (fniMatch) {
      displayPlate = `${fniMatch[1]}-${fniMatch[2]}-${fniMatch[3]}`
    }
    return {
      normalized,
      canonical: normalized,
      plateKey: `${plateType}__${normalized}`,
      displayPlate,
    }
  }

  return {
    normalized,
    canonical: normalized,
    plateKey: `${plateType}__${normalized}`,
    displayPlate: upperRaw,
  }
}

export function matchesSoftPlatePattern(raw: string, plateType: PlateType): boolean {
  const rule = PLATE_RULES[plateType]
  if (!rule.softRegex) return true
  const { canonical } = normalizePlateForType(raw, plateType)
  return rule.softRegex.test(canonical)
}

export function extractSearchPlateCandidates(raw: string): string[] {
  const candidates = new Set<string>()
  const base = normalizePlate(raw)
  if (base) candidates.add(base)
  const tnStd = normalizePlateForType(raw, 'TN_STD').normalized
  if (tnStd) candidates.add(tnStd)
  const tnRs = normalizePlateForType(raw, 'TN_RS').normalized
  if (tnRs) candidates.add(tnRs)
  return Array.from(candidates)
}
