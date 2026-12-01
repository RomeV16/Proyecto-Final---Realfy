// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const { apiClient, downloadFile } = vi.hoisted(() => ({ apiClient: vi.fn(), downloadFile: vi.fn() }));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/download', () => ({ downloadFile: (...args: unknown[]) => downloadFile(...args) }));

import { ApiRequestError } from '@/lib/api-client';
import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { PersonDocuments, formatFileSize, type PersonDocument } from './person-documents';

const stored = (overrides: Partial<PersonDocument> = {}): PersonDocument => ({
  id: 'd-1',
  kind: 'DniFrente' as PersonDocument['kind'],
  mimeType: 'image/jpeg',
  sizeBytes: 2048,
  uploadedAt: '2026-11-01T15:00:00.000Z',
  fileId: 'f-1',
  fileName: null,
  url: null,
  sharedWith: [],
  canOpen: true,
  ...overrides,
});

function setup(documents: PersonDocument[], props: { canEdit?: boolean; canShare?: boolean } = {}) {
  const onChange = vi.fn();
  const view = render(
    <NextIntlClientProvider locale="es" messages={es}>
      <ConfirmProvider>
        <PersonDocuments
          personId="pe-1"
          documents={documents}
          onDocumentsChange={onChange}
          canEdit={props.canEdit ?? true}
          canShare={props.canShare ?? true}
        />
      </ConfirmProvider>
    </NextIntlClientProvider>,
  );
  return { onChange, ...view };
}

describe('PersonDocuments (S3)', () => {
  beforeEach(() => {
    apiClient.mockReset();
    downloadFile.mockReset();
  });

  it('CP-4334 — formatFileSize usa B, KB y MB y un guion si no hay tamaño', () => {
    expect(formatFileSize(null)).toBe('—');
    expect(formatFileSize(undefined)).toBe('—');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toMatch(/2[.,]0 KB/);
    expect(formatFileSize(3 * 1024 * 1024)).toMatch(/3[.,]0 MB/);
  });

  it('CP-4343 — muestra el tipo como título, tamaño y fecha, con quién se comparte y sin nombre de archivo', () => {
    setup([stored({ sharedWith: ['Inquilino' as never] })]);
    expect(screen.getByText('DNI (frente)', { selector: 'h3' })).toBeTruthy();
    expect(screen.getByText(/2[.,]0 KB · \d{2}\/\d{2}\/2026 · compartido con el inquilino/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('CP-4340 — quien puede abrir descarga por la API con la sesión; quien no, no ve el botón', async () => {
    downloadFile.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { unmount } = setup([stored()]);
    await user.click(screen.getByRole('button', { name: 'Descargar' }));
    expect(downloadFile).toHaveBeenCalledWith('/files/f-1', 'DNI (frente)', { preferServerName: true });
    unmount();
    setup([stored({ canOpen: false })]);
    expect(screen.queryByRole('button', { name: 'Descargar' })).toBeNull();
  });

  it('CP-4340 — si la descarga falla muestra el mensaje del servidor o el genérico', async () => {
    const user = userEvent.setup();
    setup([stored()]);
    downloadFile.mockRejectedValueOnce(new ApiRequestError(404, 'FILE_NOT_FOUND', 'No está'));
    await user.click(screen.getByRole('button', { name: 'Descargar' }));
    expect(await screen.findByText(/No está|venció o no existe/)).toBeTruthy();
    downloadFile.mockRejectedValueOnce(new Error('caída'));
    await user.click(screen.getByRole('button', { name: 'Descargar' }));
    expect(await screen.findByText('No se pudo descargar el documento')).toBeTruthy();
  });

  it('CP-4333 — el selector de archivos acepta PDF además de imágenes', () => {
    setup([]);
    expect((document.getElementById('doc-upload') as HTMLInputElement).accept).toContain('.pdf');
  });

  it('CP-4330 — sube con el tipo elegido y con quién se comparte, y suma el documento devuelto', async () => {
    const created = stored({ id: 'd-2', kind: 'Garantia' as never, sharedWith: ['Propietario' as never] });
    apiClient.mockResolvedValue(created);
    const user = userEvent.setup();
    const { onChange } = setup([]);
    await user.selectOptions(screen.getByLabelText('Tipo de documento'), 'Garantia');
    await user.click(screen.getByLabelText('Compartir con el propietario'));
    const input = document.getElementById('doc-upload') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'g.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([created]));
    const [path, init] = apiClient.mock.calls[0];
    expect(path).toBe('/persons/pe-1/documents');
    expect(init.method).toBe('POST');
    const body = init.body as FormData;
    expect(body.get('kind')).toBe('Garantia');
    expect(body.get('sharedWith')).toBe('Propietario');
    expect((body.get('file') as File).name).toBe('g.jpg');
  });

  it('CP-4338 — sin permiso para abrir archivos no ofrece compartir y sube sin sharedWith; el fallo de subida se muestra', async () => {
    apiClient.mockRejectedValueOnce(new Error('caída'));
    setup([], { canShare: false });
    expect(screen.queryByLabelText(/Compartir con/)).toBeNull();
    fireEvent.change(document.getElementById('doc-upload') as HTMLInputElement, {
      target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByText('Error al subir el documento')).toBeTruthy();
    expect((apiClient.mock.calls[0][1].body as FormData).has('sharedWith')).toBe(false);
  });

  it('CP-4336 — cambia el tipo y la audiencia con PATCH y reemplaza el documento en la lista', async () => {
    const user = userEvent.setup();
    const doc = stored({ sharedWith: ['Inquilino' as never] });
    const updated = stored({ kind: 'Pasaporte' as never, sharedWith: ['Inquilino' as never] });
    apiClient.mockResolvedValue(updated);
    const { onChange } = setup([doc]);
    const row = screen.getByRole('article');
    await user.selectOptions(within(row).getByLabelText('Tipo de documento'), 'Pasaporte');
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ id: 'd-1', kind: 'Pasaporte' })]));
    expect(apiClient).toHaveBeenCalledWith('/persons/pe-1/documents/d-1', { method: 'PATCH', body: JSON.stringify({ kind: 'Pasaporte' }) });
    apiClient.mockClear();
    await user.click(within(row).getByLabelText('Compartir con el propietario'));
    expect(apiClient).toHaveBeenCalledWith('/persons/pe-1/documents/d-1', {
      method: 'PATCH',
      body: JSON.stringify({ sharedWith: ['Inquilino', 'Propietario'] }),
    });
    apiClient.mockClear();
    await user.click(within(row).getByLabelText('Compartir con el inquilino'));
    expect(apiClient).toHaveBeenCalledWith('/persons/pe-1/documents/d-1', { method: 'PATCH', body: JSON.stringify({ sharedWith: [] }) });
  });

  it('CP-4338 — si el PATCH falla muestra el motivo y no cambia la lista', async () => {
    const user = userEvent.setup();
    apiClient.mockRejectedValueOnce(new ApiRequestError(404, 'DOCUMENT_NOT_FOUND', 'No encontrado'));
    const { onChange } = setup([stored()]);
    const row = screen.getByRole('article');
    await user.click(within(row).getByLabelText('Compartir con el inquilino'));
    expect(await screen.findByText(/No se encontró el documento|No encontrado/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    apiClient.mockRejectedValueOnce(new Error('caída'));
    await user.click(within(row).getByLabelText('Compartir con el inquilino'));
    expect(await screen.findByText('No se pudo actualizar el documento')).toBeTruthy();
  });

  it('CP-4346 — elimina con confirmación y quita el documento de la lista', async () => {
    const user = userEvent.setup();
    apiClient.mockResolvedValue({ deleted: true });
    const { onChange } = setup([stored()]);
    await user.click(screen.getByTitle('Eliminar documento'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar documento' }));
    await waitFor(() => expect(apiClient).toHaveBeenCalledWith('/persons/pe-1/documents/d-1', { method: 'DELETE' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([]));
  });

  it('CP-4338 — sin permiso de edición no hay selector, subida ni eliminar', () => {
    setup([stored()], { canEdit: false, canShare: false });
    expect(screen.queryByLabelText('Tipo de documento')).toBeNull();
    expect(screen.queryByTitle('Eliminar documento')).toBeNull();
    expect(document.getElementById('doc-upload')).toBeNull();
    expect(screen.getByRole('button', { name: 'Descargar' })).toBeTruthy();
  });

  it('CP-4350 — un documento anterior al almacén conserva su nombre y su enlace, sin selector de tipo', () => {
    setup([stored({ fileId: null, fileName: 'dni-viejo.pdf', url: 'https://archivos.prueba.test/v.pdf', canOpen: false, kind: 'Otro' as never })]);
    const link = screen.getAllByRole('link', { name: /dni-viejo.pdf|Descargar/ })[0] as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://archivos.prueba.test/v.pdf');
    expect(screen.getByText('dni-viejo.pdf')).toBeTruthy();
    const row = screen.getByRole('article');
    expect(within(row).queryByLabelText('Tipo de documento')).toBeNull();
  });
});
