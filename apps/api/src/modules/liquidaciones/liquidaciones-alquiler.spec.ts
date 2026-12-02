import { DEFAULTS, day, fakeDb, generatedRent, line, rentContract, serviceOver } from './liquidaciones.testing';
import { expectedHash } from './rent-lines';
import { conRelojFijo } from '../../common/reloj-fijo.testing';

jest.mock('./pdf.service', () => ({ PdfService: jest.fn() }));

/**
 * El alquiler de un borrador frente a lo que corresponde por contrato, sobre una base en memoria:
 * contrato de $100.000 desde el 1/9/2026 y el borrador de diciembre en revisión.
 */
const DEC = day('2026-12-01');
const DEC_RENT_HASH = expectedHash([
  {
    lineItemId: null,
    type: 'Alquiler',
    period: '2026-12',
    amount: '100000.00',
    currency: 'ARS',
    description: '',
    rentOrigin: null,
    provenance: 'generated',
  },
]);

/** Ajuste del 1/12 ya aplicado: 105.060 desde diciembre. */
const adjusted = (date = DEC) =>
  rentContract({
    rentAmount: '100000',
    adjustments: [{ id: 'adj-1', adjustmentDate: date, previousAmount: '100000', newAmount: '105060', isProvisional: false }],
  });

function draft(lines: any[], over: Record<string, unknown> = {}, contract?: any) {
  const db = fakeDb({
    liquidaciones: [{ id: 'liq-1', period: DEC, status: 'Revision', dueDate: day('2026-12-10'), ...over }],
    lines,
    contract,
  });
  const built = serviceOver(db);
  // Las respuestas se leen como las recibe la web, sin el tipo exacto del servicio.
  return { db, ...built, service: built.service as any };
}

const approve = (service: any) => service.transition('liq-1', { status: 'Aprobada' });
const conflictOf = async (p: Promise<unknown>) => {
  const error: any = await p.then(
    () => null,
    (e) => e,
  );
  expect(error).not.toBeNull();
  return { status: error.getStatus(), ...error.getResponse() };
};
const amounts = (db: any) => db.lines().map((l: any) => [l.type, String(l.amount)]);

describe('el alquiler del borrador frente al contrato', () => {
  it('CP-1780 — un borrador sin tocar es conforme, se aprueba y guarda la huella de sus renglones', async () => {
    const { db, service } = draft([generatedRent('rent', '100000')]);
    const detail = await service.findOne('liq-1');
    expect(detail.rentCheck).toMatchObject({ conforming: true, approvable: true, surplus: [], missing: [], restoredTotal: '100000.00' });
    await approve(service);
    expect(db.liquidaciones[0]).toMatchObject({ status: 'Aprobada', approvedLinesHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it('CP-1781 — un alquiler agregado a mano además del generado bloquea con el detalle de la diferencia', async () => {
    const { service } = draft([generatedRent('rent', '100000')]);
    const added = await service.addLineItem('liq-1', { type: 'Alquiler', description: 'Diferencia', amount: '7000' });
    expect(added.total).toBe('107000.00');
    expect(added.rentCheck).toMatchObject({ conforming: false, approvable: false, currentTotal: '107000.00', restoredTotal: '100000.00' });
    expect(added.rentCheck.surplus).toEqual([expect.objectContaining({ amount: '7000.00', provenance: 'manual', type: 'Alquiler' })]);
    const blocked = await conflictOf(approve(service));
    expect(blocked).toMatchObject({
      status: 409,
      error: 'RENT_LINES_NOT_CONFORMING',
      liquidacionId: 'liq-1',
      currentTotal: '107000.00',
      restoredTotal: '100000.00',
      missing: [],
    });
  });

  it('CP-1782 — editar solo la descripción del generado sigue conforme; el renglón queda editado a mano con su naturaleza', async () => {
    const { db, service } = draft([generatedRent('rent', '100000')]);
    const res = await service.updateLineItem('rent', { description: 'Alquiler de diciembre' });
    expect(db.lines()[0]).toMatchObject({ sourceType: 'Manual', rentOrigin: 'Rent', description: 'Alquiler de diciembre' });
    expect(res.rentCheck).toMatchObject({ conforming: true });
    expect(res.rentCheck.actual[0]).toMatchObject({ provenance: 'edited' });
    await approve(service);
  });

  it('CP-1782 — el importe editado o el tipo cambiado siguen contando como alquiler y bloquean', async () => {
    const edited = draft([generatedRent('rent', '100000')]);
    await edited.service.updateLineItem('rent', { amount: '99000' });
    expect((await conflictOf(approve(edited.service))).error).toBe('RENT_LINES_NOT_CONFORMING');

    // Un renglón anterior a la columna (sin rentOrigin) guarda su naturaleza al editarse.
    const legacy = draft([line('rent', 'Alquiler', '100000')]);
    const retyped = await legacy.service.updateLineItem('rent', { type: 'Cargo' });
    expect(legacy.db.lines()[0]).toMatchObject({ type: 'Cargo', rentOrigin: 'Rent', beneficiary: 'Locador', commissionable: false });
    expect(retyped.rentCheck.surplus).toEqual([expect.objectContaining({ type: 'Cargo', amount: '100000.00' })]);
    expect(retyped.rentCheck.missing).toEqual([expect.objectContaining({ type: 'Alquiler', amount: '100000.00' })]);
    await expect(approve(legacy.service)).rejects.toMatchObject({ status: 409 });
  });

  it('CP-1782 — un alquiler agregado a mano al que se le cambia el tipo sigue contando como alquiler', async () => {
    const { db, service } = draft([generatedRent('rent', '100000')]);
    const added = await service.addLineItem('liq-1', { type: 'Alquiler', description: 'Diferencia', amount: '7000' });
    const id = added.lineItems.find((l: any) => l.description === 'Diferencia').id;
    expect(db.lines()[1]).toMatchObject({ rentOrigin: 'ManualRent', sourceType: 'Manual' });
    const retyped = await service.updateLineItem(id, { type: 'Cargo' });
    expect(retyped.rentCheck.surplus).toEqual([expect.objectContaining({ type: 'Cargo', amount: '7000.00', provenance: 'manual' })]);
    expect((await conflictOf(approve(service))).error).toBe('RENT_LINES_NOT_CONFORMING');
  });

  it('CP-1783 — quitar el alquiler generado bloquea por faltante; un cargo suelto no participa', async () => {
    const { service } = draft([generatedRent('rent', '100000'), line('cargo', 'Cargo', '5000', { sourceType: 'Manual' })]);
    const res = await service.removeLineItem('rent');
    expect(res.rentCheck.missing).toEqual([expect.objectContaining({ amount: '100000.00' })]);
    expect(res.rentCheck.actual).toEqual([]);
    expect((await conflictOf(approve(service))).error).toBe('RENT_LINES_NOT_CONFORMING');

    const cargo = draft([generatedRent('rent', '100000')]);
    expect((await cargo.service.addLineItem('liq-1', { type: 'Cargo', description: 'Llave', amount: '5000' })).rentCheck.conforming).toBe(true);
  });

  it('CP-1784 — restablecer lo calculado reemplaza el alquiler, conserva el cargo y queda auditado', async () => {
    const { db, service, audit } = draft([
      generatedRent('rent', '99000', { sourceType: 'Manual' }),
      line('cargo', 'Cargo', '5000', { sourceType: 'Manual' }),
      line('extra', 'Alquiler', '7000', { sourceType: 'Manual' }),
    ]);
    const res = await service.restoreRentLines('liq-1');
    expect(amounts(db)).toEqual([['Alquiler', '100000.00'], ['Cargo', '5000']]);
    expect(res).toMatchObject({ total: '105000.00', rentCheck: { conforming: true } });
    expect(db.lines()[0]).toMatchObject({ rentOrigin: 'Rent', sourceType: null, sortOrder: 0 });
    expect(db.liquidaciones[0].expectedRentHash).toBe(DEC_RENT_HASH);
    const entry = audit.record.mock.calls.find((c: any[]) => c[1].metadata?.operation === 'liquidacion.rent-lines.restore')![1];
    expect(entry.before.lineItems.map((l: any) => l.id)).toEqual(['rent', 'extra']);
    expect(entry.metadata.surplus.map((e: any) => e.amount)).toEqual(['99000.00', '7000.00']);
    await expect(service.restoreRentLines('liq-1')).rejects.toMatchObject({ response: { error: 'RENT_LINES_CONFORM' } });
  });

  it('CP-1785 — confirmar pide motivo y la huella vista, y vale hasta que cambia el alquiler', async () => {
    const { db, service, audit } = draft([generatedRent('rent', '100000'), line('extra', 'Alquiler', '7000', { sourceType: 'Manual' })]);
    const { fingerprint } = (await service.findOne('liq-1')).rentCheck;

    await expect(service.confirmRentLines('liq-1', { reason: '', fingerprint })).rejects.toMatchObject({ status: 400 });
    await expect(service.confirmRentLines('liq-1', { reason: 'Pactado' })).rejects.toMatchObject({ status: 400 });
    const stale = await conflictOf(service.confirmRentLines('liq-1', { reason: 'Pactado', fingerprint: 'a'.repeat(64) }));
    expect(stale).toMatchObject({ status: 409, error: 'RENT_LINES_CHANGED', fingerprint });

    const confirmed = await service.confirmRentLines('liq-1', { reason: 'Diferencia pactada con el locador', fingerprint });
    expect(confirmed.rentCheck).toMatchObject({
      conforming: false,
      approvable: true,
      confirmation: { valid: true, reason: 'Diferencia pactada con el locador', confirmedBy: { id: 'user-1', name: 'Lía Liquidaciones' } },
    });
    expect(audit.record.mock.calls.some((c: any[]) => c[1].metadata?.operation === 'liquidacion.rent-lines.confirm')).toBe(true);

    // Un cargo suelto no cambia la huella: la confirmación sigue.
    expect((await service.addLineItem('liq-1', { type: 'Cargo', description: 'Llave', amount: '5000' })).rentCheck.approvable).toBe(true);
    // Cualquier cambio del alquiler la invalida y se borra.
    const changed = await service.updateLineItem('extra', { amount: '7500' });
    expect(changed.rentCheck).toMatchObject({ approvable: false, confirmation: null });
    expect(db.liquidaciones[0].rentConfirmationHash).toBeNull();
    expect(audit.record.mock.calls.some((c: any[]) => c[1].metadata?.operation === 'liquidacion.rent-lines.confirmation-invalidated')).toBe(true);
    // Volver al estado confirmado no la revive.
    await service.updateLineItem('extra', { amount: '7000' });
    expect((await conflictOf(approve(service))).error).toBe('RENT_LINES_NOT_CONFORMING');
  });

  it('CP-1785 — con la confirmación vigente se aprueba; un borrador conforme no se confirma', async () => {
    const { db, service } = draft([generatedRent('rent', '100000'), line('extra', 'Alquiler', '7000', { sourceType: 'Manual' })]);
    const { fingerprint } = (await service.findOne('liq-1')).rentCheck;
    await service.confirmRentLines('liq-1', { reason: 'Extra pactado', fingerprint });
    await approve(service);
    expect(db.liquidaciones[0].status).toBe('Aprobada');

    const ok = draft([generatedRent('rent', '100000')]);
    const fp = (await ok.service.findOne('liq-1')).rentCheck.fingerprint;
    await expect(ok.service.confirmRentLines('liq-1', { reason: 'Nada', fingerprint: fp })).rejects.toMatchObject({
      response: { error: 'RENT_LINES_CONFORM' },
    });
  });

  it('CP-1796 — ningún renglón entra en una aprobada y al enviarla sus renglones son los aprobados', async () => {
    const { db, service } = draft([generatedRent('rent', '100000')]);
    await approve(service);
    await expect(service.addLineItem('liq-1', { type: 'Alquiler', description: 'x', amount: '1' })).rejects.toMatchObject({
      response: { error: 'NOT_EDITABLE' },
    });
    await expect(service.updateLineItem('rent', { amount: '1' })).rejects.toMatchObject({ response: { error: 'NOT_EDITABLE' } });
    await expect(service.removeLineItem('rent')).rejects.toMatchObject({ response: { error: 'NOT_EDITABLE' } });
    expect((await service.findOne('liq-1')).rentCheck).toBeNull();

    // Un renglón que llegara por fuera hace que no se envíe.
    await db.liquidacionLineItem.create({ data: { liquidacionId: 'liq-1', type: 'Alquiler', amount: '1', currency: 'ARS', sortOrder: 9 } });
    const sent = await conflictOf(service.transition('liq-1', { status: 'Enviada' }));
    expect(sent).toMatchObject({ status: 409, error: 'LINES_CHANGED_AFTER_APPROVAL' });

    // Una aprobada antes de la huella se compara con el contrato al enviarse: coincide y sale.
    await db.liquidacionLineItem.deleteMany({ where: { liquidacionId: 'liq-1', amount: '1' } });
    db.liquidaciones[0].approvedLinesHash = null;
    await service.transition('liq-1', { status: 'Enviada' });
    expect(db.liquidaciones[0].status).toBe('Enviada');
  });

  it('CP-1796 — una liquidación de otro estado o inexistente no se cambia', async () => {
    const { service } = draft([generatedRent('rent', '100000')], { status: 'Borrador' });
    await expect(service.updateLineItem('nada', { amount: '1' })).rejects.toMatchObject({ response: { error: 'LINE_ITEM_NOT_FOUND' } });
    const none = draft([]);
    none.db.$queryRaw.mockResolvedValueOnce([]);
    await expect(none.service.addLineItem('liq-1', { type: 'Cargo', description: 'x', amount: '1' })).rejects.toMatchObject({
      response: { error: 'LIQUIDACION_NOT_FOUND' },
    });
  });

  it('CP-1787 — la aprobación en lote informa cada liquidación que no se aprobó y por qué', async () => {
    const db = fakeDb({
      liquidaciones: [
        { id: 'ok', period: DEC, status: 'Revision', dueDate: day('2026-12-10') },
        { id: 'dup', period: DEC, status: 'Revision', dueDate: day('2026-12-10') },
      ],
      lines: [
        generatedRent('r1', '100000', { liquidacionId: 'ok' }),
        generatedRent('r2', '100000', { liquidacionId: 'dup' }),
        line('x2', 'Alquiler', '7000', { liquidacionId: 'dup', sourceType: 'Manual' }),
      ],
    });
    const service: any = serviceOver(db).service;
    const res = await service.bulkApprove(['ok', 'dup']);
    expect(res).toEqual({
      processed: 1,
      failed: 1,
      total: 2,
      failures: [{ id: 'dup', error: 'RENT_LINES_NOT_CONFORMING', message: expect.stringContaining('restablecé') }],
    });
    const sent = await service.bulkSend(['ok', 'nada']);
    expect(sent.failures).toEqual([{ id: 'nada', error: 'LIQUIDACION_NOT_FOUND', message: 'La liquidación ya no existe.' }]);
  });
});

describe('el recálculo tras un ajuste', () => {
  const event = { tenantId: 'tenant-1', contractId: 'c-1', adjustmentId: 'adj-1', adjustmentDate: DEC };

  it('CP-1788 — rehace el alquiler generado, conserva lo cargado a mano y lo audita', async () => {
    const { db, service, audit } = draft(
      [generatedRent('rent', '100000'), line('extra', 'Alquiler', '7000', { sourceType: 'Manual' }), line('cargo', 'Cargo', '5000', { sourceType: 'Manual' })],
      { expectedRentHash: DEC_RENT_HASH },
      adjusted(),
    );
    expect(await service.refreshDraftsAfterAdjustment(event)).toBe(1);
    expect(amounts(db)).toEqual([['Alquiler', '105060.00'], ['Alquiler', '7000'], ['Cargo', '5000']]);
    expect(db.liquidaciones[0]).toMatchObject({ total: '117060.00', expectedRentHash: expect.not.stringMatching(DEC_RENT_HASH) });
    const entry = audit.record.mock.calls.find((c: any[]) => c[1].metadata?.operation === 'refresh-after-adjustment')![1];
    expect(entry.metadata).toMatchObject({ adjustmentId: 'adj-1', adjustmentDate: '2026-12-01', period: '2026-12' });
    expect(entry.metadata.keptRentLineItems.map((l: any) => l.id)).toEqual(['extra']);
    // Lo mismo otra vez: ya está hecho.
    expect(await service.refreshDraftsAfterAdjustment(event)).toBe(0);
  });

  it('CP-1789 — un ajuste que no cambia lo que corresponde no toca nada ni invalida la confirmación', async () => {
    const mid = adjusted(day('2026-12-15'));
    const { db, service } = draft([generatedRent('rent', '99000', { sourceType: 'Manual' })], { expectedRentHash: DEC_RENT_HASH }, mid);
    const { fingerprint } = (await service.findOne('liq-1')).rentCheck;
    await service.confirmRentLines('liq-1', { reason: 'Pactado', fingerprint });
    expect(await service.refreshDraftsAfterAdjustment({ ...event, adjustmentDate: day('2026-12-15') })).toBe(0);
    expect(amounts(db)).toEqual([['Alquiler', '99000']]);
    expect((await service.findOne('liq-1')).rentCheck.approvable).toBe(true);
  });

  it('CP-1789 — un ajuste que cambia lo que corresponde invalida la confirmación anterior', async () => {
    const { db, service } = draft([generatedRent('rent', '100000'), line('extra', 'Alquiler', '7000', { sourceType: 'Manual' })], {
      expectedRentHash: DEC_RENT_HASH,
    });
    const { fingerprint } = (await service.findOne('liq-1')).rentCheck;
    await service.confirmRentLines('liq-1', { reason: 'Extra pactado', fingerprint });
    db.contract.findFirst.mockResolvedValue(adjusted());
    db.contract.findMany.mockResolvedValue([adjusted()]);
    await service.refreshDraftsAfterAdjustment(event);
    expect(db.liquidaciones[0].rentConfirmationHash).toBeNull();
    expect((await conflictOf(approve(service))).error).toBe('RENT_LINES_NOT_CONFORMING');
  });

  it('CP-1790 — un borrador anterior a la huella toma como referencia sus renglones generados o el contrato sin el ajuste', async () => {
    // Con el generado sin tocar: lo viejo se reemplaza.
    const withGenerated = draft([line('rent', 'Alquiler', '100000')], {}, adjusted());
    expect(await withGenerated.service.refreshDraftsAfterAdjustment(event)).toBe(1);
    expect(amounts(withGenerated.db)).toEqual([['Alquiler', '105060.00']]);

    // Sin generado (lo editaba a mano la versión anterior): el alquiler a mano ocupa su lugar y no se
    // agrega otro al lado; el borrador queda sin coincidir hasta restablecerlo o confirmarlo.
    const edited = draft([line('rent', 'Alquiler', '98000', { sourceType: 'Manual' })], {}, adjusted());
    expect(await edited.service.refreshDraftsAfterAdjustment(event)).toBe(0);
    expect(amounts(edited.db)).toEqual([['Alquiler', '98000']]);
    expect(edited.db.liquidaciones[0].expectedRentHash).toEqual(expect.any(String));
    expect((await edited.service.findOne('liq-1')).rentCheck).toMatchObject({ conforming: false });

    // ... y el que rige desde el mes siguiente no lo toca.
    const mid = draft([line('rent', 'Alquiler', '98000', { sourceType: 'Manual' })], {}, adjusted(day('2026-12-15')));
    expect(await mid.service.refreshDraftsAfterAdjustment({ ...event, adjustmentDate: day('2026-12-15') })).toBe(0);
    expect(amounts(mid.db)).toEqual([['Alquiler', '98000']]);
  });

  it('CP-1790 — no recalcula lo que ya no es editable ni un período que el contrato no liquida', async () => {
    const approved = draft([generatedRent('rent', '100000')], { status: 'Aprobada' }, adjusted());
    approved.db.liquidacion.findMany.mockResolvedValue([{ id: 'liq-1' }]);
    expect(await approved.service.refreshDraftsAfterAdjustment(event)).toBe(0);
    const ended = draft([generatedRent('rent', '100000')], {}, rentContract({ status: 'Finalizado', actualEndDate: day('2026-11-30') }));
    expect(await ended.service.refreshDraftsAfterAdjustment(event)).toBe(0);
    expect(amounts(ended.db)).toEqual([['Alquiler', '100000']]);
    // Para ese período no corresponde alquiler: el borrador no coincide.
    expect((await ended.service.findOne('liq-1')).rentCheck).toMatchObject({ conforming: false, contractBillsPeriod: false, restoredTotal: '0.00' });
  });
});

describe('el mantenimiento de los borradores', () => {
  it('CP-1791 — prueba por defecto, nunca toca un borrador que coincide ni agrega alquiler al lado del puesto a mano', async () => {
    const db = fakeDb({
      liquidaciones: [
        { id: 'old', period: DEC, status: 'Borrador', dueDate: day('2026-12-10') },
        { id: 'edited', period: DEC, status: 'Revision', dueDate: day('2026-12-10') },
        { id: 'fine', period: DEC, status: 'Borrador', dueDate: day('2026-12-10') },
        { id: 'sent', period: DEC, status: 'Enviada', dueDate: day('2026-12-10') },
      ],
      lines: [
        line('o1', 'Alquiler', '100000', { liquidacionId: 'old' }),
        line('o2', 'Alquiler', '7000', { liquidacionId: 'old', sourceType: 'Manual' }),
        line('e1', 'Alquiler', '99000', { liquidacionId: 'edited', sourceType: 'Manual' }),
        line('f1', 'Alquiler', '105060', { liquidacionId: 'fine', sourceType: 'Manual' }),
        line('x1', 'Alquiler', '100000', { liquidacionId: 'sent' }),
      ],
      contract: adjusted(),
    });
    const { service, audit } = serviceOver(db);
    const linesOf = (id: string) => db.lines().filter((l: any) => l.liquidacionId === id).map((l: any) => String(l.amount));

    const dry = await service.recalculateDrafts();
    expect(dry).toMatchObject({ dryRun: true, candidates: 3, refreshed: 1, adopted: 2 });
    expect(dry.changes).toEqual([
      expect.objectContaining({ id: 'old', totalBefore: '107000.00', totalAfter: '112060.00', removed: [expect.objectContaining({ amount: '100000.00' })] }),
    ]);
    expect(dry.emittedNotConforming).toEqual([expect.objectContaining({ id: 'sent', status: 'Enviada', currentTotal: '100000.00' })]);
    expect(linesOf('old')).toEqual(['100000', '7000']);
    expect(db.liquidaciones.every((l: any) => l.expectedRentHash === null)).toBe(true);
    expect(audit.record).not.toHaveBeenCalled();

    const applied = await service.recalculateDrafts({ dryRun: false });
    expect(applied).toMatchObject({ dryRun: false, refreshed: 1, adopted: 2 });
    expect(linesOf('old')).toEqual(['105060.00', '7000']);
    expect(linesOf('edited')).toEqual(['99000']);
    expect(linesOf('fine')).toEqual(['105060']);
    expect(linesOf('sent')).toEqual(['100000']);
    expect(audit.record.mock.calls.some((c: any[]) => c[1].metadata?.operation === 'refresh-rent-lines-maintenance')).toBe(true);

    const again = await service.recalculateDrafts({ dryRun: false });
    expect(again).toMatchObject({ refreshed: 0, adopted: 0, unchanged: 3 });
    await expect(service.recalculateDrafts({ dryRun: 'no' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('la cuenta mes por mes de la corrección de un provisorio', () => {
  const JAN = day('2027-01-01');
  const provisional = { id: 'adj-p', contractId: 'c-1', periodNumber: 1, adjustmentDate: DEC, previousAmount: '100000', newAmount: '104550', isProvisional: true, trueUpOfId: null, appliedAt: DEC };
  const definitive = { ...provisional, id: 'adj-f', newAmount: '105060', isProvisional: false, trueUpOfId: 'adj-p' };
  const contract = rentContract({ rentAmount: '105060', adjustments: [provisional, definitive] });

  function world(dec: { status: string; rent: string } | null, extra: { lines?: any[]; charges?: any[]; settlements?: any[] } = {}) {
    const db = fakeDb({
      // Aprobada con su base guardada (lo que correspondía al aprobar), después del provisorio.
      liquidaciones: dec
        ? [{ id: 'dec', period: DEC, status: dec.status, dueDate: day('2026-12-10'), approvedRentNet: dec.rent, approvedAt: day('2026-12-05') }]
        : [],
      lines: [...(dec ? [generatedRent('r-dec', dec.rent, { liquidacionId: 'dec' })] : []), ...(extra.lines ?? [])],
      contract,
      adjustments: [provisional, definitive],
      charges: extra.charges,
      settlements: extra.settlements,
    });
    const built = serviceOver(db);
    return { db, service: built.service as any, audit: built.audit };
  }
  const linesFor = (w: ReturnType<typeof world>) => w.service.rentDifferenceLines(contract, JAN, DEFAULTS);

  it('CP-2400 — un mes emitido con el provisorio lleva la diferencia con su mes; con el definitivo, ninguna', async () => {
    expect(await linesFor(world({ status: 'Enviada', rent: '104550' }))).toEqual([
      expect.objectContaining({ type: 'AjusteRetroactivo', amount: '510.00', sourceId: 'adj-f', forPeriod: DEC, description: 'Corrección del ajuste provisorio de 12/2026' }),
    ]);
    expect(await linesFor(world({ status: 'Pagada', rent: '105060' }))).toEqual([]);
    // Con otra base guardada al aprobar, la diferencia es contra esa base; una mayor sale como crédito.
    expect((await linesFor(world({ status: 'Enviada', rent: '104800' })))[0]).toMatchObject({ amount: '260.00' });
    expect((await linesFor(world({ status: 'Enviada', rent: '106000' })))[0]).toMatchObject({ type: 'Descuento', amount: '940.00' });
  });

  it('CP-2745 — una liquidación aprobada antes del cambio (sin base) queda fuera de la cuenta: nunca genera una diferencia sola', async () => {
    const legacy = (isProvisional: boolean, rent: string) => {
      const w = world({ status: 'Enviada', rent });
      Object.assign(w.db.liquidaciones[0], { approvedRentNet: null, approvedAt: null, isProvisional });
      return w;
    };
    // Con el provisorio o sin él, rebajada a mano o no: se revisa a mano (CP-2800), no se cobra sola.
    expect(await linesFor(legacy(true, '100000'))).toEqual([]);
    expect(await linesFor(legacy(true, '104550'))).toEqual([]);
    expect(await linesFor(legacy(false, '100000'))).toEqual([]);
  });

  it('CP-2400 — un mes sin liquidación emitida espera; lo ya cobrado o saldado no se vuelve a cobrar', async () => {
    expect(await linesFor(world({ status: 'Revision', rent: '104550' }))).toEqual([]);
    expect(await linesFor(world(null))).toEqual([]);
    const charged = world({ status: 'Enviada', rent: '104550' }, {
      lines: [line('d-1', 'AjusteRetroactivo', '510', { liquidacionId: 'jan', sourceType: 'ContractAdjustment', forPeriod: DEC })],
    });
    charged.db.liquidaciones.push({ id: 'jan', period: JAN, status: 'Borrador', contractId: 'c-1' });
    expect(await linesFor(charged)).toEqual([]);
    // Si se anula la liquidación que la traía, vuelve a quedar pendiente.
    charged.db.liquidaciones[1].status = 'Anulada';
    expect(await linesFor(charged)).toHaveLength(1);
    // DEF-710: si el borrador que la traía se eliminó (eliminación lógica), tampoco cuenta como cobrada.
    const removed = world({ status: 'Enviada', rent: '104550' }, {
      lines: [line('d-1', 'AjusteRetroactivo', '510', { liquidacionId: 'jan', sourceType: 'ContractAdjustment', forPeriod: DEC })],
    });
    removed.db.liquidaciones.push({ id: 'jan', period: JAN, status: 'Borrador', contractId: 'c-1', deletedAt: new Date() });
    expect(await linesFor(removed)).toHaveLength(1);
    const lateCharge = world({ status: 'Enviada', rent: '100000' }, {
      charges: [{ id: 'pc', contractId: 'c-1', amount: '4550', forPeriod: DEC, status: 'Pendiente' }],
    });
    expect((await linesFor(lateCharge))[0]).toMatchObject({ amount: '510.00' });
    const settled = world({ status: 'Enviada', rent: '104550' }, { settlements: [{ contractId: 'c-1', period: DEC }] });
    expect(await linesFor(settled)).toEqual([]);
  });

  it('CP-2407 — el informe muestra lo que falta y lo que espera, y dar por saldado un mes lo cierra con su motivo', async () => {
    // El informe llega hasta el mes de hoy: el reloj queda en diciembre de 2026, el único mes del caso.
    await conRelojFijo(new Date('2026-12-20T15:00:00Z'), async () => {
      const w = world(null);
      const report = await w.service.rentDifferenceReport('c-1', '2026-12');
      expect(report).toEqual([
        expect.objectContaining({ adjustmentId: 'adj-f', total: '0.00', months: [expect.objectContaining({ period: '2026-12', status: 'waiting' })] }),
      ]);
      await expect(w.service.settleRentDifference({ contractId: '11111111-1111-4111-8111-111111111111', period: '2026-12' })).rejects.toMatchObject({ status: 400 });
      w.db.contract.findFirst.mockResolvedValue({ ...contract, id: '11111111-1111-4111-8111-111111111111' });
      w.db.contractAdjustment.findMany.mockImplementation(async () => [{ ...provisional }, { ...definitive }]);
      const after = await w.service.settleRentDifference({ contractId: '11111111-1111-4111-8111-111111111111', period: '2026-12', reason: 'Se cobró antes del sistema' });
      // El informe completo sigue mostrando el mes, saldado, con su motivo.
      expect(after).toEqual([
        expect.objectContaining({
          adjustmentId: 'adj-f',
          total: '0.00',
          months: [expect.objectContaining({ period: '2026-12', status: 'settled', settlement: expect.objectContaining({ reason: 'Se cobró antes del sistema' }) })],
        }),
      ]);
      expect(w.db.settlements).toEqual([expect.objectContaining({ period: DEC, reason: 'Se cobró antes del sistema', settledById: 'user-1' })]);
      expect(w.audit.record.mock.calls.some((c: any[]) => c[1].metadata?.operation === 'liquidacion.rent-difference.settle')).toBe(true);
      await expect(
        w.service.settleRentDifference({ contractId: '11111111-1111-4111-8111-111111111111', period: '2026-12', reason: 'Otra vez' }),
      ).rejects.toMatchObject({ response: { error: 'NOTHING_TO_SETTLE' } });
    });
  });

  it('CP-2403 — un renglón de otro módulo no cambia de tipo ni de importe; la descripción sí', async () => {
    const { service } = draft([generatedRent('rent', '100000'), line('pc', 'Cargo', '5000', { sourceType: 'PendingCharge', sourceId: 'c' })]);
    await expect(service.updateLineItem('pc', { type: 'Ajuste' })).rejects.toMatchObject({ response: { error: 'LINE_ITEM_FROM_OTHER_MODULE' } });
    await expect(service.updateLineItem('pc', { amount: '20000' })).rejects.toMatchObject({ status: 409 });
    await service.updateLineItem('pc', { amount: '5000.00', description: 'Canilla del baño' });
  });

  it('CP-2404 — un borrador que falla al recalcularse no corta el recálculo de los demás ni el cobro tardío', async () => {
    const db = fakeDb({
      liquidaciones: [
        { id: 'bad', period: DEC, status: 'Borrador', dueDate: day('2026-12-10') },
        { id: 'ok', period: JAN, status: 'Borrador', dueDate: day('2027-01-10') },
      ],
      lines: [generatedRent('b1', '100000', { liquidacionId: 'bad' }), generatedRent('o1', '100000', { liquidacionId: 'ok' })],
      contract: adjusted(),
    });
    const { service, audit } = serviceOver(db);
    const original = (service as any).refreshDraft.bind(service);
    jest.spyOn(service as any, 'refreshDraft').mockImplementation(async (...args: any[]) => {
      if (args[0] === 'bad') throw new Error('regla rota');
      return original(...args);
    });
    expect(await service.refreshDraftsAfterAdjustment({ tenantId: 'tenant-1', contractId: 'c-1', adjustmentId: 'adj-1', adjustmentDate: DEC })).toBe(1);
    const failed = audit.record.mock.calls.find((c: any[]) => c[1].metadata?.operation === 'refresh-after-adjustment-failed')![1];
    expect(failed.metadata.failed).toEqual([{ id: 'bad', error: 'regla rota' }]);
  });
});
