import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  AdjustmentPeriod,
  AdjustmentType,
  ContractStatus,
  ContractType,
  PersonRole,
  PowerScope,
  PropertyType,
} from '@realfy/shared';
import { setupTestApp, cleanDatabase, teardownTestApp, registerUser } from '../helpers/test-utils';
import { rawPrisma } from '../helpers/raw-prisma';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { includeDeleted, PhysicalDeleteForbiddenError } from '../../src/common/prisma/soft-delete';

const START = '2026-01-01T00:00:00.000Z';
const END = '2028-01-01T00:00:00.000Z';
const CBU_1 = '0000000000000000000001';
const CBU_2 = '0000000000000000000002';

/**
 * Datos de persona (ADR-0020, plan de eliminación lógica, PR 6, primera parte): cuentas bancarias, poderes y roles.
 *
 * Quitar uno ya no lo borra: la fila queda con quién y cuándo, sale de la ficha y de todo lo nuevo (una cuenta quitada
 * no es destino de cobro de un locador, un poder revocado no habilita a un cobrador, un rol quitado no deja sumar a la
 * persona a un contrato con ese rol), y lo que ya la nombraba se sigue leyendo. Volver a asignar un rol reactiva la
 * misma fila. La unión de personas tampoco borra: descarta lo repetido marcándolo.
 */
describe('Eliminación lógica de cuentas bancarias, poderes y roles (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const setup = await setupTestApp();
    app = setup.app;
    prisma = setup.prisma;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await teardownTestApp();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function admin(prefix: string) {
    const user = await registerUser(app, { email: `admin@${prefix}.test`, password: 'Password123!', firstName: 'Ada', lastName: 'Admin' });
    return { token: user.accessToken, userId: user.user.id as string, tenantId: user.user.tenantId as string };
  }

  async function persona(token: string, firstName: string, extra: Record<string, unknown> = {}) {
    return (await http().post('/api/persons').set(auth(token)).send({ firstName, lastName: 'Sintética', ...extra }).expect(201)).body;
  }

  async function propiedad(token: string, title = 'Unidad de prueba') {
    return (await http().post('/api/properties').set(auth(token)).send({ title, type: PropertyType.Departamento }).expect(201)).body;
  }

  async function cuenta(token: string, personId: string, cbu: string, extra: Record<string, unknown> = {}) {
    return (
      await http().post(`/api/persons/${personId}/bank-accounts`).set(auth(token)).send({ currency: 'ARS', cbu, ...extra }).expect(201)
    ).body;
  }

  function contrato(token: string, propertyId: string, extra: Record<string, unknown>) {
    return http()
      .post('/api/contracts')
      .set(auth(token))
      .send({
        propertyId,
        contractType: ContractType.Alquiler,
        startDate: START,
        endDate: END,
        rentAmount: '100000.00',
        adjustmentType: AdjustmentType.IPC,
        adjustmentPeriod: AdjustmentPeriod.Trimestral,
        guarantees: [],
        ...extra,
      });
  }

  const auditDelete = (entityId: string) => rawPrisma().auditLog.count({ where: { action: 'DELETE', entityId } });

  // ─── Cuentas bancarias ──────────────────────────────

  it('CP-3700 — quitar una cuenta la deja marcada con quién y cuándo, la saca de la ficha y no se edita ni se elige como cuenta de cobro', async () => {
    const { token, userId } = await admin('cp3700');
    const ana = await persona(token, 'Ana');
    const principal = await cuenta(token, ana.id, CBU_1);
    const otra = await cuenta(token, ana.id, CBU_2, { alias: 'ana.otra' });

    await http().delete(`/api/persons/${ana.id}/bank-accounts/${otra.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().personBankAccount.findUniqueOrThrow({ where: { id: otra.id } });
    expect([fila.deletedAt instanceof Date, fila.deletedById, fila.cbu]).toEqual([true, userId, CBU_2]);
    const listado = (await http().get(`/api/persons/${ana.id}/bank-accounts`).set(auth(token)).expect(200)).body;
    expect(listado.map((a: any) => a.id)).toEqual([principal.id]);
    const ficha = (await http().get(`/api/persons/${ana.id}`).set(auth(token)).expect(200)).body;
    expect(ficha.bankAccounts.map((a: any) => a.id)).toEqual([principal.id]);

    // No se edita ni se vuelve a quitar.
    await http().patch(`/api/persons/${ana.id}/bank-accounts/${otra.id}`).set(auth(token)).send({ alias: 'x' }).expect(404);
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${otra.id}`).set(auth(token)).expect(404);

    // No es destino de cobro de un locador nuevo.
    const casa = await propiedad(token);
    const rechazado = await contrato(token, casa.id, { lessors: [{ personId: ana.id, payoutPct: '100', bankAccountId: otra.id }] }).expect(400);
    expect(rechazado.body.error).toBe('BANK_ACCOUNT_DELETED');

    expect(await auditDelete(otra.id)).toBeGreaterThanOrEqual(1);
  });

  it('CP-3701 — la cuenta de cobro de un locador vigente de un contrato abierto no se quita (409); con el contrato cerrado sí, y el contrato la sigue mostrando, marcada', async () => {
    const { token } = await admin('cp3701');
    const ana = await persona(token, 'Ana');
    await cuenta(token, ana.id, CBU_1);
    const cobro = await cuenta(token, ana.id, CBU_2, { alias: 'ana.cobro' });
    const casa = await propiedad(token);
    const c = (await contrato(token, casa.id, { lessors: [{ personId: ana.id, payoutPct: '100', bankAccountId: cobro.id }] }).expect(201)).body;

    const bloqueado = await http().delete(`/api/persons/${ana.id}/bank-accounts/${cobro.id}`).set(auth(token)).expect(409);
    expect(bloqueado.body.error).toBe('BANK_ACCOUNT_IN_USE');
    expect(bloqueado.body.items).toEqual([expect.objectContaining({ entity: 'Contract', id: c.id, href: `/contracts/${c.id}` })]);
    expect((await rawPrisma().personBankAccount.findUniqueOrThrow({ where: { id: cobro.id } })).deletedAt).toBeNull();

    // Cerrado el contrato, la cuenta se quita; el locador la sigue nombrando (historia), marcada como eliminada.
    await rawPrisma().contract.update({ where: { id: c.id }, data: { status: ContractStatus.Archivado } });
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${cobro.id}`).set(auth(token)).expect(200);
    const locadores = (await http().get(`/api/contracts/${c.id}/lessors`).set(auth(token)).expect(200)).body;
    expect(locadores[0].bankAccountId).toBe(cobro.id);
    expect(locadores[0].bankAccount).toMatchObject({ id: cobro.id, alias: 'ana.cobro' });
    expect(locadores[0].bankAccount.deletedAt).not.toBeNull();
  });

  it('CP-3702 — la predeterminada sigue la regla entre las vivas: una cuenta quitada no cuenta para la moneda', async () => {
    const { token } = await admin('cp3702');
    const ana = await persona(token, 'Ana');
    const unica = await cuenta(token, ana.id, CBU_1);
    expect(unica.isDefault).toBe(true);
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${unica.id}`).set(auth(token)).expect(200);

    // La nueva es la primera viva de la moneda: es la predeterminada aunque la quitada lo fuera.
    const nueva = await cuenta(token, ana.id, CBU_2);
    expect(nueva.isDefault).toBe(true);
    const otra = await cuenta(token, ana.id, CBU_1, { isDefault: true });
    expect(otra.isDefault).toBe(true);
    const vivas = (await http().get(`/api/persons/${ana.id}/bank-accounts`).set(auth(token)).expect(200)).body;
    expect(vivas.filter((a: any) => a.isDefault).map((a: any) => a.id)).toEqual([otra.id]);
    // La quitada deja de ser predeterminada al quitarla (CP-3829): no queda otra marcada en la moneda.
    expect((await rawPrisma().personBankAccount.findUniqueOrThrow({ where: { id: unica.id } })).isDefault).toBe(false);
  });

  // ─── Poderes ────────────────────────────────────────

  it('CP-3703 — revocar un poder lo deja marcado, lo saca de los listados del poderdante y del apoderado y ya no habilita a un cobrador', async () => {
    const { token, userId } = await admin('cp3703');
    const ana = await persona(token, 'Ana');
    const beto = await persona(token, 'Beto');
    const casa = await propiedad(token);
    const poder = (
      await http()
        .post(`/api/persons/${ana.id}/powers`)
        .set(auth(token))
        .send({ agentId: beto.id, scopes: [PowerScope.Cobrar], validFrom: START })
        .expect(201)
    ).body;

    await http().delete(`/api/persons/${ana.id}/powers/${poder.id}`).set(auth(token)).expect(200);

    const fila = await rawPrisma().powerOfAttorney.findUniqueOrThrow({ where: { id: poder.id } });
    expect([fila.deletedAt instanceof Date, fila.deletedById]).toEqual([true, userId]);
    expect((await http().get(`/api/persons/${ana.id}/powers`).set(auth(token)).expect(200)).body).toEqual([]);
    expect((await http().get(`/api/persons/${beto.id}/powers`).query({ as: 'agent' }).set(auth(token)).expect(200)).body).toEqual([]);
    await http().patch(`/api/persons/${ana.id}/powers/${poder.id}`).set(auth(token)).send({ validTo: END }).expect(404);
    await http().delete(`/api/persons/${ana.id}/powers/${poder.id}`).set(auth(token)).expect(404);

    const sinPoder = await contrato(token, casa.id, {
      lessors: [{ personId: ana.id, payoutPct: '100', payeePersonId: beto.id }],
    }).expect(400);
    expect(sinPoder.body.error).toBe('PAYEE_WITHOUT_POWER');
    expect(await auditDelete(poder.id)).toBeGreaterThanOrEqual(1);
  });

  // ─── Roles ──────────────────────────────────────────

  it('CP-3704 — quitar un rol lo deja marcado, la persona sale del filtro por rol y asignarlo otra vez reactiva la misma fila', async () => {
    const { token, userId } = await admin('cp3704');
    const ana = await persona(token, 'Ana');
    const rol = (await http().post(`/api/persons/${ana.id}/roles`).set(auth(token)).send({ role: PersonRole.Inquilino }).expect(201)).body;

    await http().delete(`/api/persons/${ana.id}/roles/${rol.id}`).set(auth(token)).expect(200);
    const fila = await rawPrisma().personRoleAssignment.findUniqueOrThrow({ where: { id: rol.id } });
    expect([fila.deletedAt instanceof Date, fila.deletedById]).toEqual([true, userId]);
    const ficha = (await http().get(`/api/persons/${ana.id}`).set(auth(token)).expect(200)).body;
    expect(ficha.roles).toEqual([]);
    const filtrado = (await http().get('/api/persons').query({ role: PersonRole.Inquilino }).set(auth(token)).expect(200)).body;
    expect(filtrado.items.map((p: any) => p.id)).not.toContain(ana.id);
    await http().delete(`/api/persons/${ana.id}/roles/${rol.id}`).set(auth(token)).expect(404);

    // Un vínculo nuevo con ese rol exige tenerlo.
    const casa = await propiedad(token);
    const sinRol = await contrato(token, casa.id, { persons: [{ personId: ana.id, role: PersonRole.Inquilino }] }).expect(400);
    expect(sinRol.body.error).toBe('INVALID_PERSON_ROLE');

    // Asignarlo otra vez reactiva la misma fila (el único persona y rol es completo).
    const otraVez = (await http().post(`/api/persons/${ana.id}/roles`).set(auth(token)).send({ role: PersonRole.Inquilino }).expect(201)).body;
    expect(otraVez.id).toBe(rol.id);
    const reactivada = await rawPrisma().personRoleAssignment.findUniqueOrThrow({ where: { id: rol.id } });
    expect([reactivada.deletedAt, reactivada.deletedById]).toEqual([null, null]);
    expect(await rawPrisma().personRoleAssignment.count({ where: { personId: ana.id } })).toBe(1);
    expect(await auditDelete(rol.id)).toBeGreaterThanOrEqual(1);
  });

  it('CP-3705 — quitar el rol de inquilino o de titular de alguien con un contrato vigente no toca el contrato: sigue con la persona y su locador', async () => {
    const { token } = await admin('cp3705');
    const ines = await persona(token, 'Ines');
    const tito = await persona(token, 'Tito');
    const casa = await propiedad(token);
    await http().post(`/api/persons/${ines.id}/roles`).set(auth(token)).send({ role: PersonRole.Inquilino }).expect(201);
    const c = (
      await contrato(token, casa.id, {
        persons: [
          { personId: tito.id, role: PersonRole.Propietario },
          { personId: ines.id, role: PersonRole.Inquilino },
        ],
      }).expect(201)
    ).body;
    await http().post(`/api/contracts/${c.id}/activate`).set(auth(token)).expect(201);

    const roles = (await http().get(`/api/persons/${ines.id}`).set(auth(token)).expect(200)).body.roles;
    const rolesTito = (await http().get(`/api/persons/${tito.id}`).set(auth(token)).expect(200)).body.roles;
    for (const r of roles) await http().delete(`/api/persons/${ines.id}/roles/${r.id}`).set(auth(token)).expect(200);
    for (const r of rolesTito) await http().delete(`/api/persons/${tito.id}/roles/${r.id}`).set(auth(token)).expect(200);

    const detalle = (await http().get(`/api/contracts/${c.id}`).set(auth(token)).expect(200)).body;
    expect(detalle.status).toBe(ContractStatus.Activo);
    expect(detalle.persons.map((p: any) => p.personId)).toEqual([ines.id]);
    expect(detalle.lessors.map((l: any) => l.personId)).toEqual([tito.id]);
    // El locador sigue en la cuenta corriente aunque ya no tenga el rol de titular.
    const saldos = (await http().get('/api/owners/balances').set(auth(token)).expect(200)).body;
    expect(saldos.items.map((s: any) => s.personId)).toContain(tito.id);
  });

  it('CP-3706 — dejar de ser proveedor marca el rol Proveedor, y darlo de alta otra vez por CUIT reactiva el perfil y la misma fila del rol', async () => {
    const { token, userId } = await admin('cp3706');
    const prov = (
      await http()
        .post('/api/providers')
        .set(auth(token))
        .send({ firstName: 'Pepe', lastName: 'Plomero', cuit: '20-12345678-6', rubros: ['Plomería'], coverageZones: ['Córdoba'] })
        .expect(201)
    ).body;
    await http().post(`/api/persons/${prov.id}/roles`).set(auth(token)).send({ role: PersonRole.Propietario }).expect(201);
    const rolProveedor = await rawPrisma().personRoleAssignment.findFirstOrThrow({ where: { personId: prov.id, role: PersonRole.Proveedor } });

    const baja = (await http().delete(`/api/providers/${prov.id}`).set(auth(token)).expect(200)).body;
    expect(baja.scope).toBe('profile');
    const marcado = await rawPrisma().personRoleAssignment.findUniqueOrThrow({ where: { id: rolProveedor.id } });
    expect([marcado.deletedAt instanceof Date, marcado.deletedById]).toEqual([true, userId]);
    const ficha = (await http().get(`/api/persons/${prov.id}`).set(auth(token)).expect(200)).body;
    expect(ficha.roles.map((r: any) => r.role)).toEqual([PersonRole.Propietario]);

    const otraVez = (
      await http()
        .post('/api/providers')
        .set(auth(token))
        .send({ firstName: 'Pepe', lastName: 'Plomero', cuit: '20-12345678-6', rubros: ['Gas'], coverageZones: ['Córdoba'] })
        .expect(201)
    ).body;
    expect(otraVez.id).toBe(prov.id);
    const reactivado = await rawPrisma().personRoleAssignment.findUniqueOrThrow({ where: { id: rolProveedor.id } });
    expect(reactivado.deletedAt).toBeNull();
    expect(await rawPrisma().personRoleAssignment.count({ where: { personId: prov.id, role: PersonRole.Proveedor } })).toBe(1);
  });

  // ─── Cuenta de cobro quitada y contratos abiertos (revisión 6a) ───

  /** Un inquilino con su rol, para poder activar los contratos de estas pruebas. */
  async function inquilino(token: string) {
    const ines = await persona(token, 'Ines');
    await http().post(`/api/persons/${ines.id}/roles`).set(auth(token)).send({ role: PersonRole.Inquilino }).expect(201);
    return { personId: ines.id, role: PersonRole.Inquilino };
  }

  /** Contrato Activo con Ana (terminó a fines de enero, cobraba en su cuenta) y Beto (vigente desde febrero, con su cuenta). */
  async function contratoConLocadorTerminado(token: string, prefix: string, endOfAna = '2026-02-01T00:00:00.000Z') {
    const ana = await persona(token, `Ana${prefix}`);
    const beto = await persona(token, `Beto${prefix}`);
    const cuentaAna = await cuenta(token, ana.id, CBU_1, { alias: `ana.${prefix}` });
    const cuentaBeto = await cuenta(token, beto.id, CBU_2, { alias: `beto.${prefix}` });
    const casa = await propiedad(token, `Unidad ${prefix}`);
    const c = (
      await contrato(token, casa.id, {
        persons: [await inquilino(token)],
        lessors: [
          { personId: ana.id, payoutPct: '100', bankAccountId: cuentaAna.id, validTo: endOfAna },
          { personId: beto.id, payoutPct: '100', validFrom: endOfAna },
        ],
      }).expect(201)
    ).body;
    await http().post(`/api/contracts/${c.id}/activate`).set(auth(token)).expect(201);
    return { ana, beto, cuentaAna, cuentaBeto, c, casa };
  }

  const filasDeLocadores = async (token: string, contractId: string) =>
    ((await http().get(`/api/contracts/${contractId}/lessors`).set(auth(token)).expect(200)).body as any[]).map((l) => ({
      id: l.id,
      personId: l.personId,
      capacity: l.capacity,
      payoutPct: String(l.payoutPct),
      payeePersonId: l.payeePersonId,
      bankAccountId: l.bankAccountId,
      validFrom: l.validFrom,
      validTo: l.validTo,
    }));

  it('CP-3825 — la cuenta quitada de un locador ya terminado no traba la edición: PUT y PATCH que no la cambian se guardan', async () => {
    const { token } = await admin('cp3825');
    const { ana, beto, cuentaAna, cuentaBeto, c } = await contratoConLocadorTerminado(token, 'a');
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${cuentaAna.id}`).set(auth(token)).expect(200);

    // El reparto del vigente cambia (su cuenta): el PUT reenvía la fila de Ana con su cuenta quitada y se acepta.
    const filas = await filasDeLocadores(token, c.id);
    expect(filas.find((f) => f.personId === ana.id)!.bankAccountId).toBe(cuentaAna.id);
    const guardado = filas.map((f) => (f.personId === beto.id ? { ...f, bankAccountId: cuentaBeto.id } : f));
    await http().put(`/api/contracts/${c.id}/lessors`).set(auth(token)).send({ lessors: guardado }).expect(200);

    // Corregir el fin de la fila terminada tampoco exige una cuenta viva.
    const filaAna = (await filasDeLocadores(token, c.id)).find((f) => f.personId === ana.id)!;
    await http().patch(`/api/contracts/${c.id}/lessors/${filaAna.id}`).set(auth(token)).send({ capacity: filaAna.capacity }).expect(200);
    const despues = (await http().get(`/api/contracts/${c.id}/lessors`).set(auth(token)).expect(200)).body;
    expect(despues.find((l: any) => l.personId === ana.id).bankAccount.deletedAt).not.toBeNull();
  });

  it('CP-3826 — elegir o cambiar a una cuenta quitada responde 400 BANK_ACCOUNT_DELETED, no «no pertenece al locador», en el alta, el PUT y el PATCH', async () => {
    const { token } = await admin('cp3826');
    const { beto, c, casa } = await contratoConLocadorTerminado(token, 'b');
    const quitada = await cuenta(token, beto.id, CBU_1, { alias: 'beto.quitada' });
    await http().delete(`/api/persons/${beto.id}/bank-accounts/${quitada.id}`).set(auth(token)).expect(200);

    const filas = await filasDeLocadores(token, c.id);
    const filaBeto = filas.find((f) => f.personId === beto.id)!;
    const put = await http()
      .put(`/api/contracts/${c.id}/lessors`)
      .set(auth(token))
      .send({ lessors: filas.map((f) => (f.id === filaBeto.id ? { ...f, bankAccountId: quitada.id } : f)) })
      .expect(400);
    expect(put.body.error).toBe('BANK_ACCOUNT_DELETED');
    const patch = await http().patch(`/api/contracts/${c.id}/lessors/${filaBeto.id}`).set(auth(token)).send({ bankAccountId: quitada.id }).expect(400);
    expect(patch.body.error).toBe('BANK_ACCOUNT_DELETED');
    const alta = await contrato(token, casa.id, { lessors: [{ personId: beto.id, payoutPct: '100', bankAccountId: quitada.id }] }).expect(400);
    expect(alta.body.error).toBe('BANK_ACCOUNT_DELETED');
    // Una cuenta de otra persona sigue siendo «no pertenece al locador».
    const ajena = await cuenta(token, (await persona(token, 'Ajena')).id, CBU_2);
    const otra = await http().patch(`/api/contracts/${c.id}/lessors/${filaBeto.id}`).set(auth(token)).send({ bankAccountId: ajena.id }).expect(400);
    expect(otra.body.error).toBe('BANK_ACCOUNT_NOT_OF_LESSOR');
  });

  it('CP-3839 — en un contrato abierto, el PUT que vuelve vigente a un locador cuya cuenta se quitó responde 409 LESSOR_BANK_ACCOUNT_DELETED y no guarda', async () => {
    const { token } = await admin('cp3839');
    const { ana, beto, cuentaAna, c } = await contratoConLocadorTerminado(token, 'n1');
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${cuentaAna.id}`).set(auth(token)).expect(200);

    // La cesión era más tarde: Ana sigue vigente hasta 2027-06-01 y Beto entra ese día, con la misma cuenta quitada.
    const nueva = '2027-06-01T00:00:00.000Z';
    const filas = await filasDeLocadores(token, c.id);
    const movido = filas.map((f) => (f.personId === ana.id ? { ...f, validTo: nueva } : f.personId === beto.id ? { ...f, validFrom: nueva } : f));
    const res = await http().put(`/api/contracts/${c.id}/lessors`).set(auth(token)).send({ lessors: movido }).expect(409);
    expect(res.body.error).toBe('LESSOR_BANK_ACCOUNT_DELETED');
    expect(res.body.params).toEqual({ count: 1 });
    const guardadas = await filasDeLocadores(token, c.id);
    expect(guardadas.find((f) => f.personId === ana.id)!.validTo).toBe(filas.find((f) => f.personId === ana.id)!.validTo);
    // Sin tocar las fechas de Ana, el mismo PUT se guarda (CP-3825).
    await http().put(`/api/contracts/${c.id}/lessors`).set(auth(token)).send({ lessors: filas }).expect(200);
  });

  it('CP-3840 — en un borrador, el PATCH que vuelve vigente a un locador terminado con la cuenta quitada responde 409; y activar con un dato así también', async () => {
    const { token } = await admin('cp3840');
    const db = rawPrisma();
    const ana = await persona(token, 'AnaBorrador');
    const beto = await persona(token, 'BetoBorrador');
    const cuentaAna = await cuenta(token, ana.id, CBU_1, { alias: 'ana.borrador' });
    const casa = await propiedad(token, 'Unidad borrador');
    const fin = '2026-02-01T00:00:00.000Z';
    const c = (
      await contrato(token, casa.id, {
        persons: [await inquilino(token)],
        lessors: [
          { personId: ana.id, payoutPct: '100', bankAccountId: cuentaAna.id, validTo: fin },
          { personId: beto.id, payoutPct: '100', validFrom: fin },
        ],
      }).expect(201)
    ).body;
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${cuentaAna.id}`).set(auth(token)).expect(200);

    const filaAna = (await filasDeLocadores(token, c.id)).find((f) => f.personId === ana.id)!;
    const patch = await http().patch(`/api/contracts/${c.id}/lessors/${filaAna.id}`).set(auth(token)).send({ validTo: '2027-06-01T00:00:00.000Z' }).expect(409);
    expect(patch.body.error).toBe('LESSOR_BANK_ACCOUNT_DELETED');

    // Un dato viejo (escrito por fuera de la API) no llega a Activo: la activación responde igual.
    await db.contractLessor.update({ where: { id: filaAna.id }, data: { validTo: null } });
    const activar = await http().post(`/api/contracts/${c.id}/activate`).set(auth(token)).expect(409);
    expect(activar.body.error).toBe('LESSOR_BANK_ACCOUNT_DELETED');
    expect(activar.body.params).toEqual({ count: 1 });
    expect((await db.contract.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(ContractStatus.Borrador);
  });

  it('CP-3828 — un contrato Vencido y cerrado cuya cuenta de cobro se quitó no se reabre con una prórroga de palabra ni al deshacer la entrega: 409 LESSOR_BANK_ACCOUNT_DELETED con los locadores', async () => {
    const { token } = await admin('cp3828');
    const db = rawPrisma();
    const ana = await persona(token, 'Ana');
    const cobro = await cuenta(token, ana.id, CBU_1);
    const casa = await propiedad(token);
    const c = (await contrato(token, casa.id, { persons: [await inquilino(token)], lessors: [{ personId: ana.id, payoutPct: '100', bankAccountId: cobro.id }] }).expect(201)).body;
    await http().post(`/api/contracts/${c.id}/activate`).set(auth(token)).expect(201);
    // Vencido y cerrado por la entrega: la cuenta se puede quitar.
    await db.contract.update({
      where: { id: c.id },
      data: { status: ContractStatus.Vencido, isActive: false, closedAt: new Date('2028-01-02T00:00:00Z'), actualEndDate: new Date('2028-01-01T00:00:00Z'), deliveredAt: new Date('2028-01-01T00:00:00Z') },
    });
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${cobro.id}`).set(auth(token)).expect(200);

    const prorroga = await http().post(`/api/contracts/${c.id}/oral-extension`).set(auth(token)).send({ until: '2028-06-30', note: 'Sigue' }).expect(409);
    expect(prorroga.body.error).toBe('LESSOR_BANK_ACCOUNT_DELETED');
    expect(prorroga.body.items).toEqual([expect.objectContaining({ entity: 'ContractLessor', href: `/contracts/${c.id}` })]);
    expect(prorroga.body.params).toEqual({ count: 1 });
    expect((await db.contract.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(ContractStatus.Vencido);
    const deshacer = await http().post(`/api/contracts/${c.id}/handover/undo`).set(auth(token)).expect(409);
    expect(deshacer.body.error).toBe('LESSOR_BANK_ACCOUNT_DELETED');

    // Con otra cuenta de cobro viva, la prórroga sigue su camino.
    const nueva = await cuenta(token, ana.id, CBU_2);
    const [fila] = await filasDeLocadores(token, c.id);
    await db.contractLessor.update({ where: { id: fila.id }, data: { bankAccountId: nueva.id } });
    await http().post(`/api/contracts/${c.id}/oral-extension`).set(auth(token)).send({ until: '2028-06-30', note: 'Sigue' }).expect(201);
    expect((await db.contract.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(ContractStatus.Activo);
  });

  it('CP-3829 — quitar una cuenta predeterminada deja la fila sin la marca, también la quitada que pasa en una unión', async () => {
    const { token, tenantId } = await admin('cp3829');
    const db = rawPrisma();
    const ana = await persona(token, 'Ana');
    const unica = await cuenta(token, ana.id, CBU_1);
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${unica.id}`).set(auth(token)).expect(200);
    expect((await db.personBankAccount.findUniqueOrThrow({ where: { id: unica.id } })).isDefault).toBe(false);

    // Unión: una cuenta quitada con la marca vieja pasa a la conservada sin ella, y la vista previa no la cuenta.
    const keep = await persona(token, 'Keep');
    const dup = await persona(token, 'Dup');
    const vieja = await db.personBankAccount.create({
      data: { tenantId, personId: dup.id, currency: 'ARS', cbu: CBU_2, isDefault: true, deletedAt: new Date('2026-11-03T00:00:00Z') },
    });
    const preview = (
      await http().post('/api/data-quality/persons/merge/preview').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201)
    ).body;
    expect(preview.items.find((i: any) => i.entity === 'personBankAccount')).toBeUndefined();
    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);
    const movida = await db.personBankAccount.findUniqueOrThrow({ where: { id: vieja.id } });
    expect([movida.personId, movida.deletedAt instanceof Date, movida.isDefault]).toEqual([keep.id, true, false]);
  });

  it('CP-3831 — el locador terminado o con fin pasado deja quitar la cuenta; con fin futuro, 409; y el editor sigue guardando', async () => {
    const { token } = await admin('cp3831');
    const futuro = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const { ana, cuentaAna, c } = await contratoConLocadorTerminado(token, 'c', futuro);
    const bloqueado = await http().delete(`/api/persons/${ana.id}/bank-accounts/${cuentaAna.id}`).set(auth(token)).expect(409);
    expect(bloqueado.body.error).toBe('BANK_ACCOUNT_IN_USE');
    expect((await rawPrisma().personBankAccount.findUniqueOrThrow({ where: { id: cuentaAna.id } })).deletedAt).toBeNull();
    // Ya terminado (fin pasado), se puede.
    const filaAna = (await filasDeLocadores(token, c.id)).find((f) => f.personId === ana.id)!;
    const pasado = new Date(Date.now() - 30 * 86_400_000).toISOString();
    await rawPrisma().contractLessor.update({ where: { id: filaAna.id }, data: { validTo: new Date(pasado) } });
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${cuentaAna.id}`).set(auth(token)).expect(200);
  });

  it('CP-3832 — un Rescindido pendiente de entrega y un Vencido sin decisión también bloquean quitar la cuenta de cobro (409); el Rescindido entregado no', async () => {
    const { token } = await admin('cp3832');
    const db = rawPrisma();
    const ana = await persona(token, 'Ana');
    const cobro = await cuenta(token, ana.id, CBU_1);
    const casa = await propiedad(token);
    const c = (await contrato(token, casa.id, { persons: [await inquilino(token)], lessors: [{ personId: ana.id, payoutPct: '100', bankAccountId: cobro.id }] }).expect(201)).body;
    await http().post(`/api/contracts/${c.id}/activate`).set(auth(token)).expect(201);

    await db.contract.update({
      where: { id: c.id },
      data: { status: ContractStatus.Rescindido, isActive: false, terminationDate: new Date('2026-06-01T00:00:00Z'), deliveredAt: null },
    });
    expect((await http().delete(`/api/persons/${ana.id}/bank-accounts/${cobro.id}`).set(auth(token)).expect(409)).body.error).toBe('BANK_ACCOUNT_IN_USE');
    await db.contract.update({ where: { id: c.id }, data: { status: ContractStatus.Vencido, isActive: true, terminationDate: null, closedAt: null } });
    expect((await http().delete(`/api/persons/${ana.id}/bank-accounts/${cobro.id}`).set(auth(token)).expect(409)).body.error).toBe('BANK_ACCOUNT_IN_USE');

    // Rescindido y entregado: historia. Al deshacer la entrega, el contrato volvería a abrirse con la cuenta quitada.
    await db.contract.update({
      where: { id: c.id },
      data: { status: ContractStatus.Rescindido, isActive: false, terminationDate: new Date('2026-06-01T00:00:00Z'), deliveredAt: new Date('2026-06-02T00:00:00Z') },
    });
    await http().delete(`/api/persons/${ana.id}/bank-accounts/${cobro.id}`).set(auth(token)).expect(200);
    const deshacer = await http().post(`/api/contracts/${c.id}/handover/undo`).set(auth(token)).expect(409);
    expect(deshacer.body.error).toBe('LESSOR_BANK_ACCOUNT_DELETED');
  });

  // ─── Unión de personas ──────────────────────────────

  it('CP-3707 — la unión marca lo repetido en lugar de borrarlo, se lleva también lo quitado de la unida y reactiva el rol quitado de la conservada', async () => {
    const { token, tenantId } = await admin('cp3707');
    const db = rawPrisma();
    const keep = await persona(token, 'Ana');
    const dup = await persona(token, 'Ana');
    // Rol repetido vivo en las dos; un rol quitado en la conservada que la unida tiene vivo; un rol quitado solo en la unida.
    await db.personRoleAssignment.create({ data: { tenantId, personId: keep.id, role: PersonRole.Propietario } });
    const rolRepetido = await db.personRoleAssignment.create({ data: { tenantId, personId: dup.id, role: PersonRole.Propietario } });
    const rolQuitadoKeep = await db.personRoleAssignment.create({
      data: { tenantId, personId: keep.id, role: PersonRole.Garante, deletedAt: new Date('2026-11-01T00:00:00Z') },
    });
    const rolVivoDup = await db.personRoleAssignment.create({ data: { tenantId, personId: dup.id, role: PersonRole.Garante } });
    const rolQuitadoDup = await db.personRoleAssignment.create({
      data: { tenantId, personId: dup.id, role: PersonRole.Comprador, deletedAt: new Date('2026-11-02T00:00:00Z') },
    });
    // Cuenta repetida (mismo CBU) y una cuenta quitada de la unida; un poder revocado de la unida.
    const cuentaKeep = await db.personBankAccount.create({ data: { tenantId, personId: keep.id, currency: 'ARS', cbu: CBU_1, isDefault: true } });
    const cuentaRepetida = await db.personBankAccount.create({ data: { tenantId, personId: dup.id, currency: 'ARS', cbu: CBU_1, isDefault: true } });
    const cuentaQuitada = await db.personBankAccount.create({
      data: { tenantId, personId: dup.id, currency: 'USD', cbu: CBU_2, deletedAt: new Date('2026-11-03T00:00:00Z') },
    });
    const otro = await persona(token, 'Otro');
    const poderQuitado = await db.powerOfAttorney.create({
      data: { tenantId, principalId: dup.id, agentId: otro.id, scopes: [PowerScope.Firmar], validFrom: new Date(START), deletedAt: new Date('2026-11-04T00:00:00Z') },
    });

    const preview = (
      await http().post('/api/data-quality/persons/merge/preview').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201)
    ).body;
    expect(preview.discarded).toEqual(
      expect.arrayContaining([
        { entity: 'personRoleAssignment', field: 'personId', count: 2 },
        { entity: 'personBankAccount', field: 'cbu', count: 1 },
      ]),
    );

    await http().post('/api/data-quality/persons/merge').set(auth(token)).send({ keepId: keep.id, mergeIds: [dup.id] }).expect(201);

    // Lo repetido queda marcado, no borrado.
    const repetido = await db.personRoleAssignment.findUniqueOrThrow({ where: { id: rolRepetido.id } });
    expect([repetido.personId, repetido.deletedAt instanceof Date]).toEqual([dup.id, true]);
    const cuentaDescartada = await db.personBankAccount.findUniqueOrThrow({ where: { id: cuentaRepetida.id } });
    expect([cuentaDescartada.personId, cuentaDescartada.deletedAt instanceof Date]).toEqual([dup.id, true]);
    // El rol quitado de la conservada vuelve con el vivo de la unida, que queda marcado.
    const reactivado = await db.personRoleAssignment.findUniqueOrThrow({ where: { id: rolQuitadoKeep.id } });
    expect(reactivado.deletedAt).toBeNull();
    expect((await db.personRoleAssignment.findUniqueOrThrow({ where: { id: rolVivoDup.id } })).deletedAt).not.toBeNull();
    // Lo quitado de la unida pasa a la conservada como historia, sin revivir.
    const quitadoDup = await db.personRoleAssignment.findUniqueOrThrow({ where: { id: rolQuitadoDup.id } });
    expect([quitadoDup.personId, quitadoDup.deletedAt instanceof Date]).toEqual([keep.id, true]);
    const cuentaMovida = await db.personBankAccount.findUniqueOrThrow({ where: { id: cuentaQuitada.id } });
    expect([cuentaMovida.personId, cuentaMovida.deletedAt instanceof Date]).toEqual([keep.id, true]);
    const poderMovido = await db.powerOfAttorney.findUniqueOrThrow({ where: { id: poderQuitado.id } });
    expect([poderMovido.principalId, poderMovido.deletedAt instanceof Date]).toEqual([keep.id, true]);

    // La conservada ve sus roles y su cuenta vivos.
    const ficha = (await http().get(`/api/persons/${keep.id}`).set(auth(token)).expect(200)).body;
    expect(ficha.roles.map((r: any) => r.role).sort()).toEqual([PersonRole.Garante, PersonRole.Propietario].sort());
    expect(ficha.bankAccounts.map((a: any) => a.id)).toEqual([cuentaKeep.id]);
  });

  it('CP-3708 — contra el motor real, el código de producción no borra en duro cuentas, poderes ni roles, e includeDeleted() los encuentra', async () => {
    const { token } = await admin('cp3708');
    const ana = await persona(token, 'Ana');
    const beto = await persona(token, 'Beto');
    const c = await cuenta(token, ana.id, CBU_1);
    const p = (
      await http().post(`/api/persons/${ana.id}/powers`).set(auth(token)).send({ agentId: beto.id, scopes: [PowerScope.Firmar] }).expect(201)
    ).body;
    const r = (await http().post(`/api/persons/${ana.id}/roles`).set(auth(token)).send({ role: PersonRole.Garante }).expect(201)).body;
    const base = prisma.baseClient as any;
    await expect(base.personBankAccount.delete({ where: { id: c.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.powerOfAttorney.deleteMany({ where: { id: p.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);
    await expect(base.personRoleAssignment.delete({ where: { id: r.id } })).rejects.toBeInstanceOf(PhysicalDeleteForbiddenError);

    await http().delete(`/api/persons/${ana.id}/bank-accounts/${c.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/persons/${ana.id}/powers/${p.id}`).set(auth(token)).expect(200);
    await http().delete(`/api/persons/${ana.id}/roles/${r.id}`).set(auth(token)).expect(200);
    expect(await base.personBankAccount.findFirst({ where: { id: c.id } })).toBeNull();
    expect(await base.powerOfAttorney.findFirst({ where: { id: p.id } })).toBeNull();
    expect(await base.personRoleAssignment.findFirst({ where: { id: r.id } })).toBeNull();
    expect((await base.personBankAccount.findFirst({ where: { id: c.id, ...includeDeleted() } }))?.id).toBe(c.id);
    expect((await base.powerOfAttorney.findFirst({ where: { id: p.id, ...includeDeleted() } }))?.id).toBe(p.id);
    expect((await base.personRoleAssignment.findFirst({ where: { id: r.id, ...includeDeleted() } }))?.id).toBe(r.id);
  });
});
