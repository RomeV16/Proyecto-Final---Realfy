import { randomUUID } from 'node:crypto';
import { ImportEntity, ImportPersonSchema, PersonRole, PersonType, personName } from '@realfy/shared';
import type { ImportPersonRow } from '@realfy/shared';
import { ForbiddenException } from '@nestjs/common';
import { ensureRole } from '../../persons/person-roles.service';
import { createPersonWithRoles } from '../../persons/person-create';
import { assertDniAvailable, changedContact, findContactMatches, identityMarksOnEdit, type PersonMatch } from '../../persons/person-identity';
import { assertCuitAvailable, guardBlindDocumentWrites, cuitDigitsChanged } from '../../persons/person-write';
import { assertRefNotDeleted, changedKeys, Db, EntityImporter, ImportContext, ImportRowError, ImportRowNotice, RowOutcome } from './import-types';

/** Campos de la persona que informa la fila; los ausentes no se tocan al actualizar. */
export function personFields(row: ImportPersonRow) {
  const legal = row.personType === PersonType.Juridica;
  return {
    personType: row.personType,
    firstName: legal ? row.businessName! : row.firstName!,
    // El apellido es obligatorio en la base: una razón social lo deja vacío.
    lastName: legal ? '' : row.lastName,
    email: row.email,
    phone: row.phone,
    phone2: row.phone2,
    cuit: row.cuit,
    dni: row.dni,
    address: row.address,
    maritalStatus: row.maritalStatus,
    nationality: row.nationality,
    payoutMethod: row.payoutMethod,
    fiscalCondition: row.fiscalCondition,
    notes: row.notes,
  };
}

/** Clave de una cuenta dentro de la persona: el CBU, o el alias si no lo hay. */
export function accountKey(a: { cbu?: string | null; alias?: string | null }): string {
  return a.cbu ? `cbu:${a.cbu}` : `alias:${a.alias ?? ''}`;
}

/**
 * Cuentas de la fila contra las guardadas: crea las nuevas, corrige las que
 * cambiaron y deja las demás como están (el lote no borra cuentas). Devuelve si
 * hubo algún cambio.
 */
async function syncBankAccounts(
  db: Db,
  ctx: ImportContext,
  person: { id: string; firstName: string; lastName: string },
  rows: NonNullable<ImportPersonRow['bankAccounts']>,
  existing: any[],
): Promise<boolean> {
  let changed = false;
  const accounts = [...existing];

  for (const a of rows) {
    const match = accounts.find((x) => accountKey(x) === accountKey(a));
    const holder = a.holder ?? personName(person);
    if (!match) {
      const isDefault = a.isDefault ?? !accounts.some((x) => x.currency === a.currency);
      const id = randomUUID();
      const created = await db.personBankAccount.create({
        data: {
          id,
          tenantId: ctx.tenantId,
          personId: person.id,
          currency: a.currency,
          bankName: a.bank ?? null,
          ...(await ctx.pii.bankAccountData(ctx.tenantId, id, { cbu: a.cbu ?? null, alias: a.alias ?? null, holder })),
          isDefault,
        },
      });
      if (isDefault) await unsetOtherDefaults(db, person.id, created);
      accounts.push(created);
      changed = true;
      continue;
    }

    const desired = {
      currency: a.currency,
      bankName: a.bank,
      alias: a.alias,
      holder: a.holder,
      isDefault: a.isDefault,
    };
    const diff = changedKeys(match, desired);
    if (diff.length === 0) continue;
    // El alias y el titular no se escriben en claro: salen en las columnas cifradas.
    const changes = Object.fromEntries(diff.filter((k) => k !== 'alias' && k !== 'holder').map((k) => [k, (desired as Record<string, unknown>)[k]]));
    const data: Record<string, unknown> = {
      ...changes,
      ...(await ctx.pii.bankAccountData(ctx.tenantId, match.id, {
        alias: diff.includes('alias') ? a.alias : undefined,
        holder: diff.includes('holder') ? a.holder : undefined,
      })),
    };
    await db.personBankAccount.update({ where: { id: match.id }, data });
    Object.assign(match, changes, ...(diff.includes('alias') ? [{ alias: a.alias }] : []), ...(diff.includes('holder') ? [{ holder: a.holder }] : []));
    if (data.isDefault === true) await unsetOtherDefaults(db, person.id, match);
    changed = true;
  }
  return changed;
}

async function unsetOtherDefaults(db: Db, personId: string, kept: { id: string; currency: string }) {
  await db.personBankAccount.updateMany({
    where: { personId, currency: kept.currency, isDefault: true, id: { not: kept.id } },
    data: { isDefault: false },
  });
}

const canRead = (ctx: ImportContext) => ctx.canReadDocuments !== false;

const compact = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));

const FIELD_LABEL: Record<string, string> = { cuit: 'CUIT/CUIL', dni: 'DNI', email: 'correo', phone: 'teléfono' };

/**
 * El 409 del control de identidad de las personas, como error de la fila. Un CUIT o DNI de una persona viva es
 * `IDENTITY_MATCH` con su id (la fila no adopta a otra persona por su documento); el de una eliminada, `DUPLICATE_KEY`
 * para restaurarla. A quien no puede leer documentos no se le dice de quién es (regla 22): el mismo aviso, sin id, para
 * viva y eliminada.
 */
function identityRowError(ctx: ImportContext, err: unknown): ImportRowError | null {
  const response = (err as { response?: { error?: string; personId?: string } })?.response;
  const table: Record<string, { field: 'cuit' | 'dni'; deleted: boolean }> = {
    PERSON_CUIT_EXISTS: { field: 'cuit', deleted: false },
    PERSON_CUIT_BELONGS_TO_DELETED: { field: 'cuit', deleted: true },
    PERSON_DNI_EXISTS: { field: 'dni', deleted: false },
    PERSON_DNI_BELONGS_TO_DELETED: { field: 'dni', deleted: true },
  };
  const hit = response?.error ? table[response.error] : undefined;
  if (!hit) return null;
  const label = FIELD_LABEL[hit.field];
  if (!canRead(ctx)) {
    return new ImportRowError('IDENTITY_MATCH', `Otra persona de la inmobiliaria ya tiene ese ${label}`, hit.field, {
      kind: hit.field === 'cuit' ? 'hiddenCuit' : 'hiddenDni',
    });
  }
  const personId = response?.personId ?? '';
  if (hit.deleted) {
    return new ImportRowError(
      'DUPLICATE_KEY',
      `Ya hay una persona eliminada con ese ${label} (${personId}): restaurala en lugar de importarla otra vez`,
      hit.field,
      { kind: hit.field === 'cuit' ? 'cuitDeleted' : 'dniDeleted', personId },
    );
  }
  return new ImportRowError('IDENTITY_MATCH', `Otra persona ya tiene ese ${label} (${personId})`, hit.field, { kind: hit.field, personId });
}

/** Avisos de la fila: coincidencias por correo, teléfono o DNI (con otro CUIL) que no cortan la importación. */
function duplicateNotices(ctx: ImportContext, warnings: PersonMatch[]): ImportRowNotice[] {
  const byField = new Map<string, Set<string>>();
  for (const w of warnings) {
    if (!w.personId) continue;
    byField.set(w.field, (byField.get(w.field) ?? new Set()).add(w.personId));
  }
  return [...byField].map(([field, ids]) => ({
    code: 'POSSIBLE_DUPLICATE' as const,
    message: `Otra persona tiene el mismo ${FIELD_LABEL[field]}: revisá si es la misma y unilas desde Calidad de datos`,
    field,
    ...(canRead(ctx) || field === 'email' || field === 'phone' ? { personIds: [...ids] } : {}),
  }));
}

/**
 * El control de identidad de la fila, el mismo del alta y la edición de una persona: el CUIT y el DNI de otra persona
 * (también eliminada) bloquean con 409 (lo traduce {@link identityRowError}); el correo, el teléfono y un DNI con otro
 * CUIL solo se avisan. En una persona existente solo se controla lo que cambia.
 */
async function checkIdentity(db: Db, ctx: ImportContext, fields: Record<string, any>, existing?: any): Promise<ImportRowNotice[]> {
  const wanted = compact(fields);
  if (wanted.cuit !== undefined && (!existing || cuitDigitsChanged(existing.cuit, wanted.cuit as string))) {
    await assertCuitAvailable(db, ctx.tenantId, wanted.cuit as string, existing?.id, existing?.cuit);
  }
  const dniWarnings = await assertDniAvailable(
    db,
    ctx.tenantId,
    existing ? { ...existing, ...wanted } : wanted,
    existing?.id,
    existing ?? undefined,
    canRead(ctx),
  );
  const contact = existing ? changedContact(wanted, existing) : wanted;
  const contactWarnings = await findContactMatches(db, ctx.tenantId, contact, existing?.id);
  return duplicateNotices(ctx, [...dniWarnings, ...contactWarnings]);
}

/**
 * Con `linkByIdentity`, la persona viva sin referencia externa que choca por CUIT o DNI con una fila nueva: se la
 * adopta en lugar de dar `IDENTITY_MATCH`. Quien no lee documentos nunca adopta (sería confirmar de quién es un documento).
 */
async function adoptable(db: Db, ctx: ImportContext, err: unknown) {
  const response = (err as { response?: { error?: string; personId?: string } })?.response;
  if (!ctx.linkByIdentity || !canRead(ctx) || !response?.personId) return null;
  if (response.error !== 'PERSON_CUIT_EXISTS' && response.error !== 'PERSON_DNI_EXISTS') return null;
  // La fila queda bloqueada hasta el final de la transacción: dos lotes a la vez no adoptan la misma persona (DEF-825).
  await db.$queryRaw`SELECT "id" FROM "persons" WHERE "id" = ${response.personId} AND "tenantId" = ${ctx.tenantId} AND "deletedAt" IS NULL FOR NO KEY UPDATE`;
  const person = await db.person.findFirst({
    where: { id: response.personId, tenantId: ctx.tenantId },
    include: { roles: true, bankAccounts: true },
  });
  return person && !person.externalRef ? person : null;
}

/** Quien no lee documentos no puede cambiar el DNI o el CUIT de una ficha que ya los tiene (regla 22): error de la fila. */
function guardBlindWrites(ctx: ImportContext, fields: Record<string, any>, existing: { dni?: string | null; cuit?: string | null }) {
  if (canRead(ctx)) return;
  const probe = compact({ dni: fields.dni, cuit: fields.cuit });
  try {
    guardBlindDocumentWrites(probe, existing, false);
  } catch (err) {
    if (err instanceof ForbiddenException) {
      const field = (err.getResponse() as { field?: string }).field;
      throw new ImportRowError('DOCUMENT_READ_REQUIRED', 'Para cambiar el DNI o el CUIT de una ficha hace falta poder leerlos', field);
    }
    throw err;
  }
  for (const key of ['dni', 'cuit'] as const) if (!(key in probe)) fields[key] = undefined;
}

async function upsertPerson(db: Db, ctx: ImportContext, row: ImportPersonRow): Promise<RowOutcome> {
  const fields: Record<string, any> = personFields(row);
  let existing = await db.person.findFirst({
    where: { tenantId: ctx.tenantId, externalRef: row.externalRef },
    include: { roles: true, bankAccounts: true },
  });
  let adopted = false;
  let adoptedBecause: unknown;
  let notices: ImportRowNotice[] = [];

  if (!existing) {
    await assertRefNotDeleted(db, 'person', ctx, row.externalRef);
    try {
      notices = await checkIdentity(db, ctx, fields);
    } catch (err) {
      existing = await adoptable(db, ctx, err);
      if (!existing) throw identityRowError(ctx, err) ?? err;
      adopted = true;
      adoptedBecause = err;
    }
  }

  if (adopted && existing) {
    // Se reclama solo si sigue sin referencia: quien llegó antes con otra referencia gana y esta fila falla igual que sin `linkByIdentity`.
    const claimed = await db.person.updateMany({
      where: { id: existing.id, tenantId: ctx.tenantId, externalRef: null },
      data: { externalRef: row.externalRef },
    });
    if (claimed.count !== 1) throw identityRowError(ctx, adoptedBecause) ?? adoptedBecause;
  }

  if (!existing) {
    const created = await createPersonWithRoles(db, ctx.pii, ctx.tenantId, { lastName: '', ...compact(fields) }, {
      roles: (row.roles ?? []) as PersonRole[],
      // Un DNI repetido con otro CUIL (avisado, no bloqueado) nace fuera del único del DNI.
      extra: { externalRef: row.externalRef, ...(notices.some((n) => n.field === 'dni') ? { dniShared: true } : {}) },
    });
    await syncBankAccounts(db, ctx, created, row.bankAccounts ?? [], []);
    return { action: 'Creado', entityId: created.id, ...(notices.length ? { notices } : {}) };
  }

  let changed = adopted;
  guardBlindWrites(ctx, fields, existing);
  // Mismos dígitos: no se reescribe el CUIT guardado, aunque esté en otra forma.
  if (fields.cuit !== undefined && !cuitDigitsChanged(existing.cuit, fields.cuit)) fields.cuit = undefined;
  try {
    notices = await checkIdentity(db, ctx, fields, existing);
  } catch (err) {
    throw identityRowError(ctx, err) ?? err;
  }
  const diff = changedKeys(existing, fields);
  if (diff.length > 0) {
    const changes = Object.fromEntries(diff.map((k) => [k, fields[k]]));
    const current = await ctx.pii.lockedIdentity(db, existing.id, existing, changes);
    const data: Record<string, unknown> = await ctx.pii.withIdentity(db, ctx.tenantId, existing.id, current, changes);
    if (changes.cuit !== undefined || changes.dni !== undefined || changes.personType !== undefined) {
      Object.assign(data, await identityMarksOnEdit(db, ctx.tenantId, existing.id, data, notices.some((n) => n.field === 'dni')));
    }
    await db.person.update({ where: { id: existing.id }, data });
    changed = true;
  }

  const have = new Set(existing.roles.map((r: { role: string }) => r.role));
  for (const role of new Set(row.roles ?? [])) {
    if (have.has(role)) continue;
    await ensureRole(db, existing.id, role as PersonRole);
    changed = true;
  }

  if (row.bankAccounts) {
    const holderOf = diff.length > 0 ? { ...existing, ...compact(fields) } : existing;
    if (await syncBankAccounts(db, ctx, holderOf, row.bankAccounts, existing.bankAccounts)) changed = true;
  }

  return { action: changed ? 'Actualizado' : 'SinCambios', entityId: existing.id, ...(notices.length ? { notices } : {}) };
}

export const personImporter: EntityImporter<typeof ImportPersonSchema> = {
  entity: ImportEntity.Persona,
  schema: ImportPersonSchema,
  upsert: upsertPerson,
};

