import { Logger } from '@nestjs/common';
import { ReportSchedulerService } from './report-scheduler.service';
import { makeTenantCron } from '../../common/scheduler/tenant-cron.testing';
import { REPORT_REGISTRY, REPORT_KEYS } from './report-registry';
import { DIA_BUENOS_AIRES, NOCHE_BUENOS_AIRES, relojFijoEnCadaPrueba } from '../../common/reloj-fijo.testing';

const definition = REPORT_REGISTRY[REPORT_KEYS[0]];
const OWNER_ID = '11111111-1111-4111-8111-111111111111';

/** Correos de los usuarios activos de la inmobiliaria (los destinatarios válidos). */
const DEFAULT_TEAM = ['dueno@inmo.test', 'a@inmo.test', 'b@inmo.test'];

function build(schedulesByTenant: Record<string, any[]>, team: string[] = DEFAULT_TEAM) {
  const tenants = Object.keys(schedulesByTenant).map((id) => ({ id, name: `Inmo ${id}` }));
  const { tenantCron, tenantContext } = makeTenantCron(tenants);
  const seenTenants: Array<string | undefined> = [];
  const prisma = {
    client: {
      reportSchedule: {
        findMany: jest.fn(async () => {
          const id = tenantContext.getTenantId();
          seenTenants.push(id);
          return schedulesByTenant[id as string] ?? [];
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      person: { findFirst: jest.fn().mockResolvedValue({ id: OWNER_ID }) },
      user: { findMany: jest.fn(async () => team.map((email) => ({ email }))) },
    },
  } as any;
  const reportsService = {
    [definition.method]: jest.fn().mockResolvedValue({ title: 'Reporte' }),
  } as any;
  const excel = { generateExcel: jest.fn().mockResolvedValue(Buffer.from('x')) } as any;
  const pdf = { generatePdf: jest.fn().mockResolvedValue(Buffer.from('x')) } as any;
  const email = {
    send: jest.fn().mockResolvedValue({ status: 'sent', id: 'e1' }),
    directBlock: jest.fn().mockReturnValue(null),
  } as any;
  const scheduler = new ReportSchedulerService(prisma, reportsService, excel, pdf, email, tenantCron);
  return { scheduler, prisma, email, excel, seenTenants };
}

const schedule = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  reportType: REPORT_KEYS[0],
  format: 'excel',
  frequency: 'weekly',
  recipients: ['dueno@inmo.test'],
  filters: { ownerId: OWNER_ID },
  ...overrides,
});

describe('ReportSchedulerService', () => {
  const originalEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('no-ops when NODE_ENV=test (runGuarded skips)', async () => {
    process.env.NODE_ENV = 'test';
    const { scheduler, prisma } = build({ t1: [schedule('s1')] });

    await scheduler.handleScheduledReports();

    expect(prisma.client.reportSchedule.findMany).not.toHaveBeenCalled();
  });

  it('reads the due schedules of each tenant inside its own context and mails them', async () => {
    const { scheduler, prisma, email, seenTenants } = build({
      t1: [schedule('s1')],
      t2: [schedule('s2'), schedule('s3')],
    });

    await scheduler.handleScheduledReports();

    expect(seenTenants).toEqual(['t1', 't2']);
    expect(prisma.client.reportSchedule.findMany.mock.calls[0][0].where).not.toHaveProperty('tenantId');
    expect(email.send).toHaveBeenCalledTimes(3);
    expect(prisma.client.reportSchedule.update).toHaveBeenCalledTimes(3);
  });

  it('a schedule that fails does not stop the next one, and unknown types are recorded as failed', async () => {
    const { scheduler, prisma, email, excel } = build({
      t1: [schedule('bad'), schedule('unknown', { reportType: 'no-such-report' }), schedule('good')],
    });
    excel.generateExcel.mockRejectedValueOnce(new Error('boom'));

    await scheduler.handleScheduledReports();

    expect(email.send).toHaveBeenCalledTimes(1);
    const updates = prisma.client.reportSchedule.update.mock.calls.map(([arg]: any[]) => arg);
    expect(updates.map((u: any) => u.where.id).sort()).toEqual(['bad', 'good', 'unknown']);
    expect(updates.find((u: any) => u.where.id === 'bad').data).toMatchObject({
      lastStatus: 'failed',
      lastError: 'REPORT_FAILED',
    });
    expect(updates.find((u: any) => u.where.id === 'good').data).toMatchObject({ lastStatus: 'ok', lastError: null });
  });

  it('CP-1982 — un estado de cuenta programado sin locador no se envía y deja el motivo, sin avanzar el cronograma', async () => {
    const { scheduler, prisma, email } = build({ t1: [schedule('sin-locador', { filters: {} })] });

    await scheduler.handleScheduledReports();

    expect(email.send).not.toHaveBeenCalled();
    const [call] = prisma.client.reportSchedule.update.mock.calls;
    expect(call[0].data).toMatchObject({ lastStatus: 'failed', lastError: 'FILTERS_INVALID: ownerId' });
    expect(call[0].data).not.toHaveProperty('nextRunAt');
    expect(call[0].data).not.toHaveProperty('lastRunAt');
  });

  it('CP-4413 — un envío con un destinatario que no es usuario activo no sale a nadie: se desactiva con el motivo', async () => {
    const { scheduler, prisma, email, excel } = build({
      t1: [schedule('s1', { recipients: ['dueno@inmo.test', 'baja@inmo.test'] })],
    });

    await scheduler.handleScheduledReports();

    expect(email.send).not.toHaveBeenCalled();
    expect(excel.generateExcel).not.toHaveBeenCalled();
    const [call] = prisma.client.reportSchedule.update.mock.calls;
    expect(call[0].data).toMatchObject({ isActive: false, lastStatus: 'failed', lastError: 'RECIPIENT_NOT_ALLOWED' });
  });

  it('CP-1983 — si el correo no sale a nadie no se da por enviado: queda el motivo y el cronograma no avanza', async () => {
    const { scheduler, prisma, email } = build({
      t1: [schedule('s1', { recipients: ['a@inmo.test', 'b@inmo.test'] })],
    });
    email.send.mockResolvedValue({ status: 'failed', error: 'rejected' });

    await scheduler.handleScheduledReports();

    const [call] = prisma.client.reportSchedule.update.mock.calls;
    expect(call[0].data).toMatchObject({ lastStatus: 'failed', lastError: 'EMAIL_REJECTED: 2 of 2 recipients' });
    expect(call[0].data.lastError).not.toContain('@');
    expect(call[0].data).not.toHaveProperty('nextRunAt');
  });

  it('retenido: con el envío frenado por el modo del ambiente no se genera el archivo y el cronograma avanza', async () => {
    const { scheduler, prisma, email, excel } = build({
      t1: [schedule('s1', { recipients: ['a@inmo.test', 'b@inmo.test'] })],
    });
    email.directBlock.mockReturnValue('MESSAGING_OFF');

    await scheduler.handleScheduledReports();

    expect(excel.generateExcel).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
    const [call] = prisma.client.reportSchedule.update.mock.calls;
    expect(call[0].data).toMatchObject({ lastStatus: 'held', lastError: 'MESSAGING_OFF' });
    expect(call[0].data.nextRunAt).toBeInstanceOf(Date);
    expect(call[0].data).not.toHaveProperty('lastRunAt');
  });

  it('CP-2375 — sin correo configurado el envío queda retenido: no se genera el archivo y el cronograma avanza', async () => {
    const { scheduler, prisma, email, excel } = build({ t1: [schedule('s1')] });
    email.directBlock.mockReturnValue('EMAIL_NOT_CONFIGURED');

    await scheduler.handleScheduledReports();

    expect(excel.generateExcel).not.toHaveBeenCalled();
    const [call] = prisma.client.reportSchedule.update.mock.calls;
    expect(call[0].data).toMatchObject({ lastStatus: 'held', lastError: 'EMAIL_NOT_CONFIGURED' });
    expect(call[0].data.nextRunAt).toBeInstanceOf(Date);
  });

  it('un estado de cuenta cuyo dueño ya no está vivo como propietario no se envía y deja el motivo', async () => {
    const { scheduler, prisma, email } = build({ t1: [schedule('s1')] });
    prisma.client.person.findFirst.mockResolvedValue(null);

    await scheduler.handleScheduledReports();

    expect(email.send).not.toHaveBeenCalled();
    const [call] = prisma.client.reportSchedule.update.mock.calls;
    // El envío se desactiva con el motivo a la vista: no seguiría fallando cada día.
    expect(call[0].data).toMatchObject({ lastStatus: 'failed', lastError: 'OWNER_NOT_AVAILABLE', isActive: false });
    expect(call[0].data).not.toHaveProperty('nextRunAt');
  });

  it('CP-1984 — si llegó a algunos destinatarios avanza el cronograma y marca el envío como parcial', async () => {
    const { scheduler, prisma, email } = build({
      t1: [schedule('s1', { recipients: ['a@inmo.test', 'b@inmo.test'] })],
    });
    email.send
      .mockResolvedValueOnce({ status: 'sent', id: 'e1' })
      .mockResolvedValueOnce({ status: 'failed', error: 'rejected' });

    await scheduler.handleScheduledReports();

    const [call] = prisma.client.reportSchedule.update.mock.calls;
    expect(call[0].data).toMatchObject({ lastStatus: 'partial', lastError: 'EMAIL_REJECTED: 1 of 2 recipients' });
    expect(call[0].data.nextRunAt).toBeInstanceOf(Date);
  });
});

describe('ReportSchedulerService: el día del archivo es el de Buenos Aires (DEF-561, CP-3081)', () => {
  relojFijoEnCadaPrueba(NOCHE_BUENOS_AIRES);
  const originalEnv = process.env.NODE_ENV;
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('CP-3081: a las 22:30 de Buenos Aires el adjunto lleva el día 30 y no el 1 de diciembre', async () => {
    const { scheduler, email } = build({ t1: [schedule('s1')] });
    await scheduler.handleScheduledReports();
    expect(email.send).toHaveBeenCalledTimes(1);
    const sent = email.send.mock.calls[0][0];
    expect(sent.attachments[0].filename).toContain(`-${DIA_BUENOS_AIRES}.`);
    expect(sent.attachments[0].filename).not.toContain('2026-12-01');
    expect(sent.html).toContain(`generado el ${DIA_BUENOS_AIRES}`);
  });
});
