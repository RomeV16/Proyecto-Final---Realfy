import { isAllowedLink, isSafeMailto } from './pdf-links';

describe('CP-3976 — direcciones admitidas en un enlace de un PDF', () => {
  it.each([
    'mailto:a@b.example',
    'MAILTO:a@b.example',
    'mailto:a@b.example?subject=Consulta',
    'mailto:a@b.example?subject=Hola%20mundo&body=Texto&cc=c@d.example&bcc=e@f.example',
    'mailto:a@b.example?SUBJECT=x',
    'mailto:?subject=x',
    'mailto:a@b.example,c%2Bd@e.example',
  ])('%s es un mailto seguro', (uri) => {
    expect(isSafeMailto(uri)).toBe(true);
  });

  it.each([
    'mailto:a@b.example?attach=/etc/passwd',
    'mailto:a@b.example?attachment=C:/x',
    'mailto:a@b.example?subject=x&attach=y',
    'mailto:a@b.example?%61ttach=y',
    'mailto:a@b.example?subject=x%0d%0abcc=otro@b.example',
    'mailto:a@b.example?subject=x%0Abcc=otro@b.example',
    'mailto:a@b.example?body=a\nb',
    'mailto:a@b.example\r\n',
    'mailto:a@b.example?%zz=1',
    'mailto:"--foo"@x',
    'mailto:--foo@b.example,"x y"@z',
    'mailto:a b@c.example',
    'mailto:a@b.example;c@d.example',
    'mailto:a@b.example?subject=x;bcc=y',
    'https://example.com',
    'file:///C:/x',
    'javascript:alert(1)',
  ])('%j no es un mailto seguro', (uri) => {
    expect(isSafeMailto(uri)).toBe(false);
  });

  it('un enlace se admite según las reglas del propósito: web (con o sin espacios al principio) si admite web, mailto solo si lo pide expresamente', () => {
    expect(isAllowedLink('  HTTP://example.com', { allowWebLinks: true })).toBe(true);
    expect(isAllowedLink('ftp://example.com', { allowWebLinks: true })).toBe(false);
    expect(isAllowedLink('https://example.com', { allowWebLinks: true })).toBe(true);
    expect(isAllowedLink('https://example.com', { allowWebLinks: false })).toBe(false);
    expect(isAllowedLink('mailto:a@b.example', { allowWebLinks: true })).toBe(false);
    expect(isAllowedLink('mailto:a@b.example', { allowWebLinks: true, allowMailto: true })).toBe(true);
    expect(isAllowedLink('mailto:a@b.example', { allowWebLinks: false, allowMailto: true })).toBe(true);
    expect(isAllowedLink('mailto:a@b.example?attach=x', { allowWebLinks: true, allowMailto: true })).toBe(false);
    expect(isAllowedLink('file:///x', { allowWebLinks: true, allowMailto: true })).toBe(false);
  });
});
