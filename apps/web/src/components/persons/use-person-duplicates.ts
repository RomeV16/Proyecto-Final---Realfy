'use client';

import { useRef, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { withoutUndefined } from '@/lib/form-body';
import { NO_MATCHES, duplicateWarningsOf, matchesOf, type DuplicateMatches } from './duplicate-notice';

/** Lo que de una persona sirve para buscar coincidencias. */
export interface DuplicateCheckValues {
  cuit: string;
  dni?: string;
  email: string;
  phone: string;
  phone2: string;
  personType?: string;
}

interface Options {
  values: DuplicateCheckValues;
  mode: 'create' | 'edit';
  /** Al editar, la ficha como se guardó: solo se consulta lo que cambió. */
  original?: Partial<DuplicateCheckValues>;
  personId?: string;
}

const onlyDigits = (v?: string | null) => (v ?? '').replace(/\D/g, '');
// El documento se compara como la API: sin prefijo «DNI», separadores ni ceros a la izquierda, y con letras si las tiene.
const documentKey = (v?: string | null) =>
  (v ?? '').normalize('NFKC').replace(/^\s*DNI[\s.:-]*/i, '').replace(/[\s.-]/g, '').toUpperCase().replace(/^0+/, '');

/**
 * Duplicados de una persona que se carga o se edita (CUIT/DNI bloquean, correo/teléfono advierten): se consultan al
 * salir de esos campos y se rearman con lo que devuelva la API si al guardar aparece una coincidencia nueva.
 */
export function usePersonDuplicates({ values: form, mode, original: initial, personId }: Options) {
  const [matches, setMatches] = useState<DuplicateMatches>(NO_MATCHES);
  const [acknowledged, setAcknowledged] = useState(false);
  const lastQuery = useRef('');
  const blocked = matches.blocking.length > 0 || (matches.warnings.length > 0 && !acknowledged);

  async function check() {
    // En la edición solo se consulta lo que cambió respecto de la ficha: un DNI, CUIT, correo o teléfono repetido de
    // antes no bloquea ni advierte mientras no se toque (igual que la API al guardar).
    const original = mode === 'edit' ? initial : undefined;
    const changed = {
      cuit: !original || onlyDigits(form.cuit) !== onlyDigits(original.cuit),
      dni: !original || documentKey(form.dni) !== documentKey(original.dni),
      email: !original || form.email.trim().toLowerCase() !== (original.email ?? '').trim().toLowerCase(),
      phone: !original || onlyDigits(form.phone) !== onlyDigits(original.phone),
      phone2: !original || onlyDigits(form.phone2) !== onlyDigits(original.phone2),
    };
    const query = withoutUndefined({
      cuit: changed.cuit ? form.cuit.trim() || undefined : undefined,
      dni: changed.dni ? form.dni?.trim() || undefined : undefined,
      // Si solo cambia el DNI, el CUIL guardado dice si el otro dueño del DNI solo advierte (la API compara igual).
      ownCuit: original && !changed.cuit && changed.dni ? form.cuit.trim() || undefined : undefined,
      personType: form.personType || undefined,
      email: changed.email ? form.email.trim() || undefined : undefined,
      phone: changed.phone ? form.phone.trim() || undefined : undefined,
      phone2: changed.phone2 ? form.phone2.trim() || undefined : undefined,
      excludeId: mode === 'edit' ? personId : undefined,
    });
    // Solo se consulta con datos que alcanzan para comparar (los mismos umbrales que la API).
    const comparable =
      onlyDigits(query.cuit as string | undefined).length === 11 ||
      documentKey(query.dni as string | undefined).length >= 6 ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((query.email as string | undefined) ?? '') ||
      onlyDigits(query.phone as string | undefined).length >= 8 ||
      onlyDigits(query.phone2 as string | undefined).length >= 8;
    if (!comparable) {
      lastQuery.current = '';
      setMatches(NO_MATCHES);
      return;
    }
    const key = JSON.stringify(query);
    if (key === lastQuery.current) return;
    lastQuery.current = key;
    try {
      const next = matchesOf(await apiClient('/persons/match', { method: 'POST', body: JSON.stringify(query) }));
      if (lastQuery.current !== key) return;
      setMatches(next);
      setAcknowledged(false);
    } catch {
      // Si la consulta falla no se avisa nada: la API vuelve a controlar al guardar.
    }
  }

  /** Si el error del guardado es un 409 de posibles duplicados, rearma el aviso y devuelve `true`. */
  function rearm(err: unknown): boolean {
    const warnings = duplicateWarningsOf(err);
    if (!warnings) return false;
    setMatches((prev) => ({ ...prev, warnings }));
    setAcknowledged(false);
    return true;
  }

  return { matches, acknowledged, setAcknowledged, blocked, check, rearm };
}
