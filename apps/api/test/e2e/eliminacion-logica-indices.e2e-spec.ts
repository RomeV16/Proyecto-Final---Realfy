import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { IndexType } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';
import { SYSTEM_TENANT_ID } from '../../src/common/tenant/system-tenant';
import { IndexDataService } from '../../src/modules/index-data/index-data.service';

/**
 * Eliminación lógica de los valores de índice cargados a mano (ADR-0020, plan de eliminación lógica, PR 5).
 *
 * Eliminar un valor propio deja la fila con `deletedAt`: desaparece del listado, del último valor y del cálculo de
 * ajustes, que vuelve a usar el valor del sistema para ese período si lo hay. Cargarlo otra vez reactiva la misma
 * fila (el único por inmobiliaria, índice y período sigue completo). No se restaura desde la interfaz.
 */
describe('Eliminación lógica de índices cargados a mano (e2e)', () => {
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
  const MAYO = '2026-05-01T00:00:00.000Z';
  const JUNIO = '2026-06-01T00:00:00.000Z';

  async function admin(prefix: string) {
    return registerUser(app, { email: `admin@${prefix}.test`, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
  }

  async function cargar(token: string, period: string, value: string, extra: Record<string, unknown> = {}) {
    const res = await http().post('/api/index-data').set(auth(token)).send({ indexType: IndexType.IPC, period, value, ...extra }).expect(201);
    return res.body;
  }

  /** Valor del sistema (la fuente oficial) para un período. */
  async function delSistema(period: string, value: string) {
    return rawPrisma().indexData.create({
      data: { tenantId: SYSTEM_TENANT_ID, indexType: IndexType.IPC, period: new Date(period), value, source: 'INDEC' },
    });
  }

  it('CP-3599 — un valor propio eliminado queda en la base con quién y cuándo, y el listado y el último valor vuelven al del sistema', async () => {
    const user = await admin('cp3599');
    const token = user.accessToken;
    const sistema = await delSistema(MAYO, '2.100000');
    const propio = await cargar(token, MAYO, '2.700000');
    const otro = await cargar(token, JUNIO, '3.100000');

    await http().delete(`/api/index-data/${propio.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().indexData.findUniqueOrThrow({ where: { id: propio.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    expect(fila.value.toString()).toBe('2.7');

    // El listado (SQL directo) muestra el del sistema para mayo y no el eliminado.
    const list = (await http().get('/api/index-data').set(auth(token)).query({ indexType: IndexType.IPC, limit: 50 }).expect(200)).body;
    const ids = list.items.map((r: any) => r.id);
    expect(ids).toEqual(expect.arrayContaining([sistema.id, otro.id]));
    expect(ids).not.toContain(propio.id);

    // Eliminado también el de junio, el último valor oficial vuelve a ser el de mayo del sistema (SQL directo).
    await http().delete(`/api/index-data/${otro.id}`).set(auth(token)).expect(200);
    const latest = (await http().get('/api/index-data/latest').set(auth(token)).expect(200)).body;
    expect(latest.find((l: any) => l.indexType === IndexType.IPC).latest.id).toBe(sistema.id);

    // No se vuelve a eliminar; la auditoría registra la baja.
    await http().delete(`/api/index-data/${propio.id}`).set(auth(token)).expect(404);
    expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entity: 'IndexData', entityId: propio.id } })).toBe(1);
  });

  it('CP-3600 — el cálculo de ajustes no usa un valor propio eliminado: vuelve al del sistema, o al hueco si no hay', async () => {
    const user = await admin('cp3600');
    const token = user.accessToken;
    const tenantId = user.user.tenantId as string;
    await delSistema(MAYO, '2.100000');
    const mayo = await cargar(token, MAYO, '2.700000');
    const junio = await cargar(token, JUNIO, '3.100000');
    const service = app.get(IndexDataService);
    const valores = async () =>
      (await service.getForPeriod(IndexType.IPC, new Date(MAYO), new Date(JUNIO), { tenantId })).map((r: any) => [
        r.period.toISOString(),
        r.value.toString(),
      ]);
    expect(await valores()).toEqual([[MAYO, '2.7'], [JUNIO, '3.1']]);

    await http().delete(`/api/index-data/${mayo.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/index-data/${junio.id}`).set(auth(token)).expect(200);
    expect(await valores()).toEqual([[MAYO, '2.1']]);
  });

  it('CP-3601 — cargar otra vez el período reactiva la misma fila con el valor nuevo; un estimado ya no choca con el oficial eliminado', async () => {
    const user = await admin('cp3601');
    const token = user.accessToken;
    const oficial = await cargar(token, MAYO, '2.700000');
    await http().delete(`/api/index-data/${oficial.id}`).set(auth(token)).expect(200);

    // Un estimado del mismo período: el oficial eliminado no lo frena (409 OFFICIAL_VALUE_EXISTS antes de eliminarlo).
    const estimado = await cargar(token, MAYO, '2.500000', { isEstimate: true, estimateSource: 'REM' });
    expect(estimado.id).toBe(oficial.id);
    const fila = await rawPrisma().indexData.findUniqueOrThrow({ where: { id: oficial.id } });
    expect([fila.deletedAt, fila.deletedById, fila.value.toString(), fila.isEstimate]).toEqual([null, null, '2.5', true]);
    const list = (await http().get('/api/index-data').set(auth(token)).query({ indexType: IndexType.IPC }).expect(200)).body;
    expect(list.items.map((r: any) => r.id)).toEqual([oficial.id]);
  });

  it('CP-3602 — contra el motor real, el código de producción no borra en duro un índice, y includeDeleted() lo encuentra', async () => {
    const { accessToken: token } = await admin('cp3602');
    const propio = await cargar(token, MAYO, '2.700000');
    const base = prisma.baseClient as any;
    await expect(base.indexData.delete({ where: { id: propio.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.indexData.deleteMany({ where: { id: propio.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);

    await http().delete(`/api/index-data/${propio.id}`).set(auth(token)).expect(200);
    expect(await base.indexData.findFirst({ where: { id: propio.id } })).toBeNull();
    expect((await base.indexData.findFirst({ where: { id: propio.id, ...includeDeleted() } }))?.id).toBe(propio.id);
  });
});
