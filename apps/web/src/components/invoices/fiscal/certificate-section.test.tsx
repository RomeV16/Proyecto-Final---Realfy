// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../../index-data/test-utils';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { ApiRequestError } from '@/lib/api-client';
import type { ArcaCertificateDTO } from '@/lib/schemas/invoices';
import { CertificateSection, validatePem } from './certificate-section';

const FUTURE = new Date(Date.now() + 200 * 86_400_000).toISOString();
const CERT: ArcaCertificateDTO = {
  id: 'cert-1',
  commonName: 'realfy-prueba',
  notBefore: '2026-01-01T00:00:00.000Z',
  notAfter: FUTURE,
  isProduction: false,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const PEM_CERT = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
const PEM_KEY = '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----';

const ENV = { simulated: false, hasCertificate: true, isProduction: false };

beforeEach(() => {
  apiClient.mockReset();
});

function setup(cert: ArcaCertificateDTO | null, environment = ENV) {
  const onRefresh = vi.fn();
  renderEs(<CertificateSection cert={cert} environment={environment} onRefresh={onRefresh} />);
  return { onRefresh, user: userEvent.setup() };
}

/** Rellena el formulario de subida pegando los PEM. */
async function pastePems(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Pegar PEM' }));
  fireEvent.change(screen.getByLabelText(/Certificado \(PEM\)/), { target: { value: PEM_CERT } });
  fireEvent.change(screen.getByLabelText(/Clave privada \(PEM\)/), { target: { value: PEM_KEY } });
}

describe('validatePem', () => {
  it('pide un certificado y una clave privada en PEM', () => {
    expect(validatePem(PEM_CERT, 'cert')).toBeNull();
    expect(validatePem('x', 'cert')).toBe('certPemInvalid');
    expect(validatePem(PEM_KEY, 'key')).toBeNull();
    expect(validatePem('-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----', 'key')).toBeNull();
    // un certificado pegado en el campo de la clave no es una clave
    expect(validatePem(PEM_CERT, 'key')).toBe('keyPemInvalid');
  });
});

describe('CP-1927: CertificateSection sin certificado', () => {
  it('sube el certificado en homologación sin pedir confirmación y avisa el vencimiento', async () => {
    apiClient.mockResolvedValue({ ...CERT });
    const { onRefresh, user } = setup(null);
    await pastePems(user);
    await user.click(screen.getByRole('button', { name: 'Subir certificado' }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    const [path, init] = apiClient.mock.calls[0];
    expect(path).toBe('/invoices/certificate');
    expect(JSON.parse(init.body)).toEqual({ certPem: PEM_CERT, keyPem: PEM_KEY, isProduction: false });
    expect(await screen.findByRole('status')).toHaveTextContent(/Certificado cargado\. Vence el/);
  });

  it('elegir producción al subir pide una confirmación que explica la consecuencia', async () => {
    apiClient.mockResolvedValue({ ...CERT, isProduction: true });
    const { user } = setup(null);
    await pastePems(user);
    await user.click(screen.getByRole('radio', { name: /Producción/ }));
    await user.click(screen.getByRole('button', { name: 'Subir certificado' }));

    const dialog = await screen.findByRole('dialog', { name: 'Usar el certificado en producción' });
    expect(dialog).toHaveTextContent('reales y fiscalmente válidos');
    expect(apiClient).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Sí, usar producción' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(JSON.parse(apiClient.mock.calls[0][1].body)).toMatchObject({ isProduction: true, confirmProduction: true });
  });

  it('si no se confirma producción no se sube nada', async () => {
    const { user } = setup(null);
    await pastePems(user);
    await user.click(screen.getByRole('radio', { name: /Producción/ }));
    await user.click(screen.getByRole('button', { name: 'Subir certificado' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('un PEM mal formado se avisa antes de mandarlo', async () => {
    const { user } = setup(null);
    await user.click(screen.getByRole('button', { name: 'Pegar PEM' }));
    fireEvent.change(screen.getByLabelText(/Certificado \(PEM\)/), { target: { value: 'nada' } });
    fireEvent.change(screen.getByLabelText(/Clave privada \(PEM\)/), { target: { value: PEM_CERT } });
    await user.click(screen.getByRole('button', { name: 'Subir certificado' }));
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([
      'Debe incluir -----BEGIN CERTIFICATE-----',
      'Debe ser una clave privada PEM válida',
    ]);
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('muestra el motivo que da la API (clave que no corresponde al certificado)', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(400, 'KEY_CERTIFICATE_MISMATCH', 'x'));
    const { onRefresh, user } = setup(null);
    await pastePems(user);
    await user.click(screen.getByRole('button', { name: 'Subir certificado' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('La clave privada no corresponde al certificado.');
    expect(onRefresh).not.toHaveBeenCalled();
  });
});

describe('CP-1926: CertificateSection con certificado', () => {
  it('muestra el ambiente y el vencimiento', () => {
    setup(CERT);
    expect(screen.getByText('realfy-prueba')).toBeInTheDocument();
    expect(screen.getByText('Homologación (pruebas)')).toBeInTheDocument();
    expect(screen.getByText(/días/)).toBeInTheDocument();
  });

  it('pasar a producción es una acción explícita con confirmación y llama a la ruta de ambiente', async () => {
    apiClient.mockResolvedValue({ ...CERT, isProduction: true });
    const { onRefresh, user } = setup(CERT);
    await user.click(screen.getByRole('button', { name: 'Pasar a producción' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pasar a producción' });
    expect(dialog).toHaveTextContent('reales y fiscalmente válidos');
    expect(dialog).toHaveTextContent('queda registrado');
    expect(apiClient).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Pasar a producción' }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    expect(apiClient).toHaveBeenCalledTimes(1);
    const [path, init] = apiClient.mock.calls[0];
    expect(path).toBe('/invoices/certificate/environment');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ isProduction: true, confirmProduction: true });
    expect(await screen.findByRole('status')).toHaveTextContent('El certificado quedó en producción.');
  });

  it('si el cambio de ambiente falla muestra el error y no refresca', async () => {
    apiClient.mockRejectedValue(new ApiRequestError(403, 'FORBIDDEN', 'Sin permiso'));
    const { onRefresh, user } = setup(CERT);
    await user.click(screen.getByRole('button', { name: 'Pasar a producción' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pasar a producción' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('volver a homologación no necesita la confirmación de producción', async () => {
    apiClient.mockResolvedValue({ ...CERT });
    const { user } = setup({ ...CERT, isProduction: true });
    await user.click(screen.getByRole('button', { name: 'Volver a homologación' }));
    const dialog = await screen.findByRole('dialog', { name: 'Volver a homologación' });
    await user.click(within(dialog).getByRole('button', { name: 'Volver a homologación' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalled());
    expect(JSON.parse(apiClient.mock.calls[0][1].body)).toEqual({ isProduction: false });
  });

  it('CP-1928: mientras la facturación es simulada lo dice y avisa que el cambio no tiene efecto', async () => {
    const { user } = setup(CERT, { ...ENV, simulated: true });
    expect(screen.getByRole('note')).toHaveTextContent(/modo simulado.*no tiene efecto/);
    await user.click(screen.getByRole('button', { name: 'Pasar a producción' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('este cambio queda guardado pero no tiene efecto');
  });

  it('CP-1929: Reemplazar certificado abre el formulario de reemplazo, sube el nuevo y avisa su vencimiento', async () => {
    apiClient.mockResolvedValue({ ...CERT });
    const { onRefresh, user } = setup(CERT);
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reemplazar certificado' }));
    expect(screen.getByRole('heading', { name: 'Reemplazar el certificado' })).toBeInTheDocument();
    // El reemplazo no elige ambiente: conserva el del certificado anterior.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByText(/El reemplazo mantiene el ambiente actual \(Homologación \(pruebas\)\)/)).toBeInTheDocument();

    await pastePems(user);
    await user.click(within(screen.getByRole('form')).getByRole('button', { name: 'Reemplazar certificado' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    expect(apiClient.mock.calls[0][0]).toBe('/invoices/certificate');
    // CP-1952: no manda el ambiente, así que la API conserva el del certificado que reemplaza.
    expect(JSON.parse(apiClient.mock.calls[0][1].body)).toEqual({ certPem: PEM_CERT, keyPem: PEM_KEY });
    expect(await screen.findByRole('status')).toHaveTextContent(/Certificado reemplazado\. El nuevo vence el/);
    expect(screen.queryByRole('heading', { name: 'Reemplazar el certificado' })).not.toBeInTheDocument();
  });

  it('el reemplazo conserva el ambiente actual (también producción, sin pedir confirmarlo) y se puede cancelar', async () => {
    const { user } = setup({ ...CERT, isProduction: true });
    await user.click(screen.getByRole('button', { name: 'Reemplazar certificado' }));
    expect(screen.getByText(/mantiene el ambiente actual \(Producción\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('heading', { name: 'Reemplazar el certificado' })).not.toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('CP-1951: un certificado con la clave que no se puede leer avisa y abre el reemplazo', () => {
    setup({ ...CERT, keyReadable: false });
    expect(screen.getByRole('alert')).toHaveTextContent('No se puede leer la clave privada guardada');
    expect(screen.getByRole('heading', { name: 'Reemplazar el certificado' })).toBeInTheDocument();
  });

  it('un certificado con la clave legible no muestra el aviso', () => {
    setup({ ...CERT, keyReadable: true });
    expect(screen.queryByText('No se puede leer la clave privada guardada')).not.toBeInTheDocument();
  });

  it('un certificado por vencer o vencido se marca', () => {
    const { unmount } = renderEs(
      <CertificateSection cert={{ ...CERT, notAfter: new Date(Date.now() - 86_400_000).toISOString() }} environment={ENV} onRefresh={vi.fn()} />,
    );
    expect(screen.getByText('Vencido')).toBeInTheDocument();
    unmount();
    renderEs(
      <CertificateSection cert={{ ...CERT, notAfter: new Date(Date.now() + 45 * 86_400_000).toISOString() }} environment={ENV} onRefresh={vi.fn()} />,
    );
    expect(screen.getByText(/4[45] días/)).toBeInTheDocument();
  });
});
