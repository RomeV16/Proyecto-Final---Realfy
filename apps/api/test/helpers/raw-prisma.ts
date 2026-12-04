import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { PiiService } from '../../src/common/pii/pii.service';
import { createPiiReadExtension } from '../../src/common/pii/pii-read.extension';
import { piiKeyRegistry } from '../../src/common/pii/pii-key-registry';
import { BANK_PLAIN_KEYS } from '../../src/common/pii/pii-plain-keys';

/**
 * Cliente de Prisma sin extensiones, solo para preparar y limpiar datos en las
 * pruebas (ADR-0020).
 *
 * `PrismaService` monta la eliminación lógica también en `baseClient`, así que
 * un `deleteMany()` sobre un modelo con eliminación lógica lanza error. Las
 * pruebas limpian con este cliente; el código de producción nunca borra en duro
 * y no tiene acceso a él (vive en `test/`, fuera de `src/`).
 *
 * Se crea al primer uso, uno por archivo de pruebas, y el entorno
 * `test/setup/e2e-environment.js` lo desconecta cuando el archivo termina.
 *
 * Los datos personales ya no existen en claro (ADR-0027): para que una prueba siga sembrando una persona con
 * `{ cuit, dni }` o una cuenta con `{ cbu, alias, holder }`, este cliente de pruebas traduce esas escrituras a las columnas
 * cifradas con `PiiService` y las claves de la app (el cliente de producción las rechaza), y las lecturas devuelven los
 * campos descifrados como el cliente de la app. Es solo para pruebas.
 */
const holder = globalThis as typeof globalThis & { __realfyRawPrisma?: PrismaClient };

const isRecord = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const asList = (v: unknown): any[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const ENC = ['cuitEnc', 'dniEnc', 'cbuEnc', 'aliasEnc', 'holderEnc'];
/** Una escritura que ya trae su cifrado (la armó la prueba con `PiiService`): solo se descartan las columnas en claro. */
const alreadySealed = (d: Record<string, any>) => ENC.some((k) => d[k] !== undefined);
const hasIdentity = (d: Record<string, any>) => !alreadySealed(d) && (d.cuit !== undefined || d.dni !== undefined);
const hasBank = (d: Record<string, any>) => !alreadySealed(d) && BANK_PLAIN_KEYS.some((k) => d[k] !== undefined);
const withoutPlain = (d: Record<string, any>) => {
  if (!alreadySealed(d)) return d;
  const { cuit: _c, dni: _d, cbu: _b, alias: _a, holder: _h, ...rest } = d;
  return rest;
};

function translator(base: PrismaClient) {
  const pii = new PiiService(piiKeyRegistry);
  const ready = async () => {
    if (!piiKeyRegistry.ready) await piiKeyRegistry.ensureReady();
  };

  /** Una fila de cuenta nueva (con `id` definitivo) con sus columnas cifradas. */
  const accountCreate = async (tenantId: string, data: Record<string, any>) => {
    const { cbu, alias, holder: owner, ...rest } = data;
    const id = rest.id ?? randomUUID();
    return { ...rest, id, ...(await pii.bankAccountData(tenantId, id, { cbu, alias, holder: owner })) };
  };

  /** Una cuenta que ya existe: hace falta su inmobiliaria y su id. */
  const accountUpdate = async (where: Record<string, any>, data: Record<string, any>) => {
    const row = (await base.personBankAccount.findFirst({ where, select: { id: true, tenantId: true } })) as { id: string; tenantId: string } | null;
    if (!row) return data;
    const { cbu, alias, holder: owner, ...rest } = data;
    return { ...rest, ...(await pii.bankAccountData(row.tenantId, row.id, { cbu, alias, holder: owner })) };
  };

  const nestedAccounts = async (tenantId: string, data: Record<string, any>) => {
    if (!isRecord(data.bankAccounts)) return data;
    const ops = { ...data.bankAccounts };
    if (ops.create !== undefined) {
      const created = await Promise.all(asList(ops.create).map((row) => (isRecord(row) && hasBank(row) ? accountCreate(tenantId, { tenantId, ...row }) : isRecord(row) ? withoutPlain(row) : row)));
      ops.create = Array.isArray(ops.create) ? created : created[0];
    }
    if (isRecord(ops.createMany)) {
      ops.createMany = { ...ops.createMany, data: await Promise.all(asList(ops.createMany.data).map((row) => (hasBank(row) ? accountCreate(tenantId, { tenantId, ...row }) : withoutPlain(row)))) };
    }
    return { ...data, bankAccounts: ops };
  };

  const personCreate = async (data: Record<string, any>) => {
    const tenantId = data.tenantId as string;
    const withAccounts = await nestedAccounts(tenantId, data);
    if (!hasIdentity(withAccounts)) return withoutPlain(withAccounts);
    const id = withAccounts.id ?? randomUUID();
    const { cuit, dni, ...rest } = withAccounts;
    const columns = await pii.identityData(base, tenantId, id, { cuit, dni, personType: rest.personType ?? 'Fisica' });
    return { ...rest, ...columns, id };
  };

  const personUpdate = async (where: Record<string, any>, data: Record<string, any>) => {
    if (!hasIdentity(data)) return withoutPlain(data);
    const id = where.id as string | undefined;
    if (!id) throw new Error('raw-prisma: un update de persona con CUIT o DNI necesita where.id');
    const row = (await base.person.findFirst({ where: { id }, select: { tenantId: true, personType: true } })) as { tenantId: string; personType: string } | null;
    if (!row) return data;
    const current = await pii.lockedIdentity(base as any, id, null, data);
    return pii.withIdentity(base as any, row.tenantId, id, current ? { ...current, personType: row.personType } : null, data);
  };

  return { ready, personCreate, personUpdate, accountCreate, accountUpdate, hasBank, withoutPlain };
}

function extend(base: PrismaClient): PrismaClient {
  const t = translator(base);
  return base.$extends(createPiiReadExtension()).$extends(
    Prisma.defineExtension({
      name: 'test-pii-seed',
      query: {
        person: {
          async create({ args, query }) {
            await t.ready();
            return query({ ...args, data: (await t.personCreate(args.data as any)) as any });
          },
          async createMany({ args, query }) {
            await t.ready();
            return query({ ...args, data: (await Promise.all(asList(args.data).map((row) => t.personCreate(row)))) as any });
          },
          async createManyAndReturn({ args, query }) {
            await t.ready();
            return query({ ...args, data: (await Promise.all(asList(args.data).map((row) => t.personCreate(row)))) as any });
          },
          async update({ args, query }) {
            await t.ready();
            return query({ ...args, data: (await t.personUpdate(args.where as any, args.data as any)) as any });
          },
          async upsert({ args, query }) {
            await t.ready();
            return query({
              ...args,
              create: (await t.personCreate(args.create as any)) as any,
              update: (await t.personUpdate(args.where as any, args.update as any)) as any,
            });
          },
        },
        personBankAccount: {
          async create({ args, query }) {
            await t.ready();
            const data = args.data as any;
            return query({ ...args, data: (t.hasBank(data) ? await t.accountCreate(data.tenantId, data) : t.withoutPlain(data)) as any });
          },
          async createMany({ args, query }) {
            await t.ready();
            const rows = await Promise.all(asList(args.data).map((row: any) => (t.hasBank(row) ? t.accountCreate(row.tenantId, row) : t.withoutPlain(row))));
            return query({ ...args, data: rows as any });
          },
          async update({ args, query }) {
            await t.ready();
            const data = args.data as any;
            return query({ ...args, data: (t.hasBank(data) ? await t.accountUpdate(args.where as any, data) : t.withoutPlain(data)) as any });
          },
        },
      },
    }),
  ) as unknown as PrismaClient;
}

export function rawPrisma(): PrismaClient {
  if (!holder.__realfyRawPrisma) {
    holder.__realfyRawPrisma = extend(new PrismaClient());
  }
  return holder.__realfyRawPrisma;
}

type LooseDelegate = Record<string, (args?: any) => Promise<any>>;

/**
 * El mismo cliente de pruebas con las personas y las cuentas bancarias tipadas sin los campos en claro ocultos del
 * esquema: `cuit`, `dni`, `cbu`, `alias` y `holder` se pueden escribir y leer como antes (la traducción al cifrado es
 * del cliente). Es solo el tipo; en ejecución es el mismo objeto que `rawPrisma()`.
 */
export type PlainPrisma = Omit<PrismaClient, 'person' | 'personBankAccount'> & { person: LooseDelegate; personBankAccount: LooseDelegate };

export function asPlain(client: object): PlainPrisma {
  return client as unknown as PlainPrisma;
}

export function rawPlain(): PlainPrisma {
  return asPlain(rawPrisma());
}

/**
 * Una persona con un CUIT o un DNI "de antes" (por ejemplo, con otro formato de guiones), cargada directo en la base y ya
 * sellada con sus índices, como la dejaba el relleno. `identityConflict` la deja fuera de los únicos, como una ficha repetida
 * de antes de que existieran.
 */
export async function legacyPerson(data: {
  tenantId: string;
  firstName: string;
  lastName: string;
  cuit?: string | null;
  dni?: string | null;
  createdAt?: Date;
  deletedAt?: Date | null;
  identityConflict?: boolean;
}): Promise<{ id: string }> {
  const id = randomUUID();
  const deleted = data.deletedAt ?? null;
  // Los campos que el esquema conoce van tipados (un campo retirado, como `isActive`, no compila); `cuit` y `dni` los traduce el
  // cliente al cifrado y por eso se agregan aparte.
  const base: Prisma.PersonUncheckedCreateInput = {
    id, tenantId: data.tenantId, firstName: data.firstName, lastName: data.lastName,
    createdAt: data.createdAt ?? new Date(), deletedAt: deleted, identityConflict: data.identityConflict ?? false,
  };
  await rawPlain().person.create({ data: { ...base, cuit: data.cuit ?? null, dni: data.dni ?? null } });
  return { id };
}
