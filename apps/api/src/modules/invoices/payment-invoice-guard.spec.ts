import { Logger } from '@nestjs/common';
import {
  beginPaymentInvoicing,
  clearRequiresCreditNote,
  emissionMaxLifetimeMs,
  emissionMayBeAlive,
  endPaymentInvoicing,
  hasInvoicingInProgress,
  INVOICING_CLAIM_TTL_MS,
  invoicingBlock,
  invoicingTimings,
  markPaymentInvoicingAuthorized,
  needsAutomaticResolution,
  notifyUnresolvedClaimOnce,
  resolveAbandonedClaim,
  runArcaWithinClaim,
  storePaymentComprobante,
} from './payment-invoice-guard';

/**
 * Marca de emisión de un comprobante sobre un cobro (DEF-274, DEF-435 a DEF-439; CP-1872, CP-1882,
 * CP-1899, CP-2500 a CP-2505).
 */
function db(voidedAt: Date | null | undefined, claims: any[] = []) {
  const client: any = {
    $queryRaw: jest.fn(async () => (voidedAt === undefined ? [] : [{ voidedAt }])),
    paymentInvoicingClaim: {
      create: jest.fn(async () => ({ id: 'claim-1' })),
      delete: jest.fn(async () => ({})),
      deleteMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findMany: jest.fn(async () => claims),
      findFirst: jest.fn(async () => ({ paymentId: 'pay-1', tenantId: 't-1', authorizedAt: null, outcome: null, startedAt: new Date() })),
    },
    comprobante: {
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: any) => ({ id: 'cmp-1', ...data })),
      update: jest.fn(async () => ({})),
      findMany: jest.fn(async () => [] as any[]),
    },
    auditLog: { create: jest.fn(async () => ({})) },
    user: { findMany: jest.fn(async () => [{ id: 'u-admin' }, { id: 'u-gerente' }]) },
    notification: { createMany: jest.fn(async () => ({ count: 2 })), count: jest.fn(async () => 0) },
  };
  client.$transaction = jest.fn((fn: any) => fn(client));
  return client;
}
const now = new Date('2026-11-29T12:00:00Z');
const claim = (over: Record<string, unknown> = {}) => ({
  id: 'claim-1',
  startedAt: now,
  authorizedAt: null,
  finishedAt: null,
  outcome: null,
  cae: null,
  cbteTipo: null,
  puntoDeVenta: null,
  numero: null,
  ...over,
});

describe('marca de emisión sobre un cobro', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  it('CP-1872 — un cobro vigente se bloquea, se relee y deja su propia marca; anulado 409; inexistente 404', async () => {
    const client = db(null);
    expect(await beginPaymentInvoicing(client, 't-1', 'pay-1')).toBe('claim-1');
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(client.paymentInvoicingClaim.create).toHaveBeenCalledWith({ data: { tenantId: 't-1', paymentId: 'pay-1' }, select: { id: true } });
    expect((await beginPaymentInvoicing(db(new Date()), 't-1', 'pay-1').catch((e) => e)).getResponse()).toMatchObject({ error: 'PAYMENT_VOIDED' });
    expect((await beginPaymentInvoicing(db(undefined), 't-1', 'pay-1').catch((e) => e)).getResponse()).toMatchObject({ error: 'PAYMENT_NOT_FOUND' });
  });

  it('CP-2504 (DEF-438) — con otra marca vigente sobre el cobro, una segunda emisión responde 409; una abandonada no frena', async () => {
    const running = db(null, [claim({ startedAt: new Date() })]);
    const second = await beginPaymentInvoicing(running, 't-1', 'pay-1').catch((e) => e);
    expect(second.getResponse()).toMatchObject({ error: 'PAYMENT_INVOICE_IN_PROGRESS' });
    expect(running.paymentInvoicingClaim.create).not.toHaveBeenCalled();
    const stuck = db(null, [claim({ startedAt: new Date(Date.now() - 60 * 60_000), authorizedAt: new Date() })]);
    expect((await beginPaymentInvoicing(stuck, 't-1', 'pay-1').catch((e) => e)).getResponse()).toMatchObject({ error: 'PAYMENT_INVOICE_IN_PROGRESS' });
    const abandoned = db(null, [claim({ startedAt: new Date(Date.now() - 60 * 60_000) })]);
    expect(await beginPaymentInvoicing(abandoned, 't-1', 'pay-1')).toBe('claim-1');
  });

  it('CP-2500 (DEF-435) — al guardar con el cobro vigente, comprobante y quita de la marca van en la misma transacción con la fila bloqueada', async () => {
    const client = db(null);
    const saved = await storePaymentComprobante(client, 'claim-1', { tenantId: 't-1', paymentId: 'pay-1', cae: 'C', numero: 2 });
    expect(client.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(saved.requiresCreditNote).toBeUndefined();
    expect(client.paymentInvoicingClaim.deleteMany).toHaveBeenCalledWith({ where: { id: 'claim-1' } });
    expect(client.auditLog.create).not.toHaveBeenCalled();
  });

  it('CP-2500 (DEF-435) — con el cobro anulado mientras tanto, el comprobante se guarda marcado «requiere nota de crédito», con auditoría y aviso', async () => {
    const client = db(new Date());
    const saved = await storePaymentComprobante(client, 'claim-1', { tenantId: 't-1', paymentId: 'pay-1', cae: 'C', cbteTipo: 11, puntoDeVenta: 1, numero: 2 });
    expect(saved).toMatchObject({ requiresCreditNote: true, requiresCreditNoteReason: expect.stringContaining('nota de crédito') });
    expect(client.paymentInvoicingClaim.deleteMany).not.toHaveBeenCalled();
    expect(client.paymentInvoicingClaim.updateMany).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { outcome: 'CobroAnulado', finishedAt: expect.any(Date), authorizedAt: expect.any(Date) },
    });
    expect(client.auditLog.create.mock.calls[0][0].data).toMatchObject({
      entity: 'Comprobante',
      changes: { operation: 'comprobante.requires-credit-note', paymentId: 'pay-1', cae: 'C', numero: 2 },
    });
    expect(client.notification.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(client.notification.createMany.mock.calls[0][0].data[0]).toMatchObject({ type: 'SystemAlert', entityType: 'Comprobante', entityId: 'cmp-1' });
  });

  it('CP-2502 (DEF-437) — marcar la autorización guarda la emisión; si falla, reintenta, lo registra con el CAE y devuelve false', async () => {
    const client = db(null);
    expect(await markPaymentInvoicingAuthorized(client, 'claim-1', { cae: '7412', cbteTipo: 11, puntoDeVenta: 3, numero: 42 })).toBe(true);
    expect(client.paymentInvoicingClaim.update).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { authorizedAt: expect.any(Date), cae: '7412', cbteTipo: 11, puntoDeVenta: 3, numero: 42 },
    });
    client.paymentInvoicingClaim.update.mockClear();
    client.paymentInvoicingClaim.update.mockRejectedValue(new Error('db down'));
    expect(await markPaymentInvoicingAuthorized(client, 'claim-1', { cae: '123' }, { paymentId: 'pay-1' })).toBe(false);
    expect(client.paymentInvoicingClaim.update).toHaveBeenCalledTimes(3);
    expect(logged.mock.calls.at(-1)?.[1]).toMatchObject({ claimId: 'claim-1', cae: '123', paymentId: 'pay-1', error: 'db down' });
  });

  it('al terminar sin CAE la marca se quita con la fila del cobro bloqueada; autorizada o desconocida queda, con su fin; los errores se registran', async () => {
    const plain = db(null);
    await endPaymentInvoicing(plain, 'claim-1');
    expect(plain.$queryRaw.mock.calls[0][0].strings.join('?')).toContain('FOR UPDATE');
    expect(plain.$queryRaw.mock.calls[0][0].values).toEqual(['pay-1', 't-1']);
    expect(plain.paymentInvoicingClaim.delete).toHaveBeenCalledWith({ where: { id: 'claim-1' } });

    const notStored = db(null);
    await endPaymentInvoicing(notStored, 'claim-1', { authorizedNotStored: true });
    expect(notStored.paymentInvoicingClaim.delete).not.toHaveBeenCalled();
    expect(notStored.paymentInvoicingClaim.update).toHaveBeenCalledWith({
      where: { id: 'claim-1' },
      data: { finishedAt: expect.any(Date), outcome: 'AutorizadoSinGuardar', authorizedAt: expect.any(Date) },
    });

    // Con resultado pendiente (la llamada sigue) o ya cerrada por la respuesta tardía, no se toca (H1).
    for (const pending of ['Desconocido', 'Rechazado', 'CobroAnulado']) {
      const unknown = db(null);
      unknown.paymentInvoicingClaim.findFirst.mockResolvedValue({ paymentId: 'pay-1', tenantId: 't-1', authorizedAt: null, outcome: pending });
      await endPaymentInvoicing(unknown, 'claim-1');
      expect(unknown.paymentInvoicingClaim.delete).not.toHaveBeenCalled();
      expect(unknown.paymentInvoicingClaim.update).not.toHaveBeenCalled();
    }

    const failing = db(null);
    failing.paymentInvoicingClaim.delete.mockRejectedValue(new Error('gone'));
    await expect(endPaymentInvoicing(failing, 'claim-1')).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalled();
  });

  it('CP-2503 (DEF-439) — una marca autorizada solo se resuelve con un comprobante de ESE cobro que coincida en CAE, tipo, punto de venta y número', async () => {
    const f2 = claim({ authorizedAt: now, cae: 'CAE', cbteTipo: 11, puntoDeVenta: 3, numero: 2 });
    const client = db(null, [f2]);
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(true);
    expect(client.comprobante.count).toHaveBeenCalledWith({ where: { paymentId: 'pay-1', cae: 'CAE', cbteTipo: 11, puntoDeVenta: 3, numero: 2 } });
    client.comprobante.count.mockResolvedValueOnce(1);
    expect(await hasInvoicingInProgress(client, 'pay-1', now)).toBe(false);
    // Sin los datos de su emisión, sigue bloqueando (la libera un Admin).
    expect(await hasInvoicingInProgress(db(null, [claim({ authorizedAt: now })]), 'pay-1', now)).toBe(true);
  });

  it('en curso: reciente sin terminar o con resultado desconocido; una abandonada o ya terminada sin CAE no cuenta', async () => {
    expect(await hasInvoicingInProgress(db(null, [claim()]), 'pay-1', now)).toBe(true);
    expect(await hasInvoicingInProgress(db(null, [claim({ outcome: 'Desconocido', finishedAt: now })]), 'pay-1', now)).toBe(true);
    const old = new Date(now.getTime() - INVOICING_CLAIM_TTL_MS - 1);
    expect(await hasInvoicingInProgress(db(null, [claim({ startedAt: old })]), 'pay-1', now)).toBe(false);
    expect(await hasInvoicingInProgress(db(null, [claim({ finishedAt: now })]), 'pay-1', now)).toBe(false);
    expect(await hasInvoicingInProgress(db(null, []), 'pay-1', now)).toBe(false);
  });

  it('CP-2501 (DEF-436) — el plazo total es claramente menor que la vigencia de la marca y la vida de una emisión cabe en ella', () => {
    expect(invoicingTimings.totalMs).toBeLessThan(INVOICING_CLAIM_TTL_MS / 3);
    expect(emissionMaxLifetimeMs()).toBeLessThan(INVOICING_CLAIM_TTL_MS);
  });

  describe('CP-2515 (H1, H2) — la llamada a ARCA no se abandona al vencer el plazo', () => {
    const saved = { ...invoicingTimings };
    beforeEach(() => Object.assign(invoicingTimings, { totalMs: 50, startWindowMs: 60_000, lateGraceMs: 90_000 }));
    afterEach(() => Object.assign(invoicingTimings, saved));
    const claimDb = (startedAt = new Date()) => {
      const client = db(null);
      client.paymentInvoicingClaim.findFirst.mockResolvedValue({ startedAt, tenantId: 't-1', paymentId: 'pay-1' });
      return client;
    };
    const settled = () => new Promise((r) => setTimeout(r, 30));

    it('a tiempo devuelve el resultado; un rechazo a tiempo se propaga', async () => {
      expect(await runArcaWithinClaim(claimDb(), 'claim-1', async () => 'cae', jest.fn())).toBe('cae');
      await expect(runArcaWithinClaim(claimDb(), 'claim-1', async () => Promise.reject(new Error('10016')), jest.fn())).rejects.toThrow('10016');
    });

    it('fuera de la ventana de inicio (H2) no se llama a ARCA', async () => {
      const call = jest.fn(async () => 'cae');
      const late = claimDb(new Date(Date.now() - invoicingTimings.startWindowMs - 1));
      await expect(runArcaWithinClaim(late, 'claim-1', call, jest.fn())).rejects.toMatchObject({ code: 'INVOICING_CLAIM_EXPIRING' });
      expect(call).not.toHaveBeenCalled();
    });

    it('al vencer: resultado desconocido SIN fin; el CAE que llega tarde se guarda y se avisa', async () => {
      const client = claimDb();
      let answer!: (v: string) => void;
      const onLate = jest.fn(async () => undefined);
      const pending = runArcaWithinClaim(client, 'claim-1', () => new Promise<string>((r) => (answer = r)), onLate);
      await expect(pending).rejects.toMatchObject({ code: 'ARCA_RESULT_PENDING', message: expect.stringContaining('lo resuelve solo') });
      expect(client.paymentInvoicingClaim.update).toHaveBeenCalledWith({ where: { id: 'claim-1' }, data: { outcome: 'Desconocido' } });
      answer('cae-tarde');
      await settled();
      expect(onLate).toHaveBeenCalledWith('cae-tarde');
      expect(client.notification.createMany.mock.calls[0][0].data[0]).toMatchObject({ entityType: 'PaymentInvoicingClaim', entityId: 'claim-1' });
    });

    it('al vencer y terminar en rechazo, la marca se cierra como rechazada; si el CAE tardío no se puede guardar, queda autorizada sin guardar', async () => {
      const rejected = claimDb();
      let fail!: (e: Error) => void;
      await expect(runArcaWithinClaim(rejected, 'claim-1', () => new Promise<string>((_, j) => (fail = j)), jest.fn())).rejects.toMatchObject({
        code: 'ARCA_RESULT_PENDING',
      });
      fail(new Error('ARCA rechazó'));
      await settled();
      expect(rejected.paymentInvoicingClaim.update).toHaveBeenLastCalledWith({
        where: { id: 'claim-1' },
        data: { outcome: 'Rechazado', finishedAt: expect.any(Date) },
      });

      const unsaved = claimDb();
      let answer!: (v: string) => void;
      const onLate = jest.fn(async () => Promise.reject(new Error('db down')));
      await expect(runArcaWithinClaim(unsaved, 'claim-1', () => new Promise<string>((r) => (answer = r)), onLate)).rejects.toBeTruthy();
      answer('cae-tarde');
      await settled();
      expect(unsaved.paymentInvoicingClaim.updateMany).toHaveBeenCalledWith({
        where: { id: 'claim-1' },
        data: { outcome: 'AutorizadoSinGuardar', finishedAt: expect.any(Date), authorizedAt: expect.any(Date) },
      });
    });

    it('con el plazo vencido no se pide el CAE (señal antes de pedirlo)', async () => {
      const client = claimDb();
      let check!: () => Promise<void>;
      let resume!: () => void;
      const gateBeforeCae = new Promise<void>((r) => (resume = r));
      const cae = jest.fn(() => 'cae');
      const call = async ({ beforeCae }: { beforeCae: (next: any) => Promise<void> }) => {
        check = () => beforeCae({ issuerId: 'i-1', cbteTipo: 11, puntoDeVenta: 1, numero: 2 }) as any;
        await gateBeforeCae;
        await check();
        return cae();
      };
      await expect(runArcaWithinClaim(client, 'claim-1', call, jest.fn())).rejects.toMatchObject({ code: 'ARCA_RESULT_PENDING' });
      resume();
      await settled();
      expect(cae).not.toHaveBeenCalled();
      expect(client.paymentInvoicingClaim.update).toHaveBeenLastCalledWith({ where: { id: 'claim-1' }, data: { outcome: 'Rechazado', finishedAt: expect.any(Date) } });
    });
  });

  it('CP-2516 — una marca «desconocido» frena con su propio motivo; sin poder seguir viva está trabada y se avisa una sola vez', async () => {
    const alive = db(null, [claim({ outcome: 'Desconocido', startedAt: new Date() })]);
    expect(await invoicingBlock(alive, 'pay-1')).toEqual({ code: 'RESULT_UNKNOWN', claimId: 'claim-1', stuck: false });
    const stuck = db(null, [claim({ outcome: 'Desconocido', startedAt: new Date(Date.now() - emissionMaxLifetimeMs() - 1) })]);
    expect(await invoicingBlock(stuck, 'pay-1')).toEqual({ code: 'RESULT_UNKNOWN', claimId: 'claim-1', stuck: true });
    expect(await invoicingBlock(db(null, [claim({ outcome: 'Rechazado', finishedAt: now })]), 'pay-1', now)).toBeNull();

    const notify = db(null);
    await notifyUnresolvedClaimOnce(notify, 't-1', 'claim-1');
    expect(notify.notification.createMany).toHaveBeenCalledTimes(1);
    notify.notification.count.mockResolvedValue(2);
    await notifyUnresolvedClaimOnce(notify, 't-1', 'claim-1');
    expect(notify.notification.createMany).toHaveBeenCalledTimes(1);
  });

  it('CP-2517 — la nota de crédito que anula por completo un comprobante marcado apaga la marca, con auditoría y usuario', async () => {
    const client = db(null);
    const original = { id: 'f-1', tenantId: 't-1', requiresCreditNote: true, impTotal: '40000.00' };
    client.comprobante.findMany.mockResolvedValueOnce([{ impTotal: '40000' }]);
    expect(await clearRequiresCreditNote(client, original, { id: 'nc-1', impTotal: '40000' }, { userId: 'u-1' })).toBe(true);
    expect(client.comprobante.update).toHaveBeenCalledWith({ where: { id: 'f-1' }, data: { requiresCreditNote: false } });
    expect(client.auditLog.create.mock.calls[0][0].data).toMatchObject({ userId: 'u-1', changes: { operation: 'comprobante.credit-note-issued', creditNoteId: 'nc-1' } });
    client.comprobante.findMany.mockResolvedValueOnce([{ impTotal: '10000' }]);
    expect(await clearRequiresCreditNote(client, original, { id: 'nc-2', impTotal: '10000' })).toBe(false);
    expect(await clearRequiresCreditNote(client, { ...original, requiresCreditNote: false }, { id: 'nc-3', impTotal: '40000' })).toBe(false);
  });

  it('CP-2505 (DEF-437) — una emisión sin su fin registrado y más joven que el plazo total puede seguir viva', () => {
    expect(emissionMayBeAlive({ startedAt: new Date(), finishedAt: null })).toBe(true);
    expect(emissionMayBeAlive({ startedAt: new Date(), finishedAt: new Date() })).toBe(false);
    expect(emissionMayBeAlive({ startedAt: new Date(Date.now() - 60 * 60_000), finishedAt: null })).toBe(false);
    // H2: una emisión sin fin cuenta como viva durante toda su vida posible (inicio, plazo y respuesta tardía).
    expect(emissionMayBeAlive({ startedAt: new Date(Date.now() - invoicingTimings.totalMs), finishedAt: null })).toBe(true);
  });

  describe('el CAE pedido deja rastro (DEF-460)', () => {
    it('CP-2630 — antes de pedir el CAE se escribe en la marca que se pide, con la serie, el número previsto y los datos; sin poder escribirlo no se pide', async () => {
      const client = db(null);
      client.paymentInvoicingClaim.findFirst.mockResolvedValue({ startedAt: new Date(), tenantId: 't-1', paymentId: 'pay-1' });
      const order: string[] = [];
      client.paymentInvoicingClaim.update.mockImplementation(async () => {
        order.push('marca');
        return {};
      });
      const call = async ({ beforeCae }: { beforeCae: (next: any) => Promise<void> }) => {
        await beforeCae({ issuerId: 'i-1', cbteTipo: 11, puntoDeVenta: 3, numero: 7 });
        order.push('cae');
        return 'ok';
      };
      expect(await runArcaWithinClaim(client, 'claim-1', call, jest.fn(), { draft: { impTotal: '1' } })).toBe('ok');
      expect(order).toEqual(['marca', 'cae']);
      expect(client.paymentInvoicingClaim.update).toHaveBeenCalledWith({
        where: { id: 'claim-1' },
        data: { caeRequestedAt: expect.any(Date), issuerId: 'i-1', cbteTipo: 11, puntoDeVenta: 3, numero: 7, draft: { impTotal: '1' } },
      });

      const failing = db(null);
      failing.paymentInvoicingClaim.findFirst.mockResolvedValue({ startedAt: new Date(), tenantId: 't-1', paymentId: 'pay-1' });
      failing.paymentInvoicingClaim.update.mockRejectedValue(new Error('db down'));
      const cae = jest.fn();
      const blocked = async ({ beforeCae }: { beforeCae: (next: any) => Promise<void> }) => {
        await beforeCae({ issuerId: 'i-1', cbteTipo: 11, puntoDeVenta: 3, numero: 7 });
        return cae();
      };
      await expect(runArcaWithinClaim(failing, 'claim-1', blocked, jest.fn())).rejects.toMatchObject({ code: 'CAE_REQUEST_NOT_RECORDED' });
      expect(cae).not.toHaveBeenCalled();
    });

    it('CP-2631 — una marca con el CAE pedido y sin fin nunca se da por abandonada: resultado desconocido, trabada tras la vida máxima, y frena otra emisión', async () => {
      const old = new Date(Date.now() - INVOICING_CLAIM_TTL_MS - 60_000);
      const pending = claim({ startedAt: old, caeRequestedAt: old });
      expect(await invoicingBlock(db(null, [pending]), 'pay-1')).toEqual({ code: 'RESULT_UNKNOWN', claimId: 'claim-1', stuck: true });
      // Mientras la emisión puede seguir viva, está en curso (la anulación espera, como siempre).
      const fresh = claim({ startedAt: new Date(), caeRequestedAt: new Date() });
      expect(await invoicingBlock(db(null, [fresh]), 'pay-1')).toEqual({ code: 'IN_PROGRESS' });
      const second = await beginPaymentInvoicing(db(null, [pending]), 't-1', 'pay-1').catch((e) => e);
      expect(second.getResponse()).toMatchObject({ error: 'PAYMENT_INVOICE_IN_PROGRESS' });
      // Sin CAE pedido, una marca vieja sí se da por abandonada (nunca llegó a ARCA).
      expect(await invoicingBlock(db(null, [claim({ startedAt: old })]), 'pay-1')).toBeNull();
      expect(await invoicingBlock(db(null, [claim({ startedAt: old, caeRequestedAt: old, outcome: 'NoEmitido', finishedAt: old })]), 'pay-1')).toBeNull();
    });

    it('CP-2632 — la resolución automática guarda el comprobante si ARCA lo tiene, cierra la marca si confirma que no existe y la deja trabada si no puede saber', async () => {
      const old = new Date(Date.now() - INVOICING_CLAIM_TTL_MS - 60_000);
      const base = {
        ...claim({ startedAt: old, caeRequestedAt: old, cbteTipo: 11, puntoDeVenta: 3, numero: 7 }),
        tenantId: 't-1',
        paymentId: 'pay-1',
        issuerId: 'i-1',
        draft: { tenantId: 't-1', paymentId: 'pay-1', impTotal: '40000.00' },
      };
      expect(needsAutomaticResolution(base)).toBe(true);
      expect(needsAutomaticResolution({ ...base, startedAt: new Date(), caeRequestedAt: new Date() })).toBe(false);

      const found = db(null);
      const lookup = jest.fn(async () => ({ cae: 'CAE-7', caeFchVto: '2026-12-09' }));
      expect(await resolveAbandonedClaim(found, base, lookup)).toBe('stored');
      expect(lookup).toHaveBeenCalledWith({ issuerId: 'i-1', cbteTipo: 11, puntoDeVenta: 3, numero: 7 });
      expect(found.comprobante.create.mock.calls[0][0].data).toMatchObject({ paymentId: 'pay-1', numero: 7, cae: 'CAE-7', impTotal: '40000.00' });
      expect(found.paymentInvoicingClaim.deleteMany).toHaveBeenCalledWith({ where: { id: 'claim-1' } });
      expect(found.auditLog.create.mock.calls[0][0].data.changes).toMatchObject({ operation: 'payment.invoicing-claim.auto-resolve', cae: 'CAE-7' });

      const missing = db(null);
      expect(await resolveAbandonedClaim(missing, base, async () => null)).toBe('not-issued');
      expect(missing.paymentInvoicingClaim.update).toHaveBeenCalledWith({ where: { id: 'claim-1' }, data: { outcome: 'NoEmitido', finishedAt: expect.any(Date) } });

      const failing = db(null);
      expect(await resolveAbandonedClaim(failing, base, async () => Promise.reject(new Error('ARCA caído')))).toBe('unresolved');
      expect(failing.paymentInvoicingClaim.update).not.toHaveBeenCalled();
      expect(await resolveAbandonedClaim(db(null), { ...base, numero: null }, lookup)).toBe('unresolved');
    });

    it('CP-2633 (DEF-462) — «requiere nota de crédito» se apaga cuando las notas de crédito suman el total', async () => {
      const client = db(null);
      const original = { id: 'f-1', tenantId: 't-1', requiresCreditNote: true, impTotal: '40000.00' };
      client.comprobante.findMany.mockResolvedValueOnce([{ impTotal: '25000' }]);
      expect(await clearRequiresCreditNote(client, original, { id: 'nc-1', impTotal: '25000' })).toBe(false);
      client.comprobante.findMany.mockResolvedValueOnce([{ impTotal: '25000' }, { impTotal: '15000' }]);
      expect(await clearRequiresCreditNote(client, original, { id: 'nc-2', impTotal: '15000' })).toBe(true);
      expect(client.comprobante.findMany).toHaveBeenLastCalledWith({ where: { originalComprobanteId: 'f-1', status: 'Emitido' }, select: { impTotal: true } });
    });

    it('CP-2634 (DEF-462) — si el aviso del CAE tardío falla, el resultado de la marca no cambia', async () => {
      const saved = { ...invoicingTimings };
      Object.assign(invoicingTimings, { totalMs: 30 });
      try {
        const client = db(null);
        client.paymentInvoicingClaim.findFirst.mockResolvedValue({ startedAt: new Date(), tenantId: 't-1', paymentId: 'pay-1' });
        client.notification.createMany.mockRejectedValue(new Error('sin bandeja'));
        let answer!: (v: string) => void;
        const onLate = jest.fn(async () => undefined);
        await expect(runArcaWithinClaim(client, 'claim-1', () => new Promise<string>((r) => (answer = r)), onLate)).rejects.toBeTruthy();
        answer('cae-tarde');
        await new Promise((r) => setTimeout(r, 30));
        expect(onLate).toHaveBeenCalled();
        expect(client.paymentInvoicingClaim.updateMany).not.toHaveBeenCalled();
      } finally {
        Object.assign(invoicingTimings, saved);
      }
    });
  });
});
