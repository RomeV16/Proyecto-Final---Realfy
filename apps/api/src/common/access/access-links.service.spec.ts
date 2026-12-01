import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { AccessLinksService, DEFAULT_DAILY_SENDS_PER_TENANT, MAX_SENDS_PER_LINK, maskEmail } from './access-links.service';
import { hashToken } from '../auth/one-time-token';

const GOOD = { password: 'ClaveSegura123', firstName: 'Nuria', lastName: 'Prueba' };

function build(opts: { mailConfigured?: boolean; enqueueFails?: boolean; env?: Record<string, string> } = {}) {
  const rows: any[] = [];
  const accessLink = {
    findFirst: jest.fn(async ({ where }: any) => rows.find((r) => (!where.id || r.id === where.id) && (!where.email || r.email === where.email) && r.usedAt === null && r.revokedAt === null) ?? null),
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn(async ({ where }: any) => rows.find((r) => r.tokenHash === where.tokenHash || r.id === where.id) ?? null),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: 'al-1', usedAt: null, revokedAt: null, sendCount: 0, ...data };
      rows.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id), data)),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const ids: string[] = where.id?.in ?? [where.id];
      const hit = rows.filter(
        (r) => ids.includes(r.id) && r.usedAt === null && r.revokedAt === null && (!where.tokenHash || r.tokenHash === where.tokenHash),
      );
      for (const row of hit) Object.assign(row, data);
      return { count: hit.length };
    }),
  };
  const messageOutbox = { updateMany: jest.fn().mockResolvedValue({ count: 0 }), count: jest.fn().mockResolvedValue(0) };
  const client = { accessLink, messageOutbox };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    accessLink: {
      updateMany: jest.fn(async (args: any) => (args.where.id && args.where.id.not === undefined ? accessLink.updateMany(args) : { count: 0 })),
      findUnique: jest.fn(async (args: any) => accessLink.findUnique(args)),
      update: jest.fn(async (args: any) => accessLink.update(args)),
    },
    user: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: any) => ({ id: 'u-1', ...data })),
    },
  };
  const baseClient = {
    accessLink,
    messageOutbox,
    tenant: { findUnique: jest.fn().mockResolvedValue({ name: 'Inmobiliaria Sur' }) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const config: any = { get: (k: string) => (k === 'WEB_BASE_URL' ? 'https://app.example.com' : opts.env?.[k]) };
  const email: any = { isConfigured: jest.fn().mockReturnValue(opts.mailConfigured ?? true) };
  const outbox: any = {
    enqueueTransactional: opts.enqueueFails
      ? jest.fn().mockRejectedValue(new Error('NO_CONTACT_ADDRESS'))
      : jest.fn().mockResolvedValue({ id: 'm', status: 'Pending', statusReason: null, created: true }),
  };
  const service = new AccessLinksService({ client, baseClient } as any, config, email, outbox);
  return { service, rows, accessLink, client, baseClient, tx, outbox, email, messageOutbox };
}

const staff = { tenantId: 't1', actorId: 'me', email: 'Nueva@Ejemplo.com', roles: ['Ventas'] as any };

describe('AccessLinksService', () => {
  describe('issueStaff', () => {
    it('CP-4010 — guarda solo el hash SHA-256, el correo en minúsculas y arma el enlace con el token en el fragmento', async () => {
      const { service, accessLink } = build();
      const issued = await service.issueStaff(staff);
      const data = accessLink.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ tenantId: 't1', purpose: 'StaffInvitation', email: 'nueva@ejemplo.com', roles: ['Ventas'], createdById: 'me' });
      expect(data.tokenHash).toBe(hashToken(issued.token));
      expect(data.tokenHash).not.toBe(issued.token);
      expect(issued.url).toBe(`https://app.example.com/activar#t=${encodeURIComponent(issued.token)}`);
      expect(issued.url).not.toContain('?token=');
      expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86400000);
    });

    it('CP-4011 — una vigente es un conflicto; una vencida se reutiliza rotando el token y con los roles nuevos', async () => {
      const { service, rows, accessLink } = build();
      await service.issueStaff(staff);
      await expect(service.issueStaff(staff)).rejects.toMatchObject({ response: { error: 'INVITATION_ALREADY_PENDING' } });
      rows[0].expiresAt = new Date('2020-01-01');
      const before = rows[0].tokenHash;
      const again = await service.issueStaff({ ...staff, roles: ['Gerente'] as any });
      expect(accessLink.create).toHaveBeenCalledTimes(1);
      expect(rows[0].tokenHash).not.toBe(before);
      expect(rows[0].tokenHash).toBe(hashToken(again.token));
      expect(rows[0].roles).toEqual(['Gerente']);
    });

    it('CP-4011 — dos pedidos a la vez: la violación del índice único parcial responde 409', async () => {
      const { service, accessLink } = build();
      accessLink.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
      await expect(service.issueStaff(staff)).rejects.toMatchObject({ status: 409 });
    });
  });

  describe('rotate y revoke', () => {
    it('CP-4012 — rotar cambia el hash, renueva el plazo y cancela el correo que no salió (borra su enlace)', async () => {
      const { service, rows, messageOutbox } = build();
      const first = await service.issueStaff(staff);
      const second = await service.rotate('al-1');
      expect(rows[0].tokenHash).toBe(hashToken(second.token));
      expect(hashToken(first.token)).not.toBe(rows[0].tokenHash);
      expect(messageOutbox.updateMany).toHaveBeenCalledWith({
        where: { relatedType: 'AccessLink', relatedId: 'al-1', status: { in: ['Pending', 'Blocked'] } },
        data: { status: 'Cancelled', statusReason: 'LINK_ROTATED', nextAttemptAt: null, vars: {} },
      });
    });

    it('CP-4012 — rotar o revocar una usada, revocada o ajena responde 404', async () => {
      const { service, rows } = build();
      await expect(service.rotate('nada')).rejects.toMatchObject({ response: { error: 'INVITATION_NOT_FOUND' } });
      await service.issueStaff(staff);
      rows[0].usedAt = new Date();
      await expect(service.rotate('al-1')).rejects.toMatchObject({ status: 404 });
      await expect(service.revoke('al-1', 'me')).rejects.toMatchObject({ status: 404 });
    });

    it('CP-4013 — revocar marca quién y cuándo, y cancela el correo pendiente', async () => {
      const { service, rows, messageOutbox } = build();
      await service.issueStaff(staff);
      await service.revoke('al-1', 'admin-2');
      expect(rows[0]).toMatchObject({ revokedById: 'admin-2', revokedAt: expect.any(Date) });
      expect(messageOutbox.updateMany.mock.calls[0][0].data).toMatchObject({ statusReason: 'INVITATION_REVOKED', vars: {} });
    });
  });

  describe('send (transaccional)', () => {
    it('CP-4014 — encola por la puerta transaccional con una clave por token y cuenta el envío', async () => {
      const { service, outbox, accessLink } = build();
      const issued = await service.issueStaff(staff);
      await expect(service.send(issued, 'me')).resolves.toBe(true);
      const [, input] = outbox.enqueueTransactional.mock.calls[0];
      expect(input).toMatchObject({
        channel: 'Email',
        templateKey: 'user_invitation',
        to: 'nueva@ejemplo.com',
        relatedType: 'AccessLink',
        relatedId: 'al-1',
        vars: { link: issued.url },
      });
      expect(input.idempotencyKey).toBe(`AccessLink:al-1:${hashToken(issued.token).slice(0, 16)}`);
      expect(accessLink.update).toHaveBeenCalledWith({ where: { id: 'al-1' }, data: { sendCount: { increment: 1 }, lastSentAt: expect.any(Date) } });
    });

    it('CP-4014 — sin servicio de correo no encola, y un fallo al encolar no hace fallar la operación', async () => {
      const off = build({ mailConfigured: false });
      const issued = await off.service.issueStaff(staff);
      await expect(off.service.send(issued, 'me')).resolves.toBe(false);
      expect(off.outbox.enqueueTransactional).not.toHaveBeenCalled();

      const bad = build({ enqueueFails: true });
      const issued2 = await bad.service.issueStaff(staff);
      await expect(bad.service.send(issued2, 'me')).resolves.toBe(false);
    });
  });

  describe('inspect', () => {
    it('CP-4017 — dice la inmobiliaria y el correo tapado, sin gastar el enlace', async () => {
      const { service, rows } = build();
      const issued = await service.issueStaff(staff);
      await expect(service.inspect(issued.token)).resolves.toEqual({
        purpose: 'StaffInvitation',
        agencyName: 'Inmobiliaria Sur',
        emailMasked: 'n***@ejemplo.com',
        needsName: true,
      });
      expect(rows[0].usedAt).toBeNull();
    });

    it('CP-4018 — distingue inexistente o revocado (inválido), usado y vencido', async () => {
      const { service, rows } = build();
      const issued = await service.issueStaff(staff);
      await expect(service.inspect('otro')).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      await expect(service.inspect(undefined)).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      rows[0].expiresAt = new Date('2020-01-01');
      await expect(service.inspect(issued.token)).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_EXPIRED' } });
      rows[0].usedAt = new Date();
      await expect(service.inspect(issued.token)).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_USED' } });
      rows[0].usedAt = null;
      rows[0].revokedAt = new Date();
      await expect(service.inspect(issued.token)).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
    });

    it('maskEmail tapa el medio y no revela nada de un valor raro', () => {
      expect(maskEmail('ana@x.com')).toBe('a***@x.com');
      expect(maskEmail('sin-arroba')).toBe('***');
    });
  });

  describe('topes de envío', () => {
    it('CP-4125 — un enlace enviado MAX_SENDS_PER_LINK veces no se reenvía más (429 ACCESS_LINK_SEND_LIMIT)', async () => {
      const { service, rows } = build();
      const issued = await service.issueStaff(staff);
      rows[0].sendCount = MAX_SENDS_PER_LINK - 1;
      await service.rotate(issued.link.id, { forSend: true });
      rows[0].sendCount = MAX_SENDS_PER_LINK;
      await expect(service.rotate(issued.link.id, { forSend: true })).rejects.toMatchObject({ status: 429, response: { error: 'ACCESS_LINK_SEND_LIMIT' } });
      // «Copiar enlace» no manda correo: no cuenta contra el tope.
      await service.rotate(issued.link.id);
    });

    it('CP-4126 — la inmobiliaria con su tope diario de correos no invita ni reenvía (429 ACCESS_DAILY_SEND_LIMIT); el tope se configura', async () => {
      const { service, messageOutbox, accessLink } = build();
      messageOutbox.count.mockResolvedValue(DEFAULT_DAILY_SENDS_PER_TENANT - 1);
      await service.issueStaff(staff, { forSend: true });
      messageOutbox.count.mockResolvedValue(DEFAULT_DAILY_SENDS_PER_TENANT);
      await expect(service.issueStaff({ ...staff, email: 'otra@ejemplo.com' }, { forSend: true })).rejects.toMatchObject({
        status: 429,
        response: { error: 'ACCESS_DAILY_SEND_LIMIT' },
      });
      expect(accessLink.create).toHaveBeenCalledTimes(1);
      const where = messageOutbox.count.mock.calls[0][0].where;
      expect(where).toMatchObject({ templateKey: 'user_invitation', relatedType: 'AccessLink' });
      expect(where.createdAt.gte.getTime()).toBeGreaterThan(Date.now() - 25 * 3600_000);

      const small = build({ env: { ACCESS_LINK_DAILY_SEND_LIMIT: '3' } });
      small.messageOutbox.count.mockResolvedValue(3);
      await expect(small.service.assertCanSend()).rejects.toMatchObject({ response: { error: 'ACCESS_DAILY_SEND_LIMIT' } });
      small.messageOutbox.count.mockResolvedValue(2);
      await expect(small.service.assertCanSend()).resolves.toBeUndefined();
    });

    it('CP-4131 — revocar lo que invitó un usuario dado de baja: revoca los abiertos que creó y cancela sus correos', async () => {
      const { service, rows, accessLink, messageOutbox } = build();
      const issued = await service.issueStaff(staff);
      accessLink.findMany.mockResolvedValueOnce([{ id: issued.link.id }]);
      expect(await service.revokeOpenCreatedBy('me', 'admin-2')).toBe(1);
      expect(accessLink.findMany.mock.calls[0][0].where).toMatchObject({ createdById: 'me', usedAt: null, revokedAt: null });
      expect(rows[0]).toMatchObject({ revokedById: 'admin-2' });
      expect(rows[0].revokedAt).toBeInstanceOf(Date);
      expect(messageOutbox.updateMany).toHaveBeenCalled();
      expect(await service.revokeOpenCreatedBy('me', 'admin-2')).toBe(0);
    });
  });

  describe('completeStaff', () => {
    it('CP-4019 — crea el usuario con los roles de la invitación y el correo en minúsculas, reclamando el enlace una vez', async () => {
      const { service, rows, tx } = build();
      const issued = await service.issueStaff(staff);
      const user = await service.completeStaff({ token: issued.token, ...GOOD });
      expect(user).toMatchObject({ id: 'u-1', email: 'nueva@ejemplo.com', roles: ['Ventas'], tenantId: 't1' });
      expect(tx.user.create.mock.calls[0][0].data.passwordHash).not.toBe(GOOD.password);
      expect(rows[0].usedAt).toBeInstanceOf(Date);
      // El cerrojo por correo va antes de reclamar.
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.accessLink.updateMany.mock.invocationCallOrder[0]);
      expect(tx.$queryRaw.mock.calls[0][0].values).toEqual(['realfy:email:nueva@ejemplo.com']);
      // CP-4129 — no vence ninguna otra invitación (de esta ni de otra inmobiliaria): el control de correo ocupado alcanza.
      expect(tx.accessLink.updateMany.mock.calls.every(([a]: any) => a.where.email === undefined)).toBe(true);
    });

    it('CP-4130 — el reclamo exige el token vigente: uno rotado mientras se calculaba el hash no crea la cuenta', async () => {
      const { service, rows, accessLink, tx } = build();
      const issued = await service.issueStaff(staff);
      accessLink.findUnique.mockResolvedValueOnce({ ...rows[0] });
      rows[0].tokenHash = 'rotado-por-el-admin';
      await expect(service.completeStaff({ token: issued.token, ...GOOD })).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      expect(tx.accessLink.updateMany.mock.calls[0][0].where).toMatchObject({ tokenHash: hashToken(issued.token) });
      expect(tx.user.create).not.toHaveBeenCalled();
      expect(rows[0].usedAt).toBeNull();
    });

    it('CP-4020 — el reclamo es atómico: si otro pedido gastó el enlace entre la lectura y la escritura, no se crea usuario', async () => {
      const { service, rows, accessLink, tx } = build();
      const issued = await service.issueStaff(staff);
      // La lectura por hash ve el enlace libre; cuando llega la escritura condicionada ya lo gastó otro pedido.
      accessLink.findUnique.mockResolvedValueOnce({ ...rows[0] });
      rows[0].usedAt = new Date();
      await expect(service.completeStaff({ token: issued.token, ...GOOD })).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_USED' } });
      expect(tx.user.create).not.toHaveBeenCalled();
      // Una segunda vez, ya con la fila usada, ni siquiera entra a la transacción.
      await expect(service.completeStaff({ token: issued.token, ...GOOD })).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_USED' } });
    });

    it('CP-4021 — con el correo ya registrado (en esta o en otra inmobiliaria) responde EMAIL_IN_USE y no crea nada', async () => {
      const { service, tx } = build();
      const issued = await service.issueStaff(staff);
      tx.user.findFirst.mockResolvedValue({ id: 'otra-cuenta' });
      await expect(service.completeStaff({ token: issued.token, ...GOOD })).rejects.toMatchObject({ status: 409, response: { error: 'EMAIL_IN_USE' } });
      expect(tx.user.create).not.toHaveBeenCalled();
      expect(tx.user.findFirst.mock.calls[0][0].where).toEqual({ email: { equals: 'nueva@ejemplo.com', mode: 'insensitive' } });
    });

    it('CP-4128 — al responder EMAIL_IN_USE el enlace queda revocado (no se puede probar otro correo gratis) y se cancela su correo', async () => {
      const { service, rows, tx, messageOutbox } = build();
      const issued = await service.issueStaff(staff);
      // La transacción se revierte al fallar: el reclamo (`usedAt`) no queda.
      tx.user.findFirst.mockImplementationOnce(async () => {
        rows[0].usedAt = null;
        return { id: 'otra-cuenta' };
      });
      await expect(service.completeStaff({ token: issued.token, ...GOOD })).rejects.toMatchObject({ status: 409 });
      expect(rows[0].revokedAt).toBeInstanceOf(Date);
      expect(messageOutbox.updateMany).toHaveBeenCalled();
      await expect(service.completeStaff({ token: issued.token, ...GOOD })).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
    });

    it('CP-4022 — exige contraseña válida y nombre; un enlace inválido, usado o vencido no llega a crear nada', async () => {
      const { service, rows, tx } = build();
      const issued = await service.issueStaff(staff);
      await expect(service.completeStaff({ token: issued.token, password: 'corta', firstName: 'N', lastName: 'U' })).rejects.toMatchObject({ status: 400 });
      await expect(service.completeStaff({ token: issued.token, password: GOOD.password })).rejects.toMatchObject({ response: { error: 'VALIDATION_ERROR' } });
      await expect(service.completeStaff({ token: 'otro', ...GOOD })).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_INVALID' } });
      rows[0].expiresAt = new Date('2020-01-01');
      await expect(service.completeStaff({ token: issued.token, ...GOOD })).rejects.toMatchObject({ response: { error: 'ACCESS_LINK_EXPIRED' } });
      expect(tx.user.create).not.toHaveBeenCalled();
    });
  });

  describe('registros', () => {
    // Lo interpolado en un registro puede ser el id (`link.id`), nunca el token, su hash, el enlace ni la URL.
    const SECRET = /\$\{\s*(?:[\w.]*\.)?(?:token|tokenHash|url|link|issued)\s*\}/;

    it('CP-4031 — ningún `logger.*` del servicio nombra el token ni el enlace', () => {
      const source = readFileSync(join(__dirname, 'access-links.service.ts'), 'utf8');
      const calls = source.match(/this\.logger\.\w+\([^;]*\);/g) ?? [];
      expect(calls.length).toBeGreaterThan(3);
      for (const call of calls) {
        // El texto fijo puede decir "Access link"; las variables interpoladas no pueden ser el token ni la URL.
        for (const part of call.match(/\$\{[^}]*\}/g) ?? []) expect(part).not.toMatch(SECRET);
      }
    });

    it('CP-4031 — recorrer emitir, rotar, enviar, revocar y activar (también con fallos) no imprime el token', async () => {
      const spies = (['log', 'error', 'warn', 'debug', 'verbose'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation());
      try {
        const bad = build({ enqueueFails: true });
        const issued = await bad.service.issueStaff(staff);
        await bad.service.send(issued, 'me');
        const rotated = await bad.service.rotate('al-1');
        await bad.service.inspect(rotated.token).catch(() => undefined);
        await bad.service.completeStaff({ token: rotated.token, ...GOOD }).catch(() => undefined);
        await bad.service.completeStaff({ token: rotated.token, ...GOOD }).catch(() => undefined);
        const again = build();
        await again.service.issueStaff(staff);
        await again.service.revoke('al-1', 'me');
        const printed = spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' '))).join('\n');
        expect(printed.length).toBeGreaterThan(0);
        for (const secret of [issued.token, rotated.token, hashToken(issued.token), hashToken(rotated.token), rotated.url]) {
          expect(printed).not.toContain(secret);
        }
      } finally {
        spies.forEach((s) => s.mockRestore());
      }
    });
  });
});
