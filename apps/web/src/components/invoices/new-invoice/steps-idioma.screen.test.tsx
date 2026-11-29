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

import { StepIssuer } from './step-issuer';
import { StepItems } from './step-items';
import { StepReceptor } from './step-receptor';
import type { IssuerStepData, ItemsStepData, ReceptorStepData } from './invoice-wizard-state';

const MESSAGES = { es, en } as const;

function renderIn(locale: 'es' | 'en', ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const RECEPTOR: ReceptorStepData = {
  docTipo: 80,
  docNro: '',
  razonSocial: '',
  condicionIvaReceptorId: 0,
  domicilio: '',
};

const TODAY = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

const ISSUER_VALUE: IssuerStepData = {
  issuerId: 'i-1',
  ptoVta: 0,
  cbteTipo: 0,
  concepto: 1,
  cbteFch: TODAY,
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
  puntosDeVenta: [{ id: 'p-1', number: 1, bloqueado: false }],
};

/** `GET /invoices/param-cache/:type` entrega `{ type, issuerId, data: [{ Id, Desc }] }` con las claves de ARCA. */
const catalog = (type: string, rows: Array<[number, string]>) => ({ type, issuerId: 'i-1', data: rows.map(([Id, Desc]) => ({ Id, Desc })) });

const ITEMS: ItemsStepData = {
  items: [{ descripcion: 'Honorarios', cantidad: '1', precioUnitario: '100.00', alicuotaIvaId: 5 }],
  monId: 'PES',
  monCotiz: '1',
};

const noop = () => {};

describe('CP-1557: la factura nueva se ve en el idioma activo aunque ARCA no devuelva los catálogos', () => {
  /** Código → rótulo oficial de ARCA (RG 5616, `FEParamGetCondicionIvaReceptor`) y su traducción. */
  const IVA_TABLE: Array<[number, string, string]> = [
    [1, 'IVA Responsable Inscripto', 'Registered VAT taxpayer'],
    [4, 'IVA Sujeto Exento', 'VAT exempt'],
    [5, 'Consumidor Final', 'Final consumer'],
    [6, 'Responsable Monotributo', 'Monotributo taxpayer'],
    [7, 'Sujeto No Categorizado', 'Uncategorized subject'],
    [8, 'Proveedor del Exterior', 'Foreign supplier'],
    [9, 'Cliente del Exterior', 'Foreign client'],
    [10, 'IVA Liberado – Ley N.º 19.640', 'VAT-free – Law No. 19,640'],
    [13, 'Monotributista Social', 'Social Monotributo taxpayer'],
    [15, 'IVA No Alcanzado', 'Not subject to VAT'],
    [16, 'Monotributo Trabajador Independiente Promovido', 'Promoted independent-worker Monotributo taxpayer'],
  ];

  function optionLabels(): Map<string, string> {
    const select = screen.getByLabelText(/condición|VAT status/i) as HTMLSelectElement;
    return new Map([...select.options].filter((o) => o.value).map((o) => [o.value, o.textContent ?? '']));
  }

  const receptor = (locale: 'es' | 'en', options: Array<{ id: number; desc: string }> = [], letra: 'A' | 'B' | 'C' = 'C') =>
    renderIn(locale, <StepReceptor value={RECEPTOR} onChange={noop} onNext={noop} onBack={noop} letra={letra} issuerId="i-1" condicionIvaOptions={options} />);

  it('sin catálogo de ARCA cada código lleva su rótulo, en español e inglés', () => {
    const { unmount } = receptor('es');
    const esLabels = optionLabels();
    for (const [id, label] of IVA_TABLE) expect(esLabels.get(String(id))).toBe(label);
    expect(esLabels.size).toBe(IVA_TABLE.length);
    unmount();

    receptor('en');
    const enLabels = optionLabels();
    for (const [id, , label] of IVA_TABLE) expect(enLabels.get(String(id))).toBe(label);
    // el código 10 es la Ley 19.640 y el 13, el monotributo social
    expect(screen.getByRole('option', { name: 'VAT-free – Law No. 19,640' })).toHaveValue('10');
    expect(screen.getByRole('option', { name: 'Social Monotributo taxpayer' })).toHaveValue('13');
  });

  it('con el catálogo de ARCA, en español se muestra su descripción y en inglés la traducción por código', () => {
    const arca = IVA_TABLE.map(([id, desc]) => ({ id, desc: `${desc} (ARCA)` }));
    const { unmount } = receptor('es', arca);
    const esLabels = optionLabels();
    for (const [id, label] of IVA_TABLE) expect(esLabels.get(String(id))).toBe(`${label} (ARCA)`);
    unmount();

    receptor('en', arca);
    const enLabels = optionLabels();
    for (const [id, , label] of IVA_TABLE) expect(enLabels.get(String(id))).toBe(label);
  });

  it('CP-1906: una factura A solo ofrece los receptores que la letra admite y pide CUIT', () => {
    receptor('es', [], 'A');
    expect([...optionLabels().keys()]).toEqual(['1', '6', '13', '16']);
    expect(screen.getByLabelText(/Tipo de documento/).querySelectorAll('option')).toHaveLength(1);
    expect(screen.getByRole('note')).toHaveTextContent('Una factura A se emite a un CUIT');
  });

  it('el emisor nombra los comprobantes, los conceptos y su propia inmobiliaria en cada idioma', async () => {
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/invoices/issuers') return [ISSUER];
      throw new Error('sin catálogo');
    });
    const { unmount } = renderIn('en', <StepIssuer value={ISSUER_VALUE} onChange={noop} onNext={noop} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Invoice A' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Debit note A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Credit note B' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Products and services' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /\(My agency\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Delegation: Active/)).toBeInTheDocument();
    unmount();

    renderIn('es', <StepIssuer value={ISSUER_VALUE} onChange={noop} onNext={noop} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Factura A' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Nota de débito A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Productos y servicios' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /\(Mi inmobiliaria\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Delegación: Activa/)).toBeInTheDocument();
  });

  it('CP-1905: el emisor solo ofrece los comprobantes que su condición permite, sin recibos', async () => {
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/invoices/issuers') return [{ ...ISSUER, fiscalCondition: 'Monotributista' }];
      throw new Error('sin catálogo');
    });
    renderIn('es', <StepIssuer value={{ ...ISSUER_VALUE, issuerFiscalCondition: 'Monotributista' }} onChange={noop} onNext={noop} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Factura C' })).toBeInTheDocument());
    const tipo = screen.getByLabelText(/Tipo de comprobante/) as HTMLSelectElement;
    expect([...tipo.options].filter((o) => o.value).map((o) => o.textContent)).toEqual(['Factura C', 'Nota de débito C', 'Nota de crédito C']);
  });

  it('los tipos de comprobante que informa ARCA se muestran con su descripción en español y traducidos en inglés', async () => {
    apiClient.mockImplementation(async (path: string) => {
      if (path === '/invoices/issuers') return [ISSUER];
      if (path === '/invoices/param-cache/tiposCbte') {
        return catalog('tiposCbte', [[1, 'FACTURAS A'], [3, 'NOTAS DE CREDITO A'], [4, 'RECIBOS A']]);
      }
      throw new Error('sin catálogo');
    });
    const { unmount } = renderIn('es', <StepIssuer value={ISSUER_VALUE} onChange={noop} onNext={noop} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'FACTURAS A' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'NOTAS DE CREDITO A' })).toBeInTheDocument();
    // lo que ARCA no informa se nombra con el rótulo propio; los recibos no se ofrecen
    expect(screen.getByRole('option', { name: 'Nota de débito A' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'RECIBOS A' })).not.toBeInTheDocument();
    unmount();

    renderIn('en', <StepIssuer value={ISSUER_VALUE} onChange={noop} onNext={noop} />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Invoice A' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Credit note A' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'FACTURAS A' })).not.toBeInTheDocument();
  });

  it('los ítems traducen las alícuotas que no son un porcentaje', () => {
    renderIn('en', <StepItems value={ITEMS} onChange={noop} onNext={noop} onBack={noop} alicuotaOptions={[]} letra="B" />);
    expect(screen.getByRole('option', { name: 'Non-taxable (0%)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Exempt (0%)' })).toBeInTheDocument();
  });

  it('con el catálogo de ARCA las alícuotas 1 y 2 se traducen siempre y las demás conservan su descripción en español', () => {
    const arca = [{ id: 3, desc: 'Cero' }, { id: 5, desc: 'Veintiuno de ARCA' }];
    const { unmount } = renderIn('es', <StepItems value={ITEMS} onChange={noop} onNext={noop} onBack={noop} alicuotaOptions={arca} letra="A" />);
    expect(screen.getByRole('option', { name: 'Veintiuno de ARCA' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'No gravado (0%)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Exento (0%)' })).toBeInTheDocument();
    unmount();

    renderIn('en', <StepItems value={ITEMS} onChange={noop} onNext={noop} onBack={noop} alicuotaOptions={arca} letra="A" />);
    expect(screen.getByRole('option', { name: '21%' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Exempt (0%)' })).toBeInTheDocument();
  });
});
