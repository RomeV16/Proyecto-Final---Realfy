// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const readAccess = vi.hoisted(() => ({ loading: false }));
vi.mock('@/lib/read-access', () => ({
  useReadAccess: () => (readAccess.loading ? null : { 'persons.document': false, 'persons.bankAccounts': false }),
}));

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { CreateProviderProfileSchema } from '@realfy/shared';
import { expectValidBody, sentBody } from '@/test-support/api-body';
import { ProviderForm, parseList, providerBody } from './provider-form';

describe('ProviderForm', () => {
  beforeEach(() => {
    apiClient.mockReset();
  });

  it('parseList limpia, descarta vacíos y repetidos', () => {
    expect(parseList(' Plomería, ,Gas,Plomería ')).toEqual(['Plomería', 'Gas']);
  });

  it('CP-3132 — la edición del proveedor no se puede guardar mientras la política de lectura carga', async () => {
    readAccess.loading = true;
    renderEs(
      <ProviderForm
        mode="edit"
        providerId="pv-1"
        initial={{ firstName: 'A', lastName: 'B', rubros: 'Gas', coverageZones: 'CABA' }}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /Guardar/ })).toBeDisabled();
    readAccess.loading = false;
  });

  it('CP-4312 — al editar sin permiso para ver documentos el CUIT lo dice en el campo y el PATCH no lo incluye', async () => {
    const user = userEvent.setup({ delay: null });
    apiClient.mockResolvedValue({});
    renderEs(
      <ProviderForm
        mode="edit"
        providerId="pv-1"
        initial={{ firstName: 'A', lastName: 'B', rubros: 'Gas', coverageZones: 'CABA' }}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('CUIT / CUIL')).toHaveAttribute('placeholder', 'Oculto por la política');
    await user.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/providers/pv-1', 'PATCH')).not.toHaveProperty('cuit');
  });

  it('CP-3128 — providerBody no manda vacío al editar el CUIT que la política le oculta al rol; si lo escribe, sí', () => {
    const values = { firstName: 'A', lastName: 'B', email: '', phone: '', cuit: '', rubros: 'Gas', coverageZones: 'CABA', notes: '' };
    expect(providerBody(values, 'edit', false)).not.toHaveProperty('cuit');
    expect(providerBody(values, 'edit', true)).toMatchObject({ cuit: null });
    expect(providerBody({ ...values, cuit: '20-11111111-2' }, 'edit', false)).toMatchObject({ cuit: '20-11111111-2' });
  });

  it('providerBody omite lo vacío al crear y manda null al editar', () => {
    const values = { firstName: ' Ana ', lastName: 'P', email: '', phone: '', cuit: '', rubros: 'A', coverageZones: 'Z', notes: '' };
    expect(providerBody(values, 'create')).toEqual({ firstName: 'Ana', lastName: 'P', rubros: ['A'], coverageZones: ['Z'] });
    expect(providerBody(values, 'edit')).toMatchObject({ email: null, phone: null, notes: null });
  });

  it('CP-2115 — el alta manda un cuerpo que cumple el esquema del perfil y avisa el id', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    apiClient.mockResolvedValue({ id: 'pv-9' });
    renderEs(<ProviderForm mode="create" onSaved={onSaved} />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Tito');
    await user.type(screen.getByLabelText(/^Apellido/), 'Inventado');
    await user.type(screen.getByLabelText(/^Rubros/), 'Plomería, Gas');
    await user.type(screen.getByLabelText(/^Zonas de cobertura/), 'Norte');
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('pv-9'));
    const body = sentBody(apiClient.mock.calls, '/providers', 'POST');
    expect(body).toEqual({ firstName: 'Tito', lastName: 'Inventado', rubros: ['Plomería', 'Gas'], coverageZones: ['Norte'] });
    // El servicio le suma el id de la persona recién creada antes de validar el perfil.
    expectValidBody(CreateProviderProfileSchema, { ...body, personId: '2f1b9a58-6d1c-4b43-9a7e-0f3f5d3a1c11' });
  });

  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/^Nombre/), 'Tito');
    await user.type(screen.getByLabelText(/^Apellido/), 'Inventado');
    await user.type(screen.getByLabelText(/^Rubros/), 'Gas');
    await user.type(screen.getByLabelText(/^Zonas de cobertura/), 'Norte');
  }

  it('CP-2470 — el alta tiene campo CUIT: se formatea al escribir, se rechaza un dígito verificador incorrecto y se manda el válido', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({ id: 'pv-9' });
    const onSaved = vi.fn();
    renderEs(<ProviderForm mode="create" onSaved={onSaved} />);
    await fill(user);
    await user.type(screen.getByLabelText(/^CUIT/), '20123456787');
    expect(screen.getByLabelText(/^CUIT/)).toHaveValue('20-12345678-7');
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    expect(await screen.findByText(/El CUIT o CUIL no es válido/)).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText(/^CUIT/));
    await user.type(screen.getByLabelText(/^CUIT/), '20123456786');
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('pv-9'));
    expect(sentBody(apiClient.mock.calls, '/providers', 'POST').cuit).toBe('20-12345678-6');
  });

  it('CP-2470 — si el CUIT era de una persona que ya existía avisa que se reutilizó y qué datos no se cambiaron, antes de seguir', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    apiClient.mockResolvedValue({ id: 'pe-1', reused: true, ignoredFields: ['firstName', 'lastName', 'phone'] });
    renderEs(<ProviderForm mode="create" onSaved={onSaved} />);
    await fill(user);
    await user.type(screen.getByLabelText(/^CUIT/), '20123456786');
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    expect(await screen.findByText(/Ya había una persona con ese CUIT/)).toBeInTheDocument();
    expect(screen.getByText(/No se cambiaron sus datos actuales \(Nombre, Apellido, Teléfono\)/)).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Ir al proveedor' }));
    expect(onSaved).toHaveBeenCalledWith('pe-1');
  });

  it('un error de la API se muestra y el formulario sigue editable', async () => {
    const user = userEvent.setup();
    apiClient.mockRejectedValue(new ApiRequestError(400, 'UNMAPPED_TEST_CODE', 'Correo inválido'));
    renderEs(<ProviderForm mode="create" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Tito');
    await user.type(screen.getByLabelText(/^Apellido/), 'Inventado');
    await user.type(screen.getByLabelText(/^Rubros/), 'Gas');
    await user.type(screen.getByLabelText(/^Zonas de cobertura/), 'Norte');
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    expect(await screen.findByText('Correo inválido')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar proveedor' })).toBeEnabled();
  });
  it('CP-3652 — si el correo o el teléfono es de otra persona, muestra la coincidencia y reintenta con su id al confirmar que es otra', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    apiClient
      .mockRejectedValueOnce(
        new ApiRequestError(409, 'PERSON_POSSIBLE_DUPLICATE', 'x', {
          error: 'PERSON_POSSIBLE_DUPLICATE',
          warnings: [{ personId: 'p-1', displayName: 'Ana Plomera', field: 'email', roles: [], deleted: false }],
        }),
      )
      .mockResolvedValueOnce({ id: 'pv-10' });
    renderEs(<ProviderForm mode="create" onSaved={onSaved} />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    expect(await screen.findByText('Ana Plomera')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Guardar proveedor' });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Es otra persona: crearla igual' }));
    await user.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('pv-10'));
    expect(sentBody(apiClient.mock.calls, '/providers', 'POST').acknowledgeDuplicates).toEqual(['p-1']);
  });
});
