// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';

const auth = vi.hoisted(() => ({ role: 'Admin' as string | null }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: auth.role ? { id: 'u-1', role: auth.role } : null }),
  useOptionalAuth: () => ({ user: auth.role ? { id: 'u-1', role: auth.role } : null }),
}));

import { ActionGate } from './action-gate';

function renderGate(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="es" messages={es}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe('CP-1933: ActionGate', () => {
  beforeEach(() => {
    auth.role = 'Admin';
  });

  it('con el permiso muestra la pantalla', () => {
    renderGate(
      <ActionGate action="invoices.emit">
        <p>Nueva factura</p>
      </ActionGate>,
    );
    expect(screen.getByText('Nueva factura')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sin el permiso muestra el aviso de falta de permiso y no la pantalla', () => {
    auth.role = 'Marketing';
    renderGate(
      <ActionGate action="invoices.view">
        <p>Listado</p>
      </ActionGate>,
    );
    expect(screen.queryByText('Listado')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('No tenés permiso para ver esta pantalla');
  });

  it('un rol de solo lectura no entra a emitir por la dirección', () => {
    auth.role = 'Lectura';
    renderGate(
      <ActionGate action="invoices.emit">
        <p>Asistente</p>
      </ActionGate>,
    );
    expect(screen.queryByText('Asistente')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('sin sesión tampoco muestra la pantalla, y admite un aviso propio', () => {
    auth.role = null;
    renderGate(
      <ActionGate action="invoices.view" fallback={<p>Aviso propio</p>}>
        <p>Listado</p>
      </ActionGate>,
    );
    expect(screen.queryByText('Listado')).not.toBeInTheDocument();
    expect(screen.getByText('Aviso propio')).toBeInTheDocument();
  });
});
