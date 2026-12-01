// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, readAccess } = vi.hoisted(() => ({ apiClient: vi.fn(), readAccess: { document: true, loading: false } }));

// La política de lectura del rol: por defecto lo lee todo; un caso la cierra para los documentos.
vi.mock('@/lib/read-access', () => ({
  useReadAccess: () => (readAccess.loading ? null : { 'persons.document': readAccess.document, 'persons.bankAccounts': true }),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import { CreatePersonSchema, UpdatePersonSchema } from '@realfy/shared';
import { expectValidBody, sentBody } from '@/test-support/api-body';
import { PersonForm, type PersonFormData } from './person-form';

const existing: PersonFormData = {
  id: 'pe-1',
  firstName: 'Luis',
  lastName: 'Inventado',
  email: 'luis@prueba.test',
  phone: '',
  phone2: '',
  cuit: '',
  fiscalCondition: '',
  bankName: '',
  cbu: '',
  bankAlias: '',
  notes: '',
};

describe('PersonForm', () => {
  beforeEach(() => {
    apiClient.mockReset();
    readAccess.document = true;
    readAccess.loading = false;
  });

  it('CP-3132 — mientras la política de lectura carga, la edición no se puede guardar (no manda nada)', async () => {
    readAccess.loading = true;
    const user = userEvent.setup({ delay: null });
    renderEs(<PersonForm mode="edit" personId="pe-1" initialData={{ ...existing, cuit: '' }} onSuccess={vi.fn()} />);
    const save = screen.getByRole('button', { name: /Guardar persona|Actualizando|Guardando/ });
    expect(save).toBeDisabled();
    await user.click(save);
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-3128 — sin permiso para ver documentos, al editar no manda vacíos el DNI ni el CUIT ocultos (los borraría); si los escribe, sí', async () => {
    readAccess.document = false;
    const user = userEvent.setup({ delay: null });
    apiClient.mockResolvedValue({});
    renderEs(<PersonForm mode="edit" personId="pe-1" initialData={{ ...existing, phone: '1111' }} onSuccess={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/persons/pe-1', 'PATCH');
    expect(body).not.toHaveProperty('cuit');
    expect(body).not.toHaveProperty('dni');
    apiClient.mockClear();
    await user.type(screen.getByLabelText('Documento (DNI)'), '30111222');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/persons/pe-1', 'PATCH')).toMatchObject({ dni: '30111222' });
  });

  it('CP-4311 — con el DNI y el CUIT ocultos, el formulario de edición lo dice en el campo y el PATCH no los incluye', async () => {
    readAccess.document = false;
    const user = userEvent.setup({ delay: null });
    apiClient.mockResolvedValue({});
    renderEs(<PersonForm mode="edit" personId="pe-1" initialData={{ ...existing, address: 'Calle 1' }} onSuccess={vi.fn()} />);
    expect(screen.getByLabelText('Documento (DNI)')).toHaveAttribute('placeholder', 'Oculto por la política');
    expect(screen.getByLabelText('CUIT / CUIL')).toHaveAttribute('placeholder', 'Oculto por la política');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/persons/pe-1', 'PATCH');
    expect(body).toMatchObject({ address: 'Calle 1' });
    expect(body).not.toHaveProperty('dni');
    expect(body).not.toHaveProperty('cuit');
  });

  it('cada campo tiene su etiqueta asociada y los obligatorios lo declaran', () => {
    renderEs(<PersonForm mode="create" />);
    expect(screen.getByLabelText(/^Nombre/)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(/^Apellido/)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(/^Correo electrónico/)).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText(/^CBU/)).toHaveAttribute('maxlength', '22');
  });

  it('no envía y muestra los errores de los campos obligatorios, con el foco en el primero', async () => {
    const user = userEvent.setup();
    renderEs(<PersonForm mode="create" />);
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    expect(apiClient).not.toHaveBeenCalled();
    const first = screen.getByLabelText(/^Nombre/);
    expect(first).toHaveAttribute('aria-invalid', 'true');
    expect(first).toHaveAccessibleDescription('Este campo es obligatorio');
    await waitFor(() => expect(first).toHaveFocus());
  });

  it('valida el formato del email y del CBU antes de enviar', async () => {
    const user = userEvent.setup();
    renderEs(<PersonForm mode="create" />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
    await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
    await user.type(screen.getByLabelText(/^Correo electrónico/), 'no-es-correo');
    await user.type(screen.getByLabelText(/^CBU/), '123');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    expect(apiClient).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Correo electrónico/)).toHaveAccessibleDescription('Ingresá un correo electrónico válido');
    expect(screen.getByLabelText(/^CBU/)).toHaveAccessibleDescription('El CBU debe tener exactamente 22 dígitos');
  });

  it('crea la persona y avisa el id; el CUIT se formatea y el CBU solo admite dígitos', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    apiClient.mockResolvedValue({ id: 'pe-9' });
    renderEs(<PersonForm mode="create" onSuccess={onSuccess} />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
    await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
    await user.type(screen.getByLabelText(/^CUIT/), '20123456786');
    await user.type(screen.getByLabelText(/^CBU/), '12ab3456789012345678901234');
    await user.selectOptions(screen.getByLabelText(/Condición frente al IVA/), 'Monotributista');
    await user.type(screen.getByLabelText(/^Notas/), 'Nota de prueba');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pe-9'));
    // Además del alta, el formulario consulta las coincidencias del CUIT al salir del campo (CP-3650).
    expect(JSON.parse(apiClient.mock.calls.find(([p]) => p === '/persons/match')![1].body)).toEqual({ cuit: '20-12345678-6' });
    expect(sentBody(apiClient.mock.calls, '/persons', 'POST')).toEqual({
      firstName: 'Ana',
      lastName: 'Prueba',
      cuit: '20-12345678-6',
      cbu: "1234567890123456789012",
      fiscalCondition: 'Monotributista',
      notes: 'Nota de prueba',
    });
  });

  it('en edición hace PATCH sobre la persona y cancela con el botón', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const onCancel = vi.fn();
    apiClient.mockResolvedValue({});
    renderEs(<PersonForm mode="edit" personId="pe-1" initialData={existing} onSuccess={onSuccess} onCancel={onCancel} />);
    expect(screen.getByLabelText(/^Nombre/)).toHaveValue('Luis');
    await user.clear(screen.getByLabelText(/^Apellido/));
    await user.type(screen.getByLabelText(/^Apellido/), 'Cambiado');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pe-1'));
    expect(sentBody(apiClient.mock.calls, '/persons/pe-1', 'PATCH')).toMatchObject({ lastName: 'Cambiado' });
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('muestra el mensaje de la API y lo asigna al campo si el error trae campos', async () => {
    const user = userEvent.setup();
    apiClient.mockRejectedValue(
      new ApiRequestError(409, 'PERSON_EMAIL_UNTRANSLATED', 'Ya existe una persona con ese email', {
        message: 'Ya existe una persona con ese email',
        fieldErrors: { email: 'Email repetido' },
      }),
    );
    renderEs(<PersonForm mode="edit" personId="pe-1" initialData={existing} />);
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    expect(await screen.findByText('Ya existe una persona con ese email')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Correo electrónico/)).toHaveAccessibleDescription('Email repetido');
  });

  it('un error que no es de la API muestra el mensaje genérico del formulario', async () => {
    const user = userEvent.setup();
    apiClient.mockRejectedValue(new Error('red caída'));
    renderEs(<PersonForm mode="edit" personId="pe-1" initialData={existing} />);
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    expect(await screen.findByRole('alert')).not.toHaveTextContent('red caída');
  });

  it('carga los datos de la parte (tipo, documento, domicilio, estado civil, nacionalidad, forma de cobro)', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    apiClient.mockResolvedValue({ id: 'pe-9' });
    renderEs(<PersonForm mode="create" onSuccess={onSuccess} />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
    await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
    await user.selectOptions(screen.getByLabelText('Tipo de persona'), 'Juridica');
    await user.type(screen.getByLabelText('Documento (DNI)'), '12345678');
    await user.type(screen.getByLabelText('Domicilio'), 'Calle Falsa 123');
    await user.type(screen.getByLabelText('Estado civil'), 'Casada');
    await user.type(screen.getByLabelText('Nacionalidad'), 'Argentina');
    await user.selectOptions(screen.getByLabelText('Forma de cobro'), 'Custodia');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pe-9'));
    expect(sentBody(apiClient.mock.calls, '/persons', 'POST')).toEqual({
      firstName: 'Ana',
      lastName: 'Prueba',
      personType: 'Juridica',
      dni: '12345678',
      address: 'Calle Falsa 123',
      maritalStatus: 'Casada',
      nationality: 'Argentina',
      payoutMethod: 'Custodia',
    });
  });

  it('al editar, vaciar un dato de la parte lo limpia con null y se mantiene lo cargado', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(
      <PersonForm
        mode="edit"
        personId="pe-1"
        initialData={{ ...existing, personType: 'Fisica', dni: '111', address: 'Calle 1', nationality: 'Argentina', payoutMethod: 'Efectivo' }}
        onSuccess={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Documento (DNI)')).toHaveValue('111');
    expect(screen.getByLabelText('Forma de cobro')).toHaveValue('Efectivo');
    await user.clear(screen.getByLabelText('Domicilio'));
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(true));
    const body = sentBody(apiClient.mock.calls, /^\/persons\/[^/]+$/, 'PATCH');
    expect(body).toMatchObject({ personType: 'Fisica', dni: '111', address: null, maritalStatus: null, nationality: 'Argentina', payoutMethod: 'Efectivo' });
  });

  it('CP-2100 — al editar no se muestra ni se manda el atajo bancario: las cuentas se editan en su sección', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(
      <PersonForm
        mode="edit"
        personId="pe-1"
        // Los campos bancarios del formulario venían de la cuenta predeterminada (una en dólares).
        initialData={{ ...existing, phone: '1111', bankName: 'Banco Dólar', cbu: '0000000000000000000099', bankAlias: 'usd' }}
        onSuccess={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText(/^CBU/)).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^Teléfono principal/));
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/persons/pe-1', 'PATCH');
    expect(body).not.toHaveProperty('bankName');
    expect(body).not.toHaveProperty('cbu');
    expect(body).not.toHaveProperty('bankAlias');
    expectValidBody(UpdatePersonSchema, body);
  });

  it('CP-2101 — al editar, vaciar el teléfono, el correo, el CUIT y las notas manda null', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({});
    renderEs(
      <PersonForm
        mode="edit"
        personId="pe-1"
        initialData={{ ...existing, phone: '1111', cuit: '20-12345678-6', notes: 'algo', fiscalCondition: 'Monotributista' }}
        onSuccess={vi.fn()}
      />,
    );
    await user.clear(screen.getByLabelText(/^Teléfono principal/));
    await user.clear(screen.getByLabelText(/^Correo electrónico/));
    await user.clear(screen.getByLabelText(/^CUIT/));
    await user.clear(screen.getByLabelText(/^Notas/));
    await user.selectOptions(screen.getByLabelText(/Condición frente al IVA/), '');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/persons/pe-1', 'PATCH');
    expect(body).toMatchObject({ phone: null, email: null, cuit: null, notes: null, fiscalCondition: null });
    expectValidBody(UpdatePersonSchema, body);
  });

  it('CP-2102 — el alta sigue mandando el atajo bancario y cumple el esquema de alta', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({ id: 'pe-9' });
    renderEs(<PersonForm mode="create" onSuccess={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
    await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
    await user.type(screen.getByLabelText(/^Banco/), 'Banco de Prueba');
    await user.type(screen.getByLabelText(/^CBU/), '0000000000000000000001');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/persons', 'POST');
    expect(body).toMatchObject({ bankName: 'Banco de Prueba', cbu: '0000000000000000000001' });
    expectValidBody(CreatePersonSchema, body);
  });

  it('CP-3642 — el alta ofrece las casillas de roles (Titular, Inquilino, Garante, Comprador, Apoderado) y manda los marcados', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({ id: 'pe-10' });
    renderEs(<PersonForm mode="create" onSuccess={vi.fn()} />);
    const group = screen.getByRole('group', { name: 'Roles' });
    const boxes = Array.from(group.querySelectorAll('input[type="checkbox"]')).map((b) => (b as HTMLInputElement).labels?.[0]?.textContent);
    expect(boxes).toEqual(['Titular', 'Inquilino', 'Garante', 'Comprador', 'Apoderado']);
    await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
    await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
    await user.click(screen.getByRole('checkbox', { name: 'Garante' }));
    await user.click(screen.getByRole('checkbox', { name: 'Titular' }));
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    const body = sentBody(apiClient.mock.calls, '/persons', 'POST');
    expect(body.roles).toEqual(['Propietario', 'Garante']);
    expectValidBody(CreatePersonSchema, body);
  });

  it('CP-3642 — sin roles marcados no manda `roles`; la edición no muestra las casillas', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({ id: 'pe-11' });
    const view = renderEs(<PersonForm mode="create" onSuccess={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
    await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
    await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(sentBody(apiClient.mock.calls, '/persons', 'POST')).not.toHaveProperty('roles');
    view.unmount();
    renderEs(<PersonForm mode="edit" personId="pe-1" initialData={existing} onSuccess={vi.fn()} />);
    expect(screen.queryByRole('group', { name: 'Roles' })).not.toBeInTheDocument();
  });

  describe('duplicados (CP-3650)', () => {
    const match = (body: unknown) =>
      apiClient.mockImplementation((path: string) => Promise.resolve(path === '/persons/match' ? body : { id: 'pe-20' }));

    it('CP-3650 — al salir del DNI consulta las coincidencias; si bloquea, no deja guardar', async () => {
      match({ blocking: [{ personId: 'p-2', displayName: 'Beto Uno', field: 'dni', roles: [], deleted: false }], warnings: [] });
      const user = userEvent.setup();
      renderEs(<PersonForm mode="create" onSuccess={vi.fn()} />);
      await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
      await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
      await user.type(screen.getByLabelText('Documento (DNI)'), '12345678');
      await user.tab();
      expect(await screen.findByText(/Ya hay una persona con ese DNI: Beto Uno/)).toBeInTheDocument();
      const call = apiClient.mock.calls.find(([p]) => p === '/persons/match')!;
      expect(JSON.parse(call[1].body)).toMatchObject({ dni: '12345678' });
      expect(screen.getByRole('button', { name: 'Guardar persona' })).toBeDisabled();
    });

    it('CP-3650 — si solo advierte, pide marcar «Es otra persona» y manda los ids confirmados', async () => {
      match({ blocking: [], warnings: [{ personId: '2f1b9a58-6d1c-4b43-9a7e-0f3f5d3a1c11', displayName: 'Ana Familia', field: 'email', roles: [], deleted: false }] });
      const user = userEvent.setup();
      renderEs(<PersonForm mode="create" onSuccess={vi.fn()} />);
      await user.type(screen.getByLabelText(/^Nombre/), 'Beto');
      await user.type(screen.getByLabelText(/^Apellido/), 'Familia');
      await user.type(screen.getByLabelText(/^Correo electrónico/), 'casa@ejemplo.test');
      await user.tab();
      await screen.findByText('Ana Familia');
      const save = screen.getByRole('button', { name: 'Guardar persona' });
      expect(save).toBeDisabled();
      await user.click(screen.getByRole('checkbox', { name: 'Es otra persona: crearla igual' }));
      expect(save).toBeEnabled();
      await user.click(save);
      await waitFor(() => expect(apiClient.mock.calls.some(([p, o]) => p === '/persons' && o?.method === 'POST')).toBe(true));
      const body = sentBody(apiClient.mock.calls, '/persons', 'POST');
      expect(body.acknowledgeDuplicates).toEqual(['2f1b9a58-6d1c-4b43-9a7e-0f3f5d3a1c11']);
      expectValidBody(CreatePersonSchema, body);
    });

    it('CP-3650 — si la API advierte una coincidencia nueva al guardar, el aviso se arma con lo que trae la respuesta', async () => {
      apiClient.mockImplementation((path: string) => {
        if (path === '/persons/match') return Promise.resolve({ blocking: [], warnings: [] });
        return Promise.reject(
          new ApiRequestError(409, 'PERSON_POSSIBLE_DUPLICATE', 'x', {
            error: 'PERSON_POSSIBLE_DUPLICATE',
            warnings: [{ personId: 'p-9', displayName: 'Nueva Coincidencia', field: 'phone', roles: [], deleted: false }],
          }),
        );
      });
      const user = userEvent.setup();
      renderEs(<PersonForm mode="create" onSuccess={vi.fn()} />);
      await user.type(screen.getByLabelText(/^Nombre/), 'Ana');
      await user.type(screen.getByLabelText(/^Apellido/), 'Prueba');
      await user.click(screen.getByRole('button', { name: 'Guardar persona' }));
      expect(await screen.findByText('Nueva Coincidencia')).toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: 'Es otra persona: crearla igual' })).not.toBeChecked();
    });

    describe('en la edición (CP-3663, CP-3664)', () => {
      const repeated: PersonFormData = { ...existing, dni: '30111222', email: 'luis@prueba.test', phone: '1112345678' };
      const matchCalls = () => apiClient.mock.calls.filter(([p]) => p === '/persons/match');

      it('CP-3663 — una ficha con un DNI, correo o teléfono repetido de antes se guarda si no se cambia ese campo', async () => {
        match({
          blocking: [{ personId: 'p-2', displayName: 'Beto Uno', field: 'dni', roles: [], deleted: false }],
          warnings: [{ personId: 'p-3', displayName: 'Ana Familia', field: 'email', roles: [], deleted: false }],
        });
        const user = userEvent.setup();
        renderEs(<PersonForm mode="edit" personId="pe-1" initialData={repeated} onSuccess={vi.fn()} />);
        for (const label of [/^Correo electrónico/, /^Teléfono principal/, 'Documento (DNI)']) {
          await user.click(screen.getByLabelText(label));
          await user.tab();
        }
        expect(matchCalls()).toHaveLength(0);
        expect(screen.queryByText(/Ya hay una persona con ese DNI/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Guardar persona' })).toBeEnabled();
      });

      it('CP-3663 — al cambiar solo el correo, consulta solo el correo (con excludeId), no el DNI ni el teléfono guardados', async () => {
        match({ blocking: [], warnings: [] });
        const user = userEvent.setup();
        renderEs(<PersonForm mode="edit" personId="pe-1" initialData={repeated} onSuccess={vi.fn()} />);
        const email = screen.getByLabelText(/^Correo electrónico/);
        await user.clear(email);
        await user.type(email, 'nuevo@prueba.test');
        await user.tab();
        await waitFor(() => expect(matchCalls()).toHaveLength(1));
        expect(JSON.parse(matchCalls()[0][1].body)).toEqual({ email: 'nuevo@prueba.test', personType: undefined, excludeId: 'pe-1' });
      });

      it('CP-3944 — al cambiar solo el DNI de quien tiene CUIL, se manda el CUIL guardado como ownCuit y no como cuit', async () => {
        match({ blocking: [], warnings: [] });
        const user = userEvent.setup();
        renderEs(<PersonForm mode="edit" personId="pe-1" initialData={{ ...repeated, cuit: '27-34567890-0' }} onSuccess={vi.fn()} />);
        const dni = screen.getByLabelText('Documento (DNI)');
        await user.clear(dni);
        await user.type(dni, '12345678');
        await user.tab();
        await waitFor(() => expect(matchCalls()).toHaveLength(1));
        expect(JSON.parse(matchCalls()[0][1].body)).toEqual({ dni: '12345678', ownCuit: '27-34567890-0', excludeId: 'pe-1' });
      });

      it('CP-3945 — el mismo DNI con otros separadores o con prefijo no se vuelve a consultar; uno con letras distinto, sí', async () => {
        match({ blocking: [], warnings: [] });
        const user = userEvent.setup();
        renderEs(<PersonForm mode="edit" personId="pe-1" initialData={{ ...repeated, dni: '30111222' }} onSuccess={vi.fn()} />);
        const dni = screen.getByLabelText('Documento (DNI)');
        await user.clear(dni);
        await user.type(dni, 'DNI 30.111.222');
        await user.tab();
        expect(matchCalls()).toHaveLength(0);
        await user.clear(dni);
        await user.type(dni, 'AAB123456');
        await user.tab();
        await waitFor(() => expect(matchCalls()).toHaveLength(1));
        expect(JSON.parse(matchCalls()[0][1].body)).toEqual({ dni: 'AAB123456', excludeId: 'pe-1' });
      });

      it('CP-3664 — al editar, confirmar una coincidencia dice «guardar igual», no «crearla igual»', async () => {
        match({ blocking: [], warnings: [{ personId: 'p-3', displayName: 'Ana Familia', field: 'email', roles: [], deleted: false }] });
        const user = userEvent.setup();
        renderEs(<PersonForm mode="edit" personId="pe-1" initialData={repeated} onSuccess={vi.fn()} />);
        const email = screen.getByLabelText(/^Correo electrónico/);
        await user.clear(email);
        await user.type(email, 'casa@ejemplo.test');
        await user.tab();
        await screen.findByText('Ana Familia');
        expect(screen.getByRole('checkbox', { name: 'Es otra persona: guardar igual' })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: 'Es otra persona: crearla igual' })).not.toBeInTheDocument();
      });
    });
  });
});
