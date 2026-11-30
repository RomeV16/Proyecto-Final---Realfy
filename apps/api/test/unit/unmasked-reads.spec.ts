import { discoverRoutes } from '../helpers/route-sweep';

/**
 * Una ruta con `@UnmaskedReads` entrega documentos o cuentas de personas sin el enmascarado por defecto: quién los ve
 * lo tiene que decidir otro recurso de la política de lectura (`@ReadResource`), o la ruta tiene que declarar con
 * `@NotPersonData` que esos datos no son de una persona (DEF-590, CP-3267, CP-3268).
 */
describe('rutas con @UnmaskedReads', () => {
  const routes = discoverRoutes();

  it('CP-3267 — toda ruta con @UnmaskedReads tiene un @ReadResource o declara que su dato no es de una persona', () => {
    const ungoverned = routes
      .filter((r) => r.unmaskedReason && !r.readResource && !r.notPersonData)
      .map((r) => `${r.method} ${r.path}`);
    expect(ungoverned).toEqual([]);
    expect(routes.filter((r) => r.unmaskedReason).length).toBeGreaterThan(0);
  });

  it('CP-3268 — lo fiscal (comprobantes, emisores, intentos de emisión, Libro IVA, panel fiscal) se rige por invoices', () => {
    const fiscal = routes.filter((r) =>
      /^\/api\/(invoices\/(issuers|libro-iva|emission-attempts|pending|emit|preview|pdv|:id)|invoices$|dashboard\/fiscal|payments\/:id\/invoices|owner-statements\/:id\/invoices|persons\/:id\/invoicing-)/.test(r.path),
    );
    expect(fiscal.length).toBeGreaterThan(15);
    const off = fiscal.filter((r) => r.readResource !== 'invoices' || !r.unmaskedReason).map((r) => `${r.method} ${r.path}`);
    expect(off).toEqual([]);
  });
});
