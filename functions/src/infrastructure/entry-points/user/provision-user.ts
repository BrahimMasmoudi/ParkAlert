import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { ProvisionUserUseCase } from '../../../application/usecases/user/provision-user';
import {
  userRepository,
  preRegistrationRepository,
  transactionRunner,
  enforcementAuditPort,
} from '../index';
import { mapDomainErrorToHttpsError } from '../shared/error-mapper';

const provisionUserUseCase = new ProvisionUserUseCase(
  userRepository,
  preRegistrationRepository,
  transactionRunner,
  enforcementAuditPort
);

export const provisionUser = onCall(
  { region: 'europe-west3', enforceAppCheck: true },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in');
    }

    try {
      const { name, phone, photoURL } = (request.data ?? {}) as {
        name?: string;
        phone?: string;
        photoURL?: string;
      };
      return await provisionUserUseCase.execute({
        uid: request.auth.uid,
        email: (request.auth.token['email'] as string) ?? '',
        emailVerified: request.auth.token['email_verified'] === true,
        name: (request.auth.token['name'] as string | undefined) ?? name,
        phone,
        photoURL: (request.auth.token['picture'] as string | undefined) ?? photoURL,
      });
    } catch (error: unknown) {
      throw mapDomainErrorToHttpsError(error);
    }
  }
);
