import { z } from 'zod';
import { FiscalCondition } from '../enums';
import { Money } from '../money';
import { isValidCuit } from '../cuit';
import { computeInvoiceAmounts } from '../comprobante-engine/invoice-amounts';
import { ivaAmountMatches } from '../comprobante-engine/credit-note-split';
import {
  IVA_RATES,
  RECEPTOR_DOC_TYPES,
  RECEPTOR_IVA_CONDITION_IDS,
  receptorConditionIdsForLetra,
  receptorConditionMatchesFiscalCondition,
  voucherTypeInfo,
} from '../comprobante-engine/voucher-types';

// ─── Sub-schemas ──────────────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Los rangos son los de la base: importes Decimal(15,2) y cotización Decimal(12,6). ARCA acepta hasta 13 enteros.
const AMOUNT_RE = /^\d{1,13}(\.\d{1,2})?$/;
const RATE_RE = /^\d{1,6}(\.\d{1,6})?$/;
const DECIMAL_RE = /^\d{1,9}(\.\d{1,4})?$/;
/** Importe como texto decimal con hasta 2 decimales: nunca un número de coma flotante. */
const amount = z.string().regex(AMOUNT_RE, 'Must be a decimal amount with up to 2 decimals');
/** Alícuota de un tributo como porcentaje con hasta dos decimales. */
const percentage = z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, 'Must be a percentage with up to 2 decimals');

export const IvaArrayItemSchema = z.object({
  id: z.number().int(),
  baseImp: amount,
  importe: amount,
});
export type IvaArrayItem = z.infer<typeof IvaArrayItemSchema>;

export const TributoSchema = z.object({
  id: z.number().int().positive(),
  desc: z.string().max(80).optional(),
  baseImp: amount,
  alic: percentage,
  importe: amount,
});
export type Tributo = z.infer<typeof TributoSchema>;

export const OpcionalSchema = z.object({
  id: z.string(),
  valor: z.string(),
});
export type Opcional = z.infer<typeof OpcionalSchema>;

export const CbteAsocSchema = z.object({
  tipo: z.number().int(),
  ptoVta: z.number().int(),
  nro: z.number().int(),
  cuit: z.string().optional(),
  fecha: z.string().optional(),
});
export type CbteAsoc = z.infer<typeof CbteAsocSchema>;

export const ReceptorSchema = z.object({
  // 80 CUIT, 86 CUIL, 96 DNI, 99 Consumidor Final
  docTipo: z
    .number()
    .int()
    .refine((t) => RECEPTOR_DOC_TYPES.includes(t), 'docTipo must be 80, 86, 96 or 99'),
  docNro: z.string(),
  businessName: z.string().min(1).max(200),
  fiscalCondition: z.nativeEnum(FiscalCondition),
  // RG 5616/2024: obligatorio y uno de los códigos que informa ARCA
  condicionIVAReceptorId: z
    .number()
    .int()
    .refine((id) => RECEPTOR_IVA_CONDITION_IDS.includes(id), 'condicionIVAReceptorId is not a valid ARCA code'),
  address: z.string().optional(),
});
export type Receptor = z.infer<typeof ReceptorSchema>;

// ─── Validaciones comunes ─────────────────────────────────────────────────────


/** `AAAA-MM-DD` que existe en el calendario (no acepta 2026-02-31). */
function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const isoDate = z.string().refine(isRealDate, 'Must be a real date (YYYY-MM-DD)');

/** Cómo se informa el documento del receptor, según su tipo. */
function validDocNumber(docTipo: number, docNro: string): boolean {
  if (docTipo === 99) return docNro === '0';
  // Once dígitos, con o sin guiones (como se aceptaba), y el dígito verificador de la regla única.
  if (docTipo === 80 || docTipo === 86) return /^\d{2}-?\d{8}-?\d$/.test(docNro) && isValidCuit(docNro);
  if (docTipo === 96) return /^\d{7,8}$/.test(docNro);
  return false;
}

/** Condición de la plataforma que corresponde a cada código de condición frente al IVA de ARCA. */
export function fiscalConditionForReceptorId(id: number): FiscalCondition {
  switch (id) {
    case 1:
      return FiscalCondition.ResponsableInscripto;
    case 4:
    case 10:
      return FiscalCondition.Exento;
    case 6:
    case 13:
    case 16:
      return FiscalCondition.Monotributista;
    case 5:
      return FiscalCondition.ConsumidorFinal;
    default:
      return FiscalCondition.NoResponsable;
  }
}

// ─── Emit Invoice / Nota de Crédito ───────────────────────────────────────────

/** Un renglón tal como se cargó: se guarda para el PDF y tiene que dar los importes del comprobante. */
export const RenglonSchema = z.object({
  descripcion: z.string().min(1).max(200),
  cantidad: z.string().regex(DECIMAL_RE, 'Must be a positive decimal'),
  precioUnitario: z.string().regex(DECIMAL_RE, 'Must be a decimal'),
  alicuotaId: z.number().int(),
});
export type Renglon = z.infer<typeof RenglonSchema>;

/** Campos que comparten la factura (o nota de débito) y la nota de crédito. */
const emitShape = {
  issuerId: z.string().uuid(),
  ptoVta: z.number().int().positive(),
  cbteTipo: z.number().int().positive(), // 1/6/11 factura, 2/7/12 débito, 3/8/13 crédito
  concepto: z.union([z.literal(1), z.literal(2), z.literal(3)]), // 1 productos, 2 servicios, 3 ambos
  cbteFch: isoDate,
  receptor: ReceptorSchema,
  // Importes como texto decimal: sin coma flotante
  impTotal: amount,
  impTotConc: amount.default('0'),
  impNeto: amount,
  impOpEx: amount.default('0'),
  impTrib: amount.default('0'),
  impIVA: amount.default('0'),
  monId: z.enum(['PES', 'DOL']).default('PES'),
  monCotiz: z.string().regex(RATE_RE, 'Must be a decimal rate with up to 6 decimals').default('1'),
  iva: z.array(IvaArrayItemSchema).optional(),
  tributos: z.array(TributoSchema).optional(),
  renglones: z.array(RenglonSchema).max(50).optional(),
  opcionales: z.array(OpcionalSchema).optional(),
  // Período de servicio (obligatorio si concepto != 1)
  fchServDesde: isoDate.optional(),
  fchServHasta: isoDate.optional(),
  fchVtoPago: isoDate.optional(),
  periodoAsocDesde: isoDate.optional(),
  periodoAsocHasta: isoDate.optional(),
  paymentId: z.string().uuid().optional(), // si se factura un cobro
  description: z.string().max(500).optional(), // descripción del renglón
  clientRequestId: z.string().uuid().optional(), // idempotencia: un reintento no vuelve a emitir
};

type EmitCommon = {
  cbteTipo: number;
  concepto: 1 | 2 | 3;
  cbteFch: string;
  receptor: z.infer<typeof ReceptorSchema>;
  impTotal: string;
  impTotConc: string;
  impNeto: string;
  impOpEx: string;
  impTrib: string;
  impIVA: string;
  monId: 'PES' | 'DOL';
  monCotiz: string;
  iva?: IvaArrayItem[];
  tributos?: Tributo[];
  renglones?: Renglon[];
  cbtesAsoc?: CbteAsoc[];
  fchServDesde?: string;
  fchServHasta?: string;
  fchVtoPago?: string;
  periodoAsocDesde?: string;
  periodoAsocHasta?: string;
};

type VoucherKindName = 'factura' | 'debito' | 'credito';

/** Reglas cruzadas del cuerpo: fechas, importes, tipo de comprobante y comprobante asociado. */
/**
 * El esquema nunca lanza: un texto que no es número ya tiene su problema en el campo, y las comprobaciones que
 * hacen aritmética se saltean si algún importe no es válido (un 400, no un 500).
 */
function checkEmission(d: EmitCommon, ctx: z.RefinementCtx, kinds: readonly VoucherKindName[]) {
  try {
    checkEmissionUnsafe(d, ctx, kinds);
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [], message: 'The amounts of the voucher are not valid numbers' });
  }
}

function amountsAreValid(d: EmitCommon): boolean {
  const own = [d.impTotal, d.impTotConc, d.impNeto, d.impOpEx, d.impTrib, d.impIVA];
  const lines = [
    ...(d.iva ?? []).flatMap((i) => [i.baseImp, i.importe]),
    ...(d.tributos ?? []).flatMap((t) => [t.baseImp, t.importe]),
  ];
  return [...own, ...lines].every((v) => typeof v === 'string' && AMOUNT_RE.test(v)) && /^\d{1,6}(\.\d{1,6})?$/.test(String(d.monCotiz));
}

function checkEmissionUnsafe(d: EmitCommon, ctx: z.RefinementCtx, kinds: readonly VoucherKindName[]) {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
  // Los campos con texto que no es número ya informan su problema: no se hace aritmética con ellos.
  if (!amountsAreValid(d)) return;

  const info = voucherTypeInfo(d.cbteTipo);
  if (!info) {
    issue(['cbteTipo'], `cbteTipo ${d.cbteTipo} is not a supported voucher type`);
  } else if (!kinds.includes(info.kind)) {
    issue(
      ['cbteTipo'],
      kinds.includes('credito') ? 'Use a credit note type (3, 8 or 13)' : 'Credit notes are emitted with /invoices/emit-nc',
    );
  }

  // Fechas del servicio
  if (d.concepto !== 1) {
    if (d.fchServDesde == null || d.fchServHasta == null || d.fchVtoPago == null) {
      issue(['fchServDesde'], 'fchServDesde/Hasta/VtoPago required when concepto != 1');
    } else {
      if (d.fchServDesde > d.fchServHasta) issue(['fchServHasta'], 'fchServHasta must not be before fchServDesde');
      if (d.fchVtoPago < d.cbteFch) issue(['fchVtoPago'], 'fchVtoPago must not be before cbteFch');
    }
  }
  if (d.periodoAsocDesde && d.periodoAsocHasta && d.periodoAsocDesde > d.periodoAsocHasta) {
    issue(['periodoAsocHasta'], 'periodoAsocHasta must not be before periodoAsocDesde');
  }

  // Importes (aritmética decimal exacta)
  const total = new Money(d.impNeto).plus(d.impTotConc).plus(d.impOpEx).plus(d.impTrib).plus(d.impIVA);
  if (!total.equals(new Money(d.impTotal))) issue(['impTotal'], 'impTotal mismatch with sum of parts');
  if (info?.letra === 'C' && (!new Money(d.impIVA).isZero() || (d.iva?.length ?? 0) > 0)) {
    issue(['impIVA'], 'A type C voucher does not break down IVA');
  }
  // Manual del desarrollador WSFEv1 (RG 4291, v4.0): en la clase C el no gravado y el exento van en cero.
  if (info?.letra === 'C') {
    if (!new Money(d.impTotConc).isZero()) issue(['impTotConc'], 'A type C voucher has no untaxed amount (impTotConc must be 0)');
    if (!new Money(d.impOpEx).isZero()) issue(['impOpEx'], 'A type C voucher has no exempt amount (impOpEx must be 0)');
  }
  if (d.iva && d.iva.length > 0) {
    const base = d.iva.reduce((acc, i) => acc.plus(i.baseImp), new Money(0));
    const importe = d.iva.reduce((acc, i) => acc.plus(i.importe), new Money(0));
    if (!base.equals(new Money(d.impNeto))) issue(['iva'], 'iva baseImp must add up to impNeto');
    if (!importe.equals(new Money(d.impIVA))) issue(['iva'], 'iva importe must add up to impIVA');
    const seen = new Set<number>();
    d.iva.forEach((i, idx) => {
      const rate = IVA_RATES[i.id];
      if (rate === undefined) {
        issue(['iva', idx, 'id'], `IVA rate ${i.id} is not valid`);
        return;
      }
      if (seen.has(i.id)) issue(['iva', idx, 'id'], `IVA rate ${i.id} is repeated`);
      seen.add(i.id);
      // El importe de cada alícuota es base x tasa, con la tolerancia de un centavo del redondeo. Una nota de crédito sobre un
      // comprobante se valida sobre el ACUMULADO (lo ya acreditado más la nota), que solo conoce el servidor con el original: acá
      // no se mira nota por nota, porque la que cierra toma el resto exacto del original.
      const isCreditNoteOfVoucher = info?.kind === 'credito' && (d.cbtesAsoc?.length ?? 0) > 0;
      if (!isCreditNoteOfVoucher && !ivaAmountMatches(i.baseImp, i.id, i.importe)) {
        issue(['iva', idx, 'importe'], `IVA amount of rate ${rate}% does not match its base`);
      }
    });
  }
  if (d.tributos && d.tributos.length > 0) {
    const sum = d.tributos.reduce((acc, t) => acc.plus(t.importe), new Money(0));
    if (!sum.equals(new Money(d.impTrib))) issue(['tributos'], 'tributos importe must add up to impTrib');
  } else if (!new Money(d.impTrib).isZero()) {
    issue(['tributos'], 'impTrib needs the tributos that explain it');
  }
  if (d.renglones && d.renglones.length > 0) {
    d.renglones.forEach((r, idx) => {
      if (IVA_RATES[r.alicuotaId] === undefined && r.alicuotaId !== 1 && r.alicuotaId !== 2) {
        issue(['renglones', idx, 'alicuotaId'], `IVA rate ${r.alicuotaId} is not valid`);
      }
    });
    if (d.renglones.some((r) => IVA_RATES[r.alicuotaId] === undefined && r.alicuotaId !== 1 && r.alicuotaId !== 2)) return;
    const computed = computeInvoiceAmounts(
      d.renglones.map((r) => ({ quantity: r.cantidad, unitPrice: r.precioUnitario, alicuotaId: r.alicuotaId })),
      info?.letra ?? 'C',
      { impTrib: d.impTrib },
    );
    const same =
      new Money(computed.impNeto).equals(d.impNeto) &&
      new Money(computed.impIVA).equals(d.impIVA) &&
      new Money(computed.impTotConc).equals(d.impTotConc) &&
      new Money(computed.impOpEx).equals(d.impOpEx) &&
      new Money(computed.impTotal).equals(d.impTotal);
    if (!same) issue(['renglones'], 'renglones do not add up to the amounts of the voucher');
  }
  if (d.cbtesAsoc && d.cbtesAsoc.length > 0 && (d.periodoAsocDesde || d.periodoAsocHasta)) {
    issue(['periodoAsocDesde'], 'cbtesAsoc and periodoAsoc are mutually exclusive');
  }
  if (d.monId === 'PES' && !new Money(d.monCotiz).equals(1)) issue(['monCotiz'], 'monCotiz must be 1 for PES');
  if (d.monId === 'DOL' && !new Money(d.monCotiz).greaterThan(0)) issue(['monCotiz'], 'monCotiz must be greater than 0');

  // Receptor
  if (!validDocNumber(d.receptor.docTipo, d.receptor.docNro)) {
    issue(['receptor', 'docNro'], 'docNro does not match the document type');
  }
  if (!receptorConditionMatchesFiscalCondition(d.receptor.condicionIVAReceptorId, d.receptor.fiscalCondition)) {
    issue(['receptor', 'fiscalCondition'], 'fiscalCondition does not match condicionIVAReceptorId');
  }
  if (info && !receptorConditionIdsForLetra(info.letra).includes(d.receptor.condicionIVAReceptorId)) {
    issue(['receptor', 'condicionIVAReceptorId'], `A type ${info.letra} voucher cannot be issued to this IVA condition`);
  }
  if (info?.letra === 'A' && d.receptor.docTipo !== 80) {
    issue(['receptor', 'docTipo'], 'A type A voucher needs the CUIT of the receptor');
  }

  if (kinds.includes('factura') && info?.kind === 'factura' && d.cbtesAsoc && d.cbtesAsoc.length > 0) {
    issue(['cbtesAsoc'], 'cbtesAsoc is only for debit and credit notes');
  }

  // Comprobante asociado: obligatorio en las notas, con la misma letra
  if (info && info.kind !== 'factura') {
    if (!d.cbtesAsoc || d.cbtesAsoc.length === 0) {
      issue(['cbtesAsoc'], 'NC requires cbtesAsoc');
    } else {
      d.cbtesAsoc.forEach((c, idx) => {
        const assoc = voucherTypeInfo(c.tipo);
        if (!assoc) issue(['cbtesAsoc', idx, 'tipo'], `cbteTipo ${c.tipo} is not a supported voucher type`);
        else if (assoc.letra !== info.letra) {
          issue(['cbtesAsoc', idx, 'tipo'], 'The associated voucher must have the same letter');
        } else if (assoc.kind === 'credito') {
          issue(['cbtesAsoc', idx, 'tipo'], 'A credit note cannot be the associated voucher');
        }
      });
    }
  }
}

export const EmitInvoiceDtoSchema = z
  .object({
    ...emitShape,
    cbtesAsoc: z.array(CbteAsocSchema).optional(),
    feeInstallmentId: z.string().uuid().optional(), // cuota de honorario que se factura
    ownerStatementId: z.string().uuid().optional(), // estado de cuenta del locador por cuyo alquiler se factura
  })
  .superRefine((d, ctx) => checkEmission(d as EmitCommon, ctx, ['factura', 'debito']));

/** Cuerpo de `POST /invoices/emit` (y de `/invoices/preview`) como lo manda un cliente, antes de los valores por defecto. */
export type EmitInvoiceBody = z.input<typeof EmitInvoiceDtoSchema>;
export type EmitInvoiceDto = z.infer<typeof EmitInvoiceDtoSchema>;

// Un esquema aparte para la nota de crédito (no se puede extender un ZodEffects): exige cbtesAsoc.
export const EmitNotaCreditoDtoSchema = z
  .object({ ...emitShape, cbtesAsoc: z.array(CbteAsocSchema).min(1, 'NC requires cbtesAsoc') })
  .superRefine((d, ctx) => checkEmission(d as EmitCommon, ctx, ['credito']));

/** Cuerpo de `POST /invoices/emit-nc` como lo manda un cliente. */
export type EmitCreditNoteBody = z.input<typeof EmitNotaCreditoDtoSchema>;
export type EmitNotaCreditoDto = z.infer<typeof EmitNotaCreditoDtoSchema>;

// ─── Issuer DTOs ──────────────────────────────────────────────────────────────

export const IssuerCreateDtoSchema = z.object({
  cuit: z.string().min(1),
  businessName: z.string().min(1),
  fiscalCondition: z.nativeEnum(FiscalCondition),
  ingresosBrutos: z.string().optional(),
  activityStartDate: z.string().optional(),
  businessAddress: z.string().optional(),
});
export type IssuerCreateDto = z.infer<typeof IssuerCreateDtoSchema>;

export const IssuerUpdateDtoSchema = IssuerCreateDtoSchema.partial();
export type IssuerUpdateDto = z.infer<typeof IssuerUpdateDtoSchema>;

// ─── Punto de Venta DTOs ─────────────────────────────────────────────────────

export const PuntoDeVentaCreateDtoSchema = z.object({
  number: z.number().int().positive(),
  nombre: z.string().optional(),
  tipo: z.string().optional(),
});
export type PuntoDeVentaCreateDto = z.infer<typeof PuntoDeVentaCreateDtoSchema>;

// ─── Certificado y ambiente ──────────────────────────────────────────────────

/** Sincronización de la numeración de una serie con ARCA: una acción de un administrador que exige confirmarse. */
export const NumberingSyncDtoSchema = z.object({
  issuerId: z.string().uuid(),
  ptoVta: z.number().int().positive(),
  cbteTipo: z.number().int().positive(),
  confirm: z.literal(true),
});
export type NumberingSyncDto = z.infer<typeof NumberingSyncDtoSchema>;

/** Generación del Libro IVA Ventas de un período: uno por emisor, con versión nueva. */
export const LibroIvaGenerateDtoSchema = z.object({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'period must be YYYY-MM'),
  issuerId: z.string().uuid().optional(),
  environment: z.enum(['simulado', 'homologacion', 'produccion']).optional(),
  /** Un libro ya presentado solo se regenera si se confirma. */
  confirmPresented: z.boolean().optional(),
});
export type LibroIvaGenerateDto = z.infer<typeof LibroIvaGenerateDtoSchema>;

/** Cambio de ambiente del certificado: producción exige confirmarlo de forma explícita. */
export const CertificateEnvironmentDtoSchema = z.object({
  isProduction: z.boolean(),
  confirmProduction: z.boolean().optional(),
});
export type CertificateEnvironmentDto = z.infer<typeof CertificateEnvironmentDtoSchema>;

/** Subida (o reemplazo) del certificado y su clave, en PEM. */
export const CertificateUploadDtoSchema = z.object({
  certPem: z.string().min(1),
  keyPem: z.string().min(1),
  isProduction: z.boolean().optional(),
  confirmProduction: z.boolean().optional(),
});
export type CertificateUploadDto = z.infer<typeof CertificateUploadDtoSchema>;
