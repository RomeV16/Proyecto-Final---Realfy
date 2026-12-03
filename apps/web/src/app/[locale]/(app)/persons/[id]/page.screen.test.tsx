// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderEsWithQuery as renderEs } from '@/components/index-data/test-utils';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import userEvent from '@testing-library/user-event';

const { apiClient, auth, push } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  push: vi.fn(),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' } }),
  useOptionalAuth: () => ({
    user: { id: 'u1', role: auth.role, firstName: 'Ana', lastName: 'Prueba' },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/persons/pe-1',
  useParams: () => ({ id: 'pe-1' }),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/navigation')>()),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock('@/components/persons/person-form', () => ({
  PersonForm: ({ onCancel, onSuccess }: { onCancel: () => void; onSuccess: () => void }) => (
    <div>
      <p>Formulario de persona</p>
      <button onClick={onCancel}>Cancelar formulario</button>
      <button onClick={onSuccess}>Guardar formulario</button>
    </div>
  ),
}));

import { ApiRequestError } from '@/lib/api-client';
import { invalidateReadAccess } from '@/lib/read-access';
import PersonDetailPage from './page';

function person(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pe-1',
    firstName: 'Luis',
    lastName: 'Inventado',
    email: 'luis@prueba.test',
    phone: '1111-0000',
    cuit: '20-00000000-1',
    fiscalCondition: 'Monotributista',
    bankAccounts: [
      {
        id: 'ba-1',
        currency: 'ARS',
        isDefault: true,
        bankName: 'Banco de Prueba',
        cbu: '0000000000000000000000',
        alias: 'alias.prueba',
      },
    ],
    notes: 'Nota ficticia de la persona',
    isActive: true,
    roles: [
      { id: 'r-1', role: 'Inquilino', assignedAt: '2026-11-01T00:00:00.000Z', propertyId: 'p-1' },
      { id: 'r-2', role: 'Garante', assignedAt: '2026-11-01T00:00:00.000Z', guarantorForPersonId: 'pe-9' },
    ],
    documents: [
      {
        id: 'd-1',
        kind: 'DniFrente',
        fileId: 'f-1',
        sizeBytes: 2048,
        mimeType: 'application/pdf',
        uploadedAt: '2026-11-01T15:00:00.000Z',
      },
    ],
    createdAt: '2026-11-01T15:00:00.000Z',
    updatedAt: '2026-11-02T15:00:00.000Z',
    ...overrides,
  };
}

const score = {
  id: 's-1',
  guaranteeScore: 80,
  jobStabilityScore: 70,
  referencesScore: 60,
  paymentHistoryScore: 50,
  manualRating: 40,
  totalScore: '62.5',
  notes: 'Puntuación ficticia',
  scoredAt: '2026-11-01T15:00:00.000Z',
  scoredBy: { id: 'u9', firstName: 'Carla', lastName: 'Ejemplo' },
};

interface Opts {
  person?: () => unknown;
  score?: () => unknown;
  mutate?: (path: string, init: { method?: string }) => unknown;
  /** Recursos que la política de lectura le cierra al rol. */
  denied?: string[];
}

function mockApi(opts: Opts = {}) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method && init.method !== 'GET') {
      return Promise.resolve().then(() => (opts.mutate ? opts.mutate(path, init) : {}));
    }
    if (path === '/tenants/me/read-access') {
      const closed = opts.denied ?? [];
      return Promise.resolve({
        role: auth.role,
        resources: Object.fromEntries(
          ['persons.bankAccounts', 'persons.document', 'contracts.commission', 'renditions', 'reports.financial', 'invoices', 'audit'].map((r) => [r, !closed.includes(r)]),
        ),
      });
    }
    if (path === '/persons/pe-1') return Promise.resolve().then(opts.person ?? (() => person()));
    if (path === '/scoring/persons/pe-1') {
      return Promise.resolve().then(opts.score ?? (() => score));
    }
    if (path === '/persons/pe-1/consents') {
      return Promise.resolve({
        personId: 'pe-1',
        channels: [
          { channel: 'Email', status: 'OptIn', source: 'Manual', at: '2026-11-01T15:00:00.000Z', note: null, address: 'luis@prueba.test', history: [] },
          { channel: 'WhatsApp', status: null, source: null, at: null, note: null, address: null, history: [] },
        ],
      });
    }
    if (path === '/persons/pe-1/bank-accounts') return Promise.resolve([{ id: 'ba-1', currency: 'ARS', isDefault: true, alias: 'alias.prueba' }]);
    if (path.startsWith('/persons/pe-1/powers')) return Promise.resolve([]);
    if (path.startsWith('/contracts')) return Promise.resolve({ items: [] });
    if (path === '/properties/p-1') return Promise.resolve({ id: 'p-1', title: 'Depto de prueba', isActive: true, deletedAt: null });
    if (path === '/persons/pe-9') return Promise.resolve({ id: 'pe-9', firstName: 'Marta', lastName: 'Ficticia', isActive: true, deletedAt: null });
    if (path.startsWith('/properties?')) {
      return Promise.resolve({ items: [{ id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa' }] });
    }
    if (path.startsWith('/persons?')) {
      return Promise.resolve({ items: [{ id: 'pe-9', firstName: 'Marta', lastName: 'Ficticia' }] });
    }
    return Promise.resolve({});
  });
}

let queryClient: QueryClient;

async function renderPage() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <NextIntlClientProvider locale="es" messages={es}>
      <QueryClientProvider client={queryClient}>
        <ConfirmProvider>
          <PersonDetailPage />
        </ConfirmProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await screen.findByRole('heading', { name: 'Luis Inventado' });
  return userEvent.setup();
}

/** Responde en el diálogo de confirmación compartido. */
async function answerDialog(user: ReturnType<typeof userEvent.setup>, label: string) {
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: label }));
}

describe('PersonDetailPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
    invalidateReadAccess();
    auth.role = 'Admin';
  });
  afterEach(() => vi.unstubAllGlobals());

  it('muestra el consentimiento de mensajes con el enlace a los mensajes de la persona', async () => {
    mockApi();
    await renderPage();
    expect(await screen.findByRole('heading', { name: 'Consentimiento de mensajes' })).toBeInTheDocument();
    expect(await screen.findByText('Alta')).toBeInTheDocument();
    expect(screen.getByText('Sin registrar')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver mensajes' })).toHaveAttribute('href', '/es/mensajeria?personId=pe-1');
    expect(screen.getAllByRole('button', { name: 'Registrar alta' })).toHaveLength(2);
  });

  it('muestra los datos, roles con nombres resueltos y el documento', async () => {
    mockApi();
    await renderPage();
    expect(screen.getByText('20-00000000-1')).toBeInTheDocument();
    expect(screen.getByText('Monotributista')).toBeInTheDocument();
    expect(screen.getByText('Banco de Prueba')).toBeInTheDocument();
    expect(screen.getByText('alias.prueba')).toBeInTheDocument();
    expect(screen.getByText('Nota ficticia de la persona')).toBeInTheDocument();
    expect(await screen.findByText('Depto de prueba')).toBeInTheDocument();
    expect(await screen.findByText(/Marta Ficticia/)).toBeInTheDocument();
    expect(screen.getAllByText('DNI (frente)').some((el) => el.tagName !== 'OPTION')).toBe(true);
    expect(screen.getByText(/2,0 KB|2\.0 KB/)).toBeInTheDocument();
    expect(screen.getByText(/KB · .*2026/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a personas' }).getAttribute('href')).toBe(
      '/es/persons',
    );
  });

  it('CP-1739 — los nombres de los roles se resuelven también para lo eliminado, marcado por deletedAt', async () => {
    mockApi();
    const base = apiClient.getMockImplementation()!;
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (path === '/properties/p-1') {
        return Promise.resolve({ id: 'p-1', title: 'Depto de prueba', deletedAt: '2026-11-20T00:00:00.000Z' });
      }
      if (path === '/persons/pe-9') {
        return Promise.resolve({ id: 'pe-9', firstName: 'Marta', lastName: 'Ficticia', deletedAt: '2026-11-20T00:00:00.000Z' });
      }
      return base(path, init);
    });
    await renderPage();
    expect(await screen.findByText(/Depto de prueba \(eliminado\)/)).toBeInTheDocument();
    expect(await screen.findByText(/Marta Ficticia \(eliminado\)/)).toBeInTheDocument();
    const paths = apiClient.mock.calls.map((c) => String(c[0]));
    // Cada nombre se pide por su id (el detalle responde también por lo eliminado), sin listas con tope.
    expect(paths).toContain('/properties/p-1');
    expect(paths).toContain('/persons/pe-9');
    expect(paths.some((p) => p.includes('limit=100'))).toBe(false);
  });

  it('CP-1759 — una persona eliminada se ve con el aviso y en solo lectura', async () => {
    mockApi({ person: () => person({ isActive: false, deletedAt: '2026-11-20T15:00:00.000Z', deletedBy: { id: 'u9', name: 'Carla Ejemplo' } }) });
    await renderPage();
    expect(screen.getAllByRole('status').some((el) => /solo para consulta/.test(el.textContent ?? ''))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    expect(screen.getAllByText('DNI (frente)').some((el) => el.tagName !== 'OPTION')).toBe(true);
    expect(await screen.findByText('62.5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Puntuar|Editar puntuación/ })).not.toBeInTheDocument();
  });

  it.each(['Admin', 'Gerente'])('%s ve Editar, Eliminar y la puntuación', async (role) => {
    auth.role = role;
    mockApi();
    await renderPage();
    expect(screen.getAllByRole('button', { name: 'Editar' })[0]).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeInTheDocument();
    expect(await screen.findByText('62.5')).toBeInTheDocument();
    expect(screen.getByText(/Carla Ejemplo/)).toBeInTheDocument();
  });

  it('Ventas edita pero no elimina ni puntúa', async () => {
    auth.role = 'Ventas';
    mockApi();
    await renderPage();
    expect(screen.getAllByRole('button', { name: 'Editar' })[0]).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    expect(screen.queryByText('Puntuación total')).not.toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalledWith('/scoring/persons/pe-1');
  });

  it.each(['Lectura', 'Soporte'])('%s no ve ninguna acción', async (role) => {
    auth.role = role;
    mockApi();
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Subir documento' })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Quitar rol')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agregar rol' })).not.toBeInTheDocument();
  });

  it('elimina y vuelve al listado; cancelar oculta el aviso', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(await screen.findByText('¿Estás seguro de eliminar esta persona?')).toBeInTheDocument();
    await answerDialog(user, 'Cancelar');
    expect(apiClient).not.toHaveBeenCalledWith('/persons/pe-1', { method: 'DELETE' });
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/persons'));
  });

  it('CP-1481 — tras eliminar con éxito invalida la caché de personas', async () => {
    mockApi();
    const user = await renderPage();
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/persons'));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['persons'] });
  });

  it('CP-1481 — si eliminar falla muestra el error de la API y se queda en la pantalla', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(
          409,
          'ALGUN_CONFLICTO',
          'No se puede eliminar: la persona es parte de un contrato Activo.',
        );
      },
    });
    const user = await renderPage();
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    expect(await screen.findByRole('alert')).toHaveTextContent('la persona es parte de un contrato Activo');
    expect(push).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it('CP-1482 — el 409 por contratos abiertos muestra el texto localizado y enlaza cada contrato', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(409, 'PERSON_HAS_OPEN_CONTRACTS', 'No se puede eliminar...', {
          contracts: [{ id: 'c-7', status: 'Borrador', property: 'Depto Centro', startDate: '2026-01-01', endDate: '2028-01-01' }],
        });
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    expect(await screen.findByRole('alert')).toHaveTextContent('contratos abiertos (Activo, Vencido sin cerrar o Borrador)');
    const link = screen.getByRole('link', { name: /Depto Centro · Borrador/ });
    expect(link.getAttribute('href')).toBe('/es/contracts/c-7');
  });

  it('CP-1481 — un fallo sin respuesta de la API muestra el texto de respaldo', async () => {
    mockApi({
      mutate: () => {
        throw new Error('boom');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    await answerDialog(user, 'Eliminar');
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo eliminar la persona');
    expect(push).not.toHaveBeenCalled();
  });

  it('entra y sale del modo edición', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getAllByRole('button', { name: 'Editar' })[0]);
    expect(screen.getByText('Formulario de persona')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Editar persona' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar formulario' }));
    expect(screen.getByRole('heading', { name: 'Detalle de persona' })).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Editar' })[0]);
    await user.click(screen.getByRole('button', { name: 'Guardar formulario' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Detalle de persona' })).toBeInTheDocument(),
    );
  });

  it('una persona sin datos opcionales muestra los vacíos', async () => {
    mockApi({
      person: () =>
        person({
          email: undefined,
          phone: undefined,
          cuit: undefined,
          fiscalCondition: undefined,
          bankAccounts: [],
          notes: undefined,
          roles: [],
          documents: [],
        }),
      score: () => {
        throw new ApiRequestError(404, 'NF', 'sin puntuar');
      },
    });
    await renderPage();
    expect(screen.getByText('Sin roles asignados')).toBeInTheDocument();
    expect(screen.getByText('No hay documentos cargados')).toBeInTheDocument();
    expect(screen.queryByText('Datos fiscales / Datos bancarios')).not.toBeInTheDocument();
    expect(await screen.findByText('Sin puntuación')).toBeInTheDocument();
  });

  it('CP-2474 — la ficha no ofrece asignar Proveedor: manda al alta de proveedor, que crea su perfil', async () => {
    mockApi({ person: () => person({ roles: [], documents: [] }) });
    await renderPage();
    const options = within(screen.getByLabelText('Agregar rol')).getAllByRole('option').map((o) => o.textContent);
    expect(options).not.toContain('Proveedor');
    expect(options).toContain('Titular');
    expect(screen.getByRole('link', { name: 'Nuevo proveedor' })).toHaveAttribute('href', '/es/providers/new');
  });

  it('CP-2472 — quitar Proveedor siendo el único rol muestra la explicación y la ficha sigue viva', async () => {
    mockApi({
      person: () => person({ roles: [{ id: 'r-p', role: 'Proveedor', assignedAt: '2026-11-01T00:00:00.000Z' }], documents: [] }),
      mutate: () => {
        throw new ApiRequestError(409, 'LAST_ROLE_USE_PERSON_REMOVAL', 'x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Quitar rol/ }));
    await answerDialog(user, 'Quitar rol');
    expect(await screen.findByText(/Proveedor es el único rol de la persona/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Luis Inventado' })).toBeInTheDocument();
  });

  it('CP-2103 — agrega un rol de propiedad buscando la propiedad', async () => {
    mockApi({
      person: () => person({ roles: [], documents: [] }),
      mutate: (path) => ({ id: 'r-9', role: 'Propietario', assignedAt: '2026-11-01T00:00:00.000Z', path }),
    });
    const user = await renderPage();
    const add = screen.getByRole('button', { name: 'Agregar rol' });
    expect(add).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Agregar rol'), 'Propietario');
    // CP-2103: la propiedad se busca en el servidor, no se elige de una lista cortada en 100.
    await user.type(screen.getByLabelText(/^Propiedad vinculada/), 'Depto');
    await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));
    await user.click(screen.getByRole('button', { name: 'Agregar rol' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/persons/pe-1/roles',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ role: 'Propietario', propertyId: 'p-1' }),
        }),
      ),
    );
    await waitFor(() => expect(screen.queryByText('Sin roles asignados')).not.toBeInTheDocument());
  });

  it('CP-2103 — agrega un rol de garante buscando al titular', async () => {
    mockApi({ person: () => person({ roles: [], documents: [] }) });
    const user = await renderPage();
    await user.selectOptions(screen.getByLabelText('Agregar rol'), 'Garante');
    await user.type(screen.getByLabelText('Garante del titular'), 'Marta');
    await user.click(await screen.findByRole('button', { name: /Marta Ficticia/ }));
    // CP-2103: solo se ofrecen personas con el rol de titular, buscadas en el servidor.
    expect(apiClient.mock.calls.some(([path]) => String(path).includes('/persons?search=Marta') && String(path).includes('role=Propietario'))).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Agregar rol' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/persons/pe-1/roles',
        expect.objectContaining({ body: JSON.stringify({ role: 'Garante', guarantorForPersonId: 'pe-9' }) }),
      ),
    );
  });

  it('el error de la API al agregar un rol se muestra', async () => {
    mockApi({
      person: () => person({ roles: [], documents: [] }),
      mutate: () => {
        throw new ApiRequestError(400, 'X', 'Rol duplicado');
      },
    });
    const user = await renderPage();
    await user.selectOptions(screen.getByLabelText('Agregar rol'), 'Lead');
    await user.click(screen.getByRole('button', { name: 'Agregar rol' }));
    expect(await screen.findByText('Rol duplicado')).toBeInTheDocument();
  });

  it('CP-2169 — si no se puede leer el nombre de lo vinculado a un rol se avisa y se puede reintentar', async () => {
    let fail = true;
    mockApi();
    const base = apiClient.getMockImplementation()!;
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (fail && (path === '/properties/p-1' || path === '/persons/pe-9')) return Promise.reject(new Error('red'));
      return base(path, init);
    });
    const user = await renderPage();
    expect(await screen.findByText('No pudimos cargar algunos nombres.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Depto de prueba')).toBeInTheDocument();
    expect(await screen.findByText(/Marta Ficticia/)).toBeInTheDocument();
    expect(screen.queryByText('No pudimos cargar algunos nombres.')).not.toBeInTheDocument();
  });

  it('CP-2109 — agregar o quitar un rol que falla con un error que no es de la API avisa en lugar de callar', async () => {
    mockApi({
      mutate: () => {
        throw new Error('red caída');
      },
    });
    const user = await renderPage();
    await user.click(screen.getAllByTitle('Quitar rol')[0]);
    await answerDialog(user, 'Quitar rol');
    expect(await screen.findByRole('alert')).toHaveTextContent('red caída');
    expect(screen.getAllByTitle('Quitar rol')).toHaveLength(2);
  });

  it('quita un rol y muestra el error si falla', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getAllByTitle('Quitar rol')[0]);
    // Cancelar no llama a la API.
    await answerDialog(user, 'Cancelar');
    expect(apiClient).not.toHaveBeenCalledWith('/persons/pe-1/roles/r-1', { method: 'DELETE' });
    await user.click(screen.getAllByTitle('Quitar rol')[0]);
    expect(await screen.findByText('¿Quitar este rol de la persona?')).toBeInTheDocument();
    await answerDialog(user, 'Quitar rol');
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/persons/pe-1/roles/r-1', { method: 'DELETE' }),
    );
    await waitFor(() => expect(screen.getAllByTitle('Quitar rol')).toHaveLength(1));

    apiClient.mockImplementation((_p: string, init?: { method?: string }) =>
      init?.method ? Promise.reject(new ApiRequestError(400, 'X', 'No se pudo quitar')) : Promise.resolve({}),
    );
    await user.click(screen.getAllByTitle('Quitar rol')[0]);
    await answerDialog(user, 'Quitar rol');
    expect(await screen.findByText('No se pudo quitar')).toBeInTheDocument();
  });

  it('elimina un documento', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar documento' }));
    expect(await screen.findByText('¿Eliminar este documento?')).toBeInTheDocument();
    await answerDialog(user, 'Cancelar');
    expect(apiClient).not.toHaveBeenCalledWith('/persons/pe-1/documents/d-1', { method: 'DELETE' });
    await user.click(screen.getByRole('button', { name: 'Eliminar documento' }));
    await answerDialog(user, 'Eliminar documento');
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith('/persons/pe-1/documents/d-1', { method: 'DELETE' }),
    );
    expect(await screen.findByText('No hay documentos cargados')).toBeInTheDocument();
  });

  it('si eliminar un documento falla muestra el mensaje', async () => {
    mockApi({
      mutate: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Eliminar documento' }));
    await answerDialog(user, 'Eliminar documento');
    expect(await screen.findByText('Error al eliminar el documento')).toBeInTheDocument();
  });

  it('CP-2104 — sube un documento con el cliente de la API y muestra su tamaño y fecha', async () => {
    const created = {
      id: 'd-2',
      kind: 'ContratoFirmado',
      fileId: 'f-2',
      sizeBytes: 3 * 1024 * 1024,
      mimeType: 'application/pdf',
      uploadedAt: '2026-11-01T15:00:00.000Z',
    };
    mockApi({ mutate: () => created });
    await renderPage();
    const input = document.getElementById('doc-upload') as HTMLInputElement;
    const file = new File(['x'], 'contrato-prueba.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByText(/3,0 MB|3\.0 MB/);
    expect(screen.getAllByText('Contrato firmado').some((el) => el.tagName !== 'OPTION')).toBe(true);
    expect(screen.getByText(/3,0 MB|3\.0 MB/)).toBeInTheDocument();
    const call = apiClient.mock.calls.find(([path]) => path === '/persons/pe-1/documents');
    expect(call?.[1].method).toBe('POST');
    expect(call?.[1].body).toBeInstanceOf(FormData);
  });

  it('CP-2105 — los documentos muestran el tamaño y la fecha que devuelve la API, sin NaN ni guion', async () => {
    mockApi();
    await renderPage();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.getByText(/2,0 KB|2\.0 KB/)).toBeInTheDocument();
    expect(screen.getByText(/KB · \d{2}\/\d{2}\/2026/)).toBeInTheDocument();
  });

  it('CP-2105 — un documento sin tamaño guardado muestra un guion, no NaN', async () => {
    mockApi({
      person: () =>
        person({
          documents: [{ id: 'd-3', fileName: 'viejo.pdf', sizeBytes: null, mimeType: 'application/pdf', url: 'https://archivos.prueba.test/v.pdf', uploadedAt: '2026-11-01T15:00:00.000Z' }],
        }),
    });
    await renderPage();
    expect(screen.getByText(/^— · /)).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('un fallo al subir muestra el mensaje del servidor o el genérico', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(400, 'X', 'Archivo inválido');
      },
    });
    await renderPage();
    const input = document.getElementById('doc-upload') as HTMLInputElement;
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Archivo inválido')).toBeInTheDocument();

    apiClient.mockImplementation((_p: string, init?: { method?: string }) =>
      init?.method ? Promise.reject(new Error('caída')) : Promise.resolve({}),
    );
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Error al subir el documento')).toBeInTheDocument();
  });

  it('puntúa a una persona sin puntuación', async () => {
    let scored = false;
    mockApi({
      score: () => {
        if (!scored) throw new ApiRequestError(404, 'NF', 'sin puntuar');
        return score;
      },
      mutate: () => {
        scored = true;
        return {};
      },
    });
    const user = await renderPage();
    await user.click(await screen.findByRole('button', { name: 'Puntuar' }));
    fireEvent.change(screen.getByLabelText('Garantía'), { target: { value: '90' } });
    await user.type(screen.getByLabelText('Notas'), 'Buena');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/scoring/persons/pe-1',
        expect.objectContaining({ method: 'PUT' }),
      ),
    );
    expect(await screen.findByText('62.5')).toBeInTheDocument();
  });

  it('edita la puntuación, cancela y vuelve a los valores guardados', async () => {
    mockApi();
    const user = await renderPage();
    await screen.findByText('62.5');
    const edits = screen.getAllByRole('button', { name: 'Editar' });
    await user.click(edits[edits.length - 1]);
    fireEvent.change(screen.getByLabelText('Referencias'), { target: { value: '500' } });
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(await screen.findByText('62.5')).toBeInTheDocument();
  });

  it('el error al guardar la puntuación se muestra', async () => {
    mockApi({
      mutate: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await screen.findByText('62.5');
    const edits = screen.getAllByRole('button', { name: 'Editar' });
    await user.click(edits[edits.length - 1]);
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('No se pudo guardar la puntuación')).toBeInTheDocument();
  });

  it('CP-2106 — un error de carga que no es 404 no se lee como "no existe": ofrece reintentar y recupera la ficha', async () => {
    let calls = 0;
    mockApi({
      person: () => {
        calls += 1;
        if (calls === 1) throw new ApiRequestError(500, 'INTERNAL_ERROR', 'Falló el servidor');
        return person();
      },
    });
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <QueryClientProvider client={new QueryClient()}>
          <ConfirmProvider>
            <PersonDetailPage />
          </ConfirmProvider>
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('No pudimos cargar la información.')).toBeInTheDocument();
    expect(screen.queryByText('Persona no encontrada')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Luis Inventado' })).toBeInTheDocument();
  });

  it('CP-2106 — sin permiso para ver la persona muestra el aviso de permiso, no "no existe"', async () => {
    apiClient.mockImplementation(() => Promise.reject(new ApiRequestError(403, 'FORBIDDEN', 'Forbidden resource')));
    renderEs(<PersonDetailPage />);
    expect(await screen.findByText('Tu rol no tiene permiso para ver esto.')).toBeInTheDocument();
    expect(screen.queryByText('Persona no encontrada')).not.toBeInTheDocument();
  });

  it('una persona inexistente muestra el estado vacío con enlace', async () => {
    apiClient.mockImplementation(() => Promise.reject(new ApiRequestError(404, 'NF', 'no')));
    renderEs(<PersonDetailPage />);
    expect(await screen.findByText('Persona no encontrada')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a personas' }).getAttribute('href')).toBe(
      '/es/persons',
    );
  });

  it('muestra los datos de la parte y las secciones como pestañas', async () => {
    mockApi({ person: () => person({ personType: 'Juridica', dni: '30111222', address: 'Calle Ficticia 1', payoutMethod: 'Transferencia' }) });
    const user = await renderPage();
    expect(screen.getByText('Persona jurídica')).toBeInTheDocument();
    expect(screen.getByText('30111222')).toBeInTheDocument();
    expect(screen.getByText('Calle Ficticia 1')).toBeInTheDocument();

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Datos', 'Cuentas bancarias', 'Poderes', 'Contratos como locador']);
    expect(screen.getByRole('tab', { name: 'Datos' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('tab', { name: 'Cuentas bancarias' }));
    expect(screen.getByRole('tab', { name: 'Cuentas bancarias' })).toHaveAttribute('aria-selected', 'true');
    expect((await screen.findAllByText('alias.prueba')).length).toBeGreaterThan(0);
    expect(apiClient).toHaveBeenCalledWith('/persons/pe-1/bank-accounts');
    expect(screen.queryByText('Nota ficticia de la persona')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Poderes' }));
    expect(await screen.findByText('No otorgó poderes')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Contratos como locador' }));
    expect(await screen.findByText('No es locadora en ningún contrato')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Datos' }));
    expect(screen.getByText('Nota ficticia de la persona')).toBeInTheDocument();
  });
  it('sin acceso a las cuentas bancarias la pestaña muestra el aviso y no pide las cuentas', async () => {
    mockApi({ denied: ['persons.bankAccounts'] });
    const user = await renderPage();
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/tenants/me/read-access'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await user.click(screen.getByRole('tab', { name: 'Cuentas bancarias' }));
    expect(await screen.findByRole('note')).toHaveTextContent('Oculto por la política');
    expect(apiClient).not.toHaveBeenCalledWith('/persons/pe-1/bank-accounts');
  });

  it('CP-4310 — con el documento enmascarado por la política la ficha dice «Oculto por la política» en el CUIT y el DNI', async () => {
    mockApi({
      denied: ['persons.document'],
      person: () => person({ personType: 'Fisica', cuit: null, dni: null, address: 'Calle Ficticia 1' }),
    });
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('Oculto por la política').length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText('20-00000000-1')).not.toBeInTheDocument();
  });

  it('con acceso al documento y sin datos no inventa guiones', async () => {
    mockApi({ person: () => person({ cuit: null, dni: null, personType: 'Fisica' }) });
    await renderPage();
    expect(screen.queryByText('—')).not.toBeInTheDocument();
  });
});

describe('CP-3110: restaurar una persona desde su ficha', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('la ficha eliminada ofrece Restaurar; restaurada queda editable y muestra el resumen', async () => {
    let alive = false;
    mockApi({
      person: () =>
        alive
          ? person()
          : person({ isActive: false, deletedAt: '2026-11-20T15:00:00.000Z', deletedBy: { id: 'u9', name: 'Carla Ejemplo' } }),
      mutate: (path) => {
        if (path !== '/persons/pe-1/restore') return {};
        alive = true;
        return { personId: 'pe-1', leadsRestored: [{ id: 'l-1' }], leadsNotRestored: [], portalAccess: 'needs-invite' };
      },
    });
    const user = await renderPage();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restaurar Luis Inventado' }));
    await answerDialog(user, 'Restaurar');
    expect(await screen.findByText('Se restauró la persona.')).toBeInTheDocument();
    expect(screen.getByText('Volvió 1 interesado que se había eliminado con ella.')).toBeInTheDocument();
    expect(screen.getByText(/enviale una invitación nueva/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Editar' })[0]).toBeInTheDocument());
    expect(screen.queryByText(/solo para consulta/)).not.toBeInTheDocument();
  });

  it('una persona unida dice con quién y no ofrece restaurarla', async () => {
    mockApi({
      person: () =>
        person({ isActive: false, deletedAt: '2026-11-20T15:00:00.000Z', mergedInto: { id: 'pe-0', name: 'Luis Original' } }),
    });
    await renderPage();
    expect(screen.getByText('Se unió con Luis Original: no se restaura, sus datos están en esa ficha.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Restaurar/ })).not.toBeInTheDocument();
  });
});
