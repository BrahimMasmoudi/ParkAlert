import { describe, expect, it } from 'vitest';
import {
  deriveCountryCode,
  extractSearchPlateCandidates,
  isValidBaselinePlate,
  isValidPlateType,
  normalizePlateForType,
} from '../../src/domain/value-objects/plate';

describe('plate value-object multi-origin rules', () => {
  it('validates plate types and derives country codes', () => {
    expect(isValidPlateType('FR')).toBe(true);
    expect(isValidPlateType('TN_STD')).toBe(true);
    expect(isValidPlateType('TN_RS')).toBe(true);
    expect(isValidPlateType('OTHER')).toBe(true);
    expect(isValidPlateType('DE')).toBe(false);

    expect(deriveCountryCode('FR')).toBe('FR');
    expect(deriveCountryCode('TN_STD')).toBe('TN');
    expect(deriveCountryCode('TN_RS')).toBe('TN');
    expect(deriveCountryCode('OTHER')).toBe('OTHER');
  });

  it('enforces 2..15 alphanumeric baseline bounds', () => {
    expect(isValidBaselinePlate('A')).toBe(false);
    expect(isValidBaselinePlate('AB')).toBe(true);
    expect(isValidBaselinePlate('123456789012345')).toBe(true);
    expect(isValidBaselinePlate('1234567890123456')).toBe(false);
    expect(isValidBaselinePlate('AB-123')).toBe(false);
  });

  it('preserves Tunisian standard group boundaries and strips BiDi/TUN/TN/تونس tokens', () => {
    const spaced = normalizePlateForType('\u200F3456 TUN 12\u200E', 'TN_STD');
    const differentSplit = normalizePlateForType('345 تونس 126', 'TN_STD');
    const spaceless = normalizePlateForType('9999TUN123', 'TN_STD');

    expect(spaced).toEqual({
      normalized: '345612',
      canonical: '3456-12',
      plateKey: 'TN_STD__3456-12',
      displayPlate: '3456 \u200Eتونس\u200E 12',
    });
    expect(differentSplit).toEqual({
      normalized: '345126',
      canonical: '345-126',
      plateKey: 'TN_STD__345-126',
      displayPlate: '345 \u200Eتونس\u200E 126',
    });
    expect(spaced.plateKey).not.toBe(differentSplit.plateKey);
    expect(spaceless).toEqual({
      normalized: '9999123',
      canonical: '9999-123',
      plateKey: 'TN_STD__9999-123',
      displayPlate: '9999 \u200Eتونس\u200E 123',
    });
  });

  it('handles TN_RS, FR, and OTHER without stripping TN from OTHER', () => {
    expect(normalizePlateForType('123456 RS', 'TN_RS')).toEqual({
      normalized: '123456',
      canonical: '123456',
      plateKey: 'TN_RS__123456',
      displayPlate: '123456 RS',
    });

    expect(normalizePlateForType('aa123bb', 'FR')).toEqual({
      normalized: 'AA123BB',
      canonical: 'AA123BB',
      plateKey: 'FR__AA123BB',
      displayPlate: 'AA-123-BB',
    });

    expect(normalizePlateForType('  tn-123-ab  ', 'OTHER')).toEqual({
      normalized: 'TN123AB',
      canonical: 'TN123AB',
      plateKey: 'OTHER__TN123AB',
      displayPlate: 'TN-123-AB',
    });
  });

  it('extracts search candidates across raw and token-stripped forms', () => {
    expect(extractSearchPlateCandidates('123 TUN 4567')).toEqual(['123TUN4567', '1234567']);
    expect(extractSearchPlateCandidates('123456 RS')).toEqual(['123456RS', '123456']);
  });
});
