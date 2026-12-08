import { describe, expect, it, vi } from 'vitest';
import { ProvisionUserUseCase } from '../../src/application/usecases/user/provision-user';

function createDeps(existingUser: any = null, preReg: any = null) {
  const userRepository = {
    getById: vi.fn().mockResolvedValue(existingUser),
    save: vi.fn().mockResolvedValue(undefined),
    update: vi.fn(),
    listStaffUsers: vi.fn(),
  };
  const preRegistrationRepository = {
    getByEmail: vi.fn().mockResolvedValue(preReg),
    upsert: vi.fn(),
    delete: vi.fn().mockResolvedValue(undefined),
    listAll: vi.fn(),
  };
  const fakeTx = {} as any;
  const transactionRunner = {
    run: vi.fn(async (work: (tx: any) => Promise<any>) => work(fakeTx)),
  };
  const auditPort = {
    addAuditLog: vi.fn().mockResolvedValue(undefined),
  };
  const useCase = new ProvisionUserUseCase(
    userRepository as any,
    preRegistrationRepository as any,
    transactionRunner as any,
    auditPort as any
  );
  return { useCase, userRepository, preRegistrationRepository, auditPort, fakeTx };
}

describe('ProvisionUserUseCase', () => {
  it('assigns ["owner"] when email is not pre-registered', async () => {
    const { useCase, userRepository, preRegistrationRepository, auditPort, fakeTx } = createDeps(null, null);
    const result = await useCase.execute({
      uid: 'u-1',
      email: 'Citizen@Test.COM ',
      emailVerified: true,
      name: 'Citizen',
    });
    expect(result).toEqual({ ok: true, uid: 'u-1', roles: ['owner'], status: 'active' });
    expect(preRegistrationRepository.getByEmail).toHaveBeenCalledWith('citizen@test.com', fakeTx);
    expect(userRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'u-1',
        email: 'citizen@test.com',
        roles: ['owner'],
        status: 'active',
      }),
      fakeTx
    );
    expect(preRegistrationRepository.delete).not.toHaveBeenCalled();
    expect(auditPort.addAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_PROVISIONED', targetId: 'u-1' }),
      fakeTx
    );
  });

  it('claims pre_registration for police and assigns ["police", "owner"]', async () => {
    const { useCase, userRepository, preRegistrationRepository, fakeTx } = createDeps(null, {
      email: 'officer@city.gov',
      role: 'police',
      createdBy: 'admin-1',
    });
    const result = await useCase.execute({
      uid: 'u-2',
      email: 'Officer@City.Gov',
      emailVerified: true,
      name: 'Officer',
    });
    expect(result).toEqual({ ok: true, uid: 'u-2', roles: ['police', 'owner'], status: 'active' });
    expect(userRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'u-2', roles: ['police', 'owner'], status: 'active' }),
      fakeTx
    );
    expect(preRegistrationRepository.delete).toHaveBeenCalledWith('officer@city.gov', fakeTx);
  });

  it('claims pre_registration for agent and assigns ["agent", "owner"]', async () => {
    const { useCase, userRepository, preRegistrationRepository, fakeTx } = createDeps(null, {
      email: 'agent@city.gov',
      role: 'agent',
      createdBy: 'admin-1',
    });
    const result = await useCase.execute({
      uid: 'u-3',
      email: 'agent@city.gov',
      emailVerified: true,
    });
    expect(result).toEqual({ ok: true, uid: 'u-3', roles: ['agent', 'owner'], status: 'active' });
    expect(userRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'u-3', roles: ['agent', 'owner'], status: 'active' }),
      fakeTx
    );
    expect(preRegistrationRepository.delete).toHaveBeenCalledWith('agent@city.gov', fakeTx);
  });

  it('returns existing user idempotently without overwriting roles', async () => {
    const { useCase, userRepository, preRegistrationRepository } = createDeps({
      uid: 'u-4',
      roles: ['admin'],
      status: 'active',
    });
    const result = await useCase.execute({
      uid: 'u-4',
      email: 'admin@city.gov',
      emailVerified: true,
    });
    expect(result).toEqual({ ok: true, uid: 'u-4', roles: ['admin'], status: 'active' });
    expect(userRepository.save).not.toHaveBeenCalled();
    expect(preRegistrationRepository.getByEmail).not.toHaveBeenCalled();
  });

  it('rejects unverified email', async () => {
    const { useCase } = createDeps(null, null);
    await expect(
      useCase.execute({ uid: 'u-5', email: 'a@test.com', emailVerified: false })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });
});
