// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../documentos/page', () => ({ default: () => <p>lista de documentos del portal</p> }));

import OwnerDocumentsPage from './page';

describe('documentos del titular', () => {
  it('CP-4630 — muestra la misma lista de documentos que el portal del inquilino (la API filtra por titular)', () => {
    render(<OwnerDocumentsPage />);
    expect(screen.getByText('lista de documentos del portal')).toBeInTheDocument();
  });
});
