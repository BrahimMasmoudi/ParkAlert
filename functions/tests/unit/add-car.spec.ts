import { describe, expect, it, vi } from 'vitest';
import { AddCarUseCase } from '../../src/application/usecases/car/add-car';

function makeDeps() {
  const createdCars: any[] = [];
  const audits: any[] = [];
  let seq = 0;

  const carRepository = {
    create: vi.fn(async (car: any) => {
      createdCars.push(car);
    }),
    getById: vi.fn().mockResolvedValue(null),
    getByPlateNumber: vi.fn().mockResolvedValue(null),
    getByPlateKey: vi.fn().mockResolvedValue(null),
    getAllByPlateNumber: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
    addAuditLog: vi.fn(async (log: any) => {
      audits.push(log);
    }),
    generateId: vi.fn(() => `car-auto-${++seq}`),
  };

  const userRepository = {
    getById: vi.fn().mockResolvedValue({ uid: 'owner-1', roles: ['owner'] }),
    save: vi.fn(),
    update: vi.fn(),
  };

  const transactionRunner = {
    run: vi.fn(async (fn: (tx: any) => Promise<any>) => fn({})),
  };

  return { createdCars, audits, carRepository, userRepository, transactionRunner };
}

describe('AddCarUseCase', () => {
  it('generates auto car.id and stores plateType, plateKey, and formatted displayPlate for TN_STD', async () => {
    const { createdCars, carRepository, userRepository, transactionRunner } = makeDeps();
    const uc = new AddCarUseCase(carRepository as any, userRepository as any, transactionRunner as any);

    const res = await uc.execute({
      userId: 'owner-1',
      plateNumber: '9999 TUN 123',
      plateType: 'TN_STD',
      brand: 'Peugeot',
      model: '208',
      color: 'White',
      carteGriseUrl: 'carteGrise/owner-1/doc.pdf',
    });

    expect(res).toEqual({ ok: true, carId: 'car-auto-1' });
    expect(createdCars[0]).toMatchObject({
      id: 'car-auto-1',
      plateNumber: '9999 \u200Eتونس\u200E 123',
      plateNumberNormalized: '9999123',
      plateType: 'TN_STD',
      plateKey: 'TN_STD__9999-123',
    });
    expect(carRepository.getByPlateKey).toHaveBeenCalledWith('TN_STD__9999-123', 'TN_STD', '9999123', {});
  });

  it('rejects duplicate plateKey and invalid plateType or baseline length', async () => {
    const { carRepository, userRepository, transactionRunner } = makeDeps();
    const uc = new AddCarUseCase(carRepository as any, userRepository as any, transactionRunner as any);

    await expect(
      uc.execute({
        userId: 'owner-1',
        plateNumber: 'A',
        plateType: 'OTHER',
        brand: 'BMW',
        model: 'X1',
        color: 'Black',
        carteGriseUrl: 'carteGrise/owner-1/doc.pdf',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    carRepository.getByPlateKey.mockResolvedValueOnce({ id: 'existing-1', ownerId: 'owner-2', status: 'active' });
    await expect(
      uc.execute({
        userId: 'owner-1',
        plateNumber: '123456',
        plateType: 'TN_RS',
        brand: 'Kia',
        model: 'Rio',
        color: 'Grey',
        carteGriseUrl: 'carteGrise/owner-1/doc.pdf',
      })
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
  });
});
