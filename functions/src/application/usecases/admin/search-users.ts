import { UserStatus, normalizeEmail } from '../../../domain/entities/user.entity';
import { UserRepository } from '../../../domain/repositories/user.repository';
import { assertHasRole } from '../shared/user-authorization';

export interface SearchUsersInput {
  actorUid: string;
  query: string;
  limit?: number;
}

export interface UserSuggestion {
  uid: string;
  email: string;
  name: string | null;
  status: UserStatus;
}

export interface SearchUsersOutput {
  items: UserSuggestion[];
}

/**
 * Searches non-admin users by email prefix for /admin staff autocomplete.
 */
export class SearchUsersUseCase {
  constructor(private readonly userRepository: UserRepository) {}

  async execute(input: SearchUsersInput): Promise<SearchUsersOutput> {
    const actor = await this.userRepository.getById(input.actorUid);
    assertHasRole(actor, 'admin', 'Only administrators can search users');

    const prefix = normalizeEmail(input.query ?? '');
    if (prefix.length < 2) {
      return { items: [] };
    }

    const safeLimit = Math.min(Math.max(input.limit ?? 8, 1), 20);
    const matches = await this.userRepository.searchByEmailPrefix(prefix, safeLimit);

    return {
      items: matches
        .filter((u) => !u.roles.includes('admin'))
        .map((u) => ({
          uid: u.uid,
          email: u.email,
          name: u.fullName || u.name || null,
          status: u.status ?? 'active',
        })),
    };
  }
}
