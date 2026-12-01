import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { includeDeleted, onlyDeleted } from '../../common/prisma/soft-delete';
import {
  findInvalidShareDates,
  LessorShareRow,
  InvalidShareDate,
  PowerScope,
} from '@realfy/shared';

/** Cliente de Prisma o transacción con los modelos que usan estas reglas. */
type Db = any;

export interface LessorRefs {
  personId: string;
  bankAccountId?: string | null;
  payeePersonId?: string | null;
}

/**
 * Lo que un locador referencia tiene que existir y ser coherente:
 * la persona, su cuenta (que sea suya) y, si cobra otro, que ese otro tenga
 * un poder vigente para cobrar en nombre del locador sobre este contrato o esta
 * propiedad.
 */
export async function assertLessorRefs(
  db: Db,
  refs: LessorRefs,
  ctx: {
    contractId?: string;
    propertyId: string;
    at: Date;
    /** La cuenta que la fila ya tenía guardada: si no cambia, se acepta aunque esté quitada (historia). */
    savedBankAccountId?: string | null;
  },
): Promise<void> {
  // Existencia también entre lo eliminado: si está eliminada, el error es PERSON_INACTIVE
  // (assertPersonsActive) y no un 404.
  const person = await db.person.findFirst({ where: { id: refs.personId, ...includeDeleted() } });
  if (!person) {
    throw new BadRequestException({
      error: 'PERSON_NOT_FOUND',
      message: `Person ${refs.personId} not found`,
    });
  }

  if (refs.bankAccountId) {
    // Se busca también entre las quitadas: la cuenta guardada que no cambia es historia y no traba al resto
    // de la fila; elegir o cambiar a una quitada se rechaza con su propio código.
    const account = await db.personBankAccount.findFirst({
      where: { id: refs.bankAccountId, personId: refs.personId, ...includeDeleted() },
    });
    if (!account) {
      throw new BadRequestException({
        error: 'BANK_ACCOUNT_NOT_OF_LESSOR',
        message: 'The bank account does not belong to the lessor',
      });
    }
    if (refs.bankAccountId !== ctx.savedBankAccountId) {
      if (account.deletedAt) {
        throw new BadRequestException({
          error: 'BANK_ACCOUNT_DELETED',
          message: 'The chosen bank account was deleted; choose another one',
        });
      }
      // Con la cuenta tomada en compartido hasta el fin de la transacción, quitarla a la vez espera o falla.
      if (typeof db.$queryRaw === 'function') {
        const locked: unknown[] = await db.$queryRaw(
          Prisma.sql`SELECT id FROM person_bank_accounts WHERE id = ${account.id} AND "tenantId" = ${person.tenantId} AND "deletedAt" IS NULL FOR SHARE`,
        );
        // Quitada entre la lectura y el cerrojo: la asignación no sigue.
        if (Array.isArray(locked) && locked.length === 0) {
          throw new BadRequestException({
            error: 'BANK_ACCOUNT_DELETED',
            message: 'The chosen bank account was deleted; choose another one',
          });
        }
      }
    }
  }

  if (refs.payeePersonId) {
    const payee = await db.person.findFirst({ where: { id: refs.payeePersonId, ...includeDeleted() } });
    if (!payee) {
      throw new BadRequestException({
        error: 'PERSON_NOT_FOUND',
        message: `Person ${refs.payeePersonId} not found`,
      });
    }
    const power = await db.powerOfAttorney.findFirst({
      where: {
        principalId: refs.personId,
        agentId: refs.payeePersonId,
        scopes: { has: PowerScope.Cobrar },
        validFrom: { lte: ctx.at },
        AND: [
          { OR: [{ validTo: null }, { validTo: { gt: ctx.at } }] },
          { OR: [{ contractId: null }, ...(ctx.contractId ? [{ contractId: ctx.contractId }] : [])] },
          { OR: [{ propertyId: null }, { propertyId: ctx.propertyId }] },
        ],
      },
    });
    if (!power) {
      throw new BadRequestException({
        error: 'PAYEE_WITHOUT_POWER',
        message: 'The payee needs an active power of attorney with scope Cobrar from the lessor',
      });
    }
  }
}

function throwLessorSharesInvalid(invalidDates: InvalidShareDate[]): never {
  const first = invalidDates[0];
  throw new BadRequestException({
    error: 'LESSOR_SHARES_INVALID',
    message: `Active lessors must add up to 100% on every date; they add up to ${first.sum}% on ${first.date.toISOString().slice(0, 10)}`,
    details: {
      invalidDates: invalidDates.map((d) => ({
        date: d.date.toISOString().slice(0, 10),
        sum: d.sum,
      })),
    },
  });
}

/** Valida los locadores guardados del contrato; lanza `LESSOR_SHARES_INVALID`. */
export async function assertLessorShares(
  db: Db,
  contract: { id: string; startDate: Date; endDate: Date },
): Promise<void> {
  const rows: LessorShareRow[] = await db.contractLessor.findMany({
    where: { contractId: contract.id },
    select: { payoutPct: true, validFrom: true, validTo: true },
  });
  const invalid = findInvalidShareDates(rows, contract.startDate, contract.endDate);
  if (invalid.length > 0) throwLessorSharesInvalid(invalid);
}

/**
 * Un contrato que vuelve a abrirse (prórroga de palabra, renovación de un vencido, deshacer la entrega) no puede
 * dejar a un locador vigente cobrando en una cuenta quitada mientras estaba cerrado: 409 con los locadores en `items`.
 */
export async function assertLessorAccountsAlive(db: Db, contractId: string, at: Date = new Date()): Promise<void> {
  const current: Array<{ id: string; bankAccountId: string; person: { firstName?: string | null; lastName?: string | null } | null }> =
    await db.contractLessor.findMany({
      where: { contractId, bankAccountId: { not: null }, OR: [{ validTo: null }, { validTo: { gt: at } }] },
      select: { id: true, bankAccountId: true, person: { select: { firstName: true, lastName: true } } },
    });
  const withAccount = current.filter((l) => l.bankAccountId);
  if (withAccount.length === 0) return;
  const removed: Array<{ id: string }> = await db.personBankAccount.findMany({
    where: { id: { in: withAccount.map((l) => l.bankAccountId) }, ...onlyDeleted() },
    select: { id: true },
  });
  const removedIds = new Set(removed.map((a) => a.id));
  const rows = withAccount.filter((l) => removedIds.has(l.bankAccountId));
  if (rows.length === 0) return;
  throw new ConflictException({
    error: 'LESSOR_BANK_ACCOUNT_DELETED',
    message: 'A current lessor is paid to a deleted bank account; change the lessor account first',
    params: { count: rows.length },
    items: rows.map((r) => ({
      entity: 'ContractLessor',
      id: r.id,
      label: [r.person?.firstName, r.person?.lastName].filter(Boolean).join(' ') || r.id,
      href: `/contracts/${contractId}`,
    })),
  });
}
