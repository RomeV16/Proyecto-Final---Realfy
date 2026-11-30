// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTranslations } from 'next-intl';
import { renderEs } from '../index-data/test-utils';

const { apiClient, auth, toastSuccess, toastError } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  auth: { role: 'Admin' },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: auth.role } }),
  useOptionalAuth: () => ({ user: { id: 'u1', role: auth.role } }),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a), info: vi.fn() },
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ApiRequestError } from '@/lib/api-client';
import { RestoreButton } from './restore-button';
import { DeletedRowInfo } from './deleted-row-info';
import { DeletedViewToggle, deletedParam } from './deleted-view-toggle';
import { RestoreSummary, restoreSummaryLines } from './restore-summary';
import { DeletedOwnerNotice, deletedOwnerOf } from './deleted-owner-notice';
import { DeletedNotice } from '@/components/ui/deleted-notice';
import { DeletedMark } from '@/components/ui/deleted-mark';

const user = () => userEvent.setup({ delay: null });

beforeEach(() => {
  apiClient.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  auth.role = 'Admin';
});

describe('CP-3105: botón «Restaurar» con confirmación', () => {
  it('pregunta explicando qué no vuelve, restaura y avisa con el resultado', async () => {
    const onRestored = vi.fn();
    apiClient.mockResolvedValueOnce({ personId: 'p1', portalAccess: 'needs-invite' });
    renderEs(<RestoreButton kind="person" id="p1" name="Ana Prueba" onRestored={onRestored} />);
    await user().click(screen.getByRole('button', { name: 'Restaurar Ana Prueba' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('¿Restaurar Ana Prueba?');
    expect(dialog).toHaveTextContent('El acceso al portal no vuelve: hay que volver a invitarla.');
    await user().click(within(dialog).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith({ personId: 'p1', portalAccess: 'needs-invite' }));
    expect(apiClient).toHaveBeenCalledWith('/persons/p1/restore', { method: 'POST' });
    expect(toastSuccess).toHaveBeenCalledWith('Persona restaurada: Ana Prueba');
  });

  it('la propiedad avisa que no se republica sola; cancelar no manda nada', async () => {
    renderEs(<RestoreButton kind="property" id="pr1" name="Casa" />);
    await user().click(screen.getByRole('button', { name: 'Restaurar Casa' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('No se republica sola');
    await user().click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('un rechazo de la API se muestra con su traducción', async () => {
    apiClient.mockRejectedValueOnce(new ApiRequestError(409, 'LEAD_PERSON_DELETED', 'person deleted', { error: 'LEAD_PERSON_DELETED' }));
    renderEs(<RestoreButton kind="lead" id="l1" name="Interesado" />);
    await user().click(screen.getByRole('button', { name: 'Restaurar Interesado' }));
    await user().click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('La persona del interesado está eliminada: restaurá primero a la persona.'));
  });

  it('CP-3274 — el CUIT de otra persona activa: con su nombre, el aviso de siempre; sin él (rol sin lectura de documentos), que lo resuelva un Admin o un Gerente', async () => {
    const conflict = (body: Record<string, unknown>) =>
      new ApiRequestError(409, 'PERSON_RESTORE_CONFLICT', 'conflict', { error: 'PERSON_RESTORE_CONFLICT', ...body });
    apiClient.mockRejectedValueOnce(conflict({}));
    renderEs(<RestoreButton kind="person" id="p1" name="Ana Prueba" />);
    await user().click(screen.getByRole('button', { name: 'Restaurar Ana Prueba' }));
    await user().click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Otra persona activa ya tiene ese CUIT. Pedile a un Admin o a un Gerente que lo resuelva.'),
    );

    toastError.mockReset();
    apiClient.mockRejectedValueOnce(conflict({ conflictingPerson: { id: 'p2', name: 'Otra' } }));
    await user().click(screen.getByRole('button', { name: 'Restaurar Ana Prueba' }));
    await user().click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('corregí el CUIT que esté mal')));
  });

  it('sin permiso no se muestra: Ventas restaura interesados pero no personas', () => {
    auth.role = 'Ventas';
    renderEs(
      <>
        <RestoreButton kind="person" id="p1" name="Persona" />
        <RestoreButton kind="lead" id="l1" name="Interesado" />
      </>,
    );
    expect(screen.queryByRole('button', { name: 'Restaurar Persona' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restaurar Interesado' })).toBeInTheDocument();
  });
});

describe('CP-3106: vista de eliminados en los listados', () => {
  it('el selector cambia entre activos y eliminados', async () => {
    const onChange = vi.fn();
    renderEs(<DeletedViewToggle value="active" onChange={onChange} />);
    expect(screen.getByRole('radio', { name: 'Activos' })).toHaveAttribute('aria-checked', 'true');
    await user().click(screen.getByRole('radio', { name: 'Eliminados' }));
    expect(onChange).toHaveBeenCalledWith('deleted');
    expect(deletedParam('deleted')).toBe('only');
    expect(deletedParam('active')).toBe('');
  });

  it('cada fila dice cuándo y quién la eliminó y ofrece restaurarla', () => {
    renderEs(
      <DeletedRowInfo
        kind="property"
        id="pr1"
        name="Casa"
        deletedAt="2026-11-20T15:00:00.000Z"
        deletedBy={{ id: 'u1', name: 'Ada Admin' }}
      />,
    );
    expect(screen.getByText(/Eliminado el .*2026 por Ada Admin/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restaurar Casa' })).toBeInTheDocument();
  });

  it('una persona unida dice con quién y no tiene la acción; una fila viva no muestra nada', () => {
    renderEs(
      <>
        <DeletedRowInfo kind="person" id="p1" name="Ana bis" deletedAt="2026-11-20T15:00:00.000Z" mergedInto={{ id: 'p0', name: 'Ana Prueba' }} />
        <DeletedRowInfo kind="person" id="p2" name="Viva" deletedAt={null} />
      </>,
    );
    expect(screen.getByText('Unida con Ana Prueba')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getAllByText(/^Eliminado el .*2026$/)).toHaveLength(1);
  });
});

describe('CP-3107: ficha de un eliminado y resumen de lo restaurado', () => {
  it('el aviso lleva la acción, salvo en una persona unida', () => {
    const { unmount } = renderEs(<DeletedNotice deletedAt="2026-11-20T15:00:00.000Z" action={<button type="button">Acción</button>} />);
    expect(screen.getByRole('button', { name: 'Acción' })).toBeInTheDocument();
    unmount();
    renderEs(
      <DeletedNotice
        deletedAt="2026-11-20T15:00:00.000Z"
        mergedInto={{ id: 'p0', name: 'Ana Prueba' }}
        action={<button type="button">Acción</button>}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Se unió con Ana Prueba: no se restaura');
    expect(screen.queryByRole('button', { name: 'Acción' })).not.toBeInTheDocument();
  });

  it('el resumen dice qué volvió y qué hay que hacer a mano', async () => {
    const onDismiss = vi.fn();
    renderEs(
      <RestoreSummary
        kind="person"
        result={{
          leadsRestored: [{ id: 'l1' }, { id: 'l2' }],
          leadsNotRestored: [{ id: 'l3', reason: 'deleted-separately' }],
          providerProfileRestored: true,
          providerProfilePaused: true,
          portalAccess: 'needs-invite',
        }}
        onDismiss={onDismiss}
      />,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Se restauró la persona.');
    expect(status).toHaveTextContent('Volvieron 2 interesados que se habían eliminado con ella.');
    expect(status).toHaveTextContent('1 interesado sigue eliminado porque se había eliminado por separado');
    expect(status).toHaveTextContent('Volvió su perfil de proveedor.');
    expect(status).toHaveTextContent('Quedó pausado; reactivalo si corresponde.');
    expect(status).toHaveTextContent('enviale una invitación nueva');
    await user().click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('CP-3615: los interesados de un embudo eliminado se cuentan aparte, con su motivo', () => {
    renderEs(
      <RestoreSummary
        kind="person"
        result={{
          leadsRestored: [{ id: 'l1' }],
          leadsNotRestored: [
            { id: 'l3', reason: 'deleted-separately' },
            { id: 'l4', reason: 'pipeline-deleted' },
            { id: 'l5', reason: 'pipeline-deleted' },
          ],
          portalAccess: 'none',
        }}
      />,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('1 interesado sigue eliminado porque se había eliminado por separado');
    expect(status).toHaveTextContent('2 interesados siguen eliminados porque su embudo se eliminó: no se pueden restaurar.');
  });

  it('propiedad, proveedor e interesado tienen sus propias líneas', () => {
    function Lines({ kind, result }: { kind: 'person' | 'property' | 'provider' | 'lead'; result: Record<string, unknown> }) {
      const t = useTranslations('restore.summary');
      return <p>{restoreSummaryLines(kind, result, t).join(' | ')}</p>;
    }
    renderEs(
      <>
        <Lines kind="property" result={{ listingsPaused: [{ id: 'a', portal: 'micrositio', operationType: 'Alquiler' }], parentDeleted: true }} />
        <Lines kind="property" result={{ listingsPaused: [] }} />
        <Lines kind="provider" result={{ profilePaused: true, portalAccess: 'none', roleRestored: true }} />
        <Lines kind="person" result={{ dniTwin: { id: 'p2', name: 'Otra Dni' } }} />
        <Lines kind="provider" result={{ dniTwin: { id: null, name: null } }} />
        <Lines kind="lead" result={{ stageChanged: true }} />
      </>,
    );
    expect(screen.getByText(/Su aviso publicado quedó pausado.*\| Su edificio sigue eliminado\./)).toBeInTheDocument();
    expect(screen.getByText('No se publicó en ningún lado: publicala cuando corresponda.')).toBeInTheDocument();
    expect(screen.getByText('Volvió a ser proveedor: se le devolvieron el perfil y el rol. | Quedó pausado; reactivalo si corresponde.')).toBeInTheDocument();
    expect(screen.getByText(/Otra persona tiene el mismo DNI \(Otra Dni\)/)).toBeInTheDocument();
    expect(screen.getByText(/Otra persona activa tiene el mismo DNI: pedile a un Admin o a un Gerente/)).toBeInTheDocument();
    expect(screen.getByText('Su etapa ya no existe: pasó a la etapa por defecto del embudo.')).toBeInTheDocument();
  });

  it('sin resultado no muestra nada', () => {
    const { container } = renderEs(<RestoreSummary kind="lead" result={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('la marca de eliminado de un histórico enlaza a la ficha', () => {
    renderEs(<DeletedMark deletedAt="2026-11-01T00:00:00Z" href="/persons/p1" />);
    expect(screen.getByRole('link', { name: '(eliminado)' })).toHaveAttribute('href', '/persons/p1');
  });
});

describe('CP-3108: alta con el CUIT o el DNI de una persona eliminada', () => {
  const cuitError = () =>
    new ApiRequestError(409, 'PERSON_CUIT_BELONGS_TO_DELETED', 'deleted', { error: 'PERSON_CUIT_BELONGS_TO_DELETED', personId: 'p9' });

  it('reconoce solo los rechazos con el id de la eliminada', () => {
    expect(deletedOwnerOf(cuitError())).toEqual({ code: 'PERSON_CUIT_BELONGS_TO_DELETED', personId: 'p9' });
    expect(deletedOwnerOf(new ApiRequestError(409, 'PERSON_CUIT_EXISTS', 'x', { error: 'PERSON_CUIT_EXISTS', personId: 'p9' }))).toBeNull();
    expect(deletedOwnerOf(new Error('x'))).toBeNull();
  });

  it('dice de quién es, la restaura y deja la ficha a mano', async () => {
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/persons/p9') return { firstName: 'Vieja', lastName: 'Prueba' };
      if (path === '/persons/p9/restore') return { personId: 'p9' };
      throw new Error(`inesperado ${path}`);
    });
    renderEs(<DeletedOwnerNotice error={cuitError()} />);
    const alert = screen.getByRole('alert');
    await waitFor(() => expect(alert).toHaveTextContent('Ese CUIT es de Vieja Prueba, que está eliminada.'));
    expect(within(alert).getByRole('link', { name: 'Ver la ficha' })).toHaveAttribute('href', '/persons/p9');
    await user().click(within(alert).getByRole('button', { name: 'Restaurar Vieja Prueba' }));
    await user().click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(alert).toHaveTextContent('Vieja Prueba se restauró: ya está activa.'));
    expect(within(alert).queryByRole('button', { name: /Restaurar/ })).not.toBeInTheDocument();
  });

  it('a quien no puede restaurar le dice que se lo pida a un Admin o Gerente', async () => {
    auth.role = 'Ventas';
    apiClient.mockRejectedValue(new Error('sin red'));
    renderEs(
      <DeletedOwnerNotice
        error={new ApiRequestError(409, 'PERSON_DNI_BELONGS_TO_DELETED', 'x', { error: 'PERSON_DNI_BELONGS_TO_DELETED', personId: 'p9' })}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Ese DNI es de una persona, que está eliminada.');
    expect(alert).toHaveTextContent('Pedile a un Admin o a un Gerente que la restaure.');
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument();
  });

  it('CP-3127: sin el id de la eliminada (el rol no puede leer documentos) no ofrece restaurar ni enlaza: dice a quién pedírselo', () => {
    renderEs(<DeletedOwnerNotice error={new ApiRequestError(409, 'PERSON_CUIT_BELONGS_TO_DELETED', 'x', { error: 'PERSON_CUIT_BELONGS_TO_DELETED' })} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Ese dato es de una persona eliminada');
    expect(alert).toHaveTextContent('Pedile a un Admin o a un Gerente que la restaure.');
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument();
    expect(within(alert).queryByRole('link')).not.toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('otro error no muestra este aviso', () => {
    const { container } = renderEs(<DeletedOwnerNotice error={new Error('x')} />);
    expect(container).toBeEmptyDOMElement();
  });
});
