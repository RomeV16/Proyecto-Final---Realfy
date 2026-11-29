// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderEs } from '@/components/index-data/test-utils';
import { DeleteStageDialog } from './delete-stage-dialog';

const OTHERS = [
  { id: 's2', name: 'Contactado' },
  { id: 's3', name: 'Visita' },
];

function setup(leadCount: number, others = OTHERS, busy = false, deletedLeadCount = 0) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  renderEs(
    <DeleteStageDialog
      stage={{ id: 's1', name: 'Consulta nueva', leadCount, deletedLeadCount }}
      otherStages={others}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  );
  return { onConfirm, onCancel, user: userEvent.setup() };
}

describe('CP-1600: borrar una etapa con interesados', () => {
  it('sin interesados confirma directamente y no pide destino', async () => {
    const { onConfirm, user } = setup(0);
    expect(screen.getByRole('dialog')).toHaveTextContent('no tiene interesados');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });

  it('con interesados muestra cuántos son y no deja confirmar hasta elegir la etapa de destino', async () => {
    const { onConfirm, user } = setup(3);
    expect(screen.getByRole('dialog')).toHaveTextContent('tiene 3 interesados');
    expect(screen.getByRole('dialog')).toHaveTextContent('Elegí a qué etapa moverlos');
    const confirm = screen.getByRole('button', { name: 'Mover y eliminar etapa' });
    expect(confirm).toBeDisabled();

    await user.selectOptions(screen.getByRole('combobox', { name: /Mover los interesados a/ }), 's3');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('s3');
  });

  it('con un solo interesado usa el singular', () => {
    setup(1);
    expect(screen.getByRole('dialog')).toHaveTextContent('tiene 1 interesado.');
  });

  it('si no hay otra etapa avisa y no deja confirmar', () => {
    setup(2, []);
    expect(screen.getByRole('status')).toHaveTextContent('No hay otra etapa');
    expect(screen.getByRole('button', { name: 'Mover y eliminar etapa' })).toBeDisabled();
  });

  it('mientras elimina deshabilita los botones', () => {
    setup(0, OTHERS, true);
    expect(screen.getByRole('button', { name: 'Eliminando…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  });

  it('cancelar no confirma', async () => {
    const { onConfirm, onCancel, user } = setup(2);
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('CP-1760: etapa con interesados eliminados', () => {
  it('con solo eliminados lo explica y pide destino antes de eliminarla', async () => {
    const { onConfirm, user } = setup(0, OTHERS, false, 2);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('no tiene interesados activos, pero conserva 2 interesados eliminados');
    const confirm = screen.getByRole('button', { name: 'Mover y eliminar etapa' });
    expect(confirm).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: /Mover los interesados a/ }), 's2');
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('s2');
  });

  it('con vivos y eliminados avisa que también se mueven los eliminados', () => {
    setup(3, OTHERS, false, 1);
    expect(screen.getByRole('dialog')).toHaveTextContent('tiene 3 interesados');
    expect(screen.getByRole('dialog')).toHaveTextContent('También se mueve 1 interesado eliminado.');
  });
});
