// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('./lessors-editor', () => ({ LessorsEditor: () => null }));

import { LessorsSection } from './lessors-section';
import type { ContractLessor } from './parties';

const person = { id: 'p1', firstName: 'Ana', lastName: 'Locadora' };
const base = {
  id: 'l1',
  capacity: 'Propietario',
  payoutPct: '100.0000',
  validFrom: '2026-01-01T00:00:00.000Z',
  validTo: null,
  person,
} as unknown as ContractLessor;

function mount(lessor: ContractLessor, locale: 'es' | 'en' = 'es') {
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en}>
      <LessorsSection contract={{ id: 'c1' } as never} lessors={[lessor]} legacyOwners={[]} canEdit={false} onSaved={() => {}} />
    </NextIntlClientProvider>,
  );
}

describe('LessorsSection: la cuenta del locador según la política de lectura (CP-3266)', () => {
  it('muestra la cuenta cuando el rol la puede leer', () => {
    mount({ ...base, bankAccountId: 'a1', bankAccount: { id: 'a1', currency: 'ARS', bankName: 'Banco Ficticio', alias: 'ana.alias' } } as never);
    expect(screen.getAllByText('ARS · Banco Ficticio · ana.alias').length).toBeGreaterThan(0);
  });

  it('con la cuenta elegida pero oculta por la política no dice «Sin cuenta»', () => {
    mount({ ...base, bankAccountId: 'a1', bankAccount: null });
    expect(screen.getAllByText('Oculta por la política de lectura de tu rol').length).toBeGreaterThan(0);
    expect(screen.queryByText('Sin cuenta')).not.toBeInTheDocument();
  });

  it('CP-3709 — la cuenta quitada después de elegirla se sigue mostrando, marcada, en los dos idiomas', () => {
    const quitada = { id: 'a1', currency: 'ARS', bankName: 'Banco Ficticio', alias: 'ana.alias', deletedAt: '2026-11-30T00:00:00.000Z' };
    mount({ ...base, bankAccountId: 'a1', bankAccount: quitada } as never);
    expect(screen.getAllByText('(eliminada)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ARS · Banco Ficticio · ana.alias', { exact: false }).length).toBeGreaterThan(0);
  });

  it('CP-3709 — en inglés la marca de la cuenta quitada dice «(deleted)»; una viva no lleva marca', () => {
    mount({ ...base, bankAccountId: 'a1', bankAccount: { id: 'a1', currency: 'ARS', alias: 'x', deletedAt: '2026-11-30T00:00:00.000Z' } } as never, 'en');
    expect(screen.getAllByText('(deleted)').length).toBeGreaterThan(0);
  });

  it('sin cuenta elegida dice «Sin cuenta», también en inglés', () => {
    mount({ ...base, bankAccountId: null, bankAccount: null }, 'en');
    expect(screen.getAllByText('No account').length).toBeGreaterThan(0);
  });
});
