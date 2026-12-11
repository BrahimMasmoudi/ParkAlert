import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import 'firebase/compat/firestore';
import 'firebase/compat/functions';
import { attachCustomCommands } from 'cypress-firebase';

const fbConfig = {
  apiKey: Cypress.expose('FIREBASE_API_KEY'),
  authDomain: Cypress.expose('FIREBASE_AUTH_DOMAIN'),
  projectId: Cypress.expose('FIREBASE_PROJECT_ID'),
  storageBucket: Cypress.expose('FIREBASE_STORAGE_BUCKET'),
};

const app =
  firebase.apps.length === 0 && fbConfig.apiKey
    ? firebase.initializeApp(fbConfig)
    : firebase.apps[0];

const baseUrl = Cypress.config('baseUrl') || '';
const isLocal =
  Boolean(Cypress.expose('USE_EMULATOR')) ||
  baseUrl.includes('localhost') ||
  baseUrl.includes('127.0.0.1');

if (app && isLocal) {
  app.auth().useEmulator('http://127.0.0.1:9099');
  app.firestore().useEmulator('127.0.0.1', 8080);
  app.functions('europe-west3').useEmulator('127.0.0.1', 5001);
}

attachCustomCommands({ Cypress, cy, firebase });

declare global {
  namespace Cypress {
    interface Chainable {
      switchRoleUser(uid: string): Chainable<void>;
    }
  }
}

Cypress.Commands.add('switchRoleUser', (uid: string) => {
  cy.logout();
  cy.clearAllLocalStorage();
  cy.clearAllSessionStorage();
  cy.url().then((url) => {
    if (!url.startsWith('http')) {
      cy.visit('/login');
      cy.get('#google-signin-btn').should('be.visible');
    }
  });
  cy.login(uid);
  cy.wrap(null).should(() => {
    expect(app?.auth().currentUser?.uid).to.eq(uid);
  });
});
