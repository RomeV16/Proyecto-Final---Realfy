import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { AccessLinksService, DEFAULT_DAILY_SENDS_PER_TENANT, MAX_SENDS_PER_LINK, maskEmail } from './access-links.service';
import { hashToken } from '../auth/one-time-token';

const GOOD = { password: 'ClaveSegura123', firstName: 'Nuria', lastName: 'Prueba' };

function build(opts: { mailConfigured?: boolean; enqueueFails?: boolean; env?: Record<string, string>; tenantAgeDays?: number } = {}) {
  const rows: any[] = [];
  const sends: any[] = [];
  const accessLinkSend = {
    count: jest.fn(async ({ where }: any) => sends.filter((x) => (!where.tenantId || x.tenantId === where.tenantId) && (!where.kind || x.kind === where.kind) && x.createdAt >= where.createdAt.gte).length),
    create: jest.fn(async ({ data }: any) => {
      sends.push({ kind: 'invite', ...data, createdAt: new Date() });
    }),
  };
  const accessLink = {
    findFirst: jest.fn(async ({ where }: any) => rows.find((r) => (!where.id || r.id === where.id) && (!where.email || r.email === where.email) && r.usedAt === null && r.revokedAt === null) ?? null),
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn(async ({ where }: any) => rows.find((r) => r.tokenHash === where.tokenHash || r.id === where.id) ?? null),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: 'al-1', usedAt: null, revokedAt: null, sendCount: 0, ...data };
      rows.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const row = rows.find((r) => r.id === where.id);
      const { sendCount, ...rest } = data;
      Object.assign(row, rest);
      if (sendCount?.increment) row.sendCount += sendCount.increment;
      return row;
    }),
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
    accessLinkSend,
    tenant: { findUnique: jest.fn().mockResolvedValue({ createdAt: new Date(Date.now() - (opts.tenantAgeDays ?? 365) * 86400000) }) },
    accessLink: {
      updateMany: jest.fn(async (args: any) => (args.where.id && args.where.id.not === undefined ? accessLink.updateMany(args) : { count: 0 })),
      findUnique: jest.fn(async (args: any) => accessLink.findUnique(args)),
      update: jest.fn(async (args: any) => accessLink.update(args)),
    },
    user: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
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
  const portalAccess: any = { accessFor: jest.fn().mockResolvedValue({ inquilino: true, titular: false }), portalName: jest.fn().mockReturnValue('portal de inquilinos') };
  const service = new AccessLinksService({ client, baseClient } as any, config, email, outbox, portalAccess, { record: jest.fn() } as any, { getTenantId: () => 't1', setTenantId: jest.fn() } as any);
  return { service, rows, sends, accessLinkSend, accessLink, client, baseClient, tx, outbox, email, messageOutbox };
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
      const { service, outbox } = build();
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
      expect(rows[0].sendCount).toBe(MAX_SENDS_PER_LINK);
      await expect(service.rotate(issued.link.id, { forSend: true })).rejects.toMatchObject({ status: 429, response: { error: 'ACCESS_LINK_SEND_LIMIT' } });
      // «Copiar enlace» no manda correo: no cuenta contra el tope.
      await service.rotate(issued.link.id);
    });

    it('CP-4126 — la inmobiliaria con su tope diario de correos no invita ni reenvía (429 ACCESS_DAILY_SEND_LIMIT); el tope se configura', async () => {
      const { service, accessLink, accessLinkSend, sends } = build();
      for (let i = 0; i < DEFAULT_DAILY_SENDS_PER_TENANT - 1; i++) sends.push({ tenantId: 't1', kind: 'invite', createdAt: new Date() });
      await service.issueStaff(staff, { forSend: true });
      await expect(service.issueStaff({ ...staff, email: 'otra@ejemplo.com' }, { forSend: true })).rejects.toMatchObject({
        status: 429,
        response: { error: 'ACCESS_DAILY_SEND_LIMIT' },
      });
      expect(accessLink.create).toHaveBeenCalledTimes(1);
      const where = accessLinkSend.count.mock.calls[0][0].where;
      expect(where.createdAt.gte.getTime()).toBeGreaterThan(Date.now() - 25 * 3600_000);
      // Los envíos de otra inmobiliaria o de hace más de 24 horas no cuentan para esta.
      const small = build({ env: { ACCESS_LINK_DAILY_SEND_LIMIT: '3' } });
      small.sends.push(
        { tenantId: 't1', kind: 'invite', createdAt: new Date() },
        { tenantId: 't1', kind: 'invite', createdAt: new Date() },
        { tenantId: 't2', kind: 'invite', createdAt: new Date() },
        { tenantId: 't1', kind: 'invite', createdAt: new Date(Date.now() - 25 * 3600_000) },
      );
      await expect(small.service.assertCanSend('t1')).resolves.toBeUndefined();
      await expect(small.service.assertCanSend('t1')).rejects.toMatchObject({ response: { error: 'ACCESS_DAILY_SEND_LIMIT' } });
    });

    it('CP-4141 — tope global: todas las inmobiliarias juntas no pasan ACCESS_LINK_GLOBAL_DAILY_CAP (300 por defecto) en 24 horas (429 ACCESS_GLOBAL_SEND_LIMIT)', async () => {
      const { service, sends } = build();
      for (let i = 0; i < 299; i++) sends.push({ tenantId: `t${i}`, kind: 'invite', createdAt: new Date() });
      await expect(service.assertCanSend('t-vieja')).resolves.toBeUndefined();
      await expect(service.assertCanSend('t-otra')).rejects.toMatchObject({ status: 429, response: { error: 'ACCESS_GLOBAL_SEND_LIMIT' } });
      const small = build({ env: { ACCESS_LINK_GLOBAL_DAILY_CAP: '2' } });
      await small.service.assertCanSend('a');
      await small.service.assertCanSend('b');
      await expect(small.service.assertCanSend('c')).rejects.toMatchObject({ response: { error: 'ACCESS_GLOBAL_SEND_LIMIT' } });
      expect(small.sends).toHaveLength(2);
    });

    it('CP-4472 — los pedidos públicos de contraseña nueva tienen topes propios (30 por inmobiliaria, 200 globales) y no gastan los de las invitaciones', async () => {
      const { service, sends } = build();
      for (let i = 0; i < 30; i++) await service.assertCanSend('t1', null, 'reset');
      await expect(service.assertCanSend('t1', null, 'reset')).rejects.toMatchObject({ response: { error: 'ACCESS_DAILY_SEND_LIMIT' } });
      // Con el presupuesto de restablecimientos agotado, la inmobiliaria sigue invitando.
      await expect(service.assertCanSend('t1')).resolves.toBeUndefined();
      expect(sends.filter((x) => x.kind === 'reset')).toHaveLength(30);
      const small = build({ env: { ACCESS_LINK_RESET_GLOBAL_DAILY_CAP: '2' } });
      await small.service.assertCanSend('a', null, 'reset');
      await small.service.assertCanSend('b', null, 'reset');
      await expect(small.service.assertCanSend('c', null, 'reset')).rejects.toMatchObject({ response: { error: 'ACCESS_GLOBAL_SEND_LIMIT' } });
      await expect(small.service.assertCanSend('c')).resolves.toBeUndefined();
      const tenantCap = build({ env: { ACCESS_LINK_RESET_TENANT_DAILY_CAP: '1' } });
      await tenantCap.service.assertCanSend('t1', null, 'reset');
      await expect(tenantCap.service.assertCanSend('t1', null, 'reset')).rejects.toMatchObject({ response: { error: 'ACCESS_DAILY_SEND_LIMIT' } });
    });

    it('CP-4142 — una inmobiliaria creada hace menos de 7 días tiene 10 por día (ACCESS_LINK_NEW_AGENCY_DAILY_CAP) y una más vieja 50', async () => {
      const nueva = build({ tenantAgeDays: 1 });
      for (let i = 0; i < 10; i++) await nueva.service.assertCanSend('t1');
      await expect(nueva.service.assertCanSend('t1')).rejects.toMatchObject({ response: { error: 'ACCESS_DAILY_SEND_LIMIT' } });
      const custom = build({ tenantAgeDays: 1, env: { ACCESS_LINK_NEW_AGENCY_DAILY_CAP: '2' } });
      await custom.service.assertCanSend('t1');
      await custom.service.assertCanSend('t1');
      await expect(custom.service.assertCanSend('t1')).rejects.toMatchObject({ response: { error: 'ACCESS_DAILY_SEND_LIMIT' } });
      const vieja = build({ tenantAgeDays: 8 });
      for (let i = 0; i < 11; i++) await vieja.service.assertCanSend('t1');
    });

    it('CP-4143 — el conteo sale de los envíos anotados, no de la bandeja: con y sin servicio de correo cuenta igual', async () => {
      const off = build({ mailConfigured: false });
      const issued = await off.service.issueStaff(staff, { forSend: true });
      await expect(off.service.send(issued, 'me')).resolves.toBe(false);
      expect(off.sends).toHaveLength(1);
      expect(off.rows[0].sendCount).toBe(1);
      await off.service.rotate(issued.link.id, { forSend: true });
      expect(off.sends).toHaveLength(2);
      expect(off.rows[0].sendCount).toBe(2);
      expect(off.messageOutbox.count).not.toHaveBeenCalled();
    });

    it('CP-4144 — comprobar y anotar va en una transacción con el cerrojo global primero y el de la inmobiliaria después', async () => {
      const { service, tx, baseClient } = build();
      await service.assertCanSend('t1');
      expect(baseClient.$transaction).toHaveBeenCalledTimes(1);
      const keys = tx.$queryRaw.mock.calls.map((c: any[]) => c[0].values[0]);
      expect(keys).toEqual(['realfy:access-link-send:global', 'realfy:access-link-send:t1']);
      expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(tx.accessLinkSend.create.mock.invocationCallOrder[0]);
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

    it('CP-4570 — un enlace copiado a mano (nunca salió por correo a esa dirección) crea la cuenta pendiente de verificar', async () => {
      const { service, tx } = build();
      const issued = await service.issueStaff(staff);
      const user = await service.completeStaff({ token: issued.token, ...GOOD });
      expect(tx.user.create.mock.calls[0][0].data).toMatchObject({ emailVerificationPending: true, emailVerifiedAt: null });
      expect(user.emailVerificationPending).toBe(true);
    });

    it('CP-4570 — un enlace que salió por correo a esa dirección prueba el correo: la cuenta nace verificada', async () => {
      const { service, tx, rows } = build();
      const issued = await service.issueStaff(staff, { forSend: true });
      expect(await service.send(issued, 'me')).toBe(true);
      expect(rows[0].deliveredToEmail).toBe('nueva@ejemplo.com');
      const user = await service.completeStaff({ token: issued.token, ...GOOD });
      expect(tx.user.create.mock.calls[0][0].data).toMatchObject({ emailVerificationPending: false, emailVerifiedAt: expect.any(Date) });
      expect(user.emailVerificationPending).toBe(false);
    });

    it('CP-4571 — rotar el token (copiar el enlace después de mandarlo) borra la prueba: el enlace nuevo solo se copió', async () => {
      const { service, tx, rows } = build();
      const issued = await service.issueStaff(staff, { forSend: true });
      await service.send(issued, 'me');
      const copied = await service.rotate('al-1');
      expect(rows[0].deliveredToEmail).toBeNull();
      await service.completeStaff({ token: copied.token, ...GOOD });
      expect(tx.user.create.mock.calls[0][0].data.emailVerificationPending).toBe(true);
    });

    it('CP-4571 — sin servicio de correo el envío no sale y el enlace sigue sin prueba', async () => {
      const { service, tx, rows } = build({ mailConfigured: false });
      const issued = await service.issueStaff(staff);
      expect(await service.send(issued, 'me')).toBe(false);
      expect(rows[0].deliveredToEmail ?? null).toBeNull();
      await service.completeStaff({ token: issued.token, ...GOOD });
      expect(tx.user.create.mock.calls[0][0].data.emailVerificationPending).toBe(true);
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
