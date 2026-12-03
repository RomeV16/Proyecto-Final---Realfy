/**
 * Hasta cuándo una fila de auditoría con `piiKeyVersion` en `NULL` puede ser anterior al sellado y no una manipulación.
 *
 * `NULL` quiere decir "todavía sin revisar" y el relleno sella lo que encuentra con la clave real. Esa puerta es legítima
 * solo para lo que existía cuando se aplicó la migración del retiro del texto en claro (y para lo que la versión anterior
 * escribió mientras duró el solapamiento del despliegue). Una fila `NULL` posterior al corte (la migración más una hora de
 * margen) no se sella ni se muestra como una fila vieja: quien baja un valor sellado a texto o carga uno inventado y deja
 * `NULL` no consigue que el relleno lo selle con la clave real. Las altas nuevas escriben siempre `0` o la versión.
 */
const MIGRATION = '20261203062700_retiro_del_texto_en_claro';
const GRACE_MS = 60 * 60 * 1000;

interface Db {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}

let cached: Date | null | undefined;

/** El corte, o `null` si la base no tiene el registro de la migración (no hay manera de distinguir lo anterior). */
export async function auditSealCutoff(db: Db): Promise<Date | null> {
  if (cached !== undefined) return cached;
  const rows = await db.$queryRaw<Array<{ cutoff: Date | null }>>`
    SELECT ((finished_at AT TIME ZONE 'UTC') + ${GRACE_MS / 1000} * interval '1 second') AS cutoff
    FROM "_prisma_migrations" WHERE migration_name = ${MIGRATION} AND finished_at IS NOT NULL`;
  const cutoff = rows[0]?.cutoff ?? null;
  if (cutoff) cached = cutoff;
  return cutoff;
}

/** Solo para las pruebas. */
export function resetAuditSealCutoff(): void {
  cached = undefined;
}
