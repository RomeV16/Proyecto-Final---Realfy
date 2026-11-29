/** Una fila del detalle de un registro de auditoría: un campo con su valor anterior y el posterior. */
interface AuditDetailRow {
  field: string;
  before: string | null;
  after: string | null;
}

interface AuditDetail {
  /** Campos que cambiaron (con estado anterior y posterior) o, sin estado, los datos del pedido. */
  rows: AuditDetailRow[];
  /** `true` si el registro trae el estado anterior o el posterior; `false` si solo trae datos sueltos. */
  hasState: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Valor legible: texto tal cual, números y booleanos como texto, objetos y listas como JSON compacto. */
function showValue(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Pasa lo guardado en `changes` a filas legibles. Con `before` y `after` muestra solo los campos que difieren
 * (o todos los de uno de los dos si el otro falta, como en una alta o una baja); sin ellos, lista los datos
 * sueltos del pedido. Los datos que la API enmascaró según el rol llegan ya tapados y se muestran así.
 */
export function auditDetail(changes: unknown): AuditDetail {
  if (!isObject(changes)) return { rows: [], hasState: false };
  const hasBefore = 'before' in changes;
  const hasAfter = 'after' in changes;

  if (hasBefore || hasAfter) {
    const before = isObject(changes.before) ? changes.before : {};
    const after = isObject(changes.after) ? changes.after : {};
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const rows: AuditDetailRow[] = fields
      .filter((field) => !hasBefore || !hasAfter || !same(before[field], after[field]))
      .map((field) => ({ field, before: showValue(before[field]), after: showValue(after[field]) }));
    // Metadatos que acompañan al estado (origen, motivo, operación).
    for (const [field, value] of Object.entries(changes)) {
      if (field === 'before' || field === 'after') continue;
      rows.push({ field, before: null, after: showValue(value) });
    }
    return { rows, hasState: true };
  }

  return {
    rows: Object.entries(changes).map(([field, value]) => ({ field, before: null, after: showValue(value) })),
    hasState: false,
  };
}
