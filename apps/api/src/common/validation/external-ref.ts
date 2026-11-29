import { ConflictException } from '@nestjs/common';
import { onlyDeleted } from '../prisma/soft-delete';

function uniqueTargets(err: unknown): string[] | null {
  const e = err as { code?: string; meta?: { target?: unknown } };
  if (e?.code !== 'P2002') return null;
  const target = e?.meta?.target;
  return Array.isArray(target) ? target.map(String) : [String(target ?? '')];
}

/**
 * Convierte la violación del índice único (tenantId, externalRef) de Prisma
 * (P2002) en el 409 `EXTERNAL_REF_TAKEN`; cualquier otro error se propaga.
 */
export function rethrowExternalRefConflict(err: unknown, entity: string): never {
  const targets = uniqueTargets(err);
  if (targets?.some((t) => t.includes('externalRef'))) {
    throw new ConflictException({
      error: 'EXTERNAL_REF_TAKEN',
      message: `Another ${entity} already uses that external reference`,
    });
  }
  throw err;
}

/**
 * El CUIT y las referencias externas son únicos también entre lo eliminado (ADR-0020): dar
 * de alta (o cambiar) con el valor de un registro eliminado choca con el índice. En ese caso
 * el 409 dice que el dueño del valor está eliminado y trae su id, para ofrecer restaurarlo
 * en lugar de crear un duplicado. Si el dueño está vivo, o el error es otro, no hace nada y
 * quien llama sigue con su tratamiento habitual.
 *
 * `codes` da, por campo único, el código del error; `idKey` es el nombre del id en el cuerpo.
 */
export async function rethrowIfDeletedOwnerConflict(
  err: unknown,
  delegate: { findFirst(args: any): Promise<{ id: string } | null> },
  values: Record<string, unknown>,
  codes: Readonly<Record<string, string>>,
  idKey: string,
): Promise<void> {
  const targets = uniqueTargets(err);
  if (!targets) return;
  for (const [field, code] of Object.entries(codes)) {
    const value = values[field];
    if (value === undefined || value === null || value === '' || !targets.some((t) => t.includes(field))) continue;
    const owner = await delegate.findFirst({ where: { [field]: value, ...onlyDeleted() }, select: { id: true } });
    if (owner) {
      throw new ConflictException({
        error: code,
        message: `A deleted record already uses that ${field}: restore it instead of creating a duplicate`,
        [idKey]: owner.id,
      });
    }
  }
}
