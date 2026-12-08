import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { UpsertStaffMemberUseCase } from '../../../application/usecases/admin/upsert-staff-member';
import {
  userRepository,
  preRegistrationRepository,
  authAdminPort,
  transactionRunner,
  enforcementAuditPort,
} from '../index';
import { mapDomainErrorToHttpsError } from '../shared/error-mapper';

const upsertStaffMemberUseCase = new UpsertStaffMemberUseCase(
  userRepository,
  preRegistrationRepository,
  authAdminPort,
  transactionRunner,
  enforcementAuditPort
);

export const upsertStaffMember = onCall(
  { region: 'europe-west3', enforceAppCheck: true },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in');
    }

    try {
      const { email, role } = (request.data ?? {}) as {
        email: string;
        role: 'agent' | 'police' | 'owner';
      };
      return await upsertStaffMemberUseCase.execute({
        actorUid: request.auth.uid,
        email,
        role,
      });
    } catch (error: unknown) {
      throw mapDomainErrorToHttpsError(error);
    }
  }
);
