'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { personName } from '@realfy/shared';
import { ApiRequestError, apiClient } from '@/lib/api-client';
import { useCan } from '@/lib/permissions';
import { Link } from '@/i18n/navigation';
import { RestoreButton } from './restore-button';

/** Rechazos de un alta porque el dato único es de una persona eliminada: se ofrece restaurarla. */
const DELETED_OWNER_CODES = [
  'PERSON_CUIT_BELONGS_TO_DELETED',
  'PERSON_DNI_BELONGS_TO_DELETED',
  'PERSON_EXTERNAL_REF_BELONGS_TO_DELETED',
] as const;

type DeletedOwnerCode = (typeof DELETED_OWNER_CODES)[number];

/**
 * La persona eliminada dueña del CUIT, el DNI o la referencia, si el error es uno de esos rechazos. `personId` es
 * `null` cuando la API no lo manda: el rol no puede leer documentos y solo se le dice a quién pedírselo.
 */
export function deletedOwnerOf(error: unknown): { code: DeletedOwnerCode; personId: string | null } | null {
  if (!(error instanceof ApiRequestError)) return null;
  const code = DELETED_OWNER_CODES.find((c) => c === error.errorCode);
  if (!code) return null;
  const personId = error.details.personId;
  return { code, personId: typeof personId === 'string' ? personId : null };
}

/**
 * Aviso de un formulario de alta (persona o proveedor) cuando el CUIT, el DNI o la referencia ya son de una persona
 * eliminada: dice quién es y ofrece «Restaurar» a quien puede; a quien no, le dice que se lo pida a un Admin o
 * Gerente. En lugar de cargar un duplicado, se restaura la ficha que ya existe con su historia.
 */
export function DeletedOwnerNotice({ error }: { error: unknown }) {
  const t = useTranslations('restore.ownerDeleted');
  const owner = deletedOwnerOf(error);
  const personId = owner?.personId ?? null;
  const canRestore = useCan('persons.restore');
  const [name, setName] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    setName(null);
    setRestored(false);
    if (!personId) return;
    let alive = true;
    void (async () => {
      try {
        const person = await apiClient<{ firstName: string; lastName: string }>(`/persons/${personId}`);
        if (alive) setName(personName(person));
      } catch {
        // Sin el nombre el aviso igual se entiende: dice «una persona eliminada».
      }
    })();
    return () => {
      alive = false;
    };
  }, [personId]);

  if (!owner) return null;
  if (!owner.personId) {
    return (
      <div role="alert" className="space-y-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-text)]">
        <p>{t('hidden')}</p>
        <p className="text-[var(--color-muted)]">{t('askAdmin')}</p>
      </div>
    );
  }
  const ownerId = owner.personId;
  const shown = name || t('unknownName');

  return (
    <div role="alert" className="space-y-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm text-[var(--color-text)]">
      <p>{restored ? t('restoredHint', { name: shown }) : t(owner.code, { name: shown })}</p>
      <div className="flex flex-wrap items-center gap-3">
        {!restored &&
          (canRestore ? (
            <RestoreButton kind="person" id={ownerId} name={shown} variant="primary" onRestored={() => setRestored(true)} />
          ) : (
            <span className="text-[var(--color-muted)]">{t('askAdmin')}</span>
          ))}
        <Link href={`/persons/${ownerId}`} className="text-brand-600 underline-offset-2 hover:underline">
          {t('viewRecord')}
        </Link>
      </div>
    </div>
  );
}
