import admin from 'firebase-admin';
import { pathToFileURL } from 'node:url';

export interface CleanupRunInput {
  runId: string;
  plates?: string[];
}

export function isEmulatorMode(): boolean {
  if (
    process.env.E2E_USE_EMULATOR === 'true' ||
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST
  ) {
    return true;
  }

  const baseUrl = process.env.CYPRESS_BASE_URL || '';
  const isRemoteTarget = baseUrl.startsWith('https://');
  return !process.env.CI && !isRemoteTarget && !process.env.FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING;
}

export function initFirebaseAdmin() {
  const emulator = isEmulatorMode();
  if (emulator) {
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
    process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
    process.env.FIREBASE_STORAGE_EMULATOR_HOST ||= '127.0.0.1:9199';
  }
  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING;

  if (!emulator && !rawServiceAccount) {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT_PARK_ALERT_STAGING is required for staging E2E (or set E2E_USE_EMULATOR=true for local emulators).',
    );
  }

  const serviceAccount = rawServiceAccount
    ? (JSON.parse(rawServiceAccount) as admin.ServiceAccount & { project_id?: string })
    : undefined;
  const projectId =
    process.env.NUXT_PUBLIC_FIREBASE_PROJECT_ID ||
    serviceAccount?.project_id ||
    'park-alert-staging';
  const storageBucket =
    process.env.NUXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
    `${projectId}.firebasestorage.app`;

  const options: admin.AppOptions = {
    ...(serviceAccount ? { credential: admin.credential.cert(serviceAccount) } : { projectId }),
    storageBucket,
  };

  if (!admin.apps.length) {
    admin.initializeApp(options);
  }

  return options;
}

function chunk<T>(items: T[], size = 30): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

async function deleteMatchedDocs(
  refs: admin.firestore.DocumentReference[],
  recursive = false,
): Promise<number> {
  const seen = new Set<string>();
  let deleted = 0;
  const db = admin.firestore();

  for (const ref of refs) {
    if (seen.has(ref.path)) continue;
    seen.add(ref.path);
    if (recursive) {
      await db.recursiveDelete(ref);
    } else {
      await ref.delete();
    }
    deleted += 1;
  }

  return deleted;
}

async function queryByFieldIn(
  collectionName: string,
  field: string,
  values: string[],
): Promise<admin.firestore.DocumentReference[]> {
  if (!values.length) return [];
  const db = admin.firestore();
  const refs: admin.firestore.DocumentReference[] = [];

  for (const batch of chunk(values, 30)) {
    const snap = await db.collection(collectionName).where(field, 'in', batch).get();
    for (const doc of snap.docs) {
      refs.push(doc.ref);
    }
  }

  return refs;
}

async function collectAuthUsersByPrefix(prefix: string): Promise<admin.auth.UserRecord[]> {
  const matches: admin.auth.UserRecord[] = [];
  let pageToken: string | undefined;

  do {
    const page = await admin.auth().listUsers(1000, pageToken);
    for (const user of page.users) {
      if (user.uid.startsWith(prefix)) {
        matches.push(user);
      }
    }
    pageToken = page.pageToken;
  } while (pageToken);

  return matches;
}

async function deleteStoragePrefix(prefix: string): Promise<number> {
  const bucket = admin.storage().bucket();
  try {
    const getFilesPromise = bucket.getFiles({ prefix, autoPaginate: false, maxResults: 1000 });
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Storage list timeout for prefix ${prefix}`)), 10000),
    );
    const [files] = await Promise.race([getFilesPromise, timeoutPromise]);
    for (const file of files) {
      await file.delete({ ignoreNotFound: true });
    }
    return files.length;
  } catch (error) {
    if (isEmulatorMode()) {
      console.warn(`Skipping storage cleanup for ${prefix}:`, (error as Error).message);
      return 0;
    }
    throw error;
  }
}

export async function cleanupByScope(params: {
  uids: string[];
  emails: string[];
  plates?: string[];
  storagePrefixes: string[];
}): Promise<void> {
  const { uids, emails, plates = [], storagePrefixes } = params;
  const normalizedPlates = Array.from(
    new Set(plates.map((p) => p.replace(/[^A-Z0-9]/gi, '').toUpperCase()).filter(Boolean)),
  );
  const db = admin.firestore();

  const carRefs = [
    ...(await queryByFieldIn('cars', 'ownerId', uids)),
    ...(await queryByFieldIn('cars', 'plateNumberNormalized', normalizedPlates)),
  ];
  await deleteMatchedDocs(carRefs);

  const reportRefs = [
    ...(await queryByFieldIn('reports', 'agentId', uids)),
    ...(await queryByFieldIn('reports', 'plateNumberNormalized', normalizedPlates)),
  ];
  await deleteMatchedDocs(reportRefs);

  const fineRefs = [
    ...(await queryByFieldIn('fines', 'ownerId', uids)),
    ...(await queryByFieldIn('fines', 'agentId', uids)),
    ...(await queryByFieldIn('fines', 'plateNumberNormalized', normalizedPlates)),
  ];
  await deleteMatchedDocs(fineRefs, true);

  const policeAuditRefs = [
    ...(await queryByFieldIn('police_audit_logs', 'actorId', uids)),
    ...(await queryByFieldIn('police_audit_logs', 'ownerId', uids)),
    ...(await queryByFieldIn('police_audit_logs', 'targetId', uids)),
    ...(await queryByFieldIn('police_audit_logs', 'plateNumberNormalized', normalizedPlates)),
  ];
  await deleteMatchedDocs(policeAuditRefs);

  const enforcementAuditRefs = [
    ...(await queryByFieldIn('enforcement_audit_logs', 'actorId', uids)),
    ...(await queryByFieldIn('enforcement_audit_logs', 'targetId', uids)),
  ];
  await deleteMatchedDocs(enforcementAuditRefs);

  const preRegRefs = emails.map((email) => db.collection('pre_registrations').doc(email.toLowerCase()));
  await deleteMatchedDocs(preRegRefs);

  for (const prefix of storagePrefixes) {
    await deleteStoragePrefix(prefix);
  }

  const userRefs = uids.map((uid) => db.collection('users').doc(uid));
  await deleteMatchedDocs(userRefs);

  for (const uid of uids) {
    try {
      await admin.auth().deleteUser(uid);
    } catch (error: unknown) {
      if ((error as { code?: string })?.code !== 'auth/user-not-found') {
        throw error;
      }
    }
  }
}

export async function cleanupRunData({ runId, plates = [] }: CleanupRunInput): Promise<void> {
  if (!runId) {
    throw new Error('runId is required for cleanupRunData.');
  }
  initFirebaseAdmin();

  const prefix = `e2e-${runId}`;
  const db = admin.firestore();

  try {
    const authUsers = await collectAuthUsersByPrefix(prefix);
    const userSnap = await db
      .collection('users')
      .where(admin.firestore.FieldPath.documentId(), '>=', prefix)
      .where(admin.firestore.FieldPath.documentId(), '<=', `${prefix}\uf8ff`)
      .get();

    const uidSet = new Set<string>(authUsers.map((u) => u.uid));
    const emailSet = new Set<string>(
      authUsers.map((u) => u.email).filter((e): e is string => Boolean(e)),
    );
    for (const doc of userSnap.docs) {
      uidSet.add(doc.id);
      const email = doc.data()?.email;
      if (typeof email === 'string' && email) {
        emailSet.add(email);
      }
    }

    const uids = Array.from(uidSet);
    const emails = Array.from(emailSet);

    await cleanupByScope({
      uids,
      emails,
      plates,
      storagePrefixes: [`reports/${prefix}`, `carteGrise/${prefix}`],
    });
  } catch (error: unknown) {
    const code = (error as { code?: string; errorInfo?: { code?: string } })?.code ||
      (error as { errorInfo?: { code?: string } })?.errorInfo?.code;
    if (isEmulatorMode() && code === 'ECONNREFUSED') {
      console.warn(
        'Skipping cleanupRunData: Firebase emulators are not running (start with "cd front && pnpm dev").',
      );
      return;
    }
    throw error;
  }
}

export async function sweepStaleE2E(options: { maxAgeHours?: number } = {}): Promise<void> {
  const maxAgeHours = options.maxAgeHours ?? 24;
  initFirebaseAdmin();

  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const db = admin.firestore();

  const staleUids = new Set<string>();
  const staleEmails = new Set<string>();

  const usersSnap = await db.collection('users').where('isE2E', '==', true).get();
  for (const doc of usersSnap.docs) {
    const updatedAt = doc.data()?.updatedAt;
    const updatedMs =
      typeof updatedAt?.toMillis === 'function' ? updatedAt.toMillis() : undefined;
    if (updatedMs !== undefined && updatedMs < cutoffMs) {
      staleUids.add(doc.id);
      const email = doc.data()?.email;
      if (typeof email === 'string' && email) {
        staleEmails.add(email);
      }
    }
  }

  const authUsers = await collectAuthUsersByPrefix('e2e-');
  for (const user of authUsers) {
    const createdMs = user.metadata.creationTime
      ? Date.parse(user.metadata.creationTime)
      : Number.NaN;
    if (!Number.isNaN(createdMs) && createdMs < cutoffMs) {
      staleUids.add(user.uid);
      if (user.email) {
        staleEmails.add(user.email);
      }
    }
  }

  const uids = Array.from(staleUids);
  if (!uids.length) return;

  const storagePrefixes = uids.flatMap((uid) => [`reports/${uid}/`, `carteGrise/${uid}/`]);
  await cleanupByScope({
    uids,
    emails: Array.from(staleEmails),
    storagePrefixes,
  });
}

const isCliEntry =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCliEntry) {
  const runId = process.env.E2E_RUN_ID;
  if (!runId) {
    console.error('E2E_RUN_ID is required for cleanup.');
    process.exit(1);
  }

  await cleanupRunData({ runId });
  await sweepStaleE2E({ maxAgeHours: 24 });
  console.log(`Targeted E2E cleanup completed for run ${runId}.`);
}
