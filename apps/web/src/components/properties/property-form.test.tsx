// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '@/i18n/messages/en.json';
import { renderEs } from '../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { CreatePropertySchema, TransitionPropertyStateSchema, UpdatePropertySchema } from '@realfy/shared';
import { expectValidBody, sentBody } from '@/test-support/api-body';
import { PropertyForm, type PropertyData } from './property-form';

const existing: PropertyData = {
  id: 'pr-1',
  title: 'Departamento de prueba',
  description: 'Luminoso',
  type: 'Departamento',
  street: 'Calle Inventada',
  number: '123',
  floor: '',
  apartment: '',
  city: 'Ciudad Ficticia',
  province: '',
  postalCode: '1425',
  latitude: '',
  longitude: '',
  cadastralId: '',
  parentPropertyId: '',
  totalArea: '50',
  rooms: '3',
  bedrooms: '',
  bathrooms: '',
  garages: '',
  age: '',
  orientation: '',
  price: '100000',
  currency: 'USD',
  amenities: ['Pileta'],
  operations: [{ id: 'op-1', operationType: 'Alquiler', state: 'Disponible' }],
  priceHistory: [{ id: 'ph-1', price: '90000', currency: 'USD', changedAt: '2026-03-10T12:00:00.000Z' }],
};

describe('PropertyForm', () => {
  beforeEach(() => {
    apiClient.mockReset();
  });

  it('las etiquetas se asocian a sus controles y título y tipo son obligatorios', () => {
    renderEs(<PropertyForm mode="create" />);
    expect(screen.getByLabelText(/^Título/)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(/^Tipo de propiedad/)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(/^Descripción/).tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText(/^Superficie total/)).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText(/^Superficie total/)).toHaveAttribute('inputmode', 'decimal');
  });

  it('no envía sin título ni tipo y marca los campos inválidos', async () => {
    const user = userEvent.setup();
    renderEs(<PropertyForm mode="create" />);
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(apiClient).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Título/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^Tipo de propiedad/)).toHaveAccessibleDescription('Este campo es obligatorio');
    await waitFor(() => expect(screen.getByLabelText(/^Título/)).toHaveFocus());
  });

  it('rechaza un precio negativo antes de enviar', async () => {
    const user = userEvent.setup();
    renderEs(<PropertyForm mode="create" />);
    await user.type(screen.getByLabelText(/^Título/), 'Casa');
    await user.selectOptions(screen.getByLabelText(/^Tipo de propiedad/), 'Casa');
    await user.type(screen.getByLabelText(/^Precio/), '-5');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(apiClient).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Precio/)).toHaveAccessibleDescription('El valor debe ser positivo');
  });

  it('CP-2090 — crea la propiedad y su operación inicial en un solo pedido que cumple el esquema compartido', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    apiClient.mockResolvedValueOnce({ id: 'pr-9' });
    renderEs(<PropertyForm mode="create" onSuccess={onSuccess} />);
    await user.type(screen.getByLabelText(/^Título/), 'Casa de prueba');
    await user.selectOptions(screen.getByLabelText(/^Tipo de propiedad/), 'Casa');
    await user.type(screen.getByLabelText(/^Descripción/), 'Texto');
    await user.type(screen.getByLabelText(/^Calle/), 'Calle Inventada');
    await user.selectOptions(screen.getByLabelText(/^Provincia/), 'Córdoba');
    await user.type(screen.getByLabelText(/^Código postal/), '5000');
    await user.type(screen.getByLabelText(/^Superficie total/), '80');
    await user.type(screen.getByLabelText(/^Ambientes/), '3');
    await user.type(screen.getByLabelText(/^Precio/), '1500');
    await user.selectOptions(screen.getByLabelText(/^Moneda/), 'ARS');
    await user.selectOptions(screen.getByLabelText(/^Tipo de operación/), 'Venta');
    await user.selectOptions(screen.getByLabelText(/^Estado de la operación/), 'Borrador');
    await user.click(screen.getByRole('button', { name: 'Terraza' }));
    expect(screen.getByRole('button', { name: 'Terraza' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Terraza' }));
    await user.click(screen.getByRole('button', { name: 'Jardín' }));
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pr-9'));
    expect(apiClient).toHaveBeenCalledTimes(1);
    const body = sentBody(apiClient.mock.calls, '/properties', 'POST');
    expect(body).toMatchObject({
      title: 'Casa de prueba',
      type: 'Casa',
      description: 'Texto',
      street: 'Calle Inventada',
      province: 'Córdoba',
      zipCode: '5000',
      area: 80,
      rooms: 3,
      price: 1500,
      currency: 'ARS',
      amenities: ['Jardin'],
      initialOperation: { operationType: 'Venta', state: 'Borrador' },
    });
    expect(body).not.toHaveProperty('postalCode');
    expectValidBody(CreatePropertySchema, body);
  });

  it('CP-2091 — el estado inicial solo ofrece Borrador y Disponible', async () => {
    const user = userEvent.setup();
    renderEs(<PropertyForm mode="create" />);
    await user.selectOptions(screen.getByLabelText(/^Tipo de operación/), 'Alquiler');
    const options = within(screen.getByLabelText(/^Estado de la operación/)).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Borrador', 'Disponible']);
  });

  it('CP-2092 — si el alta falla no queda nada a medias: un solo pedido y el error a la vista', async () => {
    const user = userEvent.setup();
    apiClient.mockRejectedValueOnce(new ApiRequestError(400, 'UNMAPPED_TEST_CODE', 'Dato inválido'));
    renderEs(<PropertyForm mode="create" />);
    await user.type(screen.getByLabelText(/^Título/), 'Casa');
    await user.selectOptions(screen.getByLabelText(/^Tipo de propiedad/), 'Casa');
    await user.selectOptions(screen.getByLabelText(/^Tipo de operación/), 'Venta');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(await screen.findByText('Dato inválido')).toBeInTheDocument();
    expect(apiClient).toHaveBeenCalledTimes(1);
  });

  it('en edición hace PATCH, muestra el historial de precios y las operaciones', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={onSuccess} />);
    expect(screen.getByLabelText(/^Título/)).toHaveValue('Departamento de prueba');
    expect(screen.getByText('Historial de precios')).toBeInTheDocument();
    expect(screen.getByText('Alquiler')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pileta' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pr-1'));
    expect(apiClient.mock.calls[0][0]).toBe('/properties/pr-1');
    expect(apiClient.mock.calls[0][1].method).toBe('PATCH');
  });

  it('CP-2093 — al editar, vaciar los campos opcionales y la última comodidad manda null y []', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.clear(screen.getByLabelText(/^Descripción/));
    await user.clear(screen.getByLabelText(/^Código postal/));
    await user.clear(screen.getByLabelText(/^Ambientes/));
    await user.clear(screen.getByLabelText(/^Precio/));
    await user.click(screen.getByRole('button', { name: 'Pileta' }));
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH');
    expect(body).toMatchObject({ description: null, zipCode: null, rooms: null, price: null, amenities: [] });
    expectValidBody(UpdatePropertySchema, body);
  });

  it('CP-2094 — el código postal, el catastro y las coordenadas viajan con los nombres de la API', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Nomenclatura catastral/), 'C1-S5-P12');
    await user.type(screen.getByLabelText(/^Latitud/), '-34.6');
    await user.type(screen.getByLabelText(/^Longitud/), '-58.4');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH');
    expect(body).toMatchObject({ zipCode: '1425', cadastralId: 'C1-S5-P12', latitude: -34.6, longitude: -58.4 });
    expectValidBody(UpdatePropertySchema, body);
  });

  it('CP-2095 — el edificio de la unidad se elige con búsqueda y se puede quitar', async () => {
    const user = userEvent.setup();
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/properties/ed-1') return { id: 'ed-1', title: 'Edificio Central' };
      return {};
    });
    renderEs(
      <PropertyForm mode="edit" propertyId="pr-1" initialData={{ ...existing, parentPropertyId: 'ed-1' }} onSuccess={vi.fn()} />,
    );
    expect(await screen.findByText('Edificio Central')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Cambiar la propiedad Edificio Central/ }));
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(apiClient.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(true));
    const body = sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH');
    expect(body.parentPropertyId).toBeNull();
    expectValidBody(UpdatePropertySchema, body);
  });

  it('agrega una operación y cambia su estado sin salir del formulario', async () => {
    const user = userEvent.setup();
    apiClient
      .mockResolvedValueOnce({ id: 'op-2', operationType: 'Venta', state: 'Disponible' })
      .mockResolvedValueOnce({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} />);
    await user.selectOptions(screen.getByLabelText(/^Tipo de operación/), 'Venta');
    await user.click(screen.getByRole('button', { name: 'Agregar operación' }));
    await waitFor(() => expect(apiClient.mock.calls[0][0]).toBe('/properties/pr-1/operations'));
    expect(await screen.findByText('Venta')).toBeInTheDocument();
    // El tipo ya agregado deja de ofrecerse.
    expect(within(screen.getByLabelText(/^Tipo de operación/)).queryByRole('option', { name: 'Venta' })).not.toBeInTheDocument();

    const row = screen.getByText('Alquiler').closest('div[class*="flex-col"]') as HTMLElement;
    const transitions = within(row).getAllByRole('button');
    await user.click(transitions[0]);
    await waitFor(() => expect(apiClient.mock.calls[1][0]).toMatch(/\/operations\/op-1\/state$/));
    // El cuerpo real, con el id de la ruta que agrega el servicio, cumple el esquema compartido.
    const body = sentBody(apiClient.mock.calls, /\/operations\/op-1\/state$/, 'PATCH');
    expect(body).toHaveProperty('toState');
    expectValidBody(TransitionPropertyStateSchema, { ...body, operationId: '2f1b9a58-6d1c-4b43-9a7e-0f3f5d3a1c11' });
  });

  it('un error de la API al guardar se muestra y no pisa los datos cargados', async () => {
    const user = userEvent.setup();
    apiClient.mockRejectedValue(new ApiRequestError(400, 'BAD', 'Dato inválido', { message: 'Dato inválido' }));
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} />);
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(await screen.findByText('Dato inválido')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Título/)).toHaveValue('Departamento de prueba');
  });

  it('un error que no es de la API muestra el texto genérico y cancelar avisa', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    apiClient.mockRejectedValue(new Error('caída'));
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onCancel={onCancel} />);
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(await screen.findByText(/No se pudo guardar la propiedad/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('CP-2166 — en español la coma es el decimal y el punto separa los miles: «65,5», «1.500,25» y «150.000»', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.clear(screen.getByLabelText(/^Superficie total/));
    await user.type(screen.getByLabelText(/^Superficie total/), '65,5');
    await user.clear(screen.getByLabelText(/^Precio/));
    await user.type(screen.getByLabelText(/^Precio/), '150.000');
    await user.type(screen.getByLabelText(/^Latitud/), '-34.60371234567');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH');
    // «150.000» es ciento cincuenta mil, no 150.
    expect(body).toMatchObject({ area: 65.5, price: 150000, latitude: -34.60371234567 });
    expectValidBody(UpdatePropertySchema, body);
  });

  it('CP-2166 — «1.500,5» de superficie y «1.500,25» de precio son mil quinientos con decimales', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.clear(screen.getByLabelText(/^Superficie total/));
    await user.type(screen.getByLabelText(/^Superficie total/), '1.500,5');
    await user.clear(screen.getByLabelText(/^Precio/));
    await user.type(screen.getByLabelText(/^Precio/), '1.500,25');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH')).toMatchObject({ area: 1500.5, price: 1500.25 });
  });

  it.each([
    ['65.5', /Usá coma para los decimales/],
    // CP-3043: un solo grupo de tres cifras en una superficie es ambiguo (¿1,5 o 1500?)
    ['1.500', /Es ambiguo/],
    ['1,500.25', /Usá coma para los decimales/],
    ['abc', 'Ingresá un número válido'],
    ['1e3', 'Ingresá un número válido'],
    ['65,5m2', 'Ingresá un número válido'],
    ['0', 'El valor debe ser positivo'],
    ['-5', 'El valor debe ser positivo'],
  ])('CP-2166 — superficie «%s» marca el campo con su aviso y bloquea el guardado: nunca se manda null', async (text, message) => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.clear(screen.getByLabelText(/^Superficie total/));
    await user.type(screen.getByLabelText(/^Superficie total/), text);
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(screen.getByLabelText(/^Superficie total/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^Superficie total/)).toHaveAccessibleDescription(message);
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-2166 — los ambientes son enteros: «2,5» se rechaza; el precio no puede ser cero', async () => {
    const user = userEvent.setup();
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.clear(screen.getByLabelText(/^Ambientes/));
    await user.type(screen.getByLabelText(/^Ambientes/), '2,5');
    await user.clear(screen.getByLabelText(/^Precio/));
    await user.type(screen.getByLabelText(/^Precio/), '0');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(screen.getByLabelText(/^Ambientes/)).toHaveAccessibleDescription('Tiene que ser un número entero, sin decimales.');
    expect(screen.getByLabelText(/^Precio/)).toHaveAccessibleDescription('El valor debe ser positivo');
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-2166 — latitud y longitud: el decimal es siempre el punto y una coma se rechaza con su aviso', async () => {
    const user = userEvent.setup();
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Latitud/), '-34,6037');
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    expect(screen.getByLabelText(/^Latitud/)).toHaveAccessibleDescription(/el decimal es un punto/);
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-2464 — las coordenadas son texto común (se puede escribir el signo menos en un teléfono) y el ejemplo usa punto', () => {
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    for (const label of [/^Latitud/, /^Longitud/]) {
      const input = screen.getByLabelText(label);
      expect(input).not.toHaveAttribute('inputmode');
      expect(input.getAttribute('placeholder')).toMatch(/^-\d+\.\d+$/);
    }
  });

  it('CP-2166 — una latitud ya guardada con muchos decimales no deja la ficha imposible de guardar', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={{ ...existing, latitude: '-34.603712345678' }} onSuccess={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH').latitude).toBe(-34.603712345678);
  });

  it('CP-2166 — en inglés es al revés: «65.5», «1,500» y «1,500.25»; «65,5» se rechaza', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />
      </NextIntlClientProvider>,
    );
    const area = screen.getByLabelText(/^Total area/);
    await user.clear(area);
    await user.type(area, '65,5');
    await user.click(screen.getByRole('button', { name: 'Save property' }));
    expect(area).toHaveAttribute('aria-invalid', 'true');
    expect(apiClient).not.toHaveBeenCalled();
    await user.clear(area);
    // CP-3043: «1,500» solo es ambiguo en una superficie (¿1.5 o 1500?)
    await user.type(area, '1,500');
    await user.click(screen.getByRole('button', { name: 'Save property' }));
    expect(area).toHaveAttribute('aria-invalid', 'true');
    expect(apiClient).not.toHaveBeenCalled();
    await user.clear(area);
    await user.type(area, '1,500.5');
    await user.clear(screen.getByLabelText(/^Price/));
    await user.type(screen.getByLabelText(/^Price/), '1,500.25');
    await user.click(screen.getByRole('button', { name: 'Save property' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH')).toMatchObject({ area: 1500.5, price: 1500.25 });
  });

  it('CP-2166 — solo un campo realmente vacío se manda como null', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(<PropertyForm mode="edit" propertyId="pr-1" initialData={existing} onSuccess={vi.fn()} />);
    await user.clear(screen.getByLabelText(/^Superficie total/));
    await user.click(screen.getByRole('button', { name: 'Guardar propiedad' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/properties/pr-1', 'PATCH').area).toBeNull();
  });
});
