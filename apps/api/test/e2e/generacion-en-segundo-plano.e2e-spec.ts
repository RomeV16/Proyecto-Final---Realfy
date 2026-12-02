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
import { LiquidacionesService } from '../../src/modules/liquidaciones/liquidaciones.service';
import { GenerationJobsService } from '../../src/modules/liquidaciones/generation-jobs.service';
import {
  UserRole,
  PersonRole,
  PropertyType,
  ContractType,
  ContractStatus,
  AdjustmentType,
  AdjustmentPeriod,
} from '@realfy/shared';

const PASSWORD = 'Password123!';
const ALL_ROLES = Object.values(UserRole);

describe('Generación de liquidaciones en segundo plano (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let liquidaciones: LiquidacionesService;
  let jobs: GenerationJobsService;

  beforeAll(async () => {
    delete process.env.GENERATION_JOBS_INLINE;
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
    liquidaciones = app.get(LiquidacionesService);
    jobs = app.get(GenerationJobsService);
  });

  afterAll(async () => {
    process.env.GENERATION_JOBS_INLINE = '1';
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.GENERATION_JOBS_INLINE;
    delete process.env.GENERATION_JOB_STALE_MS;
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) => http().get(`/api${path}`).set(auth(token));
  const post = (token: string, path: string, body: object = {}) => http().post(`/api${path}`).set(auth(token)).send(body);

  async function agency(tag: string) {
    const admin = await registerUser(app, {
      email: `admin@${tag}.test`,
      password: PASSWORD,
      firstName: 'Admin',
      lastName: 'Prueba',
    });
    const tokens = { [UserRole.Admin]: admin.accessToken } as Record<UserRole, string>;
    for (const role of ALL_ROLES.filter((r) => r !== UserRole.Admin)) {
      const email = `${role.toLowerCase()}@${tag}.test`;
      await createUserDirect(prisma, admin.user.tenantId, { email, password: PASSWORD, role });
      tokens[role] = (await loginUser(app, email, PASSWORD)).accessToken;
    }
    return { tenantId: admin.user.tenantId as string, tokens };
  }

  async function createContract(token: string, rentAmount: string, extra: Record<string, unknown> = {}) {
    const owner = (await post(token, '/persons', { firstName: 'Ana', lastName: 'Sintética' }).expect(201)).body.id;
    const tenantPerson = (await post(token, '/persons', { firstName: 'Ines', lastName: 'Sintética' }).expect(201)).body.id;
    await post(token, `/persons/${tenantPerson}/roles`, { role: PersonRole.Inquilino }).expect(201);
    const property = await post(token, '/properties', { title: 'Unidad de prueba', type: PropertyType.Departamento }).expect(201);
    return (
      await post(token, '/contracts', {
        propertyId: property.body.id,
        contractType: ContractType.Alquiler,
        status: ContractStatus.Activo,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2028-12-31T00:00:00.000Z',
        rentAmount,
        rentCurrency: 'ARS',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        guarantees: [],
        persons: [
          { personId: owner, role: PersonRole.Propietario },
          { personId: tenantPerson, role: PersonRole.Inquilino },
        ],
        ...extra,
      }).expect(201)
    ).body as any;
  }

  async function settled(token: string, jobId: string) {
    for (let i = 0; i < 150; i++) {
      const res = await get(token, `/liquidaciones/generate/${jobId}`).expect(200);
      if (res.body.status === 'Terminada' || res.body.status === 'Fallida') return res.body;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('La generación no terminó a tiempo');
  }

  const list = async (token: string) => (await get(token, '/liquidaciones?limit=100').expect(200)).body.items as any[];

  /** Detiene la generación en curso hasta que el test la suelta, sin cambiar lo que genera. */
  function holdGeneration(progress?: [number, number]) {
    const original = liquidaciones.generateForPeriod.bind(liquidaciones);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const entered = new Promise<void>((resolve) => {
      jest.spyOn(liquidaciones, 'generateForPeriod').mockImplementation(async (year, month, onProgress) => {
        if (progress) onProgress?.(progress[0], progress[1]);
        resolve();
        await gate;
        return original(year, month, onProgress);
      });
    });
    return { release, entered };
  }

  it('CP-4640 — pedir la generación responde 202 con la tarea y el trabajo termina con su resultado', async () => {
    const { tokens } = await agency('gb-1');
    const token = tokens[UserRole.Admin];
    await createContract(token, '300000.00');

    const res = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    expect(res.body).toMatchObject({ status: expect.stringMatching(/Pendiente|EnCurso/), year: 2026, month: 11, alreadyRunning: false });
    expect(typeof res.body.jobId).toBe('string');

    const done = await settled(token, res.body.jobId);
    expect(done).toMatchObject({ status: 'Terminada', progress: 100, total: 1, processed: 1, error: null });
    expect(done.result).toMatchObject({ created: 1, total: 1, failed: 0 });
    expect(done.finishedAt).toBeTruthy();
    expect(await list(token)).toHaveLength(1);
  });

  it('CP-4641 — el resultado es el mismo que da la generación dentro del pedido', async () => {
    const a = await agency('gb-2a');
    const b = await agency('gb-2b');
    for (const t of [a, b]) {
      await createContract(t.tokens[UserRole.Admin], '300000.00', { startDate: '2026-11-16T00:00:00.000Z' });
      await createContract(t.tokens[UserRole.Admin], '120000.50');
    }

    const queued = await post(a.tokens[UserRole.Admin], '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    const asyncResult = (await settled(a.tokens[UserRole.Admin], queued.body.jobId)).result;

    process.env.GENERATION_JOBS_INLINE = '1';
    const inline = await post(b.tokens[UserRole.Admin], '/liquidaciones/generate', { month: 11, year: 2026 }).expect(201);

    const counts = (r: any) => ({ created: r.created, skipped: r.skipped, outOfRange: r.outOfRange, notBilled: r.notBilled, failed: r.failed, total: r.total });
    expect(counts(asyncResult)).toEqual(counts(inline.body));
    expect(asyncResult.created).toBe(2);
    const shape = async (t: typeof a) =>
      (await list(t.tokens[UserRole.Admin]))
        .map((l) => ({ total: l.total, kind: l.kind, due: l.dueDate, lines: l.lineItems.map((i: any) => [i.type, i.amount]) }))
        .sort((x, y) => x.total.localeCompare(y.total));
    expect(await shape(a)).toEqual(await shape(b));
  });

  it('CP-4642 — un segundo pedido mientras corre devuelve la misma tarea', async () => {
    const { tokens, tenantId } = await agency('gb-3');
    const token = tokens[UserRole.Admin];
    await createContract(token, '300000.00');
    const hold = holdGeneration();

    const first = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    await hold.entered;
    const second = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    expect(second.body).toMatchObject({ jobId: first.body.jobId, alreadyRunning: true, status: 'EnCurso' });
    // Otro mes es otra generación.
    const other = await post(token, '/liquidaciones/generate', { month: 12, year: 2026 }).expect(202);
    expect(other.body.jobId).not.toBe(first.body.jobId);

    hold.release();
    await settled(token, first.body.jobId);
    await settled(token, other.body.jobId);
    const rows = await prisma.baseClient.liquidacionGenerationJob.findMany({ where: { tenantId, month: 11 } });
    expect(rows).toHaveLength(1);
  });

  it('CP-4643 — pedidos simultáneos del mismo mes dejan una sola tarea y no duplican liquidaciones', async () => {
    const { tokens, tenantId } = await agency('gb-4');
    const token = tokens[UserRole.Admin];
    await createContract(token, '300000.00');
    await createContract(token, '250000.00');
    const hold = holdGeneration();

    const responses = await Promise.all(
      Array.from({ length: 6 }, () => post(token, '/liquidaciones/generate', { month: 11, year: 2026 })),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(6).fill(202));
    expect(new Set(responses.map((r) => r.body.jobId)).size).toBe(1);
    expect(responses.filter((r) => !r.body.alreadyRunning)).toHaveLength(1);

    hold.release();
    const done = await settled(token, responses[0].body.jobId);
    expect(done.result.created).toBe(2);
    expect(await prisma.baseClient.liquidacionGenerationJob.count({ where: { tenantId } })).toBe(1);
    expect(await list(token)).toHaveLength(2);
  });

  it('CP-4644 — con la tarea terminada, un pedido nuevo crea otra que no duplica lo generado', async () => {
    const { tokens } = await agency('gb-5');
    const token = tokens[UserRole.Admin];
    await createContract(token, '300000.00');

    const first = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    await settled(token, first.body.jobId);
    const again = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    expect(again.body.jobId).not.toBe(first.body.jobId);
    const done = await settled(token, again.body.jobId);
    expect(done.result).toMatchObject({ created: 0, skipped: 1 });
    expect(await list(token)).toHaveLength(1);
  });

  it('CP-4645 — la consulta muestra el avance mientras corre', async () => {
    const { tokens } = await agency('gb-6');
    const token = tokens[UserRole.Admin];
    await createContract(token, '300000.00');
    const hold = holdGeneration([1, 3]);

    const queued = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    await hold.entered;
    let running: any;
    for (let i = 0; i < 50; i++) {
      running = (await get(token, `/liquidaciones/generate/${queued.body.jobId}`).expect(200)).body;
      if (running.total === 3) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(running).toMatchObject({ status: 'EnCurso', total: 3, processed: 1, progress: 33, result: null });

    hold.release();
    expect((await settled(token, queued.body.jobId)).progress).toBe(100);
  });

  it('CP-4646 — tras un reinicio, la tarea En curso sin latido se retoma y termina; la que late no se toca', async () => {
    const { tokens, tenantId } = await agency('gb-7');
    const token = tokens[UserRole.Admin];
    await createContract(token, '300000.00');
    process.env.GENERATION_JOB_STALE_MS = '60000';
    const long = new Date(Date.now() - 10 * 60_000);

    const abandoned = await prisma.baseClient.liquidacionGenerationJob.create({
      data: { tenantId, year: 2026, month: 11, status: 'EnCurso', attempts: 1, heartbeatAt: long, startedAt: long, total: 5, processed: 2 },
    });
    const alive = await prisma.baseClient.liquidacionGenerationJob.create({
      data: { tenantId, year: 2026, month: 12, status: 'EnCurso', attempts: 1, heartbeatAt: new Date(), startedAt: new Date() },
    });

    expect(await jobs.reclaimStale()).toBe(1);
    const done = await settled(token, abandoned.id);
    expect(done).toMatchObject({ status: 'Terminada', progress: 100 });
    expect(done.result.created).toBe(1);

    const stillAlive = await prisma.baseClient.liquidacionGenerationJob.findUniqueOrThrow({ where: { id: alive.id } });
    expect(stillAlive).toMatchObject({ status: 'EnCurso', attempts: 1 });
    expect(await list(token)).toHaveLength(1);
    // Mientras latía, un pedido del mismo mes recibe esa misma tarea.
    const res = await post(token, '/liquidaciones/generate', { month: 12, year: 2026 }).expect(202);
    expect(res.body).toMatchObject({ jobId: alive.id, alreadyRunning: true });
  });

  it('CP-4647 — una tarea abandonada muchas veces se da por fallida y un error del proceso deja el motivo', async () => {
    const { tokens, tenantId } = await agency('gb-8');
    const token = tokens[UserRole.Admin];
    await createContract(token, '300000.00');
    const long = new Date(Date.now() - 10 * 60_000);
    const abandoned = await prisma.baseClient.liquidacionGenerationJob.create({
      data: { tenantId, year: 2026, month: 10, status: 'EnCurso', attempts: 3, heartbeatAt: long, startedAt: long },
    });
    await jobs.reclaimStale();
    expect(await settled(token, abandoned.id)).toMatchObject({ status: 'Fallida', error: 'GENERATION_ABANDONED' });

    jest.spyOn(liquidaciones, 'generateForPeriod').mockRejectedValueOnce(new Error('se cayó la base'));
    const queued = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    expect(await settled(token, queued.body.jobId)).toMatchObject({ status: 'Fallida', error: 'se cayó la base', result: null });
    // La tarea fallida ya no bloquea: el pedido siguiente genera.
    const retry = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    expect(retry.body.jobId).not.toBe(queued.body.jobId);
    expect((await settled(token, retry.body.jobId)).status).toBe('Terminada');
  });

  it('CP-4648 — permisos, validación y aislamiento entre inmobiliarias', async () => {
    const a = await agency('gb-9a');
    const b = await agency('gb-9b');
    await createContract(a.tokens[UserRole.Admin], '300000.00');

    for (const role of [UserRole.Admin, UserRole.Gerente, UserRole.Liquidaciones]) {
      const res = await post(a.tokens[role], '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
      await get(a.tokens[role], `/liquidaciones/generate/${res.body.jobId}`).expect(200);
      await settled(a.tokens[UserRole.Admin], res.body.jobId);
    }
    const job = (await post(a.tokens[UserRole.Admin], '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202)).body;
    for (const role of [UserRole.Lectura, UserRole.Ventas, UserRole.Soporte, UserRole.Marketing]) {
      await post(a.tokens[role], '/liquidaciones/generate', { month: 11, year: 2026 }).expect(403);
      await get(a.tokens[role], `/liquidaciones/generate/${job.jobId}`).expect(403);
    }
    await post(a.tokens[UserRole.Admin], '/liquidaciones/generate', { month: 13, year: 2026 }).expect(400);
    await post(a.tokens[UserRole.Admin], '/liquidaciones/generate', {}).expect(400);

    const other = await get(b.tokens[UserRole.Admin], `/liquidaciones/generate/${job.jobId}`).expect(404);
    expect(other.body.error).toBe('GENERATION_JOB_NOT_FOUND');
    await get(b.tokens[UserRole.Admin], '/liquidaciones/generate/no-existe').expect(404);
    await settled(a.tokens[UserRole.Admin], job.jobId);
    // La inmobiliaria B no ve las liquidaciones de A ni las generó.
    expect(await list(b.tokens[UserRole.Admin])).toHaveLength(0);
  });

  it('CP-4649 — queda auditado el pedido y el resultado, con quién lo pidió', async () => {
    const { tokens, tenantId } = await agency('gb-10');
    const token = tokens[UserRole.Liquidaciones];
    await createContract(tokens[UserRole.Admin], '300000.00');

    const queued = await post(token, '/liquidaciones/generate', { month: 11, year: 2026 }).expect(202);
    await settled(token, queued.body.jobId);

    const requester = await prisma.baseClient.user.findFirstOrThrow({ where: { tenantId, email: 'liquidaciones@gb-10.test' } });
    const enqueue = await prisma.baseClient.auditLog.findFirstOrThrow({ where: { tenantId, entity: 'LiquidacionGenerationJob', entityId: queued.body.jobId } });
    expect(enqueue).toMatchObject({ action: 'CREATE', userId: requester.id });
    const result = await prisma.baseClient.auditLog.findFirstOrThrow({
      where: { tenantId, entity: 'Liquidacion', changes: { path: ['jobId'], equals: queued.body.jobId } },
    });
    expect(result).toMatchObject({ action: 'CREATE', userId: requester.id });
    expect((result.changes as any).after).toMatchObject({ period: '2026-11', created: 1, failed: 0 });
  });
});
