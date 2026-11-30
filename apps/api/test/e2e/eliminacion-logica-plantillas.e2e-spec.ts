import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '@realfy/shared';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  registerUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';
import { ReportSchedulerService } from '../../src/modules/reports/report-scheduler.service';

/**
 * Eliminación lógica de las plantillas de contrato, las plantillas de correo y los envíos
 * programados de reportes (ADR-0020, plan de eliminación lógica, PR 5, primera parte).
 *
 * Eliminar deja la fila con `deletedAt` y `deletedById`: desaparece de los listados, de la
 * ficha, de la generación de documentos y del proceso de envíos, no se puede editar, y su
 * nombre queda libre para una plantilla nueva. No se restauran desde la interfaz (§1.1 del
 * plan): la fila queda para la historia y para una recuperación de operación.
 */
describe('Eliminación lógica de plantillas y envíos programados (e2e)', () => {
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
  const idsOf = (body: any): string[] => (body.items ?? body.data ?? body).map((r: any) => r.id);

  async function admin(prefix: string) {
    return registerUser(app, { email: `admin@${prefix}.test`, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
  }

  async function withRole(tenantId: string, prefix: string, role: UserRole) {
    const email = `${role.toLowerCase()}@${prefix}.test`;
    await createUserDirect(prisma, tenantId, { email, password: 'Password123!', role, firstName: 'Usuario', lastName: role });
    return (await loginUser(app, email, 'Password123!')).accessToken;
  }

  async function plantillaDeContrato(token: string, name: string) {
    const res = await http()
      .post('/api/contract-templates')
      .set(auth(token))
      .send({ name, contractType: 'Alquiler', body: 'Contrato entre {{inmobiliaria.nombre}} y las partes.' })
      .expect(201);
    return res.body;
  }

  async function plantillaDeCorreo(token: string, name: string) {
    const res = await http()
      .post('/api/email-templates')
      .set(auth(token))
      .send({ name, subject: 'Hola {{nombre}}', body: 'Te escribimos por {{propiedad}}.' })
      .expect(201);
    return res.body;
  }

  async function envioProgramado(token: string, recipient: string) {
    const res = await http()
      .post('/api/report-schedules')
      .set(auth(token))
      .send({ reportType: 'cashFlow', frequency: 'daily', recipients: [recipient] })
      .expect(201);
    return res.body;
  }

  async function filaDeAuditoria(entity: string, entityId: string) {
    return rawPrisma().auditLog.findFirst({ where: { action: 'DELETE', entity, entityId } });
  }

  it('CP-3580 — una plantilla de contrato eliminada queda en la base con quién y cuándo, y deja de verse, editarse y usarse', async () => {
    const user = await admin('cp3580');
    const token = user.accessToken;
    const viva = await plantillaDeContrato(token, 'Locación vivienda');
    const eliminada = await plantillaDeContrato(token, 'Locación comercial');

    await http().delete(`/api/contract-templates/${eliminada.id}`).set(auth(token)).expect(200);

    // La fila sigue, con la marca y el autor.
    const fila = await rawPrisma().contractTemplate.findUniqueOrThrow({ where: { id: eliminada.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    expect(fila.body).toBe(eliminada.body);
    // La viva no se tocó.
    expect((await rawPrisma().contractTemplate.findUniqueOrThrow({ where: { id: viva.id } })).deletedAt).toBeNull();

    // Fuera del listado y de la ficha.
    const list = await http().get('/api/contract-templates').set(auth(token)).query({ limit: 100 }).expect(200);
    expect(idsOf(list.body)).toContain(viva.id);
    expect(idsOf(list.body)).not.toContain(eliminada.id);
    await http().get(`/api/contract-templates/${eliminada.id}`).set(auth(token)).expect(404);

    // No se edita, no se vuelve a eliminar y no genera documentos: el pedido falla antes de mirar el contrato.
    await http().patch(`/api/contract-templates/${eliminada.id}`).set(auth(token)).send({ name: 'Otra' }).expect(404);
    await http().delete(`/api/contract-templates/${eliminada.id}`).set(auth(token)).expect(404);
    const gen = await http()
      .post('/api/contracts/00000000-0000-4000-8000-000000000000/generate-document')
      .set(auth(token))
      .send({ templateId: eliminada.id, format: 'pdf' })
      .expect(404);
    expect(gen.body.error).toBe('TEMPLATE_NOT_FOUND');

    // La auditoría registra la baja con el id de la plantilla.
    expect(await filaDeAuditoria('ContractTemplate', eliminada.id)).not.toBeNull();
  });

  it('CP-3581 — el nombre de una plantilla de contrato eliminada queda libre; entre las vivas sigue siendo único', async () => {
    const { accessToken: token } = await admin('cp3581');
    const vieja = await plantillaDeContrato(token, 'Comodato');
    await http().delete(`/api/contract-templates/${vieja.id}`).set(auth(token)).expect(200);

    // Alta con el mismo nombre, y renombrar otra al nombre de la eliminada.
    const nueva = await plantillaDeContrato(token, 'Comodato');
    expect(nueva.id).not.toBe(vieja.id);
    const otra = await plantillaDeContrato(token, 'Borrador');
    await http().delete(`/api/contract-templates/${otra.id}`).set(auth(token)).expect(200);
    const tercera = await plantillaDeContrato(token, 'Tercera');
    await http().patch(`/api/contract-templates/${tercera.id}`).set(auth(token)).send({ name: 'Borrador' }).expect(200);

    // Dos vivas con el mismo nombre siguen chocando contra el índice parcial, con el mismo error de siempre.
    const dup = await http()
      .post('/api/contract-templates')
      .set(auth(token))
      .send({ name: 'Comodato', contractType: 'Alquiler', body: 'Texto' })
      .expect(400);
    expect(dup.body.error).toBe('TEMPLATE_NAME_EXISTS');
    const ren = await http().patch(`/api/contract-templates/${tercera.id}`).set(auth(token)).send({ name: 'Comodato' }).expect(400);
    expect(ren.body.error).toBe('TEMPLATE_NAME_EXISTS');

    // En la base quedan las dos «Comodato»: una eliminada y una viva.
    const filas = await rawPrisma().contractTemplate.findMany({ where: { name: 'Comodato' } });
    expect(filas.map((f) => f.deletedAt === null).sort((a, b) => Number(a) - Number(b))).toEqual([false, true]);
  });

  it('CP-3582 — eliminadas todas las predeterminadas, volver a cargarlas las crea de nuevo con sus nombres', async () => {
    const { accessToken: token } = await admin('cp3582');
    const iniciales = await http().get('/api/contract-templates').set(auth(token)).query({ limit: 100 }).expect(200);
    const predeterminadas = iniciales.body.items.filter((t: any) => t.isDefault);
    expect(predeterminadas.length).toBeGreaterThan(0);
    for (const t of predeterminadas) {
      await http().delete(`/api/contract-templates/${t.id}`).set(auth(token)).expect(200);
    }

    const seeded = await http().post('/api/contract-templates/seed-defaults').set(auth(token)).expect(201);
    const creadas = seeded.body.created ?? seeded.body;
    expect(creadas.length).toBe(predeterminadas.length);
    const nombres = (xs: any[]) => xs.map((t) => t.name).sort((a: string, b: string) => a.localeCompare(b));
    expect(nombres(creadas)).toEqual(nombres(predeterminadas));
    // Las eliminadas siguen en la base, aparte.
    const ids = predeterminadas.map((t: any) => t.id);
    expect(await rawPrisma().contractTemplate.count({ where: { id: { in: ids }, deletedAt: { not: null } } })).toBe(ids.length);
  });

  it('CP-3583 — una plantilla de correo eliminada queda en la base con quién y cuándo, deja de verse y su nombre queda libre', async () => {
    const user = await admin('cp3583');
    const token = user.accessToken;
    const viva = await plantillaDeCorreo(token, 'Bienvenida');
    const eliminada = await plantillaDeCorreo(token, 'Seguimiento');

    await http().delete(`/api/email-templates/${eliminada.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().emailTemplate.findUniqueOrThrow({ where: { id: eliminada.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);

    // Ventas elige plantillas para enviar: tampoco la ve.
    const ventas = await withRole(user.user.tenantId, 'cp3583', UserRole.Ventas);
    for (const t of [token, ventas]) {
      const list = await http().get('/api/email-templates').set(auth(t)).query({ limit: 100 }).expect(200);
      expect(idsOf(list.body)).toContain(viva.id);
      expect(idsOf(list.body)).not.toContain(eliminada.id);
    }
    await http().get(`/api/email-templates/${eliminada.id}`).set(auth(token)).expect(404);
    await http().patch(`/api/email-templates/${eliminada.id}`).set(auth(token)).send({ subject: 'Otro' }).expect(404);
    await http().delete(`/api/email-templates/${eliminada.id}`).set(auth(token)).expect(404);

    // El nombre queda libre; entre las vivas sigue siendo único.
    await plantillaDeCorreo(token, 'Seguimiento');
    const dup = await http()
      .post('/api/email-templates')
      .set(auth(token))
      .send({ name: 'Seguimiento', subject: 'x', body: 'y' })
      .expect(400);
    expect(dup.body.error).toBe('TEMPLATE_NAME_EXISTS');

    expect(await filaDeAuditoria('EmailTemplate', eliminada.id)).not.toBeNull();
  });

  it('CP-3584 — un envío programado eliminado queda en la base, sale del listado y el proceso diario no lo toma', async () => {
    const user = await admin('cp3584');
    const token = user.accessToken;
    const vivo = await envioProgramado(token, 'vivo@cp3584.test');
    const eliminado = await envioProgramado(token, 'eliminado@cp3584.test');

    await http().delete(`/api/report-schedules/${eliminado.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().reportSchedule.findUniqueOrThrow({ where: { id: eliminado.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    // `isActive` sigue diciendo solo si estaba pausado.
    expect(fila.isActive).toBe(true);

    const list = await http().get('/api/report-schedules').set(auth(token)).expect(200);
    expect(idsOf(list.body)).toEqual([vivo.id]);
    await http().patch(`/api/report-schedules/${eliminado.id}`).set(auth(token)).send({ frequency: 'weekly' }).expect(404);
    await http().delete(`/api/report-schedules/${eliminado.id}`).set(auth(token)).expect(404);

    // Los dos vencidos: el proceso diario intenta el vivo y no toca el eliminado.
    const vencido = new Date(Date.now() - 60_000);
    await rawPrisma().reportSchedule.updateMany({ where: { id: { in: [vivo.id, eliminado.id] } }, data: { nextRunAt: vencido } });
    // El disparador programado no corre con NODE_ENV=test: se llama al proceso que envuelve.
    await (app.get(ReportSchedulerService) as any).sendDueReports();
    const [despuesVivo, despuesEliminado] = await Promise.all([
      rawPrisma().reportSchedule.findUniqueOrThrow({ where: { id: vivo.id } }),
      rawPrisma().reportSchedule.findUniqueOrThrow({ where: { id: eliminado.id } }),
    ]);
    expect(despuesVivo.lastAttemptAt).toBeInstanceOf(Date);
    expect(despuesEliminado.lastAttemptAt).toBeNull();
    expect(despuesEliminado.nextRunAt.getTime()).toBe(vencido.getTime());

    expect(await filaDeAuditoria('ReportSchedule', eliminado.id)).not.toBeNull();
  });

  it('CP-3585 — contra el motor real, el código de producción no borra en duro plantillas ni envíos, y includeDeleted() los encuentra', async () => {
    const user = await admin('cp3585');
    const token = user.accessToken;
    const contrato = await plantillaDeContrato(token, 'Para borrar');
    const correo = await plantillaDeCorreo(token, 'Para borrar');
    const envio = await envioProgramado(token, 'borrar@cp3585.test');
    const base = prisma.baseClient as any;

    await expect(base.contractTemplate.delete({ where: { id: contrato.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.emailTemplate.deleteMany({ where: { id: correo.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.reportSchedule.delete({ where: { id: envio.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);

    await http().delete(`/api/contract-templates/${contrato.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/email-templates/${correo.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/report-schedules/${envio.id}`).set(auth(token)).expect(200);

    // Ocultos por defecto, también en baseClient; visibles con includeDeleted().
    expect(await base.contractTemplate.findFirst({ where: { id: contrato.id } })).toBeNull();
    expect(await base.emailTemplate.findFirst({ where: { id: correo.id } })).toBeNull();
    expect(await base.reportSchedule.findFirst({ where: { id: envio.id } })).toBeNull();
    expect((await base.contractTemplate.findFirst({ where: { id: contrato.id, ...includeDeleted() } }))?.id).toBe(contrato.id);
    expect((await base.emailTemplate.findFirst({ where: { id: correo.id, ...includeDeleted() } }))?.id).toBe(correo.id);
    expect((await base.reportSchedule.findFirst({ where: { id: envio.id, ...includeDeleted() } }))?.id).toBe(envio.id);
  });
});
