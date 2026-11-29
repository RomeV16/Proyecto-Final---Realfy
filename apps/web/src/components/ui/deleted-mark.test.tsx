// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '../index-data/test-utils';
import { DeletedMark, useDeletedLabel } from './deleted-mark';

function Label({ name, deletedAt }: { name: string; deletedAt?: string | null }) {
  const deletedLabel = useDeletedLabel();
  return <p>{deletedLabel(name, deletedAt)}</p>;
}

describe('marca de lo eliminado (CP-1777)', () => {
  it('useDeletedLabel agrega «(eliminado)» solo si hay fecha de eliminación', () => {
    renderEs(
      <>
        <Label name="Ana Eliminada" deletedAt="2026-11-01T00:00:00Z" />
        <Label name="Beto Vivo" deletedAt={null} />
        <Label name="Carla Sin Dato" />
      </>,
    );
    expect(screen.getByText('Ana Eliminada (eliminado)')).toBeInTheDocument();
    expect(screen.getByText('Beto Vivo')).toBeInTheDocument();
    expect(screen.getByText('Carla Sin Dato')).toBeInTheDocument();
  });

  it('DeletedMark dibuja la marca o nada', () => {
    const { container, unmount } = renderEs(<DeletedMark deletedAt={null} />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    renderEs(<DeletedMark deletedAt="2026-11-01T00:00:00Z" />);
    expect(screen.getByText('(eliminado)')).toBeInTheDocument();
  });
});
