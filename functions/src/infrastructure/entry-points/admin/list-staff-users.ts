import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { ListStaffUsersUseCase } from '../../../application/usecases/admin/list-staff-users';
import { userRepository, preRegistrationRepository } from '../index';
import { mapDomainErrorToHttpsError } from '../shared/error-mapper';

const listStaffUsersUseCase = new ListStaffUsersUseCase(
  userRepository,
  preRegistrationRepository
);

export const listStaffUsers = onCall(
  { region: 'europe-west3', enforceAppCheck: true },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in');
    }

    try {
      const { limit } = (request.data ?? {}) as { limit?: number };
      return await listStaffUsersUseCase.execute({
        actorUid: request.auth.uid,
        limit,
      });
    } catch (error: unknown) {
      throw mapDomainErrorToHttpsError(error);
    }
  }
);
