import { defineConfig } from 'cypress';
import admin from 'firebase-admin';
import { plugin as cypressFirebasePlugin } from 'cypress-firebase';

function initFirebaseAdmin() {
  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING;
  if (!rawServiceAccount) {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING is required to run E2E tests against staging.',
    );
  }

  const serviceAccount = JSON.parse(rawServiceAccount);
  const options = {
    credential: admin.credential.cert(serviceAccount),
  };

  if (!admin.apps.length) {
    admin.initializeApp(options);
  }

  return options;
}

export default defineConfig({
  e2e: {
    baseUrl: process.env.CYPRESS_BASE_URL || 'https://park-alert-staging.web.app/',
    specPattern: 'cypress/e2e/**/*.cy.ts',
    supportFile: 'cypress/support/e2e.ts',
    video: false,
    screenshotOnRunFailure: true,
    retries: {
      runMode: 1,
      openMode: 0,
    },
    defaultCommandTimeout: 10000,
    requestTimeout: 15000,
    env: {
      E2E_RUN_ID: process.env.E2E_RUN_ID || 'local',
      FIREBASE_APPCHECK_DEBUG_TOKEN: process.env.FIREBASE_APPCHECK_DEBUG_TOKEN || '',
      FIREBASE_API_KEY: process.env.NUXT_PUBLIC_FIREBASE_API_KEY || '',
      FIREBASE_AUTH_DOMAIN: process.env.NUXT_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
      FIREBASE_PROJECT_ID: process.env.NUXT_PUBLIC_FIREBASE_PROJECT_ID || '',
    },
    setupNodeEvents(on, config) {
      const adminOptions = initFirebaseAdmin();

      on('task', {
        async createEphemeralUser({ uid, email, role }: { uid: string; email: string; role?: string }) {
          try {
            await admin.auth().getUser(uid);
          } catch (error: unknown) {
            const code = (error as { code?: string })?.code;
            if (code !== 'auth/user-not-found') {
              throw error;
            }
            await admin.auth().createUser({
              uid,
              email,
              emailVerified: true,
              displayName: `E2E ${uid}`,
            });
          }

          if (role) {
            await admin.auth().setCustomUserClaims(uid, { role });
            await admin.firestore().doc(`users/${uid}`).set(
              {
                email,
                role,
                isE2E: true,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
              },
              { merge: true },
            );
          }

          return uid;
        },
      });

      return cypressFirebasePlugin(on, config, admin, adminOptions);
    },
  },
});
