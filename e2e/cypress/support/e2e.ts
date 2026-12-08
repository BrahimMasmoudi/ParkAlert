import './commands';

Cypress.on('window:before:load', (win) => {
  const debugToken = Cypress.env('FIREBASE_APPCHECK_DEBUG_TOKEN');
  if (debugToken) {
    (win as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
  }
});
