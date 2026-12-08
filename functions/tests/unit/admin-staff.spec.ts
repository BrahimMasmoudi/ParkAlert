import { describe, expect, it, vi } from 'vitest';
import { ListStaffUsersUseCase } from '../../src/application/usecases/admin/list-staff-users';
import { SearchUsersUseCase } from '../../src/application/usecases/admin/search-users';
import { UpsertStaffMemberUseCase } from '../../src/application/usecases/admin/upsert-staff-member';
import { SetStaffAccountStatusUseCase } from '../../src/application/usecases/admin/set-staff-status';
import { assertHasRole } from '../../src/application/usecases/shared/user-authorization';

describe('Admin Staff UseCases & Authorization', () => {
  it('assertHasRole rejects disabled users', () => {
    expect(() =>
      assertHasRole({ uid: 'u-1', email: 'a@b.com', name: 'A', roles: ['agent', 'owner'], status: 'disabled' }, 'agent', 'Denied')
    ).toThrowError('Denied');
  });

  it('ListStaffUsersUseCase merges active staff and pending pre-registrations', async () => {
    const userRepository = {
      getById: vi.fn().mockResolvedValue({ uid: 'admin-1', roles: ['admin'], status: 'active' }),
      listStaffUsers: vi.fn().mockResolvedValue([
        { uid: 'u-1', email: 'agent@city.gov', name: 'Agent 1', roles: ['agent', 'owner'], status: 'active' },
      ]),
    };
    const preRegistrationRepository = {
      listAll: vi.fn().mockResolvedValue([
        { email: 'new@city.gov', role: 'police', createdBy: 'admin-1' },
      ]),
    };
    const useCase = new ListStaffUsersUseCase(userRepository as any, preRegistrationRepository as any);
    const res = await useCase.execute({ actorUid: 'admin-1' });
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({ uid: null, email: 'new@city.gov', status: 'pending', roles: ['police', 'owner'] });
    expect(res.items[1]).toMatchObject({ uid: 'u-1', email: 'agent@city.gov', status: 'active' });
  });

  it('UpsertStaffMemberUseCase promotes an existing active owner and blocks peer-admin/disabled edits', async () => {
    const users = new Map<string, any>([
      ['admin-1', { uid: 'admin-1', roles: ['admin'], status: 'active' }],
      ['admin-2', { uid: 'admin-2', roles: ['admin'], status: 'active' }],
      ['owner-1', { uid: 'owner-1', roles: ['owner'], status: 'active' }],
      ['disabled-1', { uid: 'disabled-1', roles: ['agent', 'owner'], status: 'disabled' }],
    ]);
    const userRepository = {
      getById: vi.fn(async (uid: string) => users.get(uid) ?? null),
      update: vi.fn(async (uid: string, updates: any) => {
        users.set(uid, { ...users.get(uid), ...updates });
      }),
    };
    const preRegistrationRepository = {
      getByEmail: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const authAdmin = {
      getUidByEmail: vi.fn(async (email: string) => {
        if (email === 'owner@test.com') return 'owner-1';
        if (email === 'admin2@test.com') return 'admin-2';
        if (email === 'disabled@test.com') return 'disabled-1';
        if (email === 'admin1@test.com') return 'admin-1';
        return null;
      }),
    };
    const fakeTx = {} as any;
    const transactionRunner = { run: vi.fn(async (w: (tx: any) => Promise<any>) => w(fakeTx)) };
    const auditPort = { addAuditLog: vi.fn().mockResolvedValue(undefined) };

    const useCase = new UpsertStaffMemberUseCase(
      userRepository as any,
      preRegistrationRepository as any,
      authAdmin as any,
      transactionRunner as any,
      auditPort as any
    );

    const promoted = await useCase.execute({ actorUid: 'admin-1', email: 'Owner@Test.com', role: 'police' });
    expect(promoted).toEqual({ ok: true, targetType: 'user', targetId: 'owner-1', roles: ['police', 'owner'] });
    expect(users.get('owner-1').roles).toEqual(['police', 'owner']);

    const preReg = await useCase.execute({ actorUid: 'admin-1', email: 'future@city.gov', role: 'agent' });
    expect(preReg).toEqual({ ok: true, targetType: 'pre_registration', targetId: 'future@city.gov', roles: ['agent', 'owner'] });
    expect(preRegistrationRepository.upsert).toHaveBeenCalled();

    await expect(useCase.execute({ actorUid: 'admin-1', email: 'admin2@test.com', role: 'agent' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(useCase.execute({ actorUid: 'admin-1', email: 'disabled@test.com', role: 'police' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    await expect(useCase.execute({ actorUid: 'admin-1', email: 'admin1@test.com', role: 'owner' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('SetStaffAccountStatusUseCase updates Auth and Firestore and rolls back Auth if Firestore fails', async () => {
    const users = new Map<string, any>([
      ['admin-1', { uid: 'admin-1', roles: ['admin'], status: 'active' }],
      ['staff-1', { uid: 'staff-1', roles: ['agent', 'owner'], status: 'active' }],
    ]);
    const userRepository = {
      getById: vi.fn(async (uid: string) => users.get(uid) ?? null),
      update: vi.fn().mockRejectedValueOnce(new Error('firestore down')).mockResolvedValue(undefined),
    };
    const authAdmin = {
      setAccountDisabled: vi.fn().mockResolvedValue(undefined),
    };
    const fakeTx = {} as any;
    const transactionRunner = { run: vi.fn(async (w: (tx: any) => Promise<any>) => w(fakeTx)) };
    const auditPort = { addAuditLog: vi.fn().mockResolvedValue(undefined) };

    const useCase = new SetStaffAccountStatusUseCase(
      userRepository as any,
      authAdmin as any,
      transactionRunner as any,
      auditPort as any
    );

    await expect(useCase.execute({ actorUid: 'admin-1', uid: 'staff-1', disabled: true })).rejects.toThrow('firestore down');
    expect(authAdmin.setAccountDisabled).toHaveBeenNthCalledWith(1, 'staff-1', true);
    expect(authAdmin.setAccountDisabled).toHaveBeenNthCalledWith(2, 'staff-1', false);

    const ok = await useCase.execute({ actorUid: 'admin-1', uid: 'staff-1', disabled: true });
    expect(ok).toEqual({ ok: true, uid: 'staff-1', status: 'disabled' });
  });

  it('SearchUsersUseCase returns non-admin matching users with fullName/name and email', async () => {
    const userRepository = {
      getById: vi.fn().mockResolvedValue({ uid: 'admin-1', roles: ['admin'], status: 'active' }),
      searchByEmailPrefix: vi.fn().mockResolvedValue([
        { uid: 'u-1', email: 'john@city.gov', name: 'John', fullName: 'John Doe', roles: ['owner'], status: 'active' },
        { uid: 'admin-2', email: 'john.admin@city.gov', name: 'Admin', roles: ['admin'], status: 'active' },
      ]),
    };
    const useCase = new SearchUsersUseCase(userRepository as any);
    const res = await useCase.execute({ actorUid: 'admin-1', query: 'John' });
    expect(res.items).toEqual([
      { uid: 'u-1', email: 'john@city.gov', name: 'John Doe', status: 'active' },
    ]);
  });
});
