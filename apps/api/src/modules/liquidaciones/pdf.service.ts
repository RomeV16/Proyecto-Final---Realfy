import { Injectable, Logger } from '@nestjs/common';
import {
  Money,
  formatDateAR,
  formatPeriodAR,
  onBehalfOfText,
  propertyLabel,
  todayInAR,
  type PropertyLabelInput,
} from '@realfy/shared';
import {
  PdfRendererService,
  dateCell,
  headerCell,
  moneyCell,
  pageFooter,
} from '../../common/pdf/pdf-renderer.service';
import { cuitLine } from '../../common/documents/tenant-cuit';
import { isOverdue, outstandingBalance } from './receivables';

interface PdfLineItem {
  type: string;
  description: string;
  amount: string | number;
  meta?: { daysOverdue?: number } | null;
  beneficiary?: string | null;
  commissionable?: boolean | null;
}

interface PdfPayment {
  method: string;
  amount: string | number;
  paidAt: Date | string;
  reference?: string | null;
  /** Número del recibo de este cobro (su serie propia); vacío si el cobro no emitió recibo. */
  receiptLabel?: string | null;
}

interface PdfTenant {
  name: string;
  cuit?: string | null;
  logoUrl?: string | null;
}

interface PdfContract {
  property?: PropertyLabelInput | null;
}

interface PdfLiquidacion {
  id: string;
  period: Date | string;
  subtotal: string | number;
  total: string | number;
  currency: string;
  dueDate: Date | string;
  kind?: string | null;
  isProvisional?: boolean | null;
  status?: string | null;
  /** Número de la liquidación con ceros ("00000042"); null si todavía no se aprobó. */
  liquidacionNumber?: string | null;
  /** Cerrada sin cobro: no tenía nada que cobrar y se saldó sin cobro. */
  closedWithoutPayment?: boolean | null;
  /** Total en letras. */
  amountInWords?: string | null;
  /** Saldo pendiente; sin dato se calcula del total y los cobros. */
  balance?: string | number | null;
  /** Locadores vigentes: "por cuenta y orden de ..."; vacío si no hay ninguno cargado. */
  lessorNames?: string[];
}

/**
 * El estado que se imprime es el que muestra la pantalla: una Enviada con el vencimiento ya pasado (día de Buenos Aires) está
 * Vencida aunque el proceso diario todavía no la haya marcado (`isOverdue`, la misma regla de la API).
 */
function shownStatus(status: string, dueDate: Date | string, today: Date): string {
  if (status === 'Enviada' && isOverdue({ status: status as any, dueDate: new Date(dueDate) }, today)) return 'Vencida';
  return status;
}

const STATUS_LABELS: Record<string, string> = {
  Borrador: 'Borrador',
  Revision: 'En revisión',
  Aprobada: 'Aprobada',
  Pendiente: 'Pendiente',
  Enviada: 'Enviada',
  Pagada: 'Pagada',
  Vencida: 'Vencida',
  Anulada: 'Anulada',
};

/** Nombre legible del medio de un cobro (el del enum no se imprime). */
const METHOD_LABELS: Record<string, string> = {
  Transferencia: 'Transferencia bancaria',
  Efectivo: 'Efectivo',
  MercadoPago: 'MercadoPago',
  Cheque: 'Cheque',
  AplicacionDeposito: 'Aplicación del depósito',
};

/** Orden y título de los grupos de renglones según a quién le corresponden. */
const BENEFICIARY_GROUPS: { key: string; title: string }[] = [
  { key: 'Locador', title: 'A favor del locador' },
  { key: 'Ente', title: 'A favor de entes y proveedores' },
  { key: 'Inmobiliaria', title: 'A favor de la inmobiliaria' },
];

@Injectable()
export class PdfService {
  private readonly logger = new Logger(PdfService.name);

  constructor(private readonly renderer: PdfRendererService) {}

  /**
   * PDF de la liquidación. Siempre es «LIQUIDACIÓN» (con su número y su estado); el recibo es el de cada cobro y sale
   * por su cuenta. `payments` son solo los cobros vigentes: con ellos la liquidación lista los cobros y el saldo.
   */
  async generateLiquidacion(
    liquidacion: PdfLiquidacion,
    tenant: PdfTenant,
    contract: PdfContract,
    lineItems: PdfLineItem[],
    payments: PdfPayment[],
  ): Promise<Buffer> {
    const monthYear = formatPeriodAR(liquidacion.period);
    const propertyAddress = propertyLabel(contract?.property) || '—';
    const balance = liquidacion.balance ?? outstandingBalance({ total: liquidacion.total, payments }).toFixed(2);
    const settled = payments.length > 0 && new Money(balance).isZero();
    const lessors = liquidacion.lessorNames ?? [];
    // «Cobrado» solo cuando el saldo es cero por cobros; sin eso es lo que se va a cobrar; cerrada sin cobro no dice nada.
    const onBehalfOf = liquidacion.closedWithoutPayment ? '' : onBehalfOfText(lessors, settled ? 'Cobrado' : 'A cobrar');

    const docDefinition: any = {
      content: [
        // Header: tenant name
        {
          text: tenant.name,
          style: 'header',
          alignment: 'center',
        },
        { text: cuitLine(tenant.cuit) ?? '', alignment: 'center', margin: [0, 0, 0, 10] },
        {
          text: 'LIQUIDACIÓN',
          style: 'title',
          alignment: 'center',
          margin: [0, 10, 0, 5],
        },
        ...(liquidacion.liquidacionNumber
          ? [{ text: `Liquidación Nº ${liquidacion.liquidacionNumber}`, alignment: 'center', margin: [0, 0, 0, 3] }]
          : []),
        ...(liquidacion.status && STATUS_LABELS[shownStatus(liquidacion.status, liquidacion.dueDate, todayInAR())]
          ? [
              {
                text: `Estado: ${STATUS_LABELS[shownStatus(liquidacion.status, liquidacion.dueDate, todayInAR())]}`,
                alignment: 'center',
                margin: [0, 0, 0, 3],
              },
            ]
          : []),
        ...(liquidacion.closedWithoutPayment
          ? [{ text: 'Cerrada sin cobro', bold: true, alignment: 'center', margin: [0, 0, 0, 5] }]
          : []),
        ...(liquidacion.isProvisional || liquidacion.kind === 'PagoACuenta'
          ? [
              {
                text: 'PAGO A CUENTA: importe provisional, sujeto a corrección cuando se publique el índice oficial',
                bold: true,
                color: '#92400E',
                alignment: 'center',
                margin: [0, 0, 0, 5],
              },
            ]
          : []),
        // Period & property
        {
          columns: [
            { text: `Período: ${monthYear}`, width: '*' },
            {
              text: `Vencimiento: ${formatDateAR(liquidacion.dueDate)}`,
              width: 'auto',
            },
          ],
          margin: [0, 10, 0, 5],
        },
        { text: `Propiedad: ${propertyAddress}`, margin: [0, 0, 0, 10] },
        { text: `Moneda: ${liquidacion.currency}`, margin: [0, 0, 0, 10] },

        // Line items table
        {
          table: {
            headerRows: 1,
            widths: ['auto', '*', 'auto'],
            body: [
              [
                headerCell('Tipo'),
                headerCell('Descripción'),
                headerCell('Monto', { alignment: 'right' }),
              ],
              ...groupedLines(lineItems).flatMap((group) => [
                ...(group.title ? [[{ text: group.title, colSpan: 3, bold: true, fillColor: '#F3F4F6' }, {}, {}]] : []),
                ...group.items.map((li) => {
                const isMulta = li.type === 'Multa';
                const daysOverdue =
                  li.meta?.daysOverdue ??
                  (() => {
                    const match = li.description.match(/(\d+)\s*d[ií]as?\s+de\s+mora/i);
                    return match ? parseInt(match[1], 10) : null;
                  })();
                const descriptionText = isMulta && daysOverdue != null
                  ? `${li.description} — ${daysOverdue} días de mora`
                  : li.description;

                const fillColor = isMulta ? '#FEF2F2' : null;

                const typeCell: any = {
                  text: isMulta
                    ? [{ text: 'Multa', bold: true, color: '#991B1B' }]
                    : li.type,
                };
                const descCell: any = {
                  text: descriptionText,
                };
                const amountCell: any = moneyCell(li.amount, { symbol: false });

                if (fillColor) {
                  typeCell.fillColor = fillColor;
                  descCell.fillColor = fillColor;
                  amountCell.fillColor = fillColor;
                }

                return [typeCell, descCell, amountCell];
              }),
              ]),
            ],
          },
          margin: [0, 0, 0, 10],
        },

        // Totals
        {
          columns: [
            { text: '', width: '*' },
            {
              width: 'auto',
              table: {
                body: [
                  [
                    headerCell('Subtotal:'),
                    moneyCell(liquidacion.subtotal),
                  ],
                  [
                    headerCell('Total:'),
                    moneyCell(liquidacion.total, { bold: true }),
                  ],
                ],
              },
              layout: 'noBorders',
            },
          ],
          margin: [0, 0, 0, 15],
        },
        ...(liquidacion.amountInWords
          ? [{ text: `Total: ${liquidacion.amountInWords}.`, italics: true, margin: [0, 0, 0, 5] as [number, number, number, number] }]
          : []),

        // Cobros vigentes y saldo (cada cobro tiene su propio recibo)
        ...(payments.length > 0
          ? [
              { text: 'Cobros registrados', style: 'subheader', margin: [0, 10, 0, 5] as [number, number, number, number] },
              {
                table: {
                  headerRows: 1,
                  widths: ['auto', '*', '*', 'auto', 'auto'],
                  body: [
                    [
                      headerCell('Fecha'),
                      headerCell('Medio'),
                      headerCell('Referencia'),
                      headerCell('Importe', { alignment: 'right' }),
                      headerCell('Recibo Nº'),
                    ],
                    ...payments.map((p) => [
                      dateCell(p.paidAt),
                      METHOD_LABELS[p.method] ?? p.method,
                      p.reference ?? '—',
                      moneyCell(p.amount),
                      p.receiptLabel ?? '—',
                    ]),
                  ],
                },
                margin: [0, 0, 0, 5] as [number, number, number, number],
              },
              {
                columns: [
                  { text: '', width: '*' },
                  { text: 'Saldo pendiente:', bold: true, width: 'auto', margin: [0, 0, 8, 0] as [number, number, number, number] },
                  { ...moneyCell(balance, { bold: true }), width: 'auto' },
                ],
                margin: [0, 0, 0, 10] as [number, number, number, number],
              },
            ]
          : []),
        ...(onBehalfOf ? [{ text: onBehalfOf, margin: [0, 0, 0, 10] as [number, number, number, number] }] : []),
      ],

      // Footer
      footer: pageFooter(cuitLine(tenant?.cuit)),
    };

    try {
      return await this.renderer.render(docDefinition);
    } catch (error) {
      this.logger.error('PDF generation failed', {
        liquidacionId: liquidacion.id,
        error: (error as Error).message,
      });
      throw error;
    }
  }
}

/**
 * Agrupa los renglones por destino. Si todos van al locador (liquidación
 * simple) no se imprimen títulos de grupo.
 */
function groupedLines(lineItems: PdfLineItem[]): { title: string | null; items: PdfLineItem[] }[] {
  const keyOf = (li: PdfLineItem) => li.beneficiary ?? 'Locador';
  const onlyLessor = lineItems.every((li) => keyOf(li) === 'Locador');
  if (onlyLessor) return [{ title: null, items: lineItems }];
  return BENEFICIARY_GROUPS.map((g) => ({
    title: g.title,
    items: lineItems.filter((li) => keyOf(li) === g.key),
  })).filter((g) => g.items.length > 0);
}
