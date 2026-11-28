// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

const { apiClient } = vi.hoisted(() => ({ apiClient: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  apiClient: (...args: unknown[]) => apiClient(...args),
}));

import { StepIssuer, type StepIssuerData } from './step-issuer';
import { StepItems, type StepItemsData } from './step-items';
import { StepReceptor, type StepReceptorData } from './step-receptor';

const MESSAGES = { es, en } as const;

function renderIn(locale: 'es' | 'en', ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const RECEPTOR: StepReceptorData = {
  docTipo: 80,
  docNro: '',
  razonSocial: '',
  condicionIvaReceptorId: 0,
  domicilio: '',
};

const ISSUER_VALUE: StepIssuerData = {
  issuerId: 'i-1',
  pdvId: '',
  cbteTipo: 0,
  concepto: 1,
  cbteFch: '2026-11-01',
  issuerFiscalCondition: 'ResponsableInscripto',
};

const ISSUER = {
  id: 'i-1',
  isActive: true,
  isSelf: true,
  delegationStatus: 'Active',
  fiscalCondition: 'ResponsableInscripto',
  businessName: 'Inmobiliaria Demo',
  cuit: '30-12345678-9',
  puntosDeVenta: [],
};

describe('CP-1557: la factura nueva se ve en el idioma activo aunque ARCA no devuelva los catálogos', () => {
  it('el receptor ofrece las condiciones frente al IVA y los documentos en español', () => {
    renderIn('es', <StepReceptor value={RECEPTOR} onChange={() => {}} onNext={() => {}} onBack={() => {}} condicionIvaOptions={[]} />);
    expect(screen.getByRole('option', { name: 'Responsable Inscripto' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'IVA liberado – Ley N.º 19.640' })).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: 'Consumidor final' })).toHaveLength(2);
  });

  it('el receptor ofrece las mismas opciones en inglés', () => {
    renderIn('en', <StepReceptor value={RECEPTOR} onChange={() => {}} onNext={() => {}} onBack={() => {}} condicionIvaOptions={[]} />);
    expect(screen.getByRole('option', { name: 'Registered VAT taxpayer' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Monotributo taxpayer' })).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: 'Final consumer' })).toHaveLength(2);
    expect(screen.queryByRole('option', { name: /Responsable/ })).not.toBeInTheDocument();
  });

  it('con las condiciones que informa ARCA muestra esas y no las propias', () => {
    renderIn(
      'en',
      <StepReceptor
        value={RECEPTOR}
        onChange={() => {}}
        onNext={() => {}}
        onBack={() => {}}
        condicionIvaOptions={[{ id: 99, desc: 'De ARCA' }]}
      />,
    );
    expect(screen.getByRole('option', { name: 'De ARCA' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Registered VAT taxpayer' })).not.toBeInTheDocument();
  });

  it('el emisor nombra los comprobantes, los conceptos y su propia inmobiliaria en cada idioma', async () => {
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/invoices/issuers') return [ISSUER];
      throw new Error('sin catálogo');
    });
    const { unmount } = renderIn('en', <StepIssuer value={ISSUER_VALUE} onChange={() => {}} onNext={() => {}} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Invoice A' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Debit note A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Receipt A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Products and services' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /\(My agency\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Delegation: Active/)).toBeInTheDocument();
    unmount();

    renderIn('es', <StepIssuer value={ISSUER_VALUE} onChange={() => {}} onNext={() => {}} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Factura A' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Nota de débito A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Productos y servicios' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /\(Mi inmobiliaria\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Delegación: Activa/)).toBeInTheDocument();
  });

  it('un emisor exento puede emitir factura M y la nombra en inglés', async () => {
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/invoices/issuers') return [{ ...ISSUER, fiscalCondition: 'Exento' }];
      throw new Error('sin catálogo');
    });
    renderIn('en', <StepIssuer value={{ ...ISSUER_VALUE, issuerFiscalCondition: 'Exento' }} onChange={() => {}} onNext={() => {}} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Invoice M' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Invoice C' })).toBeInTheDocument();
  });

  it('los ítems traducen las alícuotas que no son un porcentaje', () => {
    const data: StepItemsData = {
      items: [{ descripcion: 'Honorarios', cantidad: 1, precioUnitario: 100, alicuotaIvaId: 5 }],
      amounts: { impNeto: 100, impIva: 21, impTotal: 121, impTotConc: 0, impOpEx: 0, impTrib: 0, monId: 'PES', monCotiz: 1 },
    };
    renderIn('en', <StepItems value={data} onChange={() => {}} onNext={() => {}} onBack={() => {}} alicuotaOptions={[]} />);
    expect(screen.getByRole('option', { name: 'Non-taxable (0%)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Exempt (0%)' })).toBeInTheDocument();
  });

  it('las condiciones frente al IVA que informa ARCA se traducen por id y un id desconocido conserva su descripción', () => {
    const arca = [
      { id: 1, desc: 'IVA Responsable Inscripto' },
      { id: 6, desc: 'Responsable Monotributo' },
      { id: 77, desc: 'Condición nueva de ARCA' },
    ];
    const { unmount } = renderIn('en', <StepReceptor value={RECEPTOR} onChange={() => {}} onNext={() => {}} onBack={() => {}} condicionIvaOptions={arca} />);
    expect(screen.getByRole('option', { name: 'Registered VAT taxpayer' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Monotributo taxpayer' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Condición nueva de ARCA' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'IVA Responsable Inscripto' })).not.toBeInTheDocument();
    unmount();

    renderIn('es', <StepReceptor value={RECEPTOR} onChange={() => {}} onNext={() => {}} onBack={() => {}} condicionIvaOptions={arca} />);
    expect(screen.getByRole('option', { name: 'Responsable Inscripto' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Condición nueva de ARCA' })).toBeInTheDocument();
  });

  it('los tipos de comprobante que informa ARCA se traducen por id y un id desconocido conserva su descripción', async () => {
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/invoices/issuers') return [ISSUER];
      if (path === '/invoices/param-cache/tiposCbte') {
        return [
          { id: 1, desc: 'Factura A' },
          { id: 3, desc: 'Nota de Crédito A' },
          { id: 2, desc: 'Nota de Débito A' },
          { id: 4, desc: 'Recibo A' },
        ];
      }
      throw new Error('sin catálogo');
    });
    const { unmount } = renderIn('en', <StepIssuer value={ISSUER_VALUE} onChange={() => {}} onNext={() => {}} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Credit note A' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Invoice A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Debit note A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Receipt A' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Nota de Crédito A' })).not.toBeInTheDocument();
    unmount();

    apiClient.mockImplementation(async (path: string) => {
      if (path === '/invoices/issuers') return [{ ...ISSUER, fiscalCondition: 'Exento' }];
      if (path === '/invoices/param-cache/tiposCbte') return [{ id: 51, desc: 'Factura M' }, { id: 1, desc: 'Factura A' }, { id: 11, desc: 'Comprobante raro' }];
      throw new Error('sin catálogo');
    });
    renderIn('es', <StepIssuer value={{ ...ISSUER_VALUE, issuerFiscalCondition: 'Exento' }} onChange={() => {}} onNext={() => {}} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Factura M' })).toBeInTheDocument());
  });

  it('las alícuotas 1 y 2 que informa ARCA se traducen y las demás conservan su descripción', () => {
    const data: StepItemsData = {
      items: [{ descripcion: 'Honorarios', cantidad: 1, precioUnitario: 100, alicuotaIvaId: 5 }],
      amounts: { impNeto: 100, impIva: 21, impTotal: 121, impTotConc: 0, impOpEx: 0, impTrib: 0, monId: 'PES', monCotiz: 1 },
    };
    renderIn(
      'en',
      <StepItems
        value={data}
        onChange={() => {}}
        onNext={() => {}}
        onBack={() => {}}
        alicuotaOptions={[{ id: 1, desc: 'No Gravado' }, { id: 2, desc: 'Exento' }, { id: 5, desc: '21%' }]}
      />,
    );
    expect(screen.getByRole('option', { name: 'Non-taxable (0%)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Exempt (0%)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '21%' })).toBeInTheDocument();
  });
});
