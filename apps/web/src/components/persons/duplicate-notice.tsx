'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { ApiRequestError } from '@/lib/api-client';

/** Una persona que coincide con la que se carga (la forma de `POST /persons/match` y del 409 de duplicados). */
export interface PersonMatch {
  /** `null` cuando el rol no puede leer documentos y la coincidencia es por CUIT o DNI. */
  personId: string | null;
  displayName: string | null;
  field: 'cuit' | 'dni' | 'email' | 'phone';
  roles: string[];
  deleted: boolean;
}

export interface DuplicateMatches {
  blocking: PersonMatch[];
  warnings: PersonMatch[];
}

export const NO_MATCHES: DuplicateMatches = { blocking: [], warnings: [] };

const isMatchList = (value: unknown): value is PersonMatch[] =>
  Array.isArray(value) && value.every((m) => m && typeof m === 'object' && typeof (m as PersonMatch).field === 'string');

/** Lo que devolvió `POST /persons/match`; una respuesta con otra forma cuenta como sin coincidencias. */
export function matchesOf(value: unknown): DuplicateMatches {
  const v = (value ?? {}) as Partial<DuplicateMatches>;
  return { blocking: isMatchList(v.blocking) ? v.blocking : [], warnings: isMatchList(v.warnings) ? v.warnings : [] };
}

/** Las coincidencias del 409 `PERSON_POSSIBLE_DUPLICATE` de un alta o un cambio, o `null` si el error es otro. */
export function duplicateWarningsOf(err: unknown): PersonMatch[] | null {
  if (!(err instanceof ApiRequestError) || err.errorCode !== 'PERSON_POSSIBLE_DUPLICATE') return null;
  const warnings = err.details.warnings;
  return isMatchList(warnings) ? warnings : [];
}

/** Ids que se confirman al marcar «Es otra persona». */
export const acknowledgedIds = (warnings: readonly PersonMatch[]): string[] =>
  warnings.map((w) => w.personId).filter((id): id is string => !!id);

interface DuplicateNoticeProps {
  blocking: readonly PersonMatch[];
  warnings: readonly PersonMatch[];
  acknowledged: boolean;
  onAcknowledge: (checked: boolean) => void;
  /** Si se ofrece, cada coincidencia tiene «Usar esta persona» (por ejemplo, al dar de alta un interesado). */
  onUse?: (personId: string) => void;
  /** Si se da, los enlaces a la ficha abren en otra pestaña (dentro de un diálogo o de un asistente que no se debe dejar). */
  newTab?: boolean;
  /** En la edición de una ficha la casilla dice «guardar igual» y no «crearla igual». */
  editing?: boolean;
}

/**
 * Aviso de duplicados del alta o del cambio de una persona (decisión del responsable de producto): el CUIT o el DNI de
 * otra persona bloquea, con un enlace a su ficha (o a restaurarla); el correo o el teléfono de otra solo advierte, y
 * para seguir hay que marcar que es otra persona.
 */
export function DuplicateNotice({ blocking, warnings, acknowledged, onAcknowledge, onUse, newTab, editing }: DuplicateNoticeProps) {
  const t = useTranslations('persons.identity');
  const tRoles = useTranslations('persons.roles');
  if (blocking.length === 0 && warnings.length === 0) return null;
  const field = (f: PersonMatch['field']) => t(`fields.${f}`);
  const roleLabel = (r: string) => (tRoles.has(r) ? tRoles(r) : r);
  const tabProps = newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {};

  return (
    <div className="space-y-3">
      {blocking.map((m, i) => (
        <div
          key={`${m.field}-${m.personId ?? i}`}
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <p>
            {!m.personId
              ? t('blockingHidden', { field: field(m.field) })
              : t(m.deleted ? 'blockingDeleted' : 'blockingLive', { field: field(m.field), name: m.displayName ?? '' })}
          </p>
          {m.personId && (
            <span className="mt-1 flex flex-wrap items-center gap-x-3">
              <Link href={`/persons/${m.personId}`} className="inline-block font-medium underline" {...tabProps}>
                {m.deleted ? t('restorePerson') : t('viewPerson')}
              </Link>
              {onUse && !m.deleted && (
                <button type="button" onClick={() => onUse(m.personId!)} className="font-medium underline">
                  {t('usePerson')}
                </button>
              )}
            </span>
          )}
        </div>
      ))}
      {warnings.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">{t('warningsTitle')}</p>
          <ul className="mt-2 space-y-2">
            {warnings.map((m) => (
              <li key={`${m.field}-${m.personId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{m.displayName}</span>
                <span className="text-xs">
                  {[t('sameField', { field: field(m.field) }), ...m.roles.map(roleLabel)].join(' · ')}
                </span>
                {m.personId && (
                  <Link href={`/persons/${m.personId}`} className="text-xs underline" {...tabProps}>
                    {t('viewPerson')}
                  </Link>
                )}
                {onUse && m.personId && (
                  <button type="button" onClick={() => onUse(m.personId!)} className="text-xs font-medium underline">
                    {t('usePerson')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <label className="mt-3 inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => onAcknowledge(e.target.checked)}
              className="h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-brand-500)]"
            />
            {t(editing ? 'acknowledgeEdit' : 'acknowledge')}
          </label>
        </div>
      )}
    </div>
  );
}
