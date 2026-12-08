import { UserRole, UserStatus, normalizeEmail } from '../../../domain/entities/user.entity';
import { UserRepository } from '../../../domain/repositories/user.repository';
import { PreRegistrationRepository } from '../../../domain/repositories/pre-registration.repository';
import { TransactionRunner } from '../../../domain/repositories/transaction.port';
import { EnforcementAuditPort } from '../../../domain/repositories/enforcement-audit.port';
import { DomainError } from '../../../domain/errors/domain.error';

export interface ProvisionUserInput {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  phone?: string;
  photoURL?: string;
}

export interface ProvisionUserOutput {
  ok: true;
  uid: string;
  roles: UserRole[];
  status: UserStatus;
}

const ROLE_MAPPING: Record<'agent' | 'police', UserRole[]> = {
  agent: ['agent', 'owner'],
  police: ['police', 'owner'],
};

/**
 * Idempotently provisions a user document on sign-in, claiming any matching pre-registration.
 */
export class ProvisionUserUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly preRegistrationRepository: PreRegistrationRepository,
    private readonly transactionRunner: TransactionRunner,
    private readonly auditPort: EnforcementAuditPort
  ) {}

  async execute(input: ProvisionUserInput): Promise<ProvisionUserOutput> {
    if (!input.email || !input.emailVerified) {
      throw new DomainError('FAILED_PRECONDITION', 'A verified email address is required for provisioning');
    }

    const normalized = normalizeEmail(input.email);

    return this.transactionRunner.run(async (tx) => {
      const existing = await this.userRepository.getById(input.uid, tx);
      if (existing) {
        return {
          ok: true,
          uid: existing.uid,
          roles: existing.roles,
          status: existing.status ?? 'active',
        };
      }

      const preReg = await this.preRegistrationRepository.getByEmail(normalized, tx);
      const assignedRoles: UserRole[] = preReg ? ROLE_MAPPING[preReg.role] : ['owner'];

      await this.userRepository.save(
        {
          uid: input.uid,
          email: normalized,
          name: input.name?.trim() || normalized,
          phone: input.phone ?? '',
          photoURL: input.photoURL ?? '',
          roles: assignedRoles,
          status: 'active',
        },
        tx
      );

      if (preReg) {
        await this.preRegistrationRepository.delete(normalized, tx);
      }

      await this.auditPort.addAuditLog(
        {
          targetType: 'user',
          targetId: input.uid,
          actorId: input.uid,
          action: 'USER_PROVISIONED',
          newRoles: assignedRoles,
          newStatus: 'active',
          timestamp: new Date(),
        },
        tx
      );

      return {
        ok: true,
        uid: input.uid,
        roles: assignedRoles,
        status: 'active',
      };
    });
  }
}
