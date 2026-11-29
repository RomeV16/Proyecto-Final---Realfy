import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import Decimal from 'decimal.js';
import {
  FiscalCondition,
  IVA_RATES,
  canonicalCuit,
  formatDateAR,
  formatMoneyAR,
  formatPeriodAR,
  monthStartUTC,
  propertyLabel,
} from '@realfy/shared';
import { PdfRendererService, pageFooter } from '../../common/pdf/pdf-renderer.service';
import { isPrintableCuit } from '../../common/documents/tenant-cuit';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const QRCode = require('qrcode');

// ─── Fiscal QR per RG 4892/2020 ─────────────────────────

/**
 * Parameters for the ARCA fiscal QR code per RG 4892/2020.
 */
export interface FiscalQrParams {
  /** Emission date YYYY-MM-DD */
  fecha: string;
  /** Emisor CUIT as number (no dashes) */
  cuit: number;
  /** Punto de venta */
  ptoVta: number;
  /** ARCA CbteTipo code */
  tipoCmp: number;
  /** Comprobante number */
  nroCmp: number;
  /** Total amount as float */
  importe: number;
  /** Currency code (PES, DOL, etc.) */
  moneda: string;
  /** Exchange rate */
  ctz: number;
  /** Receptor document type (80=CUIT, 96=DNI, 99=CF) */
  tipoDocRec: number;
  /** Receptor document number as number (no dashes) */
  nroDocRec: number;
  /** Authorization type: E = CAE, A = CAEA */
  tipoCodAut: string;
  /** CAE as number */
  codAut: number;
}

/**
 * Build the ARCA fiscal QR URL per RG 4892/2020.
 * Pure function — fully unit-testable.
 *
 * URL format: https://www.afip.gob.ar/fe/qr/?p={base64(JSON)}
 */
function buildFiscalQrUrl(params: FiscalQrParams): string {
  const payload = {
    ver: 1,
    fecha: params.fecha,
    cuit: params.cuit,
    ptoVta: params.ptoVta,
    tipoCmp: params.tipoCmp,
    nroCmp: params.nroCmp,
    importe: params.importe,
    moneda: params.moneda,
    ctz: params.ctz,
    tipoDocRec: params.tipoDocRec,
    nroDocRec: params.nroDocRec,
    tipoCodAut: params.tipoCodAut,
    codAut: params.codAut,
  };

  const jsonStr = JSON.stringify(payload);
  const base64 = Buffer.from(jsonStr).toString('base64');
  return `https://www.afip.gob.ar/fe/qr/?p=${base64}`;
}

/**
 * Strip dashes from a CUIT/DNI string and convert to number.
 */
function cuitToNumber(cuit: string): number {
  return Number(cuit.replace(/-/g, ''));
}

// ─── Comprobante type labels ────────────────────────────

function getComprobanteTypeName(cbteTipo: number): string {
  const names: Record<number, string> = {
    1: 'Factura',
    2: 'Nota de Débito',
    3: 'Nota de Crédito',
    6: 'Factura',
    7: 'Nota de Débito',
    8: 'Nota de Crédito',
    11: 'Factura',
    12: 'Nota de Débito',
    13: 'Nota de Crédito',
  };
  return names[cbteTipo] ?? 'Comprobante';
}

function getComprobanteLetter(cbteTipo: number): string {
  if (cbteTipo >= 1 && cbteTipo <= 3) return 'A';
  if (cbteTipo >= 6 && cbteTipo <= 8) return 'B';
  if (cbteTipo >= 11 && cbteTipo <= 13) return 'C';
  return '?';
}

function formatPuntoDeVentaNumero(
  puntoDeVenta: number,
  numero: number,
): string {
  const pv = String(puntoDeVenta).padStart(4, '0');
  const num = String(numero).padStart(8, '0');
  return `${pv}-${num}`;
}

function getIsoDate(date: Date | string): string {
  const d = new Date(date);
  return d.toISOString().split('T')[0];
}

const FISCAL_CONDITION_LABEL: Record<string, string> = {
  [FiscalCondition.ResponsableInscripto]: 'IVA Responsable Inscripto',
  [FiscalCondition.Monotributista]: 'Monotributista',
  [FiscalCondition.Exento]: 'IVA Exento',
  [FiscalCondition.ConsumidorFinal]: 'Consumidor Final',
  [FiscalCondition.NoResponsable]: 'No Responsable',
};

// ─── PDF Data Interfaces ────────────────────────────────

export interface ComprobantePdfData {
  id: string;
  cbteTipo: number;
  puntoDeVenta: number;
  numero: number;
  /** Accepts Prisma Decimal or string */
  impTotal: { toString(): string } | string;
  impNeto: { toString(): string } | string;
  impIva: { toString(): string } | string;
  impExento: { toString(): string } | string;
  currency: string;
  cae: string;
  caeFchVto: Date | string;
  emittedAt: Date | string;
  /** Fecha del comprobante informada a ARCA (día calendario): la que se imprime y va en el QR. */
  cbteFch?: Date | string | null;
  docTipo: number;
  docNro: string;
  /** Sin dato en los comprobantes emitidos fuera del sistema: ARCA no devuelve el nombre ni la condición del receptor. */
  receptorName: string | null;
  receptorFiscalCondition: string | null;
  /** Description from the emission — we reconstruct from payment if not stored */
  description?: string;
  /** Cotización informada a ARCA: el QR fiscal la lleva cuando el comprobante es en dólares. */
  monCotiz?: { toString(): string } | string | null;
  /** Comprobante de homologación o de modo simulado: se imprime con la marca de prueba. */
  testing?: boolean;
  /** Renglones tal como se cargaron: descripción, cantidad, precio unitario y alícuota. */
  items?: Array<{ descripcion: string; cantidad: string; precioUnitario: string; alicuotaId: number }> | null;
  /** Desglose de IVA informado a ARCA. */
  ivaArray?: Array<{ Id?: number; BaseImp?: number | string; Importe?: number | string }> | null;
  impTotConc?: { toString(): string } | string | null;
  impOpEx?: { toString(): string } | string | null;
  impTrib?: { toString(): string } | string | null;
  /** 1 productos, 2 servicios, 3 ambos: con servicios el comprobante lleva su período y el vencimiento del pago. */
  concepto?: number | null;
  fchServDesde?: Date | string | null;
  fchServHasta?: Date | string | null;
  fchVtoPago?: Date | string | null;
}

export interface TenantPdfData {
  name: string;
  cuit: string;
  address?: string | null;
  fiscalCondition: string;
}

/** Importe con dos decimales exactos, sin pasar por coma flotante. */
function money(value: unknown): string {
  return formatMoneyAR(String(value ?? '0'));
}

/**
 * Renglones del comprobante: los cargados, o el concepto único de los comprobantes que no los guardaron. En la factura B
 * el comprador ve precios finales (con el IVA incluido) y los renglones, junto con los tributos, suman el total: el
 * redondeo de cada renglón se hace al centavo y el último absorbe la diferencia.
 */
function lineRows(comprobante: ComprobantePdfData): any[] {
  const letter = getComprobanteLetter(comprobante.cbteTipo);
  if (comprobante.items && comprobante.items.length > 0) {
    const final = letter === 'B';
    const subtotals = comprobante.items.map((item) => {
      const net = new Decimal(item.cantidad).times(item.precioUnitario);
      const rate = new Decimal(IVA_RATES[item.alicuotaId] ?? 0);
      return final ? net.times(new Decimal(100).plus(rate).div(100)).toDecimalPlaces(2) : net.toDecimalPlaces(2);
    });
    if (final) {
      const target = new Decimal(String(comprobante.impTotal)).minus(String(comprobante.impTrib ?? '0'));
      const diff = target.minus(subtotals.reduce((acc, v) => acc.plus(v), new Decimal(0)));
      if (diff.abs().lessThan(1) && subtotals.length > 0) subtotals[subtotals.length - 1] = subtotals[subtotals.length - 1].plus(diff);
    }
    const rows: any[] = comprobante.items.map((item, index) => {
      const rate = IVA_RATES[item.alicuotaId];
      const detail = final
        ? `${item.cantidad} x $ ${money(subtotals[index].div(item.cantidad || 1).toDecimalPlaces(2).toString())} (IVA incluido)`
        : `${item.cantidad} x $ ${money(item.precioUnitario)}${rate !== undefined && Number(rate) > 0 ? ` (IVA ${rate}%)` : ''}`;
      return [
        { text: [{ text: item.descripcion }, { text: `\n${detail}`, fontSize: 8, color: '#555555' }] },
        { text: `$ ${money(subtotals[index].toString())}`, alignment: 'right' },
      ];
    });
    if (final && new Decimal(String(comprobante.impTrib ?? '0')).greaterThan(0)) {
      rows.push([{ text: 'Otros tributos' }, { text: `$ ${money(comprobante.impTrib)}`, alignment: 'right' }]);
    }
    return rows;
  }
  const amount = letter === 'A' ? comprobante.impNeto : comprobante.impTotal;
  return [[comprobante.description ?? 'Servicios de alquiler', { text: `$ ${money(amount)}`, alignment: 'right' }]];
}

/** Un renglón de IVA por cada alícuota informada a ARCA (no siempre es 21 %). */
function ivaRows(comprobante: ComprobantePdfData): any[] {
  const lines = (comprobante.ivaArray ?? []).filter((l) => l && l.Id != null && Number(l.Importe) > 0);
  if (lines.length === 0) {
    return [[{ text: 'IVA:' }, { text: `$ ${money(comprobante.impIva)}`, alignment: 'right' }]];
  }
  return lines.map((l) => [
    { text: `IVA ${IVA_RATES[Number(l.Id)] ?? ''}%:` },
    { text: `$ ${money(l.Importe)}`, alignment: 'right' },
  ]);
}

// ─── Service ────────────────────────────────────────────

@Injectable()
export class FiscalPdfService {
  private readonly logger = new Logger(FiscalPdfService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly renderer: PdfRendererService,
  ) {}

  /**
   * Load comprobante + tenant data and generate the fiscal PDF.
   */
  async generatePdfForComprobante(comprobanteId: string): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const tenantId = this.tenantContext.getTenantId()!;

    const comprobante = await this.prisma.client.comprobante.findFirst({
      where: { id: comprobanteId },
      include: {
        issuer: true,
        payment: {
          include: {
            liquidacion: {
              include: { contract: { include: { property: true } } },
            },
          },
        },
      },
    });

    if (!comprobante) {
      throw new NotFoundException({
        error: 'COMPROBANTE_NOT_FOUND',
        message: 'Comprobante not found',
      });
    }

    // Lo emitido fuera del sistema no se imprime como propio: ARCA devuelve solo parte de los datos y el sistema no es
    // quien emitió el comprobante.
    if (comprobante.origin === 'externo') {
      throw new ConflictException({
        error: 'EXTERNAL_VOUCHER_NOT_PRINTABLE',
        message: 'This voucher was issued outside the system: it cannot be printed from here',
      });
    }

    const tenant = await this.prisma.client.tenant.findFirst({
      where: { id: tenantId },
    });

    if (!tenant) {
      throw new NotFoundException({
        error: 'TENANT_NOT_FOUND',
        message: 'Tenant not found',
      });
    }

    // El membrete y el QR llevan la copia del emisor que el comprobante guardó al emitirse: si después se edita
    // el emisor (o la inmobiliaria cambia sus datos), el PDF de un comprobante ya emitido no cambia. Un
    // comprobante emitido por cuenta de un locador no imprime el nombre ni el CUIT de la inmobiliaria.
    const issuer = comprobante.issuer;
    const letter = getComprobanteLetter(comprobante.cbteTipo);
    const formattedNum = formatPuntoDeVentaNumero(comprobante.puntoDeVenta, comprobante.numero);
    const typeName = getComprobanteTypeName(comprobante.cbteTipo).toLowerCase().replace(/ /g, '-');
    const filename = `${typeName}-${letter}-${formattedNum}.pdf`;

    // Los datos del emisor son los que se guardaron en el comprobante al emitirlo (no cambian si después se edita el
    // emisor); un comprobante anterior a esa copia usa los del emisor, y solo si el emisor es la propia inmobiliaria,
    // los de la inmobiliaria. Sin nombre o sin un CUIT válido no se imprime un comprobante con esos datos vacíos.
    const emitterCuit = canonicalCuit(String(comprobante.issuerCuit ?? issuer?.cuit ?? tenant.cuit ?? ''));
    if (!isPrintableCuit(emitterCuit)) {
      throw new BadRequestException({
        error: 'FISCAL_ISSUER_CUIT_INVALID',
        message: 'The comprobante has no valid issuer CUIT to print: load the agency CUIT in Settings or fix the issuer',
      });
    }
    const issuerIsAgency =
      !issuer || issuer.isSelf === true || (tenant.cuit != null && canonicalCuit(String(tenant.cuit)) === emitterCuit);
    const emitterName = comprobante.issuerName?.trim() || issuer?.businessName?.trim() || (issuerIsAgency ? tenant.name : '');
    if (!emitterName) {
      throw new BadRequestException({
        error: 'FISCAL_ISSUER_DATA_MISSING',
        message: 'The issuer needs a business name (razón social) and a valid CUIT to print; the address is optional',
      });
    }
    const tenantData: TenantPdfData = {
      name: emitterName,
      cuit: emitterCuit,
      address:
        comprobante.issuerAddress?.trim() || issuer?.businessAddress?.trim() || (issuerIsAgency ? ((tenant as any).address ?? null) : null),
      fiscalCondition: comprobante.issuerFiscalCondition ?? issuer?.fiscalCondition ?? 'ResponsableInscripto',
    };

    const comprobanteData: ComprobantePdfData = {
      id: comprobante.id,
      cbteTipo: comprobante.cbteTipo,
      puntoDeVenta: comprobante.puntoDeVenta,
      numero: comprobante.numero,
      impTotal: comprobante.impTotal,
      impNeto: comprobante.impNeto,
      impIva: comprobante.impIva,
      impExento: comprobante.impExento,
      impTotConc: comprobante.impTotConc,
      impOpEx: comprobante.impOpEx,
      impTrib: comprobante.impTrib,
      concepto: comprobante.concepto,
      fchServDesde: comprobante.fchServDesde,
      fchServHasta: comprobante.fchServHasta,
      fchVtoPago: comprobante.fchVtoPago,
      currency: comprobante.currency as string,
      cae: comprobante.cae,
      caeFchVto: comprobante.caeFchVto,
      emittedAt: comprobante.emittedAt,
      cbteFch: comprobante.cbteFch,
      docTipo: comprobante.docTipo,
      docNro: comprobante.docNro,
      receptorName: comprobante.receptorName,
      receptorFiscalCondition: comprobante.receptorFiscalCondition,
      monCotiz: comprobante.monCotiz,
      items: (comprobante.items as ComprobantePdfData['items']) ?? null,
      ivaArray: (comprobante.ivaArray as ComprobantePdfData['ivaArray']) ?? null,
      // Todo lo que no se emitió en producción lleva la marca de prueba para siempre, aunque después se cambie el
      // ambiente del certificado: el ambiente es el que quedó guardado al emitir.
      testing: comprobante.environment !== 'produccion',
    };

    const buffer = await this.generateInvoicePdf(comprobanteData, tenantData);
    return { buffer, filename };
  }

  /**
   * Generate a fiscal invoice PDF with QR code per RG 4892/2020.
   */
  async generateInvoicePdf(
    comprobante: ComprobantePdfData,
    tenant: TenantPdfData,
  ): Promise<Buffer> {
    const letter = getComprobanteLetter(comprobante.cbteTipo);
    const typeName = getComprobanteTypeName(comprobante.cbteTipo);
    const formattedNum = formatPuntoDeVentaNumero(
      comprobante.puntoDeVenta,
      comprobante.numero,
    );
    const lines = lineRows(comprobante);

    // Build fiscal QR
    const qrUrl = buildFiscalQrUrl({
      fecha: getIsoDate(comprobante.cbteFch ?? comprobante.emittedAt),
      cuit: cuitToNumber(tenant.cuit),
      ptoVta: comprobante.puntoDeVenta,
      tipoCmp: comprobante.cbteTipo,
      nroCmp: comprobante.numero,
      importe: Number(String(comprobante.impTotal)),
      moneda: comprobante.currency === 'USD' ? 'DOL' : 'PES',
      ctz: comprobante.currency === 'USD' ? Number(String(comprobante.monCotiz ?? 0)) : 1,
      tipoDocRec: comprobante.docTipo,
      nroDocRec: cuitToNumber(comprobante.docNro) || 0,
      tipoCodAut: 'E',
      codAut: Number(comprobante.cae),
    });

    // Generate QR code as data URL (base64 PNG)
    const qrDataUrl: string = await QRCode.toDataURL(qrUrl, {
      width: 150,
      margin: 1,
    });

    // ─── Build PDF document definition ────────

    const content: any[] = [];

    // Header: Letter box + comprobante type
    content.push({
      columns: [
        {
          width: '*',
          stack: [
            { text: tenant.name, style: 'header' },
            { text: `CUIT: ${tenant.cuit}`, fontSize: 9 },
            tenant.address
              ? { text: tenant.address, fontSize: 9 }
              : { text: '' },
            {
              text:
                FISCAL_CONDITION_LABEL[tenant.fiscalCondition] ??
                tenant.fiscalCondition,
              fontSize: 9,
            },
          ],
        },
        {
          width: 50,
          stack: [
            {
              table: {
                body: [
                  [
                    {
                      text: letter,
                      fontSize: 24,
                      bold: true,
                      alignment: 'center',
                    },
                  ],
                ],
                widths: [40],
              },
              layout: {
                hLineWidth: () => 2,
                vLineWidth: () => 2,
              },
            },
          ],
          alignment: 'center',
        },
        {
          width: '*',
          stack: [
            {
              text: `${typeName} ${letter}`,
              style: 'header',
              alignment: 'right',
            },
            {
              text: `Nº ${formattedNum}`,
              fontSize: 12,
              bold: true,
              alignment: 'right',
            },
            {
              text: `Fecha: ${formatDateAR(comprobante.cbteFch ?? comprobante.emittedAt)}`,
              fontSize: 9,
              alignment: 'right',
            },
          ],
        },
      ],
      margin: [0, 0, 0, 15] as [number, number, number, number],
    });

    // Separator
    content.push({
      canvas: [
        { type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1 },
      ],
      margin: [0, 0, 0, 10] as [number, number, number, number],
    });

    // Receptor info
    const receptorFcLabel = comprobante.receptorFiscalCondition
      ? (FISCAL_CONDITION_LABEL[comprobante.receptorFiscalCondition] ?? comprobante.receptorFiscalCondition)
      : 'Sin dato';
    const receptorDocLabel = comprobante.docTipo === 80 ? 'CUIT' : comprobante.docTipo === 96 ? 'DNI' : 'Doc';

    content.push({
      columns: [
        {
          width: '*',
          stack: [
            {
              text: `Señor/a: ${comprobante.receptorName ?? 'Sin dato'}`,
              fontSize: 10,
              bold: true,
            },
            {
              text: `${receptorDocLabel}: ${comprobante.docNro}`,
              fontSize: 9,
            },
            { text: `Condición IVA: ${receptorFcLabel}`, fontSize: 9 },
          ],
        },
      ],
      margin: [0, 0, 0, 10] as [number, number, number, number],
    });

    // Con servicios, el período facturado y el vencimiento del pago.
    if ((comprobante.concepto === 2 || comprobante.concepto === 3) && comprobante.fchServDesde && comprobante.fchServHasta) {
      content.push({
        text:
          `Período facturado: ${formatDateAR(comprobante.fchServDesde)} al ${formatDateAR(comprobante.fchServHasta)}` +
          (comprobante.fchVtoPago ? `   ·   Vto. de pago: ${formatDateAR(comprobante.fchVtoPago)}` : ''),
        fontSize: 9,
        margin: [0, 0, 0, 10] as [number, number, number, number],
      });
    }

    // Separator
    content.push({
      canvas: [
        { type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5 },
      ],
      margin: [0, 0, 0, 10] as [number, number, number, number],
    });

    // Amounts section — varies by letter
    if (letter === 'A') {
      // Letter A: IVA discriminated
      content.push({
        table: {
          headerRows: 1,
          widths: ['*', 'auto'],
          body: [
            [
              { text: 'Concepto', bold: true },
              { text: 'Importe', bold: true, alignment: 'right' },
            ],
            ...lines,
          ],
        },
        margin: [0, 0, 0, 10] as [number, number, number, number],
      });

      content.push({
        columns: [
          { text: '', width: '*' },
          {
            width: 'auto',
            table: {
              body: [
                [
                  { text: 'Subtotal (Neto):', bold: true },
                  {
                    text: `$ ${formatMoneyAR(comprobante.impNeto)}`,
                    alignment: 'right',
                  },
                ],
                ...ivaRows(comprobante),
                [
                  { text: 'Total:', bold: true, fontSize: 12 },
                  {
                    text: `$ ${formatMoneyAR(comprobante.impTotal)}`,
                    alignment: 'right',
                    bold: true,
                    fontSize: 12,
                  },
                ],
              ],
            },
            layout: 'noBorders',
          },
        ],
        margin: [0, 0, 0, 15] as [number, number, number, number],
      });
    } else if (letter === 'B') {
      // Letter B: IVA included
      content.push({
        table: {
          headerRows: 1,
          widths: ['*', 'auto'],
          body: [
            [
              { text: 'Concepto', bold: true },
              { text: 'Importe', bold: true, alignment: 'right' },
            ],
            ...lines,
          ],
        },
        margin: [0, 0, 0, 10] as [number, number, number, number],
      });

      content.push({
        columns: [
          { text: '', width: '*' },
          {
            width: 'auto',
            table: {
              body: [
                [
                  { text: 'Total (IVA incluido):', bold: true, fontSize: 12 },
                  {
                    text: `$ ${formatMoneyAR(comprobante.impTotal)}`,
                    alignment: 'right',
                    bold: true,
                    fontSize: 12,
                  },
                ],
              ],
            },
            layout: 'noBorders',
          },
        ],
        margin: [0, 0, 0, 15] as [number, number, number, number],
      });

      // Régimen de transparencia fiscal al consumidor (Ley 27.743 y su reglamentación de ARCA, RG 5614): la factura B a un
      // consumidor final informa el IVA contenido en el precio. El texto es el habitual de esa leyenda; hay que confirmarlo
      // con un contador (docs/homologacion-arca.md).
      if (comprobante.receptorFiscalCondition === 'ConsumidorFinal') {
        content.push({
          stack: [
            { text: 'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)', bold: true, fontSize: 9 },
            { text: `IVA contenido: $ ${formatMoneyAR(comprobante.impIva)}`, fontSize: 9 },
          ],
          margin: [0, 0, 0, 15] as [number, number, number, number],
        });
      }
    } else {
      // Letter C: No IVA
      content.push({
        table: {
          headerRows: 1,
          widths: ['*', 'auto'],
          body: [
            [
              { text: 'Concepto', bold: true },
              { text: 'Importe', bold: true, alignment: 'right' },
            ],
            ...lines,
          ],
        },
        margin: [0, 0, 0, 10] as [number, number, number, number],
      });

      content.push({
        columns: [
          { text: '', width: '*' },
          {
            width: 'auto',
            table: {
              body: [
                [
                  { text: 'Total:', bold: true, fontSize: 12 },
                  {
                    text: `$ ${formatMoneyAR(comprobante.impTotal)}`,
                    alignment: 'right',
                    bold: true,
                    fontSize: 12,
                  },
                ],
              ],
            },
            layout: 'noBorders',
          },
        ],
        margin: [0, 0, 0, 15] as [number, number, number, number],
      });
    }

    // Separator
    content.push({
      canvas: [
        { type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5 },
      ],
      margin: [0, 0, 0, 10] as [number, number, number, number],
    });

    // CAE info
    content.push({
      columns: [
        {
          width: '*',
          stack: [
            {
              text: `CAE: ${comprobante.cae}`,
              fontSize: 10,
              bold: true,
            },
            {
              text: `Fecha de Vencimiento CAE: ${formatDateAR(comprobante.caeFchVto)}`,
              fontSize: 9,
            },
          ],
        },
        {
          width: 160,
          image: qrDataUrl,
          fit: [150, 150],
          alignment: 'right' as const,
        },
      ],
      margin: [0, 0, 0, 10] as [number, number, number, number],
    });

    if (comprobante.testing) {
      content.unshift({
        text: 'COMPROBANTE DE PRUEBA · SIN VALIDEZ FISCAL',
        fontSize: 9,
        bold: true,
        color: '#b45309',
        alignment: 'center' as const,
        margin: [0, 0, 0, 8] as [number, number, number, number],
      });
    }

    const docDefinition: any = {
      content,
      ...(comprobante.testing ? { watermark: { text: 'PRUEBA', color: '#b45309', opacity: 0.12, bold: true } } : {}),
      footer: pageFooter(`CUIT: ${tenant.cuit}`),
      styles: {
        header: { fontSize: 16, bold: true },
      },
    };

    try {
      return await this.renderer.render(docDefinition);
    } catch (error) {
      this.logger.error('Fiscal PDF generation failed', {
        comprobanteId: comprobante.id,
        cbteTipo: comprobante.cbteTipo,
        error: (error as Error).message,
      });
      throw error;
    }
  }
}
