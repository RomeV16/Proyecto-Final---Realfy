// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';
import { API_BASE_URL } from '@/lib/api-client';

const { apiClient, auth } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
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
  usePathname: () => '/es/tickets/t-1',
  useParams: () => ({ id: 't-1' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

import { ApiRequestError } from '@/lib/api-client';
import TicketDetailPage from './page';

class FakeObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() {
    this.cb([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

function ticket(overrides: Record<string, unknown> = {}) {
  return {
    id: 't-1',
    title: 'Pérdida de agua de prueba',
    description: 'Descripción ficticia del problema',
    status: 'Abierto',
    priority: 'Urgente',
    slaDeadline: '2026-11-20T15:30:00.000Z',
    createdAt: '2026-11-01T15:30:00.000Z',
    updatedAt: '2026-11-01T15:30:00.000Z',
    property: { id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa', city: 'Ciudad Prueba' },
    category: { id: 'c-1', name: 'Plomería' },
    createdBy: { id: 'u9', firstName: 'Carla', lastName: 'Ejemplo' },
    assignedTo: { id: 'u2', firstName: 'Pedro', lastName: 'Simulado' },
    provider: null,
    visibleToTenant: true,
    providerNotes: null,
    comments: [
      {
        id: 'cm-1',
        content: 'Primer comentario ficticio',
        createdAt: '2026-11-02T10:00:00.000Z',
        user: { id: 'u9', firstName: 'Carla', lastName: 'Ejemplo' },
        attachments: [{ id: 'a-1', url: 'https://archivos.prueba.test/a.png', thumbnailUrl: 'https://archivos.prueba.test/t.png' }],
      },
      {
        id: 'cm-3',
        content: 'Comentario abierto al inquilino',
        createdAt: '2026-11-05T12:00:00.000Z',
        user: { id: 'u2', firstName: 'Pedro', lastName: 'Simulado' },
        internalNote: false,
        attachments: [{ id: 'a-2', url: null, thumbnailUrl: null, fileId: 'f-9', thumbFileId: 't-9' }],
      },
      {
        id: 'cm-2',
        content: 'Comentario de inquilino',
        createdAt: '2026-11-03T10:00:00.000Z',
        person: { id: 'pe-1', firstName: 'Luis', lastName: 'Inventado' },
      },
    ],
    validTransitions: ['EnProgreso', 'Cancelado'],
    contractId: null,
    providerId: null,
    estimatedAmount: null,
    costAmount: null,
    costCurrency: null,
    costPayer: null,
    preauthorizedAmount: null,
    preauthorizedAt: null,
    preauthorizedChannel: null,
    imputedAt: null,
    quotes: [],
    ...overrides,
  };
}

const users = [
  { id: 'u2', firstName: 'Pedro', lastName: 'Simulado', role: 'Soporte' },
  { id: 'u3', firstName: 'Rita', lastName: 'Imaginada', role: 'Gerente' },
];

const providers = [
  { id: 'pv-1', firstName: 'Tomás', lastName: 'Plomero', providerProfile: { rubros: ['Plomería', 'Gas'] } },
  { id: 'pv-2', firstName: 'Elena', lastName: 'Electra', providerProfile: null },
];

interface Opts {
  ticket?: () => unknown;
  users?: () => unknown;
  providers?: () => unknown;
  mutate?: (path: string, init: { method?: string }) => unknown;
}

function mockApi(opts: Opts = {}) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method) {
      return Promise.resolve().then(() => (opts.mutate ? opts.mutate(path, init) : {}));
    }
    if (path === '/tickets/t-1') return Promise.resolve().then(opts.ticket ?? (() => ticket()));
    if (path === '/tickets/assignable-users') return Promise.resolve().then(opts.users ?? (() => users));
    if (path === '/providers/for-ticket/t-1') {
      return Promise.resolve().then(opts.providers ?? (() => providers));
    }
    if (path.startsWith('/providers?')) return Promise.resolve({ data: [] });
    if (path.startsWith('/persons?')) return Promise.resolve({ items: [] });
    if (path === '/tickets/t-1/provider-payments') return Promise.resolve({ items: [], total: '0.00', currency: null });
    return Promise.resolve({});
  });
}

async function renderPage() {
  renderEs(<TicketDetailPage />);
  await screen.findByRole('heading', { name: 'Pérdida de agua de prueba' });
  return userEvent.setup();
}

describe('TicketDetailPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('CP-3917 muestra la ficha, fechas formateadas y el enlace con prefijo de idioma, y las fotos anteriores y las cifradas por su camino', async () => {
    mockApi();
    await renderPage();
    expect(screen.getByText('Descripción ficticia del problema')).toBeInTheDocument();
    expect(screen.getByText('Depto de prueba · Calle Falsa · Ciudad Prueba')).toBeInTheDocument();
    expect(screen.getByText('Plomería')).toBeInTheDocument();
    expect(screen.getByText(/20\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByText(/01\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByText(/02\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByText('Primer comentario ficticio')).toBeInTheDocument();
    expect(screen.getByText('Luis Inventado')).toBeInTheDocument();
    // El adjunto anterior conserva su dirección; el cifrado se pide a la API, sin dirección del almacenamiento.
    const photos = screen.getAllByAltText('Foto adjunta');
    expect(photos[0].getAttribute('src')).toBe('https://archivos.prueba.test/t.png');
    expect(photos[1].getAttribute('src')).toBe(`${API_BASE_URL}/files/f-9?variant=thumb&disposition=inline`);
    expect(photos[1].closest('a')?.getAttribute('href')).toBe(`${API_BASE_URL}/files/f-9?disposition=inline`);
    expect(screen.getByRole('link', { name: 'Volver a tickets' }).getAttribute('href')).toBe(
      '/es/tickets',
    );
  });

  it.each(['Admin', 'Gerente', 'Soporte'])('%s gestiona el ticket', async (role) => {
    auth.role = role;
    mockApi();
    await renderPage();
    expect(await screen.findByRole('button', { name: 'Reasignar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'En progreso' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelado' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Escribí un comentario…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buscar proveedores compatibles' })).toBeInTheDocument();
  });

  it.each(['Lectura', 'Ventas', 'Liquidaciones'])('%s solo lee el ticket', async (role) => {
    auth.role = role;
    mockApi();
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Reasignar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'En progreso' })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Escribí un comentario…')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Buscar proveedores compatibles' })).not.toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalledWith('/tickets/assignable-users');
  });

  it('CP-1533 reasigna al elegir otro usuario asignable (sin el actual)', async () => {
    mockApi();
    const user = await renderPage();
    const option = await screen.findByRole('option', { name: /Rita Imaginada · Gerente/ });
    const select = option.closest('select')!;
    expect(screen.queryByRole('option', { name: /Pedro Simulado/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reasignar' })).toBeDisabled();
    await user.selectOptions(select, 'u3');
    await user.click(screen.getByRole('button', { name: 'Reasignar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets/t-1',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ assignedToUserId: 'u3' }) }),
      ),
    );
  });

  it('si reasignar falla muestra el mensaje de la API o el genérico', async () => {
    let fail: unknown = new ApiRequestError(400, 'X', 'No se puede reasignar');
    mockApi({
      mutate: () => {
        throw fail;
      },
    });
    const user = await renderPage();
    const rita = await screen.findByRole('option', { name: /Rita Imaginada/ });
    await user.selectOptions(rita.closest('select')!, 'u3');
    await user.click(screen.getByRole('button', { name: 'Reasignar' }));
    expect(await screen.findByText('No se puede reasignar')).toBeInTheDocument();
    fail = new Error('x');
    await user.click(screen.getByRole('button', { name: 'Reasignar' }));
    expect(await screen.findByText('Error al reasignar')).toBeInTheDocument();
  });

  it('sin usuarios asignables lo informa', async () => {
    mockApi({
      users: () => {
        throw new ApiRequestError(403, 'F', 'prohibido');
      },
    });
    await renderPage();
    expect(await screen.findByText('No se pudo cargar la lista de responsables.')).toBeInTheDocument();
  });

  it('sin usuarios asignables (lista vacía) lo informa', async () => {
    mockApi({ users: () => [] });
    await renderPage();
    expect(await screen.findByText('No hay usuarios para asignar')).toBeInTheDocument();
  });

  it('CP-1531 no ofrece como botón los estados que tienen su propio flujo', async () => {
    mockApi({
      ticket: () =>
        ticket({
          validTransitions: ['Asignado', 'ProveedorAsignado', 'PendienteAutorizacion', 'Presupuestado', 'Cancelado'],
        }),
    });
    await renderPage();
    expect(screen.getByRole('button', { name: 'Asignado' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelado' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Proveedor asignado' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pendiente de autorización' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Presupuestado' })).not.toBeInTheDocument();
    expect(screen.getByText(/se cambian desde las secciones Reparación y Proveedor/)).toBeInTheDocument();
  });

  it('tras aprobar un presupuesto, con proveedor, ofrece pasar a Proveedor asignado y a En progreso', async () => {
    mockApi({
      ticket: () =>
        ticket({
          status: 'PresupuestoAprobado',
          providerId: 'prov-1',
          provider: { id: 'prov-1', firstName: 'Carlos', lastName: 'Plomero' },
          validTransitions: ['ProveedorAsignado', 'EnProgreso', 'Cancelado'],
        }),
    });
    await renderPage();
    expect(screen.getByRole('button', { name: 'Proveedor asignado' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'En progreso' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelado' })).toBeInTheDocument();
  });

  it('con el proveedor en camino ofrece Trabajo realizado y volver a Proveedor asignado', async () => {
    mockApi({
      ticket: () =>
        ticket({
          status: 'ProveedorEnCamino',
          providerId: 'prov-1',
          provider: { id: 'prov-1', firstName: 'Carlos', lastName: 'Plomero' },
          validTransitions: ['TrabajoRealizado', 'ProveedorAsignado'],
        }),
    });
    await renderPage();
    expect(screen.getByRole('button', { name: 'Trabajo realizado' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Proveedor asignado' })).toBeInTheDocument();
  });

  it('un ticket sin proveedor ni estimado no ofrece Proveedor asignado ni Pendiente de autorización', async () => {
    mockApi({ ticket: () => ticket({ validTransitions: ['Asignado', 'ProveedorAsignado', 'PendienteAutorizacion'] }) });
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Proveedor asignado' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pendiente de autorización' })).not.toBeInTheDocument();
  });

  it('con un estimado cargado ofrece Pendiente de autorización', async () => {
    mockApi({ ticket: () => ticket({ estimatedAmount: '150000.00', validTransitions: ['Asignado', 'PendienteAutorizacion'] }) });
    await renderPage();
    expect(screen.getByRole('button', { name: 'Pendiente de autorización' })).toBeInTheDocument();
  });

  it('reasignar a un usuario dado de baja muestra el mensaje traducido del código', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(400, 'USER_INACTIVE', 'The user is not active and can not be assigned');
      },
    });
    const user = await renderPage();
    const option = await screen.findByRole('option', { name: /Rita Imaginada/ });
    await user.selectOptions(option.closest('select')!, 'u3');
    await user.click(screen.getByRole('button', { name: 'Reasignar' }));
    expect(await screen.findByText('El usuario elegido está dado de baja.')).toBeInTheDocument();
  });

  it('un comentario solo con foto se envía con el texto por defecto', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:vista-previa');
    URL.revokeObjectURL = vi.fn();
    mockApi();
    const user = await renderPage();
    await user.upload(screen.getByTestId('comment-photo-input'), new File(['x'], 'ok.png', { type: 'image/png' }));
    await user.click(await screen.findByRole('button', { name: 'Enviar' }));
    await waitFor(() => {
      const call = apiClient.mock.calls.find((c) => String(c[0]).endsWith('/comments'));
      expect((call![1].body as FormData).get('content')).toBe('Foto adjunta');
    });
  });

  it('si solo quedan estados guiados lo explica en vez de dejar la sección vacía', async () => {
    mockApi({ ticket: () => ticket({ validTransitions: ['ProveedorAsignado', 'Presupuestado'] }) });
    await renderPage();
    expect(screen.getByText(/se cambian desde las secciones Reparación y Proveedor/)).toBeInTheDocument();
    expect(screen.queryByText('Este ticket ya no admite cambios de estado.')).not.toBeInTheDocument();
  });

  it('CP-1532 una transición rechazada por precondición muestra el mensaje del código', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(409, 'TICKET_NEEDS_PROVIDER', 'mensaje crudo de la API');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'En progreso' }));
    expect(await screen.findByText('Primero hay que asignar un proveedor.')).toBeInTheDocument();
  });

  it('un 409 con código sin traducción muestra el mensaje de la API', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(409, 'OTRO_CODIGO', 'mensaje crudo de la API');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'En progreso' }));
    expect(await screen.findByText('mensaje crudo de la API')).toBeInTheDocument();
  });

  it('la tarjeta de proveedor se titula según haya o no proveedor', async () => {
    mockApi();
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Asignar proveedor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buscar proveedores compatibles' })).toBeInTheDocument();
  });

  it('CP-1535 con proveedor la tarjeta se titula "Proveedor asignado"', async () => {
    mockApi({ ticket: () => ticket({ provider: { id: 'pv-1', firstName: 'Tomás', lastName: 'Plomero' } }) });
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Proveedor asignado' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Asignar proveedor' })).not.toBeInTheDocument();
  });

  it('CP-1536 mientras reasigna el botón conserva un texto accesible', async () => {
    let release: (v: unknown) => void = () => {};
    mockApi({ mutate: () => new Promise((resolve) => (release = resolve)) });
    const user = await renderPage();
    const rita = await screen.findByRole('option', { name: /Rita Imaginada/ });
    await user.selectOptions(rita.closest('select')!, 'u3');
    await user.click(screen.getByRole('button', { name: 'Reasignar' }));
    expect(await screen.findByRole('button', { name: 'Reasignando el ticket…' })).toHaveAttribute('aria-busy', 'true');
    release({});
  });

  it('mientras cambia de estado el botón conserva un texto accesible', async () => {
    let release: (v: unknown) => void = () => {};
    mockApi({ mutate: () => new Promise((resolve) => (release = resolve)) });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'En progreso' }));
    expect(await screen.findByRole('button', { name: 'Cambiando el estado a En progreso…' })).toBeInTheDocument();
    release({});
  });

  it('CP-1534 adjunta una foto al comentario, con vista previa, y la envía como formulario', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:vista-previa');
    URL.revokeObjectURL = vi.fn();
    mockApi();
    const user = await renderPage();
    const file = new File(['x'], 'goteras.png', { type: 'image/png' });
    await user.upload(screen.getByTestId('comment-photo-input'), file);
    expect(await screen.findByAltText('Vista previa de la foto a adjuntar')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Escribí un comentario…'), 'Mirá la foto');
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => {
      const call = apiClient.mock.calls.find(
        (c) => c[0] === '/tickets/t-1/comments' && c[1]?.body instanceof FormData,
      );
      expect(call).toBeTruthy();
      const form = call![1].body as FormData;
      expect(form.get('content')).toBe('Mirá la foto');
      expect((form.get('file') as File).name).toBe('goteras.png');
    });
    await waitFor(() => expect(screen.queryByAltText('Vista previa de la foto a adjuntar')).not.toBeInTheDocument());
  });

  it('rechaza un archivo que no es imagen o pesa más de 10 MB y permite quitar la foto', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:vista-previa');
    URL.revokeObjectURL = vi.fn();
    mockApi();
    await renderPage();
    const user = userEvent.setup({ applyAccept: false });
    const input = screen.getByTestId('comment-photo-input');
    await user.upload(input, new File(['x'], 'foto.heic', { type: 'image/heic' }));
    expect(await screen.findByText('Solo se aceptan imágenes JPEG, PNG o WebP (una foto HEIC hay que convertirla antes).')).toBeInTheDocument();
    const big = new File(['x'], 'grande.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await user.upload(input, big);
    expect(await screen.findByText('La imagen supera los 10 MB.')).toBeInTheDocument();
    expect(screen.queryByAltText('Vista previa de la foto a adjuntar')).not.toBeInTheDocument();
    await user.upload(input, new File(['x'], 'ok.png', { type: 'image/png' }));
    await user.click(await screen.findByRole('button', { name: 'Quitar la foto' }));
    expect(screen.queryByAltText('Vista previa de la foto a adjuntar')).not.toBeInTheDocument();
  });

  it('aplica una transición de estado', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'En progreso' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets/t-1/transition',
        expect.objectContaining({ body: JSON.stringify({ status: 'EnProgreso' }) }),
      ),
    );
  });

  it('si la transición falla informa el error', async () => {
    mockApi({
      mutate: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Cancelado' }));
    expect(await screen.findByText('No se pudo cambiar el estado')).toBeInTheDocument();
  });

  it('un ticket sin transiciones lo indica y uno cerrado muestra su estado', async () => {
    mockApi({ ticket: () => ticket({ validTransitions: [], status: 'Cerrado', priority: 'Baja' }) });
    await renderPage();
    expect(screen.getByText('Este ticket ya no admite cambios de estado.')).toBeInTheDocument();
    expect(screen.getAllByText('Cerrado').length).toBeGreaterThan(0);
    expect(screen.getByText('Baja')).toBeInTheDocument();
  });

  it('busca y asigna un proveedor con notas', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Buscar proveedores compatibles' }));
    await screen.findByRole('option', { name: /Tomás Plomero · Plomería, Gas/ });
    const select = screen.getAllByRole('combobox').at(-1)!;
    expect(screen.getByRole('button', { name: 'Asignar proveedor' })).toBeDisabled();
    await user.selectOptions(select, 'pv-1');
    await user.type(screen.getByPlaceholderText('Notas sobre la asignación…'), '  Urgente  ');
    await user.click(screen.getByRole('button', { name: 'Asignar proveedor' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets/t-1/assign-provider',
        expect.objectContaining({
          body: JSON.stringify({ providerId: 'pv-1', providerNotes: 'Urgente' }),
        }),
      ),
    );
  });

  it('el error al asignar proveedor se muestra', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(400, 'X', 'Proveedor no disponible');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Buscar proveedores compatibles' }));
    await screen.findByRole('option', { name: /Elena Electra/ });
    await user.selectOptions(screen.getAllByRole('combobox').at(-1)!, 'pv-2');
    await user.click(screen.getByRole('button', { name: 'Asignar proveedor' }));
    expect(await screen.findByText('Proveedor no disponible')).toBeInTheDocument();
  });

  it('un fallo genérico al asignar proveedor muestra el mensaje por defecto', async () => {
    mockApi({
      mutate: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Buscar proveedores compatibles' }));
    await screen.findByRole('option', { name: /Elena Electra/ });
    await user.selectOptions(screen.getAllByRole('combobox').at(-1)!, 'pv-2');
    await user.click(screen.getByRole('button', { name: 'Asignar proveedor' }));
    expect(await screen.findByText('Error al asignar proveedor')).toBeInTheDocument();
  });

  it('sin proveedores compatibles lo informa, también si la búsqueda falla', async () => {
    mockApi({
      providers: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Buscar proveedores compatibles' }));
    expect(
      await screen.findByText('No hay proveedores disponibles para este ticket'),
    ).toBeInTheDocument();
  });

  it('con proveedor ya asignado muestra su ficha y notas', async () => {
    mockApi({
      ticket: () =>
        ticket({
          provider: { id: 'pv-1', firstName: 'Tomás', lastName: 'Plomero' },
          providerNotes: 'Llevar repuestos',
        }),
    });
    await renderPage();
    expect(screen.getByText('Tomás Plomero')).toBeInTheDocument();
    expect(screen.getByText('Llevar repuestos')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Buscar proveedores compatibles' })).not.toBeInTheDocument();
  });

  it('un rol de solo lectura sin proveedor ve "Sin asignar" en esa sección', async () => {
    auth.role = 'Lectura';
    mockApi({ ticket: () => ticket({ assignedTo: null }) });
    await renderPage();
    expect(screen.getAllByText('Sin asignar').length).toBeGreaterThan(0);
  });

  it('CP-1469: publica un comentario como nota interna por defecto', async () => {
    mockApi();
    const user = await renderPage();
    const send = screen.getByRole('button', { name: 'Enviar' });
    expect(send).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Nota interna/ })).toBeChecked();
    await user.type(screen.getByPlaceholderText('Escribí un comentario…'), '  Hola equipo  ');
    await user.click(send);
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets/t-1/comments',
        expect.objectContaining({ body: JSON.stringify({ content: 'Hola equipo', internalNote: true }) }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByPlaceholderText('Escribí un comentario…')).toHaveValue(''),
    );
  });

  it('CP-1534 el comentario con imagen viaja como formulario con la visibilidad elegida (visible e interna)', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:vista-previa');
    URL.revokeObjectURL = vi.fn();
    mockApi();
    const user = await renderPage();
    const send = async (visible: boolean, text: string) => {
      if (visible) await user.click(screen.getByRole('radio', { name: /Visible para el inquilino/ }));
      await user.upload(screen.getByTestId('comment-photo-input'), new File(['x'], 'foto.png', { type: 'image/png' }));
      await user.type(screen.getByPlaceholderText('Escribí un comentario…'), text);
      await user.click(screen.getByRole('button', { name: 'Enviar' }));
      await waitFor(() =>
        expect(
          apiClient.mock.calls.some((c) => c[1]?.body instanceof FormData && (c[1].body as FormData).get('content') === text),
        ).toBe(true),
      );
      return apiClient.mock.calls.find(
        (c) => c[1]?.body instanceof FormData && (c[1].body as FormData).get('content') === text,
      )![1].body as FormData;
    };
    expect((await send(true, 'Con foto visible')).get('internalNote')).toBe('false');
    expect((await send(false, 'Con foto interna')).get('internalNote')).toBe('true');
  });

  it('CP-1469: elegir visible para el inquilino manda internalNote falso', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('radio', { name: /Visible para el inquilino/ }));
    await user.type(screen.getByPlaceholderText('Escribí un comentario…'), 'Pasa el plomero');
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets/t-1/comments',
        expect.objectContaining({ body: JSON.stringify({ content: 'Pasa el plomero', internalNote: false }) }),
      ),
    );
  });

  it('CP-1469: en un ticket interno el comentario visible está desactivado y se manda como interno', async () => {
    mockApi({ ticket: () => ticket({ visibleToTenant: false }) });
    const user = await renderPage();
    expect(screen.getByText('Interno: el inquilino no lo ve en su portal.')).toBeInTheDocument();
    const visible = screen.getByRole('radio', { name: /Visible para el inquilino/ });
    expect(visible).toBeDisabled();
    expect(screen.getByText(/El ticket es interno: marcalo como visible/)).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Escribí un comentario…'), 'Nota');
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets/t-1/comments',
        expect.objectContaining({ body: JSON.stringify({ content: 'Nota', internalNote: true }) }),
      ),
    );
  });

  it('CP-1469: el personal marca el ticket como visible para el inquilino', async () => {
    mockApi({ ticket: () => ticket({ visibleToTenant: false }) });
    const user = await renderPage();
    await user.click(screen.getByRole('checkbox', { name: 'Visible para el inquilino' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/tickets/t-1',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ visibleToTenant: true }) }),
      ),
    );
  });

  it('CP-1469: si falla el cambio de visibilidad lo avisa', async () => {
    mockApi({
      ticket: () => ticket({ visibleToTenant: false }),
      mutate: () => {
        throw new Error('red caída');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('checkbox', { name: 'Visible para el inquilino' }));
    expect(await screen.findByText('No pudimos cambiar la visibilidad del ticket')).toBeInTheDocument();
  });

  it('CP-1469: cada comentario del personal indica su visibilidad', async () => {
    mockApi();
    await renderPage();
    // cm-1 es del personal sin marca (interna por defecto), cm-3 es del personal y visible;
    // cm-2 es del inquilino y no lleva insignia
    const list = screen.getByText('Primer comentario ficticio').closest('ul') as HTMLElement;
    expect(within(list).getAllByText('Nota interna')).toHaveLength(1);
    expect(within(list).getAllByText('Visible para el inquilino')).toHaveLength(1);
  });

  it('si el comentario falla muestra el error', async () => {
    let fail: unknown = new ApiRequestError(400, 'X', 'Comentario rechazado');
    mockApi({
      mutate: () => {
        throw fail;
      },
    });
    const user = await renderPage();
    await user.type(screen.getByPlaceholderText('Escribí un comentario…'), 'Hola');
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('Comentario rechazado')).toBeInTheDocument();
    fail = new Error('x');
    await user.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('Error al agregar comentario')).toBeInTheDocument();
  });

  it('un ticket mínimo muestra los valores por defecto', async () => {
    mockApi({
      ticket: () =>
        ticket({
          description: null,
          slaDeadline: null,
          property: null,
          category: null,
          createdBy: null,
          assignedTo: null,
          comments: [],
        }),
    });
    await renderPage();
    expect(screen.getByText('Sin categoría')).toBeInTheDocument();
    expect(screen.getByText('Sin actividad registrada')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('un ticket inexistente muestra el estado vacío con enlace', async () => {
    apiClient.mockImplementation((path: string) =>
      path === '/tickets/assignable-users' ? Promise.resolve([]) : Promise.reject(new ApiRequestError(404, 'NF', 'no')),
    );
    renderEs(<TicketDetailPage />);
    expect(await screen.findByText('Ticket no encontrado')).toBeInTheDocument();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/es/tickets');
  });
  it('si falla la carga ofrece reintentar en vez de decir que no existe', async () => {
    let fail = true;
    apiClient.mockImplementation((path: string) => {
      if (path === '/tickets/assignable-users') return Promise.resolve([]);
      if (path === '/tickets/t-1' && fail) return Promise.reject(new Error('red'));
      if (path === '/tickets/t-1') return Promise.resolve(ticket());
      return Promise.resolve({});
    });
    renderEs(<TicketDetailPage />);
    expect(await screen.findByText(/No pudimos cargar el ticket/)).toBeInTheDocument();
    expect(screen.queryByText('Ticket no encontrado')).not.toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Pérdida de agua de prueba' })).toBeInTheDocument();
  });

  it('el plazo se lee en palabras: cuánto falta o hace cuánto venció', async () => {
    mockApi({ ticket: () => ticket({ status: 'Abierto', slaDeadline: new Date(Date.now() - 105 * 86400000).toISOString() }) });
    await renderPage();
    expect(screen.getByText('Plazo de respuesta')).toBeInTheDocument();
    expect(screen.getByText('fuera de plazo hace 3 meses')).toBeInTheDocument();
  });

  it('un plazo que todavía no venció dice cuánto falta', async () => {
    mockApi({ ticket: () => ticket({ status: 'Abierto', slaDeadline: new Date(Date.now() + 3 * 86400000 + 60000).toISOString() }) });
    await renderPage();
    expect(screen.getByText('vence en 3 días')).toBeInTheDocument();
  });
});
