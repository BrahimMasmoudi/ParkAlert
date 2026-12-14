import {
  PLATE_RULES,
  PLATE_TYPE_OPTIONS,
  deriveCountryCode,
  extractSearchPlateCandidates,
  isBaselinePlateValid,
  matchesSoftPlatePattern,
  normalizePlate,
  normalizePlateForType,
  type CountryCode,
  type NormalizedPlateResult,
  type PlateRule,
  type PlateType,
} from '~/utils/plateRules'

export {
  PLATE_RULES,
  PLATE_TYPE_OPTIONS,
  deriveCountryCode,
  extractSearchPlateCandidates,
  isBaselinePlateValid,
  matchesSoftPlatePattern,
  normalizePlate,
  normalizePlateForType,
}
export type { CountryCode, NormalizedPlateResult, PlateRule, PlateType }

export const useVehicleValidation = () => {
  const formatPlateOnBlur = (raw: string, plateType: PlateType = 'FR'): string => {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed) return ''
    if (!matchesSoftPlatePattern(trimmed, plateType)) {
      return trimmed.toUpperCase()
    }
    return normalizePlateForType(trimmed, plateType).displayPlate
  }

  const getPlatePreview = (raw: string, plateType: PlateType = 'FR'): string => {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed) return ''
    if (!matchesSoftPlatePattern(trimmed, plateType)) return ''
    return normalizePlateForType(trimmed, plateType).displayPlate
  }

  const getSoftPlateWarningKey = (raw: string, plateType: PlateType = 'FR'): string | null => {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed) return null
    const { normalized } = normalizePlateForType(trimmed, plateType)
    if (!isBaselinePlateValid(normalized)) return null
    if (matchesSoftPlatePattern(trimmed, plateType)) return null
    return PLATE_RULES[plateType].softWarningKey ?? null
  }

  const isPlateBaselineValid = (raw: string, plateType: PlateType = 'FR'): boolean => {
    const { normalized } = normalizePlateForType(raw, plateType)
    return isBaselinePlateValid(normalized)
  }

  const isFrenchPlateValid = (plate: string): boolean => {
    if (!plate) return false
    return matchesSoftPlatePattern(plate.trim(), 'FR')
  }

  const formatFrenchPlate = (val: string): string => formatPlateOnBlur(val, 'FR')

  return {
    PLATE_RULES,
    PLATE_TYPE_OPTIONS,
    normalizePlate,
    normalizePlateForType,
    formatPlateOnBlur,
    getPlatePreview,
    getSoftPlateWarningKey,
    isPlateBaselineValid,
    isFrenchPlateValid,
    formatFrenchPlate,
    matchesSoftPlatePattern,
    extractSearchPlateCandidates,
  }
}
