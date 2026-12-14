import { describe, expect, it, vi } from 'vitest';
import { IssueFineUseCase } from '../../src/application/usecases/fine/issue-fine';

function makeTxRunner() {
  return {
    run: vi.fn(async (fn: (tx: any) => Promise<any>) => fn({})),
  };
}

describe('IssueFineUseCase', () => {
  it('carries earliest originalPlateNumber from agent edit even when police keep corrected plate unchanged', async () => {
    const reportRepository = {
      create: vi.fn(),
      getById: vi.fn().mockResolvedValue({
        id: 'rep-1',
        agentId: 'agent-1',
        plateNumber: 'AB-123-CD',
        originalPlateNumber: 'AA-111-AA',
        plateCorrectedBy: 'agent-1',
        plateCorrectedAt: new Date('2026-11-16T10:00:00Z'),
        photos: [
          { path: 'reports/agent-1/ctx.jpg', slot: 'context' },
          { path: 'reports/agent-1/plt.jpg', slot: 'plate' },
        ],
        status: 'pending',
      }),
      updateStatus: vi.fn(),
      update: vi.fn(),
    };
    const fineRepository = {
      create: vi.fn().mockResolvedValue('fine-1'),
      getById: vi.fn(),
      update: vi.fn(),
      hasUnpaidFines: vi.fn(),
    };
    const userRepository = {
      getById: vi.fn().mockResolvedValue({ id: 'pol-1', roles: ['police', 'owner'] }),
      update: vi.fn(),
    };
    const carRepository = {
      getByPlateKey: vi.fn().mockResolvedValue({
        id: 'AB123CD',
        ownerId: 'owner-1',
        status: 'active',
      }),
      getByPlateNumber: vi.fn().mockResolvedValue({
        id: 'AB123CD',
        ownerId: 'owner-1',
        status: 'active',
      }),
      getAllByPlateNumber: vi.fn().mockResolvedValue([
        { id: 'AB123CD', ownerId: 'owner-1', status: 'active' },
      ]),
    };
    const auditPort = { addAuditLog: vi.fn() };
    const policeAuditPort = { addLog: vi.fn().mockResolvedValue(undefined) };

    const useCase = new IssueFineUseCase(
      reportRepository as any,
      fineRepository as any,
      userRepository as any,
      carRepository as any,
      makeTxRunner() as any,
      auditPort,
      policeAuditPort
    );

    const res = await useCase.execute({
      reportId: 'rep-1',
      ownerId: 'owner-1',
      plateNumber: 'AB-123-CD',
      expectedPlateNumber: 'AB-123-CD',
      amount: 100,
      issuedBy: 'pol-1',
    });

    expect(res).toEqual({ ok: true, fineId: 'fine-1' });
    expect(fineRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        originalPlateNumber: 'AA-111-AA',
        plateCorrectedBy: 'agent-1',
        disputeStatus: 'none',
        evidencePhotos: [
          { path: 'reports/agent-1/ctx.jpg', slot: 'context' },
          { path: 'reports/agent-1/plt.jpg', slot: 'plate' },
        ],
      }),
      expect.anything()
    );
    expect(policeAuditPort.addLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ISSUE_FINE',
        targetType: 'fine',
        targetId: 'fine-1',
        plateNumber: 'AB-123-CD',
        plateNumberNormalized: 'AB123CD',
        actorId: 'pol-1',
        ownerId: 'owner-1',
        metadata: { originalPlateNumber: 'AA-111-AA' },
      }),
      expect.anything()
    );
  });

  it('rejects duplicate fine, concurrent plate mismatch, and rejected vehicles', async () => {
    const reportRepository = {
      create: vi.fn(),
      getById: vi.fn().mockResolvedValue({
        id: 'rep-1',
        plateNumber: 'AB-999-ZZ',
        status: 'pending',
      }),
      updateStatus: vi.fn(),
      update: vi.fn(),
    };
    const fineRepository = { create: vi.fn(), getById: vi.fn(), update: vi.fn(), hasUnpaidFines: vi.fn() };
    const userRepository = { getById: vi.fn().mockResolvedValue({ id: 'pol-1', roles: ['police', 'owner'] }), update: vi.fn() };
    const carRepository = {
      getByPlateKey: vi.fn().mockResolvedValue({ ownerId: 'owner-1', status: 'rejected' }),
      getByPlateNumber: vi.fn().mockResolvedValue({ ownerId: 'owner-1', status: 'rejected' }),
      getAllByPlateNumber: vi.fn().mockResolvedValue([{ ownerId: 'owner-1', status: 'rejected' }]),
    };
    const useCase = new IssueFineUseCase(
      reportRepository as any,
      fineRepository as any,
      userRepository as any,
      carRepository as any,
      makeTxRunner() as any,
      { addAuditLog: vi.fn() },
      { addLog: vi.fn() }
    );

    await expect(
      useCase.execute({
        reportId: 'rep-1',
        ownerId: 'owner-1',
        plateNumber: 'AB-123-CD',
        expectedPlateNumber: 'AB-123-CD',
        amount: 100,
        issuedBy: 'pol-1',
      })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    await expect(
      useCase.execute({
        reportId: 'rep-1',
        ownerId: 'owner-1',
        plateNumber: 'AB-999-ZZ',
        expectedPlateNumber: 'AB-999-ZZ',
        amount: 100,
        issuedBy: 'pol-1',
      })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    reportRepository.getById.mockResolvedValue({ id: 'rep-1', plateNumber: 'AB-999-ZZ', status: 'investigated' });
    await expect(
      useCase.execute({
        reportId: 'rep-1',
        ownerId: 'owner-1',
        plateNumber: 'AB-999-ZZ',
        amount: 100,
        issuedBy: 'pol-1',
      })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  it('blocks police self-enforcement across ownerId, report plates, originalPlateNumber, and archived/colliding vehicles', async () => {
    const reportRepository = {
      create: vi.fn(),
      getById: vi.fn().mockResolvedValue({
        id: 'rep-self',
        plateNumber: 'CD-222-EF',
        originalPlateNumber: 'PO-111-AA',
        status: 'pending',
      }),
      updateStatus: vi.fn(),
      update: vi.fn(),
    };
    const fineRepository = { create: vi.fn(), getById: vi.fn(), update: vi.fn(), hasUnpaidFines: vi.fn() };
    const userRepository = {
      getById: vi.fn().mockResolvedValue({ id: 'pol-1', roles: ['police', 'owner'] }),
      update: vi.fn(),
    };
    const carRepository = {
      getByPlateKey: vi.fn().mockResolvedValue({
        id: 'CD222EF',
        ownerId: 'owner-2',
        status: 'active',
      }),
      getByPlateNumber: vi.fn().mockResolvedValue({
        id: 'CD222EF',
        ownerId: 'owner-2',
        status: 'active',
      }),
      getAllByPlateNumber: vi.fn(async (plate: string) => {
        if (plate === 'PO-111-AA') {
          return [{ id: 'PO111AA', ownerId: 'pol-1', status: 'archived' }];
        }
        return [{ id: 'CD222EF', ownerId: 'owner-2', status: 'active' }];
      }),
    };
    const useCase = new IssueFineUseCase(
      reportRepository as any,
      fineRepository as any,
      userRepository as any,
      carRepository as any,
      makeTxRunner() as any,
      { addAuditLog: vi.fn() },
      { addLog: vi.fn() }
    );

    // Self originalPlateNumber swap attempt
    await expect(
      useCase.execute({
        reportId: 'rep-self',
        ownerId: 'owner-2',
        plateNumber: 'CD-222-EF',
        amount: 100,
        issuedBy: 'pol-1',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    // Self ownerId directly
    reportRepository.getById.mockResolvedValue({
      id: 'rep-own',
      plateNumber: 'CD-222-EF',
      status: 'pending',
    });
    await expect(
      useCase.execute({
        reportId: 'rep-own',
        ownerId: 'pol-1',
        plateNumber: 'CD-222-EF',
        amount: 100,
        issuedBy: 'pol-1',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    expect(fineRepository.create).not.toHaveBeenCalled();
  });
});
