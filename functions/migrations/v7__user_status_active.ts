import { FieldPath as AdminFieldPath, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { MigrateOptions } from 'fireway';

const MAX_BATCH_OPS = 450;

/**
 * Migration v6: Backfills `status: 'active'` on existing `users` documents that lack a `status` field.
 */
export async function migrate({ firestore, FieldPath }: MigrateOptions) {
  console.log('Starting migration v6 (backfill users.status = active)...');

  const resolvedFieldPath = FieldPath ?? AdminFieldPath;
  let backfilled = 0;
  let skipped = 0;
  let errors = 0;
  let lastDoc: QueryDocumentSnapshot | undefined;

  while (true) {
    let pageQuery = firestore
      .collection('users')
      .orderBy(resolvedFieldPath.documentId())
      .limit(MAX_BATCH_OPS);

    if (lastDoc) {
      pageQuery = pageQuery.startAfter(lastDoc);
    }

    const snap = await pageQuery.get();
    if (snap.empty) {
      break;
    }

    const batch = firestore.batch();
    let ops = 0;

    for (const userDoc of snap.docs) {
      try {
        const data = userDoc.data() || {};
        if (typeof data.status === 'string' && data.status.length > 0) {
          skipped++;
          continue;
        }

        batch.update(userDoc.ref, { status: 'active' });
        backfilled++;
        ops++;
      } catch (err) {
        errors++;
        console.error(`Failed processing user ${userDoc.id} in v6:`, err);
      }
    }

    if (ops > 0) {
      await batch.commit();
    }

    lastDoc = snap.docs[snap.docs.length - 1];
    if (snap.size < MAX_BATCH_OPS) {
      break;
    }
  }

  console.log('Migration v6 finished.', { backfilled, skipped, errors });
  return { backfilled, skipped, errors };
}
