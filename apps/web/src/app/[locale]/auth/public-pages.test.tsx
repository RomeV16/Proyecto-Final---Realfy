// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '@/components/index-data/test-utils';

const { search, replace } = vi.hoisted(() => ({ search: { value: '' }, replace: vi.fn() }));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(search.value),
  usePathname: () => '/es/auth/x',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: vi.fn(),
}));

import AcceptInvitationPage from './accept-invitation/page';
import PasswordResetPage from './password-reset/page';

describe('páginas públicas de acceso', () => {
  beforeEach(() => {
    search.value = '';
    replace.mockReset();
  });

  it('CP-4034 — el enlace de invitación de antes (?token=) pasa a /activar con el token en el fragmento', async () => {
    window.history.replaceState(null, '', '/es/auth/accept-invitation?token=viejo%2Bx');
    renderEs(<AcceptInvitationPage />);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/activar#t=viejo%2Bx'));
  });

  it('CP-4034 — el fragmento también pasa a /activar, y sin token va a /activar sin nada', async () => {
    window.history.replaceState(null, '', '/es/auth/accept-invitation#t=abc');
    const { unmount } = renderEs(<AcceptInvitationPage />);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/activar#t=abc'));
    unmount();
    replace.mockReset();
    window.history.replaceState(null, '', '/es/auth/accept-invitation');
    renderEs(<AcceptInvitationPage />);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/activar'));
  });

  it('recuperar contraseña: con token elige la nueva, sin token pide el correo', () => {
    search.value = 'token=abc';
    const { unmount } = renderEs(<PasswordResetPage />);
    expect(screen.getByRole('button', { name: 'Guardar contraseña' })).toBeInTheDocument();
    unmount();

    search.value = '';
    renderEs(<PasswordResetPage />);
    expect(screen.getByRole('button', { name: 'Enviar instrucciones' })).toBeInTheDocument();
  });
});
