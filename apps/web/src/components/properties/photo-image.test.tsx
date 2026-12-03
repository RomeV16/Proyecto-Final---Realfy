// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { apiBlob } = vi.hoisted(() => ({ apiBlob: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiBlob: (...a: unknown[]) => apiBlob(...a) }));

import { PhotoImage } from './photo-image';

describe('PhotoImage', () => {
  beforeEach(() => {
    apiBlob.mockReset();
    URL.createObjectURL = vi.fn(() => 'blob:foto');
    URL.revokeObjectURL = vi.fn();
  });

  it('CP-4407 — una foto con dirección pública (aviso para copiar) muestra esa dirección', () => {
    render(<PhotoImage photo={{ url: 'https://viejo.test/o.jpg' }} variant="full" alt="Frente" />);
    expect(screen.getByAltText('Frente')).toHaveAttribute('src', 'https://viejo.test/o.jpg');
    expect(apiBlob).not.toHaveBeenCalled();
  });

  it('CP-4407 — una foto del almacén muestra un esqueleto y después la imagen bajada con la sesión', async () => {
    apiBlob.mockResolvedValue({ blob: new Blob(['x']), filename: null });
    const { container } = render(<PhotoImage photo={{ fileId: 'f-1' }} variant="thumb" alt="Cocina" />);
    expect(container.querySelector('.skeleton')).not.toBeNull();
    await waitFor(() => expect(screen.getByAltText('Cocina')).toHaveAttribute('src', 'blob:foto'));
    expect(apiBlob).toHaveBeenCalledWith('/files/f-1?disposition=inline&variant=thumb');
  });

  it('CP-4407 — si la foto no se puede leer muestra lo de reemplazo', async () => {
    apiBlob.mockRejectedValue(new Error('404'));
    render(<PhotoImage photo={{ fileId: 'f-1' }} variant="full" alt="Baño" fallback={<span>Sin foto</span>} />);
    expect(await screen.findByText('Sin foto')).toBeInTheDocument();
    expect(screen.queryByAltText('Baño')).toBeNull();
  });

  it('CP-4407 — sin foto legible ni reemplazo no muestra nada', async () => {
    apiBlob.mockRejectedValue(new Error('404'));
    const { container } = render(<PhotoImage photo={{ fileId: 'f-1' }} variant="full" alt="x" />);
    await waitFor(() => expect(container.querySelector('.skeleton')).toBeNull());
    expect(container.textContent).toBe('');
  });
});
