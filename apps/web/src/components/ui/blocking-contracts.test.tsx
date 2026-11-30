// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { ApiRequestError } from '@/lib/api-client';
import { renderEs } from '../index-data/test-utils';
import { BlockingContracts, BlockingItems, DeleteBlockedNotice, blockingContractsOf, blockingItemsOf } from './blocking-contracts';

const contracts = [
  { id: 'c-1', status: 'Borrador', property: 'Depto Centro', startDate: '2026-01-01', endDate: '2028-01-01' },
  { id: 'c-2', status: 'Vencido' },
];

function conflict() {
  return new ApiRequestError(409, 'PERSON_HAS_OPEN_CONTRACTS', 'No se puede eliminar', { contracts });
}

describe('blockingContractsOf', () => {
  it('lee los contratos del 409 y descarta lo que no tiene id', () => {
    expect(blockingContractsOf(conflict()).map((c) => c.id)).toEqual(['c-1', 'c-2']);
    const sucio = new ApiRequestError(409, 'X', 'x', { contracts: [null, 3, { id: 'ok', status: 'Activo' }] });
    expect(blockingContractsOf(sucio).map((c) => c.id)).toEqual(['ok']);
  });

  it('sin contratos o con otro tipo de error devuelve vacío', () => {
    expect(blockingContractsOf(new Error('boom'))).toEqual([]);
    expect(blockingContractsOf(new ApiRequestError(500, 'X', 'x', { contracts: 'no' }))).toEqual([]);
    expect(blockingContractsOf(new ApiRequestError(500, 'X', 'x'))).toEqual([]);
  });
});

describe('BlockingContracts / DeleteBlockedNotice', () => {
  it('CP-1482 — enlaza cada contrato con su propiedad y estado', () => {
    renderEs(<BlockingContracts contracts={contracts} />);
    const first = screen.getByRole('link', { name: /Depto Centro · Borrador \(2026-01-01 → 2028-01-01\)/ });
    expect(first.getAttribute('href')).toBe('/es/contracts/c-1');
    expect(screen.getByRole('link', { name: 'Vencido' }).getAttribute('href')).toBe('/es/contracts/c-2');
  });

  it('sin contratos no dibuja nada', () => {
    const { container } = renderEs(<BlockingContracts contracts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('muestra el texto localizado del código junto a los enlaces', () => {
    renderEs(<DeleteBlockedNotice error={conflict()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('contratos abiertos (Activo, Vencido sin cerrar o Borrador)');
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('un error común se muestra como aviso, sin lista', () => {
    renderEs(<DeleteBlockedNotice error={new Error('boom')} fallback="No se pudo eliminar" />);
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo eliminar');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('BlockingItems (CP-1773)', () => {
  const blocked = (items: unknown) =>
    new ApiRequestError(409, 'PERSON_HAS_UNPAID_LIQUIDACIONES', 'No se puede eliminar', { items });

  it('lee lo que impide la baja y descarta lo que no tiene un enlace interno', () => {
    const err = blocked([
      { id: 'l-1', label: '2026-03 (Vencida)', href: '/liquidaciones/l-1' },
      { id: 'x', label: 'x', href: 'https://afuera' },
      null,
    ]);
    expect(blockingItemsOf(err).map((i) => i.id)).toEqual(['l-1']);
    expect(blockingItemsOf(new Error('boom'))).toEqual([]);
    expect(blockingItemsOf(new ApiRequestError(409, 'X', 'x', { items: 'no' }))).toEqual([]);
  });

  it('el aviso de la baja muestra el texto del código y un enlace por cada cosa', () => {
    renderEs(<DeleteBlockedNotice error={blocked([{ id: 'l-1', label: '2026-03 (Vencida)', href: '/liquidaciones/l-1' }])} />);
    expect(screen.getByRole('alert')).toHaveTextContent('liquidaciones impagas como inquilina');
    expect(screen.getByRole('link', { name: '2026-03 (Vencida)' }).getAttribute('href')).toBe('/es/liquidaciones/l-1');
  });

  it('sin nada que mostrar no dibuja la lista', () => {
    const { container } = renderEs(<BlockingItems items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
