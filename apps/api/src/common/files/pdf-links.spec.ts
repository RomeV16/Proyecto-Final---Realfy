import { isAllowedLink, isSafeMailto, isWebLink } from './pdf-links';

describe('CP-3976 — direcciones admitidas en un enlace de un PDF', () => {
  it('http y https son enlaces web, con o sin espacios al principio; mailto y lo demás no', () => {
    expect(isWebLink('https://www.example.com/boleta')).toBe(true);
    expect(isWebLink('  HTTP://example.com')).toBe(true);
    expect(isWebLink('mailto:a@b.example')).toBe(false);
    expect(isWebLink('ftp://example.com')).toBe(false);
  });

  it.each([
    'mailto:a@b.example',
    'MAILTO:a@b.example',
    'mailto:a@b.example?subject=Consulta',
    'mailto:a@b.example?subject=Hola%20mundo&body=Texto&cc=c@d.example&bcc=e@f.example',
    'mailto:a@b.example?SUBJECT=x',
    'mailto:?subject=x',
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
    'https://example.com',
    'file:///C:/x',
    'javascript:alert(1)',
  ])('%j no es un mailto seguro', (uri) => {
    expect(isSafeMailto(uri)).toBe(false);
  });

  it('un enlace se admite según las reglas del propósito: web si admite web, mailto solo si lo pide expresamente', () => {
    expect(isAllowedLink('https://example.com', { allowWebLinks: true })).toBe(true);
    expect(isAllowedLink('https://example.com', { allowWebLinks: false })).toBe(false);
    expect(isAllowedLink('mailto:a@b.example', { allowWebLinks: true })).toBe(false);
    expect(isAllowedLink('mailto:a@b.example', { allowWebLinks: true, allowMailto: true })).toBe(true);
    expect(isAllowedLink('mailto:a@b.example', { allowWebLinks: false, allowMailto: true })).toBe(true);
    expect(isAllowedLink('mailto:a@b.example?attach=x', { allowWebLinks: true, allowMailto: true })).toBe(false);
    expect(isAllowedLink('file:///x', { allowWebLinks: true, allowMailto: true })).toBe(false);
  });
});
