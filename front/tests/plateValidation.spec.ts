import { describe, expect, it } from 'vitest'
import {
  extractSearchPlateCandidates,
  isBaselinePlateValid,
  matchesSoftPlatePattern,
  normalizePlateForType,
  type PlateType,
} from '../app/utils/plateRules'
import { normalizePlateForType as backendNormalizePlateForType } from '../../functions/src/domain/value-objects/plate'

describe('front plateRules & parity with backend', () => {
  const parityCases: Array<[string, PlateType]> = [
    ['aa123bb', 'FR'],
    ['1234 ab 56', 'FR'],
    ['123 TUN 4567', 'TN_STD'],
    ['12 تونس 3456', 'TN_STD'],
    ['1234567', 'TN_STD'],
    ['123456 RS', 'TN_RS'],
    ['tn-123-ab', 'OTHER'],
  ]

  it.each(parityCases)('matches backend normalization and plateKey for %s (%s)', (raw, plateType) => {
    expect(normalizePlateForType(raw, plateType)).toEqual(backendNormalizePlateForType(raw, plateType))
  })

  it('evaluates soft validation patterns without blocking baseline bounds', () => {
    expect(matchesSoftPlatePattern('AB-123-CD', 'FR')).toBe(true)
    expect(matchesSoftPlatePattern('123-A-45', 'FR')).toBe(false)
    expect(isBaselinePlateValid(normalizePlateForType('123-A-45', 'FR').normalized)).toBe(true)

    expect(matchesSoftPlatePattern('123 4567', 'TN_STD')).toBe(true)
    expect(matchesSoftPlatePattern('123456', 'TN_RS')).toBe(true)
    expect(matchesSoftPlatePattern('B-AB 1234', 'OTHER')).toBe(true)
  })

  it('extracts search candidates across raw and token-stripped forms', () => {
    expect(extractSearchPlateCandidates('123 TUN 4567')).toEqual(['123TUN4567', '1234567'])
  })
})
