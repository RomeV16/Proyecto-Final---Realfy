// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '../index-data/test-utils';

const { apiBlob } = vi.hoisted(() => ({ apiBlob: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiBlob: (...a: unknown[]) => apiBlob(...a),
}));

import { PropertyGallery } from './property-gallery';

describe('PropertyGallery', () => {
  beforeEach(() => {
    apiBlob.mockReset();
    apiBlob.mockResolvedValue({ blob: new Blob(['x']), filename: null });
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:foto-${++n}`);
    URL.revokeObjectURL = vi.fn();
  });

  it('CP-4409 — las fotos del almacén cifrado se bajan con la sesión (original en el visor, miniatura en la tira) y las anteriores usan su dirección', async () => {
    renderEs(
      <PropertyGallery
        title="Depto"
        seed="p-1"
        photos={[
          { id: 'm-1', fileId: 'f-1', isPrimary: true, sortOrder: 0 },
          { id: 'm-2', url: 'https://viejo.test/o.jpg', thumbnailUrl: 'https://viejo.test/t.jpg', isPrimary: false, sortOrder: 1 },
        ]}
      />,
    );
    await waitFor(() => expect(apiBlob).toHaveBeenCalledWith('/files/f-1?disposition=inline'));
    await waitFor(() => expect(apiBlob).toHaveBeenCalledWith('/files/f-1?disposition=inline&variant=thumb'));
    expect(await screen.findByAltText('Depto — 1')).toBeInTheDocument();
    expect(screen.getByAltText('Depto — 2')).toHaveAttribute('src', 'https://viejo.test/o.jpg');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Foto siguiente' }));
    expect(screen.getByAltText('Depto — 2')).toBeInTheDocument();
  });
});
