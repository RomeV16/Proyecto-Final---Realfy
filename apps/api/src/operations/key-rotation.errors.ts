/** Un error de la rotación con un código estable: lo único que el informe muestra de lo que falló. */
export class RotationError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'RotationError';
  }
}

/**
 * El código de un error cualquiera, sin su mensaje (que puede traer direcciones o datos). Reconoce también los errores con
 * código de los demás comandos de archivos (nueva envoltura), sin importar en qué módulo estén definidos.
 */
export function rotationErrorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (err instanceof Error && typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,60}$/.test(code)) return code;
  const response = (err as { response?: { error?: unknown } } | null)?.response;
  if (response && typeof response.error === 'string') return response.error;
  return err instanceof Error ? err.name : typeof err;
}
