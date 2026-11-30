# ADR-0024: Almacén de archivos cifrados con descarga autenticada

## Estado

Aceptado. Entran el almacén (tabla `stored_files`, bucket privado, clave opaca), la descarga autenticada
`GET /api/files/:id` con su registro de accesos de solo inserción, el recurso `persons.files` de la política de
lectura y la detección de tipo por contenido. Ningún flujo del usuario guarda todavía en el almacén: los documentos
de persona, los del contrato, las fotos de reclamos, las de propiedades (con su copia pública), el Libro IVA y las
boletas se mudan de a uno en pedidos posteriores, sin volver a tocar estas decisiones.

## Fecha

2026-11-30.

## Contexto

La revisión de la tesis pidió proteger los documentos de las personas (el frente y el dorso de un DNI, los recibos
de sueldo, las garantías). Hoy esos archivos se guardan en claro en un único bucket, la base guarda su dirección
directa y permanente, y la privacidad depende de la política del bucket. Cualquier rol del personal recibe la
dirección del DNI en la ficha de la persona. El ADR-0021 ya resolvió el cifrado de sobre y la clave maestra
versionada; falta dónde se guardan los objetos, cómo se leen y quién puede.

## Decisión

### Una tabla y un bucket para todos los archivos privados

- **`stored_files`**, una fila por objeto (la miniatura es su propia fila, con `parentId`): inmobiliaria, dueño
  (`ownerType`, `ownerId`), propósito, clase, variante, clave opaca, tipo detectado, tamaños, hash del objeto
  cifrado, clave de datos envuelta, nombre cifrado, audiencias del portal con que se comparte, copia pública y
  eliminación lógica (ADR-0020). Las tablas de negocio van a apuntar a ella (`fileId`) y perder su dirección: así
  la comprobación de acceso vive en un solo lugar, no en cinco.
- **Clave opaca `v1/<inmobiliaria>/<archivo>`**: sin nombre, tipo, persona ni extensión, así nada que escriba el
  usuario llega a la clave (el defecto de la extensión del nombre que caía en la ruta pública desaparece). Una
  restricción de la base exige que sea la de su propia fila e inmobiliaria.
- **Bucket privado propio** (`S3_PRIVATE_BUCKET`, `realfy-files`), sin política anónima; el público
  (`S3_PUBLIC_BUCKET`, `realfy-public`) tendrá solo las copias en claro de las fotos publicadas. La API no crea
  buckets: los crea quien opera el ambiente, con su política.
- **`ObjectStorage` es una interfaz** (`put`, `get`, `delete` por bucket) sin nada de un proveedor. La implementación
  de hoy es S3 compatible (el MinIO de Railway); el destino decidido es Cloudflare R2, que habla el mismo protocolo y
  todavía no tiene credenciales. Las pruebas la reemplazan por una en memoria con la misma validación de claves.

### Clase, tipo y tamaño

- **La clase la fija el propósito en el código**, nunca quien sube: los documentos de personas y del contrato son
  A (sensibles); las fotos, el Libro IVA y las boletas, B (internos). Un documento A no tiene miniatura: nadie la
  usaba y sería otra copia del DNI.
- **Tipo por contenido con lista blanca**: JPEG, PNG, WebP y PDF (`common/files/sniff.ts`, sin dependencias; la
  firma de PDF tiene que estar en el primer byte). Se rechazan SVG, HTML, GIF, TIFF y todo lo demás, y los PDF
  cifrados, los que traen `/JavaScript`, `/JS`, `/Launch`, archivos adjuntos, `/RichMedia` o `/XFA` (también dentro
  de los flujos de objetos comprimidos y escritos con escapes `#xx`) y los que no se pueden verificar. Las imágenes
  se recodifican siempre a JPEG (sin EXIF ni GPS, con la orientación aplicada). El tipo guardado y el de la
  respuesta es el detectado.
- **Topes**: 10 MB para imágenes y 15 MB para PDF, en memoria (el cifrado es de una pasada, ADR-0021). Un semáforo
  deja a lo sumo 4 descifrados simultáneos para acotar la memoria.

### Nombre original cifrado y hash del objeto cifrado

- El nombre que manda el navegador se sanea, toma la extensión del tipo detectado y se guarda **cifrado con la clave
  de datos del archivo**: «DNI de Fulano.jpg» en la base o en una copia ya es un dato. Es una estructura nueva del
  formato (`RFYN`: marca, formato `0x01`, nonce, nombre cifrado, etiqueta; datos asociados `realfy/name/v1` con la
  cabecera, la inmobiliaria y el archivo), con las mismas primitivas del ADR-0021. El plan la preveía; no cambia las
  estructuras existentes. Volver a envolver la clave de datos no la toca.
- `storedSha256` es el hash del **objeto cifrado**: verifica el almacenamiento sin la clave y no deja confirmar si un
  DNI conocido está guardado. La integridad del contenido la da la etiqueta de GCM.

### Descarga solo por la API

`GET /api/files/:id` (y `/files/:id/meta` para tipo, fecha y tamaño) es la única forma de leer un archivo privado.
En orden:

1. **Pertenencia primero.** La fila se busca con el filtro de inmobiliaria: de otra inmobiliaria, inexistente,
   eliminada, pendiente o con un id mal formado es el mismo 404, con la misma consulta (ni el mensaje ni el tiempo
   distinguen «es de otra» de «no existe»).
2. **Clave maestra lista**; si no, 503 `FILES_KEY_UNAVAILABLE` sin tocar nada (ADR-0021).
3. **`FileAccessPolicy`**: el rol que alcanza el propósito (403 `FORBIDDEN`) y la política de lectura de la
   inmobiliaria (403 `READ_FORBIDDEN`). Los documentos se rigen por el recurso nuevo `persons.files`, el Libro IVA
   además por `invoices`. Las reglas del portal (titular y compartido, partes del contrato, reclamo visible y no
   nota interna) ya están escritas como función pura; su ruta llega con los documentos compartidos, y al portal
   todo rechazo le responderá 404.
4. **La entidad dueña viva** en la inmobiliaria (404). Cuando cada flujo se mude, se suma la fila de negocio.
5. **Volumen de documentos** por usuario: más de 150 distintos en 24 horas, 429; más de 30 en una hora, aviso a los
   Admin y una línea `ALERTA` en el registro. También al Admin.
6. **El objeto**: hash, descifrado y etiqueta; si no verifica, 500 `FILE_INTEGRITY_ERROR`.
7. **La fila del registro antes del primer byte**: si no se puede escribir, no se entrega nada.

Cabeceras: el tipo detectado, `nosniff`, `Content-Disposition` (por defecto `attachment`) con el nombre saneado,
una CSP con `sandbox` que no deja correr nada si un PDF o una imagen se abren en una pestaña, `no-store` para los
documentos y lo que no es imagen (las imágenes de clase B, caché privada de una hora: el contenido de un archivo no
cambia), `Cross-Origin-Resource-Policy: same-site` (Helmet manda `same-origin` y la web está en otro subdominio del
mismo sitio) y `Referrer-Policy: no-referrer`. Sin rangos. La web va a mostrar las imágenes con `<img>` y la cookie de
sesión que ya usa: sin enlaces firmados que queden en el historial, en el proxy o en el `Referer`.

### Política de lectura con valor por defecto por recurso

Se agrega `persons.files` a los recursos de la política, con valor por defecto **Admin y Gerente** (decisión del
responsable de producto); el resto de los recursos sigue abierto a todos. El valor por defecto pasa a ser por
recurso. La lectura de una política guardada ya era tolerante (un recurso que falta rige con su valor por defecto),
así que las políticas guardadas antes siguen rigiendo y quedan con `persons.files` en Admin y Gerente; al guardar,
la política se sigue validando completa y estricta. El nombre original (`originalName`) se suma al enmascarado por
defecto de toda respuesta: aunque una ruta futura lo traiga por error, no le llega a quien no abre documentos.

### Registro de accesos de solo inserción

`sensitive_access_logs` guarda cada acceso concedido y cada rechazo a un documento, los rechazos y las aperturas del
original de un archivo B, cada subida y cada eliminación: quién, qué archivo, la acción, el resultado y el motivo,
nunca el nombre ni el contenido. El código solo inserta, y un disparador de la base rechaza `UPDATE`, `DELETE` y
`TRUNCATE`. La tabla no tiene relaciones: ninguna cascada la borra. Las pruebas no la vacían: sus filas quedan
separadas por inmobiliaria.

### Versiones de clave en uso

Un módulo global que depende solo de Prisma provee a `KeyringService` las versiones de clave maestra que todavía
envuelven algún sobre guardado, leídas de la cabecera de cada sobre (también de los archivos eliminados, que se
pueden restaurar). Desde ahora la API no queda lista si falta una de esas versiones: retirar una antes de tiempo se
ve en el chequeo de salud y no deja archivos ilegibles.

## Qué se garantiza y qué no

**Se garantiza, con pruebas**, para lo que pase por el almacén: quien tenga solo la base, solo el bucket privado,
sus copias o el repositorio no puede leer el contenido ni el nombre de ningún archivo, ni hacer pasar un objeto por
otro (ADR-0021). Otra inmobiliaria no puede saber si un archivo existe. Ningún rol abre un documento sin
`persons.files`, y cada apertura y cada rechazo quedan registrados antes de entregar el primer byte.

**Solo se mitiga:** el volumen (detecta y frena una descarga masiva con una cuenta robada, no la impide del todo);
el registro de solo inserción frente al dueño de la base, que puede quitar el disparador (por eso viaja en la copia
diaria cifrada); y todo lo que puede hacer quien administra el servicio en ejecución o despliega código (ADR-0021 y
ADR-0014). La CSP con `sandbox` y el rechazo de PDF activos reducen el riesgo de abrir un archivo en una pestaña; no
dependen del lector de PDF del navegador, pero tampoco lo controlan.

**No cubre todavía:** los archivos que siguen en el bucket viejo con dirección directa hasta que su flujo se mude, y
los datos de la ficha (DNI, CUIT, CBU), que siguen en claro en la base hasta su propio cifrado.

## Alternativas descartadas

- **Enlaces firmados de vida corta emitidos por la API:** el token queda en la URL (historial, registros del proxy,
  `Referer`), se puede reenviar mientras dure y no se revoca; una galería necesita un pedido extra por imagen.
- **Descargar un blob desde el cliente para todo:** pierde la carga diferida de `<img>` y «abrir en otra pestaña».
  Queda solo para el portal mientras sus tokens no sean cookies.
- **Las columnas del sobre en cada tabla de negocio:** cinco implementaciones del mismo control y cinco lugares para
  olvidar una comprobación.
- **Hash del contenido en claro:** permitiría confirmar si un documento conocido está guardado.
- **Nombre original en claro:** «DNI de Fulano.jpg» ya es un dato personal.
- **Responder 403 a otra inmobiliaria:** confirmaría que el archivo existe.
- **Vaciar el registro en las pruebas desactivando el disparador:** es justamente lo que nadie debería aprender a
  hacer; las filas de prueba quedan separadas por inmobiliaria.
- **Crear los buckets desde la API al arrancar:** obligaría a darle a su credencial un permiso que no necesita.
- **Un proveedor concreto en el código (R2 o MinIO):** el destino es R2 y todavía no hay credenciales; la interfaz
  deja cambiarlo sin tocar el almacén.
- **Descifrado por partes, en flujo:** con los topes de 10 y 15 MB no hace falta; el byte de formato del ADR-0021
  deja sumarlo.

## Consecuencias

- Cada ambiente necesita los buckets `realfy-files` y `realfy-public` con su política antes del primer flujo que
  guarde en el almacén (`docs/despliegue.md`, «Almacén de archivos cifrados»).
- Ventas, Lectura, Marketing, Soporte y Liquidaciones no abren documentos de personas salvo que la inmobiliaria lo
  decida en su política; la pantalla de permisos muestra la fila nueva y su botón vuelve a los valores por defecto.
- La migración solo agrega tablas, tipos, restricciones y disparadores: se aplica antes de que el código nuevo pase
  el chequeo de salud sin afectar al anterior.
- `test/unit/storage-url-policy.spec.ts` lleva la lista de lo que todavía usa direcciones del almacenamiento y el SDK
  fuera del almacén; se achica en cada mudanza y queda vacía cuando se retiren las direcciones.
