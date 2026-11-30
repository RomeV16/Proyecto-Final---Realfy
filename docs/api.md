# Referencia de API

Catálogo de los endpoints REST que expone `apps/api`, agrupados por módulo. Para
cada uno se indica el método, la ruta, para qué sirve y qué roles lo pueden usar.
El detalle campo por campo de cada cuerpo vive en los DTO del módulo
correspondiente y en `apps/api/prisma/schema.prisma`; acá el objetivo es que la
lista de rutas y la de roles sean exactas.

## Convenciones generales

Todas las rutas cuelgan del prefijo global `/api`. Las tablas de este documento
lo omiten por brevedad: donde dice `GET /properties`, la ruta real es
`GET /api/properties`.

La autenticación es por JWT, que viaja en `Authorization: Bearer <token>` o en
la cookie de sesión. El guard de autenticación es global: toda ruta lo exige
salvo las marcadas como públicas. El `tenantId` sale siempre del token, nunca del
cuerpo ni de la consulta, y se propaga por el contexto de la petición hasta la
capa de persistencia.

Sobre los roles hay dos reglas que hay que tener en cuenta al leer las tablas:

- Los siete roles son `Admin`, `Gerente`, `Ventas`, `Liquidaciones`,
  `Marketing`, `Soporte` y `Lectura`.
- Donde la tabla dice **autenticado**, el endpoint no declara roles y lo puede
  usar cualquier usuario con sesión válida. La restricción por rol es opcional y
  se aplica endpoint por endpoint; en la práctica la mayoría de las lecturas
  quedan abiertas a toda la inmobiliaria y las escrituras están restringidas.

La validación de entrada corre con lista blanca estricta: un campo que el DTO no
declara hace fallar la petición con 400 en lugar de ser ignorado.

El límite de peticiones general es de 600 por minuto por IP. Los endpoints que
reciben credenciales (ingreso, registro, cambio y recupero de contraseña y
aceptación de invitación del equipo, e ingreso del portal) tienen su propio
límite de 5 por minuto, y el formulario de consulta del micrositio público, de
10 por minuto. Los webhooks y las dos rutas de recepción de correos no tienen
límite: se protegen con la firma.

## Forma de la respuesta de error

Todo error, sin importar de dónde venga, sale con la misma forma. La produce un
filtro global de excepciones (`apps/api/src/common/filters/all-exceptions.filter.ts`),
de modo que el cliente no tiene que distinguir entre un error de validación, uno
de dominio, uno de la base de datos y uno inesperado.

```json
{
  "statusCode": 404,
  "message": "Contract not found",
  "error": "NOT_FOUND",
  "errorCode": "NOT_FOUND",
  "correlationId": "…",
  "timestamp": "2026-08-18T00:12:34.567Z"
}
```

`statusCode` y `timestamp` están siempre. `message` es un texto o, cuando el
error viene de la validación de entrada, un arreglo de textos con un elemento por
campo rechazado. `correlationId` aparece cuando la petición trae o genera un
identificador de traza, y es el valor con el que se puede buscar la línea de
registro correspondiente en el servidor.

`error` y `errorCode` llevan el mismo valor: el primero es el nombre que ya
consumían los clientes, el segundo el de la forma documentada. Los códigos
genéricos son:

| Código | Estado | Cuándo |
|---|---|---|
| `VALIDATION_ERROR` | 400 | El cuerpo o los parámetros no pasan la validación. |
| `UNAUTHORIZED` | 401 | Falta el token, está vencido o es del ámbito equivocado. |
| `FORBIDDEN` | 403 | El rol no alcanza para la operación. |
| `NOT_FOUND` | 404 | El recurso no existe, o no existe dentro de la inmobiliaria del token. |
| `CONFLICT` | 409 | Violación de unicidad en la base. |
| `INTERNAL_ERROR` | 500 | Cualquier error no previsto. |

Una excepción HTTP de otro estado que no trae código de dominio (un 429 del
límite de peticiones, por ejemplo) sale con `statusCode`, `message` y
`timestamp`, sin `error` ni `errorCode`.

Cuando un servicio lanza su propio código de dominio (`EMAIL_EXISTS`,
`INVITATION_EXPIRED`, `S3_UPLOAD_FAILED` y otros, siempre en mayúsculas con guion
bajo), el filtro lo respeta en lugar de reemplazarlo por el genérico del estado
HTTP, porque hay pantallas que ramifican sobre ese valor. El contexto extra que
el servicio haya adjuntado al error también se conserva: las máquinas de estado,
por ejemplo, devuelven `validTransitions` junto al mensaje, así el cliente puede
mostrar qué transiciones sí eran posibles.

Los errores inesperados son la excepción a esa regla: se responden siempre con el
mismo mensaje genérico y sin ningún detalle adicional. La traza completa queda en
el registro del servidor, junto con el método, la ruta, el estado, el
`correlationId`, la inmobiliaria y el usuario, pero nunca se envía al cliente.

## Salud

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/health` | Estado del servicio, de la conexión a la base, de la clave maestra de datos (`files`: `ready` o `unavailable`; el motivo queda en el registro de la API) y de la revisión de PDF (`pdf`: `ready` si el hilo que revisa los PDF arranca y revisa un PDF mínimo). No se cae si la base no responde: devuelve `degraded`. Responde 503 mientras la clave maestra no esté verificada (falta, es inválida, no abre su testigo o todavía no se pudo verificar, ADR-0021) o la revisión de PDF no esté disponible (ADR-0024). | Público |

## Archivos privados

Los archivos del almacén cifrado (ADR-0024) se leen solo por estas rutas: ninguna respuesta lleva una dirección del
almacenamiento. Hoy ningún flujo del usuario guarda todavía en el almacén (los documentos de persona, las fotos de
reclamos y de propiedades, el Libro IVA y las boletas pasan de a uno en los pedidos siguientes); las rutas ya
existen y su comportamiento es el que sigue. **Mientras tanto, los documentos de persona ya cargados se siguen
entregando como antes en `GET /persons/:id` (con su `url`): `persons.files` todavía no los oculta.**

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/files/:id` | El contenido descifrado. `?variant=thumb` pide la miniatura (solo fotos de clase B; un documento no tiene); `?disposition=inline` muestra una imagen en lugar de descargarla (un PDF se descarga siempre). Sin rangos (`Accept-Ranges: none`). | Autenticado, según el propósito del archivo (tabla de abajo); 120 por minuto |
| GET | `/files/:id/meta` | Lo que se puede saber sin abrirlo: `id`, `purpose`, `dataClass`, `mimeType`, `sizeBytes`, `width`, `height`, `createdAt`, `hasThumbnail`, `sharedWith`, `canOpen` y `originalName`. El nombre original llega solo si el rol puede abrir el archivo; si no, `null` y `canOpen: false`. Nunca trae la clave del objeto, el sobre, el hash ni la inmobiliaria. Registra sus rechazos y la entrega del nombre de un documento (acción `Meta`); no cuenta para el volumen. | Autenticado, según el propósito; 120 por minuto |

**Quién abre cada archivo** (lo decide `FileAccessPolicy` por el propósito, que fija el código y no quien sube):

| Propósito | Clase | Personal | Portal (cuando llegue su ruta) |
|---|---|---|---|
| `PersonDocument` (DNI, recibos, garantías) | A | el recurso `persons.files` de la política de lectura (por defecto Admin y Gerente) | su titular, si está compartido con su audiencia |
| `ContractDocument` | A | `persons.files` | las partes de su lado del contrato, si está compartido |
| `TicketPhoto` | B | todo el personal | el inquilino que ve el reclamo, si el comentario no es nota interna |
| `PropertyPhoto` | B | todo el personal | no (lo publicado va por el bucket público) |
| `LibroIva` | B | Admin, Gerente, Liquidaciones, Lectura **y** el recurso `invoices` | no |
| `BillPdf` | B | Admin, Gerente, Liquidaciones, Lectura | no |

**Orden de las comprobaciones y respuestas de `GET /files/:id`.**

1. La fila original con el filtro de inmobiliaria: un archivo de otra inmobiliaria, inexistente, eliminado, pendiente
   o con un id mal formado responde el mismo 404 `FILE_NOT_FOUND` («El archivo no existe.»), con la misma consulta,
   antes que cualquier otra respuesta.
2. La clave maestra lista; si no, 503 `FILES_KEY_UNAVAILABLE` sin tocar nada.
3. De dónde viene el pedido: `Sec-Fetch-Site: cross-site` o un `Referer` que no es un origen de la web
   (`CORS_ORIGINS`), por ejemplo un micrositio, responde 403 `FILE_ORIGIN_FORBIDDEN`.
4. El rol del propósito (403 `FORBIDDEN`) y la política de lectura (403 `READ_FORBIDDEN` con `resource`), sobre el
   original también cuando se pide la miniatura.
5. La entidad dueña viva en la inmobiliaria (404 `FILE_NOT_FOUND`); después, la miniatura si se pidió (404 si no hay).
6. Un lugar en la memoria de descargas en vuelo (64 MB para originales, 16 MB aparte para miniaturas): con la cola
   llena o 10 s de espera, 503 `FILES_BUSY` con `Retry-After`.
7. La fila `Granted` del registro antes de leer el objeto, en una transacción con un bloqueo por usuario que primero
   cuenta los documentos (clase A) distintos de las últimas 24 horas: al pasar `FILES_A_DAILY_LIMIT` (150) responde 429
   `FILE_VOLUME_LIMIT`, también al Admin, y pedidos simultáneos no lo pasan. Si la fila no se puede escribir, 503
   `ACCESS_LOG_UNAVAILABLE` y no se lee nada. Pasar `FILES_A_HOURLY_ALERT` (30) en una hora deja una línea `ALERTA`
   en el registro de la API (solo ids) y un aviso `SystemAlert` a los Admin, uno por usuario cada 24 horas.
8. El objeto: su hash y su descifrado; si no verifica, 500 `FILE_INTEGRITY_ERROR` (y una fila `DECRYPT_FAILED`); si
   falta, 500 `FILE_STORAGE_ERROR`; si el almacenamiento no responde dentro de `S3_TIMEOUT_MS`, 502
   `FILE_STORAGE_UNAVAILABLE`.

Una `variant` o `disposition` con otro valor responde 400 `VALIDATION_ERROR`. La memoria tomada se devuelve cuando la
respuesta terminó de salir o el cliente cortó; el envío tiene tiempo máximo (15 s más lo que tarda a 128 KB/s, hasta
3 minutos) y al vencer se corta la conexión.

**Cabeceras de la respuesta.** `Content-Type` del tipo detectado por contenido (nunca el que declaró quien subió);
`Content-Disposition` con un nombre ASCII de respaldo y `filename*` en UTF-8 (el nombre original saneado con la
extensión del tipo detectado, `archivo.<ext>` si no hay): `attachment` por defecto y siempre para un PDF, `inline` solo
para una imagen que lo pide; `X-Content-Type-Options: nosniff`; `Content-Security-Policy: default-src 'none'; img-src
'self'; style-src 'unsafe-inline'; sandbox`; `Cache-Control: no-store` para los documentos (clase A) y lo que no es
imagen, `private, max-age=3600, immutable` para las imágenes de clase B (una copia ya guardada puede verse hasta una
hora después de desactivar al usuario o eliminar la foto); `Cross-Origin-Resource-Policy: same-site` (la web, en otro
subdominio del mismo sitio, las muestra con la cookie de sesión) y `Referrer-Policy: no-referrer`. Lo de los
navegadores no se verificó en uno real.

**Registro de accesos** (`sensitive_access_logs`, de solo inserción): de un documento (clase A), las aperturas
concedidas y los rechazos; de un archivo de clase B, los rechazos y las aperturas del original (las miniaturas
concedidas no); en los metadatos, los rechazos y la entrega del nombre de un documento. También cada subida y cada
eliminación. Cada fila guarda la inmobiliaria de quien pidió, el id del archivo, quién (tipo, id y rol), la acción
(`View`, `Download`, `Meta`, `Upload`, `Delete`), el resultado (`Granted`, `Denied`), el motivo (`ROLE`, `POLICY`,
`NOT_FOUND`, `DELETED`, `NOT_OWNER`, `ORIGIN`, `BUSY`, `VOLUME`, `DECRYPT_FAILED`, `KEY_UNAVAILABLE`, `STORAGE`), la
IP de confianza (`req.ip`, según `TRUST_PROXY_HOPS`, validada) y el navegador; nunca el nombre ni el
contenido. El rechazo por otra inmobiliaria queda en la de quien pidió. No llegan al registro los 400 de parámetros,
los 401 ni los 429 del limitador; de los 404 por ids que no existen se guardan a lo sumo 20 por usuario y hora, y de
los 503 `FILES_BUSY`, uno por usuario y minuto (los demás se cuentan en el registro de la API).

**Guardar un archivo** (lo usan los flujos que se muden al almacén; hoy no hay una ruta de subida): el tipo sale del
contenido (JPEG, PNG, WebP o PDF). Topes: 10 MB una imagen; un PDF, según el propósito: 10 MB un documento de persona,
15 MB un documento del contrato, 5 MB una boleta (413 `FILE_TOO_LARGE`). Un PDF pasa una barrera barata en los bytes y
después la revisión que decide, en un hilo aparte: el analizador de la estructura, pdf.js y la comparación de lo que leyeron los dos (ADR-0024). Según la
regla del propósito (hoy todos), se rechaza con 400 y una `cause`: `PDF_ENCRYPTED` (`encrypted`: protegido con
contraseña), `PDF_ACTIVE_CONTENT` (`actions`: toda acción que no sea ir a una página del documento o un enlace http(s),
también un enlace `mailto:`, `file:` o relativo; `attachments`; `xfa`) o `PDF_UNVERIFIABLE` (`unverifiable`: no se
pudo interpretar con certeza dentro de los topes). El mensaje le dice al usuario qué hacer. Cada PDF ocupa un hilo: se
admiten 20 por minuto por usuario y 60 por inmobiliaria (429 `PDF_UPLOAD_RATE_LIMITED` con `retryAfterSeconds`); con
los hilos ocupados y la cola llena o 10 s de espera, 503 `FILES_BUSY` (una inmobiliaria no ocupa los dos hilos a la
vez ni más de la mitad de la cola). La revisión reduce el riesgo, no lo elimina: antes de conectar una subida rigen
las condiciones previas del ADR-0024.

## Autenticación

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| POST | `/auth/register` | Da de alta una inmobiliaria y su primer usuario, con rol Admin. El correo se guarda en minúsculas y no puede repetir el de otra cuenta aunque cambien las mayúsculas (409 `EMAIL_EXISTS`). | Público, 5/min |
| POST | `/auth/login` | Inicia sesión y emite el par de tokens. El correo no distingue mayúsculas ni espacios al inicio o al final. | Público, 5/min |
| POST | `/auth/refresh` | Rota el token de refresco y emite uno nuevo de acceso. | Público |
| POST | `/auth/logout` | Invalida el token de refresco de la sesión. | Autenticado |
| POST | `/auth/change-password` | Cambia la contraseña propia. Pide `currentPassword` y `newPassword` (8 a 128 caracteres) y cierra las demás sesiones: la actual, identificada por su cookie de refresco, sigue abierta. Responde 204; con la actual equivocada, 400 `INVALID_CURRENT_PASSWORD`. | Autenticado, 5/min |
| POST | `/auth/password-reset/request` | Pide instrucciones por correo (`email`). Responde siempre 202 con el mismo cuerpo, exista o no la cuenta; si el servicio de correo no está configurado no envía nada. | Público, 5/min |
| POST | `/auth/password-reset/confirm` | Fija la contraseña nueva con el token del enlace (`token`, `newPassword`). Responde 204 y cierra todas las sesiones del usuario. Los demás enlaces pendientes de la persona dejan de servir en la misma transacción (también uno emitido a la par). Errores: 400 `PASSWORD_RESET_INVALID`, `PASSWORD_RESET_USED`, `PASSWORD_RESET_EXPIRED`. | Público, 5/min |

## Inmobiliaria y usuarios

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| POST | `/auth/register` | Además del usuario Admin, crea la inmobiliaria con un identificador de micrositio único sacado de su nombre (`slug`, con sufijo aleatorio), con el nombre «Mi inmobiliaria», sin CUIT, con los embudos de alquiler y venta y con las plantillas de contrato predeterminadas. El identificador es la raíz «mi-inmobiliaria» más cinco caracteres aleatorios; una colisión se reintenta con otro. | Público |
| GET | `/tenants/me` | Datos de la inmobiliaria de la sesión. | Autenticado |
| PATCH | `/tenants/:id` | Edita nombre, provincia, colores de marca, logo, matrícula (`licenseNumber`), domicilio (`address`), CUIT (`cuit`) e identificador del micrositio (`slug`) de la inmobiliaria. La matrícula, el domicilio, el CUIT y el logo, vacíos o `null`, se borran. El CUIT es opcional: el registro no inventa uno y, mientras falta, un documento cuya plantilla lo imprime responde 400 `TENANT_CUIT_REQUIRED` en lugar de salir con uno falso (la comprobación exige formato y dígito verificador válidos, no solo que no esté vacío); si se carga, se valida el formato `XX-XXXXXXXX-X` y el dígito verificador (400 `VALIDATION_ERROR`). El `slug` admite minúsculas, números y guiones simples (3 a 60 caracteres) y es único: uno tomado responde 409 `SLUG_ALREADY_TAKEN`; uno reservado de la plataforma (`www`, `app`, `api`, `demo`, `admin`, `sitios`, `soporte`, `realfy` y similares) responde 400 `SLUG_RESERVED`; se puede cambiar una vez cada 24 horas (409 `SLUG_CHANGE_TOO_SOON`) y una inmobiliaria conserva como máximo 5 identificadores anteriores (409 `SLUG_HISTORY_LIMIT`); repetir el vigente no cuenta como cambio; al cambiarlo, el anterior queda en el historial: ninguna otra inmobiliaria lo puede tomar (409 `SLUG_ALREADY_TAKEN`, también ante una carrera), la dueña original sí puede volver a él, y la dirección pública, el micrositio, el correo entrante (`consultas+<slug>@`, `boletas+<slug>@`) y el WhatsApp configurado por identificador siguen resolviéndolo. | Admin, Gerente |
| GET | `/tenants/me/read-policy` | Política de lectura por rol: un objeto con un arreglo de roles por recurso (`persons.bankAccounts`, `persons.document`, `persons.files`, `contracts.commission`, `renditions`, `reports.financial`, `invoices`, `audit`). Sin configurar devuelve la de por defecto: todos los roles leen todo, salvo `persons.files` (abrir los archivos de los documentos de una persona y ver su nombre), que leen el Admin y el Gerente. Una política guardada antes de que existiera un recurso lo devuelve con su valor por defecto. | Admin |
| PUT | `/tenants/me/read-policy` | Reemplaza la política completa. Debe traer los ocho recursos, solo roles válidos y al Admin en cada uno; si no, 400 `VALIDATION_ERROR`. Si falta solo `persons.files` (una web anterior a ese recurso), se conserva su valor vigente. Rige desde el pedido siguiente. | Admin |
| GET | `/tenants/me/operational-defaults` | Valores por defecto de la operación: `dueDay`, `leadDays`, `ipcLagMonths`, `allowProvisional` (pago a cuenta con índice estimado, activo de fábrica), `skippedAdjustmentsMode` (`NoRecuperar` de fábrica o `Recuperar`: qué hacer con la inflación de los períodos de ajuste salteados al importar un contrato; el contrato la pacta en `liquidationRules.skippedAdjustmentsMode` al crearlo o en un convenio), `commissionPct`, `fees` (`alta`, `renovacion`, `ventaConstruido`, `ventaLote`, y para los honorarios: `installments` 1, `adjustInstallments` activo, `payer` `Inquilino`/`Locador`/`Ambos`, `lessorSharePct` 50, `contractTotalMode` `ConAjustesConocidos`/`AlquilerInicial`, `vatMode` `NoAplica`, `vatPct` 21, `staffCommissionPct` 0 y `staffCommissionBase` `Neto`/`Bruto`), `valuationUsd`, `upfrontThresholdFees`, `collectionCadence` (`firstReminderDays`, `everyDays`), `collections` (`enabled` apagado de fábrica, `maxLevel` 3, `repeatLastLevel` activo y `letterTermDays` 10, de la cobranza escalonada), `expiryLight` (`redDays`, `yellowDays`) `upfrontBasis` (`ComisionPactada`, `PorcentajePorDefecto`: con qué comisión mensual se mide `upfrontThresholdFees`) y las cuatro convenciones de liquidación: `prorationMode` (`DiasReales`, `Mes30`, `SinProrrateo`), `midMonthAdjustmentMode` (`DesdePeriodoSiguiente`, `Prorrateado`, `DesdeEsePeriodo`), `firstDueMode` (`DiaDeInicio`, `VencimientoMesSiguiente`, `AlFirmar`) y `fixedDiscountProration` (`Proporcional`, `Completo`), y `lateAdjustmentBilling` (`Retroactivo`, `SinRetroactivo`: si un ajuste que se aplica después de emitida la liquidación del mes deja la diferencia como cargo para la próxima; pactable por contrato), y `cash` con las convenciones de caja y cobros (ADR-0012): `lessorDirectOwes` (`TodoLoAjeno`, `SoloInmobiliaria`), `partialAllocation` (`Proporcional`, `InmobiliariaPrimero`), `custodyInAgencyBalance` (`false`), `receiptSeries` (`Unica`, `PorMoneda`, `PorCuenta`), `receiptWhenLessorReceives` (`false`) y `compensationScope` (`CualquierLocador`, `MismoContrato`) (`lessorDirectOwes` se puede pactar por contrato), y `ownerAccounts` con las del estado de cuenta del locador (ADR-0009): `statementCloseDay` (`null` = fin de mes, o 1 a 28) y `lessorChargeTiming` (`AlGenerarEstado`, `AlEmitirEstado`). y `repairs` con `preauthLimit` (importe en pesos hasta el que la inmobiliaria actúa sin consultar al locador; de fábrica 0: siempre se consulta) y `managementFeePct` (porcentaje del honorario por gestión de una reparación que se propone al imputar; de fábrica 0). Sin configurar devuelve los del código (10, 10, 2, activo, 7, 5/5/3/5, 100, 2, 5/5, 30/60). | Autenticado |
| PUT | `/tenants/me/operational-defaults` | Reemplaza los valores; lo que falte toma el del código. 400 `VALIDATION_ERROR` ante un valor fuera de rango, un campo desconocido o `yellowDays` menor que `redDays`. Un contrato nuevo nace con `dueDay`, `ipcLagMonths` y las cuatro convenciones de liquidación de acá (una opción desconocida responde 400 `VALIDATION_ERROR`). | Admin, Gerente |
| GET | `/tenants/me/read-access` | Qué recursos puede leer el rol del usuario actual: `{ role, resources: { <recurso>: boolean } }`. Lo usa la web para ocultar secciones. | Autenticado |
| GET | `/users` | El equipo: usuarios más invitaciones pendientes, cada uno con `status` (`invited`, `active` o `inactive`). En una invitación, `id` es el de la invitación y vienen `invitationExpiresAt` e `invitationExpired`. | Admin, Gerente |
| POST | `/users/invite` | Invita a un usuario con un rol asignado (`email`, `role`). Responde 201 con el enlace de aceptación (ver abajo). El correo se guarda en minúsculas y se compara sin distinguir mayúsculas ni espacios y sin comodines (`%` y `_` valen como texto). Un correo tiene una sola cuenta en todo el sistema: si ya existe, en esta inmobiliaria o en otra, responde igual 400 `USER_ALREADY_EXISTS`. Errores: 400 `USER_ALREADY_EXISTS`, 409 `INVITATION_ALREADY_PENDING`. | Admin |
| POST | `/users/accept-invitation` | Acepta la invitación (`token`, `password`, `firstName`, `lastName`) y crea el usuario con el rol de la invitación. Bloquea primero, ordenadas por id, las invitaciones pendientes de ese correo (dos aceptaciones a la vez se turnan); las demás vencen en la misma transacción: usarlas responde `INVITATION_EXPIRED`, y en `GET /users` aparecen con `invitationExpiredReason: 'EMAIL_REGISTERED'`. Errores: 400 `INVITATION_NOT_FOUND`, `INVITATION_EXPIRED`, `INVITATION_ALREADY_ACCEPTED`. | Público, 5/min |
| PATCH | `/users/me` | Edita los datos propios. | Autenticado |
| PATCH | `/users/:id` | Cambia el rol de un usuario (`role`). 409 `LAST_ADMIN` si dejaría a la inmobiliaria sin un Admin activo. | Admin |
| POST | `/users/:id/deactivate` | Da de baja al usuario y cierra sus sesiones. 400 `CANNOT_DEACTIVATE_SELF`; 409 `LAST_ADMIN`. | Admin |
| POST | `/users/:id/reactivate` | Vuelve a habilitar al usuario. | Admin |
| POST | `/users/:id/invitation/resend` | Reenvía una invitación pendiente (`:id` es el de la invitación): rota el token, el anterior deja de servir y el plazo se renueva. | Admin |
| POST | `/users/:id/password-reset-link` | Genera un enlace de un solo uso para que ese usuario elija una contraseña nueva. 400 `USER_INACTIVE` si está dado de baja. | Admin |
| GET | `/audit-logs` | Traza de las operaciones sensibles, paginada en el servidor, con filtros (`entity`, `action` (`CREATE`, `UPDATE` o `DELETE`), `userId`, `from`, `to`, `page`, `limit`). `entity` es el nombre del modelo (`Property`, `TicketCategory`); también devuelve los registros anteriores que quedaron con el nombre que derivaba la URL (`Propertie`, `Ticket-categorie`). `from` y `to` aceptan un instante o una fecha sola (`2026-11-29`), que abarca el día argentino completo. Un valor inválido responde 400 `VALIDATION_ERROR`. Es lo que lee la pantalla de auditoría de Configuración. | Admin, Gerente |
| GET | `/audit-logs/entities` | Nombres de entidad que tienen registros en la auditoría de la inmobiliaria (para el filtro de la pantalla). | Admin, Gerente |

**Enlaces de invitación y de recupero.** `invite`, `invitation/resend` y `password-reset-link` devuelven `{ id, email, role?, expiresAt, token, link, emailQueued }`. El `token` tiene 256 bits aleatorios, en base de datos solo queda su hash SHA-256, y el valor en claro se ve una única vez, en esa respuesta. La invitación vence a los 7 días y el enlace de recupero a la hora; ambos se consumen al usarse. `link` apunta a `WEB_BASE_URL` (o, si falta, al primer origen de `CORS_ORIGINS`) y se comparte a mano. `emailQueued` es `true` si el servicio de correo está configurado y la invitación quedó en la bandeja de salida (plantilla `user_invitation`); sale según `MESSAGING_MODE` y su estado se ve en `GET /outbox?relatedType=UserInvitation`. Un reenvío cancela el mensaje anterior, que lleva un enlace que ya no sirve. Un problema de correo nunca corta la operación. Un token inexistente, ajeno o de otra inmobiliaria responde como inexistente. Una llamada sobre un usuario (o una invitación) de otra inmobiliaria responde 404 `USER_NOT_FOUND` (`INVITATION_NOT_FOUND`).

**Auditoría de lo que se quita.** Cada fila lleva usuario, fecha, acción, entidad, `entityId` y `changes`. El nombre de la entidad sale de un mapa de rutas a modelos (`common/audit/audit-entity.ts`; una ruta sin mapear conserva la regla anterior: el segmento sin la "s" final). Las partes internas de un documento no tienen eliminación lógica: se quitan en firme, y cada quita deja en la misma transacción una fila `DELETE` con la fila completa en `changes.before`, `changes.operation` y `changes.parent` (`{ entity, id }` del documento): renglón de liquidación en borrador (`liquidacion.line-item.remove`, con `released` —el `sourceType` y `sourceId` que se liberan— y `cascadedLineItems`, los renglones de excedente que caen con él), reparto de honorario (`fee.share.remove`), comisión del equipo (`fee.staff-commission.remove`), locador (`contract.lessor.remove`), comisión del contrato (`contract.commission.remove`) y convenio con todas sus versiones de términos (`contract.agreement.remove`). El reemplazo de un conjunto (`PUT /contracts/:id/lessors`, reemplazo de las partes de una venta, importador de contratos) deja un único `UPDATE` con `before` y `after` como listas; el del importador lleva `batchId`. La unión de personas lista las filas repetidas que descarta en `discardedRows`. Si un servicio ya dejó su fila de auditoría durante el pedido, el interceptor no escribe la genérica (que mostraría el documento padre y no lo quitado). En las colecciones anidadas cuyo servicio todavía no audita (`persons/:id/{roles,bank-accounts,documents,powers}`, `properties/:id/{media,ownerships}`) la fila genérica es del hijo: `entity` y `entityId` son los del hijo, y `changes.route` y `changes.parent` traen la ruta y el padre. **Registros anteriores a este cambio:** un `DELETE` sobre `Person`, `Property`, `Ticket` o `Contract` con el id del padre puede ser la baja de un hijo y no se puede distinguir con certeza de la baja del propio padre (la fila no guarda la ruta ni el cuerpo); no sirven para saber qué estaba eliminado, hay que mirar el estado actual de las tablas. Una persona o propiedad eliminada no se borra: queda con `deletedAt`. El contenido de `changes` (`before`, `after` y el cuerpo del pedido) se guarda completo y `GET /audit-logs` lo devuelve enmascarado según la política de lectura del rol de quien consulta: con `persons.document` restringido, `dni` y `cuit` salen en `null`; con `persons.bankAccounts`, `cbu`, `alias`, `bankName`, `holder` y `bankAccounts`; con `contracts.commission`, los importes de la comisión del contrato. `@AuditOperation(operation, action?)` permite que un POST quede registrado como `UPDATE` con un nombre de operación, sin agregar valores a la acción.

La baja y el cambio de rol rigen desde el pedido siguiente: el token de acceso se contrasta con el estado vigente del usuario. En la traza (`/audit-logs`), las operaciones de usuarios llevan `changes.operation` (`role-change`, `deactivate`, `reactivate`, `invitation-resend`, `password-reset-link`); contraseñas y tokens se registran como `[REDACTED]` o no se registran.

**Política de lectura.** Las rutas de lectura de recursos sensibles responden 403 `READ_FORBIDDEN` (con `resource` en el cuerpo) cuando la política de la inmobiliaria no deja leer al rol: cuentas bancarias de personas, rendiciones, reportes, facturas, comisión del contrato y auditoría. En personas y contratos, `dni`, `cuit`, `bankAccounts` y `commission` viajan en `null` para los roles sin acceso, sin rechazar la lectura. Se suma a los roles de cada ruta. La política guardada se lee de forma tolerante: un recurso que le falta (uno agregado después) rige con su valor por defecto, y una clave o un rol que ya no existen se ignoran; al guardarla se valida completa y estricta. Solo una forma imposible (un recurso que no es una lista de roles) la hace inválida: entonces se deniega a todos los roles salvo al Admin, que lee todo por esquema y no depende de la política (tampoco en `@ReadResource`); `GET /tenants/me/read-access` le responde todo `true` al Admin y todo `false` a los demás.

**Documentos y cuentas de las personas en cualquier respuesta.** A toda respuesta JSON de un usuario del personal, de lectura o de escritura, se le aplican los recursos `persons.document`, `persons.bankAccounts` y `persons.files` (`DEFAULT_MASKED_RESOURCES`): `dni`, `cuit`, `cbu`, `bankAlias`, `bankName`, `bankAccounts`, `bankAccount` (la cuenta elegida de un locador, entera) y `originalName` (el nombre original de un archivo del almacén) viajan en `null`, a cualquier profundidad, para el rol que la política no deja leerlos; `alias` y `holder` se tapan solo dentro de una fila de cuenta bancaria (un objeto con `cbu`), no en otro lugar. Así una persona anidada en un contrato, una liquidación, un interesado, un poder, una titularidad, un proveedor o un estado de cuenta sale igual que en su ficha. Un `@MaskReads(...)` de la ruta se **suma** a esos recursos, nunca los reemplaza. Reglas:

- El Admin lee todo por esquema: a su respuesta no se le aplica nada y no se consulta la política.
- Para los demás roles, una lectura consulta la política solo si la respuesta trae alguno de esos campos; una escritura o una ruta con `@MaskReads`, antes de ejecutarse. Si la política no se puede cargar, 403 `READ_FORBIDDEN` (en una escritura, sin haber escrito).
- No se aplica al portal del inquilino (cada uno ve lo suyo) ni a lo público.
- El recorrido llega hasta 64 niveles (más abajo la rama sale en `null`) y corta un ciclo en `null`. No recorre instancias de clase, `Map`, `Set` ni objetos con `toJSON` propio: la prueba de barrido falla si una respuesta trae uno de esos con un documento o una cuenta (CP-3278).
- Una ruta que entrega esos datos por diseño lo declara con `@UnmaskedReads(motivo)` y además lleva el `@ReadResource` del recurso que decide quién los ve (`test/unit/unmasked-reads.spec.ts`), salvo que sus claves no sean de una persona (`@NotPersonData`, el CUIT de la inmobiliaria). Una ruta `@NotPersonData` no puede entregar ningún documento ni cuenta de una persona: en ella, cualquier valor centinela hace fallar el barrido (CP-3280). Todo lo fiscal, de lectura y de escritura (comprobantes, emisores, puntos de venta, intentos de emisión, Libro IVA, panel fiscal y facturación por cuenta del locador), se rige por `@ReadResource('invoices')` con `@UnmaskedReads`.
- Lo que no es JSON (CSV, Excel, PDF, las variables de un documento) aplica la política al armarse.
- Un 409 que identifica a otra persona por un documento del pedido (`PERSON_CUIT_EXISTS` con `personId`, `PROVIDER_ALREADY_EXISTS` con `providerId`, `PERSON_CUIT_BELONGS_TO_DELETED` y `PERSON_DNI_BELONGS_TO_DELETED` con el id de la eliminada, `PERSON_RESTORE_CONFLICT` con `conflictingPerson`) llega sin identificarla a quien no puede leer documentos, con el aviso de pedírselo a un Admin o a un Gerente; el aviso `dniTwin` de una restauración llega como `{ id: null, name: null }`.

La prueba `test/e2e/datos-sensibles-barrido.e2e-spec.ts` recorre cada ruta GET que el registro de roles (`route-roles.golden.json`) le permite a cada rol sin lectura, más las altas y ediciones que devuelven fichas, y falla si aparece un documento o una cuenta fuera de la tabla siguiente; también falla si una ruta GET no responde 2xx al Admin y no está en su lista congelada de rutas que no alcanza, con su motivo.

### Quién ve qué dato sensible y por qué

La política por defecto deja leer todo a todos los roles del personal, salvo los archivos de los documentos de las personas (`persons.files`), que abren solo el Admin y el Gerente; la tabla describe lo que pasa cuando una inmobiliaria restringe `persons.document` (DNI y CUIT) o `persons.bankAccounts` (banco, CBU, alias y cuentas). Admin siempre lee todo.

| Dato y dónde sale | Quién lo alcanza | Criterio |
|---|---|---|
| Ficha, listado y selectores de personas, proveedores e interesados; partes, locadores y garantes del contrato; liquidación, rendición y estado de cuenta (JSON); poderes, titularidades, proveedores de un ticket | los roles de cada ruta | sale solo a los roles que la política deja leer; para el resto, en `null` (enmascarado por defecto). |
| Exportación de personas (CSV y Excel) | Admin, Gerente, Ventas | igual que la pantalla: las columnas de CUIT y de cuenta bancaria que el rol no lee se quitan del archivo (no quedan vacías) y el archivo lo dice, sin ningún valor: al pie del CSV en una línea de comentario `# Realfy: …` que el importador saltea (el archivo se reimporta sin una fila de más), o en la hoja «Información» del Excel; si todo lo que exporta fuera sensible, 403 `READ_FORBIDDEN`. La pantalla avisa antes de descargar. |
| Variables de la vista previa del documento de un contrato (`GET /contracts/:id/template-variables`) | Admin, Gerente, Ventas | es una pantalla: se arman sin los documentos ni las cuentas que el rol no lee. |
| Documento generado del contrato o del boleto (`POST /contracts/:id/generate-document`, PDF o Word) | Admin, Gerente, Ventas | **legítimo por diseño**: es el instrumento que firman las partes y lleva su CUIT y su DNI aunque el rol no los lea en pantalla. Lo valida el responsable de producto. |
| PDF del estado de cuenta del locador (`GET /owner-statements/:id/pdf`) | Admin, Gerente, Lectura, Liquidaciones (con `renditions`) | el que descarga el personal lleva el CUIT o el DNI del locador solo si su rol lee documentos; el que se adjunta al mensaje para el propio locador lo lleva siempre. |
| CUIT (o DNI de un consumidor final) del receptor y CUIT del emisor en todo lo fiscal, de lectura y de escritura: comprobantes (`/invoices`, `/invoices/:id`, `/invoices/:id/pdf`, emisión, nota de crédito, anulación), emisores y puntos de venta (`/invoices/issuers…`, `/invoices/pdv/:id`), intentos de emisión, Libro IVA y su descarga, panel fiscal (`/dashboard/fiscal`) y facturación por cuenta del locador (`/persons/:id/invoicing-settings`, `/persons/:id/invoicing-issuer`, `/payments/:id/invoices`, `/owner-statements/:id/invoices`, `/invoices/pending`) | los roles de cada ruta **y** el recurso `invoices` (`@ReadResource('invoices')`) | **legítimo por diseño**: son datos fiscales del comprobante, impresos en él y en el Libro IVA que se presenta a ARCA; quién los ve lo decide `invoices`, no `persons.document`. Se envían a ARCA al emitir. Sin `invoices`, esas rutas responden 403. |
| Estado de la facturación (`GET /invoices/environment`) | Admin, Gerente, Liquidaciones, Ventas, Soporte, Lectura (los roles de consulta de facturas) | **excepción por diseño: responde también a un rol al que la política le quitó `invoices`.** No lleva `@ReadResource`, porque no trae datos de ninguna persona ni del certificado: solo `simulated`, `hasCertificate`, `isProduction` y `keyReadable` (cuatro indicadores de la inmobiliaria), que la pantalla usa para avisar que se factura en modo simulado. Todo lo demás de `/invoices` sí exige `invoices`. |
| CUIT de la inmobiliaria (`/tenants/me` y su configuración) | todos | **legítimo por diseño**: es el de la inmobiliaria, no el de una persona; figura en todos sus documentos. |
| Cuenta del locador para pagarle (rendiciones, cuenta corriente, pago al locador) | quien lee `persons.bankAccounts` | la cuenta elegida del locador sale entera solo a quien lee cuentas (`/persons/:id/bank-accounts` responde 403 al resto); el pago se registra igual con el id de la cuenta. La pantalla del contrato la muestra como «Oculta por la política de lectura de tu rol». |
| Cambios de la auditoría (`GET /audit-logs`) | Admin, Gerente (con `audit`) | lo guardado queda completo y se enmascara al leerlo según el rol de quien consulta. |
| Hallazgos de calidad de datos con DNI, CUIT o CBU repetidos | Admin, Gerente | el valor repetido se quita del hallazgo para el rol que no lo lee (ver «Calidad de datos»). |
| Filas de un lote de importación (`GET /import/batches/:id/rows` y su CSV) | Admin | correcto: solo Admin, que siempre lee todo. Los rechazos del importador repiten lo que trajo el archivo, no datos de otra persona. |
| Archivos del almacén (`GET /files/:id` y `/files/:id/meta`; los documentos de persona ya cargados todavía no están en él) | los documentos (DNI, recibos, garantías): quien lee `persons.files`; las fotos de reclamos y de propiedades: todo el personal; el Libro IVA y las boletas: los roles de facturación | quien no abre un documento ve su tipo, fecha y tamaño, sin el nombre original (que el enmascarado por defecto también tapa); cada apertura y cada rechazo quedan registrados (ver «Archivos privados»). |
| Portal del inquilino | la persona del portal | ve sus contratos, liquidaciones y tickets; nunca documentos ni cuentas de otras personas. |
| Micrositio público | cualquiera | ningún documento ni cuenta. |
| Mensajes y adjuntos | la persona destinataria | las plantillas no interpolan documentos ni cuentas; los adjuntos (recibo, estado de cuenta, comprobante) son documentos de la propia destinataria. |

**Qué depende de leer estos datos (para quien decida la política).** Restringir `persons.document` o `persons.bankAccounts` a un rol tiene estas consecuencias:

| Rol sin lectura | Qué deja de poder hacer o de ver |
|---|---|
| Liquidaciones sin `persons.bankAccounts` | No ve el CBU, alias ni banco del locador (contratos, rendiciones, cuenta corriente: `/persons/:id/bank-accounts` le responde 403) ni los de un proveedor: registra el pago al locador con el id de la cuenta, pero no tiene a qué cuenta transferir. |
| Liquidaciones sin `persons.document` | Emitir una factura a un inquilino o un locador le pide un CUIT que en la ficha no ve (si conserva `invoices`, lo ve en los comprobantes y emisores); el estado de cuenta del locador sale sin su CUIT en pantalla y en el PDF. |
| Ventas sin `persons.document` | Carga DNI y CUIT a ciegas (un dato vacío al editar no borra el guardado); la vista previa del contrato sale sin documentos, pero el documento generado los trae (excepción por diseño); no puede dar de alta como proveedor a alguien que ya existe ni sabe quién tiene un CUIT repetido; la exportación sale sin CUIT. |
| Ventas sin `persons.bankAccounts` | La exportación sale sin banco, CBU ni alias; no ve las cuentas de las personas que carga. |
| Soporte sin `persons.bankAccounts` | Pierde los datos de cuenta de los proveedores de los tickets. |
| Lectura | Pierde CUIT y CBU en todos los listados; sigue viendo los de los comprobantes mientras conserve `invoices`. |
| Gerente | Si se le restringe (Admin no se puede), pierde además los valores repetidos de calidad de datos y el nombre de la otra persona en los conflictos de una restauración. |

**Recomendación:** restringir `invoices` junto con `persons.document`. Si no, los comprobantes, los emisores y el Libro IVA siguen mostrando el CUIT o el DNI de inquilinos y locadores a ese rol. El valor por defecto de la política (todos los roles leen todo) no cambia con esta tabla: cambiarlo es una decisión aparte, que conviene tomar junto con estas tres: `persons.bankAccounts` para Liquidaciones, `persons.document` para Ventas e `invoices` restringido en paralelo.

## Propiedades

`POST` y `PATCH /properties` aceptan `cadastralId`, `parentPropertyId` (el edificio que contiene la unidad) y `externalRef`. El padre debe ser de la misma inmobiliaria (404 `PARENT_PROPERTY_NOT_FOUND`), no puede ser la propia propiedad (400 `PROPERTY_SELF_PARENT`) ni quedar dentro de una de sus unidades (400 `PROPERTY_PARENT_CYCLE`). Una `externalRef` ya usada en la inmobiliaria responde 409 `EXTERNAL_REF_TAKEN`; si la usa una propiedad eliminada, 409 `PROPERTY_EXTERNAL_REF_BELONGS_TO_DELETED` con `propertyId` (la referencia sigue siendo única entre lo eliminado: no se carga un duplicado).

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/properties` | Listado paginado y filtrable (también por `externalRef` y `parentPropertyId`). | Autenticado |
| GET | `/properties/:id` | Detalle con operaciones, media y personas vinculadas. | Autenticado |
| POST | `/properties` | Alta. El precio (y el de una operación o el valor de una tasación) no puede pasar de 9.999.999.999.999,99 (13 enteros y 2 decimales, la columna). Rechaza con 400 `INTEGER_REQUIRED` (ambientes, dormitorios, baños, cocheras, antigüedad con decimales) y `MUST_BE_POSITIVE` (superficie o precio en cero o negativos), con el `field`. Acepta `initialOperation` (`operationType`, `state`, `price`, `currency`): la propiedad, su primer precio y la operación se crean en una sola transacción, así que un fallo no deja una propiedad a medias. El estado inicial solo puede ser `Borrador` (por defecto) o `Disponible`; cualquier otro responde 400. | Admin, Gerente, Ventas |
| PATCH | `/properties/:id` | Edición. Un campo ausente no se toca; `null` vacía los opcionales (`description`, dirección, `zipCode`, coordenadas, `cadastralId`, `parentPropertyId`, superficie, ambientes, dormitorios, baños, cocheras, antigüedad, orientación y `price`) y `amenities: []` quita todas las comodidades. `title`, `type`, `country` y `currency` no se vacían (400). Vaciar el precio no agrega un renglón al historial de precios. | Admin, Gerente, Ventas |
| DELETE | `/properties/:id` | Baja. Responde 409 `PROPERTY_HAS_ACTIVE_CONTRACTS` si tiene contratos abiertos (Activo, en Borrador, Vencido sin cerrar o Rescindido pendiente de entrega). | Admin, Gerente |
| POST | `/properties/:id/restore` | Restaura una propiedad eliminada (ver «Restauración» en Personas). Vuelve con sus fotos, titulares y servicios, y sus operaciones en el estado que tenían; **no se republica sola**: sus avisos `Publicado` (micrositio y portales) pasan a `Pausado`. Responde `{ propertyId, listingsPaused: [{ id, portal, operationType }], operations: [{ operationType, state }], parentDeleted, property }`; con el edificio todavía eliminado se restaura igual (`parentDeleted: true`). 409 `PROPERTY_NOT_DELETED` si no está eliminada; 409 `PROPERTY_RESTORE_CONFLICT` (`field: "externalRef"`, `conflictingProperty`) si otra propiedad viva ya usa su referencia. | Admin, Gerente |
| GET | `/properties/:id/ownerships` | Titulares de la propiedad. | Autenticado |
| POST | `/properties/:id/ownerships` | Registra un titular (`personId`; `sharePct`, `title`, `since`, `until` opcionales). No se exige que los porcentajes sumen 100. Le agrega a la persona el rol `Propietario`. | Admin, Gerente, Ventas |
| DELETE | `/properties/:id/ownerships/:ownershipId` | Quita un titular. 404 `OWNERSHIP_NOT_FOUND`. | Admin, Gerente, Ventas |
| POST | `/properties/:id/operations` | Agrega una operación de alquiler, alquiler temporario o venta (`{ operationType, state?, price?, currency? }`). Nace en `Borrador` o en `Disponible` (`state`); los demás estados los fijan un contrato, una reserva o una venta, y pedirlos responde 400. `price` es un importe como el resto de la API: texto decimal con punto, hasta 13 enteros y 2 decimales y mayor que cero (`"150000.50"`). Un número JSON se sigue aceptando si su texto cabe en esa forma (`800`, `1234.5`), como lo mandaban los clientes de antes; con más decimales (`150000.555`), uno que no se escribe exacto (`0.1 + 0.2`), con coma o con separador de miles, 400 `VALIDATION_ERROR`. La operación inicial del alta de propiedad (`initialOperation`) usa el mismo esquema; la web no manda el precio de la operación. | Admin, Gerente, Ventas |
| PATCH | `/properties/:id/operations/:opId/state` | Transiciona el estado de la operación. Cuerpo `{ "toState": "Disponible" }` (el id de la operación va en la ruta); una transición que la máquina de estados de ese tipo no permite responde 400 `INVALID_TRANSITION` con las `validTransitions`. Después de la máquina, los contratos y las ventas mandan (409): salir de `Alquilado` (contrato de alquiler) u `Ocupado` (alquiler temporario) con ese contrato activo (`STATE_HELD_BY_ACTIVE_CONTRACT`), entrar a esos estados sin el contrato activo (`STATE_NEEDS_ACTIVE_CONTRACT`), pasar a `Vendido` sin una venta escriturada (`STATE_NEEDS_CLOSED_SALE`) y archivar con un contrato activo **que ocupe esa operación** (`ARCHIVE_WITH_ACTIVE_CONTRACT`; la venta de una propiedad alquilada sí se archiva). La escritura es condicional: si otro pedido movió la operación mientras tanto, 409 `OPERATION_STATE_CHANGED`. Activar y liberar un contrato bloquean la misma fila de la propiedad. Cada cambio se audita (estado de antes y de después). | Admin, Gerente, Ventas |
| POST | `/properties/:id/media` | Sube una imagen. Multipart, campo `file`, hasta 10 MB, solo imágenes. La primera de la propiedad queda como portada (`isPrimary`). Subir, borrar y reordenar se turnan con un bloqueo por propiedad: la posición es el máximo más uno y la portada es siempre la primera y es única. | Admin, Gerente, Ventas |
| DELETE | `/properties/:id/media/:mediaId` | Borra una imagen. Si era la portada, la siguiente de la galería pasa a serlo. Se borra primero de la base (queda una fila de auditoría con la foto) y después del almacenamiento. | Admin, Gerente, Ventas |
| PATCH | `/properties/:id/media/reorder` | Reordena la galería: `mediaIds` en el orden pedido. La primera pasa a ser la portada (`isPrimary`); las que el pedido no nombra quedan al final y las que no son de la propiedad se ignoran. Devuelve la galería ordenada. | Admin, Gerente, Ventas |

### Tasaciones

Cuelgan de la propiedad.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/properties/:propertyId/valuations` | Historial de tasaciones. | Autenticado |
| GET | `/properties/:propertyId/valuations/comparables` | Comparables de la propia cartera por ciudad, tipo y ambientes. | Autenticado |
| GET | `/properties/:propertyId/valuations/:valuationId` | Detalle. | Autenticado |
| POST | `/properties/:propertyId/valuations` | Alta. | Admin, Gerente, Ventas |
| PATCH | `/properties/:propertyId/valuations/:valuationId` | Edición. | Admin, Gerente, Ventas |
| DELETE | `/properties/:propertyId/valuations/:valuationId` | Baja. | Admin, Gerente |

## Personas

`POST` y `PATCH /persons` aceptan además `personType` (`Fisica` o `Juridica`), `dni`, `address`, `maritalStatus`, `nationality`, `payoutMethod` (`Transferencia`, `Efectivo` o `Custodia`) y `externalRef`, todos opcionales. Los campos planos `bankName`, `cbu` y `bankAlias` se aceptan como atajo **solo en `POST /persons`** (y `POST /providers`) y se guardan como la cuenta predeterminada en pesos; en `PATCH /persons/:id` y `PATCH /providers/:id` se rechazan (400 `BANK_FIELDS_NOT_ON_UPDATE`) para que un guardado de la ficha no cree, duplique ni pise una cuenta. Las respuestas ya no los devuelven, traen `bankAccounts`. `GET /persons` filtra por `externalRef` y `personType`. El CUIT y la `externalRef` son únicos por inmobiliaria también entre lo eliminado: el alta (o el cambio) con el de una persona eliminada responde 409 `PERSON_CUIT_BELONGS_TO_DELETED` o `PERSON_EXTERNAL_REF_BELONGS_TO_DELETED`, con su `personId`, en lugar de crear un duplicado.

**CUIT en una sola forma.** `POST` y `PATCH /persons`, `POST` y `PATCH /providers` y las importaciones validan el CUIT o CUIL con su dígito verificador y lo guardan como `XX-XXXXXXXX-X`, escrito como se lo escriba (con o sin guiones); un valor vacío queda en `null`. Si otra persona viva de la inmobiliaria ya tiene ese número, la respuesta es 409 `PERSON_CUIT_EXISTS` con el `personId` de la que lo tiene (sin el `personId` para un rol que la política de lectura no deja leer documentos: el aviso le pide que lo consulte con un Admin o un Gerente); si la que lo tiene está eliminada, 409 `PERSON_CUIT_BELONGS_TO_DELETED` con su `personId` (el CUIT sigue siendo único entre lo eliminado: se restaura en lugar de cargar un duplicado); la comparación es sobre los 11 dígitos, así que también alcanza a las fichas anteriores que lo guardaron sin normalizar. Esas fichas se normalizan en un cambio aparte. Al editar, el control corre solo si los dígitos del CUIT cambian: una ficha con un CUIT repetido de antes se puede seguir editando (su CUIT guardado no se reescribe). Las importaciones informan el repetido por fila (`cuit` en el CSV antiguo, `DUPLICATE_KEY` en el lote). Solo se escriben las columnas propias de la persona: ningún campo ajeno ni relación anidada llega a la base.

**Eliminación lógica y listados.** Personas, propiedades, interesados y proveedores se eliminan con `DELETE` en forma lógica (ADR-0020): el registro no se borra, queda con `deletedAt` y `deletedById` (quién) y, mientras dure la transición, también con `isActive` en falso. Eliminar un proveedor es eliminar a su persona: el perfil no cambia. Eliminar una persona (o un proveedor) arrastra a sus interesados abiertos y vivos, que quedan eliminados con `deletedVia` = la persona; los convertidos y los perdidos son historia y siguen como estaban. Sus sesiones del portal se revocan y el portal deja de aceptarla al ingresar o renovar la sesión. Los interesados de una propiedad eliminada siguen vivos (el interés es de la persona); su `property` trae `deletedAt` para marcarla. Los listados (`GET /persons`, `/properties`, `/leads`, `/providers`) aceptan `deleted`: `exclude` (por defecto, solo lo vigente), `include` (lo vigente y lo eliminado, para los selectores de históricos como los reportes; lo puede pedir cualquiera con lectura) y `only` (solo lo eliminado; 403 `DELETED_VIEW_FORBIDDEN` salvo para los roles que pueden eliminar: Admin y Gerente, y además Ventas en `/leads`). Con `include` u `only`, cada fila trae `deletedBy: { id, name }` (o `null`). En `/providers`, `isActive` sigue refiriéndose al perfil (pausado o activo) y una persona eliminada no se lista salvo con `deleted`. `GET /:id` devuelve también un registro eliminado, con `deletedAt` y `deletedBy`, porque los históricos enlazan a él, y lo mismo sus lecturas anidadas (cuentas, poderes, puntaje, consentimiento y documentos de una persona; interacciones y visitas de un interesado; titulares, tasaciones, llaves y avisos de una propiedad). Modificarlo o sumarle algo (editarlo, una cuenta, un rol, una invitación al portal, un puntaje, una interacción, una visita, una operación, una foto) responde 409 `PERSON_INACTIVE`, `PROPERTY_INACTIVE` o `LEAD_INACTIVE`. Las fichas históricas (contrato, liquidación, honorario, reclamo, venta) siguen mostrando a la persona o propiedad eliminada e incluyen su `deletedAt` para marcarla.

**Restauración.** `POST /persons/:id/restore`, `/properties/:id/restore`, `/leads/:id/restore` y `/providers/:id/restore` (sin cuerpo) devuelven a la vida un registro eliminado. Solo se restauran estas cuatro entidades: contratos, liquidaciones, cobros, recibos, comprobantes y movimientos de caja no se eliminan, se anulan. Cada restauración va en una transacción que bloquea primero la misma fila que la baja (FOR UPDATE; el interesado bloquea antes a su persona con FOR SHARE, el orden de la baja de una persona), así que dos restauraciones o una baja y una restauración simultáneas se turnan: la segunda restauración ve el registro vivo y responde 409 `PERSON_NOT_DELETED`, `PROPERTY_NOT_DELETED`, `LEAD_NOT_DELETED` o `PROVIDER_NOT_DELETED` (un doble clic nunca es un 500 ni restaura dos veces). Otra inmobiliaria: 404. Pone `deletedAt` y `deletedById` en `null` y, por la escritura doble, `isActive` en verdadero; deja una fila de auditoría `UPDATE` con `operation: "<entidad>.restore"`, el antes y el después de la marca de eliminación y sin datos de la persona (ni documento, ni contacto, ni cuentas), y una más por cada parte que vuelve con ella (el perfil de proveedor y cada aviso que pasa a Pausado, `operation: "<entidad>.restore-cascade"`), como la baja. La respuesta trae el resumen y la ficha al día, con el mismo enmascarado que `GET /persons/:id`: a un rol al que la política de lectura le oculta los documentos o las cuentas no le llegan DNI, CUIT ni CBU. `GET /leads`, `GET /leads/:id`, `GET /providers` y `GET /providers/:id` enmascaran igual.

Vuelve exactamente lo que cayó con el registro, y nada más:

| Se restaura | Vuelve con él | No vuelve (y por qué) |
|---|---|---|
| Persona | Su perfil de proveedor si su `deletedAt` es el de la persona (cayó con ella), con su pausa como estaba; sus interesados con `deletedVia` = la persona | Un perfil dado de baja antes (dejó de ser proveedor con otra fecha); los interesados eliminados por separado (`leadsNotRestored` con `reason: "deleted-separately"`); el acceso al portal: la credencial sigue inactiva y las invitaciones vencidas no reviven (`portalAccess: "needs-invite"`; una invitación nueva funciona) |
| Propiedad | Fotos, titulares, servicios y operaciones en el estado que tenían (la baja no los toca) | La publicación: los avisos publicados quedan pausados |
| Interesado | Su etapa; si la etapa ya no existe, la por defecto del embudo (`stageChanged`) | Con la persona eliminada no se restaura: 409 `LEAD_PERSON_DELETED` (`personId`, `person`); se restaura a la persona, que trae a sus interesados arrastrados. Con el embudo inexistente, 409 `LEAD_PIPELINE_DELETED`. Si una unión lo mueve a otra persona mientras se restaura, se bloquea a la nueva y se vuelve a mirar una vez; si cambia otra vez, 409 `LEAD_CHANGED` |
| Proveedor | Si la persona está eliminada y conserva el rol `Proveedor`, la persona con todo lo de arriba más su perfil, aunque se hubiera dado de baja antes; si la persona vive (solo se llega por la API), su perfil y el rol (`roleRestored: true`) | La pausa: pausado vuelve pausado (`profilePaused: true`) y no recibe tickets hasta que alguien lo reactive. A quien dejó de ser proveedor antes de eliminarse (se le quitó el rol) no se le devuelve ni el perfil ni el rol: 404 `PROVIDER_NOT_FOUND`, se restaura desde Personas |

`POST /persons/:id/restore` responde `{ personId, leadsRestored: [{ id }], leadsNotRestored: [{ id, reason }], providerProfileRestored, providerProfilePaused, portalAccess, dniTwin, person }`. `providerProfileRestored` es verdadero solo si el perfil volvió y la persona tiene el rol `Proveedor` (un perfil sin el rol vuelve como estaba antes de la baja, pero la persona no vuelve como proveedor). Una persona unida con otra no se restaura: 409 `PERSON_MERGED` con `mergedIntoId` y `mergedInto: { id, name }`; la vista de eliminados y la ficha traen ese `mergedInto`. Lo mismo una unida antes de que existiera `mergedIntoId`, si su nota tiene la línea exacta que deja la unión («Unida con Apellido, Nombre (id) el aaaa-mm-dd»); una nota libre que solo menciona una unión no alcanza.

Si otra persona viva ya usa su CUIT (comparado por dígitos; por ejemplo, una ficha cargada antes de que el alta mirara lo eliminado, o escrita de otra forma), no se restaura nada: 409 `PERSON_RESTORE_CONFLICT` con `field: "cuit"` y `conflictingPerson: { id, name }`. La unión no acepta a una persona eliminada, así que el camino es: si son personas distintas, corregir el CUIT que esté mal; si es la misma, quitarle el CUIT a la viva (`PATCH /persons/:id` con `cuit: null`), restaurar y unir las dos (`POST /data-quality/persons/merge`, conservando la restaurada). El DNI no es único (el alta permite dos vivas con el mismo), así que un DNI repetido no impide restaurar: se informa en `dniTwin: { id, name }` para revisar si son la misma y unirlas; un DNI de menos de seis dígitos (de relleno) no se compara.

Concurrencia: la restauración bloquea la fila de la persona y después toma un bloqueo de aviso de la transacción por inmobiliaria y dígitos del CUIT (`pg_advisory_xact_lock(20261130, hashtext(tenantId || ':cuit:' || dígitos))`, la forma de dos claves con una primera clave propia de este uso: la caja y la emisión usan la forma de una clave, que Postgres guarda aparte) antes de buscar otra viva con él. Dos restauraciones simultáneas de dos fichas eliminadas con el mismo CUIT escrito distinto se turnan y la segunda responde `PERSON_RESTORE_CONFLICT`. El alta y el cambio de CUIT no toman ese bloqueo: comparan contra todas las fichas, también las eliminadas, así que siempre encuentran a la que se restaura (está viva o eliminada, nunca falta), y dos altas simultáneas escriben el CUIT en la forma única, que el índice `(tenantId, cuit)` no deja repetir. Una unión que corre a la vez rechaza a la persona mientras está eliminada (`MERGE_CONFLICT`). Una violación de un índice único al restaurar (no debería pasar) responde 409 `RESTORE_CONFLICT`.

**Un rol sin lectura de documentos** (la política de lectura de la inmobiliaria no le da `persons.document`) recibe el DNI y el CUIT enmascarados (en `null`) en las fichas y los listados de personas, proveedores e interesados y en las restauraciones, y además:
- **No puede borrarlos a ciegas.** En `PATCH /persons/:id` y `PATCH /providers/:id`, un `dni` o `cuit` vacío o `null` que manda ese rol se ignora y el dato guardado se conserva: es el hueco del enmascarado, no una decisión de borrarlo. Sí puede escribir un valor nuevo no vacío, como antes. Un rol con lectura los borra con `null`, como siempre. Los datos bancarios (`bankName`, `cbu`, `bankAlias`) no se editan por esas rutas (400 `BANK_FIELDS_NOT_ON_UPDATE`), así que tampoco se pueden borrar por ahí.
- **No puede buscar por ellos.** `GET /persons?search=` (que usan también los selectores de personas) busca para ese rol por nombre, apellido, correo y teléfono, pero no por DNI ni CUIT, también con `deleted=include`: buscar un documento no le sirve para confirmar de quién es. Quien sí puede leerlos busca el CUIT y el DNI por sus dígitos: con o sin guiones, puntos o espacios, completos o en parte, y sin importar si el dato está guardado en la forma única (`XX-XXXXXXXX-X`) o solo con dígitos (un CUIT de antes de esa forma), o un DNI con o sin los puntos de los miles. Lo escrito se compara contra esas formas guardadas (un CUIT completo, por igualdad con sus dos formas; un fragmento, con cada forma en que puede aparecer), sin quitar los separadores fila por fila. Los listados de proveedores, interesados y locadores ya buscaban solo por nombre.
- **En Calidad de datos** ve los hallazgos de DNI o CUIT repetidos (y de CBU repetido, sin lectura de cuentas) con las personas que se repiten, pero sin el número (`details.value` no viene y el `id` del hallazgo no lo lleva).
- **El 409 del alta** con el CUIT o el DNI de una persona eliminada no le trae el `personId` (ver abajo).
- La web no le deja guardar la edición de una persona o un proveedor hasta saber qué puede leer, y no manda vacíos los documentos ocultos.

**DNI de una persona eliminada.** El alta (y el cambio de DNI) de una persona o un proveedor con el DNI de una persona eliminada, comparado por dígitos (seis o más), responde 409 `PERSON_DNI_BELONGS_TO_DELETED` con su `personId`, para restaurarla en lugar de cargar otra ficha; las importaciones lo informan por fila, en el alta y en la actualización de una fila del lote (`DUPLICATE_KEY` en `dni` o `cuit`, con un mensaje en español que trae el id de la eliminada; `dni` en el CSV). A un rol que no puede leer documentos según la política de lectura, el 409 `PERSON_CUIT_BELONGS_TO_DELETED` o `PERSON_DNI_BELONGS_TO_DELETED` no le trae el `personId`: solo le dice que se lo pida a un Admin o a un Gerente. El DNI no es único entre personas vivas: si una viva ya lo tiene, el alta sigue como antes. Las personas unidas con otra no cuentan.

**Coherencia al arrancar.** Mientras dure la escritura doble, la API revisa al arrancar las filas con `isActive = false` y sin `deletedAt` (las que deja una versión anterior si se vuelve a ella) y las marca eliminadas con `deletedAt = updatedAt`, junto con los interesados abiertos de una persona eliminada; deja en el registro solo los conteos (ver `despliegue.md`).

**Parámetro anterior (obsoleto).** Durante una versión, en `/persons`, `/properties` y `/leads` se acepta todavía `isActive`: `isActive=all` equivale a `deleted=include`, `isActive=false` a `deleted=only` e `isActive=true` al valor por defecto. Si vienen los dos, manda `deleted`. Se retira junto con la columna `isActive`.

Lo eliminado no se usa en un vínculo nuevo: crear o editar un contrato, un locador, una venta, un ticket, un interesado, un cargo directo a una propiedad, una titularidad, un servicio, un poder, una seña, un tenedor de depósito, un juego de llaves o su entrega, una custodia, un emisor delegado, un presupuesto o un proveedor de reclamo, un vínculo de una conversación o un mensaje con una persona o propiedad eliminada responde 409 `PERSON_INACTIVE` o `PROPERTY_INACTIVE` (no 404); una fila de importación que la referencie en un vínculo nuevo falla con `REFERENCE_INACTIVE` (el reenvío de un contrato o una propiedad ya cargados puede seguir nombrando a la persona o propiedad eliminada que ya tenía en el mismo papel; la fila de un locador ya cerrada no cuenta). La renovación y la prórroga de palabra de un contrato vencido lo verifican sobre la propiedad, las partes y los locadores y cobradores vigentes desde hoy (un locador que ya salió y se eliminó no las bloquea), y un garante que reafirma una renovación tiene que estar vivo. Un reclamo nuevo del portal sobre una propiedad eliminada responde 409 `PROPERTY_INACTIVE`. En `PUT /contracts/:id/lessors`, una fila existente cuyo `personId` o `payeePersonId` cambia se valida como vínculo nuevo; lo mismo el cobrador que cambia en `PATCH /contracts/:id/lessors/:lessorId`. En cambio, lo que ya existe sigue operándose aunque su persona o su propiedad se hayan eliminado después: un reemplazo de conjunto (locadores de un contrato, partes de una venta) valida solo las filas nuevas; un cargo sobre un contrato existente o la imputación de una reparación, un honorario de las partes del contrato o de la venta, el depósito que conserva su tenedor, una compensación, un movimiento de caja con contraparte, la cuenta corriente del locador (lectura, saldo inicial y pago), la liquidación, el cobro, el estado de cuenta y los documentos (como la adenda de una renovación) se aceptan y muestran a la parte eliminada con `deletedAt`. En `GET /owners/balances` la fila de un locador eliminado con saldo o movimientos lleva su nombre y `deletedAt`; las filas en cero de un locador eliminado no se listan. Las altas de leads, públicas o internas, sin `personId` no se enganchan a una persona eliminada con el mismo mail o teléfono: se crea una nueva.

A una persona eliminada no se le escribe: los envíos automáticos la saltean y siguen con el resto. La cobranza registra una acción «sin contacto» para esa persona (una por día) y continúa con los demás inquilinos y con su curso; el mail de una liquidación enviada no se encola si el inquilino está eliminado. Un envío manual a una persona eliminada responde 409 `PERSON_INACTIVE`, y el despacho cancela (`Cancelled`, motivo `PERSON_DELETED`) el mensaje pendiente de una persona eliminada después de encolarlo. De un locador eliminado, `PUT /persons/:id/invoicing-settings` solo apaga o achica la facturación (pasar a `Manual`, facturar lo mismo o menos, mismo IVA); encenderla o ampliarla responde 409 `LESSOR_DELETED_INVOICING_OFF_ONLY`.

La baja de una persona (o de un proveedor) responde 409 `PERSON_HAS_OPEN_CONTRACTS` si es parte o cobradora vigente de un contrato abierto: Activo, en Borrador, Vencido sin cerrar (sigue activo o sin fecha de cierre) o Rescindido pendiente de entrega; un contrato cerrado (Vencido con la entrega, Rescindido con la entrega, Renovado o Archivado) no bloquea por sí solo y la persona sigue visible en él como eliminada (con `contracts: [{ id, status, property, startDate, endDate }]`), 409 `PERSON_HAS_OPEN_SALES` si es parte de una venta abierta, 409 `PERSON_HAS_UNPAID_LIQUIDACIONES` si tiene liquidaciones Enviadas o Vencidas como inquilina (aunque el contrato esté cerrado), 409 `PERSON_HAS_BALANCE` con saldo distinto de cero en su cuenta corriente o en una custodia, 409 `PERSON_HOLDS_DEPOSIT` si tiene en su poder un depósito con dinero recibido (`Parcial` o `Cobrado`), 409 `PERSON_HAS_PENDING_DEPOSIT` si es inquilina de un contrato con el depósito sin devolver (`Parcial` o `Cobrado`), 409 `PERSON_HOLDS_KEYS` si tiene un juego de llaves, 409 `PROVIDER_HAS_OPEN_WORK` con tickets abiertos o presupuestos pendientes, 409 `PERSON_HAS_AUTO_INVOICING` si es un emisor fiscal activo con la facturación automática encendida y 409 `PERSON_HAS_ACTIVE_POWERS` si es apoderada en un poder vigente. La de una propiedad responde 409 `PROPERTY_HAS_ACTIVE_CONTRACTS` (mismos estados, con `contracts`), 409 `PROPERTY_HAS_OPEN_SALES`, 409 `PROPERTY_HAS_OPEN_TICKETS` (tickets abiertos) o 409 `PROPERTY_KEYS_OUT` (llaves fuera de la oficina). Cada 409 trae `items: [{ entity, id, label, href }]`, con el enlace de la pantalla donde se resuelve. La comprobación y la baja van en la misma transacción, que empieza bloqueando la fila (FOR UPDATE); los controles de un vínculo nuevo que corren dentro de una transacción leen esas filas con FOR SHARE, así que una baja y un vínculo simultáneos nunca quedan los dos. Estos bloqueos rigen para las bajas nuevas: la migración y la reparación al arrancar convierten lo histórico tal cual. Al completarse la baja de una propiedad sus servicios conservan su estado, pero dejan de procesarse (descarga y recepción de boletas, recordatorios, panel y planilla del mes). Un contrato en Borrador se descarta con `PATCH /contracts/:id` `{ "status": "Archivado" }`. Cualquier violación de clave foránea que no tenga un chequeo propio responde 409 `FOREIGN_KEY_CONFLICT`.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/persons` | Listado paginado y filtrable. | Autenticado |
| GET | `/persons/:id` | Detalle con roles, documentos, cuentas bancarias e historial. | Autenticado |
| POST | `/persons` | Alta. | Admin, Gerente, Ventas |
| PATCH | `/persons/:id` | Edición. Un campo ausente no se toca y `null` vacía los opcionales (correo, teléfonos, CUIT, condición fiscal, datos de la parte y notas). No acepta `bankName`, `cbu` ni `bankAlias`: responde 400 `BANK_FIELDS_NOT_ON_UPDATE`; las cuentas se editan en `/persons/:id/bank-accounts`. | Admin, Gerente, Ventas |
| POST | `/persons/:id/restore` | Restaura una persona eliminada con su perfil de proveedor y sus interesados arrastrados; el portal hay que volver a invitarlo (ver «Restauración»). | Admin, Gerente |
| DELETE | `/persons/:id` | Baja lógica. En la misma transacción caen con la persona sus interesados abiertos, su perfil de proveedor vivo (con la misma `deletedAt` y `deletedById`; la pausa `isActive` no cambia), su credencial del portal (`isActive = false`), sus sesiones (revocadas) y sus invitaciones pendientes (vencen). Restaurar a la persona no reactiva nada del portal: hay que volver a invitarla. Cada perfil, credencial o invitación que cae deja su registro de auditoría (`person-delete-cascade`, con el antes y el después y sin la clave ni el token), también cuando la baja viene de `DELETE /providers/:id`. | Admin, Gerente |
| POST | `/persons/:id/roles` | Asigna un rol (titular, inquilino, garante, proveedor, comprador, apoderado). Con rol `Propietario` y `propertyId` crea la titularidad de esa propiedad; `propertyId` de la asignación ya no se guarda. | Admin, Gerente, Ventas |
| DELETE | `/persons/:id/roles/:roleId` | Quita una asignación de rol. Para el rol `Proveedor` es la baja de proveedor (la de `DELETE /providers/:id`). Si es el único rol de la persona responde 409 `LAST_ROLE_USE_PERSON_REMOVAL` y no cambia nada (para eso se elimina a la persona o al proveedor). Un rol `Proveedor` sin perfil vivo se quita sin más y queda auditado. | Admin, Gerente, Ventas |
| POST | `/persons/:id/documents` | Sube un documento. Multipart, campo `file`. Cada documento trae `fileName`, `mimeType`, `url`, `sizeBytes` (puede ser `null`) y `uploadedAt`. | Admin, Gerente, Ventas |
| DELETE | `/persons/:id/documents/:docId` | Borra un documento. | Admin, Gerente, Ventas |
| GET | `/persons/:id/bank-accounts` | Cuentas bancarias de la persona, ordenadas por moneda y con la predeterminada primero. 404 `PERSON_NOT_FOUND` si la persona es de otra inmobiliaria. | Autenticado |
| POST | `/persons/:id/bank-accounts` | Alta de una cuenta (`currency` obligatoria; `bankName`, `cbu` de 22 dígitos, `alias`, `holder`, `isDefault`). La primera de cada moneda queda predeterminada; con `isDefault: true` reemplaza a la actual. | Admin, Gerente, Ventas |
| PATCH | `/persons/:id/bank-accounts/:accountId` | Edición (la moneda no cambia). `isDefault: true` intercambia la predeterminada; `isDefault: false` sobre la predeterminada responde 409 `BANK_ACCOUNT_DEFAULT_REQUIRED`. 404 `BANK_ACCOUNT_NOT_FOUND`. | Admin, Gerente, Ventas |
| DELETE | `/persons/:id/bank-accounts/:accountId` | Baja. Responde 409 `BANK_ACCOUNT_DEFAULT_REQUIRED` si es la predeterminada y quedan otras de la misma moneda. | Admin, Gerente, Ventas |
| GET | `/persons/:id/powers` | Poderes que otorgó la persona; con `?as=agent`, los que ejerce como apoderada. `?activeOn=` limita a los vigentes ese día. | Autenticado |
| POST | `/persons/:id/powers` | La persona otorga un poder: `agentId`, `scopes` (`Cobrar`, `Firmar`, `Administrar`), `signatureMode` (`Indistinta` o `Conjunta`), `contractId` o `propertyId` (sin ninguno es general), `validFrom`, `validTo`, `documentUrl`. Con firma conjunta, los apoderados del mismo alcance comparten `groupKey`. 400 `POWER_SELF` si se da poder a sí misma. Le agrega al apoderado el rol `Apoderado`. | Admin, Gerente, Ventas |
| PATCH | `/persons/:id/powers/:powerId` | Cambia alcances, firma, vigencia o documento. 404 `POWER_NOT_FOUND`; 409 `POWER_IN_USE` si dejaría sin poder de cobro a un cobrador en uso. | Admin, Gerente, Ventas |
| DELETE | `/persons/:id/powers/:powerId` | Revoca el poder (409 `POWER_IN_USE` si un locador lo usa para su cobrador). | Admin, Gerente, Ventas |
| POST | `/persons/:id/portal-invite` | Genera la invitación al portal del inquilino (vence a los 7 días). Las invitaciones pendientes anteriores de la persona vencen en ese momento: solo sirve la última. | Admin, Gerente |
| GET | `/persons/:id/portal-access` | `{ personId, hasAccess, isActive, lastLoginAt }`: si la persona tiene acceso al portal de inquilinos y si está activo (nada secreto). | Admin, Gerente |
| POST | `/persons/:id/portal-access/deactivate` | Desactiva el acceso de la persona al portal de inquilinos (nada se borra): no puede volver a ingresar y sus sesiones abiertas se revocan. Responde `{ personId, isActive: false, revokedSessions }`; repetirlo no cambia nada. 404 `PORTAL_ACCESS_NOT_FOUND` si no tiene acceso. Audita `portal-access-deactivate`. | Admin, Gerente |
| GET | `/persons/:id/consents` | Consentimiento de mensajes por canal (`Email`, `WhatsApp`): el último registro (`status` `OptIn`/`OptOut` o `null`, `source` `Manual`/`Inbound`/`Complaint`, `at`, `note`), la dirección actual de la persona en ese canal y el historial. 404 `PERSON_NOT_FOUND`. | Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte |
| PUT | `/persons/:id/consents` | Registra un alta o una baja: `{ channel, status, note? }`. Agrega un registro al historial con quién lo cargó y la dirección actual; vale el último (ver «Mensajería»). | Admin, Gerente, Ventas, Liquidaciones |

## Proveedores

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/providers` | Listado. | Autenticado |
| GET | `/providers/:id` | Detalle. | Autenticado |
| GET | `/providers/for-ticket/:ticketId` | Proveedores habilitados para ese ticket, según rubro y zona. | Admin, Gerente, Soporte |
| POST | `/providers` | Alta de la persona con el rol Proveedor y su perfil. El cuerpo lleva los datos de la persona con las mismas reglas que `POST /persons` (incluido el CUIT) más `rubros` y `coverageZones` (al menos uno cada uno) y `notes`, que es la nota del perfil. Un campo que no está en esa lista o una relación anidada (`roles`, `portalCredential`, `tenantId`, `id`…) responde 400 `VALIDATION_ERROR` y no escribe nada. Con el CUIT de una persona viva que no es proveedor (o cuyo perfil fue dado de baja) reutiliza la persona, le suma el rol y reactiva el perfil en lugar de duplicarla; si ya es proveedor vigente, 409 `PROVIDER_ALREADY_EXISTS`; con el de una persona eliminada, 409 `PERSON_CUIT_BELONGS_TO_DELETED`. Un rol al que la política de lectura no le deja leer documentos no reutiliza: devolverle la ficha de quien tiene el CUIT le confirmaría de quién es; recibe 409 `PERSON_CUIT_EXISTS` sin `personId` (o `PROVIDER_ALREADY_EXISTS` sin `providerId`), con el aviso de pedírselo a un Admin o a un Gerente. Asignar un ticket o un presupuesto exige un proveedor vigente: persona activa, con el rol, con el perfil sin pausar ni eliminar (404 `PROVIDER_NOT_FOUND`). | Admin, Gerente, Ventas |
| PATCH | `/providers/:id` | Edición de los datos de la persona y del perfil (`rubros`, `coverageZones`, `notes`, `isActive` del perfil: pausa o reanuda), con la misma validación y el mismo rechazo que el alta; `bankName`, `cbu` y `bankAlias` responden 400 `BANK_FIELDS_NOT_ON_UPDATE`. | Admin, Gerente, Ventas |
| POST | `/providers/:id/restore` | Restaura un proveedor: con la persona eliminada, la persona (con lo que cayó con ella) y su perfil; con la persona viva, el perfil y el rol `Proveedor`. Con la persona eliminada exige que conserve el rol `Proveedor` (si se le quitó antes de eliminarla, 404 `PROVIDER_NOT_FOUND`: se restaura desde Personas y no recupera perfil ni rol). Responde `{ personId, personRestored, profileRestored, profilePaused, roleRestored, provider }` más el resumen de la persona cuando la restaura; `roleRestored` es verdadero solo si la persona estaba viva sin el rol y se lo devolvió. 409 `PROVIDER_NOT_DELETED`, `PERSON_MERGED` o `PERSON_RESTORE_CONFLICT`; 404 `PROVIDER_NOT_FOUND` si la persona no tiene perfil. | Admin, Gerente |
| DELETE | `/providers/:id` | Baja de proveedor (la misma que quitar el rol `Proveedor` con `DELETE /persons/:id/roles/:roleId`). Si la persona solo es proveedor es la baja lógica de la persona, con sus bloqueos (`scope: "person"`); si tiene otros roles el perfil de proveedor recibe su propia marca de eliminación y deja de figurar como proveedor, sin los bloqueos por contratos, y la persona sigue activa (`scope: "profile"`). 409 `PROVIDER_HAS_OPEN_WORK` si tiene trabajos abiertos. Los controles van dentro de la transacción y queda auditada. | Admin, Gerente |

## Contratos

Tres controladores distintos aportan rutas bajo `/contracts`: el de contratos, el
de plantillas y el de comisiones.

**Altas y activaciones simultáneas.** Crear un contrato ya activo, activarlo, reactivar uno vencido (prórroga de palabra o renovación) y extender uno activo toman el bloqueo exclusivo de la fila de la propiedad al empezar la transacción (`lockRentalProperty`, un solo lugar), antes de cualquier lectura de esa propiedad y del control de superposición. Dos pedidos que se cruzan se turnan: uno se crea y el otro responde 400 `CONTRACT_NOT_ACTIVATABLE` con el problema `OVERLAPPING_CONTRACT`.

**Hasta cuándo ocupa la propiedad un contrato** (ADR-0023, `occupiedUntil` y `occupyingRentalsWhere` en `contract-end.ts`, una sola regla para crear activo, activar, reactivar, extender por PATCH, prorrogar, renovar, deshacer una entrega, la entrega tardía, el cargo por la ocupación posterior y el importador en lote): un `Activo`, hasta su fin efectivo; un `Rescindido` con la rescisión nueva y sin entrega, sin fin; uno entregado y un `Vencido`, hasta la posterior entre su fin real y su entrega; un borrador, un renovado, un archivado, un vencido sin fin real y un rescindido de antes sin fecha de rescisión, no la ocupan. Que uno termine el mismo día en que empieza el otro no es pisarse. El problema `OVERLAPPING_CONTRACT` trae en `endDate` hasta cuándo la ocupa el otro (la entrega, si es posterior a su fin real; el fin real, si sigue sin entrega). Un interbloqueo o el tiempo de espera de un bloqueo de la base nunca es un 500: cualquier ruta responde 409 `LOCK_CONFLICT` y se puede repetir el pedido.

`POST` y `PATCH /contracts` aceptan `externalRef` (único por inmobiliaria, 409 `EXTERNAL_REF_TAKEN`) y `GET /contracts` filtra por `externalRef`.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/contracts` | Listado filtrable. | Autenticado | `endDateFrom` y `endDateTo` filtran por el fin efectivo (el fin real o prórroga de palabra si lo hay, y si no el pactado): es el que cuenta el panel de inicio.
| GET | `/contracts/:id` | Detalle con partes (inquilino, garante), locadores, apoderados vigentes, garantías, ajustes y comisión, la rescisión (`terminationDate`, `terminationReason`), la entrega de las llaves (`deliveredAt`) y `settlementsAfterEnd`: los borradores o revisiones de meses posteriores al fin de un contrato cerrado (`{ id, period, status, total }`), que no se emiten y se anulan; quedan de rescisiones anteriores a que la rescisión fijara el fin real (en ellas el fin que se factura es el menor entre el fin real y el día del cierre en Buenos Aires: una prórroga de palabra que la rescisión anterior no tocaba no extiende la facturación). | Autenticado |
| POST | `/contracts` | Alta, en `Borrador` por defecto. Con `status: Activo` se crea ya activado y pasa por las mismas validaciones que `/activate`. Los locadores llegan en `lessors` (`personId`, `payoutPct`, `capacity`, `payeePersonId`, `bankAccountId`, `validFrom`, `validTo`); si se omiten, los `persons` con rol `Propietario` se reparten el 100 % en partes iguales. Un locador no necesita tener ya el rol de propietario: se le asigna. Inquilino y garante sí necesitan su rol (400 `INVALID_PERSON_ROLE`). `liquidationRules` (opcional: `prorationMode`, `midMonthAdjustmentMode`, `firstDueMode`, `fixedDiscountProration`, `lateAdjustmentBilling`, `upfrontBasis`, `upfrontThresholdFees`, entero de 0 a 24 o `null`, `repairPreauthLimitAmount` con `repairPreauthLimitCurrency` (el límite de reparaciones que la inmobiliaria resuelve sin consultar al locador, o `null`) y `lessorDirectOwes`, `TodoLoAjeno` o `SoloInmobiliaria` o `null`) pacta las convenciones de liquidación y el anticipo del contrato; lo omitido toma el valor por defecto de la inmobiliaria. | Admin, Gerente, Ventas |
| PATCH | `/contracts/:id` | Edición, bajo bloqueo de la fila del contrato (primer paso de la transacción) y con todo lo derivado en la misma transacción. Qué campo se corrige depende del estado, con una tabla única en el servidor: en `Borrador` `propertyId`, `contractType`, `startDate`, `endDate`, `rentAmount`, `rentCurrency`, `adjustmentType`, `adjustmentPeriod`, `customAdjustmentPct`, `liquidationRules`, `externalRef` y `notes`; en `Activo`, solo `endDate` y `notes`; en `Vencido`, `Rescindido` y `Renovado`, solo `notes` y el paso a `Archivado`; en `Archivado`, solo `notes`. Un campo que el estado no deja cambiar da 409 `CONTRACT_NOT_DRAFT` (con `fields`) y, si el contrato está cerrado, 409 `CONTRACT_CLOSED`; un valor igual al guardado no cuenta como cambio y el servidor escribe solo los campos que cambiaron. **El PATCH solo acepta el paso a `Archivado`** (desde los estados que la máquina permite, y deja el contrato inactivo, con fecha de cierre y sin cronograma pendiente): rescindir es `POST /contracts/:id/terminate` (409 `USE_TERMINATE`), pasar a `Activo` es `/activate` (400 `ACTIVATION_REQUIRED`), `Renovado` lo fija la renovación y `Vencido` no tiene cierre manual (409 `STATUS_CHANGE_NOT_ALLOWED`). `actualEndDate` no se carga por PATCH (400 `USE_DEDICATED_ENDPOINT`): la prórroga de palabra va solo por `/contracts/:id/oral-extension`. La modalidad de ajuste y las convenciones de un contrato en curso van por convenio. Acortar el fin pactado de un contrato activo no baja de hoy, del último período liquidado ni del último ajuste (409 `END_DATE_TOO_EARLY`, con `minimum`: para terminar antes se rescinde) y, con liquidaciones en borrador posteriores al fin nuevo, responde 409 `CONTRACT_HAS_DRAFT_SETTLEMENTS` con la lista (se borran primero); al acortarlo se quitan los ajustes calculados sin aplicar fuera del plazo, y los seguimientos abiertos (de renovación o de devolución) siguen al fin efectivo nuevo. Alargarlo no puede pisar a otro alquiler activo. Porcentaje fijo y personalizado exigen `customAdjustmentPct` (400). En `Borrador`: cambiar la propiedad con reglas de cargos de los servicios de la actual da 409 `CONTRACT_HAS_CHARGE_RULES`; propiedad o moneda con honorarios, cuotas de depósito cobradas o cargos, y alquiler, inicio o fin con honorarios del contrato cargados, dan 409 `CONTRACT_HAS_MOVEMENTS` (los honorarios no se recalculan solos: se quitan o se corrigen antes); mover el inicio a la fecha de otra versión de reglas da 409 `TERMS_VERSION_EXISTS`. El primer período, la vigencia de las reglas, de los locadores y de las reglas de cargos que arrancaban con el contrato, las cuotas del depósito que conservan su fecha derivada y el cronograma de ajustes acompañan los datos nuevos; la moneda nueva acompaña al depósito (con su regla de devolución) y a la comisión solo si estaban en la moneda anterior del alquiler. Un interbloqueo, un tiempo de espera del bloqueo (15 s; `CONTRACT_LOCK_TIMEOUT_MS` lo cambia) o el de la transacción que venció esperando se responde 409 `CONTRACT_BUSY` (reintentar), nunca 500; si la transacción ni siquiera pudo empezar a tiempo (`P2028` que no es contención) responde 503 `TRANSACTION_UNAVAILABLE`; vale para todos los caminos que escriben el contrato o sus piezas (convenios, prórroga, entrega, renovación, depósito, ajustes, locadores, garantías, reglas de cargos, honorarios, cargos, comisión, liquidaciones, seguimientos e importador), que toman el bloqueo como primer paso (también el egreso `move-out` y el cargo que crea la imputación de una reparación de ticket). La auditoría guarda el antes y el después de lo que cambió y qué piezas derivadas se tocaron. | Admin, Gerente, Ventas |
| POST | `/contracts/:id/activate` | `Borrador` → `Activo`. Valida propiedad, inquilino, fechas que los locadores vigentes sumen exactamente 100 % en cada fecha del contrato (`LESSOR_SHARES_INVALID`, con las fechas y sumas en `invalidDates`), que no haya otro alquiler activo de la propiedad con fechas superpuestas y que inquilinos, garantes, locadores vigentes y cobradores no estén eliminados (`PARTY_INACTIVE` y `LESSOR_INACTIVE`, con `personIds`); si falla responde `CONTRACT_NOT_ACTIVATABLE` con la lista `problems`. Deja la operación de alquiler de la propiedad en `Alquilado`. | Admin, Gerente, Ventas |
| POST | `/contracts/:id/oral-extension` | Prórroga de palabra (`{ until, note }`, `until` en `YYYY-MM-DD`): registra un convenio `Prorroga`, mueve `actualEndDate` (el fin real) a `until` sin tocar `endDate`, cierra los seguimientos abiertos como `Prorrogado`, rehace el cronograma de ajustes pendiente (en un contrato importado sin historial de ajustes ni períodos aplicados, lo vencido hasta la fecha de importación queda `Skipped`: el alquiler importado ya lo incluye) y audita (`oral-extension`). Devuelve `{ agreement, contract }`. Errores: 400 `VALIDATION_ERROR`, 400 `EXTENSION_NOT_AFTER_END` (no es posterior al fin efectivo), 404 `CONTRACT_NOT_FOUND`, 409 `CONTRACT_NOT_ACTIVE` (ni activo ni vencido). Toma el bloqueo del contrato como primer paso y revalida el estado sobre esa lectura (una rescisión a la vez se respeta: 409 `CONTRACT_NOT_ACTIVE`); el cronograma se rehace en la misma transacción. Controla que el nuevo fin no pise a otro alquiler activo de la propiedad, también para un contrato `Vencido`, que vuelve a `Activo` (sin fecha de cierre, propiedad ocupada otra vez); si lo pisa, 400 `CONTRACT_NOT_ACTIVATABLE`; la auditoría lo registra (`reactivated`). Es la única vía de la prórroga de palabra (`PATCH` no acepta `actualEndDate`). | Admin, Gerente |
| POST | `/contracts/:id/oral-extension/undo` | Deshace la última prórroga de palabra (la cargada por error): el fin real vuelve al anterior (el pactado si era la primera), se anula su convenio, se rehace el cronograma y se auditan el antes y el después (`oral-extension-undo`). Solo de un contrato `Activo`; 409 `NO_EXTENSION` si no hay prórroga que deshacer y 409 `EXTENSION_HAS_SETTLEMENTS` (con la lista) si hay liquidaciones, emitidas o en borrador, más allá del fin anterior. Si la prórroga había reactivado un contrato vencido (`reactivated` en su auditoría), lo devuelve a `Vencido` exactamente como estaba (con su fecha de cierre si una entrega lo había cerrado; activo y sin fecha de cierre si estaba «sin decisión», otra vez a la vista en Vencimientos), saltea el cronograma, libera la propiedad y reabre los seguimientos que esa prórroga cerró. Toma el bloqueo del contrato. | Admin, Gerente |
| POST | `/contracts/:id/handover` | Registrar la entrega de la propiedad (`{ deliveredAt, note? }`): el cierre normal cuando el inquilino se fue (rescindir es terminar antes de plazo, con su motivo). Vale desde un contrato `Activo` o `Vencido` sin decisión (activo y sin fecha de cierre, por ejemplo uno importado ya vencido), y desde un `Rescindido` que todavía no registró la entrega de las llaves (ADR-0023): sigue Rescindido, se guarda `deliveredAt` y la propiedad queda libre desde el día siguiente a la entrega (hasta ese día la sigue ocupando: no se activa otro alquiler que empiece antes); el fin real y las liquidaciones no cambian (la rescisión fijó el fin). Si la entrega es posterior al fin que se factura, la respuesta trae `handover.postTermination` (`{ from, to, days, suggestedAmount, currency }`: los días de ocupación posteriores y el alquiler vigente prorrateado por días reales), que no se cobra solo. Una segunda entrega de un rescindido responde 409 `CONTRACT_NOT_ACTIVE`; «Deshacer la entrega» de un rescindido borra la entrega y vuelve a ocupar la propiedad, sin tocar liquidaciones (409 `PROPERTY_TAKEN` si entretanto se activó otro alquiler sobre ella; 409 `POST_TERMINATION_CHARGE_PENDING`, con el cargo, mientras exista sin anular el cargo por la ocupación posterior calculado con esa entrega: se anula primero y, vuelta a registrar la entrega, se crea otro con los días correctos). La fecha real queda como fin real (`actualEndDate`), el contrato pasa a `Vencido`, inactivo y con fecha de cierre, se saltea el cronograma pendiente, los seguimientos abiertos se cierran como `Devuelto`, la propiedad queda libre y se pide el resumen de cierre. El último mes se prorratea hasta la fecha: el borrador (o la revisión) del mes de la entrega se recalcula en la misma transacción; una liquidación de ese mes ya emitida por el mes completo no se toca. Responde el contrato más `handover`: `recalculatedPeriods`, `keptPeriods` (borradores con el alquiler cargado a mano, que no se recalculan), `settledMonth` (la liquidación del mes de la entrega ya emitida: `{ liquidacionId, period, status }`) y `deposit` (el depósito sin devolver, que se liquida en el egreso). Audita el antes y el después (`handover`) con lo que salteó y cerró, el mes emitido y el depósito. Toma el bloqueo del contrato y, al liberar la operación, el de la fila de la propiedad, también si la propiedad está eliminada (una eliminada antes de que la baja exigiera la entrega): así dos entregas, o una entrega y una restauración, sobre la misma propiedad se turnan. Una entrega posterior a lo que el contrato ocupaba (su fin efectivo, o el fin de la facturación de un rescindido) le agrega días: si en esos días otro alquiler ya ocupa la propiedad (uno que empezó después del fin pactado, sin la entrega registrada), 409 `HANDOVER_OVERLAPS_CONTRACT` con `contract` (`{ id, startDate }`) y `latestHandover`, la última fecha de entrega posible; toma antes el bloqueo de la propiedad. Errores: 400 `HANDOVER_IN_FUTURE`, 400 `HANDOVER_BEFORE_START`, 409 `CONTRACT_NOT_ACTIVE`, 409 `HANDOVER_OVERLAPS_CONTRACT`, 409 `HANDOVER_TOO_EARLY` (con `minimum`: el comienzo del último período emitido, y `settlement`: la liquidación que lo fija, que es la que hay que anular si la entrega fue antes), 409 `CONTRACT_HAS_DRAFT_SETTLEMENTS` (borradores de meses posteriores al de la entrega, con la lista). Un contrato con el plazo cumplido sigue `Activo` y se sigue liquidando hasta que se registre la entrega, se prorrogue o se renueve: ningún proceso lo pasa a `Vencido`. | Admin, Gerente |
| POST | `/contracts/:id/handover/undo` | Deshace una entrega cargada por error: el contrato vuelve exactamente a como estaba (estado, `isActive`, fin real, `closedAt`), se restaura el cronograma que la entrega salteó, se reabren los seguimientos que cerró, se vuelve a ocupar la propiedad (con control de superposición y propiedad no eliminada) y el borrador del mes de la entrega vuelve al mes entero. Solo si la entrega es lo último que le pasó al fin del contrato: 409 `NO_HANDOVER` si no; 409 `HANDOVER_HAS_SETTLEMENTS` (con la lista) si hay liquidaciones generadas después de la entrega, y 409 `HANDOVER_MONTH_SETTLED` (con `settlement`) si la liquidación del mes de la entrega quedó prorrateada por ella y ya no se edita (aprobada, enviada, vencida, pagada o cerrada sin cobro): hay que anularla o registrar la diferencia antes. Si sigue en borrador o revisión, vuelve al mes entero. Audita `handover-undo`. Toma el bloqueo del contrato. | Admin, Gerente |
| POST | `/contracts/:id/renew` | Renovación como período del mismo contrato: `{ start, end, rent, adjustment?: { adjustmentType, adjustmentPeriod, customPct, customSteps }, guarantorPersonIds?, fee?: { amount, currency }, signedAt?, notes? }`. En una transacción crea el período `Renovacion` (alquiler inicial, honorarios y garantes) y, con `fee`, el honorario `Renovacion` del período (ver [Honorarios](#honorarios)), un convenio `Renovacion` con la versión de reglas nueva (`rentOverride` y la regla), pasa `endDate` al fin del período, deja `actualEndDate` en `null` y, si `start` ya llegó, `rentAmount` al alquiler nuevo; cierra los seguimientos abiertos como `Renovado`, rehace el cronograma y audita (`renewal`). Devuelve `{ period, contract }`. Errores: 400 `VALIDATION_ERROR`, 400 `RENEWAL_BEFORE_PERIOD_START`, 400 `GUARANTOR_NOT_IN_CONTRACT`, 404 `CONTRACT_NOT_FOUND`, 409 `CONTRACT_NOT_ACTIVE` (ni activo ni vencido; un vencido vuelve a `Activo` igual que con la prórroga), 409 `TERMS_VERSION_EXISTS` (hay reglas desde esa fecha o una posterior), 400 `CONTRACT_NOT_ACTIVATABLE` con `OVERLAPPING_CONTRACT` (el fin nuevo pisa a otro alquiler de la propiedad: lo controla también al renovar un contrato activo, con la misma regla que la prórroga). Si `start` es posterior a hoy, `rentAmount` no cambia hasta que llegue (la liquidación toma el alquiler nuevo de la versión de reglas desde `start`). | Admin, Gerente |
| GET | `/contracts/:id/periods/:seq/addendum` | Adenda corta de renovación en PDF (modelo sintético: período, alquiler en números y letras, regla de ajuste, garantes, honorarios y firmas). 400 `PERIOD_NOT_A_RENEWAL`, 404 `PERIOD_NOT_FOUND`. | Admin, Gerente, Ventas |
| POST | `/contracts/:id/terminate` | Rescinde el contrato (`{ terminationDate?, reason, deliveredAt? }`: fecha efectiva en `YYYY-MM-DD`, hoy si no viene; motivo obligatorio; y, si las llaves ya volvieron, la fecha de entrega, no futura ni anterior al inicio). Vale desde un contrato `Activo` o `Vencido` sin decisión; la fecha es el fin de la facturación y queda como fin real (`actualEndDate`); se guardan `terminationDate`, `terminationReason` y `deliveredAt`, con las mismas reglas que la entrega (`contract-end.ts`): el borrador o la revisión del mes de la rescisión se recalcula prorrateado en la misma transacción (con el alquiler cargado a mano no se toca y se informa) y una liquidación de ese mes ya emitida no se toca. El contrato pasa a `Rescindido`, inactivo y con fecha de cierre; el cronograma pendiente se saltea, los seguimientos abiertos se cierran y se pide el resumen de cierre. Con `deliveredAt` la propiedad queda libre (si era el último alquiler activo, la operación vuelve a `Disponible`); sin él el contrato queda «pendiente de entrega»: la propiedad sigue ocupada por él (activar otro alquiler sobre ella da `OVERLAPPING_CONTRACT`) y cuenta como abierto para la baja de sus personas y de la propiedad, hasta `POST /contracts/:id/handover` (ADR-0023). Si una aprobación simultánea deja el borrador del mes sin prorratear, la rescisión se deshace: 409 `TERMINATION_SETTLEMENT_CHANGED` con la liquidación. Responde el contrato más `termination` (`recalculatedPeriods`, `keptPeriods`, `settledMonth`, `deposit`, `postTermination` y `pendingHandover`). Audita el antes y el después (`termination`) con la fecha, el motivo y lo que hizo con cada liquidación. Orden de bloqueos: contrato → propiedad (al liberarla) → liquidación del mes. Errores: 400 `VALIDATION_ERROR` (sin motivo), 400 `TERMINATION_IN_FUTURE`, 400 `TERMINATION_BEFORE_START`, 404 `CONTRACT_NOT_FOUND`, 409 `CONTRACT_NOT_ACTIVE` (un borrador se descarta; un Vencido cerrado por la entrega o un Rescindido no se rescinden), 409 `TERMINATION_TOO_EARLY` (con `minimum` y `settlement`, la liquidación emitida que fija el mínimo) y 409 `CONTRACT_HAS_DRAFT_SETTLEMENTS` (borradores de meses posteriores, con la lista: se anulan primero). La generación liquida el último mes de un rescindido hasta su fin real y ningún mes posterior. | Admin, Gerente |
| POST | `/contracts/:id/post-termination-charge` | Cargo al inquilino por los días que ocupó la propiedad después de la fecha de la rescisión (`{ amount, reason }`: el importe sugerido es editable y el motivo obligatorio). Crea un cargo `Otro` al inquilino que toma el egreso del depósito; responde `{ charge, collectedBy: 'move-out' }` y audita (`post-termination-charge`). Uno por contrato. Errores: 409 `NO_POST_TERMINATION_OCCUPANCY` (las llaves no volvieron después de la rescisión), 409 `POST_TERMINATION_OVERLAPS_CONTRACT` (con `contract`: otro alquiler ocupa la propiedad en alguno de esos días, un dato de antes de la regla de ocupación hasta la entrega; no se le cobran también al inquilino anterior), 409 `POST_TERMINATION_CHARGE_EXISTS`, 409 `POST_TERMINATION_MOVE_OUT_CONFIRMED` (el egreso ya está confirmado y no hay otra liquidación: se cobra por fuera; no se deja un cargo que nadie cobraría), 400 `VALIDATION_ERROR`. Orden de bloqueos: contrato. | Admin, Gerente |
| GET | `/contracts/:id/terminate/preview?terminationDate=` | Qué pasaría con cada liquidación si se rescinde en esa fecha (hoy si no viene), con el mismo criterio que la rescisión: `{ terminationDate, canTerminate, problem, settlements: [{ id, period, status, total, outcome }], deposit }`. `outcome` es `prorated` (el borrador del mes, que se recalcula), `manual` (alquiler cargado a mano), `issued` (emitida, no se toca), `unchanged` (la fecha es el último día del mes), `blocking` (borrador de un mes posterior) o `beforeMinimum` (emitida de un mes posterior). `problem` es el cuerpo del 409 que daría la rescisión, o `null`. Solo lee; la rescisión vuelve a decidir con el contrato bloqueado. Errores: los 400 de la fecha, 404 y 409 `CONTRACT_NOT_ACTIVE`. | Admin, Gerente |
| GET | `/contracts/:id/lessors` | Locadores del contrato con persona, cobrador y cuenta, de menor a mayor fecha de inicio. `?at=` devuelve solo los vigentes en esa fecha. | Autenticado |
| POST | `/contracts/:id/lessors` | Agrega un locador. En un contrato que ya salió de `Borrador`, el resultado tiene que sumar 100 % en cada fecha (400 `LESSOR_SHARES_INVALID`, con `details.invalidDates`). Valida la cuenta (400 `BANK_ACCOUNT_NOT_OF_LESSOR`) y el cobrador (400 `PAYEE_WITHOUT_POWER`). | Admin, Gerente, Ventas |
| PUT | `/contracts/:id/lessors` | Reemplaza todo el conjunto en una transacción (`{ lessors: [{ id?, ... }] }`): las filas con `id` se actualizan, las nuevas se crean y las que faltan se borran. Siempre exige que sumen 100 %. Sirve para cambiar el reparto o hacer una cesión de un contrato activo. | Admin, Gerente, Ventas |
| PATCH | `/contracts/:id/lessors/:lessorId` | Cambia capacidad, porcentaje, cuenta, cobrador o vigencia. Cambiar el porcentaje baja la marca `needsReview`. 404 `LESSOR_NOT_FOUND`. | Admin, Gerente, Ventas |
| DELETE | `/contracts/:id/lessors/:lessorId` | Quita un locador (mismas reglas de suma que el alta); la auditoría guarda la fila completa. | Admin, Gerente, Ventas |
| POST | `/contracts/:id/persons` | Suma un inquilino (solo en `Borrador`) o un garante (`{ personId, role }`, `role` `Inquilino` o `Garante`; los locadores van por `/lessors`). La persona tiene que tener ese rol (400 `INVALID_PERSON_ROLE`) y estar activa; 409 `CONTRACT_PERSON_DUPLICATE`, 409 `CONTRACT_NOT_DRAFT` (inquilino de un contrato en curso: se cambia con una renovación), 409 `CONTRACT_CLOSED`. Audita (`contract.person.add`). | Admin, Gerente, Ventas |
| DELETE | `/contracts/:id/persons/:contractPersonId` | Quita un inquilino (solo en `Borrador`) o un garante; la persona no se elimina. Misma auditoría que el locador (`contract.person.remove`, con la fila completa). | Admin, Gerente, Ventas |
| POST | `/contracts/:id/guarantees` | Agrega una garantía (`Borrador` o `Activo`; los mismos campos que en el alta, con `amount` como texto decimal de hasta dos decimales). Audita (`contract.guarantee.create`). | Admin, Gerente, Ventas |
| PATCH | `/contracts/:id/guarantees/:guaranteeId` | Corrige una garantía; `null` vacía un dato. Con `status` `Cancelada` se da de baja la de un contrato en curso. 404 `GUARANTEE_NOT_FOUND`. Audita (`contract.guarantee.update`). | Admin, Gerente, Ventas |
| DELETE | `/contracts/:id/guarantees/:guaranteeId` | Quita una garantía de un `Borrador` (la auditoría guarda la fila completa); en un contrato en curso responde 409 `CONTRACT_NOT_DRAFT` y se cancela con `PATCH`. | Admin, Gerente, Ventas |
| GET | `/contracts/:id/terms` | Versiones de reglas del contrato y la vigente a `?at=` (hoy si se omite): `{ at, current, versions }`; `current` es `null` si la fecha es anterior al inicio. 400 `VALIDATION_ERROR` con una fecha inválida. | Autenticado |
| GET | `/contracts/:id/periods` | Períodos del contrato (original, renovaciones, prórrogas). | Autenticado |
| GET | `/contracts/:id/agreements` | Convenios del contrato con la versión de reglas que crearon. | Autenticado |
| POST | `/contracts/:id/agreements` | Registra un convenio (`kind`, `effectiveFrom`, `effectiveTo`, `documentUrl`, `notes`, `termsPatch`). `CambioRegla`, `Renegociacion`, `Rebaja` y `Bonificacion` exigen `termsPatch` (cualquiera de modalidad, período, base, rezago, porcentaje, escalones, alquiler acordado, descuento, vencimiento, flujo de cobro, punitorios, las cuatro convenciones de liquidación, el anticipo y `lessorDirectOwes`, qué debe el locador que cobra directamente; `null` quita un valor y vuelve al de la inmobiliaria) y crean una versión nueva en la misma transacción; si rige desde hoy o antes, las columnas de ajuste del contrato quedan iguales a la versión vigente y, si cambió la periodicidad, se rehace el cronograma pendiente. Errores: 400 `AGREEMENT_BEFORE_START`, 400 `MISSING_ADJUSTMENT_PCT`, 400 `VALIDATION_ERROR`, 400 `USE_DEDICATED_ENDPOINT` (`Prorroga` y `Renovacion` tienen sus propias rutas), 409 `TERMS_VERSION_EXISTS` (ya hay una versión con esa fecha). | Admin, Gerente |
| PATCH | `/contracts/:id/agreements/:agreementId` | Corrige `effectiveTo`, `documentUrl` o `notes`. 409 `AGREEMENT_HAS_LATER_VERSIONS` si una versión posterior depende del convenio; 404 `AGREEMENT_NOT_FOUND`. | Admin, Gerente |
| DELETE | `/contracts/:id/agreements/:agreementId` | Borra el convenio y su versión de reglas, con las mismas condiciones; las columnas del contrato vuelven a la versión vigente. | Admin, Gerente |
| GET | `/contracts/:id/adjustments` | Historial de ajustes del contrato. Cada ajuste y cada renglón del cronograma tienen la forma de `ContractAdjustmentViewSchema` y `AdjustmentScheduleViewSchema` (`@realfy/shared`), que leen la web y las pruebas: `adjustmentDate`, `previousAmount`, `newAmount`, `percentage`, `indexType`, `indexValues` (ventana, rezago y valores de índice del cálculo), `calculatedAt`, `appliedAt` (nulo mientras está calculado y sin aplicar) y `isProvisional`; el cronograma trae `nextAdjustmentDate` y `status`. `GET /contracts/:id` devuelve las mismas filas. Con `?pendingTrueUp=true[&upTo=YYYY-MM]` lista en cambio las correcciones de ajustes provisorios con su cuenta mes por mes: por cada ajuste definitivo (`adjustmentId`) y su provisorio, el primer mes afectado (`effectiveFrom`), el alquiler provisorio y el oficial, la diferencia mensual (`monthlyDelta`, negativa si el estimado se pasó), los meses hasta `upTo` (por defecto el mes actual, o la última liquidación generada si es posterior) que no están al día: con algo pendiente (`status` `pending`, con `delta` = lo que corresponde hoy, `expected`, menos lo que correspondía al aprobar el mes, `base`, menos lo ya cobrado, `charged`; los dos primeros son netos de las bonificaciones que dependen del alquiler, en la misma unidad que el cargo de un ajuste tardío), que esperan una liquidación emitida (`waiting`; nunca un mes que el contrato ya no factura), con la liquidación anulada después de cobrarse algo por ellos (`annulled`, con lo cobrado en `charged`) o saldados (`settled`, con `settlement`: `reason`, `settledAt`, `settledBy` con `id` y `name`, y `cancelledChargeId` si se saldó al anular el cargo de su diferencia); cada mes trae `liquidacionId` e `history`, los saldos deshechos (quién saldó, quién deshizo, cuándo y por qué). Además `nextBillable` (si el contrato todavía tiene una próxima liquidación donde cobrarlo; si no, se convierte en un cargo o se da por saldado) y el `total` pendiente. Es la misma cuenta que usa el armado de liquidaciones (ADR-0011). 400 `VALIDATION_ERROR` si `upTo` no es `YYYY-MM`. | Autenticado |
| POST | `/contracts/:id/adjustments/calculate` | Calcula el ajuste pendiente. | Admin, Gerente, Ventas |
| POST | `/contracts/:id/adjustments/:adjId/apply` | Aplica un ajuste calculado. | Admin, Gerente |
| POST | `/contracts/:id/preview-adjustment` | Simula un ajuste sin persistirlo. | Admin, Gerente |
| GET | `/contracts/:id/available-templates` | Plantillas aplicables al contrato. | Admin, Gerente, Ventas |
| GET | `/contracts/:id/template-variables` | Variables que la plantilla puede interpolar: `contrato.*` (alquiler vigente `monto` y alquiler inicial `montoInicial`, depósito, fechas, `fechaFirma` si el período original la tiene, y cada importe y fecha también `…EnLetras`), `propiedad.*` (con `descripcion`, `catastro`, `cuentaRentas` y `unidadAguas`), `inmobiliaria.*` (con `matricula` y `domicilio`), `locadores.N.*` y `locador.*` (nombre, documento, `dniConPuntos`, domicilio, capacidad, porcentaje; `propietario.*` es un alias del primero; solo los locadores vigentes), `apoderados.N.*`, `inquilino.*` (el primer locatario), `inquilinos.N.*`, `garante.*` / `garante2.*` y `garantes.N.*`; las listas traen además `cantidad`, `nombres` y `lista`. | Admin, Gerente, Ventas |
| POST | `/contracts/:id/generate-document` | Renderiza el documento del contrato (`templateId`, `format` `pdf` o `docx` y, opcional, `signingDate` `YYYY-MM-DD`, que gana sobre la firma del período original en `contrato.fechaFirma*`). Los renglones son párrafos; `# ` abre un título y `**x**` es negrita. 400 `TEMPLATE_SYNTAX_ERROR` si la plantilla guardada está mal formada; 400 `VALIDATION_ERROR` ante una fecha de firma inválida. | Admin, Gerente, Ventas |
| GET | `/contracts/:contractId/commission` | Comisión pactada. | Autenticado |
| POST | `/contracts/:contractId/commission` | Define la comisión (`type`, `percentage`, `fixedAmount`, `adminFee`, `currency`, `notes`) y, opcional, `repairMgmtFeePct`: honorario por gestión de una reparación a cargo del locador, en % de su importe (0 a 100, `null` = sin honorario; ADR-0009). | Admin, Gerente |
| DELETE | `/contracts/:contractId/commission` | Quita la comisión; la auditoría guarda la fila completa. | Admin, Gerente |

**Orden de bloqueos del módulo de contratos.** Toda operación que escribe un contrato o sus piezas toma los bloqueos en un solo orden: (1) la fila del contrato (`lockContract`, cuando el contrato ya existe; es siempre el primer paso de la transacción), (2) la fila de la propiedad (`lockRentalProperty` / `lockPropertyRow`, para lo que la ocupa o la libera, antes de cualquier lectura `FOR SHARE` sobre esa propiedad y del control de superposición), (3) las lecturas `FOR SHARE` de personas y propiedades vigentes, (4) la fila de la liquidación (`lockLiquidacion`). Lo cumplen el alta de un contrato activo (sin contrato todavía: arranca en la propiedad), activar, reactivar un vencido, extender el fin, la prórroga de palabra, la renovación, rescindir, archivar, registrar y deshacer la entrega, deshacer una prórroga y el importador. Una baja de persona o propiedad bloquea su propia fila y solo lee contratos, así que no forma ciclo con ninguna. La rescisión toma el contrato, después la propiedad (al liberarla, si las llaves volvieron) y por último la liquidación del mes (al recalcularla); la entrega de un rescindido, el contrato y la propiedad (al liberarla); deshacerla, el contrato y la propiedad (al ocuparla otra vez); el cargo por la ocupación posterior, solo el contrato. La transición de una liquidación toma solo la liquidación y lee el contrato sin bloquearlo: la rescisión no termina mientras exista un borrador posterior, así que no forma carrera.

**Dos códigos de contención, uno por recurso, ambos 409 y traducidos.** `CONTRACT_BUSY`: se esperó el bloqueo del contrato (`lockContract` lo convierte en el momento) o la transacción venció esperando. `LOCK_CONFLICT`: cualquier otro conflicto de bloqueo de Postgres (la fila de la propiedad, una persona, una liquidación): el error crudo sigue de largo y el filtro global de excepciones lo responde. La conversión es una sola (`rethrowLockContention` + el filtro): ningún conflicto de bloqueo sale como 500. Un `P2028` que no es contención responde 503 `TRANSACTION_UNAVAILABLE`. Un solo reconocedor (`isLockConflict`) lo comparten el filtro global y el envoltorio del contrato, y toda espera de una fila (contrato o propiedad: alta activa, ocupación, cambio manual de estado, venta) lleva `lock_timeout`, así que no se espera hasta el tiempo de la transacción. El importador en modo todo o nada toma al principio todos los contratos que ya existen en el lote (ordenados por id) y después las propiedades que nombra (ordenadas por id), para respetar el orden y no retener una propiedad mientras espera el contrato de la fila siguiente.

### Plantillas de contrato

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/contract-templates` | Listado. | Admin, Gerente |
| GET | `/contract-templates/:id` | Detalle. | Admin, Gerente |
| POST | `/contract-templates` | Alta. El cuerpo admite variables, `{{#si}}…{{#sino}}…{{/si}}` y `{{#cada lista como alias}}…{{/cada}}` (listas `inquilinos`, `locadores`, `garantes`, `apoderados`; ADR-0019). Si el cuerpo está mal formado responde 400 `TEMPLATE_SYNTAX_ERROR` con `details: { code, line, column }` (`UNCLOSED_BLOCK`, `UNEXPECTED_CLOSE`, `MISPLACED_ELSE`, `DUPLICATE_ELSE`, `BAD_CONDITION`, `BAD_LOOP`, `UNKNOWN_BLOCK`, `UNKNOWN_LIST`, `TOO_DEEP`). Las variables se extraen solas, sin los campos de un elemento de lista. | Admin, Gerente |
| PATCH | `/contract-templates/:id` | Edición (misma validación del cuerpo). | Admin, Gerente |
| DELETE | `/contract-templates/:id` | Eliminación lógica (ADR-0020): la plantilla queda con `deletedAt` y `deletedById`, sale del listado, de la ficha (404) y de las disponibles para un contrato, no genera documentos (404 `TEMPLATE_NOT_FOUND`) y no se edita ni se vuelve a eliminar (404). Su nombre queda libre: el único de nombre es parcial, solo entre las vivas, y dos vivas con el mismo nombre siguen respondiendo 400 `TEMPLATE_NAME_EXISTS`. No se restaura desde la interfaz; `seed-defaults` vuelve a cargar las predeterminadas si no queda ninguna viva. Los documentos ya generados no cambian. | Admin, Gerente |
| POST | `/contract-templates/seed-defaults` | Carga el juego de plantillas por defecto. | Admin, Gerente |

## Índices de ajuste

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| POST | `/adjustments/preview-batch` | Previsualiza los ajustes de alquiler que vencen hasta el mes `period` (`YYYY-MM`): un contrato por fila, con su ajuste pendiente más antiguo. Cada fila trae `currentRent`, `newRent`, `percentage` (variación del índice), `rentChangePct` (variación real del alquiler vigente, en %), `rentDecrease` (el alquiler nuevo es menor que el vigente: no entra en la selección por defecto y se aplica sólo confirmado), `factor`, los valores de índice usados (`indexValues`, con los estimados marcados), `isProvisional` y `estimatedPeriods`, `overdue` si venía atrasado, y `status` (`ready`, `provisional`, `fixed_initial`, `missing_data`, `error`) con `selectable`. Si faltan índices, `missing` lista los índices y los meses (`estimatesOnly`: hay estimado pero el pago a cuenta está apagado); otros errores de la modalidad van en `error`. No escribe nada. 400 `VALIDATION_ERROR` ante un período inválido. | Admin, Gerente, Liquidaciones |
| POST | `/adjustments/apply-batch` | Aplica los ajustes elegidos (`period`, `contractIds`, hasta 500; `confirmRentDecrease`, opcional, con los contratos cuyo ajuste baja el alquiler y la persona confirma). Cada contrato va en su transacción y se informa por contrato: `applied` con `status` (`applied`, `provisional`, `fixed_initial`), los alquileres y `rentChangePct` (variación real del alquiler, en %), o `skipped` con `reason` (`MISSING_INDEX_DATA` con `indexTypes` y `missingPeriods` (meses `YYYY-MM` en las series mensuales y días `YYYY-MM-DD` en el ICL y la UVA), `RENT_DECREASE_REQUIRES_REVIEW` con `previousRent`, `newRent` y `rentChangePct` (el ajuste dejaría un alquiler menor que el vigente y su contrato no figura en `confirmRentDecrease`: no se aplica), `NO_DUE_ADJUSTMENT`, `CONTRACT_NOT_FOUND` u otro código de la modalidad), o `error` con `reason` (`CONFLICT` si la base rechazó el ajuste por un período ya registrado, `ADJUSTMENT_FAILED` en cualquier otro caso): un contrato que falla nunca corta el lote ni oculta los que ya se aplicaron. Un ajuste con índice oficial queda definitivo; solo con estimados queda provisorio si la inmobiliaria permite el pago a cuenta. Audita cada ajuste. La respuesta trae `legacyToReview` (`{ count, contracts: [{ contractId, periods }] }`): los meses aprobados antes del cambio que los ajustes aplicados dejaron para revisar a mano (no se cobran solos). | Admin, Gerente, Liquidaciones |
| POST | `/adjustments/_run-now` | Dispara de inmediato el proceso diario `adjustments-daily` (07:00 de Buenos Aires: aplica los ajustes vencidos y corrige los provisorios) en todas las inmobiliarias y devuelve lo aplicado, lo salteado con los meses que faltan, las correcciones y los provisorios que siguen esperando. Solo con `NODE_ENV=test` o `E2E_TEST_MODE=1`; fuera de eso, 403. | Admin |
| GET | `/index-data` | Valores publicados por tipo de índice y período. | Autenticado |
| GET | `/index-data/latest` | Último valor oficial de cada índice (los estimados no cuentan). | Admin, Gerente |
| GET | `/index-data/estimates-replaced` | Estimados que ya tienen valor oficial (`?since=` filtra por fecha del reemplazo): por cada uno, índice, período, valor estimado y oficial, `via` (`manual` o `published`) y `contractIds` con ajustes provisionales sin corregir. La corrección la hace el proceso diario de ajustes (ADR-0011). | Admin, Gerente |
| POST | `/index-data` | Carga manual de un valor. Acepta `isEstimate` y `estimateSource` (solo con `isEstimate`); un valor oficial reemplaza al estimado de la misma clave y queda registrado, y un estimado sobre un oficial responde 409 `OFFICIAL_VALUE_EXISTS`. `indexType` incluye `TasaActivaBNA`. IPC, CVS y CER son la variación mensual en %: un valor fuera de -10 a 60 (por ejemplo el nivel del índice, 122,25) responde 400 `INDEX_VALUE_OUT_OF_RANGE` con `indexType`, `period`, `value`, `min`, `max` y un mensaje que dice qué se espera; ICL, UVA y la tasa del BNA no tienen ese tope (ADR-0011, addendum del 30 de noviembre). | Admin |
| POST | `/index-data/bulk` | Carga manual de varios valores, todo o nada: en una sola transacción, si un renglón falla (valor inválido, un estimado sobre un oficial) no se guarda ninguno. Hasta 200 filas por carga (400 `BULK_TOO_LARGE`). Un renglón de IPC, CVS o CER fuera de -10 a 60 responde 400 `INDEX_VALUE_OUT_OF_RANGE` (con el `period` y el `value` de ese renglón) y no guarda ninguno. | Admin |
| DELETE | `/index-data/:id` | Borra un valor. | Admin |
| POST | `/index-data/refresh` | Dispara la obtención de los índices desde las fuentes publicadas. | Admin |
| POST | `/index-data/backfill` | Carga el histórico de ICL o UVA de la serie de sistema para un rango: cuerpo `{ indexType: "ICL" \| "UVA", from, to }` (`YYYY-MM-DD`, inclusive, hasta 3.660 días, sin fechas futuras). Pide el rango al BCRA por tramos de un año y agrega solo los días que faltan (idempotente por tipo y fecha, nunca pisa uno cargado). Responde `requests`, `fetched`, `inserted`, `existing`, `differing` (ya cargados con otro valor que el del BCRA), `missingCount` y `missingDays` (los primeros 200 días del rango sin valor). 400 `VALIDATION_ERROR` con un rango inválido, 502 `INDEX_SOURCE_UNAVAILABLE` si falla el BCRA (lo ya insertado queda). | Admin |

## Servicios de la propiedad

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/services` | Listado de servicios asociados a propiedades y contratos. | Autenticado |
| GET | `/services/:id` | Detalle. | Autenticado |
| POST | `/services` | Alta. Además del tipo (incluye `ImpuestoInmobiliario`), acepta `billingFrequency` (`Mensual` por defecto, `Bimestral`, `Trimestral`, `Anual`) y `hasAnnualOption` (falso por defecto). | Admin, Gerente, Ventas |
| PATCH | `/services/:id` | Edición. Acepta `isActive: true` para reactivar un servicio dado de baja; con `providerKey` valida y normaliza la cuenta (`INVALID_PROVIDER_ACCOUNT`, `PROVIDER_SERVICE_TYPE_MISMATCH`). | Admin, Gerente, Ventas |
| DELETE | `/services/:id` | Baja. | Admin, Gerente |
| POST | `/services/:id/payments` | Registra el pago de un servicio. | Admin, Gerente, Ventas |

### Boletas de servicios e impuestos

La boleta es una entidad propia, distinta del pago (ADR-0008). Cada parte que le toca al inquilino se guarda y se cobra en su liquidación, una sola vez.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/service-bills` | Boletas paginadas; filtra por `period` (`AAAA-MM`), `propertyId`, `serviceId` y `status`. | Autenticado |
| GET | `/service-bills/sheet?period=AAAA-MM` | Planilla del mes: un renglón por servicio activo con sus boletas del período, las reglas vigentes de sus contratos (quién paga, reparto, plan, `propertyId` y `propertyTitle` del contrato) y `units`: las unidades del edificio del servicio y las propiedades de sus reglas por consumo (`propertyId`, `title`), para cargar el consumo por unidad. `propertyId` opcional. | Autenticado |
| GET | `/service-bills/unbilled` | Partes sin facturar que no pueden entrar en ninguna liquidación porque la boleta está en otra moneda que el alquiler del contrato (`reason` `BILL_CURRENCY_MISMATCH`, con boleta, contrato, importe y ambas monedas). No se convierten: es una regla de dinero sin definir. | Admin, Gerente, Liquidaciones |
| GET | `/service-bills/:id` | Boleta con sus partes. | Autenticado |
| GET | `/service-bills/:id/allocations` | Partes guardadas (`stored`, con `billedAt` y `liquidacionId`) y el reparto que da hoy con las reglas vigentes (`preview`, con `skipped` y `warnings`) y los `warnings` de la boleta (los mismos de la carga masiva). | Autenticado |
| POST | `/service-bills/bulk` | Carga un arreglo de hasta 500 boletas (`serviceId`, `period`, `amount`, y opcionales `installmentLabel`, `nominalAmount`, `dueDate`, `consumption`, `unitConsumptions`, `notes`). Idempotente por `[serviceId, period, installmentLabel]`: responde 200 con `total`, `created`, `updated`, `unchanged`, `failed`, `withWarnings` y un resultado por fila (`index`, `status`, `billId`, `warnings` o `error`). Una fila con error no frena las demás. Los `warnings` de una fila guardada son avisos de que parte del reparto no llegará a una liquidación: `BILL_CURRENCY_MISMATCH` (boleta en otra moneda que el contrato del reparto: no se convierte ni se traslada) y `CONSUMPTION_MISSING` (regla por consumo sin consumo por unidad: no se repartió). La fila reemplaza a la boleta completa: lo que no se envía (`unitConsumptions`, `nominalAmount`, `notes`) se borra. `unitConsumptions` es `[{ propertyId, consumption }]`: sin repetir unidades y todas del servicio o de su edificio (si no, `UNIT_NOT_IN_BUILDING`). | Admin, Gerente, Liquidaciones |
| POST | `/service-bills/preview` | Reparto que daría una boleta sin guardarla. Cuerpo: los campos de una fila de la carga masiva. Responde 200 con `allocations` (partes a cobrar: `contractId`, `amount`, `chargePeriod`, `basis`...), `skipped` (`contractId`, `reason`: `PaidDirectly`, `MissingConsumption`, `ZeroShare`) y `warnings`. Usa el mismo cálculo que al guardar. Con reglas por consumo: el consumo de una unidad en 0 no paga; si falta el de alguna de las unidades por consumo (o todo es 0) no se reparte; el consumo de las demás unidades cargadas cuenta en el total. 404 `SERVICE_NOT_FOUND`, 400 `UNIT_NOT_IN_BUILDING`. | Admin, Gerente, Liquidaciones |
| PATCH | `/service-bills/:id` | Corrige importe, vencimiento, consumo o notas, o registra el pago (`paidBy`, `paidAt`, `receiptUrl`; con los dos primeros pasa a `Pagada` y deja un pago ligado). `status` `Anulada` quita las partes sin facturar. | Admin, Gerente, Liquidaciones |

Códigos de error propios: `BILL_NOT_FOUND` (404), `BILL_ALREADY_BILLED` (409, la boleta ya tiene partes en una liquidación y no cambia), `UNIT_NOT_IN_BUILDING` (400, un consumo por unidad de una propiedad que no es del servicio ni de su edificio), `BILL_PAYMENT_DATA_REQUIRED` (400, `Pagada` sin `paidBy` o `paidAt`), `ALLOCATION_ALREADY_BILLED` (409, otra generación ya incluyó la parte), `SERVICE_NOT_FOUND` (404), `FIXED_AMOUNT_REQUIRED` e `INVALID_SHARE_PCT` e `INVALID_INSTALLMENTS` (400, regla mal armada) y `VALIDATION_ERROR`. En la carga masiva el código viaja en el `error` de cada fila.

### Obtención automática de boletas

Los documentos de boletas (PDF) entran por un circuito común, vengan de donde vengan, y terminan en una `ServiceBill` (ADR-0018, CU-50). Un documento queda `Recibida`, `Procesada` (dio de alta la boleta), `RequiereRevision` (con su `reason`), `Rechazada` o `Duplicada` (la boleta ya estaba cargada con el mismo importe). Canal (`channel`): `Archivo`, `Mail`, `Consulta` o `Portal`. Motivos de revisión (`reason`): `NO_ATTACHMENT`, `UNREADABLE`, `UNKNOWN_PROVIDER`, `NO_ACCOUNT`, `NO_MATCHING_SERVICE`, `AMBIGUOUS_SERVICE`, `LOW_CONFIDENCE`, `INVALID_AMOUNT`, `PERIOD_OUT_OF_RANGE`, `DUE_DATE_INCONSISTENT` y `BILL_EXISTS_DIFFERENT_AMOUNT`. Proveedores del catálogo (`providerKey`): `aguas-cordobesas`, `ecogas`, `epec`, `muni-cordoba`, `rentas-cordoba` y `generico` (lector de respaldo).

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| POST | `/bills-intake/documents` | Sube uno o varios PDF (multipart, campo `files`, hasta 10 de 10 MB). Cada uno entra al circuito. Responde 200 con `total` y un resultado por archivo (`fileName`, `id`, `status`, `reason`, `billIds`, `duplicate`) o, si no es un PDF, `error` con `NOT_A_PDF`. Idempotente por contenido (`sha256`): el mismo PDF devuelve el documento ya guardado con `duplicate: true`. | Admin, Gerente, Liquidaciones |
| GET | `/bills-intake/documents` | Documentos paginados (`items`, `total`, `page`, `limit`, `totalPages`); filtra por `status`, `channel` y `providerKey`; los más nuevos primero. | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/bills-intake/documents/:id` | El documento con lo leído (`data`: cuentas, boletas, avisos), `confidence`, `reason`, el servicio, las boletas que dio de alta (`bills`) y `hasFile`. | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/bills-intake/documents/:id/file` | Enlace temporal (10 minutos) al PDF original. 404 `DOCUMENT_FILE_NOT_FOUND` si el mensaje no traía adjunto. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/bills-intake/documents/:id/accept` | Acepta un documento en `RequiereRevision` y da de alta lo leído. Cuerpo opcional: `serviceId`, `period` (`AAAA-MM`), `installmentLabel`, `amount`, `dueDate`. Las correcciones de período, cuota, importe y vencimiento valen para un documento de una sola boleta. Queda `Procesada` (o `Duplicada` si ya estaba). | Admin, Gerente, Liquidaciones |
| POST | `/bills-intake/documents/:id/reject` | Descarta un documento en revisión. Cuerpo: `reason` (texto, hasta 500). Queda `Rechazada`. | Admin, Gerente, Liquidaciones |
| POST | `/bills-intake/email-ingest` | Un correo recibido en la casilla de boletas, reenviado por el servicio de recepción. Ruta pública: se rechaza con 401 `INVALID_SIGNATURE` si la firma `X-Realfy-Signature: sha256=<hex>` (HMAC-SHA256 del cuerpo crudo con `INBOX_EMAIL_INGEST_SECRET`, el mismo secreto que el ingreso de correos de la bandeja) no coincide, y todos si no hay secreto. Cuerpo: `tenantSlug` o `to` (`boletas+<slug>@...`), `messageId`, `from`, `subject`, `receivedAt`, `automatic` (opcional, se acepta y no descarta) y `attachments` (`filename`, `contentType`, `contentBase64`; hasta 10). Cada PDF entra con canal `Mail`; sin PDF queda un documento `NO_ATTACHMENT` (uno por mensaje). 404 `TENANT_NOT_FOUND` si la inmobiliaria no existe. Los remitentes automáticos (`no-reply`) se procesan como cualquier otro (los proveedores mandan la factura desde ahí); solo se ignora un `from` inválido (`ignored: "invalid-sender"`). Lo llama el Worker de recepción (`infra/email-worker`). | Firma |

Códigos de error propios: `FILE_REQUIRED` (400), `DOCUMENT_NOT_FOUND` (404), `DOCUMENT_NOT_REVIEWABLE` (409, el documento no está en revisión), `SERVICE_REQUIRED` (400, aceptar sin servicio), `INVALID_AMOUNT` (400), `NOTHING_TO_ACCEPT` (400, el documento no trae ninguna boleta y faltan período e importe), `CORRECTIONS_NEED_SINGLE_BILL` (400), `BILL_ALREADY_EXISTS` (409, ya hay una boleta de ese servicio, período y cuota con otro importe: no se pisa), `SERVICE_NOT_FOUND` (404). Al dar de alta un servicio, con `providerKey`: `INVALID_PROVIDER_ACCOUNT` (400, la cuenta no tiene el formato del proveedor; se guarda normalizada) y `PROVIDER_SERVICE_TYPE_MISMATCH` (400, el proveedor no emite ese tipo de servicio). Una edición que no toca ni el proveedor ni la cuenta no revalida la cuenta guardada. Normalización de la cuenta por proveedor: sólo dígitos (sin espacios, puntos ni guiones) en EPEC (4 a 14), Ecogas (4 a 14) y Rentas (12); Aguas Cordobesas, 1 a 6 dígitos completados con ceros a la izquierda hasta 6; Municipalidad, objeto `I` más dígitos en mayúscula o nomenclatura de 15 dígitos (10 se completan con ceros, 16 pierden el verificador); genérico, letras y dígitos en mayúscula de 3 a 30.

La consulta diaria a los proveedores (canal `Consulta`) corre sola a las 6:00 de Buenos Aires y no tiene rutas. Está apagada de fábrica: `PUT /tenants/me/operational-defaults` acepta `billFetching: { enabled, providers }` (claves del catálogo menos `generico`, sin repetir; de fábrica `{ enabled: false, providers: [] }`) y el formulario de valores por defecto no la borra al guardar. Esta base no trae conectores: sin uno registrado para el proveedor no se consulta nada. Cada intento deja un registro con el resultado `Ok`, `SinNovedad`, `Error` o `Bloqueado`.

### Centro de carga (cargos pendientes)

Gastos y cargos puntuales del mes (reparaciones, expensas extraordinarias, devoluciones, honorarios por gestión). Cada cargo se imputa una sola vez: al inquilino en su próxima liquidación, o al locador en su próximo estado (la imputación al estado del locador la completa el estado de cuenta del locador; mientras tanto el cargo queda `Pendiente`).

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/charges` | Cargos paginados; filtra por `contractId`, `propertyId`, `status`, `chargedTo`, `kind` (la clase, en el servidor; DEF-260), `period` (`AAAA-MM`: el mes de imputación o, sin él, el del gasto) y `requiresUpfront`. | Autenticado |
| GET | `/charges/:id` | Un cargo con su propiedad, contrato y locador. | Autenticado |
| POST | `/charges` | Carga un cargo: `chargedTo` (`Inquilino`, `Locador`, `Inmobiliaria`), `kind` (`Reparacion`, `ExpensaExtra`, `Devolucion`, `HonorarioGestion`, `Otro`; `AjusteRetroactivo` no se carga a mano porque termina como renglón de alquiler: solo lo crea el sistema, como diferencia de un ajuste aplicado tarde), `description`, `amount`, `incurredAt`; y opcionales `contractId` (obligatorio si va al inquilino), `propertyId` (obligatorio sin contrato), `lessorPersonId`, `currency`, `beneficiary` (`Locador` por defecto, o `Inmobiliaria`), `targetPeriod`, `installments` (1 a 36, una cuota por mes por mayor resto), `notes`, `creditReason` (se guarda en su propia columna y no se pierde al editar). No acepta `sourceType` ni `sourceId`: el origen de un cargo lo pone el sistema. Un importe negativo al inquilino es un crédito: en `Devolucion` siempre lo es; en otra clase es una nota de crédito y pide `creditReason` (3 a 500 caracteres; 400 `CREDIT_NEEDS_REASON` sin él) y que lo cargue Admin o Gerente (403 `CREDIT_NEEDS_MANAGER`). Lo mismo al corregir el importe (si ya tenía motivo, lo conserva). Devuelve `{ items }` con un cargo por cuota. | Admin, Gerente, Liquidaciones |
| POST | `/charges/bulk` | Carga una planilla de hasta 200 cargos (`{ rows }`); cada fila se valida y se guarda por separado y se informa el resultado de cada una. | Admin, Gerente, Liquidaciones |
| PATCH | `/charges/:id` | Corrige un cargo `Pendiente` (descripción, importe, destino, fechas, notas); el importe de un cargo que creó el sistema (ajuste retroactivo) no se corrige: 409 `CHARGE_CREATED_BY_SYSTEM`, se cancela. `requiresUpfront: false` fuerza la imputación en la liquidación aunque supere el umbral. | Admin, Gerente, Liquidaciones |
| POST | `/charges/:id/cancel` | Anula un cargo `Pendiente` (queda en el historial). El cargo de una diferencia de alquiler (`AjusteRetroactivo` de origen `ContractAdjustment` con `forPeriod`) es una decisión sobre ese mes: solo Admin o Gerente (403 `DIFFERENCE_CANCEL_NEEDS_MANAGER`), con `{ reason }` obligatorio, y queda como saldo del mes (`pendingChargeId`), que se puede deshacer (deshacerlo reactiva el cargo). Toma el bloqueo del contrato; si el mes ya tiene un saldo vigente, 409 `MONTH_ALREADY_SETTLED` (se deshace ese saldo primero). En un mes anterior al cambio (aprobado sin `approvedRentNet`) ese cargo es la conversión que hizo una persona: anularlo no lo deja saldado, deshace la conversión y el mes vuelve a la lista a revisar. Un cargo del mecanismo anterior (`AjusteRetroactivo` de origen `ContractAdjustment` **sin** `forPeriod`) también es solo de Admin o Gerente (403 `OLD_CHARGE_CANCEL_NEEDS_MANAGER`) con `{ reason }`: la revisión lo descuenta del mes que dice su descripción o lo muestra como posible desde el mes de su ajuste; si alguno de esos meses ya se resolvió (saldado o convertido en cargo), 409 `OLD_CHARGE_MONTH_RESOLVED` con `periods` (se deshace la resolución primero). Auditado (`pending-charge-cancel-old-mechanism`, `pending-charge-cancel-legacy-difference`). | Admin, Gerente, Liquidaciones |
| POST | `/charges/:id/mark-paid-upfront` | El inquilino pagó el cargo por adelantado: pasa a `CobradoAnticipado` y no entra en la liquidación. | Admin, Gerente, Liquidaciones |
| POST | `/charges/:id/release` | Devuelve a `Pendiente` un cargo imputado en una liquidación anulada. | Admin, Gerente, Liquidaciones |
| POST | `/charges/:id/agency-expense` | Cierra un cargo `Pendiente` a la inmobiliaria como egreso de una de sus cuentas: `accountId` (caja o banco activos, de la moneda del cargo), `date` y `note` opcionales. Escribe un movimiento `Gasto` (`Out`, o `In` si el cargo es un crédito) con origen `PendingCharge` y deja el cargo `Imputado`, en una transacción con auditoría. Devuelve `{ charge, movement }`. | Admin, Gerente, Liquidaciones |

- **Importe con signo.** Un importe negativo es un crédito a favor de quien soporta el cargo; una `Devolucion` se guarda siempre negativa. En la liquidación del inquilino va como `Descuento` "a favor del inquilino" (los renglones no pueden ser negativos), sin comisión.
- **Renglón en la liquidación** (solo cargos al inquilino): `Cargo` (reparación, expensa extra, otro), `Honorario` (honorario por gestión, siempre a favor de la inmobiliaria) o `AjusteRetroactivo`. Nunca llevan comisión salvo el ajuste retroactivo. `beneficiary` dice quién recibe el dinero. El renglón lleva `sourceType` `PendingCharge` y el id del cargo.
- **Anticipo.** Un cargo al inquilino cuyo importe supera el umbral de anticipo del contrato queda con `requiresUpfront: true`: sigue `Pendiente` y no entra solo en la liquidación. El umbral (en comisiones mensuales) es el `upfrontThresholdFees` de la versión de reglas vigente a la fecha del gasto o, si es `null`, el de los valores por defecto de la inmobiliaria (2). `upfrontBasis` dice con qué comisión mensual se mide: `ComisionPactada` (la del contrato; sin ella, el porcentaje por defecto) o `PorcentajePorDefecto` (siempre ese porcentaje sobre el alquiler vigente). Ambos se pactan al crear el contrato (`liquidationRules`) o en un convenio (`termsPatch`). Se imputa a la fuerza con `PATCH` (`requiresUpfront: false`) o se marca `mark-paid-upfront`. Sin comisión mensual, o en otra moneda que la del alquiler, no se evalúa.
- **Una sola vez.** La liquidación marca los cargos `Imputado` (`imputedLiquidacionId`) en la misma transacción que la crea; si otra generación ya los tomó, falla y no crea nada. Borrar una liquidación en borrador, anularla o quitar el renglón devuelve a `Pendiente` los cargos, las partes de boletas, las correcciones de ajustes provisorios y los punitorios que traía, en la misma transacción y con una fila de auditoría (`release-on-annulled` o `release-on-deleted`, con la cantidad liberada de cada clase). `POST /charges/:id/release` queda para un cargo que, por datos anteriores, haya quedado `Imputado` en una liquidación anulada.
- **A cargo de la inmobiliaria.** Queda `Pendiente` y no se imputa a nadie hasta que se cierra con `POST /charges/:id/agency-expense` como gasto de la caja (ADR-0012). Un cargo cerrado así no se libera (`CHARGE_PAID_BY_AGENCY`).
- **Locador.** `lessorPersonId` elige un locador; sin él, el gasto es de todos los locadores según su porcentaje de cobro.

Códigos de error propios: `CHARGE_NOT_FOUND` (404), `CHARGE_NOT_EDITABLE` y `CHARGE_NOT_CANCELLABLE` (409, el cargo ya no está `Pendiente`), `CHARGE_NOT_PENDING` (409), `CHARGE_NOT_IMPUTED` (409, solo se libera un cargo imputado), `CHARGE_LIQUIDATION_ACTIVE` (409, la liquidación sigue vigente), `CHARGE_IN_STATEMENT` (409, ya se descontó en un estado del locador), `CHARGE_ALREADY_IMPUTED` (409, otra generación lo tomó), `UPFRONT_NOT_APPLICABLE` (400, el anticipo solo corresponde a un cargo al inquilino), `PROPERTY_MISMATCH` (400), `CHARGE_NOT_AGENCY` (400, solo un cargo a la inmobiliaria se cierra como gasto), `CHARGE_PAID_BY_AGENCY` (409), `CURRENCY_MISMATCH` (400).

### Reglas de impuestos y servicios del contrato

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/contracts/:id/charge-rules` | Reglas del contrato: `current` (vigentes a `at`, hoy si se omite; `serviceId` filtra) y `versions` (todas, con las ya cerradas). | Autenticado |
| POST | `/contracts/:id/charge-rules` | Crea la regla de un servicio desde `validFrom`: `payer` (`Inquilino`, `Inmobiliaria`, `Propietario`), `splitMode` (`Porcentaje` por defecto, `Consumo`, `Fijo`), `tenantSharePct` (100 por defecto), `fixedAmount` (obligatorio con `Fijo`), `paymentPlan` (`Mensual` o `Anual`), `annualRecovery` (`Prorrateado` por defecto o `Unico`), `annualInstallments` (1 a 12, 12 por defecto; solo con `Prorrateado`), `annualDiscountBeneficiary` (`Inquilino` por defecto, `Locador` o `Inmobiliaria`: con los dos últimos se cobra el importe sin descuento y la diferencia sale como renglón `Cargo` a su nombre), `remainingInstallmentsOnEnd` (`CobrarEnLiquidacionFinal` por defecto o `Descartar`: qué se hace con las cuotas posteriores al fin del contrato), `validTo`, `agreementId`, `notes`. Si ya había una regla del servicio, la anterior se cierra el día previo. En un contrato que no es borrador exige `agreementId` de un acuerdo `CambioCargo` con esa fecha. | Admin, Gerente, Liquidaciones |
| PATCH | `/contracts/:id/charge-rules/:ruleId` | Corrige una regla que todavía no se usó para facturar (en un contrato que no es borrador, solo si nació de un acuerdo). | Admin, Gerente, Liquidaciones |

Códigos de error: `CHARGE_RULE_REQUIRES_AGREEMENT` (409), `CHARGE_RULE_EXISTS` (409, ya hay una regla del servicio con esa fecha), `CHARGE_RULE_IN_USE` (409, ya se usó en una liquidación), `CHARGE_RULE_BEFORE_START` y `CHARGE_RULE_DATE_MISMATCH` (400), `CHARGE_RULE_NOT_FOUND` (404), `SERVICE_NOT_APPLICABLE` (400, el servicio no es de la propiedad del contrato ni de su edificio), `AGREEMENT_NOT_FOUND` (404) y `AGREEMENT_KIND_MISMATCH` (400).

## Vencimientos

Seguimiento del fin de los contratos con su semáforo y su lista de pasos. El proceso diario (05:30, hora de Buenos Aires) abre un seguimiento por contrato de alquiler activo cuyo fin efectivo está a `expiryLight.yellowDays` días o menos (60 por defecto), incluidos los ya vencidos y los contratos `Vencido` sin decisión (sin renovación, sin resumen de cierre y sin fecha de cierre), como `Renovacion` con resultado `Pendiente`; es idempotente por `(contractId, kind, dueDate)`. El semáforo (`light`) se calcula y solo viaja en los seguimientos abiertos: `expired` (el fin efectivo pasó), `red` (hasta `redDays` días), `yellow` (hasta `yellowDays`) y `green`.

| Método | Ruta | Descripción | Roles |
|---|---|---|---|
| GET | `/follow-ups` | Lista paginada (`?light=&kind=&status=&assigneeId=&contractId=&page=&limit=`, `limit` hasta 100), de la fecha de fin más próxima a la más lejana. Cada fila trae `effectiveEnd`, `signedEnd`, `daysLeft`, `light`, `property`, `tenantName`, `tasks` y `progress`. Filtrar por `light` limita a los abiertos. 400 `VALIDATION_ERROR`. | Autenticado |
| GET | `/follow-ups/:id` | Un seguimiento con su lista de pasos. 404 `FOLLOW_UP_NOT_FOUND`. | Autenticado |
| PATCH | `/follow-ups/:id` | Cambia `assigneeId` (`null` lo quita), `kind` (arma la lista de pasos del tipo nuevo y conserva lo hecho), `notes` y `outcome` (cualquiera distinto de `Pendiente` cierra el seguimiento; `Pendiente` lo reabre). Errores: 400 `ASSIGNEE_NOT_FOUND`, 404 `FOLLOW_UP_NOT_FOUND`, 409 `FOLLOW_UP_CLOSED` (cambiar el tipo de uno cerrado), 409 `FOLLOW_UP_EXISTS` (ya hay uno de ese tipo para ese fin). Audita. | Admin, Gerente, Ventas |
| PATCH | `/follow-ups/:id/tasks/:taskId` | Marca o desmarca un paso (`{ done, dueDate? }`) con quién y cuándo. 404 `FOLLOW_UP_TASK_NOT_FOUND`, 409 `FOLLOW_UP_CLOSED`. | Admin, Gerente, Ventas |

La prórroga de palabra, la renovación y la adenda están en [Contratos](#contratos) (`/contracts/:id/oral-extension`, `/contracts/:id/renew`, `/contracts/:id/periods/:seq/addendum`). Los avisos de vencimiento del barrido de las 08:00 y el panel (`expiringContracts` y la agenda de vencimientos) miden con el fin efectivo.

### Depósitos y liquidación de egreso

| Método | Ruta | Descripción | Roles |
|---|---|---|---|
| GET | `/contracts/:id/deposit` | `{ deposit, defaults }`: el depósito con sus cuotas (`installmentRows`), `collectedAmount` y `pendingAmount`, o `null`; `defaults` trae los valores por defecto de la inmobiliaria (`operationalDefaults.deposits`). 404 `CONTRACT_NOT_FOUND`. | Admin, Gerente, Liquidaciones, Lectura |
| PUT | `/contracts/:id/deposit` | Alta o cambio (`{ amount, currency, heldBy, heldByPersonId, installments, refundRule, refundInstallments, refundDueDays?, firstDueDate?, notes? }`). Rehace las cuotas si no hay cobradas; con cobradas solo cambian la regla, el plazo y las notas. Errores: 400 `VALIDATION_ERROR` (pesos actualizado solo en ARS; el locador es obligatorio si lo guarda el locador), 400 `HOLDER_NOT_FOUND`, 409 `DEPOSIT_REFUNDED`, 409 `DEPOSIT_HAS_PAYMENTS`. Audita. | Admin, Gerente |
| POST | `/contracts/:id/deposit/installments/:number/collect` | Cobra una cuota (`{ paidAt?, method?, accountId?, note? }`). Si lo guarda la inmobiliaria entra a la cuenta indicada (o a la caja o el banco de la moneda) o, con un locador dueño del dinero, a su custodia, como movimiento `Deposito`; si lo guarda el locador solo se anota. Errores: 404 `DEPOSIT_NOT_FOUND`, 404 `INSTALLMENT_NOT_FOUND`, 409 `INSTALLMENT_ALREADY_COLLECTED`, 409 `DEPOSIT_REFUNDED`. Audita. | Admin, Gerente, Liquidaciones |
| GET | `/contracts/:id/move-out` | `{ settlement }`: la liquidación de egreso del contrato o `null`. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/contracts/:id/move-out/preview?date=&rate=` | Vista previa a la fecha (por defecto, hoy): `items` (alquileres sin cobrar, el alquiler del último mes prorrateado con la convención del contrato si ese mes no tiene liquidación, punitorios devengados a esa fecha, partes de boletas sin facturar, cargos y reparaciones pendientes del inquilino), `deposit` (con `refundable` según la regla y `collected`) y los totales `totalOwed`, `depositAvailable`, `retained`, `refundToTenant`, `owedByTenant`, `netAmount`. No guarda nada. 400 `RATE_REQUIRED` si un renglón está en otra moneda que el depósito y falta `rate`. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/contracts/:id/move-out` | Crea o reemplaza el borrador (`{ date, rate?, items, notes? }`); los totales se recalculan en el servidor. 409 `MOVE_OUT_CONFIRMED` si ya está confirmada. Audita. | Admin, Gerente |
| GET | `/move-outs/:id` | La liquidación. 404 `MOVE_OUT_NOT_FOUND`. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/move-outs/:id/confirm` | Confirma una sola vez (`{ accountId?, method?, note?, lessorApproved? }`): devuelve el depósito desde la caja o la custodia (movimiento `Deposito`), aplica el depósito como pagos reales (método `AplicacionDeposito`, no se puede elegir en `POST /liquidaciones/:id/payments`) a las liquidaciones abiertas incluidas, de la más antigua a la más nueva y con su punitorio si alcanza, con el mismo camino que un cobro (recibo, reparto, caja y cuenta corriente del locador; `receivedBy` es la inmobiliaria o el locador según quién guarda el depósito), imputa los cargos y las boletas incluidos, deja el saldo a cargo del inquilino como cargo pendiente, marca el depósito `Devuelto` y tilda el paso `DEPOSITO` del seguimiento de devolución. Errores: 404 `MOVE_OUT_NOT_FOUND`, 409 `MOVE_OUT_ALREADY_CONFIRMED`, 409 `LESSOR_APPROVAL_REQUIRED`, 409 `CUSTODY_INSUFFICIENT`, 409 `LIQUIDACION_NOT_PAYABLE` (no está enviada ni vencida), 409 `LIQUIDACION_CURRENCY_MISMATCH`. Audita (`move-out-confirm`, con los pagos creados). | Admin, Gerente |
| GET | `/move-outs/:id/pdf` | PDF de la liquidación de egreso con los renglones incluidos, el resultado y el plazo y las cuotas de la devolución. | Admin, Gerente, Liquidaciones, Lectura |

Los valores por defecto (`operationalDefaults.deposits`) son quién guarda el depósito (`defaultHeldBy`, `Locador`), el plazo de devolución (`refundDueDays`, 30 días corridos) y si los descuentos y las reparaciones necesitan la conformidad del locador (`deductionsNeedLessorApproval`, `false`). Un contrato nuevo con `depositAmount` crea su depósito pendiente, en una cuota al inicio; `PATCH /contracts/:id` ya no acepta `depositAmount` ni `depositCurrency` (el depósito se cambia en `PUT /contracts/:id/deposit`). Convenciones: pesos actualizado sigue la evolución del alquiler del contrato (su propio índice) y no devuelve menos que el nominal; el depósito lo guarda por defecto el locador; la conformidad del locador está apagada; el plazo de devolución es de 30 días.

Las convenciones de ventas (`operationalDefaults.sales`) son los días de vigencia de una reserva (`reservationDays`, 7), quién guarda el dinero por defecto (`defaultDepositHolder`, `Inmobiliaria`) y si el boleto exige la documentación obligatoria (`requireDocsForBoleto`, `true`).

## Liquidaciones

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/liquidaciones` | Listado paginado y filtrable por estado (uno o varios, repetido o separado por comas: `status=Aprobada,Enviada,Pendiente,Vencida` son las que esperan cobro) y período (un `month` sin `year` es el mes más cercano a hoy: el siguiente es de este año y uno posterior, del año pasado; DEF-268). Cada liquidación trae `warnings` y `rentCheck` (ver el detalle), `tenantName`, `paidAmount` (cobros vigentes) y `balance` (texto con 2 decimales) e `isOverdue` (vencida, o enviada con el vencimiento pasado en Buenos Aires). `summary` trae los totales de todo el filtro (no de la página) por mes (`period`, `YYYY-MM`) y moneda: `issued` (sin las anuladas), `collected` (cobros vigentes, también los parciales), `pending` y `overdue` (saldos) y `count` (DEF-255). | Autenticado |
| GET | `/liquidaciones/:id` | Detalle con `warnings`: en Borrador o En Revisión, `[{ code: 'ADJUSTMENT_PENDING', adjustmentDate, scheduleId }]` si el contrato tiene un ajuste sin aplicar (pendiente o calculado) que empieza a regir en el período según su `midMonthAdjustmentMode` (con `DesdePeriodoSiguiente`, los del mes anterior posteriores al día 1 y el del día 1; con las otras, los del mes); un ajuste atrasado de meses anteriores no bloquea; se calcula al leer y desaparece al aplicarse el ajuste. Líneas (con `beneficiary` y `commissionable`), pagos (con su recibo y `receipt.label`, el número como se imprime; un cobro anulado sigue en la lista con `voidedAt`, `voidedById` y `voidReason`), locadores, `receiptNumber` (nulo hasta aprobar), `paidAmount` y `balance` (cobros vigentes y saldo, texto con 2 decimales: la pantalla no resta; DEF-254) e `isOverdue`. `rentCheck` compara el alquiler y las bonificaciones con lo que corresponde por contrato (en Borrador y En Revisión, y en una Aprobada sin `approvedLinesHash`, aprobada antes de esta comparación; null en las demás): lo que corresponde (`expected`) son los renglones que dependen del alquiler que el generador armaría hoy para ese contrato y período (el alquiler en uno o dos tramos, el primer mes diferido y las bonificaciones de las reglas); lo que hay (`actual`) son los renglones del borrador que son alquiler o bonificación por su naturaleza (los que nacieron del alquiler o se cargaron como alquiler o bonificación, aunque después se les cambie el tipo o el importe, y los de la tabla de abajo; un cargo suelto no cuenta). Se comparan como multiconjunto de tipo, mes (`period`, `YYYY-MM`), importe y moneda; la descripción no cuenta. Trae `conforming`, `approvable` (conforme, o con una confirmación vigente), `checkFailed` (no se pudo calcular lo que corresponde: no se aprueba), `currencyMismatch` (la moneda del contrato ya no es la de la liquidación), `provisionalCorrection` (salió con un ajuste provisorio que después se corrigió con el oficial), `fingerprint` (huella de los dos lados), `contractBillsPeriod`, `expected`, `actual`, `surplus` (lo que sobra) y `missing` (lo que falta), cada entrada con `lineItemId`, `type`, `period`, `amount` y `currency` como texto, `description` y `provenance` (`generated`, `edited`, `manual` u `other`), `currentTotal`, `restoredTotal` (el total si se restablece lo calculado) y `confirmation` (`valid`, `reason`, `confirmedAt` y `confirmedBy` con `id` y `name`, o null). Cada renglón trae `rentOrigin`: `Rent`, `DeferredFirstMonth` o `ContractDiscount` si salió del alquiler, `ManualRent` o `ManualDiscount` si se cargó a mano como alquiler o bonificación. | Autenticado |
| GET | `/liquidaciones/:id/pdf` | PDF de la liquidación (`liquidacion-<id>.pdf`). Siempre se titula «LIQUIDACIÓN», nunca «recibo»: lleva «Liquidación Nº» (si ya tiene número, que se asigna al aprobar), su estado, el período, los renglones agrupados por destino y el total con su importe en letras (`Total:`). Sin cobros vigentes dice «A cobrar por cuenta y orden de …» (cobros anulados no cuentan); con cobros vigentes agrega «Cobros registrados» (fecha, medio con su nombre legible, importe y número del recibo de ese cobro) y «Saldo pendiente», y dice «Cobrado por cuenta y orden de …» solo cuando el saldo es cero; cerrada sin cobro lo dice («Cerrada sin cobro») y no afirma ningún cobro. El recibo es el de cada cobro (`GET /receipts/:id/pdf`, serie propia). | Autenticado |
| POST | `/liquidaciones/generate` | Genera las liquidaciones del período con las reglas y el alquiler vigentes en ese mes: respeta el inicio y el fin efectivo del contrato, el día de vencimiento y el prorrateo del primer y último mes, y suma como renglones las partes de boletas de servicios e impuestos sin facturar de cada contrato (a lo sumo hasta ese mes), con su destino y sin comisión. Antes de liquidar aplica, cada uno en su transacción, los ajustes pendientes con fecha hasta el fin del mes (DEF-130); los que no tienen índice siguen pendientes (ADR-0011). Devuelve `created`, `skipped`, `outOfRange`, `notBilled` (primeros meses que la convención del contrato manda cobrar al firmar o con el mes siguiente), `failed`, `failures` (cada contrato que no se pudo liquidar: `contractId`, `property` y `reason`; DEF-253), `total`, `withWarnings` (liquidaciones creadas con algún aviso: alquiler en cero o partes de boletas en otra moneda), `adjustmentPending` (liquidaciones del mes bloqueadas por un ajuste pendiente), `adjustments` (`applied` y `pending`, con `reason` y `missingPeriods`) y el resultado por contrato (`status` `created`, `skipped`, `out_of_range`, `not_billed` o `failed`, con su `reason`, `warnings` con los códigos de la liquidación, entre ellos `ADJUSTMENT_PENDING`, `RENT_IS_ZERO` y `UNBILLED_BILL_CURRENCY_MISMATCH`, y `warningDetails` con el detalle de los dos últimos). Al aplicarse un ajuste después, las liquidaciones del contrato en Borrador o En Revisión desde su mes se recalculan solas si cambió lo que corresponde por contrato (se reemplazan los renglones de alquiler y bonificación que armó el generador y nadie tocó; lo editado o cargado a mano y lo demás se conserva) y, por cada mes ya emitido, la diferencia queda como cargo `AjusteRetroactivo` si el contrato tiene `lateAdjustmentBilling` `Retroactivo` (DEF-133, DEF-134). La respuesta trae `legacyToReview` (`{ count, contracts: [{ contractId, periods }] }`): los meses aprobados antes del cambio que los ajustes aplicados dejaron para revisar a mano (no se cobran solos). | Admin, Gerente, Liquidaciones |
| POST | `/liquidaciones/_run-now` | Corre ahora el proceso diario de generación para todas las inmobiliarias; `today` (`YYYY-MM-DD`) opcional fija el día. Solo con `NODE_ENV=test` o `E2E_TEST_MODE=1`, como `/penalties/_run-now`; fuera de ese modo responde 403. | Admin |
| GET | `/liquidaciones/:id/payoff` | Monto a pagar en `date` (`YYYY-MM-DD`, por defecto hoy en Buenos Aires): `balance`, `penalty` (`accrued`, `waived`, `alreadyBilled`, `due`, `daysOverdue`, regla aplicada y, con tasa BNA, los días regidos por la tasa o por el piso) y `total`. No guarda nada. | Autenticado |
| POST | `/liquidaciones/:id/transition` | Cambia el estado. Ante un estado inválido devuelve las transiciones posibles. Una liquidación de un mes posterior al fin de un contrato cerrado no pasa a `Revision`, `Aprobada` ni `Enviada`: 409 `SETTLEMENT_AFTER_CONTRACT_END` con `contractEnd` (se anula). Aprobar una liquidación con la advertencia `ADJUSTMENT_PENDING` responde 409 `ADJUSTMENT_PENDING` con `adjustmentDate` y `scheduleId` (también en la aprobación en lote, que la cuenta como fallida). `Pagada` no se pide: responde 409 `LIQUIDACION_PAID_ONLY_BY_PAYMENTS`; la liquidación queda Pagada sola cuando sus cobros vigentes cubren el total (DEF-250). `Anulada` con cobros vigentes responde 409 `LIQUIDACION_HAS_ACTIVE_PAYMENTS` con `payments` (`id`, `amount`, `currency`, `paidAt`, `receipt`): primero se anula cada cobro. Sin cobros, anular libera lo tomado y queda auditado (`liquidacion.annul`; DEF-251). Aprobar un borrador cuyo alquiler no coincide con el contrato, sin una confirmación vigente, responde 409 `RENT_LINES_NOT_CONFORMING` con `liquidacionId`, `fingerprint`, `surplus`, `missing`, `currentTotal` y `restoredTotal`; la comprobación se hace con la fila bloqueada y los renglones releídos, en la misma transacción que el cambio de estado, y al aprobar queda la huella de los renglones. Enviar una aprobada cuyos renglones ya no son los aprobados responde 409 `LINES_CHANGED_AFTER_APPROVAL`; una aprobada sin `approvedLinesHash` (anterior a esta comparación) pasa por la misma comprobación del alquiler al enviarse. Si la moneda del contrato ya no es la de la liquidación responde 409 `CONTRACT_CURRENCY_CHANGED` (con `contractCurrency` y `liquidacionCurrency`: se elimina el borrador y se vuelve a generar), y si no se pudo calcular lo que corresponde por contrato, 409 `RENT_CHECK_FAILED`. | Admin, Gerente, Liquidaciones |
| POST | `/liquidaciones/bulk-approve` | Aprueba en lote (`{ ids }`): un borrador pasa por revisión y queda aprobado (los dos pasos de la máquina de estados), una en revisión se aprueba; un borrador con un ajuste pendiente no se mueve. Responde `{ processed, failed, total, failures: [{ id, error, message }] }`; otro estado falla con `BULK_INVALID_STATUS` sin cortar las demás (DEF-252). Una liquidación con descuentos mayores que el subtotal no se aprueba en lote: va a `failures` con `BULK_DISCOUNT_EXCESS` y se aprueba desde el detalle, que pide confirmar que el excedente se pierde. Cada liquidación va en una transacción: si no llega a Aprobada, queda como estaba (DEF-278). El alquiler se comprueba en el paso a Aprobada, como en `transition`: un borrador que no coincide con el contrato y no tiene una confirmación vigente va a `failures` con `RENT_LINES_NOT_CONFORMING` (o `RENT_CHECK_FAILED`, `CONTRACT_CURRENCY_CHANGED`) y queda como estaba, con el mismo total y sin gastar número de recibo; `BULK_DISCOUNT_EXCESS` se informa antes. | Admin, Gerente |
| POST | `/liquidaciones/bulk-send` | Envía en lote solo las aprobadas (encola el correo al inquilino), con la misma respuesta; otro estado falla con `BULK_INVALID_STATUS`, y una aprobada cuyos renglones ya no son los aprobados, con `LINES_CHANGED_AFTER_APPROVAL`. | Admin, Gerente |
| POST | `/liquidaciones/:id/line-items` | Agrega una línea (`sourceType` `Manual`); `beneficiary` y `commissionable` son opcionales y, si faltan, rigen los del tipo. | Admin, Gerente, Liquidaciones |
| PATCH | `/liquidaciones/:id/line-items/:lineItemId` | Edita una línea. El renglón tiene que ser de la liquidación de la URL (si no, 404 `LINE_ITEM_NOT_FOUND`; DEF-267). Alta, edición y baja escriben el renglón y los totales en una transacción, con la liquidación bloqueada (DEF-266). Una línea que salió del alquiler pasa a `sourceType` `Manual` (editada a mano: el recálculo tras un ajuste ya no la reemplaza) y conserva su `rentOrigin`; ninguna edición saca una línea de la comparación con el contrato, y una confirmación que deja de corresponder se borra. Una línea que trae otro módulo (boleta, punitorio, cargo o corrección de un ajuste) no cambia de tipo ni de importe acá: 409 `LINE_ITEM_FROM_OTHER_MODULE`; se quita y se corrige donde se originó. | Admin, Gerente, Liquidaciones |
| DELETE | `/liquidaciones/:id/line-items/:lineItemId` | Quita una línea (y la línea de excedente de una parte de boleta que la acompaña); la auditoría guarda la fila, lo que libera y las líneas que caen. Mismo control de pertenencia que la edición. | Admin, Gerente, Liquidaciones |
| POST | `/liquidaciones/:id/rent-lines/restore` | «Restablecer lo calculado»: reemplaza los renglones de alquiler y bonificación del borrador por lo que corresponde por contrato y conserva los demás (si quita un renglón de otro módulo, libera su origen). Con la fila bloqueada y auditado (`liquidacion.rent-lines.restore`, con lo que había, lo que quedó y los totales). 409 `RENT_LINES_CONFORM` si ya coincide. | Admin, Gerente, Liquidaciones |
| POST | `/liquidaciones/:id/rent-lines/confirm` | «Confirmar estos importes». Cuerpo: `{ reason, fingerprint, collectDifference? }`: el motivo (3 a 500 caracteres) y la huella que mostró el detalle son obligatorios. La confirmación es una decisión sobre ese mes: al aprobar, la liquidación guarda lo que correspondía por contrato (`approvedRentNet`) y la corrección de un provisorio se mide contra eso, así un importe confirmado no vuelve como cargo. Solo con un provisorio ya corregido (`rentCheck.provisionalCorrection`, con `rentCheck.provisionalDifference` = el definitivo menos el provisorio, netos, con su signo; un convenio que cambió el alquiler no es un provisorio corregido) se puede pedir `collectDifference: true` («cobrar la diferencia con el definitivo en la próxima liquidación»): la base es entonces el importe confirmado; en otro caso, 400 `COLLECT_DIFFERENCE_NOT_APPLICABLE`. En Borrador, En Revisión o en una Aprobada anterior a esta comparación. Guarda quién, cuándo, el motivo y la huella; la confirmación vale mientras la huella del estado actual sea esa, así que cualquier alta, edición, quita o recálculo que cambie el alquiler o lo que corresponde por contrato la deja sin efecto (y se borra). Auditado (`liquidacion.rent-lines.confirm`, con lo que corresponde, lo que hay, la diferencia, los totales y el motivo). 409 `RENT_LINES_CONFORM` si ya coincide, `RENT_LINES_CHANGED` si cambió desde que se vio y `CONTRACT_CURRENCY_CHANGED`. Quien tiene el rol Liquidaciones puede restablecer, pero no confirmar una diferencia. | Admin, Gerente |
| POST | `/liquidaciones/rent-differences/settle` | «Dar por saldada la diferencia de <mes>» de la corrección de un ajuste provisorio. Cuerpo: `{ contractId, period, reason }` (`period` `YYYY-MM`, motivo de 3 a 500 caracteres). Solo para un mes con algo pendiente o que espera una liquidación emitida (por ejemplo, anterior a la carga del contrato en el sistema), o uno a revisar a mano (`GET /liquidaciones/rent-differences/review`); 409 `NOTHING_TO_SETTLE` si no. Desde entonces ese mes no genera ni consume diferencia. Con el contrato bloqueado: no se cruza con una generación, y un segundo saldo simultáneo del mismo mes responde 409 (a lo sumo un saldo vigente por mes, con un índice único). Auditado (`RentDifferenceSettlement`). Devuelve el informe completo del contrato (no cortado en el mes saldado). | Admin, Gerente |
| GET | `/liquidaciones/rent-differences/review?contractId=` | Los meses del contrato aprobados antes del cambio (sin `approvedRentNet`) que un ajuste toca: en el tramo de un definitivo, o, con cobro retroactivo, con un ajuste aplicado después de emitirlos. Quedan fuera de la cuenta automática: nunca se cobra ni se acredita nada solo por ellos. Por mes: `period`, `liquidacionId`, `status`, `emitted` (alquiler neto emitido), `provisionalRent`, `officialRent`, `adjustmentId`, `issuedAt` (cuándo se emitió: la fecha de envío, o la de generación si no tiene; `issuedAtSource` dice cuál), `provisionalAppliedAt` y `officialAppliedAt` (cuándo se aplicaron el provisorio y el definitivo que lo tocan, o `null`), `lateAdjustments` (los ajustes aplicados después de emitirlo, cada uno con `adjustmentDate`, `newAmount` y `appliedAt`), `generatedThen` (lo que generaba el sistema al emitirlo), `expectedNow` (lo que correspondería hoy), `alreadyCollected` (lo del mecanismo anterior atribuido a ese mes, «probablemente ya cobrado»: el renglón de una corrección, a los meses entre la fecha del ajuste y el mes anterior al de su liquidación no anulada, a razón de definitivo − provisorio, si su importe coincide; el cargo tardío, al mes que dice su descripción; cada uno con `kind`, `id`, `liquidacionId`, `documentPeriod`, `description`, `amount` por mes), `possible` (lo que podría ser de ese mes sin poder saberlo: se muestra y no se descuenta), `collectedBefore`, `suggested` (`expectedNow − generatedThen −` lo cobrado con su mes `− collectedBefore`; una sugerencia, no una deuda) y `coveredByOld` (sugiere 0 porque lo cubre lo atribuido). Un mes ya resuelto (saldado o con un cargo de diferencia de ese mes) no figura, ni uno que sugiere 0 sin nada del mecanismo anterior ni ajustes tardíos. `contractId` obligatorio (400 si falta o no es un uuid; 404 si no existe). | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/liquidaciones/rent-differences/pending-review[?refresh=true]` | Todos los meses anteriores al cambio que siguen sin resolver en la inmobiliaria (los mismos `LEGACY_MONTH` de la prueba del mantenimiento): `{ count, contracts: [{ contractId, property, periods }], computedAt }`, con `count` en meses, `property` la dirección de la propiedad, `periods` en `YYYY-MM` y `computedAt` cuándo se contaron. Devuelve lo que guardó el proceso diario de las 07:00 (`tenants.legacyReviewPending`) sin recorrer nada; con `refresh=true`, o si todavía no hay nada guardado, los cuenta en ese momento y lo guarda: **es una lectura que escribe** (solo esa columna, `tenants.legacyReviewPending`; ningún importe), así que la primera consulta cambia la base aunque no se haya pedido ningún cambio. Contar elige en una sola consulta los contratos con un mes emitido sin la base y, para ese mes, un definitivo o un ajuste aplicado después de emitirlo; resolver o deshacer un mes actualiza lo guardado de ese contrato, y lo que lo cambia desde otro lado durante el día (anular en el centro de carga la conversión de un mes o un cargo del mecanismo anterior, aplicar un ajuste) marca el contrato en `staleContracts`: esta lectura lo vuelve a contar antes de responder. Lo muestra el diálogo *Generar mes*; el proceso diario lo suma en su resultado (`legacyPending`) y, mientras queden, avisa a Admin y Gerente una vez por día (`SystemAlert`, `entityType` `LegacyRentReviewPending`, con el día como `entityId`). | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/liquidaciones/rent-differences/settle-covered` | Salda en 0, de a varios y con un motivo común, meses a revisar a mano con `coveredByOld`: `{ contractId, periods, reason }`. Con el contrato bloqueado; 409 `NOT_COVERED` (con `periods`) si alguno no está cubierto o ya se resolvió, y no salda ninguno. Auditado (`liquidacion.rent-difference.settle-covered`). Devuelve la lista a revisar. | Admin, Gerente |
| POST | `/liquidaciones/rent-differences/unsettle` | Deshace el saldo de un mes, con motivo: `{ contractId, period, reason }`. El saldo no se borra: queda deshecho (`revokedAt`, `revokedById`, `revokeReason`) en el historial del mes, y el mes vuelve a la cuenta. Si el saldo nació de anular un cargo de diferencia, el cargo vuelve a `Pendiente` (el mes queda como antes de anularlo), también fuera de un tramo; si el contrato ya no tiene próxima liquidación y su egreso está confirmado, 409 `NO_PLACE_TO_COLLECT` (el cargo no se cobraría en ningún lado; el saldo queda). 409 `NOT_SETTLED` si no estaba saldado. Auditado (`liquidacion.rent-difference.unsettle`). Devuelve el informe completo. | Admin |
| POST | `/liquidaciones/rent-differences/charge` | Convierte la diferencia pendiente de un mes en un cargo al inquilino creado por el sistema (`AjusteRetroactivo`, con signo, `forPeriod` del mes y origen `ContractAdjustment`): el camino cuando el contrato ya no tiene una próxima liquidación (termina, se rescinde o se entrega) y el egreso lo toma como cualquier cargo pendiente. `{ contractId, period, reason, amount? }`: para un mes de la cuenta el importe es el que calcula la cuenta; para uno a revisar a mano hay que mandar `amount` (la sugerencia u otro importe, con signo, distinto de cero; 400 `AMOUNT_REQUIRED` sin él), y el mes sale de la lista. 409 `NOTHING_TO_CHARGE` si no hay nada pendiente ni para revisar; 409 `NO_PLACE_TO_COLLECT` si el contrato ya no tiene próxima liquidación y su egreso está confirmado (se registra el cobro por fuera del sistema y se da por saldado, con motivo). Auditado (`liquidacion.rent-difference.charge`). Devuelve el informe completo. | Admin, Gerente |
| POST | `/liquidaciones/maintenance/recalculate-drafts` | Mantenimiento idempotente: recalcula contra el contrato actual cada borrador (Borrador o En Revisión) de la inmobiliaria, como lo hace un ajuste; un borrador que ya coincide con el contrato nunca cambia (solo anota la huella) y no se agrega un alquiler al lado del que alguien puso a mano. Cuerpo opcional `{ dryRun }`, por defecto `true`: la prueba no escribe nada. Devuelve `dryRun`, `candidates`, `refreshed`, `adopted` (solo anota la huella), `unchanged`, `skipped`, `results` (por borrador, `result` y, si se omitió, `reason`), `skippedDrafts` (cada borrador omitido con `id`, `contractId`, `period`, `reason` y `detail`: `NOT_BILLED`, el contrato ya no liquida ese mes, por ejemplo rescindido; `CURRENCY_MISMATCH`, el contrato cambió de moneda; `NOT_EDITABLE`, dejó de ser un borrador mientras corría), `changes` (por borrador que cambiaría o cambió: `removed`, `added`, `totalBefore`, `totalAfter`) `emittedNotConforming` (las Aprobadas, Enviadas y Vencidas cuyo alquiler no coincide con su contrato, sin tocarlas: `id`, `period`, `status`, `currentTotal`, `restoredTotal`, `surplus`, `missing`, `checkFailed`), `manualRentCharges` (cargos de ajuste retroactivo que no creó el sistema, cargados a mano antes de este cambio, sin tocarlos), `failed` (los borradores que no se pudieron tratar, con su error; los demás siguen), `nextDifferences` (lo que la próxima generación de cada contrato cobraría o acreditaría como corrección de un provisorio, con el mismo cálculo que la generación: usa el mismo filtro de contratos que la generación (activos, o con un fin real desde ese mes), aplica en prueba todos los ajustes vencidos hasta el fin de ese mes (solo en un contrato activo), en orden y cada uno desde el alquiler que dejó el anterior, con los cargos tardíos que dejarían, y saltea como la generación el que no se puede calcular o bajaría el alquiler; nunca trae un mes aprobado antes del cambio; `contractId`, `billedIn`, `period`, `amount`, `expected`, `base`, `charged`, `adjustmentId`, `liquidacionId`) y `toReview` (lo que hay que revisar a mano antes de generar: `LEGACY_MONTH`, un mes aprobado antes del cambio que un ajuste toca, con los mismos datos que `GET /liquidaciones/rent-differences/review`; `ADJUSTMENT_PREVIEW_FAILED`, un ajuste vencido que no se pudo calcular en prueba). Una emitida de un provisorio ya corregido no figura en `emittedNotConforming`: la resuelve la cuenta de la corrección. Se corre al desplegar (ver `despliegue.md`); quien despliega lo corre sin credenciales, para todas las inmobiliarias o una, con el comando de operación `node apps/api/dist/main.js mantenimiento-alquileres` (en prueba por defecto; `--aplicar` para escribir), que usa este mismo código: en prueba abre la base en solo lectura, dice a qué base se conectó y qué versión ve, y aplicar exige además `--base <nombre de la base>`; lo que aplica deja `origin` en la auditoría. | Admin |
| GET | `/liquidaciones/:id/payments` | Pagos imputados, con cuenta, compensaciones y recibo (`receipt.label`: el número como se imprime, igual que en `/receipts`). | Autenticado |
| POST | `/liquidaciones/:id/payments` | Registra un pago e imputa el saldo. Rechaza con `PAYMENT_EXCEEDS_BALANCE` un importe mayor al saldo. Con `settlePenalties: true` agrega a la liquidación un renglón Multa con los punitorios devengados a `paidAt` (sin lo condonado ni lo ya cobrado), marca esas filas como cobradas y, con `RentaPrimero`, exige que el pago cubra el total (400 `PAYOFF_REQUIRES_FULL_AMOUNT`, con `expectedAmount`); con `PunitorioPrimero` el pago puede ser parcial y cubre primero la Multa; la respuesta suma `penaltySettled`. Un pago tardío que salda la liquidación fija el devengo hasta su fecha. Caja y cobros (ADR-0012), opcionales: `receivedBy` (`Inmobiliaria` o `Locador`; sin valor, según el flujo de pago del contrato), `accountId` (cuenta de la inmobiliaria; sin ella, la caja o el banco de la moneda según el medio, creados al primer uso), `inCustody` (la parte de los locadores va a su custodia), `receivedByUserId` (por defecto quien registra) y `externalRef` (única por inmobiliaria, 409 `PAYMENT_EXTERNAL_REF_EXISTS`). En la misma transacción reparte el cobro (`settlement`), escribe los movimientos y, si cobró la inmobiliaria, emite el recibo numerado. La respuesta suma `registeredPayment` con `receivedBy`, `account`, `receipt` (`series`, `number` y `label`, el número como se imprime), `inCustody` y `settlement`. Con reparto, el cobro deja en la misma transacción los asientos de la cuenta corriente de cada locador (ADR-0009). `amount` es mayor que cero y tiene hasta 13 enteros y 2 decimales; `paidAt` es un día: una fecha sola o con la hora 00:00 escrita en UTC es ese día, y cualquier otra hora se toma como el día de Argentina de ese instante, aunque caiga en la medianoche UTC (`2026-01-07T21:00:00-03:00` es el 7) (DEF-278). El cobro guarda una huella del pedido normalizado (importe, medio, día, referencia, notas, `settlePenalties` tal como se pidió, quién recibió, cuenta, custodia, quién lo tomó y referencia externa): un reintento idéntico devuelve el cobro registrado y la misma `clientRequestId` con otra huella responde 409 `IDEMPOTENCY_KEY_REUSED`. Si el cobro de esa clave se anuló, el reintento responde 409 `PAYMENT_VOIDED` (con `paymentId`): hay que registrarlo de nuevo con una clave nueva, que la pantalla genera. `clientRequestId` (uuid, opcional) hace idempotente el envío: un reintento con la misma clave devuelve el cobro ya registrado con `idempotentReplay: true` (sin otro recibo ni movimiento); la clave de otra liquidación responde 409 `PAYMENT_REQUEST_REUSED` (DEF-270). Solo cuentan los cobros vigentes para el saldo. | Admin, Gerente, Liquidaciones |
| POST | `/liquidaciones/:id/payments/:paymentId/void` | Anula un cobro (`{ reason, acknowledgeLessorDebt? }`, el motivo es obligatorio). Nada se borra: en una transacción, con la liquidación, el cobro y las cuentas de caja bloqueados (las cuentas en orden de id, incluida la que cubriría lo entregado), el cobro queda con `voidedAt`, `voidedById` y `voidReason`; cada movimiento de caja del cobro y de sus compensaciones recibe su contramovimiento (`sourceType` `PaymentVoid`, fecha de hoy, misma cuenta) y las compensaciones quedan con `voidedAt`; cada asiento de la cuenta corriente de los locadores recibe su contraasiento: en el mismo período si el asiento todavía no entró en un estado de cuenta emitido, y si no en el próximo; el renglón de punitorios que agregó un cobro con `settlePenalties` sale, esos punitorios vuelven a pendientes y el total se recalcula; el recibo queda anulado (`voidedAt`, el número no se reasigna, el PDF dice ANULADO y no se puede enviar); los trabajos de facturación por cuenta del locador sin emitir pasan a `Omitido`, y una liquidación Pagada vuelve a Enviada o a Vencida según su vencimiento. Solo se anula el último cobro vigente (el de creación más reciente y, a igualdad, el de id mayor; el reparto de cada cobro sale de lo cobrado antes): con otro, 409 `PAYMENT_NOT_LAST` con `mustVoidFirst` (y `fromDeposit: true` si el último es la aplicación del depósito, que no se anula: mientras exista, los cobros anteriores de esa liquidación tampoco). Si la parte del locador ya se le entregó, responde 409 `LESSOR_SHARE_ALREADY_DELIVERED` con `delivered` (`personId`, `name`, `currency`, `amount`, `via`, y `deleted` si el locador está eliminado: se nombra igual, marcado) salvo que venga `acknowledgeLessorDebt: true`. Lo entregado se mide sobre la parte de ESTE cobro: `via: custody` es lo que salió de la custodia: se reconstruye por orden de llegada qué parte de cada cobro sigue en ella (cada entrada es un lote; cada entrega o compensación desde la custodia consume los lotes vigentes del más viejo al más nuevo; al anular un cobro su lote deja de estar vigente, y lo que sus compensaciones habían sacado vuelve al lote del que salió si sigue vigente o, si ese lote ya se anuló, a la cuenta de la inmobiliaria que lo cubrió, no a la custodia); `via: payout` es lo que el locador ya cobró por otra vía (estado de cuenta pagado, transferencia, entrega o adelanto): los pagos al locador posteriores al cobro consumen primero lo que tenía a favor antes y después su parte, y se informa el mínimo entre su parte y lo que tomaron. El 409 trae además, en cada fila, `balanceAfter` (el saldo con el que queda la cuenta corriente del locador en esa moneda) y `coverAccounts` (`currency`, `id`, `name`: la cuenta que pondrá lo que ya salió de la custodia). Con la confirmación, el locador queda debiendo ese importe (entra en su próximo estado de cuenta) y la parte de custodia ya entregada sale de la cuenta del cobro (`accountId`) si es de la inmobiliaria, aunque el cobro no le haya dejado movimientos; si no, de la cuenta de la inmobiliaria en la que entró o de su caja de esa moneda (nunca se crea una cuenta: sin ninguna, 409 `AGENCY_ACCOUNT_REQUIRED`). Un pago al locador cargado solo como movimiento de caja, sin asiento, no se ve como entregado; la cuenta corriente cierra igual con los contraasientos. Audita `payment.void` con el antes, el motivo, los ids de los movimientos y asientos originales y de sus contramovimientos y contraasientos, los punitorios revertidos y la deuda confirmada. Errores: 404 `PAYMENT_NOT_FOUND` (no es de esa liquidación), 409 `PAYMENT_ALREADY_VOIDED`, 409 `PAYMENT_FROM_DEPOSIT` (la aplicación del depósito no se anula), 409 `PAYMENT_HAS_INVOICE` con `invoices: [{ id, type, cbteTipo, puntoDeVenta, numero, currency, environment, total, credited, pending, requiresCreditNote }]` (un comprobante vigente del ambiente actual: una factura o una nota de débito del cobro mientras lo acreditado por sus notas de crédito emitidas sea menor que el original, con la misma cuenta por componente del tope de las notas de crédito; acreditada solo en parte sigue vigente. Primero la nota por lo pendiente, `POST /invoices/:id/void`, y después se anula el cobro. Un comprobante de OTRO ambiente, por ejemplo un simulado en un servidor real, no cuenta como vigente), 409 `PAYMENT_INVOICE_IN_PROGRESS` (hay una emisión de comprobante en curso sobre el cobro, o un CAE autorizado que no se pudo guardar y todavía no existe el comprobante de esa emisión; ver `POST /invoices/emission-attempts/:id/release`), 409 `PAYMENT_NOT_LAST`, 409 `LESSOR_SHARE_ALREADY_DELIVERED`, 409 `AGENCY_ACCOUNT_REQUIRED`. Devuelve la liquidación (DEF-251, DEF-273 a DEF-276). | Admin, Gerente, Liquidaciones |
| POST | `/liquidaciones/:id/close-without-payment` | «Cerrar sin cobro»: una liquidación enviada o vencida de total cero (el total nunca es negativo) pasa a Pagada sin pago ni recibo. Es la transición Enviada/Vencida → Pagada de la máquina de estados con su propio motivo y la única excepción a `LIQUIDACION_PAID_ONLY_BY_PAYMENTS`: queda con `closedWithoutPaymentAt` y `paidAt` vacío, no cuenta como pago puntual ni tardío en ninguna métrica, y se audita (`liquidacion.close-without-payment`). Una aprobada se envía primero. Si aun con total cero devenga algo para la inmobiliaria o los entes (gastos administrativos fijos, una comisión fija, renglones a su favor), responde 409 `CLOSE_WITHOUT_PAYMENT_HAS_CHARGES` con `charges` (`agency`, `ente`): nadie lo pagaría. Errores: 409 `LIQUIDACION_HAS_BALANCE` (tiene un total a cobrar), 409 `CANNOT_CLOSE_WITHOUT_PAYMENT` (otro estado), 409 `CLOSE_WITHOUT_PAYMENT_HAS_CHARGES` (DEF-278). | Admin, Gerente, Liquidaciones |
| POST | `/invoices/emission-attempts/:id/release` | Da por resuelto un intento de emisión sin resolver que ya no puede estar vivo (`{ reason }`, obligatorio), después de verificar en ARCA que el comprobante no existe o ya tiene su nota de crédito. Pasa el intento a `Liberado` (el número vuelve a estar disponible) y audita `emission-attempt-release` con el motivo, el CAE, el tipo, el punto de venta y el número; sobre un cobro la auditoría queda en el cobro y la anulación posterior la menciona (`releasedInvoicingClaims`). Errores: 404 `ATTEMPT_NOT_FOUND`, 409 `ATTEMPT_ALREADY_RESOLVED`, 409 `PAYMENT_INVOICE_IN_PROGRESS` (el intento todavía puede estar vivo), 409 `ATTEMPT_AUTHORIZED_NOT_SAVED` (autorizado por ARCA y sin guardar: no se libera, se reintenta o se guarda sin la referencia). Reemplaza a la liberación de marcas de emisión de cobros (R3). | Admin |
| POST | `/invoices/emission-attempts/:id/retry` | Reintenta ahora la conciliación de un intento sin resolver (`{ reason? }`): si ARCA autorizó, guarda el comprobante por el camino que revisa el cobro (fila bloqueada; si el cobro está anulado, queda «requiere nota de crédito»); lo ya recuperado no se guarda dos veces. Devuelve `{ id, outcome }`; sobre un intento ya recuperado, 409 `ALREADY_RECOVERED`. Reemplaza a la recuperación de marcas de cobros (H1). | Admin |
| DELETE | `/liquidaciones/:id` | Borra la liquidación en Borrador o En Revisión (libera sus orígenes); con pagos registrados o punitorios generados responde 409 `LIQUIDACION_HAS_PAYMENTS` o `LIQUIDACION_HAS_PENALTIES` y no borra nada. En los demás estados la anula, con el mismo control que la transición: con cobros vigentes, 409 `LIQUIDACION_HAS_ACTIVE_PAYMENTS`. | Admin, Gerente |

**Qué cuenta como alquiler.** La comparación del borrador con el contrato clasifica cada renglón por su tipo y por su origen (`sourceType`); la misma tabla está en el código (`rent-lines.ts`) y una prueba falla si aparece un tipo o un origen sin clasificar.

| Tipo | Qué es | Cuándo entra en la comparación |
|---|---|---|
| `Alquiler` | Alquiler | Siempre |
| `Ajuste`, `AjusteRetroactivo` | Diferencia de alquiler | Si se cargó a mano; no si lo aporta otro módulo (la corrección de un ajuste provisorio, `ContractAdjustment`, o la diferencia de un ajuste tardío del centro de carga, `PendingCharge`) |
| `Descuento` | Bonificación | Si es la del contrato o se cargó a mano; no si la aporta otro módulo (un crédito por ajuste, la devolución de un cargo, la diferencia de una boleta) |
| `Extra`, `Multa`, `Impuesto`, `Servicio`, `Cargo`, `Honorario` | Cargo ajeno al alquiler | Nunca |

| `sourceType` | Origen |
|---|---|
| sin valor | El alquiler generado, o un renglón cargado a mano antes de existir la marca `Manual` |
| `DeferredFirstMonth`, `ContractTermsVersion` | El generador, a partir del contrato (primer mes diferido, bonificaciones) |
| `Manual` | Cargado o editado a mano |
| `ContractAdjustment`, `ServiceBillAllocation`, `ServiceBillAllocationSurplus`, `Penalty`, `PendingCharge` | Otro módulo (correcciones de ajustes, boletas, punitorios, cargos). Un cargo con importe negativo (una devolución, o una nota de crédito que cargó Admin o Gerente con motivo) entra como `Descuento` de este origen: está fuera de la comparación del alquiler a propósito, porque es el camino legítimo de un crédito al inquilino |

Un renglón que alguna vez contó como alquiler o bonificación sigue contando aunque se le cambie el tipo. Un renglón que aporta otro módulo (los de la tabla) no se edita en tipo ni en importe: 409 `LINE_ITEM_FROM_OTHER_MODULE`; se puede quitar, y eso libera su origen. La clasificación de un renglón cargado a mano se evalúa sobre cómo queda después de editarlo.

**Corrección de un ajuste provisorio, mes por mes.** Un mes está en el tramo de un definitivo cuando su último cambio de alquiler es el provisorio que ese definitivo corrige; cambian el alquiler los ajustes aplicados (no los definitivos) y los convenios que lo fijan, y un convenio desde el mismo mes que el provisorio lo pisa. El tramo se mira como se aprobó el mes: un ajuste o un convenio cargados después de aprobarlo no lo cortan (con cobro retroactivo, sí un provisorio que ya tiene su definitivo; sin él, tampoco: el mes sigue en el tramo anterior), así que el resultado no depende del orden entre aplicar un ajuste tardío y generar; fuera del tramo, y en un mes que el contrato no factura, la cuenta no opina. Para cada mes del tramo, la diferencia que falta es lo que corresponde hoy por el contrato (neto de las bonificaciones de las reglas, con las reglas vigentes al aprobar el mes; con cobro retroactivo, con los ajustes de hoy, y sin él, solo con los aplicados hasta la aprobación y la cadena provisorio-definitivo) menos la base del mes (`approvedRentNet`: lo que correspondía al aprobar; con la casilla de cobrar la diferencia, lo que correspondía con el provisorio; una liquidación aprobada antes de este cambio no tiene base y queda fuera de la cuenta: se revisa a mano, `GET /liquidaciones/rent-differences/review`) menos lo ya cobrado como diferencia de ese mes (renglones de una corrección, origen `ContractAdjustment`, con `forPeriod` en liquidaciones no anuladas, y cargos de ese mes pendientes, cobrados por adelantado o imputados en una liquidación o en el egreso). Un importe que Admin o Gerente confirmó es la decisión sobre ese mes y no vuelve como cargo; con la casilla, queda pendiente solo la diferencia del provisorio contra el definitivo, y cualquier otra rebaja o recargo confirmado se respeta. Sin cobro retroactivo de lo emitido (`SinRetroactivo`), un mes aprobado antes de que se aplicara el provisorio no se corrige. Un mes ya emitido se arma con el fin que tenía al aprobarlo: la entrega registrada después de aprobar el mes de la entrega no lo prorratea (salió por el mes entero y la entrega lo deja como estaba), y la registrada antes sí; así la cuenta mide solo la diferencia del índice. Anular un cargo de diferencia (Admin o Gerente, con motivo, con el contrato bloqueado) deja el mes saldado, como un saldo que se puede deshacer (y deshacerlo reactiva el cargo); si el mes ya tiene un saldo vigente responde 409 `MONTH_ALREADY_SETTLED`. Un saldo así fuera de un tramo (un cargo tardío) también figura en el informe, como saldado, para poder deshacerlo. Se cobra, o se acredita como `Descuento` si es negativa, en la primera liquidación que se genere después de que exista, en un renglón `AjusteRetroactivo` por mes con `forPeriod` y origen `ContractAdjustment`; la generación bloquea primero la fila del contrato y cuenta adentro. Anular la liquidación que la traía, o quitar su renglón, la deja pendiente otra vez; anular la del mes después de cobrar su diferencia se informa (`annulled`). Un mes sin liquidación emitida espera a que se emita o a que Admin o Gerente la dé por saldada; sin una próxima liquidación, Admin o Gerente la convierte en un cargo (`POST /liquidaciones/rent-differences/charge`), que el egreso cobra y la cuenta reconoce. Un ajuste provisorio aplicado tarde sobre un mes ya emitido deja su diferencia como cargo de ese mes, calculado con las reglas con que se aprobó (un convenio retroactivo posterior no lo cambia), y la corrección posterior la descuenta. Al aplicarse un ajuste, cada borrador se recalcula por su lado y el cobro de la diferencia de los meses emitidos corre aunque falle alguno; los que fallan quedan en la auditoría (`refresh-after-adjustment-failed`, `charge-late-adjustment-failed`). Con la convención `SinRetroactivo`, una liquidación que se aprueba entre que se aplica un ajuste y que se recalculan los borradores queda con el alquiler anterior y sin diferencia, como manda esa convención; con `Retroactivo`, una liquidación que ya salió con el alquiler ajustado no lleva el cargo de la diferencia.

## Pagos

El registro de un pago ocurre siempre contra su liquidación; este módulo es de
consulta agregada.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/payments` | Extracto de cobros: `month` (`YYYY-MM`, por fecha de cobro; 400 si no es válido), `page` y `limit` (hasta 200), del más reciente al más viejo. Cada cobro trae `property`, `tenantName` y `voided`. Por defecto lista los cobros vigentes; con `includeVoided=true` también los anulados, marcados con `voided` y `voidedAt` (DEF-279). `totals` (por moneda) y `byMethod` (por moneda y medio) son del período entero y nunca cuentan los anulados (DEF-256). | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/payments/debt` | Deuda vencida y pendiente de la cartera por moneda, sin sumar monedas: `byCurrency: [{ currency, vencida: { count, monto }, pendiente: { count, monto } }]` con importes exactos (texto con 2 decimales), y las liquidaciones con su `saldo` (DEF-257). | Admin, Gerente, Liquidaciones, Lectura |

## Caja y cobros

Cuentas de la inmobiliaria, libro de movimientos, custodia, compensaciones y recibos
de cobro (ADR-0012). Los importes son siempre positivos; el sentido lo da
`direction` (`In`/`Out`). Una cuenta tiene una sola moneda (`ARS`, `USD`, `EUR`) y no
hay conversión implícita.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/financial-accounts` | Cuentas (`kind`: `Caja`, `Banco`, `Custodia`) con `balance`, y `totals` por moneda: `agency` (caja y banco), `custody` y `total` (suma la custodia solo si `cash.custodyInAgencyBalance`). Filtros `kind`, `currency`, `ownerPersonId`, `includeInactive`. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/financial-accounts` | Alta: `kind`, `name`, `currency` y, solo en una custodia (obligatorio), `ownerPersonId`. Una custodia por locador y moneda (409 `ACCOUNT_EXISTS`). | Admin, Gerente |
| PATCH | `/financial-accounts/:id` | Cambia `name` o `isActive`; una cuenta con saldo no se desactiva (409 `ACCOUNT_HAS_BALANCE`). | Admin, Gerente |
| POST | `/financial-accounts/:id/opening-balance` | Saldo inicial de una cuenta (caja, banco o custodia): `amount` (con signo, hasta 2 decimales), `date` opcional (fecha de corte; por defecto hoy) y `reason` (obligatorio). La moneda es la de la cuenta. Crea o corrige el único asiento `SaldoInicial` de la cuenta (movimiento `sourceType: OpeningBalance`) y deja la auditoría con el antes, el después y el motivo; reenviar lo mismo responde `changed: false` y no escribe nada; cero deja la fila con importe 0 (un movimiento de caja no se elimina; `movement` devuelve esa fila y el libro `GET /cash-movements` no la lista). Positivo entra, negativo sale (descubierto; no se admite en una custodia, 400 `CUSTODY_OPENING_NEGATIVE`). 409 `ACCOUNT_INACTIVE` en una cuenta dada de baja. No asienta nada en la cuenta corriente del locador. Devuelve `{ movement, changed, balance, currency }`. | Admin, Gerente |
| GET | `/cash-movements` | Libro paginado; filtros `accountId`, `category`, `contractId`, `from` y `to` (`YYYY-MM-DD`). Cada movimiento trae su cuenta y su contraparte. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/cash-movements` | Movimiento manual: `accountId` (caja o banco activos), `date`, `direction`, `amount`, `category` (`PagoEnte`, `PagoProveedor`, `Honorario`, `Gasto`, `ComisionEmpleado`, `Sena`), y opcionales `counterpartyId`, `contractId`, `note`. Toma la moneda de la cuenta. `PagoLocador` ya no es manual: lo escribe `POST /owners/:personId/payouts`. | Admin, Gerente, Liquidaciones |
| POST | `/cash-movements/conversion` | Conversión: `fromAccountId`, `toAccountId` (de distinta moneda), `date`, `amount` y `rate` (unidades de destino por unidad de origen, hasta 6 decimales). Escribe una salida y una entrada `Conversion` con el mismo `sourceId`; el importe de destino se redondea al centavo. Devuelve `{ out, in }`. | Admin, Gerente, Liquidaciones |
| POST | `/custody/:accountId/deliver` | Entrega al locador el efectivo en custodia: `date`, `amount` (sin él, todo el saldo) y `note`. Bloquea la cuenta hasta el commit y deja una `EntregaEfectivo` en la cuenta corriente del locador. Devuelve `{ movement, balance }`. | Admin, Gerente, Liquidaciones |
| GET | `/compensations` | Compensaciones de un cobro (`paymentId`) o de una persona (`personId`). | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/compensations` | Registra que `fromLessorId` recibió un cobro (`paymentId`, recibido por un locador) que le correspondía a `toLessorId` (locador del contrato). `amount` opcional (por defecto, lo que `to` figuraba cobrando en mano en el reparto, su parte más lo que debía por el cobro, menos lo ya compensado); `fromCustody: true` lo paga con la custodia de `from` y lo ingresa en `toAccountId` (por defecto, la caja de la moneda). `date` opcional (`YYYY-MM-DD`): fecha de los asientos y de la entrega de custodia; sin ella, los asientos van con la fecha del cobro y la entrega, con la de hoy. En la cuenta corriente resta a `from` y suma a `to` (`Compensacion`). | Admin, Gerente, Liquidaciones |
| GET | `/receipts` | Recibos de cobro paginados (`from`, `to`, `contractId`) con número, fecha, importe, inquilino, propiedad, medio y quién recibió; los de una cuota de honorarios traen `concept` y quien paga. | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/receipts/:id/pdf` | PDF del recibo con su número, el monto en letras y "por cuenta y orden" de los locadores. | Admin, Gerente, Liquidaciones, Lectura |

- **Categorías** del libro: `AlquilerCobrado` (cobros), `Custodia` (entradas y entregas de custodia), `Compensacion`, `Conversion`, `PagoLocador` (las escribe el sistema) y las manuales de la tabla. Una cuenta de custodia no admite movimientos manuales ni conversiones (`CUSTODY_ACCOUNT_RESERVED`).
- **Recibos.** Serie `RECIBO_COBRO` (una por inmobiliaria por defecto; `cash.receiptSeries` permite una por moneda o por cuenta), numerada con `document_sequences` en la transacción del cobro; distinta de la numeración de las liquidaciones (serie `RECIBO_LIQUIDACION`: conserva ese nombre técnico, pero numera la liquidación, no un recibo). Un cobro del locador no emite recibo salvo `cash.receiptWhenLessorReceives`.
- **Reparto guardado** (`payments.settlement`): `flow`, `buckets` (total, base y comisión, gastos, inmobiliaria, entes, locadores), `payment` (la parte de este cobro), `agencyCash`, `custodyTotal`, `enteHeldBy`, `positions` (por locador: `share`, `received`, `custody`, `balance`; positivo = la inmobiliaria le debe) y `compensations`. Si el reparto no se puede hacer y cobró la inmobiliaria sin custodia, el cobro se registra con `settlement: { error }`.

Códigos de error: `ACCOUNT_NOT_FOUND` (404), `ACCOUNT_INACTIVE` (409), `ACCOUNT_EXISTS` (409), `ACCOUNT_HAS_BALANCE` (409), `ACCOUNT_NOT_CUSTODY` (400), `CUSTODY_ACCOUNT_RESERVED` (400), `CUSTODY_EMPTY` (409), `CUSTODY_INSUFFICIENT` (409), `CURRENCY_MISMATCH` (400), `CONVERSION_SAME_CURRENCY` (400), `RECEIPT_NOT_FOUND` (404), `PAYMENT_NOT_FOUND` (404), `USER_NOT_FOUND` (404), `PAYMENT_EXTERNAL_REF_EXISTS` (409), y los del reparto (400): `SETTLEMENT_LESSOR_SHARES`, `SETTLEMENT_NEGATIVE_SHARE`, `SETTLEMENT_CURRENCY_MISMATCH`, `SETTLEMENT_INVALID_AMOUNT`, `COMPENSATION_REQUIRES_LESSOR_RECEIPT`, `COMPENSATION_SAME_LESSOR`, `COMPENSATION_OUT_OF_SCOPE`, `COMPENSATION_EXCEEDS_PAYMENT`.

## Morosidad y punitorios

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/penalties` | Punitorios calculados; `status` (`active`, `waived`) y `contractId` filtran. | Admin, Gerente |
| GET | `/penalties/delinquent-tenants` | Inquilinos con liquidaciones vencidas, con deuda y días de atraso: una fila por inquilino, propiedad y `currency` (no se suman monedas; DEF-257). | Admin, Gerente |
| GET | `/penalties/delinquent-tenants/count` | Cantidad de casos, para el panel. | Admin, Gerente |
| POST | `/penalties/preview` | Simula el punitorio de una liquidación (`debt`, `daysOverdue`, `config`); con `max_bna_or_daily`, `bnaAnnualPct` fija la TNA de la simulación. | Admin, Gerente |
| POST | `/penalties/:id/waive` | Condona un punitorio; el cuerpo `{ reason }` es obligatorio y la condonación queda auditada. Errores: 404 `PENALTY_NOT_FOUND`, 409 `PENALTY_ALREADY_WAIVED`, 409 `PENALTY_ALREADY_SETTLED`. | Admin, Gerente |
| POST | `/contracts/:id/penalties/waive-all` | Condona los punitorios activos y sin cobrar del contrato hasta `upTo` (`YYYY-MM-DD`, por defecto hoy); `{ reason }` obligatorio. Responde `{ waived, total, upTo }` y deja una fila de auditoría. | Admin, Gerente |
| POST | `/penalties/run` | Dispara la corrida de cálculo. | Admin |
| GET | `/tenants/me/penalty-config` | Parámetros de punitorios de la inmobiliaria. | Admin, Gerente |
| PUT | `/tenants/me/penalty-config` | Actualiza esos parámetros: `mode` (`daily_fixed`, `daily_percent`, `compound_percent`, `max_bna_or_daily`), `value`, `graceDays`, `maxMultiplier` y, solo con `max_bna_or_daily`, `bnaMultiplier` (2), `yearDays` (365 o 360) y `bnaRateKind` (`Nominal` o `Efectiva`) y `missingRateBehavior` (`AplicarPiso` o `Bloquear`); en cualquier modo, `partialPaymentAllocation` (`RentaPrimero` o `PunitorioPrimero`), `roundingMode` (`Total` o `Diario`) y `capBase` (`SaldoInicioMora` o `TotalOriginal`); sin ellas rige el primer valor. Un contrato puede fijar la suya en `termsPatch.penaltyConfig`. | Admin |

Existe además `POST /penalties/_run-now`, que fuerza la corrida diaria sin
esperar al planificador. Es solo de Admin y, además, el propio manejador rechaza
la petición con 403 salvo que el servicio corra en modo de prueba (`NODE_ENV=test`
o `E2E_TEST_MODE=1`): es una compuerta para las pruebas de extremo a extremo, no
un endpoint de operación.

## Cuenta corriente y estado de cuenta del locador

Asientos con signo por locador (positivo: la inmobiliaria le debe; negativo: se le
descuenta o ya lo recibió) y estado mensual consolidado por locador, mes y moneda
(ADR-0009). Las lecturas respetan la política de lectura del recurso `renditions`.
Conceptos (`type`): `SaldoInicial`, `Alquiler`, `Punitorio`, `ReintegroImpuesto`,
`Comision`, `Honorario`, `Cargo`, `PagoEnte`, `Transferencia`, `EntregaEfectivo`,
`CobroDirecto`, `Compensacion`, `Custodia`, `Ajuste`. Los asientos los escriben el
cobro, la compensación, la entrega de custodia, el pago al locador, la boleta
«Propietario» pagada por la inmobiliaria, los cargos al locador (al generar o emitir
el estado) y el saldo inicial; cada origen se asienta una sola vez por persona y
concepto.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/owners/balances` | Saldo de cada locador por moneda (`currency` filtra): `balance`, `custody` (efectivo en su custodia), `payoutDue` (lo que falta pagarle fuera de la custodia), `lastMovement` y `lastStatement` (último emitido: período, cierre, estado). Los locadores de algún contrato sin movimientos aparecen con saldo cero en ARS. | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/owners/:personId/ledger` | Movimientos de una moneda (`currency`, por defecto `ARS`; `from` y `to` `YYYY-MM-DD`; `page`, `limit` hasta 200) del más viejo al más nuevo, cada uno con `balance` (saldo después del movimiento), unidad, origen y estado que lo bloquea. Devuelve `person`, `currency`, `currencies` (las monedas con movimientos), `opening` (saldo anterior a `from`), `closing`, `custody` y la página. 404 `PERSON_NOT_FOUND`. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/owners/:personId/opening-balance` | Saldo inicial por moneda: `currency`, `amount` (con signo; cero no deja asiento), `date` opcional (por defecto hoy) y `reason` (obligatorio). Crea o corrige el único `SaldoInicial` de esa moneda y deja la auditoría con el antes, el después y el motivo. 409 `OPENING_BALANCE_LOCKED` si ya está en un estado emitido. | Admin, Gerente |
| POST | `/owners/:personId/payouts` | Pago al locador: `accountId` (caja o banco activos; una custodia da 400 `CUSTODY_ACCOUNT_RESERVED`), `method` (`Transferencia` o `EntregaEfectivo`), `amount`, `date` y `note`. En una transacción escribe el egreso `PagoLocador` de la cuenta y el asiento negativo. Devuelve `{ movement, entry, person, balance }`. Puede dejar el saldo negativo. | Admin, Gerente, Liquidaciones |
| POST | `/owner-statements/generate` | `period` (`YYYY-MM`, en la URL o el cuerpo) y `personId` opcional. Arma o recalcula el borrador de cada locador y moneda con asientos sin emitir hasta ese mes o con saldo arrastrado; antes asienta los cargos al locador del mes (según `ownerAccounts.lessorChargeTiming`). Devuelve `{ period, created, updated, skipped: [{ personId, currency, reason }], chargesPosted }`; `reason` es `STATEMENT_ALREADY_ISSUED` o `STATEMENT_PERIOD_CLOSED`. | Admin, Gerente, Liquidaciones |
| GET | `/owner-statements` | Estados paginados con filtros `period`, `personId`, `status` (`Borrador`, `Emitido`, `Enviado`, `Anulado`) y `currency`: locador, período, moneda, estado y `opening`, `credits`, `debits`, `payouts`, `closing`. | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/owner-statements/:id` | Detalle: el resumen, `from`/`to` del período, `totals` (con `initial`, los saldos iniciales del período), `custody` y `groups` (por unidad: `label`, créditos, débitos, pagos, neto y movimientos). Un borrador se recalcula al leerlo; con los cargos al emitir, los muestra con `provisional: true`. 404 `STATEMENT_NOT_FOUND`. | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/owner-statements/:id/pdf` | PDF para imprimir o compartir (`estado-de-cuenta-<locador>-<YYYY-MM>-<moneda>.pdf`), con cómo se lee el saldo; un borrador lleva marca de agua. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/owner-statements/:id/issue` | Emite: recalcula y bloquea los asientos (`statementId`). 409 `STATEMENT_NOT_DRAFT`, 409 `STATEMENT_PERIOD_CLOSED` (ya hay uno emitido de ese mes o posterior), 409 `STATEMENT_CHANGED` (los asientos cambiaron mientras se emitía). | Admin, Gerente, Liquidaciones |
| POST | `/owner-statements/:id/annul` | Anula con `reason` obligatorio y libera los asientos. Solo el último emitido de cada locador y moneda (409 `STATEMENT_NOT_LATEST`); 409 `STATEMENT_ALREADY_ANNULLED`. Los cargos asentados no vuelven a pendiente. | Admin, Gerente |

Una boleta, un saldo inicial o cualquier origen cuyos asientos estén en un estado
emitido no se cambia hasta anular el estado: 409 `OWNER_LEDGER_LOCKED`. Un cargo al
locador ya imputado no se libera (`POST /charges/:id/release`, 409
`CHARGE_IN_STATEMENT`). Opciones de la inmobiliaria en `operationalDefaults.ownerAccounts`:
`statementCloseDay` (`null` = fin de mes, o 1 a 28) y `lessorChargeTiming`
(`AlGenerarEstado` o `AlEmitirEstado`).

## Honorarios

Honorarios por operación (D10): alta de alquiler, renovación, venta, tasación y
gestión de reparación. Un honorario es de **una** persona que paga; cuando pagan dos
(inquilino y locador, o comprador y vendedor) se crea uno por cada una con el mismo
`groupId`. Los importes salen del motor `fee-engine` de `packages/shared`: `netAmount`
(honorario sin IVA, lo que se reparte con el coorretaje y el equipo), `vatAmount` y
`total` (lo que paga quien paga). Las cuotas son mensuales desde `firstDueDate` y
reparten el total por mayor residuo. Con `adjustInstallments`, el importe a cobrar de
cada cuota pendiente (`dueAmount`) sigue los ajustes aplicados al alquiler del
contrato: importe × alquiler a su vencimiento ÷ alquiler al inicio del tramo; al
cobrarla se guarda en `adjustedAmount`.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/fees/preview` | Propuesta con los valores por defecto de la inmobiliaria, sin guardar: `kind` y, según el caso, `contractId` o `contractPeriodId` (alta y renovación: base = total del contrato o del período según `fees.contractTotalMode`, porcentaje `fees.alta` o `fees.renovacion`, quién paga según `fees.payer` y `fees.lessorSharePct`), `propertyId`, `saleAsset` (`Construido`, `Lote`), `baseAmount` y `currency` (venta: `fees.ventaConstruido` o `fees.ventaLote` por parte, en dólares por defecto) o `valuationId` (tasación: `valuationUsd` dólares al titular de la propiedad). Devuelve base, porcentaje, moneda, quienes pagan con su parte, cuotas, ajuste, IVA, comisión del equipo por defecto, `contractTotal` (meses, si proyectó ajustes, si la regla es por índice) y `estimate` (total por persona). | Admin, Gerente |
| POST | `/fees` | Alta: `kind`, `basis` (`TotalContrato`, `ValorOperacion`, `MontoFijo`), `baseAmount`, `pct` (salvo monto fijo), `currency`, `payers` (`role`: `Inquilino`, `Locador`, `Comprador`, `Vendedor`, `Otro`; `personId`; `sharePct`), `payerMode` (`Reparto`: el honorario se reparte y las partes suman 100; `CadaParte`: cada uno paga el porcentaje completo), `vatMode` (`NoAplica`, `Incluido`, `Adicional`) y `vatPct`, `installments` (1 a 60), `firstDueDate`, `adjustInstallments` (solo con contrato), `shares` (coorretaje: `counterparty`, `pct`) y `staff` (`userId` o `personId`, `pct`), y opcionales `contractId`, `contractPeriodId` (toma su contrato), `propertyId`, `valuationId`, `notes`. Un honorario de alquiler necesita contrato (400 `CONTRACT_REQUIRED`). Un total en cero queda `SinCargo` y sin cuotas. Devuelve `{ items }`. | Admin, Gerente |
| GET | `/fees` | Honorarios paginados con cuotas (`dueAmount`), coorretaje y comisiones; filtros `kind`, `status` (`Pendiente`, `Parcial`, `Pagado`, `SinCargo`, `Anulado`), `payerRole`, `payerPersonId`, `contractId`, `propertyId` y `period` (`YYYY-MM`: con alguna cuota que vence en el mes). | Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte |
| GET | `/fees/installments` | Cuotas paginadas por vencimiento con su `dueAmount` y su honorario; filtros `kind`, `status` (`Pendiente`, `Pagada`, `Anulada`), `payerRole`, `contractId` y `period`. | Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte |
| GET | `/fees/:id` | Un honorario. 404 `FEE_NOT_FOUND`. | Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte |
| PATCH | `/fees/:id` | Cambia `notes`. | Admin, Gerente |
| POST | `/fees/:id/cancel` | Anula con `reason` un honorario sin cuotas cobradas (409 `FEE_HAS_PAYMENTS`) ni comisiones pagadas (409 `FEE_HAS_PAID_COMMISSIONS`); las cuotas pendientes quedan `Anulada`. | Admin, Gerente |
| POST | `/fees/:id/installments/:n/pay` | Cobra la cuota `n`: `settlement` `Caja` (por defecto: entra a `accountId` o a la caja o el banco de la moneda según `method`, como movimiento `In` `Honorario` con origen `FeeInstallment`, y emite un recibo de la serie de cobros) o `CuentaLocador` (solo si paga un locador del contrato, 400 `FEE_PAYER_NOT_LESSOR`: asiento `Honorario` negativo en su cuenta corriente, sin caja ni recibo), `date`, y opcionales `amount` (por defecto el `dueAmount`) y `note`. Deja el honorario `Parcial` o `Pagado`. 409 `FEE_INSTALLMENT_NOT_PENDING` o `FEE_CANCELLED`. | Admin, Gerente, Liquidaciones |
| POST | `/fees/:id/shares` | Coorretaje: `counterparty`, `pct` (del honorario sin IVA). Recalcula las comisiones sin pagar. | Admin, Gerente |
| DELETE | `/fees/:id/shares/:shareId` | Quita un coorretaje y recalcula las comisiones sin pagar. | Admin, Gerente |
| POST | `/fees/:id/staff-commissions` | Comisión de un integrante del equipo: `userId` o `personId` (uno solo), `pct`. | Admin, Gerente |
| DELETE | `/fees/:id/staff-commissions/:commissionId` | Quita una comisión sin pagar (409 `STAFF_COMMISSION_PAID`). | Admin, Gerente |
| GET | `/staff-commissions` | Comisiones del equipo de honorarios no anulados con su beneficiario y su honorario; filtros `paid` (`true`/`false`), `userId`, `personId`, `feeId`. | Admin, Gerente |
| POST | `/staff-commissions/:id/pay` | Paga la comisión desde `accountId` (caja o banco de la misma moneda, 400 `CURRENCY_MISMATCH`) en `date`: movimiento `Out` `ComisionEmpleado` con origen `StaffCommission`. 409 `STAFF_COMMISSION_PAID`. | Admin, Gerente |

- **Coorretaje y comisión del equipo.** Cada parte de coorretaje es su porcentaje
  del honorario sin IVA. La comisión del equipo es un porcentaje del neto de la
  inmobiliaria (honorario sin IVA menos coorretaje) o del honorario sin IVA, según
  `fees.staffCommissionBase` (`Neto` por defecto). Una comisión pagada no se
  recalcula.
- **Renovación.** `POST /contracts/:id/renew` con `fee` crea, en la misma
  transacción, un honorario `Renovacion` `MontoFijo` por ese importe sobre el período
  nuevo, a cargo de quien paga según `fees.payer` (400 `FEE_PAYER_NOT_FOUND` si el
  contrato no tiene a nadie), con las cuotas, el ajuste y el IVA por defecto desde el
  inicio del período.
- **Recibos y facturas.** Los recibos de honorarios comparten la serie de los cobros
  y aparecen en `GET /receipts` (con `concept`, quien paga y la propiedad; el filtro
  `contractId` los incluye) y en su PDF. `POST /invoices/emit` acepta
  `feeInstallmentId` para indicar la cuota que factura (404 `FEE_INSTALLMENT_NOT_FOUND`)
  y `GET /invoices` filtra por `feeInstallmentId`.

Códigos de error: `FEE_NOT_FOUND`, `FEE_INSTALLMENT_NOT_FOUND`, `FEE_SHARE_NOT_FOUND`,
`STAFF_COMMISSION_NOT_FOUND`, `CONTRACT_PERIOD_NOT_FOUND`, `VALUATION_NOT_FOUND`,
`USER_NOT_FOUND` (404); `CONTRACT_REQUIRED`, `PERIOD_CONTRACT_MISMATCH`,
`FEE_PAYER_NOT_LESSOR`, `PAYER_SHARES_NOT_100`, `INVALID_SHARES`,
`INVALID_STAFF_COMMISSION`, `INVALID_INSTALLMENTS`, `INVALID_TERM` (400);
`FEE_CANCELLED`, `FEE_HAS_PAYMENTS`, `FEE_HAS_PAID_COMMISSIONS`,
`FEE_INSTALLMENT_NOT_PENDING`, `STAFF_COMMISSION_PAID` (409).

## Ventas

Operaciones de venta (D14): de la captación a la escritura. La escritura no se gestiona:
queda como estado final (`Escriturada`) y su fecha. Una propiedad tiene a lo sumo una
operación abierta (409 `SALES_OPERATION_EXISTS`). Las rutas las escriben Admin, Gerente y
Ventas; las leen además Lectura. Devolver o retener una seña y pactar el honorario son solo
de Admin y Gerente. Cada alta y cada cambio de etapa, seña o documentación se audita.

| Método | Ruta | Descripción | Roles |
|---|---|---|---|
| GET | `/sales-operations` | Embudo paginado. Filtros: `status`, `open=true|false`, `propertyId`, `personId`, `exclusive`, `page`, `limit`. Cada operación trae la propiedad, las partes, las reservas y señas (con `expired` y `unresolvedMoney`), la documentación, los honorarios, `docProgress`, `nextExpiry` y `validTransitions`. | Admin, Gerente, Ventas, Lectura |
| GET | `/sales-operations/:id` | Una operación. 404 `SALES_OPERATION_NOT_FOUND`. | Admin, Gerente, Ventas, Lectura |
| GET | `/properties/:propertyId/sales-operations` | La operación abierta (si hay) y el historial de la propiedad. | Admin, Gerente, Ventas, Lectura |
| POST | `/sales-operations` | Alta: `propertyId`, `status` (`Captacion` o `Publicada`), `exclusive`, `price`, `currency` (USD por defecto), `agentUserId`, `parties[]` (`role`, `personId`, `sharePct`; cada lado suma 100), `notes`. Crea la lista de documentación del inmueble. 404 `PROPERTY_NOT_FOUND`, `PERSON_NOT_FOUND`, `USER_NOT_FOUND`; 409 `SALES_OPERATION_EXISTS`. | Admin, Gerente, Ventas |
| PATCH | `/sales-operations/:id` | Exclusividad, `price`, `agreedPrice`, `currency`, responsable y notas, mientras la operación esté abierta (409 `SALES_OPERATION_CLOSED`). | Admin, Gerente, Ventas |
| PUT | `/sales-operations/:id/parties` | Reemplaza compradores y vendedores. 400 si un lado no suma 100 o repite a una persona. | Admin, Gerente, Ventas |
| PATCH | `/sales-operations/:id/docs/:code` | Tilda (`done`) o anota (`notes`) un renglón de la documentación. 404 `DOC_CHECK_NOT_FOUND`. | Admin, Gerente, Ventas |
| POST | `/sales-operations/:id/transition` | Al pasar a `Escriturada` la operación de venta de la propiedad pasa a `Vendido` en la misma transacción (se crea si no existía; si está archivada no se toca) y sus avisos publicados pasan a `Pausado`; queda auditado. Cambio de etapa: `to` y, según la etapa, `reason` (obligatorio al cancelar), `boletoDate`, `escrituraDate` (no futura), `agreedPrice`, `docsOverrideReason`. | Admin, Gerente, Ventas |
| GET | `/sales-operations/deposits/pending` | Señas pendientes: pendientes de cobro, recibidas sin resolver y vencidas con dinero. Filtros `holder`, `status`. Trae `held`: el dinero recibido sin resolver por moneda y por quién lo guarda. | Admin, Gerente, Ventas, Lectura |
| POST | `/sales-operations/:id/deposits` | Alta de una reserva o seña: `kind`, `amount`, `currency` (la de la operación), `holder` (`Inmobiliaria`, `Vendedor` o `Escribano`; por defecto `sales.defaultDepositHolder`), `holderPersonId`, `payerPersonId`, `expiresAt` (una reserva sin fecha vence a los `sales.reservationDays`), `notes`. 409 `INVALID_STAGE_FOR_DEPOSIT`; 400 `EXPIRY_IN_PAST`. | Admin, Gerente, Ventas |
| PATCH | `/sales-operations/:id/deposits/:depositId` | Prorroga el vencimiento o cambia las notas de una reserva o seña viva. 400 `EXPIRY_REQUIRED`, `EXPIRY_IN_PAST`; 409 `DEPOSIT_CLOSED`. | Admin, Gerente, Ventas |
| POST | `/sales-operations/:id/deposits/:depositId/receive` | El dinero entró (`receivedAt`, `method`, `accountId`, `note`). Si lo guarda la inmobiliaria escribe un movimiento de caja de categoría `Sena` (entrada, con el comprador de contraparte); si no, solo se anota. 409 `DEPOSIT_NOT_PENDING`, `DEPOSIT_EXPIRED`. | Admin, Gerente, Ventas |
| POST | `/sales-operations/:id/deposits/:depositId/refund` | Devolución al comprador (`at`, `amount` hasta lo recibido, `method`, `note`). Si lo guarda la inmobiliaria sale un movimiento de caja `Sena` de la misma cuenta. Deja la seña `Devuelta`. 400 `REFUND_EXCEEDS_DEPOSIT`; 409 `NO_MONEY_TO_RESOLVE`. | Admin, Gerente |
| POST | `/sales-operations/:id/deposits/:depositId/forfeit` | Retención (`at`, `amount`, `note` obligatoria). Solo se registra: deja la seña `Retenida` y no mueve la caja. 400 `FORFEIT_EXCEEDS_DEPOSIT`; 409 `NO_MONEY_TO_RESOLVE`. | Admin, Gerente |
| GET | `/sales-operations/:id/fee-proposal` | Honorario sugerido: porcentaje por defecto según el tipo de inmueble (`fees.ventaConstruido`, 3 %; `fees.ventaLote`, 5 %), base (precio pactado o de publicación) y el pagador principal de cada lado. | Admin, Gerente |
| POST | `/sales-operations/:id/fee` | Crea el honorario de venta, uno por comprador y vendedor principal (cada parte paga el porcentaje), con `Fee.salesOpId` apuntando a la operación. Cuerpo opcional: `pct`, `baseAmount`, `installments`, `firstDueDate`, `payers[]`, `notes`. 409 `INVALID_STAGE_FOR_FEE`, `SALES_FEE_EXISTS`; 400 `PRICE_REQUIRED`, `PAYERS_REQUIRED`, `PAYER_NOT_PARTY`. El cobro sigue en `/fees`. | Admin, Gerente |

**Etapas.** `Captacion` → `Publicada` → `Reservada` → `SenaRecibida` → `Boleto` →
`Escriturada`; desde `Reservada` y `SenaRecibida` se vuelve a `Publicada`, y todas las
abiertas pueden pasar a `Cancelada`. Una transición no permitida da 400 `INVALID_TRANSITION`
con los destinos válidos. Reservar exige un comprador (409 `BUYER_REQUIRED`) y una reserva
viva (409 `RESERVATION_REQUIRED`); `SenaRecibida`, una seña recibida (409
`DEPOSIT_NOT_RECEIVED`); `Boleto`, `boletoDate` y la documentación obligatoria o
`docsOverrideReason` (409 `DOCS_PENDING`; la exigencia se apaga con
`sales.requireDocsForBoleto`); `Escriturada`, `escrituraDate` (400 `ESCRITURA_IN_FUTURE`). Volver a
`Publicada` o cancelar con dinero recibido sin resolver da 409 `DEPOSITS_UNRESOLVED`: primero
se registra la devolución o la retención. Al salir de la etapa las señas pendientes de cobro
pasan a `Vencida`; al escriturar las recibidas pasan a `Aplicada`.

**Vencimiento de reservas.** Un proceso diario (05:45, hora de Buenos Aires, por inmobiliaria) marca
`Vencida` a la reserva viva cuya fecha pasó y, si la operación estaba `Reservada` y no le queda
otra reserva o seña viva, la vuelve a `Publicada`. No devuelve ni retiene nada: el dinero ya
recibido sigue en las señas pendientes hasta resolverse. Es idempotente.

**Convenciones** (`operationalDefaults.sales`): `reservationDays` (7), `defaultDepositHolder`
(`Inmobiliaria`) y `requireDocsForBoleto` (`true`). Son conservadoras: el sistema registra y
nunca decide por su cuenta las reglas de pérdida de la seña, de devolución en doble ni de
quién se queda con el dinero.

## Llaves

Juegos de llaves por propiedad (D14). Siempre que un juego no está en la oficina tiene una
salida abierta; devolverlo la cierra. Cargan y mueven Admin, Gerente y Ventas; ven además
Soporte y Lectura.

| Método | Ruta | Descripción | Roles |
|---|---|---|---|
| GET | `/properties/:propertyId/keys` | Juegos de la propiedad con quién los tiene, `openMovement`, `overdue`, `daysOverdue` y las últimas 20 salidas. | Admin, Gerente, Ventas, Soporte, Lectura |
| POST | `/properties/:propertyId/keys` | Alta de un juego: `label`, `copies`, `location`, `holder` (`Oficina` por defecto), `holderPersonId`, `holderUserId`, `holderName`, `notes`. Si nace fuera de la oficina queda con su salida abierta. | Admin, Gerente, Ventas |
| GET | `/keys/:id` | Un juego. 404 `KEY_SET_NOT_FOUND`. | Admin, Gerente, Ventas, Soporte, Lectura |
| PATCH | `/keys/:id` | Nombre, copias, lugar, notas o baja (`isActive`; 409 `KEY_SET_OUT` si está fuera). | Admin, Gerente, Ventas |
| POST | `/keys/:id/check-out` | Salida: `holder` (no `Oficina`), `holderPersonId`, `holderUserId` o `holderName`, `reason`, `outAt`, `expectedReturnAt`. 409 `KEY_ALREADY_OUT`, `KEY_SET_INACTIVE`; 400 `DATE_IN_FUTURE`, `RETURN_BEFORE_OUT`. | Admin, Gerente, Ventas |
| POST | `/keys/:id/check-in` | Devolución: `returnedAt`, `location`, `notes`. El juego vuelve a la oficina. 409 `KEY_NOT_OUT`; 400 `DATE_IN_FUTURE`, `RETURN_BEFORE_OUT`. | Admin, Gerente, Ventas |
| GET | `/keys/out` | «Llaves fuera»: salidas abiertas, las de fecha de vuelta más antigua primero, con `overdue` y `daysOverdue`. Filtros `holder`, `propertyId`, `overdue=true`, `page`, `limit`. | Admin, Gerente, Ventas, Soporte, Lectura |

## Rendiciones al locador (histórico)

Las rendiciones por contrato quedan como histórico de solo lectura (ADR-0009): ya no
se generan, no cambian de estado, no se editan ni se envían. Se retiraron `POST
/renditions/generate`, `PATCH /renditions/:id/transition`, `POST
/renditions/:id/send`, `POST` y `DELETE /renditions/:id/line-items` y `PATCH
/renditions/:id/notes` (responden 404).

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/renditions` | Listado por locador y período. | Autenticado |
| GET | `/renditions/:id` | Detalle con los conceptos discriminados. | Autenticado |
| GET | `/renditions/:id/pdf` | Rendición en PDF. | Autenticado |

## Facturación electrónica

Los roles de este módulo se resuelven con tres conjuntos: la emisión, la
administración de emisores y de puntos de venta y el Libro IVA son de Admin,
Gerente y Liquidaciones; la lectura alcanza a todos los roles salvo Marketing,
es decir Admin, Gerente, Liquidaciones, Ventas, Soporte y Lectura; y el
certificado (verlo, subirlo, cambiarlo de ambiente) es exclusivo de Admin. En
la tabla, esos seis roles de lectura figuran como «Lectura». La web muestra
cada pantalla y cada pestaña solo a los roles que la API acepta
(`apps/web/src/lib/permissions.ts`), y una prueba compara las dos listas.

**Cuerpo de emisión.** `POST /invoices/preview`, `/emit` y `/emit-nc` reciben
el mismo cuerpo, validado por `EmitInvoiceDtoSchema` y `EmitNotaCreditoDtoSchema`
de `@realfy/shared` (el asistente de la web arma su cuerpo con el tipo de entrada
de ese esquema): `issuerId`, `ptoVta` (el número del punto de venta),
`cbteTipo` (1, 2, 3, 6, 7, 8, 11, 12, 13), `concepto` (1, 2 o 3), `cbteFch`
(`AAAA-MM-DD`, a no más de 5 días de hoy con productos y 10 con servicios),
`receptor` (`docTipo` 80, 86, 96 o 99; `docNro`; `businessName`;
`fiscalCondition`; `condicionIVAReceptorId`: 1, 4, 5, 6, 7, 8, 9, 10, 13, 15 o
16), los importes `impTotal`, `impNeto`, `impIVA`, `impTotConc`,
`impOpEx` e `impTrib` como **texto decimal** con hasta dos decimales (nunca un
número), `monId` (`PES` o `DOL`) con `monCotiz` como texto, `iva` (el desglose
por alícuota, que suma `impNeto` e `impIVA`), `tributos`, `opcionales`,
`renglones` (descripción, cantidad, precio unitario y alícuota de cada renglón,
como texto), `cbtesAsoc` y, con servicios, `fchServDesde`, `fchServHasta` y
`fchVtoPago`. El servidor no confía en lo que calculó el cliente: recalcula el
importe de cada alícuota (base × tasa, con un centavo de tolerancia), exige que la
suma de las partes dé `impTotal` exacta y que los `renglones`, si vienen, den
los importes; una clase C no lleva no gravado ni exento; el CUIT del receptor
lleva su dígito verificador; la condición frente al IVA coincide con su código;
la clase A va a responsables inscriptos y monotributistas y la B al resto;
`cbtesAsoc` y el período asociado son excluyentes; y los importes caben en la base
(13 enteros). Todo camino que emite (el asistente, la cuenta del locador y la
anulación) pasa por el mismo esquema dentro del servicio. Una nota de débito o de
crédito lleva el comprobante al que corresponde en `cbtesAsoc` (misma letra); la
de crédito va por `/emit-nc` y la factura y la nota de débito por `/emit`. Una nota de
débito sobre un comprobante de un cobro queda en ese cobro (lleva su `paymentId` aunque el
pedido no lo traiga): pasa por el bloqueo del cobro y, mientras no se acredite, impide anularlo.
Un reintento idempotente no deja otra fila de alta en la auditoría. El
emisor solo emite los tipos de su condición (responsable inscripto: A y B; los
demás: C). `clientRequestId` es la clave de idempotencia: un reintento con la misma
clave devuelve el comprobante ya emitido (cabecera `X-Idempotent-Replay`) y no
emite otro, también si los dos pedidos llegan a la vez; la misma clave para otro
comprobante (otro emisor, serie o receptor) es un 409 `IDEMPOTENCY_KEY_REUSED`: se compara
la huella del pedido ya validado, con las claves ordenadas y sin las fechas que cambian con
el día; un intento ya autorizado devuelve su comprobante aunque el importe se haya recalculado. La respuesta de la vista previa es
`{ nextNumero, payload, warnings }`.

**Emisión con reserva y conciliación (ADR-0022).** Antes de llamar a ARCA se guarda un
intento «en curso» (`EmissionAttempt`) con el número previsto, la clave, el cobro y la huella
del pedido, y se validan en esa misma reserva el cobro, la liquidación y la cuota de honorarios
(404 `PAYMENT_NOT_FOUND`, `STATEMENT_NOT_FOUND` o `FEE_INSTALLMENT_NOT_FOUND`). La llamada se hace
sin transacción abierta y el CAE se guarda en el intento apenas ARCA contesta. Si se corta en
el medio, el reintento con la misma clave guarda el comprobante desde el CAE ya conocido o, si
no se llegó a saber, **consulta a ARCA (`FECompConsultar`) antes de emitir otra vez**: un
número solo se libera tras dos respuestas «no existe» (602) separadas por 5 minutos; algo que no
tiene la forma esperada es «resultado desconocido», nunca «no existe». Un proceso cada cinco
minutos concilia los intentos sin resolver de todos los ambientes. La clave es por inmobiliaria
y ambiente: un intento ya autorizado devuelve su comprobante **solo si la huella del pedido coincide**; la
misma clave con cualquier otro contenido (importe, moneda, emisor, serie o receptor) es 409 `IDEMPOTENCY_KEY_REUSED`. Códigos:
409 `EMISSION_IN_PROGRESS` (hay otro comprobante de la serie en curso: reintentar),
504 `ARCA_OUTCOME_UNKNOWN` (ARCA no contestó: reintentar con la misma clave),
409 `ARCA_NUMBER_TAKEN` (el número ya lo usó otro comprobante), 422 `ARCA_REJECTED`
(rechazo definitivo, con `afipCode`), 500 `COMPROBANTE_PERSIST_FAILED` (ARCA autorizó y el
guardado falló: el CAE queda en el intento, estado `SinGuardar`), 409 `ENVIRONMENT_CHANGED`,
409 `ARCA_DESYNC` (la numeración de ARCA no coincide: ver la sincronización más abajo) y
409 `UNRESOLVED_ATTEMPTS` (hay emisiones sin resolver en la serie, o al cambiar de ambiente o
quitar el certificado).

**Fecha y errores previos al envío.** Antes de reservar se valida que la fecha del comprobante no sea anterior a la del último
comprobante de la serie y el ambiente (400 `CBTE_DATE_BEFORE_LAST`, con `lastDate`). Lo que falla antes de mandar el pedido a ARCA
(ticket, cliente, emisor) libera el número: nada llegó al organismo. Con el candado de producción apagado
(`ARCA_PRODUCTION_ENABLED` sin `1`), un certificado que figura en producción tampoco emite ni consulta (409
`ARCA_PRODUCTION_DISABLED`).

**Comprobantes externos.** Un comprobante con `origin: 'externo'` no se imprime (409 `EXTERNAL_VOUCHER_NOT_PRINTABLE`) ni admite nota de
crédito o anulación (409 `EXTERNAL_VOUCHER_NOT_CREDITABLE`), no cuenta como emitido por la plataforma en el panel ni en los informes y
lleva `receptorName` y `receptorFiscalCondition` nulos (ARCA no los devuelve). Un comprobante con `requiresCreditNote: true` se
guardó con su cobro ya anulado y hay que emitir una nota de crédito.

**Emisiones sin resolver y sincronización de la numeración (solo Admin).**
`GET /invoices/emission-attempts` lista los intentos `EnCurso` y `SinGuardar` con su estado, número,
CAE, importe y último error; `POST /invoices/emission-attempts/:id/retry` reintenta la conciliación
ya, sin esperar el margen, y responde `{ id, outcome }` con `authorized`, `released`, `pending` o
`failed`. `POST /invoices/numbering/sync` (`{ issuerId, ptoVta, cbteTipo, confirm: true }`; sin
`confirm` es 400) recorre desde el último número local + 1 hasta el último de ARCA, con un tope de
50 por llamada, y responde `{ recovered, external, remaining, arcaLast }`: lo que coincide con un
intento propio se recupera y el resto se registra como comprobante `origin: 'externo'`, solo con
lo que devuelve ARCA (sin receptor, sin cobros ni cuenta corriente). Queda auditado.

**Ambiente y fecha.** Cada comprobante guarda su `environment` (`simulado`,
`homologacion` o `produccion`), que forma parte de la numeración y que no cambia: lo
emitido fuera de producción lleva para siempre la marca de prueba en el PDF y no
entra al libro de producción. El listado, los informes, el tablero, la facturación por
cuenta del locador y la «factura vigente de un cobro» cuentan solo el ambiente actual
(`?environment=all` en el listado trae todos); en un servidor simulado (`ARCA_MOCK=1`) los
simulados sí cuentan. También guarda `cbteFch` (la fecha informada a ARCA,
día de Argentina; es la que usan el PDF, el QR y el Libro IVA), una copia del
emisor (`issuerCuit`, `issuerName`, `issuerFiscalCondition`, `issuerAddress`) y los
`items`. Con `ARCA_MOCK=1` ningún servicio real recibe nada, tampoco el padrón
(`GET /invoices/padron/:cuit` devuelve datos de relleno con `simulated: true`).
**Candado de producción:** sin `ARCA_PRODUCTION_ENABLED=1` en el servidor, subir o
reemplazar un certificado de producción y pasar a producción responden 409
`ARCA_PRODUCTION_DISABLED`; el cambio de ambiente también aplica los controles de CUIT de la
subida y se rechaza con emisiones sin resolver.

**Notas de crédito.** El comprobante original tiene que existir en el sistema, con
el mismo emisor y ambiente (409 `ORIGINAL_NOT_FOUND`), y la nota va al mismo
receptor (409 `CREDIT_NOTE_RECEPTOR_MISMATCH`) y con la misma letra. El tope se
calcula con el original bloqueado (`FOR UPDATE`) sumando las notas emitidas y las
que están en curso, en total y por alícuota: dos notas simultáneas desde puntos de
venta distintos no pueden superarlo (409 `CREDIT_NOTE_EXCEEDS_ORIGINAL`).

**XML de WSFEv1.** El detalle sale en el orden del WSDL
(`https://wswhomo.afip.gov.ar/wsfev1/service.asmx?WSDL`, tipo `FEDetRequest`), con
`CanMisMonExt` en moneda extranjera (en pesos no se informa) y el CUIT y la fecha
del comprobante asociado; una prueba compara el orden contra la lista tomada del
WSDL. Referencia: *Manual del desarrollador, WS de Factura Electrónica RG 4291,
versión 4.0, revisión del 17/03/2025*.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/invoices` | Listado de comprobantes. | Lectura |
| GET | `/invoices/:id` | Detalle con CAE y su vencimiento. | Lectura |
| GET | `/invoices/:id/pdf` | Comprobante en PDF. | Lectura |
| POST | `/invoices/preview` | Simula la emisión sin enviarla al organismo. Una nota de crédito pasa por el mismo tope que la emisión (lo ya acreditado por notas emitidas y en curso): por más de lo pendiente responde el mismo 409 `CREDIT_NOTE_EXCEEDS_ORIGINAL` con `remaining` (o el 422 del componente). | Admin, Gerente, Liquidaciones |
| POST | `/invoices/emit` | Emite una factura A, B o C. `paymentId` y `feeInstallmentId` (cuota de honorario que factura) son opcionales; la moneda sale de `monId` (`PES` o `DOL`). | Admin, Gerente, Liquidaciones |
| POST | `/invoices/emit-nc` | Emite una nota de crédito sobre un comprobante emitido por la plataforma (409 `ORIGINAL_NOT_FOUND` si no existe): queda vinculada a él, va al mismo receptor y letra y no puede superar lo que le queda por acreditar, en total y por alícuota (409 `CREDIT_NOTE_EXCEEDS_ORIGINAL`, con `remaining`). | Admin, Gerente, Liquidaciones |
| GET | `/invoices/emission-attempts` | Emisiones sin resolver (`EnCurso`, `SinGuardar`) con su estado y último error. | Admin |
| POST | `/invoices/emission-attempts/:id/retry` | Reintenta ya la conciliación de un intento (404 `ATTEMPT_NOT_FOUND`). Auditado. | Admin |
| POST | `/invoices/emission-attempts/:id/close` | Cierra un intento **simulado** sin resolver (`{ reason }` de 5 a 300 caracteres; 409 `ATTEMPT_NOT_SIMULATED` si no lo es). Auditado. Un intento simulado nunca traba el paso a homologación o producción. | Admin |
| POST | `/invoices/emission-attempts/:id/save-without-reference` | Guarda un comprobante autorizado por ARCA y no guardado sin la referencia perdida (cobro, liquidación o cuota borrados): `{ reason }`; responde `{ comprobanteId, lostReferences }`. 409 `ATTEMPT_NOT_UNSAVED` si el intento no está sin guardar. Auditado. | Admin |
| POST | `/invoices/numbering/sync` | Sincroniza la numeración de una serie con ARCA (`confirm: true` obligatorio): recupera lo propio y registra el resto como comprobante externo. Auditado. | Admin |
| POST | `/invoices/:id/void` | Anula un comprobante (factura o nota de débito) con una nota de crédito de su misma letra por lo que todavía no se acreditó (total, por alícuota y por componente: si ya hay notas parciales, lleva el saldo). Acepta `clientRequestId`: un reintento con la misma clave devuelve la misma nota (201 con `X-Idempotent-Replay: true`) aunque el original ya esté acreditado por completo; la clave de otro comprobante es 409 `IDEMPOTENCY_KEY_REUSED`. 409 `ALREADY_FULLY_CREDITED` si no queda nada (con otra clave) y `CANNOT_VOID_CREDIT_NOTE` si es una nota de crédito. | Admin, Gerente, Liquidaciones |
| GET | `/invoices/healthcheck` | Estado de la conexión con los servicios del organismo; incluye `simulated` y el ambiente del certificado. | Lectura |
| GET | `/invoices/environment` | `{ simulated, hasCertificate, isProduction, keyReadable }`: si la facturación es simulada (`ARCA_MOCK=1`, nada llega a ARCA), el ambiente del certificado y si su clave privada se puede leer (`false`: hay que volver a subirlo; `null` sin certificado), sin ningún dato de él. No exige el permiso `invoices` (excepción por diseño: ver «Quién ve qué dato sensible y por qué»). | Admin, Gerente, Liquidaciones, Ventas, Soporte, Lectura |
| GET | `/invoices/padron/:cuit` | Consulta de padrón por CUIT. | Lectura |
| GET | `/invoices/param-cache/:type` | Tablas de parámetros en caché. | Lectura |
| GET | `/invoices/certificate` | Metadatos del certificado cargado. | Admin |
| POST | `/invoices/certificate` | Carga o reemplaza el certificado (`certPem`, `keyPem`; `isProduction` solo para elegir el ambiente: sin él, reemplazar conserva el del certificado anterior y la primera subida es homologación). Valida que sea un X.509 PEM, que la clave corresponda al certificado (400 `KEY_CERTIFICATE_MISMATCH`), que esté vigente (`CERTIFICATE_EXPIRED`, `CERTIFICATE_NOT_YET_VALID`) y que su CUIT sea el del emisor propio (`CERTIFICATE_CUIT_MISMATCH`); un certificado de producción tiene que llevar el CUIT de su titular (`CERTIFICATE_CUIT_REQUIRED`) y ser el de un emisor activo. Reemplaza la fila existente, descarta el cliente y el ticket de acceso anteriores, y deja el registro de accesos (`certificate:uploaded` o `certificate:replaced`) y la auditoría, sin la clave. `isProduction: true` exige `confirmProduction: true` (400 `PRODUCTION_CONFIRMATION_REQUIRED`). La clave privada se guarda cifrada con su propia clave de datos (`keyDekWrapped`); un certificado guardado antes de eso informa `keyReadable: false`, no se puede usar (422 `CERT_KEY_UNREADABLE`) y hay que volver a subirlo. | Admin |
| PATCH | `/invoices/certificate/environment` | Pasa el certificado de homologación a producción o al revés (`isProduction`; producción exige `confirmProduction: true`). Registra quién lo cambió. Con `ARCA_MOCK=1` queda guardado pero no tiene efecto (`simulated: true` en la respuesta). | Admin |
| DELETE | `/invoices/certificate` | Borra el certificado. Responde 204. | Admin |
| GET | `/invoices/issuers` | Emisores dados de alta. | Lectura |
| POST | `/invoices/issuers` | Da de alta un emisor propio o delegado. | Admin, Gerente, Liquidaciones |
| PATCH | `/invoices/issuers/:id` | Edita un emisor. El CUIT de un emisor con comprobantes no se cambia (409 `ISSUER_CUIT_LOCKED`). | Admin, Gerente, Liquidaciones |
| DELETE | `/invoices/issuers/:id` | Baja lógica del emisor (deja de aparecer y de ofrecerse para emitir). 400 `ISSUER_HAS_COMPROBANTES` si ya emitió comprobantes. Dar de alta otra vez el mismo CUIT con `POST /invoices/issuers` lo reactiva sobre la misma fila (la delegación vuelve a `Pending`). | Admin, Gerente, Liquidaciones |
| POST | `/invoices/issuers/:id/verify-delegation` | Verifica la delegación del emisor. | Admin, Gerente, Liquidaciones |
| POST | `/invoices/issuers/:id/sync-pdv` | Sincroniza los puntos de venta con el organismo. | Admin, Gerente, Liquidaciones |
| GET | `/invoices/libro-iva` | Libros IVA Ventas generados, uno por emisor, período y ambiente, con todas sus versiones: `{ id, period, issuerId, issuerName, issuerCuit, environment, version, rowCount, generatedAt, presentedAt, fileName }`. No trae el enlace ni la clave del almacenamiento. | Admin, Gerente, Liquidaciones |
| POST | `/invoices/libro-iva/generate` | Cuerpo `{ period, issuerId?, environment?, confirmPresented? }`. Genera el libro del mes (`AAAA-MM`, no futuro) de cada emisor con comprobantes, como una **versión nueva** (la anterior se conserva). Por defecto es el de producción; en un servidor simulado, el simulado, con la leyenda de prueba en la hoja. Lista al receptor, convierte a pesos con la cotización de cada comprobante (con columnas de moneda y cotización) y las notas de crédito restan. 422 `LIBRO_IVA_EMPTY` si no hay comprobantes; 409 `LIBRO_IVA_PRESENTED` si la última versión está presentada y no se manda `confirmPresented: true`. Queda auditado. | Admin, Gerente, Liquidaciones |
| POST | `/invoices/libro-iva/:id/present` | Marca el libro como presentado (quién y cuándo): el proceso automático ya no lo regenera. Queda auditado. | Admin |
| GET | `/invoices/libro-iva/:id/download` | Entrega el archivo `.xlsx` de esa versión por la API (autenticado), con `Content-Disposition: attachment; filename="libro-iva-ventas-AAAA-MM-<CUIT>-v<n>.xlsx"` (`-prueba` si no es de producción) y `Cache-Control: no-store`. Deja en la auditoría quién lo bajó. 404 `LIBRO_IVA_NOT_FOUND`. El enlace directo al almacenamiento no se entrega. | Admin, Gerente, Liquidaciones |

### Facturación por cuenta del locador (ADR-0017)

La inmobiliaria factura el alquiler con la delegación de ARCA del locador (un emisor con `personId`), nunca a nombre propio. Qué se factura, cuándo y con qué IVA es configuración (`operationalDefaults.invoicing` y, por locador, `invoicingSettings`). Una cola por origen, locador y tipo evita que un fallo de ARCA rompa el cobro y que se facture dos veces. Los GET son de Admin, Gerente, Liquidaciones y Lectura.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/persons/:id/invoicing-settings` | Emisor delegado del locador (con su delegación y puntos de venta), lo que definió (`override`), los valores de la inmobiliaria (`agencyDefaults`), lo que rige (`effective`) y desde cuándo factura solo (`autoSince`). | Admin, Gerente, Liquidaciones, Lectura |
| PUT | `/persons/:id/invoicing-settings` | Define `scope` (`Alquiler`, `AlquilerPunitorios`, `TodoLocador`), `when` (`Manual`, `AlPagar`, `AlEmitirEstado`) y `vatPct` (0, 2.5, 5, 10.5, 21 o 27, IVA incluido); `null` vuelve a lo de la inmobiliaria. 409 `LESSOR_ISSUER_REQUIRED` sin emisor. | Admin, Gerente |
| POST | `/persons/:id/invoicing-issuer` | Da de alta (o reactiva) el emisor delegado con el CUIT, el nombre y la condición de la persona; admite `ingresosBrutos`, `activityStartDate` y `businessAddress`. 400 `PERSON_CUIT_REQUIRED`, `PERSON_FISCAL_CONDITION_REQUIRED` o `FISCAL_CONDITION_CANNOT_INVOICE`; 409 `LESSOR_ISSUER_EXISTS`. La delegación se verifica y los puntos de venta se traen con las rutas de emisores. | Admin, Gerente |
| GET | `/payments/:id/invoices` | Comprobantes y trabajos de facturación de un cobro. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/payments/:id/invoices` | Factura el cobro por cuenta de cada locador con emisor delegado (o del `personId` indicado): una factura por contrato, al inquilino, por la parte del locador. Idempotente. 409 `INVOICING_TRIGGER_MISMATCH` si el locador factura al emitir el estado; 422 `LESSOR_INVOICE_FAILED` con el motivo si falla (el cobro no cambia y el trabajo queda `Fallido`). | Admin, Gerente, Liquidaciones |
| GET | `/owner-statements/:id/invoices` | Comprobantes y trabajos de un estado de cuenta. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/owner-statements/:id/invoices` | Factura un estado emitido por cuenta de su locador. 409 `STATEMENT_NOT_ISSUED` o `INVOICING_TRIGGER_MISMATCH`; 422 si falla. | Admin, Gerente, Liquidaciones |
| GET | `/invoices/pending` | Cola de emisión: `status` (`Pendiente`, `Fallido`, `Emitido`, `Omitido`; por defecto pendientes y fallidos), `personId`, `page`, `limit`. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/invoices/pending/run` | Pone en cola lo que la configuración manda facturar solo (cobros o estados nuevos de locadores con delegación activa, desde que se activó y hasta 60 días atrás) y emite lo pendiente. `retryAll: true` reintenta también los que agotaron los 5 intentos automáticos; `personId` limita a un locador. Responde `enqueued`, `processed`, `emitted`, `skipped`, `failed` y `results`. Un proceso lo corre solo cada 30 minutos. | Admin, Gerente, Liquidaciones |

El listado `GET /invoices` admite `personId` (locador por cuyo emisor se emitió), `source` (`Payment`, `OwnerStatement` o `FeeInstallment`) y `ownerStatementId`. Anular un estado de cuenta deja en cola la nota de crédito de sus facturas (`creditNotes` en la respuesta de `annul`), que se emite con la cola.
| GET | `/invoices/issuers/:id/pdv` | Puntos de venta del emisor. | Admin, Gerente, Liquidaciones, Ventas, Soporte, Lectura |
| POST | `/invoices/issuers/:id/pdv` | Agrega un punto de venta. | Admin, Gerente, Liquidaciones |
| DELETE | `/invoices/pdv/:id` | Quita un punto de venta. | Admin, Gerente, Liquidaciones |

## CRM

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/leads` | Listado paginado y filtrable. | Autenticado |
| GET | `/leads/:id` | Detalle. | Autenticado |
| POST | `/leads` | Alta. | Admin, Gerente, Ventas |
| PATCH | `/leads/:id` | Edición de notas, presupuesto (`budget`, número o texto decimal mayor a cero con hasta 13 enteros y dos decimales, más es 400; `null` lo quita), moneda, propiedad de interés y origen. | Admin, Gerente, Ventas |
| GET | `/leads/assignable-users` | Usuarios activos a quienes se puede asignar un interesado: `id`, `firstName`, `lastName` y `role` (sin correo), de los roles que gestionan interesados (Admin, Gerente y Ventas). Es lo que usan el alta, la reasignación y el filtro de responsable, ya que `GET /users` es solo de Admin y Gerente. | Admin, Gerente, Ventas |
| PATCH | `/leads/:id/stage` | Mueve el lead a otra etapa del mismo embudo. Un interesado convertido o perdido no se mueve: 409 `LEAD_NOT_OPEN`. | Admin, Gerente, Ventas |
| PATCH | `/leads/:id/assign` | Asigna un responsable. Igual que `assignedToUserId` en el alta (`POST /leads`), el usuario tiene que existir en la inmobiliaria (404 `USER_NOT_FOUND`, también si es de otra), estar activo (400 `USER_INACTIVE`) y tener un rol que gestiona interesados: Admin, Gerente o Ventas (400 `USER_CANNOT_MANAGE_LEADS`). La edición (`PATCH /leads/:id`) no cambia el responsable. | Admin, Gerente, Ventas |
| POST | `/leads/:id/convert` | Convierte el lead en persona; la escritura es condicional al estado en curso (409 `LEAD_ALREADY_CONVERTED`/`LEAD_ALREADY_LOST` si otro pedido ya lo cerró) y el rol se crea en la misma transacción. | Admin, Gerente, Ventas |
| POST | `/leads/:id/lose` | Descarta el lead con motivo. | Admin, Gerente, Ventas |
| DELETE | `/leads/:id` | Elimina el interesado en forma lógica. | Admin, Gerente, Ventas |
| POST | `/leads/:id/restore` | Restaura un interesado eliminado: `{ leadId, stageChanged, lead }`. 409 `LEAD_PERSON_DELETED` con la persona eliminada (se restaura primero a la persona), `LEAD_PIPELINE_DELETED` con el embudo inexistente y `LEAD_NOT_DELETED` si ya está vivo (ver «Restauración» en Personas). | Admin, Gerente, Ventas |
| GET | `/leads/:leadId/interactions` | Historial de interacciones. | Autenticado |
| POST | `/leads/:leadId/interactions` | Registra una llamada, un correo o un mensaje. | Admin, Gerente, Ventas |
| GET | `/leads/:leadId/visits` | Visitas agendadas. | Autenticado |
| POST | `/leads/:leadId/visits` | Agenda una visita. | Admin, Gerente, Ventas |
| PATCH | `/leads/:leadId/visits/:visitId` | Actualiza una visita. | Admin, Gerente, Ventas |
| POST | `/leads/:leadId/send-email` | Envía un correo al lead a partir de una plantilla. El destinatario (`to`) tiene que ser el correo del interesado (400 `RECIPIENT_NOT_LEAD_EMAIL`). Si la plantilla está inactiva, 400 `TEMPLATE_INACTIVE`; Ventas no puede reemplazar el asunto ni el cuerpo (403 `TEMPLATE_OVERRIDE_FORBIDDEN`), solo elegir la plantilla y completar variables. Con el envío apagado en el servidor (`MESSAGING_MODE=off`) responde 409 `MESSAGING_OFF` y con una dirección fuera de la lista permitida, 409 `MESSAGING_NOT_ALLOWED`: no se envía ni se registra la interacción. Sin clave del proveedor, 400 `EMAIL_NOT_CONFIGURED`; un rechazo del proveedor, 400 `EMAIL_SEND_FAILED`. | Admin, Gerente, Ventas, Marketing |

### Embudos

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/pipelines` | Embudos configurados. | Autenticado |
| GET | `/pipelines/:id` | Detalle con sus etapas, cada una con `_count.leads` (los interesados vivos) y `deletedLeadCount` (los eliminados que siguen en ella: no se ven en el embudo, pero la etapa no se elimina sin moverlos). `GET /pipelines` trae los dos conteos también. | Autenticado |
| POST | `/pipelines` | Crea un embudo. | Admin, Gerente |
| PATCH | `/pipelines/:id` | Edita un embudo. | Admin, Gerente |
| DELETE | `/pipelines/:id` | Borra un embudo con sus etapas. Si tiene algún interesado, activo o eliminado, responde 409 `PIPELINE_HAS_LEADS` con `count`: los interesados no se pasan de un embudo a otro (cada tipo tiene sus etapas), así que no se pierden. Un embudo que ya no se usa se desactiva con `PATCH` (`isActive: false`). | Admin, Gerente |
| POST | `/pipelines/:id/stages` | Agrega una etapa. | Admin, Gerente |
| PATCH | `/pipelines/:pipelineId/stages/reorder` | Reordena las etapas. | Admin, Gerente |
| PATCH | `/pipelines/:pipelineId/stages/:stageId` | Edita una etapa. | Admin, Gerente |
| DELETE | `/pipelines/:pipelineId/stages/:stageId` | Quita una etapa y renumera las demás. Si tiene interesados, vivos o eliminados, hay que indicar `moveLeadsTo` (id de otra etapa del mismo embudo, en la consulta o en el cuerpo): sin él responde 409 `STAGE_HAS_LEADS` con `count`. Con destino mueve a todos los interesados, con sus interacciones y visitas, y deja la operación en la bitácora, en una sola transacción. Destino igual a la etapa o mal formado: 400; de otro embudo, de otra inmobiliaria o inexistente: 404 `TARGET_STAGE_NOT_FOUND`. Responde `{ deleted, movedLeads }`. | Admin, Gerente |

## Tickets

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/tickets` | Listado paginado. Filtros: `status`, `open=true` (todo lo que no está resuelto, cerrado ni cancelado, de propiedades que no están eliminadas: lo que cuenta el panel de inicio), `priority`, `assignedToUserId`, `propertyId`, `categoryId` y `q` (texto en título y descripción, sin distinguir mayúsculas). El orden es global y no cambia de página en página: primero los vencidos (`overdue`: plazo vencido y no cerrados), luego los abiertos (`open`) y al final los cerrados (`closed`: `Resuelto`, `Cerrado`, `Cancelado`); dentro de vencidos y abiertos por prioridad y vencimiento, dentro de cerrados el más reciente primero. Cada fila trae `group` y `meta.groupTotals` el total de cada grupo con los filtros aplicados. | Autenticado |
| GET | `/tickets/assignable-users` | Usuarios a quienes se puede asignar un ticket: activos de la inmobiliaria con rol que gestiona tickets (Admin, Gerente, Soporte). Devuelve `[{ id, firstName, lastName, role }]`. | Admin, Gerente, Soporte |
| GET | `/tickets/:id` | Detalle. | Autenticado |
| POST | `/tickets` | Abre un ticket. `visibleToTenant` (por defecto `false`) decide si el inquilino lo ve en su portal; el ticket del equipo es interno salvo que se marque. | Admin, Gerente, Soporte |
| PATCH | `/tickets/:id` | Edita el ticket, su responsable y su visibilidad (`visibleToTenant`). El `assignedToUserId` se valida: 404 `USER_NOT_FOUND` (no existe o es de otra inmobiliaria), 400 `USER_INACTIVE`, 400 `USER_CANNOT_MANAGE_TICKETS` (rol que no gestiona tickets); lo mismo al abrir el ticket. Un ticket `Abierto` al que se le da responsable pasa a `Asignado` (y avisa al inquilino que lo abrió, como `/transition`), y el responsable recibe una notificación `TicketStatusChanged` (no se avisa a quien se asigna a sí mismo). | Admin, Gerente, Soporte |
| POST | `/tickets/:id/transition` | Cambia el estado según la máquina de estados; un ticket con pagos al proveedor no se cancela (409 `TICKET_HAS_PAYMENTS`). Los estados con flujo propio no se alcanzan con este cambio: 409 `TICKET_USE_OWN_FLOW` hacia `Presupuestado` y `PresupuestoAprobado` (se llega cargando y aprobando el presupuesto, siempre, aunque el ticket reabierto conserve datos de antes); 409 `TICKET_NEEDS_PROVIDER` hacia `ProveedorAsignado` si el ticket no tiene proveedor; 409 `TICKET_NEEDS_ESTIMATE` hacia `PendienteAutorizacion` si no tiene estimado. | Admin, Gerente, Soporte |
| POST | `/tickets/:id/assign-provider` | Asigna un proveedor. | Admin, Gerente, Soporte |
| PATCH | `/tickets/:id/cost` | Carga el costo del trabajo; `costPayer` es `Inquilino`, `Locador`, `Inmobiliaria` o null (otro texto da 400). | Admin, Gerente, Soporte |
| POST | `/tickets/:id/estimate` | Anota el costo estimado (`amount`, `currency`). Si supera el límite (el pactado en la versión de reglas vigente del contrato, `repairPreauthLimitAmount` y su moneda, y sin él el de la inmobiliaria `repairs.preauthLimit`, en pesos; un estimado en otra moneda que el límite siempre se consulta) o el tope ya autorizado para el caso, y el caso no empezó, pasa a `PendienteAutorizacion`. Devuelve `{ ticket, requiresAuthorization, limit, limitCurrency, limitSource }` (`Contrato` o `Inmobiliaria`). 409 `TICKET_NOT_ESTIMABLE` si ya empezó. | Admin, Gerente, Soporte |
| POST | `/tickets/:id/preauthorize` | Registra la preautorización del locador (`amount` tope, `approvedByPersonId`, `channel`, `note`) y pasa a `Presupuestado`. 409 `TICKET_NOT_AWAITING_AUTHORIZATION`. | Admin, Gerente, Soporte |
| GET | `/tickets/:id/quotes` | Presupuestos del ticket, en orden de carga. | Autenticado |
| POST | `/tickets/:id/quotes` | Carga un presupuesto (`providerId`, `amount`, `currency`, `documentUrl`, `notes`); el primero pasa el caso a `Presupuestado`. 409 `TICKET_NEEDS_AUTHORIZATION` si espera la autorización, `TICKET_NOT_QUOTABLE` si ya se trabaja. | Admin, Gerente, Soporte |
| PATCH | `/tickets/:id/quotes/:quoteId` | Corrige un presupuesto pendiente. | Admin, Gerente, Soporte |
| DELETE | `/tickets/:id/quotes/:quoteId` | Quita un presupuesto pendiente. | Admin, Gerente, Soporte |
| POST | `/tickets/:id/quotes/:quoteId/reject` | Descarta un presupuesto pendiente (queda en el historial). | Admin, Gerente, Soporte |
| POST | `/tickets/:id/quotes/:quoteId/approve` | Aprueba el presupuesto: `approvedByPersonId` y `channel` (`WhatsApp`, `Telefono`, `Mail`, `Presencial`) son obligatorios; queda auditado (`ticket-quote-approve`). Los demás pendientes pasan a `Rechazado` y el ticket a `PresupuestoAprobado` con el proveedor y el importe aprobados. 409 `QUOTE_NOT_PENDING`, `TICKET_NOT_QUOTING`. | Admin, Gerente, Soporte |
| GET | `/tickets/:id/provider-payments` | Pagos al proveedor (movimientos `PagoProveedor` con origen en el ticket) y su total. | Autenticado |
| POST | `/tickets/:id/provider-payments` | Paga al proveedor desde una cuenta de la inmobiliaria (`accountId`, `amount`, `date`, `note`): un movimiento `Out` `PagoProveedor` con el proveedor como contraparte. Desde `PresupuestoAprobado` en adelante y mientras no esté imputado; no supera lo aprobado (409 `PAYMENT_EXCEEDS_APPROVED`); la cuenta es de la moneda del trabajo (400 `CURRENCY_MISMATCH`) y no de custodia (400 `CUSTODY_ACCOUNT_RESERVED`). | Admin, Gerente, Liquidaciones |
| POST | `/tickets/:id/impute` | Imputa lo pagado a quien lo soporta, **una sola vez**: `chargedTo` (por defecto el `costPayer` del ticket; 400 `PAYER_REQUIRED`), `targetPeriod` y `managementFee` (`mode` `None`, `Percent` con `pct` o `Fixed` con `amount`). Crea el cargo `Reparacion` (origen `Ticket`, beneficiario la inmobiliaria): al inquilino queda para su próxima liquidación, al locador para su estado y a la inmobiliaria nace `Imputado` (el pago ya es su gasto en la caja). Con honorario, otro cargo `HonorarioGestion` (no se admite si paga la inmobiliaria, 400 `FEE_NOT_APPLICABLE`). El porcentaje, si no se indica, es el del contrato (`ContractCommission.repairMgmtFeePct`) y, sin él, el de la inmobiliaria (`repairs.managementFeePct`, de fábrica 0); sin IVA. Si paga el locador y el contrato pacta el porcentaje, lo asienta el estado del locador al descontar la reparación: no se crea otro cargo (`feeCharge` null, `feeAppliedByStatement` con el porcentaje) y pedir un honorario propio da 400 `FEE_SET_BY_CONTRACT`. Devuelve `{ ticket, charge, feeCharge, total, currency }`. 409 `TICKET_ALREADY_IMPUTED`, `TICKET_NOT_IMPUTABLE`, `NO_PROVIDER_PAYMENTS`; 400 `CONTRACT_REQUIRED` si paga el inquilino y el ticket no tiene contrato. | Admin, Gerente, Liquidaciones |
| GET | `/tickets/:id/comments` | Comentarios y adjuntos. | Autenticado |
| POST | `/tickets/:id/comments` | Comenta, con una imagen adjunta opcional (campo `file`, hasta 10 MB; JPEG, PNG, WebP, GIF, AVIF o TIFF, otro tipo da 400 `UNSUPPORTED_IMAGE_TYPE`; la imagen se procesa y se sube antes de crear el comentario, y comentario y adjunto se guardan juntos, de modo que si algo falla no queda un comentario sin su imagen). `internalNote` (por defecto `true`) decide si es una nota interna o si el inquilino la ve en su portal; solo un comentario visible en un ticket visible le genera un aviso; en un ticket interno todo comentario queda como nota interna. Los avisos de cambio de estado tampoco salen si el ticket es interno. | Admin, Gerente, Soporte |
| POST | `/tickets/:id/photos` | Foto adjunta al abrir el ticket (campo `file`, mismas reglas de imagen que los comentarios). Queda como comentario con la visibilidad del ticket (interno: nota interna; visible: visible para el inquilino) y no genera ningún aviso al inquilino, para que abrir un ticket con varias fotos no le mande un mensaje por cada una. 400 `FILE_REQUIRED` sin archivo. | Admin, Gerente, Soporte |
| GET | `/ticket-categories` | Categorías de ticket. | Autenticado |
| POST | `/ticket-categories` | Crea una categoría. Si ya existe una con ese nombre dada de baja, la reactiva (misma `id`) y conserva el orden, el icono y el color que no se envían; `null` borra el icono o el color. Con una activa del mismo nombre, 400 `DUPLICATE_CATEGORY`. | Admin, Gerente |
| PATCH | `/ticket-categories/:id` | Edita una categoría. | Admin, Gerente |
| DELETE | `/ticket-categories/:id` | Borra una categoría. | Admin, Gerente |

## Puntaje de inquilinos

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/scoring/config` | Pesos de los componentes del puntaje. | Admin, Gerente |
| PATCH | `/scoring/config` | Actualiza los pesos. | Admin, Gerente |
| GET | `/scoring/persons/:personId` | Puntaje de una persona. | Admin, Gerente |
| PUT | `/scoring/persons/:personId` | Recalcula y guarda el puntaje. El total se computa siempre en el servidor. | Admin, Gerente |

## Panel

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/dashboard/stats` | Métricas generales de la cartera. Cada indicador usa la definición de la pantalla a la que lleva: `tickets.open` son los tickets no resueltos, cerrados ni cancelados (los mismos de `/tickets?open=true`: sin los de propiedades eliminadas); la ocupación se cuenta sobre la cartera de alquiler (propiedades con una operación de alquiler que no está archivada), no sobre las de solo venta; `agenda.totals` trae cuántos hay de cada grupo (`expiring`, `collections`, `tickets`) detrás de las cinco filas que muestra la agenda; `revenueTrend[].period` (`AAAA-MM`) deja escribir el mes en el idioma de la pantalla. Los importes no suman monedas: las cifras de dinero de la raíz son en pesos y `byCurrency` trae un bloque por cada otra moneda con contratos o liquidaciones (`monthlyRentRoll`, `collections`, `delinquency`); cada deuda de `agenda.collections` lleva su `currency`. | Autenticado |
| GET | `/dashboard/occupancy-trend` | Ocupación de los últimos doce meses. | Admin, Gerente |
| GET | `/dashboard/profitability` | Rentabilidad por propiedad: un renglón por propiedad y moneda (`currency`); los importes de monedas distintas no se suman. | Admin, Gerente |
| GET | `/dashboard/cash-flow` | Flujo de caja: un renglón por período y moneda (`currency`); nunca suma monedas. | Admin, Gerente, Liquidaciones |
| GET | `/dashboard/delinquency-rate` | Tasa de morosidad. | Admin, Gerente, Liquidaciones |
| GET | `/dashboard/fiscal` | Indicadores de facturación electrónica de los últimos 30 días. `byIssuer` trae una fila por emisor, moneda y ambiente (`currency`, `environment`, `count`): `invoiced` (facturas y notas de débito), `credited` (notas de crédito) y `totalAmount` (el neto: las notas de crédito restan). `certificate.keyReadable: false` avisa que hay que volver a subir el certificado. | Admin, Gerente |

## Reportes

El parámetro `:type` acepta `ownerStatement`, `propertyProfitability`,
`cashFlow`, `commissionSummary`, `pipelineAnalytics` y `morosidad`; cualquier
otro valor devuelve 400. `ownerStatement`, `commissionSummary` y los egresos de
`cashFlow` leen la cuenta corriente del locador; las rendiciones históricas siguen
sumando, con «(rendición histórica)» en la propiedad.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/reports/:type` | Reporte en JSON. Los reportes con importes (`ownerStatement`, `propertyProfitability`, `cashFlow`, `commissionSummary`, `morosidad`) traen una columna `moneda` y nunca suman monedas distintas: hay un renglón por moneda (y por mes en `cashFlow`) y `totals` es una lista `[{ moneda, values }]`, una por moneda; `summary` queda para lo que no es dinero (cantidades y tasas). `cashFlow` agrega `mesKey` (`AAAA-MM`) a cada fila. | Admin, Gerente, Liquidaciones |
| GET | `/reports/:type/excel` | El mismo reporte en Excel, con un renglón de total por moneda. `?lang=en` pone títulos y encabezados en inglés. | Admin, Gerente, Liquidaciones |
| GET | `/reports/:type/pdf` | El mismo reporte en PDF, con un renglón de total por moneda (`?lang=en` para inglés). | Admin, Gerente, Liquidaciones |
| GET | `/report-schedules` | Envíos programados, con el resultado del último intento: `lastAttemptAt`, `lastStatus` (`ok`, `partial`, `held` o `failed`) y `lastError` (un código y, a lo sumo, un dato corto sin direcciones de correo: `FILTERS_INVALID`, `REPORT_FAILED`, `UNKNOWN_REPORT_TYPE`, `OWNER_NOT_AVAILABLE`, `MESSAGING_OFF`, `NOT_IN_ALLOWLIST`, `EMAIL_NOT_CONFIGURED`, `EMAIL_REJECTED`). | Admin, Gerente |
| POST | `/report-schedules` | Programa un envío periódico (`reportType`, `frequency`, `recipients`, `format`, `filters`). Pide y valida lo que cada reporte exige: `ownerStatement` necesita `filters.ownerId`; `propertyId`, `contractId` y `pipelineId` son opcionales según el tipo y cada id tiene que existir (400 `REPORT_FILTERS_INVALID`, con `fields`: también cuando falta un filtro obligatorio, como el `ownerId` de un estado de cuenta; cualquier otro dato mal escrito es 400 `VALIDATION_ERROR`); el locador de un estado de cuenta tiene que estar vigente (uno eliminado se rechaza al crear el envío) y la propiedad puede estar eliminada. Si el locador se elimina después, el envío se desactiva con el motivo `OWNER_NOT_AVAILABLE` a la vista. Los envíos programados no pasan por la cola de mensajes (`/messaging`): con el modo del ambiente que frena el correo el envío queda retenido (`lastStatus: held`), el cronograma avanza y nada se acumula; la cola, en cambio, vence los mensajes pendientes que ya no corresponden. Una cosa no entra en la otra, así que no se contradicen. Un envío recurrente no fija fechas: el reporte toma su rango por defecto. | Admin, Gerente |
| PATCH | `/report-schedules/:id` | Edita un envío programado; si cambia el tipo o los filtros, lo que queda se valida igual que al crear. | Admin, Gerente |
| DELETE | `/report-schedules/:id` | Eliminación lógica (ADR-0020): el envío queda con `deletedAt` y `deletedById`, sale del listado, el proceso diario no lo toma y no se edita ni se vuelve a eliminar (404). `isActive` sigue diciendo solo si está pausado. No se restaura desde la interfaz. | Admin, Gerente |

El envío corre cada día a las 09:00 (hora de Buenos Aires). No se da por enviado lo que no llegó: si el reporte no se puede generar, o el correo no salió a ningún destinatario, `nextRunAt` no avanza (se reintenta en la corrida siguiente) y `lastStatus` queda `failed` con su motivo; si llegó a algunos, avanza y queda `partial` con cuántos no lo recibieron. Si el modo del ambiente frena el envío (`MESSAGING_OFF`, `NOT_IN_ALLOWLIST` o `EMAIL_NOT_CONFIGURED` para todos los destinatarios) el envío queda `held`: no se genera el archivo, `nextRunAt` avanza y el motivo queda a la vista. Un estado de cuenta cuyo locador ya no existe, está dado de baja o no es propietario falla con `OWNER_NOT_AVAILABLE`.

## Importación y exportación

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| POST | `/import/upload` | Sube el archivo y devuelve las columnas detectadas. Multipart, campo `file`. | Admin, Gerente |
| POST | `/import/validate` | Valida fila por fila con el mapeo de columnas elegido. | Admin, Gerente |
| POST | `/import/execute` | Confirma la importación de las filas válidas. | Admin, Gerente |
| POST | `/import/batches` | Importa o ensaya (`dryRun`) un lote JSON de `persons`, `properties`, `contracts`, `services` y `chargeRules` con upsert por `externalRef` (las reglas, por contrato, servicio y fecha). Devuelve el lote con el registro de cada fila. | Admin |
| GET | `/import/batches` | Lotes de la inmobiliaria, del más reciente al más antiguo (`limit`, hasta 200). | Admin |
| GET | `/import/batches/:id` | Un lote con su estado y sus totales por entidad. 404 si es de otra inmobiliaria. | Admin |
| GET | `/import/batches/:id/rows` | Registro por fila. Filtros `action` (`Creado`, `Actualizado`, `SinCambios`, `Error`) y `entity`; `limit` (500 por defecto, hasta 5000) y `offset`. Responde `{ data, total }`. | Admin |
| GET | `/import/batches/:id/rows/csv` | El mismo registro como CSV, una línea por error, con los mismos filtros. | Admin |
| GET | `/properties/export/csv` | Exporta propiedades a CSV. | Admin, Gerente, Ventas |
| GET | `/properties/export/excel` | Exporta propiedades a Excel. | Admin, Gerente, Ventas |
| GET | `/persons/export/csv` | Exporta personas a CSV. Las columnas de CUIT y de cuenta bancaria (banco, CBU, alias) que la política de lectura no le deja leer al rol no salen, y una línea al pie dice cuáles se omitieron (sin valores). | Admin, Gerente, Ventas |
| GET | `/persons/export/excel` | Exporta personas a Excel, con la misma regla: las columnas omitidas se nombran en la hoja «Información». | Admin, Gerente, Ventas |

### Lotes de importación desde el sistema anterior

`POST /import/batches` es la API que usan los scripts de migración (ADR-0015; el procedimiento está en `tesis/32-migracion.md`). El cuerpo es JSON de hasta 25 MB:

```json
{ "dryRun": true, "atomic": false, "kind": "SistemaAnterior",
  "persons": [], "properties": [], "contracts": [], "services": [], "chargeRules": [] }
```

- `dryRun` es obligatorio. Con `true` el lote corre entero y se deshace: las acciones devueltas son las que haría la ejecución. `atomic` (por defecto `false`) hace todo o nada: con una fila con error no se escribe nada y el lote queda `Fallido`. Sin `atomic`, cada fila va en su transacción y una con error no frena a las demás.
- Un cuerpo mal formado (campo desconocido, `dryRun` ausente, un arreglo que no es arreglo) responde 400 `VALIDATION_ERROR`. Cada fila se valida por separado: su error queda en el registro de la fila y la respuesta es 201.
- Se procesan en este orden: personas, propiedades (los edificios antes que sus unidades), contratos, servicios y reglas de traslado. Las referencias entre filas (`personExternalRef`, `propertyExternalRef`, `parentExternalRef`...) se resuelven por `externalRef` dentro de la inmobiliaria, y pueden apuntar a filas del mismo lote o de uno anterior.
- Idempotencia: la fila se busca por `[tenantId, externalRef]`. Los mismos datos dan `SinCambios`; un campo distinto, `Actualizado`. Lo que la fila no informa no se toca; los conjuntos hijos que informa (`owners`, `tenants`, `guarantors`, `lessors`) se reemplazan completos si difieren; `bankAccounts` y `adjustmentsHistory` se agregan y corrigen sin borrar.
- Respuesta: `{ id, status, dryRun, atomic, counts: { total, errors, byEntity }, rows: [{ entity, rowNumber, externalRef, action, entityId, errors }] }`.

**Persona** (`persons[]`). Obligatorio: `externalRef` y, según `personType` (`Fisica` por defecto), `firstName` o `businessName` (`Juridica`). Opcionales: `lastName`, `dni`, `cuit` (con dígito verificador), `fiscalCondition`, `email`, `phone`, `phone2`, `address`, `maritalStatus`, `nationality`, `payoutMethod`, `notes`, `roles[]` (se aseguran, no se quitan) y `bankAccounts[]` (`currency` por defecto `ARS`, `bank`, `cbu` de 22 dígitos, `alias`, `holder`, `isDefault`; se necesita `cbu` o `alias`). La cuenta se identifica por su CBU (o por su alias si no tiene).

**Propiedad** (`properties[]`). Obligatorio: `externalRef` y `type`. Opcionales: `title` (si falta se arma con la dirección o, al crear, con la referencia), `street`, `number`, `floor`, `unit` (se guarda como departamento), `city`, `province`, `zipCode`, `cadastralId`, `parentExternalRef` (el edificio) y `owners[]` (`personExternalRef`, `sharePct` de 0 a 100) como titularidad.

**Contrato** (`contracts[]`). Obligatorio: `externalRef`, `propertyExternalRef`, `status` (`Borrador`, `Activo`, `Vencido`, `Rescindido`, `Renovado`, `Archivado`), `startDate`, `endDate` (`YYYY-MM-DD` o ISO), `rentAmount` (el vigente) y `terms` con `adjustmentType` y `adjustmentPeriod`. Opcionales: `contractType` (`Alquiler`), `actualEndDate`, `currency` (`ARS`), `initialRent`, `depositAmount`, `notes`, `tenants[]` y `guarantors[]` (referencias de personas), `lessors[]` (`personExternalRef`, `payoutPct`, `capacity`, `payeeExternalRef`, `bankAccountCbu`, `needsReview`), `terms.adjustmentBase`, `terms.indexLagMonths` (al crear, el de la inmobiliaria; al actualizar, el guardado), `terms.fixedInitialMonths`, `terms.dueDay`, `terms.paymentFlow`, `terms.customPct`, `commission` (`type`, `percentage`, `fixedAmount`, `adminFee`), `adjustmentsHistory[]` (`periodNumber`, `appliedAt`, `previousAmount`, `newAmount`, `factor`; el período de cada ajuste se deriva de `appliedAt` y `periodNumber` es informativo: una fecha que no cae en el calendario del contrato o que es futura es `ADJUSTMENT_HISTORY_INVALID`; los períodos posteriores al último ajuste quedan pendientes aunque estén vencidos y reenviar el lote reconcilia el cronograma) y `selfManaged` (cobra directo el locador, flujo `TodoLocador` y sólo la comisión inicial como importe fijo). Un contrato `Activo` exige locadores que sumen 100 %, un inquilino (si es de alquiler) y ningún otro activo superpuesto en la propiedad; al importarlo la operación de alquiler de la propiedad queda `Alquilado`, sin enviar avisos. Un contrato histórico `Rescindido`, `Renovado` o `Archivado` entra cerrado del todo (inactivo, con fecha de cierre, sin cronograma pendiente y sin ocupar la propiedad); uno `Vencido` entra «sin decisión» (activo y sin fecha de cierre), a la vista en Vencimientos y en calidad de datos, y se regulariza con una prórroga, una renovación, la entrega o la rescisión. Un contrato ya cargado solo se archiva por lote.

**Servicio** (`services[]`). Obligatorio: `externalRef` (único por inmobiliaria, p. ej. `SRV-ACC-INQ-12-agua`), `propertyRef` (`externalRef` de la propiedad o del edificio), `serviceType` (`Electricidad`, `Gas`, `Agua`, `Internet`, `Expensas`, `Municipal`, `ImpuestoInmobiliario`, `Otro`), `amount` (0 o más) y `dueDay` (1 a 31). Opcionales: `providerName` y `accountNumber` (texto o `null`), `providerKey` (clave del catálogo de boletas, ver abajo, o `null`), `currency` (`ARS`), `billingFrequency` (`Mensual`, `Bimestral`, `Trimestral`, `Anual`; `Mensual`), `hasAnnualOption` (`false`), `isActive` (`true`) y `notes` (texto o `null`). Un servicio ya cargado no cambia de propiedad (`PROPERTY_STATE_CONFLICT`). Con `providerKey` la cuenta se guarda normalizada con el formato del proveedor (`1100-0000-0001` en Rentas queda `110000000001`), igual que en el alta manual, y es así como la boleta lo encuentra; sin `providerKey` se guarda tal cual. Errores de fila: `UNKNOWN_PROVIDER_KEY` (la clave no está en el catálogo), `INVALID_PROVIDER_ACCOUNT` (la cuenta no tiene el formato del proveedor) y `PROVIDER_SERVICE_TYPE_MISMATCH` (el proveedor no emite ese tipo de servicio). Si la fila no trae `providerKey` y el servicio ya tenía uno, la cuenta nueva se normaliza con ese.

**Regla de traslado** (`chargeRules[]`), la que dice quién paga el servicio en un contrato. Obligatorio: `contractRef` (`externalRef` del contrato), `serviceRef` (`externalRef` del servicio, del mismo lote o de uno anterior), `payer` (`Inquilino`, `Inmobiliaria`, `Propietario`) y `validFrom` (`YYYY-MM-DD`). Opcionales: `splitMode` (`Porcentaje`, `Consumo`, `Fijo`; `Porcentaje`), `tenantSharePct` (0 a 100; 100), `fixedAmount` (obligatorio y mayor que 0 con `Fijo`; en los otros modos se ignora), `paymentPlan` (`Mensual`, `Anual`; `Mensual`), `annualRecovery` (`Unico`, `Prorrateado`; `Prorrateado`), `annualInstallments` (1 a 12; 12), `annualDiscountBeneficiary` (`Inquilino`, `Locador`, `Inmobiliaria`; `Inquilino`), `remainingInstallmentsOnEnd` (`CobrarEnLiquidacionFinal`, `Descartar`) y `notes`. La regla se identifica por `[contrato, servicio, validFrom]`: los mismos datos dan `SinCambios`; con la misma fecha y otros valores se corrige en su lugar (salvo que ya se haya usado en una liquidación: `CHARGE_RULE_IN_USE`); con otra fecha y otros valores nunca se pisa la vigente: se cierra el día anterior y se crea la versión nueva, y con otra fecha pero los mismos valores no se agrega nada. El servicio debe ser de la propiedad del contrato o de su edificio (`SERVICE_NOT_APPLICABLE`) y `validFrom` no puede ser anterior al inicio del contrato (`INVALID_DATES`). La importación no exige el acuerdo `CambioCargo` que sí pide el alta manual en un contrato en vigencia, porque carga el estado ya pactado. En el registro, la referencia de la fila es `contractRef|serviceRef|validFrom`.

Códigos de error por fila (`errors[].code`): `VALIDATION_ERROR`, `REFERENCE_NOT_FOUND`, `REFERENCE_INACTIVE` (la persona o propiedad referenciada está eliminada), `EXTERNAL_REF_DELETED` (el alta de una persona o propiedad con la `externalRef` de una eliminada: no se crea otra), `DUPLICATE_IN_BATCH`, `DUPLICATE_KEY`, `INVALID_DATES`, `LESSOR_SHARES_INVALID`, `MISSING_INQUILINO`, `OVERLAPPING_ACTIVE_CONTRACT` (la misma regla que activar por la API: otro alquiler activo en esas fechas, un rescindido pendiente de entrega o uno cerrado cuya entrega es posterior al inicio), `ADJUSTMENT_HISTORY_INVALID`, `MISSING_ADJUSTMENT_PCT` (ajuste `Custom` o `FixedPercent` sin `terms.customPct`), `RENT_MISMATCH`, `PROPERTY_STATE_CONFLICT`, `SERVICE_NOT_APPLICABLE`, `CHARGE_RULE_IN_USE` e `INTERNAL_ERROR`.

### Calidad de datos

Detecta lo que conviene corregir después de una migración (`tesis/32-migracion.md`). Cada control es una función pura sobre filas leídas por inmobiliaria; nada se guarda ni se marca como resuelto.

| Método | Ruta | Descripción | Roles |
|---|---|---|---|
| GET | `/data-quality` | Cantidad de hallazgos por control: `{ generatedAt, total, checks: [{ check, group, severity, count }] }`. | Admin, Gerente |
| GET | `/data-quality/:check` | Hallazgos de un control, paginados (`page`, `limit` hasta 200, por defecto 25). 400 `UNKNOWN_CHECK` si el control no existe. | Admin, Gerente |
| POST | `/data-quality/persons/merge/preview` | Qué se movería y qué se descartaría al unir `{ keepId, mergeIds }`, con las mismas reglas que la unión y sin cambiar nada. | Admin, Gerente |
| POST | `/data-quality/persons/merge` | Une personas repetidas en `keepId`. Transaccional y auditada (antes y después de cada persona). Con el criterio del alta: un CUIT de una unida que ya es de otra persona (viva o eliminada) no se copia a la conservada, y un DNI que solo tiene otra persona eliminada tampoco (se informan en `fillSkipped: [{ field, conflictingPersonId }]`); un DNI que también tiene otra persona viva sí se copia, porque el DNI no es único entre vivas, y se informa en `fillShared: [{ field, sharedWithPersonId }]`. Las personas ya unidas con otra no cuentan como «otra persona»: en una unión en cadena el documento pasa a la última conservada. | Admin |

Controles (`check`): `duplicate-cuit`, `duplicate-dni`, `duplicate-cbu`, `duplicate-phone`, `duplicate-email`, `duplicate-name`, `lessors-sum`, `ownership-sum`, `property-no-owner`, `owner-no-bank-account`, `lessor-no-tax-id`, `contract-expired-undecided`, `contract-essentials`.

Cada hallazgo es `{ id, check, severity: 'error' | 'warning', entityType, entityId, label, fields, link, members?, details? }`. `link` es la ruta de la web donde se corrige; en los duplicados, `members` trae todas las personas del grupo y `details` el valor repetido normalizado.

Normalización para comparar (la clave no se guarda): CUIT y CBU, sólo dígitos (11 y 22); DNI sin puntos ni ceros a la izquierda, o el que lleva el CUIL de una persona física (prefijo 20, 23, 24 o 27); correo en minúsculas y sin espacios; nombre sin tildes, signos ni mayúsculas y con las palabras ordenadas (coincidencia exacta del normalizado: no hay búsqueda por parecido porque la base no tiene `pg_trgm`); teléfono a sus 10 dígitos nacionales: se sacan el `00`, el `54` del país, el `0` de discado, el `9` de celular que sigue al `54` y el `15` que sigue al código de área (2, 3 o 4 dígitos). Dos personas con el mismo nombre pero CUIT o DNI distintos no se agrupan. Un número sin área no se compara con uno que la tiene.

Unión de personas: `{ keepId, mergeIds[1..10] }` (UUID, sin repetir ni incluir a `keepId`). Las referencias a la persona (contratos, locadores y apoderados de cobro, titularidades, cuentas, documentos, roles, poderes, consultas, cargos pendientes, reclamos y sus comentarios, sesiones e invitaciones del portal, rendiciones, movimientos de caja, compensaciones, custodias, cuenta corriente y estados de cuenta) pasan a `keepId`; las filas con clave única que ya existen en la conservada (un rol, una parte del mismo contrato y rol, una cuenta con el mismo CBU) se descartan. Las unidas quedan eliminadas en forma lógica (`deletedAt`, `mergedIntoId` = `keepId` e `isActive` falso), sin CUIT y con una nota. Respuestas: 201 con `{ keepId, mergeIds, items, discarded, merged }`; 404 `PERSON_NOT_FOUND`; 409 `MERGE_CONFLICT` con `conflicts: [{ entity, field, count }]` si una persona está eliminada, si las dos tienen una fila que no se puede combinar (perfil de proveedor, acceso al portal, puntaje de inquilino, rendición del mismo contrato y período, custodia de la misma moneda, asiento de cuenta corriente del mismo origen y concepto, estado de cuenta del mismo mes y moneda) o si hay un poder entre ellas. Si lo único que choca es que las dos tienen acceso activo al portal de inquilinos, el 409 es `MERGE_PORTAL_CREDENTIALS` (desactivar el acceso de la que no se conserva con `POST /persons/:id/portal-access/deactivate` y volver a unir): un acceso desactivado de una persona unida no choca y queda con ella, y si la conservada tiene el suyo desactivado, el único activo de las unidas pasa a ella (su fila toma la contraseña y el estado; el estado anterior queda en la auditoría, sin la contraseña).

## Plantillas de correo

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/email-templates` | Listado. Admin, Gerente y Marketing ven todas; Ventas solo las activas (es lo que necesita para enviar). | Admin, Gerente, Ventas, Marketing |
| GET | `/email-templates/:id` | Detalle. | Admin, Gerente, Marketing |
| POST | `/email-templates` | Alta. | Admin, Gerente, Marketing |
| PATCH | `/email-templates/:id` | Edición. | Admin, Gerente, Marketing |
| DELETE | `/email-templates/:id` | Eliminación lógica (ADR-0020): la plantilla queda con `deletedAt` y `deletedById`, sale del listado (también para Ventas) y de la ficha, no se usa para enviar (404 `TEMPLATE_NOT_FOUND`) y no se edita ni se vuelve a eliminar (404). Su nombre queda libre (único parcial, solo entre las vivas; dos vivas con el mismo nombre siguen respondiendo 400 `TEMPLATE_NAME_EXISTS`). No se restaura desde la interfaz. | Admin, Gerente, Marketing |
| POST | `/email-templates/:id/preview` | Previsualiza la plantilla con datos reales. | Admin, Gerente, Ventas, Marketing |

## Mensajería

Mensajes salientes por correo y WhatsApp a través de la bandeja de salida
(ADR-0013). Ninguna operación manda un mensaje en el momento: lo encola con una
clave de idempotencia (`<tipo>:<id>:<canal>`) y un proceso programado lo despacha
cada minuto según el modo del ambiente (`MESSAGING_MODE`: `off` por defecto,
`allowlist` o `live`), el consentimiento y el horario permitido
(`operationalDefaults.messaging`, por defecto `{ fromHour: 9, untilHour: 20 }`
en hora de Buenos Aires, solo para los mensajes a la cartera). Encolan mensajes:
la liquidación al pasar a `Enviada` (correo al inquilino), las invitaciones de
usuarios, los avisos al equipo de los procesos diarios (correo), los cambios de
estado y comentarios del equipo en un ticket del portal (al inquilino, por
WhatsApp si dio el alta o si no por correo) y `POST /outbox/send`.

Estados (`status`): `Pending`, `Sending`, `Sent`, `Delivered`, `Read`, `Failed`,
`Blocked`, `Cancelled`, `Expired` (vencido sin enviar). `statusReason` dice por qué uno sigue pendiente o quedó
bloqueado o vencido: `EXPIRED_WHILE_OFF`, `MESSAGING_OFF`, `PROVIDER_NOT_CONFIGURED`, `QUIET_HOURS`,
`NOT_IN_ALLOWLIST`, `OPTED_OUT`, `NO_OPT_IN`. `error` trae el rechazo del

Un mensaje pendiente más viejo que `MESSAGING_MAX_PENDING_HOURS` (24 horas por defecto) desde que debió salir (`scheduledAt`: la creación, o la hora programada si era a futuro) no se despacha nunca solo, tenga o no `firstHeldAt` (dato informativo) y sea cual sea su motivo actual: el despachador lo pasa a `Expired` con `EXPIRED_WHILE_OFF` (lo frenaba el envío apagado) o `EXPIRED_HELD` justo antes de enviar, avisa a la gerencia y libera la consulta de la bandeja que esperaba esa respuesta. La única excepción es la invitación al equipo (enlace de un solo uso). Se ven con `GET /outbox?status=Expired` y se reenvían a mano, de a uno, con `retry` (reinicia `scheduledAt`).
proveedor de un `Failed` (`ATTACHMENT_UNAVAILABLE: …` si el PDF ya no se puede
generar; `INTERRUPTED: …` si el despacho se cortó mientras lo mandaba). Las
variables con secretos (el enlace de una invitación) se devuelven como
`[oculto]`.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/outbox` | Bandeja de salida paginada, del más nuevo al más viejo, con filtros `status`, `channel`, `personId`, `relatedType` (`Receipt`, `OwnerStatement`, `Liquidacion`, `UserInvitation`, `Notification`, `Ticket`, `TicketComment`) y `relatedId`. Cada mensaje: canal, persona, dirección, plantilla, variables, estado, motivo, error, intentos, próximo intento y fechas. | Admin, Gerente, Liquidaciones, Lectura, Ventas, Soporte |
| POST | `/outbox/send` | Manda un documento a su destinatario: `{ kind: 'Receipt' \| 'OwnerStatement', id, channel: 'Email' \| 'WhatsApp' }`. Un recibo va al inquilino del contrato o a quien pagó el honorario; un estado de cuenta, al locador, solo emitido (400 `OWNER_STATEMENT_NOT_ISSUED`). Pedirlo dos veces devuelve el mismo mensaje. 400 `NO_CONTACT_ADDRESS` (la persona no tiene mail o celular válido), `NO_RECIPIENT`; 404 `RECEIPT_NOT_FOUND`, `OWNER_STATEMENT_NOT_FOUND`. El estado de cuenta pasa a `Enviado` cuando el mensaje sale. | Admin, Gerente, Liquidaciones |
| POST | `/outbox/:id/retry` | Vuelve a encolar un `Failed`, `Blocked`, `Cancelled` o `Expired` desde cero (se revisan otra vez el modo, el consentimiento y el horario). 400 `MESSAGE_NOT_RETRYABLE`; 400 `MESSAGE_EXPIRED` si llevaba un enlace de un solo uso ya borrado (se reenvía la invitación). | Admin, Gerente |
| POST | `/outbox/:id/cancel` | Cancela un `Pending` o `Blocked` (uno `Expired` ya no sale solo: se reenvía con `retry`). 400 `MESSAGE_NOT_CANCELLABLE` si ya salió o el despacho lo está mandando. | Admin, Gerente |
| POST | `/outbox/_run-now` | Una vuelta del despacho para la inmobiliaria del pedido. Solo con `NODE_ENV=test` o `E2E_TEST_MODE=1`. | Admin |
| GET | `/messaging/settings` | Modo del ambiente, cantidad de direcciones permitidas, proveedores (`configured`, remitente, webhook configurado), horario permitido y catálogo de plantillas (canales, destinatarios, plantilla de WhatsApp y su texto propuesto). Nunca devuelve credenciales. | Admin, Gerente |

**Webhooks** (públicos, sin sesión; el pedido se rechaza con 401
`INVALID_SIGNATURE` si la firma no coincide, y sin el secreto configurado se
rechaza todo):

| Método | Ruta | Para qué |
|---|---|---|
| GET | `/webhooks/whatsapp` | Verificación de la suscripción de Meta: con `hub.mode=subscribe` y `hub.verify_token` igual a `WHATSAPP_VERIFY_TOKEN` devuelve `hub.challenge` en texto; si no, 403. |
| POST | `/webhooks/whatsapp` | Firmado con `X-Hub-Signature-256` (HMAC-SHA256 del cuerpo con `WHATSAPP_APP_SECRET`). Estados `sent`, `delivered`, `read` y `failed` por el id del mensaje (sin retroceder); mensajes entrantes guardados para la bandeja de consultas; `BAJA` o `STOP` registran la baja de WhatsApp. |
| POST | `/webhooks/resend` | Firmado por svix (`svix-id`, `svix-timestamp` a menos de 5 minutos, `svix-signature`, con `RESEND_WEBHOOK_SECRET`). `email.sent`, `email.delivered`, `email.bounced` y `email.failed` actualizan el estado; `email.complained` registra la baja del correo. |

Ambos responden `{ received: true }`.

## Cobranza escalonada

Casos de mora por contrato (ADR-0013, CU-48). Un proceso diario (10:00 de Buenos
Aires, `TenantCron`) abre un caso por contrato con alquileres vencidos con saldo
y encola los recordatorios en la bandeja de salida; solo actúa en las
inmobiliarias que prendieron `operationalDefaults.collections.enabled` (apagado
de fábrica). El ritmo es `operationalDefaults.collectionCadence` (`firstReminderDays`
5, `everyDays` 5) y `collections` suma `enabled`, `maxLevel` (de 1 a 3, de fábrica
3), `repeatLastLevel` (activo de fábrica: agotados los niveles, el último se repite cada
`everyDays` hasta el prejudicial) y `letterTermDays` (10).

Etapas (`stage`): `Recordatorio`, `Prejudicial`, `Abogado`, `Judicial`, `Cerrado`.
Acciones (`kind`): `Recordatorio`, `RecordatorioFirme` (`level` 2 y 3),
`CartaDocumento` (`status` `Preparada` hasta confirmar el envío, luego
`Realizada`), `DerivacionAbogado`, `Nota`, `Pago` y `Acuerdo`. `planStatus` dice
en qué está el caso: `Scheduled`, `Paused` (acuerdo de pago vigente),
`AwaitingLetterConfirmation`, `Manual` (derivado o judicial) o `Close`.
`nextAction` y `nextActionAt` son lo que toca y cuándo; `nextActionManual` indica
que lo hace una persona (confirmar la carta, derivar). `payoffToday` es el saldo
vencido más los punitorios a hoy (el mismo cálculo de
`GET /liquidaciones/:id/payoff`).

Cada acción manual devuelve el caso actualizado (el mismo cuerpo que el detalle) y
queda auditada. Un caso cerrado no admite acciones (409 `CASE_CLOSED`).

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/collection-cases` | Casos paginados, del vencimiento más viejo al más nuevo, con filtros `stage` (sin él, solo los abiertos), `minDays` (mora mínima), `assigneeId`, `contractId`, `page` y `limit`. Cada caso trae la propiedad, los inquilinos, los días de mora, `balance`, `payoffToday`, lo que toca y el responsable. `totals` suma, por moneda y para todos los casos del filtro (no la página), el saldo vencido de sus liquidaciones más los punitorios ya devengados por el proceso diario, en dos consultas para todo el filtro; el `payoffToday` de cada caso suma además lo devengado desde la última corrida (DEF-260, DEF-279). 400 `VALIDATION_ERROR` ante un filtro inválido. | Admin, Gerente, Liquidaciones, Lectura |
| GET | `/collection-cases/:id` | El caso con la deuda vencida por liquidación (saldo, punitorios y total) y su línea de tiempo (cada aviso con el estado del mensaje, la carta con sus campos). 404 `COLLECTION_CASE_NOT_FOUND`. | Admin, Gerente, Liquidaciones, Lectura |
| PATCH | `/collection-cases/:id` | Quién lleva el caso: `{ assigneeId: uuid \| null }`. 400 `ASSIGNEE_NOT_FOUND` si no existe o está inactivo. | Admin, Gerente, Liquidaciones |
| POST | `/collection-cases/:id/notes` | Agrega una nota `{ note }`. | Admin, Gerente, Liquidaciones |
| POST | `/collection-cases/:id/agreement` | Acuerdo de pago `{ payOn, amount?, note? }`: pausa los avisos hasta `payOn` (de hoy en adelante, dentro del año; si no, 400 `AGREEMENT_DATE_OUT_OF_RANGE`). Si llega la fecha y sigue la deuda, retoma al día siguiente. | Admin, Gerente, Liquidaciones |
| PATCH | `/collection-cases/:id/actions/:actionId` | Edita el borrador de la carta documento: `recipientName`, `recipientAddress`, `propertyAddress`, `periods`, `amount`, `termDays`, `extraText` (todos opcionales). 404 `LETTER_NOT_FOUND`; 409 `LETTER_ALREADY_SENT` si ya se confirmó el envío. | Admin, Gerente, Liquidaciones |
| GET | `/collection-cases/:id/actions/:actionId/letter.pdf` | Borrador de la carta en PDF, con la marca de agua de borrador mientras no se confirme el envío. No se guarda: se genera de los campos cada vez. | Admin, Gerente, Liquidaciones, Lectura |
| POST | `/collection-cases/:id/actions/:actionId/sent` | Confirma que la carta se mandó en papel: `{ sentOn, note? }`. La fecha no puede ser futura ni anterior al borrador (400 `LETTER_SENT_DATE_INVALID`); desde ella corre el plazo (`letterTermDays`). 409 `LETTER_ALREADY_SENT`. **El sistema nunca envía la carta.** | Admin, Gerente, Liquidaciones |
| POST | `/collection-cases/:id/derive` | Deriva a un abogado `{ lawyer?, note? }`: etapa `Abogado`. 400 `INVALID_TRANSITION` desde `Abogado`, `Judicial` o `Cerrado`. Solo una persona lo decide: ningún proceso lo hace. | Admin, Gerente |
| POST | `/collection-cases/:id/judicial` | Pasa a la vía judicial `{ note? }`: etapa `Judicial`, solo desde `Abogado` (400 `INVALID_TRANSITION`). | Admin, Gerente |
| POST | `/collection-cases/:id/close` | Cierra el caso a mano `{ note }` (motivo obligatorio): `closeReason` `Manual`. | Admin, Gerente, Liquidaciones |
| POST | `/collection-cases/_run-now` | Una vuelta del proceso diario para la inmobiliaria del pedido, con `{ today?: 'YYYY-MM-DD' }` para simular el día. Solo con `NODE_ENV=test` o `E2E_TEST_MODE=1`. | Admin |

Los recordatorios usan las plantillas `payment_reminder_1`, `_2` y `_3` (ver
ADR-0013), con `relatedType` `CollectionCase`: se ven en `GET /outbox?relatedType=CollectionCase&relatedId=<caso>`.

## Notificaciones

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/notifications` | Notificaciones del usuario, paginadas (`page`, `limit` hasta 100, o con cursor: `before` y `beforeId` siempre juntos, la fecha y el id del último aviso visto, para que marcar avisos como leídos no corra la página; la respuesta trae `hasMore`) y filtrables con `isRead` y `type`; `total` cuenta todas las que cumplen el filtro. El aviso de un servicio por vencer lleva la propiedad como entidad (`Property`). | Autenticado |
| GET | `/notifications/unread-count` | Cantidad sin leer, `{ count }`: el número de la campana del encabezado. | Autenticado |
| PATCH | `/notifications/:id/read` | Marca una como leída. | Autenticado |
| PATCH | `/notifications/mark-all-read` | Marca todas como leídas. | Autenticado |
| POST | `/notifications/run` | Dispara la corrida de generación de avisos. | Admin |

Tipos nuevos (ADR-0013): `MessageFailed` (un mensaje no se pudo enviar), `ContactOptedOut` (una persona pidió la baja por WhatsApp) e `InboundMessageReceived` (llegó un WhatsApp); `SystemAlert` avisa de mensajes trabados por falta de proveedor. `TicketCreated` y `TicketCommentAdded` avisan al equipo de los tickets del portal. `TicketStatusChanged` avisa al responsable al que se le asigna un ticket (para evitar una migración se reutiliza este tipo; el corte de 24 horas por usuario, tipo y ticket puede omitir una segunda asignación del mismo ticket el mismo día). `PaymentReceived` queda sin emisor: el aviso al cliente es un mensaje de la bandeja de salida.

## Asistencia sobre el modelo de lenguaje

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/ai/priorities` | Prioridades del día sobre la cartera. | Admin, Gerente |
| GET | `/ai/contracts/:contractId/closure-summary` | Resumen de gestión del contrato cerrado. Solo se guarda en memoria el resultado definitivo (cerrado y con resumen): un contrato abierto o sin resumen se lee de nuevo cada vez, y rescindir descarta lo que había. | Admin, Gerente |
| POST | `/ai/contracts/:contractId/closure-summary` | Genera ese resumen. | Admin, Gerente |

Sin credencial configurada estas funciones resuelven por sus propias reglas en
lugar de fallar.

## Portal del inquilino

El portal usa un ámbito de autenticación propio. Sus rutas quedan fuera del guard
general y aplican su propio guard, que exige un token cuyo tipo sea el del
portal; un token del equipo es rechazado acá, y uno del portal es rechazado en
el resto de la API. La identidad del portal no tiene rol: lo que puede ver está
delimitado por la persona a la que pertenece el token.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| POST | `/portal/auth/login` | Ingreso del inquilino. El correo no distingue mayúsculas ni espacios al inicio o al final. Responde `{ person, tokens: { accessToken, refreshToken } }`. | Público, 5/min |
| POST | `/portal/auth/refresh` | Rota el token de refresco del portal. Responde `{ accessToken, refreshToken }`, sin el envoltorio `tokens` del ingreso. Un token recién rotado (dos pestañas que refrescan a la vez) tiene unos segundos de gracia y recibe el mismo par nuevo; uno revocado en bloque (contraseña nueva o definida con una invitación, baja de la persona, acceso desactivado, salida o reutilización) quedó vencido en ese momento y responde 401 `TOKEN_REVOKED` sin recibir ni cortar la sesión nueva. 401 si el token ya se usó fuera de la gracia (y revoca todos los de la persona), venció, o si la credencial se dio de baja o la persona está eliminada. El refresco del equipo no tiene gracia: un token ya rotado revoca todos los de la persona. | Público |
| POST | `/portal/auth/set-password` | Define la contraseña a partir del token de invitación. Bloquea primero a la persona (dos aceptaciones a la vez se turnan). En la misma transacción vencen las demás invitaciones pendientes de la persona y se revocan y vencen sus sesiones anteriores del portal. Una invitación usada responde 400 `INVITATION_ALREADY_ACCEPTED` y una vencida (también por haberse emitido o aceptado otra) 400 `INVITATION_EXPIRED`. El portal no tiene enlace de restablecer contraseña: se vuelve a invitar. | Público, 5/min |
| POST | `/portal/auth/logout` | Cierra la sesión. | Sesión del portal |
| GET | `/portal/contract` | Contratos del inquilino, sin los que están en borrador. Un contrato cerrado (por ejemplo, con la entrega registrada) se sigue viendo mientras tenga liquidaciones sin pagar (`Enviada`, `Vencida`) o emitidas en los últimos 60 días, para ver y pagar el último mes; después deja de verse. Lista cerrada de campos: no devuelve notas, depósito ni comisión. | Sesión del portal |
| GET | `/portal/liquidaciones` | Las liquidaciones emitidas de esos contratos (los mismos que ve `/portal/contract`) (`Enviada`, `Vencida`, `Pagada`, y las `Anulada` que ya se habían enviado, para que vea que no valen); nunca `Borrador`, `Revision` ni `Aprobada`. Cada ítem trae solo `id`, `period`, `status`, `dueDate`, `total`, `currency`, `sentAt`, `paidAt` y `contract { id, property { id, title, street, number, city } }`: sin notas internas, enlace al PDF, número de recibo ni renglones. | Sesión del portal |
| GET | `/portal/liquidaciones/:id/pdf` | Comprobante en PDF. Una liquidación ajena, sin emitir, anulada o inexistente responde igual: 404 `LIQUIDACION_NOT_FOUND`. | Sesión del portal |
| GET | `/portal/categories` | Categorías disponibles para abrir un reclamo. | Sesión del portal |
| GET | `/portal/tickets` | Sus reclamos: los que abrió la persona y los vinculados a un contrato del que es parte que el equipo marcó con `visibleToTenant`. | Sesión del portal |
| POST | `/portal/tickets` | Abre un reclamo, con adjunto opcional; guarda el contrato vigente del inquilino y calcula el plazo de atención como el alta del backoffice. | Sesión del portal |
| GET | `/portal/tickets/:id` | Detalle de un reclamo, sin las notas internas. Uno ajeno o interno responde 404 `TICKET_NOT_FOUND`, igual que uno inexistente. Las respuestas del portal usan una lista blanca de campos: sin notas del proveedor, montos ni datos de contacto del equipo. | Sesión del portal |
| POST | `/portal/tickets/:id/comments` | Comenta un reclamo, con adjunto opcional; el comentario es siempre visible. 404 si el reclamo es ajeno o interno. | Sesión del portal |

El token de refresco del portal rota en cada uso, y reutilizar uno ya revocado
revoca todos los de esa persona: es la detección de robo de token.

**La baja del acceso rige en el pedido siguiente.** Cada pedido con un token del portal vuelve a leer que la credencial (`InquilinoCredential`) siga activa y que la persona no esté eliminada; si no, responde 401 `PORTAL_ACCESS_REVOKED`, sin esperar a que venza el token de 15 minutos. El ingreso y la definición de contraseña comparten el límite de 5 intentos por minuto de las demás rutas con credenciales; la renovación no lo lleva, como la del equipo. Si dos pestañas renuevan con el mismo token, la segunda (dentro de 10 segundos de la rotación) recibe el par vigente en lugar de disparar la revocación total; pasada la ventana, reutilizar un token rotado revoca todos los de la persona. Las liquidaciones que se listan son las de los contratos que `GET /portal/contract` devuelve (activos y fuera de borrador).

## Bandeja de consultas

Consultas de WhatsApp, correo, formulario del micrositio y teléfono (ADR-0013, CU-49). Cada
consulta es un hilo por canal y dirección con responsable, estado y plazo de primera
respuesta (`operationalDefaults.inbox`: `slaMinutes` 15, horario de atención, ventana del
hilo, responsable por defecto, autorrespuesta por canal y respuestas rápidas). Estados:
`Nueva`, `Asignada`, `EnCurso`, `Esperando`, `Resuelta`, `Archivada`. `slaState`: `ok`,
`warning` (último tercio), `breached`, `met` (ya se contestó) o `none`. Todas las rutas
son de Admin, Gerente, Ventas, Marketing y Soporte, salvo las indicadas.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/conversations` | Lista paginada, de la última actividad a la más vieja, con `status`, `open` (sin resueltas ni archivadas), `channel`, `assignee` (`me`, `none` o un id), `slaBreached`, `search`, `page` y `limit`. Cada consulta trae el responsable, los sin leer, el plazo, `slaState` y una vista previa. | Admin, Gerente, Ventas, Marketing, Soporte |
| GET | `/conversations/summary` | Contadores del menú: `unread` (propios o sin responsable), `breached` y `unassigned`, entre las abiertas. | Admin, Gerente, Ventas, Marketing, Soporte |
| GET | `/conversations/settings` | Configuración de la bandeja. | Admin, Gerente, Ventas, Marketing, Soporte |
| PUT | `/conversations/settings` | Reemplaza la configuración. 400 con valores inválidos o un responsable por defecto inexistente. | Admin, Gerente |
| POST | `/conversations/calls` | *Registrar llamada*: `{ name, phone, summary, propertyId?, answered }`. Crea (o suma a) una consulta de canal `Telefono` asignada a quien la registra. 400 `INVALID_PHONE`. | Admin, Gerente, Ventas, Marketing, Soporte |
| GET | `/conversations/:id` | El hilo (con el estado de entrega de cada respuesta), la persona, el interesado, lo vinculado, el plazo, por dónde saldría una respuesta (`replyRoute`) y, si no puede salir, el motivo (`replyBlockedReason`: `CONTACT_OPTED_OUT`, `WHATSAPP_WINDOW_CLOSED`, `NO_REPLY_CHANNEL`). 404 si es de otra inmobiliaria. | Admin, Gerente, Ventas, Marketing, Soporte |
| POST | `/conversations/:id/read` | Deja en cero los sin leer. | Admin, Gerente, Ventas, Marketing, Soporte |
| POST | `/conversations/:id/reply` | `{ body, subject? }`: encola la respuesta por la bandeja de salida (canal de la consulta o correo; WhatsApp solo con texto libre dentro de las 24 horas), la registra en el hilo, toma la primera respuesta y deja la consulta en `Esperando`. 409 `CONTACT_OPTED_OUT`, `WHATSAPP_WINDOW_CLOSED`, `NO_REPLY_CHANNEL`, `CONVERSATION_ARCHIVED`. Repetir el mismo texto a la vez devuelve `queued: false`. | Admin, Gerente, Ventas, Marketing, Soporte |
| PUT | `/conversations/:id/assignee` | `{ assigneeUserId }` (null desasigna); avisa a la persona asignada. 400 si el usuario no existe o está inactivo. | Admin, Gerente, Ventas, Marketing, Soporte |
| PUT | `/conversations/:id/status` | `{ status }`. | Admin, Gerente, Ventas, Marketing, Soporte |
| PUT | `/conversations/:id/links` | `{ personId?, leadId?, related?: { type: 'Property' \| 'Contract', id } }`; null desvincula. 404 `PERSON_NOT_FOUND`, `LEAD_NOT_FOUND`, `PROPERTY_NOT_FOUND`, `CONTRACT_NOT_FOUND`. | Admin, Gerente, Ventas, Marketing, Soporte |
| POST | `/conversations/_run-sla` | Una vuelta del control de plazos para la inmobiliaria del pedido. Solo con `NODE_ENV=test` o `E2E_TEST_MODE=1`. | Admin |
| POST | `/inbox/email-ingest` | Mail reenviado a la bandeja (público, firmado con `X-Realfy-Signature: sha256=<hex>` sobre el cuerpo crudo y `INBOX_EMAIL_INGEST_SECRET`): `{ tenantSlug, messageId, from, fromName?, subject?, text, receivedAt?, automatic? }`. 401 con firma inválida; 404 con una inmobiliaria desconocida; `ignored` en la respuesta si es automático. Repetir el `messageId` no duplica. | Firma |

El formulario del micrositio (`POST /public/:slug/inquiries`) además abre una consulta de
canal `Web`. El webhook de WhatsApp abre o suma consultas con los mensajes entrantes.

## Publicación

Estado de cada propiedad en cada portal, aviso listo para copiar y resumen de lo
que falta publicar. Un aviso es una fila por propiedad, operación y portal
(`property_listings`); el portal `micrositio` es el sitio propio y siempre
existe, los demás se configuran por inmobiliaria en
`operationalDefaults.publication`. La publicación en Zonaprop, Argenprop,
MercadoLibre y La Voz es manual: ninguno ofrece una interfaz utilizable desde acá
(ver `tesis/01-alcance-y-objetivos.md`), así que la API solo registra el estado.

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/properties/:id/listings` | Estado de la propiedad en cada portal: operaciones, portales, avisos con estado vigente (un aviso publicado y vencido sale `Vencido`), enlace y quién lo actualizó. | Autenticado |
| PUT | `/properties/:id/listings` | Guarda uno o más avisos (`{ listings: [{ operationType, portal, status, externalUrl?, externalCode?, publishedAt?, expiresAt? }] }`). 400 `PORTAL_UNKNOWN`, `OPERATION_NOT_FOUND`, `EXPIRY_IN_PAST` o URL que no es http(s); 409 `OPERATION_NOT_PUBLISHABLE` (solo una operación Disponible o Reservada se publica), `PORTAL_DISABLED`. | Admin, Gerente, Ventas, Marketing |
| GET | `/properties/:id/ad-copy` | Aviso para copiar: `?portal=` (por defecto `micrositio`) y `?operation=`. Devuelve título, descripción, límites del portal, fotos en orden de carga y advertencias. | Autenticado |
| GET | `/listings/overview` | Disponibles sin publicar, por vencer, vencidos y publicados de lo que ya no está disponible, con totales y avisos por portal. | Autenticado |
| POST | `/listings/pause-unavailable` | Pasa a `Pausado` los avisos publicados de operaciones que ya no están disponibles o de propiedades dadas de baja. | Admin, Gerente, Ventas, Marketing |
| GET | `/listings/portals` | Portales configurados, privacidad (`hideExactAddress`, `showMap`) y días de aviso (`expiryWarnDays`). | Autenticado |
| PUT | `/listings/portals` | Reemplaza esa configuración. `PUT /tenants/me/operational-defaults` no la borra si el cuerpo no la trae. | Admin, Gerente |

El aviso para copiar se arma con plantillas deterministas, sin servicios
externos. Nunca usa el título interno de la ficha ni datos de titulares o
inquilinos, quita correos, teléfonos y links del texto libre, y muestra la calle y
la altura solo si `hideExactAddress` es falso.

## Micrositio público

Estas rutas no requieren ninguna sesión. La inmobiliaria se resuelve por su
`slug`, que un guard propio traduce leyendo por fuera del filtro por
inmobiliaria, porque en ese momento no hay ni va a haber contexto de
sesión. Solo se devuelve lo que alguien publicó: una operación `Disponible` con
su aviso en el portal `micrositio` en `Publicado` y sin vencer. Nunca se
devuelven titulares, inquilinos ni notas internas, y la calle, la altura y las
coordenadas solo si la configuración de publicación lo permite (las coordenadas,
redondeadas a unos 100 m). La web resuelve la inmobiliaria por dominio con
`MICROSITE_HOST_MAP` o `MICROSITE_BASE_DOMAIN` (ver `despliegue.md`).

| Método | Ruta | Para qué | Acceso |
|---|---|---|---|
| GET | `/public/:slug` | Perfil público de la inmobiliaria: `name`, `slug` vigente, `province`, `logoUrl` y colores de marca (sin el id interno). El `:slug` puede ser uno anterior de la inmobiliaria: resuelve igual y la respuesta trae el vigente para que la web redirija. | Público |
| GET | `/public/:slug/properties` | Propiedades publicadas, filtrables por operación, tipo, zona (`city`) y rango de precio (`minPrice`, `maxPrice`, sobre el precio de la operación). | Público |
| GET | `/public/:slug/properties/:id` | Ficha de una propiedad publicada. | Público |
| GET | `/public/:slug/sitemap` | Ids y fecha de cambio de lo publicado, para el `sitemap.xml`. | Público |
| POST | `/public/:slug/inquiries` | Consulta del formulario, que entra como lead (origen `WebInquiry`; la bandeja de consultas la toma de ahí). No se escribe en `inbound_messages` porque esa tabla solo admite los canales `Email` y `WhatsApp` y exige el id del proveedor; sumar un canal web exigiría una migración de enum sin ganancia, ya que el interesado ya tiene responsable, embudo y seguimiento. El campo `website` es un señuelo: lleno, se responde 201 igual y no se guarda nada. | Público, 10/min |


### Criterio de los cobros anulados en reportes, panel y caja

Un cobro anulado deja de contar en todo lo que suma cobros: el saldo de la liquidación, la deuda,
la morosidad, la cobranza, el extracto de cobros, el panel y los reportes (flujo de caja,
rentabilidad, morosidad). Esos reportes se arman por fecha de cobro, así que un cobro anulado deja
de contar en su mes aunque ese mes ya haya cerrado. La caja y la cuenta corriente del locador, en
cambio, son libros: conservan el cobro original y muestran la reversión (contramovimiento y
contraasiento) en la fecha de la anulación. El extracto de cobros (`GET /payments`) puede listar
los anulados, marcados, con `includeVoided=true` (DEF-279).

### Descuentos mayores que el subtotal

El total de una liquidación tiene piso en cero. Si los descuentos superan el subtotal,
`GET /liquidaciones/:id` trae `discountExcess` (el excedente, con dos decimales; `null` si no
hay): ese importe no se cobra, no se traslada a otro período ni se le devuelve al inquilino. La
pantalla lo avisa en el borrador y al aprobar, y la aprobación lo deja en la auditoría
(`liquidacion.approve` con `discountExcess`).

### Emisión de un comprobante sobre un cobro

Reglas desde DEF-435 a DEF-439:

- **Guardado protegido.** El comprobante de un cobro se guarda en una transacción que bloquea la
  fila del cobro y relee `voidedAt`. Si el cobro se anuló mientras se emitía, se guarda igual (el
  CAE existe en ARCA) con `requiresCreditNote: true` y `requiresCreditNoteReason`, se audita `comprobante.requires-credit-note`, se avisa a Admin y Gerente y la
  emisión responde 409 `PAYMENT_VOIDED_DURING_INVOICING` con `comprobanteId`.
- **Una sola fuente de verdad.** Desde la integración con las liquidaciones y cobros, el intento de emisión
  (`emission_attempts`, con su `paymentId`) es la única marca de una emisión; la tabla `payment_invoicing_claims`
  se retiró (ADR 0022). Un intento sobre un cobro está en curso (reservado o con el CAE pedido), autorizado sin guardar,
  autorizado o liberado.
- **Plazos, un solo juego.** La llamada completa a ARCA tiene un plazo total de 150 s y solo empieza dentro de los 60 s
  siguientes a la reserva (si no, 422 `INVOICING_CLAIM_EXPIRING` y el intento se libera); un intento que no pidió el CAE
  deja de frenar a los 15 minutos. Justo antes de pedir el CAE el intento registra que se pide (`sentAt`): si no se puede
  escribir, el CAE no se pide (422 `CAE_REQUEST_NOT_RECORDED`); con el plazo vencido tampoco (`ARCA_DEADLINE_PASSED`).
  Al vencer, la emisión responde 422 `ARCA_RESULT_PENDING` («resultado desconocido, el sistema lo resuelve solo») y la
  llamada NO se abandona: si después llega el CAE, el comprobante se guarda con el guardado protegido y se avisa a la
  gerencia; si ARCA rechaza, el intento se libera. Mientras tanto la anulación del cobro responde 409
  `PAYMENT_INVOICE_RESULT_UNKNOWN` (con `claimId`, el id del intento, y `stuck`) y no se libera a mano.
- **El proceso que muere.** Un intento con el CAE pedido y sin resolver nunca se da por abandonado: mientras la emisión puede
  seguir viva está en curso (`PAYMENT_INVOICE_IN_PROGRESS`) y, después de su vida máxima, cuenta como resultado desconocido,
  trabado (`stuck: true`, con un aviso a la gerencia una vez). Al arrancar la API y cada 5 minutos, los que ya no pueden
  estar vivos se consultan en ARCA por serie y número (en modo simulado, contra la base): si el comprobante existe se guarda;
  si ARCA confirma dos veces que no existe, el intento se libera; si no, sigue sin resolver.
- **Recuperar dos veces.** Reintentar un intento ya recuperado no guarda un segundo comprobante.
- **Requiere nota de crédito.** La nota de crédito que anula por completo un comprobante marcado
  «requiere nota de crédito» (`POST /invoices/:id/void`), o las notas que lo acreditan por completo (la misma cuenta por componente del tope), apagan la marca, con auditoría
  (`comprobante.credit-note-issued`). La auditoría de la marca lleva el usuario que disparó la emisión.
- **Una emisión por cobro.** Con otro intento vivo sobre el cobro, otra emisión responde 409
  `PAYMENT_INVOICE_IN_PROGRESS` (se comprueba antes de entrar a la cola de la serie y otra vez con el cobro bloqueado). Una
  `clientRequestId` ya usada con otro pedido responde 409 `IDEMPOTENCY_KEY_REUSED`.
- **Liberarlo.** La liberación manual responde 409 mientras la emisión pueda seguir viva.

`POST /invoices/emit` con `paymentId` (y la facturación por cuenta del locador, que pasa por el mismo camino) valida el
cobro, lo bloquea (`FOR UPDATE`) y lo relee al reservar y otra vez al guardar el comprobante, y rechaza uno anulado
(409 `PAYMENT_VOIDED`). La anulación toma esa misma fila y, ya con ella, mira primero los intentos sin resolver y después
los comprobantes del cobro. Mientras haya un intento en curso o autorizado sin guardar, la anulación del cobro responde 409
`PAYMENT_INVOICE_IN_PROGRESS`: un CAE real que nadie registró sigue bloqueándola sin vencer hasta que el comprobante se
guarde (reintentar el intento) o un Admin lo libere (`POST /invoices/emission-attempts/:id/release`, ver el manual de
operación).
