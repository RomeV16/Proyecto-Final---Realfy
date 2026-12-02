// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEsWithQuery } from '@/components/index-data/test-utils';

const { portalApiClient } = vi.hoisted(() => ({ portalApiClient: vi.fn() }));
vi.mock('@/lib/portal-api-client', () => ({ portalApiClient: (...args: unknown[]) => portalApiClient(...args) }));

import { usePortalMe } from './portal-me';

function Probe() {
  const me = usePortalMe();
  if (me.isLoading) return <p>cargando</p>;
  if (!me.data) return <p>sin datos</p>;
  return <p>{`${me.data.person.firstName}: ${me.data.access.inquilino}/${me.data.access.titular}`}</p>;
}

describe('usePortalMe', () => {
  beforeEach(() => portalApiClient.mockReset());

  it('CP-4461 — pide `/portal/me` con el cliente del portal y entrega quién es y a qué accede', async () => {
    portalApiClient.mockResolvedValue({ person: { firstName: 'Vera', lastName: 'Titular' }, access: { inquilino: false, titular: true } });
    renderEsWithQuery(<Probe />);
    expect(await screen.findByText('Vera: false/true')).toBeInTheDocument();
    expect(portalApiClient).toHaveBeenCalledWith('/portal/me');
  });
});
