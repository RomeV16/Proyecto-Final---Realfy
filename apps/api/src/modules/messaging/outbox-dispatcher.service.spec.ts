import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { MessageChannel } from '@realfy/shared';
import { MessagingConfigService } from '../../common/messaging/messaging-config.service';
import { makeTenantCron } from '../../common/scheduler/tenant-cron.testing';
import { FakeProvider } from './providers/fake.provider';
import { MAX_ATTEMPTS, OutboxDispatcherService, STALE_SENDING_MS } from './outbox-dispatcher.service';

/** 15:00 de Buenos Aires: adentro del horario permitido (9 a 20). */
const NOON = new Date('2026-11-02T18:00:00Z');
/** 22:30 de Buenos Aires: afuera. */
const NIGHT = new Date('2026-11-03T01:30:00Z');

type Row = Record<string, any>;

function message(over: Row = {}): Row {
  return {
    id: 'm-1',
    tenantId: 't-1',
    channel: 'Email',
    personId: 'p-1',
    to: 'iris@example.com',
    templateKey: 'receipt',
    vars: { name: 'Iris', number: '00000001', amount: 'ARS 1,00', concept: 'alquiler', agency: 'Inmo' },
    status: 'Pending',
    statusReason: null,
    attempts: 0,
    nextAttemptAt: null,
    scheduledAt: new Date('2026-11-02T17:00:00Z'),
    relatedType: 'Receipt',
    relatedId: 'r-1',
    idempotencyKey: 'Receipt:r-1:Email',
    updatedAt: new Date('2026-11-02T17:00:00Z'),
    ...over,
  };
}

function build(
  opts: {
    env?: Record<string, string>;
    rows?: Row[];
    consents?: Row[];
    window?: { fromHour: number; untilHour: number };
    deletedPeople?: string[];
    invitations?: Row[];
  } = {},
) {
  const rows = opts.rows ?? [message()];
  const consents = opts.consents ?? [];
  const statements: Row[] = [{ id: 's-1', status: 'Emitido', sentAt: null }];
  const client: any = {
    $queryRaw: jest.fn(async () => []),
    person: { findMany: jest.fn(async () => (opts.deletedPeople ?? []).map((id) => ({ id }))) },
    messageOutbox: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        rows.filter(
          (r) =>
            r.status === (where?.status ?? 'Pending') &&
            (!where?.updatedAt || r.updatedAt < where.updatedAt.lt) &&
            (!where?.templateKey?.in || where.templateKey.in.includes(r.templateKey)) &&
            (!where?.templateKey?.notIn || !where.templateKey.notIn.includes(r.templateKey)),
        ),
      ),
      update: jest.fn(async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id)!, data)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of rows) {
          if (where.id && (where.id.in ? !where.id.in.includes(r.id) : r.id !== where.id)) continue;
          if (typeof where.status === 'string' && r.status !== where.status) continue;
          if (where.status?.in && !where.status.in.includes(r.status)) continue;
          if (where.updatedAt && !(r.updatedAt < where.updatedAt.lt)) continue;
          if (where.OR && r.statusReason === 'MESSAGING_OFF') continue;
          if (where.firstHeldAt === null && r.firstHeldAt) continue;
          if (where.templateKey?.notIn?.includes(r.templateKey)) continue;
          const { attempts, ...rest } = data;
          Object.assign(r, rest);
          if (attempts?.increment) r.attempts += attempts.increment;
          count++;
        }
        return { count };
      }),
    },
    contactConsent: {
      findFirst: jest.fn(async ({ where }: any) =>
        consents
          .filter((c) => c.channel === where.channel && (where.personId ? c.personId === where.personId : (where.address.in ?? [where.address]).includes(c.address)))
          .sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null,
      ),
    },
    conversationMessage: {
      findFirst: jest.fn(async ({ where }: any) => (where.outboxMessageId === 'm-reply' ? { conversationId: 'conv-1' } : null)),
      count: jest.fn(async () => 0),
    },
    conversation: { updateMany: jest.fn(async () => ({ count: 1 })) },
    accessLink: {
      findFirst: jest.fn(async ({ where }: any) => (opts.invitations ?? []).find((i) => i.id === where.id) ?? null),
    },
    ownerStatement: {
      updateMany: jest.fn(async ({ where, data }: any) => {
        const s = statements.find((x) => x.id === where.id && x.status === where.status);
        if (s) Object.assign(s, data);
        return { count: s ? 1 : 0 };
      }),
    },
  };
  const baseClient = {
    tenant: { findMany: jest.fn().mockResolvedValue([{ id: 't-1', name: 'Inmo' }]) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-admin' }]) },
  };
  const { tenantCron, prisma } = makeTenantCron([], { client, baseClient } as any);
  const env = opts.env ?? { MESSAGING_MODE: 'live' };
  const config = new MessagingConfigService({ get: (k: string) => env[k] } as unknown as ConfigService);
  const defaults = { get: jest.fn().mockResolvedValue({ messaging: opts.window ?? { fromHour: 9, untilHour: 20 } }) };
  const attachments = {
    kindFor: jest.fn((key: string): string | undefined => (key === 'receipt' ? 'Receipt' : undefined)),
    resolve: jest.fn().mockResolvedValue({ filename: 'recibo-00000001.pdf', content: Buffer.from('%PDF'), mimeType: 'application/pdf' }),
  };
  const notifications = { createNotification: jest.fn().mockResolvedValue({ id: 'n-1' }) };
  const email = new FakeProvider(MessageChannel.Email);
  const whatsapp = new FakeProvider(MessageChannel.WhatsApp);
  const dispatcher = new OutboxDispatcherService(
    prisma as any,
    tenantCron,
    config,
    defaults as any,
    attachments as any,
    notifications as any,
    [email, whatsapp],
  );
  return { dispatcher, rows, email, whatsapp, attachments, notifications, statements, client };
}

describe('OutboxDispatcherService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('CP-1779 — un mensaje pendiente para una persona eliminada no sale: queda cancelado con el motivo, y los demás siguen', async () => {
    const rows = [message(), message({ id: 'm-2', personId: 'p-2', to: 'otra@example.com', idempotencyKey: 'k2' })];
    const { dispatcher, email, client } = build({ rows, deletedPeople: ['p-1'] });
    const s = await dispatcher.dispatchTenant('t-1', NOON);
    expect(s).toMatchObject({ sent: 1, blocked: 1 });
    expect(rows[0]).toMatchObject({ status: 'Cancelled', statusReason: 'PERSON_DELETED', nextAttemptAt: null });
    expect(email.sent.map((m) => m.to)).toEqual(['otra@example.com']);
    expect(client.person.findMany.mock.calls[0][0].where.id).toEqual({ in: ['p-1', 'p-2'] });
  });

  it('CP-2266 — la respuesta de la bandeja a una persona eliminada se cancela y libera la retención de su consulta', async () => {
    const rows = [message({ id: 'm-reply', templateKey: 'inbox_message', idempotencyKey: 'k-del' })];
    const { dispatcher, client } = build({ rows, deletedPeople: ['p-1'] });
    await dispatcher.dispatchTenant('t-1', NOON);
    expect(rows[0]).toMatchObject({ status: 'Cancelled', statusReason: 'PERSON_DELETED' });
    expect(client.conversation.updateMany).toHaveBeenCalledWith({
      where: { id: 'conv-1', firstResponseAt: null, replyHeldAt: { not: null } },
      data: { replyHeldAt: null },
    });
  });

  describe('modo del ambiente', () => {
    it('off (por defecto): no manda nada y deja el motivo a la vista', async () => {
      const { dispatcher, rows, email } = build({ env: {} });
      const s = await dispatcher.dispatchTenant('t-1', NOON);
      expect(s.held).toBe(1);
      expect(rows[0]).toMatchObject({ status: 'Pending', statusReason: 'MESSAGING_OFF' });
      expect(email.sent).toHaveLength(0);
    });

    it('allowlist: manda a las direcciones de la lista y bloquea el resto', async () => {
      const rows = [message(), message({ id: 'm-2', to: 'otra@example.com', idempotencyKey: 'k2' })];
      const { dispatcher, email } = build({
        env: { MESSAGING_MODE: 'allowlist', MESSAGING_ALLOWLIST: 'iris@example.com' },
        rows,
      });
      const s = await dispatcher.dispatchTenant('t-1', NOON);
      expect(s).toMatchObject({ sent: 1, blocked: 1 });
      expect(email.sent.map((m) => m.to)).toEqual(['iris@example.com']);
      expect(rows[1]).toMatchObject({ status: 'Blocked', statusReason: 'NOT_IN_ALLOWLIST' });
    });

    it('live: manda con el PDF del documento y la clave de idempotencia', async () => {
      const { dispatcher, rows, email, attachments } = build();
      const s = await dispatcher.dispatchTenant('t-1', NOON);
      expect(s.sent).toBe(1);
      expect(attachments.resolve).toHaveBeenCalledWith('Receipt', 'r-1');
      expect(email.sent[0]).toMatchObject({
        to: 'iris@example.com',
        templateKey: 'receipt',
        idempotencyKey: 'Receipt:r-1:Email',
        attachment: { filename: 'recibo-00000001.pdf' },
      });
      expect(rows[0]).toMatchObject({ status: 'Sent', attempts: 1, sentAt: NOON, error: null });
      expect(rows[0].providerMsgId).toMatch(/^fake-email-/);
    });
  });

  it('sin proveedor configurado el mensaje queda pendiente con el motivo y se avisa a la gerencia', async () => {
    const { dispatcher, rows, email, notifications } = build();
    email.configured = false;
    const s = await dispatcher.dispatchTenant('t-1', NOON);
    expect(s.held).toBe(1);
    expect(rows[0]).toMatchObject({ status: 'Pending', statusReason: 'PROVIDER_NOT_CONFIGURED', attempts: 0 });
    expect(rows[0].nextAttemptAt.getTime()).toBeGreaterThan(NOON.getTime());
    expect(notifications.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SystemAlert', entityId: 'provider-Email', userId: 'u-admin' }),
    );
  });

  describe('consentimiento', () => {
    it('WhatsApp sin alta se bloquea; con alta sale', async () => {
      const wa = message({ channel: 'WhatsApp', to: '5493515550101', idempotencyKey: 'k-wa' });
      const blocked = build({ rows: [wa] });
      await blocked.dispatcher.dispatchTenant('t-1', NOON);
      expect(blocked.rows[0]).toMatchObject({ status: 'Blocked', statusReason: 'NO_OPT_IN' });

      const allowed = build({
        rows: [message({ channel: 'WhatsApp', to: '5493515550101', idempotencyKey: 'k-wa' })],
        consents: [{ personId: 'p-1', channel: 'WhatsApp', status: 'OptIn', at: new Date('2026-10-01') }],
      });
      await allowed.dispatcher.dispatchTenant('t-1', NOON);
      expect(allowed.whatsapp.sent).toHaveLength(1);
    });

    it('una baja posterior, aunque sea de la dirección, se respeta', async () => {
      const { dispatcher, rows, email } = build({
        consents: [{ address: 'iris@example.com', channel: 'Email', status: 'OptOut', at: new Date('2026-10-05') }],
      });
      await dispatcher.dispatchTenant('t-1', NOON);
      expect(rows[0]).toMatchObject({ status: 'Blocked', statusReason: 'OPTED_OUT' });
      expect(email.sent).toHaveLength(0);
    });
  });

  describe('horario permitido', () => {
    it('fuera de horario un mensaje a la cartera espera a que abra', async () => {
      const { dispatcher, rows, email } = build();
      const s = await dispatcher.dispatchTenant('t-1', NIGHT);
      expect(s.held).toBe(1);
      expect(rows[0]).toMatchObject({ status: 'Pending', statusReason: 'QUIET_HOURS' });
      expect(rows[0].nextAttemptAt.toISOString()).toBe('2026-11-03T12:00:00.000Z');
      expect(email.sent).toHaveLength(0);
    });

    it('un aviso al personal sale a cualquier hora', async () => {
      const { dispatcher, email } = build({
        rows: [message({ templateKey: 'staff_alert', personId: null, relatedType: 'Notification', relatedId: 'n-1' })],
      });
      await dispatcher.dispatchTenant('t-1', NIGHT);
      expect(email.sent).toHaveLength(1);
    });
  });

  describe('reintentos', () => {
    it('un error transitorio se reintenta con espera creciente', async () => {
      const { dispatcher, rows, email } = build();
      email.failNext('NETWORK: ECONNRESET', true);
      const s = await dispatcher.dispatchTenant('t-1', NOON);
      expect(s.retried).toBe(1);
      expect(rows[0]).toMatchObject({ status: 'Pending', attempts: 1, error: 'NETWORK: ECONNRESET' });
      expect(rows[0].nextAttemptAt.getTime() - NOON.getTime()).toBe(60_000);

      email.failNext('NETWORK: ECONNRESET', true);
      await dispatcher.dispatchTenant('t-1', NOON);
      expect(rows[0].nextAttemptAt.getTime() - NOON.getTime()).toBe(5 * 60_000);
    });

    it('CP-4028 — agotados los intentos queda fallido, borra los secretos y avisa a la gerencia', async () => {
      const { dispatcher, rows, email, notifications } = build({
        rows: [
          message({
            templateKey: 'user_invitation',
            vars: { link: 'https://app.example.com/auth/accept-invitation#t=abc' },
            attempts: MAX_ATTEMPTS - 1,
            relatedType: 'AccessLink',
            relatedId: 'inv-9',
            idempotencyKey: 'AccessLink:inv-9:0123456789abcdef',
          }),
        ],
        invitations: [{ id: 'inv-9', tokenHash: '0123456789abcdef9999', usedAt: null, revokedAt: null, expiresAt: new Date('2026-12-01T00:00:00Z') }],
      });
      email.failNext('application_error: boom', true);
      const s = await dispatcher.dispatchTenant('t-1', NOON);
      expect(s.failed).toBe(1);
      expect(rows[0]).toMatchObject({ status: 'Failed', attempts: MAX_ATTEMPTS, vars: { link: '[oculto]' } });
      expect(notifications.createNotification).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'MessageFailed', entityType: 'MessageOutbox', entityId: 'm-1' }),
      );
    });

    it('un rechazo del proveedor no se reintenta', async () => {
      const { dispatcher, rows, email } = build();
      email.failNext('validation_error: invalid to', false);
      await dispatcher.dispatchTenant('t-1', NOON);
      expect(rows[0]).toMatchObject({ status: 'Failed', attempts: 1, error: 'validation_error: invalid to' });
    });

    it('si el PDF no se puede generar falla sin reintentar', async () => {
      const { dispatcher, rows, attachments, email } = build();
      attachments.resolve.mockRejectedValue(new Error('Receipt not found'));
      await dispatcher.dispatchTenant('t-1', NOON);
      expect(rows[0]).toMatchObject({ status: 'Failed', error: 'ATTACHMENT_UNAVAILABLE: Receipt not found' });
      expect(email.sent).toHaveLength(0);
    });

    it('un mensaje que otra vuelta ya tomó no se manda dos veces', async () => {
      const { dispatcher, rows, email, client } = build();
      client.messageOutbox.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...rows[0] }]);
      rows[0].status = 'Sending';
      const s = await dispatcher.dispatchTenant('t-1', NOON);
      expect(s.held).toBe(1);
      expect(email.sent).toHaveLength(0);
    });

    it('uno que quedó enviándose por un corte pasa a fallido para reintentarlo a mano', async () => {
      const stale = message({ status: 'Sending', updatedAt: new Date(NOON.getTime() - STALE_SENDING_MS - 1) });
      const { dispatcher, rows } = build({ rows: [stale] });
      await dispatcher.dispatchTenant('t-1', NOON);
      expect(rows[0]).toMatchObject({ status: 'Failed' });
      expect(rows[0].error).toMatch(/^INTERRUPTED/);
    });
  });

  it('un estado de cuenta emitido pasa a Enviado cuando el mensaje sale', async () => {
    const { dispatcher, statements, attachments } = build({
      rows: [message({ templateKey: 'owner_statement', relatedType: 'OwnerStatement', relatedId: 's-1', idempotencyKey: 'k-s' })],
    });
    attachments.kindFor.mockReturnValue('OwnerStatement');
    await dispatcher.dispatchTenant('t-1', NOON);
    expect(statements[0]).toMatchObject({ status: 'Enviado', sentAt: NOON });
  });

  it('CP-2197 — la respuesta de una consulta de la bandeja cumple el plazo de primera respuesta recién cuando el mensaje sale', async () => {
    const { dispatcher, client } = build({ rows: [message({ id: 'm-reply', templateKey: 'inbox_message', relatedType: 'Conversation', relatedId: 'conv-1', idempotencyKey: 'k-reply' })] });
    await dispatcher.dispatchTenant('t-1', NOON);
    expect(client.conversation.updateMany).toHaveBeenCalledWith({ where: { id: 'conv-1', firstResponseAt: null, replyHeldAt: { not: null } }, data: { firstResponseAt: NOON, replyHeldAt: null } });
  });

  it('CP-2221 — una respuesta de la bandeja que termina bloqueada deja de estar retenida: su plazo vuelve a vigilarse', async () => {
    const { dispatcher, client } = build({
      env: { MESSAGING_MODE: 'allowlist' },
      rows: [message({ id: 'm-reply', to: 'afuera@example.com', templateKey: 'inbox_message', relatedType: 'Conversation', relatedId: 'conv-1', idempotencyKey: 'k-b' })],
    });
    await dispatcher.dispatchTenant('t-1', NOON);
    expect(client.conversation.updateMany).toHaveBeenCalledWith({
      where: { id: 'conv-1', firstResponseAt: null, replyHeldAt: { not: null } },
      data: { replyHeldAt: null },
    });
    // Bloqueado no es respondido: no se marca la primera respuesta.
    expect(client.conversation.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ firstResponseAt: expect.anything() }) }));
  });

  it('un mensaje que no es una respuesta de la bandeja no toca el plazo de ninguna consulta', async () => {
    const { dispatcher, client } = build();
    await dispatcher.dispatchTenant('t-1', NOON);
    expect(client.conversation.updateMany).not.toHaveBeenCalled();
  });

  it('sin mensajes pendientes no consulta los valores por defecto', async () => {
    const { dispatcher } = build({ rows: [] });
    expect(await dispatcher.dispatchTenant('t-1', NOON)).toEqual({ sent: 0, retried: 0, failed: 0, blocked: 0, expired: 0, held: 0 });
  });

  it('el proceso programado corre en hora de Buenos Aires y no corre en test', async () => {
    const { dispatcher, email } = build();
    const options = Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', OutboxDispatcherService.prototype.handleDispatch);
    expect(options.timeZone).toBe('America/Argentina/Buenos_Aires');
    await dispatcher.handleDispatch();
    expect(email.sent).toHaveLength(0);
  });

  it('fuera de test recorre las inmobiliarias activas', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { dispatcher, email } = build({ rows: [message({ templateKey: 'staff_alert', scheduledAt: new Date(Date.now() - 60_000) })] });
      await dispatcher.handleDispatch();
      expect(email.sent).toHaveLength(1);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
  describe('mensajes viejos retenidos', () => {
    const DAYS_3 = new Date(NOON.getTime() - 3 * 24 * 60 * 60 * 1000);
    const HOUR_1 = new Date(NOON.getTime() - 60 * 60 * 1000);
    const held = (over: Row = {}) => message({ scheduledAt: DAYS_3, firstHeldAt: DAYS_3, statusReason: 'MESSAGING_OFF', ...over });

    it('CP-2237 — al encender el envío sale el reciente y el de hace 3 días pasa a «Expired» sin salir', async () => {
      const { dispatcher, rows, email } = build({
        env: { MESSAGING_MODE: 'live' },
        rows: [
          held({ id: 'viejo', idempotencyKey: 'k-viejo' }),
          held({ id: 'reciente', scheduledAt: HOUR_1, firstHeldAt: HOUR_1, idempotencyKey: 'k-reciente' }),
        ],
      });
      const summary = await dispatcher.dispatchTenant('t-1', NOON);
      expect(summary).toMatchObject({ sent: 1, expired: 1 });
      expect(email.sent.map((m: any) => m.id)).toEqual(['reciente']);
      expect(rows.find((r) => r.id === 'viejo')).toMatchObject({ status: 'Expired', statusReason: 'EXPIRED_WHILE_OFF' });
      expect(rows.find((r) => r.id === 'reciente')).toMatchObject({ status: 'Sent' });
    });

    it('CP-2255 — la marca de la primera retención no se pisa: uno retenido por el envío apagado que luego frena otro motivo sigue venciendo', async () => {
      // Se enciende el envío SIN proveedor configurado: queda retenido por PROVIDER_NOT_CONFIGURED, con la marca de antes.
      const recent = held({ id: 'a', scheduledAt: HOUR_1, firstHeldAt: HOUR_1 });
      const first = build({ env: { MESSAGING_MODE: 'live' }, rows: [recent] });
      first.email.configured = false;
      await first.dispatcher.dispatchTenant('t-1', NOON);
      expect(first.rows[0]).toMatchObject({ status: 'Pending', statusReason: 'PROVIDER_NOT_CONFIGURED' });
      expect(first.rows[0].firstHeldAt).toEqual(HOUR_1);

      // Tres días después se configura el proveedor: no sale, vence.
      const later = new Date(NOON.getTime() + 3 * 24 * 60 * 60 * 1000);
      first.rows[0].nextAttemptAt = null;
      first.email.configured = true;
      const summary = await first.dispatcher.dispatchTenant('t-1', later);
      expect(summary).toMatchObject({ sent: 0, expired: 1 });
      expect(first.email.sent).toHaveLength(0);
      expect(first.rows[0]).toMatchObject({ status: 'Expired', statusReason: 'EXPIRED_HELD' });
    });

    it('CP-2256 — tope general: ningún pendiente retenido por cualquier motivo sale pasado el máximo desde su primera retención', async () => {
      for (const statusReason of ['PROVIDER_NOT_CONFIGURED', 'QUIET_HOURS', null]) {
        const { dispatcher, email, rows } = build({ rows: [held({ statusReason })] });
        expect((await dispatcher.dispatchTenant('t-1', NOON)).expired).toBe(1);
        expect(email.sent).toHaveLength(0);
        expect(rows[0].status).toBe('Expired');
      }
    });

    it('CP-2256 — la primera retención se marca al retener (proveedor, horario, reintento) y no se pisa', async () => {
      const noProvider = build({ rows: [message()] });
      noProvider.email.configured = false;
      await noProvider.dispatcher.dispatchTenant('t-1', NOON);
      expect(noProvider.rows[0].firstHeldAt).toEqual(NOON);
      noProvider.rows[0].nextAttemptAt = null;
      await noProvider.dispatcher.dispatchTenant('t-1', new Date(NOON.getTime() + 60_000));
      expect(noProvider.rows[0].firstHeldAt).toEqual(NOON);
    });

    it('CP-2264 — la regla no depende de la marca: sin marca y sin motivo, de hace 3 días, con el envío activo, no sale', async () => {
      const { dispatcher, email, rows } = build({ rows: [message({ scheduledAt: DAYS_3, statusReason: null, firstHeldAt: null })] });
      expect((await dispatcher.dispatchTenant('t-1', NOON)).expired).toBe(1);
      expect(email.sent).toHaveLength(0);
      expect(rows[0]).toMatchObject({ status: 'Expired', statusReason: 'EXPIRED_HELD' });
    });

    it('CP-2264 — uno marcado «ahora» pero programado hace 3 días no sale (hold() no reinicia el reloj)', async () => {
      const { dispatcher, email, rows } = build({ rows: [message({ scheduledAt: DAYS_3, firstHeldAt: NOON, statusReason: 'QUIET_HOURS' })] });
      expect((await dispatcher.dispatchTenant('t-1', NOON)).expired).toBe(1);
      expect(email.sent).toHaveLength(0);
      expect(rows[0].status).toBe('Expired');
    });

    it('CP-2264 — uno reciente sale, con o sin marca; el motivo del vencido distingue el envío apagado', async () => {
      const recent = build({ rows: [message({ scheduledAt: HOUR_1 }), message({ id: 'm-2', scheduledAt: HOUR_1, firstHeldAt: DAYS_3, statusReason: 'QUIET_HOURS', idempotencyKey: 'k-2' })] });
      expect((await recent.dispatcher.dispatchTenant('t-1', NOON)).sent).toBe(2);
      const off = build({ rows: [held()] });
      await off.dispatcher.dispatchTenant('t-1', NOON);
      expect(off.rows[0].statusReason).toBe('EXPIRED_WHILE_OFF');
    });

    it('CP-2256 — un mensaje programado a futuro cuenta desde su hora programada, no desde su retención', async () => {
      const { dispatcher, email } = build({ rows: [held({ scheduledAt: HOUR_1, statusReason: 'QUIET_HOURS' })] });
      expect((await dispatcher.dispatchTenant('t-1', NOON)).sent).toBe(1);
      expect(email.sent).toHaveLength(1);
    });

    it('con el envío apagado cada pendiente queda marcado con su primera retención', async () => {
      const { dispatcher, rows } = build({ env: {}, rows: [message()] });
      await dispatcher.dispatchTenant('t-1', NOON);
      expect(rows[0]).toMatchObject({ statusReason: 'MESSAGING_OFF', firstHeldAt: NOON });
    });

    it('el máximo es configurable (MESSAGING_MAX_PENDING_HOURS) y vale 24 horas por defecto', async () => {
      const five = new Date(NOON.getTime() - 5 * 60 * 60 * 1000);
      const row = () => held({ id: 'x', scheduledAt: five, firstHeldAt: five });
      const strict = build({ env: { MESSAGING_MODE: 'live', MESSAGING_MAX_PENDING_HOURS: '4' }, rows: [row()] });
      expect((await strict.dispatcher.dispatchTenant('t-1', NOON)).expired).toBe(1);
      const lenient = build({ env: { MESSAGING_MODE: 'live' }, rows: [row()] });
      expect((await lenient.dispatcher.dispatchTenant('t-1', NOON)).sent).toBe(1);
      const invalid = build({ env: { MESSAGING_MODE: 'live', MESSAGING_MAX_PENDING_HOURS: 'nada' }, rows: [row()] });
      expect((await invalid.dispatcher.dispatchTenant('t-1', NOON)).sent).toBe(1);
    });

    it('CP-2264 — la invitación vieja (enlace de un solo uso) sale: es la única excepción', async () => {
      // Su enlace sigue sirviendo (CP-3656): la invitación está abierta y el mensaje es el de su último token.
      const { dispatcher, email } = build({
        rows: [
          held({
            templateKey: 'user_invitation',
            vars: { name: 'Ana', agency: 'Inmo', link: 'https://x/y' },
            relatedType: 'AccessLink',
            relatedId: 'inv-old',
            idempotencyKey: 'AccessLink:inv-old:fedcba9876543210',
          }),
        ],
        invitations: [{ id: 'inv-old', tokenHash: 'fedcba9876543210aaaa', usedAt: null, revokedAt: null, expiresAt: new Date('2026-11-05T00:00:00Z') }],
      });
      const summary = await dispatcher.dispatchTenant('t-1', NOON);
      expect(summary.expired).toBe(0);
      expect(email.sent).toHaveLength(1);
    });

    it('CP-2238 — al vencer una respuesta de la bandeja se libera la retención de su consulta y no cumple el plazo', async () => {
      const { dispatcher, client, rows } = build({ rows: [held({ id: 'm-reply', templateKey: 'inbox_message', idempotencyKey: 'k-r' })] });
      await dispatcher.dispatchTenant('t-1', NOON);
      expect(rows[0].status).toBe('Expired');
      expect(client.conversation.updateMany).toHaveBeenCalledWith({
        where: { id: 'conv-1', firstResponseAt: null, replyHeldAt: { not: null } },
        data: { replyHeldAt: null },
      });
    });
  });
});

describe('clave del aviso de mensajes vencidos (DEF-561, CP-3083)', () => {
  it('CP-3083: a las 22:30 de Buenos Aires la clave lleva el día de Buenos Aires (2 de noviembre) y no el 3 de UTC', async () => {
    const viejo = new Date(NIGHT.getTime() - 3 * 24 * 60 * 60 * 1000);
    const { dispatcher, notifications } = build({
      rows: [message({ scheduledAt: viejo, firstHeldAt: viejo, statusReason: 'MESSAGING_OFF', idempotencyKey: 'k-viejo' })],
    });
    const summary = await dispatcher.dispatchTenant('t-1', NIGHT);
    expect(summary.expired).toBe(1);
    expect(notifications.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SystemAlert', entityId: 'expired-2026-11-02' }),
    );
  });

  describe('invitaciones del equipo: correo transaccional (CP-3656)', () => {
    const invitation = (over: Row = {}) => ({
      id: 'inv-1',
      tokenHash: 'abcdef0123456789ffff',
      usedAt: null,
      revokedAt: null,
      expiresAt: new Date('2026-11-09T00:00:00Z'),
      ...over,
    });
    const invite = (over: Row = {}) =>
      message({
        id: 'm-inv',
        personId: null,
        to: 'nueva@example.com',
        templateKey: 'user_invitation',
        vars: { link: 'https://app.example/auth/accept-invitation#t=tok' },
        relatedType: 'AccessLink',
        relatedId: 'inv-1',
        idempotencyKey: 'AccessLink:inv-1:abcdef0123456789',
        ...over,
      });

    it('CP-3656 y CP-4028 — con el envío apagado la invitación sale igual (y borra su enlace de la bandeja) y todo lo demás queda retenido', async () => {
      const rows = [message(), invite()];
      const { dispatcher, email } = build({ rows, env: { MESSAGING_MODE: 'off' }, invitations: [invitation()] });
      const s = await dispatcher.dispatchTenant('t-1', NOON);
      expect(email.sent.map((m) => m.templateKey)).toEqual(['user_invitation']);
      expect(rows[1]).toMatchObject({ status: 'Sent', vars: { link: '[oculto]' } });
      expect(rows[0]).toMatchObject({ status: 'Pending', statusReason: 'MESSAGING_OFF' });
      expect(s).toMatchObject({ sent: 1, held: 1 });
    });

    it('CP-3656 — en lista permitida y fuera de horario la invitación sale aunque el correo no esté en la lista', async () => {
      const rows = [invite()];
      const { dispatcher, email } = build({ rows, env: { MESSAGING_MODE: 'allowlist', MESSAGING_ALLOWLIST: 'otro@example.com' }, invitations: [invitation()] });
      await dispatcher.dispatchTenant('t-1', NIGHT);
      expect(email.sent).toHaveLength(1);
    });

    it('CP-3656 — una invitación revocada, aceptada, vencida o cuyo token cambió no sale: el mensaje se cancela y se borra el enlace', async () => {
      for (const inv of [
        invitation({ revokedAt: new Date('2026-11-01T00:00:00Z') }),
        invitation({ usedAt: new Date('2026-11-01T00:00:00Z') }),
        invitation({ expiresAt: new Date('2026-11-01T00:00:00Z') }),
        invitation({ tokenHash: '9999990123456789ffff' }),
        null,
      ]) {
        const rows = [invite()];
        const { dispatcher, email } = build({ rows, env: { MESSAGING_MODE: 'off' }, invitations: inv ? [inv] : [] });
        await dispatcher.dispatchTenant('t-1', NOON);
        expect(email.sent).toHaveLength(0);
        expect(rows[0]).toMatchObject({ status: 'Cancelled', statusReason: 'LINK_NO_LONGER_VALID' });
        expect(rows[0].vars).toEqual({ link: '[oculto]' });
      }
    });
  });
});
