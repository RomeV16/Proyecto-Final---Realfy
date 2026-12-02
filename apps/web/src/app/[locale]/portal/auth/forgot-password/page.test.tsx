// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';

const { portalApiClient } = vi.hoisted(() => ({ portalApiClient: vi.fn() }));

vi.mock('@/lib/portal-api-client', () => ({ portalApiClient: (...args: unknown[]) => portalApiClient(...args) }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import PortalForgotPasswordPage from './page';

describe('contraseña nueva del portal (/portal/auth/forgot-password)', () => {
  beforeEach(() => {
    portalApiClient.mockReset().mockResolvedValue({});
  });

  it('CP-4460 — pide el enlace con el correo y responde siempre lo mismo, sin decir si el acceso existe', async () => {
    const user = userEvent.setup();
    renderEs(<PortalForgotPasswordPage />);
    await user.type(screen.getByLabelText('Correo electrónico'), '  Vera@Ejemplo.test ');
    await user.click(screen.getByRole('button', { name: 'Enviar el enlace' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Si ese correo tiene acceso al portal');
    expect(portalApiClient).toHaveBeenCalledTimes(1);
    expect(portalApiClient.mock.calls[0][0]).toBe('/portal/auth/password-reset/request');
    expect(JSON.parse(portalApiClient.mock.calls[0][1].body)).toEqual({ email: 'Vera@Ejemplo.test' });
  });

  it('CP-4460 — un correo mal escrito no se envía; un fallo del servidor se avisa y se puede reintentar', async () => {
    const user = userEvent.setup();
    renderEs(<PortalForgotPasswordPage />);
    await user.type(screen.getByLabelText('Correo electrónico'), 'no-es-un-correo');
    await user.click(screen.getByRole('button', { name: 'Enviar el enlace' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ingresá un correo electrónico válido');
    expect(portalApiClient).not.toHaveBeenCalled();

    portalApiClient.mockRejectedValueOnce(new Error('boom'));
    await user.clear(screen.getByLabelText('Correo electrónico'));
    await user.type(screen.getByLabelText('Correo electrónico'), 'vera@ejemplo.test');
    await user.click(screen.getByRole('button', { name: 'Enviar el enlace' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se pudo enviar el pedido'));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
