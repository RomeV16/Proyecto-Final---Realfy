// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '@/components/index-data/test-utils';

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: vi.fn(),
}));
const { session } = vi.hoisted(() => ({
  session: { user: { id: 'u', role: 'Ventas', roles: ['Ventas'], firstName: 'Ana', lastName: 'Prueba', email: 'ana@example.test' } as Record<string, unknown> },
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: session.user, updateUser: vi.fn() }),
  useOptionalAuth: () => ({ user: session.user }),
}));

import PerfilPage from './page';

describe('/perfil', () => {
  it('incluye el cambio de contraseña debajo de los datos personales', () => {
    renderEs(<PerfilPage />);
    expect(screen.getByRole('heading', { name: 'Mi perfil' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Contraseña' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Contraseña actual/)).toBeInTheDocument();
    expect(screen.getByLabelText('Rol')).toHaveValue('Ventas');
  });

  it('ofrece cambiar el correo y cerrar las demás sesiones, debajo de la contraseña', () => {
    renderEs(<PerfilPage />);
    expect(screen.getByRole('heading', { name: 'Correo de ingreso' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cambiar correo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar las demás sesiones' })).toBeInTheDocument();
  });

  it('CP-3539 — con varios roles muestra todos, traducidos y en orden de prioridad, bajo «Roles»', () => {
    session.user = { ...session.user, role: 'Liquidaciones', roles: ['Ventas', 'Lectura', 'Liquidaciones'] };
    renderEs(<PerfilPage />);
    expect(screen.getByLabelText('Roles')).toHaveValue('Liquidaciones, Ventas, Solo lectura');
  });
});
