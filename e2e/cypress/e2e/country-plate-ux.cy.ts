import { assertCallableSuccess } from '../support/helpers';

describe('Country-based license plate UX across Owner, Agent, and Police', () => {
  const runId = Cypress.expose('E2E_RUN_ID') || 'local';
  const ownerUid = `e2e-${runId}-plate-owner`;
  const agentUid = `e2e-${runId}-plate-agent`;
  const policeUid = `e2e-${runId}-plate-police`;

  const suffix = String(Date.now()).slice(-4);
  const tnSeries = suffix.slice(-3);
  const tnRawInput = `${suffix} TUN ${tnSeries}`;
  const tnDisplay = `${suffix} \u200Eتونس\u200E ${tnSeries}`;
  const tnNormalized = `${suffix}${tnSeries}`;

  const frSoftPlate = `123-A-${suffix.slice(-2)}`;
  const frSoftNormalized = `123A${suffix.slice(-2)}`;

  const foreignPlate = `B-AB ${suffix}`;
  const foreignNormalized = `BAB${suffix}`;

  const rsDigits = `98${suffix}`;
  const rsDisplay = `${rsDigits} RS`;

  const plates = [tnNormalized, frSoftNormalized, foreignNormalized, rsDigits];

  before(() => {
    cy.task('createEphemeralUser', { uid: ownerUid, email: `${ownerUid}@park-alert-staging.test`, roles: ['owner'] });
    cy.task('createEphemeralUser', { uid: agentUid, email: `${agentUid}@park-alert-staging.test`, roles: ['agent'] });
    cy.task('createEphemeralUser', { uid: policeUid, email: `${policeUid}@park-alert-staging.test`, roles: ['police'] });
  });

  after(() => {
    cy.task('cleanupRunData', { runId, plates });
  });

  it('registers a Tunisian standard plate and a soft-warned French plate as Owner', () => {
    cy.intercept('POST', '**/addCar').as('addCar');
    cy.switchRoleUser(ownerUid);
    cy.visit('/owner');

    // 1. Tunisian Standard (TN_STD)
    cy.contains('button', /Add Vehicle|Register Vehicle/i).click();
    cy.get('[data-testid="plate-type-TN_STD"]').click();
    cy.get('[role="dialog"] input').first().type(tnRawInput).blur();
    cy.get('[role="dialog"] input').first().should('have.value', tnDisplay);

    cy.get('input[placeholder*="Renault" i]').type('Peugeot');
    cy.get('input[placeholder*="Clio" i]').type('208');
    cy.get('input[placeholder*="Black" i]').type('White');
    cy.get('input[type="file"][accept*="application/pdf"]').selectFile(
      'cypress/fixtures/carte-grise-sample.jpg',
      { force: true },
    );
    cy.get('[role="dialog"]').contains('button', /Submit Registration/i).should('not.be.disabled').click();
    assertCallableSuccess('@addCar', 'addCar TN_STD');
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains(tnDisplay).should('be.visible');

    // 2. Non-standard French plate triggers soft warning without blocking submit
    cy.contains('button', /Add Vehicle|Register Vehicle/i).click();
    cy.get('[data-testid="plate-type-FR"]').click();
    cy.get('[role="dialog"] input').first().type(frSoftPlate).blur();
    cy.get('[data-testid="plate-soft-warning"]').should('be.visible');

    cy.get('input[placeholder*="Renault" i]').type('Renault');
    cy.get('input[placeholder*="Clio" i]').type('Clio');
    cy.get('input[placeholder*="Black" i]').type('Grey');
    cy.get('input[type="file"][accept*="application/pdf"]').selectFile(
      'cypress/fixtures/carte-grise-sample.jpg',
      { force: true },
    );
    cy.get('[role="dialog"]').contains('button', /Submit Registration/i).should('not.be.disabled').click();
    assertCallableSuccess('@addCar', 'addCar FR soft-warn');
    cy.get('[role="dialog"]').should('not.exist');
  });

  it('creates a Foreign/Other report and edits plate to TN_RS as Agent, then searches as Police', () => {
    cy.intercept('POST', '**/createReport').as('createReport');
    cy.intercept('POST', '**/updatePendingReportPlate').as('updatePlate');

    cy.switchRoleUser(agentUid);
    cy.visit('/agent');
    cy.contains('button', /New Report|Report/i).click();

    cy.get('[role="dialog"] input[type="file"]').eq(0).selectFile('cypress/fixtures/violation-sample.jpg', { force: true });
    cy.get('[role="dialog"] input[type="file"]').eq(1).selectFile('cypress/fixtures/violation-sample.jpg', { force: true });
    cy.get('[role="dialog"]').contains('button', /Next|Continue|Suivant|Continuer/i).click();

    cy.get('[role="dialog"] textarea').first().type('10 Avenue Habib Bourguiba');
    cy.get('[role="dialog"]').contains('button', /Next|Continue|Suivant|Continuer/i).click();

    cy.get('[data-testid="plate-type-OTHER"]').click();
    cy.get('[role="dialog"] input').first().type(foreignPlate).blur();
    cy.get('#submit-report-btn').should('not.be.disabled').click();
    assertCallableSuccess('@createReport', 'createReport OTHER');
    cy.get('[role="dialog"]').should('not.exist');

    // Edit pending report plate to TN_RS
    cy.contains(foreignPlate).should('be.visible');
    cy.contains('button', /Edit Plate|Edit/i).first().click();
    cy.get('[data-testid="plate-type-TN_RS"]').click();
    cy.get('[role="dialog"] input').first().clear().type(rsDigits).blur();
    cy.get('[role="dialog"] input').first().should('have.value', rsDisplay);
    cy.get('[role="dialog"]').contains('button', /Save/i).should('not.be.disabled').click();
    assertCallableSuccess('@updatePlate', 'updatePendingReportPlate TN_RS');
    cy.get('[role="dialog"]').should('not.exist');
    cy.contains(rsDisplay).should('be.visible');

    // Police cross-origin search using "123 TUN ..." matches "123 تونس ..."
    cy.switchRoleUser(policeUid);
    cy.visit('/police');
    cy.get('input[placeholder*="Search" i]').first().type(tnRawInput);
    cy.contains(tnDisplay).should('be.visible');
  });
});
