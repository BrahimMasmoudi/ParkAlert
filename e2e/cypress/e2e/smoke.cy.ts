describe('ParkAlert staging smoke suite', () => {
  const runId = Cypress.env('E2E_RUN_ID') || 'local';
  const uid = `e2e-${runId}`;
  const email = `${uid}@park-alert-staging.test`;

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
