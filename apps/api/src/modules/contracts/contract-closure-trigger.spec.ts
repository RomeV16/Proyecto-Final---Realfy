import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { ContractClosureService } from '../ai/contract-closure.service';
import { ContractAdjustmentService } from '../index-data/contract-adjustment.service';
import { AuditService } from '../../common/audit/audit.service';
import { OperationalDefaultsService } from '../tenants/operational-defaults.service';
import { DEFAULT_OPERATIONAL_DEFAULTS } from '@realfy/shared';
import { ContractsService } from './contracts.service';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const TENANT_ID = 'tn000000-0000-0000-0000-000000000001';
const CONTRACT_ID = 'con-1';

const ACTIVE_CONTRACT = {
  id: CONTRACT_ID,
  status: 'Activo',
  startDate: new Date('2024-03-01T12:00:00.000Z'),
  endDate: new Date('2026-03-01T12:00:00.000Z'),
  adjustmentPeriod: 'Trimestral',
};

function buildMocks() {
  const client: any = {
    contract: {
      findFirst: jest.fn().mockResolvedValue(ACTIVE_CONTRACT),
      update: jest.fn().mockResolvedValue(ACTIVE_CONTRACT),
    },
    contractFollowUp: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    contractPeriod: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    contractAdjustment: { findFirst: jest.fn().mockResolvedValue(null), deleteMany: jest.fn() },
    liquidacion: { findFirst: jest.fn().mockResolvedValue(null) },
    adjustmentSchedule: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
  };
  // El cambio de estado corre en una transacción; el doble la ejecuta en línea.
  client.$queryRaw = jest.fn().mockResolvedValue([]);
  client.$transaction = jest.fn((fn: (tx: any) => unknown) => fn(client));
  const prisma = { client };
  const closureSummaries = { generateOnClosure: jest.fn().mockResolvedValue(undefined), bust: jest.fn() };
  return { prisma, closureSummaries };
}

async function buildService(mocks: ReturnType<typeof buildMocks>) {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      ContractsService,
      { provide: PrismaService, useValue: mocks.prisma },
      {
        provide: TenantContextService,
        useValue: { getTenantId: jest.fn().mockReturnValue(TENANT_ID) },
      },
      { provide: ContractClosureService, useValue: mocks.closureSummaries },
      // El cierre de contratos no lee índices: alcanza con un doble vacío.
      { provide: ContractAdjustmentService, useValue: { loadParams: jest.fn() } },
      { provide: AuditService, useValue: { record: jest.fn() } },
      {
        provide: OperationalDefaultsService,
        useValue: { get: jest.fn().mockResolvedValue(DEFAULT_OPERATIONAL_DEFAULTS) },
      },
    ],
  }).compile();

  return { module, service: module.get(ContractsService) };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ContractsService — disparo del resumen de cierre', () => {
  let module: TestingModule | undefined;

  afterEach(async () => {
    await module?.close();
    module = undefined;
  });

  describe('sin esperar la redaccion', () => {
    /** Una generación que nunca termina, como una llamada al modelo colgada. */
    function withHangingGeneration() {
      const mocks = buildMocks();
      mocks.closureSummaries.generateOnClosure.mockReturnValue(new Promise(() => {}));
      return mocks;
    }

    it('rescinde el contrato sin esperar a que el resumen este escrito', async () => {
      const mocks = withHangingGeneration();
      const built = await buildService(mocks);
      module = built.module;

      await expect(built.service.terminate(CONTRACT_ID)).resolves.toBeDefined();
      expect(mocks.closureSummaries.generateOnClosure).toHaveBeenCalled();
    });

    it('cierra el contrato por update sin esperar el resumen', async () => {
      const mocks = withHangingGeneration();
      const built = await buildService(mocks);
      module = built.module;

      mocks.prisma.client.contract.findFirst.mockResolvedValue({ ...ACTIVE_CONTRACT, status: 'Borrador' });
      await expect(
        built.service.update(CONTRACT_ID, { status: 'Archivado' }),
      ).resolves.toBeDefined();
      expect(mocks.closureSummaries.generateOnClosure).toHaveBeenCalled();
    });

    it('no propaga la falla de la generacion al cierre', async () => {
      const mocks = buildMocks();
      mocks.closureSummaries.generateOnClosure.mockRejectedValue(
        new Error('el modelo no responde'),
      );
      const built = await buildService(mocks);
      module = built.module;

      await expect(built.service.terminate(CONTRACT_ID)).resolves.toBeDefined();
    });
  });

  describe('terminate', () => {
    it('resume la gestion cuando el contrato se rescinde', async () => {
      const mocks = buildMocks();
      const built = await buildService(mocks);
      module = built.module;

      await built.service.terminate(CONTRACT_ID);

      expect(mocks.closureSummaries.generateOnClosure).toHaveBeenCalledWith(
        TENANT_ID,
        CONTRACT_ID,
      );
    });

    it('registra la fecha de cierre en la misma transicion', async () => {
      const mocks = buildMocks();
      const built = await buildService(mocks);
      module = built.module;

      await built.service.terminate(CONTRACT_ID);

      expect(mocks.prisma.client.contract.update).toHaveBeenCalledWith({
        where: { id: CONTRACT_ID },
        data: {
          status: 'Rescindido',
          isActive: false,
          closedAt: expect.any(Date),
        },
      });
    });
  });

  describe('update', () => {
    it('resume la gestion cuando un borrador se archiva', async () => {
      const mocks = buildMocks();
      mocks.prisma.client.contract.findFirst.mockResolvedValue({ ...ACTIVE_CONTRACT, status: 'Borrador' });
      const built = await buildService(mocks);
      module = built.module;

      await built.service.update(CONTRACT_ID, { status: 'Archivado' });

      expect(mocks.closureSummaries.generateOnClosure).toHaveBeenCalledWith(
        TENANT_ID,
        CONTRACT_ID,
      );
    });

    it('el PATCH no cierra a mano: Vencido y Renovado se rechazan, y rescindir va por terminate', async () => {
      const mocks = buildMocks();
      const built = await buildService(mocks);
      module = built.module;

      for (const [status, error] of [
        ['Vencido', 'STATUS_CHANGE_NOT_ALLOWED'],
        ['Renovado', 'STATUS_CHANGE_NOT_ALLOWED'],
        ['Rescindido', 'USE_TERMINATE'],
      ]) {
        const err: any = await built.service.update(CONTRACT_ID, { status }).catch((e) => e);
        expect(err.getResponse().error).toBe(error);
      }
      expect(mocks.prisma.client.contract.update).not.toHaveBeenCalled();
      expect(mocks.closureSummaries.generateOnClosure).not.toHaveBeenCalled();
    });

    it('registra la fecha de cierre al archivar y deja el contrato inactivo', async () => {
      const mocks = buildMocks();
      mocks.prisma.client.contract.findFirst.mockResolvedValue({ ...ACTIVE_CONTRACT, status: 'Borrador' });
      const built = await buildService(mocks);
      module = built.module;

      await built.service.update(CONTRACT_ID, { status: 'Archivado' });

      expect(mocks.prisma.client.contract.update).toHaveBeenCalledWith({
        where: { id: CONTRACT_ID },
        data: { status: 'Archivado', isActive: false, closedAt: expect.any(Date) },
      });
    });

    it('no toca la fecha de cierre en una edicion cualquiera', async () => {
      const mocks = buildMocks();
      const built = await buildService(mocks);
      module = built.module;

      await built.service.update(CONTRACT_ID, { notes: 'Se acordó una prórroga verbal' });

      expect(mocks.prisma.client.contract.update).toHaveBeenCalledWith({
        where: { id: CONTRACT_ID },
        data: { notes: 'Se acordó una prórroga verbal' },
      });
    });

    it('no reescribe la fecha de cierre de un contrato ya cerrado', async () => {
      const mocks = buildMocks();
      mocks.prisma.client.contract.findFirst.mockResolvedValue({
        ...ACTIVE_CONTRACT,
        status: 'Vencido',
        closedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      const built = await buildService(mocks);
      module = built.module;

      await built.service.update(CONTRACT_ID, { status: 'Archivado' });

      expect(mocks.prisma.client.contract.update).toHaveBeenCalledWith({
        where: { id: CONTRACT_ID },
        data: { status: 'Archivado', isActive: false },
      });
    });

    it('no resume nada si el contrato sigue vigente', async () => {
      const mocks = buildMocks();
      const built = await buildService(mocks);
      module = built.module;

      await built.service.update(CONTRACT_ID, { notes: 'Se acordó una prórroga verbal' });

      expect(mocks.closureSummaries.generateOnClosure).not.toHaveBeenCalled();
    });

    it('no vuelve a resumir un contrato que ya estaba cerrado', async () => {
      const mocks = buildMocks();
      mocks.prisma.client.contract.findFirst.mockResolvedValue({
        ...ACTIVE_CONTRACT,
        status: 'Vencido',
      });
      const built = await buildService(mocks);
      module = built.module;

      await built.service.update(CONTRACT_ID, { status: 'Archivado' });

      expect(mocks.closureSummaries.generateOnClosure).not.toHaveBeenCalled();
    });
  });
});
