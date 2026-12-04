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

describe('CP-1752: coherencia de lo que cae con una persona eliminada al arrancar', () => {
  it('repara en una transacción el arrastre de interesados, con el criterio de la migración, y ya no mira isActive', async () => {
    const { client, sql } = fakeClient([4, 5, 6, 7, 8]);
    const fixed = await repairSoftDeleteCoherence(client as any);
    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(fixed).toEqual({ dragged: 4, profiles: 5, credentials: 6, invitations: 7, sessions: 8 });
    expect(sql).toHaveLength(5);
    // CP-4880: ninguna sentencia toca ya `isActive` de personas, propiedades, interesados ni emisores.
    for (const q of sql) expect(q).not.toMatch(/"(persons|properties|arca_issuers)" SET/);
    expect(sql[0]).not.toContain('"isActive"');
    // Solo los interesados abiertos y vivos de una persona eliminada caen con ella.
    expect(sql[0]).toContain(`"deletedVia" = p."id"`);
    expect(sql[0]).toContain(`l."status" NOT IN ('Convertido', 'Perdido')`);
    expect(sql[0]).toContain(`l."deletedAt" IS NULL`);
  });

  it('CP-2869 — también repara lo que cae con una persona eliminada: perfil, credencial, invitaciones y sesiones del portal', async () => {
    const { client, sql: all } = fakeClient([]);
    await repairSoftDeleteCoherence(client as any);
    // El perfil toma la baja de su persona solo si seguía vivo.
    expect(all[1]).toContain(`UPDATE "provider_profiles" pp`);
    expect(all[1]).toContain(`"deletedAt" = p."deletedAt", "deletedById" = p."deletedById"`);
    expect(all[1]).toContain(`pp."deletedAt" IS NULL`);
    // La credencial activa de una persona eliminada se desactiva; las invitaciones pendientes vencen; las sesiones se revocan.
    expect(all[2]).toContain(`UPDATE "inquilino_credentials" c`);
    expect(all[2]).toContain(`"isActive" = false`);
    expect(all[2]).toContain(`c."isActive" = true`);
    // Y su correo de acceso queda libre.
    expect(all[2]).toContain(`"loginEmail" = NULL`);
    expect(all[3]).toContain(`UPDATE "access_links" a`);
    expect(all[3]).toContain(`"revokedAt" = now()`);
    expect(all[3]).toContain(`a."usedAt" IS NULL AND a."revokedAt" IS NULL`);
    expect(all[3]).toContain(`a."purpose" IN ('PortalInvitation', 'PortalPasswordReset')`);
    expect(all[4]).toContain(`UPDATE "portal_refresh_tokens" t`);
    expect(all[4]).toContain(`t."isRevoked" = false`);
    for (const q of all.slice(1, 5)) expect(q).toContain(`p."deletedAt" IS NOT NULL`);
  });

  it('sin filas incoherentes no escribe nada en el registro', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient([0, 0, 0, 0, 0]);
    await new SoftDeleteCoherenceService({ baseClient: client } as any).onApplicationBootstrap();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('con filas reparadas deja solo los conteos, sin datos de personas', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { client } = fakeClient([1, 0, 0, 0, 0]);
    await new SoftDeleteCoherenceService({ baseClient: client } as any).onApplicationBootstrap();
    expect(warn).toHaveBeenCalledWith('Soft delete coherence repaired: draggedLeads=1 profiles=0 credentials=0 invitations=0 sessions=0');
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
