describe('ParkAlert staging smoke suite', () => {
  const runId = Cypress.expose('E2E_RUN_ID') || 'local';
  const uid = `e2e-${runId}`;
  const email = `${uid}@park-alert-staging.test`;

  it('serves HTTP security headers and CSP on root response', () => {
    const baseUrl = Cypress.config('baseUrl') || '';
    if (baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) {
      cy.log('Skipping Firebase Hosting header check on local dev server');
      return;
    }
    cy.request('/').then((response) => {
      expect(response.status).to.eq(200);
      expect(response.headers['strict-transport-security']).to.include('max-age=');
      expect(response.headers['x-content-type-options']).to.eq('nosniff');
      expect(response.headers['x-frame-options']).to.eq('DENY');
      expect(response.headers['referrer-policy']).to.eq('strict-origin-when-cross-origin');
      expect(response.headers['permissions-policy']).to.include('camera=()');
      expect(response.headers['content-security-policy-report-only']).to.include("default-src 'self'");
    });
  });

  it('renders landing and login pages without uncaught errors', () => {
    cy.visit('/');
    cy.get('body').should('not.be.empty');

    cy.visit('/login');
    cy.get('#google-signin-btn', { timeout: 25000 }).should('be.visible');
  });

  it('authenticates an ephemeral user via cypress-firebase and loads role selection', () => {
    cy.task('createEphemeralUser', { uid, email });
    cy.login(uid);
    cy.visit('/select-role');
    cy.url().should('include', '/select-role');
    cy.get('body').should('not.be.empty');
  });
});
