describe('ParkAlert staging smoke suite', () => {
  const runId = Cypress.env('E2E_RUN_ID') || 'local';
  const uid = `e2e-${runId}`;
  const email = `${uid}@park-alert-staging.test`;

  it('serves HTTP security headers and CSP on root response', () => {
    cy.request('/').then((response) => {
      expect(response.status).to.eq(200);
      expect(response.headers['strict-transport-security']).to.include('max-age=');
      expect(response.headers['x-content-type-options']).to.eq('nosniff');
      expect(response.headers['x-frame-options']).to.eq('DENY');
      expect(response.headers['referrer-policy']).to.eq('strict-origin-when-cross-origin');
      expect(response.headers['permissions-policy']).to.include('camera=()');
      expect(response.headers['cross-origin-opener-policy']).to.eq('same-origin-allow-popups');
      expect(response.headers['content-security-policy']).to.include("default-src 'self'");
    });
  });

  it('renders landing and login pages without uncaught errors', () => {
    cy.visit('/');
    cy.get('body').should('not.be.empty');

    cy.visit('/login');
    cy.get('body').should('not.be.empty');
  });

  it('authenticates an ephemeral user via cypress-firebase and loads role selection', () => {
    cy.task('createEphemeralUser', { uid, email });
    cy.login(uid);
    cy.visit('/select-role');
    cy.url().should('include', '/select-role');
    cy.get('body').should('not.be.empty');
  });
});
