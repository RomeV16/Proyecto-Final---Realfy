// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

const { downloadFile, toastError, readAccess } = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  toastError: vi.fn(),
  readAccess: { current: null as Record<string, boolean> | null },
}));

vi.mock('@/lib/read-access', () => ({ useReadAccess: () => readAccess.current }));

vi.mock('@/lib/download', () => ({
  downloadFile: (...a: unknown[]) => downloadFile(...a),
}));
vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a), info: vi.fn() },
}));

import { ExportButtons } from './export-buttons';
import { PERSON_EXPORT_SENSITIVE_COLUMNS } from './export-columns';

function mount(entityPath = 'properties', sensitive = entityPath === 'persons', locale: 'es' | 'en' = 'es') {
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
      <ExportButtons entityPath={entityPath} sensitiveColumns={sensitive ? PERSON_EXPORT_SENSITIVE_COLUMNS : undefined} />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

const ALL = { 'persons.document': true, 'persons.bankAccounts': true };

describe('ExportButtons', () => {
  beforeEach(() => {
    readAccess.current = null;
    downloadFile.mockReset();
    downloadFile.mockResolvedValue(undefined);
    toastError.mockReset();
  });

  it('el menú arranca cerrado y se abre y se cierra con el botón', async () => {
    const user = mount();
    expect(screen.queryByRole('button', { name: 'Exportar CSV' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Exportar Excel' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    expect(screen.queryByRole('button', { name: 'Exportar CSV' })).not.toBeInTheDocument();
  });

  it('se cierra al hacer clic fuera', async () => {
    const user = mount();
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    await user.click(document.body);
    expect(screen.queryByRole('button', { name: 'Exportar CSV' })).not.toBeInTheDocument();
  });

  it('descarga el CSV con la ruta y el nombre esperados', async () => {
    const user = mount('persons');
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }));
    expect(downloadFile).toHaveBeenCalledWith('/persons/export/csv', 'persons-export.csv', { preferServerName: true });
    expect(screen.queryByRole('button', { name: 'Exportar CSV' })).not.toBeInTheDocument();
  });

  it('descarga el Excel con extensión xlsx', async () => {
    const user = mount();
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    await user.click(screen.getByRole('button', { name: 'Exportar Excel' }));
    expect(downloadFile).toHaveBeenCalledWith('/properties/export/excel', 'properties-export.xlsx', {
      preferServerName: true,
    });
  });

  it('deshabilita el botón mientras exporta', async () => {
    let finish: () => void = () => {};
    downloadFile.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const user = mount();
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }));
    expect(screen.getByRole('button', { name: 'Exportar' })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Exportar' })).toBeEnabled());
  });

  it('avisa si falla la descarga', async () => {
    downloadFile.mockRejectedValue(new Error('x'));
    const user = mount();
    await user.click(screen.getByRole('button', { name: 'Exportar' }));
    await user.click(screen.getByRole('button', { name: 'Exportar Excel' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('No se pudo descargar')));
    expect(screen.getByRole('button', { name: 'Exportar' })).toBeEnabled();
  });

  describe('columnas que la política de lectura quita (CP-3265)', () => {
    it('sin lectura de documentos ni cuentas avisa antes de descargar qué columnas no salen', async () => {
      readAccess.current = { 'persons.document': false, 'persons.bankAccounts': false };
      const user = mount('persons');
      await user.click(screen.getByRole('button', { name: 'Exportar' }));
      expect(screen.getByRole('note')).toHaveTextContent(
        'Tu rol no puede leer CUIT / CUIL, Banco, CBU, Alias bancario: el archivo sale sin esas columnas.',
      );
      await user.click(screen.getByRole('button', { name: 'Exportar CSV' }));
      expect(downloadFile).toHaveBeenCalledWith('/persons/export/csv', 'persons-export.csv', { preferServerName: true });
    });

    it('solo nombra lo que el rol no lee, y en inglés también', async () => {
      readAccess.current = { 'persons.document': true, 'persons.bankAccounts': false };
      const user = mount('persons', true, 'en');
      await user.click(screen.getByRole('button', { name: 'Export' }));
      expect(screen.getByRole('note')).toHaveTextContent(
        'Your role cannot read Bank, CBU, Bank alias: the file is exported without those columns.',
      );
      expect(screen.getByRole('note')).not.toHaveTextContent('CUIT');
    });

    it('no avisa si el rol lee todo, mientras no se sabe qué lee, ni en una exportación sin datos protegidos', async () => {
      readAccess.current = ALL;
      let user = mount('persons');
      await user.click(screen.getByRole('button', { name: 'Exportar' }));
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      cleanup();

      readAccess.current = null;
      user = mount('persons');
      await user.click(screen.getByRole('button', { name: 'Exportar' }));
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
      cleanup();

      readAccess.current = { 'persons.document': false, 'persons.bankAccounts': false };
      user = mount('properties');
      await user.click(screen.getByRole('button', { name: 'Exportar' }));
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
    });
  });
});
