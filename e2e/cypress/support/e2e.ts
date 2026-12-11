import './commands';

let cspViolations: Array<{
  violatedDirective: string;
  blockedURI: string;
  sourceFile: string;
}> = [];

beforeEach(() => {
  cspViolations = [];
  cy.setCookie('i18n_redirected', 'en');
});

afterEach(() => {
  expect(cspViolations, 'CSP violations detected').to.deep.equal([]);
});

Cypress.on('uncaught:exception', (err) => {
  if (err.message.includes('ResizeObserver loop')) {
    return false;
  }
});

Cypress.on('window:before:load', (win) => {
  const debugToken = Cypress.expose('FIREBASE_APPCHECK_DEBUG_TOKEN');
  if (debugToken) {
    (win as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
  }

  win.addEventListener('securitypolicyviolation', (event) => {
    cspViolations.push({
      violatedDirective: event.violatedDirective,
      blockedURI: event.blockedURI,
      sourceFile: event.sourceFile,
    });
  });
});
