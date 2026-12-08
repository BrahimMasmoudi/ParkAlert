import * as logger from 'firebase-functions/logger';
import { UserStatus } from '../../../domain/entities/user.entity';
import { UserRepository } from '../../../domain/repositories/user.repository';
import { AuthAdminPort } from '../../../domain/repositories/auth-admin.port';
import { TransactionRunner } from '../../../domain/repositories/transaction.port';
import { EnforcementAuditPort } from '../../../domain/repositories/enforcement-audit.port';
import { DomainError } from '../../../domain/errors/domain.error';
import { assertHasRole } from '../shared/user-authorization';

export interface SetStaffAccountStatusInput {
  actorUid: string;
  uid: string;
  disabled: boolean;
}

export interface SetStaffAccountStatusOutput {
  ok: true;
  uid: string;
  status: UserStatus;
}

/**
 * Enables or disables a staff user's Firebase Auth and Firestore account status without deleting data.
 */
export class SetStaffAccountStatusUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly authAdmin: AuthAdminPort,
    private readonly transactionRunner: TransactionRunner,
    private readonly auditPort: EnforcementAuditPort
  ) {}

  async execute(input: SetStaffAccountStatusInput): Promise<SetStaffAccountStatusOutput> {
    if (!input.uid || typeof input.uid !== 'string') {
      throw new DomainError('INVALID_ARGUMENT', 'A valid user UID is required');
    }
    if (typeof input.disabled !== 'boolean') {
      throw new DomainError('INVALID_ARGUMENT', 'disabled flag must be a boolean');
    }
    if (input.uid === input.actorUid) {
      throw new DomainError('FAILED_PRECONDITION', 'Administrators cannot disable their own account');
    }

    const actor = await this.userRepository.getById(input.actorUid);
    assertHasRole(actor, 'admin', 'Only administrators can change account status');

    const target = await this.userRepository.getById(input.uid);
    if (!target) {
      throw new DomainError('NOT_FOUND', 'User account not found');
    }
    if (target.roles.includes('admin')) {
      throw new DomainError('PERMISSION_DENIED', 'Cannot change status of an administrator account');
    }

    const previousStatus: UserStatus = target.status ?? 'active';
    const nextStatus: UserStatus = input.disabled ? 'disabled' : 'active';

    // Update Firebase Auth first (not atomic with Firestore); roll back Auth if Firestore transaction fails.
    await this.authAdmin.setAccountDisabled(input.uid, input.disabled);

    try {
      await this.transactionRunner.run(async (tx) => {
        const fresh = await this.userRepository.getById(input.uid, tx);
        if (!fresh) {
          throw new DomainError('NOT_FOUND', 'User account not found');
        }
        await this.userRepository.update(input.uid, { status: nextStatus }, tx);
        await this.auditPort.addAuditLog(
          {
            targetType: 'user',
            targetId: input.uid,
            actorId: input.actorUid,
            action: input.disabled ? 'DISABLE_USER' : 'ENABLE_USER',
            previousStatus,
            newStatus: nextStatus,
            timestamp: new Date(),
          },
          tx
        );
      });
    } catch (error) {
      try {
        await this.authAdmin.setAccountDisabled(input.uid, previousStatus === 'disabled');
      } catch (rollbackError) {
        logger.error('AUTH_STATUS_ROLLBACK_FAILED', { uid: input.uid, rollbackError });
      }
      throw error;
    }

    return {
      ok: true,
      uid: input.uid,
      status: nextStatus,
    };
  }
}
