#!/usr/bin/env bash
# Ensayo de migraciones sobre datos sintéticos con forma real.
#
#   DATABASE_URL=postgresql://... scripts/migration-rehearsal.sh <base-ref>
#   DATABASE_URL=postgresql://.../postgres REHEARSAL_DB=realfy_ensayo_<algo> \
#     scripts/migration-rehearsal.sh --despliegue <commit que corre hoy en el ambiente>
#
# Requisitos: una copia del repositorio con git (no una copia de `git archive`), las dependencias
# instaladas (`pnpm install --frozen-lockfile`, que deja apps/api/node_modules/.bin/prisma) y psql.
#
# - Sin opciones (la integración continua) compara contra <base-ref> y, si el árbol no agrega
#   migraciones, lo dice y termina bien: no hay nada que ensayar.
# - `--despliegue`: el ensayo de un despliegue. <base-ref> es el commit que HOY corre en el
#   ambiente (no origin/main: después de integrar, main ya es el commit a desplegar). Si el árbol no
#   agrega migraciones respecto de esa base, o la base tiene migraciones que el árbol no tiene, falla
#   (código 3) con un mensaje: casi siempre es una base equivocada.
# - `REHEARSAL_DB=<nombre>`: el script crea esa base en el servidor de DATABASE_URL (que entonces
#   apunta a cualquier base existente del servidor, por ejemplo `postgres`), corre el ensayo en ella y
#   la borra al terminar (`KEEP_REHEARSAL_DB=1` la conserva). Sirve para no chocar con otros ensayos
#   en una máquina compartida. Sin ella, DATABASE_URL tiene que apuntar a una base vacía.
#
# 1. Aplica sobre la base (vacía) las migraciones hasta el esquema para el que
#    está escrita la semilla: la carpeta que declara la línea
#    `-- esquema: <carpeta>` de seed.sql (el "ancla"). Sin ancla, aplica las
#    migraciones que ya existen en <base-ref>.
# 2. Carga apps/api/test/migration-data/seed.sql, escrito contra ese esquema (y, después de aplicar las
#    migraciones hasta su propia ancla, cada seed-*.sql: datos de tablas que nacen después).
# 3. Aplica TODAS las migraciones del árbol actual (prisma migrate deploy).
# 4. Corre cada archivo de apps/api/test/migration-data/checks/*.sql. Cada uno
#    devuelve filas SOLO si algo salió mal; cualquier fila hace fallar el ensayo.
#    Una verificación cuya primera línea es `-- migracion: <carpeta>` solo corre
#    si esa migración es nueva respecto de <base-ref>: el backfill de una
#    migración ya aplicada en la base corrió sobre una base vacía y no tiene
#    nada que verificar.
#
# Una migración con backfill puede aplicar sin error y aun así dejar los datos
# mal; las bases vacías de "Migrations from scratch" no lo detectan.
#
# El ancla evita que la semilla quede vieja: una migración que agrega una
# columna obligatoria no obliga a reescribir la semilla, porque se aplica
# después de cargarla, igual que en una base con datos reales. Cuando la semilla
# necesite datos de una tabla nueva, se la reescribe contra un esquema más
# reciente y se mueve el ancla.
set -euo pipefail

DEPLOY=0
if [ "${1:-}" = "--despliegue" ]; then
  DEPLOY=1
  shift
fi
BASE_REF=${1:?uso: migration-rehearsal.sh [--despliegue] <base-ref>}
: "${DATABASE_URL:?DATABASE_URL debe apuntar a una base vacía (o, con REHEARSAL_DB, a una base cualquiera del servidor)}"

if ! ROOT=$(git rev-parse --show-toplevel 2>/dev/null); then
  echo "Hay que correrlo dentro de una copia del repositorio con git (una copia de git archive no sirve)." >&2
  exit 2
fi
API="$ROOT/apps/api"
DATA="$API/test/migration-data"
PRISMA="$API/node_modules/.bin/prisma"
if [ ! -x "$PRISMA" ]; then
  echo "Faltan las dependencias: corré 'pnpm install --frozen-lockfile' en la raíz del repositorio ($PRISMA no existe)." >&2
  exit 2
fi
command -v psql >/dev/null || { echo "Falta psql (el cliente de PostgreSQL)." >&2; exit 2; }

TMP=$(mktemp -d)
CREATED_DB=""
cleanup() {
  rm -rf "$TMP"
  if [ -n "$CREATED_DB" ] && [ "${KEEP_REHEARSAL_DB:-0}" != "1" ]; then
    psql "$SERVER_URL" -v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS \"$CREATED_DB\"" >/dev/null || echo "No se pudo borrar la base $CREATED_DB: borrala a mano." >&2
  fi
}
trap cleanup EXIT

if [ -n "${REHEARSAL_DB:-}" ]; then
  if ! [[ "$REHEARSAL_DB" =~ ^[a-z_][a-z0-9_]*$ ]]; then
    echo "REHEARSAL_DB solo admite minúsculas, dígitos y guion bajo: $REHEARSAL_DB" >&2
    exit 2
  fi
  SERVER_URL=$DATABASE_URL
  URL_BASE=${SERVER_URL%%\?*}
  URL_QUERY=""
  if [[ "$SERVER_URL" == *\?* ]]; then URL_QUERY="?${SERVER_URL#*\?}"; fi
  DATABASE_URL="${URL_BASE%/*}/$REHEARSAL_DB$URL_QUERY"
  export DATABASE_URL
  if ! psql "$SERVER_URL" -v ON_ERROR_STOP=1 -qc "CREATE DATABASE \"$REHEARSAL_DB\"" >/dev/null; then
    echo "No se pudo crear la base $REHEARSAL_DB (¿ya existe? Puede ser el ensayo de otra persona: elegí otro nombre)." >&2
    exit 2
  fi
  CREATED_DB=$REHEARSAL_DB
  echo "== Base de ensayo: $REHEARSAL_DB (se borra al terminar)"
fi

# prisma y psql no entienden el parámetro ?schema= igual; psql recibe la URL tal cual.
PSQL=(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q)

TABLES=$("${PSQL[@]}" -At -c "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')")
if [ "$TABLES" != "0" ]; then
  echo "La base de DATABASE_URL no está vacía ($TABLES tablas): el ensayo necesita una base nueva (¿la está usando otro ensayo?)." >&2
  exit 2
fi

if ! git rev-parse --verify --quiet "$BASE_REF^{commit}" >/dev/null; then
  echo "No existe la referencia base: $BASE_REF" >&2
  exit 2
fi

# Esquema y migraciones tal como estaban en la base, sin tocar el árbol de trabajo.
git archive "$BASE_REF" apps/api/prisma | tar -x -C "$TMP"
BASE_SCHEMA="$TMP/apps/api/prisma/schema.prisma"
migrations_in() { find "$1" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | LC_ALL=C sort; }
migrations_in "$TMP/apps/api/prisma/migrations" >"$TMP/base.txt"
migrations_in "$API/prisma/migrations" >"$TMP/head.txt"
BASE_COUNT=$(wc -l <"$TMP/base.txt")
HEAD_COUNT=$(wc -l <"$TMP/head.txt")
NEW=$(LC_ALL=C comm -13 "$TMP/base.txt" "$TMP/head.txt")
MISSING=$(LC_ALL=C comm -23 "$TMP/base.txt" "$TMP/head.txt")
echo "== Base $BASE_REF ($(git rev-parse --short "$BASE_REF^{commit}")): $BASE_COUNT migraciones; árbol actual ($(git rev-parse --short HEAD)): $HEAD_COUNT"

if [ "$DEPLOY" -eq 1 ] && [ -n "$MISSING" ]; then
  echo "ERROR: la base $BASE_REF tiene migraciones que el árbol actual no tiene:" >&2
  echo "$MISSING" | sed 's/^/    /' >&2
  echo "La base tiene que ser un commit ANTERIOR al que se despliega: el que corre hoy en el ambiente." >&2
  exit 3
fi
if [ -z "$NEW" ]; then
  if [ "$DEPLOY" -eq 1 ]; then
    echo "ERROR: NO SE ENSAYÓ NADA. El árbol actual no agrega migraciones respecto de $BASE_REF." >&2
    echo "Para un despliegue la base es el commit que HOY corre en el ambiente (no origin/main, que después de integrar" >&2
    echo "ya es el commit a desplegar). Si ese commit de verdad tiene las mismas migraciones, el despliegue no trae" >&2
    echo "migraciones y este ensayo no hace falta." >&2
    exit 3
  fi
  echo "NO SE ENSAYÓ NADA: el árbol actual no agrega migraciones respecto de $BASE_REF."
  exit 0
fi
echo "== Migraciones nuevas respecto de la base:"
echo "$NEW" | sed 's/^/    /'

ANCHOR=$(sed -n 's/^-- esquema: *//p' "$DATA/seed.sql" | head -n 1)
if [ -n "$ANCHOR" ]; then
  if [ ! -d "$API/prisma/migrations/$ANCHOR" ]; then
    echo "La semilla declara el esquema $ANCHOR, que no existe en prisma/migrations" >&2
    exit 2
  fi
  # Copia de las migraciones del árbol actual, cortada en el ancla.
  mkdir -p "$TMP/ancla"
  cp -r "$API/prisma/." "$TMP/ancla/"
  for dir in "$TMP/ancla/migrations"/*/; do
    name=$(basename "$dir")
    if [[ "$name" > "$ANCHOR" ]]; then rm -rf "$dir"; fi
  done
  echo "== 1/4 Migraciones hasta el esquema de la semilla ($ANCHOR)"
  "$PRISMA" migrate deploy --schema "$TMP/ancla/schema.prisma" >"$TMP/deploy-base.log" 2>&1 || { cat "$TMP/deploy-base.log"; exit 1; }
else
  echo "== 1/4 Migraciones de la base"
  "$PRISMA" migrate deploy --schema "$BASE_SCHEMA" >"$TMP/deploy-base.log" 2>&1 || { cat "$TMP/deploy-base.log"; exit 1; }
fi

echo "== 2/4 Datos sintéticos"
"${PSQL[@]}" -f "$DATA/seed.sql"

# Semillas posteriores (seed-*.sql): datos de tablas que nacen después del esquema de seed.sql. Cada una declara
# su propia ancla; se aplican las migraciones hasta ella y se cargan los datos antes de seguir.
for extra in "$DATA"/seed-*.sql; do
  [ -e "$extra" ] || continue
  EXTRA_ANCHOR=$(sed -n 's/^-- esquema: *//p' "$extra" | head -n 1)
  if [ -z "$EXTRA_ANCHOR" ] || [ ! -d "$API/prisma/migrations/$EXTRA_ANCHOR" ]; then
    echo "$(basename "$extra") no declara un esquema válido (-- esquema: <carpeta>)" >&2
    exit 2
  fi
  echo "== 2b/4 Datos de $(basename "$extra") (migraciones hasta $EXTRA_ANCHOR)"
  rm -rf "$TMP/ancla-extra"
  mkdir -p "$TMP/ancla-extra"
  cp -r "$API/prisma/." "$TMP/ancla-extra/"
  for dir in "$TMP/ancla-extra/migrations"/*/; do
    name=$(basename "$dir")
    if [[ "$name" > "$EXTRA_ANCHOR" ]]; then rm -rf "$dir"; fi
  done
  "$PRISMA" migrate deploy --schema "$TMP/ancla-extra/schema.prisma" >"$TMP/deploy-extra.log" 2>&1 || { cat "$TMP/deploy-extra.log"; exit 1; }
  "${PSQL[@]}" -f "$extra"
done

# Los datos sintéticos nunca se cifraron (no hay clave ni API en el ensayo): la migración del retiro del texto en claro,
# que en un despliegue se niega a correr con texto sin cifrar, conserva ese texto en esta base de ensayo (lo pide la tabla marcadora).
"${PSQL[@]}" -c 'CREATE TABLE realfy_ensayo_conservar_texto (nota text)'

echo "== 3/4 Migraciones posteriores sobre esos datos"
"$PRISMA" migrate deploy --schema "$API/prisma/schema.prisma" >"$TMP/deploy-head.log" 2>&1 || { cat "$TMP/deploy-head.log"; exit 1; }
tail -n 3 "$TMP/deploy-head.log"

echo "== 4/4 Verificaciones"
FAILED=0
shopt -s nullglob
CHECKS=("$DATA"/checks/*.sql)
if [ "${#CHECKS[@]}" -eq 0 ]; then
  echo "No hay verificaciones en $DATA/checks" >&2
  exit 2
fi
for check in "${CHECKS[@]}"; do
  name=$(basename "$check")
  target=$(sed -n '1s/^-- migracion: *//p' "$check")
  if [ -n "$target" ] && [ -n "$ANCHOR" ] && ! [[ "$target" > "$ANCHOR" ]]; then
    echo "omite $name (la migración $target es anterior al esquema de la semilla)"
    continue
  elif [ -n "$target" ] && [ ! -d "$TMP/apps/api/prisma/migrations/$target" ] \
     && [ -d "$API/prisma/migrations/$target" ]; then
    : # migración nueva: se verifica
  elif [ -n "$target" ]; then
    echo "omite $name (la migración $target no es nueva)"
    continue
  fi
  rows=$("${PSQL[@]}" -At -F ' | ' -f "$check")
  if [ -n "$rows" ]; then
    echo "FALLA $name"
    echo "$rows" | sed 's/^/    /'
    FAILED=1
  else
    echo "ok    $name"
  fi
done

if [ "$FAILED" -ne 0 ]; then
  echo "El ensayo de migraciones falló." >&2
  exit 1
fi
echo "El ensayo de migraciones pasó (${#CHECKS[@]} verificaciones)."
