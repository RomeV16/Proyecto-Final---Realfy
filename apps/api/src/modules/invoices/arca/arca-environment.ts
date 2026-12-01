import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../../common/prisma/prisma.service';

/** Contra qué se emite: el simulador, el ambiente de pruebas de ARCA o producción. */
export type ArcaEnvironmentName = 'simulado' | 'homologacion' | 'produccion';

export interface ResolvedEnvironment {
  environment: ArcaEnvironmentName;
  /** Última modificación del certificado vigente (0 con el simulador): entra en las claves de las cachés. */
  stamp: number;
  /** El certificado vigente (ninguno con el simulador): quien arma el cliente usa el mismo que fijó el ambiente. */
  certificate: { id: string; isProduction: boolean } | null;
}

/**
 * Filtro por ambiente para listados, informes y paneles. Regla: un comprobante cuenta como del ambiente en que se
 * emitió y solo se ve en ese ambiente: en un servidor simulado (`ARCA_MOCK=1`) cuentan los simulados; en uno real, los
 * del ambiente del certificado (un simulado nunca bloquea ni cuenta como real, ni uno de homologación como de producción).
 * Si todavía no hay certificado no se filtra: no hay nada que mezclar.
 */
export async function environmentFilter(prisma: PrismaService, tenantId: string): Promise<{ environment?: ArcaEnvironmentName }> {
  try {
    const { environment } = await resolveEnvironment(prisma, tenantId);
    return { environment };
  } catch {
    return {};
  }
}

/** `ARCA_MOCK=1`: el servidor factura contra un simulador y nada llega a ARCA. */
export function isSimulated(): boolean {
  return process.env['ARCA_MOCK'] === '1';
}

/**
 * El ambiente contra el que se emite ahora. Se vuelve a leer de la base en cada emisión: un cambio de ambiente o
 * de certificado hecho mientras había un pedido en cola no se aplica con el valor viejo.
 */
export async function resolveEnvironment(prisma: PrismaService, tenantId: string): Promise<ResolvedEnvironment> {
  if (isSimulated()) return { environment: 'simulado', stamp: 0, certificate: null };
  const cert = await prisma.client.arcaCertificate.findFirst({
    where: { tenantId, isActive: true },
    select: { id: true, isProduction: true, updatedAt: true },
  });
  if (!cert) throw certificateMissing(tenantId);
  return {
    environment: cert.isProduction ? 'produccion' : 'homologacion',
    stamp: cert.updatedAt ? new Date(cert.updatedAt).getTime() : 0,
    certificate: { id: cert.id, isProduction: cert.isProduction },
  };
}

/**
 * Sin certificado vivo (nunca se subió o se eliminó, ADR-0020) no se emite ni se consulta a ARCA: 409 con su propio
 * código, para que la pantalla diga que falta el certificado y no que falta un emisor.
 */
export function certificateMissing(tenantId: string): ConflictException {
  return new ConflictException({
    error: 'ARCA_CERTIFICATE_MISSING',
    message: `There is no ARCA certificate for tenant ${tenantId}: the Admin uploads it in the fiscal settings`,
  });
}
