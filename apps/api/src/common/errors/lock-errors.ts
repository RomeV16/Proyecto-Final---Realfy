/**
 * Interbloqueo (40P01), tiempo de espera de un bloqueo (55P03, `lock_timeout`) o conflicto de escritura (P2034):
 * dos operaciones sobre lo mismo se cruzaron y Postgres abortó una. No es un error del servidor: quien llama puede
 * repetir el pedido. Es el único reconocedor: lo usan el filtro global de excepciones (que responde 409
 * `LOCK_CONFLICT`) y el envoltorio de transacciones del contrato (que responde `CONTRACT_BUSY` cuando lo que se
 * esperaba era el contrato).
 */
export function isLockConflict(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: unknown; meta?: { code?: unknown }; message?: unknown };
  const text = `${e.code ?? ''} ${e.meta?.code ?? ''} ${e.message ?? ''}`;
  return /40P01|55P03|P2034|deadlock detected|could not obtain lock|lock timeout/i.test(text);
}
