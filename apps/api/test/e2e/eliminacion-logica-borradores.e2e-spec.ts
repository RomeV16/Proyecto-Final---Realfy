import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  PersonRole,
  PropertyType,
} from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';

/**
 * Borradores de liquidación (ADR-0020, plan de eliminación lógica, PR 7).
 *
 * Eliminar un borrador (o una liquidación en revisión) lo marca con `deletedAt` y `deletedById`: la fila y sus
 * renglones quedan, pero no aparecen en ningún listado ni total y no ocupan el mes, que se puede generar de nuevo
 * con el mismo resultado. Una liquidación emitida no se elimina: se anula.
 */
describe('Eliminación lógica de borradores de liquidación (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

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
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, { email: `admin@${tag}.test`, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
    return { token: admin.accessToken as string, tenantId: admin.user.tenantId as string, userId: admin.user.id as string };
  }

  async function contrato(token: string) {
    const owner = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Sintética' }).expect(201)).body.id;
    const inquilino = (await post(token, '/persons', { firstName: 'Ines', lastName: 'Sintética' }).expect(201)).body.id;
    await post(token, `/persons/${inquilino}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = (await post(token, '/properties', { title: 'Unidad', type: PropertyType.Departamento }).expect(201)).body.id;
    return (
      await post(token, '/contracts', {
        propertyId: property,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2028-12-31T00:00:00.000Z',
        rentAmount: '300000.00',
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        guarantees: [],
        persons: [
          { personId: owner, role: PersonRole.Propietario },
          { personId: inquilino, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
  }

  const generar = (token: string, month: number, year: number) => post(token, '/liquidaciones/generate', { month, year }).expect(201);
  const listar = async (token: string) => (await get(token, '/liquidaciones?limit=100').expect(200)).body.items as any[];
  const delMes = async (token: string, period: string) => (await listar(token)).find((l) => l.period.startsWith(period));
  const eliminar = (token: string, id: string) => http().delete(`/api/liquidaciones/${id}`).set(auth(token));

  it('CP-3885 — eliminar un borrador lo marca con quién y cuándo, y la fila y sus renglones quedan', async () => {
    const { token, userId } = await agency('cp3885');
    await contrato(token);
    await generar(token, 11, 2026);
    const nov = await delMes(token, '2026-11');
    expect(nov.lineItems.length).toBeGreaterThan(0);

    expect((await eliminar(token, nov.id).expect(200)).body).toEqual({ deleted: true, id: nov.id });

    const fila = await rawPrisma().liquidacion.findUnique({ where: { id: nov.id } });
    expect(fila?.deletedAt).toBeInstanceOf(Date);
    expect(fila?.deletedById).toBe(userId);
    expect(fila?.status).toBe('Borrador');
    expect(await rawPrisma().liquidacionLineItem.count({ where: { liquidacionId: nov.id } })).toBe(nov.lineItems.length);
  });

  it('CP-3886 — un borrador eliminado no aparece en el listado, en la ficha ni se puede tocar (404)', async () => {
    const { token } = await agency('cp3886');
    await contrato(token);
    await generar(token, 11, 2026);
    const nov = await delMes(token, '2026-11');
    const renglon = nov.lineItems[0];
    await eliminar(token, nov.id).expect(200);

    expect(await listar(token)).toHaveLength(0);
    await get(token, `/liquidaciones/${nov.id}`).expect(404);
    await post(token, `/liquidaciones/${nov.id}/line-items`, { type: 'Extra', description: 'X', amount: '1', commissionable: false, beneficiary: 'Locador' }).expect(404);
    await http().patch(`/api/liquidaciones/${nov.id}/line-items/${renglon.id}`).set(auth(token)).send({ amount: '1' }).expect(404);
    await http().delete(`/api/liquidaciones/${nov.id}/line-items/${renglon.id}`).set(auth(token)).expect(404);
    await post(token, `/liquidaciones/${nov.id}/transition`, { status: 'Revision' }).expect(404);
    await eliminar(token, nov.id).expect(404);
    await get(token, '/dashboard/stats').expect(200);
    // Las consultas de diferencias de alquiler que leen renglones y el SQL directo del mantenimiento corren sin él.
    const c = await rawPrisma().contract.findFirstOrThrow();
    expect((await get(token, `/liquidaciones/rent-differences/review?contractId=${c.id}`).expect(200)).body).toEqual([]);
    expect((await get(token, '/liquidaciones/rent-differences/pending-review?refresh=true').expect(200)).body.count).toBe(0);
  });

  it('CP-3887 — se puede generar el mismo mes otra vez y da lo mismo: una sola liquidación viva, la eliminada queda aparte', async () => {
    const { token, tenantId } = await agency('cp3887');
    const c = await contrato(token);
    await generar(token, 11, 2026);
    const antes = await delMes(token, '2026-11');
    await eliminar(token, antes.id).expect(200);

    await generar(token, 11, 2026);
    const despues = await delMes(token, '2026-11');
    expect(despues.id).not.toBe(antes.id);
    expect(despues).toMatchObject({ status: 'Borrador', total: antes.total, subtotal: antes.subtotal, currency: antes.currency });
    expect(despues.lineItems.map((l: any) => [l.type, l.description, l.amount])).toEqual(antes.lineItems.map((l: any) => [l.type, l.description, l.amount]));
    expect(await listar(token)).toHaveLength(1);
    expect(await rawPrisma().liquidacion.count({ where: { contractId: c.id, tenantId } })).toBe(2);
    expect(await rawPrisma().liquidacion.count({ where: { contractId: c.id, deletedAt: null } })).toBe(1);
  });

  it('CP-3888 — el único por contrato y período vale solo entre las vivas: la base rechaza un segundo borrador vivo del mes', async () => {
    const { token, tenantId } = await agency('cp3888');
    const c = await contrato(token);
    await generar(token, 11, 2026);
    const nov = await delMes(token, '2026-11');
    const fila = await rawPrisma().liquidacion.findUniqueOrThrow({ where: { id: nov.id } });
    const copia = { tenantId, contractId: c.id, period: fila.period, dueDate: fila.dueDate, subtotal: fila.subtotal, total: fila.total };
    await expect(rawPrisma().liquidacion.create({ data: copia })).rejects.toMatchObject({ code: 'P2002' });
    await eliminar(token, nov.id).expect(200);
    await rawPrisma().liquidacion.create({ data: copia });
    await expect(rawPrisma().liquidacion.create({ data: copia })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('CP-3889 — queda en la auditoría con el borrador y sus renglones, y sus cargos vuelven a Pendiente', async () => {
    const { token, tenantId } = await agency('cp3889');
    const c = await contrato(token);
    const cargo = (
      await post(token, '/charges', { contractId: c.id, chargedTo: 'Inquilino', kind: 'Reparacion', description: 'Canilla', amount: '8000.50', incurredAt: '2026-10-20' }).expect(201)
    ).body.items[0];
    await generar(token, 11, 2026);
    const nov = await delMes(token, '2026-11');
    expect((await get(token, `/charges/${cargo.id}`).expect(200)).body.status).toBe('Imputado');
    await eliminar(token, nov.id).expect(200);

    expect((await get(token, `/charges/${cargo.id}`).expect(200)).body).toMatchObject({ status: 'Pendiente', imputedLiquidacionId: null });
    const filas = await rawPrisma().auditLog.findMany({ where: { tenantId, entity: 'Liquidacion', entityId: nov.id, action: 'DELETE' } });
    expect(filas).toHaveLength(1);
    expect((filas[0].changes as any).operation).toBe('liquidacion.draft.remove');
    expect((filas[0].changes as any).before.lineItems.map((l: any) => l.sourceId)).toContain(cargo.id);

    // Al generar otra vez el cargo entra una sola vez, en la liquidación nueva.
    await generar(token, 11, 2026);
    const otra = await delMes(token, '2026-11');
    expect(otra.lineItems.filter((l: any) => l.sourceId === cargo.id)).toHaveLength(1);
    expect(await rawPrisma().pendingCharge.count({ where: { status: 'Imputado' } })).toBe(1);
  });

  it('CP-3890 — una liquidación en revisión también se elimina de forma lógica', async () => {
    const { token } = await agency('cp3890');
    await contrato(token);
    await generar(token, 11, 2026);
    const nov = await delMes(token, '2026-11');
    await post(token, `/liquidaciones/${nov.id}/transition`, { status: 'Revision' }).expect(200);
    await eliminar(token, nov.id).expect(200);
    const fila = await rawPrisma().liquidacion.findUniqueOrThrow({ where: { id: nov.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.status).toBe('Revision');
    expect(await listar(token)).toHaveLength(0);
  });

  it('CP-3891 — una liquidación emitida no se elimina: se anula y sigue a la vista', async () => {
    const { token } = await agency('cp3891');
    await contrato(token);
    await generar(token, 11, 2026);
    const nov = await delMes(token, '2026-11');
    for (const status of ['Revision', 'Aprobada']) await post(token, `/liquidaciones/${nov.id}/transition`, { status }).expect(200);
    await eliminar(token, nov.id).expect(200);
    const fila = await rawPrisma().liquidacion.findUniqueOrThrow({ where: { id: nov.id } });
    expect(fila.status).toBe('Anulada');
    expect(fila.deletedAt).toBeNull();
    expect((await get(token, `/liquidaciones/${nov.id}`).expect(200)).body.status).toBe('Anulada');
  });

  it('CP-3892 — el borrado físico de una liquidación lo rechaza el cliente, y includeDeleted la devuelve a quien la pide', async () => {
    const { token } = await agency('cp3892');
    await contrato(token);
    await generar(token, 11, 2026);
    const nov = await delMes(token, '2026-11');
    await expect(prisma.client.liquidacion.delete({ where: { id: nov.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(prisma.client.liquidacion.deleteMany({ where: { id: nov.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await eliminar(token, nov.id).expect(200);
    expect(await prisma.baseClient.liquidacion.findFirst({ where: { id: nov.id } })).toBeNull();
    expect(await prisma.baseClient.liquidacion.findFirst({ where: { id: nov.id, ...includeDeleted() } })).toMatchObject({ id: nov.id });
  });
});
