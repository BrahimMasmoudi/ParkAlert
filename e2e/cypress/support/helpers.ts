/**
 * Deterministically maps E2E_RUN_ID + suffix into a valid French SIV plate (AA-123-AA).
 */
export function generateRunPlate(runId: string, suffix = '0'): string {
  const input = `${runId}-${suffix}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const n = hash >>> 0;
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  const l1 = letters[n % letters.length];
  const l2 = letters[(n >>> 5) % letters.length];
  const digits = String((n >>> 10) % 1000).padStart(3, '0');
  const l3 = letters[(n >>> 20) % letters.length];
  const l4 = letters[(n >>> 25) % letters.length];
  return `${l1}${l2}-${digits}-${l3}${l4}`;
}
