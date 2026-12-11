import { assertCallableSuccess, generateRunPlate } from '../support/helpers';

describe('Vehicle registration, acceptance, and refusal across Owner and Police', () => {
  const runId = Cypress.expose('E2E_RUN_ID') || 'local';
  const ownerUid = `e2e-${runId}-veh-owner`;
  const policeUid = `e2e-${runId}-veh-police`;

  const ownerEmail = `${ownerUid}@park-alert-staging.test`;
  const policeEmail = `${policeUid}@park-alert-staging.test`;
  const plates: string[] = [];

  before(() => {
    cy.task('createEphemeralUser', { uid: ownerUid, email: ownerEmail, roles: ['owner'] });
    cy.task('createEphemeralUser', { uid: policeUid, email: policeEmail, roles: ['police'] });
  });

  after(() => {
    cy.task('cleanupRunData', { runId, plates });
  });

  function registerVehicleAsOwner(plate: string) {
    cy.intercept('POST', '**/addCar').as('addCar');
    cy.switchRoleUser(ownerUid);
    cy.visit('/owner');
    cy.contains('button', /Add Vehicle|Register Vehicle/i).click();

    cy.get('input[placeholder*="AB-123-CD"], input[placeholder*="plate" i]').first().type(plate);
    cy.get('input[placeholder*="Renault" i]').type('Peugeot');
    cy.get('input[placeholder*="Clio" i]').type('208');
    cy.get('input[placeholder*="Black" i]').type('Blue');
    cy.get('input[type="file"][accept*="application/pdf"]').selectFile(
      'cypress/fixtures/carte-grise-sample.jpg',
      { force: true },
    );

    cy.get('[role="dialog"]')
      .contains('button', /Submit Registration/i)
      .should('not.be.disabled')
      .click();
    assertCallableSuccess('@addCar', 'addCar');
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains(plate).should('be.visible');
    cy.contains(/Activation Pending/i).should('be.visible');
  }

  it('creates a vehicle, accepts it as Police, and verifies Active status on Police and Owner pages', () => {
    const plate = generateRunPlate(runId, `accept-${Cypress.currentRetry}`);
    plates.push(plate.replace(/[^A-Z0-9]/gi, '').toUpperCase());

    registerVehicleAsOwner(plate);

    // Police sees pending vehicle and approves it
    cy.switchRoleUser(policeUid);
    cy.visit('/police');
    cy.get('[role="tab"]').contains(/Cars/i).click();
    cy.contains('tr', plate, { timeout: 20000 }).should('contain.text', 'activation pending');
    cy.contains('tr', plate).within(() => {
      cy.contains('button', /Approve/i).click();
    });
    cy.contains('tr', plate).should('not.exist');

    // Owner sees Active status on /owner
    cy.switchRoleUser(ownerUid);
    cy.visit('/owner');
    cy.contains(plate, { timeout: 20000 }).should('be.visible');
    cy.contains(/Active/i, { timeout: 20000 }).should('be.visible');
  });

  it('creates a vehicle, refuses it as Police, and verifies Rejected status on Police and Owner pages', () => {
    const plate = generateRunPlate(runId, `refuse-${Cypress.currentRetry}`);
    plates.push(plate.replace(/[^A-Z0-9]/gi, '').toUpperCase());
    const rejectionReason = 'E2E unreadable registration document';

    registerVehicleAsOwner(plate);

    // Police sees pending vehicle and rejects it with a reason
    cy.switchRoleUser(policeUid);
    cy.visit('/police');
    cy.get('[role="tab"]').contains(/Cars/i).click();
    cy.contains('tr', plate, { timeout: 20000 }).within(() => {
      cy.contains('button', /Reject/i).click();
    });
    cy.get('[role="dialog"]').within(() => {
      cy.get('textarea').type(rejectionReason);
      cy.contains('button', /Confirm Rejection/i).should('not.be.disabled').click();
    });
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains('tr', plate).should('not.exist');

    // Owner sees Rejected status and rejection reason on /owner
    cy.switchRoleUser(ownerUid);
    cy.visit('/owner');
    cy.contains(plate, { timeout: 20000 }).should('be.visible');
    cy.contains(/Rejected/i, { timeout: 20000 }).should('be.visible');
    cy.contains(rejectionReason).should('be.visible');
  });
});
