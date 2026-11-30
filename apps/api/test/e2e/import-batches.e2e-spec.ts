import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { rawPrisma } from '../helpers/raw-prisma';
import { UserRole } from '@realfy/shared';

const CBU_A = '0000000000000000000001';

/** Cartera sintética: dos locadores, un inquilino, un garante, un edificio con una unidad y un contrato activo. */
function portfolio() {
  return {
    persons: [
      {
        externalRef: 'P-LOC-1',
        firstName: 'Luz',
        lastName: 'Locadora',
        dni: '10000001',
        email: 'luz@ejemplo.test',
        roles: ['Propietario'],
        bankAccounts: [{ currency: 'ARS', bank: 'Banco Uno', cbu: CBU_A, alias: 'luz.loc', isDefault: true }],
      },
      { externalRef: 'P-LOC-2', firstName: 'Leo', lastName: 'Locador', dni: '10000002', roles: ['Propietario'] },
      { externalRef: 'P-INQ-1', firstName: 'Ines', lastName: 'Inquilina', dni: '20000001', roles: ['Inquilino'] },
      { externalRef: 'P-GAR-1', firstName: 'Gaspar', lastName: 'Garante', dni: '30000001', roles: ['Garante'] },
      { externalRef: 'P-SA-1', personType: 'Juridica', businessName: 'Ejemplo SA', roles: ['Propietario'] },
    ],
    properties: [
      { externalRef: 'U-EDIF', type: 'Edificio', street: 'Calle Falsa', number: '123', city: 'Cordoba' },
      {
        externalRef: 'U-1',
        type: 'Departamento',
        street: 'Calle Falsa',
        number: '123',
        floor: '2',
        unit: 'B',
        city: 'Cordoba',
        cadastralId: '11-01-001',
        parentExternalRef: 'U-EDIF',
        owners: [
          { personExternalRef: 'P-LOC-1', sharePct: 50 },
          { personExternalRef: 'P-LOC-2', sharePct: 50 },
        ],
      },
    ],
    contracts: [
      {
        externalRef: 'C-1',
        propertyExternalRef: 'U-1',
        status: 'Activo',
        startDate: '2025-01-01',
        endDate: '2027-12-31',
        rentAmount: 180000,
        currency: 'ARS',
        initialRent: 100000,
        tenants: ['P-INQ-1'],
        guarantors: ['P-GAR-1'],
        lessors: [
          { personExternalRef: 'P-LOC-1', payoutPct: 60, bankAccountCbu: CBU_A },
          { personExternalRef: 'P-LOC-2', payoutPct: 40, needsReview: true },
        ],
        terms: { adjustmentType: 'IPC', adjustmentPeriod: 'Trimestral', dueDay: 10 },
        commission: { type: 'FixedPercent', percentage: 7, adminFee: 0 },
        adjustmentsHistory: [
          { periodNumber: 1, appliedAt: '2025-04-01', previousAmount: 100000, newAmount: 120000, factor: 1.2 },
          { periodNumber: 2, appliedAt: '2025-07-01', previousAmount: 120000, newAmount: 150000 },
          { periodNumber: 3, appliedAt: '2025-10-01', previousAmount: 150000, newAmount: 180000 },
        ],
      },
      {
        externalRef: 'C-OLD',
        propertyExternalRef: 'U-1',
        status: 'Vencido',
        startDate: '2022-01-01',
        endDate: '2024-12-31',
        rentAmount: 90000,
        tenants: ['P-INQ-1'],
        terms: { adjustmentType: 'ICL', adjustmentPeriod: 'Semestral' },
      },
    ],
  };
}

/** Servicios de la cartera: dos de la unidad U-1 y las expensas del edificio, más un servicio de otra unidad. */
function servicesAndRules(): { services: any[]; chargeRules: any[] } {
  return {
    services: [
      { externalRef: 'SRV-U1-agua', propertyRef: 'U-1', serviceType: 'Agua', providerName: 'Aguas Demo', accountNumber: '1001', amount: 15000, dueDay: 10 },
      { externalRef: 'SRV-U1-luz', propertyRef: 'U-1', serviceType: 'Electricidad', amount: 22000.5, dueDay: 5, billingFrequency: 'Bimestral' },
      { externalRef: 'SRV-EDIF-expensas', propertyRef: 'U-EDIF', serviceType: 'Expensas', amount: 0, dueDay: 31, isActive: true },
      { externalRef: 'SRV-U2-agua', propertyRef: 'U-2', serviceType: 'Agua', amount: 9000, dueDay: 10 },
    ],
    chargeRules: [
      { contractRef: 'C-1', serviceRef: 'SRV-U1-agua', payer: 'Inquilino', validFrom: '2025-01-01' },
      { contractRef: 'C-1', serviceRef: 'SRV-U1-agua', payer: 'Inmobiliaria', tenantSharePct: 80, validFrom: '2025-07-01' },
      { contractRef: 'C-1', serviceRef: 'SRV-U1-luz', payer: 'Propietario', splitMode: 'Fijo', fixedAmount: 5000, validFrom: '2025-01-01' },
      { contractRef: 'C-1', serviceRef: 'SRV-EDIF-expensas', payer: 'Inmobiliaria', paymentPlan: 'Anual', annualInstallments: 6, validFrom: '2025-01-01', notes: 'Expensas ordinarias' },
    ],
  };
}

/** La cartera completa, más la unidad U-2 (de otro contrato) a la que pertenece un servicio que no es de C-1. */
const fullBatch = () => {
  const base = portfolio();
  base.properties.push({ externalRef: 'U-2', type: 'Departamento', street: 'Calle Falsa', number: '125', city: 'Cordoba' } as any);
  return { ...base, ...servicesAndRules() };
};

describe('Importación por lotes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let tenantId: string;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const admin = await registerUser(app, {
      email: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`,
      password: 'Password123!',
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    token = admin.accessToken;
    tenantId = admin.user.tenantId;
  });

  const http = () => request(app.getHttpServer());
  const post = (body: unknown, t = token) =>
    http().post('/api/import/batches').set('Authorization', `Bearer ${t}`).send(body as object);
  const counts = (res: request.Response, entity: string) => res.body.counts.byEntity[entity];
  const rowFor = (res: request.Response, externalRef: string) =>
    res.body.rows.find((r: any) => r.externalRef === externalRef);

  it('dryRun valida y calcula las acciones sin escribir nada', async () => {
    const res = await post({ dryRun: true, ...portfolio() }).expect(201);

    expect(res.body.status).toBe('Validado');
    expect(res.body.dryRun).toBe(true);
    expect(res.body.counts.errors).toBe(0);
    expect(counts(res, 'Persona').Creado).toBe(5);
    expect(counts(res, 'Propiedad').Creado).toBe(2);
    expect(counts(res, 'Contrato').Creado).toBe(2);

    expect(await prisma.baseClient.person.count()).toBe(0);
    expect(await prisma.baseClient.property.count()).toBe(0);
    expect(await prisma.baseClient.contract.count()).toBe(0);
    // El lote y su registro sí quedan.
    expect(await prisma.baseClient.importRowLog.count({ where: { batchId: res.body.id } })).toBe(9);
  });

  it('ejecuta el lote: personas, propiedades, contratos con locadores, reglas e historial', async () => {
    const res = await post({ dryRun: false, ...portfolio() }).expect(201);

    expect(res.body.status).toBe('Completado');
    expect(res.body.counts.errors).toBe(0);

    const loc1 = await prisma.baseClient.person.findFirstOrThrow({
      where: { externalRef: 'P-LOC-1' },
      include: { roles: true, bankAccounts: true },
    });
    expect(loc1.roles.map((r) => r.role)).toContain('Propietario');
    expect(loc1.bankAccounts).toHaveLength(1);
    expect(loc1.bankAccounts[0]).toMatchObject({ cbu: CBU_A, isDefault: true, currency: 'ARS' });
    const sa = await prisma.baseClient.person.findFirstOrThrow({ where: { externalRef: 'P-SA-1' } });
    expect(sa).toMatchObject({ personType: 'Juridica', firstName: 'Ejemplo SA', lastName: '' });

    const unit = await prisma.baseClient.property.findFirstOrThrow({
      where: { externalRef: 'U-1' },
      include: { ownerships: true, operations: true },
    });
    expect(unit.parentPropertyId).toBeTruthy();
    expect(unit.ownerships).toHaveLength(2);
    expect(unit.title).toBe('Calle Falsa 123, Piso 2 Depto B');
    // Contrato activo importado: la propiedad queda alquilada, sin pasar por la activación.
    expect(unit.operations.find((o) => o.operationType === 'Alquiler')?.state).toBe('Alquilado');

    const contract = await prisma.baseClient.contract.findFirstOrThrow({
      where: { externalRef: 'C-1' },
      include: {
        lessors: true,
        persons: true,
        termsVersions: true,
        periods: true,
        commission: true,
        adjustments: { orderBy: { periodNumber: 'asc' } },
        schedules: true,
      },
    });
    expect(contract.status).toBe('Activo');
    expect(contract.lessors.map((l) => Number(l.payoutPct)).sort()).toEqual([40, 60]);
    expect(contract.lessors.find((l) => l.needsReview)).toBeTruthy();
    expect(contract.lessors.find((l) => l.bankAccountId)).toBeTruthy();
    expect(contract.persons.map((p) => p.role).sort()).toEqual(['Garante', 'Inquilino']);
    // Contrato nuevo: el rezago es el de la inmobiliaria.
    expect(contract.termsVersions).toHaveLength(1);
    expect(contract.termsVersions[0]).toMatchObject({ indexLagMonths: 2, dueDay: 10, adjustmentType: 'IPC' });
    expect(Number(contract.periods[0].initialRent)).toBe(100000);
    expect(Number(contract.commission!.percentage)).toBe(7);

    // El historial reproduce el monto vigente.
    expect(contract.adjustments.map((a) => Number(a.newAmount))).toEqual([120000, 150000, 180000]);
    expect(Number(contract.adjustments[contract.adjustments.length - 1].newAmount)).toBe(Number(contract.rentAmount));
    expect(Number(contract.adjustments[0].percentage)).toBe(20);
    for (let i = 1; i < contract.adjustments.length; i++) {
      expect(Number(contract.adjustments[i].previousAmount)).toBe(Number(contract.adjustments[i - 1].newAmount));
    }
    const applied = contract.schedules.filter((s) => s.status === 'Applied').map((s) => s.periodNumber);
    expect(applied.sort()).toEqual([1, 2, 3]);

    const old = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-OLD' } });
    expect(old.status).toBe('Vencido');
  });

  it('CP-1770 — reenviar un contrato ya cargado cuya inquilina, locador o propiedad se eliminó después opera sobre lo existente; un vínculo nuevo con lo eliminado es REFERENCE_INACTIVE', async () => {
    await post({ dryRun: false, ...portfolio() }).expect(201);
    const eliminar = (model: 'person' | 'property', externalRef: string) =>
      (rawPrisma() as any)[model].updateMany({ where: { externalRef }, data: { isActive: false, deletedAt: new Date() } });
    await eliminar('person', 'P-INQ-1');
    await eliminar('person', 'P-LOC-2');
    await eliminar('property', 'U-1');

    const contracts = portfolio().contracts;
    const again = await post({ dryRun: false, contracts }).expect(201);
    expect(rowFor(again, 'C-1').errors ?? []).toEqual([]);
    expect(counts(again, 'Contrato').SinCambios).toBe(2);
    // Un cambio real sobre el contrato existente también pasa.
    const changed = await post({ dryRun: false, contracts: [{ ...contracts[0], notes: 'Reenviado con una nota' }] }).expect(201);
    expect(counts(changed, 'Contrato').Actualizado).toBe(1);

    // Contrato nuevo con la inquilina eliminada, o el existente con un garante nuevo eliminado: no.
    await eliminar('person', 'P-GAR-1');
    const nuevo = { ...contracts[1], externalRef: 'C-NUEVO', startDate: '2021-01-01', endDate: '2021-12-31' };
    const conGarante = { ...contracts[1], guarantors: ['P-GAR-1'] };
    const rejected = await post({ dryRun: false, contracts: [nuevo, conGarante] }).expect(201);
    expect(rowFor(rejected, 'C-NUEVO').errors[0]).toMatchObject({ code: 'REFERENCE_INACTIVE', field: 'propertyExternalRef' });
    expect(rowFor(rejected, 'C-OLD').errors[0]).toMatchObject({ code: 'REFERENCE_INACTIVE', field: 'guarantors[0]' });

    // La fila del locador eliminado ya cerrada no se revive como vigente; y la inquilina eliminada
    // no pasa a garante del mismo contrato (se compara el papel, no solo la persona).
    const c1 = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
    const leo = await rawPrisma().person.findFirstOrThrow({ where: { externalRef: 'P-LOC-2' } });
    await prisma.baseClient.contractLessor.updateMany({ where: { contractId: c1.id, personId: leo.id }, data: { validTo: new Date('2025-06-30') } });
    const revive = await post({ dryRun: false, contracts: [contracts[0]] }).expect(201);
    expect(rowFor(revive, 'C-1').errors[0]).toMatchObject({ code: 'REFERENCE_INACTIVE', field: 'lessors[1].personExternalRef' });
    await prisma.baseClient.contractLessor.updateMany({ where: { contractId: c1.id, personId: leo.id }, data: { validTo: null } });
    const otroPapel = await post({ dryRun: false, contracts: [{ ...contracts[0], guarantors: ['P-INQ-1'] }] }).expect(201);
    expect(rowFor(otroPapel, 'C-1').errors[0]).toMatchObject({ code: 'REFERENCE_INACTIVE', field: 'guarantors[0]' });
  });

  it('volver a correr el mismo lote deja todo SinCambios', async () => {
    await post({ dryRun: false, ...portfolio() }).expect(201);
    const before = {
      persons: await prisma.baseClient.person.count(),
      lessors: await prisma.baseClient.contractLessor.count(),
      adjustments: await prisma.baseClient.contractAdjustment.count(),
    };

    const again = await post({ dryRun: false, ...portfolio() }).expect(201);

    expect(again.body.counts.errors).toBe(0);
    for (const entity of ['Persona', 'Propiedad', 'Contrato']) {
      expect(counts(again, entity).Creado).toBe(0);
      expect(counts(again, entity).Actualizado).toBe(0);
    }
    expect(counts(again, 'Persona').SinCambios).toBe(5);
    expect(counts(again, 'Contrato').SinCambios).toBe(2);
    expect({
      persons: await prisma.baseClient.person.count(),
      lessors: await prisma.baseClient.contractLessor.count(),
      adjustments: await prisma.baseClient.contractAdjustment.count(),
    }).toEqual(before);
  });

  it('un campo cambiado en el lote da Actualizado y sólo en esa fila', async () => {
    await post({ dryRun: false, ...portfolio() }).expect(201);

    const next = portfolio();
    next.persons[0].email = 'luz.nueva@ejemplo.test';
    next.persons[2].roles = ['Inquilino', 'Propietario'];
    next.properties[1].city = 'Villa Maria';
    (next.contracts[0].lessors as any[])[0].payoutPct = 50;
    (next.contracts[0].lessors as any[])[1].payoutPct = 50;
    const res = await post({ dryRun: false, ...next }).expect(201);

    expect(rowFor(res, 'P-LOC-1').action).toBe('Actualizado');
    expect(rowFor(res, 'P-INQ-1').action).toBe('Actualizado');
    expect(rowFor(res, 'P-LOC-2').action).toBe('SinCambios');
    expect(rowFor(res, 'U-1').action).toBe('Actualizado');
    expect(rowFor(res, 'C-1').action).toBe('Actualizado');
    expect(rowFor(res, 'C-OLD').action).toBe('SinCambios');

    const luz = await prisma.baseClient.person.findFirstOrThrow({ where: { externalRef: 'P-LOC-1' } });
    expect(luz.email).toBe('luz.nueva@ejemplo.test');
    const shares = await prisma.baseClient.contractLessor.findMany({ where: { contract: { externalRef: 'C-1' } } });
    expect(shares.map((l) => Number(l.payoutPct))).toEqual([50, 50]);
  });

  it('CP-1623 — el lote que reemplaza locadores y partes de un contrato deja la auditoría con lo quitado y el lote', async () => {
    const first = await post({ dryRun: false, ...portfolio() }).expect(201);
    const originalLessors = await prisma.baseClient.contractLessor.findMany({ where: { contract: { externalRef: 'C-1' } } });
    const original = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
    // Sólo la carga inicial: no hay nada que reemplazar todavía.
    expect(await prisma.baseClient.auditLog.count({ where: { tenantId, entity: 'Contract', entityId: original.id, action: 'UPDATE' } })).toBe(0);

    const next = portfolio();
    (next.contracts[0].lessors as any[])[0].payoutPct = 50;
    (next.contracts[0].lessors as any[])[1].payoutPct = 50;
    // El inquilino de un contrato en curso no cambia por lote (CP-2062); el garante sí.
    (next.contracts[0] as any).guarantors = [];
    const res = await post({ dryRun: false, ...next }).expect(201);

    const rows = await prisma.baseClient.auditLog.findMany({ where: { tenantId, entity: 'Contract', entityId: original.id, action: 'UPDATE' } });
    const byOperation = Object.fromEntries(rows.map((r) => [(r.changes as any).operation, r.changes as any]));
    expect(Object.keys(byOperation).sort()).toEqual(['import.contract.lessors.replace', 'import.contract.parties.replace']);
    expect(byOperation['import.contract.lessors.replace'].batchId).toBe(res.body.id);
    expect(byOperation['import.contract.lessors.replace'].before.map((l: any) => [l.id, Number(l.payoutPct)]).sort()).toEqual(
      originalLessors.map((l) => [l.id, Number(l.payoutPct)]).sort(),
    );
    expect(byOperation['import.contract.lessors.replace'].after.map((l: any) => Number(l.payoutPct))).toEqual([50, 50]);
    const parties = byOperation['import.contract.parties.replace'];
    expect(parties.batchId).toBe(res.body.id);
    expect(parties.before.map((p: any) => p.role).sort()).toEqual(['Garante', 'Inquilino']);
    expect(parties.after.map((p: any) => p.role).sort()).toEqual(['Inquilino']);
    expect(res.body.id).not.toBe(first.body.id);

    // Un ensayo no deja nada: la transacción se deshace con sus filas de auditoría.
    const before = await prisma.baseClient.auditLog.count({ where: { tenantId, entity: 'Contract' } });
    const back = portfolio();
    await post({ dryRun: true, ...back }).expect(201);
    expect(await prisma.baseClient.auditLog.count({ where: { tenantId, entity: 'Contract' } })).toBe(before);
  });

  it('un contrato ya cargado conserva su rezago aunque cambie el valor por defecto', async () => {
    await post({ dryRun: false, ...portfolio() }).expect(201);
    await prisma.baseClient.contractTermsVersion.updateMany({ data: { indexLagMonths: 0 } });
    await prisma.baseClient.tenant.update({ where: { id: tenantId }, data: { operationalDefaults: { ipcLagMonths: 4 } } });

    const res = await post({ dryRun: false, ...portfolio() }).expect(201);

    expect(rowFor(res, 'C-1').action).toBe('SinCambios');
    const terms = await prisma.baseClient.contractTermsVersion.findFirstOrThrow({ where: { contract: { externalRef: 'C-1' } } });
    expect(terms.indexLagMonths).toBe(0);
  });

  it('un lote no cierra un contrato activo (vencerlo o rescindirlo tiene sus acciones): la fila se rechaza y la propiedad sigue alquilada', async () => {
    await post({ dryRun: false, ...portfolio() }).expect(201);

    const next = portfolio();
    next.contracts[0].status = 'Vencido';
    const res = await post({ dryRun: false, ...next }).expect(201);

    expect(rowFor(res, 'C-1').action).toBe('Error');
    expect(rowFor(res, 'C-1').errors[0].code).toBe('CONTRACT_NOT_DRAFT');
    const op = await prisma.baseClient.propertyOperation.findFirstOrThrow({
      where: { property: { externalRef: 'U-1' }, operationType: 'Alquiler' },
    });
    expect(op.state).toBe('Alquilado');
  });

  it('autoadministrado: cobra directo y sólo lleva la comisión inicial', async () => {
    const body = portfolio();
    const own = {
      ...body.contracts[0],
      externalRef: 'C-SELF',
      status: 'Vencido',
      selfManaged: true,
      commission: { fixedAmount: 50000 },
      adjustmentsHistory: undefined,
      rentAmount: 100000,
      initialRent: undefined,
    };
    body.contracts = [own as any];
    const res = await post({ dryRun: false, ...body }).expect(201);

    expect(rowFor(res, 'C-SELF').action).toBe('Creado');
    const contract = await prisma.baseClient.contract.findFirstOrThrow({
      where: { externalRef: 'C-SELF' },
      include: { commission: true, termsVersions: true },
    });
    expect(contract.termsVersions[0].paymentFlow).toBe('TodoLocador');
    expect(contract.commission).toMatchObject({ type: 'FixedAmount', percentage: null });
    expect(Number(contract.commission!.fixedAmount)).toBe(50000);
  });

  it('una referencia sin resolver es error de esa fila y el resto sigue', async () => {
    const body = portfolio();
    body.contracts[0].tenants = ['P-NO-EXISTE'];
    const res = await post({ dryRun: false, ...body }).expect(201);

    expect(res.body.status).toBe('Completado');
    expect(res.body.counts.errors).toBe(1);
    const row = rowFor(res, 'C-1');
    expect(row.action).toBe('Error');
    expect(row.errors[0]).toMatchObject({ code: 'REFERENCE_NOT_FOUND', field: 'tenants[0]' });
    expect(rowFor(res, 'C-OLD').action).toBe('Creado');
    expect(await prisma.baseClient.contract.count({ where: { externalRef: 'C-1' } })).toBe(0);
    expect(await prisma.baseClient.person.count()).toBe(5);
  });

  it('locadores que no suman 100 en un contrato activo: LESSOR_SHARES_INVALID', async () => {
    const body = portfolio();
    (body.contracts[0].lessors as any[])[1].payoutPct = 30;
    const res = await post({ dryRun: false, ...body }).expect(201);

    expect(rowFor(res, 'C-1').errors[0].code).toBe('LESSOR_SHARES_INVALID');
    expect(res.body.counts.byEntity.Contrato.Error).toBe(1);
  });

  it('CP-2062 — recargar un contrato que ya no es borrador con otro alquiler, moneda o inquilino es error de esa fila', async () => {
    await post({ dryRun: false, ...portfolio() }).expect(201);

    const rent = portfolio();
    rent.contracts[0].rentAmount = 200000;
    (rent.contracts[0].adjustmentsHistory as any[])[2].newAmount = 200000;
    const changedRent = await post({ dryRun: false, ...rent }).expect(201);
    expect(rowFor(changedRent, 'C-1').errors[0].code).toBe('CONTRACT_NOT_DRAFT');
    expect(['rentAmount', 'adjustmentsHistory']).toContain(rowFor(changedRent, 'C-1').errors[0].field);

    const currency = portfolio();
    currency.contracts[0].currency = 'USD';
    const changedCurrency = await post({ dryRun: false, ...currency }).expect(201);
    expect(rowFor(changedCurrency, 'C-1').errors[0].code).toBe('CONTRACT_NOT_DRAFT');

    // El alquiler que quedó guardado es el de siempre.
    const stored = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
    expect(Number(stored.rentAmount)).toBe(180000);
    expect(stored.rentCurrency).toBe('ARS');
  });

  it('un historial que no llega al monto vigente es RENT_MISMATCH y uno cortado es ADJUSTMENT_HISTORY_INVALID', async () => {
    const mismatch = portfolio();
    mismatch.contracts[0].rentAmount = 200000;
    const a = await post({ dryRun: true, ...mismatch }).expect(201);
    expect(rowFor(a, 'C-1').errors[0].code).toBe('RENT_MISMATCH');

    const broken = portfolio();
    broken.contracts[0].adjustmentsHistory![1].previousAmount = 119000;
    const b = await post({ dryRun: true, ...broken }).expect(201);
    expect(rowFor(b, 'C-1').errors[0].code).toBe('ADJUSTMENT_HISTORY_INVALID');
  });

  it('errores de forma son VALIDATION_ERROR con el campo', async () => {
    const body = portfolio();
    (body.persons[0] as any).cuit = '20-12345678-0';
    (body.persons[1] as any).bankAccounts = [{ currency: 'ARS', cbu: '123' }];
    const res = await post({ dryRun: true, ...body }).expect(201);

    expect(rowFor(res, 'P-LOC-1').errors[0]).toMatchObject({ code: 'VALIDATION_ERROR', field: 'cuit' });
    expect(rowFor(res, 'P-LOC-2').errors[0].code).toBe('VALIDATION_ERROR');
  });

  it('el mismo externalRef dos veces en el lote: la segunda fila es DUPLICATE_IN_BATCH', async () => {
    const body = portfolio();
    body.persons.push({ ...body.persons[2] });
    const res = await post({ dryRun: false, ...body }).expect(201);

    const rows = res.body.rows.filter((r: any) => r.externalRef === 'P-INQ-1');
    expect(rows.map((r: any) => r.action)).toEqual(['Creado', 'Error']);
    expect(rows[1].errors[0].code).toBe('DUPLICATE_IN_BATCH');
  });

  it('atomic: si una fila falla no se escribe nada y el lote queda Fallido', async () => {
    const body = portfolio();
    body.contracts[0].tenants = ['P-NO-EXISTE'];
    const res = await post({ dryRun: false, atomic: true, ...body }).expect(201);

    expect(res.body.status).toBe('Fallido');
    expect(res.body.counts.errors).toBe(1);
    expect(await prisma.baseClient.person.count()).toBe(0);
    expect(await prisma.baseClient.contract.count()).toBe(0);
  });

  it('atomic sin errores escribe todo', async () => {
    const res = await post({ dryRun: false, atomic: true, ...portfolio() }).expect(201);

    expect(res.body.status).toBe('Completado');
    expect(await prisma.baseClient.contract.count()).toBe(2);
  });

  it('dos contratos activos que se pisan en la misma propiedad: OVERLAPPING_ACTIVE_CONTRACT', async () => {
    const body = portfolio();
    body.contracts.push({
      ...body.contracts[0],
      externalRef: 'C-2',
      adjustmentsHistory: undefined,
      rentAmount: 1,
      initialRent: undefined,
    } as any);
    const res = await post({ dryRun: false, ...body }).expect(201);

    expect(rowFor(res, 'C-2').errors[0].code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
  });

  it('CP-3014 — un contrato activo sobre una propiedad cuyo contrato rescindido sigue pendiente de entrega se rechaza con OVERLAPPING_ACTIVE_CONTRACT, como por la API; con la entrega registrada, entra', async () => {
    const base = portfolio();
    await post({ dryRun: false, ...base }).expect(201);
    const c1 = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
    // Como lo deja la rescisión sin las llaves: Rescindido, con fecha y fin real, sin entrega.
    await prisma.baseClient.contract.update({
      where: { id: c1.id },
      data: { status: 'Rescindido', isActive: false, closedAt: new Date(), actualEndDate: new Date('2026-06-30'), terminationDate: new Date('2026-06-30'), terminationReason: 'Mutuo acuerdo' },
    });
    const next = {
      ...base.contracts[0],
      externalRef: 'C-3',
      startDate: '2026-08-01',
      endDate: '2028-07-31',
      adjustmentsHistory: undefined,
      initialRent: undefined,
      commission: undefined,
    } as any;
    const blocked = await post({ dryRun: false, contracts: [next] }).expect(201);
    expect(rowFor(blocked, 'C-3').errors[0].code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
    expect(await prisma.baseClient.contract.count({ where: { externalRef: 'C-3' } })).toBe(0);

    await prisma.baseClient.contract.update({ where: { id: c1.id }, data: { deliveredAt: new Date('2026-07-01') } });
    const ok = await post({ dryRun: false, contracts: [next] }).expect(201);
    expect(rowFor(ok, 'C-3').errors ?? []).toEqual([]);
    expect(await prisma.baseClient.contract.count({ where: { externalRef: 'C-3' } })).toBe(1);
  });

  it('CP-3296 — con la entrega del rescindido posterior a su fin real, un contrato activo que empieza antes de la entrega se rechaza con OVERLAPPING_ACTIVE_CONTRACT; el día siguiente a la entrega, entra', async () => {
    const base = portfolio();
    await post({ dryRun: false, ...base }).expect(201);
    const c1 = await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } });
    // Rescindido al 30/06 y las llaves devueltas el 20/07.
    await prisma.baseClient.contract.update({
      where: { id: c1.id },
      data: {
        status: 'Rescindido',
        isActive: false,
        closedAt: new Date(),
        actualEndDate: new Date('2026-06-30'),
        terminationDate: new Date('2026-06-30'),
        terminationReason: 'Mutuo acuerdo',
        deliveredAt: new Date('2026-07-20'),
      },
    });
    const row = (startDate: string) =>
      ({ ...base.contracts[0], externalRef: 'C-3', startDate, endDate: '2028-07-31', adjustmentsHistory: undefined, initialRent: undefined, commission: undefined }) as any;
    const blocked = await post({ dryRun: false, contracts: [row('2026-07-10')] }).expect(201);
    expect(rowFor(blocked, 'C-3').errors[0].code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
    expect(await prisma.baseClient.contract.count({ where: { externalRef: 'C-3' } })).toBe(0);

    const ok = await post({ dryRun: false, contracts: [row('2026-07-21')] }).expect(201);
    expect(rowFor(ok, 'C-3').errors ?? []).toEqual([]);
    expect(await prisma.baseClient.contract.count({ where: { externalRef: 'C-3' } })).toBe(1);
  });

  it('CP-3323 — un contrato activo que empieza el mismo día en que termina el anterior de la propiedad se rechaza con OVERLAPPING_ACTIVE_CONTRACT y el motivo dice desde cuándo puede empezar; el día siguiente, entra', async () => {
    const base = portfolio();
    await post({ dryRun: false, ...base }).expect(201);
    const row = (startDate: string) =>
      ({ ...base.contracts[0], externalRef: 'C-3', startDate, endDate: '2029-12-31', adjustmentsHistory: undefined, initialRent: undefined, commission: undefined }) as any;
    // C-1 termina el 31/12/2027, con el fin real decidido (un activo sin fin real ocupa sin fin: CP-3343).
    await prisma.baseClient.contract.updateMany({ where: { externalRef: 'C-1' }, data: { actualEndDate: new Date('2027-12-31T00:00:00.000Z') } });
    const blocked = await post({ dryRun: false, contracts: [row('2027-12-31')] }).expect(201);
    const error = rowFor(blocked, 'C-3').errors[0];
    expect(error.code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
    expect(error.message).toContain('until 2027-12-31 inclusive: this one can start on 2028-01-01');
    const ok = await post({ dryRun: false, contracts: [row('2028-01-01')] }).expect(201);
    expect(rowFor(ok, 'C-3').errors ?? []).toEqual([]);
  });

  describe('CP-3336 — el vencido viejo y el activo de la misma propiedad, como en una cartera real (sin fechas de fin ni de entrega)', () => {
    const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const old = () => prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-OLD' } });

    it('entran los dos y el vencido queda entregado con la fecha deducida (el menor entre su fin pactado y el día anterior al activo); la fila lo informa', async () => {
      const res = await post({ dryRun: false, ...portfolio() }).expect(201);
      expect(res.body.counts.errors).toBe(0);
      const row = await old();
      expect({ status: row.status, deliveredAt: iso(row.deliveredAt), actualEndDate: iso(row.actualEndDate) }).toEqual({ status: 'Vencido', deliveredAt: '2024-12-31', actualEndDate: '2024-12-31' });
      expect(rowFor(res, 'C-OLD').notices).toEqual([expect.objectContaining({ code: 'EXPIRED_DELIVERY_DEDUCED' })]);
    });

    it('con el vencido antes que el activo en el lote, el activo lo cierra por la misma deducción y su fila lo informa', async () => {
      const body = portfolio();
      body.contracts = [body.contracts[1], body.contracts[0]];
      const res = await post({ dryRun: false, ...body }).expect(201);
      expect(res.body.counts.errors).toBe(0);
      expect(iso((await old()).deliveredAt)).toBe('2024-12-31');
      expect(rowFor(res, 'C-1').notices).toEqual([expect.objectContaining({ code: 'EXPIRED_DELIVERY_DEDUCED' })]);
    });

    it('sin un contrato posterior en el lote ni en la base, el vencido entra sin decisión; un lote siguiente con el activo lo cierra', async () => {
      const body = portfolio();
      await post({ dryRun: false, ...body, contracts: [body.contracts[1]] }).expect(201);
      expect(await old()).toMatchObject({ status: 'Vencido', isActive: true, closedAt: null, deliveredAt: null, actualEndDate: null });
      const res = await post({ dryRun: false, contracts: [portfolio().contracts[0]] }).expect(201);
      expect(res.body.counts.errors).toBe(0);
      expect(iso((await old()).deliveredAt)).toBe('2024-12-31');
    });

    it('con la fecha de entrega en la fila, se usa esa y no se deduce nada', async () => {
      const body = portfolio();
      (body.contracts[1] as any).deliveredAt = '2024-11-30';
      (body.contracts[1] as any).actualEndDate = '2024-11-30';
      const res = await post({ dryRun: false, ...body }).expect(201);
      expect(res.body.counts.errors).toBe(0);
      const row = await old();
      expect({ deliveredAt: iso(row.deliveredAt), actualEndDate: iso(row.actualEndDate) }).toEqual({ deliveredAt: '2024-11-30', actualEndDate: '2024-11-30' });
      expect(rowFor(res, 'C-OLD').notices ?? []).toEqual([]);
    });
  });

  it('CP-3343 — una fila activa sobre una propiedad con otro activo sin fin real (del lote o de la base) se rechaza con el motivo: no se deduce el final de un activo', async () => {
    const base = portfolio();
    const later = { ...base.contracts[0], externalRef: 'C-3', startDate: '2028-01-01', endDate: '2029-12-31', adjustmentsHistory: undefined, initialRent: undefined, commission: undefined } as any;
    const res = await post({ dryRun: false, ...base, contracts: [base.contracts[0], later] }).expect(201);
    const error = rowFor(res, 'C-3').errors[0];
    expect(error.code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
    expect(error.message).toContain('C-1 is active with no real end date');
    expect(await prisma.baseClient.contract.count({ where: { externalRef: 'C-3' } })).toBe(0);
    expect((await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } })).actualEndDate).toBeNull();
  });

  it('CP-3344 — un Archivado (un borrador descartado) no cuenta como contrato posterior: el vencido sin fechas queda sin decisión', async () => {
    const base = portfolio();
    const archived = { ...base.contracts[0], status: 'Archivado', adjustmentsHistory: undefined, initialRent: undefined, commission: undefined } as any;
    const res = await post({ dryRun: false, ...base, contracts: [archived, base.contracts[1]] }).expect(201);
    expect(res.body.counts.errors).toBe(0);
    expect(await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-OLD' } })).toMatchObject({ deliveredAt: null, actualEndDate: null });
    expect(rowFor(res, 'C-OLD').notices ?? []).toEqual([]);
  });

  it('CP-3453 — reenviar un contrato activo ya cargado con un fin real que pisa al posterior se rechaza con OVERLAPPING_ACTIVE_CONTRACT y no cambia nada', async () => {
    const base = portfolio();
    await post({ dryRun: false, ...base }).expect(201);
    await prisma.baseClient.contract.updateMany({ where: { externalRef: 'C-1' }, data: { actualEndDate: new Date('2027-12-31T00:00:00.000Z') } });
    const later = { ...base.contracts[0], externalRef: 'C-3', startDate: '2028-01-01', endDate: '2029-12-31', adjustmentsHistory: undefined, initialRent: undefined, commission: undefined } as any;
    expect(rowFor(await post({ dryRun: false, contracts: [later] }).expect(201), 'C-3').errors ?? []).toEqual([]);

    const res = await post({ dryRun: false, contracts: [{ ...base.contracts[0], actualEndDate: '2028-06-30' }] }).expect(201);
    expect(rowFor(res, 'C-1').errors[0].code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
    expect((await prisma.baseClient.contract.findFirstOrThrow({ where: { externalRef: 'C-1' } })).actualEndDate!.toISOString().slice(0, 10)).toBe('2027-12-31');
  });

  it('CP-3459 — una fila nueva Vencida o Rescindida con fin real o entrega pasa por el control de ocupación, y no acepta un fin real ni una entrega futuros', async () => {
    const base = portfolio();
    expect(rowFor(await post({ dryRun: false, ...base, contracts: [base.contracts[0]] }).expect(201), 'C-1').errors ?? []).toEqual([]);
    const old = { ...base.contracts[1], startDate: '2023-01-01', endDate: '2024-06-30' } as any;

    const overlapping = await post({ dryRun: false, contracts: [{ ...old, externalRef: 'C-V', actualEndDate: '2025-03-31' }] }).expect(201);
    expect(rowFor(overlapping, 'C-V').errors[0].code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
    // Un rescindido importado (sin fecha de rescisión) ocupa y se factura hasta su fin real, como cualquier rescindido de antes.
    const rescinded = await post({ dryRun: false, contracts: [{ ...old, externalRef: 'C-R', status: 'Rescindido', actualEndDate: '2025-03-31' }] }).expect(201);
    expect(rowFor(rescinded, 'C-R').errors[0].code).toBe('OVERLAPPING_ACTIVE_CONTRACT');
    const future = await post({ dryRun: false, contracts: [{ ...old, externalRef: 'C-F', actualEndDate: '2099-01-31' }] }).expect(201);
    expect(rowFor(future, 'C-F').errors[0].code).toBe('INVALID_DATES');
    expect(await prisma.baseClient.contract.count({ where: { externalRef: { in: ['C-V', 'C-R', 'C-F'] } } })).toBe(0);

    // Hasta el día anterior al activo, entra.
    const fits = await post({ dryRun: false, contracts: [{ ...old, externalRef: 'C-V', actualEndDate: '2024-12-31' }] }).expect(201);
    expect(rowFor(fits, 'C-V').errors ?? []).toEqual([]);
  });

  it('consulta de lotes y filas, con filtro por acción', async () => {
    const body = portfolio();
    body.contracts[0].tenants = ['P-NO-EXISTE'];
    const run = await post({ dryRun: false, ...body }).expect(201);

    const list = await http().get('/api/import/batches').set('Authorization', `Bearer ${token}`).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].id).toBe(run.body.id);

    const one = await http().get(`/api/import/batches/${run.body.id}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(one.body.counts.errors).toBe(1);

    const errors = await http()
      .get(`/api/import/batches/${run.body.id}/rows?action=Error`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(errors.body.total).toBe(1);
    expect(errors.body.data[0]).toMatchObject({ entity: 'Contrato', externalRef: 'C-1', action: 'Error' });

    const csv = await http()
      .get(`/api/import/batches/${run.body.id}/rows/csv?action=Error`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('-error.csv');
    expect(csv.text).toContain('REFERENCE_NOT_FOUND');
    expect(csv.text).not.toContain('P-LOC-1');

    await http()
      .get(`/api/import/batches/${run.body.id}/rows?action=Nope`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  it('un cuerpo mal formado es 400', async () => {
    await post({ persons: [] }).expect(400);
    await post({ dryRun: false, personas: [] }).expect(400);
  });

  describe('servicios y reglas de traslado (M8)', () => {
    /** Todo menos lo que apunta al servicio de otra unidad (ese caso se prueba aparte). */
    const batchOk = () => {
      const b = fullBatch();
      b.chargeRules = b.chargeRules.filter((r) => r.serviceRef !== 'SRV-U2-agua');
      return b;
    };

    it('dryRun calcula las acciones de servicios y reglas sin escribirlos', async () => {
      const res = await post({ dryRun: true, ...batchOk() }).expect(201);

      expect(res.body.counts.errors).toBe(0);
      expect(counts(res, 'Servicio').Creado).toBe(4);
      expect(counts(res, 'ReglaDeCargo').Creado).toBe(4);
      expect(await prisma.baseClient.service.count()).toBe(0);
      expect(await prisma.baseClient.contractChargeRule.count()).toBe(0);
    });

    it('carga servicios y reglas en el mismo lote que sus propiedades y contratos', async () => {
      const res = await post({ dryRun: false, ...batchOk() }).expect(201);
      expect(res.body.counts.errors).toBe(0);

      const agua = await prisma.baseClient.service.findFirst({ where: { tenantId, externalRef: 'SRV-U1-agua' } });
      expect(agua).toMatchObject({ serviceType: 'Agua', providerName: 'Aguas Demo', accountNumber: '1001', currency: 'ARS', billingFrequency: 'Mensual', isActive: true });
      expect(Number(agua!.amount)).toBe(15000);
      const luz = await prisma.baseClient.service.findFirst({ where: { tenantId, externalRef: 'SRV-U1-luz' } });
      expect(Number(luz!.amount)).toBe(22000.5);
      expect(luz!.billingFrequency).toBe('Bimestral');

      // Dos versiones de la regla del agua: la primera se cierra el día anterior a la segunda.
      const versions = await prisma.baseClient.contractChargeRule.findMany({
        where: { serviceId: agua!.id },
        orderBy: { validFrom: 'asc' },
      });
      expect(versions).toHaveLength(2);
      expect(versions[0].payer).toBe('Inquilino');
      expect(versions[0].validTo?.toISOString()).toBe('2025-06-30T00:00:00.000Z');
      expect(versions[1]).toMatchObject({ payer: 'Inmobiliaria', splitMode: 'Porcentaje', validTo: null });
      expect(Number(versions[1].tenantSharePct)).toBe(80);

      const fija = await prisma.baseClient.contractChargeRule.findFirst({ where: { serviceId: luz!.id } });
      expect(fija).toMatchObject({ payer: 'Propietario', splitMode: 'Fijo' });
      expect(Number(fija!.fixedAmount)).toBe(5000);

      // El servicio del edificio aplica al contrato de su unidad.
      const expensas = await prisma.baseClient.contractChargeRule.findFirst({
        where: { service: { externalRef: 'SRV-EDIF-expensas' } },
      });
      expect(expensas).toMatchObject({ paymentPlan: 'Anual', annualInstallments: 6, notes: 'Expensas ordinarias' });
    });

    it('volver a enviar el lote deja servicios y reglas en SinCambios', async () => {
      await post({ dryRun: false, ...batchOk() }).expect(201);
      const before = {
        services: await prisma.baseClient.service.count(),
        rules: await prisma.baseClient.contractChargeRule.count(),
      };

      const again = await post({ dryRun: false, ...batchOk() }).expect(201);

      expect(again.body.counts.errors).toBe(0);
      expect(counts(again, 'Servicio')).toMatchObject({ Creado: 0, Actualizado: 0, SinCambios: 4 });
      expect(counts(again, 'ReglaDeCargo')).toMatchObject({ Creado: 0, Actualizado: 0, SinCambios: 4 });
      expect({
        services: await prisma.baseClient.service.count(),
        rules: await prisma.baseClient.contractChargeRule.count(),
      }).toEqual(before);
    });

    it('un importe o un reparto distintos dan Actualizado sólo en esa fila; una regla con otra fecha es una versión nueva', async () => {
      await post({ dryRun: false, ...batchOk() }).expect(201);
      const next = batchOk();
      next.services[0].amount = 16500;
      next.chargeRules[2].tenantSharePct = 50; // luz, misma fecha: se corrige en su lugar
      next.chargeRules.push({ contractRef: 'C-1', serviceRef: 'SRV-U1-luz', payer: 'Inquilino', validFrom: '2025-10-01' } as any);

      const res = await post({ dryRun: false, ...next }).expect(201);

      expect(counts(res, 'Servicio')).toMatchObject({ Creado: 0, Actualizado: 1, SinCambios: 3 });
      expect(counts(res, 'ReglaDeCargo')).toMatchObject({ Creado: 1, Actualizado: 1, SinCambios: 3 });
      expect(rowFor(res, 'SRV-U1-agua').action).toBe('Actualizado');
      const luzRules = await prisma.baseClient.contractChargeRule.findMany({
        where: { service: { externalRef: 'SRV-U1-luz' } },
        orderBy: { validFrom: 'asc' },
      });
      expect(luzRules).toHaveLength(2);
      expect(Number(luzRules[0].tenantSharePct)).toBe(50);
      expect(luzRules[0].validTo?.toISOString()).toBe('2025-09-30T00:00:00.000Z');
      expect(luzRules[1]).toMatchObject({ payer: 'Inquilino', validTo: null });
    });

    it('errores de fila con código estable y el resto del lote sigue', async () => {
      const b = fullBatch();
      b.chargeRules.push(
        { contractRef: 'C-1', serviceRef: 'SRV-U2-agua', payer: 'Inquilino', validFrom: '2025-01-01' }, // servicio de otra unidad
        { contractRef: 'C-NO', serviceRef: 'SRV-U1-agua', payer: 'Inquilino', validFrom: '2025-01-01' },
        { contractRef: 'C-1', serviceRef: 'SRV-NO', payer: 'Inquilino', validFrom: '2025-01-01' },
        { contractRef: 'C-1', serviceRef: 'SRV-U1-luz', payer: 'Inquilino', splitMode: 'Fijo', validFrom: '2025-02-01' },
        { contractRef: 'C-1', serviceRef: 'SRV-U1-luz', payer: 'Inquilino', validFrom: '2024-12-31' },
        { contractRef: 'C-1', serviceRef: 'SRV-U1-agua', payer: 'Inquilino', validFrom: '2025-01-01' }, // repetida
      );
      b.services.push({ externalRef: 'SRV-X', propertyRef: 'U-NO', serviceType: 'Gas', amount: 1, dueDay: 1 } as any);

      const res = await post({ dryRun: false, ...b }).expect(201);
      const errorsOf = (entity: string) =>
        res.body.rows.filter((r: any) => r.entity === entity && r.action === 'Error').map((r: any) => r.errors[0]);

      expect(errorsOf('Servicio')).toEqual([expect.objectContaining({ code: 'REFERENCE_NOT_FOUND', field: 'propertyRef' })]);
      expect(errorsOf('ReglaDeCargo').map((e: any) => [e.code, e.field])).toEqual([
        ['SERVICE_NOT_APPLICABLE', 'serviceRef'],
        ['REFERENCE_NOT_FOUND', 'contractRef'],
        ['REFERENCE_NOT_FOUND', 'serviceRef'],
        ['VALIDATION_ERROR', 'fixedAmount'],
        ['INVALID_DATES', 'validFrom'],
        ['DUPLICATE_IN_BATCH', undefined],
      ]);
      expect(counts(res, 'ReglaDeCargo').Creado).toBe(4);
      expect(res.body.rows.find((r: any) => r.action === 'Error' && r.entity === 'ReglaDeCargo').externalRef).toBe(
        'C-1|SRV-U2-agua|2025-01-01',
      );
      expect(await prisma.baseClient.contractChargeRule.count()).toBe(4);
    });

    it('CP-1323 providerKey: guarda la cuenta normalizada del proveedor; clave desconocida, cuenta inválida o tipo ajeno son error de fila', async () => {
      const b = batchOk();
      b.services.push(
        { externalRef: 'SRV-P-ok', propertyRef: 'U-1', serviceType: 'ImpuestoInmobiliario', providerKey: 'rentas-cordoba', accountNumber: '1100-0000-0001', amount: 5, dueDay: 10 },
        { externalRef: 'SRV-P-clave', propertyRef: 'U-1', serviceType: 'Gas', providerKey: 'inexistente', accountNumber: '123456', amount: 5, dueDay: 10 },
        { externalRef: 'SRV-P-cuenta', propertyRef: 'U-1', serviceType: 'ImpuestoInmobiliario', providerKey: 'rentas-cordoba', accountNumber: '123', amount: 5, dueDay: 10 },
        { externalRef: 'SRV-P-tipo', propertyRef: 'U-1', serviceType: 'Gas', providerKey: 'rentas-cordoba', accountNumber: '110000000001', amount: 5, dueDay: 10 },
      );

      const res = await post({ dryRun: false, ...b }).expect(201);

      const errors = res.body.rows.filter((r: any) => r.entity === 'Servicio' && r.action === 'Error');
      expect(errors.map((r: any) => [r.externalRef, r.errors[0].code, r.errors[0].field])).toEqual([
        ['SRV-P-clave', 'UNKNOWN_PROVIDER_KEY', 'providerKey'],
        ['SRV-P-cuenta', 'INVALID_PROVIDER_ACCOUNT', 'accountNumber'],
        ['SRV-P-tipo', 'PROVIDER_SERVICE_TYPE_MISMATCH', 'serviceType'],
      ]);
      const saved = await prisma.baseClient.service.findFirst({ where: { tenantId, externalRef: 'SRV-P-ok' } });
      expect(saved).toMatchObject({ providerKey: 'rentas-cordoba', accountNumber: '110000000001' });

      // Reimportar con otro formato de la misma cuenta no cambia nada.
      const again = await post({
        dryRun: false,
        services: [{ externalRef: 'SRV-P-ok', propertyRef: 'U-1', serviceType: 'ImpuestoInmobiliario', providerKey: 'rentas-cordoba', accountNumber: '1100 00000001', amount: 5, dueDay: 10 }],
      }).expect(201);
      expect(counts(again, 'Servicio').SinCambios).toBe(1);
    });

    it('atomic: una regla con error deshace también los servicios', async () => {
      const b = batchOk();
      b.chargeRules.push({ contractRef: 'C-1', serviceRef: 'SRV-NO', payer: 'Inquilino', validFrom: '2025-01-01' });

      const res = await post({ dryRun: false, atomic: true, ...b }).expect(201);

      expect(res.body.status).toBe('Fallido');
      expect(await prisma.baseClient.service.count()).toBe(0);
      expect(await prisma.baseClient.contractChargeRule.count()).toBe(0);
    });

    it('una regla puede apuntar a un servicio de un lote anterior', async () => {
      const b = batchOk();
      await post({ dryRun: false, persons: b.persons, properties: b.properties, contracts: b.contracts, services: b.services }).expect(201);

      const res = await post({ dryRun: false, chargeRules: b.chargeRules }).expect(201);

      expect(counts(res, 'ReglaDeCargo').Creado).toBe(4);
      expect(res.body.counts.errors).toBe(0);
    });

    it('el registro del lote, su detalle y su CSV incluyen las entidades nuevas', async () => {
      const run = await post({ dryRun: false, ...batchOk() }).expect(201);
      const rows = await http()
        .get(`/api/import/batches/${run.body.id}/rows?entity=ReglaDeCargo`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(rows.body.total).toBe(4);
      await http().get(`/api/import/batches/${run.body.id}/rows/csv`).set('Authorization', `Bearer ${token}`).expect(200);
    });

    it('sólo Admin; otra inmobiliaria no resuelve servicios ni contratos ajenos y la referencia se repite sin choque', async () => {
      const email = `ger-srv-${Date.now()}@test.com`;
      await createUserDirect(prisma, tenantId, { email, password: 'Password123!', role: UserRole.Gerente });
      const gerente = (await loginUser(app, email, 'Password123!')).accessToken;
      await post({ dryRun: true, ...servicesAndRules() }, gerente).expect(403);

      await post({ dryRun: false, ...batchOk() }).expect(201);
      const other = await registerUser(app, {
        email: `otra-srv-${Date.now()}@test.com`,
        password: 'Password123!',
        firstName: 'Otra',
        lastName: 'Admin',
      });

      const probe = await post({ dryRun: true, chargeRules: batchOk().chargeRules }, other.accessToken).expect(201);
      expect(probe.body.rows.every((r: any) => r.errors[0].code === 'REFERENCE_NOT_FOUND')).toBe(true);
      const svc = await post({ dryRun: true, services: batchOk().services }, other.accessToken).expect(201);
      expect(svc.body.rows.every((r: any) => r.errors[0].code === 'REFERENCE_NOT_FOUND' && r.errors[0].field === 'propertyRef')).toBe(true);

      // Con su propia cartera, la misma referencia externa es otro servicio.
      const mine = { ...batchOk(), chargeRules: [] };
      const own = await post({ dryRun: false, ...mine }, other.accessToken).expect(201);
      expect(counts(own, 'Servicio').Creado).toBe(4);
      expect(await prisma.baseClient.service.count({ where: { externalRef: 'SRV-U1-agua' } })).toBe(2);
    });
  });

  describe('permisos y aislamiento', () => {
    it('sólo Admin: Gerente y sin sesión no pueden', async () => {
      const email = `ger-${Date.now()}@test.com`;
      await createUserDirect(prisma, tenantId, { email, password: 'Password123!', role: UserRole.Gerente });
      const gerente = (await loginUser(app, email, 'Password123!')).accessToken;

      await post({ dryRun: true }, gerente).expect(403);
      await http().get('/api/import/batches').set('Authorization', `Bearer ${gerente}`).expect(403);
      await http().post('/api/import/batches').send({ dryRun: true }).expect(401);
    });

    it('otra inmobiliaria no ve el lote ni resuelve referencias ajenas', async () => {
      const run = await post({ dryRun: false, ...portfolio() }).expect(201);

      const other = await registerUser(app, {
        email: `otra-${Date.now()}@test.com`,
        password: 'Password123!',
        firstName: 'Otra',
        lastName: 'Admin',
      });
      await http().get(`/api/import/batches/${run.body.id}`).set('Authorization', `Bearer ${other.accessToken}`).expect(404);
      await http().get(`/api/import/batches/${run.body.id}/rows`).set('Authorization', `Bearer ${other.accessToken}`).expect(404);
      const list = await http().get('/api/import/batches').set('Authorization', `Bearer ${other.accessToken}`).expect(200);
      expect(list.body).toHaveLength(0);

      // Sus contratos no encuentran las personas de la primera inmobiliaria...
      const probe = await post({ dryRun: true, contracts: portfolio().contracts }, other.accessToken).expect(201);
      expect(rowFor(probe, 'C-1').errors[0].code).toBe('REFERENCE_NOT_FOUND');

      // ...y la misma referencia externa es una persona distinta en cada una.
      const mine = await post({ dryRun: false, persons: portfolio().persons.slice(0, 1) }, other.accessToken).expect(201);
      expect(counts(mine, 'Persona').Creado).toBe(1);
      expect(await prisma.baseClient.person.count({ where: { externalRef: 'P-LOC-1' } })).toBe(2);
    });
  });
});
