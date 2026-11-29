// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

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

  it('providerBody omite lo vacío al crear y manda null al editar', () => {
    const values = { firstName: ' Ana ', lastName: 'P', email: '', phone: '', rubros: 'A', coverageZones: 'Z', notes: '' };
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

  it('un error de la API se muestra y el formulario sigue editable', async () => {
    const user = userEvent.setup();
    apiClient.mockRejectedValue(new ApiRequestError(400, 'VALIDATION_ERROR', 'Correo inválido'));
    renderEs(<ProviderForm mode="create" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Tito');
    await user.type(screen.getByLabelText(/^Apellido/), 'Inventado');
    await user.type(screen.getByLabelText(/^Rubros/), 'Gas');
    await user.type(screen.getByLabelText(/^Zonas de cobertura/), 'Norte');
    await user.click(screen.getByRole('button', { name: 'Guardar proveedor' }));
    expect(await screen.findByText('Correo inválido')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar proveedor' })).toBeEnabled();
  });
});
