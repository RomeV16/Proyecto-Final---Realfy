# ADR-0021: Cifrado de sobre para archivos con clave maestra versionada

## Estado

Aceptado. Entra la biblioteca de cifrado y la gestión de la clave maestra, con su
testigo y su estado en el chequeo de salud. Ningún archivo la usa todavía: el
almacén de archivos, la descarga autenticada y el paso de cada tipo de archivo
(documentos de persona, fotos de reclamos, fotos de propiedades, Libro IVA y
boletas) se suman en pedidos posteriores sin volver a tocar el formato.

## Fecha

2026-11-29.

## Contexto

La revisión de la tesis pidió cifrar las imágenes de DNI y proteger los
documentos de los clientes, de modo que quien tenga acceso solo a la base de
datos, solo al almacenamiento de objetos o solo a sus copias no pueda leerlos.

Hoy los archivos se guardan en claro en un único bucket y la base guarda su
dirección directa. El único cifrado de la API es el de los certificados de ARCA
(`common/crypto/crypto.service.ts`): secretbox de libsodium, sin datos asociados,
con la versión de la clave fija en 1 y una rotación que recibe la clave nueva
como argumento. Sin datos asociados, un objeto cifrado se puede poner en el lugar
de otro y descifra igual.

## Decisión

**Cifrado de sobre con AES-256-GCM del módulo `node:crypto`.** Cada objeto tiene
su propia clave de datos de 32 bytes aleatorios, que cifra el contenido una sola
vez. Esa clave se guarda envuelta (cifrada) con una subclave de la clave maestra
activa. El código vive en `apps/api/src/common/file-crypto/`:

- `format.ts`: constantes, armado y parseo estricto de cada estructura.
- `envelope.ts`: `sealFile`, `openFile` y `rewrapEnvelope`, funciones puras.
- `keyring.ts`: lectura de las variables, derivación de subclaves y testigo.
- `keyring.service.ts`: verificación al arrancar y estado de la clave.
- `file-crypto.service.ts`: el punto de entrada para el resto de la API.

`CryptoService` de ARCA no se toca: conserva `ARCA_MASTER_KEY`, su formato y su
registro de accesos. Pasarlo a este sobre queda como mejora.

### Formato

Todas las estructuras usan nonce aleatorio de 96 bits y etiqueta de 128 bits, y
empiezan con una marca de cuatro letras y un byte de versión de formato. El
parseo es estricto: largo exacto (o, en el objeto, entre el mínimo y el tope),
marca exacta y formato conocido; no hay bytes opcionales, así que cualquier byte
de más, de menos o desconocido es un error.

**Objeto cifrado** (va al almacenamiento):

| Desde | Bytes | Contenido |
|---|---|---|
| 0 | 4 | Marca `RFYF` |
| 4 | 1 | Formato `0x01`: AES-256-GCM en una pasada, en memoria |
| 5 | 12 | Nonce |
| 17 | n | Texto cifrado (n = largo del contenido, de 0 a 15 MiB) |
| 17 + n | 16 | Etiqueta |

**Sobre** (la clave de datos envuelta, va a la base): 67 bytes.

| Desde | Bytes | Contenido |
|---|---|---|
| 0 | 4 | Marca `RFYK` |
| 4 | 1 | Formato `0x01` |
| 5 | 2 | Versión de la clave maestra, entero sin signo big-endian (1 a 65535) |
| 7 | 12 | Nonce |
| 19 | 32 | Clave de datos cifrada |
| 51 | 16 | Etiqueta |

**Testigo**: igual que el sobre, con la marca `RFYC` y, en lugar de la clave de
datos, un valor conocido de 32 bytes (`realfy/key-check/v1/known-value.`).

**Nombre original** (va a la base, lo agregó el almacén de archivos, ADR-0024):
marca `RFYN`, formato `0x01`, nonce de 12 bytes, el nombre en UTF-8 cifrado (de 1
a 1024 bytes) y la etiqueta. Se cifra con la misma clave de datos del archivo, con
su propio nonce, así volver a envolver la clave no lo toca.

Un formato nuevo, por ejemplo uno por partes para archivos de más de 15 MiB, se
suma con otro valor del byte de formato sin migrar lo existente.

### Datos asociados

Los datos asociados se codifican como una etiqueta de dominio seguida de cada
campo, todos precedidos por su largo en dos bytes big-endian (cada campo, de 1 a
255 bytes). Los campos de texto tienen que ser ASCII imprimible (0x20 a 0x7e): una
cadena de JavaScript con un sustituto UTF-16 suelto se codifica en UTF-8 como
U+FFFD, y dos cadenas distintas darían los mismos bytes. La cabecera de la
estructura es uno de los campos, así que cambiar el byte de formato o la versión
de la clave invalida la etiqueta.

El propósito (`PersonDocument`, `ContractDocument`, `PropertyPhoto`,
`TicketPhoto`, `LibroIva`, `BillPdf`), la variante (`Original`, `Miniatura`) y el
tipo de dueño (`Person`, `Contract`, `Property`, `Ticket`, `Tenant`,
`BillDocument`) son listas cerradas, en el tipo y al ejecutar. Un valor nuevo se
agrega; cambiar o quitar uno deja ilegible lo que lo usó.

| Estructura | Etiqueta de dominio | Campos, en orden |
|---|---|---|
| Objeto | `realfy/file/v1` | cabecera (5 bytes), inmobiliaria, registro del archivo, propósito, variante |
| Sobre | `realfy/dek/v1` | cabecera (7 bytes), inmobiliaria, registro del archivo, tipo de dueño, dueño |
| Testigo | `realfy/key-check/v1` | cabecera (7 bytes) |
| Nombre original | `realfy/name/v1` | cabecera (5 bytes), inmobiliaria, registro del archivo, propósito, variante |

Así:

- el objeto de un archivo puesto en el lugar de otro no abre, porque el registro
  no coincide;
- mover una fila a otra inmobiliaria no abre, porque cambia la inmobiliaria;
- copiar el sobre de una fila a otra, o cambiar el dueño con acceso de escritura a
  la base, no abre al desenvolver;
- leer la miniatura como original, o un documento como foto de reclamo, no abre.

El dueño va solo en el sobre: un cambio legítimo de dueño (hoy, la fusión de
personas) vuelve a envolver la clave de datos con el dueño nuevo sin recifrar el
contenido.

**La inmobiliaria sale del pedido.** `FileCryptoService` toma la inmobiliaria del
contexto del pedido en curso, el mismo que usa el filtro de Prisma, y no de un
parámetro que el llamador podría sacar de la propia fila: así una fila de otra
inmobiliaria no se abre ni se escribe por error. Los procesos sin pedido (un
script de migración, un proceso programado) usan `forTenantWithoutRequest`, que
la recibe de forma explícita. Los campos `Bytes` de Prisma llegan como
`Uint8Array` y se aceptan sin copiar; cualquier otro tipo es un error de uso,
distinto del error de integridad.

### Clave maestra y subclaves

- `DATA_MASTER_KEY_V<n>`: cada versión, 32 bytes en base64 canónico
  (`openssl rand -base64 32`). Solo en el servicio `api`, distinta en cada
  ambiente.
- `DATA_MASTER_KEY_ACTIVE`: la versión con que se envuelve lo nuevo.
- Se rechaza al leer, en cualquier ambiente: un largo o un base64 inválidos, una
  clave con todos los bytes iguales, una clave cuyos 32 bytes son todos ASCII
  imprimible (una clave de prueba escrita a mano; una aleatoria cae ahí con
  probabilidad menor que 10⁻¹³), la clave pública de desarrollo, dos versiones
  con la misma clave, una versión activa sin su clave y cualquier variable
  `DATA_MASTER_KEY_*` que no sea `V<n>` (de 1 a 65535, sin ceros a la izquierda)
  ni `ACTIVE`: un nombre mal escrito podría ser la versión que falta. En Railway
  se rechaza además la clave pública del CI. El mensaje dice cómo generar una
  clave correcta.
- De cada versión se derivan por HKDF-SHA256 (sal `realfy/keyring/v1`) subclaves
  independientes por uso y por versión (`info` `<uso>/v<n>`): `realfy/kek/files`
  para envolver claves de archivos, `realfy/key-check` para el testigo y
  `realfy/kek/fields`, reservada para el cifrado de campos de la base. Una misma
  clave nunca cifra cosas de naturaleza distinta, y la misma clave cargada en dos
  versiones daría subclaves distintas.
- **Huella pública:** los primeros 8 bytes, en hexadecimal, de HKDF-SHA256 con
  `info` `realfy/key-id` (sin versión). Es de un solo sentido y no sirve para
  derivar ninguna subclave. Se registra al arrancar para cada versión y se
  compara con la de la copia en custodia antes de cifrar el primer archivo real
  (`docs/despliegue.md`). No se publica en el chequeo de salud.
- Los bytes decodificados de la clave maestra se borran apenas se derivan, y las
  variables `DATA_MASTER_KEY_V<n>` se quitan de `process.env` después de leerlas,
  así no las heredan los procesos hijos ni las ve otro código. El texto sigue en
  el entorno con que el sistema operativo arrancó el proceso (`/proc/<pid>/environ`)
  y en la configuración del servicio en Railway; en desarrollo, si viene de un
  archivo `.env`, también en la copia que guarda `ConfigModule`.

### Testigo y comportamiento al arrancar

El testigo de cada versión se guarda en la tabla `encryption_key_checks` (una
fila por versión). Al arrancar, la API valida la configuración y, con la base, en
este orden:

1. cada versión configurada que tiene testigo tiene que abrirlo; una versión sin
   testigo nunca fue la activa con esta base y no envolvió nada;
2. si hay un proveedor del token `KEY_VERSIONS_IN_USE`, toda versión que todavía
   envuelva algún sobre tiene que estar configurada;
3. recién si todo lo anterior pasó y la versión activa no tiene testigo, se lo
   guarda, se relee y se verifica el que quedó (si dos réplicas lo intentan a la
   vez, gana la primera y la otra lo verifica).

Así un arranque con una configuración equivocada no deja escrito un testigo que
la fije. El registro dice qué falló y el nombre y código del error de la base, sin
su mensaje.

**Qué está activo hoy y qué llega con el almacén de archivos.** Hoy están activos
la validación de las variables, la verificación y creación de los testigos, la
huella en el registro y el estado en el chequeo de salud. La comprobación de las
versiones en uso (paso 2) la conecta el almacén de archivos (ADR-0024): el token
`KEY_VERSIONS_IN_USE` lo provee un módulo global que depende solo de Prisma,
leyendo la versión de la cabecera de cada sobre de `stored_files` (bytes 5 y 6;
en SQL, `get_byte("dekWrapped", 5) * 256 + get_byte("dekWrapped", 6)`), también
de los archivos eliminados, y no de una columna aparte que pueda desalinearse.

| Situación | Estado interno | Archivos | `/api/health` |
|---|---|---|---|
| Clave válida que abre sus testigos | `ready` | Funcionan | 200, `files: "ready"` |
| Producción (todo `NODE_ENV` que no sea `test` ni `development`, también sin `NODE_ENV`) sin ninguna clave | `key-missing` | 503 `FILES_KEY_UNAVAILABLE` | 503, `files: "unavailable"` |
| Clave mal formada o configuración inválida | `key-invalid` | 503 | 503, `files: "unavailable"` |
| Clave que no abre su testigo | `key-mismatch` | 503 | 503, `files: "unavailable"` |
| Falta la versión activa o una versión en uso | `key-missing` | 503 | 503, `files: "unavailable"` |
| Todavía sin verificar: la base no respondió al leer el testigo | `unverified` | 503, y se reintenta en la próxima operación o consulta de salud | 503, `files: "unavailable"` |
| Ya verificada y después se cae la base | `ready` | Funcionan cuando la base vuelve | 200, `status: "degraded"`, como antes |
| `NODE_ENV` `test` o `development`, sin ninguna variable de clave y fuera de Railway | `ready` con la clave de desarrollo | Funcionan; el registro avisa | 200 |

El chequeo de salud es público, así que solo dice `ready` o `unavailable`; el
motivo va al registro de la API. Mientras la clave no se haya verificado del todo
responde 503: Railway no da por sano un despliegue cuya clave no pudo
verificarse. Eso no traba un arranque normal en que la base tarda: la API recién
escucha después del primer intento, cada consulta de salud reintenta, y Railway
sigue consultando hasta su plazo (300 segundos en `railway.json`).

La API no deja de arrancar: liquidaciones, cobros y todo lo demás siguen
funcionando, y solo los archivos fallan cerrado. Salvo `unverified`, los estados
son definitivos hasta reiniciar con otra configuración; con cualquier fallo se
borran las subclaves.

La clave de desarrollo es pública (está en el repositorio): solo se usa como
valor implícito, cuando no hay ninguna variable de clave, `NODE_ENV` es `test` o
`development` y no están las variables que Railway inyecta en sus servicios. Si
llega desde una variable de entorno se rechaza siempre, en cualquier ambiente. El
testigo también protege acá: una base de un ambiente real restaurada en una
máquina de desarrollo no abre con la clave de desarrollo.

### Rotación

1. Se agrega `DATA_MASTER_KEY_V2` y se pone `DATA_MASTER_KEY_ACTIVE=2`. Al
   arrancar se crea el testigo de la 2; lo nuevo se envuelve con la 2 y la 1
   sigue abriendo lo anterior.
2. `rewrapEnvelope` vuelve a envolver cada clave de datos, desde la versión que
   dice su sobre hacia la activa, sin tocar el objeto del almacenamiento. Antes
   de devolver el sobre nuevo lo abre para comprobarlo. Si el sobre ya está en la
   versión activa y el dueño no cambia, devuelve `changed: false` y no hay nada
   que escribir. El recorrido por lotes de los archivos guardados llega con el
   almacén.
3. Cuando ningún sobre usa la 1, se quita `DATA_MASTER_KEY_V1`. Su testigo queda
   en la tabla y ya no se exige.

Se envuelve siempre con la versión activa, nunca con otra elegida al llamar,
porque la activa es la única cuyo testigo se crea al arrancar. Así toda versión
que alguna vez envolvió una clave tiene su testigo, y una clave equivocada para
cualquiera de ellas se detecta al arrancar y no al leer un archivo. Para volver a
una versión anterior, se la activa.

**Contrato de escritura.** `rewrapEnvelope` es una función pura y no escribe nada;
quien la llama guarda el resultado así:

- con `changed: false`, no escribe;
- si no, escribe con comparar e intercambiar sobre el sobre leído
  (`UPDATE … SET <sobre> = $nuevo WHERE id = $id AND <sobre> = $previous`) y
  comprueba que afectó exactamente una fila; con cero filas, otro proceso cambió
  el sobre entre la lectura y la escritura, y se vuelve a leer y a intentar,
  nunca se pisa;
- un cambio de dueño escribe el dueño nuevo y el sobre nuevo en la misma
  transacción y con la misma condición.

Sin eso, una rotación que leyó el sobre mientras una fusión de personas cambiaba
el dueño guardaría un sobre para el dueño anterior, y el archivo quedaría
ilegible.

### Tamaño

Todo es en memoria y de una pasada, con un tope de 15 MiB de contenido (el tope
de subida es de 10 MB para imágenes y 15 MB para PDF, y el archivo ya llega
entero en memoria desde la subida). Un contenido mayor se rechaza con
`FILE_TOO_LARGE` antes de cifrar, y un objeto mayor se rechaza sin descifrar.

### Higiene

- Las claves y el contenido en claro no aparecen en registros, mensajes de error
  ni respuestas. Los mensajes de configuración nombran la variable, nunca su
  valor, y del error de la base al leer el testigo se registran solo el nombre y
  el código.
- Hacia afuera hay tres errores: `FILE_INTEGRITY_ERROR` (500) para todo lo que no
  verifica, sin distinguir etiqueta inválida, datos asociados distintos o clave
  equivocada (el algoritmo no permite distinguirlos y el sistema no lo intenta);
  `FILES_KEY_UNAVAILABLE` (503) cuando no hay clave utilizable o el sobre pide una
  versión que no está configurada; `FILE_TOO_LARGE` (413). El motivo interno queda
  en la excepción para el registro y no va en la respuesta.
- Las comparaciones de claves y del valor del testigo son en tiempo constante.
- Las claves de datos y las copias de subclaves se borran (`fill(0)`) al terminar
  cada operación, y el contenido descifrado se borra si la etiqueta no verifica.
  Es un esfuerzo razonable, no una garantía: Node puede conservar copias
  internas que el código no controla, y el texto de la variable sigue en el
  entorno inicial del proceso (ver «Clave maestra y subclaves»).
- El descifrado fija el largo de la etiqueta en 16 bytes, así Node no acepta una
  etiqueta truncada.

### Nonces

Cada objeto usa una clave de datos nueva, así que su nonce nunca se repite con la
misma clave. La subclave de archivos envuelve una clave de datos por objeto, cada
vez con nonce aleatorio de 96 bits; con los volúmenes del producto (miles de
objetos por ambiente, muy por debajo de 2³² envolturas por versión) la
probabilidad de repetir un nonce es despreciable, y la rotación renueva la clave.

## Qué se garantiza y qué no

**Se garantiza, por construcción y con pruebas, una vez que los archivos pasen por
este cifrado**, frente a quien tenga la base o sus copias, el almacenamiento o
sus copias, o el repositorio, y no conozca la clave maestra (que no está en
ninguno de esos lugares):

- **Confidencialidad:** no puede leer el contenido de ningún archivo cifrado. El
  almacenamiento guarda solo texto cifrado y la base solo claves de datos
  envueltas.
- **Autenticidad de la tupla** (inmobiliaria, archivo, dueño, propósito,
  variante): aunque además pueda escribir en la base y en el almacenamiento, no
  puede fabricar ni modificar un archivo, ni hacer que un objeto o un sobre se
  lea como de otro archivo, otro dueño, otra variante, otro propósito u otra
  inmobiliaria: la lectura falla.

**No se garantiza frente a ese mismo atacante con permiso de escritura:**

- **Frescura:** puede volver a poner un par objeto y sobre anterior del mismo
  archivo (por ejemplo, de una copia vieja), y abre igual. Una prueba deja
  constancia de ese comportamiento.
- **Disponibilidad:** puede borrar objetos o filas, o dejar el servicio sin
  archivos corrompiendo el testigo (la clave queda en `key-mismatch` y los
  archivos, cerrados).
- **Metadatos:** quedan visibles el tamaño de cada objeto (el cifrado agrega 33
  bytes fijos) y todo lo que la fila guarde en claro: inmobiliaria, dueño, tipo,
  fechas.

**Tampoco se garantiza:**

- Los datos de la ficha (DNI, CUIT, CBU) estuvieron en claro en la base hasta que se
  cifraron los campos (ADR-0027, que retira el texto en claro); mientras lo estuvieron
  los protegieron los permisos, el enmascarado por rol y el cifrado de las copias.
- Volver a envolver protege lo que viene, no las copias viejas: si se filtró una
  versión de la clave maestra **y** una copia de la base de esa época, las claves
  de datos de entonces quedaron expuestas. El remedio es recifrar con claves de
  datos nuevas, no solo volver a envolver.
- AES-GCM no compromete la clave: alguien que conociera dos claves podría armar un
  texto que abra con las dos. No aplica a este modelo, donde quien ataca no conoce
  ninguna clave.

**Solo se mitiga**, y ningún sistema operado por una sola organización puede
garantizarlo: la protección frente a quien puede leer las variables de entorno de
la API, entrar al contenedor o desplegar código, que podría leer la clave maestra
o desplegar código que lea documentos. Para eso valen las medidas organizativas
del ambiente con datos reales (ADR-0014): pocos miembros, despliegue de un commit
revisado, revisión de accesos y acceso de emergencia registrado.

## Alternativas descartadas

- **secretbox de libsodium, como en ARCA:** no admite datos asociados, que son
  justamente lo que impide intercambiar objetos.
- **XChaCha20-Poly1305 de libsodium:** sería válido, pero corre en WASM, depende
  del `require` que muta el módulo y, con una clave por objeto, el nonce de 96
  bits de GCM no tiene riesgo. `node:crypto` usa AES-NI nativo y no suma
  dependencias.
- **Cifrado del lado del servidor de S3, MinIO o R2:** protege el disco, pero
  quien tiene las credenciales del bucket lee en claro.
- **`pgcrypto`:** la clave viajaría en las consultas y en los registros de la base.
- **Reutilizar `ARCA_MASTER_KEY`:** mezclaría usos y obligaría a migrar el formato
  de los certificados para tener versiones.
- **Unir los campos de los datos asociados con un separador `0x00`:** es ambiguo
  si un campo contiene el separador; el largo prefijado es inyectivo siempre.
- **El testigo en una variable de entorno o en el almacenamiento:** el testigo
  tiene que viajar con lo que protege. En la base, una copia restaurada en otro
  ambiente lo detecta al arrancar; en una variable, se cambiaría junto con la
  clave y no detectaría nada.
- **No arrancar la API sin clave:** cortaría también liquidaciones y cobros por un
  problema que solo afecta a los archivos. Con el testigo y el chequeo de salud,
  el riesgo real, que es escribir con una clave que no abre lo anterior, queda
  cerrado igual.
- **Deshabilitar los archivos también en desarrollo y en las pruebas sin clave:**
  obligaría a configurar una clave para levantar la API localmente y para cada
  suite. La clave de desarrollo, solo implícita, limitada a `test` y
  `development`, fuera de Railway y rechazada siempre que llegue desde una
  variable, da lo mismo sin ese costo.
- **Publicar el motivo o la huella en el chequeo de salud:** es público; decirle a
  un anónimo que la clave no coincide, o la huella de la clave, no le sirve a
  nadie que opere el servicio y sí a quien lo sondea. Los dos van al registro.
- **Cifrado por partes (por flujo):** con los topes actuales no hace falta; el
  byte de formato deja sumarlo después.

## Consecuencias

- **Perder la clave maestra es perder los archivos**, incluidas sus copias. Cada
  versión se guarda en custodia fuera del proveedor antes de cifrar el primer
  archivo real, y se conserva mientras existan copias envueltas con ella (ver
  `docs/despliegue.md`, «Clave maestra de datos»).
- Cada ambiente necesita `DATA_MASTER_KEY_V1` y `DATA_MASTER_KEY_ACTIVE` antes de
  desplegar este cambio: sin ellas el chequeo de salud responde 503 y el
  despliegue no reemplaza al anterior. La integración continua arranca su
  contenedor efímero con una clave pública de prueba.
- La tabla `encryption_key_checks` no tiene `tenantId`: la clave es del ambiente.
- El chequeo de salud suma el campo `files` (`ready` o `unavailable`) y responde
  503 mientras la clave no esté verificada; el detalle queda en el registro.
- Al cargar una clave en un ambiente con datos reales, su huella se compara con
  la de la copia en custodia antes de cifrar el primer archivo.

## Adenda (3 de diciembre de 2026): quién la usa hoy

La biblioteca ya no está sin uso: la usan el almacén de archivos cifrados (ADR-0024) con los documentos de persona, las fotos de propiedades y de reclamos, el Libro IVA y las boletas, y el cifrado de campos (ADR-0027). El formato no cambió. Los archivos del contrato siguen mudándose de a uno.
