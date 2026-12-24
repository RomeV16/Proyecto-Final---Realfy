# Operación del ambiente piloto

Runbook para quien opera el ambiente `piloto`, el que usa la inmobiliaria con
datos reales. Complementa a `despliegue.md`, que explica cómo está armada la
infraestructura y por qué, y a `privacidad-datos.md`, que trata los datos
personales. La decisión de fondo está en
`adr/0014-ambiente-piloto-con-datos-reales.md`.

Todo lo que sigue se escribe sin nombres ni credenciales reales. Las direcciones
públicas del producto están en `despliegue.md`, sección «Dominio `realfy.app`»;
los identificadores de los recursos y los secretos del ambiente se guardan en la
configuración privada del equipo.

## Despliegue paso a paso

1. Confirmar que el cambio está en `main` y que la integración continua de ese
   commit está en verde.
2. Armar una copia limpia del commit, fuera de cualquier copia de trabajo, y
   desplegar desde ahí (`railway up` sube el directorio entero, versionado o no):
   ```bash
   rm -rf /tmp/realfy-deploy && mkdir /tmp/realfy-deploy
   git archive <commit> | tar -x -C /tmp/realfy-deploy
   cd /tmp/realfy-deploy
   ```
3. Desplegar a `production`:
   ```bash
   railway up --service api --environment production --detach
   railway up --service web --environment production --detach
   ```
4. Verificar en `production`: `/api/health` responde `ok` con `db: connected`
   y `files: ready`, se puede iniciar sesión y abre al menos una pantalla.
5. Tomar la copia previa de `piloto` y, si el commit trae migraciones, ensayarlas
   sobre su restauración (ver la sección siguiente).
6. Desplegar a `piloto` con los mismos comandos y `--environment piloto`.
7. Repetir la verificación del paso 4 en `piloto` y comparar las migraciones
   aplicadas con las del commit. Si hubo migraciones, tomar una segunda copia.
8. Si algo falla en `piloto`, ir a «Incidentes» antes de intentar corregir sobre
   la marcha.

No se despliega en horario de uso de la inmobiliaria ni en los días de cierre de
mes, salvo para corregir un incidente.

## Copia previa y ensayo de migraciones

Ningún despliegue a `piloto` se hace sin una copia tomada justo antes, y ninguna
migración se aplica por primera vez sobre los datos reales.

1. Tomar una copia lógica con `pg_dump -Fc` a través de `railway ssh`, guardarla
   en el servidor del equipo con permisos 600 y verificarla con `pg_restore -l`
   y un `sha256`. Esta copia se toma siempre, haya o no migraciones. Se toma con
   el mismo script de la copia diaria en su modo de solo base, que además la
   cifra y la sube al bucket privado (ver `politica-de-backups.md`).
2. Si el commit trae migraciones, restaurar esa copia en un PostgreSQL local.
3. Aplicar las migraciones sobre la copia local con `prisma migrate deploy` y
   revisar los resultados: conteos antes y después, filas que un relleno debía
   tocar, ninguna fila huérfana.
4. Solo si el ensayo sale limpio, desplegar a `piloto`.

Si el ensayo falla, la migración se corrige en un PR nuevo; no se parcha en el
ambiente.

## Restauración

Se usa cuando la base del piloto se perdió o está corrupta. Es el último recurso:
antes se intenta el retroceso del despliegue (ver «Incidentes»).

1. Elegir el origen: la copia nativa diaria más reciente o, si no está
   disponible, la copia externa diaria cifrada (RPO de 24 horas en ambos casos;
   hay que descifrarla con la clave privada). El procedimiento completo,
   incluido el de los archivos, está en `politica-de-backups.md`.
2. Crear una base PostgreSQL vacía.
3. Restaurar con `pg_restore --no-owner --no-privileges` sobre ella.
4. Verificar: conteo de filas de las tablas principales y migraciones aplicadas
   iguales a las de la copia.
5. Apuntar `DATABASE_URL` del servicio `api` de `piloto` a la base restaurada y
   desplegar la configuración vigente del servicio.
6. Verificar con `/api/health`, iniciar sesión y revisar con la inmobiliaria
   los últimos movimientos, porque los posteriores a la copia hay que volver a
   cargarlos.
7. Registrar el tiempo total: es la medición del RTO del servicio (meta de 2 horas
   o menos).

La restauración se ensaya en local antes de cada cierre de ciclo, no solo cuando
hace falta. El 2026-11-02, con la copia tomada después de cargar la cartera real,
los pasos 2 a 4 tardaron unos 3 segundos (la copia pesa alrededor de 1 MB): con este
volumen el tiempo de recuperación lo dominan los pasos manuales 5 y 6, que todavía
no se midieron de punta a punta. El detalle de RPO y RTO está en `despliegue.md`.

## Carga del histórico de ICL y UVA

El lector diario del BCRA trae solo los últimos 60 días de ICL y UVA. Un ajuste
con esas series necesita el valor del día en que empieza y del día en que termina
su ventana (ADR-0011): si falta alguno, el ajuste queda como `MISSING_INDEX_DATA`
con la fecha que falta, y no se aplica. Para los contratos cuya ventana arranca
antes de lo que hay cargado se completa la serie de sistema, una vez por índice, con una
cuenta Admin (la serie de sistema es una sola para todas las inmobiliarias; no se
carga como valores propios de la inmobiliaria, que taparían los valores futuros):

```bash
API=https://<url-de-la-api-del-ambiente>
TOKEN=<access token de un Admin; ver POST $API/api/auth/login>
HOY=$(TZ=America/Argentina/Buenos_Aires date +%F)

curl -sS -X POST "$API/api/index-data/backfill" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"indexType\":\"ICL\",\"from\":\"2020-07-01\",\"to\":\"$HOY\"}"
curl -sS -X POST "$API/api/index-data/backfill" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"indexType\":\"UVA\",\"from\":\"2021-01-01\",\"to\":\"$HOY\"}"
```

- El rango admite hasta 3.660 días por llamada; para más historia, se divide en
  tramos. Repetir la carga es seguro: solo agrega los días que faltan y no pisa
  los ya cargados.
- La respuesta trae `inserted`, `existing`, `differing` (días ya cargados con otro
  valor que el del BCRA: se revisan a mano, la carga no los toca) y
  `missingCount` con `missingDays`. Con el rango completo, `missingCount` debe ser
  0; si el rango empieza antes de que exista la serie, los primeros días
  aparecen ahí y no es un problema para los contratos posteriores.
- Un 502 `INDEX_SOURCE_UNAVAILABLE` es el BCRA caído o lento: se reintenta.
- Después se vuelve a previsualizar el mes (Ajustes del mes): los contratos ICL y UVA
  que estaban en `MISSING_INDEX_DATA` por el histórico pasan a «listo».

## Prórrogas de contratos importados y ajustes que bajan el alquiler

Dos pasos de operación después del despliegue de DEF-173 a DEF-176:

- Prórrogas de palabra. En un contrato importado sin historial de ajustes, la
  prórroga deja salteado lo vencido hasta la fecha de importación (el alquiler
  importado ya lo incluye) y el primer pendiente es posterior. Antes de aprobar
  diciembre, revisar en cada contrato prorrogado antes del despliegue que su primer
  ajuste pendiente sea posterior a la importación; si quedó uno anterior, reenviar
  el lote de ese contrato (el importador alinea el cronograma pendiente con el
  calendario) antes de que el proceso de las 7 lo aplique.
- Ajustes que bajan el alquiler. El proceso diario y la generación no los
  aplican: quedan pendientes con el motivo `RENT_DECREASE_REQUIRES_REVIEW` y la
  liquidación del mes lleva `ADJUSTMENT_PENDING`. Se revisan en *Ajustes del mes*
  (aparecen con «El alquiler baja…» y no entran en *Elegir todos*); se aplican a mano,
  con confirmación, sólo si la inmobiliaria confirma esa baja. Si no, se corrige el
  dato del contrato (base, rezago o modalidad) y se vuelve a previsualizar.

## Cierre de mes

Lista de verificación, en el orden del ciclo (ver `tesis/30-piloto.md`). Mientras
el ciclo sea en sombra o en paralelo, cada paso se hace en Realfy además de en el
sistema actual de la inmobiliaria, y la reconciliación sigue
`calidad/12-piloto.md`.

- [ ] Copia de la base tomada antes de empezar el ciclo.
- [ ] Índices del mes: el IPC con el rezago pactado está publicado, o los ajustes
  que lo usen quedan como provisorios y se anotan.
- [ ] Ajustes: previsualizados, revisados y aplicados.
- [ ] Boletas de impuestos y servicios del período cargadas.
- [ ] Cargos del mes cargados en el centro de carga, con los que piden anticipo
  resueltos.
- [ ] Liquidaciones generadas, con los punitorios pendientes incluidos.
- [ ] Liquidaciones aprobadas y enviadas a los inquilinos.
- [ ] Cobros registrados en caja, con quién recibió cada pago y en qué cuenta.
- [ ] Estado de cuenta de cada locador generado.
- [ ] Reconciliación contra el método actual de la inmobiliaria, con las
  diferencias anotadas y convertidas en FB o defecto dentro de las 24 horas.
- [ ] Evidencia del ciclo guardada fuera del repositorio; en el repositorio, solo
  los totales agregados que autorice la inmobiliaria.
- [ ] Copia de seguridad: confirmar que la copia diaria más reciente existe (la
  fecha de «última copia correcta» tiene menos de 26 horas) y verificarla; si no,
  tomar una copia manual.

## Canal de feedback

- Dentro de la aplicación: un ticket con la categoría «piloto», cuando esa
  categoría esté disponible.
- Una sesión semanal de 15 minutos con las personas que usan el sistema.

Todo hallazgo, venga del canal que venga, entra como FB en
`tesis/31-registro-de-feedback.md` dentro de las 24 horas, y de ahí se convierte
en un issue con la etiqueta `origen:uso-real`. El recorrido completo está en ese
documento.

## Comprobante autorizado que no se guardó

Si ARCA autorizó un comprobante sobre un cobro y el sistema no pudo guardarlo, el registro de la API muestra el error
«ARCA authorised voucher ... but it could not be stored» y el intento de emisión queda «autorizado sin guardar», con su CAE,
el tipo, el punto de venta y el número. La anulación de ese cobro responde 409 `PAYMENT_INVOICE_IN_PROGRESS` sin vencer:
hay un CAE real que el sistema no tiene. Los intentos sin resolver se ven en la configuración fiscal (una sola pantalla para
las emisiones de cobros y las demás).

1. Verificar en ARCA (consulta de comprobantes del punto de venta) si el comprobante existe.
2. Si existe, un Admin reintenta el intento con `POST /api/invoices/emission-attempts/:id/retry` (o desde la pantalla): toma
   lo que quedó registrado de esa emisión y lo guarda por el camino que revisa el cobro (con la fila del cobro bloqueada; si el
   cobro está anulado, queda marcado «requiere nota de crédito»). **Nunca** se carga por SQL directo: así no se revisa el cobro
   y puede quedar una factura vigente sobre un cobro anulado. Con ESE comprobante guardado el intento deja de bloquear solo;
   si después el cobro se anula, primero va su nota de crédito. Si el cobro o la liquidación se borraron, se guarda sin la
   referencia con `POST /api/invoices/emission-attempts/:id/save-without-reference`.
3. Solo si en ARCA no existe, o ya tiene su nota de crédito, un Admin libera el intento con
   `POST /api/invoices/emission-attempts/:id/release` y `{ "reason": "..." }` (motivo obligatorio, queda en la auditoría
   como `emission-attempt-release`, con el CAE y el número; la anulación posterior del cobro lo menciona en su auditoría).
   Con una emisión todavía en curso responde 409; con uno ya resuelto, 409 `ATTEMPT_ALREADY_RESOLVED`. Un intento
   «autorizado sin guardar» tiene un CAE real y **no se libera** (409 `ATTEMPT_AUTHORIZED_NOT_SAVED`): se reintenta (paso 2) o se
   guarda sin la referencia perdida. Reintentar uno ya recuperado responde 409 `ALREADY_RECOVERED`.
   Los intentos que vienen de una marca de emisión retirada (motivo «marca de emisión heredada») los resuelve solo la
   conciliación consultando a ARCA; bloquean su cobro, no la serie.

Si el comprobante se guardó marcado **«requiere nota de crédito»** (el cobro se anuló mientras se emitía), llega un aviso a la
gerencia y el comprobante lo dice en el listado y en el detalle: emitir su nota de crédito. Un intento con resultado
«desconocido» (ARCA no respondió en el plazo total de 150 segundos) se resuelve solo mientras la llamada sigue: si llega el
CAE, el comprobante se guarda y se avisa; si ARCA rechaza, el intento se libera. Mientras tanto no se puede liberar (409) y la
anulación del cobro responde 409 `PAYMENT_INVOICE_RESULT_UNKNOWN`. Si el proceso se cayó con el CAE ya pedido (por ejemplo,
un despliegue lo reinició), al arrancar la API y cada 5 minutos se consulta ese comprobante en ARCA por serie y número: si
existe se guarda solo; si ARCA confirma dos veces que no existe, el intento se libera. Si no se resuelve, la anulación lo dice
(`stuck`), llega un aviso a la gerencia una sola vez, y hay que verificar en ARCA: si el comprobante existe, reintentarlo
(paso 2); si no, liberar el intento (paso 3).

**Advertencia:** liberar el intento sin verificar en ARCA permite anular un cobro que tiene un comprobante vigente que nadie
anuló.

## Incidentes

Quien detecta el problema avisa al equipo, que es quien atiende. La inmobiliaria
no resuelve nada de infraestructura.

1. Estabilizar. Mirar los registros del servicio afectado (`api` o `web`).
2. Retroceder. Si el problema empezó con un despliegue, volver a desplegar el
   despliegue anterior del servicio, desde el panel de Railway. El retroceso de
   `api` o `web` no toca la base: una migración ya aplicada no se revierte con
   esto.
3. Restaurar la base. Solo si hay pérdida o corrupción de datos y el
   retroceso no alcanza (ver «Restauración»).
4. Registrar. Anotar qué pasó, cuándo, cuánto duró y qué se hizo. Si
   corresponde, abrir un FB.

Si el incidente involucra datos personales, además se aplica lo que indica
`privacidad-datos.md`.

## Retiro del rol único y de las invitaciones viejas (U3)

Día del despliegue de `20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas` (piloto y demo, uno a la vez):

1. Copia cifrada de la base (ver «Copia previa y ensayo de migraciones») y, aparte, `pg_dump -t user_invitations -t portal_invitations`:
   la migración borra quién invitó a quién y cuándo se aceptó.
2. Correr en solo lectura `psql "$DATABASE_URL" -f apps/api/prisma/pre-deploy/retiro-rol-unico.sql`: tiene que dar **cero filas**. Si da
   alguna, reinvitar o revocar la invitación o completar `roles` del usuario, y repetir. No se despliega con filas ahí.
3. Desplegar. Si la migración se niega, el arranque queda trabado en P3009: `prisma migrate resolve --rolled-back
   20261204053900_retiro_del_rol_unico_y_de_las_invitaciones_viejas` con la `DATABASE_URL` del ambiente, corregir y volver a desplegar.
4. Para volver a la imagen anterior con la migración ya aplicada, el SQL compensatorio de `docs/despliegue.md` (no hace falta restaurar la copia).

## Retiro de `isActive` de personas, propiedades, interesados y emisores (PR 11)

Día del despliegue de `20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores` (piloto y demo, uno a la vez):

1. Desplegar el `web` **antes o junto con** la API (`railway up` del servicio `web` primero): el `web` anterior con la API nueva deja
   el asistente de factura sin emisores.
2. Copia cifrada de la base (una sola, antes de la primera migración del lote).
3. Correr en solo lectura `psql "$DATABASE_URL" -f apps/api/prisma/pre-deploy/retiro-is-active.sql`: tiene que dar **cero filas**. Si da
   alguna, marcar `deletedAt` en esa fila (o limpiarlo en el emisor reactivado) y repetir.
4. Desplegar la API. Si la migración se niega, `prisma migrate resolve --rolled-back 20261204054400_retira_is_active_de_personas_propiedades_interesados_y_emisores` con la `DATABASE_URL` del ambiente, corregir y volver a desplegar.
5. Para volver a la imagen anterior con la migración ya aplicada, el SQL compensatorio de `docs/despliegue.md` (no hace falta restaurar la copia).

## Archivos anteriores al almacén cifrado

Los documentos de persona, las fotos de propiedades y de reclamos, el Libro IVA y las boletas que se subieron antes del
almacén cifrado siguen como objetos en claro en el bucket anterior (`realfy-media`). Se pasan al almacén cifrado
(`realfy-files`) en tres etapas, **en este orden y sin saltear ninguna**. Los comandos corren **dentro** del contenedor
de la API (`railway ssh`), para que la clave maestra no salga del servicio, con `node apps/api/dist/main.js ops:<comando>`.
Ninguno imprime contenidos ni datos personales: solo cantidades, ids y códigos. Con `--json` el informe es un solo documento.

| Etapa | Versión que corre | Qué hace |
|---|---|---|
| S8 apply | la anterior a la limpieza (la que trae `ops:migrate-files`) | Cifra cada objeto en claro, enlaza la fila (`fileId`) y anota la clave de origen en `stored_files.legacyObjectKey`. Conserva el objeto y la dirección anterior. |
| Verificar | la misma | Una segunda pasada en seco da «pendientes 0»; se abre un documento, una foto y una boleta por la aplicación. |
| S9 | la de la limpieza | La migración `retira_urls_de_archivos` quita `url`, `thumbnailUrl`, `s3Key`, `fileUrl`, `storageKey` y los `pdfUrl`, y hace obligatorio `fileId`. **Se niega a correr** (`RAISE EXCEPTION`, la base queda intacta) si queda una fila con dirección anterior y sin archivo cifrado listo, pero Prisma deja la migración como fallida (P3009) y bloquea todo arranque, también el de la versión anterior, hasta `prisma migrate resolve --rolled-back 20261203061500_retira_urls_de_archivos`. Por eso se corre antes la consulta de la guarda (paso 5). |
| Purga | la de la limpieza | `ops:purge-legacy-files`, después de **7 días sin incidentes** con S9 en uso. Borra los originales en claro. |

El comando `ops:migrate-files` solo existe en la versión anterior a la limpieza: después de S9 no hay con qué leer las
direcciones y su lugar lo toma la purga. **No** se usa `ops:migrate-files --delete-legacy`: el borrado de los originales en claro
queda solo en la purga de S9, que verifica antes de borrar.

### Orden de las operaciones en el piloto

1. **Antes**: la copia previa (ver «Copia previa y ensayo de migraciones»), la clave maestra cargada y sus huellas
   comparadas con las de la custodia, y el despliegue con los flujos nuevos (S3, S5, S6 y S7) ya funcionando: desde ahí
   todo lo que se sube va al almacén y deja `url` en `null`.
2. **Ambiente**: `ops:migrate-files --env-check`. Muestra la base conectada con su **huella** (un resumen de las
   inmobiliarias que tiene: en Railway todas las bases se llaman `railway`, así que el nombre solo no distingue el
   piloto de la demo), el ambiente, los tres buckets y la versión activa de la clave. Si algo no es lo esperado, se
   corta ahí.
3. **En seco**: `ops:migrate-files --dry-run`. Cuenta lo pendiente por clase y valida cada objeto como una subida (tipo
   por contenido y tope, revisión del PDF y recodificación de la imagen, y comprueba al dueño, sin escribir nada).
   Tiene que dar cero errores y cero «sin dueño»; un error se resuelve antes de aplicar (un objeto perdido, mayor que
   el tope, un contenido que no es un tipo admitido, una dirección que no es del bucket anterior o es de otra
   inmobiliaria). Las filas de una persona o propiedad dada de baja se migran igual (el archivo es de la fila y la
   baja es restaurable) y el informe las lista por id.
4. **Aplicar (S8)**: `ops:migrate-files --apply --base <nombre> --huella-base <huella>` (los dos valores se copian de
   `--env-check`; si no coinciden con la base conectada no se hace nada y no se imprime el valor esperado). Una transacción por fila, por lotes de 50;
   se puede cortar y volver a correr. Cifra, guarda, enlaza la fila (`fileId`) y **conserva** la dirección y el objeto
   anterior. Las fotos de propiedades publicadas reciben su copia pública al terminar cada lote; si una copia no se
   pudo sincronizar se informa con el id de la propiedad (`PUBLIC_COPY_SYNC_FAILED`). Sale con 1 si alguna fila falló,
   si una copia pública falló o si quedó una fila sin dueño: el informe lista su id y su código. `--tenant <slug>` y `--kind persons|photos|tickets|libro-iva|bills` acotan la corrida.
5. **Verificar**: una segunda corrida de `--dry-run` tiene que dar «pendientes 0»; abrir por la aplicación un documento,
   una foto y una boleta; ver una propiedad publicada en su micrositio (y que ninguna propiedad publicada tenga fotos
   sin copia pública: `SELECT count(*) FROM property_media m JOIN stored_files f ON f.id = m."fileId" JOIN property_listings l ON l."propertyId" = m."propertyId" AND l.portal = 'micrositio' AND l.status = 'Publicado' WHERE f."publicKey" IS NULL` tiene que dar 0).
   Una fila sin dueño (`OWNER_NOT_FOUND`) o con error hay que resolverla antes: la migración de S9 se niega mientras exista.
   Tampoco cuentan como migradas las filas con dirección vacía (`''`) o sin dirección ni archivo: se corrigen a mano
   (borrar la fila, o pasar `''` a NULL si no hay objeto) antes de seguir.
   **Paso 5b, la guarda en seco:** correr contra la base del ambiente, en solo lectura (`railway connect` o `psql`), la consulta
   de `apps/api/prisma/pre-deploy/archivos-anteriores-pendientes.sql`: es la misma de la guarda de S9 y tiene que dar **cero filas**. Es más estricta que el «pendientes 0» del
   `--dry-run` (cuenta también filas sin dirección ni archivo, miniaturas sin su archivo y `fileId` que no apuntan a un
   archivo listo). No se despliega S9 con filas ahí.
6. **Desplegar S9**, en una ventana tranquila: mientras la instancia nueva no pasa el healthcheck, la anterior responde
   500 en las pantallas que leen las columnas ya retiradas. La migración corre sola al arrancar la API. Si se niega, el
   mensaje dice cuántas filas de cada tabla siguen sin archivo (`person_documents=…`) y hay que, en este orden:
   (a) `prisma migrate resolve --rolled-back 20261203061500_retira_urls_de_archivos` con la `DATABASE_URL` del ambiente (sin esto ningún arranque, tampoco
   el de la versión anterior, aplica migraciones); (b) volver a la versión anterior; (c) repetir desde el paso 3.
7. **Purgar los originales en claro, más adelante**: después de **7 días sin incidentes** con S9 en uso (el comando se
   niega a tocar un archivo cifrado de menos de `--min-age` días, 7 por defecto),
   `ops:purge-legacy-files --env-check`, luego `ops:purge-legacy-files` **sin `--confirm`** (pasada en seco: no borra
   nada) y por último
   `ops:purge-legacy-files --base <base> --huella-base <huella> --operator <quién> --confirm <n>`, con `<n>` igual a los
   archivos «verificados» que dio el seco (el comando lo vuelve a calcular y, si no coincide, no hace nada). Por cada
   archivo, antes de borrar, se verifica el archivo cifrado en ese momento (existe, su hash es el guardado, se descifra
   y tiene el tamaño guardado); lo que no verifica no se borra y se informa. Cada objeto borrado deja una fila `Purge` del
   operador en el registro de accesos **antes** de borrar (la intención) y, si el borrado falla, otra `Purge` rechazada.
   Los documentos de persona, las fotos y los adjuntos que eran imagen tienen una miniatura `thumb.jpg` junto al original
   (`.../original.<ext>`) que ninguna columna referencia: la purga la quita con el original. Al terminar, la clave de
   origen del archivo queda en `null`. Es repetible y reanudable. Con esto hecho en los dos ambientes y un ciclo en
   `piloto` se puede eliminar el bucket anterior (`realfy-media`) desde el panel.

En `piloto` el almacén cifrado está en uso desde antes de que la inmobiliaria suba nada, así que `--dry-run` debería dar
cero pendientes: si da otra cosa, hay archivos subidos antes y se aplican los pasos 4 a 7.

**Permisos y orden con el almacén.** Mientras dura la migración, el usuario de la API (`realfy-api`) necesita
`GetObject` y `DeleteObject` sobre el bucket anterior (`realfy-media`) además del almacén nuevo: el comando comparte
`S3_ENDPOINT` y credenciales con él. La purga solo necesita `DeleteObject` y `HeadObject` sobre `realfy-media` (no lee
objetos); en AWS S3 hace falta además `ListBucket`, porque sin él un objeto inexistente responde 403 en lugar de 404 (MinIO y R2 responden 404). **Migrar antes de pasar a R2**: la dirección guardada en cada fila se resuelve
contra el `S3_ENDPOINT` actual, así que si el endpoint cambia antes de migrar, ninguna dirección se reconoce, la
corrida falla cerrada y no migra nada. El comando lee cada objeto anterior con un tope de tamaño (15 MB): uno mayor se
informa (`LEGACY_TOO_LARGE`) y se deja como está.

### Nueva envoltura de las claves de datos (rotación de la clave maestra)

1. Agregar `DATA_MASTER_KEY_V2` y poner `DATA_MASTER_KEY_ACTIVE=2`; reiniciar la API. Lo nuevo se envuelve con la 2 y la 1
   sigue leyendo.
2. `ops:rewrap --from-version 1 --to-version 2 --dry-run`: cuenta cuántos archivos tienen la clave de datos envuelta
   con la versión 1.
3. `ops:rewrap --from-version 1 --to-version 2 --operator <quién>`: por lotes (`--batch`, 100 por defecto), reanudable.
   Cada archivo se envuelve con la versión activa, se escribe comparando el sobre leído (si otro proceso lo cambió,
   queda como conflicto y lo toma la próxima corrida), se verifica abriendo el objeto con el sobre nuevo y deja una fila
   `Rewrap` de operador. No toca ningún objeto del bucket. Sale con 0 solo si no quedan archivos en la versión de origen.
4. La versión 1 no se quita de la configuración mientras la API la siga informando como en uso: además de los
   archivos, la usan los campos cifrados de personas y cuentas y el índice ciego de cada inmobiliaria, que este comando
   no re-envuelve. Se conserva en custodia mientras existan copias envueltas con ella.

Volver a envolver protege lo que viene, no las copias viejas: si se filtró la versión 1 **y** una copia de la base de
esa época, las claves de datos de entonces quedaron expuestas.

### Recuperación con `ops:decrypt-file`

Solo cuando la aplicación no puede abrir un archivo, a pedido escrito de la inmobiliaria, dentro del contenedor y con dos
personas presentes:

```
ops:decrypt-file --file <id> --out ~/realfy-recuperacion/recuperado.pdf --confirm <id> --operator <quién>
```

- `--confirm` tiene que repetir el id del archivo: sin eso, o sin `--operator`, no hace nada.
- El destino tiene que ser un archivo directo del directorio de recuperación (`FILES_RECOVERY_DIR`, por defecto
  `~/realfy-recuperacion`, que se crea con permiso 0700): no admite rutas relativas, `..` ni subcarpetas. No puede
  existir (nunca pisa nada) y se crea con permiso 0600.
- Deja una fila `Operator` `Download` en el registro de accesos (concedida, o rechazada con el motivo si el objeto no
  verifica), antes de entregar el contenido; si el registro no se puede escribir, no entrega nada.
- Terminado el trabajo se borra el archivo descifrado del contenedor y se anota en la bitácora de incidentes.

## Datos personales

El ambiente piloto guarda datos personales reales. Qué datos, con qué base
legal, quién accede y qué derechos tienen los titulares está en
`privacidad-datos.md`. En la operación: nada de capturas, exportaciones ni
cifras reales fuera del ambiente, y nunca dentro del repositorio.

El CUIT, el DNI, el CBU, el alias y el titular de las fichas de personas y de sus
cuentas se guardan cifrados (ADR-0027) y no existen en claro en esas tablas ni en
la auditoría: con una copia de la base sin la clave maestra no se leen ahí. **Siguen
en claro** el documento y el nombre del receptor de los comprobantes
(`comprobantes.docNro`, `receptorName`), el CUIT del emisor (`comprobantes.issuerCuit`,
`arca_issuers.cuit`), los pedidos y respuestas a ARCA (`arca_request_logs`), el pedido
validado de los intentos de emisión (`emission_attempts.payload`) y el CUIT de la
inmobiliaria (`tenants.cuit`): una copia de la base los revela y se cuida como los
datos reales. Quien opera tiene que saber:

- Sin `DATA_MASTER_KEY_V<n>` la API no lee ni escribe esos datos (503
  `DATA_KEY_UNAVAILABLE`) y la salud da 503. La clave y su custodia son parte de
  la copia: una copia de la base sin su clave no se puede restaurar a un servicio
  utilizable.
- La auditoría guarda esos mismos valores sellados; `GET /audit-logs` los abre
  solo para quien la política deja leer documentos y cuentas. Un valor que no
  abre queda como `{ "$unreadable": true }` y deja una fila `audit.sealed` en el
  registro de accesos sensibles: se revisa como un incidente.
- Antes de desplegar el retiro del texto en claro se hace la copia previa, el
  ensayo sobre ella y la consulta de solo lectura de `despliegue.md`, y justo
  antes de desplegar se corre `cifrar-datos-personales --verificar` con la imagen
  anterior: tiene que dar **0 pendientes y 0 discrepancias**. La migración se
  niega a correr si falta alguna copia cifrada o si no tiene la forma de un sobre
  válido, y no tiene atajos. La consulta de `despliegue.md` es esa misma comprobación en
  solo lectura: se corre antes, siempre. Si la migración llega a negarse, Prisma la deja
  como fallida y todo arranque posterior (también el de la imagen anterior) se corta con
  `P3009`: hay que correr `prisma migrate resolve --rolled-back
  20261203062700_retiro_del_texto_en_claro` antes de volver a desplegar. Volver atrás no
  es inmediato sin ese paso.
- Volver más atrás que la versión que lee lo cifrado (PR3) no se puede sin
  restaurar la copia previa.
- Las columnas en claro se eliminaron (PR8b, después de 7 días de PR5 en el piloto): volver
  a la versión anterior a esa migración tampoco se puede sin restaurar la copia previa.
- Rotar la clave maestra de datos es un solo comando (`rotar-clave-de-datos --a <N>`,
  reanudable, en seco por defecto): vuelve a sellar los campos, la auditoría y los
  índices y vuelve a envolver las claves de los archivos. Escribir pide la huella de la
  clave nueva copiada de la custodia. La versión vieja se retira solo cuando el informe
  dice que ya no está en uso (una supresión de persona la mantiene en uso); la custodia
  la conserva mientras existan copias de la base envueltas con ella. Pasos y verificación
  en `despliegue.md` (Rotación de la clave maestra de datos).

## Supresión de una persona a pedido del titular

Procedimiento de operación, sin pantalla, para el derecho de supresión (Ley 25.326,
art. 16). El plazo legal es de cinco días hábiles. El comando corre dentro de la API
(`railway ssh`) y usa solo `DATABASE_URL` y las variables del almacenamiento.

1. **Pedido.** La inmobiliaria, responsable de la base, registra el pedido (número,
   fecha y verificación de identidad) y lo aprueba por escrito. Sin esa aprobación no
   se sigue.
2. **Simulación.** No escribe nada:

   ```bash
   node apps/api/dist/main.js ops:erase-person --tenant <slug> --person <id> --dry-run
   ```

   El informe trae las filas por tabla (cuántas se borran y cuántas se anonimizan), los
   objetos privados y públicos que se destruyen, lo que se conserva y por qué (sin datos
   personales), los bloqueos si los hay, el hash del informe y el código de confirmación.
   Si la ficha fue unida a otra, el comando lo dice: se pide por la vigente, y las fichas
   unidas a ella se suprimen con ella. También cuenta las filas sin vínculo con la persona
   que coinciden con su dirección (mensajes recibidos, consultas, avisos y bajas) y hasta
   cuándo se conserva lo retenido (10 años desde el último registro; el plazo definitivo
   lo confirma el contador). La simulación corre las mismas sentencias que la ejecución y
   las deshace: mientras dura (segundos, hasta 300 s) bloquea las escrituras sobre esas
   filas, así que se corre fuera del horario de carga.

   Antes de borrar nada aplica las mismas protecciones que la baja normal de una ficha
   (contrato vigente o pendiente de entrega, venta abierta, liquidaciones impagas, saldo
   en la cuenta corriente o en una custodia, depósito que se tiene o se debe, llaves en
   su poder, emisor fiscal con facturación automática, poder vigente, trabajos abiertos
   de un proveedor). Si alguna salta, el informe la nombra como bloqueo y no se aplica:
   la inmobiliaria cierra primero la relación o responde al titular con el fundamento
   legal (art. 16, inc. 5: no se suprime lo que perjudica derechos de terceros). Solo con
   `--force-retain` (en la simulación y en la ejecución, con su propio código) se aplica
   igual: la ficha afectada queda en el modo con obligaciones y el informe lista lo
   saltado; se usa con la aprobación escrita de la inmobiliaria.
3. **Revisión.** Otra persona del equipo lee el informe y lo aprueba.
4. **Ejecución.**

   ```bash
   node apps/api/dist/main.js ops:erase-person --tenant <slug> --person <id> --apply --confirm <código> --request <número>
   ```

   Sin `--confirm` no aplica nada (salida 2). Si desde la simulación cambió algo, el
   código ya no coincide y tampoco aplica (salida 1): se vuelve a simular y a revisar.
   Todo va en una sola transacción. Después se borran los objetos del almacenamiento;
   si alguno no se pudo borrar, el comando lo informa por clave y sale con 1. Los objetos
   quedan anotados (`erasure_purge_intents`) dentro de la misma transacción: si el proceso
   cae antes de borrarlos, volver a correr el mismo comando los reintenta (la persona figura
   como ya suprimida, pero los pendientes se borran y se informan). Si siguen fallando, se
   borran a mano del bucket con la clave informada.
5. **Libro de supresiones.** Anotar el id de la persona y la fecha fuera del proveedor
   (servidor del equipo y segunda ubicación de las copias, en `piloto/supresiones/`). Después de restaurar cualquier
   copia de seguridad hay que volver a aplicar ese libro, o la restauración resucita lo
   suprimido.
6. **Respuesta al titular.** Informar qué se suprimió, qué se conserva y por qué, y que
   las copias de seguridad conservan lo suprimido hasta que vencen: en Railway hasta 89
   días, en la segunda ubicación hasta 12 meses y en el servidor 14 días.

Qué hace el comando:

- **Sin obligaciones de conservación** (sin contratos, liquidaciones, cobros,
  comprobantes, rendiciones, honorarios, cuenta corriente, depósitos ni ventas): se
  borra la ficha, sus roles y cuentas bancarias, sus documentos, sus interesados con
  interacciones y visitas, sus mensajes y consultas, la credencial del portal con sus
  sesiones, invitaciones y enlaces de acceso, y sus puntajes. Los reclamos que creó
  quedan sin autor y sus comentarios y fotos se borran.
- **Con obligaciones:** se conservan los contratos, las liquidaciones, los pagos, los
  comprobantes, las rendiciones, la cuenta corriente y los depósitos, con el nombre y el
  documento que figuran en ellos (obligación fiscal y prueba). La ficha queda eliminada,
  sin contacto, domicilio, notas ni índices ciegos de búsqueda por documento; se borran
  las cuentas bancarias que ningún locador usa para cobrar, los documentos (salvo el
  contrato firmado y la garantía, que son el legajo del contrato y se suprimen al vencer
  el plazo legal, pendiente con el contador y el abogado), el acceso al portal, los
  interesados y los mensajes; los avisos de cobranza quedan sin destinatario.
- **Archivos cifrados:** se destruyen borrando la fila que guarda su clave de datos
  envuelta y el objeto del bucket (también la miniatura y la copia pública si la hay).
  Cada archivo deja una fila `Purge` en el registro de accesos, que no guarda datos.
- **Auditoría:** se reemplaza por `{ "redacted": true }` el contenido de toda fila que
  nombra a la persona (incluidos los valores sellados): la de la ficha y la de cualquier
  fila ligada a ella (interesados, credencial del portal, invitaciones, enlaces, perfil
  de proveedor, llaves, cuentas, documentos, roles, poderes, titularidades, puntajes,
  comentarios, cotizaciones, conversaciones, mensajes y consentimientos), las rutas
  anidadas bajo la persona, las acciones que hizo ella misma desde el portal
  (`actorPersonId`) y toda fila que tenga su correo o teléfono escrito; además se vacían
  la dirección IP y el navegador de esas filas. Las acciones del portal anteriores a este
  cambio no llevan a la persona y solo se alcanzan si tienen su id o su contacto en el
  contenido. La supresión deja una fila `DELETE` sobre `Person` con el número de pedido,
  las cantidades y `retainUntil`, sin nombre ni documento.
- **Baja de comunicaciones:** nunca se pierde. Por cada dirección cuyo último registro es
  una baja (también la registrada en la ficha, sin dirección) se guarda una fila con el
  HMAC de la dirección normalizada (`hmac:<versión>:<hex>`, con la clave de índice ciego
  de la inmobiliaria: sin la clave no se puede revertir) y sin persona ni nota. La política
  de consentimiento consulta la dirección en claro (filas existentes) y el HMAC, así que
  quien vuelve a registrar esa dirección sigue de baja. Las altas se borran. Hace falta la
  clave maestra de datos (`DATA_MASTER_KEY_V<n>`) en el ambiente donde corre el comando; sin
  ella el informe lo marca como bloqueo. Al rotar la clave de índice de la inmobiliaria hay
  que recalcular también estos HMAC (la versión va dentro del texto guardado).
- **Mensajes:** se borran las conversaciones y consultas de la persona, incluidas las que
  llegaron por sus interesados, y los mensajes recibidos; los avisos pendientes o
  bloqueados se cancelan (`PERSON_ERASED`) y los demás quedan sin destinatario ni
  variables. Las filas sin vínculo con la persona que tienen su misma dirección
  normalizada (mensajes recibidos, consultas, avisos y registros de consentimiento) se
  cuentan aparte en el informe («sin vínculo») y se redactan al aplicar.
- **Ficha suprimida:** queda con `erasedAt`. No se restaura (409 `PERSON_ERASED`) ni se
  une a otra. Si el titular vuelve como cliente con el mismo CUIT o DNI, el alta responde
  409 `PERSON_IDENTITY_ERASED` con un mensaje neutro (sin id ni nombre) y el chequeo de
  duplicados no la ofrece: decisión de producto para esta versión, porque el CUIT es único
  por inmobiliaria y lo conservado lo necesita; crear una ficha nueva exige antes
  completar la supresión al vencer el plazo legal (pendiente de definir con el contador).
- **Notas y datos sueltos:** con obligaciones se vacían las notas de proveedor y de
  cotizaciones; sin ellas, el nombre de quien tuvo llaves se borra de los juegos y
  movimientos. Los enlaces externos de poderes y cotizaciones (`documentUrl`) no se
  alcanzan: si los hay, revisarlos a mano.
- **Bloqueo:** si la persona tiene objetos en claro anteriores al almacén cifrado, el
  comando no aplica: primero hay que purgarlos.

Qué no hace: no toca las copias de seguridad, no completa la supresión de lo retenido
al vencer el plazo legal (queda para una segunda pasada cuando se defina el plazo) y no
alcanza los mensajes de la misma dirección escritos en otro formato que el normalizado.

## Objetos antiguos potencialmente expuestos

Hasta la corrección de DEF-225, la clave de un documento de persona llevaba la
extensión que traía el nombre del archivo. Un nombre con `/properties/` podía dejar
el objeto dentro de la lectura anónima del bucket. Este procedimiento busca esos
casos; es de solo lectura y no se ejecutó en ningún ambiente.

En la base, documentos de persona sospechosos:

```sql
SELECT id, "personId", "tenantId", url, "fileName"
FROM person_documents
WHERE url LIKE '%/properties/%'
   OR "fileName" LIKE '%/%'
   OR "fileName" LIKE '%\\%';
```

En el bucket, con credenciales de administración y sin escribir nada: listar todas
las claves que coincidan con `*/properties/*` y quedarse con las que no tengan
exactamente la forma de una foto de propiedad,
`<inmobiliaria>/properties/<propiedad>/<foto>/original.jpg` o `thumb.jpg`, o que
no tengan su fila en `property_media` (por su archivo, `fileId`) ni en `stored_files.legacyObjectKey`. Cada clave que
sobre es un objeto legible sin sesión que no es una foto publicada.

Qué se hace con lo que aparezca lo decide el equipo con la inmobiliaria: borrar el
objeto desde la ficha de la persona lo elimina (la clave sale de la URL guardada) y
mover o rotar el contenido es una decisión aparte. Ver `despliegue.md`,
«Almacenamiento de imágenes».
