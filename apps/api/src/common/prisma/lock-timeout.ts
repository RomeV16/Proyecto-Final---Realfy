/** Cuánto espera un pedido un bloqueo de fila (15 s; `CONTRACT_LOCK_TIMEOUT_MS` lo acorta en las pruebas). */
export function lockTimeoutMs(): number {
  const configured = Number(process.env.CONTRACT_LOCK_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 15_000;
}
