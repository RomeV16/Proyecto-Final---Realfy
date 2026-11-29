import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Testigo guardado de una versión de la clave maestra. */
export interface KeyCheckRow {
  version: number;
  canary: Buffer;
}

/** Dónde viven los testigos. La implementación real es la tabla `encryption_key_checks`. */
export interface KeyCheckStore {
  findAll(): Promise<KeyCheckRow[]>;
  /** Guarda el testigo si esa versión todavía no tiene uno; si ya lo tiene, no lo cambia. */
  insertIfAbsent(row: KeyCheckRow): Promise<void>;
}

export const KEY_CHECK_STORE = Symbol('KEY_CHECK_STORE');

/**
 * Testigos en la base. La tabla no tiene `tenantId`: la clave maestra es del
 * ambiente, no de una inmobiliaria, así que se usa el cliente sin filtro.
 * El testigo viaja con la base y sus copias: restaurar una copia en un ambiente
 * con otra clave lo detecta al arrancar.
 */
@Injectable()
export class PrismaKeyCheckStore implements KeyCheckStore {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<KeyCheckRow[]> {
    const rows = await this.prisma.baseClient.encryptionKeyCheck.findMany({
      select: { version: true, canary: true },
      orderBy: { version: 'asc' },
    });
    return rows.map((row) => ({ version: row.version, canary: Buffer.from(row.canary) }));
  }

  async insertIfAbsent(row: KeyCheckRow): Promise<void> {
    // Dos réplicas que arrancan juntas pueden intentar crear el mismo testigo:
    // gana la primera y la otra lo verifica al releer.
    await this.prisma.baseClient.encryptionKeyCheck.createMany({
      data: [{ version: row.version, canary: new Uint8Array(row.canary) }],
      skipDuplicates: true,
    });
  }
}
