# Ensayo de restauración en Railway (1 de diciembre de 2026)

Primer ensayo de punta a punta del procedimiento de
[`politica-de-backups.md`](./politica-de-backups.md): base nueva en el proveedor,
restauración de una copia, API apuntada a ella y verificación. Mide el RTO real
contra la meta de 2 horas.

## Alcance y condiciones

- **Copia usada:** `demo-production-20261201T0214Z-despues-8d50fc59.dump`, copia
  lógica (`pg_dump -Fc`, PostgreSQL 16.14) del ambiente `production` (demostración,
  datos inventados), de 2026-12-01 02:14 UTC, 98 migraciones aplicadas.
  `sha256` `ee371bf35cbfe04590bd16ba0781db658f9ebc21441fb14be761565f086da6fd`,
  verificado en el equipo local y de nuevo en el servidor de destino después de
  subirla.
- **Por qué esa copia:** el ensayo no usa copias de `piloto` (datos reales de
  clientes). El procedimiento y los tiempos son los mismos; solo cambia el
  contenido.
- **Dónde:** proyecto de Railway aparte y descartable, `realfy-ensayo-restauracion`,
  creado para esto y borrado al terminar. No se tocó el proyecto `realfy-tesis-demo`.
- **Servicios:** `Postgres` (plantilla de Railway) y `api`, desplegada con
  `railway up` desde `git archive` de `origin/main` (`f9202ab0`).
- **Variables de la API del ensayo:** secretos nuevos (`JWT_SECRET`,
  `JWT_REFRESH_SECRET`, `DATA_MASTER_KEY_V1`), `NODE_ENV=production`,
  `MESSAGING_MODE=off`, sin credenciales de correo, ARCA ni almacenamiento.
- **No cubierto:** los archivos (volumen de `storage`), el descifrado con `age`
  (la copia usada estaba en claro) y el origen «copia nativa» de la capa 1.

## Pasos y tiempos

| # | Paso | Duración |
|---|---|---|
| 0 | Restaurar la copia en un PostgreSQL local temporal y contar filas (referencia) | 1 s |
| 1 | Crear el proyecto en Railway | 2 s |
| 2 | Agregar la base PostgreSQL (servicio creado y listo para aceptar conexiones) | 4 s + unos 20 s de arranque |
| 3 | Subir la copia al servicio de la base y comprobar su `sha256` | 38 s (ver DEF-690) |
| 4 | `pg_restore --no-owner --no-privileges` dentro del servicio | 3 s |
| 5 | Crear el servicio `api` y cargar las variables | 4 s |
| 6 | Construir y desplegar la API desde `origin/main`; al arrancar aplica 4 migraciones pendientes (98 a 102) | 114 s (build en caché parcial) |
| 7 | Verificar: conteos, `/api/health`, inicio de sesión y GET autenticados | unos 2 min |
| | **Total efectivo del recorrido sin los desvíos** | **unos 6 min** |

Los desvíos de esta ejecución (la subida por entrada estándar que no funcionó, dos
despliegues fallidos de la API por la configuración de construcción, un paginador
interactivo que dejó colgado un comando) sumaron tiempo de diagnóstico que no es
parte del procedimiento. El tiempo de reloj de la sesión fue mayor que el total
efectivo; no se cronometró cada desvío por separado.

### RTO medido frente a la meta

| | Valor |
|---|---|
| Meta | 2 horas |
| Recorrido técnico de recuperación (pasos 1 a 7, base de unos 0,7 MB) | unos 6 minutos |
| Con los desvíos de este primer ensayo | bastante por debajo de 2 horas |

Lo que este ensayo **no** incluye y sí cuenta en un incidente real: declarar el
incidente, descargar y descifrar la copia externa, restaurar los archivos, apuntar
el servicio `api` real y revisar con la inmobiliaria. Con una base del tamaño del
piloto el volumen de datos no es el factor: lo es el tiempo humano. La meta de
2 horas es holgada para la parte técnica; el margen se gasta en las decisiones y
en los pasos con una persona.

## Integridad: conteos

Se contó en la copia restaurada en un PostgreSQL local y en la base restaurada
en Railway, antes de que la API aplicara las migraciones nuevas y después de ellas.

| Tabla | Copia (local) | Railway | Coincide |
|---|---|---|---|
| `tenants` | 9 | 9 | si |
| `persons` | 177 | 177 | si |
| `properties` | 113 | 113 | si |
| `contracts` | 38 | 38 | si |
| `liquidaciones` | 108 | 108 | si |
| `payments` | 59 | 59 | si |
| `audit_logs` | 1972 | 1972 | si |
| `_prisma_migrations` | 98 | 98, luego 102 | si; las 4 nuevas las aplica el arranque de la API |

Después de arrancar la API los conteos de negocio siguen iguales.

Verificación de la API (después de arrancar): `/api/health` responde
`{"status":"degraded","db":"connected","files":"unavailable","pdf":"ready"}` con
503 (ver DEF-692). Con un usuario Administrador de una inmobiliaria del ensayo
(contraseña reemplazada en la copia del ensayo, no en la demo), el inicio de sesión
responde 200 y los GET de personas, propiedades, contratos, liquidaciones y pagos
responden 200 con datos (contratos: 9, igual que en la base). Los totales de las
listas son menores que los de la tabla porque las listas ocultan por defecto los
registros eliminados y filtran por estado; no es una diferencia de la restauración.

## Problemas encontrados y correcciones al procedimiento

- **DEF-690.** `railway ssh` no pasa la entrada estándar: `railway ssh ... 'cat > f' < copia`
  deja un archivo vacío y tarda casi 2 minutos. Lo que funcionó fue enviar la
  copia codificada en base64 en trozos de unos 60 KB como argumento y decodificarla
  en destino; para una copia de varios MB hay que habilitar el acceso de red
  temporal del servicio, que la CLI no ofrece. Corregido el paso 5 del
  procedimiento.
- **DEF-691.** El servicio `api` de un proyecto nuevo no sabe construir con el
  `Dockerfile.api`: el `railway.json` está en `apps/api/` y Railway lo busca en la
  raíz, así que usa el constructor automático y falla con «No start command
  detected». Hay que cargar `RAILWAY_DOCKERFILE_PATH=Dockerfile.api` en el servicio.
  Agregado al procedimiento.
- **DEF-692.** Con una clave maestra de datos distinta de la del ambiente de
  origen, `/api/health` responde 503 (`files: "unavailable"`). Es lo esperado según
  `despliegue.md` (el testigo viaja con la base), pero el procedimiento no lo
  decía en la restauración y un despliegue con comprobación de salud no
  reemplaza al anterior. Para una recuperación real hay que tener a mano la clave
  del ambiente en custodia antes de empezar. Agregado al procedimiento.
- El `psql` interactivo dentro de `railway ssh` abre un paginador y se cuelga:
  usar `psql -P pager=off`.
- La copia de PostgreSQL 16 se restauró sin cambios en el PostgreSQL 18 de la
  plantilla actual de Railway.
- La copia de la demo traía 98 migraciones y `origin/main` 102: el arranque de la
  API las aplica solo (`prisma migrate deploy`), y sumó segundos, no minutos.

## Limpieza

Al terminar se borró el proyecto `realfy-ensayo-restauracion` (la lista de
proyectos ya no lo muestra y la URL de la API del ensayo responde 404) y la base
local temporal.

## Pendiente

El origen «copia nativa», que ninguno de los dos ensayos cubrió, y un ensayo con datos del piloto.

## Segundo ensayo: aplicación completa (24 de diciembre de 2026)

Se levantó la demostración completa (base, archivos, API y web, código `d95c360b`) en un proyecto temporal
de Railway a partir de la copia cifrada de la segunda ubicación. Al terminar se borraron el proyecto y los
datos descifrados.

| | Resultado |
|---|---|
| Desde empezar la descarga hasta iniciar sesión y abrir documentos y fotos por la API | 22 min 37 s |
| Con la web incluida | 24 min 33 s |
| De ese tiempo, diagnóstico de los problemas de abajo | unos 15 min |
| Base, contra el volcado | 114 tablas y 6.252 filas, sin diferencias |
| Archivos subidos, contra el manifiesto | 210 de 210 con el mismo `sha256` |
| `/api/health` | base, archivos y PDF en orden |
| Archivos abiertos por la API | 12 libros de IVA, 3 documentos de persona, 32 fotos, 32 miniaturas y 12 fotos públicas; sin fallos |

El tiempo no incluye declarar el incidente ni decidir. La base se descifró con la clave del operador. La
copia de la base y la de los archivos estaban separadas por casi tres horas.

Problemas encontrados:

1. El almacenamiento respondía 502 hasta definir `PORT=9000` en el servicio `storage`. Quedó agregado en
   [`despliegue.md`](./despliegue.md).
2. `minio/minio` ya no se puede bajar: hay que usar la imagen fijada en `despliegue.md`.
3. La base nueva no trae acceso TCP público. Funcionó el envío en trozos base64 por `railway ssh`.

Sin probar: un navegador, el dominio propio, el correo, ARCA, la subida de archivos nuevos y las contraseñas
originales (en la copia se reemplazó la de dos administradores). En el almacenamiento copiado había 22 de
111 objetos cifrados sin fila en la base; no se investigó su origen.
