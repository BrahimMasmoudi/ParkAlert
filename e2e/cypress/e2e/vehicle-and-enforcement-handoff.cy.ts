import { generateRunPlate } from '../support/helpers';

describe('Cross-role vehicle and enforcement handoff', () => {
  const runId = Cypress.expose('E2E_RUN_ID') || 'local';
  const ownerUid = `e2e-${runId}-owner`;
  const agentUid = `e2e-${runId}-agent`;
  const policeUid = `e2e-${runId}-police`;

  const ownerEmail = `${ownerUid}@park-alert-staging.test`;
  const agentEmail = `${agentUid}@park-alert-staging.test`;
  const policeEmail = `${policeUid}@park-alert-staging.test`;

  const plates: string[] = [];

  before(() => {
    cy.task('createEphemeralUser', { uid: ownerUid, email: ownerEmail, roles: ['owner'] });
    cy.task('createEphemeralUser', { uid: agentUid, email: agentEmail, roles: ['agent'] });
    cy.task('createEphemeralUser', { uid: policeUid, email: policeEmail, roles: ['police'] });
  });

  after(() => {
    cy.task('cleanupRunData', { runId, plates });
  });

  it('completes Owner -> Police -> Agent -> Police -> Owner -> Police -> Owner lifecycle', () => {
    const plate = generateRunPlate(runId, `handoff-${Cypress.currentRetry}`);
    plates.push(plate.replace(/[^A-Z0-9]/gi, '').toUpperCase());
    cy.log(`Run plate: ${plate}`);

    // 1. Owner registers vehicle + Carte Grise
    cy.intercept('POST', '**/addCar').as('addCar');
    cy.switchRoleUser(ownerUid);
    cy.visit('/owner');
    cy.contains('button', /Add Vehicle|Register Vehicle/i).click();

    cy.get('input[placeholder*="AB-123-CD"], input[placeholder*="plate" i]').first().type(plate);
    cy.get('input[placeholder*="Renault" i]').type('Renault');
    cy.get('input[placeholder*="Clio" i]').type('Clio');
    cy.get('input[placeholder*="Black" i]').type('Black');
    cy.get('input[type="file"][accept*="application/pdf"]').selectFile(
      'cypress/fixtures/carte-grise-sample.jpg',
      { force: true },
    );

    cy.get('[role="dialog"]')
      .contains('button', /Submit Registration/i)
      .should('not.be.disabled')
      .click();
    cy.wait('@addCar').its('response.statusCode').should('eq', 200);
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains(plate).should('be.visible');

    // 2. Police approves the vehicle
    cy.switchRoleUser(policeUid);
    cy.visit('/police');
    cy.get('[role="tab"]').contains(/Cars/i).click();
    cy.contains('tr', plate, { timeout: 20000 }).within(() => {
      cy.contains('button', /Approve/i).click();
    });
    cy.contains('tr', plate).should('not.exist');

    // 3. Agent submits two violation reports (with 2 photos + stubbed geolocation)
    cy.switchRoleUser(agentUid);
    const stubGeo = (win: Cypress.AUTWindow) => {
      cy.stub(win.navigator.geolocation, 'getCurrentPosition').callsFake((cb: PositionCallback) => {
        cb({
          coords: {
            latitude: 48.8566,
            longitude: 2.3522,
            accuracy: 10,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
            toJSON: () => ({}),
          },
          timestamp: Date.now(),
          toJSON: () => ({}),
        });
      });
    };

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      cy.intercept('POST', '**/createReport').as('createReport');
      cy.visit('/agent', { onBeforeLoad: stubGeo });
      cy.get('#new-report-btn').click();
      cy.get('#photo-input-context').selectFile('cypress/fixtures/violation-sample.jpg', {
        force: true,
      });
      cy.get('#photo-input-plate').selectFile('cypress/fixtures/violation-sample.jpg', {
        force: true,
      });
      cy.get('[role="dialog"]').contains('button', /^Next$/i).should('not.be.disabled').click();
      cy.get('#capture-location-btn').click();
      cy.get('[role="dialog"]').contains('button', /^Next$/i).should('not.be.disabled').click();
      cy.get('#plate-input').clear().type(plate);
      cy.get('#submit-report-btn').should('not.be.disabled').click();
      cy.wait('@createReport').its('response.statusCode').should('eq', 200);
      cy.get('[role="dialog"]').should('not.exist');
      cy.contains(plate).should('be.visible');
    }

    // 4. Police sees both Agent complaints on /police, accepts #1 (issues fine), and dismisses #2
    cy.switchRoleUser(policeUid);
    cy.visit('/police');
    cy.get('[role="tab"]').contains(/Reports/i).click();

    cy.get('tr')
      .filter(`:contains("${plate}")`)
      .should('have.length', 2);

    cy.contains('tr', plate, { timeout: 20000 })
      .first()
      .within(() => {
        cy.contains('button', /View Details/i).click();
      });
    cy.get('[role="dialog"]')
      .contains('button', /Confirm Fine/i)
      .should('not.be.disabled')
      .click();
    cy.get('tr')
      .filter(`:contains("${plate}")`)
      .should('have.length', 1);

    cy.contains('tr', plate, { timeout: 20000 })
      .first()
      .within(() => {
        cy.contains('button', /View Details/i).click();
      });
    cy.get('[role="dialog"]').contains('button', /Dismiss Report/i).click();
    cy.get('[role="dialog"]').last().within(() => {
      cy.get('textarea').type('E2E duplicate report dismissal');
      cy.contains('button', /Confirm Dismissal/i).should('not.be.disabled').click();
    });
    cy.contains('tr', plate).should('not.exist');

    // 5. Agent verifies closed (dismissed) report status (reports read is restricted to agent/police)
    cy.switchRoleUser(agentUid);
    cy.visit('/agent');
    cy.contains(plate, { timeout: 20000 }).should('be.visible');
    cy.contains(/Closed/i, { timeout: 20000 }).should('be.visible');

    // 6. Owner verifies 1 fine issued and disputes it
    cy.switchRoleUser(ownerUid);
    cy.visit('/owner');
    cy.get('[role="tab"]').contains(/Fines/i).click();
    cy.contains(plate, { timeout: 20000 }).should('be.visible');
    cy.contains('button', /Dispute/i).first().click();
    cy.get('[role="dialog"]').within(() => {
      cy.get('textarea').type('E2E dispute test reason');
      cy.contains('button', /Submit Dispute/i).should('not.be.disabled').click();
    });
    cy.get('[role="dialog"]').should('not.exist');

    // 7. Police resolves the dispute (dismisses dispute so fine remains payable)
    cy.switchRoleUser(policeUid);
    cy.visit('/police');
    cy.get('[role="tab"]').contains(/Disputes/i).click();
    cy.contains('tr', plate, { timeout: 20000 })
      .first()
      .within(() => {
        cy.contains('button', /View Details|Review/i).click();
      });
    cy.get('[role="dialog"]').contains('button', /Dismiss Dispute/i).click();
    cy.get('[role="dialog"]').last().within(() => {
      cy.get('textarea').type('E2E dispute verified and dismissed');
      cy.contains('button', /Confirm Dismissal/i).should('not.be.disabled').click();
    });
    cy.contains('tr', plate).should('not.exist');

    // 8. Owner pays the fine and sees settled status
    cy.switchRoleUser(ownerUid);
    cy.visit('/owner');
    cy.get('[role="tab"]').contains(/Fines/i).click();
    cy.contains('button', /Pay/i, { timeout: 20000 }).first().click();
    cy.get('[role="dialog"] form input').eq(0).type('E2E Owner');
    cy.get('[role="dialog"] form input').eq(1).type('4242424242424242');
    cy.get('[role="dialog"] form input').eq(2).type('12/30');
    cy.get('[role="dialog"] form input').eq(3).type('123');
    cy.get('[role="dialog"] button[type="submit"]').should('not.be.disabled').click();
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains(/Paid|Settled|Receipt/i, { timeout: 20000 }).should('be.visible');
  });
});
