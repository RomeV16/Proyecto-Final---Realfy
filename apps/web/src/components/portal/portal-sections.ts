/** Quién ve qué: el portal de cada rol sale de `access` (`GET /portal/me`), no de lo que la persona recuerde. */
export function portalSections(
  access: { inquilino?: boolean; titular?: boolean } | undefined,
  pathname: string,
): { showOwner: boolean; switcher: boolean } {
  // Mientras no se sabe (o si falla la consulta) se muestra el menú de siempre.
  const tenant = access?.inquilino !== false;
  const owner = access?.titular === true;
  // Quien tiene los dos portales elige; quien solo es titular está siempre en el suyo.
  return { showOwner: owner && (!tenant || pathname.startsWith('/portal/titular')), switcher: owner && tenant };
}
