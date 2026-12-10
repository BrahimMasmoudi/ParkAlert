import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import 'firebase/compat/firestore';
import { attachCustomCommands } from 'cypress-firebase';

const firebaseConfig = {
  apiKey: Cypress.env('FIREBASE_API_KEY'),
  authDomain: Cypress.env('FIREBASE_AUTH_DOMAIN'),
  projectId: Cypress.env('FIREBASE_PROJECT_ID'),
};

if (firebaseConfig.apiKey && !firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
  if (Cypress.env('USE_EMULATOR')) {
    firebase.auth().useEmulator('http://127.0.0.1:9099');
    firebase.firestore().useEmulator('127.0.0.1', 8080);
  }
}

attachCustomCommands({ Cypress, cy, firebase });

function deleteFirebaseIndexedDb(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve();
      return;
    }
    const req = indexedDB.deleteDatabase('firebaseLocalStorageDb');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

declare global {
  namespace Cypress {
    interface Chainable {
      switchRoleUser(uid: string): Chainable<void>;
    }
  }
}

Cypress.Commands.add('switchRoleUser', (uid: string) => {
  cy.url().then((url) => {
    if (!url.startsWith('http')) {
      cy.visit('/login');
      cy.get('#google-signin-btn', { timeout: 45000 }).should('be.visible');
    }
  });
  cy.logout();
  cy.clearAllLocalStorage();
  cy.clearAllSessionStorage();
  cy.login(uid);
  cy.wait(500);
});
