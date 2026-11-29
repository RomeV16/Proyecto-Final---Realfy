import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: (...args: unknown[]) => apiClient(...args) }));

import { addDays, loadBillingEnvironment, loadCatalog, localToday, monthBounds, normalizeCatalog } from './invoices';

beforeEach(() => {
  apiClient.mockReset();
});

describe('CP-1904: catálogos de ARCA', () => {
  it('desenvuelve la respuesta de la API y normaliza las claves de ARCA', () => {
    const response = { type: 'condicionIvaReceptor', issuerId: 'i-1', data: [{ Id: 1, Desc: ' IVA Responsable Inscripto ' }, { Id: 5, Desc: 'Consumidor Final' }] };
    expect(normalizeCatalog(response)).toEqual([
      { id: 1, desc: 'IVA Responsable Inscripto' },
      { id: 5, desc: 'Consumidor Final' },
    ]);
  });

  it('acepta una lista ya normalizada y descarta lo que no tiene código o descripción', () => {
    expect(normalizeCatalog([{ id: 3, desc: '0%' }, { Id: 'x', Desc: 'sin código' }, { Id: 4 }, null, 'texto'])).toEqual([{ id: 3, desc: '0%' }]);
    expect(normalizeCatalog(undefined)).toEqual([]);
    expect(normalizeCatalog({ data: 'no es una lista' })).toEqual([]);
  });

  it('lee el catálogo por su ruta y, si no se puede, queda vacío para usar la lista fija', async () => {
    apiClient.mockResolvedValueOnce({ data: [{ Id: 11, Desc: 'Factura C' }] });
    await expect(loadCatalog('tiposCbte')).resolves.toEqual([{ id: 11, desc: 'Factura C' }]);
    expect(apiClient).toHaveBeenCalledWith('/invoices/param-cache/tiposCbte');
    apiClient.mockRejectedValueOnce(new Error('sin certificado'));
    await expect(loadCatalog('tiposIva')).resolves.toEqual([]);
  });

  it('el ambiente de facturación se lee de la API y un fallo no rompe la pantalla', async () => {
    apiClient.mockResolvedValueOnce({ simulated: true, hasCertificate: false, isProduction: null });
    await expect(loadBillingEnvironment()).resolves.toEqual({ simulated: true, hasCertificate: false, isProduction: null });
    expect(apiClient).toHaveBeenCalledWith('/invoices/environment');
    apiClient.mockRejectedValueOnce(new Error('403'));
    await expect(loadBillingEnvironment()).resolves.toBeNull();
  });
});

describe('fechas del asistente', () => {
  it('hoy es el día calendario local, no el de UTC', () => {
    // 22:30 del 5 de enero en la zona del navegador
    expect(localToday(new Date(2026, 0, 5, 22, 30))).toBe('2026-01-05');
  });

  it('suma días sin pasar por la zona horaria, también entre meses y años', () => {
    expect(addDays('2026-11-29', 5)).toBe('2026-12-04');
    expect(addDays('2026-01-03', -5)).toBe('2025-12-29');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('el primer y el último día del mes', () => {
    expect(monthBounds('2026-11-29')).toEqual({ first: '2026-11-01', last: '2026-11-30' });
    expect(monthBounds('2028-02-10')).toEqual({ first: '2028-02-01', last: '2028-02-29' });
    expect(monthBounds('2026-12-31')).toEqual({ first: '2026-12-01', last: '2026-12-31' });
  });
});
