import { describe, expect, it } from 'vitest';
import es from '@/i18n/messages/es.json';
import en from '@/i18n/messages/en.json';
import { SEGMENT_KEYS } from './segment-labels';

function at(tree: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
}

describe('CP-1555: las migas de navegación usan los rótulos del menú', () => {
  for (const [locale, messages] of [['es', es], ['en', en]] as const) {
    it(`${locale}: cada segmento apunta a un texto que existe`, () => {
      const missing = Object.entries(SEGMENT_KEYS)
        .filter(([, key]) => typeof at(messages, `nav.${key}`) !== 'string')
        .map(([segment, key]) => `${segment} → nav.${key}`);
      expect(missing).toEqual([]);
    });
  }

  it('las pantallas que están en el menú se llaman igual en la miga', () => {
    expect(at(en, `nav.${SEGMENT_KEYS.locadores}`)).toBe(at(en, 'nav.owners'));
    expect(at(es, `nav.${SEGMENT_KEYS.pipeline}`)).toBe('Embudo');
    expect(at(es, `nav.${SEGMENT_KEYS.leads}`)).toBe('Interesados');
    expect(at(en, `nav.${SEGMENT_KEYS['estados-de-cuenta']}`)).toBe('Lessor statements');
  });
});
