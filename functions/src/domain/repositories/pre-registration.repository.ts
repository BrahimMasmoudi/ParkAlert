import { PreRegistration } from '../entities/user.entity';
import { TransactionContext } from './transaction.port';

/**
 * Port for managing pre-registered agent and police invitations keyed by normalized email.
 */
export interface PreRegistrationRepository {
  getByEmail(normalizedEmail: string, tx?: TransactionContext): Promise<PreRegistration | null>;
  upsert(record: PreRegistration, tx?: TransactionContext): Promise<void>;
  delete(normalizedEmail: string, tx?: TransactionContext): Promise<void>;
  listAll(limit?: number): Promise<PreRegistration[]>;
}
