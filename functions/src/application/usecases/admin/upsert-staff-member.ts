import { UserRole, normalizeEmail } from '../../../domain/entities/user.entity';
import { UserRepository } from '../../../domain/repositories/user.repository';
import { PreRegistrationRepository } from '../../../domain/repositories/pre-registration.repository';
import { AuthAdminPort } from '../../../domain/repositories/auth-admin.port';
import { TransactionRunner } from '../../../domain/repositories/transaction.port';
import { EnforcementAuditPort } from '../../../domain/repositories/enforcement-audit.port';
import { DomainError } from '../../../domain/errors/domain.error';
import { assertHasRole } from '../shared/user-authorization';

export interface UpsertStaffMemberInput {
  actorUid: string;
  email: string;
  role: 'agent' | 'police' | 'owner';
}

export interface UpsertStaffMemberOutput {
  ok: true;
  targetType: 'user' | 'pre_registration';
  targetId: string;
  roles: UserRole[];
}

const VALID_TARGET_ROLES = new Set(['agent', 'police', 'owner']);

function buildRolesForTarget(role: 'agent' | 'police' | 'owner'): UserRole[] {
  if (role === 'owner') return ['owner'];
  return [role, 'owner'];
}

/**
 * Adds or updates a staff member's enforcement role (or revokes to ['owner'] / cancels pre-registration).
 */
export class UpsertStaffMemberUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly preRegistrationRepository: PreRegistrationRepository,
    private readonly authAdmin: AuthAdminPort,
    private readonly transactionRunner: TransactionRunner,
    private readonly auditPort: EnforcementAuditPort
  ) {}

  async execute(input: UpsertStaffMemberInput): Promise<UpsertStaffMemberOutput> {
    if (!input.email || typeof input.email !== 'string') {
      throw new DomainError('INVALID_ARGUMENT', 'A valid email address is required');
    }
    if (!VALID_TARGET_ROLES.has(input.role)) {
      throw new DomainError('INVALID_ARGUMENT', 'Role must be agent, police, or owner');
    }

    const actor = await this.userRepository.getById(input.actorUid);
    assertHasRole(actor, 'admin', 'Only administrators can manage staff roles');

    const normalized = normalizeEmail(input.email);
    if (!normalized.includes('@')) {
      throw new DomainError('INVALID_ARGUMENT', 'Invalid email format');
    }

    const existingUid = await this.authAdmin.getUidByEmail(normalized);

    if (existingUid) {
      if (existingUid === input.actorUid) {
        throw new DomainError('FAILED_PRECONDITION', 'Administrators cannot modify their own roles');
      }

      return this.transactionRunner.run(async (tx) => {
        const targetUser = await this.userRepository.getById(existingUid, tx);
        if (targetUser) {
          if (targetUser.roles.includes('admin')) {
            throw new DomainError('PERMISSION_DENIED', 'Cannot modify an administrator account');
          }
          if (targetUser.status === 'disabled') {
            throw new DomainError('FAILED_PRECONDITION', 'Re-enable the disabled account before editing its roles');
          }

          const newRoles = buildRolesForTarget(input.role);
          await this.userRepository.update(existingUid, { roles: newRoles }, tx);
          await this.auditPort.addAuditLog(
            {
              targetType: 'user',
              targetId: existingUid,
              actorId: input.actorUid,
              action: 'UPDATE_STAFF_ROLE',
              previousRoles: targetUser.roles,
              newRoles,
              timestamp: new Date(),
            },
            tx
          );

          return {
            ok: true,
            targetType: 'user',
            targetId: existingUid,
            roles: newRoles,
          };
        }

        // Auth record exists without a Firestore users/{uid} doc yet: manage pre_registration.
        return this.handlePreRegistration(normalized, input.role, input.actorUid, tx);
      });
    }

    return this.transactionRunner.run(async (tx) => {
      return this.handlePreRegistration(normalized, input.role, input.actorUid, tx);
    });
  }

  private async handlePreRegistration(
    normalized: string,
    role: 'agent' | 'police' | 'owner',
    actorUid: string,
    tx: any
  ): Promise<UpsertStaffMemberOutput> {
    const existingPreReg = await this.preRegistrationRepository.getByEmail(normalized, tx);

    if (role === 'owner') {
      if (existingPreReg) {
        await this.preRegistrationRepository.delete(normalized, tx);
        await this.auditPort.addAuditLog(
          {
            targetType: 'pre_registration',
            targetId: normalized,
            actorId: actorUid,
            action: 'CANCEL_PRE_REGISTRATION',
            previousRoles: [existingPreReg.role, 'owner'],
            newRoles: ['owner'],
            timestamp: new Date(),
          },
          tx
        );
      }
      return {
        ok: true,
        targetType: 'pre_registration',
        targetId: normalized,
        roles: ['owner'],
      };
    }

    await this.preRegistrationRepository.upsert(
      {
        email: normalized,
        role,
        createdBy: actorUid,
      },
      tx
    );

    const newRoles: UserRole[] = [role, 'owner'];
    await this.auditPort.addAuditLog(
      {
        targetType: 'pre_registration',
        targetId: normalized,
        actorId: actorUid,
        action: 'PRE_REGISTER_STAFF',
        previousRoles: existingPreReg ? [existingPreReg.role, 'owner'] : [],
        newRoles,
        timestamp: new Date(),
      },
      tx
    );

    return {
      ok: true,
      targetType: 'pre_registration',
      targetId: normalized,
      roles: newRoles,
    };
  }
}
