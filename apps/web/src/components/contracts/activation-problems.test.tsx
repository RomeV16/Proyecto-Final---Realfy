// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { ApiRequestError } from '@/lib/api-client';
import { renderEs } from '../index-data/test-utils';
import { ActivationProblems, activationProblemsOf } from './activation-problems';

describe('activationProblemsOf', () => {
  it('devuelve la lista de motivos de un rechazo de activación', () => {
    const problems = [{ code: 'MISSING_INQUILINO' }];
    const err = new ApiRequestError(400, 'CONTRACT_NOT_ACTIVATABLE', 'x', { problems });
    expect(activationProblemsOf(err)).toEqual(problems);
  });

  it('devuelve lista vacía si el rechazo no trae motivos', () => {
    const err = new ApiRequestError(400, 'CONTRACT_NOT_ACTIVATABLE', 'x');
    expect(activationProblemsOf(err)).toEqual([]);
  });

  it('devuelve null para cualquier otro error', () => {
    expect(activationProblemsOf(new ApiRequestError(400, 'INVALID_TRANSITION', 'x'))).toBeNull();
    expect(activationProblemsOf(new Error('boom'))).toBeNull();
    expect(activationProblemsOf('texto')).toBeNull();
  });
});

describe('ActivationProblems', () => {
  it('traduce cada motivo conocido', () => {
    renderEs(
      <ActivationProblems
        problems={[
          { code: 'LESSOR_SHARES_INVALID' },
          { code: 'MISSING_INQUILINO' },
          { code: 'INVALID_DATES' },
        ]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('No se puede activar el contrato:');
    expect(screen.getByText(
        'Los locadores tienen que sumar exactamente 100 % del cobro en cada fecha del contrato.',
      )).toBeInTheDocument();
    expect(screen.getByText('Falta cargar al menos un inquilino.')).toBeInTheDocument();
    expect(
      screen.getByText('La fecha de fin tiene que ser posterior a la de inicio.'),
    ).toBeInTheDocument();
  });

  it('con una superposición muestra las fechas y enlaza al otro contrato', () => {
    renderEs(
      <ActivationProblems
        problems={[
          {
            code: 'OVERLAPPING_CONTRACT',
            contractId: 'c-9',
            startDate: '2026-01-15T00:00:00.000Z',
            endDate: '2027-01-15T00:00:00.000Z',
          },
        ]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/contrato de alquiler activo del/);
    expect(screen.getByRole('link', { name: 'Ver contrato' })).toHaveAttribute(
      'href',
      '/es/contracts/c-9',
    );
  });

  it('CP-3326 — la superposición dice hasta cuándo ocupa el otro, inclusive, y desde cuándo puede empezar este; sin fin, que hay que cerrarlo', () => {
    const { unmount } = renderEs(
      <ActivationProblems
        problems={[
          {
            code: 'OVERLAPPING_CONTRACT',
            contractId: 'c-9',
            startDate: '2026-01-15T00:00:00.000Z',
            endDate: '2027-12-31T00:00:00.000Z',
            occupiedUntil: '2027-12-31',
            availableFrom: '2028-01-01',
          },
        ]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/hasta el 31 de dic de 2027 inclusive: este puede empezar el 1 de ene de 2028/);
    unmount();
    renderEs(
      <ActivationProblems
        problems={[{ code: 'OVERLAPPING_CONTRACT', contractId: 'c-9', startDate: '2026-01-15T00:00:00.000Z', endDate: '2026-10-31T00:00:00.000Z', occupiedUntil: null, availableFrom: null }]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/sin fecha de fin: sigue sin cerrarse/);
  });

  it('una superposición sin id de contrato no muestra enlace', () => {
    renderEs(
      <ActivationProblems problems={[{ code: 'OVERLAPPING_CONTRACT' }]} />,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('un código desconocido o una lista vacía caen en el mensaje genérico', () => {
    const generic = 'El contrato no cumple las condiciones para activarse.';
    const { unmount } = renderEs(
      <ActivationProblems problems={[{ code: 'NUEVO_CODIGO' }]} />,
    );
    expect(screen.getByText(generic)).toBeInTheDocument();
    unmount();
    renderEs(<ActivationProblems problems={[]} />);
    expect(screen.getByText(generic)).toBeInTheDocument();
  });
});

describe('ActivationProblems con personas eliminadas (CP-1768)', () => {
  it('en la ficha cada motivo enlaza a la sección que lo corrige; fuera de ella, sin enlaces', () => {
    const problems = [
      { code: 'PARTY_INACTIVE', personIds: ['p-1'] },
      { code: 'LESSOR_INACTIVE', personIds: ['p-2'] },
    ];
    const { unmount } = renderEs(<ActivationProblems problems={problems} sectionLinks />);
    expect(screen.getByText(/Hay inquilinos o garantes eliminados/)).toBeInTheDocument();
    expect(screen.getByText(/Hay locadores vigentes o cobradores eliminados/)).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Ir a la sección' });
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['#contract-persons', '#contract-lessors']);
    unmount();
    renderEs(<ActivationProblems problems={problems} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
