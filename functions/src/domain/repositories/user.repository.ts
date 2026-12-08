import { User } from '../entities/user.entity';
import { TransactionContext } from './transaction.port';

export interface UserRepository {
  getById(uid: string, tx?: TransactionContext): Promise<User | null>;
  save(user: Partial<User>, tx?: TransactionContext): Promise<void>;
  update(uid: string, updates: Partial<User>, tx?: TransactionContext): Promise<void>;
  listStaffUsers(limit?: number): Promise<User[]>;
  searchByEmailPrefix(prefix: string, limit?: number): Promise<User[]>;
}
