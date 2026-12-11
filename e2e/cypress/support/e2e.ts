import './commands';
import { setLastAppCheckExchange } from './helpers';

let cspViolations: Array<{
  violatedDirective: string;
  blockedURI: string;
  sourceFile: string;
}> = [];

beforeEach(() => {
  cspViolations = [];
  setLastAppCheckExchange(null);
  cy.setCookie('i18n_redirected', 'en');
  cy.intercept('POST', 'https://content-firebaseappcheck.googleapis.com/**', (req) => {
    setLastAppCheckExchange({
      url: req.url.split('?')[0],
      status: -1,
      body: 'request-started',
    });
    req.continue((res) => {
      setLastAppCheckExchange({
        url: req.url.split('?')[0],
        status: res.statusCode,
        body: res.body,
      });
    });
  });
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
  const rawDebugToken = Cypress.expose('FIREBASE_APPCHECK_DEBUG_TOKEN');
  const debugToken = typeof rawDebugToken === 'string' ? rawDebugToken.trim() : '';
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
