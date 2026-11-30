import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PipelineType } from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser, listeningUrl } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';

/**
 * Eliminación lógica de embudos y etapas (ADR-0020, plan de eliminación lógica, PR 5, segunda parte).
 *
 * Eliminar una etapa (moviendo antes sus interesados, vivos o eliminados) o un embudo (sin interesados vivos) deja
 * las filas con `deletedAt`; las etapas que caen con su embudo llevan `deletedVia` = el embudo. Lo eliminado sale del
 * tablero y de las altas, su orden y su tipo quedan libres, y un alta o un cambio de etapa que llega a la vez que la
 * eliminación nunca deja un interesado vivo en una etapa o un embudo eliminados. No se restauran desde la interfaz.
 */
describe('Eliminación lógica de embudos y etapas (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    // Las carreras (CP-3591, CP-3592) dejan un pedido en curso mientras corre otro: con el servidor ya escuchando,
    // supertest lo usa tal cual y no lo cierra al terminar el primero.
    await listeningUrl(app);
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

  async function admin(prefix: string) {
    return registerUser(app, { email: `admin@${prefix}.test`, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
  }

  async function embudo(token: string, type: PipelineType) {
    const res = await http().get('/api/pipelines').set(auth(token)).expect(200);
    return res.body.find((p: any) => p.type === type);
  }

  async function interesado(token: string, pipelineId: string, firstName: string, currentStageId?: string) {
    const res = await http()
      .post('/api/leads')
      .set(auth(token))
      .send({ firstName, lastName: 'Prueba', email: `${firstName.toLowerCase()}@lead.test`, pipelineId, source: 'WebInquiry', ...(currentStageId ? { currentStageId } : {}) })
      .expect(201);
    return res.body;
  }

  /** La barrera: el pedido de la API quedó esperando un bloqueo de fila. */
  async function waitsForLock() {
    for (let i = 0; i < 200; i++) {
      const rows = await rawPrisma().$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (rows[0].n > 0) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('El pedido no llegó a esperar el bloqueo');
  }

  it('CP-3588 — una etapa eliminada queda en la base con quién y cuándo, sale del embudo y su orden queda libre', async () => {
    const user = await admin('cp3588');
    const token = user.accessToken;
    const alquiler = await embudo(token, PipelineType.Alquiler);
    const etapas = [...alquiler.stages].sort((a: any, b: any) => a.sortOrder - b.sortOrder);
    const vacia = etapas[1];

    await http().delete(`/api/pipelines/${alquiler.id}/stages/${vacia.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().pipelineStage.findUniqueOrThrow({ where: { id: vacia.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    expect(fila.deletedVia).toBeNull();

    // Sale del embudo y las vivas quedan numeradas sin huecos.
    const despues = (await http().get(`/api/pipelines/${alquiler.id}`).set(auth(token)).expect(200)).body;
    expect(despues.stages.map((s: any) => s.id)).not.toContain(vacia.id);
    expect(despues.stages.map((s: any) => s.sortOrder)).toEqual(etapas.slice(1).map((_: unknown, i: number) => i));

    // El orden que tenía queda libre para una etapa nueva.
    const nueva = await http()
      .post(`/api/pipelines/${alquiler.id}/stages`)
      .set(auth(token))
      .send({ name: 'Nueva', sortOrder: vacia.sortOrder })
      .expect(201);
    expect(nueva.body.sortOrder).toBe(vacia.sortOrder);

    // No se edita, no se vuelve a eliminar y no recibe interesados.
    await http().patch(`/api/pipelines/${alquiler.id}/stages/${vacia.id}`).set(auth(token)).send({ name: 'Otra' }).expect(404);
    await http().delete(`/api/pipelines/${alquiler.id}/stages/${vacia.id}`).set(auth(token)).expect(404);
    const lead = await interesado(token, alquiler.id, 'Ana');
    const mover = await http().patch(`/api/leads/${lead.id}/stage`).set(auth(token)).send({ newStageId: vacia.id }).expect(400);
    expect(mover.body.error).toBe('STAGE_NOT_IN_PIPELINE');
    const alta = await http()
      .post('/api/leads')
      .set(auth(token))
      .send({ firstName: 'Beto', lastName: 'Prueba', email: 'beto@lead.test', pipelineId: alquiler.id, currentStageId: vacia.id, source: 'WebInquiry' })
      .expect(400);
    expect(alta.body.error).toBe('STAGE_NOT_IN_PIPELINE');

    // La auditoría registra la baja de la etapa.
    expect(await rawPrisma().auditLog.count({ where: { action: 'DELETE', entity: 'PipelineStage', entityId: vacia.id } })).toBe(1);
  });

  it('CP-3589 — eliminar una etapa con interesados los mueve (también los eliminados) y deja la etapa marcada, no borrada', async () => {
    const { accessToken: token } = await admin('cp3589');
    const alquiler = await embudo(token, PipelineType.Alquiler);
    const [primera, segunda] = [...alquiler.stages].sort((a: any, b: any) => a.sortOrder - b.sortOrder);
    const vivo = await interesado(token, alquiler.id, 'Carla', segunda.id);
    const eliminado = await interesado(token, alquiler.id, 'Dario', segunda.id);
    await http().delete(`/api/leads/${eliminado.id}`).set(auth(token)).expect(200);

    const sinDestino = await http().delete(`/api/pipelines/${alquiler.id}/stages/${segunda.id}`).set(auth(token)).expect(409);
    expect([sinDestino.body.error, sinDestino.body.count]).toEqual(['STAGE_HAS_LEADS', 2]);

    const res = await http()
      .delete(`/api/pipelines/${alquiler.id}/stages/${segunda.id}`)
      .set(auth(token))
      .send({ moveLeadsTo: primera.id })
      .expect(200);
    expect(res.body.movedLeads).toBe(2);

    const leads = await rawPrisma().lead.findMany({ where: { id: { in: [vivo.id, eliminado.id] } } });
    expect(leads.map((l) => l.currentStageId)).toEqual([primera.id, primera.id]);
    expect((await rawPrisma().pipelineStage.findUniqueOrThrow({ where: { id: segunda.id } })).deletedAt).toBeInstanceOf(Date);
    // El eliminado se restaura en la etapa nueva.
    await http().post(`/api/leads/${eliminado.id}/restore`).set(auth(token)).expect(200);
    expect((await rawPrisma().lead.findUniqueOrThrow({ where: { id: eliminado.id } })).currentStageId).toBe(primera.id);
  });

  it('CP-3590 — un embudo con interesados vivos no se elimina; con solo eliminados se elimina con sus etapas y su tipo queda libre', async () => {
    const user = await admin('cp3590');
    const token = user.accessToken;
    const venta = await embudo(token, PipelineType.Venta);
    const vivo = await interesado(token, venta.id, 'Elena');
    const eliminado = await interesado(token, venta.id, 'Fabian');
    await http().delete(`/api/leads/${eliminado.id}`).set(auth(token)).expect(200);

    // Con uno vivo: 409 con la cantidad de vivos.
    const bloqueado = await http().delete(`/api/pipelines/${venta.id}`).set(auth(token)).expect(409);
    expect([bloqueado.body.error, bloqueado.body.count]).toEqual(['PIPELINE_HAS_LEADS', 1]);

    // Sin vivos: se elimina, con sus etapas arrastradas.
    await http().delete(`/api/leads/${vivo.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/pipelines/${venta.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().pipeline.findUniqueOrThrow({ where: { id: venta.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    expect(fila.deletedById).toBe(user.user.id);
    const etapas = await rawPrisma().pipelineStage.findMany({ where: { pipelineId: venta.id } });
    expect(etapas.length).toBe(venta.stages.length);
    for (const e of etapas) {
      expect(e.deletedAt).toBeInstanceOf(Date);
      expect(e.deletedVia).toBe(venta.id);
    }
    // Los interesados eliminados siguen en la base, en su embudo.
    expect(await rawPrisma().lead.count({ where: { pipelineId: venta.id } })).toBe(2);

    // Sale del listado y de la ficha; no recibe interesados ni se edita.
    const lista = await http().get('/api/pipelines').set(auth(token)).expect(200);
    expect(lista.body.map((p: any) => p.id)).not.toContain(venta.id);
    await http().get(`/api/pipelines/${venta.id}`).set(auth(token)).expect(404);
    await http().patch(`/api/pipelines/${venta.id}`).set(auth(token)).send({ name: 'Otro' }).expect(404);
    await http().delete(`/api/pipelines/${venta.id}`).set(auth(token)).expect(404);
    const alta = await http()
      .post('/api/leads')
      .set(auth(token))
      .send({ firstName: 'Gael', lastName: 'Prueba', email: 'gael@lead.test', pipelineId: venta.id, source: 'WebInquiry' })
      .expect(404);
    expect(alta.body.error).toBe('PIPELINE_NOT_FOUND');

    // Restaurar un interesado de un embudo eliminado: 409 claro.
    const restaurar = await http().post(`/api/leads/${eliminado.id}/restore`).set(auth(token)).expect(409);
    expect(restaurar.body.error).toBe('LEAD_PIPELINE_DELETED');

    // El tipo queda libre: se crea otro embudo de Venta; dos vivos del mismo tipo siguen chocando.
    const otro = await http().post('/api/pipelines').set(auth(token)).send({ type: PipelineType.Venta, name: 'Venta nueva' }).expect(201);
    expect(otro.body.id).not.toBe(venta.id);
    const dup = await http().post('/api/pipelines').set(auth(token)).send({ type: PipelineType.Venta, name: 'Otra venta' }).expect(409);
    expect(dup.body.error).toBe('PIPELINE_TYPE_EXISTS');

    // La auditoría registra la baja del embudo con sus etapas.
    const audit = await rawPrisma().auditLog.findFirst({ where: { action: 'DELETE', entity: 'Pipeline', entityId: venta.id } });
    expect((audit?.changes as any)?.stageIds?.sort()).toEqual(etapas.map((e) => e.id).sort());
  });

  it('CP-3591 — un alta de interesado y la eliminación de su embudo a la vez: nunca queda un interesado vivo en un embudo eliminado', async () => {
    const { accessToken: token } = await admin('cp3591');
    const venta = await embudo(token, PipelineType.Venta);
    const raw = rawPrisma();
    let pending!: Promise<request.Response>;
    // La eliminación llega primero (tiene el embudo con FOR UPDATE): el alta espera y ve el embudo eliminado.
    await raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM pipelines WHERE id = ${venta.id} FOR UPDATE`;
        pending = http()
          .post('/api/leads')
          .set(auth(token))
          .send({ firstName: 'Hugo', lastName: 'Prueba', email: 'hugo@lead.test', pipelineId: venta.id, source: 'WebInquiry' })
          .then((r) => r);
        await waitsForLock();
        const now = new Date();
        await tx.pipelineStage.updateMany({ where: { pipelineId: venta.id }, data: { deletedAt: now, deletedVia: venta.id } });
        await tx.pipeline.update({ where: { id: venta.id }, data: { deletedAt: now } });
      },
      { timeout: 20_000 },
    );
    const res = await pending;
    expect([res.status, res.body.error]).toEqual([404, 'PIPELINE_NOT_FOUND']);
    expect(await raw.lead.count({ where: { pipelineId: venta.id } })).toBe(0);
  });

  it('CP-3592 — un cambio de etapa y la eliminación de esa etapa a la vez: el interesado no queda en la etapa eliminada', async () => {
    const { accessToken: token } = await admin('cp3592');
    const alquiler = await embudo(token, PipelineType.Alquiler);
    const [primera, segunda] = [...alquiler.stages].sort((a: any, b: any) => a.sortOrder - b.sortOrder);
    const lead = await interesado(token, alquiler.id, 'Ines', primera.id);
    const raw = rawPrisma();
    let pending!: Promise<request.Response>;
    await raw.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM pipelines WHERE id = ${alquiler.id} FOR UPDATE`;
        pending = http().patch(`/api/leads/${lead.id}/stage`).set(auth(token)).send({ newStageId: segunda.id }).then((r) => r);
        await waitsForLock();
        await tx.pipelineStage.update({ where: { id: segunda.id }, data: { deletedAt: new Date() } });
      },
      { timeout: 20_000 },
    );
    const res = await pending;
    expect([res.status, res.body.error]).toEqual([400, 'STAGE_NOT_IN_PIPELINE']);
    expect((await raw.lead.findUniqueOrThrow({ where: { id: lead.id } })).currentStageId).toBe(primera.id);
  });

  it('CP-3593 — contra el motor real, el código de producción no borra en duro embudos ni etapas, y includeDeleted() los encuentra', async () => {
    const { accessToken: token } = await admin('cp3593');
    const venta = await embudo(token, PipelineType.Venta);
    const base = prisma.baseClient as any;
    await expect(base.pipelineStage.deleteMany({ where: { pipelineId: venta.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.pipeline.delete({ where: { id: venta.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);

    await http().delete(`/api/pipelines/${venta.id}`).set(auth(token)).expect(200);
    expect(await base.pipeline.findFirst({ where: { id: venta.id } })).toBeNull();
    expect(await base.pipelineStage.count({ where: { pipelineId: venta.id } })).toBe(0);
    expect((await base.pipeline.findFirst({ where: { id: venta.id, ...includeDeleted() } }))?.id).toBe(venta.id);
    expect(await base.pipelineStage.count({ where: { pipelineId: venta.id, ...includeDeleted() } })).toBe(venta.stages.length);
  });

  it('CP-3613 — restaurar una persona no revive a su interesado en un embudo eliminado: lo informa y sigue eliminado', async () => {
    const { accessToken: token } = await admin('cp3613');
    const venta = await embudo(token, PipelineType.Venta);
    const lead = await interesado(token, venta.id, 'Julia');
    await http().delete(`/api/persons/${lead.personId}`).set(auth(token)).expect(200);
    expect((await rawPrisma().lead.findUniqueOrThrow({ where: { id: lead.id } })).deletedVia).toBe(lead.personId);
    // El embudo ya no tiene interesados vivos: se elimina.
    await http().delete(`/api/pipelines/${venta.id}`).set(auth(token)).expect(200);

    const res = await http().post(`/api/persons/${lead.personId}/restore`).set(auth(token)).expect(200);
    expect(res.body.leadsRestored).toEqual([]);
    expect(res.body.leadsNotRestored).toEqual([{ id: lead.id, reason: 'pipeline-deleted' }]);
    const fila = await rawPrisma().lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(fila.deletedAt).toBeInstanceOf(Date);
    // La persona sí volvió.
    expect((await rawPrisma().person.findUniqueOrThrow({ where: { id: lead.personId } })).deletedAt).toBeNull();
  });

  it('CP-3614 — lo mismo al restaurar un proveedor; y un interesado en una etapa eliminada de un embudo vivo vuelve en la etapa por defecto', async () => {
    const { accessToken: token } = await admin('cp3614');
    const venta = await embudo(token, PipelineType.Venta);
    const alquiler = await embudo(token, PipelineType.Alquiler);
    const prov = (
      await http()
        .post('/api/providers')
        .set(auth(token))
        .send({ firstName: 'Pro', lastName: 'Veedor', rubros: ['Plomería'], coverageZones: ['CABA'] })
        .expect(201)
    ).body;
    const personId = prov.personId ?? prov.person?.id ?? prov.id;
    const enVenta = (
      await http().post('/api/leads').set(auth(token)).send({ personId, pipelineId: venta.id, source: 'WebInquiry' }).expect(201)
    ).body;
    const etapas = [...alquiler.stages].sort((a: any, b: any) => a.sortOrder - b.sortOrder);
    const enAlquiler = (
      await http()
        .post('/api/leads')
        .set(auth(token))
        .send({ personId, pipelineId: alquiler.id, currentStageId: etapas[1].id, source: 'WebInquiry' })
        .expect(201)
    ).body;
    await http().delete(`/api/providers/${prov.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/pipelines/${venta.id}`).set(auth(token)).expect(200);
    // Una etapa eliminada que todavía tiene al interesado arrastrado (datos de antes de exigir moverlos).
    await rawPrisma().pipelineStage.update({ where: { id: etapas[1].id }, data: { deletedAt: new Date() } });

    const res = await http().post(`/api/providers/${prov.id}/restore`).set(auth(token)).expect(200);
    const resumen = res.body.person ?? res.body;
    expect(resumen.leadsNotRestored).toEqual([{ id: enVenta.id, reason: 'pipeline-deleted' }]);
    expect(resumen.leadsRestored.map((l: any) => l.id)).toEqual([enAlquiler.id]);
    expect((await rawPrisma().lead.findUniqueOrThrow({ where: { id: enVenta.id } })).deletedAt).toBeInstanceOf(Date);
    const vuelto = await rawPrisma().lead.findUniqueOrThrow({ where: { id: enAlquiler.id } });
    expect(vuelto.deletedAt).toBeNull();
    const porDefecto = etapas.find((e: any) => e.isDefault) ?? etapas[0];
    expect(vuelto.currentStageId).toBe(porDefecto.id);
    // Se puede mover: está en una etapa viva de un embudo vivo.
    await http().patch(`/api/leads/${enAlquiler.id}/stage`).set(auth(token)).send({ newStageId: etapas[2].id }).expect(200);
  });
});
