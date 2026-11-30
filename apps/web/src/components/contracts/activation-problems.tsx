'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { ApiRequestError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';

/** Motivo de rechazo que devuelve POST /contracts/:id/activate (o el alta ya activa). */
export interface ActivationProblem {
  code: string;
  contractId?: string;
  startDate?: string;
  endDate?: string;
  /** OVERLAPPING_CONTRACT: último día que el otro ocupa la propiedad, inclusive (`null`: sin fin, hasta que se cierre). */
  occupiedUntil?: string | null;
  /** OVERLAPPING_CONTRACT: primer día en que puede empezar otro alquiler. */
  availableFrom?: string | null;
  personIds?: string[];
}

/** La clave del mensaje: la superposición dice hasta cuándo ocupa el otro y desde cuándo puede empezar este. */
function messageKey(p: ActivationProblem): string {
  if (p.code !== 'OVERLAPPING_CONTRACT' || p.occupiedUntil === undefined) return p.code;
  return p.occupiedUntil === null ? 'OVERLAPPING_CONTRACT_OPEN' : 'OVERLAPPING_CONTRACT_UNTIL';
}

/**
 * Extrae los motivos de un rechazo de activación. Devuelve null si el error no
 * es de activación, para que quien llama muestre su mensaje habitual.
 */
export function activationProblemsOf(err: unknown): ActivationProblem[] | null {
  if (!(err instanceof ApiRequestError)) return null;
  if (err.errorCode !== 'CONTRACT_NOT_ACTIVATABLE') return null;
  const problems = err.body?.problems;
  return Array.isArray(problems) ? (problems as ActivationProblem[]) : [];
}

const KNOWN_CODES = new Set([
  'PROPERTY_NOT_FOUND',
  'PROPERTY_INACTIVE',
  'MISSING_INQUILINO',
  'LESSOR_SHARES_INVALID',
  'LESSOR_NOT_TITULAR',
  'INVALID_DATES',
  'OVERLAPPING_CONTRACT',
  'RENTAL_OPERATION_ARCHIVED',
  'PARTY_INACTIVE',
  'LESSOR_INACTIVE',
]);

/** Sección de la ficha del contrato donde se corrige cada motivo (ancla de la página). */
export const PROBLEM_SECTION: Record<string, string> = {
  PARTY_INACTIVE: 'contract-persons',
  MISSING_INQUILINO: 'contract-persons',
  LESSOR_INACTIVE: 'contract-lessors',
  LESSOR_SHARES_INVALID: 'contract-lessors',
};

/** Dónde se corrige cada motivo: la sección de la pantalla de edición que lo resuelve. */
const FIX_SECTION: Record<string, string> = {
  PROPERTY_NOT_FOUND: 'datos',
  PROPERTY_INACTIVE: 'datos',
  MISSING_INQUILINO: 'partes',
  PARTY_INACTIVE: 'partes',
  LESSOR_INACTIVE: 'locadores',
  LESSOR_SHARES_INVALID: 'locadores',
  LESSOR_NOT_TITULAR: 'locadores',
  INVALID_DATES: 'fechas',
  OVERLAPPING_CONTRACT: 'fechas',
};

interface ActivationProblemsProps {
  problems: ActivationProblem[];
  /** En la ficha del contrato: los motivos con sección enlazan a su ancla de la misma página. */
  sectionLinks?: boolean;
  /** Contrato que se intentó activar: con él cada motivo lleva a corregirlo. */
  contractId?: string;
  /** Propiedad del contrato, para el motivo cuya salida está en su ficha. */
  propertyId?: string;
  /** Si el contrato todavía no existe (asistente de alta), la corrección es volver a esa sección. */
  onFix?: (section: string) => void;
}

/** Lista, en lenguaje llano, de lo que impide activar el contrato y cómo corregirlo. */
export function ActivationProblems({ problems, sectionLinks = false, contractId, propertyId, onFix }: ActivationProblemsProps) {
  const t = useTranslations('contracts.activation');

  function fixHref(code: string): string | null {
    if (onFix) return null;
    if (code === 'RENTAL_OPERATION_ARCHIVED') return propertyId ? `/properties/${propertyId}` : null;
    const section = FIX_SECTION[code];
    return contractId && section ? `/contracts/${contractId}/edit#${section}` : null;
  }

  return (
    <div
      role="alert"
      className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 space-y-2"
    >
      <p className="text-sm font-medium text-red-800">{t('problemsTitle')}</p>
      <ul className="list-disc pl-5 space-y-1">
        {problems.length === 0 && (
          <li className="text-sm text-red-700">{t('problems.UNKNOWN')}</li>
        )}
        {problems.map((p, i) => {
          const href = fixHref(p.code);
          return (
            <li key={`${p.code}-${p.contractId ?? i}`} className="text-sm text-red-700">
              {KNOWN_CODES.has(p.code)
                ? t(`problems.${messageKey(p)}`, {
                    start: formatDate(p.startDate, 'medium'),
                    end: formatDate(p.endDate, 'medium'),
                    until: formatDate(p.occupiedUntil ?? undefined, 'medium'),
                    from: formatDate(p.availableFrom ?? undefined, 'medium'),
                  })
                : t('problems.UNKNOWN')}
              {p.code === 'OVERLAPPING_CONTRACT' && p.contractId && (
                <>
                  {' '}
                  <Link
                    href={`/contracts/${p.contractId}`}
                    className="font-medium underline hover:text-red-900"
                  >
                    {t('viewContract')}
                  </Link>
                </>
              )}
              {onFix && FIX_SECTION[p.code] && (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={() => onFix(FIX_SECTION[p.code])}
                    className="font-medium underline hover:text-red-900"
                  >
                    {t('fix')}
                  </button>
                </>
              )}
              {sectionLinks && PROBLEM_SECTION[p.code] && (
                <>
                  {' '}
                  <a href={`#${PROBLEM_SECTION[p.code]}`} className="font-medium underline hover:text-red-900">
                    {t('fixSection')}
                  </a>
                </>
              )}
              {href && !(sectionLinks && PROBLEM_SECTION[p.code]) && (
                <>
                  {' '}
                  <Link href={href} className="font-medium underline hover:text-red-900">
                    {t('fix')}
                  </Link>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
