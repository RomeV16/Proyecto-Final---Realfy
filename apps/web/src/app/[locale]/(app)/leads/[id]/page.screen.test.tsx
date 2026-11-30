// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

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
  usePathname: () => '/es/leads/l-1',
  useParams: () => ({ id: 'l-1' }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

import { ApiRequestError } from '@/lib/api-client';
import LeadDetailPage from './page';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString();

function lead(overrides: Record<string, unknown> = {}) {
  return {
    id: 'l-1',
    tenantId: 't-1',
    personId: 'pe-1',
    pipelineId: 'pi-1',
    currentStageId: 'st-1',
    propertyId: 'p-1',
    property: { id: 'p-1', title: 'Depto de prueba' },
    notes: 'Prefiere planta baja',
    assignedToUserId: 'u2',
    source: 'WebInquiry',
    status: 'Contactado',
    budget: 150000,
    budgetCurrency: 'USD',
    lastContactAt: minutesAgo(5),
    createdAt: '2026-11-01T15:00:00.000Z',
    updatedAt: '2026-11-01T15:00:00.000Z',
    person: {
      id: 'pe-1',
      firstName: 'Luis',
      lastName: 'Inventado',
      email: 'luis@prueba.test',
      phone: '+54 11 5555-0000',
    },
    pipeline: { id: 'pi-1', name: 'Pipeline de prueba', type: 'Venta' },
    currentStage: { id: 'st-1', name: 'Primer contacto' },
    assignedToUser: { id: 'u2', firstName: 'Carla', lastName: 'Ejemplo', email: 'carla@prueba.test' },
    ...overrides,
  };
}

const interactions = [
  {
    id: 'i-1',
    type: 'Llamada',
    notes: 'Llamada ficticia',
    occurredAt: minutesAgo(90),
    user: { firstName: 'Carla', lastName: 'Ejemplo' },
  },
  { id: 'i-2', type: 'Nota', notes: null, occurredAt: '2026-01-05T12:00:00.000Z', user: null },
  { id: 'i-3', type: 'Email', notes: 'Reciente', occurredAt: minutesAgo(0), user: null },
  { id: 'i-4', type: 'Nota', notes: 'Hace días', occurredAt: minutesAgo(60 * 24 * 3), user: null },
];

const visits = [
  {
    id: 'v-1',
    scheduledAt: '2026-11-15T15:30:00.000Z',
    status: 'Completada',
    outcome: 'Interesado',
    notes: 'Visita ficticia',
    property: { id: 'p-1', title: 'Depto de prueba', street: 'Calle Falsa', number: '123', city: 'Ciudad Prueba' },
    user: { firstName: 'Carla', lastName: 'Ejemplo' },
  },
  {
    id: 'v-2',
    scheduledAt: '2026-12-01T15:30:00.000Z',
    status: 'Programada',
    property: { id: 'p-2', title: 'Solo título' },
  },
];

const templates = [
  {
    id: 'tp-1',
    name: 'Bienvenida prueba',
    subject: 'Hola {{nombre}}',
    body: '<p>Gracias {{nombreCompleto}} {{desconocida}}</p>',
    variables: ['nombre', 'desconocida'],
    isActive: true,
  },
];

interface Opts {
  lead?: () => unknown;
  interactions?: unknown[];
  interactionsTotal?: number;
  visits?: unknown[];
  mutate?: (path: string, init: { method?: string }) => unknown;
  templates?: () => unknown;
}

function mockApi(opts: Opts = {}) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method) {
      return Promise.resolve().then(() => (opts.mutate ? opts.mutate(path, init) : {}));
    }
    if (path === '/leads/l-1') return Promise.resolve().then(opts.lead ?? (() => lead()));
    if (path === '/leads/assignable-users') {
      return Promise.resolve([
        { id: 'u2', firstName: 'Carla', lastName: 'Ejemplo', role: 'Ventas' },
        { id: 'u9', firstName: 'Rita', lastName: 'Imaginada', role: 'Lectura' },
      ]);
    }
    if (path.startsWith('/leads/l-1/interactions')) {
      const items = opts.interactions ?? interactions;
      if (path.includes('page=2')) return Promise.resolve({ items: [{ id: 'i-9', type: 'Nota', notes: 'Página dos', occurredAt: minutesAgo(5000), user: null }], total: opts.interactionsTotal });
      return Promise.resolve({ items, total: opts.interactionsTotal ?? items.length });
    }
    if (path.startsWith('/leads/l-1/visits')) {
      return Promise.resolve({ items: opts.visits ?? visits });
    }
    if (path.startsWith('/email-templates')) {
      return Promise.resolve().then(opts.templates ?? (() => ({ items: templates })));
    }
    return Promise.resolve({});
  });
}

const norm = (s: string | null) => (s ?? '').replaceAll(' ', ' ');

async function renderPage() {
  renderEs(<LeadDetailPage />);
  await screen.findByRole('heading', { name: 'Luis Inventado' });
  return userEvent.setup();
}

describe('LeadDetailPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });
  afterEach(() => vi.restoreAllMocks());

  it('muestra la ficha con presupuesto, asignado y enlace con prefijo de idioma', async () => {
    mockApi();
    await renderPage();
    expect(norm(document.body.textContent)).toContain('US$ 150.000');
    expect(screen.getByText('Web')).toBeInTheDocument();
    expect(screen.getByText('Carla Ejemplo')).toBeInTheDocument();
    expect(screen.getByText('hace 5 minutos')).toBeInTheDocument();
    expect(screen.getByText('luis@prueba.test')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a Interesados' }).getAttribute('href')).toBe('/es/leads');
  });

  it('CP-2184 — la ficha muestra la propiedad de interés con su enlace y las notas', async () => {
    mockApi();
    await renderPage();
    expect(screen.getByRole('link', { name: 'Depto de prueba' }).getAttribute('href')).toBe('/es/properties/p-1');
    expect(screen.getByText('Prefiere planta baja')).toBeInTheDocument();
  });

  it('el timeline fusiona interacciones y visitas con fechas formateadas', async () => {
    mockApi();
    await renderPage();
    expect(screen.getByText('Llamada ficticia')).toBeInTheDocument();
    expect(screen.getByText('hace 1 hora')).toBeInTheDocument();
    expect(screen.getByText('hace 3 días')).toBeInTheDocument();
    expect(screen.getByText('recién')).toBeInTheDocument();
    expect(screen.getByText('05/01/2026')).toBeInTheDocument();
    expect(screen.getAllByText(/15\/11\/2026/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Calle Falsa 123 Ciudad Prueba/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Solo título').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Resultado: Interesado/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Registrado por: Carla Ejemplo/).length).toBeGreaterThan(0);
  });

  it.each(['Admin', 'Gerente', 'Ventas'])('%s ve las acciones', async (role) => {
    auth.role = role;
    mockApi();
    await renderPage();
    expect(screen.getByRole('button', { name: /Registrar interacción/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Agendar visita/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar WhatsApp/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar correo/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Actualizar visita' }).length).toBe(2);
  });

  it('CP-1759 — un interesado eliminado se ve con el aviso, su historia y sin acciones; la propiedad eliminada sale marcada', async () => {
    mockApi({
      lead: () =>
        lead({
          deletedAt: '2026-11-20T15:00:00.000Z',
          deletedBy: { id: 'u9', name: 'Carla Ejemplo' },
          property: { id: 'p-1', title: 'Casa de interés', deletedAt: '2026-11-19T15:00:00.000Z' },
        }),
    });
    await renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('se muestra solo para consulta');
    expect(screen.getByRole('status')).toHaveTextContent('por Carla Ejemplo');
    expect(screen.getByText('Llamada ficticia')).toBeInTheDocument();
    expect(screen.getByText('Casa de interés (eliminado)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Registrar interacción/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actualizar visita' })).not.toBeInTheDocument();
  });

  it.each(['Lectura', 'Soporte', 'Liquidaciones'])('%s no ve ninguna acción', async (role) => {
    auth.role = role;
    mockApi();
    await renderPage();
    expect(screen.queryByRole('button', { name: /Registrar interacción/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agendar visita/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Enviar correo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actualizar visita' })).not.toBeInTheDocument();
  });

  it('abre WhatsApp con el teléfono limpio', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar WhatsApp/ }));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/wa\.me\/541155550000\?text=Hola%20/), '_blank');
  });

  it('registra una interacción', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Registrar interacción/ }));
    await user.selectOptions(screen.getByRole('combobox'), 'Email');
    await user.type(screen.getByPlaceholderText('Detalles de la interacción…'), 'Nota nueva');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/leads/l-1/interactions',
        expect.objectContaining({ body: JSON.stringify({ type: 'Email', notes: 'Nota nueva' }) }),
      ),
    );
    expect(await screen.findByText('Interacción registrada')).toBeInTheDocument();
  });

  it('cancelar cierra el modal de interacción', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Registrar interacción/ }));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByPlaceholderText('Detalles de la interacción...')).not.toBeInTheDocument();
  });

  it('un error al registrar la interacción se muestra y se descarta', async () => {
    mockApi({
      mutate: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Registrar interacción/ }));
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Error al registrar interacción/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByText(/Error al registrar interacción/)).not.toBeInTheDocument();
  });

  it('agenda una visita', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Agendar visita/ }));
    const save = screen.getByRole('button', { name: 'Guardar' });
    expect(save).toBeDisabled();
    const dt = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(dt, { target: { value: '2026-12-10T10:00' } });
    await user.type(screen.getByPlaceholderText('Notas sobre la visita…'), 'Traer llaves');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/leads/l-1/visits',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText('Visita agendada')).toBeInTheDocument();
  });

  it('un error al agendar la visita muestra el mensaje de la API', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(400, 'X', 'Fecha inválida');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Agendar visita/ }));
    fireEvent.change(document.querySelector('input[type="datetime-local"]')!, {
      target: { value: '2026-12-10T10:00' },
    });
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Fecha inválida/)).toBeInTheDocument();
  });

  it('actualiza una visita completada con resultado', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getAllByRole('button', { name: 'Actualizar visita' })[0]);
    const combos = screen.getAllByRole('combobox');
    expect(combos).toHaveLength(2);
    await user.selectOptions(combos[1], 'Oferta');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/leads/l-1/visits/v-1',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ status: 'Completada', outcome: 'Oferta' }),
        }),
      ),
    );
    expect(await screen.findByText('Visita actualizada')).toBeInTheDocument();
  });

  it('cambiar el estado a Cancelada oculta el resultado; un fallo se informa', async () => {
    mockApi({
      mutate: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getAllByRole('button', { name: 'Actualizar visita' })[1]);
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'Cancelada');
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Error al actualizar visita/)).toBeInTheDocument();
  });

  it('CP-2210 — envía un email con plantilla y vista previa del cuerpo en un marco aislado', async () => {
    mockApi();
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar correo/ }));
    const select = await screen.findByRole('combobox');
    await screen.findByRole('option', { name: 'Bienvenida prueba' });
    expect(screen.getAllByRole('button', { name: 'Enviar correo' }).at(-1)!).toBeDisabled();
    await user.selectOptions(select, 'tp-1');
    expect(screen.getByText('Hola Luis')).toBeInTheDocument();
    // El cuerpo es HTML de la plantilla: va en un marco aislado, sin scripts.
    const frame = screen.getByTitle('Cuerpo:');
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toContain('Gracias Luis Inventado');
    expect(screen.getByText(/nombre: Luis/)).toBeInTheDocument();
    expect(screen.getByText(/desconocida: \{\{desconocida\}\}/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Enviar correo' }).at(-1)!);
    await waitFor(() =>
      expect(apiClient).toHaveBeenCalledWith(
        '/leads/l-1/send-email',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(await screen.findByText('Correo enviado')).toBeInTheDocument();
  });

  it('si el servicio de email no está configurado lo informa', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(400, 'EMAIL_NOT_CONFIGURED', 'x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar correo/ }));
    await screen.findByRole('option', { name: 'Bienvenida prueba' });
    await user.selectOptions(screen.getByRole('combobox'), 'tp-1');
    await user.click(screen.getAllByRole('button', { name: 'Enviar correo' }).at(-1)!);
    expect(await screen.findByText(/no está configurado/)).toBeInTheDocument();
    // El diálogo sigue abierto con lo elegido, para reintentar cuando se configure.
    expect(screen.getByRole('combobox')).toHaveValue('tp-1');
  });

  it('CP-2182 — con el envío apagado en el servidor dice que el correo no se envió y no lo da por enviado', async () => {
    mockApi({
      mutate: () => {
        throw new ApiRequestError(409, 'MESSAGING_OFF', 'x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar correo/ }));
    await screen.findByRole('option', { name: 'Bienvenida prueba' });
    await user.selectOptions(screen.getByRole('combobox'), 'tp-1');
    await user.click(screen.getAllByRole('button', { name: 'Enviar correo' }).at(-1)!);
    expect(await screen.findByText('El envío de mensajes está apagado en este servidor: el correo no se envió.')).toBeInTheDocument();
    expect(screen.queryByText('Correo enviado')).not.toBeInTheDocument();
  });

  it('sin plantillas activas lo dice y lleva a administrarlas a quien puede', async () => {
    mockApi({ templates: () => ({ items: [] }) });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar correo/ }));
    expect(await screen.findByText(/No hay plantillas de correo activas para enviar/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Administrar plantillas' }).getAttribute('href')).toBe('/es/configuracion/plantillas-de-correo');
  });

  it('Ventas ve que faltan plantillas pero no el enlace para administrarlas', async () => {
    auth.role = 'Ventas';
    mockApi({ templates: () => ({ items: [] }) });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar correo/ }));
    expect(await screen.findByText(/No hay plantillas de correo activas para enviar/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Administrar plantillas' })).not.toBeInTheDocument();
  });

  it('otro fallo al enviar el email muestra el error genérico', async () => {
    mockApi({
      mutate: () => {
        throw new Error('x');
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar correo/ }));
    await screen.findByRole('option', { name: 'Bienvenida prueba' });
    await user.selectOptions(screen.getByRole('combobox'), 'tp-1');
    await user.click(screen.getAllByRole('button', { name: 'Enviar correo' }).at(-1)!);
    expect(await screen.findByText('No se pudo enviar el correo')).toBeInTheDocument();
  });

  it('si fallan las plantillas lo avisa con un reintento y no confunde con que no hay', async () => {
    let fail = true;
    mockApi({
      templates: () => {
        if (fail) throw new Error('x');
        return { items: templates };
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Enviar correo/ }));
    expect(await screen.findByText('No se pudieron cargar las plantillas de correo.')).toBeInTheDocument();
    expect(screen.queryByText(/No hay plantillas de correo activas/)).not.toBeInTheDocument();
    expect(within(screen.getByRole('combobox')).getAllByRole('option')).toHaveLength(1);
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('option', { name: 'Bienvenida prueba' })).toBeInTheDocument();
  });

  it('un lead sin datos opcionales ni historial muestra los vacíos', async () => {
    mockApi({
      lead: () =>
        lead({
          budget: null,
          assignedToUser: null,
          lastContactAt: null,
          person: { id: 'pe-1', firstName: 'Luis', lastName: 'Inventado', email: null, phone: null },
        }),
      interactions: [],
      visits: [],
    });
    await renderPage();
    expect(screen.getByText('No hay interacciones registradas')).toBeInTheDocument();
    expect(screen.getByText('No hay visitas agendadas')).toBeInTheDocument();
    expect(screen.queryByText('Presupuesto')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Enviar WhatsApp/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Enviar correo/ })).not.toBeInTheDocument();
  });

  it('un lead inexistente muestra el estado vacío con enlace', async () => {
    apiClient.mockImplementation(() => Promise.reject(new ApiRequestError(404, 'NF', 'no')));
    renderEs(<LeadDetailPage />);
    expect(await screen.findByText('Interesado no encontrado')).toBeInTheDocument();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/es/leads');
  });

  it('un error de carga distinto de 404 no dice que no existe: avisa y reintenta', async () => {
    let fail = true;
    apiClient.mockImplementation((path: string) => {
      if (fail) return Promise.reject(new Error('Servidor caído'));
      if (path === '/leads/l-1') return Promise.resolve(lead());
      return Promise.resolve({ items: [], total: 0 });
    });
    renderEs(<LeadDetailPage />);
    expect(await screen.findByText(/No pudimos cargar el interesado/)).toBeInTheDocument();
    expect(screen.queryByText('Interesado no encontrado')).not.toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { name: 'Luis Inventado' })).toBeInTheDocument();
  });

  describe('edición, reasignación y cierre desde la ficha', () => {
    it('CP-2190 — edita los datos del interesado y manda el presupuesto como texto decimal', async () => {
      mockApi();
      const user = await renderPage();
      await user.click(screen.getByRole('button', { name: 'Editar datos' }));
      const budget = await screen.findByLabelText('Presupuesto');
      expect(budget).toHaveValue('150000');
      await user.clear(budget);
      await user.type(budget, '99000,50');
      await user.clear(screen.getByLabelText('Notas'));
      await user.type(screen.getByLabelText('Notas'), 'Cambió de idea');
      await user.click(screen.getByRole('button', { name: 'Cambiar propiedad' }));
      await user.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/leads/l-1', expect.objectContaining({ method: 'PATCH' })));
      const call = apiClient.mock.calls.find((c) => c[0] === '/leads/l-1' && c[1]?.method === 'PATCH')!;
      expect(JSON.parse(call[1].body)).toEqual({
        notes: 'Cambió de idea',
        budget: '99000.50',
        budgetCurrency: 'USD',
        propertyId: null,
        source: 'WebInquiry',
      });
    });

    it('un presupuesto inválido no se envía', async () => {
      mockApi();
      const user = await renderPage();
      await user.click(screen.getByRole('button', { name: 'Editar datos' }));
      const budget = await screen.findByLabelText('Presupuesto');
      await user.clear(budget);
      await user.type(budget, 'abc');
      await user.click(screen.getByRole('button', { name: 'Guardar' }));
      expect(await screen.findByText(/El presupuesto tiene que ser un importe mayor a cero/)).toBeInTheDocument();
      expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
    });

    it('reasigna con la lista de usuarios asignables', async () => {
      mockApi();
      const user = await renderPage();
      await user.click(screen.getByRole('button', { name: 'Reasignar' }));
      await screen.findByRole('heading', { name: 'Reasignar interesado' });
      const select = screen.getAllByRole('combobox').at(-1)!;
      expect(within(select).queryByRole('option', { name: /Rita Imaginada/ })).not.toBeInTheDocument();
      await user.selectOptions(select, 'u2');
      await user.click(screen.getByRole('button', { name: 'Confirmar' }));
      await waitFor(() =>
        expect(apiClient).toHaveBeenCalledWith('/leads/l-1/assign', expect.objectContaining({ body: JSON.stringify({ assignedToUserId: 'u2' }) })),
      );
    });

    it('un interesado de un embudo de venta se propone como comprador y se convierte', async () => {
      mockApi();
      const user = await renderPage();
      await user.click(screen.getByRole('button', { name: 'Convertir' }));
      await screen.findByRole('heading', { name: 'Convertir interesado' });
      expect(screen.getByLabelText('Comprador')).toBeChecked();
      await user.click(screen.getAllByRole('button', { name: 'Convertir' }).at(-1)!);
      await waitFor(() =>
        expect(apiClient).toHaveBeenCalledWith('/leads/l-1/convert', expect.objectContaining({ body: JSON.stringify({ targetRole: 'Comprador' }) })),
      );
    });

    it('marca como perdido con el motivo y refresca la ficha', async () => {
      mockApi();
      const user = await renderPage();
      const before = apiClient.mock.calls.filter((c) => c[0] === '/leads/l-1' && !c[1]).length;
      await user.click(screen.getByRole('button', { name: 'Marcar como perdido' }));
      await user.type(await screen.findByPlaceholderText('Explicá el motivo…'), 'Eligió otra');
      await user.click(screen.getAllByRole('button', { name: 'Marcar como perdido' }).at(-1)!);
      await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/leads/l-1/lose', expect.anything()));
      await waitFor(() => expect(apiClient.mock.calls.filter((c) => c[0] === '/leads/l-1' && !c[1]).length).toBeGreaterThan(before));
    });

    it('CP-2230 — un interesado eliminado se abre pero no ofrece editar, reasignar, convertir, perder ni cargar nada', async () => {
    mockApi({ lead: () => lead({ deletedAt: '2026-11-29T10:00:00.000Z' }) });
    await renderPage();
    for (const name of [/Editar datos/, /Reasignar/, /Convertir/, /Marcar como perdido/, /Registrar interacción/, /Agendar visita/, /Enviar correo/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Actualizar visita' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Luis Inventado' })).toBeInTheDocument();
  });

  it('un interesado convertido o perdido no ofrece reasignar, convertir ni perder; muestra el motivo', async () => {
      mockApi({ lead: () => lead({ status: 'Perdido', lostReason: 'Compró en otra inmobiliaria' }) });
      await renderPage();
      expect(screen.queryByRole('button', { name: 'Reasignar' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Convertir' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Marcar como perdido' })).not.toBeInTheDocument();
      expect(screen.getByText('Compró en otra inmobiliaria')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Editar datos' })).toBeInTheDocument();
    });

    it.each(['Lectura', 'Soporte'])('%s no ve editar, reasignar ni cerrar', async (role) => {
      auth.role = role;
      mockApi();
      await renderPage();
      for (const name of ['Editar datos', 'Reasignar', 'Convertir', 'Marcar como perdido']) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
    });

    it('si falla la lista de responsables lo avisa en la ficha', async () => {
      apiClient.mockImplementation((path: string) => {
        if (path === '/leads/assignable-users') return Promise.reject(new Error('x'));
        if (path === '/leads/l-1') return Promise.resolve(lead());
        return Promise.resolve({ items: [], total: 0 });
      });
      const user = await renderPage();
      await user.click(screen.getByRole('button', { name: 'Reasignar' }));
      expect(await screen.findByText('No se pudo cargar la lista de responsables.')).toBeInTheDocument();
    });
  });

  it('CP-2212 — con más de 50 interacciones ofrece ver más y las agrega', async () => {
    mockApi({ interactionsTotal: 60 });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: /Ver más interacciones \(4 de 60\)/ }));
    expect(await screen.findByText('Página dos')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledWith(expect.stringContaining('/interactions?limit=50&page=2'));
  });
});

describe('CP-3112: restaurar un interesado desde su ficha', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Ventas';
  });

  it('Ventas lo restaura y la ficha vuelve a ofrecer editar', async () => {
    let alive = false;
    mockApi({
      lead: () => (alive ? lead() : lead({ deletedAt: '2026-11-29T10:00:00.000Z' })),
      mutate: (path: string) => {
        if (path !== '/leads/l-1/restore') return {};
        alive = true;
        return { leadId: 'l-1', stageChanged: true };
      },
    });
    const user = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Restaurar Luis Inventado' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
    expect(await screen.findByText('Se restauró el interesado.')).toBeInTheDocument();
    expect(screen.getByText('Su etapa ya no existe: pasó a la etapa por defecto del embudo.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Editar datos/ })).toBeInTheDocument());
  });

  it('con la persona eliminada no ofrece restaurar: enlaza a la persona', async () => {
    mockApi({
      lead: () =>
        lead({
          deletedAt: '2026-11-29T10:00:00.000Z',
          person: { id: 'pe-1', firstName: 'Luis', lastName: 'Inventado', deletedAt: '2026-11-29T10:00:00.000Z' },
        }),
    });
    await renderPage();
    expect(screen.queryByRole('button', { name: /^Restaurar/ })).not.toBeInTheDocument();
    expect(screen.getByText(/restaurá primero a Luis Inventado/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir la ficha de la persona' }).getAttribute('href')).toContain('/persons/pe-1');
  });
});
