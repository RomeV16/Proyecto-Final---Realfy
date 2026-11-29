/**
 * Arma `InvoicesService` con el `EmissionService` real sobre una base en memoria y un ARCA de mentira que numera,
 * recuerda lo que autorizó y puede fallar de las tres formas que importan: rechazo, tiempo de espera antes de
 * autorizar y tiempo de espera después de autorizar.
 */
import { Test } from '@nestjs/testing';
import { FiscalCondition } from '@realfy/shared';
import { InvoicesService } from './invoices.service';
import { AuditService } from '../../common/audit/audit.service';
import { EmissionService } from './emission.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { ArcaService } from './arca/arca.service';
import { makeFakePrisma } from './emission-prisma.testing';
import type { FakePrismaOptions } from './emission-prisma.testing';

export const TENANT = 'tenant-1';
export const ISSUER_ID = '00000000-0000-4000-8000-000000000001';

export const ISSUER = {
  id: ISSUER_ID,
  tenantId: TENANT,
  cuit: '30-00000002-3',
  businessName: 'Emisor de Prueba',
  businessAddress: 'Calle Falsa 123',
  ingresosBrutos: null,
  fiscalCondition: FiscalCondition.ResponsableInscripto,
  delegationStatus: 'Active',
  isActive: true,
};

export type ArcaFailure = 'reject' | 'timeout-before' | 'timeout-after';

export async function buildInvoicesHarness(
  options: FakePrismaOptions & { environment?: 'simulado' | 'homologacion' | 'produccion' } = {},
) {
  const environment = options.environment ?? 'produccion';
  const fake = makeFakePrisma({ issuers: [ISSUER], ...options });
  fake.tables['arcaCertificate'] = [
    { id: 'cert-1', tenantId: TENANT, isActive: true, isProduction: environment === 'produccion', updatedAt: new Date('2026-11-01') },
  ];
  fake.client['arcaCertificate'] = {
    findFirst: jest.fn(async () => fake.tables['arcaCertificate'][0] ?? null),
  };

  /** Lo que ARCA autorizó: serie -> número -> el comprobante. Sobrevive a una falla de guardado del sistema. */
  interface Granted {
    cae: string;
    caeFchVto: string;
    docNro?: string;
    docTipo?: number;
    impTotal?: string;
    cbteFch?: string;
    concepto?: number;
    iva?: Array<{ Id: number; BaseImp: string; Importe: string }>;
  }
  const authorized = new Map<string, Map<number, Granted>>();
  const failures: ArcaFailure[] = [];
  const seriesOf = (issuerId: string, pto: number, tipo: number) => `${issuerId}:${pto}:${tipo}`;
  const lastOf = (issuerId: string, pto: number, tipo: number) =>
    Math.max(0, ...(authorized.get(seriesOf(issuerId, pto, tipo))?.keys() ?? []));

  /** Transacciones abiertas en el momento de cada llamada a ARCA: tienen que ser cero. */
  const transactionsDuringArca: number[] = [];
  const emit = jest.fn(async (_tenant: string, issuerId: string, payload: any, numero: number, _environment?: string, options?: { beforeCae?: () => Promise<void> }) => {
    // Como el servicio real: justo antes de pedir el CAE se anota en el intento que se pidió (si no se puede, el CAE no se pide).
    await options?.beforeCae?.();
    transactionsDuringArca.push(fake.openTransactions());
    const failure = failures.shift();
    if (failure === 'reject') {
      throw Object.assign(new Error('AFIP WSFEv1 error 10015: rechazado'), { afipCode: '10015', afipRejected: true });
    }
    if (failure === 'timeout-before') throw new Error('WSFEv1 request timed out');
    const expected = lastOf(issuerId, payload.puntoDeVenta, payload.cbteTipo) + 1;
    if (numero !== expected) {
      throw Object.assign(new Error(`AFIP WSFEv1 error 10016: debe ser ${expected}`), { afipCode: '10016', afipRejected: true, numberTaken: true });
    }
    const serie = seriesOf(issuerId, payload.puntoDeVenta, payload.cbteTipo);
    const granted: Granted = {
      cae: `7000000000${String(numero).padStart(4, '0')}`,
      caeFchVto: '2026-12-31',
      docNro: String(payload.docNro).replace(/\D/g, '') || '0',
      docTipo: payload.docTipo,
      impTotal: String(payload.amount),
      cbteFch: payload.cbteFch ? payload.cbteFch.toISOString().slice(0, 10) : undefined,
      concepto: payload.concepto,
    };
    authorized.set(serie, (authorized.get(serie) ?? new Map()).set(numero, granted));
    if (failure === 'timeout-after') throw new Error('WSFEv1 request timed out');
    return { ...granted, numero, raw: {} };
  });
  const arca = {
    emit,
    emitNotaCredito: emit,
    getLastVoucher: jest.fn(async (_t: string, issuerId: string, pto: number, tipo: number) => lastOf(issuerId, pto, tipo)),
    getVoucher: jest.fn(async (_t: string, issuerId: string, pto: number, tipo: number, numero: number) => {
      const g = authorized.get(seriesOf(issuerId, pto, tipo))?.get(numero);
      if (!g) return null;
      return {
        CAE: g.cae,
        CAEFchVto: g.caeFchVto,
        CbteFch: g.cbteFch ?? '2026-01-01',
        CbteDesde: numero,
        PtoVta: pto,
        CbteTipo: tipo,
        DocTipo: g.docTipo ?? 80,
        DocNro: g.docNro ?? '0',
        Concepto: g.concepto ?? 1,
        ImpTotal: g.impTotal ?? '0.00',
        ImpNeto: g.impTotal ?? '0.00',
        ImpIVA: '0.00',
        ImpTotConc: '0.00',
        ImpOpEx: '0.00',
        ImpTrib: '0.00',
        MonId: 'PES',
        MonCotiz: '1',
        ...(g.iva ? { Iva: g.iva } : {}),
      };
    }),
  };

  const audit = { record: jest.fn(async () => undefined) };
  const module = await Test.createTestingModule({
    providers: [
      InvoicesService,
      { provide: AuditService, useValue: audit },
      EmissionService,
      { provide: PrismaService, useValue: { client: fake.client } },
      { provide: TenantContextService, useValue: { getTenantId: () => TENANT } },
      { provide: ArcaService, useValue: arca },
    ],
  }).compile();

  return {
    service: module.get(InvoicesService),
    emission: module.get(EmissionService),
    audit,
    fake,
    arca,
    authorized,
    /** Un comprobante que ARCA tiene y el sistema no (emitido por fuera). */
    addExternal: (numero: number, extra: Partial<Granted> = {}, pto = 1, tipo = 1) => {
      const serie = seriesOf(ISSUER_ID, pto, tipo);
      authorized.set(
        serie,
        (authorized.get(serie) ?? new Map()).set(numero, {
          cae: `6000000000${String(numero).padStart(4, '0')}`,
          caeFchVto: '2026-12-31',
          docNro: '27999999990',
          docTipo: 80,
          impTotal: '555.00',
          cbteFch: '2026-11-20',
          ...extra,
        }),
      );
    },
    transactionsDuringArca,
    /** Las próximas llamadas a ARCA fallan así, en orden. */
    armArca: (...modes: ArcaFailure[]) => failures.push(...modes),
    comprobantes: () => fake.tables['comprobante'],
    attempts: () => fake.tables['emissionAttempt'],
  };
}
