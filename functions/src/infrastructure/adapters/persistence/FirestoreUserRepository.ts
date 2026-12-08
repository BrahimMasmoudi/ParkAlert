import { UserRepository } from '../../../domain/repositories/user.repository';
import { User, UserRole } from '../../../domain/entities/user.entity';
import { TransactionContext } from '../../../domain/repositories/transaction.port';
import { FirestoreConnector } from '../../connectors/FirestoreConnector';
import { asFirestoreTransaction } from './FirestoreTransactionRunner';

const VALID_ROLES = new Set<UserRole>(['admin', 'agent', 'police', 'owner']);

function extractUserRoles(data: Record<string, any>): UserRole[] {
  if (!Array.isArray(data.roles)) {
    return [];
  }
  return data.roles.filter((r): r is UserRole => VALID_ROLES.has(r));
}

function mapUserDoc(docId: string, raw: Record<string, any>): User {
  return {
    ...raw,
    uid: raw.uid ?? docId,
    roles: extractUserRoles(raw),
    status: raw.status === 'disabled' ? 'disabled' : 'active',
  } as User;
}

export class FirestoreUserRepository implements UserRepository {
  constructor(private readonly connector: FirestoreConnector) {}

  async getById(uid: string, tx?: TransactionContext): Promise<User | null> {
    const ref = this.connector.db.collection('users').doc(uid);
    const firestoreTx = asFirestoreTransaction(tx);
    const doc = firestoreTx ? await firestoreTx.get(ref) : await ref.get();
    if (!doc.exists) return null;

    return mapUserDoc(doc.id, doc.data() as Record<string, any>);
  }

  async save(user: Partial<User>, tx?: TransactionContext): Promise<void> {
    if (!user.uid) throw new Error('User UID is required for saving');
    const ref = this.connector.db.collection('users').doc(user.uid);
    const firestoreTx = asFirestoreTransaction(tx);
    const snap = firestoreTx ? await firestoreTx.get(ref) : await ref.get();

    const payload: Record<string, any> = { ...user };
    if (!snap.exists || !snap.data()?.createdAt) {
      payload.createdAt = this.connector.getFieldValue().serverTimestamp();
    }

    if (firestoreTx) {
      firestoreTx.set(ref, payload, { merge: true });
    } else {
      await ref.set(payload, { merge: true });
    }
  }

  async update(uid: string, updates: Partial<User>, tx?: TransactionContext): Promise<void> {
    const ref = this.connector.db.collection('users').doc(uid);
    const payload = {
      ...updates,
      updatedAt: this.connector.getFieldValue().serverTimestamp(),
    };
    const firestoreTx = asFirestoreTransaction(tx);
    if (firestoreTx) {
      firestoreTx.update(ref, payload);
    } else {
      await ref.update(payload);
    }
  }

  async listStaffUsers(limit = 200): Promise<User[]> {
    const snap = await this.connector.db
      .collection('users')
      .where('roles', 'array-contains-any', ['agent', 'police'])
      .limit(limit)
      .get();

    return snap.docs.map((doc) => mapUserDoc(doc.id, doc.data() as Record<string, any>));
  }

  async searchByEmailPrefix(prefix: string, limit = 10): Promise<User[]> {
    const normalized = prefix.trim().toLowerCase();
    if (!normalized) return [];

    const snap = await this.connector.db
      .collection('users')
      .orderBy('email')
      .startAt(normalized)
      .endAt(`${normalized}\uf8ff`)
      .limit(limit)
      .get();

    return snap.docs.map((doc) => mapUserDoc(doc.id, doc.data() as Record<string, any>));
  }
}
