import { maskAuditChanges } from './audit-mask';

const changes = {
  before: { id: 'b1', cbu: '0000000000000000000001', alias: 'ana.alias', holder: 'Ana', dni: '00000001', cuit: '20-12345678-6', currency: 'ARS' },
  operation: 'x',
};

describe('enmascarado de la auditoría al leerla', () => {
  it('CP-1626 — sin recursos restringidos no cambia nada', () => {
    expect(maskAuditChanges('PersonBankAccount', changes, [])).toEqual(changes);
    expect(maskAuditChanges('PersonBankAccount', null, ['persons.document'])).toBeNull();
  });

  it('CP-1626 — con documentos y cuentas restringidos tapa dni, cuit, cbu, alias y titular, y deja lo demás', () => {
    const masked = maskAuditChanges('PersonBankAccount', changes, ['persons.document', 'persons.bankAccounts']);
    expect(masked).toEqual({
      before: { id: 'b1', cbu: null, alias: null, holder: null, dni: null, cuit: null, currency: 'ARS' },
      operation: 'x',
    });
    // No toca el original: lo guardado queda completo.
    expect(changes.before.cbu).toBe('0000000000000000000001');
  });

  it('CP-1626 — cada recurso tapa lo suyo', () => {
    const onlyDocs = maskAuditChanges('Person', changes, ['persons.document']) as typeof changes;
    expect(onlyDocs.before).toMatchObject({ dni: null, cuit: null, cbu: '0000000000000000000001', alias: 'ana.alias' });
  });

  it('CP-1626 — la comisión del contrato se tapa en su fila y en el cuerpo del pedido', () => {
    const row = { before: { id: 'c1', percentage: '5.00', adminFee: '5000.00', type: 'FixedPercent' } };
    expect(maskAuditChanges('ContractCommission', row, ['contracts.commission'])).toEqual({
      before: { id: 'c1', percentage: null, adminFee: null, type: 'FixedPercent' },
    });
    const body = { type: 'FixedPercent', percentage: '5.00', adminFee: '5000' };
    expect(maskAuditChanges('Contract', body, ['contracts.commission'])).toEqual({ type: 'FixedPercent', percentage: null, adminFee: null });
    // Una fila de otra entidad con un `percentage` propio no se toca.
    expect(maskAuditChanges('Fee', { pct: '3', percentage: '4' }, ['contracts.commission'])).toEqual({ pct: '3', percentage: '4' });
  });
});
