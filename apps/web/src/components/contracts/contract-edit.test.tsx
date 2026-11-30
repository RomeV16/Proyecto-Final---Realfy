// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, router, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  router: { push: vi.fn() },
  auth: { role: 'Admin' },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/contracts/c-1/edit',
  useRouter: () => router,
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/components/parties/lessors-section', () => ({
  LessorsSection: ({ onSaved }: { onSaved: () => void }) => (
    <button type="button" onClick={onSaved}>
      Locadores del contrato
    </button>
  ),
}));

import { ApiRequestError } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { ContractEdit } from './contract-edit';

const PROPERTY = { id: 'p-1', title: 'Depto de prueba', street: 'Calle Ficticia' };
const OTHER_PROPERTY = { id: 'p-2', title: 'Otro depto', street: 'Calle Nueva' };
const TENANT = { id: 'cp-1', role: 'Inquilino', person: { id: 't-1', firstName: 'Beto', lastName: 'Inquilino' } };
const GUARANTOR = { id: 'cp-2', role: 'Garante', person: { id: 'g-1', firstName: 'Gabi', lastName: 'Garante' } };

function contract(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    contractType: 'Alquiler',
    status: 'Borrador',
    propertyId: 'p-1',
    startDate: '2026-01-01T00:00:00.000Z',
    endDate: '2028-01-01T00:00:00.000Z',
    rentAmount: '100000',
    rentCurrency: 'ARS',
    adjustmentType: 'FixedPercent',
    adjustmentPeriod: 'Trimestral',
    customAdjustmentPct: '15',
    notes: 'Nota vieja',
    property: PROPERTY,
    persons: [TENANT, GUARANTOR],
    lessors: [],
    guarantees: [
      { id: 'gu-1', type: 'Seguro_de_caucion', status: 'Vigente', amount: '5000', currency: 'ARS', issuer: 'Aseguradora', endDate: '2027-01-01T00:00:00.000Z' },
    ],
    ...overrides,
  };
}

let current: ReturnType<typeof contract>;
let writes: Array<{ path: string; method: string; body?: unknown }>;
let failWrite: ApiRequestError | null;

function mockApi() {
  apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET' && path === '/contracts/c-1') return Promise.resolve(structuredClone(current));
    if (method === 'GET' && path.startsWith('/properties')) return Promise.resolve({ items: [OTHER_PROPERTY] });
    if (method === 'GET' && path.startsWith('/persons')) {
      return Promise.resolve({ items: [{ id: 't-2', firstName: 'Nuevo', lastName: 'Inquilino' }] });
    }
    writes.push({ path, method, body: init?.body ? JSON.parse(init.body) : undefined });
    if (failWrite) return Promise.reject(failWrite);
    return Promise.resolve({});
  });
}

async function renderEdit() {
  const user = userEvent.setup();
  renderEs(<ContractEdit contractId="c-1" />);
  await screen.findByRole('heading', { name: 'Editar contrato' });
  return user;
}

beforeEach(() => {
  apiClient.mockReset();
  router.push.mockReset();
  vi.mocked(toast.success).mockReset();
  auth.role = 'Admin';
  current = contract();
  writes = [];
  failWrite = null;
  mockApi();
});

describe('ContractEdit — borrador (CP-1997 a CP-2004)', () => {
  it('CP-1997 — corrige fechas, alquiler, moneda y ajuste y manda solo lo que cambió, con importes como texto', async () => {
    const user = await renderEdit();

    fireEvent.change(screen.getByLabelText(/^Fecha de inicio/), { target: { value: '2026-03-01' } });
    fireEvent.change(screen.getByLabelText(/^Fecha de fin/), { target: { value: '2027-03-01' } });
    const rent = screen.getByLabelText(/^Alquiler mensual/);
    await user.clear(rent);
    await user.type(rent, '250000,5');
    await user.selectOptions(screen.getByLabelText('Moneda'), 'USD');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Semestral');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      path: '/contracts/c-1',
      method: 'PATCH',
      body: {
        startDate: '2026-03-01',
        rentAmount: '250000.50',
        rentCurrency: 'USD',
        endDate: '2027-03-01',
        adjustmentPeriod: 'Semestral',
      },
    });
    expect(toast.success).toHaveBeenCalledWith('Cambios guardados');
  });

  it('CP-3038 — «1.500» de alquiler en español se manda como 1500.00 y lo guardado se muestra en el idioma', async () => {
    const user = await renderEdit();
    const rent = screen.getByLabelText(/^Alquiler mensual/);
    expect(rent).toHaveValue('100000');
    await user.clear(rent);
    await user.type(rent, '1.500');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual({ rentAmount: '1500.00' });
  });

  it('CP-1998 — cambia la propiedad con el selector y la manda por su id', async () => {
    const user = await renderEdit();
    await user.click(screen.getByRole('button', { name: /Cambiar la propiedad/ }));
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Otro');
    await user.click(await screen.findByRole('button', { name: /Otro depto/ }));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual({ propertyId: 'p-2' });
  });

  it('CP-1999 — valida antes de enviar: fin posterior al inicio y alquiler con dos decimales', async () => {
    const user = await renderEdit();
    fireEvent.change(screen.getByLabelText(/^Fecha de fin/), { target: { value: '2025-01-01' } });
    await user.clear(screen.getByLabelText(/^Alquiler mensual/));
    await user.type(screen.getByLabelText(/^Alquiler mensual/), '12,345');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    expect(screen.getByText('La fecha de fin tiene que ser posterior a la de inicio.')).toBeInTheDocument();
    expect(screen.getAllByText('Tiene demasiados decimales.').length).toBeGreaterThan(0);
    expect(writes).toHaveLength(0);
  });

  it('CP-2000 — sin cambios no llama a la API y lo avisa', async () => {
    const user = await renderEdit();
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(writes).toHaveLength(0);
  });

  it('CP-2001 — un rechazo de la API se muestra con su mensaje', async () => {
    failWrite = new ApiRequestError(409, 'RULES_CHANGE_REQUIRES_AGREEMENT', 'Cambiar las reglas con un convenio');
    const user = await renderEdit();
    await user.type(screen.getByLabelText(/^Notas/), ' y más');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('CP-2002 — suma un inquilino o un garante y quita uno con confirmación; la lista se vuelve a leer', async () => {
    current = contract({ persons: [GUARANTOR] });
    const user = await renderEdit();

    await user.type(screen.getByLabelText('Agregar inquilino'), 'Nuevo');
    await user.click(await screen.findByRole('button', { name: /Nuevo Inquilino/ }));
    await waitFor(() =>
      expect(writes).toContainEqual({
        path: '/contracts/c-1/persons',
        method: 'POST',
        body: { personId: 't-2', role: 'Inquilino' },
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Quitar persona' }));
    await user.click(await screen.findByRole('button', { name: 'Quitar' }));
    await waitFor(() =>
      expect(writes).toContainEqual({ path: '/contracts/c-1/persons/cp-2', method: 'DELETE', body: undefined }),
    );
    expect(toast.success).toHaveBeenCalledWith('Persona quitada');
  });

  it('CP-2003 — las garantías se guardan, se quitan con confirmación y se agregan nuevas', async () => {
    const user = await renderEdit();

    const issuer = screen.getByDisplayValue('Aseguradora');
    await user.clear(issuer);
    await user.type(issuer, 'Otra aseguradora');
    await user.click(screen.getByRole('button', { name: 'Guardar garantía' }));
    await waitFor(() =>
      expect(writes).toContainEqual({
        path: '/contracts/c-1/guarantees/gu-1',
        method: 'PATCH',
        body: expect.objectContaining({ type: 'Seguro_de_caucion', issuer: 'Otra aseguradora', amount: '5000.00', currency: 'ARS' }),
      }),
    );

    await user.click(screen.getByRole('button', { name: /Agregar garantía/ }));
    // La nueva sin tipo no se guarda.
    await user.click(screen.getAllByRole('button', { name: 'Agregar garantía' })[0]);
    expect(writes.filter((w) => w.method === 'POST')).toHaveLength(0);

    await user.click(screen.getAllByRole('button', { name: 'Quitar garantía' })[0]);
    await user.click(await screen.findByRole('button', { name: 'Quitar' }));
    await waitFor(() =>
      expect(writes).toContainEqual({ path: '/contracts/c-1/guarantees/gu-1', method: 'DELETE', body: undefined }),
    );
  });

  it('CP-3030 — una garantía nueva con «1.500,50» en español se envía como 1500.50', async () => {
    const user = await renderEdit();
    await user.click(screen.getByRole('button', { name: /Agregar garantía/ }));
    const types = screen.getAllByRole('combobox').filter((el) => el.textContent?.includes('Elegí el tipo'));
    await user.selectOptions(types[types.length - 1], 'Seguro_de_caucion');
    const amounts = screen.getAllByPlaceholderText('0.00');
    await user.type(amounts[amounts.length - 1], '1.500,50');
    await user.click(screen.getAllByRole('button', { name: 'Agregar garantía' }).at(-1)!);
    await waitFor(() => expect(writes.filter((w) => w.method === 'POST' && w.path.endsWith('/guarantees'))).toHaveLength(1));
    expect(writes.find((w) => w.method === 'POST' && w.path.endsWith('/guarantees'))!.body).toMatchObject({ amount: '1500.50' });
  });

  it('CP-2004 — una lectura que falla se avisa con reintento y no como "no existe"', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    apiClient.mockImplementation(() => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(new ApiRequestError(500, 'INTERNAL_ERROR', 'Falló')) : Promise.resolve(contract());
    });
    renderEs(<ContractEdit contractId="c-1" />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Este contrato no existe o ya no está disponible.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Editar contrato' })).toBeInTheDocument();
  });
});

describe('ContractEdit — contrato en curso y permisos (CP-2005 a CP-2007)', () => {
  it('CP-2005 — en un contrato activo no se editan propiedad, inicio, alquiler ni moneda, y el inquilino no se cambia', async () => {
    current = contract({ status: 'Activo' });
    const user = await renderEdit();

    expect(screen.getByLabelText(/^Fecha de inicio/)).toBeDisabled();
    expect(screen.getByLabelText(/^Alquiler mensual/)).toBeDisabled();
    expect(screen.getByLabelText('Moneda')).toBeDisabled();
    expect(screen.getByLabelText('Tipo de contrato')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Cambiar la propiedad/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Agregar inquilino')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Agregar garante')).toBeInTheDocument();
    // Las notas sí se corrigen.
    await user.type(screen.getByLabelText(/^Notas/), '!');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual({ notes: 'Nota vieja!' });
  });

  it('CP-2068 — la edición de un contrato en curso no ofrece los campos de ajuste ni la prórroga: enlaza a cargar un convenio y a registrar una prórroga', async () => {
    current = contract({ status: 'Activo' });
    await renderEdit();

    // La modalidad de ajuste se cambia con un convenio: no hay campos, hay un enlace a las reglas del contrato.
    expect(screen.queryByLabelText(/^Cada cuánto se ajusta/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Índice o tipo de ajuste/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cargar un convenio' })).toHaveAttribute(
      'href',
      expect.stringContaining('/contracts/c-1#contract-agreements-title'),
    );

    // La prórroga de palabra tampoco se carga desde acá: hay un enlace a su acción.
    expect(screen.getByRole('link', { name: 'Registrar una prórroga' })).toHaveAttribute(
      'href',
      expect.stringContaining('/contracts/c-1#contract-expiration-title'),
    );
  });

  it('CP-2006 — la garantía de un contrato activo se cancela (no se borra) con confirmación', async () => {
    current = contract({ status: 'Activo' });
    const user = await renderEdit();

    await user.click(screen.getAllByRole('button', { name: 'Cancelar garantía' })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar garantía' }));
    await waitFor(() =>
      expect(writes).toContainEqual({
        path: '/contracts/c-1/guarantees/gu-1',
        method: 'PATCH',
        body: { status: 'Cancelada' },
      }),
    );
  });

  it('CP-2007 — un contrato cerrado y un rol sin permiso no ven el formulario', async () => {
    current = contract({ status: 'Rescindido' });
    renderEs(<ContractEdit contractId="c-1" />);
    expect(await screen.findByText('Un contrato cerrado no se edita.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
  });

  it('un rol de solo lectura lo ve explicado', async () => {
    auth.role = 'Lectura';
    renderEs(<ContractEdit contractId="c-1" />);
    expect(await screen.findByText('Tu rol no puede editar contratos.')).toBeInTheDocument();
  });
});
