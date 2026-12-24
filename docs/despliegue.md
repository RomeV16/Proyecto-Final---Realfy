# Guía de despliegue

Realfy se despliega como dos servicios independientes, la API y la aplicación
web, apoyados en una base PostgreSQL y en un almacenamiento de objetos compatible
con S3. El ambiente de referencia es Railway y lo que sigue está escrito para ese
proveedor, aunque el diseño no depende de él: cada servicio se construye con un
`Dockerfile` propio en la raíz del repositorio y corre en cualquier plataforma que
levante una imagen.

Este documento reemplaza a los dos archivos de despliegue anteriores, que se
contradecían entre sí en el punto de salud de la API, en la lista de variables y
en el nombre del repositorio.

## Panorama

| Componente | Qué es | Cómo se construye |
|---|---|---|
| `api` | Backend NestJS. Expone todo bajo el prefijo `/api`. | `Dockerfile.api`, configurado por `apps/api/railway.json` |
| `web` | Frontend Next.js con salida `standalone`. | `Dockerfile.web`, configurado por `apps/web/railway.json` |
| `db` | PostgreSQL 16. Base única para todas las inmobiliarias. | Servicio de base de datos del proveedor |
| `storage` | Almacenamiento de objetos compatible con S3: fotos de propiedades, documentos de personas, adjuntos de reclamos y, los anteriores al almacén cifrado, PDF de boletas y Libro IVA. | MinIO como servicio del mismo proyecto (ver «Almacenamiento (MinIO)») |

Los dos servicios de aplicación se construyen desde la raíz del mismo repositorio;
lo que los distingue es el archivo de configuración que cada uno tiene asignado. En
Railway eso se define en los ajustes del servicio, indicando la raíz del
repositorio como directorio de trabajo y `apps/api/railway.json` o
`apps/web/railway.json` como archivo de configuración.

## Ambientes

El proyecto de Railway, `realfy-tesis-demo`, tiene dos ambientes (`environment`)
con los mismos cuatro servicios (`web`, `api`, `db` y `storage`) y la misma
configuración, pero sin nada en común en datos ni en secretos:

| Ambiente | Para qué | Datos |
|---|---|---|
| `production` | Demostración de la defensa | Solo sintéticos |
| `piloto` | Uso real en la inmobiliaria piloto | Reales; base, almacenamiento, API y web aislados |

El ambiente `piloto` tiene sus propios secretos: contraseña de la base,
contraseña del almacenamiento, `JWT_SECRET`, `ARCA_MASTER_KEY` y la clave maestra
de datos (`DATA_MASTER_KEY_V<n>`). Ninguno se comparte con `production`.

### Dominio `realfy.app`

Desde el 3 de noviembre de 2026 el producto tiene dominio propio. El ambiente
`piloto` es el producto y `production` es la demostración:

| Dirección | Servicio | Ambiente |
|---|---|---|
| `app.realfy.app` | `web` | `piloto` |
| `api.realfy.app` | `api` | `piloto` |
| `demo.realfy.app` | `web` | `production` (demostración, datos sintéticos) |
| `api.demo.realfy.app` | `api` | `production` |
| `<slug>.sitios.realfy.app` | `web` (micrositio de cada inmobiliaria, un nivel) | `piloto` |
| `realfy.app` y `www.realfy.app` | Redirección permanente a `app.realfy.app` | Cloudflare |

El DNS está en Cloudflare (plan gratuito, con los registros de los servicios de
Railway sin proxy y un registro DMARC propio), y el registro del dominio sigue en el
proveedor donde se compró, con los servidores de nombres apuntando a Cloudflare.
Las variables que dependen de la dirección se fijaron por ambiente:
`WEB_BASE_URL` y `CORS_ORIGINS` en la API, con la dirección nueva y la anterior
mientras dura la transición, y `MICROSITE_BASE_DOMAIN=sitios.realfy.app` en la web de
`piloto`. El correo sale desde el dominio verificado en Resend (ver más abajo).
Detalles que conviene saber: el certificado de cada dirección lo emite el proveedor de
alojamiento después de que el DNS propaga, y los resolvedores de una zona nueva pueden
fallar a ratos por la caché negativa del DNS; mientras tanto, un script puede apuntar a
la dirección propia del servicio. Los identificadores de los recursos y los secretos no
figuran en este repositorio.

Las variables de este proyecto son valores literales, no referencias entre
servicios. Por eso, cuando un ambiente se duplica, toda variable que apunte al
dominio de otro ambiente (`CORS_ORIGINS`, `NEXT_PUBLIC_API_URL`,
`API_PROXY_TARGET`, `S3_ENDPOINT`) sigue apuntando al ambiente de origen hasta
que se la sobrescribe a mano. Es el error más fácil de cometer al crear un
ambiente: el piloto parecería andar, pero hablaría con la API o el
almacenamiento de la demostración. Después de duplicar hay que revisar una por
una las variables de cada servicio.

## Requisitos previos

Una cuenta en el proveedor con su línea de comandos instalada (los despliegues se
hacen con `railway up`, ver «Despliegue controlado») y una base PostgreSQL 16. La
API no necesita ningún servicio de cola ni de caché.

Antes de desplegar una versión que guarda fotos de reclamos en el almacén cifrado, el
ambiente tiene que tener el bucket privado (`S3_PRIVATE_BUCKET`, creado y sin política
anónima) y la clave maestra de datos configurados en la API. Sin ese par, todo alta de
reclamo o comentario con foto, del personal o del portal, falla (503 o 500), cuando antes
funcionaba. Se comprueba con `/health` (la clave maestra lista) y con una foto de prueba
en el ambiente antes de abrirlo a los usuarios.

## Base de datos y migraciones

La base se provisiona como servicio administrado y expone su cadena de conexión,
que se referencia desde el servicio `api` en la variable `DATABASE_URL`.

Las migraciones no se aplican a mano. El comando de arranque del servicio `api`
es, tal como está en `apps/api/railway.json`:

```
pnpm --filter @realfy/api exec prisma migrate deploy && node apps/api/dist/main.js
```

Cada despliegue aplica las migraciones pendientes antes de levantar el servidor. El `Dockerfile.api` tiene su propia versión equivalente del mismo
comando, que es la que corre si la imagen se levanta por fuera del proveedor.

Esto tiene una consecuencia operativa: si una migración
falla, Prisma la registra como fallida y se niega a aplicar cualquier migración
posterior, con lo cual el despliegue queda trabado hasta que se resuelva a mano
contra la base. Por eso la integración continua aplica todas las migraciones
sobre una base vacía en cada cambio (ver `docs/pruebas.md`): es la verificación
que evita llegar a producción con una migración inválida.

**Migración que se niega a correr.** `retira_urls_de_archivos` (S9, la limpieza de los archivos anteriores al almacén cifrado)
quita las columnas con direcciones y claves del almacenamiento anterior. Si quedó una fila con dirección anterior y sin
archivo cifrado listo, aborta con un `RAISE EXCEPTION` que dice cuántas filas de cada tabla siguen sin migrar y se
deshace entera: la base queda intacta, **pero Prisma deja la migración registrada como fallida (P3009)** y todo
`prisma migrate deploy` posterior, también el de la imagen anterior, se niega mientras no se resuelva. Como el
`startCommand` corre `migrate deploy` antes de la API, volver a la imagen anterior sin resolverlo la deja en bucle de
reinicios. Por eso:

1. **Antes de desplegar**, correr en solo lectura contra la base del ambiente la consulta de la guarda
   (`apps/api/prisma/pre-deploy/archivos-anteriores-pendientes.sql`, por ejemplo `psql "$DATABASE_URL" -f apps/api/prisma/pre-deploy/archivos-anteriores-pendientes.sql`): tiene que dar cero filas. Es la misma
   consulta que usa la migración; el «pendientes 0» de `ops:migrate-files --dry-run` no es equivalente.
2. Si igual se negó: **primero** `prisma migrate resolve --rolled-back 20261203061500_retira_urls_de_archivos` con la `DATABASE_URL` del ambiente, recién
   después volver a la versión anterior, completar `ops:migrate-files --apply` (S8), repetir la consulta y desplegar
   de nuevo (orden completo en `operacion-piloto.md`, «Archivos anteriores al almacén cifrado»).

Desplegar S9 antes de S8 no cambia la base, pero deja el despliegue trabado hasta el `migrate resolve`.

**Retiro del rol único y de las invitaciones viejas (U3).** `20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas`
quita `users.role`, su disparador (`users_sync_roles`), las funciones de la sincronización y las tablas `user_invitations` y
`portal_invitations`. Tiene la misma guarda que S9 (se niega y no cambia nada si perdería información) y el mismo riesgo: queda
registrada como fallida (P3009) y traba el arranque. Por eso:

1. **El día del despliegue, antes:** copia cifrada de la base y, aparte, `pg_dump -t user_invitations -t portal_invitations`
   (la migración borra quién invitó a quién y cuándo se aceptó; las invitaciones vigentes ya viven en `access_links`).
2. **Antes de desplegar**, correr en solo lectura contra piloto y demo la consulta de la guarda
   (`psql "$DATABASE_URL" -f apps/api/prisma/pre-deploy/retiro-rol-unico.sql`): tiene que dar cero filas. Es la misma consulta
   que usa la migración (la prueba CP-4856 compara el texto). Si da filas: reinvitar o revocar las invitaciones y completar
   `roles` de los usuarios que figuren, y repetir.
3. **Si igual se negó**: `prisma migrate resolve --rolled-back 20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas`
   con la `DATABASE_URL` del ambiente, corregir lo que dijo el mensaje y desplegar de nuevo.
4. **Volver a la imagen anterior después de aplicada.** Con la migración aplicada la imagen anterior se rompe al listar
   interesados y usuarios asignables (leen `users.role`), al eliminar o restaurar una persona (leen `portal_invitations`) y en el
   borrado por la Ley 25.326. No hay que restaurar la copia (se perdería lo que el piloto escribió desde el despliegue): alcanza el
   SQL compensatorio siguiente, que devuelve `users.role` calculado desde `roles`, el disparador y las dos tablas vacías, y borra
   el registro de la migración en `_prisma_migrations` para que al volver a desplegar la versión nueva corra de nuevo con su guarda.
   Se corre con la API detenida, en una sola transacción: `psql -1 -v ON_ERROR_STOP=1 -f apps/api/prisma/compensacion/retiro-rol-unico.sql "$DATABASE_URL"`.
   Está probado contra la base migrada (CP-4857) y su texto es el del archivo. Las filas de invitación no vuelven: si hacen falta,
   se restauran del `pg_dump` del paso 1. El `migrate deploy` de la imagen anterior no se queja de migraciones aplicadas que
   no conoce.

```sql
-- Vuelta atrás de la migración `20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas`: deja la base con la forma que
-- espera la imagen anterior (`users.role` y su disparador, `user_invitations` y `portal_invitations`) sin perder lo escrito desde
-- el despliegue. Se corre en una sola transacción (`psql -1 -v ON_ERROR_STOP=1 -f retiro-rol-unico.sql "$DATABASE_URL"`), con la
-- API detenida o ya desplegada la imagen anterior.
--
-- Lo que NO vuelve: las filas de las dos tablas de invitación (la migración las borró; las vigentes ya estaban en `access_links`).
-- Quedan vacías, que es lo que la imagen anterior tolera. Para recuperar el historial hay que restaurar el `pg_dump -t
-- user_invitations -t portal_invitations` del día del despliegue (ver docs/despliegue.md).

-- 1. Las funciones de la sincronización de `role` con `roles` (`realfy_valid_roles` nunca se retiró).
CREATE FUNCTION "realfy_primary_role"(roles "UserRole"[]) RETURNS "UserRole"
  LANGUAGE sql STABLE
  AS $$
  SELECT r FROM unnest(roles) AS r
  WHERE r IS NOT NULL
  ORDER BY array_position(
    ARRAY['Admin', 'Gerente', 'Liquidaciones', 'Ventas', 'Soporte', 'Marketing', 'Lectura']::"UserRole"[], r)
  LIMIT 1
$$;

CREATE FUNCTION "realfy_sync_roles"() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."roles" IS NULL OR cardinality(NEW."roles") = 0 THEN
      NEW."roles" := ARRAY[NEW."role"];
    ELSE
      NEW."role" := realfy_primary_role(NEW."roles");
    END IF;
  ELSIF NEW."roles" IS DISTINCT FROM OLD."roles" THEN
    IF NEW."roles" IS NOT NULL AND cardinality(NEW."roles") > 0 THEN
      NEW."role" := realfy_primary_role(NEW."roles");
    END IF;
  ELSIF NEW."role" IS DISTINCT FROM OLD."role" THEN
    NEW."roles" := ARRAY[NEW."role"];
  END IF;
  RETURN NEW;
END
$$;

-- 2. `users.role`: el rol principal de cada usuario, calculado desde sus `roles`, y el disparador (se crea después de rellenar la
-- columna para no pisar `roles`).
ALTER TABLE "users" ADD COLUMN "role" "UserRole" NOT NULL DEFAULT 'Lectura';
UPDATE "users" SET "role" = realfy_primary_role("roles") WHERE cardinality("roles") > 0;
CREATE TRIGGER "users_sync_roles" BEFORE INSERT OR UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION "realfy_sync_roles"();

-- 3. Las dos tablas de invitación, vacías, con sus índices y claves foráneas.
CREATE TABLE "user_invitations" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "tenantId" TEXT NOT NULL,
  "invitedByUserId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "roles" "UserRole"[] DEFAULT ARRAY[]::"UserRole"[],
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "user_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_invitations_roles_not_empty" CHECK (realfy_valid_roles("roles"))
);
CREATE UNIQUE INDEX "user_invitations_token_key" ON "user_invitations"("token");
CREATE INDEX "user_invitations_tenantId_idx" ON "user_invitations"("tenantId");
CREATE INDEX "user_invitations_token_idx" ON "user_invitations"("token");
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TRIGGER "user_invitations_sync_roles" BEFORE INSERT OR UPDATE ON "user_invitations" FOR EACH ROW EXECUTE FUNCTION "realfy_sync_roles"();

CREATE TABLE "portal_invitations" (
  "id" TEXT NOT NULL,
  "personId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "invitedByUserId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "portal_invitations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "portal_invitations_token_key" ON "portal_invitations"("token");
CREATE INDEX "portal_invitations_tenantId_idx" ON "portal_invitations"("tenantId");
CREATE INDEX "portal_invitations_token_idx" ON "portal_invitations"("token");
ALTER TABLE "portal_invitations" ADD CONSTRAINT "portal_invitations_personId_fkey" FOREIGN KEY ("personId") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "portal_invitations" ADD CONSTRAINT "portal_invitations_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. La migración deja de figurar como aplicada: al volver a desplegar la versión nueva, `migrate deploy` la corre otra vez
-- (con su guarda) en lugar de saltearla y dejar la base con la forma vieja.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas';
```

**Retiro de `isActive` de personas, propiedades, interesados y emisores (PR 11).** `20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores`
quita la columna y los índices `isActive` de `persons`, `properties`, `leads` y `arca_issuers`, donde solo significaba «eliminado»
(lo reemplaza `deletedAt`). Tiene guarda (se niega si una fila está dada de baja solo con `isActive`, o un emisor reactivado con la baja
puesta) y el mismo riesgo de P3009 que las anteriores. Por eso:

1. **Orden de despliegue: el `web` antes o junto con la API, nunca la API sola.** La API nueva ya no devuelve `isActive` en los
   emisores, y el `web` anterior filtra el paso del emisor de la factura con `i.isActive && …`: con la API nueva descarta todos y el
   asistente queda sin emisores. El `web` nuevo funciona con la API vieja (la lista ya devolvía solo los activos), por eso se
   despliega primero (`railway up` del servicio `web`, después el de la API). Con las otras dos migraciones (U3 y las columnas en claro)
   no hay dependencia del `web`.
2. **El día del despliegue, antes:** copia cifrada de la base (si las tres migraciones van juntas, una sola copia, antes de todas).
3. **Antes de desplegar**, correr en solo lectura contra piloto y demo la consulta de la guarda
   (`psql "$DATABASE_URL" -f apps/api/prisma/pre-deploy/retiro-is-active.sql`): tiene que dar cero filas (la prueba CP-4887 compara
   el texto con el de la migración). Si da filas, se marca `deletedAt` en la fila dada de baja solo con `isActive` (o se limpia en el
   emisor reactivado) y se repite. Con la versión actual no debería haber ninguna: escribe `isActive` siempre junto con `deletedAt` y
   la reparación del arranque convierte cualquier resto.
4. **Si igual se negó**: `prisma migrate resolve --rolled-back 20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores` con la `DATABASE_URL` del ambiente,
   corregir y desplegar de nuevo.
5. **Volver a la imagen anterior después de aplicada.** La imagen anterior falla al eliminar o restaurar personas, propiedades e
   interesados, al unir personas y al dar de baja o reactivar emisores (`Unknown argument isActive`). Hay dos caminos: restaurar la
   copia (se pierde lo que el piloto escribió desde el despliegue) o el SQL compensatorio siguiente, que devuelve las columnas y
   los índices y calcula `isActive` desde `deletedAt`, y borra el registro de la migración en `_prisma_migrations` para que la
   versión nueva la corra de nuevo con su guarda. Se corre con la API detenida, en una sola transacción:
   `psql -1 -v ON_ERROR_STOP=1 -f apps/api/prisma/compensacion/retiro-is-active.sql "$DATABASE_URL"`. Está probado contra la base migrada
   (CP-4888) y su texto es el del archivo. Si se volvió también por U3, correr primero este y después el de U3.

```sql
-- Vuelta atrás de la migración `20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores`: devuelve `isActive`
-- (y los dos índices) a personas, propiedades, interesados y emisores ARCA, que es lo que lee y escribe la imagen anterior. Se corre
-- en una sola transacción (`psql -1 -v ON_ERROR_STOP=1 -f retiro-is-active.sql "$DATABASE_URL"`), con la API detenida o ya desplegada
-- la imagen anterior. Lo escrito desde el despliegue no se pierde: `isActive` se calcula desde `deletedAt` (falso si la fila está
-- eliminada), que es la regla que la escritura doble mantenía.

ALTER TABLE "persons" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "properties" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "leads" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "arca_issuers" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

UPDATE "persons" SET "isActive" = ("deletedAt" IS NULL);
UPDATE "properties" SET "isActive" = ("deletedAt" IS NULL);
UPDATE "leads" SET "isActive" = ("deletedAt" IS NULL);
UPDATE "arca_issuers" SET "isActive" = ("deletedAt" IS NULL);

CREATE INDEX "persons_tenantId_isActive_idx" ON "persons"("tenantId", "isActive");
CREATE INDEX "properties_tenantId_isActive_idx" ON "properties"("tenantId", "isActive");

-- La migración deja de figurar como aplicada: al volver a desplegar la versión nueva, `migrate deploy` la corre otra vez (con su
-- guarda) en lugar de saltearla y dejar la base con las columnas.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores';
```

Para volver a foja cero durante la etapa de demostración, lo más simple es borrar
y recrear el servicio de base de datos, o correr `prisma migrate reset` contra
`DATABASE_URL`. Esto vale solo para `production`: en `piloto` está prohibido
(ver «Reglas para el ambiente piloto»).

### Pool de conexiones y generación de liquidaciones

Cada réplica de la API abre un pool de conexiones a la base. Se fija en la propia `DATABASE_URL`, con los mismos
valores que usa la protección contra la saturación:

```
postgresql://…/realfy?connection_limit=15&pool_timeout=10
```

La generación de liquidaciones lee ese `connection_limit` para saber cuántos contratos procesa a la vez:
`max(1, min(4, parte entera de connection_limit / 4))`, es decir 3 con 15 conexiones. Cada contrato mantiene una
transacción abierta y hace lecturas aparte, así que con menos conexiones corre de a menos contratos y los cobros
siempre encuentran una conexión libre mientras se genera. Sin `connection_limit` se toma el valor por defecto de Prisma
(`2 × núcleos + 1`), que depende del contenedor: conviene fijarlo. Si un cobro no consigue conexión (`P2024`), la API
responde 503 `PAYMENT_BUSY` con `Retry-After`: no se registró nada y reintentar con la misma clave es seguro.

## Servicio de API

El servidor escucha en el puerto que indica `PORT`, y usa 3001 si no está
definido. Todas las rutas cuelgan del prefijo `/api`, así que el punto de salud
está en `/api/health` y no en `/health`; es lo que declara
`healthcheckPath` en la configuración del servicio. Ese endpoint responde
`{"status":"ok","db":"connected","files":"ready",...}` cuando la base está
accesible y la clave maestra de datos está lista, y `"degraded"` cuando la base no
lo está, sin caerse. Si la clave maestra de datos falta, es inválida, no es la que
cifró lo guardado o todavía no se pudo verificar, responde **503** con
`"files":"unavailable"`; el motivo no se publica y queda en el registro de la API.
Si no arranca el hilo que revisa los PDF, también 503, con `"pdf":"unavailable"`
(ver «Almacén de archivos cifrados»).
La API sigue atendiendo todo lo demás, pero Railway no da por bueno un despliegue
nuevo en ese estado (ver «Clave maestra de datos»).

La API confía en el proxy de la plataforma (`trust proxy`) para leer la IP real
del visitante; sin eso el límite de peticiones se aplicaría en conjunto a todo el
tráfico que entra por el frontend. El límite general es de 600 peticiones por
minuto, y los endpoints que reciben credenciales tienen el suyo, mucho más
estricto: 5 por minuto.

Cuántos saltos de proxy son de confianza lo fija `TRUST_PROXY_HOPS` (un entero
de 0 a 5, otro valor no arranca la API; sin la variable vale `1`). **En Railway
va en `2`**: la entrada de la plataforma agrega dos direcciones a
`X-Forwarded-For` (la del visitante y, después, una propia), así que con `1` la
API toma una dirección de Railway y no la del visitante. Medido en demo el 4 de
diciembre de 2026; demo y piloto quedan en `2`. Si delante de Railway se pone
otro salto (por ejemplo, el proxy de Cloudflare, hoy apagado: los registros DNS
de la API son «solo DNS»), se sube a `3`. Confiar de más deja que un cliente
elija con `X-Forwarded-For` la IP que queda en el registro de accesos y con la
que cuenta el limitador; confiar de menos deja la del proxy.

El valor solo sirve si el servicio `web` llega a la API por la **red privada**
(`API_PROXY_TARGET=http://api.railway.internal:3001`, ver «Variables del servicio
`web`»). Si apunta al dominio público de la API, cada pedido del navegador entra
dos veces por la plataforma y la API ve como visitante la salida del servicio
`web`: todos los usuarios comparten una IP en el registro y en el limitador.
**Cómo comprobarlo** después de cambiarlo o de cambiar lo que hay delante, por
los dos caminos (directo a la API y a través del frontend):

1. Desde una máquina cuya IP pública se conoce (`curl -4 https://ifconfig.me`),
   con una sesión del personal, pedir un archivo que no existe, una vez a la API
   y otra al frontend, con un `User-Agent` reconocible:
   `curl -4 -A prueba-ip-api -H 'Authorization: Bearer <token>' -H 'X-Forwarded-For: 203.0.113.7' https://<api>/api/files/00000000-0000-4000-8000-000000000000`
   y lo mismo contra `https://<web>/api/files/...` con `-A prueba-ip-web`
   (los dos responden 404).
2. En la base, las filas de esos pedidos:
   `SELECT "userAgent", "ipAddress", "createdAt" FROM sensitive_access_logs WHERE "userAgent" LIKE 'prueba-ip-%' ORDER BY "createdAt" DESC LIMIT 2;`
3. Las dos tienen que ser la IP conocida. Si es `203.0.113.7` (la que escribió
   el cliente), se confía de más: bajar `TRUST_PROXY_HOPS`. Si es una IP de
   Railway o la de salida del servicio `web`, se confía de menos o el frontend
   no usa la red privada.

### Variables del servicio `api`

Las que hay que definir sí o sí en producción:

| Variable | Para qué | Si falta |
|---|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL. Lleva el tamaño del pool: `?connection_limit=15&pool_timeout=10` (ver «Pool de conexiones y generación de liquidaciones»). | La API no arranca. Sin `connection_limit` el pool depende del contenedor. |
| `BUILD_SHA` | Commit con el que se construyó la imagen; `GET /api/health` lo devuelve como `buildSha`. Lo fija el flujo «Deploy» (ver «Despliegue desde CI»); en un despliegue a mano se puede fijar con `railway variables --set BUILD_SHA=$(git rev-parse HEAD)` antes de `railway up`. | La salud devuelve `buildSha: null`. |
| `JWT_SECRET` | Firma de los tokens de acceso, tanto del personal como del portal. | En producción la API no arranca. Fuera de producción se usa una clave de desarrollo y se avisa en el registro. |
| `CORS_ORIGINS` | Lista de orígenes permitidos, separados por comas. | Se permite solo `http://localhost:3000`, con lo cual el frontend desplegado queda bloqueado. |
| `WEB_BASE_URL` | URL pública de la web, usada para armar los enlaces de invitación y de recupero de contraseña que ve el Admin. | Se usa el primer origen de `CORS_ORIGINS`; si tampoco está, `http://localhost:3000`. |
| `NODE_ENV` | Debe ser `production`. | Se habilitan comportamientos de desarrollo. |
| `DATA_MASTER_KEY_V1` | Clave maestra de datos, versión 1: 32 bytes aleatorios en base64 (`openssl rand -base64 32`). Envuelve las claves con que se cifran los archivos (ADR-0021). Distinta en cada ambiente. | Los archivos quedan deshabilitados (503 `FILES_KEY_UNAVAILABLE`) y `/api/health` responde 503, así que el despliegue nuevo no reemplaza al anterior. El resto de la API funciona. |
| `DATA_MASTER_KEY_ACTIVE` | Número de la versión con que se envuelve lo nuevo (`1` al empezar). | Igual que si faltara la clave. |

Las opcionales, con su valor por defecto:

| Variable | Por defecto | Para qué |
|---|---|---|
| `PORT` | `3001` | Puerto de escucha. La plataforma normalmente lo inyecta. |
| `TRUST_PROXY_HOPS` | `1` | Saltos de proxy de confianza para leer la IP del visitante (0 a 5; otro valor no arranca la API). **En Railway, `2`**, con el frontend por la red privada. Cómo comprobarlo, arriba. |
| `JWT_ACCESS_EXPIRY` | `15m` | Vida del token de acceso. |
| `JWT_REFRESH_DAYS` | `7` | Vida del token de refresco. |
| `COOKIE_DOMAIN` | vacío | Dominio de las cookies de sesión (personal y portal). Dejarlo vacío: la cookie queda atada al host. **Nunca** el dominio padre (`.realfy.app`): llegaría a los micrositios `<slug>.sitios.realfy.app`, que son contenido de terceros. La API no arranca si vale el dominio de los micrositios o uno de sus padres (`MICROSITE_BASE_DOMAIN`, por defecto `sitios.realfy.app`). |
| `RATE_LIMIT_DISABLED` | vacío | En `1` apaga el límite de peticiones. Se ignora cuando `NODE_ENV=production`, a propósito, para que un entorno mal cargado no deje la API sin límite. |
| `MAX_CONCURRENT_REQUESTS` | `40` | Pedidos que la réplica atiende a la vez. Con `0` no hay límite ni cola. Ver «Protección contra la saturación». |
| `MAX_QUEUED_REQUESTS` | `80` | Pedidos que esperan lugar; con la cola llena el siguiente recibe 503 `SERVER_BUSY` al instante. |
| `QUEUE_WAIT_MS` | `8000` | Cuánto espera un pedido en la cola antes de recibir 503 `SERVER_BUSY`. |
| `REQUEST_TIMEOUT_MS` | `25000` | Tiempo máximo de una lectura (GET/HEAD): pasado, 503 `REQUEST_TIMEOUT`. Con `0` no hay tope. Las escrituras no se cortan. |
| `RETRY_AFTER_SECONDS` | `5` | Segundos que se sugieren en `Retry-After` de los dos 503 anteriores. |

Las que habilitan funcionalidad que, sin ellas, queda apagada en silencio:

| Variable | Por defecto | Efecto de no definirla |
|---|---|---|
| `S3_ENDPOINT` | sin valor | Sin un endpoint válido, la carga de fotos falla. |
| `S3_REGION` | `us-east-1` | Ninguno; la mayoría de los servicios compatibles la ignora. |
| `S3_ACCESS_KEY` | vacío | Cualquier proveedor real rechaza credenciales vacías. |
| `S3_SECRET_KEY` | vacío | Lo mismo que `S3_ACCESS_KEY`. |
| `S3_BUCKET` | `realfy-media` | Bucket del almacenamiento anterior al cifrado: solo lo leen `ops:migrate-files` y `ops:purge-legacy-files`; la API ya no lo crea ni lo usa. |
| `S3_PRIVATE_BUCKET` | `realfy-files` | Bucket del almacén de archivos cifrados (ver «Almacén de archivos cifrados»). No se crea solo. |
| `S3_PUBLIC_BUCKET` | `realfy-public` | Bucket de las copias públicas de las fotos publicadas. No se crea solo. |
| `PUBLIC_MEDIA_BASE_URL` | `<S3_ENDPOINT>/<S3_PUBLIC_BUCKET>` | Origen público desde el que se leen las copias de las fotos publicadas (por ejemplo `https://media.realfy.app`, o el dominio público del servicio `storage` con el bucket); con ella se arman las direcciones que reciben el micrositio y el aviso para copiar. Es la misma variable que lee la web para la política de contenido: tiene que valer lo mismo en la API y en la web. Sin ella y con `S3_ENDPOINT` interno, el navegador no puede cargar las fotos. |
| `FILES_A_HOURLY_ALERT` | `30` | Umbral por hora de documentos abiertos por un usuario antes de avisar a los Admin. |
| `FILES_A_DAILY_LIMIT` | `150` | Tope de documentos distintos por usuario en 24 horas (429 `FILE_VOLUME_LIMIT`). |
| `RESEND_API_KEY` | sin valor | No se envía ningún correo: los mensajes por mail quedan pendientes en la bandeja de salida con el motivo «falta configurar el proveedor» y la gerencia recibe un aviso por día. |
| `RESEND_FROM` | `noreply@realfy.com.ar` | Remitente de los correos; tiene que ser del dominio verificado en Resend. Se acepta también el nombre anterior, `RESEND_FROM_ADDRESS`. |
| `RESEND_WEBHOOK_SECRET` | sin valor | Secreto `whsec_…` del webhook de Resend. Sin él, `POST /api/webhooks/resend` rechaza todo y no se registran entregas, rebotes ni quejas. |
| `WHATSAPP_TOKEN` | sin valor | Token de acceso permanente de un usuario del sistema de la cuenta de WhatsApp Business. Sin él (o sin el número), los mensajes por WhatsApp quedan pendientes con el motivo del proveedor. |
| `WHATSAPP_PHONE_NUMBER_ID` | sin valor | Identificador del número de WhatsApp de la API (no es el número de teléfono). También se usa para descartar avisos de otro número. |
| `WHATSAPP_APP_SECRET` | sin valor | Secreto de la app de Meta, con el que se verifica `X-Hub-Signature-256`. Sin él, `POST /api/webhooks/whatsapp` rechaza todo. |
| `WHATSAPP_VERIFY_TOKEN` | sin valor | Texto que se elige al suscribir el webhook en Meta; la verificación `GET /api/webhooks/whatsapp` lo compara. |
| `WHATSAPP_GRAPH_VERSION` | `v21.0` | Versión de la Graph API. |
| `WHATSAPP_TENANT_SLUG` | sin valor | Slug de la inmobiliaria dueña del número de WhatsApp del ambiente. Un WhatsApp de un número al que nunca se le escribió entra como consulta nueva de esa inmobiliaria; sin la variable, de la única inmobiliaria activa. |
| `INBOX_EMAIL_INGEST_SECRET` | sin valor | Secreto con que se firma el mail reenviado a `POST /api/inbox/email-ingest` y a `POST /api/bills-intake/email-ingest` (`X-Realfy-Signature`). Sin él, las dos rutas rechazan todo. |
| `ARCA_MASTER_KEY` | sin valor | Clave de 32 bytes en base64 que protege los certificados fiscales. Se valida recién cuando se sube o se usa un certificado, así que la API levanta igual: una inmobiliaria que no factura electrónicamente no depende de ella. |
| `ARCA_MOCK` | vacío | En `1` responde las llamadas a los servicios de ARCA desde el simulador del repositorio, en lugar de ir al organismo. Para desarrollo y pruebas. |
| `ARCA_PRODUCTION_ENABLED` | vacío | En `1` se permite que un certificado quede en el ambiente de producción (al subirlo, reemplazarlo o cambiar el ambiente). Sin él, esas acciones responden 409 `ARCA_PRODUCTION_DISABLED`. Apagado por defecto: se enciende después de verificar la facturación en homologación (`docs/homologacion-arca.md`). **No encenderlo en `piloto` sin la aprobación escrita de Manuel.** |
| `ARCA_RECONCILE_MARGIN_MS` | `300000` | Espera entre el último envío de una emisión y su consulta a ARCA, y entre las dos respuestas «no existe» que hacen falta para liberar un número. Fuera de las pruebas (`NODE_ENV=test`) no baja de 60000: con 0 se liberaría un número con dos 602 seguidos. |
| `ARCA_HTTP_TOTAL_MS` | `90000` | Plazo total de una llamada a WSFEv1 (a WSAA, como mucho 45000): pasado el plazo se corta la conexión y el resultado es desconocido. |
| `ARCA_CALL_DEADLINE_MS` | `150000` | Plazo con el que la emisión deja de esperar la respuesta de ARCA: el intento queda en curso y se concilia. Menor que el plazo por intento (10 minutos). |
| `ARCA_TURN_MARGIN_MS` | `60000` | Margen sobre el plazo anterior con el que la cola en memoria de la serie libera el turno. |
| `ARCA_ACCESS_TOKEN` | sin valor | El PDF fiscal se genera con la plantilla local en lugar de la del servicio externo. |
| `AI_BASE_URL` | `https://api.minimax.io/v1` | Endpoint del modelo de lenguaje. |
| `AI_MODEL` | `MiniMax-M3` | Modelo a usar. |
| `AI_REASONING_EFFORT` | `none` | Esfuerzo de razonamiento pedido al proveedor. Con razonamiento activo, esos tokens salen del mismo presupuesto que la respuesta y la cortan. Vacío omite el campo. |
| `AI_API_KEY` | vacío | Sin credencial la API levanta igual y las funciones que consultan al modelo resuelven por sus propias reglas. |
| `AI_TIMEOUT_MS` | `20000` | Espera máxima por respuesta del modelo. |

### Protección contra la saturación

La prueba de estrés ([`prueba-de-estres.md`](./prueba-de-estres.md)) mostró que, pasado el máximo de unos 7 pedidos por
segundo de una réplica, el rendimiento baja a 3 y los pedidos cuelgan hasta que el cliente se rinde a los 30 s
(DEF-727). La API se defiende con cuatro piezas, todas con valores por defecto prudentes y sin tocar la base:

| Pieza | Qué hace | Dónde se ajusta |
|---|---|---|
| Límite de concurrencia con cola | Atiende `MAX_CONCURRENT_REQUESTS` pedidos a la vez; el resto espera en una cola de `MAX_QUEUED_REQUESTS` lugares, como mucho `QUEUE_WAIT_MS`. Con la cola llena o la espera vencida, 503 `SERVER_BUSY` con `Retry-After`, **antes** de empezar el pedido (por eso es seguro también para escrituras). | Variables del servicio `api` |
| Tiempo máximo por lectura | Una lectura (GET/HEAD) que no respondió a los `REQUEST_TIMEOUT_MS` recibe 503 `REQUEST_TIMEOUT` con `Retry-After`. El corte es sobre la **respuesta**: el trabajo no se mata, así que no queda ninguna transacción a medias. Lo que el trabajo escriba después se ignora. | Variables del servicio `api` |
| Escrituras sin corte | Un POST/PUT/PATCH/DELETE (cobros, caja, comprobantes) nunca recibe `REQUEST_TIMEOUT`: un 503 sobre algo que después se confirma engañaría al cliente. Quedan acotadas por el límite de concurrencia y por el tiempo de la transacción de Prisma (5 s). | — |
| Salud | `/api/health` nunca se rechaza, no espera en la cola y no tiene tope de tiempo: es lo que mira la plataforma. | — |

Ambos 503 usan el mismo envoltorio de error que el resto de la API (`errorCode`, `correlationId`, `timestamp`) más
`retryAfterSeconds`, y la web los muestra con un mensaje de «esperá unos segundos y volvé a intentar».
Un valor que no es un entero mayor o igual que 0 no arranca la API. Cuando un pedido se rechaza queda una línea
`SERVER_BUSY` o `REQUEST_TIMEOUT` en el registro con los pedidos en curso y en cola.

**Cómo elegir los valores.** El tope de concurrencia tiene que quedar por debajo del pool de conexiones a la base
(más abajo): con 40 pedidos a la vez y 15 conexiones, los pedidos esperan conexión y no hay ganancia en subirlo. La cola
no es un lugar para guardar trabajo: su espera máxima (8 s) más el tiempo máximo (25 s) tiene que quedar por debajo del
tiempo de espera del proxy de la plataforma y del cliente (30 s), para que el 503 llegue antes que el corte del proxy.
Si aparece `SERVER_BUSY` de forma sostenida con la base ociosa, el límite es el trabajo de la aplicación (DEF-723 a
DEF-726): se corrige ahí o se agrega una réplica, no se sube el límite.

**Pool de conexiones de Prisma.** Sin parámetros, Prisma abre `2 × núcleos + 1` conexiones por réplica, y lo que ve
como «núcleos» depende del contenedor (la rampa llegó a 66 de 100 con una sola réplica). Se fija en la propia
`DATABASE_URL`:

```
postgresql://…/realfy?connection_limit=15&pool_timeout=10
```

- `connection_limit=15`: por réplica. Con 2 réplicas son 30 conexiones, lejos de las 100 de `max_connections` (queda lugar
  para las migraciones, el proceso diario y las herramientas). La cuenta es `réplicas × connection_limit + 10 < max_connections`.
- `pool_timeout=10`: segundos que un pedido espera una conexión libre antes de fallar (por defecto 10; se escribe para que
  sea explícito). Tiene que ser menor que `REQUEST_TIMEOUT_MS`.
- La transacción interactiva de Prisma (5 s) no se cambia aquí: subirla solo con medición (DEF-726).

**Generación de liquidaciones en segundo plano.** `POST /liquidaciones/generate` encola la tarea y responde 202; la corre un
proceso del propio servicio de la API y la retoma, tras un reinicio, el que la encuentre sin latido. `GENERATION_JOB_STALE_MS`
(por defecto 60 000) fija cuánto sin latido (se renueva cada 10 s) para darla por caída; `GENERATION_JOBS_INLINE=1` vuelve a
generar dentro del pedido (salida de emergencia: el pedido espera y el tiempo máximo de 25 s de la protección de saturación rige
de nuevo; no se usa en producción). La migración `20261202152000_generacion_de_liquidaciones_en_segundo_plano` solo crea una tabla.

**Grupo de hilos de libuv (`UV_THREADPOOL_SIZE`).** El hash de contraseñas (bcrypt) y otras tareas de Node corren en un
grupo de 4 hilos: 12 inicios de sesión a la vez se resolvían en tres tandas (DEF-728). `Dockerfile.api` fija
`UV_THREADPOOL_SIZE=8`. Es una variable de entorno que Node lee al arrancar, así que se puede cambiar en el servicio sin
reconstruir la imagen; no conviene superar el número de núcleos que ve el contenedor, porque los hilos extra solo se
turnan la misma CPU.

**Costo de bcrypt: se mantiene en 12.** El costo se evaluó y no se baja: 12 es el valor que se usa en todo el código
(altas, cambio y recupero de contraseña, portal) y la rutina que iguala los tiempos (`timing-hash`), y bajarlo a 10
quitaría un cuarto del tiempo por inicio de sesión a cambio de reducir 4 veces el trabajo de un atacante con la base
robada. El mínimo seguro que se admite es 10 (el piso de la guía de OWASP); por debajo de ese valor no se baja. La
capacidad de inicio de sesión se gana con los hilos (arriba) y con que el cliente reutilice el token de refresco, no
debilitando el hash.

**Cómo comprobarlo** después de cambiar valores: con `RATE_LIMIT_DISABLED=1` en un ambiente que no sea producción,
`k6 run apps/api/test/stress/journey.js` con `SCENARIO=ramp`; pasado el máximo tienen que aparecer 503 con `Retry-After`
en lugar de pedidos sin respuesta a los 30 s, y `GET /api/health` tiene que seguir respondiendo en menos de 1 s.

### Clave maestra de datos

Los archivos de los clientes se cifran con una clave distinta por archivo, y esas
claves se guardan en la base envueltas por la clave maestra de datos (ADR-0021).
La clave maestra vive solo en las variables del servicio `api`: ni en la base, ni
en el almacenamiento, ni en el repositorio. **Sin ella, los archivos cifrados son
irrecuperables, también desde las copias de seguridad.**

**Generar y cargar (una vez por ambiente, antes de desplegar este cambio):**

1. Generar la clave en una máquina del equipo: `openssl rand -base64 32`. Son 44
   caracteres que terminan en `=`. Una por ambiente: `production` y `piloto` nunca
   comparten clave.
2. Guardarla en custodia **antes** de cargarla (abajo).
3. En Railway, servicio `api` del ambiente, cargar `DATA_MASTER_KEY_V1` con ese
   valor (como variable sellada si el plan lo ofrece) y `DATA_MASTER_KEY_ACTIVE=1`.
4. Desplegar y comprobar `curl https://<api>/api/health`: tiene que decir
   `"files":"ready"`. El primer arranque guarda en la tabla
   `encryption_key_checks` el testigo de la versión 1, un valor conocido cifrado
   con esa clave; desde entonces, cada arranque comprueba que la clave
   configurada lo abre. El testigo se guarda recién después de que pasaron todas
   las demás comprobaciones.
5. **Comparar la huella antes de cargar el primer archivo real.** El registro de
   arranque de la API dice `Clave maestra de datos configurada: activa 1; huellas
   v1 <huella>`. La huella son 16 caracteres hexadecimales que identifican la
   clave sin revelar nada de ella. Calcularla desde la copia en custodia, en una
   máquina del equipo con Node, sin dejar la clave en el historial de la terminal
   ni en la lista de procesos (se pega la clave, Enter y Ctrl-D):

   ```bash
   node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const k=Buffer.from(s.trim(),"base64");if(k.length!==32)throw new Error("no son 32 bytes");console.log(Buffer.from(require("crypto").hkdfSync("sha256",k,"realfy/keyring/v1","realfy/key-id",8)).toString("hex"))})'
   ```

   Si las dos huellas no son iguales, el valor cargado en Railway no es el
   custodiado: corregir la variable (o la custodia) antes de que la inmobiliaria
   suba ningún archivo. Con la clave mal cargada y sin archivos todavía, el
   testigo de esa versión se puede borrar (abajo).

La API valida la configuración al arrancar y nunca imprime la clave. Rechaza, con
un mensaje que dice cómo generar una correcta: un valor que no sea base64 de
exactamente 32 bytes; una clave con todos los bytes iguales o cuyos 32 bytes sean
texto ASCII (una clave escrita a mano, no aleatoria); la clave pública de
desarrollo, venga de donde venga; en Railway, la clave pública del CI; dos
versiones con la misma clave; una versión activa sin su clave, y cualquier
variable `DATA_MASTER_KEY_*` que no sea `V<n>` ni `ACTIVE` (por ejemplo
`DATA_MASTER_KEY_V1_VIEJA`): un nombre mal escrito podría ser la versión que
falta. Después de leerlas, la API quita las variables `DATA_MASTER_KEY_V<n>` de
`process.env`, así no las heredan los procesos hijos; el valor sigue en la
configuración del servicio en Railway y en el entorno con que arrancó el proceso.

**Qué hace `/api/health` en cada caso.** Públicamente solo dice `"files":"ready"`
(200) o `"files":"unavailable"` (503). El motivo va al registro de la API:

| Motivo en el registro | Qué pasa | Qué hacer |
|---|---|---|
| `lista` | Clave lista. | Nada. |
| No hay clave, falta `DATA_MASTER_KEY_ACTIVE` o hay archivos envueltos con una versión no configurada | 503 | Cargar la variable que falta. |
| La clave o un nombre de variable no tienen el formato esperado | 503 | El registro nombra la variable, no su valor, y dice cómo generar una clave. |
| `no abre su testigo` | 503: la clave configurada no es la que cifró lo guardado. | Comparar la huella del registro con la de la custodia y cargar la clave correcta. Ver abajo cuándo se puede borrar un testigo. |
| `No se pudo verificar el testigo (<error> <código>)` | 503 hasta completar la primera verificación; cada consulta de salud reintenta. | Si la base solo tardaba, se resuelve solo. Un código fijo (por ejemplo `P2021`, tabla inexistente) indica que faltan las migraciones. |

Una vez verificada la clave, una caída posterior de la base vuelve a dar 200 con
`"status":"degraded"`, como siempre.

**Datos personales cifrados (ADR-0027).** No hay variables nuevas: las mismas
`DATA_MASTER_KEY_V<n>` y `DATA_MASTER_KEY_ACTIVE` derivan también la subclave de
los campos y la raíz del índice ciego (uso `blind-index`), sin cambiar las de los
archivos. Con la clave ausente, equivocada o sin verificar, lo que lea o escriba
esos campos responde 503 `DATA_KEY_UNAVAILABLE` y nunca un valor vacío. Por ahora
ninguna columna los usa: no hay migración ni paso de despliegue.

**Cuándo se puede borrar un testigo.** El testigo de una versión se puede borrar
solo si esa versión nunca cifró nada; si cifró algo, borrarlo no recupera nada y
hace que lo nuevo se cifre con una clave que no abre lo anterior. Cómo saberlo:

- la versión está en la cabecera de cada sobre (bytes 5 y 6). Si esta consulta
  devuelve 0 para la versión `n`, no la usa ningún archivo (tampoco uno eliminado):
  `SELECT count(*) FROM stored_files WHERE get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6) = n;`

Entonces, con la clave correcta ya cargada:
`DELETE FROM encryption_key_checks WHERE version = n;` y reiniciar la API, que
vuelve a crear el testigo con la clave nueva.

**Custodia:**

- Cada versión se guarda fuera de línea en los gestores de contraseñas de dos
  personas del equipo, las mismas que custodian las claves de las copias de
  seguridad, antes de que se cifre el primer archivo real del ambiente.
- Una versión retirada se conserva en custodia mientras exista alguna copia de la
  base con claves envueltas por ella: hasta 12 meses por la retención mensual de
  las copias externas.
- Cada ensayo de restauración comprueba que la clave en custodia abre el testigo
  de la copia restaurada (arrancar la API de prueba con esa clave contra la copia
  y ver `files: "ready"`), y que su huella coincide con la registrada.

**Si la clave se pierde** y no hay copia en custodia, los archivos cifrados con
ella no se pueden recuperar por ningún medio: ni el equipo ni el proveedor pueden
abrirlos. Lo único posible es pedir a la inmobiliaria que vuelva a subirlos. Por
eso la custodia va antes del primer archivo, no después.

**Si la clave se filtra:** generar una versión nueva, rotar (abajo) y, si además
pudo haberse filtrado una copia de la base de la misma época, recifrar los
archivos con claves de datos nuevas: volver a envolver solo protege lo que viene.

**Rotación** (sin tocar los archivos del almacenamiento):

1. Generar la versión nueva y guardarla en custodia.
2. Cargar `DATA_MASTER_KEY_V2` y cambiar `DATA_MASTER_KEY_ACTIVE=2`, dejando
   `DATA_MASTER_KEY_V1`. Al arrancar se crea el testigo de la 2; lo nuevo se
   envuelve con la 2 y la 1 sigue abriendo lo anterior.
3. Comparar en el registro la huella de la versión 2 con la de su custodia.
4. Rotar todo con un solo comando, `rotar-clave-de-datos --a 2` (ver «Rotación de la
   clave maestra de datos (PR8a)»): vuelve a sellar los campos cifrados de personas y
   cuentas, los valores sellados de la auditoría y los índices ciegos, y vuelve a
   envolver las claves de datos de los archivos (lo mismo que `ops:rewrap`). Cada
   sobre de archivo se vuelve a envolver sin recifrar el archivo, y el sobre nuevo se
   comprueba antes de guardarlo. La escritura es de comparar e intercambiar sobre el
   sobre leído, para no pisar un cambio de dueño simultáneo (ADR-0021).
5. Cuando ningún archivo use la versión 1 (la consulta de arriba da 0), quitar
   `DATA_MASTER_KEY_V1` del servicio. La API se niega a quedar lista si falta una
   versión que todavía envuelve archivos (también eliminados), así que quitarla
   antes de tiempo se nota en el chequeo de salud y no rompe nada. La versión 1
   sigue en custodia mientras haya copias que la usen.

**Restaurar una copia en otro ambiente:** el testigo viaja con la base. Restaurar
la base de `piloto` en una máquina de desarrollo o en `production` deja los
archivos deshabilitados (el registro dice que la clave no abre su testigo) hasta
configurar la clave de `piloto`, que es lo que corresponde: los archivos de un
ambiente no se abren con la clave de otro.

**Qué protege y qué no.** Frente a quien puede leer o escribir la base y el
almacenamiento pero no conoce la clave: no puede leer ningún archivo cifrado ni
hacer pasar un archivo por otro (otra inmobiliaria, otro archivo, otro dueño,
otro propósito u otra variante). Sí puede volver a poner una versión anterior
del mismo archivo, borrar archivos o dejar el servicio sin archivos corrompiendo
el testigo, y ve el tamaño de cada archivo y los datos en claro de su fila. El
detalle está en el ADR-0021.

**Desarrollo y pruebas:** con `NODE_ENV` igual a `test` o `development`, sin
ninguna variable de clave y fuera de Railway, la API usa una clave de desarrollo
pública y lo avisa en el registro. En cualquier otro caso, incluido `NODE_ENV`
vacío o `staging`, sin clave los archivos quedan deshabilitados. La clave de
desarrollo solo existe como valor implícito: si alguien la copia a una variable,
se rechaza en cualquier ambiente. El contenedor efímero del CI usa otra clave
pública, escrita en el workflow, que se rechaza en Railway. Si una base local
quedó con un testigo de otra clave, se borra su fila de `encryption_key_checks`
(solo en desarrollo: en un ambiente real, ver «Cuándo se puede borrar un
testigo»).
### Datos personales cifrados: relleno y verificación

El CUIT, el DNI, el CBU, el alias y el titular se guardan además cifrados, con índices ciegos para buscar por igualdad
(ADR-0027). En esta etapa se escriben las dos copias (texto en claro y cifrado) y todas las lecturas siguen usando el texto
en claro: no cambia nada de lo que ve el usuario. La migración solo agrega columnas e índices no únicos.

- **Relleno.** La API cifra lo que ya estaba guardado en claro (y repone lo que un escritor anterior al código nuevo dejó sin
  cifrar: un disparador de la base vacía el cifrado de una fila cuando alguien cambia el texto sin tocarlo; solo hasta el retiro del texto
  en claro, que quita ese disparador). Corre al
  arrancar, cada 10 minutos y a mano. Es idempotente, trabaja por lotes de 200 filas con transacciones cortas (`FOR NO KEY UPDATE SKIP LOCKED`), no bloquea las
  ediciones y se puede cortar y reanudar. Dos procesos a la vez no se pisan. Sin la clave maestra de datos no corre y la API
  sigue atendiendo (la salud ya da 503 por `files`). `PII_BACKFILL=off` lo apaga en el arranque y en el intervalo.
- **Cuántas faltan.** `GET /api/health` trae `pii`: `pending` si quedan filas con datos todavía sin cifrar, `ok` si no, `null`
  si no se pudo contar. No trae el número (la ruta es pública): lo da `--verificar`. Es informativo: no cambia el estado de la salud.
- **Comando.** Dentro del servicio de la API:

  ```bash
  railway ssh --service api 'cd /app && node apps/api/dist/main.js cifrar-datos-personales --verificar' </dev/null
  railway ssh --service api 'cd /app && node apps/api/dist/main.js cifrar-datos-personales' </dev/null
  ```

  `--verificar` no escribe: cuenta los pendientes y comprueba que cada valor cifrado abre con los datos de su fila, da el
  texto en claro y tiene los índices que le corresponden; sale con 0 solo si no hay pendientes ni discrepancias. Sin
  opciones cifra lo pendiente. La salida nunca trae un dato personal: solo cantidades, tablas e ids.
- **Antes de pasar a la etapa siguiente** (lecturas por el cifrado): `--verificar` en 0 en demo y en el piloto.
- **Sin clave, en PR2 las altas y ediciones de personas y cuentas funcionaban** y dejaban la fila pendiente (texto en claro sin
  cifrado, con un aviso único en el registro): la API reintenta verificar la clave en cada escritura y el relleno completa
  las filas cuando llega. **Desde PR3 el valor por defecto es `PII_WRITE_WITHOUT_KEY=fail`**: el alta o la edición con CUIT o DNI
  sin clave responden 503 y no escriben (los índices ciegos deciden los duplicados); `PII_WRITE_WITHOUT_KEY=pending` **solo cambia las
  cuentas bancarias** (siguen escribiéndose pendientes): no reabre las altas ni las ediciones con documento (503 en el control
  previo por índice ciego, con cualquier valor) ni las lecturas de filas ya selladas (503 sin clave); no es un modo de
  emergencia para CUIT y DNI. La protección es la salud del despliegue. Antes de desplegar al piloto hay que cargar `DATA_MASTER_KEY_V1` y `DATA_MASTER_KEY_ACTIVE=1`
  (`railway variables --service api | grep -c DATA_MASTER_KEY_V` tiene que dar 1 o más): sin ellas la salud da 503 y Railway
  no da por buena la versión nueva.
- **Una fila que no se puede cifrar** (por ejemplo, un titular más largo que el tope de 1024 bytes) queda pendiente y el
  comando la lista con tabla, id y campo, sin el valor. Se corrige editando ese valor por la API (o la ficha) y volviendo a
  correr el comando; mientras tanto `--verificar` no sale con 0.
- **Guarda de escritura (`PII_STRICT_WRITES`).** Desde el retiro del texto en claro (PR5) corre siempre: un escritor que nombre
  una columna en claro falla con un error propio; solo `off` la apaga y el cliente de Prisma la rechaza igual. (Antes avisaba
  en el registro y `1` fallaba.) `PII_WRITE_WITHOUT_KEY=pending` ya no existe: sin clave, toda escritura con dato personal da 503.
- **Vuelta atrás.** Volver al código anterior es seguro mientras no se haya desplegado el retiro del texto en claro (PR5): escribe
  en claro y el disparador vacía el cifrado de esas filas; el próximo relleno las corrige. PR5 quita ese disparador.

### Identidad sobre los índices ciegos: únicos de CUIT y DNI (PR3)

**No mergear hasta verificar el relleno de PR2 en demo y piloto (`cifrar-datos-personales --verificar` en 0).** La migración
`identidad_cifrada_unicos` marca los duplicados de antes sobre los índices ciegos ya rellenados: una fila sin índice queda fuera
de los únicos y sin marcar.

- **Consulta previa (solo lectura)** sobre la base o la copia del piloto. Cuenta cuántas fichas quedarán con `identityConflict` y
  cuántas con `dniShared`, con la misma regla de la migración (en cada grupo queda sin marcar la más antigua; un mismo DNI con
  CUIT distintos es `dniShared`). No bloquea el despliegue: lo marcado se resuelve después en *Calidad de datos → Unir*.

```sql
-- Solo lectura. Cuántas fichas quedarán marcadas por la migración de identidad (no escribe nada).
WITH cuit_r AS (
  SELECT id, row_number() OVER (PARTITION BY "tenantId", "cuitBidx" ORDER BY "createdAt", id) AS n
    FROM persons WHERE "cuitBidx" IS NOT NULL AND "mergedIntoId" IS NULL
), por_cuit AS (SELECT id FROM cuit_r WHERE n > 1),
g AS (
  SELECT id, "cuitBidx",
         first_value("cuitBidx") OVER w AS first_cuit,
         row_number() OVER w AS n
    FROM persons
   WHERE "dniBidx" IS NOT NULL AND "mergedIntoId" IS NULL AND id NOT IN (SELECT id FROM por_cuit)
  WINDOW w AS (PARTITION BY "tenantId", "dniBidx" ORDER BY "createdAt", id)
)
SELECT (SELECT count(*) FROM por_cuit) AS marcadas_identityConflict_por_cuit,
       count(*) FILTER (WHERE n > 1 AND "cuitBidx" IS NOT NULL AND first_cuit IS NOT NULL AND "cuitBidx" <> first_cuit) AS marcadas_dniShared,
       count(*) FILTER (WHERE n > 1 AND NOT ("cuitBidx" IS NOT NULL AND first_cuit IS NOT NULL AND "cuitBidx" <> first_cuit)) AS marcadas_identityConflict_por_dni,
       (SELECT count(*) FROM persons WHERE "mergedIntoId" IS NOT NULL AND ("dniBidx" IS NOT NULL OR "cuitBidx" IS NOT NULL OR dni IS NOT NULL OR cuit IS NOT NULL)) AS unidas_que_pierden_documento,
       (SELECT count(*) FROM persons WHERE (cuit IS NOT NULL AND "cuitEnc" IS NULL) OR (dni IS NOT NULL AND "dniEnc" IS NULL)) AS pendientes_sin_indice
  FROM g;
```

- **Qué hace la migración**: agrega `identityConflict` y `dniShared`, vacía CUIT, DNI e índices de las personas unidas con otra,
  marca los grupos repetidos y crea `persons_cuitBidx_unique` y `persons_dniBidx_unique` (parciales). Ensayo: verificación 94 con
  `seed-yz-identidad-cifrada.sql`.
- **Salud.** Mientras el relleno del arranque no termina y quedan filas sin índice, `/api/health` responde 503 con `pii: pending`:
  Railway no pasa a la versión nueva hasta que termina. Después es solo informativo.
- **Si el despliegue de PR3 no pasa la salud.** La migración corre en el arranque del contenedor nuevo, antes de la salud: si
  después la versión no llega a 200 (falta la clave, el relleno pasa de los 300 s del `healthcheckTimeout` o cualquier error de
  arranque), Railway sigue sirviendo PR2 **sobre el esquema de PR3**. Ventana conocida, sin arreglo de compatibilidad posible
  (PR2 no sabe de `dniShared` ni de `identityConflict`): un alta de LE/LC confirmada (mismo DNI, CUIT distinto) y una unión que
  copia un DNI dan 500 con el índice del DNI. Todo lo demás sigue igual. Pasos: mirar `railway logs --service api`; si no se
  corrige en minutos, aplicar la vuelta atrás completa.
- **Vuelta atrás completa de PR3 a PR2** (permite volver a avanzar). Hay que quitar los índices **y** las columnas **y** la fila de
  `_prisma_migrations`; si no, el próximo despliegue no recrea nada porque la migración figura aplicada, y las filas que PR2
  escribió mientras tanto quedarían sin marcar y sin único. En una sola transacción, con el servicio de PR2 sirviendo:

```sql
BEGIN;
DROP INDEX "persons_cuitBidx_unique", "persons_dniBidx_unique";
ALTER TABLE "persons" DROP COLUMN "identityConflict", DROP COLUMN "dniShared";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261203061300_identidad_cifrada_unicos';
COMMIT;
```

  Al redesplegar PR3, `migrate deploy` vuelve a aplicarla: marca de nuevo los repetidos y crea los únicos. Lo que no se puede
  volver a poner es el documento que la migración les sacó a las personas unidas: queda en el `before` de la auditoría de la
  unión. Si falla una fila manipulada (500 al listar), `cifrar-datos-personales --verificar` da el id. Ensayado sobre una base descartable:
  se aplican todas las migraciones, se corre este SQL, se comprueba que no quedan índices, columnas ni fila de la migración, y
  `migrate deploy` la vuelve a aplicar y recrea los dos únicos.

### Retiro del texto en claro y auditoría sellada (PR5)

**No desplegar hasta tener PR3 en demo y piloto (con el arreglo de `lockedIdentity`, commit `11cc1f35`, «lockedIdentity lee las copias
cifradas cuando el texto en claro está vacío»), `cifrar-datos-personales --verificar` con 0 pendientes y 0 discrepancias en los dos,
corrido con la imagen de PR3 justo antes de desplegar (no el día anterior), y una copia cifrada de la base (#251) con el ensayo
completo hecho sobre ella.** Se despliega primero en demo. Después de PR5, el CUIT, el DNI, el CBU, el
alias y el titular solo existen cifrados y la auditoría guarda esos valores sellados.

- **Consulta previa (solo lectura)** sobre la base (o su copia). Todo tiene que dar 0 salvo el último, que es informativo
  (los demás cuentan lo que la guarda cuenta: copia cifrada ausente o con la forma de un sobre inválida, y datos bancarios reales
  sin cuenta; un valor vacío o de solo espacios no cuenta). Si alguno de los primeros no da 0, la migración se niega a correr (ver abajo): hay que dejar que termine el relleno de PR3.

```sql
-- Solo lectura. Lo que impediría la migración del retiro del texto en claro y lo que va a sellar el relleno de la auditoría.
SELECT
  -- sobre válido: marca RFYV, al menos 67 bytes y bloques de 32 (7 de cabecera, 12 de nonce, bloques y 16 de etiqueta)
  (SELECT count(*) FROM persons WHERE
     (cuit IS NOT NULL AND ("cuitEnc" IS NULL OR length("cuitEnc") < 67 OR substring("cuitEnc" from 1 for 4) <> 'RFYV'::bytea OR (length("cuitEnc") - 35) % 32 <> 0))
  OR (dni IS NOT NULL AND ("dniEnc" IS NULL OR length("dniEnc") < 67 OR substring("dniEnc" from 1 for 4) <> 'RFYV'::bytea OR (length("dniEnc") - 35) % 32 <> 0))) AS personas_sin_cifrar,
  (SELECT count(*) FROM person_bank_accounts WHERE
     (cbu IS NOT NULL AND ("cbuEnc" IS NULL OR length("cbuEnc") < 67 OR substring("cbuEnc" from 1 for 4) <> 'RFYV'::bytea OR (length("cbuEnc") - 35) % 32 <> 0))
  OR (alias IS NOT NULL AND ("aliasEnc" IS NULL OR length("aliasEnc") < 67 OR substring("aliasEnc" from 1 for 4) <> 'RFYV'::bytea OR (length("aliasEnc") - 35) % 32 <> 0))
  OR (holder IS NOT NULL AND ("holderEnc" IS NULL OR length("holderEnc") < 67 OR substring("holderEnc" from 1 for 4) <> 'RFYV'::bytea OR (length("holderEnc") - 35) % 32 <> 0))) AS cuentas_sin_cifrar,
  (SELECT count(*) FROM persons p WHERE (NULLIF(btrim(p.cbu), '') IS NOT NULL OR NULLIF(btrim(p."bankAlias"), '') IS NOT NULL OR NULLIF(btrim(p."bankName"), '') IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM person_bank_accounts a WHERE a."personId" = p.id)) AS deprecadas_sin_cuenta,
  (SELECT count(*) FROM audit_logs) AS registros_de_auditoria_a_sellar;
```

- **Qué hace la migración** (`retiro_del_texto_en_claro`): quita los disparadores de transición, comprueba lo de arriba y, solo si
  da 0, vacía el texto donde hay una copia cifrada válida y las columnas bancarias deprecadas (las de personas con cuenta y las en blanco), instala el disparador que
  no deja texto junto a un cifrado y agrega `audit_logs.piiKeyVersion` con sus dos índices parciales. Si la comprobación falla,
  la migración entera se deshace, no cambia nada y el mensaje dice cuántas filas faltan: se espera al relleno de PR3
  (`--verificar` en 0) y se vuelve a desplegar. Prisma deja la migración como fallida y **cualquier arranque posterior, también el de la imagen anterior, se corta con `P3009`** hasta que se la resuelva: por eso la consulta previa de arriba (la misma comprobación de la guarda, de solo lectura) se corre siempre antes de desplegar, y si la migración se negó hay que correr `prisma migrate resolve --rolled-back 20261203062700_retiro_del_texto_en_claro` **antes** de volver a desplegar o de volver atrás. Para reintentar:
  `prisma migrate resolve --rolled-back 20261203062700_retiro_del_texto_en_claro` y `migrate deploy`. El ensayo de migraciones
  (verificación 91) no tiene atajos: su semilla `seed-zzz-retiro-del-texto-en-claro.sql` deja a los datos sintéticos copias cifradas
  ficticias, con la forma de un sobre, y las cuentas que faltaban, así que la guarda pasa por sus propios medios. Para una persona
  con un dato bancario real y sin cuenta (la guarda lo cuenta como `deprecadas_sin_cuenta`), se crea la cuenta por la API y se
  reintenta.
- **Después de arrancar.** El relleno de la API sella la auditoría anterior en lotes y en segundo plano (no frena la salud:
  `/api/health` no cuenta la auditoría). `cifrar-datos-personales --verificar` ya informa también `registros de auditoría`
  pendientes y comprueba que lo sellado abre; sale con 0 solo cuando no queda nada pendiente. Los registros viejos del piloto se
  sellan una sola vez; un lote de 100 por transacción.
- **Límite de la vuelta atrás.** PR5 → PR3 (con la migración ya aplicada con éxito): seguro **solo con el arreglo de `lockedIdentity` (commit `11cc1f35`)**: sin él, una
  edición de DNI o de tipo atendida por PR3 sobre una ficha sin texto en claro borra el CUIT o el DNI. PR3 lee lo cifrado, y lo que escriba en claro lo vacía
  `realfy_pii_plaintext_null` (las filas nuevas de auditoría quedan sin `piiKeyVersion` y las sella el relleno al volver a PR5, siempre que se creen dentro de la hora
  siguiente a la migración: ver «Auditoría sin revisar» abajo). Con PR3 en marcha, su `--verificar` informa todas las filas como
  discrepancias (compara con el texto, que ahora es `NULL`) y `GET /audit-logs` muestra los `{"$sealed": …}` sin abrir. PR5
  → PR2 o anterior: **no se puede**, porque leería el texto en claro vacío; hace falta restaurar la copia cifrada previa. Con PR8b desplegado
  tampoco se vuelve a PR5: las columnas ya no existen (ver el apartado siguiente).
- **Sin clave.** Con el texto en claro retirado, sin `DATA_MASTER_KEY_V<n>` no se puede leer un documento (503
  `DATA_KEY_UNAVAILABLE`) ni escribir uno ni registrar un cambio que lo lleve (503). La salud de `files` ya frena el despliegue.
- **Auditoría sin revisar (`piiKeyVersion` en `NULL`).** Es el estado de lo que existía antes del retiro: el relleno lo sella con la
  clave real. Una fila `NULL` creada más de una hora después de aplicada la migración no se sella ni se muestra como vieja: el
  relleno la informa como fallida (sin su valor) y `GET /audit-logs` la trata como sellada manipulada. Las altas nuevas escriben
  siempre la versión de la clave o `0`.
- **Revisión de la auditoría sellada.** Un valor sellado que no abre, o un texto en claro dentro de una fila ya sellada, aparece
  en `GET /audit-logs` como `{ "$unreadable": true }` y deja una fila `audit.sealed` / `DECRYPT_FAILED` en el registro de accesos
  sensibles; hay que revisarlo como un incidente de seguridad.

### Eliminación de las columnas en claro (PR8b)

**No desplegar hasta que PR5 lleve 7 días en el piloto sin incidentes, con `cifrar-datos-personales --verificar` en 0 en demo y
piloto y una copia cifrada de la base con el ensayo completo hecho sobre ella.** La rotación de la clave (PR8a) no lo necesita: se
rota igual con las columnas vacías, y por eso va en un pedido aparte que se despliega antes. La migración `eliminacion_de_las_columnas_en_claro` borra para siempre las
columnas que PR5 había dejado vacías: `persons.cuit`, `dni`, `cbu`, `bankAlias`, `bankName`, `person_bank_accounts.cbu`, `alias`,
`holder`, el único `persons_tenantId_cuit_key` y el disparador `realfy_pii_plaintext_null`.

- **Consulta previa (solo lectura).** La misma de PR5 (con `btrim`), que tiene que dar 0 en `personas_sin_cifrar`, `cuentas_sin_cifrar`
  y `deprecadas_sin_cuenta`, y la de los únicos de identidad, que tiene que devolver las dos filas:

  ```sql
  SELECT indexname FROM pg_indexes WHERE indexname IN ('persons_cuitBidx_unique', 'persons_dniBidx_unique');
  ```

  El procedimiento de vuelta atrás de PR3 a PR2 los borra a mano: si alguna vez se hizo en un ambiente, la migración se niega. Antes de borrar, la migración repite esa comprobación en un bloque `DO` con la misma función de PR5
  (`realfy_pii_envelope_ok`: un sobre ausente, vacío o con otra forma no vale): si falta alguna copia cifrada válida, o falta alguno de los dos únicos de identidad sobre los índices ciegos (desde PR5 son la única unicidad real), falla entera, no
  cambia nada y dice cuántas filas son (es preferible que falle a perder un dato). No tiene atajos: ningún ambiente la salta, y el
  ensayo de migraciones llega con el texto ya vaciado por PR5 y las copias ficticias de su semilla. Las columnas bancarias deprecadas de
  la persona se eliminan junto con las demás: S9 (#343) se las delegó a esta migración.
- **Si la guarda se niega (`P3009`).** Prisma deja la migración como fallida y **cualquier arranque posterior, también el de la imagen
  anterior, se corta con `P3009`** hasta que se la resuelva. Antes de volver a desplegar (o de volver atrás) se corre
  `prisma migrate resolve --rolled-back 20261203064100_eliminacion_de_las_columnas_en_claro` (dentro del contenedor:
  `railway ssh --service api 'cd /app && ./node_modules/.bin/prisma migrate resolve --rolled-back 20261203064100_eliminacion_de_las_columnas_en_claro --schema apps/api/prisma/schema.prisma' </dev/null`), se deja terminar el relleno
  (`--verificar` en 0 pendientes y 0 discrepancias) y se redespliega. Por eso la consulta previa se corre siempre antes de desplegar.
  Una vez aplicada la migración el camino es solo hacia adelante: no hay `rolled-back` ni imagen anterior que valga.
- **Después de arrancar.** El relleno de la API ya no tiene nada que cifrar (queda sellar la auditoría anterior y verificar), y
  `/api/health` da `pii: ok` siempre. `cifrar-datos-personales --verificar` sigue comprobando que todo lo cifrado abre y que los
  índices coinciden.
- **Vuelta atrás: no se puede sin restaurar la copia previa.** La imagen de PR5 pide las columnas borradas. Por eso se despliega
  primero en demo y se espera un ciclo de uso antes del piloto.

### Rotación de la clave maestra de datos (PR8a)

Se rota cuando hay que retirar una versión de la clave (por antigüedad, por un cambio de custodia o porque se filtró). El comando
`rotar-clave-de-datos` lo hace todo en un solo recorrido, para que quede una sola clave en uso: los campos cifrados de personas y
cuentas, los valores sellados de la auditoría, los índices ciegos de cada inmobiliaria, las bajas de comunicaciones de personas
suprimidas (HMAC) y las claves de datos de los archivos (la misma nueva envoltura de `ops:rewrap`, que no toca ningún objeto del
bucket). Los datos asociados de cada valor no cambian: lo que sale de la API es lo mismo.

**Antes (en la máquina de quien opera):**

1. Generar `DATA_MASTER_KEY_V<N>` y dejarla en custodia con su huella (ver «Clave maestra de datos»).
2. Copia cifrada de la base (#251) y ensayo sobre ella: `rotar-clave-de-datos --a <N>` en seco y después con `--aplicar`, y
   `--verificar` dos veces. La rotación no es reversible sin esa copia (los valores viejos dejan de existir en la base).
3. Contar las bajas de comunicaciones que no se podrán recalcular (ver «Bajas de comunicaciones» abajo) y revisar las que
   están mal formadas:

   ```sql
   SELECT count(*) FILTER (WHERE address ~ '^hmac:[0-9]{1,5}:[0-9a-f]{32}$') AS bajas_hmac,
          count(*) FILTER (WHERE address LIKE 'hmac:%' AND address !~ '^hmac:[0-9]{1,5}:[0-9a-f]{32}$') AS mal_formadas
   FROM contact_consents;
   ```
4. `cifrar-datos-personales --verificar` en 0 antes de aplicar: una discrepancia previa es justo lo que puede trabar la
   reindexación de una inmobiliaria.

**En el ambiente:**

1. Cargar `DATA_MASTER_KEY_V<N>` junto a la anterior y `DATA_MASTER_KEY_ACTIVE=<N>`; desplegar. Al arrancar se sella el testigo de
   la versión N (`files: ready`). Lo nuevo ya se cifra con la N; lo anterior sigue abriendo con su versión.
2. Ver el ambiente y copiar la base y su huella (no se escriben a mano). **La huella de la clave nueva se compara con la de la
   custodia (los dos gestores), no con la de este comando:** es el paso que evita rotar con una clave pegada mal o generada dos
   veces. Se pasa a `--aplicar` como `--huella-clave`, y el comando se niega si no coincide con la cargada:

   ```bash
   railway ssh --service api 'cd /app && node apps/api/dist/main.js rotar-clave-de-datos --env-check' </dev/null
   ```

3. Informe en seco (no escribe): cuántas personas, cuentas, registros de auditoría, inmobiliarias, bajas y archivos siguen con otra
   versión.

   ```bash
   railway ssh --service api 'cd /app && node apps/api/dist/main.js rotar-clave-de-datos --a <N>' </dev/null
   ```

4. Aplicar, con la base, su huella, la huella de la clave nueva **de la custodia** y quién lo corre (queda en el registro de
   accesos de cada archivo). También se puede dar la huella de la custodia en `DATA_KEY_CUSTODY_FINGERPRINT`:

   ```bash
   railway ssh --service api 'cd /app && node apps/api/dist/main.js rotar-clave-de-datos --a <N> --aplicar --base <nombre> --huella-base <huella> --huella-clave <huella de la custodia> --operator <quién>' </dev/null
   ```

   Es reanudable: se puede cortar (o puede fallar una fila) y volver a correr; solo toca lo que sigue en otra versión. Sale con 0
   cuando nada queda en otra versión y sin errores, con 1 si quedan pendientes o errores, con 2 por un error de uso, una base o una
   huella de clave que no coinciden o un destino que no es la versión activa.
5. Verificar dos veces, sin escribir: `rotar-clave-de-datos --a <N> --verificar`. Si algún escritor leyó la versión vieja del
   índice mientras se rotaba, la verificación nombra la ficha (`persons <id> cuitBidx`), dice cuántas son y con qué comando se
   corrigen: volver a correr `--aplicar`, que revisa también las inmobiliarias ya rotadas y corrige solo las fichas cuyo índice
   no es el que les corresponde (`fichas con el índice de otra versión que se corrigieron`). Después se verifica de nuevo hasta
   que dé 0.
6. Retirar la versión vieja **solo cuando el informe de `--aplicar` muestra `versiones en uso: V<N>`**: la variable
   `DATA_MASTER_KEY_V<anterior>` se quita del servicio y se despliega. La custodia conserva esa clave mientras haya copias de la
   base o del almacenamiento envueltas con ella (plan de seguridad §3.3). Si la API arranca sin una versión que sigue en uso, la
   salud da 503 (`key-missing`) y Railway no pasa al despliegue nuevo.

**Cómo funciona, y qué mirar:**

- Los campos y la auditoría se vuelven a sellar por lotes (200 filas, 100 de auditoría) con la fila tomada `FOR NO KEY UPDATE`.
  Cada valor se abre antes de sellarlo: uno que no abre queda como error (tabla, id y campo, nunca el valor) y no se toca.
- Cada inmobiliaria se reindexa en **una** transacción con su fila de `tenants` tomada `FOR UPDATE`: los escritores la toman
  `FOR KEY SHARE`, así que esperan unos segundos y nunca calculan un índice con la versión vieja a medias. Si algo falla, esa
  inmobiliaria queda entera en la versión vieja. Una inmobiliaria muy grande puede tardar; el tope de la transacción es de 10 minutos.
  Mientras dura, **todas** las escrituras de esa inmobiliaria esperan (la clave foránea a `tenants` toma el mismo bloqueo, también la
  auditoría de cada pedido): se corre fuera de horario. Si el informe trae `tenants <id>` como error, se vuelve a correr; el error
  nombra además la ficha (`persons <id> indice`) cuando una sola causó la falla.
- **No toca `ARCA_MASTER_KEY`** (la clave de los certificados de ARCA): es otra clave. Se rota con la imagen anterior ya retirada
  del servicio: Railway mantiene unos segundos el despliegue viejo, con la versión activa anterior.
- **Bajas de comunicaciones.** La baja de una persona suprimida solo guarda el HMAC de su dirección (`hmac:<versión>:<hex>`): no
  se puede volver a calcular si la dirección no existe en ninguna ficha. El comando las reescribe con la versión N cuando la
  dirección sigue en una ficha o en una baja que la guarda en claro; las demás conservan su versión, **se siguen respetando**
  (la consulta prueba el HMAC de todas las versiones configuradas) y se cuentan en `bajas de comunicaciones sin dirección conocida`.
  Mientras haya alguna, esa versión de la clave sigue en `versiones en uso` y **no se puede retirar**: toda supresión de una
  persona deja una, así que con una sola supresión en la inmobiliaria la versión vieja queda configurada (y en custodia). Es un
  costo conocido (ADR-0027, apéndice de PR8a): después de rotar se retira la clave vieja solo si ese número es 0; si no, la
  variable sigue en el servicio. Si la rotación se hizo porque la clave vieja se filtró, esa clave sigue cargada: hay que
  tenerlo en cuenta al decidir la rotación. El comando sale con 0 igual (esas bajas no cuentan como pendientes): lo que dice
  si la versión vieja se puede retirar es `versiones en uso`, no el código de salida.
- Una fila que empieza con `hmac:` pero no tiene el formato completo (`hmac:<versión>:<32 hexadecimales>`) no es una baja: no
  cuenta como versión en uso, no se toca y el informe la cuenta (`filas de bajas con formato inválido`). Hay que revisarla a mano.
- Sale con 1 (no con error de uso) si algún archivo no se verifica: el objeto cifrado tiene que coincidir con su hash y abrir con
  el sobre nuevo.

### Almacén de archivos cifrados

Desde este cambio existe el almacén de archivos privados (ADR-0024): cada archivo se guarda cifrado con su propia
clave de datos en un bucket privado aparte, con una clave opaca `v1/<inmobiliaria>/<archivo>`, y se lee solo por
`GET /api/files/:id`, que comprueba la inmobiliaria, el origen del pedido, el rol, la política de lectura y la
entidad dueña, y deja una fila en `sensitive_access_logs` por cada apertura concedida y por los rechazos (el detalle de
qué se registra y qué no está en `docs/api.md`, «Archivos privados»). Guardan ahí el Libro IVA que genera el sistema
y los PDF de boletas (subidos o recibidos por correo); los documentos de persona, las fotos de reclamos y de
propiedades pasan de a uno en los pedidos siguientes y, mientras tanto, siguen como describe «Almacenamiento de
imágenes» (los documentos de persona ya cargados los sigue viendo todo rol que ve la ficha: el permiso
`persons.files` todavía no los alcanza). Los libros y las boletas anteriores conservan su clave en el almacenamiento
anterior y se siguen viendo (el libro por la API, la boleta por un enlace temporal) hasta que la migración de
archivos (S8) los pase al almacén; a partir de entonces el aviso del libro ya no lleva ninguna dirección.

**Variables** (servicio `api`):

| Variable | Por defecto | Para qué |
|---|---|---|
| `S3_PRIVATE_BUCKET` | `realfy-files` | Bucket de los objetos cifrados. Sin política anónima. |
| `S3_PUBLIC_BUCKET` | `realfy-public` | Bucket de las copias públicas de las fotos publicadas (lo usa el paso de las fotos de propiedades). Política anónima de solo lectura sobre `m/*`. |
| `FILES_A_HOURLY_ALERT` | `30` | Archivos distintos de clase A (documentos de personas) que un usuario puede abrir en una hora antes de que se avise a los Admin. |
| `FILES_A_DAILY_LIMIT` | `150` | Archivos distintos de clase A que un usuario puede abrir en 24 horas; el siguiente responde 429 `FILE_VOLUME_LIMIT`. |
| `FILES_PDF_UPLOADS` | (encendido) | Los documentos de persona admiten PDF por defecto; con `off` un PDF responde 400 `PDF_UPLOADS_DISABLED`. Los PDF de afuera se sirven siempre como adjunto, con `nosniff` y `sandbox`; el riesgo residual está aceptado hasta cumplir las condiciones previas del ADR-0024 (adenda del 1 de diciembre de 2026). |
| `S3_TIMEOUT_MS` | `30000` | Tiempo máximo de cada operación del almacenamiento (pedido y cuerpo); conectar tiene 5 s. Al vencer, 502 `FILE_STORAGE_UNAVAILABLE`. |
| `CORS_ORIGINS` | `http://localhost:3000` | Ya existía (CORS). Además, un pedido de archivo con un `Referer` que no es uno de estos orígenes se rechaza: tiene que incluir el de la web del ambiente. |

El almacén usa la misma dirección y las mismas credenciales que el resto (`S3_ENDPOINT`, `S3_REGION`,
`S3_ACCESS_KEY`, `S3_SECRET_KEY`) y es S3 compatible: hoy el MinIO de Railway, y Cloudflare R2 cuando tenga
credenciales, sin cambiar código. **La API no crea estos buckets al arrancar**: los crea quien opera el ambiente,
con su política, antes de desplegar el primer flujo que guarde en el almacén. Un valor inválido de los umbrales usa
el de por defecto.

**Crear los buckets** (con el cliente `mc` contra el almacenamiento del ambiente, con las credenciales de
administración):

```bash
mc alias set realfy https://<storage> <usuario-admin> <clave-admin>
mc mb realfy/realfy-files
mc anonymous set none realfy/realfy-files
mc mb realfy/realfy-public
cat > publica.json <<'JSON'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::realfy-public/m/*"]}]}
JSON
mc anonymous set-json publica.json realfy/realfy-public
```

**Sin `mc`** (el cliente de MinIO ya no se descarga de forma confiable): los mismos buckets y la misma política con la
línea de comandos de AWS o con Python y `boto3`, contra el mismo endpoint y las credenciales de administración:

```bash
export AWS_ACCESS_KEY_ID=<usuario-admin> AWS_SECRET_ACCESS_KEY=<clave-admin> AWS_DEFAULT_REGION=us-east-1
E=https://<storage>
aws --endpoint-url "$E" s3api create-bucket --bucket realfy-files
aws --endpoint-url "$E" s3api create-bucket --bucket realfy-public
# publica.json es el mismo del bloque anterior (solo s3:GetObject sobre m/*)
aws --endpoint-url "$E" s3api put-bucket-policy --bucket realfy-public --policy file://publica.json
aws --endpoint-url "$E" s3api get-bucket-policy --bucket realfy-files   # debe fallar: NoSuchBucketPolicy
aws --endpoint-url "$E" s3api get-bucket-policy --bucket realfy-public
```

```python
import json, boto3
s3 = boto3.client("s3", endpoint_url="https://<storage>", region_name="us-east-1",
                  aws_access_key_id="<usuario-admin>", aws_secret_access_key="<clave-admin>")
s3.create_bucket(Bucket="realfy-files")   # privado: sin política
s3.create_bucket(Bucket="realfy-public")
s3.put_bucket_policy(Bucket="realfy-public", Policy=json.dumps({
    "Version": "2012-10-17",
    "Statement": [{"Effect": "Allow", "Principal": {"AWS": ["*"]}, "Action": ["s3:GetObject"],
                   "Resource": ["arn:aws:s3:::realfy-public/m/*"]}]}))
print(s3.get_bucket_policy(Bucket="realfy-public")["Policy"])
```

Después, en el servicio `api` de cada ambiente: `S3_PRIVATE_BUCKET=realfy-files`, `S3_PUBLIC_BUCKET=realfy-public` y
`PUBLIC_MEDIA_BASE_URL` (el origen público del bucket de copias, el mismo en la API y en la web). Con estas herramientas
la comprobación 2 de abajo es la `get-bucket-policy` de arriba: `realfy-files` sin política y `realfy-public` con solo
`s3:GetObject` sobre `m/*`.

**Qué comprobar después de desplegar:**

1. `curl https://<api>/api/health` responde `"files":"ready"` y `"pdf":"ready"`.
2. `mc anonymous get realfy/realfy-files` dice `none`, y `mc anonymous get-json realfy/realfy-public` muestra solo
   `s3:GetObject` sobre `m/*` (sin `s3:ListBucket`).
3. `GET /api/files/00000000-0000-4000-8000-000000000000` con una sesión del personal responde 404
   `FILE_NOT_FOUND`, y sin sesión, 401.
4. En la base: `SELECT tgname FROM pg_trigger WHERE tgrelid = 'sensitive_access_logs'::regclass AND NOT tgisinternal;`
   lista `sensitive_access_logs_no_update` y `sensitive_access_logs_no_truncate`. El registro es de solo inserción:
   un `UPDATE`, `DELETE` o `TRUNCATE` sobre esa tabla falla. El dueño de la base puede quitar el disparador; por eso
   el registro también viaja en la copia diaria cifrada de la base.

**Fotos públicas de las propiedades.** La API copia en claro al bucket `realfy-public` las fotos de las propiedades
publicadas y las retira al dejar de estarlo (ADR-0024, adenda S6); la web, el micrositio y el aviso para copiar usan
`PUBLIC_MEDIA_BASE_URL` para armar la dirección. Antes de desplegar este cambio, en cada ambiente (piloto y demo):

1. Los dos buckets existen (`realfy-files`, privado, y `realfy-public`, con la política de arriba). **La demo también
   los necesita**: sin ellos la subida de fotos responde 502 `FILE_STORAGE_UNAVAILABLE`.
2. `PUBLIC_MEDIA_BASE_URL` está definida en la API y en la web con el origen público del bucket de copias (el dominio
   de medios o el dominio público del servicio `storage` más `/realfy-public`), y ese origen sirve `m/*` sin sesión.
3. La API tiene credenciales de escritura y borrado sobre `realfy-public` (no necesita crear ni listar).

Se comprueba subiendo una foto a una propiedad sin publicar (el bucket público no gana ningún objeto), publicando su
aviso en el micrositio (`m/<uuid>.jpg` y `m/<uuid>-t.jpg` aparecen y el micrositio las muestra) y pausando el aviso
(desaparecen). Un `HEAD` anónimo a `<PUBLIC_MEDIA_BASE_URL>/m/<uuid>.jpg` de una publicada da 200 y, retirada, 403 o
404. Una pasada cada 15 minutos (`public-media-sync`, en la API) retira las copias de avisos vencidos y de operaciones
que dejaron de estar disponibles; sus líneas de registro son `Public media sync: ...` y solo aparecen si hubo algo
que publicar, retirar o reintentar. Las fotos anteriores al almacén se pasan con `ops:migrate-files` (S8, antes de la limpieza); después de las fotos, la migración
corre `PublicMediaScheduler.syncAll()` para las propiedades publicadas.

**Versiones de la clave maestra en uso.** Con el almacén, la API se niega a quedar lista si falta una versión de la
clave maestra que todavía envuelve la clave de algún archivo guardado (también de uno eliminado en forma lógica, que
se puede restaurar). Para saber qué versiones usan los archivos:

```sql
SELECT get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6) AS version, count(*)
FROM stored_files GROUP BY 1 ORDER BY 1;
```

**Revisión de los PDF.** Cada PDF que se guarde se revisa en un grupo de dos hilos (`worker_threads`) que corren
`dist/pdf-inspector.worker.js`, un segundo archivo que deja el build junto a `dist/main.js` (la imagen lleva todo
`dist`): el analizador de la estructura, pdf.js y la comparación de lo que leyeron los dos (ADR-0024), con 5 s,
256 MB, 200 páginas y 2000 anotaciones como máximo por PDF, una cola de 8 y 10 s de espera (al pasarlas, 503
`FILES_BUSY`). Una inmobiliaria no ocupa los dos hilos a la vez ni más de la mitad de la cola. El servicio necesita
además `node_modules/unpdf` en tiempo de ejecución (ya lo usa la lectura de boletas). En producción el trabajador es
siempre el compilado: sin él no arranca (en desarrollo y pruebas, el fuente con ts-node). Lo que no se puede revisar
dentro de esos topes se rechaza como `PDF_UNVERIFIABLE`, y el motivo queda en el registro de la API (`PDF rechazado
(...)`). Al arrancar, la API revisa un PDF mínimo: si el hilo no arranca (falta el archivo del trabajador o `unpdf`, o
la versión de pdf.js no tiene el lugar donde se engancha la comparación), `/api/health` responde 503 con
`"pdf":"unavailable"` y Railway no reemplaza el despliegue que funciona. **Actualizar `unpdf`** (hoy 1.8.1, versión
fija) exige revisar ese enganche (`pdf-inspector.worker.ts`) y correr las pruebas del inspector: si cambió, la salud
lo dice antes de desplegar.

Tiempos medidos con el trabajador compilado, en local (2026-11-30): arrancar un hilo, 0,1 a 1,6 s (se paga una vez);
un escaneo de 2 páginas, 2 ms; de 30 páginas (12 MB), 40 ms; de 12 páginas a 300 ppp (17 MB), 45 ms; un documento de
texto de 60 páginas, 0,7 s, y de 150 páginas, 1,3 s (pdf.js tarda unos 9 ms por página). Con 200 páginas como tope, lo
más lento legítimo queda cerca de 1,7 s; los 5 s dejan tres veces de margen. Topes de tamaño por propósito: 10 MB un
documento de persona, 15 MB un documento del contrato, 5 MB una boleta. Cada usuario puede guardar 20 PDF por minuto
y cada inmobiliaria 60 (429 `PDF_UPLOAD_RATE_LIMITED`; con `RATE_LIMIT_DISABLED=1`, solo en desarrollo y pruebas, no
rige). El límite es por proceso: alcanza con la réplica única de la API.

**Comprobar el build** antes de desplegar un cambio que toque el inspector:

```bash
pnpm --filter @realfy/api build
ls apps/api/dist            # main.js y pdf-inspector.worker.js
```

y, ya desplegado, `curl https://<api>/api/health` responde `"pdf":"ready"`.

**Registro de accesos: crecimiento.** La tabla es de solo inserción y no se purga (el disparador lo impide). Con el
uso del piloto crece poco; los 404 por ids inexistentes se registran con tope por usuario y hora, y los 503
`FILES_BUSY`, uno por usuario y minuto, para que nadie la llene. La retención (la IP y el navegador del personal son datos personales) se va a hacer con particiones mensuales
que el dueño de la base quita con su propio procedimiento, cuando haga falta.

**Antes de conectar una subida de PDF al almacén** (documentos de persona, y sobre todo boletas recibidas por correo
de remitentes externos), el pedido que la conecte tiene que cumplir las condiciones previas del ADR-0024: normalizar
el PDF antes de guardarlo (reescribirlo con una herramienta como `qpdf`, sin flujos de objetos, con los flujos
descomprimidos y sin actualizaciones incrementales, y revisar el resultado; o convertir a imágenes los documentos de
identidad), probar contra lectores de escritorio reales y ampliar la prueba diferencial a los valores. Hasta entonces,
ningún flujo guarda PDF en el almacén.

**Pendiente de este almacén:** la API sigue usando las credenciales generales del almacenamiento (el usuario propio
`realfy-api`, limitado a sus buckets, llega con el cambio de proveedor), y si el proceso muere entre la escritura de un
objeto y la de su fila queda un objeto suelto que no se puede abrir: el barrido que los limpia llega con la migración
de lo existente.

**Migración.** `20261130093700_almacen_de_archivos_cifrados` solo agrega: los tipos, `stored_files`,
`sensitive_access_logs`, seis restricciones de `stored_files` (la clase y el tipo de dueño que corresponden al
propósito, también para un propósito que se sume al tipo sin su dueño, una miniatura siempre con su original y a lo sumo una por original, la clave del objeto es la de su fila y su
inmobiliaria, el sobre tiene 67 bytes y el hash es SHA-256 en hexadecimal) y los disparadores. No toca ninguna fila
existente, así que el código anterior sigue funcionando si se aplica antes de que el nuevo pase el chequeo de salud.

### Facturación electrónica: migraciones, despliegue, vuelta atrás y bitácora

**Migraciones.** Cuatro migraciones llevan este cambio, todas después de lo que había en `main` (y una quinta, posterior, completa el cobro de las notas de débito anteriores: ver «Notas de débito anteriores sin cobro»):
`20261129155100_emision_con_reserva_ambiente_y_libro_iva_por_emisor`, `20261129155200_recuperacion_de_emisiones_ticket_y_libros_anteriores`,
`20261129155250_reserva_del_intento_de_emision` (columna `reservedAt`) y `20261129155300_retiro_de_las_marcas_de_emision_de_cobros`.
Se ensayan con las verificaciones 41, 42 y 43 de `scripts/migration-rehearsal.sh` (la 43 siembra una marca de cada resultado en
`seed-marcas-de-emision.sql` y comprueba cada conversión).

**Orden del despliegue de la migración que retira las marcas de emisión.** La tabla `payment_invoicing_claims` se elimina:
1. **Frenar la instancia anterior de la API antes de migrar** (o desplegar sin que dos versiones corran a la vez). Una instancia
   vieja que siga viva escribiría en una tabla que ya no existe y sus emisiones sobre cobros fallarían a medio camino.
2. Aplicar la migración (`prisma migrate deploy`) y arrancar la instancia nueva.
3. Al arrancar y cada 5 minutos, la conciliación resuelve los intentos heredados: consulta a ARCA por su serie y número, los
   registra por el camino protegido si el comprobante existe y los cierra si ARCA confirma dos veces que no existe.

**Antes de desplegar, en un ambiente con ARCA real.** Contar las marcas vivas con una consulta de solo lectura (no cambia nada):

```sql
SELECT
  count(*) FILTER (WHERE "authorizedAt" IS NOT NULL AND "cae" IS NOT NULL) AS autorizadas_sin_guardar,
  count(*) FILTER (WHERE "authorizedAt" IS NULL AND "numero" IS NOT NULL)   AS con_cae_pedido_sin_respuesta,
  count(*) FILTER (WHERE "numero" IS NULL)                                   AS sin_serie_ni_numero
FROM payment_invoicing_claims c
WHERE COALESCE(c."outcome", '') NOT IN ('Rechazado', 'NoEmitido', 'CobroAnulado')
  AND NOT EXISTS (
    SELECT 1 FROM comprobantes k
    WHERE k."paymentId" = c."paymentId" AND c."numero" IS NOT NULL AND k."numero" = c."numero" AND k."cbteTipo" = c."cbteTipo"
  );
```

Con todo en cero no hay nada que migrar. Cada marca de la primera columna ya tiene su CAE: se registra sola con el mismo CAE. Las de la
segunda se consultan en ARCA por serie y número, pero **un heredado sin CAE solo se registra como suyo si lo que devuelve ARCA coincide
con lo que la marca sabía del cobro** (documento del receptor, total y una fecha cercana al pedido) **y ningún otro intento ni
comprobante de la serie tiene ese número**: si no, queda para que un Admin lo resuelva a mano y llega un aviso a la gerencia. Es
mejor esperar a que esas marcas terminen (unos minutos) antes de desplegar que migrarlas.

**Qué mirar después de migrar la tabla de marcas.**
- *Pantalla «Emisiones sin resolver» (Configuración fiscal):* los intentos heredados (se reconocen por su motivo «marca de emisión
  heredada») tienen que ir desapareciendo solos; los que sigan ahí, verificarlos en ARCA y reintentarlos o liberarlos.
- *Auditoría de los cobros:* cada marca sin resolver dejó una fila `payment.invoicing-claim.migrated` (con todo lo que sabía) o
  `payment.invoicing-claim.discarded` (nunca pidió el CAE). Una marca cuyo número chocaba con otro de la serie se creó igual, sin
  número (`payload.legacy` lo conserva) y lo dice en su fila. `SELECT * FROM audit_logs WHERE changes->>'operation' LIKE 'payment.invoicing-claim.%'`.
- *Los intentos heredados bloquean su cobro, no la serie.* Mientras estén sin resolver el cobro no se puede anular
  (409 `PAYMENT_INVOICE_RESULT_UNKNOWN`).

**Criterio del relleno y sus límites.**

- *Ambiente de los comprobantes que ya existen:* `simulado` si su CAE es el que devuelve el simulador
  (`12345678901234`); si no, `produccion` si la inmobiliaria tiene hoy un certificado de producción,
  `homologacion` si tiene uno de homologación y `simulado` si no tiene ninguno. **Límite:** sale del
  certificado de hoy, no del que había al emitir: lo emitido en homologación por una inmobiliaria que hoy está en
  producción queda como `produccion`. Antes de pasar el piloto a producción hay que revisar a mano los
  comprobantes anteriores a esta migración.
- *Fecha informada (`cbteFch`):* el día de emisión en hora de Argentina.
- *Copia del emisor:* los datos del emisor tal como están al migrar, no como estaban al emitir.
- *Libros IVA anteriores:* se marcan `legacy` («anterior al cambio» en la pantalla): mezclaban emisores y su
  ambiente figura como producción solo por el valor por defecto. No se ofrecen para presentar y no cuentan como
  libros de producción.
- *Comprobantes y libros nuevos:* `origin = 'plataforma'` para todo lo existente; las tablas nuevas nacen vacías.

**Advertencia.** El código anterior a estas migraciones **no puede correr con el esquema nuevo**: no completa las
columnas obligatorias de `comprobantes` (ambiente, fecha informada), no conoce la unicidad nueva del libro y escribe en
`payment_invoicing_claims`, que la última migración elimina. Si hay que volver atrás se vuelve el esquema y el código
juntos, nunca solo el código.

**Vuelta atrás: la única soportada es restaurar la copia previa.** No hay un SQL de reversión de estas cuatro migraciones:
la última retira la tabla de marcas convirtiéndolas en intentos de emisión, y deshacerla a mano no devuelve las marcas
(lo que se convirtió y lo que se emitió después no tiene forma en el esquema anterior). El procedimiento es el de
«Copias de seguridad y restauración» con la copia tomada justo antes del despliegue, más tres condiciones:

1. **Solo si después del despliegue no se autorizó ningún comprobante real.** Restaurar la copia previa borra de la base
   todo lo emitido después, y un comprobante con CAE de homologación o de producción ya existe en ARCA: perderlo es un
   problema fiscal. Antes de restaurar, en la base desplegada (solo lectura):

   ```sql
   SELECT environment, count(*) FROM comprobantes
   WHERE "createdAt" >= '<hora UTC del despliegue>' AND environment <> 'simulado'
   GROUP BY environment;
   SELECT status, environment, count(*) FROM emission_attempts
   WHERE "createdAt" >= '<hora UTC del despliegue>' AND status IN ('EnCurso', 'SinGuardar', 'Autorizado')
   GROUP BY status, environment;
   ```

   Con alguna fila fuera de `simulado`, **no se restaura**: se sigue adelante con el esquema nuevo y se corrige hacia
   adelante. En demo (todo simulado) se puede restaurar sin esa restricción.
2. **Exportar antes lo que se pierde** (cobros, recibos y movimientos cargados después del despliegue): se vuelven a cargar
   a mano después de restaurar.
3. **Con el servicio de la API detenido** mientras se restaura (abajo), y se vuelve a desplegar el commit anterior
   (`da65fc2a` para esta facturación) desde su copia limpia.

Después de restaurar, `prisma migrate status` tiene que mostrar las migraciones del commit anterior y ninguna de las
cuatro de este cambio; `prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma`
(con el `schema.prisma` del commit anterior) tiene que decir «No difference detected».

**Cómo se despliega (ensayado en demo el 29 nov).** Railway, por defecto, deja viva la instancia vieja durante el build,
la migración (que corre al arrancar la nueva) y el chequeo de salud (hasta 300 s): en esa ventana la versión vieja
escribiría en `payment_invoicing_claims`, que ya no existe. Por eso se detiene antes:

1. Desde un directorio enlazado explícitamente al proyecto y al ambiente (`railway link`), comprobar con `railway status`
   que el proyecto, el ambiente y el servicio son los que corresponden. `railway down` no acepta `--project`: actúa
   sobre lo que está enlazado.
2. `railway down --service api --environment <ambiente> -y`. El despliegue anterior pasa a REMOVED y `/api/health`
   responde 404.
3. Desde la copia limpia del commit (`git archive`, ver «Despliegue controlado»):
   `railway up --service api --environment <ambiente> --detach`. Ya no hace falta `--no-gitignore`: el único archivo
   versionado que caía en un `*.pem` de un `.gitignore` global (el certificado de prueba del cifrado) ahora es
   `apps/api/src/common/crypto/fixtures/test-cert.pem.txt`. Desde una copia de `git archive` la opción tampoco sube nada
   de más, así que usarla no hace daño.
4. El corte esperado es de unos **2 minutos** (en demo, 1 min 45 s del `railway down` al despliegue en SUCCESS), sin
   ningún momento con dos versiones a la vez. En `piloto` se avisa a la inmobiliaria antes.
5. Después: `/api/health` en 200 con `files: ready`, las migraciones aplicadas iguales a las del commit
   (`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name`) y la
   verificación del certificado (abajo).

**El certificado de ARCA antes y después del despliegue.** La clave privada de un certificado cargado antes de este
cambio se cifró con una clave de datos que nunca se guardó (solo se guardó la del certificado), así que **no se puede
recuperar con nada que tenga el servidor**: `ARCA_MASTER_KEY` envuelve claves de datos, no la clave privada, y la única
envuelta que existe es la del certificado (que no abre la clave: CP-1951). La migración agrega `keyDekWrapped` vacía y
ese certificado queda inutilizable (`keyReadable: false`, 422 `CERT_KEY_UNREADABLE` al pedir un ticket) hasta reemplazarlo
desde Configuración fiscal. La pantalla de configuración fiscal y el panel lo avisan. **Ojo:** en esa misma época la
auditoría no tapaba la clave privada, así que una subida de entonces pudo dejarla en texto plano en `audit_logs`. Por eso,
en este orden:

1. **Buscar en la auditoría** con la consulta de solo lectura de «Depuración de la bitácora» (abajo). Recorre TODA la
   tabla, no solo las inmobiliarias que hoy tienen certificado, y no imprime ningún contenido: por cada fila da su id, la
   inmobiliaria, la fecha y qué aparece en ella (`tiene_clave`, `tiene_certificado`).
2. **Recorrer cada fila que devuelva**, también las de inmobiliarias que ya reemplazaron o borraron su certificado:
   - **Con `tiene_clave` (aparece `keyPem` sin tapar o un bloque `PRIVATE KEY`):** la clave privada está expuesta, también en
     el WAL y en las copias de respaldo. Si ese certificado lo emitió ARCA (abajo), **revocarlo en ARCA aunque ya no esté en
     uso**, y si es el que la inmobiliaria tiene hoy, **no volver a subir el mismo**: generar una clave y un certificado
     nuevos y subir el nuevo desde Configuración fiscal. Si la fila no trae el certificado para mirarlo, se trata como
     emitido por ARCA salvo que el archivo `.crt` de la inmobiliaria de esa fecha muestre que era uno de prueba.
   - **Solo con `tiene_certificado` (sin la clave):** el certificado es público; no hace falta revocar nada por esa fila.
3. **Depurar TODAS las filas** que devolvió la búsqueda, las de los dos casos (abajo), y repetir la búsqueda: tiene que dar 0.
4. **Volver a subir el certificado y su clave** de cada inmobiliaria con `keyReadable: false` cuya clave no apareció en el
   paso 2 (o cuyo certificado era de prueba).

**Cómo saber si un certificado lo emitió ARCA**, mirando solo datos públicos (emisor y sujeto), sin imprimir la clave:

- Del archivo del certificado que tiene la inmobiliaria: `openssl x509 -in <certificado>.crt -noout -issuer -subject -dates`.
- De la fila de la auditoría que encontró la búsqueda, pasando SOLO el certificado a `openssl` (la clave no se selecciona):

  ```bash
  psql "$DATABASE_URL" -At -c "SELECT changes->>'certPem' FROM audit_logs WHERE id = '<id>'" | openssl x509 -noout -issuer -subject -dates
  ```

Lo emitió ARCA si el emisor es la autoridad de ARCA (AFIP): `O=AFIP` con `CN=Computadores Test` en homologación o
`CN=Computadores` en producción, y el sujeto lleva `serialNumber=CUIT <cuit del emisor>`. Uno de prueba es autofirmado
(emisor igual al sujeto, por ejemplo el de demo, `CN=valdomero-homo`, `CA:TRUE`): no hace falta revocarlo, pero su fila se
depura igual.

- *Antes de desplegar* (solo lectura; dice qué certificados habrá que reemplazar o volver a subir):

  ```sql
  SELECT "tenantId", "commonName", "isProduction", "notAfter" FROM arca_certificates;
  ```

  Todos los que existan antes de este cambio quedan para reemplazar: tener a mano el certificado y su clave (los archivos
  `.crt` y `.key` que se generaron para ARCA), o lo necesario para generar uno nuevo si el paso 2 encuentra su clave.
- *Después de desplegar* (solo lectura), los que siguen sin poder usarse:

  ```sql
  SELECT "tenantId", "commonName", "isProduction" FROM arca_certificates WHERE "keyDekWrapped" IS NULL;
  ```

  Y por HTTP, con un usuario Admin de la inmobiliaria: `GET /api/invoices/certificate` (o `GET /api/invoices/environment`,
  que puede leer quien ve facturas) tiene que decir `"keyReadable": true`. Con `false`, seguir los pasos 1 a 4 y repetir la
  llamada.

**Notas de débito anteriores sin cobro** (migración `20261129224300_nota_de_debito_con_el_cobro_de_su_comprobante`). Una nota
de débito sobre un comprobante de un cobro queda en ese cobro (y, mientras no se acredite, impide anularlo). La migración
completa el cobro de las notas de débito anteriores que apuntan sin ambigüedad (un único comprobante asociado, de la misma
inmobiliaria, emisor y ambiente, con cobro) y deja una fila `comprobante.debit-note-payment-backfill` en la auditoría; se
ensaya con la verificación 50. Las que no pudo completar se listan con esta consulta de solo lectura y se revisan a mano:

```sql
SELECT nd.id, nd."tenantId", nd."issuerId", nd.environment, nd."puntoDeVenta", nd.numero, nd."cbtesAsoc"
FROM comprobantes nd
WHERE nd."cbteTipo" IN (2, 7, 12) AND nd."paymentId" IS NULL AND nd."cbtesAsoc" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM comprobantes o, jsonb_array_elements(CASE WHEN jsonb_typeof(nd."cbtesAsoc") = 'array' THEN nd."cbtesAsoc" ELSE '[]'::jsonb END) a
    WHERE o."tenantId" = nd."tenantId" AND o."paymentId" IS NOT NULL
      AND o."cbteTipo"::text = a->>'tipo' AND o."puntoDeVenta"::text = a->>'ptoVta' AND o.numero::text = a->>'nro'
  );
```

**Rescindidos anteriores** (migración `20261130002519_rescision_con_fecha_motivo_y_entrega`). La rescisión ahora pide
fecha efectiva y motivo, fija el fin de la facturación con las reglas de la entrega y deja la propiedad ocupada hasta que
vuelvan las llaves (ADR-0023). La migración agrega `terminationDate`, `terminationReason` y `deliveredAt` (admiten nulos: la
versión anterior sigue funcionando mientras conviven) y fecha los contratos ya rescindidos solo cuando se puede deducir sin
inventar: con la fila de auditoría del pedido que los rescindió (escrita a lo sumo 10 minutos después de `closedAt`), la fecha
de la rescisión y el fin real pasan al día de `closedAt` en Buenos Aires. También los que se habían prorrogado de palabra y
conservaban un fin real futuro: ese fin baja al día del cierre y el anterior queda en la auditoría (`previousActualEndDate`).
No se tocan los que tienen una liquidación en borrador o en revisión desde ese mes, una emitida de un período posterior o un
fin real ya anterior. La entrega (`deliveredAt`) se completa con ese mismo día solo si de hecho se entregó: la operación de
alquiler de la propiedad ya no figura ocupada (la rescisión anterior la liberaba) o la propiedad tiene otro contrato posterior;
si no, el contrato queda «pendiente de entrega» y sigue ocupando la propiedad. La migración no cambia el estado de ocupación
de ninguna propiedad. El motivo queda vacío. Cada uno deja una fila `termination-backfill` en la auditoría; se ensaya con la
verificación 51. Aunque la migración no los toque, la aplicación factura a un rescindido sin fecha de rescisión hasta el
menor entre su fin real y el día de su cierre. Un contrato que la versión anterior rescinda durante la convivencia queda como
los de antes. Consultas de solo lectura:

Rescindidos sin fecha de rescisión (no fechados), con sus liquidaciones desde el cierre; los que tienen borradores
posteriores se resuelven desde la ficha del contrato, que los avisa con la acción *Anular* (esos borradores ya no pasan a
revisión, aprobada ni enviada):

```sql
SELECT c.id, c."tenantId", c."closedAt", c."startDate", c."actualEndDate",
  ((c."closedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS dia_del_cierre,
  (SELECT string_agg(to_char(l.period, 'YYYY-MM') || ' ' || l.status, ', ' ORDER BY l.period)
     FROM liquidaciones l
    WHERE l."contractId" = c.id AND l.status <> 'Anulada'
      AND l.period >= date_trunc('month', ((c."closedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)
  ) AS liquidaciones_desde_el_cierre
FROM contracts c
WHERE c.status = 'Rescindido' AND c."terminationDate" IS NULL
ORDER BY c."tenantId", c."closedAt";
```

Rescindidos pendientes de entrega (las llaves no volvieron: la propiedad sigue ocupada y se resuelve con *Registrar
entrega* en la ficha):

```sql
SELECT c.id, c."tenantId", c."propertyId", c."terminationDate"
FROM contracts c
WHERE c.status = 'Rescindido' AND c."terminationDate" IS NOT NULL AND c."deliveredAt" IS NULL
ORDER BY c."tenantId", c."terminationDate";
```

**Ocupación de lo que se factura** (sin migración: los datos no se tocan). Un contrato ocupa la propiedad todos los días
que se le pueden facturar, los dos extremos incluidos (ADR-0023): otro alquiler empieza, como mínimo, el día siguiente al
último día ocupado, y un activo sin fin real ocupa sin fin (se lo liquida hasta que alguien decide su final; para cargar
al siguiente con anticipación, el alta o la activación fija su fin real en el mismo paso). Los pares de antes que no
cumplen la regla quedan como están: el sistema los lee, se pueden editar y cerrar el primero (si su entrega real pisa al
otro, se registra el día anterior al inicio del otro y la fecha real queda informada); cerrado el primero, se prorroga o
renueva el segundo. Solo no se crean pares nuevos. Consultas de solo lectura, para revisar con la inmobiliaria antes o después de desplegar:

Pares de contratos de una misma propiedad que comparten el último día (el siguiente empieza el día en que termina el
anterior; ese día se factura a los dos):

```sql
WITH ocupa AS (
  SELECT c.id, c."tenantId", c."propertyId", c."contractType", c.status,
    GREATEST(COALESCE(c."actualEndDate", c."endDate"), COALESCE(c."deliveredAt", c."actualEndDate", c."endDate")) AS ultimo_dia
  FROM contracts c
  WHERE c.status IN ('Activo', 'Vencido', 'Rescindido') AND c."contractType" IN ('Alquiler', 'AlquilerTemporario')
)
SELECT a."tenantId", a."propertyId", a.id AS anterior, a.status AS estado_anterior, a.ultimo_dia,
  b.id AS siguiente, b.status AS estado_siguiente, b."startDate" AS inicio_siguiente
FROM ocupa a
JOIN contracts b ON b."propertyId" = a."propertyId" AND b."contractType" = a."contractType" AND b.id <> a.id
  AND b.status <> 'Borrador' AND b."startDate" = a.ultimo_dia
ORDER BY a."tenantId", a."propertyId", a.ultimo_dia;
```

Propiedades con un contrato sin final decidido, que ocupa sin fin, y otro contrato posterior vigente: un activo sin fin
real (se lo sigue liquidando todos los meses, aunque su fin pactado no haya llegado: si el posterior ya empezó, los dos se
facturan en los mismos meses, que son los dobles cobros que ya existan) y un vencido sin fin real ni entrega. Se resuelven
fijando el fin real del activo o registrando la entrega del anterior:

```sql
SELECT a."tenantId", a."propertyId", a.id AS sin_cerrar, a.status, a."endDate" AS fin_pactado,
  CASE WHEN a.status = 'Activo' THEN 'activo sin fin real' ELSE 'vencido sin decisión' END AS caso,
  b.id AS posterior, b.status AS estado_posterior, b."startDate" AS inicio_posterior
FROM contracts a
JOIN contracts b ON b."propertyId" = a."propertyId" AND b."contractType" = a."contractType" AND b.id <> a.id
  AND b.status IN ('Activo', 'Vencido', 'Rescindido') AND b."startDate" > a."startDate"
WHERE a."contractType" IN ('Alquiler', 'AlquilerTemporario') AND a."actualEndDate" IS NULL AND a."deliveredAt" IS NULL
  AND (a.status = 'Activo' OR (a.status = 'Vencido' AND a."isActive" AND a."closedAt" IS NULL))
ORDER BY a."tenantId", a."propertyId", b."startDate";
```

**Activos con el fin real ya pasado y un contrato posterior** (sin migración). Desde este cambio el proceso diario de
vencimientos (05:30 de Buenos Aires) pasa a `Vencido` al activo cuyo fin real ya pasó y que tiene en la misma propiedad
otro contrato ya vigente que empezó después de ese fin, inactivo y todavía sin fecha de cierre: no cambia lo que se
factura ni lo que ocupa, cierra sus seguimientos abiertos, deja una fila `expired-at-real-end` en la auditoría y la
entrega queda por registrar. Una prórroga vencida sin un contrato posterior queda Activa, como hasta ahora; uno con un
ajuste de un mes facturado todavía sin calcular espera Activo y pasa cuando se calcula. Consulta de solo lectura para
saber cuántos pasa la primera corrida por inmobiliaria (y avisarle que van a aparecer como vencidos con la entrega
pendiente):

```sql
SELECT c."tenantId", count(*) AS pasan_a_vencido
FROM contracts c
WHERE c.status = 'Activo'
  AND c."actualEndDate" < (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
  AND EXISTS (
    SELECT 1 FROM contracts o
    WHERE o."propertyId" = c."propertyId" AND o."contractType" = c."contractType" AND o.id <> c.id
      AND o.status IN ('Activo', 'Vencido', 'Rescindido', 'Renovado')
      AND o."startDate" > c."actualEndDate"
      AND o."startDate" <= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)
  AND NOT EXISTS (
    SELECT 1 FROM adjustment_schedules s
    WHERE s."contractId" = c.id AND s.status IN ('Pending', 'Calculated') AND s."nextAdjustmentDate" <= c."actualEndDate")
GROUP BY c."tenantId"
ORDER BY c."tenantId";
```

**Vencidos sin decisión** (migración `20261130222327_entrega_de_vencidos_sin_decision`). Un vencido «sin decisión» (sigue
activo, sin fecha de cierre, sin fin real ni entrega; así entran todos los vencidos de una cartera importada) ocupa la
propiedad sin fin desde este cambio. La migración le completa la entrega y el fin real al que tiene un contrato posterior
en la misma propiedad que estuvo vigente (Activo, Vencido, Rescindido o Renovado; nunca un borrador ni un archivado) (el
menor entre su fin pactado y el día anterior al inicio de ese contrato), con
una fila `expired-delivery-backfill` en la auditoría, sin tocar el estado, el cierre, la ocupación ni las liquidaciones;
se ensaya con la verificación 60 y es idempotente. Los demás quedan sin decisión. Consultas de solo lectura:

Antes de desplegar (y después, para ver lo que queda): vencidos sin decisión por inmobiliaria, con y sin un contrato
posterior en la propiedad (los primeros los fecha la migración; los segundos quedan ocupando la propiedad):

```sql
SELECT c."tenantId",
  count(*) FILTER (WHERE siguiente.inicio IS NOT NULL) AS con_posterior,
  count(*) FILTER (WHERE siguiente.inicio IS NULL) AS sin_posterior
FROM contracts c
LEFT JOIN LATERAL (
  SELECT min(o."startDate") AS inicio FROM contracts o
  WHERE o."propertyId" = c."propertyId" AND o."contractType" = c."contractType" AND o.id <> c.id
    AND o.status IN ('Activo', 'Vencido', 'Rescindido', 'Renovado') AND o."startDate" > c."startDate"
) siguiente ON true
WHERE c.status = 'Vencido' AND c."isActive" AND c."closedAt" IS NULL AND c."actualEndDate" IS NULL AND c."deliveredAt" IS NULL
GROUP BY c."tenantId"
ORDER BY c."tenantId";
```

Después de desplegar: los que fechó la migración, con la fecha y el contrato posterior que la dio:

```sql
SELECT a."tenantId", a."entityId" AS contrato, a."changes" ->> 'deliveredAt' AS entrega,
  a."changes" ->> 'nextContractId' AS contrato_posterior, a."changes" ->> 'nextContractStart' AS inicio_posterior
FROM audit_logs a
WHERE a."changes" ->> 'operation' = 'expired-delivery-backfill'
ORDER BY a."tenantId", a."changes" ->> 'deliveredAt';
```

**Aviso a la inmobiliaria** (antes de desplegar, con los números de la primera consulta): «Los contratos vencidos que
nadie cerró ahora cuentan como que el inquilino sigue en la propiedad. Los que ya tienen un contrato posterior quedan
cerrados el día anterior a ese contrato (o en su fin pactado). Para los otros, el día que carguen un inquilino nuevo en
esa propiedad la pantalla les va a pedir confirmar la fecha en que se entregaron las llaves del anterior, en el mismo
paso; si ya saben que se fue, pueden registrar la entrega antes desde *Vencimientos*.»

**Depuración de la bitácora (`audit_logs`).** Antes de este cambio, el interceptor guardaba el cuerpo completo de
`POST /invoices/certificate` en `changes`. Búsqueda, solo lectura y sin imprimir contenido (solo ids, fechas, inmobiliaria y
qué campo aparece), sobre todas las inmobiliarias:

```sql
SELECT id, "tenantId", "userId", action, entity, "entityId", "createdAt",
  ( changes::text ~ '-----BEGIN [A-Z ]*PRIVATE KEY-----'
    OR (jsonb_path_exists(changes, '$.**.keyPem') AND NOT changes @? '$.**.keyPem ? (@ == "[REDACTED]")') ) AS tiene_clave,
  ( changes::text LIKE '%-----BEGIN CERTIFICATE-----%'
    OR (jsonb_path_exists(changes, '$.**.certPem') AND NOT changes @? '$.**.certPem ? (@ == "[REDACTED]")') ) AS tiene_certificado
FROM audit_logs
WHERE changes IS NOT NULL
  AND ( changes::text ~ '-----BEGIN [A-Z ]*PRIVATE KEY-----'
     OR changes::text LIKE '%-----BEGIN CERTIFICATE-----%'
     OR (jsonb_path_exists(changes, '$.**.keyPem')  AND NOT changes @? '$.**.keyPem ? (@ == "[REDACTED]")')
     OR (jsonb_path_exists(changes, '$.**.certPem') AND NOT changes @? '$.**.certPem ? (@ == "[REDACTED]")') )
ORDER BY "createdAt";
```

Depuración (si el conteo final no da 0, `ROLLBACK` y tratar a mano, por id, las filas con la clave anidada):

```sql
BEGIN;
UPDATE audit_logs
SET changes = jsonb_set(jsonb_set(changes, '{keyPem}', '"[REDACTED]"', false),
                        '{certPem}', '"[REDACTED]"', false)
WHERE changes ? 'keyPem' OR changes ? 'certPem';
SELECT count(*) FROM audit_logs
WHERE changes::text ~ '-----BEGIN [A-Z ]*PRIVATE KEY-----'
   OR changes::text LIKE '%-----BEGIN CERTIFICATE-----%';
COMMIT;
```

Si la búsqueda devuelve en `piloto` o producción alguna fila con `tiene_clave`, esa clave sigue en el WAL y en las copias
de respaldo (incluida la copia externa diaria): si su certificado lo emitió ARCA hay que **revocarlo en ARCA y emitir uno
nuevo**, aunque ya no esté en uso; depurar no alcanza. Una fila que solo trae el certificado se depura y nada más.
`arca_request_logs` no guarda el ticket ni la clave.

**Emisión real.** `ARCA_PRODUCTION_ENABLED` está apagado por defecto. Se enciende solo después de completar la lista de
`docs/homologacion-arca.md`.

### Mensajería: modo de envío por ambiente

Todo mail o WhatsApp a una persona pasa por la bandeja de salida (ADR-0013). Si
un mensaje sale o no lo decide el ambiente, no una pantalla:

| Variable | Por defecto | Para qué |
|---|---|---|
| `MESSAGING_MODE` | `off` | `off`: los mensajes se encolan y se ven en Mensajería, pero no sale ninguno. `allowlist`: solo salen a las direcciones de `MESSAGING_ALLOWLIST`; los demás quedan bloqueados. `live`: salen a quien corresponda, respetando el consentimiento y el horario. Un valor desconocido cuenta como `off`. |
| `MESSAGING_ALLOWLIST` | vacío | Mails y teléfonos permitidos en modo `allowlist`, separados por coma o punto y coma. Los teléfonos se escriben con código de país (`+54 9 351 …`) o como celular argentino de 10 dígitos. |
| `ACCESS_LINK_DAILY_SEND_LIMIT` | `50` | Invitaciones por correo (enlaces de acceso del equipo y del portal, y contraseñas nuevas pedidas por el personal) que una inmobiliaria puede mandar en 24 horas. |
| `ACCESS_LINK_NEW_AGENCY_DAILY_CAP` | `10` | Lo mismo para una inmobiliaria creada hace menos de 7 días (el registro es público). |
| `ACCESS_LINK_GLOBAL_DAILY_CAP` | `300` | Invitaciones por correo de todas las inmobiliarias juntas en 24 horas; pasado el tope responde 429 `ACCESS_GLOBAL_SEND_LIMIT`. |
| `ACCESS_LINK_RESET_TENANT_DAILY_CAP` | `30` | Pedidos públicos de contraseña nueva del portal que una inmobiliaria puede recibir en 24 horas. Presupuesto aparte de las invitaciones: agotarlo no frena invitar. |
| `ACCESS_LINK_RESET_GLOBAL_DAILY_CAP` | `200` | Lo mismo para todas las inmobiliarias juntas. |
| `MESSAGING_MAX_PENDING_HOURS` | `24` | Antigüedad máxima, en horas, de un mensaje retenido por el envío apagado: al encender el envío, uno más viejo no sale nunca solo (pasa a «Vencido sin enviar»). Un valor inválido vale 24. |

**Verificación de correo y revisión del acceso al portal (migración `verificacion_de_correo`).** La migración marca como
**verificadas**, con su fecha de alta, las cuentas que ya existen **y estaban activas** (usuarios del equipo y accesos al portal
con correo): nadie que entraba pierde el ingreso por el despliegue (la verificación 84 del ensayo lo comprueba). Las dadas de baja
no se dan por verificadas: al reactivarlas, su dueño tiene que probar el correo. Las invitaciones mandadas por correo antes del
despliegue no tienen la anotación de entrega: quien las acepte después queda pendiente y recibe un correo de verificación (es
seguro, solo agrega un paso). Desde ahora toda cuenta nueva (invitación, cambio de correo o **registro público**) ingresa solo
cuando su dueño abre un enlace que llegó por correo a esa dirección. El registro público crea la cuenta sin verificar, no abre
sesión y manda el enlace; una cuenta sin verificar de hace más de 7 días no reserva la dirección (su dueño real puede registrarse o
aceptar una invitación). **Los correos de verificación son transaccionales: salen aunque `MESSAGING_MODE=off`** (el piloto tiene
Resend desde el 3/11; salen a clientes reales y cuentan contra los topes de envío de arriba; los pedidos públicos usan el tope de
«pedidos públicos»). **Sin servicio de correo no hay verificación posible**: en producción una cuenta registrada o creada con un enlace
copiado queda sin poder ingresar. La **demo** (`production`) se arma desde la propia aplicación, registrándose: necesita `RESEND_API_KEY` y `RESEND_FROM` cargados
(el dominio `realfy.app` ya está verificado en Resend). Si la demo no tiene proveedor de correo, la cuenta registrada queda
pendiente y no ingresa; la salida de emergencia, para quien opera el ambiente, es marcarla verificada en la base
(`UPDATE users SET "emailVerificationPending" = false, "emailVerifiedAt" = now() WHERE email = '<correo>'`), nunca una variable.
No existe ninguna variable que saltee la verificación: solo con `NODE_ENV` igual a `test`, `development` o `staging` **y** sin
proveedor de correo el registro deja la cuenta verificada (así corren las pruebas y la siembra local). El proceso diario
`portal-access-review` (06:00 de Buenos Aires, con cerrojo de la base) no necesita variables nuevas; solo avisa al equipo y no corta
ningún acceso.

- `production` (demo con datos sintéticos) puede estar en `allowlist` con las
  direcciones del equipo, o en `live` si los destinatarios son ficticios. Al
  27/11/2026 está en `off`.
- `piloto` queda en `off` o en `allowlist` (solo direcciones del equipo) hasta que
  el dueño de la inmobiliaria apruebe por escrito el envío a su cartera. El paso a
  `live` se registra como decisión del piloto.
- El modo también se aplica a los informes programados que se mandan por mail.
  El recupero de contraseña, que pide la misma persona, sale igual.
- Sin credenciales del proveedor los mensajes quedan pendientes con el motivo a
  la vista, aunque el modo sea `live`.

### Qué pasa al encender el envío (y cómo revisar la cola antes)

Con `MESSAGING_MODE=off` todo lo que se encola queda `Pending` con el motivo `MESSAGING_OFF`: no sale nada y se ve en
Mensajería. Al pasar a `allowlist` o `live` el despacho (cada minuto) toma lo pendiente, así que **antes de encender
hay que revisar la cola**:

1. En Mensajería, filtrar por estado *Pendiente* y mirar los mensajes con el motivo «El envío está apagado». Cancelar
   (o dejar vencer) los que ya no corresponden: un recordatorio de pago de hace semanas no debe llegar a un cliente
   real. Conviene contarlos antes: `SELECT count(*), min("scheduledAt") FROM message_outbox WHERE status = 'Pending'
   AND "statusReason" = 'MESSAGING_OFF'` (por inmobiliaria con `"tenantId"`).
2. **Regla estricta de antigüedad.** Justo antes de cada envío, el despachador vence todo mensaje pendiente que lleve más
   de `MESSAGING_MAX_PENDING_HOURS` (24 horas por defecto) desde que debió salir (`scheduledAt`: la creación, o la hora
   programada si era a futuro), **tenga o no marca de retención y sea cual sea el motivo que lo frene ahora** (envío
   apagado, proveedor sin configurar, horario, reintentos, o ninguno, como tras días con el despachador detenido). Así
   cambiar el modo o configurar el proveedor días después no puede sacar ni uno viejo. La columna `firstHeldAt` (cuándo
   quedó retenido por primera vez) es solo un dato informativo: la regla no depende de ella. Pasa al estado final
   *Vencido sin enviar* (`Expired`; motivo `EXPIRED_WHILE_OFF` si lo frenaba el envío apagado, `EXPIRED_HELD` en otro caso),
   se avisa a la gerencia, la consulta de la bandeja que esperaba esa respuesta se libera y su plazo vuelve a correr. Se
   ven en Mensajería con el filtro de estado y se pueden **reenviar a mano** con *Reintentar* (de a uno: vuelve a la cola
   con la fecha de ese momento, que reinicia la cuenta a propósito).
3. Lo reciente (menos de 24 horas) sale en el minuto siguiente, en tandas de 50 por inmobiliaria.
4. La única excepción es la invitación al equipo (un enlace de un solo uso que pasa por la cola): tiene su propio vencimiento. El correo de recupero de contraseña no pasa por la cola ni por esta retención.
5. Una respuesta de la bandeja retenida (por el envío apagado o un proveedor sin configurar; las respuestas no pasan por el horario de silencio)
   no vence el plazo de primera respuesta mientras espera; al salir cuenta como respondida y, si falla, se bloquea,
   se cancela o vence, la consulta vuelve a vigilarse.
6. Recomendado: encender primero en `allowlist` con direcciones del equipo y comprobar que lo pendiente viejo quedó
   como *Vencido sin enviar* antes de pasar a `live`.

### Dominio de correo (Resend): SPF y DKIM

Resend solo manda desde un dominio verificado. Una vez por dominio:

1. En Resend, *Domains → Add domain*, con el dominio de la inmobiliaria o un
   subdominio dedicado al envío (por ejemplo, `avisos.<dominio>`), en la región
   más cercana.
2. Copiar en el DNS del dominio los registros que muestra Resend: el TXT de
   SPF (`v=spf1 include:amazonses.com ~all` en el subdominio de rebote que
   indica), el TXT de DKIM (`resend._domainkey…`, la clave pública) y el
   MX del subdominio de rebote. Si el dominio ya tiene un SPF, se suma el
   `include` al registro existente en lugar de crear otro.
3. Agregar un registro DMARC (`_dmarc`, TXT `v=DMARC1; p=none; rua=mailto:…`) para
   empezar a recibir informes; endurecerlo a `quarantine` cuando los envíos
   estén estables.
4. Esperar a que Resend marque el dominio como verificado y crear una API
   key con permiso solo de envío. Cargarla en `RESEND_API_KEY` y el remitente
   en `RESEND_FROM`.
5. En *Webhooks*, apuntar a `https://<api>/api/webhooks/resend` con los
   eventos `email.sent`, `email.delivered`, `email.bounced`,
   `email.complained` y `email.failed`, y cargar el secreto en
   `RESEND_WEBHOOK_SECRET`.
6. Probar con `MESSAGING_MODE=allowlist` y una dirección del equipo: el
   mensaje tiene que pasar a «Entregado» en Mensajería.

### WhatsApp Business Cloud API

Con un número nuevo, que no se use en la aplicación de WhatsApp:

1. Crear la cuenta de Meta Business de la inmobiliaria y completar la
   verificación de la empresa.
2. En Meta for Developers, crear una app de tipo *Business* con el producto
   WhatsApp y registrar el número nuevo. Anotar el *Phone number ID*
   (`WHATSAPP_PHONE_NUMBER_ID`).
3. Crear un usuario del sistema con permiso sobre la cuenta de WhatsApp y
   generar un token permanente (`WHATSAPP_TOKEN`). El secreto de la app
   (configuración básica) va en `WHATSAPP_APP_SECRET`.
4. Dar de alta las plantillas de utilidad en `es_AR` con los nombres y
   textos de ADR-0013 (`recibo_de_cobro` y `estado_de_cuenta` con encabezado de
   documento; `incidencia_estado` e `incidencia_respuesta`; y las tres de la
   cobranza, `recordatorio_de_pago_n1`, `_n2` y `_n3`) y esperar la aprobación.
   Sin las de la cobranza aprobadas no se prende la cobranza por WhatsApp.
5. Suscribir el webhook a `https://<api>/api/webhooks/whatsapp` con el campo
   `messages` y el token de verificación elegido (`WHATSAPP_VERIFY_TOKEN`).
6. Registrar el alta de WhatsApp en la ficha de una persona del equipo, ponerla
   en `MESSAGING_ALLOWLIST` y probar con `MESSAGING_MODE=allowlist`.

El sistema no usa Redis ni ninguna cola de trabajos externa (la bandeja de
salida es una tabla de la base que despacha un proceso programado de la API),
así que no hace falta provisionarlo ni definir `REDIS_URL`. Tampoco hace falta
un secreto propio para los tokens de refresco: no son JWT sino identificadores
aleatorios opacos guardados en la base, de modo que no hay nada que firmar.

### Mails entrantes: boletas y consultas (Cloudflare Email Worker)

Los WhatsApp entrantes llegan por el webhook ya suscripto. Los mails de
`boletas@` y `consultas@` entran por Cloudflare Email Routing: el DNS de
`realfy.app` está en Cloudflare, cada casilla tiene una regla que la manda al Worker
`realfy-email-worker` (`infra/email-worker/`), y el Worker lee el mail, lo firma y
llama a la API. El Worker reemplaza al reenvío mínimo que se pensó al principio.

La recepción está activa en el ambiente `piloto` desde el 4 de noviembre de 2026,
con una prueba de punta a punta (del mail a la API) que dio bien. La recepción de
Resend se evaluó y se descartó porque no hacía falta un servicio más.

| Casilla | Endpoint de la API | Cuerpo |
|---|---|---|
| `boletas@` y `boletas+<slug>@` | `POST /api/bills-intake/email-ingest` | `tenantSlug`, `to`, `messageId`, `from`, `subject`, `receivedAt`, `automatic`, `attachments` (PDF en base64) |
| `consultas@` y `consultas+<slug>@` | `POST /api/inbox/email-ingest` | `tenantSlug`, `messageId`, `from`, `fromName`, `subject`, `text`, `receivedAt`, `automatic` |

La firma es `X-Realfy-Signature: sha256=<HMAC-SHA256 del cuerpo con el secreto>`; los dos
ingresos comparten `INBOX_EMAIL_INGEST_SECRET`. `automatic` va en `true` si el mail trae
`Auto-Submitted` distinto de `no` o `Precedence: bulk/auto_reply`. Una respuesta 5xx hace
que el Worker falle y el remitente reintente; un 4xx se registra y no se reintenta (salvo
401/403/408/425/429, que son de configuración o del momento).

Pasos, una vez por ambiente (el detalle con los comandos está en `infra/email-worker/README.md`):

1. Definir `INBOX_EMAIL_INGEST_SECRET` en el servicio `api` y cargar el mismo valor en el
   Worker con `wrangler secret put INBOX_EMAIL_INGEST_SECRET`.
2. Desplegar el Worker con `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`
   (`infra/email-worker/scripts/deploy.sh`); la inmobiliaria de las casillas sin `+<slug>` va en
   `DEFAULT_TENANT_SLUG`. Nada de esto se guarda en el repositorio.
3. Habilitar Email Routing en la zona `realfy.app`, activar el subaddressing (para que
   `boletas+<slug>@` llegue a la regla de `boletas@`) y crear las reglas `consultas@` y
   `boletas@` hacia el Worker, por API o desde el panel (*Email Routing → Settings* y *Routing
   rules*). Un catch-all hacia el Worker es opcional: lo desconocido se rechaza o va a
   `FALLBACK_FORWARD_TO`.
4. Definir el remitente `RESEND_FROM` con la casilla de consultas, para que las respuestas de
   los clientes vuelvan a ella, y probar con `MESSAGING_MODE=allowlist`: las autorrespuestas
   solo salen a las direcciones de la lista.
5. Mandar un mail de prueba a cada casilla y mirar `wrangler tail realfy-email-worker`.

Sin este paso la bandeja funciona igual con WhatsApp, el micrositio y las llamadas, y las
boletas se cargan por archivo.

## Servicio web

La aplicación se compila con la salida `standalone` de Next.js y arranca con
`node apps/web/server.js`. Escucha en el puerto 3000, fijado en el `Dockerfile`
junto con `HOSTNAME=0.0.0.0`.

### El frontend hornea la dirección de la API en tiempo de compilación

Es el punto que más problemas causa. `NEXT_PUBLIC_API_URL` es una variable con prefijo `NEXT_PUBLIC_`, y
Next.js reemplaza esas variables por su valor literal dentro del código que se
envía al navegador durante `next build`. No se lee en tiempo de ejecución: queda
grabada en el paquete que descarga el cliente.

De ahí se siguen dos cosas. La primera es que `Dockerfile.web` la recibe como
argumento de construcción, no como variable del contenedor, y hay que pasarla al
construir la imagen. La segunda es que cambiar la variable y reiniciar el
servicio no tiene ningún efecto: hace falta reconstruir. Si el
frontend desplegado intenta hablar con `localhost:3001`, es porque se construyó
sin esa variable y tomó el valor por defecto.

`API_PROXY_TARGET` es distinta. No lleva el prefijo, y se usa en el lado del
servidor: en las reescrituras de `next.config.ts`, que redirigen `/api/*` al
backend, y en las páginas del micrositio público, que consultan la API desde el
servidor. Sirve para que el frontend hable con la API por la red privada de la
plataforma, evitando el problema de CORS y de cookies entre dominios.

### Variables del servicio `web`

| Variable | Cuándo se aplica | Valor |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | Construcción | URL pública de la API, terminada en `/api`. Por defecto `http://localhost:3001/api`. |
| `API_PROXY_TARGET` | Construcción y ejecución | URL del servicio de la API, sin el `/api` final. Por defecto `http://localhost:3001`. En Railway, la dirección interna `http://api.railway.internal:3001`: con el dominio público la API no ve la IP del visitante (ver `TRUST_PROXY_HOPS`). Como va en las reescrituras, cambiarla reconstruye el servicio. |
| `NODE_ENV` | Ejecución | `production`. Ya viene fijado en el `Dockerfile`. |
| `PORT` | Ejecución | `3000`. Ya viene fijado en el `Dockerfile`. |

El servicio web no declara punto de salud, así que la plataforma se limita a
verificar que el puerto responda.

### Política de contenido (CSP)

El middleware de la web agrega a cada respuesta la política de contenido con un
nonce por pedido. Hoy va en modo de solo reporte
(`Content-Security-Policy-Report-Only`): no bloquea nada, y las violaciones llegan
a `POST /csp-report`, que escribe en el registro de la web una línea
`csp report directiva=<d> bloqueado=<destino> pagina=<ruta>` (sin consulta,
fragmento ni muestra de código; hasta 8 KB y 30 informes por minuto y por
origen). `next.config.ts` fija además `X-Content-Type-Options`, `Referrer-Policy`
y `Permissions-Policy`.

| Variable | Cuándo se aplica | Valor |
|---|---|---|
| `CSP_MODE` | Ejecución | `report-only` (por defecto), `enforce` o `off`. |
| `PUBLIC_MEDIA_BASE_URL` | Ejecución | Origen público de los medios (imágenes y archivos); se permite en `img-src`, `connect-src` y `frame-src`. |
| `CSP_EXTRA_IMG_SRC`, `CSP_EXTRA_CONNECT_SRC` | Ejecución | Orígenes adicionales separados por coma, si el reporte muestra uno legítimo. |

El origen de la API sale de `NEXT_PUBLIC_API_URL` (si es relativa, `'self'` alcanza).
Toda página se arma por pedido (el marco de idioma llama a `connection()`), porque
una página prerenderizada no tendría el nonce en sus scripts y, con la política en
vigor, quedaría sin funcionar; ninguna ruta debe declarar `generateStaticParams`,
`dynamic = 'force-static'` ni `revalidate` (CP-4872). Las imágenes propias de la
web van en `apps/web/public`, no en orígenes externos. Para pasar a vigor: una semana sin violaciones legítimas
en el registro de la web, agregar a las variables los orígenes que falten y
fijar `CSP_MODE=enforce` en el servicio `web` (reinicio, sin reconstruir).
Volver atrás es `CSP_MODE=report-only`.

### Dominio propio del micrositio

El micrositio de cada inmobiliaria se sirve siempre por `/es/p/<slug>`. Para
que además responda en un dominio propio (por ejemplo
`www.inmobiliariademo.com.ar`), el servicio `web` resuelve la inmobiliaria por el
host del pedido. Hay dos maneras, que se pueden combinar:

| Variable | Cuándo se aplica | Valor |
|---|---|---|
| `MICROSITE_HOST_MAP` | Ejecución | JSON `{"www.inmobiliariademo.com.ar": "inmobiliaria-demo"}`: dominio → `slug` de la inmobiliaria. Se acepta con o sin `www.`. Un JSON roto o un slug inválido se ignoran. |
| `MICROSITE_BASE_DOMAIN` | Ejecución | Por ejemplo `sitios.realfy.app`: `<slug>.sitios.realfy.app` resuelve a ese slug (un solo nivel). |

Sin ninguna de las dos el sitio sigue entrando por la ruta con el `slug`. En el
dominio propio las direcciones quedan sin idioma ni `/p/<slug>` (`/` y
`/propiedades/<id>`), el panel y el ingreso no se alcanzan (dan 404) y el
`robots.txt` y el `sitemap.xml` salen con ese dominio. En el dominio de la
aplicación el `robots.txt` solo deja indexar las páginas públicas.

Pasos para dar de alta un dominio propio:

1. Comprar o elegir el dominio (cuenta externa de la inmobiliaria; no lo hace
   el equipo de desarrollo).
2. Agregarlo al servicio `web` de Railway como dominio personalizado.
   Railway indica el destino al que debe apuntar y emite el certificado TLS solo.
3. En el DNS del proveedor del dominio: un `CNAME` de `www` al destino que indicó
   Railway. Un dominio sin `www` (apex) requiere un registro `ALIAS`/`ANAME` o la
   redirección del apex a `www` que ofrezca el proveedor. No se tocan los
   registros de correo (MX, SPF, DKIM) si el dominio ya los tiene.
4. Cargar `MICROSITE_HOST_MAP` en el servicio `web` con el dominio y el `slug`
   (la inmobiliaria tiene que tener `slug`, que se carga con
   `PATCH /tenants/:id`) y reiniciar el servicio.
5. Verificar: `https://<dominio>/` muestra la portada, `/robots.txt` anuncia
   `/sitemap.xml` y una propiedad con el aviso del micrositio en *Publicado*
   aparece en el sitio.

### Identificador del micrositio: reglas y cómo liberar uno a mano

El identificador (`slug`) lo cambia el Admin o el Gerente en Configuración (`PATCH /tenants/:id`). Reglas:

- Cada identificador que una inmobiliaria usó queda reservado para ella en el historial (`tenant_slugs`): otra no lo
  puede tomar (409 `SLUG_ALREADY_TAKEN`) y los enlaces viejos siguen llegando a su dueña (redirección permanente
  a la dirección vigente, conservando la ruta y los parámetros).
- Como máximo **5 identificadores anteriores** por inmobiliaria (409 `SLUG_HISTORY_LIMIT`); volver a uno propio es
  siempre posible.
- Un cambio **cada 24 horas** (409 `SLUG_CHANGE_TOO_SOON`); la fecha del último cambio es `tenants."slugChangedAt"`.
- Los nombres reservados de la plataforma (`www`, `app`, `api`, `demo`, `admin`, `sitios`, `soporte`, `realfy` y
  similares) no se pueden pedir (400 `SLUG_RESERVED`). La lista está en `RESERVED_SLUGS`
  (`apps/api/src/modules/tenants/tenant-slug.ts`).
- Las inmobiliarias se crean solo al registrarse (`POST /auth/register`); `POST /tenants` ya no existe.

Liberar un identificador a mano (por ejemplo, uno que una inmobiliaria pidió por error y nunca se publicó): se borra
su fila del historial; el vigente de una inmobiliaria no se libera sin cambiarlo antes.

```sql
-- Mirar de quién es y si es el vigente
SELECT ts."tenantId", ts."createdAt", t."slug" = ts."slug" AS vigente
FROM tenant_slugs ts JOIN tenants t ON t."id" = ts."tenantId" WHERE ts."slug" = '<identificador>';
-- Liberarlo (solo si no es el vigente)
DELETE FROM tenant_slugs WHERE "slug" = '<identificador>'
  AND "tenantId" IN (SELECT "id" FROM tenants WHERE "slug" IS DISTINCT FROM '<identificador>');
-- Permitir un cambio inmediato a una inmobiliaria (salta el límite de 24 horas)
UPDATE tenants SET "slugChangedAt" = NULL WHERE "id" = '<tenantId>';
```

Liberar uno que ya salió en enlaces públicos corta esos enlaces: hacerlo solo si lo pide su dueña.

Hasta que la inmobiliaria elija y compre el dominio queda pendiente; no hace
falta para usar el micrositio por la ruta con el `slug`.

## Almacenamiento de imágenes

Las fotos de propiedades, los adjuntos y el resto de los archivos no se guardan en el disco del contenedor ni con una
dirección en la base. Todo archivo vive cifrado en el bucket privado (`realfy-files`, claves `v1/<inmobiliaria>/<archivo>`),
se lee por `GET /api/files/:id` con la sesión y la fila de negocio guarda solo su `fileId` (ADR-0024, «Almacén de archivos
cifrados»). El archivo llega en memoria, `sharp` recodifica las imágenes a JPEG (un original de 1920 píxeles de ancho y una
miniatura de 400), el tipo se decide por los primeros bytes del contenido (fotos: JPEG, PNG o WebP; documentos de persona:
además PDF; boletas: PDF) y la clave se arma solo con identificadores que genera el servidor: el nombre que trae el
archivo no entra en la clave.

El cliente se configura con `forcePathStyle`, que es lo que permite usar MinIO en desarrollo y cualquier servicio
compatible con S3 en producción sin cambiar código. La API no crea buckets al arrancar: los crea quien opera el ambiente,
con su política.

Cómo se leen hoy:

| Archivo | Cómo se lee |
|---|---|
| Documentos de persona, fotos de reclamos, boletas, Libro IVA y fotos de propiedades (original y miniatura) | Cifrados en el bucket privado; el personal los lee por `GET /api/files/:id` con su sesión y el portal los que le comparten. La API no entrega ninguna dirección del almacenamiento. |
| Fotos de propiedades publicadas | Además, mientras la propiedad está publicada hay una copia en claro en `realfy-public` (`m/<uuid>.jpg` y `m/<uuid>-t.jpg`), que se retira al dejar de estarlo. |

**Bucket anterior (`realfy-media`).** Guarda los originales en claro de lo que se subió antes del almacén cifrado, hasta que
`ops:purge-legacy-files` los borra (ver `operacion-piloto.md`, «Archivos anteriores al almacén cifrado»). La aplicación ya no
lee de él ni arma direcciones hacia él: las columnas con sus direcciones (`url`, `thumbnailUrl`, `s3Key`, `fileUrl`,
`storageKey`) se quitaron en la limpieza (S9), y la clave del original quedó en `stored_files.legacyObjectKey`. Hasta que se
elimine el bucket, su política anónima sigue limitada a las fotos de propiedades que ya no se usan:

```json
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::realfy-media/*/properties/*"]}]}
```

Se aplica con un `PUT https://<storage>/realfy-media?policy` firmado con las credenciales de administración del
almacenamiento (por ejemplo, `curl -X PUT --aws-sigv4 "aws:amz:<S3_REGION>:s3" --user "<usuario>:<clave>" --data-binary @politica.json "https://<storage>/realfy-media?policy"`;
la región del `--aws-sigv4` tiene que coincidir con `S3_REGION`). Un `HEAD` anónimo a un objeto privado real tiene que dar 403
y a una foto de propiedad anterior, 200 hasta la purga. Un ambiente nuevo, que nunca tuvo archivos anteriores, no necesita
este bucket.

En producción hay que apuntar las variables `S3_*` a un servicio durable. Si quedan sin definir, la carga de archivos
falla; es la única parte del sistema que no degrada en silencio.

## Orden de puesta en marcha

Hay una dependencia circular entre los dos servicios: la API necesita el dominio
de la web para su lista de CORS, y la web necesita el dominio de la API para
compilar. Se resuelve en dos vueltas.

1. Provisionar la base de datos.
2. Crear el servicio `api` con su archivo de configuración y sus variables,
   dejando `CORS_ORIGINS` con un valor provisorio. Desplegar y generar su
   dominio público.
3. Crear el servicio `web` con su archivo de configuración, pasando
   `NEXT_PUBLIC_API_URL` con el dominio de la API ya conocido y
   `API_PROXY_TARGET` con su dirección interna. Desplegar y generar su dominio.
4. Volver al servicio `api`, poner el dominio de la web en `CORS_ORIGINS` y
   volver a desplegar.

Si en el paso 3 el dominio de la API todavía no existía, hay que reconstruir la
web, no solo reiniciarla, una vez que exista.

## Verificación

El punto de salud de la API responde sin sesión:

```bash
curl https://<dominio-de-la-api>/api/health
```

Del lado de la web, abrir el dominio raíz debería redirigir a `/es` y llevar a la
pantalla de ingreso. La primera cuenta se crea desde `/es/auth/register`, que da
de alta la inmobiliaria y su primer usuario con rol Admin en una sola operación; esa cuenta ingresa recién cuando
se abre el enlace de verificación que llega por correo (ver «Mensajería: modo de envío por ambiente»).
No hay datos precargados: el repositorio no incluye una carga inicial de
ejemplo, así que el contenido del ambiente de demostración se arma desde la
propia aplicación.

Las contraseñas y las claves de los servicios externos no están en el
repositorio. Se cargan como variables del servicio en la plataforma y se
generan aleatoriamente; para `JWT_SECRET` alcanza con `openssl rand -hex 64`, y
para `ARCA_MASTER_KEY` y `DATA_MASTER_KEY_V1`, con `openssl rand -base64 32`
(cada una con su propio valor). La clave maestra de datos, además, se guarda en
custodia antes de cargarla (ver «Clave maestra de datos»).

## Operación cotidiana

Los despliegues son manuales y por ambiente (ver «Despliegue controlado»): un
empuje a `main` no redespliega nada. Frente a cualquier problema, el primer paso
son los registros del servicio.

Dos operaciones piden cuidado: dar de baja el servicio de base de datos borra
los datos de forma irreversible, y reiniciar el servicio web reutiliza la imagen
ya construida, con lo cual no toma los cambios de `NEXT_PUBLIC_API_URL`.

## Despliegue controlado

Los despliegues no se disparan por un empuje al repositorio. Se hacen a mano con
la línea de comandos de Railway, para cada servicio y cada ambiente, desde una
copia limpia del commit integrado en `main` y no desde una copia de trabajo:

```bash
rm -rf /tmp/realfy-deploy && mkdir /tmp/realfy-deploy
git archive <commit> | tar -x -C /tmp/realfy-deploy
cd /tmp/realfy-deploy
```

`railway up` sube el directorio en el que se corre, incluidos los archivos que no
están versionados; desde la copia limpia sube exactamente lo que está en el commit,
y nada más. Desde ese directorio:

```bash
railway up --service api --environment <ambiente> --detach
railway up --service web --environment <ambiente> --detach
```

Reglas:

- Solo se despliega desde `main`, y con la integración continua en verde.
- Primero `production`. Se verifica allí (punto de salud, ingreso y una
  pantalla) y recién después se despliega a `piloto`, con la misma verificación.
- Antes de cada despliegue a `piloto` se toma una copia lógica de la base, haya o
  no migraciones (ver «Copias de seguridad y restauración»).
- Si el despliegue trae migraciones, se ensayan antes sobre una restauración local
  de esa copia: se aplican con `prisma migrate deploy` y se comparan conteos antes y
  después. Las que reescriben o rellenan datos (backfill) además se revisan fila por
  fila en lo que tocan. Solo con el ensayo limpio se despliega.
- Después del despliegue se verifica la salud, el ingreso y que las migraciones
  aplicadas coincidan con las del commit; si hubo migraciones, se toma una segunda
  copia como punto de partida del estado nuevo.

### Despliegue desde CI

El flujo `.github/workflows/deploy.yml` («Deploy») hace lo mismo que el procedimiento de arriba desde GitHub Actions,
con `railway up`. Sigue siendo a mano: solo corre con **Actions > Deploy > Run workflow**, nunca por un empuje.

- **Entradas:** `ambiente` (`demo` o `piloto`; `demo` es el ambiente `production` de Railway), `servicios`
  (`api y web`, `solo api` o `solo web`) y, solo para `piloto`, `confirmacion` (escribir exactamente
  `DESPLEGAR PILOTO`) y `copia_tomada` (marcar que ya se tomó la copia lógica de la base).
- **Antes de desplegar** comprueba que se eligió `main`, que existe el secreto del ambiente (si falta, falla con el nombre
  del secreto) y que `ci.yml` tiene una corrida verde de ese commit.
- **Qué hace:** fija `BUILD_SHA` (el commit) en el servicio `api`, corre `railway up` por cada servicio y espera hasta 25
  minutos a que `GET /api/health` del ambiente devuelva `buildSha` igual a ese commit. Si no lo devuelve, el flujo falla;
  el despliegue anterior sigue sirviendo mientras el chequeo de salud del nuevo falle.
- **Preparado una vez en GitHub (4 de diciembre de 2026; no se versiona):**
  1. Secretos `RAILWAY_TOKEN_DEMO` y `RAILWAY_TOKEN_PILOTO` (Settings > Secrets and variables > Actions): un token de
     proyecto de Railway por ambiente (`github-actions-demo` sobre `production`, `github-actions-piloto` sobre
     `piloto`). Un token de proyecto solo alcanza a su ambiente. Para rotarlos: crear uno nuevo en Project settings >
     Tokens, reemplazar el secreto y borrar el anterior.
  2. Ambientes de GitHub `demo` y `piloto` (Settings > Environments); `piloto` con revisor obligatorio (Manuel) y solo
     la rama `main`. Así cada despliegue a piloto necesita además una aprobación.
  Primera corrida: `demo` con 08e6809a, salud con ese `buildSha` en menos de 2 minutos.
- Con `BUILD_SHA`, `curl -s https://api.realfy.app/api/health` dice qué código corre (campo `buildSha`; `null` si la
  imagen se construyó a mano sin la variable).
- Las reglas de arriba siguen valiendo: primero `demo`, verificar y recién después `piloto`; las migraciones se ensayan
  antes; el flujo no toma la copia de la base.

**Control diario.** `.github/workflows/control-diario.yml` consulta una vez al día (11:17 UTC) `GET /api/health` de
`api.demo.realfy.app` y `api.realfy.app`, con tres intentos. Falla, y GitHub avisa por correo, si alguno no responde 200
(un 503 por clave maestra o PDF también cuenta). Informa el HTTP y el `buildSha` en el resumen de la corrida y, si el
commit desplegado no es el último de `main`, lo deja como aviso sin fallar. También se puede correr a mano.

El smoke (`pnpm --filter @realfy/api test:smoke -- --url=<api>`) cubre la generación de liquidaciones en segundo plano
(202 y consulta de la tarea hasta `Terminada`) y la regla de destinatarios de reportes (solo usuarios activos del personal).

El paso a paso está en `operacion-piloto.md`.

### Eliminación lógica de personas, propiedades e interesados

La migración `20261129051805_eliminacion_logica_personas_propiedades_interesados`
(ADR-0020) convierte en eliminadas, el día que se aplica, a todas las personas,
propiedades e interesados con `isActive = false`, y elimina los interesados abiertos
de una persona eliminada (`deletedVia` = la persona). Antes de desplegarla en `piloto`
se corren estas consultas de solo lectura sobre la restauración local de la copia y
se revisan sus resultados con la inmobiliaria. Usan `isActive`, que se retiró de esas tablas con la
migración `20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores`: sobre
una base posterior, `NOT p."isActive"` se lee `p."deletedAt" IS NOT NULL` y `l."isActive"`, `l."deletedAt" IS NULL`:

```sql
-- Q1. Qué cambia de visibilidad, por inmobiliaria
SELECT t.id AS inmobiliaria,
  (SELECT count(*) FROM persons p WHERE p."tenantId"=t.id AND NOT p."isActive") AS personas_eliminadas,
  (SELECT count(*) FROM properties p WHERE p."tenantId"=t.id AND NOT p."isActive") AS propiedades_eliminadas,
  (SELECT count(*) FROM leads l WHERE l."tenantId"=t.id AND NOT l."isActive") AS interesados_ya_eliminados,
  (SELECT count(*) FROM leads l JOIN persons p ON p.id=l."personId"
     WHERE l."tenantId"=t.id AND l."isActive" AND NOT p."isActive"
       AND l.status NOT IN ('Convertido','Perdido')) AS interesados_que_se_ocultan
FROM tenants t ORDER BY 1;

-- Q2. Interesados que hoy se ven y dejan de verse (para avisar a la inmobiliaria)
SELECT l.id, l."tenantId", p."lastName"||', '||p."firstName" AS persona, l.status, s.name AS etapa,
       l."assignedToUserId", l."createdAt"
FROM leads l JOIN persons p ON p.id=l."personId" LEFT JOIN pipeline_stages s ON s.id=l."currentStageId"
WHERE l."isActive" AND NOT p."isActive" AND l.status NOT IN ('Convertido','Perdido')
ORDER BY l."tenantId", l."createdAt";

-- Q3. Fecha calculada por persona y diagnóstico (repetir cambiando persons por properties y leads)
WITH d AS (SELECT DISTINCT ON ("tenantId","entityId") "tenantId","entityId","createdAt","userId",entity
           FROM audit_logs WHERE action='DELETE' AND "entityId" IS NOT NULL
           ORDER BY "tenantId","entityId","createdAt" DESC, id DESC)
SELECT p.id, p."tenantId", p."createdAt", p."updatedAt", d.entity, d."createdAt" AS delete_auditado,
       COALESCE(d."createdAt", p."updatedAt") AS deleted_at_calculado,
       CASE WHEN d."createdAt" IS NULL THEN 'sin DELETE: updatedAt'
            WHEN d."createdAt" > p."updatedAt" + interval '5 seconds' THEN 'DELETE posterior a la última modificación (¿una parte?)'
            WHEN d."createdAt" < p."updatedAt" - interval '5 seconds' THEN 'DELETE anterior a la última modificación'
            ELSE 'ok' END AS diagnostico,
       (COALESCE(d."createdAt", p."updatedAt") < p."createdAt" OR COALESCE(d."createdAt", p."updatedAt") > now()) AS fecha_imposible
FROM persons p LEFT JOIN d ON d."tenantId"=p."tenantId" AND d."entityId"=p.id
WHERE NOT p."isActive" ORDER BY diagnostico, p."tenantId";

-- Q4. Uniones: destino existente, de la misma inmobiliaria, vivo o en cadena
SELECT a."entityId" AS unida, a.changes->'after'->>'mergedInto' AS destino, p."isActive" AS unida_activa,
       t.id IS NOT NULL AS destino_existe, t."tenantId" = a."tenantId" AS misma_inmobiliaria,
       t."isActive" AS destino_activo, a."createdAt"
FROM audit_logs a LEFT JOIN persons p ON p.id=a."entityId"
LEFT JOIN persons t ON t.id = a.changes->'after'->>'mergedInto'
WHERE a.changes->>'operation'='persons.merge' AND a.changes->'after'->>'mergedInto' IS NOT NULL;
SELECT id, "tenantId", notes FROM persons p
WHERE NOT "isActive" AND notes LIKE '%Unida con%'
  AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a."entityId"=p.id AND a.changes->>'operation'='persons.merge');

-- Q5. Dinero y documentos que tocan a personas que pasan a eliminadas
SELECT e."personId", p."lastName", e.currency, sum(e.amount) AS saldo
FROM owner_ledger_entries e JOIN persons p ON p.id=e."personId"
WHERE NOT p."isActive" GROUP BY 1,2,3 HAVING sum(e.amount) <> 0;
SELECT c.id AS contrato, c.status, cl.id AS fila, cl."personId", cl."payeePersonId", cl."validTo"
FROM contract_lessors cl JOIN contracts c ON c.id=cl."contractId"
JOIN persons p ON p.id IN (cl."personId", cl."payeePersonId") WHERE NOT p."isActive" ORDER BY c.status;
SELECT pc.id, pc."contractId", pc.status FROM pending_charges pc JOIN persons p ON p.id=pc."lessorPersonId"
WHERE NOT p."isActive" AND pc.status='Pendiente';
SELECT d.id, d."contractId", d.status FROM contract_deposits d JOIN persons p ON p.id=d."heldByPersonId"
WHERE NOT p."isActive" AND d.status <> 'Devuelto';
SELECT cp."contractId", cp.seq, g.id AS garante FROM contract_periods cp
CROSS JOIN LATERAL unnest(cp."guarantorPersonIds") AS g(id) JOIN persons p ON p.id=g.id WHERE NOT p."isActive";
SELECT c.id, c.status, cpp."personId", cpp.role FROM contract_persons cpp JOIN contracts c ON c.id=cpp."contractId"
JOIN persons p ON p.id=cpp."personId" WHERE NOT p."isActive" AND c.status IN ('Activo','Borrador','Vencido');
SELECT c.id, c.status, c."propertyId" FROM contracts c JOIN properties pr ON pr.id=c."propertyId"
WHERE NOT pr."isActive" AND c.status IN ('Activo','Borrador','Vencido');
SELECT ic.id, ic."personId" FROM inquilino_credentials ic JOIN persons p ON p.id=ic."personId"
WHERE ic."isActive" AND NOT p."isActive";
SELECT count(*) FROM portal_refresh_tokens rt JOIN persons p ON p.id=rt."personId"
WHERE NOT rt."isRevoked" AND NOT p."isActive";

-- Q6. Etapas con interesados, todos eliminados después de migrar (la pantalla las explica)
SELECT s.id, s.name, s."pipelineId",
  count(l.id) FILTER (WHERE l."isActive" AND COALESCE(p."isActive", true)) AS vivos_despues,
  count(l.id) AS total
FROM pipeline_stages s LEFT JOIN leads l ON l."currentStageId"=s.id LEFT JOIN persons p ON p.id=l."personId"
GROUP BY 1,2,3
HAVING count(l.id) > 0 AND count(l.id) FILTER (WHERE l."isActive" AND COALESCE(p."isActive", true)) = 0;

-- Q7. Altas que quedan bloqueadas, y colisiones de CUIT por dígitos
SELECT "tenantId", count(*) FILTER (WHERE cuit IS NOT NULL) AS con_cuit,
       count(*) FILTER (WHERE "externalRef" IS NOT NULL) AS con_ref
FROM persons WHERE NOT "isActive" GROUP BY 1;
SELECT "tenantId", regexp_replace(cuit, '\D', '', 'g') AS digitos, array_agg(id || ':' || "isActive")
FROM persons WHERE cuit IS NOT NULL GROUP BY 1,2 HAVING count(*) > 1;

-- Q8. Tamaño y costo (la migración corre en una transacción con bloqueo sobre las tres tablas)
SELECT count(*) FROM audit_logs WHERE action='DELETE';
SELECT relname, pg_size_pretty(pg_total_relation_size(oid)) FROM pg_class
WHERE relname IN ('persons','properties','leads','audit_logs');
```

Además, también antes de desplegar y sobre la misma copia, estas consultas de solo
lectura completan las anteriores con lo que la conversión deja en curso: contratos
abiertos con algo que pasa a eliminado, casos de cobranza, deuda, emisión fiscal,
reclamos, llaves, custodias, depósitos y garantes de períodos de personas unidas. Los
bloqueos de la baja (cobrador, saldo, liquidaciones impagas, depósito, llaves, trabajo
de proveedor, facturación automática, poder vigente; en la propiedad, reclamos y
llaves) rigen solo para las bajas nuevas: la migración y la reparación al arrancar
convierten lo histórico tal cual, y estas consultas dicen qué hay que revisar a mano.

```sql
-- R1. Contratos abiertos vinculados a algo con isActive=false (partes, locadores, cobradores, garantes de períodos, propiedad).
-- Caminos posibles: baja de persona antes del bloqueo de Vencido (28/11), baja de proveedor sin control hasta 28/11,
-- cobrador nunca controlado, prórroga sin control en el código viejo.
SELECT c.id, c.status, 'parte' AS via, cp."personId" AS ref FROM contracts c JOIN contract_persons cp ON cp."contractId"=c.id JOIN persons p ON p.id=cp."personId" WHERE NOT p."isActive" AND c.status IN ('Activo','Vencido','Borrador')
UNION ALL SELECT c.id, c.status, CASE WHEN p.id=cl."personId" THEN 'locador' ELSE 'cobrador' END || CASE WHEN cl."validTo" < now() THEN ' histórico' ELSE '' END, p.id FROM contracts c JOIN contract_lessors cl ON cl."contractId"=c.id JOIN persons p ON p.id IN (cl."personId", cl."payeePersonId") WHERE NOT p."isActive" AND c.status IN ('Activo','Vencido','Borrador')
UNION ALL SELECT c.id, c.status, 'garante de período', g FROM contracts c JOIN contract_periods pe ON pe."contractId"=c.id CROSS JOIN LATERAL unnest(pe."guarantorPersonIds") g JOIN persons p ON p.id=g WHERE NOT p."isActive" AND c.status IN ('Activo','Vencido','Borrador')
UNION ALL SELECT c.id, c.status, 'propiedad', c."propertyId" FROM contracts c JOIN properties pr ON pr.id=c."propertyId" WHERE NOT pr."isActive" AND c.status IN ('Activo','Vencido','Borrador');
-- R2. Cobranza: inmobiliarias con la cobranza activada y casos abiertos con un inquilino que pasa a eliminado.
SELECT id, "operationalDefaults"->'collections'->>'enabled' FROM tenants;
SELECT cc.id, cc."contractId", cc.stage FROM collection_cases cc JOIN contract_persons cp ON cp."contractId"=cc."contractId" AND cp.role='Inquilino' JOIN persons p ON p.id=cp."personId" WHERE cc.stage<>'Cerrado' AND NOT p."isActive";
-- R3. Deuda, fiscal y operación en curso de lo que pasa a eliminado.
SELECT l.id, l."contractId", l.status FROM liquidaciones l JOIN contract_persons cp ON cp."contractId"=l."contractId" AND cp.role='Inquilino' JOIN persons p ON p.id=cp."personId" WHERE NOT p."isActive" AND l.status IN ('Pendiente','Enviada','Vencida');
SELECT a.id, a."personId", a."delegationStatus", a."invoicingSettings" FROM arca_issuers a JOIN persons p ON p.id=a."personId" WHERE a."isActive" AND NOT p."isActive";
SELECT t.id, t.status FROM tickets t JOIN persons p ON p.id=t."providerId" WHERE NOT p."isActive" AND t.status NOT IN ('Resuelto','Cerrado','Cancelado');
SELECT q.id FROM ticket_quotes q JOIN persons p ON p.id=q."providerId" WHERE NOT p."isActive" AND q.status='Pendiente';
SELECT k.id, k.holder FROM key_sets k JOIN persons p ON p.id=k."holderPersonId" WHERE NOT p."isActive" AND k.holder<>'Oficina';
SELECT f.id, f.currency FROM financial_accounts f JOIN persons p ON p.id=f."ownerPersonId" WHERE f.kind='Custodia' AND f."isActive" AND NOT p."isActive";
SELECT d.id, d.status FROM contract_deposits d JOIN persons p ON p.id=d."heldByPersonId" WHERE NOT p."isActive" AND d.status<>'Devuelto';
-- R4. Garantes de períodos que son personas unidas (las uniones anteriores a este cambio no los reapuntaban).
SELECT pe."contractId", pe.seq, g FROM contract_periods pe CROSS JOIN LATERAL unnest(pe."guarantorPersonIds") g JOIN audit_logs a ON a."entityId"=g AND a.changes->>'operation'='persons.merge';
-- R5. Lote de reenvío: referencias del lote que apuntan a algo con isActive=false (cargar los externalRef del JSON en una tabla temporal).
```

Después de migrar la copia se corre la verificación
`apps/api/test/migration-data/checks/32_eliminacion_logica_personas_propiedades_interesados.sql`
completa y se comprueba que ninguna fecha sea imposible:
`SELECT id FROM persons WHERE "deletedAt" > now() OR "deletedAt" < "createdAt"` (y lo
mismo en `properties` y `leads`). Se corren otra vez R1 a R3 cambiando `NOT "isActive"` (y `NOT p."isActive"`,
`NOT pr."isActive"`) por `"deletedAt" IS NOT NULL`: tienen que dar las mismas filas.

**Reversión.** Primero se vuelve solo al código anterior: las columnas nuevas admiten
nulos y el código viejo las ignora, y lo eliminado con el código nuevo ya tiene
`isActive = false` por la escritura doble, así que el código viejo lo ve igual. Si con
el código viejo se elimina algo, la fila queda con `isActive = false` y sin `deletedAt`:
al volver a la versión nueva, la API lo repara sola al arrancar (con el mismo criterio
que los rellenos de la migración: `deletedAt = updatedAt` y los interesados abiertos de
la persona caen con ella) y deja en el registro la línea
`Soft delete coherence repaired: persons=… properties=… leads=… draggedLeads=…`, solo
con conteos.

**Para la restauración (bloque siguiente).** Mientras dure la escritura doble, restaurar
tiene que poner `isActive = true` junto con `deletedAt = null` (y `deletedById` en nulo),
y no dejar vivo un interesado abierto de una persona que sigue eliminada: si no, la
reparación al arrancar vuelve a eliminar esas filas en cada arranque. Si además hay que revertir el esquema, solo con la copia previa:

```sql
BEGIN;
CREATE SCHEMA IF NOT EXISTS respaldo;
CREATE TABLE respaldo.eliminacion_logica_20261129 AS
  SELECT 'persons'::text AS tabla, id, "deletedAt", "deletedById", "mergedIntoId" AS extra FROM persons
    WHERE "deletedAt" IS NOT NULL OR "mergedIntoId" IS NOT NULL
  UNION ALL SELECT 'properties', id, "deletedAt", "deletedById", NULL FROM properties WHERE "deletedAt" IS NOT NULL
  UNION ALL SELECT 'leads', id, "deletedAt", "deletedById", "deletedVia" FROM leads WHERE "deletedAt" IS NOT NULL;
-- El código anterior no arrastraba interesados: vuelven a estar activos (omitir si se prefiere dejarlos ocultos).
UPDATE leads SET "isActive" = true WHERE "deletedVia" IS NOT NULL;
DROP INDEX IF EXISTS "leads_tenantId_deletedAt_idx";
DROP INDEX IF EXISTS "persons_tenantId_deletedAt_idx";
DROP INDEX IF EXISTS "properties_tenantId_deletedAt_idx";
ALTER TABLE leads DROP COLUMN "deletedAt", DROP COLUMN "deletedById", DROP COLUMN "deletedVia";
ALTER TABLE persons DROP COLUMN "deletedAt", DROP COLUMN "deletedById", DROP COLUMN "mergedIntoId";
ALTER TABLE properties DROP COLUMN "deletedAt", DROP COLUMN "deletedById";
DELETE FROM "_prisma_migrations"
  WHERE migration_name = '20261129051805_eliminacion_logica_personas_propiedades_interesados';
COMMIT;
```
### Antes de habilitar la restauración de eliminados

La restauración (`POST /persons|properties|leads|providers/:id/restore`) no tiene migración. Lo único que conviene
revisar en un ambiente con datos es si quedaron **personas unidas antes de que existiera `mergedIntoId`**: la unión de
entonces solo dejó la nota «Unida con …». La restauración ya rechaza (409 `PERSON_MERGED`) a una persona cuya nota
tiene la línea exacta de la unión («Unida con Apellido, Nombre (id) el aaaa-mm-dd»); una nota con otro texto no
alcanza para saberlo, y esa ficha se podría restaurar como una copia vacía de la conservada. Consulta de solo lectura:

```sql
-- R1. Eliminadas con la nota de una unión y sin mergedIntoId: revisar una por una.
SELECT id, "tenantId", "firstName", "lastName", "deletedAt", notes,
       notes ~ '(^|\n)Unida con .+ \([0-9a-f-]{36}\) el [0-9]{4}-[0-9]{2}-[0-9]{2}($|\n)' AS la_restauracion_la_rechaza
FROM persons
WHERE "deletedAt" IS NOT NULL AND "mergedIntoId" IS NULL AND notes LIKE '%Unida con %'
ORDER BY "tenantId", "deletedAt";
```

Las filas con `la_restauracion_la_rechaza = false` son las que se podrían restaurar por error: si son uniones, se
completa `mergedIntoId` a mano (con la copia previa de `despliegue`, «Copias de seguridad y restauración») o se le avisa a
la inmobiliaria que no las restaure.

### Eliminación lógica de plantillas y envíos programados

La migración `20261130220843_eliminacion_logica_plantillas_y_envios_programados` agrega `deletedAt` y `deletedById` a
`contract_templates`, `email_templates` y `report_schedules`, y cambia el único de nombre de las dos tablas de plantillas
por uno parcial con el mismo nombre (`WHERE "deletedAt" IS NULL`). No transforma datos: lo borrado antes ya no existe y
ninguna fila nace eliminada (verificación 59 del ensayo). No hace falta revisar nada antes.

**Volver a la imagen anterior.** El código anterior no filtra `deletedAt`: las plantillas y los envíos eliminados después
del despliegue vuelven a listarse, y un envío eliminado vuelve a mandarse en la corrida siguiente. Antes de volver atrás,
listar lo eliminado y decidir con la inmobiliaria (solo lectura):

```sql
-- E1. Eliminado desde el despliegue, por tabla.
SELECT 'contract_templates' AS tabla, id, "tenantId", name AS detalle, "deletedAt" FROM contract_templates WHERE "deletedAt" IS NOT NULL
UNION ALL SELECT 'email_templates', id, "tenantId", name, "deletedAt" FROM email_templates WHERE "deletedAt" IS NOT NULL
UNION ALL SELECT 'report_schedules', id, "tenantId", "reportType", "deletedAt" FROM report_schedules WHERE "deletedAt" IS NOT NULL
ORDER BY 1, 3, 5;
```

Si hay que deshacer la migración a mano (solo con la copia previa de «Copias de seguridad y restauración»): un nombre de
plantilla que se repite entre una eliminada y una viva impide volver al único completo, así que las eliminadas se borran
primero (`DELETE … WHERE "deletedAt" IS NOT NULL`, después de guardarlas con E1), y recién entonces se recrean los índices
`…_tenantId_name_key` sin predicado y se quitan las columnas y los índices `…_tenantId_deletedAt_idx`.

### Eliminación lógica de embudos y etapas

La migración `20261130222923_eliminacion_logica_embudos_y_etapas` agrega `deletedAt` y `deletedById` a `pipelines` y
`pipeline_stages` (más `deletedVia` en las etapas) y cambia los únicos `pipelines_tenantId_type_key` y
`pipeline_stages_pipelineId_sortOrder_key` por parciales con el mismo nombre. No transforma datos (verificación 64). No
hace falta revisar nada antes.

**Volver a la imagen anterior.** El código anterior no filtra `deletedAt`: los embudos y las etapas eliminados vuelven a
verse en el tablero, con los interesados eliminados que quedaron en ellos. Antes de volver atrás, listar lo eliminado
(solo lectura):

```sql
-- E2. Embudos y etapas eliminados desde el despliegue.
SELECT 'pipelines' AS tabla, id, "tenantId", name, NULL AS "deletedVia", "deletedAt" FROM pipelines WHERE "deletedAt" IS NOT NULL
UNION ALL SELECT 'pipeline_stages', s.id, p."tenantId", s.name, s."deletedVia", s."deletedAt"
FROM pipeline_stages s JOIN pipelines p ON p.id = s."pipelineId" WHERE s."deletedAt" IS NOT NULL
ORDER BY 1, 3, 6;
```

Deshacer la migración a mano (solo con la copia previa) exige antes que ninguna etapa eliminada repita el orden de una
viva ni un embudo eliminado el tipo de uno vivo: las etapas eliminadas no tienen interesados (se movieron al
eliminarlas) y se pueden borrar; un embudo eliminado con interesados eliminados adentro no se puede borrar, y su tipo hay
que resolverlo con la inmobiliaria.

### Eliminación lógica de los índices cargados a mano

La migración `20261130224413_eliminacion_logica_indices_cargados_a_mano` agrega `deletedAt` y `deletedById` a
`index_data`. No transforma datos ni cambia ningún valor (verificación 62), así que el cálculo de ajustes lee lo mismo
antes y después. No hace falta revisar nada antes.

**Volver a la imagen anterior.** El código anterior no filtra `deletedAt`: un valor eliminado después del despliegue
vuelve a tapar al del sistema en el cálculo de ajustes. Antes de volver atrás, listar los eliminados (solo lectura) y
borrarlos a mano con la copia previa, o decidir con la inmobiliaria:

```sql
-- E3. Índices eliminados desde el despliegue.
SELECT id, "tenantId", "indexType", period, value, "deletedAt" FROM index_data WHERE "deletedAt" IS NOT NULL ORDER BY 2, 3, 4;
```

Y al revés: un período eliminado que se vuelve a cargar **con la imagen anterior** actualiza la fila sin limpiar
`deletedAt` (el código anterior no la conoce), así que al volver a la nueva queda oculto y el cálculo cae al valor del
sistema sin avisar. `index_data` no tiene `updatedAt`, así que una recarga no se distingue en la fila: después de
volver a la nueva, listar con E3 los eliminados y revisarlos con la inmobiliaria (la auditoría de `POST /index-data`
dice qué se cargó con la imagen anterior); el que corresponda se vuelve a cargar desde la pantalla.

### Eliminación lógica del emisor, el punto de venta y el certificado ARCA

La migración `20261130225206_eliminacion_logica_emisor_punto_de_venta_y_certificado` agrega `deletedAt` y `deletedById`
a `arca_issuers`, `arca_puntos_de_venta` y `arca_certificates`, y **rellena** los emisores dados de baja: todo emisor con
`isActive = false` queda eliminado (su baja era lo único que escribía ese valor), con la fecha y el autor del último
DELETE de la auditoría con su id, o con `updatedAt` y sin autor si no hay. `isActive` no se toca. Los puntos de venta y
los certificados se borraban en duro: ninguno nace eliminado (verificación 63). Antes de desplegar, en el ambiente (solo
lectura, con el esquema viejo):

```sql
-- A1. Los emisores que quedan eliminados, con su fecha y autor según la auditoría, y sus comprobantes (deberían ser 0).
SELECT i.id, i."tenantId", i.cuit, i."businessName", i."updatedAt",
       (SELECT max(l."createdAt") FROM audit_logs l WHERE l."tenantId" = i."tenantId" AND l."entityId" = i.id AND l.action = 'DELETE') AS baja_auditada,
       (SELECT count(*) FROM comprobantes c WHERE c."issuerId" = i.id) AS comprobantes
FROM arca_issuers i WHERE i."isActive" = false ORDER BY 2, 4;
```

Un emisor de la lista con comprobantes (no debería haber: la baja los rechazaba) sigue mostrándolos enteros, pero
conviene revisarlo con la inmobiliaria.

**Volver a la imagen anterior (hasta el retiro de `isActive`).** Después de la migración `retira_is_active_de_personas_propiedades_interesados_y_emisores` para volver a una imagen anterior a ella hay que devolver esas columnas con el SQL compensatorio de «Base de datos y migraciones» (o restaurar la copia): sin ellas el código anterior falla. La escritura doble mantiene `isActive` en el emisor, así que el código anterior ve lo
mismo. Si con la imagen anterior se reactiva un emisor por CUIT (pone `isActive = true` sin conocer `deletedAt`), al volver
a la nueva la reparación del arranque le limpia la marca y queda vivo. Un punto de venta o un certificado eliminado después del despliegue, en cambio, vuelve a verse con el código
anterior (el certificado, sin material: no se puede usar y hay que subirlo otra vez). Listarlos antes de volver atrás:

```sql
-- E4. Puntos de venta y certificados eliminados desde el despliegue.
SELECT 'arca_puntos_de_venta' AS tabla, id, "tenantId", number::text AS detalle, "deletedAt" FROM arca_puntos_de_venta WHERE "deletedAt" IS NOT NULL
UNION ALL SELECT 'arca_certificates', id, "tenantId", "commonName", "deletedAt" FROM arca_certificates WHERE "deletedAt" IS NOT NULL
ORDER BY 1, 3;
```

### Eliminación lógica de titularidades y tasaciones

La migración `20261202012257_eliminacion_logica_titularidades_y_tasaciones` agrega `deletedAt` y `deletedById` a
`property_ownerships` y `property_valuations`. No transforma datos ni rellena nada: hasta acá quitar un titular o una
tasación borraba la fila, así que no hay nada eliminado que marcar (verificación 69). No hace falta revisar nada antes.

**Volver a la imagen anterior.** El código anterior no filtra `deletedAt`: lo eliminado después del despliegue vuelve a
verse como titular o como tasación. Antes de volver atrás, listarlo (solo lectura) y borrarlo a mano con la copia previa:

```sql
-- E5. Titularidades y tasaciones eliminadas desde el despliegue.
SELECT 'titularidad' AS tipo, id, "tenantId", "propertyId", "deletedAt" FROM property_ownerships WHERE "deletedAt" IS NOT NULL
UNION ALL
SELECT 'tasación', id, "tenantId", "propertyId", "deletedAt" FROM property_valuations WHERE "deletedAt" IS NOT NULL
ORDER BY 3, 4, 5;
```

### Eliminación lógica de fotos de propiedad y documentos de persona

La migración `20261203045358_eliminacion_logica_adjuntos` agrega `deletedAt` y `deletedById` (e índice con `tenantId`) a
`property_media` y `person_documents`. No transforma datos ni rellena nada: hasta acá quitar una foto o un documento borraba
la fila, así que no hay nada eliminado que marcar (verificación 90). Desde el despliegue, eliminar una foto o un documento lo
marca, da de baja su archivo y deja el objeto en el almacenamiento (también el de las filas anteriores al almacén cifrado).

**Volver a la imagen anterior.** El código anterior no filtra `deletedAt`: lo eliminado después del despliegue vuelve a
verse en galerías y fichas. Listarlo (solo lectura) antes de volver atrás:

```sql
-- E6. Fotos y documentos eliminados desde el despliegue.
SELECT 'foto' AS tipo, id, "tenantId", "propertyId" AS dueno, "deletedAt" FROM property_media WHERE "deletedAt" IS NOT NULL
UNION ALL
SELECT 'documento', id, "tenantId", "personId", "deletedAt" FROM person_documents WHERE "deletedAt" IS NOT NULL
ORDER BY 3, 4, 5;
```

### Eliminación lógica de borradores de liquidación

La migración `20261202065818_eliminacion_logica_borradores_de_liquidacion` agrega `deletedAt` y `deletedById` a `liquidaciones` y cambia `liquidaciones_contractId_period_key`
por un único parcial (`WHERE "deletedAt" IS NULL`) con el mismo nombre. **No rellena nada:** lo borrado antes ya no existe
(verificación 70). Desde el despliegue, eliminar un borrador lo marca en lugar de borrarlo; los renglones quedan con la fila.

### Eliminación lógica de servicios y categorías de reclamo

La migración `20261130233946_eliminacion_logica_servicios_y_categorias_de_reclamo` agrega `deletedAt` y `deletedById` a
`services` y `ticket_categories` y cambia `ticket_categories_tenantId_name_key` por un único parcial con el mismo nombre.
**No rellena nada:** hasta este cambio «Dar de baja» llamaba a DELETE y la fila seguía a la vista y reactivable, así que
todo servicio o categoría con `isActive = false` queda vivo y pausado (ante la duda, viva; verificación 67). Desde el
despliegue, *Dar de baja* pausa (`PATCH isActive: false`) y *Eliminar* es una acción aparte.

Antes de desplegar, para revisar con la inmobiliaria (solo lectura, con el esquema viejo): los apagados cuyo último
evento sobre la pausa fue un DELETE, que con el criterio de la auditoría se habrían dado por eliminados. Siguen vivos y
pausados; si la inmobiliaria quiere eliminarlos, se hace después desde la pantalla.

```sql
-- S1. Servicios y categorías apagados, con su último DELETE o cambio de isActive auditado.
WITH apagados AS (
  SELECT 'services' AS tabla, s.id, s."tenantId", s."serviceType"::text AS detalle, s."updatedAt" FROM services s WHERE NOT s."isActive"
  UNION ALL
  SELECT 'ticket_categories', c.id, c."tenantId", c.name, c."updatedAt" FROM ticket_categories c WHERE NOT c."isActive"
)
SELECT a.*, ultimo.action AS ultimo_evento, ultimo."createdAt" AS fecha, ultimo."userId" AS autor
FROM apagados a
LEFT JOIN LATERAL (
  SELECT l.action, l."createdAt", l."userId"
  FROM audit_logs l
  WHERE l."tenantId" = a."tenantId" AND l."entityId" = a.id
    AND (l.action = 'DELETE' OR (l.action = 'UPDATE' AND l.changes::text LIKE '%"isActive"%'))
  ORDER BY l."createdAt" DESC
  LIMIT 1
) ultimo ON true
ORDER BY 1, 3, 4;
```

Las filas con `ultimo_evento = 'DELETE'` son las que la regla del plan habría eliminado; las demás (sin evento o con un
UPDATE) son pausas.

**Volver a la imagen anterior (hasta el retiro de `isActive`).** Después de la migración `retira_is_active_de_personas_propiedades_interesados_y_emisores` para volver a una imagen anterior a ella hay que devolver esas columnas con el SQL compensatorio de «Base de datos y migraciones» (o restaurar la copia): sin ellas el código anterior falla. La escritura doble deja `isActive` en falso al eliminar, así que el código anterior las
muestra dadas de baja y reactivables. El único parcial de categorías tiene que volver a ser completo: antes, renombrar o
borrar (con la copia previa) las categorías eliminadas cuyo nombre repite el de una viva.

### Eliminación lógica de cuentas bancarias, poderes y roles

La migración `20261201001408_eliminacion_logica_cuentas_poderes_y_roles` agrega `deletedAt` y `deletedById` a
`person_bank_accounts`, `powers_of_attorney` y `person_role_assignments`. No transforma datos: lo quitado antes ya no
existe, ninguna fila nace eliminada y la cuenta predeterminada no cambia (verificación 68). No hace falta revisar nada
antes. Desde el despliegue, la cuenta de cobro de un locador vigente de un contrato abierto no se puede quitar
(409 `BANK_ACCOUNT_IN_USE`). Una cuenta quitada deja `isDefault` en falso: al volver a la imagen anterior, que no filtra `deletedAt`, no hay dos predeterminadas por moneda.

**Volver a la imagen anterior.** El código anterior no filtra `deletedAt`: las cuentas, poderes y roles quitados
después del despliegue vuelven a verse vivos (un poder revocado volvería a habilitar un cobrador y un rol quitado
volvería a filtrar a la persona). Antes de volver atrás, listarlos (solo lectura) y borrarlos a mano con la copia
previa, o decidir con la inmobiliaria:

```sql
-- E5. Cuentas, poderes y roles quitados desde el despliegue.
SELECT 'person_bank_accounts' AS tabla, id, "tenantId", "personId" AS persona, "deletedAt" FROM person_bank_accounts WHERE "deletedAt" IS NOT NULL
UNION ALL SELECT 'powers_of_attorney', id, "tenantId", "principalId", "deletedAt" FROM powers_of_attorney WHERE "deletedAt" IS NOT NULL
UNION ALL SELECT 'person_role_assignments', id, "tenantId", "personId", "deletedAt" FROM person_role_assignments WHERE "deletedAt" IS NOT NULL
ORDER BY 1, 3, 5;
```

### Antes de desplegar la política de lectura sobre lo fiscal y el enmascarado por defecto

Desde este cambio, todo lo fiscal (comprobantes, emisión, emisores, puntos de venta, intentos de emisión, Libro IVA,
panel fiscal y facturación por cuenta del locador), de lectura y de escritura, exige que la política de lectura de la
inmobiliaria deje al rol leer `invoices`. Con la política por defecto (sin guardar: todos leen todo) no cambia nada;
una inmobiliaria que guardó una política sin un rol que hoy emite facturas (Liquidaciones, Gerente) le corta la
emisión a ese rol. El Admin no se ve afectado: lee todo. Consulta de solo lectura, en el ambiente con datos:

```sql
-- P1. Inmobiliarias con una política guardada y qué roles leen facturas.
SELECT id, "readPolicy"->'invoices' FROM tenants WHERE "readPolicy" IS NOT NULL;
```

- Sin filas: nada que hacer.
- Una fila cuyo arreglo no incluye a un rol que hoy emite (Liquidaciones o Gerente, según la inmobiliaria): avisarle a
  la inmobiliaria antes de desplegar. Si el rol tiene que seguir emitiendo, su Admin lo agrega en Configuración →
  Política de lectura (recurso «Facturas»); no se edita la columna a mano. Si la inmobiliaria quiere que ese rol no vea
  facturas, la política ya está bien y el rol deja de emitir.
- Una fila con `null` en `invoices` (política guardada antes de que existiera el recurso): rige el valor por defecto,
  todos los roles leen facturas (`resolveReadPolicy` completa lo que falta); no hace falta tocarla.
- Una política con una forma imposible (un recurso que no es una lista de roles, solo editándola a mano) deja al Admin
  con acceso a todo y a los demás roles con 403 en lo que depende de la política, también en las escrituras; se corrige
  guardándola de nuevo desde la pantalla del Admin.

### Sesiones en cookies y tokens de renovación hasheados

La migración `tokens_de_sesion_hasheados` reemplaza `refresh_tokens.token` y `portal_refresh_tokens.token` por su SHA-256 en
hexadecimal (64 caracteres), en el lugar y de forma idempotente (no toca lo que ya tiene esa forma). Es un `UPDATE` por tabla
sin cambio de esquema.

- **Las sesiones abiertas sobreviven.** El código nuevo hashea el valor que recibe antes de buscarlo, así que quien conserva
  su token en claro renueva sin volver a ingresar, en el personal y en el portal.
- **El portal pasa a cookies `HttpOnly`.** La web nueva ya no guarda tokens: una sesión abierta con la versión anterior
  canjea su token guardado por las cookies en el primer pedido que renueva, y lo borra del navegador. Una pestaña abierta con
  el código anterior de la web, en cambio, pierde la sesión al desplegar la API (su renovación espera los tokens en el
  cuerpo): vuelve a ingresar. Conviene desplegar la API y la web una detrás de la otra.
- **Cookies.** Las del portal usan `COOKIE_DOMAIN`, `SameSite=Lax` y `Secure` (producción) igual que las del personal: el
  dominio tiene que ser el mismo, o el portal queda inaccesible. Los micrositios no leen ninguna: por eso `COOKIE_DOMAIN` queda vacío
  y la API se niega a arrancar con el dominio padre de los micrositios.
- **Vuelta atrás.** No es reversible en los datos: con el código anterior las sesiones abiertas dejan de servir (comparan el
  valor en claro) y se vuelve a ingresar; falla cerrado. Antes de desplegar se toma la copia lógica que exige la sección
  «Despliegue controlado» y se ensaya sobre ella; la verificación 83 del ensayo comprueba que ningún token queda en claro y
  que cada hash es el del valor original.
  Si hubiera que volver al código anterior, las sesiones se invalidan y también vencen, porque con ese código el hash
  guardado sería la credencial y una fila solo revocada podría usarse en su camino de gracia:
  `UPDATE refresh_tokens SET "isRevoked" = true, "expiresAt" = now() WHERE "isRevoked" = false;` y lo mismo en
  `portal_refresh_tokens`.
- **Gracia de la renovación.** Una segunda pestaña que presenta un token recién rotado recibe un par propio una sola vez y
  dentro de los 10 s de la rotación de ese token (`rotatedAt`, `graceUsedAt`); una segunda presentación revoca la familia.
- **Retiro de la transición (1 de marzo de 2027).** El canje del token del cuerpo en `POST /portal/auth/refresh` y la marca
  `portalSession` (que el middleware y el cliente todavía aceptan o borran) se retiran el 2027-03-01: pasados 7 días del
  despliegue ningún token guardado en `localStorage` sigue vivo.
- **Orden.** Las instancias viejas que sigan atendiendo mientras corre la migración pueden escribir un token en claro: queda
  sin efecto (falla cerrado). Se resuelve reiniciando el servicio `api`; no hace falta repetir la migración.

### Desplegar el alquiler conforme al contrato y la corrección de provisorios

Este cambio hace que el alquiler de cada liquidación sea el que corresponde por contrato y que la diferencia de un ajuste
provisorio se cobre (o se acredite) una sola vez, mes por mes, contra lo que correspondía al aprobar cada mes. Desde el
despliegue, cada aprobación guarda esa base (`approvedRentNet`). Los meses aprobados **antes** no la tienen: quedan
**fuera de la cuenta automática** y se revisan a mano. Esta sección es el procedimiento completo, en orden, para alguien
que no conoce el código. Se ensayó en el ambiente de demostración el 30/11/2026.

#### Qué hace el sistema solo desde el día del despliegue (y por qué no hace falta frenarlo)

Desde que la versión nueva arranca corren solos dos procesos diarios, en todas las inmobiliarias:

- **07:00 (Buenos Aires), ajustes y corrección de provisorios.** Cuando sale el índice oficial de un mes que se había
  estimado, crea el ajuste **definitivo** del provisorio. Desde ese momento la próxima generación de ese contrato trae la
  diferencia de los meses aprobados después del cambio.
- **07:30, generación.** A la inmobiliaria a la que le faltan `leadDays` días o menos (10 por defecto) para el mes
  siguiente le genera las liquidaciones de ese mes, como **borradores**.

No hay que pausarlos para revisar los meses anteriores al cambio, y no hay ningún interruptor para eso: la prueba
CP-3210 corrió la generación automática con meses a revisar pendientes, a la mañana siguiente de crearse el definitivo, y
la generación no cobró nada que la revisión fuera a cambiar. Con un provisorio de 104.550 y un definitivo de 105.060:

| Contrato | Diciembre (antes del cambio) | Enero (después) | Febrero, generado solo | La revisión de diciembre | Marzo, generado solo |
|---|---|---|---|---|---|
| A | emitido con el provisorio | aprobado con 104.550 | 510 por enero; nada por diciembre | sugiere 510; se convierte en cargo | el cargo de 510, una vez; nada más por enero |
| B | emitido con 100.000; cargo viejo de 4.550 sin mes | aprobado con 104.550 | 510 por enero y el cargo viejo de 4.550 | sugiere 510 (105.060 − 100.000 − 4.550); se da por saldado | nada |

Es así por diseño:

- Un mes anterior al cambio **nunca** entra solo en una liquidación, por ningún camino (ni la generación ni el cargo de
  un ajuste aplicado tarde). Revisarlo crea, como mucho, un cargo nuevo para la próxima generación; no cambia nada de lo
  que ya se generó.
- Lo que la generación agrega sola es exactamente `nextDifferences` (las diferencias de los meses aprobados después del
  cambio, que la revisión no toca) y los cargos pendientes que ya existían, cada uno por su propio documento, como antes
  del cambio. Un cargo del mecanismo anterior la revisión lo cuenta como «probablemente ya cobrado».
- La generación deja borradores: nada le llega al inquilino hasta que alguien aprueba y envía.

**El riesgo real es otro**, y por eso el sistema avisa en lugar de frenar:

1. Un mes a revisar que nadie resuelve **no se cobra nunca**. Después del egreso del contrato ya no hay dónde cobrarlo
   (`NO_PLACE_TO_COLLECT`): se resuelve antes de la última liquidación del contrato.
2. Un cargo del mecanismo anterior que la inmobiliaria no reconoce entra en el próximo borrador. Si la revisión dice que
   no corresponde, se anula antes de generar, o se quita del borrador antes de aprobarlo. Y se anula **antes de resolver
   el mes** que lo cuenta (paso 7.2): la sugerencia de ese mes lo descuenta como ya cobrado.
3. Un borrador generado después de un definitivo nuevo trae una diferencia que nadie miró si se aprueba sin revisarlo.

**Los avisos:** mientras queden meses a revisar sin resolver, el resultado del proceso de las 07:00 los cuenta
(`legacyPending`: cuántos meses, en cuántos contratos y cuáles, por inmobiliaria) y los guarda con la fecha. El diálogo
**Generar mes** muestra lo guardado («Contados el …»), con el enlace a la pestaña *Ajustes* de cada contrato y
**Recalcular** para contarlos en el momento. Resolver un mes actualiza lo guardado de ese contrato; anular desde el centro de carga la conversión de un mes o un cargo viejo, o aplicar un ajuste tarde durante el día, lo marca como viejo y el diálogo lo vuelve a contar al abrirse, así que nunca muestra un conteo que sabe viejo. Y Admin y Gerente
reciben **una notificación por día**, *Meses para revisar a mano pendientes*, que abre ese diálogo. Cuando un definitivo
nuevo deja meses así, llega además el aviso por contrato de siempre. Contarlos no recorre todo el historial: una sola
consulta elige los contratos que tienen un mes emitido antes del cambio con un definitivo o con un ajuste aplicado
después de emitirlo, que son los únicos que pueden tener algo para revisar.

#### Antes de empezar

- **Una máquina con** una copia del repositorio con git (no una copia de `git archive`) en el commit a desplegar, con
  `pnpm install --frozen-lockfile` hecho. Además: `psql` y `pg_restore` (de una versión igual o mayor que la del servidor),
  `jq` y la línea de comandos de Railway enlazada al proyecto y al ambiente (`railway link`; comprobar con
  `railway status`).
- **El commit que HOY corre en el ambiente** (la base del ensayo, no `origin/main`). Si no está anotado, se deduce de
  las migraciones aplicadas: la última aplicada identifica el último commit con migraciones, que alcanza para el ensayo.

  ```sql
  -- En el ambiente (o en su copia): la última migración aplicada.
  SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1;
  ```

  ```bash
  # En el repositorio: el commit que la agregó.
  git log -1 --format=%h -- apps/api/prisma/migrations/<esa carpeta>
  ```

- **Un nombre propio para cada base de ensayo** (por ejemplo `realfy_ensayo_<tu usuario>_<fecha>`): la máquina es
  compartida y un nombre fijo choca con el ensayo de otra persona.

#### 1. Antes de desplegar, en el ambiente (solo lectura, con el esquema viejo)

Estas tres consultas no usan columnas nuevas y se corren contra la base del ambiente. Las del paso 3 **no**: dan
`column "forPeriod" does not exist` antes de migrar.

1. **La migración que se quitó no está aplicada.**

   ```sql
   SELECT migration_name, finished_at FROM _prisma_migrations
   WHERE migration_name = '20261129165910_diferencias_cobradas_antes_del_cambio';
   ```

   Esperado: ninguna fila. Si aparece, **no desplegar** y avisar al equipo: esa migración existió solo en una rama de
   trabajo y su contenido cambió.
2. **Aprobadas sin enviar.**

   ```sql
   SELECT l.id, l."contractId", to_char(l.period, 'YYYY-MM') AS mes, l."createdAt"
   FROM liquidaciones l WHERE l.status = 'Aprobada' ORDER BY l.period;
   ```

   Esperado: ninguna fila. Una Aprobada sin enviar al desplegar queda **para siempre** como anterior al cambio (sin la
   base), y la revisión toma su fecha de generación como la de aprobación. Por eso un ajuste aplicado entre que se generó
   y que se aprobó figura como tardío, con una sugerencia de más. Se envían antes de desplegar (o se anulan si no
   corresponden). Las que queden aparecen después para revisar a mano: anotarlas.
3. **La copia de la base**, tomada justo antes, por `railway ssh` (la base no se publica fuera de Railway):

   ```bash
   f=copia-<ambiente>-$(date -u +%Y%m%dT%H%MZ).dump
   railway ssh --service db --environment <ambiente> -- \
     'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner | base64 -w0' </dev/null | base64 -d > "$f"
   chmod 600 "$f"; pg_restore -l "$f" | grep -c ';'   # más de 50 entradas; si no, la copia está mal
   sha256sum "$f" > "$f.sha256"
   ```

   En `piloto` se usa el script de la copia diaria en su modo de solo base (ver `operacion-piloto.md`), que además la
   cifra y la sube.

#### 2. El ensayo de las migraciones (en la máquina, sobre datos sintéticos)

```bash
DATABASE_URL=postgresql://<usuario>:<clave>@localhost:5432/postgres \
REHEARSAL_DB=realfy_ensayo_<tu usuario>_<fecha> \
  scripts/migration-rehearsal.sh --despliegue <commit que corre hoy en el ambiente>
```

`DATABASE_URL` apunta a cualquier base del servidor (`postgres`): el script crea `REHEARSAL_DB` y la borra al terminar.
Si el nombre ya existe, falla sin tocarla. Esperado: la lista de las migraciones nuevas y, al final, «El ensayo de
migraciones pasó (N verificaciones)». Con `--despliegue`, si la base no es anterior al commit
a desplegar (por ejemplo `origin/main` después de integrar), dice **«NO SE ENSAYÓ NADA»** y termina con código 3. No es
un ensayo que pasó: se corrige la base.

**Cómo se leen `ok`, `omite` y `FALLA`** (no dependen de cuántas verificaciones haya: ese N cambia con cada versión):

- Una verificación cuya primera línea es `-- migracion: <carpeta>` **solo corre si esa migración es nueva** respecto de
  la base del ensayo (el commit que corre hoy en el ambiente). Si no lo es, dice `omite` y la razón: es lo normal para
  casi todas (con la base de `a022fa71`, las 40 y 48 dicen `omite`: sus migraciones ya estaban aplicadas allí). Las que
  no tienen esa línea corren siempre.
- Lo que hay que confirmar es que **cada migración nueva de la lista tenga su verificación en `ok`**, no en `omite`:

  ```bash
  for m in <las carpetas de «Migraciones nuevas respecto de la base»>; do
    grep -l "^-- migracion: $m" apps/api/test/migration-data/checks/*.sql
  done
  ```

  Cada archivo que sale debe figurar con `ok` en el informe del ensayo (en `a022fa71` → `40912845` es la 53,
  `meses_a_revisar_guardados`). Una migración nueva sin ningún archivo en esa lista no tiene verificación: se avisa al
  equipo, no se da por verificada.
- `FALLA` (con las filas que encontró debajo): no desplegar; el nombre de la verificación dice qué quedó mal.

#### 3. La copia del ambiente, migrada (en la máquina)

```bash
createdb realfy_copia_<tu usuario>_<fecha>
pg_restore --no-owner --no-privileges -d realfy_copia_<tu usuario>_<fecha> "$f"
cd apps/api && DATABASE_URL="<URL de la copia>" ./node_modules/.bin/prisma migrate deploy && cd ../..
psql "<URL de la copia>" -f apps/api/test/migration-data/checks/40_diferencias_de_alquiler_por_mes.sql
psql "<URL de la copia>" -f apps/api/test/migration-data/checks/48_un_saldo_vigente_por_mes.sql
```

Sin `--no-owner` la restauración puede fallar por los dueños de los objetos. Esperado: las verificaciones de las
migraciones nuevas (aquí la 40 y la 48 y, con la versión de `40912845`, también la 53; se corren igual con `psql` aunque
el ensayo las haya dado por `omite`) devuelven cero filas; si alguna devuelve filas, no desplegar y avisar con esas filas. Sobre esta copia **migrada** (o después de
desplegar, en el ambiente) se corren las consultas que usan columnas nuevas:

1. **Renglones viejos de corrección y cargos tardíos sin mes** (lo que la revisión va a mostrar como ya cobrado o posible):

   ```sql
   SELECT l."contractId", to_char(l.period, 'YYYY-MM') AS en_la_liquidacion_de, l.status,
          li.id, li.type, li.amount, li.description
   FROM liquidacion_line_items li JOIN liquidaciones l ON l.id = li."liquidacionId"
   WHERE li."sourceType" = 'ContractAdjustment' AND li."forPeriod" IS NULL AND l.status <> 'Anulada'
   ORDER BY l."contractId", l.period;

   SELECT "contractId", id, amount, status, description,
          substring(description from 'no incluida en la liquidaci[oó]n de ([0-9]{4}-(?:0[1-9]|1[0-2]))') AS mes
   FROM pending_charges
   WHERE kind = 'AjusteRetroactivo' AND "sourceType" = 'ContractAdjustment' AND "forPeriod" IS NULL
     AND status IN ('Pendiente', 'CobradoAnticipado', 'Imputado')
   ORDER BY "contractId", "createdAt";
   ```

   Esperado: lo que la inmobiliaria reconoce como cobrado con el mecanismo anterior. Un cargo con `mes` vacío no se
   atribuye a ningún mes: en la revisión figura como «podría ser de este mes» y se decide con la inmobiliaria. Un cargo
   `Pendiente` de esta lista entra solo en la próxima generación (riesgo 2 de arriba).
2. **Provisorios aplicados después de emitir meses posteriores a ellos:**

   ```sql
   SELECT a."contractId", to_char(a."adjustmentDate", 'YYYY-MM') AS ajuste, a."appliedAt",
          to_char(l.period, 'YYYY-MM') AS mes, l.status
   FROM contract_adjustments a
   JOIN liquidaciones l ON l."contractId" = a."contractId"
     AND l.period >= date_trunc('month', a."adjustmentDate")
     AND l.status NOT IN ('Borrador', 'Revision', 'Anulada')
     AND COALESCE(l."sentAt", l."createdAt") < a."appliedAt"
   WHERE a."isProvisional" AND a."appliedAt" IS NOT NULL
   ORDER BY a."contractId", l.period;
   ```

   Esperado: en un contrato **sin** cobro retroactivo, esos meses no los toca ese provisorio y no aparecen en
   `nextDifferences`; con cobro retroactivo, los anteriores al cambio aparecen para revisar a mano.
3. **Los meses anteriores al cambio** (para cruzar con la prueba del mantenimiento):

   ```sql
   SELECT "contractId", to_char(period, 'YYYY-MM') AS mes, status
   FROM liquidaciones
   WHERE "approvedRentNet" IS NULL AND status NOT IN ('Borrador', 'Revision', 'Anulada')
   ORDER BY "contractId", period;
   ```

   Después del despliegue son todos los meses emitidos hasta ese día: es normal que sean muchos.
4. **La prueba del mantenimiento sobre la copia** (recomendado: muestra antes de desplegar lo que va a haber que revisar,
   en todas las inmobiliarias y sin credenciales):

   ```bash
   # En una copia recién instalada el build de la API falla solo (TS2307: no encuentra '@realfy/shared'): primero el
   # cliente de Prisma y el paquete compartido, en el mismo orden que Dockerfile.api.
   (cd apps/api && ./node_modules/.bin/prisma generate)
   pnpm --filter @realfy/shared build
   pnpm --filter @realfy/api build
   DATABASE_URL="<URL de la copia>" node apps/api/dist/main.js mantenimiento-alquileres > prueba-copia.txt
   ```

   Si el build falla, `apps/api/dist/main.js` queda a medias pero existe: no se corre (se borra `apps/api/dist` y se
   repite). Se lee como la del paso 5. La segunda línea (la primera es el título) dice a qué base se conectó: tiene
   que ser la copia. La última línea dice cómo terminó (`RESULTADO: …`, ver el paso 5). Al terminar se borra
   la copia (`dropdb realfy_copia_<tu usuario>_<fecha>`).

#### 4. El despliegue, con la API detenida

Railway deja viva la instancia vieja durante el build, la migración y el chequeo de salud. En el ensayo hubo entre 3 y 6
segundos con respuestas 502 durante el recambio. Más grave: una liquidación **aprobada por la versión vieja** en esa
ventana queda para siempre sin la base guardada. Por eso se detiene la API antes, con el mismo procedimiento ensayado
para la facturación electrónica («Cómo se despliega», en esa sección):

1. Avisar a la inmobiliaria (en `piloto`) y repetir la consulta de *Aprobadas sin enviar* (paso 1.2): tiene que dar
   ninguna fila.
2. `railway down --service api --environment <ambiente> -y` (actúa sobre lo enlazado: comprobar antes con
   `railway status`). `/api/health` pasa a responder 404.
3. Desde la copia limpia del commit (`git archive`, ver «Despliegue controlado»):
   `railway up --service api --environment <ambiente> --detach`, y el servicio `web` cuando la API ya está en SUCCESS
   con `/api/health` en 200 (en demo, API nueva y web anterior convivieron más de dos horas sin errores, pero no conviene dejarlo así).
4. Corte esperado: **entre 1 y 2 minutos** sin API (medido en demo con `40912845`: 72 s de `railway down` a SUCCESS;
   cuenta el build, así que crece con el tamaño del árbol y de las migraciones), sin ningún momento con dos versiones a la vez. La web responde, pero sus
   pantallas no cargan datos hasta que la API vuelve.
5. Después: `/api/health` en 200 con `files: ready`, y las migraciones aplicadas iguales a las del commit
   (`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name`).

#### 5. La prueba del mantenimiento, en el ambiente (no escribe nada)

El mantenimiento se corre **por inmobiliaria**. Con el comando de operación se corre en todas a la vez, dentro del
servicio de la API (con su base y su configuración, sin credenciales de usuario):

```bash
# Las inmobiliarias: id, activa o no, nombre
railway ssh --service api --environment <ambiente> -- \
  'cd /app && node apps/api/dist/main.js mantenimiento-alquileres --listar' </dev/null
# La prueba en todas las activas (o en una: --inmobiliaria <id>), en texto y en JSON
railway ssh --service api --environment <ambiente> -- \
  'cd /app && node apps/api/dist/main.js mantenimiento-alquileres' </dev/null > prueba-$(date -u +%Y%m%dT%H%MZ).txt
railway ssh --service api --environment <ambiente> -- \
  'cd /app && node apps/api/dist/main.js mantenimiento-alquileres --json' </dev/null > prueba.json
```

El comando usa el mismo código que `POST /api/liquidaciones/maintenance/recalculate-drafts` y no imprime datos de las
personas: cada contrato va con su id y la dirección de la propiedad. Usa solo `DATABASE_URL` (no lee ningún `.env`: sin
esa variable falla con un mensaje). Las primeras líneas dicen **a qué base se conectó** (servidor, puerto y nombre, sin
usuario ni clave), cuántas inmobiliarias y contratos ve y qué versión corre (la última migración del código y la última
aplicada en la base; el despliegue y el commit, si Railway los informa). Si no es la base que se esperaba, se corta ahí.

**Cómo saber si salió bien: por la salida, no por el código.** `railway ssh` **no devuelve el código de salida del
comando** (un 2 llega como 1, un 0 llega como 0) y la salida llega con CRLF. Por eso el comando dice el resultado en la
salida:

- **En texto**, la **última línea** es `RESULTADO: OK`, `RESULTADO: CON_FALLAS (…)` (alguna inmobiliaria falló: su sección
  dice cuál y por qué; el código sería 1) o `RESULTADO: ERROR (no se hizo nada)` (error de uso, base equivocada,
  `--base` que no coincide o sin `DATABASE_URL`; el código sería 2). Si no hay ninguna línea `RESULTADO:` el comando no
  llegó a terminar (cayó con un error): se trata como falla y se mira lo que imprimió.

  ```bash
  tail -n 1 prueba-<fecha>.txt | tr -d '\r'
  ```

- **En JSON** el documento es uno solo y trae `resultado` en la raíz (`OK` o `CON_FALLAS`), además de
  `totals.failedTenants`. Un error de uso no imprime JSON sino texto (con su `RESULTADO: ERROR`): un `jq` que no puede
  leerlo es la señal.

  ```bash
  jq -r '.resultado, "inmobiliarias con error: \(.totals.failedTenants)"' prueba.json
  ```

**En prueba abre la base en una sesión de solo lectura**: cualquier escritura, de cualquier parte del código, falla en
lugar de escribir. Tampoco corre la reparación de la eliminación lógica que la API hace al arrancar: al armarse solo
conecta la base y registra quién hace la cuenta de las diferencias. Se comprobó en local sobre una copia de la base de
demostración con una fila que esa reparación tocaría: las 109 tablas quedaron iguales.

**Una lectura que escribe (fuera de este comando).** El comando no escribe nada, pero `GET /api/liquidaciones/rent-differences/pending-review`
(la que lee el diálogo *Generar mes*) **guarda el conteo en `tenants.legacyReviewPending` la primera vez que se la consulta**
en una inmobiliaria, o con `?refresh=true`, porque todavía no hay nada guardado. Es la única escritura de esa lectura y no
toca importes, pero cambia esa columna: las huellas de las tablas ya no son idénticas antes y después de abrir ese
diálogo, y lo guardado queda con la fecha de ese día hasta que lo vuelve a contar el proceso de las 07:00 o un
«Recalcular». Una prueba que compara huellas se hace con el comando, no con esa ruta.

**Sin el comando** (una inmobiliaria por vez, como Admin de esa inmobiliaria), el token se pide sin que quede en el
historial del intérprete y **vence a los 15 minutos** (si responde 401, se vuelve a pedir):

```bash
read -r -p 'Correo: ' EMAIL; read -r -s -p 'Clave: ' CLAVE; echo
TOKEN=$(jq -n --arg email "$EMAIL" --arg password "$CLAVE" '{email: $email, password: $password}' \
  | curl -sS -X POST "https://<api>/api/auth/login" -H 'Content-Type: application/json' -d @- | jq -r '.tokens.accessToken')
unset CLAVE
curl -sS -X POST "https://<api>/api/liquidaciones/maintenance/recalculate-drafts" \
  -H @<(printf 'Authorization: Bearer %s\n' "$TOKEN") -H 'Content-Type: application/json' \
  -d '{"dryRun": true}' > prueba.json
```

**Cómo se lee.** El informe en texto tiene una sección por inmobiliaria y los totales al final. En el JSON del comando,
cada inmobiliaria está en `.tenants[]`, con `.tenant` (`id`, `name`), `.result` (el informe) y, si falló, `.error` con
`result` en `null`. La respuesta de `curl` es directamente ese `result` de una sola inmobiliaria: para leerla con los
mismos `jq` de abajo se la envuelve una vez (los filtros no sirven sobre la respuesta cruda, y el primero imprimiría
«vacío» sin haber mirado nada):

```bash
jq '{tenants: [{tenant: {id: "<id de la inmobiliaria>", name: "<nombre>"}, result: .}]}' prueba.json > prueba-envuelta.json
# y se usa prueba-envuelta.json en lugar de prueba.json en los jq de abajo
```

- **Borradores:** `adopted` = el borrador ya coincide con el contrato y solo se anota su huella (no cambia ningún importe);
  `unchanged` = ya la tenía; `refreshed` = cambiaría sus renglones de alquiler (el detalle está en `changes`, con el total
  antes y después); `skipped` = no se trató, con el motivo en `skippedDrafts`. `NOT_BILLED`: el contrato ya no liquida ese
  mes (por ejemplo, el borrador de un contrato rescindido): se anula. `CURRENCY_MISMATCH`: el contrato cambió de
  moneda. `NOT_EDITABLE`: dejó de ser borrador mientras corría.
- **`nextDifferences`:** lo que la **próxima** generación de cada contrato cobraría o acreditaría como corrección de un
  provisorio, por contrato y mes, con de dónde sale (corresponde − base − ya cobrado). **Vacío es un resultado válido**
  (la próxima generación no agrega ninguna corrección): el texto lo dice así, y el primer `jq` de abajo imprime «vacío».
  Es lo normal mientras no haya definitivos nuevos. Si alguna inmobiliaria falló, ese `jq` no dice «vacío»: dice
  `SIN RESULTADO` (una inmobiliaria sin informe no puede dar por vacía su lista).
- **`toReview`:** `LEGACY_MONTH`, un mes anterior al cambio que un ajuste toca, para revisar a mano. Trae lo emitido, lo
  que corresponde hoy, lo ya cobrado, la sugerencia y el motivo. Trae además **cuándo se emitió** (`issuedAt`) y **cuándo
  se aplicaron** el provisorio, el definitivo y los ajustes tardíos: no hace falta cruzar tablas.
  `ADJUSTMENT_PREVIEW_FAILED`, un ajuste vencido que no se pudo calcular en prueba (casi siempre un índice que todavía no
  se publicó).

```bash
# Sobre el JSON del comando (o el de curl ya envuelto). La primera columna es el id de la inmobiliaria.
jq -r '(([.tenants[] | select(.result == null)] | length) as $fallaron
       | [.tenants[] | .tenant.id as $t | (.result // empty) | .nextDifferences[]
          | [$t, .contractId, .period, .billedIn, .amount, .expected, .base, .charged]] as $filas
       | if ($filas | length) > 0 then ($filas[] | @tsv)
         elif $fallaron > 0 then "SIN RESULTADO: \($fallaron) inmobiliaria(s) fallaron; no se puede decir que nextDifferences esté vacío"
         else "nextDifferences vacío: la próxima generación no agrega correcciones" end)' prueba.json
jq -r '.tenants[] | .tenant.id as $t | (.result // empty) | .toReview[] | select(.kind == "LEGACY_MONTH")
       | [$t, .contractId, .period, .issuedAt[0:10], .emitted, .expectedNow, .collectedBefore, .suggested,
          ([.lateAdjustments[].appliedAt[0:10]] | join(","))] | @tsv' prueba.json
jq -r '.tenants[] | .tenant.id as $t | (.result // empty) | .skippedDrafts[]
       | [$t, .id, .contractId, .period, .reason, .detail] | @tsv' prueba.json
# Las inmobiliarias que fallaron (sin informe):
jq -r '.tenants[] | select(.result == null) | [.tenant.id, "ERROR", .error] | @tsv' prueba.json
```

**Esperado:** ningún par (contrato, mes) de `nextDifferences` está en la lista del paso 3.3; cada
`ADJUSTMENT_PREVIEW_FAILED` tiene un motivo conocido; cada omitido tiene su motivo. Si `nextDifferences` trae un mes de
esa lista, o un importe que nadie reconoce, se avisa al equipo con ese contrato y ese mes, y no se aprueba el borrador
que lo traiga.

**La prueba vale para el día en que se corre.** Cada mañana el proceso de las 07:00 puede crear un definitivo nuevo, y
desde ese momento `nextDifferences` cambia. Se repite antes de aprobar los borradores generados después de un definitivo
nuevo: lo avisa la notificación de los meses a revisar, o `trueUps` en el resultado del proceso diario. Por ejemplo, un
provisorio con el IPC de noviembre estimado se corrige cuando se publica el oficial, a mediados de diciembre; la prueba
corrida el día del despliegue no lo muestra.

#### 6. Aplicar (escribe)

```bash
railway ssh --service api --environment <ambiente> -- \
  'cd /app && node apps/api/dist/main.js mantenimiento-alquileres --aplicar --base <nombre de la base>' </dev/null > aplicado.txt
```

`--base` es obligatorio y tiene que ser el nombre que la prueba mostró en «Base: …»: si no coincide con la base
conectada, no aplica nada y termina con `RESULTADO: ERROR (no se hizo nada)` (código 2 dentro del contenedor, que
`railway ssh` no devuelve: se lee la última línea de `aplicado.txt`). (O el mismo `curl` con `{"dryRun": false}`.) Recalcula los borradores de
`changes` y anota la huella de los `adopted`. Deja una fila de auditoría por borrador recalculado
(`refresh-rent-lines-maintenance`) y una del total por inmobiliaria (`liquidacion.maintenance.recalculate-drafts`); las del
comando anotan en `origin` que vinieron de él, con el equipo y el usuario del sistema. Es idempotente: correrlo otra vez
da `refreshed 0`. Un borrador que ya coincide con el contrato nunca cambia, y no se agrega un alquiler al lado del que
alguien ya puso a mano.

#### 7. Lo que queda para revisar a mano

1. **Las emitidas de `emittedNotConforming` y los cargos de `manualRentCharges`** (en el ambiente con clientes reales,
   antes de dar por terminado el despliegue): el mantenimiento no los toca. Una Aprobada que no coincide no se envía
   hasta que Admin o Gerente confirme sus importes. Si no corresponde, se puede anular: el período queda sin liquidación
   (no se vuelve a generar) y lo que corresponda cobrar se resuelve aparte. Una Enviada o una Vencida puede diferir
   porque un ajuste se aplicó después de emitirla: esa diferencia se cobra aparte, como cargo, si el contrato tiene la
   convención retroactiva. Un cargo de ajuste retroactivo cargado a mano que todavía está pendiente se cancela si no
   corresponde (no se edita).
2. **Los meses anteriores al cambio (`LEGACY_MONTH`).** Se revisan con la inmobiliaria en la pestaña *Ajustes* de cada
   contrato. Ahí se ve lo emitido, el provisorio y el definitivo, lo que el sistema generaba entonces y lo que
   correspondería hoy, y lo del mecanismo anterior atribuido a ese mes («probablemente ya cobrado»), que la **diferencia
   sugerida** ya descuenta. El renglón de una corrección se atribuye a los meses entre la fecha del ajuste y el mes
   anterior al de su liquidación (si no está anulada), a razón de definitivo menos provisorio, cuando su importe coincide
   con esa cuenta. El cargo de un ajuste tardío se atribuye al mes que dice su descripción. Lo que no se puede atribuir
   figura como «podría ser de este mes» y no se descuenta.

   **Primero los cargos viejos, después cada mes.** Antes de resolver un mes, se discuten con la inmobiliaria los cargos
   del mecanismo anterior que la revisión le atribuye (o que muestra como posibles), y se anulan los que no correspondan
   (centro de carga, Admin o Gerente, con motivo). La sugerencia del mes ya los descuenta como cobrados: si el mes se
   resuelve primero y el cargo viejo se anula después, el mes queda corto en ese importe. Por eso, anular un cargo viejo
   que un mes ya resuelto tenía en cuenta responde **409 `OLD_CHARGE_MONTH_RESOLVED`** con los meses. En ese caso: deshacer
   la resolución en la pestaña *Ajustes* (deshacer el saldo; o anular el cargo de la diferencia, que en un mes anterior
   al cambio devuelve el mes a la lista sin saldarlo), anular el cargo viejo y resolver el mes otra vez, ahora con la
   sugerencia sin descontarlo.

   Admin o Gerente resuelve cada mes **convirtiéndolo en un cargo** (importe y motivo) o **dándolo por saldado** (con
   motivo). Los que sugieren 0 porque lo anterior los cubre se saldan en 0 de a varios, con un motivo común. **Cuándo:**
   no hay apuro por la generación (nunca se cobran solos), pero hay que hacerlo antes de la última liquidación de cada
   contrato, y antes de aprobar un borrador que traiga un cargo del mecanismo anterior que la inmobiliaria discuta.
   Mientras queden, llega el aviso diario. Cobrar o saldar es una decisión de negocio de la inmobiliaria, no de quien
   despliega. Primero, los contratos que terminan pronto (fin pactado, fin real o rescisión en los próximos 60 días), con
   meses que todavía pueden estar para revisar (solo lectura; la lista exacta de cada uno está en su pestaña *Ajustes*):

   ```sql
   SELECT c.id AS contrato, c.status,
          to_char(COALESCE(c."terminationDate", c."actualEndDate", c."endDate"), 'YYYY-MM-DD') AS termina,
          string_agg(to_char(l.period, 'YYYY-MM'), ', ' ORDER BY l.period) AS meses
   FROM contracts c
   JOIN liquidaciones l ON l."contractId" = c.id
   WHERE COALESCE(c."terminationDate", c."actualEndDate", c."endDate") BETWEEN current_date AND current_date + 60
     AND l."approvedRentNet" IS NULL AND l.status NOT IN ('Borrador', 'Revision', 'Anulada')
     AND NOT EXISTS (SELECT 1 FROM rent_difference_settlements s
                     WHERE s."contractId" = c.id AND s.period = l.period AND s."revokedAt" IS NULL)
     AND NOT EXISTS (SELECT 1 FROM pending_charges p
                     WHERE p."contractId" = c.id AND p."forPeriod" = l.period AND p.kind = 'AjusteRetroactivo'
                       AND p.status <> 'Anulado')
     AND EXISTS (SELECT 1 FROM contract_adjustments a
                 WHERE a."contractId" = c.id AND a."appliedAt" IS NOT NULL
                   AND (a."trueUpOfId" IS NOT NULL
                        OR (date_trunc('month', a."adjustmentDate") <= l.period
                            AND a."appliedAt" > COALESCE(l."sentAt", l."createdAt"))))
   GROUP BY c.id, c.status, termina
   ORDER BY termina, c.id;
   ```

   Puede traer de más (un mes que sugiere 0 sin nada del mecanismo anterior no figura en la pestaña), nunca de menos.
3. **Meses de correcciones provisorias sin liquidación en el sistema:** los que
   `GET /api/contracts/:id/adjustments?pendingTrueUp=true` muestra como `waiting` no se cobran hasta que tengan una
   liquidación emitida. Los anteriores a la carga del contrato se dan por saldados con
   `POST /api/liquidaciones/rent-differences/settle` (Admin o Gerente, con motivo).

Un borrador que después de recalcularse no coincide con el contrato (por ejemplo, con el alquiler viejo editado a mano)
no se aprueba hasta que alguien restablece lo calculado o un Admin o Gerente confirma esos importes con un motivo (ver el
manual de usuario).

**Índices propios.** Un ajuste sale provisorio solo si falta el índice **oficial** de algún mes. Un estimado que carga la
inmobiliaria no reemplaza al oficial del sistema: si el sistema ya tiene el oficial de ese mes, el ajuste sale
definitivo. Entre dos valores oficiales, o entre dos estimados, gana el de la inmobiliaria. Para probar un provisorio
en un ambiente de prueba hace falta un mes sin oficial.

**Un índice cargado con otra unidad.** IPC, CVS y CER se cargan como **variación mensual en %** (2,7), no como el nivel del
índice (122); desde esta versión la API rechaza al cargarlo a mano un valor fuera de **-10 a 60** (400 `INDEX_VALUE_OUT_OF_RANGE`; ADR-0011,
addendum del 30 de noviembre). Lo que ya estaba guardado no se migra ni se corrige: se lista con esta consulta de solo
lectura, en el ambiente (la base de la API; con `railway ssh --service db …` y `psql`, como las demás):

```sql
SELECT COALESCE(CASE WHEN d."tenantId" = '__system__' THEN 'sistema' ELSE t.name END, '(sin inmobiliaria)') AS origen,
       d."tenantId", d."indexType", to_char(d.period, 'YYYY-MM') AS mes, d.value, d.source, d."isEstimate",
       d."createdAt"::date AS cargado
FROM index_data d
LEFT JOIN tenants t ON t.id = d."tenantId"
WHERE d."indexType" IN ('IPC', 'CVS', 'CER') AND (d.value < -10 OR d.value > 60)
ORDER BY origen, d."tenantId", d."indexType", d.period;
```

Esperado: ninguna fila. Una fila de una inmobiliaria es casi siempre un nivel cargado como variación (122,25 donde va 2,7):
antes de aplicar el mantenimiento de esa inmobiliaria (paso 6) hay que corregirla cargando el valor correcto en
*Configuración, Datos de índices* (reemplaza al guardado para ese mes) y repetir la prueba. Una fila de `sistema` no se toca a
mano: se avisa al equipo (la fuente oficial no debería traer eso).

## Almacenamiento (MinIO)

La imagen `minio/minio` fue retirada de Docker Hub. Los dos ambientes corren
ahora `bitnamilegacy/minio:2025.7.23-debian-12-r5`, con la variable
`RAILWAY_RUN_UID=0` y el volumen montado en `/bitnami/minio/data`. Al crear el
servicio de cero hace falta además `PORT=9000`: sin ella el dominio responde 502. La versión
está fijada a propósito: una etiqueta móvil volvería a exponer el servicio a que
otra imagen de terceros desaparezca o cambie sin aviso. El almacenamiento de
`production` se cambió a esta imagen el 2026-10-31.

Hay una trampa al cambiar la imagen. Un «redeploy» de un despliegue existente
reutiliza la imagen de ese despliegue, así que el servicio sigue corriendo la
imagen vieja aunque la configuración ya apunte a la nueva. Después de cambiar la
imagen hay que desplegar la configuración vigente del servicio: en el panel,
con «Deploy», o con `serviceInstanceDeployV2` en la API. «Redeploy» no sirve.

## Copias de seguridad y restauración

La política completa (alcance, capas, cifrado, verificación, alertas, ensayos y
estado real) está en [`politica-de-backups.md`](./politica-de-backups.md). Aquí
queda el resumen técnico.

Hay cuatro capas, porque cada una cubre un fallo distinto: la copia nativa de
Railway de los volúmenes de `db` y `storage`; una copia lógica diaria de la base
(`pg_dump -Fc` por `railway ssh`); una copia diaria de los archivos del bucket
`realfy-media`; y una copia de la base antes de cada despliegue a `piloto` y de
cada carga de datos. Las tres últimas se cifran con `age`, se guardan en el
servidor del equipo y en un bucket privado de un proyecto aparte, y cubren la pérdida
del proyecto; ante la pérdida de la cuenta en el proveedor queda la copia del servidor. La copia lógica es además la que se
restaura para ensayar las migraciones.

Las copias nativas se activaron en los volúmenes de `piloto` (activarlas reinició
la base una vez), pero la documentación pública de Railway no dice qué planes las
incluyen y el proyecto está en Hobby: su frecuencia y retención reales están por
verificar en el panel.

Objetivos: RPO de 24 horas y RTO de 2 horas. Al 2026-11-28 la copia externa
programada no estaba generando copias y el RTO de punta a punta se midió el 1 de diciembre
solo para la base (unos 6 minutos, ver `ensayo-de-restauracion.md`);
el detalle está en la política. De la restauración se midió el 2026-11-02 solo el
tramo local: unos 3 segundos para la copia completa de la base del piloto con sus
datos reales, de alrededor de 1 MB.

El RTO medido es el de restaurar la copia sobre una base vacía y verificarla; no
incluye crear la base nueva en el proveedor, apuntar la API a ella y volver a
desplegar, que son pasos manuales y dominan el tiempo total. Con el volumen de una
inmobiliaria del tamaño del piloto la restauración en sí lleva segundos, así que la meta de 2 horas depende del procedimiento y no del tamaño
de los datos. Se vuelve a medir antes de cada cierre de ciclo.

La restauración, de forma genérica:

1. Crear una base PostgreSQL vacía (local para ensayar; nueva en el proveedor
   para recuperar).
2. Restaurar con `pg_restore --no-owner --no-privileges` sobre esa base.
3. Verificar: conteo de filas de las tablas principales y migraciones aplicadas
   iguales a las de la copia.
4. Solo si se está recuperando: apuntar `DATABASE_URL` del servicio `api` a la
   base restaurada y desplegar la configuración.

La primera prueba de restauración se hizo el 2026-10-31, sobre un PostgreSQL
local, cuando la base del piloto todavía no tenía datos de negocio: demostró el
procedimiento y no el volumen ni el tiempo. La segunda se hizo el 2026-11-02, con
la copia tomada después de cargar la cartera real: la restauración completa tardó
unos 3 segundos, y los conteos de personas y contratos de la base restaurada
coincidieron con los de la carga. Se repite antes de cada cierre
de ciclo.

## Reglas para el ambiente piloto

`piloto` tiene datos reales de personas y de una cartera en uso. Todo lo que en
`production` se puede rehacer, ahí no.

- Nunca `prisma migrate reset` en `piloto`, ni borrar y recrear su base: con datos
  reales no hay foja cero.
- Nunca correr scripts de prueba ni cargas iniciales (seeds) contra `piloto`.
- Nunca borrar el servicio `db` de `piloto`.
- Antes de cada despliegue: copia de la base. Si hay migraciones, ensayo local
  sobre su restauración.
- Solo se despliega un commit integrado en `main`, desde su copia limpia, y después
  de verificarlo en `production`.
- El correo (`RESEND_API_KEY` y `RESEND_FROM`) es necesario en `piloto` para
  invitaciones, recuperos y envío de documentos. Desde el 3 de noviembre de 2026
  está configurado con el dominio propio verificado en Resend (remitente con la forma
  `Realfy <notificaciones@realfy.app>`, con una clave de solo envío). Si faltara, el
  Admin comparte los enlaces a mano, los documentos se descargan en PDF y el sistema no
  marca como enviado lo que no se envió.
- `MESSAGING_MODE` queda en `off` (o `allowlist` con direcciones del equipo) hasta
  que el dueño de la inmobiliaria apruebe el envío a su cartera. Pasar a `live` sin
  esa aprobación está prohibido, aunque el proveedor esté configurado.
- Ningún dato personal, contraseña ni identificador de recursos del ambiente piloto
  se escribe en el repositorio. Las direcciones públicas del producto sí figuran, en
  la sección «Dominio `realfy.app`».

## Entorno local

`docker-compose.yml` levanta solamente la infraestructura (PostgreSQL y MinIO);
las dos aplicaciones se corren desde el monorepo.

```bash
docker compose up -d postgres minio
cp apps/api/.env.example apps/api/.env
pnpm --filter @realfy/api exec prisma migrate deploy
pnpm dev
```

Al copiar el archivo de ejemplo hay que revisar tres cosas. `DATABASE_URL` trae
un usuario genérico y hay que ponerle el usuario, la contraseña y la base que
declara `docker-compose.yml`. Las credenciales `S3_ACCESS_KEY` y `S3_SECRET_KEY`
y las variables `RESEND_*` y `WHATSAPP_*` vienen vacías y se completan a mano (la
mensajería arranca en `MESSAGING_MODE=off`: no sale nada); para MinIO el ejemplo
ya trae `S3_ENDPOINT=http://localhost:9000` y faltan las credenciales del mismo
`docker-compose.yml`. Y `CORS_ORIGINS` lleva el origen del frontend, no el de la
API: en desarrollo la web corre en el 3000 y la API en el 3001, así que el valor
del ejemplo, `http://localhost:3000`, es el correcto y coincide con el que la API
usa por defecto cuando la variable no está definida.

Para trabajar sobre facturación electrónica sin tocar los servicios del organismo,
`ARCA_MOCK=1` responde desde el simulador incluido en el repositorio.
