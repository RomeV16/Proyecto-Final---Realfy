import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  setupTestApp,
  cleanDatabase,
  teardownTestApp,
  createTestUser,
  createUserDirect,
  loginUser,
} from '../helpers/test-utils';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { UserRole, LeadSource, InteractionType, PipelineType } from '@realfy/shared';

describe('Etapas y embudos sin pérdida de interesados (e2e)', () => {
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

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** Una inmobiliaria con un interesado en la primera etapa, con una interacción y una visita. */
  async function setup(email = `cascadas-${Date.now()}@test.com`) {
    const admin = await createTestUser(app, { email });
    const pipelines = await request(app.getHttpServer())
      .get('/api/pipelines')
      .set(auth(admin.accessToken))
      .expect(200);
    const pipeline = pipelines.body.find((p: any) => p.type === PipelineType.Alquiler);
    const [first, second, third] = pipeline.stages;

    const lead = (
      await request(app.getHttpServer())
        .post('/api/leads')
        .set(auth(admin.accessToken))
        .send({
          firstName: 'Ana',
          lastName: 'Pérez',
          email: `ana-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
          pipelineId: pipeline.id,
          currentStageId: first.id,
          source: LeadSource.WebInquiry,
        })
        .expect(201)
    ).body;

    const interaction = (
      await request(app.getHttpServer())
        .post(`/api/leads/${lead.id}/interactions`)
        .set(auth(admin.accessToken))
        .send({ type: InteractionType.Llamada, notes: 'Pidió ver el departamento' })
        .expect(201)
    ).body;
    const visit = (
      await request(app.getHttpServer())
        .post(`/api/leads/${lead.id}/visits`)
        .set(auth(admin.accessToken))
        .send({ scheduledAt: new Date(Date.now() + 86400000).toISOString() })
        .expect(201)
    ).body;

    return { admin, pipeline, first, second, third, lead, interaction, visit };
  }

  describe('DELETE /pipelines/:pipelineId/stages/:stageId', () => {
    it('CP-1590: borrar una etapa con interesados no los elimina: sin destino responde 409 y no cambia nada', async () => {
      const { admin, pipeline, first, lead, interaction, visit } = await setup();

      const res = await request(app.getHttpServer())
        .delete(`/api/pipelines/${pipeline.id}/stages/${first.id}`)
        .set(auth(admin.accessToken))
        .expect(409);
      expect(res.body.error).toBe('STAGE_HAS_LEADS');
      expect(res.body.count).toBe(1);

      expect(await prisma.baseClient.pipelineStage.count({ where: { id: first.id } })).toBe(1);
      expect(await prisma.baseClient.lead.count({ where: { id: lead.id } })).toBe(1);
      expect(await prisma.baseClient.leadInteraction.count({ where: { id: interaction.id } })).toBe(1);
      expect(await prisma.baseClient.leadVisit.count({ where: { id: visit.id } })).toBe(1);
    });

    it('CP-1591: con etapa de destino mueve a los interesados con sus interacciones y visitas, borra la etapa y renumera', async () => {
      const { admin, pipeline, first, second, lead, interaction, visit } = await setup();

      const res = await request(app.getHttpServer())
        .delete(`/api/pipelines/${pipeline.id}/stages/${first.id}`)
        .query({ moveLeadsTo: second.id })
        .set(auth(admin.accessToken))
        .expect(200);
      expect(res.body).toEqual({ deleted: true, movedLeads: 1 });

      expect(await prisma.baseClient.pipelineStage.count({ where: { id: first.id } })).toBe(0);
      const moved = await prisma.baseClient.lead.findUnique({ where: { id: lead.id } });
      expect(moved?.currentStageId).toBe(second.id);
      expect(await prisma.baseClient.leadInteraction.count({ where: { leadId: lead.id } })).toBe(1);
      expect(await prisma.baseClient.leadInteraction.findUnique({ where: { id: interaction.id } })).not.toBeNull();
      expect(await prisma.baseClient.leadVisit.findUnique({ where: { id: visit.id } })).not.toBeNull();

      const after = await request(app.getHttpServer())
        .get(`/api/pipelines/${pipeline.id}`)
        .set(auth(admin.accessToken))
        .expect(200);
      expect(after.body.stages).toHaveLength(pipeline.stages.length - 1);
      after.body.stages.forEach((s: any, i: number) => expect(s.sortOrder).toBe(i));
      expect(after.body.stages[0]._count.leads).toBe(1);
      expect(after.body.stages[0].id).toBe(second.id);
    });

    it('CP-1592: el destino también puede ir en el cuerpo, y la operación queda en la bitácora', async () => {
      const { admin, pipeline, first, third } = await setup();

      await request(app.getHttpServer())
        .delete(`/api/pipelines/${pipeline.id}/stages/${first.id}`)
        .set(auth(admin.accessToken))
        .send({ moveLeadsTo: third.id })
        .expect(200);

      const rows = await prisma.baseClient.auditLog.findMany({
        where: { entity: 'PipelineStage', entityId: first.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].action).toBe('DELETE');
      expect(rows[0].changes).toMatchObject({
        operation: 'pipeline-stage-delete',
        pipelineId: pipeline.id,
        fromStageId: first.id,
        toStageId: third.id,
        movedLeads: 1,
      });
    });

    it('CP-1593: una etapa sin interesados se borra sin destino, como siempre', async () => {
      const { admin, pipeline, third } = await setup();
      const res = await request(app.getHttpServer())
        .delete(`/api/pipelines/${pipeline.id}/stages/${third.id}`)
        .set(auth(admin.accessToken))
        .expect(200);
      expect(res.body).toEqual({ deleted: true, movedLeads: 0 });
    });

    it('CP-1594: un destino inválido se rechaza sin tocar nada (la misma etapa, otro embudo, otra inmobiliaria, inexistente)', async () => {
      const { admin, pipeline, first, lead } = await setup();
      const other = await setup(`otra-${Date.now()}@test.com`);
      const ventas = (
        await request(app.getHttpServer()).get('/api/pipelines').set(auth(admin.accessToken)).expect(200)
      ).body.find((p: any) => p.type === PipelineType.Venta);

      const del = (target: string) =>
        request(app.getHttpServer())
          .delete(`/api/pipelines/${pipeline.id}/stages/${first.id}`)
          .query({ moveLeadsTo: target })
          .set(auth(admin.accessToken));

      expect((await del(first.id)).status).toBe(400);
      expect((await del(ventas.stages[0].id)).status).toBe(404);
      expect((await del(other.second.id)).status).toBe(404);
      expect((await del('00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await del('no-es-un-id')).status).toBe(400);

      expect(await prisma.baseClient.pipelineStage.count({ where: { id: first.id } })).toBe(1);
      const unchanged = await prisma.baseClient.lead.findUnique({ where: { id: lead.id } });
      expect(unchanged?.currentStageId).toBe(first.id);
    });

    it('CP-1595: si la etapa borrada era la de por defecto, la de destino pasa a serlo', async () => {
      const { admin, pipeline, second } = await setup();
      const def = pipeline.stages.find((s: any) => s.isDefault);
      expect(def).toBeDefined();
      // Un interesado en esa etapa obliga a indicar destino.
      await prisma.baseClient.lead.updateMany({
        where: { pipelineId: pipeline.id },
        data: { currentStageId: def.id },
      });

      await request(app.getHttpServer())
        .delete(`/api/pipelines/${pipeline.id}/stages/${def.id}`)
        .query({ moveLeadsTo: second.id })
        .set(auth(admin.accessToken))
        .expect(200);

      const after = await prisma.baseClient.pipelineStage.findUnique({ where: { id: second.id } });
      expect(after?.isDefault).toBe(true);
    });

    it('CP-1596: el rol Ventas sigue sin poder borrar etapas', async () => {
      const { admin, pipeline, first, second } = await setup();
      const email = `ventas-${Date.now()}@test.com`;
      await createUserDirect(prisma, admin.user.tenantId, {
        email,
        password: 'Password123!',
        role: UserRole.Ventas,
      });
      const ventas = await loginUser(app, email, 'Password123!');
      await request(app.getHttpServer())
        .delete(`/api/pipelines/${pipeline.id}/stages/${first.id}`)
        .query({ moveLeadsTo: second.id })
        .set(auth(ventas.accessToken))
        .expect(403);
    });
  });

  describe('DELETE /pipelines/:id', () => {
    it('CP-1597: un embudo con interesados responde 409 con el conteo y conserva todo', async () => {
      const { admin, pipeline, lead } = await setup();

      const res = await request(app.getHttpServer())
        .delete(`/api/pipelines/${pipeline.id}`)
        .set(auth(admin.accessToken))
        .expect(409);
      expect(res.body.error).toBe('PIPELINE_HAS_LEADS');
      expect(res.body.count).toBe(1);

      expect(await prisma.baseClient.pipeline.count({ where: { id: pipeline.id } })).toBe(1);
      expect(await prisma.baseClient.pipelineStage.count({ where: { pipelineId: pipeline.id } })).toBe(
        pipeline.stages.length,
      );
      expect(await prisma.baseClient.lead.count({ where: { id: lead.id } })).toBe(1);
    });

    it('CP-1598: un embudo sin interesados se borra con sus etapas', async () => {
      const { admin, pipeline } = await setup();
      const ventas = (
        await request(app.getHttpServer()).get('/api/pipelines').set(auth(admin.accessToken)).expect(200)
      ).body.find((p: any) => p.type === PipelineType.Venta);

      await request(app.getHttpServer())
        .delete(`/api/pipelines/${ventas.id}`)
        .set(auth(admin.accessToken))
        .expect(200);

      expect(await prisma.baseClient.pipeline.count({ where: { id: ventas.id } })).toBe(0);
      expect(await prisma.baseClient.pipelineStage.count({ where: { pipelineId: ventas.id } })).toBe(0);
      expect(await prisma.baseClient.pipeline.count({ where: { id: pipeline.id } })).toBe(1);
    });
  });

  describe('Borrados que dependían de una cascada', () => {
    it('CP-1599: la base frena el borrado físico de una etapa o un embudo con interesados (Restrict)', async () => {
      const { pipeline, first, lead } = await setup();
      await expect(prisma.baseClient.pipelineStage.delete({ where: { id: first.id } })).rejects.toMatchObject({
        code: 'P2003',
      });
      await expect(prisma.baseClient.pipeline.delete({ where: { id: pipeline.id } })).rejects.toMatchObject({
        code: 'P2003',
      });
      expect(await prisma.baseClient.lead.count({ where: { id: lead.id } })).toBe(1);
    });
  });
});
