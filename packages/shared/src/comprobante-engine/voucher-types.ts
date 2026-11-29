import { FiscalCondition } from '../enums';
import type { ComprobanteLetra } from './index';

/** Qué es un comprobante: una factura, una nota de débito o una nota de crédito. */
export type VoucherKind = 'factura' | 'debito' | 'credito';

export interface VoucherTypeInfo {
  cbteTipo: number;
  letra: ComprobanteLetra;
  kind: VoucherKind;
}

/**
 * Los códigos de comprobante de ARCA que la plataforma emite. Los recibos y
 * las facturas M no están: no tienen un tipo propio en `ComprobanteType`.
 */
export const VOUCHER_TYPES: readonly VoucherTypeInfo[] = [
  { cbteTipo: 1, letra: 'A', kind: 'factura' },
  { cbteTipo: 2, letra: 'A', kind: 'debito' },
  { cbteTipo: 3, letra: 'A', kind: 'credito' },
  { cbteTipo: 6, letra: 'B', kind: 'factura' },
  { cbteTipo: 7, letra: 'B', kind: 'debito' },
  { cbteTipo: 8, letra: 'B', kind: 'credito' },
  { cbteTipo: 11, letra: 'C', kind: 'factura' },
  { cbteTipo: 12, letra: 'C', kind: 'debito' },
  { cbteTipo: 13, letra: 'C', kind: 'credito' },
];

export function voucherTypeInfo(cbteTipo: number): VoucherTypeInfo | undefined {
  return VOUCHER_TYPES.find((v) => v.cbteTipo === cbteTipo);
}

/** Los comprobantes que se asocian a otro: la nota de débito y la de crédito. */
export function requiresAssociatedVoucher(cbteTipo: number): boolean {
  const kind = voucherTypeInfo(cbteTipo)?.kind;
  return kind === 'debito' || kind === 'credito';
}

/** Tipos de factura, nota de débito y nota de crédito que puede emitir quien tiene esta condición frente al IVA. */
export function voucherTypesForIssuer(issuerCondition: string): number[] {
  const letras: ComprobanteLetra[] =
    issuerCondition === FiscalCondition.ResponsableInscripto
      ? ['A', 'B']
      : issuerCondition === FiscalCondition.Monotributista || issuerCondition === FiscalCondition.Exento
        ? ['C']
        : [];
  return VOUCHER_TYPES.filter((v) => letras.includes(v.letra)).map((v) => v.cbteTipo);
}

/** Códigos de condición frente al IVA del receptor que ARCA informa (RG 5616). */
export const RECEPTOR_IVA_CONDITION_IDS: readonly number[] = [1, 4, 5, 6, 7, 8, 9, 10, 13, 15, 16];

/**
 * Condiciones del receptor que ARCA admite para cada clase de comprobante: la lista sale de
 * `FEParamGetCondicionIvaReceptor` con `ClaseCmp` (RG 5616/2024; manual del desarrollador WSFEv1 RG 4291 v4.0, que NO
 * imprime la tabla). Fuente de cada fila:
 *
 * | Clase | Códigos | Fuente | Estado |
 * |---|---|---|---|
 * | A | 1, 6, 13, 16 | RG 5616/2024 (responsable inscripto y monotributo, incl. el social 13 y el promovido 16); factura A al monotributista: RG 5003/2021 | a verificar en homologación con `ClaseCmp=A` |
 * | B | 4, 5, 7, 8, 9, 10, 15 | RG 5616/2024 (el resto de las condiciones) | A VERIFICAR: si la B admite también 1, 6, 13 y 16; y los 8 y 9 (exterior) suelen ir con factura E |
 * | C | todos | RG 5616/2024 (la C se emite a cualquiera) | a verificar con `ClaseCmp=C` |
 *
 * No se cambia una fila sin una fuente: el procedimiento de verificación está en `docs/homologacion-arca.md`.
 */
const LETRA_A_RECEPTOR_IDS: readonly number[] = [1, 6, 13, 16];
const LETRA_B_RECEPTOR_IDS: readonly number[] = [4, 5, 7, 8, 9, 10, 15];

/** Condiciones del receptor admitidas para cada letra. */
export function receptorConditionIdsForLetra(letra: ComprobanteLetra): number[] {
  if (letra === 'A') return [...LETRA_A_RECEPTOR_IDS];
  if (letra === 'B') return [...LETRA_B_RECEPTOR_IDS];
  return [...RECEPTOR_IVA_CONDITION_IDS];
}

/**
 * El código de condición frente al IVA que ARCA informa y la condición de la plataforma. Fuente: los rótulos de
 * `FEParamGetCondicionIvaReceptor` (RG 5616/2024): 1 IVA Responsable Inscripto, 4 IVA Sujeto Exento, 5 Consumidor Final,
 * 6 Responsable Monotributo, 7 Sujeto No Categorizado, 8 Proveedor del Exterior, 9 Cliente del Exterior, 10 IVA Liberado
 * Ley 19.640, 13 Monotributista Social, 15 IVA No Alcanzado, 16 Monotributo Trabajador Independiente Promovido.
 * A VERIFICAR en homologación (el mapeo a las cinco condiciones de la plataforma es una decisión de modelado): el 10
 * (liberado) tratado como Exento, y el 7, 8, 9 y 15 tratados como No Responsable.
 */
export function receptorConditionMatchesFiscalCondition(id: number, fiscalCondition: string): boolean {
  const byId: Record<number, string[]> = {
    1: [FiscalCondition.ResponsableInscripto],
    4: [FiscalCondition.Exento],
    10: [FiscalCondition.Exento], // a verificar: IVA Liberado – Ley 19.640
    5: [FiscalCondition.ConsumidorFinal],
    6: [FiscalCondition.Monotributista],
    13: [FiscalCondition.Monotributista],
    16: [FiscalCondition.Monotributista],
    7: [FiscalCondition.NoResponsable], // a verificar
    8: [FiscalCondition.NoResponsable], // a verificar: exterior
    9: [FiscalCondition.NoResponsable], // a verificar: exterior
    15: [FiscalCondition.NoResponsable], // a verificar: IVA No Alcanzado
  };
  return byId[id]?.includes(fiscalCondition) ?? false;
}

/** Alícuotas de IVA de ARCA (código -> porcentaje). */
export const IVA_RATES: Readonly<Record<number, string>> = {
  3: '0',
  4: '10.5',
  5: '21',
  6: '27',
  8: '5',
  9: '2.5',
};

/** Códigos que no son una alícuota: el importe va a "no gravado" (1) o a "exento" (2). */
export const IVA_NOT_TAXED_ID = 1;
export const IVA_EXEMPT_ID = 2;

/** Tipos de documento del receptor que la plataforma admite. */
export const RECEPTOR_DOC_TYPES: readonly number[] = [80, 86, 96, 99];
