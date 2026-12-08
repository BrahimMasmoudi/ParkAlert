import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { SetStaffAccountStatusUseCase } from '../../../application/usecases/admin/set-staff-status';
import {
  userRepository,
  authAdminPort,
  transactionRunner,
  enforcementAuditPort,
} from '../index';
import { mapDomainErrorToHttpsError } from '../shared/error-mapper';

const setStaffAccountStatusUseCase = new SetStaffAccountStatusUseCase(
  userRepository,
  authAdminPort,
  transactionRunner,
  enforcementAuditPort
);

export const setStaffAccountStatus = onCall(
  { region: 'europe-west3', enforceAppCheck: true },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in');
    }

    try {
      const { uid, disabled } = (request.data ?? {}) as {
        uid: string;
        disabled: boolean;
      };
      return await setStaffAccountStatusUseCase.execute({
        actorUid: request.auth.uid,
        uid,
        disabled,
      });
    } catch (error: unknown) {
      throw mapDomainErrorToHttpsError(error);
    }
  }
);
