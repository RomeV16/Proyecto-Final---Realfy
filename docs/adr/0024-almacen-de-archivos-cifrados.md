# ADR-0024: Almacén de archivos cifrados con descarga autenticada

## Estado

Aceptado. Entran el almacén (tabla `stored_files`, bucket privado, clave opaca), la descarga autenticada
`GET /api/files/:id` con su registro de accesos de solo inserción, el recurso `persons.files` de la política de
lectura y la detección de tipo por contenido. Ningún flujo del usuario guarda todavía en el almacén: los documentos
de persona, los del contrato, las fotos de reclamos, las de propiedades (con su copia pública), el Libro IVA y las
boletas se mudan de a uno en pedidos posteriores, sin volver a tocar estas decisiones. **Hasta que se muden, los
documentos de persona ya cargados se siguen leyendo como antes (con su dirección directa, para todo rol que ve la
ficha): `persons.files` todavía no los oculta.** Las dos pasadas de la revisión de seguridad del pedido (#284)
cambiaron la revisión de los PDF, la memoria y el envío de las descargas, el registro y varias restricciones; este
texto describe el resultado.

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
  firma de PDF tiene que estar en el primer byte). Se rechazan SVG, HTML, GIF, TIFF y todo lo demás. Las imágenes se
  recodifican siempre a JPEG (sin EXIF ni GPS, con la orientación aplicada). El tipo guardado y el de la respuesta es
  el detectado.
- **Un PDF se revisa como lo lee un lector**, según la regla de PDF del propósito (`pdf` en `file-purposes.ts`; hoy
  todos rechazan cifrados y contenido activo, y admiten enlaces web):
  1. **Primera barrera barata** (`sniff.ts`), en el hilo del pedido: busca en los bytes, sin copiarlos ni pasarlos a
     texto, `/Encrypt` y los nombres activos escritos en claro (`/JavaScript`, `/JS`, `/Launch`, `/SubmitForm`,
     `/ImportData`, `/GoToR`, `/GoToE`, `/RichMedia`, `/EmbeddedFile(s)`, `/XFA`). Corta lo obvio sin ocupar un hilo;
     15 MB se recorren en milisegundos. No decide nada más: no decodifica escapes ni descomprime.
  2. **La revisión que decide**, en un grupo de dos hilos persistentes (`pdf-inspector.ts` y
     `pdf-inspector.worker.ts`, su propio punto de entrada del build):
     - **La estructura** (`pdf-structure.ts`): un analizador de una sola pasada sobre el `Buffer` que separa los
       objetos, salta los datos de los flujos y descomprime los flujos de objetos —todo flujo con `/N` y `/First`, que
       es lo que pdf.js exige para leerlos, sin importar `/Subtype` ni lo que haya entre `>>` y `stream`— con Flate,
       ASCIIHex, ASCII85 y el predictor PNG. Revisa **cada diccionario de cada objeto**, también los de las
       actualizaciones incrementales y los que una tabla de referencias rota deja sin referencia (un lector que
       repara el archivo los encuentra), con los nombres ya sin escapes `#xx`. Y exige que **todo lugar desde donde
       pdf.js puede leer un objeto sea uno que el analizador leyó**: cada `n g obj` y cada `trailer` que encontraría la
       reparación de pdf.js (que los busca en todo el texto, también dentro de los datos de un flujo, de un texto o de
       un comentario, y se queda con el último), cada posición a la que salta (entradas de las tablas y de los flujos
       de referencias, `startxref`, `/Prev`, `/XRefStm`, la tabla de un archivo linealizado) y cada posición de la
       cabecera de un flujo de objetos; si no, el PDF no se puede verificar. Rechaza toda acción que no sea `GoTo`
       (un destino del mismo documento) o un `URI` http(s) en un enlace, y en el `/OpenAction` o un `/AA` (los que se
       disparan solos) solo admite un destino o un `GoTo`, también por referencia; además `/JS`, `/JavaScript`, el
       guion de una vista 3D, las anotaciones 3D, de película y de sonido, los adjuntos (`/EmbeddedFiles`, `/EF`,
       `FileAttachment`, `RichMedia`), XFA y `/Encrypt`. **No se puede verificar** —y se rechaza— un flujo de objetos
       con otro filtro o que no descomprime, un predictor TIFF, la palabra `stream` sin diccionario, un tipo de acción
       o una dirección escritos como referencia, un disparador que apunta a un objeto que no está, y pasar cualquier
       tope (4 millones de símbolos, 64 KB por símbolo, 100 niveles, 20 000 flujos, 16 MB descomprimidos por flujo y
       48 MB en total). No copia el archivo ni lo pasa a texto: un PDF de 15 MB armado con escapes se resuelve en
       30 ms.
     - **pdf.js** (`unpdf`, la biblioteca que ya lee las boletas), si la estructura pasa, como segunda opinión: guiones
       del documento, de las páginas y de los campos, adjuntos (`getAttachments()` devuelve un `Map`), XFA, enlaces a
       algo que no es http(s), más de 200 páginas, más de 2000 anotaciones y todo lo que no puede abrir. pdf.js no
       expone las acciones que no son JavaScript (un `Launch` en el `/OpenAction`, un botón con `SubmitForm`): por eso
       decide la estructura, no pdf.js.
     - Cada hilo revisa de a un PDF con 5 s de tiempo máximo real (al vencer se termina el hilo y se arranca otro) y
       256 MB de memoria; la cola tiene tope (8) y espera máxima (10 s): al pasarlos, 503 `FILES_BUSY` reintentable.
       Lo más lento legítimo que se midió es un documento de texto de 150 páginas, 1,3 s; un escaneo de 30 páginas
       (12 MB), 40 ms. La salud (`/api/health`, campo `pdf`) revisa un PDF mínimo: si el hilo no arranca, 503.

  Los rechazos dicen la causa (`cause`: `encrypted`, `actions`, `attachments`, `xfa`, `unverifiable`) y un mensaje
  que le dice al usuario qué hacer (quitar la contraseña, imprimirlo de nuevo como PDF). Las boletas (S7), que llegan
  de empresas de servicios, tendrán que decidir su propia regla: rechazarlas deja la boleta sin cargar. Cada PDF
  ocupa un hilo: se admiten 20 por minuto por usuario y 60 por inmobiliaria (429 `PDF_UPLOAD_RATE_LIMITED`).
- **Topes**, en memoria (el cifrado es de una pasada, ADR-0021): 10 MB para imágenes; para un PDF, según el
  propósito: 10 MB un documento de persona (un DNI, recibos, una garantía), 15 MB un contrato escaneado de muchas
  páginas, 5 MB una boleta.
- **Memoria de las descargas**: cada apertura toma su tamaño (cifrado más descifrado) de un semáforo por bytes —64 MB
  para los originales y 16 MB aparte para las miniaturas, que así no esperan detrás de documentos grandes— y lo
  devuelve cuando la respuesta terminó o el cliente cortó. La cola tiene tope (32 y 64 pedidos) y la espera, 10 s; al
  pasarlos, 503 `FILES_BUSY` con `Retry-After`. Cada operación del almacenamiento tiene tiempo máximo (`S3_TIMEOUT_MS`,
  30 s, y 5 s para conectar), y el envío también: 15 s más lo que tarda a 128 KB/s, hasta 3 minutos; al vencer se corta
  la conexión. Una lectura colgada o un cliente que lee de a pocos bytes no retienen memoria ni un lugar para siempre.

### Nombre original cifrado y hash del objeto cifrado

- El nombre que manda el navegador se sanea, toma la extensión del tipo detectado y se guarda **cifrado con la clave
  de datos del archivo**: «DNI de Fulano.jpg» en la base o en una copia ya es un dato. Es una estructura nueva del
  formato (`RFYN`: marca, formato `0x01`, nonce, nombre cifrado, etiqueta; datos asociados `realfy/name/v1` con la
  cabecera, la inmobiliaria, el archivo, el propósito y la variante), con las mismas primitivas del ADR-0021. El plan
  la preveía; no cambia las estructuras existentes. Volver a envolver la clave de datos no la toca. El propósito y la
  variante se sumaron a los datos asociados después de la revisión, antes de que hubiera ningún nombre guardado en
  ningún ambiente: con escritura en la base, pasar un documento a «foto» ya no deja leer su nombre.
- `storedSha256` es el hash del **objeto cifrado**: verifica el almacenamiento sin la clave y no deja confirmar si un
  DNI conocido está guardado. La integridad del contenido la da la etiqueta de GCM.

### Descarga solo por la API

`GET /api/files/:id` (y `/files/:id/meta` para tipo, fecha y tamaño) es la única forma de leer un archivo privado.
En orden:

1. **Pertenencia primero.** La fila se busca con el filtro de inmobiliaria: de otra inmobiliaria, inexistente,
   eliminada, pendiente o con un id mal formado es el mismo 404, con la misma consulta (ni el mensaje ni el tiempo
   distinguen «es de otra» de «no existe»).
2. **Clave maestra lista**; si no, 503 `FILES_KEY_UNAVAILABLE` sin tocar nada (ADR-0021).
3. **De dónde viene el pedido**: `Sec-Fetch-Site: cross-site` o un `Referer` que no es la web (`CORS_ORIGINS`) —un
   micrositio, por ejemplo— es 403 `FILE_ORIGIN_FORBIDDEN`.
4. **`FileAccessPolicy`** sobre el original: el rol que alcanza el propósito (403 `FORBIDDEN`) y la política de
   lectura de la inmobiliaria (403 `READ_FORBIDDEN`). Los documentos se rigen por el recurso nuevo `persons.files`, el
   Libro IVA además por `invoices`. Las reglas del portal (titular y compartido, partes del contrato, reclamo visible
   y no nota interna) ya están escritas como función pura; su ruta llega con los documentos compartidos, y al portal
   todo rechazo le responderá 404.
5. **La entidad dueña viva** en la inmobiliaria (404). Cuando cada flujo se mude, se suma la fila de negocio. Recién
   después se busca la miniatura, si se pidió.
6. **Un lugar en el carril de memoria** (503 `FILES_BUSY`).
7. **La fila `Granted` antes de leer**: en una transacción con un bloqueo por usuario (`pg_advisory_xact_lock`) que
   primero cuenta los documentos distintos de las últimas 24 horas; al tope (150), 429 `FILE_VOLUME_LIMIT`, también
   al Admin, y pedidos simultáneos no lo pasan. Si la fila no se puede escribir, 503 `ACCESS_LOG_UNAVAILABLE` y no se
   lee nada. Más de 30 en una hora: aviso a los Admin y una línea `ALERTA` en el registro de la API.
8. **El objeto**: hash, descifrado y etiqueta; si no verifica, 500 `FILE_INTEGRITY_ERROR` y una fila
   `DECRYPT_FAILED` (la `Granted` ya escrita queda: el acceso fue autorizado).

La clase de un archivo sale de su propósito en el código (`PURPOSE_RULES`), no de la columna; además la base exige
que coincidan (restricciones de `stored_files`).

Cabeceras: el tipo detectado, `nosniff`, `Content-Disposition` con el nombre saneado (un PDF va **siempre** como
`attachment`: el visor de PDF de Chromium no corre bajo una CSP con `sandbox`, un error conocido de ese navegador; una
imagen puede ir `inline` si se pide), una CSP con `sandbox` que no deja correr nada si el archivo se abre en una
pestaña, `no-store` para los documentos y lo que no es imagen, `Cross-Origin-Resource-Policy: same-site` (Helmet
manda `same-origin` y la web está en otro subdominio del mismo sitio) y `Referrer-Policy: no-referrer`. Sin rangos.
Las imágenes de clase B se guardan una hora en la caché privada del navegador: después de desactivar a un usuario o de
eliminar la foto, la copia que ya tiene puede seguir viéndose hasta una hora (el portal usará `no-store`, porque ahí
dejar de compartir sí tiene que regir enseguida). La web va a mostrar las imágenes con `<img>` y la cookie de sesión
que ya usa: sin enlaces firmados que queden en el historial, en el proxy o en el `Referer`. Lo de los navegadores
(visor de PDF, `same-site`, `Sec-Fetch-Site`) se decidió con su documentación y **no se verificó en un navegador real**.

### Política de lectura con valor por defecto por recurso

Se agrega `persons.files` a los recursos de la política, con valor por defecto **Admin y Gerente** (decisión del
responsable de producto); el resto de los recursos sigue abierto a todos. El valor por defecto pasa a ser por
recurso. La lectura de una política guardada ya era tolerante (un recurso que falta rige con su valor por defecto),
así que las políticas guardadas antes siguen rigiendo y quedan con `persons.files` en Admin y Gerente; al guardar,
la política se sigue validando completa y estricta, salvo `persons.files`: si una web anterior guarda sin él, se
conserva su valor vigente. El nombre original (`originalName`) se suma al enmascarado por defecto de toda respuesta:
aunque una ruta futura lo traiga por error, no le llega a quien no abre documentos.

### Registro de accesos de solo inserción

`sensitive_access_logs` guarda las aperturas concedidas y los rechazos de un documento, los rechazos y las aperturas
del original de un archivo B, la entrega del nombre de un documento en los metadatos (acción `Meta`) y sus rechazos,
cada subida y cada eliminación: quién (con la IP de confianza, la que deja el proxy de la plataforma; los saltos de
confianza se fijan con `TRUST_PROXY_HOPS`, 1 por defecto), qué archivo, la acción, el resultado y el motivo, nunca el
nombre ni el contenido. No todo rechazo deja fila: los 400 de parámetros, los 401 y los 429 del limitador no llegan
al servicio; un rechazo cuya fila no se pudo escribir sigue siendo un rechazo; de los 404 de ids que no existen se
registran a lo sumo 20 por usuario y hora, para que nadie llene la tabla; y de los 503 `FILES_BUSY`, uno por usuario y
minuto (con el servicio saturado, una fila por rechazo cargaría la base justo cuando sobra), con los demás contados en
el registro de la API. El código solo inserta, y un disparador de la base rechaza `UPDATE`, `DELETE` y `TRUNCATE`. La tabla no tiene
relaciones: ninguna cascada la borra. Las pruebas no la vacían: sus filas quedan separadas por inmobiliaria.

**Crecimiento y retención:** el disparador impide toda purga, también una por retención (la IP y el navegador del
personal son datos personales). Con el uso del piloto son pocas filas por día; la retención se planifica con
particiones mensuales que el dueño de la base pueda quitar (`DETACH` y `DROP`) con su propio procedimiento.

### Versiones de clave en uso

Un módulo global que depende solo de Prisma provee a `KeyringService` las versiones de clave maestra que todavía
envuelven algún sobre guardado, leídas de la cabecera de cada sobre (también de los archivos eliminados, que se
pueden restaurar). Desde ahora la API no queda lista si falta una de esas versiones, ni si una de ellas no tiene
testigo en la base (una restauración parcial que lo perdió: sin testigo no se sabe si la clave configurada es la que
envolvió esos archivos). Fuera de pruebas y desarrollo, el proveedor es obligatorio: un contexto que cargue el cifrado
sin el almacén (un comando de operación) no puede saltear la comprobación.

## Qué se garantiza y qué no

**Se garantiza, con pruebas**, para lo que pase por el almacén: quien tenga solo la base, solo el bucket privado,
sus copias o el repositorio no puede leer el contenido ni el nombre de ningún archivo, ni hacer pasar un objeto por
otro (ADR-0021). Otra inmobiliaria no puede saber si un archivo existe. Ningún rol abre un archivo del almacén de un
documento sin `persons.files`, y cada apertura concedida queda registrada antes de leer el objeto. Un PDF armado no
bloquea el proceso: la barrera del hilo del pedido es lineal y no copia el archivo, y la revisión corre en un hilo
aparte con tiempo, memoria, cola y trabajo acotados. Un PDF guardado no tiene, en ningún objeto que el analizador
separa (también los de los flujos de objetos y los que una tabla rota deja sueltos), una acción que no sea ir a una
página del documento o un enlace http(s), ni JavaScript, adjuntos, XFA ni anotaciones multimedia.

**Solo se mitiga:**
- Lo que un lector de escritorio haga con un PDF. Lo que queda, exactamente:
  - **Un lector que lea el archivo distinto que pdf.js.** La revisión cierra los lugares desde donde pdf.js 6 lee
    un objeto (lo comprobó con objetos escondidos en los datos de un flujo, en un comentario, en un texto y dentro de
    un flujo de objetos, que pdf.js carga y la revisión rechaza). Otro lector puede reparar un archivo roto con otras
    reglas y encontrar un objeto en un lugar que pdf.js no mira; no se probó con Acrobat ni con otros de escritorio.
  - **Los errores del propio lector.** La revisión mira la estructura, no las fuentes, las imágenes (JBIG2, JPEG 2000)
    ni los operadores de dibujo: un archivo que aprovecha un error del lector al dibujar una página no se detecta.
  - **Los enlaces web**, que todos los propósitos admiten en una anotación de enlace: un enlace a un sitio engañoso
    pasa (el lector muestra la dirección y pide confirmación antes de abrirla). Los demás enlaces (`mailto:`,
    `file:`, relativos) se rechazan: de 80 archivos PDF reales de distintos generadores (algunos repetidos), revisados
    en local, 67 pasan y los 13 rechazados lo son solo por esos enlaces (3 `mailto:`, 6 `file:`, 4 relativos u otros).
  - **Lo que dice el documento**: un texto que engaña a quien lo lee no es contenido activo.

  Que el PDF **salga siempre como descarga no protege a un lector de escritorio**: la CSP con `sandbox` y
  `attachment` protegen la pestaña del navegador; quien guarda el archivo y lo abre en Acrobat queda expuesto a lo
  de arriba como con cualquier PDF que recibe.
- El volumen: detecta y frena una descarga masiva con una cuenta robada, no la impide del todo.
- El origen del pedido: un micrositio que suprime el `Referer` a propósito no queda bloqueado (el navegador lo marca
  `same-site`); su pedido igual queda registrado y cuenta para el volumen, y no puede leer la imagen sin CORS.
- El registro de solo inserción frente al dueño de la base, que puede quitar el disparador (por eso viaja en la copia
  diaria cifrada).
- Todo lo que puede hacer quien administra el servicio en ejecución o despliega código (ADR-0021 y ADR-0014).

**No cubre todavía:** los archivos que siguen en el bucket viejo con dirección directa hasta que su flujo se mude
(entre ellos los documentos de persona ya cargados, que hoy ve todo rol que ve la ficha), y los datos de la ficha
(DNI, CUIT, CBU), que siguen en claro en la base hasta su propio cifrado. Si el proceso muere entre la escritura del
objeto y la de su fila, queda un objeto suelto: no se puede abrir (su clave de datos nunca se guardó) y el barrido
que los limpia queda para la migración de lo existente (S8). La API usa todavía las credenciales generales del
almacenamiento; el usuario propio limitado a sus buckets queda para el cambio de proveedor (H6).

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
- **15 MB para todo PDF:** un documento de persona no los necesita; un tope más chico achica lo que un archivo armado
  puede pedir de memoria y de tiempo.
- **Un escaneo de bytes como capa que decide:** la revisión del pedido lo esquivó dos veces (primero con cuatro
  formas de escribir el flujo de objetos; después con `/Subtype /Image` o un comentario entre `>>` y `stream`) y un
  archivo de escapes lo hacía tardar segundos y pedir cientos de MB. Queda solo como barrera barata.
- **pdf.js como capa que decide:** no expone las acciones que no son JavaScript (`Launch`, `SubmitForm`, `GoToR` en un
  `/OpenAction`, en un `/AA` o en un botón) ni el diccionario crudo: sus clases internas no se exportan. Leerlas por
  otro camino de la biblioteca no es posible sin depender de su código interno.
- **pdf.js en el hilo del pedido:** no tiene tiempo máximo propio y bloquearía toda la API mientras trabaja.
- **Un hilo nuevo por PDF:** arrancarlo cuesta de 0,1 a 1,6 s; el grupo de hilos persistentes lo paga una vez.
- **Mostrar los PDF en línea:** el visor de Chromium no corre con la CSP `sandbox`, y sacar `sandbox` para los PDF
  dejaría correr lo que el archivo traiga en un visor que no controlamos.
- **Un semáforo por cantidad de descifrados:** el búfer vive hasta que la respuesta termina de salir, así que contar
  descifrados no acota la memoria.

## Consecuencias

- Cada ambiente necesita los buckets `realfy-files` y `realfy-public` con su política antes del primer flujo que
  guarde en el almacén (`docs/despliegue.md`, «Almacén de archivos cifrados»).
- Ventas, Lectura, Marketing, Soporte y Liquidaciones no abren los archivos del almacén de documentos de personas
  salvo que la inmobiliaria lo decida en su política; la pantalla de permisos muestra la fila nueva, que dice que hoy
  rige solo para el almacén cifrado, y su botón vuelve a los valores por defecto.
- La migración solo agrega tablas, tipos, restricciones y disparadores: se aplica antes de que el código nuevo pase
  el chequeo de salud sin afectar al anterior.
- El build deja dos archivos, `dist/main.js` y `dist/pdf-inspector.worker.js`, y la imagen tiene que llevar los dos: sin
  el segundo, la salud responde 503 (`pdf: unavailable`) y el despliegue no reemplaza al que funciona.
- `test/unit/storage-url-policy.spec.ts` lleva la lista de lo que todavía usa direcciones del almacenamiento y el SDK
  fuera del almacén; se achica en cada mudanza y queda vacía cuando se retiren las direcciones.
