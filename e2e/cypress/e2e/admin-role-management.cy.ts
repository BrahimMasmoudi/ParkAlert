import { assertCallableSuccess } from '../support/helpers';

describe('Admin staff management and multi-role switching', () => {
  const runId = Cypress.expose('E2E_RUN_ID') || 'local';
  const adminUid = `e2e-${runId}-admin`;
  const adminEmail = `${adminUid}@park-alert-staging.test`;

  before(() => {
    cy.task('createEphemeralUser', { uid: adminUid, email: adminEmail, roles: ['admin'] });
  });

  after(() => {
    cy.task('cleanupRunData', { runId });
  });

  it('assigns staff role, toggles disabled status, and switches active roles', () => {
    const targetUid = `e2e-${runId}-target-${Cypress.currentRetry}`;
    const targetEmail = `${targetUid}@park-alert-staging.test`;
    cy.task('createEphemeralUser', { uid: targetUid, email: targetEmail, roles: ['owner'] });
    cy.intercept('POST', '**/upsertStaffMember').as('upsertStaff');
    cy.intercept('POST', '**/setStaffAccountStatus').as('setStaffStatus');

    // 1. Admin adds synthetic target user as agent staff
    cy.switchRoleUser(adminUid);
    cy.visit('/admin');
    cy.get('#admin-add-staff-btn').should('be.visible').click();
    cy.get('#admin-staff-email-input').clear().type(targetEmail);
    cy.get('#admin-staff-role-select').click();
    cy.contains('[role="option"]', /Agent/i).click();
    cy.get('#admin-staff-save-btn').click();
    assertCallableSuccess('@upsertStaff', 'upsertStaffMember');
    cy.get('[role="dialog"]').should('not.exist');

    cy.get('#admin-search-input').clear().type(targetEmail);
    cy.contains('tr', targetEmail).should('be.visible');

    // 2. Admin disables target user and re-enables
    cy.contains('tr', targetEmail).within(() => {
      cy.contains('button', /Disable/i).click();
    });
    cy.get('#admin-staff-status-confirm-btn').click();
    assertCallableSuccess('@setStaffStatus', 'setStaffAccountStatus (disable)');
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains('tr', targetEmail).should('contain.text', 'Disabled');

    cy.contains('tr', targetEmail).within(() => {
      cy.contains('button', /Enable/i).click();
    });
    cy.get('#admin-staff-status-confirm-btn').click();
    assertCallableSuccess('@setStaffStatus', 'setStaffAccountStatus (enable)');
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains('tr', targetEmail).should('contain.text', 'Active');

    // 3. Target user switches between agent and owner roles via /select-role
    cy.switchRoleUser(targetUid);
    cy.visit('/select-role');
    cy.get('#select-role-card-agent', { timeout: 20000 }).should('be.visible').click();
    cy.url().should('include', '/agent');

    cy.visit('/select-role');
    cy.get('#select-role-card-owner', { timeout: 20000 }).should('be.visible').click();
    cy.url().should('include', '/owner');
  });
});
