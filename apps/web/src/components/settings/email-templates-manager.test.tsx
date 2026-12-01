// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient, auth } = vi.hoisted(() => ({ apiClient: vi.fn(), auth: { role: 'Admin' } }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));

import { ApiRequestError } from '@/lib/api-client';
import { EmailTemplatesManager } from './email-templates-manager';

const tpl = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Plantilla ${id}`,
  subject: `Asunto ${id}`,
  body: '<p>Hola {{nombre}}</p>',
  variables: ['nombre'],
  isActive: true,
  ...over,
});

function page(items: unknown[], over: Record<string, unknown> = {}) {
  return { items, total: items.length, page: 1, limit: 20, totalPages: 1, ...over };
}

function mockApi(items: unknown[] = [tpl('a'), tpl('b', { isActive: false })], write?: (path: string, init: { method: string }) => unknown) {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method) return Promise.resolve().then(() => (write ? write(path, init as { method: string }) : {}));
    return Promise.resolve(page(items));
  });
}

describe('EmailTemplatesManager', () => {
  beforeEach(() => {
    apiClient.mockReset();
    auth.role = 'Admin';
  });

  it('CP-2181 — lista las plantillas con su estado y la acción de editar y eliminar', async () => {
    mockApi();
    renderEs(<EmailTemplatesManager />);
    expect(await screen.findByText('Plantilla a')).toBeInTheDocument();
    expect(screen.getByText('Asunto a')).toBeInTheDocument();
    expect(screen.getByText('Inactiva')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar la plantilla Plantilla a' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Eliminar la plantilla Plantilla a' })).toBeInTheDocument();
  });

  it('crea una plantilla detectando las variables y manda el cuerpo tal cual', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<EmailTemplatesManager />);
    await screen.findByText('Plantilla a');
    await user.click(screen.getByRole('button', { name: 'Nueva plantilla' }));
    await user.click(screen.getByRole('button', { name: 'Crear' }));
    expect(await screen.findByText('El nombre es obligatorio')).toBeInTheDocument();
    expect(screen.getByText('El asunto es obligatorio')).toBeInTheDocument();
    expect(screen.getByText('El cuerpo es obligatorio')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Nombre/), 'Bienvenida');
    await user.type(screen.getByLabelText(/^Asunto/), 'Hola {{{{nombre}}');
    await user.type(screen.getByLabelText(/^Cuerpo/), '<p>{{{{nombre}} en {{{{direccion}}</p>');
    expect(screen.getByLabelText('{{nombre}}')).toBeInTheDocument();
    await user.type(screen.getByLabelText('{{nombre}}'), 'Ana');
    expect(screen.getByTitle('Cuerpo renderizado').getAttribute('srcdoc')).toBe('<p>Ana en {{direccion}}</p>');
    await user.click(screen.getByRole('button', { name: 'Crear' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/email-templates', expect.objectContaining({ method: 'POST' })));
    const call = apiClient.mock.calls.find((c) => c[1]?.method === 'POST')!;
    expect(JSON.parse(call[1].body)).toEqual({
      name: 'Bienvenida',
      subject: 'Hola {{nombre}}',
      body: '<p>{{nombre}} en {{direccion}}</p>',
      variables: ['nombre', 'direccion'],
      isActive: true,
    });
    expect(await screen.findByText('Plantilla creada exitosamente')).toBeInTheDocument();
  });

  it('edita una plantilla y vuelve a cargar la lista', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<EmailTemplatesManager />);
    await user.click(await screen.findByRole('button', { name: 'Editar la plantilla Plantilla a' }));
    const name = screen.getByLabelText(/^Nombre/);
    expect(name).toHaveValue('Plantilla a');
    await user.clear(name);
    await user.type(name, 'Renombrada');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/email-templates/a', expect.objectContaining({ method: 'PATCH' })));
    expect(await screen.findByText('Plantilla actualizada exitosamente')).toBeInTheDocument();
    expect(apiClient.mock.calls.filter((c) => !c[1]?.method).length).toBeGreaterThan(1);
  });

  it('un nombre repetido o cualquier rechazo de la API se muestra en el formulario', async () => {
    mockApi([tpl('a')], () => {
      throw new ApiRequestError(400, 'TEMPLATE_NAME_EXISTS', 'dup', { params: { name: 'Plantilla a' } });
    });
    const user = userEvent.setup();
    renderEs(<EmailTemplatesManager />);
    await user.click(await screen.findByRole('button', { name: 'Editar la plantilla Plantilla a' }));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Ya existe una plantilla llamada «Plantilla a».')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeInTheDocument();
  });

  it('elimina solo si se confirma', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<EmailTemplatesManager />);
    await user.click(await screen.findByRole('button', { name: 'Eliminar la plantilla Plantilla a' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient.mock.calls.some((c) => c[1]?.method === 'DELETE')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Eliminar la plantilla Plantilla a' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar plantilla' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/email-templates/a', expect.objectContaining({ method: 'DELETE' })));
    expect(await screen.findByText('Plantilla eliminada')).toBeInTheDocument();
  });

  it('si falla la carga avisa y reintenta; no confunde con una lista vacía', async () => {
    let fail = true;
    apiClient.mockImplementation(() => (fail ? Promise.reject(new Error('x')) : Promise.resolve(page([tpl('a')]))));
    renderEs(<EmailTemplatesManager />);
    expect(await screen.findByText('No se pudieron cargar las plantillas de correo')).toBeInTheDocument();
    expect(screen.queryByText('No hay plantillas')).not.toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Plantilla a')).toBeInTheDocument();
  });

  it('sin plantillas ofrece crear la primera', async () => {
    mockApi([]);
    renderEs(<EmailTemplatesManager />);
    expect(await screen.findByText('No hay plantillas')).toBeInTheDocument();
    expect(screen.getByText('Creá tu primera plantilla de correo')).toBeInTheDocument();
  });

  it('pagina la lista y vuelve a la página anterior si se elimina la última de la página', async () => {
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method) return Promise.resolve({});
      const p = new URL(`http://x${path}`).searchParams.get('page');
      return Promise.resolve(p === '2' ? page([tpl('z')], { page: 2, total: 21, totalPages: 2 }) : page([tpl('a')], { total: 21, totalPages: 2 }));
    });
    const user = userEvent.setup();
    renderEs(<EmailTemplatesManager />);
    await screen.findByText('Plantilla a');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByText('Plantilla z')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Eliminar la plantilla Plantilla z' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eliminar plantilla' }));
    expect(await screen.findByText('Plantilla a')).toBeInTheDocument();
  });

  it('Ventas no administra: no hay botones de alta, edición ni baja', async () => {
    auth.role = 'Ventas';
    mockApi();
    renderEs(<EmailTemplatesManager />);
    await screen.findByText('Plantilla a');
    expect(screen.queryByRole('button', { name: 'Nueva plantilla' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Editar la plantilla/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Eliminar la plantilla/ })).not.toBeInTheDocument();
  });

  it('Marketing sí administra', async () => {
    auth.role = 'Marketing';
    mockApi();
    renderEs(<EmailTemplatesManager />);
    expect(await screen.findByRole('button', { name: 'Nueva plantilla' })).toBeInTheDocument();
  });
});
