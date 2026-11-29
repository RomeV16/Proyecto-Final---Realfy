// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '../index-data/test-utils';
import { DeletedNotice } from './deleted-notice';

describe('CP-1759: aviso de una ficha eliminada', () => {
  it('sin fecha de eliminación no muestra nada', () => {
    const { container } = renderEs(<DeletedNotice deletedAt={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('dice que es solo para consulta, cuándo y quién la eliminó', () => {
    renderEs(<DeletedNotice deletedAt="2026-11-20T15:00:00.000Z" deletedBy={{ id: 'u1', name: 'Ada Admin' }} />);
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('se muestra solo para consulta');
    expect(notice).toHaveTextContent(/Eliminado el .*2026 por Ada Admin\./);
  });

  it('sin autor muestra solo la fecha', () => {
    renderEs(<DeletedNotice deletedAt="2026-11-20T15:00:00.000Z" />);
    expect(screen.getByRole('status')).toHaveTextContent(/Eliminado el .*2026\.$/);
  });
});
