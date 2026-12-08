import { PreRegistration, normalizeEmail } from '../../../domain/entities/user.entity';
import { PreRegistrationRepository } from '../../../domain/repositories/pre-registration.repository';
import { TransactionContext } from '../../../domain/repositories/transaction.port';
import { FirestoreConnector } from '../../connectors/FirestoreConnector';
import { asFirestoreTransaction } from './FirestoreTransactionRunner';

/**
 * Firestore implementation of PreRegistrationRepository using `pre_registrations/{normalizedEmail}`.
 */
export class FirestorePreRegistrationRepository implements PreRegistrationRepository {
  constructor(private readonly connector: FirestoreConnector) {}

  async getByEmail(normalizedEmail: string, tx?: TransactionContext): Promise<PreRegistration | null> {
    const key = normalizeEmail(normalizedEmail);
    const ref = this.connector.db.collection('pre_registrations').doc(key);
    const firestoreTx = asFirestoreTransaction(tx);
    const doc = firestoreTx ? await firestoreTx.get(ref) : await ref.get();
    if (!doc.exists) return null;

    return doc.data() as PreRegistration;
  }

  async upsert(record: PreRegistration, tx?: TransactionContext): Promise<void> {
    const key = normalizeEmail(record.email);
    const ref = this.connector.db.collection('pre_registrations').doc(key);
    const payload = {
      ...record,
      email: key,
      createdAt: record.createdAt ?? this.connector.getFieldValue().serverTimestamp(),
    };
    const firestoreTx = asFirestoreTransaction(tx);
    if (firestoreTx) {
      firestoreTx.set(ref, payload, { merge: true });
    } else {
      await ref.set(payload, { merge: true });
    }
  }

  async delete(normalizedEmail: string, tx?: TransactionContext): Promise<void> {
    const key = normalizeEmail(normalizedEmail);
    const ref = this.connector.db.collection('pre_registrations').doc(key);
    const firestoreTx = asFirestoreTransaction(tx);
    if (firestoreTx) {
      firestoreTx.delete(ref);
    } else {
      await ref.delete();
    }
  }

  async listAll(limit = 200): Promise<PreRegistration[]> {
    const snap = await this.connector.db
      .collection('pre_registrations')
      .limit(limit)
      .get();

    return snap.docs.map((doc) => doc.data() as PreRegistration);
  }
}
