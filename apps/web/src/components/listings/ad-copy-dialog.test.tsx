// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiClient, apiBlob, downloadFile, copyText } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  apiBlob: vi.fn(),
  downloadFile: vi.fn(),
  copyText: vi.fn(),
}));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...a: unknown[]) => apiClient(...a),
  apiBlob: (...a: unknown[]) => apiBlob(...a),
}));
vi.mock('@/lib/download', () => ({ downloadFile: (...a: unknown[]) => downloadFile(...a) }));
vi.mock('@/lib/listings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/listings')>()),
  copyText: (...a: unknown[]) => copyText(...a),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast, useToast: () => toast }));

import { AdCopyDialog } from './ad-copy-dialog';

const ad = (photos: unknown[]) => ({
  portal: 'zonaprop',
  operationType: 'Alquiler',
  title: 'Depto en alquiler',
  description: 'Luminoso',
  limits: { title: 70, description: 4000, photos: 30 },
  photos,
  omittedPhotos: 0,
  warnings: [],
});

const portals = [{ key: 'zonaprop', name: 'Zonaprop', urlTemplate: null, enabled: true, builtin: false }];

function open() {
  renderEs(<AdCopyDialog propertyId="p-1" operationType="Alquiler" portals={portals as never} initialPortal="zonaprop" onClose={() => undefined} />);
}

describe('AdCopyDialog: fotos privadas y públicas', () => {
  beforeEach(() => {
    apiClient.mockReset();
    apiBlob.mockReset();
    downloadFile.mockReset();
    copyText.mockReset();
    copyText.mockResolvedValue(true);
    toast.success.mockReset();
    toast.error.mockReset();
    apiBlob.mockResolvedValue({ blob: new Blob(['x']), filename: null });
    URL.createObjectURL = vi.fn(() => 'blob:foto');
    URL.revokeObjectURL = vi.fn();
  });

  it('CP-4408 — una foto privada se descarga por su archivo; la pública tiene su enlace y solo ese se copia', async () => {
    apiClient.mockResolvedValue(
      ad([
        { id: 'a', url: null, fileId: 'f-priv', position: 1 },
        { id: 'b', url: 'https://media.realfy.app/m/x.jpg', fileId: 'f-pub', position: 2 },
      ]),
    );
    open();
    const user = userEvent.setup();
    const download = await screen.findByRole('button', { name: 'Descargar foto 1' });
    expect(screen.queryByRole('button', { name: 'Descargar foto 2' })).toBeNull();
    expect(screen.getByText(/Las fotos sin enlace son privadas/)).toBeInTheDocument();

    await user.click(download);
    expect(downloadFile).toHaveBeenCalledWith('/files/f-priv?disposition=attachment', 'foto-1.jpg');

    await user.click(screen.getByRole('button', { name: 'Copiar enlaces de las fotos' }));
    expect(copyText).toHaveBeenCalledWith('https://media.realfy.app/m/x.jpg');
  });

  it('CP-4408 — si la descarga falla avisa y no rompe el diálogo', async () => {
    apiClient.mockResolvedValue(ad([{ id: 'a', url: null, fileId: 'f-priv', position: 1 }]));
    downloadFile.mockRejectedValue(new Error('403'));
    open();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Descargar foto 1' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No pudimos descargar la foto.'));
    // Sin ninguna foto pública no hay botón de enlaces.
    expect(screen.queryByRole('button', { name: 'Copiar enlaces de las fotos' })).toBeNull();
  });

  it('CP-4408 — con todas las fotos públicas no hay aviso de fotos privadas', async () => {
    apiClient.mockResolvedValue(ad([{ id: 'b', url: 'https://media.realfy.app/m/x.jpg', fileId: 'f-pub', position: 1 }]));
    open();
    await screen.findByRole('button', { name: 'Copiar enlaces de las fotos' });
    expect(screen.queryByText(/Las fotos sin enlace son privadas/)).toBeNull();
    expect(screen.getByAltText('Foto 1')).toHaveAttribute('src', 'https://media.realfy.app/m/x.jpg');
  });
});
