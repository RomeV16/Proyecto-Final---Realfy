// @vitest-environment jsdom
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import { StepItems } from './step-items';
import type { ItemsStepData } from './invoice-wizard-state';

const nb = (s: string | null) => (s ?? '').replaceAll('\u00a0', ' ');

function data(overrides: Partial<ItemsStepData> = {}): ItemsStepData {
  return {
    items: [{ descripcion: 'Honorarios de prueba', cantidad: '2', precioUnitario: '1000', alicuotaIvaId: 5 }],
    monId: 'PES',
    monCotiz: '1',
    ...overrides,
  };
}

function Harness({
  initial,
  onNext = () => {},
  onBack = () => {},
  options = [],
  spy,
  letra = 'A',
  impTrib,
}: {
  initial: ItemsStepData;
  onNext?: () => void;
  onBack?: () => void;
  options?: { id: number; desc: string }[];
  spy?: (v: ItemsStepData) => void;
  letra?: 'A' | 'B' | 'C';
  impTrib?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <NextIntlClientProvider locale="es" messages={es}>
      <StepItems
        value={value}
        onChange={(v) => {
          spy?.(v);
          setValue(v);
        }}
        onNext={onNext}
        onBack={onBack}
        alicuotaOptions={options}
        letra={letra}
        impTrib={impTrib}
      />
    </NextIntlClientProvider>
  );
}

describe('CP-1906: StepItems', () => {
  it('muestra subtotal, IVA y total con formato de moneda', () => {
    render(<Harness initial={data()} />);
    const text = nb(document.body.textContent);
    expect(text).toContain('Subtotal: $ 2.000,00');
    expect(text).toContain('IVA: $ 420,00');
    expect(text).toContain('Total: $ 2.420,00');
    expect(text).toContain('Importe neto$ 2.000,00');
  });

  it('usa las alícuotas de la ley si no hay catálogo y las de ARCA si lo hay', () => {
    const { unmount } = render(<Harness initial={data()} />);
    expect(screen.getByRole('option', { name: '10.5%' })).toBeInTheDocument();
    unmount();
    render(<Harness initial={data()} options={[{ id: 5, desc: 'Veintiuno de prueba' }]} />);
    expect(screen.getByRole('option', { name: 'Veintiuno de prueba' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '10.5%' })).not.toBeInTheDocument();
    // el no gravado y el exento no son alícuotas de ARCA: siempre se ofrecen
    expect(screen.getByRole('option', { name: 'No gravado (0%)' })).toBeInTheDocument();
  });

  it('recalcula al editar cantidad, precio y alícuota, siempre con texto decimal', async () => {
    const spy = vi.fn();
    const user = userEvent.setup();
    render(<Harness initial={data()} spy={spy} />);
    const qty = screen.getByLabelText(/Cantidad/);
    await user.clear(qty);
    await user.type(qty, '3');
    expect(nb(document.body.textContent)).toContain('Subtotal: $ 3.000,00');
    const price = screen.getByLabelText('Precio unitario');
    await user.clear(price);
    await user.type(price, '100,10');
    expect(nb(document.body.textContent)).toContain('Subtotal: $ 300,30');
    await user.selectOptions(screen.getByLabelText('Alícuota IVA'), '4');
    expect(nb(document.body.textContent)).toContain('IVA: $ 31,53');
    const last = spy.mock.calls.at(-1)![0] as ItemsStepData;
    expect(last.items[0]).toEqual({ descripcion: 'Honorarios de prueba', cantidad: '3', precioUnitario: '100,10', alicuotaIvaId: 4 });
  });

  it('no arrastra residuos de coma flotante en los importes', async () => {
    const user = userEvent.setup();
    render(<Harness initial={data({ items: [{ descripcion: 'A', cantidad: '3', precioUnitario: '1,10', alicuotaIvaId: 3 }] })} />);
    expect(nb(document.body.textContent)).toContain('Total: $ 3,30');
    const price = screen.getByLabelText('Precio unitario');
    await user.clear(price);
    await user.type(price, '0,1');
    expect(nb(document.body.textContent)).toContain('Subtotal: $ 0,30');
  });

  it('edita la descripción', async () => {
    const user = userEvent.setup();
    render(<Harness initial={data()} />);
    const desc = screen.getByLabelText(/Descripción/);
    await user.clear(desc);
    await user.type(desc, 'Otro');
    expect(desc).toHaveValue('Otro');
  });

  it('agrega y quita ítems; con uno solo no ofrece quitar', async () => {
    const user = userEvent.setup();
    render(<Harness initial={data()} />);
    expect(screen.queryByRole('button', { name: 'Quitar' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Agregar ítem' }));
    expect(screen.getByText('Ítem 2')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Quitar' })[1]!);
    expect(screen.queryByText('Ítem 2')).not.toBeInTheDocument();
    expect(nb(document.body.textContent)).toContain('Total: $ 2.420,00');
  });

  it('el no gravado y el exento van a sus importes y no se les suma IVA', () => {
    render(
      <Harness
        initial={data({
          items: [
            { descripcion: 'A', cantidad: '1', precioUnitario: '100', alicuotaIvaId: 5 },
            { descripcion: 'B', cantidad: '1', precioUnitario: '40', alicuotaIvaId: 1 },
            { descripcion: 'C', cantidad: '1', precioUnitario: '10', alicuotaIvaId: 2 },
          ],
        })}
      />,
    );
    const text = nb(document.body.textContent);
    expect(text).toContain('No gravado$ 40,00');
    expect(text).toContain('Operaciones exentas$ 10,00');
    expect(text).toContain('Total$ 171,00');
  });

  it('los tributos del paso siguiente suman al total', () => {
    render(<Harness initial={data()} impTrib="30.00" />);
    expect(nb(document.body.textContent)).toContain('Total$ 2.450,00');
  });

  it('una factura C no discrimina IVA: no pide alícuota ni muestra IVA', () => {
    render(<Harness initial={data()} letra="C" />);
    expect(screen.queryByLabelText('Alícuota IVA')).not.toBeInTheDocument();
    const text = nb(document.body.textContent);
    expect(text).toContain('Total$ 2.000,00');
    expect(text).not.toContain('IVA: $');
    expect(screen.getByRole('note')).toHaveTextContent('no discrimina IVA');
  });

  it('en dólares pide la cotización y no deja avanzar sin ella', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Harness initial={data()} spy={spy} />);
    expect(screen.queryByLabelText(/Cotización/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Moneda'), 'DOL');
    const cotiz = screen.getByLabelText(/Cotización/);
    expect(cotiz).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    await user.type(cotiz, '1200,5');
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
    const last = spy.mock.calls.at(-1)![0] as ItemsStepData;
    expect(last).toMatchObject({ monId: 'DOL', monCotiz: '1200,5' });
    // al volver a pesos la cotización es 1
    await user.selectOptions(screen.getByLabelText('Moneda'), 'PES');
    expect((spy.mock.calls.at(-1)![0] as ItemsStepData).monCotiz).toBe('1');
  });

  it('Siguiente se deshabilita sin ítems, con descripción vacía, con cantidad cero o con importe inválido', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness initial={data({ items: [] })} />);
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    unmount();
    const empty = render(
      <Harness initial={data({ items: [{ descripcion: '', cantidad: '1', precioUnitario: '1', alicuotaIvaId: 5 }] })} />,
    );
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    empty.unmount();
    render(<Harness initial={data()} />);
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
    const qty = screen.getByLabelText(/Cantidad/);
    await user.clear(qty);
    await user.type(qty, '0');
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    await user.clear(qty);
    await user.type(qty, '1');
    const price = screen.getByLabelText('Precio unitario');
    await user.clear(price);
    await user.type(price, 'abc');
    await user.tab();
    expect(price).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  });

  it('Atrás y Siguiente llaman a sus callbacks', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn();
    const onBack = vi.fn();
    render(<Harness initial={data()} onNext={onNext} onBack={onBack} />);
    await user.click(screen.getByRole('button', { name: 'Atrás' }));
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});
