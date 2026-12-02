import { Logger } from '@nestjs/common';
import { repairSoftDeleteCoherence, SoftDeleteCoherenceService } from './soft-delete-coherence';

/** Cliente simulado: guarda el texto de cada sentencia y devuelve la cantidad pedida. */
function fakeClient(counts: number[]) {
  const sql: string[] = [];
  const tx = {
    $executeRaw: jest.fn(async (q: { strings?: readonly string[]; sql?: string }) => {
      sql.push((q.strings ?? [q.sql ?? '']).join('?'));
      return counts[sql.length - 1] ?? 0;
    }),
  };
  const client = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) };
  return { client, sql, tx };
}

describe('CP-1752: coherencia entre isActive y deletedAt al arrancar', () => {
  it('repara en una transacción las tres tablas y el arrastre, con el criterio de la migración', async () => {
    const { client, sql } = fakeClient([2, 1, 3, 4, 5, 6, 7, 8, 9, 10]);
    const fixed = await repairSoftDeleteCoherence(client as any);
    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(fixed).toEqual({ persons: 2, properties: 1, leads: 3, dragged: 4, profiles: 5, credentials: 6, invitations: 7, sessions: 8, issuers: 9, issuersReactivated: 10 });
    // CP-3626: el emisor reactivado con la versión anterior (isActive en verdadero y la marca puesta) vuelve vivo.
    expect(sql[9]).toContain(`UPDATE "arca_issuers" SET "deletedAt" = NULL, "deletedById" = NULL`);
    expect(sql[9]).toContain(`"isActive" = true AND "deletedAt" IS NOT NULL`);
    // CP-3610: el emisor ARCA dado de baja solo con isActive (una versión anterior) toma la marca.
    expect(sql[8]).toContain(`UPDATE "arca_issuers" SET "deletedAt" = "updatedAt"`);
    expect(sql[8]).toContain(`"isActive" = false AND "deletedAt" IS NULL`);
    for (const [i, table] of ['persons', 'properties', 'leads'].entries()) {
      expect(sql[i]).toContain(`UPDATE "${table}" SET "deletedAt" = "updatedAt"`);
      expect(sql[i]).toContain(`"isActive" = false AND "deletedAt" IS NULL`);
    }
    // Solo los interesados abiertos y vivos de una persona eliminada caen con ella.
    expect(sql[3]).toContain(`"deletedVia" = p."id"`);
    expect(sql[3]).toContain(`l."status" NOT IN ('Convertido', 'Perdido')`);
    expect(sql[3]).toContain(`l."deletedAt" IS NULL`);
  });

  it('CP-2869 — también repara lo que cae con una persona eliminada: perfil, credencial, invitaciones y sesiones del portal', async () => {
    const { client, sql: all } = fakeClient([]);
    await repairSoftDeleteCoherence(client as any);
    // El perfil toma la baja de su persona solo si seguía vivo.
    expect(all[4]).toContain(`UPDATE "provider_profiles" pp`);
    expect(all[4]).toContain(`"deletedAt" = p."deletedAt", "deletedById" = p."deletedById"`);
    expect(all[4]).toContain(`pp."deletedAt" IS NULL`);
    // La credencial activa de una persona eliminada se desactiva; las invitaciones pendientes vencen; las sesiones se revocan.
    expect(all[5]).toContain(`UPDATE "inquilino_credentials" c`);
    expect(all[5]).toContain(`"isActive" = false`);
    expect(all[5]).toContain(`c."isActive" = true`);
    // Y su correo de acceso queda libre.
    expect(all[5]).toContain(`"loginEmail" = NULL`);
    expect(all[6]).toContain(`UPDATE "access_links" a`);
    expect(all[6]).toContain(`"revokedAt" = now()`);
    expect(all[6]).toContain(`a."usedAt" IS NULL AND a."revokedAt" IS NULL`);
    expect(all[6]).toContain(`a."purpose" IN ('PortalInvitation', 'PortalPasswordReset')`);
    expect(all[7]).toContain(`UPDATE "portal_refresh_tokens" t`);
    expect(all[7]).toContain(`t."isRevoked" = false`);
    for (const q of all.slice(4, 8)) expect(q).toContain(`p."deletedAt" IS NOT NULL`);
  });

  it('sin filas incoherentes no escribe nada en el registro', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await new SoftDeleteCoherenceService({ baseClient: client } as any).onApplicationBootstrap();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('con filas reparadas deja solo los conteos, sin datos de personas', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient([1, 0, 2, 1, 0, 0, 0, 0, 0, 0]);
    await new SoftDeleteCoherenceService({ baseClient: client } as any).onApplicationBootstrap();
    expect(warn).toHaveBeenCalledWith('Soft delete coherence repaired: persons=1 properties=0 leads=2 draggedLeads=1 profiles=0 credentials=0 invitations=0 sessions=0 issuers=0 issuersReactivated=0');
    warn.mockRestore();
  });

  it('un error no impide el arranque: queda en el registro', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const client = { $transaction: jest.fn().mockRejectedValue(new Error('sin base')) };
    await expect(new SoftDeleteCoherenceService({ baseClient: client } as any).onApplicationBootstrap()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('Soft delete coherence check failed: sin base');
    error.mockRestore();
  });
});
