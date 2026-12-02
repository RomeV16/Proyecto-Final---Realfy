// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { renderEs } from '@/components/index-data/test-utils';

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ replace }) }));

import PortalSetPasswordPage from './page';

describe('enlace viejo de invitación al portal (/portal/auth/set-password)', () => {
  beforeEach(() => replace.mockReset());

  it('CP-4460 — redirige a /activar con el token en el fragmento y lo borra de la dirección', async () => {
    window.history.replaceState(null, '', '/es/portal/auth/set-password?token=aaaa-bbbb');
    renderEs(<PortalSetPasswordPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/activar#t=aaaa-bbbb'));
    expect(window.location.search).toBe('');
  });

  it('CP-4460 — sin token va igual a /activar, que explica que falta el enlace', async () => {
    window.history.replaceState(null, '', '/es/portal/auth/set-password');
    renderEs(<PortalSetPasswordPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/activar'));
  });
});
