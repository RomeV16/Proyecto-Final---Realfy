import { createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';

/**
 * Escenario de una inmobiliaria para fijar la salida de `GET /dashboard/stats`, `GET /dashboard/delinquency-rate`,
 * `GET /payments/debt` y los reportes. Los ids son fijos (con el prefijo de la inmobiliaria) y los datos se arman
 * contra el día `2026-06-15`: con el reloj fijo en ese día, la salida es siempre la misma.
 *
 * Cubre varios contratos y monedas, liquidaciones en todos los estados, pagos parciales, de más y anulados, una
 * liquidación cerrada sin cobro, una propiedad eliminada, comprobantes con notas de crédito (en el ambiente y fuera de
 * él, del sistema y externos) y la cuenta corriente del locador con una reversión de anulación.
 */
export const PANEL_NOW = new Date('2026-06-15T15:00:00.000Z');

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Id fijo con forma de UUID (los filtros de los reportes lo exigen) que sale del prefijo de la inmobiliaria y del nombre. */
export function panelId(prefix: string, n: string): string {
  const h = createHash('md5').update(`${prefix}-${n}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function seedPanelScenario(prisma: PrismaClient, tenantId: string, prefix: string) {
  const id = (n: string) => panelId(prefix, n);

  const person = (n: string, firstName: string, lastName: string) =>
    prisma.person.create({ data: { id: id(n), tenantId, firstName, lastName } });
  await person('o1', 'Olga', 'Propietaria');
  await person('o2', 'Omar', 'Locador');
  await person('t1', 'Tomás', 'Inquilino');
  await person('t2', 'Teresa', 'Arrendataria');
  await person('t3', 'Tania', 'Residente');
  await person('t4', 'Tito', 'Ocupante');

  const property = (n: string, title: string, type = 'Departamento', deletedAt: Date | null = null) =>
    prisma.property.create({ data: { id: id(n), tenantId, title, type: type as any, street: `Calle ${n}`, number: '100', deletedAt } });
  await property('p1', 'Depto Palermo');
  await property('p2', 'Casa Belgrano', 'Casa');
  await property('p3', 'Local Centro', 'Local');
  await property('p4', 'Terreno Norte', 'Terreno');
  await property('p5', 'Oficina Puerto', 'Oficina');
  await property('p6', 'Depto Caballito');
  await property('p7', 'Depto Eliminado', 'Departamento', new Date('2026-05-20T10:00:00.000Z'));

  const operation = (n: string, propertyId: string, operationType: string, state: string, price: string | null, currency: string) =>
    prisma.propertyOperation.create({
      data: { id: id(n), tenantId, propertyId: id(propertyId), operationType: operationType as any, state: state as any, price, currency: currency as any },
    });
  await operation('op1', 'p1', 'Alquiler', 'Alquilado', '150000.00', 'ARS');
  await operation('op2', 'p1', 'Venta', 'Disponible', '90000.00', 'USD');
  await operation('op3', 'p2', 'Alquiler', 'Disponible', '200000.50', 'ARS');
  await operation('op4', 'p3', 'Alquiler', 'Archivado', '80000.00', 'ARS');
  await operation('op5', 'p4', 'Venta', 'Disponible', '120000.00', 'USD');
  await operation('op6', 'p5', 'Alquiler', 'Ocupado', '800.00', 'USD');
  await operation('op7', 'p6', 'Alquiler', 'Alquilado', '90000.00', 'ARS');
  await operation('op8', 'p7', 'Alquiler', 'Alquilado', '70000.00', 'ARS');

  const contract = (
    n: string,
    propertyId: string,
    status: string,
    rentAmount: string,
    rentCurrency: string,
    endDate: string,
    tenantPerson: string,
  ) =>
    prisma.contract.create({
      data: {
        id: id(n),
        tenantId,
        propertyId: id(propertyId),
        contractType: 'Alquiler',
        status: status as any,
        startDate: d('2025-01-01'),
        endDate: d(endDate),
        rentAmount,
        rentCurrency: rentCurrency as any,
        adjustmentType: 'IPC',
        adjustmentPeriod: 'Trimestral',
        persons: {
          create: [
            { id: id(`${n}-own`), tenantId, personId: id('o1'), role: 'Propietario' },
            { id: id(`${n}-inq`), tenantId, personId: id(tenantPerson), role: 'Inquilino' },
          ],
        },
      },
    });
  await contract('c1', 'p1', 'Activo', '150000.00', 'ARS', '2026-07-10', 't1');
  await contract('c2', 'p2', 'Activo', '200000.50', 'ARS', '2026-08-14', 't2');
  await contract('c3', 'p5', 'Activo', '800.00', 'USD', '2026-06-15', 't3');
  await contract('c4', 'p6', 'Activo', '90000.00', 'ARS', '2026-09-20', 't4');
  await contract('c5', 'p7', 'Activo', '70000.00', 'ARS', '2027-01-01', 't1');
  await contract('c6', 'p3', 'Vencido', '50000.00', 'ARS', '2026-03-31', 't2');

  await prisma.contractCommission.create({
    data: { id: id('cm1'), tenantId, contractId: id('c1'), type: 'FixedPercent', percentage: '5.00' },
  });
  await prisma.contractCommission.create({
    data: { id: id('cm2'), tenantId, contractId: id('c2'), type: 'FixedAmount', fixedAmount: '1500.00', currency: 'USD' },
  });
  await prisma.contractCommission.create({
    data: { id: id('cm3'), tenantId, contractId: id('c3'), type: 'FixedPercent', percentage: '3.50' },
  });

  // ─── Liquidaciones y cobros ────────────────────────────
  const liq = (
    n: string,
    contractId: string,
    period: string,
    status: string,
    total: string,
    due: string,
    currency = 'ARS',
    extra: Record<string, unknown> = {},
  ) =>
    prisma.liquidacion.create({
      data: {
        id: id(n),
        tenantId,
        contractId: id(contractId),
        period: d(period),
        status: status as any,
        dueDate: d(due),
        subtotal: total,
        total,
        currency: currency as any,
        ...extra,
      },
    });
  const pay = (
    n: string,
    liquidacionId: string,
    amount: string,
    paidAt: string,
    currency = 'ARS',
    extra: Record<string, unknown> = {},
  ) =>
    prisma.payment.create({
      data: {
        id: id(n),
        tenantId,
        liquidacionId: id(liquidacionId),
        amount,
        currency: currency as any,
        method: 'Transferencia',
        paidAt: new Date(`${paidAt}T12:00:00.000Z`),
        // El orden de alta de los cobros es el de la tabla: los reportes arman sus filas en ese orden.
        createdAt: new Date(Date.UTC(2026, 0, 1) + ++paymentSeq * 1000),
        ...extra,
      },
    });
  let paymentSeq = 0;
  const voided = { voidedAt: new Date('2026-06-01T10:00:00.000Z'), voidReason: 'Duplicado' };

  // C1 (ARS)
  await liq('l-a1', 'c1', '2025-12-01', 'Pagada', '150000.00', '2025-12-10');
  await pay('pa1', 'l-a1', '150000.00', '2025-12-08');
  await liq('l-a2', 'c1', '2026-01-01', 'Pagada', '12000.00', '2026-01-10', 'ARS', { closedWithoutPaymentAt: new Date('2026-01-31T10:00:00.000Z') });
  await liq('l-a3', 'c1', '2026-02-01', 'Vencida', '150000.00', '2026-02-10');
  await pay('pa3', 'l-a3', '60000.00', '2026-02-12');
  await pay('pa3v', 'l-a3', '30000.00', '2026-02-13', 'ARS', voided);
  await liq('l-a4', 'c1', '2026-03-01', 'Enviada', '155000.50', '2026-03-10');
  await liq('l-a5', 'c1', '2026-04-01', 'Pagada', '165000.00', '2026-04-10');
  await pay('pa5a', 'l-a5', '100000.10', '2026-04-05');
  await pay('pa5b', 'l-a5', '64999.90', '2026-04-20');
  await pay('pa5v', 'l-a5', '5000.00', '2026-04-21', 'ARS', voided);
  await liq('l-a6', 'c1', '2026-05-01', 'Enviada', '165000.00', '2026-06-14');
  await pay('pa6', 'l-a6', '170000.00', '2026-06-02');
  await liq('l-a7', 'c1', '2026-06-01', 'Enviada', '180000.75', '2026-06-20');
  await pay('pa7', 'l-a7', '30000.25', '2026-06-10');

  // C2 (ARS, comisión fija en dólares) y un cobro viejo en euros
  await liq('l-b1', 'c2', '2024-03-01', 'Pagada', '500.00', '2024-03-10', 'EUR');
  await pay('pb1', 'l-b1', '500.00', '2024-03-08', 'EUR');
  await liq('l-b2', 'c2', '2026-03-01', 'Revision', '200000.50', '2026-03-10');
  await liq('l-b3', 'c2', '2026-04-01', 'Borrador', '200000.50', '2026-04-10');
  await liq('l-b4', 'c2', '2026-05-01', 'Anulada', '200000.50', '2026-05-10');
  await liq('l-b5', 'c2', '2026-06-01', 'Pagada', '200000.50', '2026-06-10');
  await pay('pb5', 'l-b5', '200000.50', '2026-06-03');

  // C3 (USD)
  await liq('l-c1', 'c3', '2026-04-01', 'Enviada', '800.00', '2026-04-10', 'USD');
  await liq('l-c2', 'c3', '2026-05-01', 'Vencida', '800.00', '2026-05-10', 'USD');
  await pay('pc2', 'l-c2', '300.00', '2026-05-15', 'USD');
  await liq('l-c3', 'c3', '2026-06-01', 'Pagada', '800.00', '2026-06-10', 'USD');
  await pay('pc3', 'l-c3', '800.00', '2026-06-05', 'USD');

  // C4 (ARS)
  await liq('l-d1', 'c4', '2025-09-01', 'Vencida', '100000.00', '2025-09-10');
  await liq('l-d2', 'c4', '2026-05-01', 'Aprobada', '90000.00', '2026-05-11');
  await liq('l-d3', 'c4', '2026-06-01', 'Enviada', '90000.00', '2026-06-15');

  // C5 (propiedad eliminada)
  await liq('l-e1', 'c5', '2026-05-01', 'Pagada', '70000.00', '2026-05-10');
  await pay('pe1', 'l-e1', '70000.00', '2026-05-12');
  await liq('l-e2', 'c5', '2026-06-01', 'Enviada', '70000.00', '2026-06-01');
  await pay('pe2', 'l-e2', '20000.00', '2026-06-12');

  // C6 (contrato vencido con deuda)
  await liq('l-f1', 'c6', '2026-03-01', 'Enviada', '50000.00', '2026-03-12');
  await liq('l-f2', 'c6', '2026-06-01', 'Pendiente', '50000.00', '2026-06-25');

  // ─── Comprobantes ──────────────────────────────────────
  await prisma.arcaIssuer.create({
    data: { id: id('iss'), tenantId, cuit: '20111111112', businessName: 'Inmobiliaria de Prueba', fiscalCondition: 'ResponsableInscripto' },
  });
  let numero = 0;
  const voucher = (
    n: string,
    paymentId: string | null,
    cbteTipo: number,
    type: string,
    total: string,
    currency: string,
    extra: Record<string, unknown> = {},
  ) =>
    prisma.comprobante.create({
      data: {
        id: id(n),
        tenantId,
        issuerId: id('iss'),
        paymentId: paymentId ? id(paymentId) : null,
        type: type as any,
        cbteTipo,
        puntoDeVenta: 1,
        numero: ++numero,
        environment: 'simulado',
        cbteFch: d('2026-04-20'),
        docTipo: 96,
        docNro: '30111222',
        impTotal: total,
        impNeto: total,
        impIva: '0.00',
        impExento: '0.00',
        currency: currency as any,
        cae: '70000000000001',
        caeFchVto: d('2026-12-31'),
        emittedAt: new Date('2026-04-20T12:00:00.000Z'),
        ...extra,
      },
    });
  // Factura con nota de crédito que también cuelga del cobro.
  await voucher('v1', 'pa5a', 11, 'FacturaC', '100000.10', 'ARS');
  await voucher('v1n', 'pa5a', 13, 'NotaCreditoC', '20000.00', 'ARS', { originalComprobanteId: id('v1') });
  // Factura con nota de crédito que solo cuelga de la factura.
  await voucher('v2', 'pa5b', 11, 'FacturaC', '64999.90', 'ARS');
  await voucher('v2n', null, 13, 'NotaCreditoC', '4999.90', 'ARS', { originalComprobanteId: id('v2') });
  // Nota de débito, factura en dólares, factura externa, de otro ambiente y anulada.
  await voucher('v3d', 'pa3', 12, 'NotaDebitoC', '1500.00', 'ARS');
  await voucher('v4', 'pc3', 6, 'FacturaB', '800.00', 'USD');
  await voucher('v5x', 'pa1', 11, 'FacturaC', '150000.00', 'ARS', { origin: 'externo' });
  await voucher('v6h', 'pb5', 11, 'FacturaC', '200000.50', 'ARS', { environment: 'homologacion' });
  await voucher('v7a', 'pe1', 11, 'FacturaC', '70000.00', 'ARS', { status: 'Anulado' });
  await voucher('v8', 'pb5', 11, 'FacturaC', '200000.50', 'ARS');
  await voucher('v8n', null, 13, 'NotaCreditoC', '50.00', 'USD', { originalComprobanteId: id('v8') });

  // ─── Cuenta corriente del locador y rendiciones ────────
  const ledger = (
    n: string,
    type: string,
    amount: string,
    date: string,
    period: string,
    sourceType: string,
    sourceId: string,
    extra: Record<string, unknown> = {},
  ) =>
    prisma.ownerLedgerEntry.create({
      data: {
        id: id(n),
        tenantId,
        personId: id('o1'),
        contractId: id('c1'),
        propertyId: id('p1'),
        type: type as any,
        amount,
        currency: 'ARS',
        date: d(date),
        period: d(period),
        description: n,
        sourceType,
        sourceId,
        ...extra,
      },
    });
  await ledger('e1', 'Comision', '-5000.00', '2026-04-20', '2026-04-01', 'Payment', id('pa5a'));
  await ledger('e1r', 'Comision', '5000.00', '2026-04-25', '2026-04-01', 'PaymentVoid', id('e1'));
  await ledger('e2', 'Comision', '-3000.00', '2026-03-10', '2026-03-01', 'Payment', id('pa3'));
  await ledger('e2r', 'Comision', '3000.00', '2026-04-05', '2026-04-01', 'PaymentVoid', id('e2'));
  await ledger('e3', 'Honorario', '-1200.00', '2026-04-20', '2026-04-01', 'Payment', id('pa5b'));
  await ledger('e4', 'Comision', '-2500.50', '2026-05-12', '2026-05-01', 'Payment', id('pa6'), { contractId: id('c2'), propertyId: id('p2'), personId: id('o2') });
  await ledger('e5', 'Comision', '-90.00', '2026-06-05', '2026-06-01', 'Payment', id('pc3'), { contractId: id('c3'), propertyId: id('p5'), currency: 'USD' });
  await ledger('e6', 'Transferencia', '-100000.00', '2026-05-10', '2026-05-01', 'Transfer', id('x1'));
  await ledger('e7', 'EntregaEfectivo', '-20000.00', '2026-06-02', '2026-06-01', 'Cash', id('x2'));
  await ledger('e8', 'Transferencia', '-300.00', '2026-06-04', '2026-06-01', 'Transfer', id('x3'), { currency: 'USD' });
  await ledger('e9', 'Transferencia', '-1000.00', '2027-01-05', '2027-01-01', 'Transfer', id('x4'));
  await ledger('e10', 'Alquiler', '150000.00', '2026-06-02', '2026-06-01', 'Payment', id('pa6'));

  await prisma.ownerRendicion.create({
    data: {
      id: id('r1'),
      tenantId,
      contractId: id('c1'),
      ownerId: id('o1'),
      period: d('2026-03-01'),
      status: 'Depositada',
      rentCollected: '150000.00',
      commissionAmount: '7500.00',
      adminFeeAmount: '1000.00',
      deductionTotal: '0.00',
      netDeposit: '141500.00',
      depositedAt: new Date('2026-03-15T12:00:00.000Z'),
    },
  });
  await prisma.ownerRendicion.create({
    data: {
      id: id('r2'),
      tenantId,
      contractId: id('c2'),
      ownerId: id('o2'),
      period: d('2026-02-01'),
      status: 'Borrador',
      rentCollected: '200000.50',
      commissionAmount: '10000.00',
      adminFeeAmount: '0.00',
      deductionTotal: '0.00',
      netDeposit: '190000.50',
    },
  });

  // ─── Reclamos y servicios ──────────────────────────────
  await prisma.ticket.create({ data: { id: id('tk1'), tenantId, propertyId: id('p1'), title: 'Pérdida de agua', priority: 'Urgente', status: 'Abierto' as any, createdAt: new Date('2026-06-10T10:00:00.000Z') } });
  await prisma.ticket.create({ data: { id: id('tk2'), tenantId, propertyId: id('p2'), title: 'Cerradura', priority: 'Baja', status: 'Abierto' as any, createdAt: new Date('2026-06-11T10:00:00.000Z') } });
  await prisma.ticket.create({ data: { id: id('tk3'), tenantId, propertyId: id('p7'), title: 'De la eliminada', priority: 'Alta', status: 'Abierto' as any } });
  await prisma.ticket.create({ data: { id: id('tk4'), tenantId, propertyId: id('p1'), title: 'Resuelto', priority: 'Alta', status: 'Resuelto' as any } });
}
