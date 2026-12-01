// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, router } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  router: { push: vi.fn() },
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'Admin', tenantId: 't1' } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: 'Admin' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/es/contracts/new',
  useRouter: () => router,
}));

import { ApiRequestError } from '@/lib/api-client';
import { ContractForm, reformatFormNumbers, type FormData as WizardForm } from './contract-form';

const INITIAL_FOR_TEST = {
  propertyId: 'p-1',
  property: { id: 'p-1', title: 'Depto de prueba', street: 'Calle Ficticia' },
  contractType: 'Alquiler',
  startDate: '2026-01-01',
  endDate: '2027-12-31',
  currency: 'ARS',
  adjustmentType: 'IPC',
  adjustmentPeriod: 'Trimestral',
  persons: [],
  lessors: [],
  guarantees: [],
} as unknown as WizardForm;

const PROPERTY = { id: 'p-1', title: 'Depto de prueba', street: 'Calle Ficticia' };
const PERSONS = [
  { id: 'o-1', firstName: 'Ana', lastName: 'Propietaria', roles: [{ role: 'Propietario' }] },
  { id: 't-1', firstName: 'Beto', lastName: 'Inquilino', roles: [{ role: 'Inquilino' }] },
  { id: 'o-2', firstName: 'Carlos', lastName: 'Cotitular', roles: [{ role: 'Propietario' }] },
  { id: 'a-1', firstName: 'Dora', lastName: 'Sinrol', roles: [] },
];

/** Elige a alguien en el selector de ese rol (locador, inquilino o garante): escribe, espera el resultado y lo toca. */
async function pickPerson(user: ReturnType<typeof userEvent.setup>, label: string, query: string, name: RegExp) {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  await user.type(input, query);
  // «+ Nueva persona «texto»» repite lo escrito: el resultado es el otro botón con ese nombre.
  const matches = await screen.findAllByRole('button', { name });
  await user.click(matches.find((b) => !/Nueva persona/.test(b.textContent ?? ''))!);
}

const pickLessor = (user: ReturnType<typeof userEvent.setup>, query: string, name: RegExp) =>
  pickPerson(user, 'Agregar locador', query, name);
const pickTenant = (user: ReturnType<typeof userEvent.setup>) =>
  pickPerson(user, 'Agregar inquilino', 'Inquilino', /Beto Inquilino/);

let postResult: () => Promise<unknown>;
let tenantDefaults: () => Record<string, unknown> | Promise<never>;

function mockApi() {
  apiClient.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return postResult();
    if (path === '/tenants/me/operational-defaults') return Promise.resolve(tenantDefaults());
    if (path.startsWith('/properties')) return Promise.resolve({ items: [PROPERTY] });
    if (path.startsWith('/persons')) {
      const q = decodeURIComponent(path.split('search=')[1].split('&')[0]);
      return Promise.resolve({
        items: PERSONS.filter((p) => p.lastName.toLowerCase().startsWith(q.toLowerCase())),
      });
    }
    return Promise.resolve({});
  });
}

/** Recorre los cuatro pasos con datos válidos y deja el asistente en el último. */
async function fillWizard() {
  const user = userEvent.setup();
  const { container } = renderEs(<ContractForm />);

  await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
  await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));
  await user.selectOptions(screen.getAllByRole('combobox')[0], 'Alquiler');
  fireEvent.change(container.querySelector('#contract-start')!, { target: { value: '2026-01-01' } });
  fireEvent.change(container.querySelector('#contract-end')!, { target: { value: '2027-12-31' } });
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));

  await pickLessor(user, 'Propietaria', /Ana Propietaria/);
  await pickTenant(user);
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));

  await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
  await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
  await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));
  return user;
}

const lastPost = () => {
  const call = apiClient.mock.calls.filter(([, init]) => init?.method === 'POST').at(-1)!;
  return { path: call[0] as string, body: JSON.parse(call[1].body) };
};

describe('ContractForm — guardar como borrador o activo', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    apiClient.mockReset();
    router.push.mockReset();
    postResult = () => Promise.resolve({ id: 'c-77' });
    tenantDefaults = () => ({});
    mockApi();
  });

  it('en el último paso ofrece las dos formas de guardar y explica la diferencia', async () => {
    await fillWizard();
    expect(screen.getByRole('button', { name: 'Guardar como borrador' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar y activar' })).toBeInTheDocument();
    expect(screen.getByText(/Un borrador se puede revisar y activar después/)).toBeInTheDocument();
  });

  it('guardar como borrador envía status Borrador y abre la ficha', async () => {
    const user = await fillWizard();
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/es/contracts/c-77'));
    const { path, body } = lastPost();
    expect(path).toBe('/contracts');
    expect(body).toMatchObject({
      propertyId: 'p-1',
      contractType: 'Alquiler',
      status: 'Borrador',
    });
    expect(body.persons).toEqual([{ personId: 't-1', role: 'Inquilino' }]);
    expect(body.lessors).toEqual([{ personId: 'o-1', payoutPct: '100' }]);
  });

  it('guardar y activar envía status Activo', async () => {
    const user = await fillWizard();
    await user.click(screen.getByRole('button', { name: 'Guardar y activar' }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/es/contracts/c-77'));
    expect(lastPost().body.status).toBe('Activo');
  });

  it('si la respuesta no trae id vuelve al listado', async () => {
    postResult = () => Promise.resolve(undefined);
    const user = await fillWizard();
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/es/contracts'));
  });

  it('mientras activa deshabilita ambos botones y lo avisa', async () => {
    let release: (v: unknown) => void = () => {};
    postResult = () => new Promise((resolve) => (release = resolve));
    const user = await fillWizard();
    await user.click(screen.getByRole('button', { name: 'Guardar y activar' }));

    expect(await screen.findByRole('button', { name: 'Activando contrato…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Guardar como borrador' })).toBeDisabled();

    release({ id: 'c-77' });
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });

  it('si la API rechaza la activación muestra los motivos y no navega', async () => {
    postResult = () =>
      Promise.reject(
        new ApiRequestError(400, 'CONTRACT_NOT_ACTIVATABLE', 'no activable', {
          problems: [{ code: 'OVERLAPPING_CONTRACT', contractId: 'c-2' }],
        }),
      );
    const user = await fillWizard();
    await user.click(screen.getByRole('button', { name: 'Guardar y activar' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se puede activar el contrato:');
    expect(screen.getByRole('link', { name: 'Ver contrato' })).toHaveAttribute(
      'href',
      '/es/contracts/c-2',
    );
    expect(router.push).not.toHaveBeenCalled();
    // Los botones vuelven a estar disponibles para corregir y reintentar.
    expect(screen.getByRole('button', { name: 'Guardar y activar' })).toBeEnabled();
  });

  it('CP-3337 — con el contrato anterior de la propiedad vencido sin entrega, muestra el aviso y, confirmado, crea el contrato activo registrando esa entrega en el mismo pedido', async () => {
    let calls = 0;
    postResult = () =>
      ++calls === 1
        ? Promise.reject(
            new ApiRequestError(409, 'PREVIOUS_CONTRACT_UNDECIDED', 'x', {
              previous: { id: 'prev-1', startDate: '2024-01-01', endDate: '2025-12-31', tenants: ['Ana Prueba'] },
              suggestedDeliveredOn: '2025-12-31',
            }),
          )
        : Promise.resolve({ id: 'c-77' });
    const user = await fillWizard();
    await user.click(screen.getByRole('button', { name: 'Guardar y activar' }));
    expect(await screen.findByText(/inquilino Ana Prueba, vencido el 31\/12\/2025/)).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: /Confirmo que las llaves/ }));
    await user.click(screen.getByRole('button', { name: 'Registrar la entrega y crear el contrato activo' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/es/contracts/c-77'));
    const lastPost = apiClient.mock.calls.filter(([, init]) => init?.method === 'POST').at(-1)!;
    expect(JSON.parse(lastPost[1].body)).toMatchObject({ status: 'Activo', closePrevious: { contractId: 'prev-1', deliveredOn: '2025-12-31' } });
  });

  it('otro error de la API muestra su mensaje y uno desconocido el genérico', async () => {
    postResult = () => Promise.reject(new ApiRequestError(400, 'X', 'Fechas inválidas'));
    const user = await fillWizard();
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    expect(await screen.findByText('Fechas inválidas')).toBeInTheDocument();

    postResult = () => Promise.reject(new Error('red caída'));
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    expect(await screen.findByText('No se pudo crear el contrato. Revisá los datos e intentá de nuevo.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo crear el contrato. Revisá los datos e intentá de nuevo.');
  });

  it('no avanza si falta un dato obligatorio del paso actual', async () => {
    const user = userEvent.setup();
    renderEs(<ContractForm />);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Paso 1 de 4')).toBeInTheDocument();
    expect(screen.getByText('Elegí la propiedad del contrato.')).toBeInTheDocument();
    expect(screen.getByText('Elegí el tipo de contrato.')).toBeInTheDocument();
    expect(screen.getByText('Indicá la fecha de inicio.')).toBeInTheDocument();
    expect(screen.getByText('Indicá la fecha de fin.')).toBeInTheDocument();
    expect(apiClient.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('la fecha de fin tiene que ser posterior a la de inicio', async () => {
    const user = userEvent.setup();
    const { container } = renderEs(<ContractForm />);
    fireEvent.change(container.querySelector('#contract-start')!, { target: { value: '2026-05-01' } });
    fireEvent.change(container.querySelector('#contract-end')!, { target: { value: '2026-04-01' } });
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('La fecha de fin tiene que ser posterior a la de inicio.')).toBeInTheDocument();
  });

  it('si la búsqueda de propiedad no encuentra nada lo dice y ofrece cargarla', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation(() => Promise.resolve({ items: [] }));
    renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'zzzz');
    expect(await screen.findByText('No hay propiedades que coincidan.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cargar una propiedad' })).toHaveAttribute('href', '/es/properties/new');
  });

  it('el paso de precio exige alquiler, tipo y período de ajuste, y el porcentaje si es fijo', async () => {
    const user = userEvent.setup();
    const { container } = renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'Alquiler');
    fireEvent.change(container.querySelector('#contract-start')!, { target: { value: '2026-01-01' } });
    fireEvent.change(container.querySelector('#contract-end')!, { target: { value: '2027-12-31' } });
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await user.type(screen.getByLabelText('Agregar locador'), 'zzzz');
    expect(await screen.findByText('No hay personas con ese dato')).toBeInTheDocument();
    await pickLessor(user, 'Propietaria', /Ana Propietaria/);
    await pickTenant(user);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));

    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Paso 3 de 4')).toBeInTheDocument();
    expect(screen.getByText('Ingresá el alquiler mensual, mayor que cero.')).toBeInTheDocument();
    expect(screen.getByText('Elegí cómo se ajusta el alquiler.')).toBeInTheDocument();
    expect(screen.getByText('Elegí cada cuánto se ajusta.')).toBeInTheDocument();

    await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'FixedPercent');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Semestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Ingresá el porcentaje de ajuste.')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Porcentaje de ajuste/), '8');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Paso 4 de 4')).toBeInTheDocument();
  });
});

describe('ContractForm — locadores con su porcentaje de cobro', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    apiClient.mockReset();
    router.push.mockReset();
    postResult = () => Promise.resolve({ id: 'c-77' });
    mockApi();
  });

  /** Llega al paso de personas con la propiedad y el tipo ya cargados. */
  async function toPersonsStep() {
    const user = userEvent.setup();
    const { container } = renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'Alquiler');
    fireEvent.change(container.querySelector('#contract-start')!, { target: { value: '2026-01-01' } });
    fireEvent.change(container.querySelector('#contract-end')!, { target: { value: '2027-12-31' } });
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    return user;
  }

  it('CP-4372 — crear un inquilino desde el paso 2 lo agrega con su rol y conserva el paso, las partes y los datos del paso 1', async () => {
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return Promise.resolve({ id: 'n-1', firstName: 'Nora', lastName: 'Nueva' });
      if (path === '/tenants/me/operational-defaults') return Promise.resolve({});
      if (path.startsWith('/properties')) return Promise.resolve({ items: [PROPERTY] });
      if (path === '/persons/match') return Promise.resolve({ blocking: [], warnings: [] });
      if (path.startsWith('/persons')) {
        const q = decodeURIComponent(path.split('search=')[1].split('&')[0]);
        return Promise.resolve({ items: PERSONS.filter((p) => p.lastName.toLowerCase().startsWith(q.toLowerCase())) });
      }
      return Promise.resolve({});
    });
    const user = await toPersonsStep();
    await addLessor(user, 'Propietaria');
    await user.type(screen.getByLabelText('Agregar inquilino'), 'Nora Nueva');
    await user.click(await screen.findByRole('button', { name: '+ Nueva persona «Nora Nueva»' }));
    const dialog = await screen.findByRole('dialog', { name: /Nuevo inquilino/ });
    await user.click(within(dialog).getByRole('button', { name: 'Crear persona' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const post = apiClient.mock.calls.find(([p, o]) => p === '/persons' && o?.method === 'POST')!;
    expect(JSON.parse(post[1].body)).toMatchObject({ firstName: 'Nora', lastName: 'Nueva', roles: ['Inquilino'] });
    // Sigue en el paso 2, con el locador ya elegido y el inquilino nuevo agregado; el envío no avanzó el asistente.
    expect(screen.getByText('Partes del contrato')).toBeInTheDocument();
    expect(screen.getByText('Ana Propietaria')).toBeInTheDocument();
    expect(screen.getByText('Nora Nueva')).toBeInTheDocument();
    expect(screen.getByLabelText('Agregar inquilino')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(screen.getByDisplayValue('2026-01-01')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2027-12-31')).toBeInTheDocument();
  });

  it('CP-4373 — el locador y el garante se crean con su propio rol', async () => {
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return Promise.resolve({ id: 'n-2', firstName: 'Lola', lastName: 'Nueva' });
      if (path === '/tenants/me/operational-defaults') return Promise.resolve({});
      if (path.startsWith('/properties')) return Promise.resolve({ items: [PROPERTY] });
      if (path === '/persons/match') return Promise.resolve({ blocking: [], warnings: [] });
      return Promise.resolve({ items: [] });
    });
    const user = await toPersonsStep();
    for (const [label, title, role] of [
      ['Agregar locador', /Nuevo locador/, 'Propietario'],
      ['Agregar garante', /Nuevo garante/, 'Garante'],
    ] as const) {
      await user.type(screen.getByLabelText(label), 'Lola Nueva');
      await user.click((await screen.findAllByRole('button', { name: '+ Nueva persona «Lola Nueva»' })).at(-1)!);
      const dialog = await screen.findByRole('dialog', { name: title });
      await user.click(within(dialog).getByRole('button', { name: 'Crear persona' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const last = apiClient.mock.calls.filter(([p, o]) => p === '/persons' && o?.method === 'POST').at(-1)!;
      expect(JSON.parse(last[1].body).roles).toEqual([role]);
    }
  });

  async function addLessor(user: ReturnType<typeof userEvent.setup>, query: string) {
    await pickLessor(user, query, new RegExp(query));
  }

  it('reparte en partes iguales al agregar y quitar locadores', async () => {
    const user = await toPersonsStep();
    await addLessor(user, 'Propietaria');
    await addLessor(user, 'Cotitular');
    expect(screen.getByLabelText(/% de cobro de Ana Propietaria/)).toHaveValue('50');
    expect(screen.getByLabelText(/% de cobro de Carlos Cotitular/)).toHaveValue('50');
    expect(screen.getByText('El reparto suma 100 %.')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Quitar persona' })[1]);
    expect(screen.getByLabelText(/% de cobro de Ana Propietaria/)).toHaveValue('100');
  });

  it('una persona sin el rol de propietario también puede ser locadora', async () => {
    const user = await toPersonsStep();
    await addLessor(user, 'Sinrol');
    expect(screen.getByLabelText(/% de cobro de Dora Sinrol/)).toHaveValue('100');
  });

  it('con porcentajes que no suman 100 permite el borrador con aviso pero no activar', async () => {
    const user = await toPersonsStep();
    await addLessor(user, 'Propietaria');
    await addLessor(user, 'Cotitular');
    const pct = screen.getByLabelText(/% de cobro de Ana Propietaria/);
    await user.clear(pct);
    await user.type(pct, '60,5');
    expect(screen.getByText('Los porcentajes suman 110,5 %, no 100 %.')).toBeInTheDocument();
    expect(screen.getByText(/Podés guardar como borrador/)).toBeInTheDocument();

    // Con un inquilino y el precio cargados llega al último paso.
    await addLessorTenant(user);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));

    expect(screen.getByRole('button', { name: 'Guardar y activar' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/es/contracts/c-77'));
    expect(lastPost().body.lessors).toEqual([
      { personId: 'o-1', payoutPct: '60.5' },
      { personId: 'o-2', payoutPct: '50' },
    ]);
  });

  const addLessorTenant = (user: ReturnType<typeof userEvent.setup>) => pickTenant(user);

  it('si el usuario editó un porcentaje, agregar otro locador ya no reparte solo', async () => {
    const user = await toPersonsStep();
    await addLessor(user, 'Propietaria');
    const pct = screen.getByLabelText(/% de cobro de Ana Propietaria/);
    await user.clear(pct);
    await user.type(pct, '70');
    await addLessor(user, 'Cotitular');
    expect(screen.getByLabelText(/% de cobro de Ana Propietaria/)).toHaveValue('70');
    expect(screen.getByLabelText(/% de cobro de Carlos Cotitular/)).toHaveValue('');
  });

  it('Enter en el buscador de personas no guarda ni marca errores del paso', async () => {
    await toPersonsStep();
    const search = screen.getByLabelText('Agregar locador');
    fireEvent.submit(search.closest('form')!);
    expect(apiClient.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    expect(screen.queryByText('Sumá al menos un locador.')).not.toBeInTheDocument();
    expect(screen.getByText('Partes del contrato')).toBeInTheDocument();
  });

  it('exige al menos un locador para pasar al paso siguiente', async () => {
    const user = await toPersonsStep();
    await addLessorTenant(user);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Paso 2 de 4')).toBeInTheDocument();
    expect(screen.getByText('Sin locadores asignados')).toHaveClass('text-red-500');
  });
});

describe('ContractForm — convenciones de liquidación', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    apiClient.mockReset();
    router.push.mockReset();
    postResult = () => Promise.resolve({ id: 'c-77' });
    tenantDefaults = () => ({
      prorationMode: 'Mes30',
      midMonthAdjustmentMode: 'DesdePeriodoSiguiente',
      firstDueMode: 'DiaDeInicio',
      fixedDiscountProration: 'Proporcional',
      upfrontBasis: 'ComisionPactada',
      upfrontThresholdFees: 2,
    });
    mockApi();
  });

  /** Llega al paso de precio con el resto ya cargado. */
  async function toPriceStep() {
    const user = userEvent.setup();
    const { container } = renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'Alquiler');
    fireEvent.change(container.querySelector('#contract-start')!, { target: { value: '2026-01-01' } });
    fireEvent.change(container.querySelector('#contract-end')!, { target: { value: '2027-12-31' } });
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await pickLessor(user, 'Propietaria', /Ana Propietaria/);
    await pickTenant(user);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    return user;
  }

  it('arranca con los valores por defecto de la inmobiliaria y deja elegir cada una', async () => {
    const user = await toPriceStep();
    const proration = await screen.findByLabelText('Prorrateo de un mes parcial');
    await waitFor(() => expect(proration).toHaveValue('Mes30'));
    expect(screen.getByLabelText('Ajuste a mitad de mes')).toHaveValue('DesdePeriodoSiguiente');
    expect(screen.getByLabelText('Primer mes con inicio tardío')).toHaveValue('DiaDeInicio');

    await user.selectOptions(screen.getByLabelText('Primer mes con inicio tardío'), 'AlFirmar');
    await user.selectOptions(screen.getByLabelText('Descuento de monto fijo en un mes parcial'), 'Completo');
    expect(screen.getByLabelText('Comisión para el umbral de anticipo')).toHaveValue('ComisionPactada');
    await user.selectOptions(screen.getByLabelText('Comisión para el umbral de anticipo'), 'PorcentajePorDefecto');
    expect(screen.getByLabelText('Umbral de anticipo propio')).toHaveAttribute('placeholder', 'Por defecto: 2');
    await user.type(screen.getByLabelText('Umbral de anticipo propio'), '3x');
    expect(screen.getByLabelText('Si el inquilino le paga al locador')).toHaveValue('');
    await user.selectOptions(screen.getByLabelText('Si el inquilino le paga al locador'), 'SoloInmobiliaria');
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));

    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(lastPost().body.liquidationRules).toEqual({
      prorationMode: 'Mes30',
      midMonthAdjustmentMode: 'DesdePeriodoSiguiente',
      firstDueMode: 'AlFirmar',
      fixedDiscountProration: 'Completo',
      upfrontBasis: 'PorcentajePorDefecto',
      upfrontThresholdFees: 3,
      lessorDirectOwes: 'SoloInmobiliaria',
    });
  });

  it('el límite de reparaciones se pacta con importe y moneda; vacío o inválido no viaja', async () => {
    tenantDefaults = () => ({ prorationMode: 'Mes30', repairs: { preauthLimit: 150000 } });
    const user = await toPriceStep();
    const limit = await screen.findByLabelText('Límite de reparaciones propio');
    await waitFor(() => expect(limit).toHaveAttribute('placeholder', 'Por defecto: 150000'));
    await user.selectOptions(screen.getByLabelText('Moneda del límite'), 'USD');
    await user.type(limit, '500,5');
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(lastPost().body.liquidationRules).toMatchObject({
      repairPreauthLimitAmount: '500.50',
      repairPreauthLimitCurrency: 'USD',
    });
  });

  it('CP-3031 — un límite de reparaciones que no se entiende no deja avanzar', async () => {
    const user = await toPriceStep();
    await user.type(await screen.findByLabelText('Límite de reparaciones propio'), 'mucho');
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    // CP-3031: un valor que no se entiende no se convierte en «vacío»: el paso no avanza y el campo lo explica.
    expect((await screen.findAllByText(/Escribí el número así/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Guardar como borrador' })).not.toBeInTheDocument();
    expect(apiClient.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('si no se pueden leer los valores por defecto, no envía convenciones y rige el de la inmobiliaria', async () => {
    tenantDefaults = () => Promise.reject(new Error('sin permiso'));
    const user = await toPriceStep();
    expect(await screen.findByLabelText('Prorrateo de un mes parcial')).toHaveValue('');
    expect(screen.getAllByRole('option', { name: 'Valor por defecto de la inmobiliaria' })).toHaveLength(8);

    await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));

    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(lastPost().body.liquidationRules).toEqual({});
  });
});

describe('ContractForm — selectores, recuperación y validaciones (CP-1990 a CP-1996)', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    apiClient.mockReset();
    router.push.mockReset();
    postResult = () => Promise.resolve({ id: 'c-77' });
    tenantDefaults = () => ({});
    mockApi();
  });

  async function toPersons(user: ReturnType<typeof userEvent.setup>, type = 'Alquiler') {
    const { container } = renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], type);
    fireEvent.change(container.querySelector('#contract-start')!, { target: { value: '2026-01-01' } });
    fireEvent.change(container.querySelector('#contract-end')!, { target: { value: '2027-12-31' } });
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
  }

  it('CP-1990 — la propiedad elegida queda fijada y se cambia con "Cambiar", no al volver a escribir', async () => {
    const user = userEvent.setup();
    renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));

    // Elegida: ya no hay buscador que se pueda reescribir con la propiedad anterior vigente.
    expect(screen.queryByPlaceholderText('Buscar propiedad')).not.toBeInTheDocument();
    expect(screen.getByText(/Depto de prueba — Calle Ficticia/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Cambiar la propiedad Depto de prueba/ }));
    expect(screen.getByPlaceholderText('Buscar propiedad')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Elegí la propiedad del contrato.')).toBeInTheDocument();
  });

  it('CP-1991 — un error de red en la búsqueda se avisa y no se muestra como "sin resultados"', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation(() => Promise.reject(new Error('sin red')));
    renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    expect(await screen.findByText('No se pudo buscar propiedades. Intentá de nuevo.')).toBeInTheDocument();
    expect(screen.queryByText('No hay propiedades que coincidan.')).not.toBeInTheDocument();
  });

  it('CP-1992 — una respuesta tardía de una búsqueda anterior no pisa la actual', async () => {
    const user = userEvent.setup();
    let releaseSlow: (v: unknown) => void = () => {};
    apiClient.mockImplementation((path: string) => {
      if (path.includes('search=De&')) return new Promise((resolve) => (releaseSlow = resolve));
      if (path.includes('search=Dep')) return Promise.resolve({ items: [{ id: 'p-2', title: 'Depto nuevo' }] });
      return Promise.resolve({});
    });
    renderEs(<ContractForm />);
    const input = screen.getByPlaceholderText('Buscar propiedad');
    await user.type(input, 'De');
    await user.type(input, 'p');
    expect(await screen.findByRole('button', { name: /Depto nuevo/ })).toBeInTheDocument();

    releaseSlow({ items: [{ id: 'p-1', title: 'Resultado viejo' }] });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Resultado viejo/ })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Depto nuevo/ })).toBeInTheDocument();
  });

  it('CP-1993 — con una página de resultados llena avisa que puede haber más', async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `p-${i}`, title: `Depto ${i}` }));
    apiClient.mockImplementation((path: string) =>
      path.startsWith('/properties') ? Promise.resolve({ items }) : Promise.resolve({}),
    );
    renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    expect(await screen.findByText(/Hay más resultados/)).toBeInTheDocument();
  });

  it('CP-1994 — lo cargado se conserva al ir y volver de pasos y al salir y regresar al asistente', async () => {
    const user = userEvent.setup();
    await toPersons(user);
    await pickLessor(user, 'Propietaria', /Ana Propietaria/);
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(screen.getByText(/Depto de prueba — Calle Ficticia/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByLabelText(/% de cobro de Ana Propietaria/)).toBeInTheDocument();

    // Se sale (a cargar una persona) y se vuelve: el asistente reaparece con lo mismo.
    document.body.innerHTML = '';
    renderEs(<ContractForm />);
    expect(await screen.findByText('Recuperamos lo que habías cargado en este contrato.')).toBeInTheDocument();
    expect(screen.getByLabelText(/% de cobro de Ana Propietaria/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Empezar de cero' }));
    expect(screen.queryByText('Recuperamos lo que habías cargado en este contrato.')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Buscar propiedad')).toBeInTheDocument();
  });

  it('CP-2060 — el borrador del asistente se guarda con la clave del usuario y la inmobiliaria, y otro usuario no lo recupera', async () => {
    const user = userEvent.setup();
    await toPersons(user);
    await pickLessor(user, 'Propietaria', /Ana Propietaria/);

    const keys = Object.keys(window.sessionStorage);
    expect(keys).toEqual(['realfy.contract-wizard:t1:u1']);

    // Lo que dejó otro usuario en el mismo navegador no se recupera.
    const saved = window.sessionStorage.getItem('realfy.contract-wizard:t1:u1')!;
    window.sessionStorage.clear();
    window.sessionStorage.setItem('realfy.contract-wizard:t1:otro-usuario', saved);
    document.body.innerHTML = '';
    renderEs(<ContractForm />);
    expect(screen.queryByText('Recuperamos lo que habías cargado en este contrato.')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Buscar propiedad')).toBeInTheDocument();
  });

  it('CP-1995 — un contrato de venta exige al menos una persona y dice cuál es el problema', async () => {
    const user = userEvent.setup();
    await toPersons(user, 'Venta');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Paso 2 de 4')).toBeInTheDocument();
    expect(
      screen.getByText('Sumá al menos una persona al contrato (vendedor como locador o comprador como inquilino).'),
    ).toBeInTheDocument();

    await pickLessor(user, 'Propietaria', /Ana Propietaria/);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('Paso 3 de 4')).toBeInTheDocument();
  });

  it('CP-1996 — una garantía con datos y sin tipo, o con más de dos decimales, no se descarta ni viaja: se corrige', async () => {
    const user = userEvent.setup();
    await toPersons(user);
    await pickLessor(user, 'Propietaria', /Ana Propietaria/);
    await pickTenant(user);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '100000');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'UVA');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    expect(screen.getByText(/Unidad de Valor Adquisitivo/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));

    await user.click(screen.getByRole('button', { name: /Agregar garantía/ }));
    await user.type(screen.getByPlaceholderText('Número de póliza o referencia'), 'P-9');
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    expect(await screen.findByText('Corregí las garantías marcadas antes de guardar.')).toBeInTheDocument();
    expect(screen.getByText('Elegí el tipo de garantía o borrá los datos cargados.')).toBeInTheDocument();
    expect(apiClient.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);

    await user.selectOptions(
      screen.getAllByRole('combobox').find((el) => el.textContent?.includes('Elegí el tipo'))!,
      'Seguro_de_caucion',
    );
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '12,345');
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    expect(await screen.findByText('Escribí un importe con hasta dos decimales.')).toBeInTheDocument();

    await user.clear(screen.getAllByPlaceholderText('0.00')[0]);
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '5000,5');
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/es/contracts/c-77'));
    // Importes como texto decimal, con la moneda de la garantía.
    expect(lastPost().body.guarantees).toEqual([
      expect.objectContaining({ type: 'Seguro_de_caucion', amount: '5000.50', currency: 'ARS', policyNumber: 'P-9' }),
    ]);
    expect(lastPost().body.rentAmount).toBe('100000.00');
    expect(lastPost().body.adjustmentType).toBe('UVA');
    expect(window.sessionStorage.getItem('realfy.contract-wizard:t1:u1')).toBeNull();
  });
});

describe('ContractForm — importes según el idioma (CP-3036)', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    apiClient.mockReset();
    router.push.mockReset();
    postResult = () => Promise.resolve({ id: 'c-77' });
    tenantDefaults = () => ({});
    mockApi();
  });

  async function toPrice(user: ReturnType<typeof userEvent.setup>) {
    const { container } = renderEs(<ContractForm />);
    await user.type(screen.getByPlaceholderText('Buscar propiedad'), 'Depto');
    await user.click(await screen.findByRole('button', { name: /Depto de prueba/ }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'Alquiler');
    fireEvent.change(container.querySelector('#contract-start')!, { target: { value: '2026-01-01' } });
    fireEvent.change(container.querySelector('#contract-end')!, { target: { value: '2027-12-31' } });
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await pickLessor(user, 'Propietaria', /Ana Propietaria/);
    await pickTenant(user);
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
  }

  it('«1.500» en español: alquiler, depósito, límite de reparaciones, garantía y locadores llegan como texto decimal exacto', async () => {
    const user = userEvent.setup({ delay: null });
    await toPrice(user);
    await user.type(screen.getByLabelText(/^Alquiler mensual/), '1.500');
    await user.type(screen.getByLabelText(/Depósito/), '2.000,50');
    await user.type(await screen.findByLabelText('Límite de reparaciones propio'), '1.500');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    await user.click(screen.getByRole('button', { name: /Agregar garantía/ }));
    await user.selectOptions(
      screen.getAllByRole('combobox').find((el) => el.textContent?.includes('Elegí el tipo'))!,
      'Seguro_de_caucion',
    );
    await user.type(screen.getAllByPlaceholderText('0.00')[0], '3.000');
    await user.click(screen.getByRole('button', { name: 'Guardar como borrador' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const { body } = lastPost();
    expect(body).toMatchObject({ rentAmount: '1500.00', depositAmount: '2000.50' });
    expect(body.liquidationRules).toMatchObject({ repairPreauthLimitAmount: '1500.00' });
    expect(body.guarantees[0]).toMatchObject({ amount: '3000.00' });
    expect(body.lessors).toEqual([{ personId: 'o-1', payoutPct: '100' }]);
  });

  it('«65.5» en español no pasa del paso de precio y se explica', async () => {
    const user = userEvent.setup({ delay: null });
    await toPrice(user);
    await user.type(screen.getByLabelText(/^Alquiler mensual/), '65.5');
    await user.selectOptions(screen.getByLabelText(/^Índice o tipo de ajuste/), 'IPC');
    await user.selectOptions(screen.getByLabelText(/^Cada cuánto se ajusta/), 'Trimestral');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect((await screen.findAllByText(/Usá coma para los decimales y punto para los miles/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Guardar como borrador' })).not.toBeInTheDocument();
  });

  it('CP-3041 — un borrador sin idioma (formato anterior) no se convierte: lo que tiene punto o coma se vacía y se lista', async () => {
    window.sessionStorage.setItem(
      'realfy.contract-wizard:t1:u1',
      JSON.stringify({ form: { ...INITIAL_FOR_TEST, rentAmount: '1.500', depositAmount: '150.000', repairPreauthLimit: '1,500', customAdjustmentPct: '2000' }, step: 2 }),
    );
    renderEs(<ContractForm />);
    expect(await screen.findByLabelText(/^Alquiler mensual/)).toHaveValue('');
    expect(screen.getByLabelText(/Depósito/)).toHaveValue('');
    expect(screen.getByLabelText('Límite de reparaciones propio')).toHaveValue('');
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(/Alquiler mensual/);
    expect(notice).toHaveTextContent(/Depósito/);
    expect(notice).toHaveTextContent(/Límite de reparaciones/);
    expect(notice).not.toHaveTextContent(/Porcentaje de ajuste/);
  });

  it('CP-3041 — un borrador sin idioma con solo dígitos se conserva', async () => {
    window.sessionStorage.setItem(
      'realfy.contract-wizard:t1:u1',
      JSON.stringify({ form: { ...INITIAL_FOR_TEST, rentAmount: '150000', depositAmount: '2000' }, step: 2 }),
    );
    renderEs(<ContractForm />);
    expect(await screen.findByLabelText(/^Alquiler mensual/)).toHaveValue('150000');
    expect(screen.getByLabelText(/Depósito/)).toHaveValue('2000');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('CP-3041 — un borrador de otro idioma con un texto ilegible o ambiguo vacía el campo y lo lista, sin reinterpretarlo', async () => {
    window.sessionStorage.setItem(
      'realfy.contract-wizard:t1:u1',
      JSON.stringify({ form: { ...INITIAL_FOR_TEST, rentAmount: '65.5', customAdjustmentPct: '1.500', depositAmount: '1,500.50' }, step: 2, locale: 'es' }),
    );
    // El borrador dice español y se restaura en español: «65.5» y «1.500» (ambiguo en un porcentaje) no se leen.
    renderEs(<ContractForm />);
    expect(await screen.findByLabelText(/^Alquiler mensual/)).toHaveValue('');
    expect(screen.getByLabelText(/Depósito/)).toHaveValue('');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Alquiler mensual/);
  });

  it('CP-3041 — reformatFormNumbers: ida y vuelta es→en→es exacta; ilegible o ambiguo se vacía y se lista', () => {
    const base = { ...INITIAL_FOR_TEST, rentAmount: '1.500,5', depositAmount: '2.000', customAdjustmentPct: '12,5' } as WizardForm;
    const toEn = reformatFormNumbers(base, 'es', 'en');
    expect(toEn.dropped).toEqual([]);
    expect(toEn.form).toMatchObject({ rentAmount: '1500.5', depositAmount: '2000', customAdjustmentPct: '12.5' });
    const back = reformatFormNumbers(toEn.form, 'en', 'es');
    expect(back.dropped).toEqual([]);
    expect(back.form).toMatchObject({ rentAmount: '1500,5', depositAmount: '2000', customAdjustmentPct: '12,5' });

    const bad = reformatFormNumbers({ ...base, rentAmount: '65.5', customAdjustmentPct: '1.500' } as WizardForm, 'es', 'en');
    expect(bad.form).toMatchObject({ rentAmount: '', customAdjustmentPct: '' });
    expect(bad.dropped.map((d) => d.field)).toEqual(['rentAmount', 'customAdjustmentPct']);

    const legacy = reformatFormNumbers({ ...base, rentAmount: '1.500', depositAmount: '150.000', repairPreauthLimit: '1,500' } as WizardForm, 'legacy', 'es');
    expect(legacy.form).toMatchObject({ rentAmount: '', depositAmount: '', repairPreauthLimit: '' });
    expect(legacy.dropped.map((d) => d.field)).toEqual(['rentAmount', 'depositAmount', 'customAdjustmentPct', 'repairPreauthLimit']);
  });

  it('CP-3037 — un borrador guardado en inglés se reescribe en español y guarda el idioma', async () => {
    window.sessionStorage.setItem(
      'realfy.contract-wizard:t1:u1',
      JSON.stringify({ form: { ...INITIAL_FOR_TEST, rentAmount: '1,500.50', depositAmount: '2,000' }, step: 2, locale: 'en' }),
    );
    renderEs(<ContractForm />);
    expect(await screen.findByLabelText(/^Alquiler mensual/)).toHaveValue('1500,5');
    expect(screen.getByLabelText(/Depósito/)).toHaveValue('2000');
    await waitFor(() => {
      expect(JSON.parse(window.sessionStorage.getItem('realfy.contract-wizard:t1:u1')!).locale).toBe('es');
    });
  });
});

