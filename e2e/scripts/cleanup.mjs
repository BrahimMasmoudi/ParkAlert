import admin from 'firebase-admin';

const runId = process.env.E2E_RUN_ID;
if (!runId) {
  console.error('E2E_RUN_ID is required for cleanup.');
  process.exit(1);
}

const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING;
if (!rawServiceAccount) {
  console.error('FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING is required for cleanup.');
  process.exit(1);
}

const serviceAccount = JSON.parse(rawServiceAccount);
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
}

const uid = `e2e-${runId}`;

try {
  await admin.auth().deleteUser(uid);
  console.log(`Deleted Auth user ${uid}`);
} catch (error) {
  if (error?.code === 'auth/user-not-found') {
    console.log(`Auth user ${uid} not found (already deleted or never created).`);
  } else {
    throw error;
  }
}

await admin.firestore().doc(`users/${uid}`).delete();
console.log(`Deleted Firestore document users/${uid}`);
