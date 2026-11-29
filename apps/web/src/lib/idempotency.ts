import { ApiRequestError } from '@/lib/api-client';

/**
 * ¿La API rechazó el pedido de forma definitiva? Entonces el intento terminó y el próximo pedido lleva una clave nueva.
 * Si no se sabe cómo terminó (ARCA no contestó, la emisión sigue en curso, falló el guardado después de autorizar o se
 * cortó la red) la clave se conserva: la API devuelve el comprobante ya emitido o lo concilia con ARCA.
 */
export function isDefiniteRejection(err: unknown): boolean {
  if (!(err instanceof ApiRequestError)) return false;
  if (err.status === 504 || err.status >= 500) return false;
  if (err.errorCode === 'EMISSION_IN_PROGRESS' || err.errorCode === 'ARCA_OUTCOME_UNKNOWN' || err.errorCode === 'ARCA_RESULT_PENDING' || err.errorCode === 'ARCA_NUMBER_TAKEN') return false;
  return true;
}
