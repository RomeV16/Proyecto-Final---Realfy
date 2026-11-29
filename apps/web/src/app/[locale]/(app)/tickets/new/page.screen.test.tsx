// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { apiClient, push } = vi.hoisted(() => ({ apiClient: vi.fn(), push: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/tickets/new',
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import NewTicketPage from './page';

class FakeObserver {
  constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
  observe() {
    this.cb([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', FakeObserver);

const property = { id: 'p1', title: 'Casa Prueba', street: 'Calle Ficticia', city: 'Ciudad Demo' };

let optionsFail = 0;

function mockApi(overrides: Record<string, (init?: RequestInit) => unknown> = {}) {
  apiClient.mockImplementation((path: string, init?: RequestInit) => {
    for (const [prefix, fn] of Object.entries(overrides)) {
      if (path === prefix) return Promise.resolve().then(() => fn(init));
    }
    if (path === '/ticket-categories') {
      if (optionsFail > 0) {
        optionsFail -= 1;
        return Promise.reject(new Error('down'));
      }
      return Promise.resolve([{ id: 'c1', name: 'Plomería' }]);
    }
    if (path === '/tickets/assignable-users') {
      return Promise.resolve([{ id: 'u2', firstName: 'Sofía', lastName: 'Demo', role: 'Soporte' }]);
    }
    if (path.startsWith('/properties?')) return Promise.resolve({ items: [property] });
    if (path.startsWith('/contracts?')) {
      return Promise.resolve({ items: [{ id: 'k1', status: 'Activo', startDate: '2026-01-01T00:00:00Z', endDate: '2027-01-01T00:00:00Z' }] });
    }
    if (path === '/tickets') return Promise.resolve({ id: 't9' });
    return Promise.resolve({});
  });
}

async function pickProperty() {
  await userEvent.type(screen.getByLabelText(/Propiedad/), 'cas');
  await userEvent.click(await screen.findByRole('button', { name: /Casa Prueba/ }));
}

const image = (name = 'foto.png', size = 100) => {
  const f = new File(['x'.repeat(10)], name, { type: 'image/png' });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe('NewTicketPage', () => {
  beforeEach(() => {
    apiClient.mockReset();
    push.mockReset();
    optionsFail = 0;
    mockApi();
  });

  it('CP-1541 pide título y propiedad antes de enviar', async () => {
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    expect(screen.getByText('Escribí un título para el ticket.')).toBeInTheDocument();
    expect(screen.getByText('Elegí una propiedad para el ticket.')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalledWith('/tickets', expect.anything());
  });

  it('si fallan las opciones muestra el aviso y reintenta', async () => {
    optionsFail = 1;
    renderEs(<NewTicketPage />);
    expect(await screen.findByText('No se pudieron cargar las categorías y los responsables.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('option', { name: 'Plomería' })).toBeInTheDocument();
    expect(screen.queryByText('No se pudieron cargar las categorías y los responsables.')).toBeNull();
  });

  it('CP-1542 envía el ticket con responsable, contrato y categoría y va al detalle', async () => {
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    await userEvent.type(screen.getByLabelText(/^Título/), 'Pérdida de agua');
    await pickProperty();
    await userEvent.selectOptions(await screen.findByLabelText('Contrato vinculado'), 'k1');
    await userEvent.selectOptions(screen.getByLabelText('Categoría'), 'c1');
    await userEvent.selectOptions(screen.getByLabelText('Asignar a'), 'u2');
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/tickets/t9'));
    const call = apiClient.mock.calls.find((c) => c[0] === '/tickets');
    expect(JSON.parse(call![1].body)).toEqual({
      propertyId: 'p1',
      title: 'Pérdida de agua',
      priority: 'Media',
      categoryId: 'c1',
      assignedToUserId: 'u2',
      contractId: 'k1',
      visibleToTenant: false,
    });
  });

  it('muestra el error de la API al crear', async () => {
    mockApi({ '/tickets': () => Promise.reject(new Error('Sin permiso')) });
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    await userEvent.type(screen.getByLabelText(/^Título/), 'Algo');
    await pickProperty();
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    expect(await screen.findByText('No se pudo crear el ticket')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('valida las fotos: tipo, tamaño y máximo', async () => {
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    const input = screen.getByLabelText('Fotos') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'doc.pdf', { type: 'application/pdf' })] } });
    expect(screen.getByText(/doc\.pdf no es una imagen que se pueda subir/)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [image('grande.png', 11 * 1024 * 1024)] } });
    expect(screen.getByText('grande.png pesa más de 10 MB.')).toBeInTheDocument();
    fireEvent.change(input, {
      target: { files: [1, 2, 3, 4, 5, 6].map((n) => image(`f${n}.png`)) },
    });
    expect(screen.getByText('Se pueden adjuntar hasta 5 fotos.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Quitar la foto/ })).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: 'Quitar la foto f1.png' }));
    expect(screen.getAllByRole('button', { name: /Quitar la foto/ })).toHaveLength(4);
  });

  it('CP-1543 sube cada foto por el endpoint del alta, que las guarda con la visibilidad del ticket', async () => {
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    await userEvent.type(screen.getByLabelText(/^Título/), 'Con fotos');
    await pickProperty();
    fireEvent.change(screen.getByLabelText('Fotos'), { target: { files: [image('a.png'), image('b.png')] } });
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/tickets/t9'));
    const uploads = apiClient.mock.calls.filter((c) => c[0] === '/tickets/t9/photos');
    expect(uploads).toHaveLength(2);
    const form = uploads[0][1].body as FormData;
    expect(form.get('content')).toBeNull();
    expect((form.get('file') as File).name).toBe('a.png');
  });

  it('si una foto no sube, avisa y deja ir al ticket', async () => {
    mockApi({ '/tickets/t9/photos': () => Promise.reject(new Error('falló')) });
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    await userEvent.type(screen.getByLabelText(/^Título/), 'Con fotos');
    await pickProperty();
    fireEvent.change(screen.getByLabelText('Fotos'), { target: { files: [image('a.png')] } });
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    expect(await screen.findByText(/1 foto no se pudo subir/)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Ir al ticket' }));
    expect(push).toHaveBeenCalledWith('/es/tickets/t9');
  });

  it('reintentar fotos sube solo las que fallaron, sobre el ticket ya creado y sin duplicarlo', async () => {
    let attempts = 0;
    mockApi({
      '/tickets/t9/photos': () => {
        attempts += 1;
        return attempts === 1 ? Promise.reject(new Error('falló')) : {};
      },
    });
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    await userEvent.type(screen.getByLabelText(/^Título/), 'Con fotos');
    await pickProperty();
    fireEvent.change(screen.getByLabelText('Fotos'), { target: { files: [image('a.png'), image('b.png')] } });
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    expect(await screen.findByText(/1 foto no se pudo subir/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar fotos' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/tickets/t9'));
    expect(apiClient.mock.calls.filter((c) => c[0] === '/tickets')).toHaveLength(1);
    const uploads = apiClient.mock.calls.filter((c) => c[0] === '/tickets/t9/photos');
    expect(uploads).toHaveLength(3);
    expect(((uploads[2][1].body as FormData).get('file') as File).name).toBe('a.png');
  });

  it('muestra el rol y el estado del contrato traducidos y las fechas en el idioma activo', async () => {
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    expect(screen.getByRole('option', { name: /Sofía Demo · Soporte/ })).toBeInTheDocument();
    await pickProperty();
    const option = await screen.findByRole('option', { name: /Activo · .*2026.* · .*2027/ });
    expect(option.textContent).not.toMatch(/T00:00|2026-01-01/);
  });

  it('CP-1469 el ticket nace interno: la casilla "Visible para el inquilino" viene desmarcada y se envía', async () => {
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    expect(screen.getByRole('checkbox', { name: /Visible para el inquilino/ })).not.toBeChecked();
    await userEvent.type(screen.getByLabelText(/^Título/), 'Gotera de prueba');
    await pickProperty();
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/tickets/t9'));
    const call = apiClient.mock.calls.find((c) => c[0] === '/tickets');
    expect(JSON.parse(call![1].body).visibleToTenant).toBe(false);
  });

  it('CP-1469 marcar la casilla manda el ticket como visible para el inquilino', async () => {
    renderEs(<NewTicketPage />);
    await screen.findByRole('option', { name: 'Plomería' });
    await userEvent.click(screen.getByRole('checkbox', { name: /Visible para el inquilino/ }));
    await userEvent.type(screen.getByLabelText(/^Título/), 'Gotera de prueba');
    await pickProperty();
    fireEvent.change(screen.getByLabelText('Fotos'), { target: { files: [image('a.png')] } });
    await userEvent.click(screen.getByRole('button', { name: 'Crear ticket' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/es/tickets/t9'));
    const call = apiClient.mock.calls.find((c) => c[0] === '/tickets');
    expect(JSON.parse(call![1].body).visibleToTenant).toBe(true);
    // Las fotos van por el endpoint del alta, que hereda la visibilidad del ticket y no avisa.
    expect(apiClient.mock.calls.filter((c) => c[0] === '/tickets/t9/photos')).toHaveLength(1);
    expect(apiClient.mock.calls.some((c) => c[0] === '/tickets/t9/comments')).toBe(false);
  });
});
