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

let lastAppCheckExchange: { url: string; status?: number; body?: unknown } | null = null;

export function setLastAppCheckExchange(
  exchange: { url: string; status?: number; body?: unknown } | null,
): void {
  lastAppCheckExchange = exchange;
}

export function assertCallableSuccess(alias: `@${string}`, label: string): void {
  cy.wait(alias).then((interception) => {
    const status = interception.response?.statusCode;
    const hasAuth = Boolean(interception.request.headers.authorization);
    const appCheckHeader = interception.request.headers['x-firebase-appcheck'];
    const appCheckState = !appCheckHeader
      ? 'missing'
      : appCheckHeader === 'placeholder-token'
        ? 'placeholder'
        : 'present';
    const exchangeInfo =
      appCheckState === 'missing' && lastAppCheckExchange
        ? `, appCheckExchange=${JSON.stringify(lastAppCheckExchange)}`
        : '';
    const body = JSON.stringify(interception.response?.body ?? null);
    cy.window({ log: false }).then((win) => {
      const appCheckInfo = (win as unknown as Record<string, unknown>).__appCheckDebugInfo;
      const infoText = appCheckInfo ? `, appCheckInfo=${JSON.stringify(appCheckInfo)}` : '';
      expect(
        status,
        `${label} failed (status=${status}, hasAuth=${hasAuth}, appCheck=${appCheckState}${exchangeInfo}${infoText}, body=${body})`,
      ).to.eq(200);
    });
  });
}
