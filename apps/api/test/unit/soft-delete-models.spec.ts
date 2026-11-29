import { Prisma } from '@prisma/client';
import { SOFT_DELETE_MODELS } from '../../src/common/prisma/soft-delete';

/**
 * La lista de modelos con eliminación lógica se mantiene a mano, igual que la
 * del filtro de inmobiliaria. Esta prueba la compara contra el esquema: un
 * modelo de la lista sin columnas filtraría una columna inexistente, y uno con
 * `deletedAt` fuera de la lista mostraría sus filas eliminadas.
 */

interface FieldLike {
  name: string;
  kind: string;
  type: string;
  isRequired: boolean;
}
interface DatamodelLike {
  models: ReadonlyArray<{ name: string; fields: ReadonlyArray<FieldLike> }>;
}

const SOFT_DELETE_COLUMNS: Array<[string, string]> = [
  ['deletedAt', 'DateTime'],
  ['deletedById', 'String'],
];

/** Lo que no cuadra entre la lista y el esquema. Vacío = todo en orden. */
function listViolations(models: ReadonlySet<string>, datamodel: DatamodelLike): string[] {
  const out: string[] = [];
  const byName = new Map(datamodel.models.map((m) => [m.name, m]));
  for (const name of models) {
    const model = byName.get(name);
    if (!model) {
      out.push(`${name}: no existe en el esquema`);
      continue;
    }
    for (const [column, type] of SOFT_DELETE_COLUMNS) {
      const field = model.fields.find((f) => f.name === column);
      if (!field) out.push(`${name}: falta ${column}`);
      else if (field.kind !== 'scalar' || field.type !== type || field.isRequired) {
        out.push(`${name}: ${column} tiene que ser ${type}? (opcional)`);
      }
    }
  }
  for (const model of datamodel.models) {
    if (models.has(model.name)) continue;
    for (const column of ['deletedAt', 'deletedVia']) {
      if (model.fields.some((f) => f.name === column)) out.push(`${model.name}: tiene ${column} y no está en SOFT_DELETE_MODELS`);
    }
  }
  return out;
}

describe('CP-1574: modelos con eliminación lógica', () => {
  const datamodel = Prisma.dmmf.datamodel as unknown as DatamodelLike;

  it('la lista y el esquema coinciden: columnas en cada modelo de la lista, y ningún deletedAt fuera de ella', () => {
    expect(listViolations(SOFT_DELETE_MODELS, datamodel)).toEqual([]);
  });

  // Esquemas sintéticos: los casos no dependen de qué modelos ya tienen columnas.
  describe('la comprobación detecta cada falta', () => {
    const synthetic = (fields: FieldLike[]): DatamodelLike => ({ models: [{ name: 'Thing', fields }] });

    it('un modelo de la lista sin columnas', () => {
      expect(listViolations(new Set(['Thing']), synthetic([]))).toEqual(['Thing: falta deletedAt', 'Thing: falta deletedById']);
    });

    it('un nombre que no existe', () => {
      // Junto con la lista real, para que los modelos que ya tienen columnas no cuenten como faltas.
      expect(listViolations(new Set([...SOFT_DELETE_MODELS, 'Persona']), datamodel)).toEqual(['Persona: no existe en el esquema']);
    });

    const deletedAt: FieldLike = { name: 'deletedAt', kind: 'scalar', type: 'DateTime', isRequired: false };
    const deletedById: FieldLike = { name: 'deletedById', kind: 'scalar', type: 'String', isRequired: false };

    it('un modelo con deletedAt o deletedVia fuera de la lista', () => {
      expect(listViolations(new Set(), synthetic([deletedAt]))).toEqual(['Thing: tiene deletedAt y no está en SOFT_DELETE_MODELS']);
      expect(listViolations(new Set(), synthetic([{ ...deletedById, name: 'deletedVia' }]))).toEqual([
        'Thing: tiene deletedVia y no está en SOFT_DELETE_MODELS',
      ]);
    });

    it('una columna obligatoria o de otro tipo', () => {
      expect(listViolations(new Set(['Thing']), synthetic([{ ...deletedAt, isRequired: true }, deletedById]))).toEqual([
        'Thing: deletedAt tiene que ser DateTime? (opcional)',
      ]);
      expect(listViolations(new Set(['Thing']), synthetic([deletedAt, { ...deletedById, type: 'Int' }]))).toEqual([
        'Thing: deletedById tiene que ser String? (opcional)',
      ]);
    });

    it('un modelo completo pasa', () => {
      expect(listViolations(new Set(['Thing']), synthetic([deletedAt, deletedById]))).toEqual([]);
    });
  });
});
