// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { CreatePersonSchema } from '@realfy/shared';
import { expectValidBody, sentBody } from '@/test-support/api-body';
import { PersonQuickCreateDialog, valuesFromText } from './person-quick-create-dialog';

const OTHER = '2f1b9a58-6d1c-4b43-9a7e-0f3f5d3a1c11';
const warning = { personId: OTHER, displayName: 'Ana Familia', field: 'email', roles: ['Inquilino'], deleted: false };
const blocking = { personId: OTHER, displayName: 'Beto Uno', field: 'dni', roles: [], deleted: false };

function setup(props: Partial<React.ComponentProps<typeof PersonQuickCreateDialog>> = {}) {
  const onSelected = vi.fn();
  const onClose = vi.fn();
  renderEs(
    <PersonQuickCreateDialog open onClose={onClose} onSelected={onSelected} title="Nuevo inquilino" requiredRoles={['Inquilino']} {...props} />,
  );
  return { onSelected, onClose, user: userEvent.setup() };
}

const calls = (path: string, method?: string) => apiClient.mock.calls.filter(([p, o]) => p === path && (!method || o?.method === method));
const create = () => screen.getByRole('button', { name: 'Crear persona' });
async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
  await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
}

describe('valuesFromText (CP-4361)', () => {
  it('CP-4361 — reparte lo escrito: nombre y apellido, o CUIT o DNI si son dígitos', () => {
    expect(valuesFromText(undefined)).toMatchObject({ firstName: '', lastName: '', cuit: '', dni: '' });
    expect(valuesFromText('  Ana  María Pérez ')).toMatchObject({ firstName: 'Ana', lastName: 'María Pérez' });
    expect(valuesFromText('Ana')).toMatchObject({ firstName: 'Ana', lastName: '' });
    expect(valuesFromText('20123456786')).toMatchObject({ cuit: '20-12345678-6', dni: '' });
    expect(valuesFromText('12.345.678')).toMatchObject({ dni: '12.345.678', cuit: '' });
  });
});

describe('PersonQuickCreateDialog', () => {
  beforeEach(() => {
    apiClient.mockReset();
    apiClient.mockImplementation((path: string) => Promise.resolve(path === '/persons/match' ? { blocking: [], warnings: [] } : { id: 'pe-1' }));
  });

  it('CP-4360 — crea la persona con el rol obligatorio, la entrega y se cierra sin navegar', async () => {
    const { user, onSelected, onClose } = setup({ defaultRoles: ['Garante'] });
    await fillBasics(user);
    await user.click(create());
    await waitFor(() => expect(onSelected).toHaveBeenCalledWith({ id: 'pe-1', firstName: 'Ana', lastName: 'Prueba' }));
    expect(onClose).toHaveBeenCalled();
    const body = sentBody(apiClient.mock.calls, '/persons', 'POST');
    expect(body).toMatchObject({ firstName: 'Ana', lastName: 'Prueba', roles: ['Inquilino', 'Garante'] });
    expectValidBody(CreatePersonSchema, body);
  });

  it('CP-4361 — lo escrito en el buscador llega a los campos', async () => {
    setup({ initialText: 'Luisa Fuentes' });
    expect(screen.getByLabelText(/^Nombre/)).toHaveValue('Luisa');
    expect(screen.getByLabelText(/^Apellido/)).toHaveValue('Fuentes');
  });

  it('CP-4362 — «Más datos» despliega el resto y esos datos viajan; sin ellos no se mandan', async () => {
    const { user } = setup({ requiredRoles: [] });
    expect(screen.queryByLabelText('Domicilio')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Más datos' }));
    await user.type(screen.getByLabelText('Domicilio'), 'Calle Ficticia 123');
    await fillBasics(user);
    await user.click(create());
    await waitFor(() => expect(calls('/persons', 'POST')).toHaveLength(1));
    const body = sentBody(apiClient.mock.calls, '/persons', 'POST');
    expect(body).toMatchObject({ address: 'Calle Ficticia 123' });
    expect(body).not.toHaveProperty('roles');
    expect(body).not.toHaveProperty('phone2');
  });

  it('CP-4363 — si otra persona tiene el mismo correo, avisa dentro del diálogo y pide confirmar que es otra', async () => {
    apiClient.mockImplementation((path: string) =>
      Promise.resolve(path === '/persons/match' ? { blocking: [], warnings: [warning] } : { id: 'pe-2' }),
    );
    const { user, onSelected } = setup();
    await fillBasics(user);
    await user.type(screen.getByLabelText(/^Correo electrónico/), 'casa@ejemplo.test');
    await user.tab();
    await screen.findByText('Ana Familia');
    expect(create()).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Es otra persona: crearla igual' }));
    await user.click(create());
    await waitFor(() => expect(onSelected).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/persons', 'POST').acknowledgeDuplicates).toEqual([OTHER]);
  });

  it('CP-4364 — si la API devuelve 409 con una coincidencia nueva al guardar, el aviso se rearma y no se cierra', async () => {
    apiClient.mockImplementation((path: string) =>
      path === '/persons/match'
        ? Promise.resolve({ blocking: [], warnings: [] })
        : Promise.reject(new ApiRequestError(409, 'PERSON_POSSIBLE_DUPLICATE', 'x', { error: 'PERSON_POSSIBLE_DUPLICATE', warnings: [warning] })),
    );
    const { user, onClose } = setup();
    await fillBasics(user);
    await user.click(create());
    expect(await screen.findByText('Ana Familia')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Es otra persona: crearla igual' })).not.toBeChecked();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CP-4365 — «Usar esta persona» no crea nada: le agrega solo el rol que le falta y la entrega', async () => {
    apiClient.mockImplementation((path: string, init?: { method?: string }) => {
      if (path === '/persons/match') return Promise.resolve({ blocking: [], warnings: [warning] });
      if (path === `/persons/${OTHER}` && !init?.method) {
        return Promise.resolve({ id: OTHER, firstName: 'Ana', lastName: 'Familia', roles: [{ role: 'Garante' }] });
      }
      return Promise.resolve({});
    });
    const { user, onSelected, onClose } = setup({ requiredRoles: ['Garante', 'Inquilino'] });
    await fillBasics(user);
    await user.type(screen.getByLabelText(/^Correo electrónico/), 'casa@ejemplo.test');
    await user.tab();
    await user.click(await screen.findByRole('button', { name: 'Usar esta persona' }));
    await waitFor(() => expect(onSelected).toHaveBeenCalledWith({ id: OTHER, firstName: 'Ana', lastName: 'Familia', deletedAt: null }));
    expect(onClose).toHaveBeenCalled();
    expect(calls('/persons', 'POST')).toHaveLength(0);
    const roleCalls = calls(`/persons/${OTHER}/roles`, 'POST');
    expect(roleCalls).toHaveLength(1);
    expect(JSON.parse(roleCalls[0][1].body)).toEqual({ role: 'Inquilino' });
  });

  it('CP-4366 — si no se puede usar a la persona lo dice y el diálogo sigue abierto', async () => {
    apiClient.mockImplementation((path: string) =>
      path === '/persons/match' ? Promise.resolve({ blocking: [], warnings: [warning] }) : Promise.reject(new Error('red')),
    );
    const { user, onSelected, onClose } = setup();
    await fillBasics(user);
    await user.type(screen.getByLabelText(/^Correo electrónico/), 'casa@ejemplo.test');
    await user.tab();
    await user.click(await screen.findByRole('button', { name: 'Usar esta persona' }));
    expect(await screen.findByText(/No se pudo usar a la persona|red/)).toBeInTheDocument();
    expect(onSelected).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CP-4367 — un DNI repetido bloquea, ofrece usar a esa persona y su ficha abre en otra pestaña', async () => {
    apiClient.mockImplementation((path: string) =>
      Promise.resolve(path === '/persons/match' ? { blocking: [blocking], warnings: [] } : { id: 'pe-3' }),
    );
    const { user } = setup();
    await fillBasics(user);
    await user.type(screen.getByLabelText('Documento (DNI)'), '12345678');
    await user.tab();
    expect(await screen.findByText(/Ya hay una persona con ese DNI: Beto Uno/)).toBeInTheDocument();
    expect(create()).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Ver ficha' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('button', { name: 'Usar esta persona' })).toBeInTheDocument();
  });

  it('CP-4368 — un error de la API (CUIT repetido) se muestra y no cierra ni entrega nada', async () => {
    apiClient.mockImplementation((path: string) =>
      path === '/persons/match'
        ? Promise.resolve({ blocking: [], warnings: [] })
        : Promise.reject(new ApiRequestError(409, 'PERSON_CUIT_EXISTS', 'Ya existe una persona con ese CUIT', { error: 'PERSON_CUIT_EXISTS' })),
    );
    const { user, onSelected, onClose } = setup();
    await fillBasics(user);
    await user.click(create());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onSelected).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CP-4369 — sin nombre ni apellido valida en el diálogo y no manda nada; cancelar cierra', async () => {
    const { user, onClose } = setup();
    await user.click(create());
    expect(calls('/persons', 'POST')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenCalled();
  });
});
