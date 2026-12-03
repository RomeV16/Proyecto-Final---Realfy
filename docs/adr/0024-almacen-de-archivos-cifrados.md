# ADR-0024: Almacén de archivos cifrados con descarga autenticada

## Estado

Aceptado. Entran el almacén (tabla `stored_files`, bucket privado, clave opaca), la descarga autenticada
`GET /api/files/:id` con su registro de accesos de solo inserción, el recurso `persons.files` de la política de
lectura y la detección de tipo por contenido. Los documentos de persona, las fotos de propiedades (con su copia pública), el
Libro IVA que genera el sistema y los PDF de boletas ya guardan en el almacén (ver las adendas «documentos de persona» y
«fotos de propiedades» y la de 1 de diciembre; el Libro IVA y las boletas son S7); los del contrato y las fotos de reclamos
se mudan de a uno en pedidos posteriores, sin volver a tocar estas decisiones. **Los
documentos de persona cargados antes del almacén se siguen leyendo con su dirección directa, solo para quien puede abrir
los archivos, hasta que el procedimiento de migración los pase.** Las tres pasadas de la revisión de seguridad del pedido (#284)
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
- **La revisión de un PDF reduce el riesgo; no lo elimina.** Es una lista blanca con rechazo ante la duda, según la
  regla de PDF del propósito (`pdf` en `file-purposes.ts`; hoy todos rechazan cifrados y contenido activo, y admiten
  enlaces web http(s)):
  1. **Primera barrera barata** (`sniff.ts`), en el hilo del pedido: busca en los bytes, sin copiarlos ni pasarlos a
     texto, `/Encrypt` y los nombres activos escritos en claro (`/JavaScript`, `/JS`, `/Launch`, `/SubmitForm`,
     `/ImportData`, `/GoToR`, `/GoToE`, `/RichMedia`, `/EmbeddedFile(s)`, `/XFA`). Corta lo obvio sin ocupar un hilo;
     15 MB se recorren en milisegundos. No decide nada más: no decodifica escapes ni descomprime.
  2. **La revisión que decide**, en un grupo de dos hilos persistentes (`pdf-inspector.ts` y
     `pdf-inspector.worker.ts`, su propio punto de entrada del build):
     - **El analizador** (`pdf-structure.ts`), una pasada sobre el `Buffer` que separa los objetos y revisa **cada
       diccionario de cada objeto** que separa, también los de las actualizaciones incrementales y los que una tabla
       rota deja sueltos, con los nombres ya sin escapes `#xx`. Los flujos de objetos (todo flujo con `/First`, sin
       importar `/Type`, `/Subtype` ni lo que haya antes de `stream`) los lee como pdf.js: resuelve las entradas
       indirectas de su diccionario (`/Length`, `/N`, `/First`, `/Filter`, `/DecodeParms`), descomprime con Flate,
       ASCIIHex, ASCII85 y el predictor PNG, lee la cabecera con el mismo análisis léxico (comentarios incluidos)
       exigiendo exactamente N pares de enteros, y lee cada objeto en su propio tramo.
       - **Lista blanca de acciones** en todo lugar donde va una acción (`/A`, `/PA`, el `/Next` de una acción, todo
         `/Type /Action`; también por referencia): solo `GoTo` (un destino del mismo documento) o `URI` http(s) en un
         enlace; en `/OpenAction` y `/AA` (los que se disparan solos), solo un destino o `GoTo`. En cualquier
         diccionario se rechazan además los tipos de acción del estándar que no sean esos dos, `/JS`, `/JavaScript`,
         el guion de una vista 3D, las anotaciones 3D, de película y de sonido, los adjuntos (`/EmbeddedFiles`, `/EF`,
         `FileAttachment`, `RichMedia`), XFA y `/Encrypt`.
       - **No se puede verificar** —y se rechaza— una clave repetida donde pesa (una acción, una anotación, el
         catálogo, un flujo o una clave que la revisión mira; un diccionario de nombres a destinos con nombres
         repetidos, como los que genera Google Docs, se lee como pdf.js), un nombre con un byte de control, un `{`,
         `}`, `)` o `>` suelto o un cierre que no corresponde (pdf.js los toma como un valor y las claves que siguen se
         corren; las llaves de una función PostScript van en los datos de un flujo y no cuentan), un flujo
         de objetos con otro filtro o que no descomprime, un predictor TIFF, una cabecera de flujo de objetos que no es
         exactamente N pares de enteros, una referencia de su diccionario que no se resuelve sin ambigüedad, la
         palabra `stream` sin diccionario, un tipo de acción o una dirección escritos como referencia, una acción por
         referencia que no se encuentra, y pasar cualquier tope (4 millones de símbolos, 64 KB por símbolo, 100
         niveles, 20 000 flujos, 16 MB descomprimidos por flujo y 48 MB en total, un millón de claves de diccionario y
         150 000 objetos: un archivo de miles de diccionarios no llega al tope de memoria del hilo).
       - Cuenta sus pasos (`work`: bytes que recorre, busca y descomprime, y lecturas por posición). Las pruebas de
         rendimiento comprueban con ese contador que el trabajo crece linealmente y queda bajo un tope por byte, sin
         depender del reloj.
       - Imita además las reglas de pdf.js para encontrar objetos (los `n g obj` y `trailer` que encontraría al
         reparar el archivo y las posiciones a las que salta) y no verifica lo que cae fuera de lo que leyó. Es una
         imitación: la comprobación de verdad es la comparación que sigue.
     - **pdf.js** (`unpdf`, la biblioteca que ya lee las boletas), si el analizador pasa: guiones del documento, de las
       páginas y de los campos, adjuntos (`getAttachments()` devuelve un `Map`), XFA, enlaces de las anotaciones y de
       los marcadores (`getOutline()`) a algo que no es http(s), acciones con nombre en un marcador, más de 200
       páginas, más de 2000 anotaciones, más de 10 000 marcadores y todo lo que no puede abrir. pdf.js no expone las acciones
       que no son JavaScript (un `Launch` en el `/OpenAction`, un botón con `SubmitForm`): por eso decide el
       analizador.
     - **La comparación en ejecución.** pdf.js no expone su tabla de referencias: el hilo carga el mismo `pdfjs.mjs` de
       `unpdf` con una línea más en el constructor de `XRef`, que le entrega la instancia; si ese lugar no está
       exactamente una vez (otra versión de pdf.js), el hilo no arranca y la salud responde 503. Después de abrir el
       documento, **cada objeto de la tabla de referencias de pdf.js** que pdf.js puede leer se compara con lo que leyó
       el analizador: el mismo número, **del mismo lugar** (la posición del encabezado en el archivo, o el mismo flujo
       de objetos e índice) y **con la misma forma** (las claves del diccionario, su `/S` y su `/Type`, y lo mismo de
       los diccionarios de acciones anidados en `/A`, `/OpenAction`, `/AA`, `/Next` y `/PA`; el tipo de los demás
       valores). Cualquier diferencia no se puede verificar. Las dos lecturas que la revisión del pedido
       encontró distintas (un comentario en la cabecera de un flujo de objetos y un `/DecodeParms` por referencia)
       y la de la cuarta pasada (un `{` suelto) las detecta esta comparación por sí sola, con la lectura vieja
       simulada en la prueba. Compara la forma, no
       cada valor: dos lecturas que difieran solo en un valor con las mismas claves no se detectan.
     - Cada hilo revisa de a un PDF con 5 s de tiempo máximo real (al vencer se termina el hilo y se arranca otro) y
       256 MB de memoria; la cola tiene tope (8) y espera máxima (10 s): al pasarlos, 503 `FILES_BUSY` reintentable.
       Una inmobiliaria no ocupa los dos hilos a la vez ni más de la mitad de la cola. Lo más lento legítimo que se
       midió es un documento de texto de 150 páginas, 1,3 s; un escaneo de 30 páginas (12 MB), 40 ms; la comparación
       no cambia esos tiempos. En producción el trabajador es siempre el compilado: sin él, el hilo no arranca. La
       salud (`/api/health`, campo `pdf`) revisa un PDF mínimo: si el hilo no arranca, 503.

  Los rechazos dicen la causa (`cause`: `encrypted`, `actions`, `attachments`, `xfa`, `unverifiable`) y un mensaje
  que le dice al usuario qué hacer (quitar la contraseña, imprimirlo de nuevo como PDF). Las boletas (S7), que llegan
  de empresas de servicios, usan la misma regla estricta (cifrado y contenido activo se rechazan) pero el documento
  que no pasa no se pierde: queda en revisión sin archivo (`FILE_REJECTED`) y sin extraerle el texto. `mailto:` se
  rechaza en todo propósito salvo las boletas, que lo admiten solo en un enlace (nunca en `/OpenAction` ni en un
  evento), con a lo sumo `subject`, `body`, `cc` y `bcc` (también escritos con `%`) y sin saltos de línea
  (`pdf-links.ts`, que comparten el analizador y la opinión de pdf.js). Cada PDF ocupa un hilo: se admiten 20 por minuto por usuario y 60 por inmobiliaria
  (429 `PDF_UPLOAD_RATE_LIMITED`).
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
aparte con tiempo, memoria, cola y trabajo acotados.

**Sobre el contenido activo de un PDF no hay garantía**, solo lo que el código comprueba: en cada objeto que separa el
analizador no hay una acción fuera de la lista blanca, JavaScript, adjuntos, XFA ni anotaciones multimedia; y cada
objeto de la tabla de referencias de pdf.js 6 (la versión de `unpdf` 1.8.1) lo leyó el analizador del mismo lugar y
con la misma forma (claves, `/S` y `/Type`, también de las acciones anidadas). Ante la duda, se rechaza.

**Solo se mitiga:**
- Lo que un lector de escritorio haga con un PDF. Lo que queda, exactamente:
  - **Un lector que lea el archivo distinto que pdf.js.** La comparación es contra pdf.js. Otro lector (Acrobat,
    Foxit, poppler) puede reparar un archivo roto con otras reglas, quedarse con la primera de dos claves repetidas
    donde la revisión admite la última (un diccionario de destinos con nombres) o interpretar un byte distinto; no se
    probó con ninguno.
  - **Dos lecturas con la misma forma.** La comparación mira las claves, `/S` y `/Type` (también de las acciones
    anidadas), no cada valor: si pdf.js y el analizador leyeran una dirección o un destino distintos con las mismas
    claves, no se vería.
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
(DNI, CUIT, CBU), que se cifraron después (ADR-0027) y ya no quedan en claro en la base. Si el proceso muere entre la escritura del
objeto y la de su fila, queda un objeto suelto: no se puede abrir (su clave de datos nunca se guardó) y el barrido
que los limpia queda para la migración de lo existente (S8). La API usa todavía las credenciales generales del
almacenamiento; el usuario propio limitado a sus buckets queda para el cambio de proveedor (H6).

## Condiciones previas a conectar una subida

La revisión de los PDF reduce el riesgo; no alcanza sola para documentos que sube cualquiera. **Antes de conectar al
almacén cualquier flujo que reciba PDF de afuera** —los documentos de persona (S3) y, sobre todo, las boletas que
llegan por correo de remitentes externos (S7)— hace falta, en el pedido que lo conecte:

1. **Normalizar el PDF antes de guardarlo** y revisar el resultado normalizado: reescribirlo con una herramienta como
   `qpdf` (sin flujos de objetos, con los flujos descomprimidos y sin actualizaciones incrementales), o convertir a
   imágenes los documentos de identidad. Lo que se guarda y se entrega es lo normalizado.
2. **Probar contra lectores de escritorio reales** (Acrobat Reader, al menos) los casos de la revisión y los PDF
   reales de cada flujo.
3. **Ampliar la prueba diferencial**: comparar también los valores (direcciones, destinos, acciones siguientes), no
   solo la forma, y sumar al cuerpo de casos PDF reales de ese flujo.

**Estado en S7 (boletas por correo).** El pedido conecta las boletas con la revisión completa y con `mailto:` según
lo pedido, pero **no** cumple las condiciones 1 y 2: no se normaliza el PDF (la imagen no trae `qpdf`) y no se probó
con un lector de escritorio. Lo que sí hace: ninguna boleta se lee ni se guarda antes de la revisión; el rechazo no
pierde la boleta (queda en revisión); el archivo se entrega solo como descarga (`attachment`, `nosniff`, CSP
`sandbox`) a Admin, Gerente, Liquidaciones y Lectura de la misma inmobiliaria, con registro de cada apertura; y la
prueba diferencial ya compara las direcciones de los enlaces y de los marcadores con la misma regla que el
analizador. **Queda como riesgo residual abierto**: un PDF armado para un lector de escritorio que pase la revisión lo
abriría quien lo descargue. Cerrarlo (normalizar con `qpdf` en `Dockerfile.api` y probar con Acrobat) es la condición
para dejar de aceptar el riesgo y para S3 (documentos de persona).

**Riesgo aceptado (R-16).** La falta de normalización con `qpdf` no bloquea S7 y queda aceptada formalmente (la adenda del
1 de diciembre de 2026 más abajo extiende la misma aceptación a los PDF de documentos de persona):
- **Quién y cuándo:** el responsable técnico, el 1 de diciembre de 2026.
- **Hasta cuándo:** antes de marzo de 2027. S3 (documentos de persona) ya salió con el PDF aceptado sin normalizar, así
  que el plazo es uno solo para los PDF de boletas y los de documentos de persona. Pasado ese plazo hay que normalizar o
  volver a decidir por escrito.
- **Por qué se acepta:** S7 baja el riesgo respecto de `main`, donde el PDF de cualquier remitente se guardaba sin
  revisar y se servía con una URL firmada; los mismos remitentes pueden mandar ese PDF directo al correo del personal. Los PDF de documentos de persona los sube
  personal con sesión y pasan por la misma revisión, con la subida apagable (`FILES_PDF_UPLOADS=off`).
- **Qué cerraría `qpdf`:** las diferencias de lectura entre el analizador o pdf.js y un lector de escritorio.
- **Qué no cerraría:** los errores de memoria del lector al procesar fuentes o imágenes (solo lo cierra convertir el PDF
  a imagen) ni las bombas de descompresión (`qpdf --decode-level=generalized` descomprime igual; lo cubre un tope de
  bytes descomprimidos en la revisión).
- **Mitigaciones vigentes:** la revisión del #284, la descarga con registro de cada apertura, los roles acotados y la
  casilla `boletas+<slug>@`. En la pantalla, el PDF se baja con un solo enlace y se recomienda abrirlo con el
  navegador, que no necesita Acrobat.
- **Boletas anteriores a S7:** no se revisaron nunca y siguen saliendo por una URL firmada de 10 minutos. La
  migración de lo existente (S8) tiene que pasar cada PDF por la revisión completa (`files.store('BillPdf')`), no
  copiarlo cifrado sin mirar; lo que se rechace queda `FILE_REJECTED` y se borra el objeto anterior.

**Otras decisiones de S7.**
- **Rechazo pasajero y definitivo:** el apagado, el hilo que no arranca o que terminó no dependen del archivo: la
  revisión responde 503 `PDF_REVIEW_UNAVAILABLE`, el documento se deshace y el correo reintenta. Lo que sí es del
  archivo (cifrado, contenido activo, tamaño, tipo) queda `FILE_REJECTED` y es definitivo. El tiempo máximo bajo carga
  no se puede clasificar: queda `FILE_REJECTED` con `PDF_UNVERIFIABLE`, y reenviar el mismo PDF reprocesa ese
  documento (los documentos rechazados sin archivo por una causa que no es del contenido no devuelven «duplicado»).
- **Cupo del correo:** el PDF de un remitente externo cuenta con la clave `mail` y tiene un cupo propio por inmobiliaria
  (20 por minuto) que no descuenta del cupo del personal. Sigue compartiendo el grupo de hilos de revisión de toda la
  plataforma: con varias inmobiliarias atacadas a la vez, las subidas de otras pueden recibir 503 reintentable; un tope
  global del canal de correo queda para cuando haga falta.
- **Borrado físico de `BillDocument`:** la excepción de la política de borrado se acota en el uso: solo se borra el
  documento recién creado, sin archivo ni boletas y todavía `Recibida`.
- **`fileId` sin clave foránea:** es una decisión de diseño, como `uploadedById`. El acceso no depende de ella, porque
  cada apertura comprueba que un `BillDocument` o un `LibroIvaExport` de la misma inmobiliaria enlace ese archivo.
  Purgar un `StoredFile` dejaría al documento apuntando a un 404.
- **`mailto:`:** además de los parámetros, se valida la dirección (cero o más direcciones simples separadas por coma) y
  se rechaza `;` en la consulta.

## Adenda: documentos de persona sobre el almacén

Los documentos de persona (DNI, recibos, garantías) pasaron al almacén:

- **Cada documento tiene tipo** (`PersonDocumentKind`) y, si se comparte, su audiencia del portal (`sharedWith`). Son clase
  A, sin miniatura. La fila de negocio (`person_documents`) guarda el tipo, el tamaño, la fecha y `fileId`; no guarda el
  nombre original (queda cifrado en el archivo y se entrega solo como nombre de la descarga) ni una dirección.
- **La apertura exige la fila de negocio.** Además de la persona dueña viva, `GET /files/:id` comprueba que exista un
  `PersonDocument` que apunte a ese archivo y a esa persona (paso 3 del plan); un archivo sin fila no se abre.
- **Un cambio de dueño vuelve a envolver la clave.** La fusión de personas llama a `FileService.reassignOwner` dentro de su
  transacción: desenvuelve la clave de datos con el dueño anterior, la envuelve para la conservada con la versión activa,
  y escribe sobre y dueño juntos con comparar e intercambiar sobre el sobre leído. Si no hay clave, el sobre no abre o otro
  proceso lo cambió, la fusión entera falla y no mueve nada. Deja una fila `Rewrap` en el registro de accesos.
- **Compartir exige poder abrir.** Quien sube o edita documentos pero no puede abrirlos (Ventas, por defecto) no decide con
  quién del portal se comparten.
- **Persona eliminada.** La ficha eliminada lista sus documentos sin poder abrirlos (`canOpen` falso, descarga 404 por
  dueño eliminado); al restaurarla vuelven a abrirse. No se sube ni se cambia nada en una persona eliminada.
- **Transición.** Las filas anteriores (`fileId` nulo) siguen con su nombre y su `url`, esta última solo para quien puede
  abrir los archivos; eliminar una limpia su objeto en claro; no se comparten. `url` pasó a aceptar nulo.
- **PDF de persona.** La condición previa de esta decisión (normalizar el PDF con una herramienta como `qpdf`, probar
  contra lectores de escritorio reales y ampliar la prueba diferencial) no se cumplió en este pedido. Ver la adenda del
  1 de diciembre de 2026 más abajo: la subida de PDF queda encendida por defecto y `FILES_PDF_UPLOADS=off` la apaga
  (400 `PDF_UPLOADS_DISABLED`).

## Alternativas descartadas## Alternativas descartadas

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
  `/OpenAction`, en un `/AA` o en un botón). Su tabla de referencias se usa solo para comparar, con un enganche en su
  código interno que, si cambia la versión, deja el hilo sin arrancar en lugar de revisar a medias.
- **Solo imitar a pdf.js, sin comparar:** la tercera pasada de la revisión mostró dos lecturas distintas (T1 y T2)
  fáciles de armar; un analizador que tiene que coincidir con un lector sin comprobarlo se equivoca de a poco.
- **pdf.js en el hilo del pedido:** no tiene tiempo máximo propio y bloquearía toda la API mientras trabaja.
- **Un hilo nuevo por PDF:** arrancarlo cuesta de 0,1 a 1,6 s; el grupo de hilos persistentes lo paga una vez.
- **Mostrar los PDF en línea:** el visor de Chromium no corre con la CSP `sandbox`, y sacar `sandbox` para los PDF
  dejaría correr lo que el archivo traiga en un visor que no controlamos.
- **Un semáforo por cantidad de descifrados:** el búfer vive hasta que la respuesta termina de salir, así que contar
  descifrados no acota la memoria.

## Adenda: fotos de propiedades (S6)

Las fotos de propiedades son el primer flujo del usuario que guarda en el almacén y el único con una copia pública.

- **Dos copias, dos clases.** El original y la miniatura de una foto se guardan cifrados en el bucket privado como
  clase B (`PropertyPhoto`, dueño `Property`, filas propias con `parentId`) y `PropertyMedia` apunta a ellos con
  `fileId` y `thumbFileId` (únicos, `RESTRICT`). La fila ya no lleva `url` ni `thumbnailUrl`: se eliminaron en S9 y `fileId` es
  obligatorio.
- **Cuándo hay copia pública.** La propiedad está publicada (`listings/publication-state.ts`) si no está eliminada y
  tiene al menos un aviso `Publicado`, sin vencer, de **cualquier** portal, cuya operación está `Disponible`. Los
  portales externos descargan las fotos, así que cuentan igual que el micrositio, que usa la misma función.
- **La copia.** `PublicMediaService` (único lector del bucket privado además del almacén: lo hace el sistema, solo
  para fotos de propiedades publicadas) descifra y sube en claro `m/<uuid>.jpg` y `m/<uuid>-t.jpg`, con
  `Cache-Control: public, max-age=3600` y una clave al azar que no lleva inmobiliaria ni propiedad. La clave y la fecha
  van en `stored_files.publicKey` y `publishedAt` (una restricción exige que vayan juntas y solo en fotos de
  propiedades). Cada publicación nueva genera claves nuevas, así un enlace viejo filtrado deja de servir al retirar la
  foto. Un original publicado deja una fila `Share` en el registro de accesos y uno retirado, `Unshare`.
- **Sincronización idempotente.** `syncProperty` calcula el estado deseado y lo compara con el real. Se llama al
  guardar los avisos, al pausar lo no disponible, al cambiar el estado de una operación, al eliminar o restaurar la
  propiedad y al subir o borrar una foto, y una pasada cada 15 minutos (`PublicMediaScheduler`) recorre las
  inmobiliarias: cubre los vencimientos (`expiresAt` se evalúa al leer) y los cambios que no pasan por la propiedad
  (un contrato activado, una venta cerrada). Retirar es primero el objeto y después la clave de la fila: si el
  borrado falla, la clave se conserva y la próxima pasada lo reintenta.
- **Micrositio y portal público.** Piden solo las fotos con copia pública y arman la
  dirección con `PUBLIC_MEDIA_BASE_URL`, o con el bucket público del almacenamiento si no está definida. La web
  pública no cambia de forma (`url` y `thumbnailUrl`).
- **El personal** ve las fotos por `GET /files/:id` con la sesión (`?variant=thumb` para la miniatura): la web las baja
  como archivo y las muestra con una URL de objeto, porque la sesión viaja en un encabezado y no en una cookie.
- **Aviso para los portales.** Con la propiedad publicada entrega la dirección pública; sin publicar, la foto no
  tiene dirección y el personal la descarga para subirla a mano.
- **Formatos.** El almacén admite JPEG, PNG y WebP; GIF, TIFF y AVIF, que el alta de fotos aceptaba antes, ya no.
- **Fotos anteriores.** Pasaron al almacén con `ops:migrate-files` (S8) y su original en claro se borra con
  `ops:purge-legacy-files` (S9); el borrado de una foto ya no toca el bucket anterior.
- **Límite.** El retiro de una foto del bucket público es inmediato, pero el navegador o un CDN que ya la tienen la
  siguen sirviendo hasta que vence la hora de caché. Al alquilarse una propiedad por un contrato, las copias se retiran
  a más tardar en 15 minutos (la pasada), no en el mismo pedido.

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
- El pedido que conecte una subida de PDF al almacén tiene que cumplir antes las «Condiciones previas a conectar una
  subida» (normalizar, probar con lectores de escritorio y ampliar la prueba diferencial); S7 las dejó parcialmente
  abiertas, como dice «Estado en S7».
- `test/unit/storage-url-policy.spec.ts` lleva la lista de lo que todavía usa direcciones del almacenamiento y el SDK
  fuera del almacén; se achica en cada mudanza y queda vacía cuando se retiren las direcciones.

## Objetos sin fila (registro para S8)

Si `storage.delete` falla al deshacer una subida, o el proceso muere entre escribir el objeto y confirmar la
transacción, queda un objeto cifrado sin fila `StoredFile`. Nadie puede llegar a él (la clave es opaca y no hay
dirección pública) y no es una fuga, pero cuenta como retención para la supresión de datos. La limpieza falla con
una línea `OBJETO_HUERFANO bucket=private clave=...` en el registro de la API. El barrido (listar `v1/<inmobiliaria>/`,
comparar con las filas y borrar lo que tenga más de un día) necesita una operación de listado que `ObjectStorage`
todavía no tiene: queda para la migración de S8.

## Adenda del 1 de diciembre de 2026: PDF de documentos de persona

Las inmobiliarias suben los DNI escaneados como PDF; apagar la subida sería una regresión funcional. Por eso los PDF de
documentos de persona se aceptan por defecto, **sin normalizar con `qpdf`**, y el riesgo residual se acepta (R-16, que
alcanza ahora también a los documentos de persona además de los PDF recibidos por correo):

- Se mantiene la validación estructural y de tamaño ya vigente (tope de 10 MB, páginas, bomba de descompresión, contenido
  activo).
- Un PDF de afuera se sirve siempre como adjunto: `Content-Disposition: attachment` aunque se pida `inline`,
  `X-Content-Type-Options: nosniff`, `Content-Security-Policy` con `sandbox`, y sin miniatura.
- `FILES_PDF_UPLOADS=off` apaga la subida (400 `PDF_UPLOADS_DISABLED`).
- Pendientes: normalización con `qpdf`, pruebas con lectores de escritorio reales y prueba diferencial ampliada. Revisión
  de la aceptación del riesgo a más tardar en marzo de 2027.

## Adenda del 2 de diciembre de 2026: documentos compartidos en el portal (S4)

- **Alcance.** `GET /portal/documents` lista y `GET /portal/files/:id` abre los documentos de la propia ficha de la persona cuya audiencia (`sharedWith`) coincide con un portal al que accede hoy: `Inquilino` si es inquilina de un contrato que no está en borrador, `Propietario` si es titular (`PortalAccessService`). Una persona con los dos portales abre lo compartido con cualquiera de sus audiencias. No hay documentos de contrato todavía (no hay cómo subirlos): la regla `contract-shared` queda lista y el propósito `ContractDocument` sigue cerrado al portal. Antes de abrirlo, la búsqueda de contratos de `factsFor` (`facts.contract`) debe saltear los contratos en borrador y, para titulares, exigir que estén vigentes: la audiencia sale de algún contrato que no es borrador, pero `contract-shared` mira las partes de este contrato, y sin ese filtro una persona inquilina de un contrato activo abriría los documentos de un borrador donde también figura. Hace falta un e2e con una persona inquilina en un contrato y titular en otro.
- **Aislamiento.** La regla `owner-shared` exige `ownerId` = la persona de la sesión: la otra parte de un contrato, otro inquilino y otra inmobiliaria reciben el mismo 404 `FILE_NOT_FOUND` que un id inexistente. Quien dejó de tener acceso al portal (contrato vuelto a borrador, credencial desactivada, persona eliminada) deja de abrirlos: la audiencia se deduce en cada pedido, no se guarda.
- **Auditoría.** Va por el mismo camino que el personal: fila `Granted` antes del primer byte (actor `Portal`, id de la persona) y fila `Denied` con el motivo (`NOT_SHARED`, `NOT_OWNER`, `NOT_FOUND`). Un PDF sale siempre como adjunto, con `no-store`, y aunque se pida en línea el acceso queda como `Download` (solo una imagen pedida en línea es `View`).
- **Portal de titulares.** La API ya sirve a la audiencia `Propietario`; la pantalla de titulares llega con sus páginas (T1 y T2). La lista no trae el nombre original: está cifrado en el archivo y el servidor lo manda al descargar.

## Limpieza de lo anterior al almacén (S9)

Con todo lo anterior migrado (S8) y verificado, la limpieza saca del código y del esquema lo que ya no se usa:

- **Columnas.** Se eliminan `PersonDocument.url`, `PropertyMedia.url` y `thumbnailUrl`, `TicketAttachment.url` y
  `thumbnailUrl`, `LibroIvaExport.s3Key` y `fileUrl`, `BillDocument.storageKey` y los `pdfUrl` que nunca se escribieron
  (`Liquidacion`, `OwnerStatement`, `OwnerRendicion`, `Comprobante`). `fileId` pasa a ser obligatorio en documentos de
  persona, fotos, adjuntos y libros de IVA; en las boletas sigue siendo opcional (un mensaje puede no traer adjunto).
- **La migración se niega a correr** si queda una fila con dirección anterior y sin archivo cifrado listo (`RAISE EXCEPTION`,
  la base queda intacta). La consulta de la guarda también comprueba, donde no hay clave foránea (adjuntos de reclamos, Libro
  IVA, boletas), que `fileId` apunte a un archivo `Listo`. Pero Prisma deja la migración registrada como fallida (P3009) y todo
  `migrate deploy` posterior, incluso el de la imagen anterior, se niega hasta `prisma migrate resolve --rolled-back`. Por eso la
  misma consulta se publica como `prisma/pre-deploy/archivos-anteriores-pendientes.sql` y se corre en solo lectura antes de
  desplegar; desplegar S9 antes de S8 no pierde datos, pero deja el despliegue trabado hasta ese `resolve`.
- **Rutas y servicios.** Se retiran `GET /bills-intake/documents/:id/file` (la transición), `S3Service` con
  `getObjectUrl`, `getPresignedUrl` y `upload`, y el visor de PDF anteriores de la web. Ningún archivo fuera de
  `common/storage/` habla con el proveedor: la prueba de política (`storage-url-policy.spec.ts`) tiene vacías las listas
  de pendientes.
- **El bucket anterior.** Se conserva la clave del original en claro en `stored_files.legacyObjectKey` y
  `ops:purge-legacy-files` (en seco por defecto, con la misma confirmación que el resto de los comandos del operador)
  la borra, junto con la miniatura hermana de las imágenes, después de verificar el archivo cifrado y de 7 días de uso. Escribe una
  fila `Purge` del registro de accesos por objeto y deja la clave en `null`. Con el bucket vacío en los dos ambientes se
  elimina `realfy-media`.
- **Marcha atrás.** Antes de desplegar S9 se puede volver a la imagen anterior (si la guarda se negó, después de `prisma
  migrate resolve --rolled-back`). **Con S9 aplicada solo se va hacia adelante** (o se restaura la copia previa de la base):
  la imagen anterior arranca, pero su cliente pide columnas que ya no existen (`P2022`) y responde 500 en la ficha de persona,
  propiedades, galería, reclamos, portal, Libro IVA y boletas. La purga solo agrega que los originales en claro ya no existen.
- **Fuera de S9.** Las columnas deprecadas `persons.cbu`, `bankAlias` y `bankName` (la fuente es `PersonBankAccount`) no se
  quitan acá: se eliminan en la migración del PR de datos bancarios (#342), que ya las retira con su propia guarda.
