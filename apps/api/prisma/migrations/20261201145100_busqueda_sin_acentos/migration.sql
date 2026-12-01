-- Búsqueda sin acentos de personas y propiedades.
--
-- `searchText` guarda el nombre (o la dirección) sin acentos, en minúsculas y con los espacios simplificados, para que
-- «Gomez» encuentre a «Gómez» y «nunez» a «Núñez». Lo mantiene un disparador, así que ninguna escritura (la API, una
-- importación, SQL a mano) lo deja desactualizado. No lleva DNI, CUIT ni CBU: la búsqueda por documento sigue por su
-- camino.
--
-- La función es propia e IMMUTABLE y no necesita ninguna extensión: traduce las mayúsculas acentuadas antes de pasar a
-- minúsculas, así no depende del `LC_CTYPE` de la base.

CREATE FUNCTION realfy_normalize_search(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(lower(translate(coalesce(t, ''),
    'ÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇáàäâãéèëêíìïîóòöôõúùüûñç',
    'AAAAAEEEEIIIIOOOOOUUUUNCaaaaaeeeeiiiiooooouuuunc')), '\s+', ' ', 'g'))
$$;

-- AlterTable
ALTER TABLE "persons" ADD COLUMN     "searchText" TEXT;

-- AlterTable
ALTER TABLE "properties" ADD COLUMN     "searchText" TEXT;

CREATE FUNCTION realfy_person_search_text() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchText" := realfy_normalize_search(NEW."firstName" || ' ' || NEW."lastName");
  RETURN NEW;
END $$;

CREATE FUNCTION realfy_property_search_text() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchText" := realfy_normalize_search(
    concat_ws(' ', NEW."title", NEW."street", NEW."number", NEW."city"));
  RETURN NEW;
END $$;

CREATE TRIGGER "persons_search_text" BEFORE INSERT OR UPDATE OF "firstName", "lastName" ON "persons"
  FOR EACH ROW EXECUTE FUNCTION realfy_person_search_text();

CREATE TRIGGER "properties_search_text" BEFORE INSERT OR UPDATE OF "title", "street", "number", "city" ON "properties"
  FOR EACH ROW EXECUTE FUNCTION realfy_property_search_text();

-- Relleno de las filas existentes (incluidas las eliminadas, que se buscan en su vista).
UPDATE "persons" SET "searchText" = realfy_normalize_search("firstName" || ' ' || "lastName");
UPDATE "properties" SET "searchText" = realfy_normalize_search(concat_ws(' ', "title", "street", "number", "city"));
