import { ImportEntity, ImportPropertySchema } from '@realfy/shared';
import type { ImportPropertyRow } from '@realfy/shared';
import { auditJson } from '../../cash/cash.errors';
import { softDeleteData } from '../../../common/prisma/soft-delete';
import {
  assertDeletedRefsKept,
  assertRefNotDeleted,
  changedKeys,
  dec,
  Db,
  DeletedRefs,
  EntityImporter,
  ImportContext,
  ImportRowError,
  resolveRef,
  RowOutcome,
} from './import-types';

/** Título legible a partir de la dirección cuando la fila no trae uno. */
export function propertyTitle(row: ImportPropertyRow): string | undefined {
  if (row.title) return row.title;
  const street = [row.street, row.number].filter(Boolean).join(' ');
  const unit = [row.floor && `Piso ${row.floor}`, row.unit && `Depto ${row.unit}`].filter(Boolean).join(' ');
  const title = [street, unit].filter(Boolean).join(', ');
  return title || undefined;
}

export function propertyFields(row: ImportPropertyRow) {
  return {
    title: propertyTitle(row),
    type: row.type,
    street: row.street,
    number: row.number,
    floor: row.floor,
    apartment: row.unit,
    city: row.city,
    province: row.province,
    zipCode: row.zipCode,
    cadastralId: row.cadastralId,
  };
}

/** Titularidades de la fila contra las guardadas: si el conjunto difiere se reemplaza entero. */
async function syncOwners(
  db: Db,
  ctx: ImportContext,
  propertyId: string,
  owners: NonNullable<ImportPropertyRow['owners']>,
  existing: any[],
): Promise<boolean> {
  const desired = new Map<string, string | null>();
  const deleted: DeletedRefs = new Map();
  for (const [i, o] of owners.entries()) {
    const personId = await resolveRef(db, 'person', ctx, o.personExternalRef, `owners[${i}].personExternalRef`, { refs: deleted, role: 'Titular' });
    if (desired.has(personId)) {
      throw new ImportRowError('VALIDATION_ERROR', `Owner "${o.personExternalRef}" is repeated`, `owners[${i}]`, {
        kind: 'ownerRepeated',
        ref: o.personExternalRef,
      });
    }
    desired.set(personId, dec(o.sharePct, 4));
  }
  // Un titular eliminado que ya figuraba se conserva; uno nuevo eliminado no se agrega.
  assertDeletedRefsKept(deleted, existing.map((e) => [e.personId, 'Titular'] as const));

  const same =
    existing.length === desired.size &&
    existing.every((e) => desired.has(e.personId) && desired.get(e.personId) === dec(e.sharePct, 4));
  if (same) return false;

  // Eliminación lógica (ADR-0020): las titularidades reemplazadas quedan marcadas y en el rastro del lote.
  if (existing.length > 0) {
    await db.propertyOwnership.updateMany({ where: { propertyId }, data: softDeleteData(null) });
    await ctx.audit.record(db, {
      action: 'UPDATE',
      entity: 'Property',
      entityId: propertyId,
      before: auditJson(existing),
      after: auditJson([...desired].map(([personId, sharePct]) => ({ personId, sharePct }))),
      metadata: { operation: 'import.property.ownerships.replace', collection: 'PropertyOwnership', batchId: ctx.batchId },
    });
  }
  for (const [personId, share] of desired) {
    await db.propertyOwnership.create({
      data: { tenantId: ctx.tenantId, propertyId, personId, sharePct: share },
    });
  }
  return true;
}

async function upsertProperty(db: Db, ctx: ImportContext, row: ImportPropertyRow): Promise<RowOutcome> {
  const deletedParent: DeletedRefs = new Map();
  const parentId = row.parentExternalRef
    ? await resolveRef(db, 'property', ctx, row.parentExternalRef, 'parentExternalRef', { refs: deletedParent, role: 'Padre' })
    : undefined;
  const fields = { ...propertyFields(row), parentPropertyId: parentId };

  const existing = await db.property.findFirst({
    where: { tenantId: ctx.tenantId, externalRef: row.externalRef },
    include: { ownerships: true },
  });
  assertDeletedRefsKept(deletedParent, [[existing?.parentPropertyId, 'Padre']]);

  if (!existing) {
    await assertRefNotDeleted(db, 'property', ctx, row.externalRef);
    const data = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    const created = await db.property.create({
      data: { ...data, title: fields.title ?? row.externalRef, tenantId: ctx.tenantId, externalRef: row.externalRef },
    });
    if (row.owners) await syncOwners(db, ctx, created.id, row.owners, []);
    return { action: 'Creado', entityId: created.id };
  }

  let changed = false;
  const diff = changedKeys(existing, fields);
  if (diff.length > 0) {
    await db.property.update({
      where: { id: existing.id },
      data: Object.fromEntries(diff.map((k) => [k, (fields as Record<string, unknown>)[k]])),
    });
    changed = true;
  }
  if (row.owners && (await syncOwners(db, ctx, existing.id, row.owners, existing.ownerships))) changed = true;

  return { action: changed ? 'Actualizado' : 'SinCambios', entityId: existing.id };
}

export const propertyImporter: EntityImporter<typeof ImportPropertySchema> = {
  entity: ImportEntity.Propiedad,
  schema: ImportPropertySchema,
  upsert: upsertProperty,
};
