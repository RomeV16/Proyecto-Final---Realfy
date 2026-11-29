/**
 * AfipSDK test shim — deterministic fake for unit tests and e2e CI.
 *
 * Usage A (Jest module mock, automatic via __mocks__ directory convention):
 *   jest.mock('@afipsdk/afip.js', () => require('./src/modules/invoices/arca/__mocks__/afip-mock').MockAfipConstructor);
 *
 * Usage B (env flag in ArcaClientFactory):
 *   Set ARCA_MOCK=1 in the environment. ArcaClientFactory checks this flag
 *   before requiring the real AfipSDK and substitutes this shim instead.
 *
 * Usage C (Playwright / e2e):
 *   The test server is started with ARCA_MOCK=1. All AFIP calls are intercepted
 *   at the ArcaClientFactory level, returning deterministic data without network access.
 *
 * Deterministic responses:
 *   - createVoucher  → CAE = '12345678901234', CAEFchVto = today + 10 days
 *   - getLastVoucher → el último número guardado en la base para la serie (0 si no hay)
 *   - getVoucher     → FECompConsultar: el comprobante autorizado con ese número
 *   - fallas         → MockAfip.armFailure('reject' | 'timeout-before' | 'timeout-after')
 *   - getSalesPoints → [{ Nro: 1, EmisionTipo: 'Web Services', Bloqueado: 'N' }]
 *   - getServerStatus → { AppServer: 'OK', AuthServer: 'OK', DbServer: 'OK' }
 *   - getTaxpayerDetails → minimal CUIT info struct
 *
 * All methods are implemented as async functions returning Promises so they
 * match the real AfipSDK interface.
 *
 * IMPORTANT: This file is NOT for production. It is committed only as a test
 * utility and must never be loaded in a production build.
 */

// ─── Deterministic date helper ─────────────────────────────────────────────────

function futureDateString(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0]; // yyyy-mm-dd
}

// ─── Numeración y fallas del simulador ────────────────────────────────────────

/**
 * Lo que el simulador necesita saber de la base: el último número emitido en una serie y, dado un número, el
 * comprobante ya guardado. Lo arma `ArcaClientFactory` con Prisma. El simulador no lleva contadores propios en
 * memoria: tras un reinicio sigue en el número que dejó la base, como ARCA, que recuerda lo que autorizó.
 */
export interface MockNumbering {
  last(ptoVta: number, cbteTipo: number): Promise<number>;
  find(
    ptoVta: number,
    cbteTipo: number,
    numero: number,
  ): Promise<{ cae: string; caeFchVto: string; impTotal: string; docTipo: number; docNro: string; cbteFch: string } | null>;
}

export type MockFailureMode =
  /** ARCA rechaza el comprobante (error definitivo: no queda nada autorizado). */
  | 'reject'
  /** El pedido no llega a ARCA: tiempo de espera sin que se autorice nada. */
  | 'timeout-before'
  /** ARCA autoriza el comprobante pero la respuesta se pierde: tiempo de espera con el CAE ya emitido. */
  | 'timeout-after';

interface MockAuthorization {
  numero: number;
  cae: string;
  caeFchVto: string;
  impTotal: string;
  docTipo: number;
  docNro: string;
  cbteFch: string;
  concepto: number;
  impNeto: string;
  impIva: string;
}

/** Lo que el simulador autorizó en este proceso y todavía puede no estar guardado en la base. */
const _authorized = new Map<string, MockAuthorization>();
const _failures: MockFailureMode[] = [];

function serieKey(cuit: string, ptoVta: number, cbteTipo: number): string {
  return `${cuit}:${ptoVta}:${cbteTipo}`;
}

function afipError(code: string, message: string): Error {
  const err = new Error(`AFIP WSFEv1 error ${code}: ${message}`);
  (err as any).afipCode = code;
  (err as any).afipMsg = message;
  (err as any).afipRejected = true;
  return err;
}

// ─── Mock ElectronicBilling service ───────────────────────────────────────────

class MockElectronicBilling {
  private cuit: string;

  constructor(cuit: string, private readonly numbering?: MockNumbering) {
    this.cuit = String(cuit).replace(/-/g, '');
  }

  private async lastNumber(ptoVta: number, cbteTipo: number): Promise<number> {
    const fromDb = (await this.numbering?.last(ptoVta, cbteTipo)) ?? 0;
    let fromMemory = 0;
    for (const [key, auth] of _authorized) {
      if (key.startsWith(`${serieKey(this.cuit, ptoVta, cbteTipo)}:`)) fromMemory = Math.max(fromMemory, auth.numero);
    }
    return Math.max(fromDb, fromMemory);
  }

  async createVoucher(data: any): Promise<any> {
    const ptoVta = Number(data.PtoVta ?? 1);
    const cbteTipo = Number(data.CbteTipo ?? 1);
    const failure = _failures.shift();
    if (failure === 'reject') throw afipError('10015', 'El comprobante fue rechazado por el simulador');
    if (failure === 'timeout-before') throw new Error('WSFEv1 request timed out');

    // ARCA exige que el número sea el siguiente al último autorizado (error 10016).
    const expected = (await this.lastNumber(ptoVta, cbteTipo)) + 1;
    const numero = Number(data.CbteDesde ?? expected);
    if (numero !== expected) {
      throw afipError('10016', `El número de comprobante debe ser el próximo al último autorizado (${expected})`);
    }
    const authorization: MockAuthorization = {
      numero,
      cae: '12345678901234',
      caeFchVto: futureDateString(10),
      impTotal: String(data.ImpTotal ?? '0'),
      docTipo: Number(data.DocTipo ?? 99),
      docNro: String(data.DocNro ?? '0'),
      cbteFch: String(data.CbteFch ?? '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
      concepto: Number(data.Concepto ?? 1),
      impNeto: String(data.ImpNeto ?? '0'),
      impIva: String(data.ImpIVA ?? '0'),
    };
    _authorized.set(`${serieKey(this.cuit, ptoVta, cbteTipo)}:${numero}`, authorization);
    if (failure === 'timeout-after') throw new Error('WSFEv1 request timed out');

    return {
      CAE: authorization.cae,
      CAEFchVto: authorization.caeFchVto,
      CbteDesde: numero,
      CbteHasta: numero,
      Resultado: 'A',
      Reproceso: 'N',
      FeCabResp: {
        Cuit: this.cuit,
        PtoVta: ptoVta,
        CbteTipo: cbteTipo,
        CbteDesde: numero,
        CbteHasta: numero,
        Resultado: 'A',
      },
    };
  }

  async getLastVoucher(ptoVta: number, cbteTipo: number): Promise<number> {
    return this.lastNumber(ptoVta, cbteTipo);
  }

  /** FECompConsultar: el comprobante autorizado con ese número, o `null`, con los mismos campos que devuelve ARCA. */
  async getVoucher(ptoVta: number, cbteTipo: number, numero: number): Promise<any | null> {
    const own = _authorized.get(`${serieKey(this.cuit, ptoVta, cbteTipo)}:${numero}`);
    const stored = own ? null : await this.numbering?.find(ptoVta, cbteTipo, numero);
    const base = own
      ? { cae: own.cae, caeFchVto: own.caeFchVto, impTotal: own.impTotal, docTipo: own.docTipo, docNro: own.docNro, cbteFch: own.cbteFch }
      : stored;
    if (!base) return null;
    return {
      CAE: base.cae,
      CAEFchVto: base.caeFchVto,
      CbteFch: base.cbteFch,
      CbteDesde: numero,
      PtoVta: ptoVta,
      CbteTipo: cbteTipo,
      DocTipo: base.docTipo,
      DocNro: base.docNro,
      Concepto: own?.concepto ?? 1,
      ImpTotal: base.impTotal,
      ImpNeto: own?.impNeto ?? base.impTotal,
      ImpIVA: own?.impIva ?? '0',
      ImpTotConc: '0',
      ImpOpEx: '0',
      ImpTrib: '0',
      MonId: 'PES',
      MonCotiz: '1',
    };
  }

  async getSalesPoints(): Promise<any[]> {
    return [
      { Nro: 1, EmisionTipo: 'Web Services', Bloqueado: 'N', FchBaja: null },
    ];
  }

  async getServerStatus(): Promise<any> {
    return {
      AppServer: 'OK',
      AuthServer: 'OK',
      DbServer: 'OK',
    };
  }

  async getTaxpayerDetails(cuit: string): Promise<any> {
    return {
      idPersona: cuit.replace(/-/g, ''),
      tipoClave: 'CUIT',
      estadoClave: 'ACTIVO',
      nombre: 'MOCK PERSONA TEST',
      domicilio: [],
      actividades: [],
      impuestos: [{ idImpuesto: 32, descripcion: 'IVA' }],
    };
  }

  async getVoucherTypes(): Promise<any[]> {
    return [{ Id: 1, Desc: 'Factura A' }, { Id: 11, Desc: 'Factura C' }];
  }

  async getDocumentTypes(): Promise<any[]> {
    return [{ Id: 80, Desc: 'CUIT' }, { Id: 99, Desc: 'Sin identificar' }];
  }

  async getAliquotTypes(): Promise<any[]> {
    return [{ Id: 3, Desc: '0%' }, { Id: 5, Desc: '21%' }];
  }

  async getConceptTypes(): Promise<any[]> {
    return [{ Id: 1, Desc: 'Productos' }, { Id: 2, Desc: 'Servicios' }];
  }

  async getCondicionIvaReceptor(): Promise<any[]> {
    return [
      { Id: 1, Desc: 'IVA Responsable Inscripto' },
      { Id: 5, Desc: 'Consumidor Final' },
      { Id: 6, Desc: 'Responsable Monotributo' },
    ];
  }
}

// ─── Mock AfipSDK constructor ──────────────────────────────────────────────────

export class MockAfip {
  readonly CUIT: string;
  readonly options: Record<string, any>;
  readonly ElectronicBilling: MockElectronicBilling;

  // Expose PEM fields so _zeroClient() in ArcaClientFactory can null them out
  CERT: string | null;
  PRIVATEKEY: string | null;

  constructor(options: { CUIT: string | number; cert?: string; key?: string; numbering?: MockNumbering; [k: string]: any }) {
    this.CUIT = String(options.CUIT);
    this.options = options;
    this.CERT = options.cert ?? null;
    this.PRIVATEKEY = options.key ?? null;
    this.ElectronicBilling = new MockElectronicBilling(this.CUIT, options.numbering);
  }

  /**
   * Olvida lo que el simulador autorizó en memoria y las fallas armadas. Simula un reinicio del proceso: la
   * numeración sigue desde la base.
   */
  static resetCounters(): void {
    _authorized.clear();
    _failures.length = 0;
  }

  /** Arma la falla de las próximas emisiones (una por cada modo, en orden). */
  static armFailure(...modes: MockFailureMode[]): void {
    _failures.push(...modes);
  }
}

/**
 * Drop-in replacement for `require('@afipsdk/afip.js')`.
 * Use as the mock factory function in jest.mock().
 */
export const MockAfipConstructor =
  // Fuera de Jest (servidor levantado con ARCA_MOCK=1) no existe `jest`, y
  // referenciarlo al cargar el modulo tiraba abajo la primera emision.
  typeof jest !== 'undefined'
    ? jest.fn().mockImplementation((opts: any) => new MockAfip(opts))
    : (function (opts: ConstructorParameters<typeof MockAfip>[0]) {
        return new MockAfip(opts);
      } as unknown as jest.Mock);

/**
 * Reset everything between tests.
 */
export function resetAfipMock(): void {
  MockAfip.resetCounters();
  if (typeof jest !== 'undefined') MockAfipConstructor.mockClear();
}

// Default export matches the require() shape of the real module
export default MockAfipConstructor;
