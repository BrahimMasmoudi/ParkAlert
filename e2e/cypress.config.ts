import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'cypress';
import admin from 'firebase-admin';
import { plugin as cypressFirebasePlugin } from 'cypress-firebase';
import {
  cleanupRunData,
  initFirebaseAdmin,
  isEmulatorMode,
  type CleanupRunInput,
} from './scripts/cleanup.ts';

function readFrontEnv(): Record<string, string> {
  const envPath = path.resolve(import.meta.dirname, '../front/.env');
  if (!fs.existsSync(envPath)) return {};
  const result: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      result[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  }
  return result;
}

const frontEnv = isEmulatorMode() ? readFrontEnv() : {};

interface EphemeralUserInput {
  uid: string;
  email: string;
  roles?: string[];
  status?: 'active' | 'disabled';
}

export default defineConfig({
  e2e: {
    baseUrl:
      process.env.CYPRESS_BASE_URL ||
      (isEmulatorMode() ? 'http://localhost:3000/' : 'https://park-alert-staging.web.app/'),
    viewportWidth: 1280,
    viewportHeight: 800,
    specPattern: 'cypress/e2e/**/*.cy.ts',
    supportFile: 'cypress/support/e2e.ts',
    video: false,
    screenshotOnRunFailure: true,
    retries: {
      runMode: 1,
      openMode: 0,
    },
    defaultCommandTimeout: isEmulatorMode() ? 45000 : 30000,
    requestTimeout: 30000,
    env: {
      E2E_RUN_ID: process.env.E2E_RUN_ID || `local-${Date.now()}`,
      USE_EMULATOR: isEmulatorMode(),
      FIREBASE_APPCHECK_DEBUG_TOKEN: process.env.FIREBASE_APPCHECK_DEBUG_TOKEN || '',
      FIREBASE_API_KEY:
        process.env.NUXT_PUBLIC_FIREBASE_API_KEY ||
        frontEnv.NUXT_PUBLIC_FIREBASE_API_KEY ||
        '',
      FIREBASE_AUTH_DOMAIN:
        process.env.NUXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
        frontEnv.NUXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
        'park-alert-staging.firebaseapp.com',
      FIREBASE_PROJECT_ID:
        process.env.NUXT_PUBLIC_FIREBASE_PROJECT_ID ||
        frontEnv.NUXT_PUBLIC_FIREBASE_PROJECT_ID ||
        'park-alert-staging',
      FIREBASE_STORAGE_BUCKET:
        process.env.NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
        frontEnv.NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
        'park-alert-staging.firebasestorage.app',
    },
    expose: {
      E2E_RUN_ID: process.env.E2E_RUN_ID || `local-${Date.now()}`,
      USE_EMULATOR: isEmulatorMode(),
      FIREBASE_APPCHECK_DEBUG_TOKEN: process.env.FIREBASE_APPCHECK_DEBUG_TOKEN || '',
      FIREBASE_API_KEY:
        process.env.NUXT_PUBLIC_FIREBASE_API_KEY ||
        frontEnv.NUXT_PUBLIC_FIREBASE_API_KEY ||
        '',
      FIREBASE_AUTH_DOMAIN:
        process.env.NUXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
        frontEnv.NUXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
        'park-alert-staging.firebaseapp.com',
      FIREBASE_PROJECT_ID:
        process.env.NUXT_PUBLIC_FIREBASE_PROJECT_ID ||
        frontEnv.NUXT_PUBLIC_FIREBASE_PROJECT_ID ||
        'park-alert-staging',
      FIREBASE_STORAGE_BUCKET:
        process.env.NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
        frontEnv.NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
        'park-alert-staging.firebasestorage.app',
    },
    setupNodeEvents(on, config) {
      const adminOptions = initFirebaseAdmin();

      on('task', {
        async createEphemeralUser({
          uid,
          email,
          roles,
          status = 'active',
        }: EphemeralUserInput) {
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

          await admin.auth().updateUser(uid, { disabled: status === 'disabled' });

          if (roles && roles.length > 0) {
            await admin.auth().setCustomUserClaims(uid, { roles });
          }

          const userDoc: Record<string, unknown> = {
            uid,
            email,
            name: `E2E ${uid}`,
            status,
            isE2E: true,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          };
          if (roles && roles.length > 0) {
            userDoc.roles = roles;
          }

          await admin.firestore().doc(`users/${uid}`).set(userDoc, { merge: true });

          return uid;
        },

        async cleanupRunData(input: CleanupRunInput) {
          await cleanupRunData(input);
          return null;
        },
      });

      return cypressFirebasePlugin(on, config, admin, adminOptions);
    },
  },
});
