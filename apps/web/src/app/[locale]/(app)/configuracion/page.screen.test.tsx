// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient, auth, failure } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { user: { id: 'u1', role: 'Admin', firstName: 'Ana', lastName: 'Prueba' } },
  failure: { error: null as Error | null },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) =>
    failure.error ? Promise.reject(failure.error) : apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: auth.user, isLoading: false }),
  useOptionalAuth: () => ({ user: auth.user }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/configuracion',
}));

import ConfiguracionPage from './page';

function setRole(role: string) {
  auth.user = { id: 'u1', role, firstName: 'Ana', lastName: 'Prueba' };
}

const tenant = {
  id: 'tn1',
  name: 'Inmobiliaria Prueba',
  cuit: '30-00000000-0',
  province: 'CABA',
  brandPrimary: '#112233',
  brandSecondary: '#445566',
  logoUrl: 'https://ejemplo.invalid/logo.png',
  slug: 'inmobiliaria-prueba',
  licenseNumber: 'Mat. 0000',
  address: 'Calle Ficticia 123, Ciudad Demo',
};

function mockApi() {
  apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) => {
    if (path === '/tenants/me') return Promise.resolve(tenant);
    if (path === '/tenants/me/read-access') return Promise.resolve({ role: auth.user.role, resources: { audit: true } });
    if (init?.method === 'PATCH') {
      return Promise.resolve({ ...tenant, ...JSON.parse(init.body ?? '{}') });
    }
    return Promise.resolve({});
  });
}

const EDIT_LINKS = [
  ['Configurar etapas', '/es/configuracion/pipeline'],
  ['Configurar facturación', '/es/configuracion/fiscal'],
  ['Configurar puntuación', '/es/configuracion/scoring'],
  ['Ver y cargar índices', '/es/configuracion/indices'],
  ['Gestionar plantillas', '/es/configuracion/plantillas'],
] as const;

describe('ConfiguracionPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    failure.error = null;
    setRole('Admin');
  });

  it.each(['Admin', 'Gerente'])('%s ve los accesos a configuración con prefijo de idioma', async (role) => {
    setRole(role);
    mockApi();
    renderEs(<ConfiguracionPage />);
    await screen.findByRole('heading', { name: 'Configuración' });
    for (const [label, href] of EDIT_LINKS) {
      expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe(href);
    }
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeInTheDocument();
  });

  it.each([
    ['Admin', true],
    ['Gerente', true],
    ['Ventas', false],
    ['Lectura', false],
  ])('%s: acceso a Usuarios = %s', async (role, visible) => {
    setRole(role as string);
    mockApi();
    renderEs(<ConfiguracionPage />);
    await screen.findByRole('heading', { name: 'Configuración' });
    const link = screen.queryByRole('link', { name: 'Gestionar usuarios' });
    expect(Boolean(link)).toBe(visible);
    if (link) expect(link.getAttribute('href')).toBe('/es/configuracion/usuarios');
  });

  it.each([
    ['Admin', true],
    ['Gerente', true],
    ['Liquidaciones', false],
    ['Ventas', false],
  ])('%s: acceso a Mensajería = %s', async (role, visible) => {
    setRole(role as string);
    mockApi();
    renderEs(<ConfiguracionPage />);
    await screen.findByRole('heading', { name: 'Configuración' });
    const link = screen.queryByRole('link', { name: 'Ver mensajería' });
    expect(Boolean(link)).toBe(visible);
    if (link) expect(link.getAttribute('href')).toBe('/es/configuracion/mensajeria');
  });

  it.each(['Ventas', 'Liquidaciones', 'Soporte', 'Lectura'])(
    '%s ve el formulario de solo lectura',
    async (role) => {
      setRole(role);
      mockApi();
      renderEs(<ConfiguracionPage />);
      await screen.findByRole('heading', { name: 'Configuración' });
      // La facturación la configuran los roles que la API deja (Admin, Gerente y Liquidaciones), no solo quien edita la inmobiliaria.
      const seesFiscal = role === 'Liquidaciones';
      for (const [label] of EDIT_LINKS) {
        if (label === 'Configurar facturación' && seesFiscal) continue;
        expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument();
      }
      expect(Boolean(screen.queryByRole('link', { name: 'Configurar facturación' }))).toBe(seesFiscal);
      expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
      expect(
        screen.getByText('Solo los administradores pueden editar la configuración'),
      ).toBeInTheDocument();
      expect(screen.getByLabelText('Nombre de la inmobiliaria')).toBeDisabled();
      expect(screen.getByLabelText('Provincia')).toBeDisabled();
    },
  );

  it('carga los datos de la inmobiliaria en el formulario', async () => {
    mockApi();
    renderEs(<ConfiguracionPage />);
    await screen.findByRole('heading', { name: 'Configuración' });
    expect(screen.getByLabelText('Nombre de la inmobiliaria')).toHaveValue('Inmobiliaria Prueba');
    expect(screen.getByLabelText('CUIT')).toHaveValue('30-00000000-0');
    expect(screen.getByLabelText('Provincia')).toHaveValue('CABA');
    expect(screen.getByLabelText('Dirección web del logo')).toHaveValue('https://ejemplo.invalid/logo.png');
    expect(screen.getByText('#112233')).toBeInTheDocument();
  });

  it('carga y guarda la matrícula y el domicilio de la inmobiliaria', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<ConfiguracionPage />);
    const license = await screen.findByLabelText('Matrícula profesional');
    expect(license).toHaveValue('Mat. 0000');
    expect(screen.getByLabelText('Domicilio de la inmobiliaria')).toHaveValue('Calle Ficticia 123, Ciudad Demo');
    await user.clear(license);
    await user.clear(screen.getByLabelText('Domicilio de la inmobiliaria'));
    await user.type(screen.getByLabelText('Domicilio de la inmobiliaria'), '  Otra 45 ');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Cambios guardados');
    const body = JSON.parse(apiClient.mock.calls.find((c) => c[1]?.method === 'PATCH')?.[1].body);
    expect(body.licenseNumber).toBe('');
    expect(body.address).toBe('Otra 45');
  });

  it('guarda los cambios con PATCH y confirma', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<ConfiguracionPage />);
    const name = await screen.findByLabelText('Nombre de la inmobiliaria');
    await user.clear(name);
    await user.type(name, '  Nueva Prueba ');
    await user.selectOptions(screen.getByLabelText('Provincia'), 'Córdoba');
    await user.clear(screen.getByLabelText('Dirección web del logo'));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Cambios guardados')).toBeInTheDocument();
    const call = apiClient.mock.calls.find((c) => c[1]?.method === 'PATCH');
    expect(call?.[0]).toBe('/tenants/tn1');
    const body = JSON.parse(call?.[1].body);
    expect(body.name).toBe('Nueva Prueba');
    expect(body.province).toBe('Córdoba');
    expect(body.logoUrl).toBe('');
    expect(body.cuit).toBeUndefined();
    expect(body.brandPrimary).toBe('#112233');
  });

  it('CP-2209 — el logo se puede quitar: dejar el campo vacío lo borra', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<ConfiguracionPage />);
    await user.clear(await screen.findByLabelText('Dirección web del logo'));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Cambios guardados');
    const body = JSON.parse(apiClient.mock.calls.find((c) => c[1]?.method === 'PATCH')?.[1].body);
    expect(body.logoUrl).toBe('');
    expect(screen.getByLabelText('Dirección web del logo')).toHaveValue('');
  });

  it('editar después de guardar oculta la confirmación', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<ConfiguracionPage />);
    const name = await screen.findByLabelText('Nombre de la inmobiliaria');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Cambios guardados');
    await user.type(name, 'x');
    expect(screen.queryByText('Cambios guardados')).not.toBeInTheDocument();
  });

  it('exige el nombre y no llama a la API', async () => {
    mockApi();
    const user = userEvent.setup();
    renderEs(<ConfiguracionPage />);
    await user.clear(await screen.findByLabelText('Nombre de la inmobiliaria'));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('El nombre es obligatorio')).toBeInTheDocument();
    expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
  });

  it('muestra el error si falla el guardado', async () => {
    apiClient.mockImplementation((path: string, init?: { method?: string }) =>
      path === '/tenants/me'
        ? Promise.resolve(tenant)
        : init?.method === 'PATCH'
          ? Promise.reject(new Error('boom'))
          : Promise.resolve({}),
    );
    const user = userEvent.setup();
    renderEs(<ConfiguracionPage />);
    await screen.findByLabelText('Nombre de la inmobiliaria');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('No se pudieron guardar los cambios')).toBeInTheDocument();
  });

  it('muestra el error si falla la carga y reintenta', async () => {
    failure.error = new Error('red');
    renderEs(<ConfiguracionPage />);
    expect(await screen.findByText('No se pudo cargar la configuración')).toBeInTheDocument();
    failure.error = null;
    mockApi();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText('Nombre de la inmobiliaria')).toHaveValue('Inmobiliaria Prueba');
  });

  describe('micrositio y CUIT', () => {
    it('CP-2172 — muestra el identificador y la dirección pública con un enlace', async () => {
      mockApi();
      renderEs(<ConfiguracionPage />);
      expect(await screen.findByLabelText('Identificador del micrositio')).toHaveValue('inmobiliaria-prueba');
      const link = screen.getByRole('link', { name: /\/es\/p\/inmobiliaria-prueba$/ });
      expect(link).toHaveAttribute('href', '/es/p/inmobiliaria-prueba');
      expect(link).toHaveAttribute('target', '_blank');
    });

    it('una inmobiliaria sin identificador lo avisa y lo puede cargar sin confirmación', async () => {
      apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) =>
        path === '/tenants/me'
          ? Promise.resolve({ ...tenant, slug: null })
          : Promise.resolve({ ...tenant, ...JSON.parse(init?.body ?? '{}') }),
      );
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      expect(await screen.findByText(/Todavía no tiene identificador/)).toBeInTheDocument();
      await user.type(screen.getByLabelText('Identificador del micrositio'), 'Mi-Sitio');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await screen.findByText('Cambios guardados');
      const body = JSON.parse(apiClient.mock.calls.find((c) => c[1]?.method === 'PATCH')?.[1].body);
      expect(body.slug).toBe('mi-sitio');
      expect(screen.getByRole('link', { name: /\/es\/p\/mi-sitio$/ })).toBeInTheDocument();
    });

    it('cambiar un identificador que ya existe avisa que cambia la dirección y pide confirmar', async () => {
      mockApi();
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      const slug = await screen.findByLabelText('Identificador del micrositio');
      await user.clear(slug);
      await user.type(slug, 'otro-nombre');
      expect(screen.getByText('Al guardar cambia la dirección pública del micrositio.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByText(/Los enlaces que ya compartiste/)).toBeInTheDocument();
      expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
      await user.click(screen.getByRole('button', { name: 'Cambiar dirección' }));
      await screen.findByText('Cambios guardados');
      const body = JSON.parse(apiClient.mock.calls.find((c) => c[1]?.method === 'PATCH')?.[1].body);
      expect(body.slug).toBe('otro-nombre');
    });

    it('si no confirma el cambio no guarda nada', async () => {
      mockApi();
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      const slug = await screen.findByLabelText('Identificador del micrositio');
      await user.clear(slug);
      await user.type(slug, 'otro-nombre');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await screen.findByText(/Los enlaces que ya compartiste/);
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
    });

    it('rechaza un identificador con formato inválido sin llamar a la API', async () => {
      mockApi();
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      const slug = await screen.findByLabelText('Identificador del micrositio');
      await user.clear(slug);
      await user.type(slug, 'con espacios');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByText(/usa minúsculas, números y guiones simples/)).toBeInTheDocument();
      expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
    });

    it('un identificador tomado por otra inmobiliaria se informa', async () => {
      const { ApiRequestError } = await import('@/lib/api-client');
      apiClient.mockImplementation((path: string, init?: { method?: string }) =>
        path === '/tenants/me'
          ? Promise.resolve(tenant)
          : init?.method === 'PATCH'
            ? Promise.reject(new ApiRequestError(409, 'SLUG_ALREADY_TAKEN', 'tomado'))
            : Promise.resolve({}),
      );
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      await screen.findByLabelText('Nombre de la inmobiliaria');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByText('Ese identificador ya lo usa otra inmobiliaria: elegí otro.')).toBeInTheDocument();
    });

    it('CP-2254 — un CUIT cargado con el dígito verificador mal avisa que no se imprime en los documentos', async () => {
      apiClient.mockImplementation((path: string) =>
        path === '/tenants/me' ? Promise.resolve({ ...tenant, cuit: '30-71234567-4' }) : Promise.resolve({}),
      );
      renderEs(<ConfiguracionPage />);
      expect(await screen.findByText(/no sale impreso en los documentos hasta que lo corrijas/)).toBeInTheDocument();
    });

    it('CP-2176 — el CUIT se carga con o sin guiones, se valida el dígito verificador y se manda con guiones', async () => {
      apiClient.mockImplementation((path: string, init?: { method?: string; body?: string }) =>
        path === '/tenants/me'
          ? Promise.resolve({ ...tenant, cuit: null })
          : Promise.resolve({ ...tenant, ...JSON.parse(init?.body ?? '{}') }),
      );
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      const cuit = await screen.findByLabelText('CUIT');
      expect(cuit).toHaveValue('');
      expect(screen.getByText(/Todavía no está cargado/)).toBeInTheDocument();
      await user.type(cuit, '30712345670');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(await screen.findByText(/El CUIT no es válido/)).toBeInTheDocument();
      expect(apiClient.mock.calls.some((c) => c[1]?.method === 'PATCH')).toBe(false);
      await user.clear(cuit);
      await user.type(cuit, '30712345671');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await screen.findByText('Cambios guardados');
      const body = JSON.parse(apiClient.mock.calls.find((c) => c[1]?.method === 'PATCH')?.[1].body);
      expect(body.cuit).toBe('30-71234567-1');
    });

    it('un CUIT provisorio ya cargado se marca para corregir y no impide guardar el resto', async () => {
      mockApi();
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      await screen.findByLabelText('CUIT');
      expect(screen.getByText(/no es válido \(puede ser un valor provisorio/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await screen.findByText('Cambios guardados');
    });

    it('vaciar el CUIT lo borra', async () => {
      mockApi();
      const user = userEvent.setup();
      renderEs(<ConfiguracionPage />);
      await user.clear(await screen.findByLabelText('CUIT'));
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await screen.findByText('Cambios guardados');
      const body = JSON.parse(apiClient.mock.calls.find((c) => c[1]?.method === 'PATCH')?.[1].body);
      expect(body.cuit).toBeNull();
    });

    it('los roles de solo lectura no editan el CUIT ni el identificador', async () => {
      setRole('Ventas');
      mockApi();
      renderEs(<ConfiguracionPage />);
      expect(await screen.findByLabelText('CUIT')).toBeDisabled();
      expect(screen.getByLabelText('Identificador del micrositio')).toBeDisabled();
    });
  });

  it.each([
    ['Admin', 'Gestionar plantillas de correo', true],
    ['Marketing', 'Gestionar plantillas de correo', true],
    ['Ventas', 'Gestionar plantillas de correo', false],
    ['Admin', 'Ver la auditoría', true],
    ['Gerente', 'Ver la auditoría', true],
    ['Marketing', 'Ver la auditoría', false],
  ])('%s: acceso «%s» = %s', async (role, label, visible) => {
    setRole(role as string);
    mockApi();
    renderEs(<ConfiguracionPage />);
    await screen.findByRole('heading', { name: 'Configuración' });
    expect(Boolean(screen.queryByRole('link', { name: label as string }))).toBe(visible);
  });

  it('cambia los colores de marca', async () => {
    mockApi();
    renderEs(<ConfiguracionPage />);
    await screen.findByRole('heading', { name: 'Configuración' });
    const colors = document.querySelectorAll('input[type="color"]');
    expect(colors).toHaveLength(2);
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.change(colors[0], { target: { value: '#aabbcc' } });
    fireEvent.change(colors[1], { target: { value: '#ddeeff' } });
    await waitFor(() => expect(screen.getByText('#aabbcc')).toBeInTheDocument());
    expect(screen.getByText('#ddeeff')).toBeInTheDocument();
  });
});
