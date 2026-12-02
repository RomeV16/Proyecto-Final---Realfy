// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const downloadFile = vi.fn();
const toastError = vi.fn();
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/download', () => ({ downloadFile: (...a: unknown[]) => downloadFile(...a) }));
vi.mock('@/lib/toast', () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }));

import { OwnerPageError, OwnerPageHeader, OwnerPdfListPage } from './owner-page';

interface Item {
  id: string;
  period: string;
}

function renderList(query: Record<string, unknown>) {
  const useItems = vi.fn(() => query as never);
  render(
    <OwnerPdfListPage<Item>
      scope="statements"
      useItems={useItems}
      pdfPath={(i) => `/p/${i.id}/pdf`}
      fileName={(i) => `f-${i.id}.pdf`}
      downloadOptions={{ portal: true }}
      plateTone="brand"
      badgeVariant="success"
      subtitleOf={() => 'ARS'}
      statusOf={() => 'emitido'}
      amountOf={() => ({ value: '$ 10', hint: 'cierre' })}
    />,
  );
  return useItems;
}

describe('owner-page', () => {
  beforeEach(() => {
    downloadFile.mockReset();
    toastError.mockReset();
  });

  it('muestra el encabezado y el error', () => {
    render(<OwnerPageHeader title="Titulo" subtitle="Sub" />);
    expect(screen.getByText('Titulo')).toBeTruthy();
    expect(screen.getByText('Sub')).toBeTruthy();
    render(<OwnerPageError />);
    expect(screen.getByText('portal.common.error')).toBeTruthy();
  });

  it('muestra el error cuando falla la consulta', () => {
    renderList({ isError: true, isPending: false, isFetching: false });
    expect(screen.getByText('portal.common.error')).toBeTruthy();
  });

  it('lista, descarga y pide más', async () => {
    downloadFile.mockResolvedValue(undefined);
    const useItems = renderList({ data: { items: [{ id: 'a', period: '2026-01' }], total: 2 }, isError: false, isPending: false, isFetching: false });
    expect(screen.getByText('emitido')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('portal.owner.statements.downloadPdfFor'));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('/p/a/pdf', 'f-a.pdf', { portal: true }));
    fireEvent.click(screen.getByText('portal.owner.loadMore'));
    await waitFor(() => expect(useItems).toHaveBeenLastCalledWith(40));
  });

  it('avisa si la descarga falla', async () => {
    downloadFile.mockRejectedValue(new Error('x'));
    renderList({ data: { items: [{ id: 'a', period: '2026-01' }], total: 1 }, isError: false, isPending: false, isFetching: false });
    fireEvent.click(screen.getByLabelText('portal.owner.statements.downloadPdfFor'));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('common.downloadFailed'));
  });
});
