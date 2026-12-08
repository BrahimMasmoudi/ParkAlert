import { StaffUserRow } from '../../../domain/entities/user.entity';
import { UserRepository } from '../../../domain/repositories/user.repository';
import { PreRegistrationRepository } from '../../../domain/repositories/pre-registration.repository';
import { assertHasRole } from '../shared/user-authorization';

export interface ListStaffUsersInput {
  actorUid: string;
  limit?: number;
}

export interface ListStaffUsersOutput {
  items: StaffUserRow[];
}

function toIsoTimestamp(value: unknown): string | null {
  if (!value) return null;
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return typeof value === 'string' ? value : null;
}

/**
 * Lists all active/disabled agent and police users alongside pending pre-registrations for /admin.
 */
export class ListStaffUsersUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly preRegistrationRepository: PreRegistrationRepository
  ) {}

  async execute(input: ListStaffUsersInput): Promise<ListStaffUsersOutput> {
    const actor = await this.userRepository.getById(input.actorUid);
    assertHasRole(actor, 'admin', 'Only administrators can list staff users');

    const safeLimit = Math.min(Math.max(input.limit ?? 200, 1), 500);
    const [staffUsers, preRegs] = await Promise.all([
      this.userRepository.listStaffUsers(safeLimit),
      this.preRegistrationRepository.listAll(safeLimit),
    ]);

    const activeRows: StaffUserRow[] = staffUsers.map((u) => ({
      uid: u.uid,
      email: u.email,
      name: u.name ?? null,
      roles: u.roles,
      status: u.status ?? 'active',
      createdAt: toIsoTimestamp(u.createdAt),
    }));

    const pendingRows: StaffUserRow[] = preRegs.map((p) => ({
      uid: null,
      email: p.email,
      name: null,
      roles: [p.role, 'owner'],
      status: 'pending',
      createdAt: toIsoTimestamp(p.createdAt),
    }));

    return { items: [...pendingRows, ...activeRows] };
  }
}
