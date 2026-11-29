// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '../index-data/test-utils';
import { PriceHistory } from './price-history';

const entry = (id: string, price: number, currency: string, changedAt: string) => ({ id, price, currency, changedAt });

describe('PriceHistory', () => {
  it('CP-2135 — sin cambios de precio muestra el estado vacío', () => {
    renderEs(<PriceHistory entries={[]} />);
    expect(screen.getByText('Sin historial de precios')).toBeInTheDocument();
  });

  it('muestra la variación entre dos precios en la misma moneda', () => {
    const { container } = renderEs(
      <PriceHistory entries={[entry('a', 100000, 'USD', '2026-01-10T12:00:00Z'), entry('b', 120000, 'USD', '2026-06-10T12:00:00Z')]} />,
    );
    expect(container.textContent).toContain('vs. precio inicial');
    expect(container.textContent).toContain('20');
  });

  it('CP-2135 — no compara un precio en pesos con otro en dólares', () => {
    const { container } = renderEs(
      <PriceHistory entries={[entry('a', 100000, 'ARS', '2026-01-10T12:00:00Z'), entry('b', 120000, 'USD', '2026-06-10T12:00:00Z')]} />,
    );
    expect(container.textContent).not.toContain('vs. precio inicial');
    // Los dos renglones siguen en la línea de tiempo, cada uno en su moneda.
    expect(container.textContent).toContain('US$');
  });
});
