import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { SearchUsersUseCase } from '../../../application/usecases/admin/search-users';
import { userRepository } from '../index';
import { mapDomainErrorToHttpsError } from '../shared/error-mapper';

const searchUsersUseCase = new SearchUsersUseCase(userRepository);

export const searchUsers = onCall(
  { region: 'europe-west3', enforceAppCheck: true },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in');
    }

    try {
      const { query, limit } = (request.data ?? {}) as { query?: string; limit?: number };
      return await searchUsersUseCase.execute({
        actorUid: request.auth.uid,
        query: query ?? '',
        limit,
      });
    } catch (error: unknown) {
      throw mapDomainErrorToHttpsError(error);
    }
  }
);
