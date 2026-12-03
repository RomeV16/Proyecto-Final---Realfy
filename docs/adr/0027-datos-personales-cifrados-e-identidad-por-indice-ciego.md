# ADR-0027: Datos personales cifrados e identidad por índice ciego

## Estado

Aceptado. Con el retiro del texto en claro (PR5) el CUIT, el DNI y los datos de las cuentas viven solo cifrados y la auditoría los sella (ver el último apéndice). Entró primero el núcleo: el cifrado de un campo, el índice ciego, las claves normalizadas de identidad y el sellado de la auditoría, con sus pruebas. Ninguna columna, consulta ni pantalla los usa todavía: las columnas cifradas, la escritura doble, la lectura transparente, los únicos de identidad, la política de lectura y el retiro del texto en claro se suman en pedidos posteriores sin volver a tocar los formatos.

## Fecha

2026-12-01.

## Contexto

La revisión de la tesis pidió proteger los datos personales que hoy están en claro en la base: el CUIT y el DNI de `persons`, y el CBU, el alias y el titular de `person_bank_accounts`. Quien tenga solo la base o una copia suya (ADR-0021) no debe poder leerlos ni cruzar a una misma persona entre inmobiliarias.

El sistema también necesita reconocer a una persona repetida por su CUIT o su DNI. Hoy esa comparación se calcula al consultar, sobre el texto en claro, y hay dos reglas distintas de normalización: la de la calidad de datos (`data-quality/normalize.ts`, DNI de 7 u 8 dígitos) y la del alta (`MIN_DNI_DIGITS = 6`). Cifrar sin un índice rompería la búsqueda y los únicos de identidad.

## Decisión

**Cifrado de un campo con AES-256-GCM, directo con la subclave `fields`** que ya deriva el anillo de claves (ADR-0021), sin clave de datos por fila: el valor es chico, así que una clave por fila solo agrega bytes y rotar es volver a cifrar unos pocos bytes. El código vive en `apps/api/src/common/pii/`:

- `field-cipher.ts`: `sealField` y `openField`, con relleno.
- `blind-index.ts`: `tenantIndexKey` y `bidx`.
- `identity-keys.ts`: la única regla de CUIT, DNI, CBU y alias.
- `audit-seal.ts`: sellado y apertura de los valores sensibles de un registro de auditoría. Es puro.
- `pii-key-registry.ts`: las subclaves de campos y de índice por versión, para el código sincrónico (los campos calculados de Prisma de un pedido posterior).

**Formato `RFYV`** (va a una columna `bytea`):

| Desde | Bytes | Contenido |
|---|---|---|
| 0 | 4 | Marca `RFYV` |
| 4 | 1 | Formato `0x01` |
| 5 | 2 | Versión de la clave maestra (u16, big-endian) |
| 7 | 12 | Nonce |
| 19 | n | AES-256-GCM del texto con relleno: `largo u16 ‖ valor UTF-8 ‖ ceros`, hasta un múltiplo de 32 bytes (n ≥ 32) |
| 19 + n | 16 | Etiqueta |

El relleno impide distinguir un DNI de 7 dígitos de uno de 8 por el largo. El valor en claro tiene un tope de 1024 bytes. Los datos asociados son `realfy/field/v1`, la inmobiliaria, la tabla, la columna, el id de la fila y la cabecera: copiar un CBU cifrado a otra fila, columna o inmobiliaria hace fallar la lectura con `DataIntegrityError` (500 `DATA_INTEGRITY_ERROR`, sin el valor).

**Índice ciego.** `hex(HMAC-SHA256(K_t, dominio ‖ 0x00 ‖ clave))`, los primeros 32 hexadecimales (128 bits, sin colisiones prácticas, así que sirve para un índice único), con `K_t = HKDF-SHA256(raíz de la versión, salt = realfy/bidx/v1, info = inmobiliaria)`. La raíz es un uso nuevo del anillo, `blind-index` (`info` = `realfy/kek/blind-index`); ninguna subclave existente cambia, lo que cubren los vectores fijos de `keyring.spec.ts`. Los dominios son `cuit` y `dni`. Es por inmobiliaria: la misma persona en dos inmobiliarias da índices distintos y no se cruza en una copia de la base. Se calcula siempre sobre la clave normalizada, nunca sobre el texto cargado.

**Claves normalizadas** (`identity-keys.ts`; `data-quality/normalize.ts` delega en ellas):

- CUIT o CUIL: 11 dígitos; si no son 11, no hay clave.
- DNI numérico (se ignoran espacios, puntos y guiones solo en las formas argentinas: DNI agrupado `12.345.678` o `12-345-678` y CUIT/CUIL `XX-XXXXXXXX-X`): sin ceros a la izquierda y de 7 u 8 dígitos; `00000000` y 6 dígitos no tienen clave.
- Documento con letras o con un guion y un carácter final (`1.234.567-8`, `7.654.321-K`: verificador extranjero, no es un DNI): `T:` y el texto en mayúsculas, sin espacios, puntos ni guiones, con 6 caracteres o más. Nunca coincide con un DNI numérico.
- DNI del CUIL: solo de una persona que no es jurídica y con prefijo 20, 23, 24 o 27: los dígitos 3 a 10, con la regla numérica.
- Identidad por DNI: el propio y, si falta, el del CUIL. Una persona jurídica no tiene claves de DNI aunque tenga el campo cargado.
- CBU o CVU: 22 dígitos. Alias: minúsculas, de 6 a 20 caracteres entre letras, dígitos, punto y guion.

**Auditoría sellada.** Bajo las claves `cuit`, `dni`, `cbu`, `alias`, `holder` y `bankAlias` (a cualquier profundidad, también en listas y en `{ from, to }`), cada texto se reemplaza por `{"$sealed": "<base64>"}` con el mismo formato y relleno. Los datos asociados son `realfy/audit-field/v1`, la inmobiliaria, el id del registro de auditoría (la API lo genera antes de sellar), la ruta del valor (`dni.from`, `banks.0.cbu`) y la cabecera: un sellado copiado a otro registro, a otra posición o entre `from` y `to` no abre. Cada valor usa su propio nonce aleatorio (no se puede fijar fuera de pruebas). Saber que el CBU pasó de X a Y es la evidencia de un fraude: redactarlo la perdería. Sellar no confía en la forma de la entrada: un objeto con claves que empiezan con `$` se escapa, así que un `{"$sealed": …}` de afuera nunca se toma por sellado. Al leer, un sellado que no abre queda como un marcador `UNREADABLE` y no tumba el resto del documento. El marcador se reconoce por una marca de símbolo (`isUnreadable`), no por su forma: un `{"$unreadable": true}` cargado por un usuario no se confunde con él. Cada caso se registra como error con prefijo `SECURITY` y se entrega a un `onUnreadable` para que PR5 lo persista en el registro de seguridad.

**Sin clave, falla cerrado (lecturas y archivos); las escrituras de identidad fallan cerrado desde PR3.** `DataKeyUnavailableError` (503 `DATA_KEY_UNAVAILABLE`) cubre un registro vacío, una versión que el anillo no tiene y una clave que no abrió su testigo. `FileKeyUnavailableError` pasa a ser una subclase con su código histórico `FILES_KEY_UNAVAILABLE`. Devolver `null` emitiría un comprobante a «consumidor final» sin CUIT. `KeyringService` completa el registro al quedar `ready`, lo vacía si el estado deja de serlo y lo borra en `onModuleDestroy`.

**El documento del receptor en comprobantes emitidos queda en claro.** El CUIT o DNI del receptor que viaja en el comprobante de ARCA y en su PDF no se cifra: es parte del comprobante fiscal emitido, que ARCA conserva y que la inmobiliaria debe poder reimprimir y exportar tal cual. Cifrar la ficha de la persona no cambia lo ya emitido, y esa excepción queda declarada acá. Lo mismo vale para el CUIT del emisor (`ArcaIssuer.cuit`), identidad fiscal pública atada a su certificado.

## Consecuencias

- PR 2 (expansión): una migración que solo agrega las columnas cifradas (`cuitEnc`, `dniEnc`, `cbuEnc`, `aliasEnc`, `holderEnc`), los índices ciegos (`cuitBidx`, `dniBidx`, `cuilDniBidx`), `tenants.piiIndexKeyVersion` y los disparadores de transición. Toda escritura de esos datos pasa por `PiiService` y deja el texto en claro y su copia cifrada; las lecturas siguen usando el texto en claro. El relleno de la API cifra lo que ya estaba (al arrancar, cada 10 minutos y con `cifrar-datos-personales`).
- Escritura sin clave (PR2): mientras las lecturas y los únicos usen el texto en claro, fallar cerrado una alta no protege nada. Sin clave (tras reintentar la verificación), `PiiService` guarda el texto en claro con el cifrado y los índices en `NULL`: la fila queda pendiente, el relleno la completa al llegar la clave y un aviso único lo deja en el registro. `PII_WRITE_WITHOUT_KEY=fail` devuelve el 503. **Fallar cerrado se hizo en PR3** (ver el apéndice): `fail` pasa a ser el valor por defecto y `PII_WRITE_WITHOUT_KEY=pending` solo afecta a las cuentas bancarias: el CUIT y el DNI sin clave dan 503 en el control previo por índice ciego con cualquier valor, y las filas ya selladas no se leen sin clave.
- Disparadores por columna: el texto de una columna cambia sin su cifrado, solo ese cifrado (y sus índices) queda en `NULL`.
- Guarda de escritura (`PII_STRICT_WRITES`): `1` falla, `off` apaga, y por defecto avisa sin fallar (producción); `setupTestApp` la enciende en todos los e2e. Desde PR5 es incondicional.
- El comando `cifrar-datos-personales` escribe por defecto (con `--verificar` no escribe): se aparta del plan, que lo quería como `mantenimiento-alquileres` (`--base <nombre> --aplicar`). Se deja así porque es idempotente y solo agrega cifrado, sin tocar ningún texto en claro; se revisa en PR5 junto con el retiro del texto en claro.
- La salud pública solo dice `pii: ok | pending`; el total lo da `--verificar`.
- Sin variables nuevas: usa `DATA_MASTER_KEY_V<n>` y `DATA_MASTER_KEY_ACTIVE` de la ADR-0021. Una versión nueva de la clave deriva también la raíz del índice.
- Cambia, solo en la calidad de datos, qué clave da un documento con guiones: un documento con guiones solo entre dígitos (`12-345-678`), con prefijo `DNI`, `LE` o `LC` o con dígitos de ancho completo da la misma clave numérica que sin ellos (NFKC primero). La regla de 7 u 8 dígitos y la del alta (6) siguen separadas hasta que el alta use `identity-keys` (DEF-705, abierto).
- Requisito de PR5 (N1): al abrir una fila de auditoría sellada (`audit_logs.piiKeyVersion IS NOT NULL`), un texto o número en claro bajo una clave sensible no excluida debe tratarse como ilegible y registrarse, igual que un sellado que no abre; `openAudit` tiene que recibir si la fila está sellada y el `entityType`. Sin eso, quien escribe la base puede bajar un sellado a texto en claro sin dejar rastro. Las filas anteriores a PR5 no se marcan.
- La integridad frente a quien tiene escritura en la base no es un objetivo del cifrado de campos: por ejemplo, el `personId` de una cuenta bancaria no entra en los datos asociados, y quien lo cambia en la base la mueve de persona sin que el CBU deje de abrir.
- La búsqueda por fragmento de un documento no se podrá mantener cuando las columnas pasen a cifradas (es por igualdad exacta); se decide en el pedido que las use.
- Rotar la clave del índice exige recalcular todos los índices de una inmobiliaria en una transacción; no hace falta nada de eso hasta que existan las columnas.
- Los valores sellados de la auditoría y los campos cifrados se leen con la clave de su versión: mientras haya uno, esa versión de la clave maestra no se puede retirar.
- Qué cumple y qué no: protege contra quien tiene solo la base o una copia. No protege contra quien tiene la base y la clave, ni contra quien administra el servicio en ejecución (ADR-0014).

## Adenda (P3): caminos que escriben identidad

Los importadores (por lotes y por CSV), el alta de proveedores y la unión escriben CUIT y DNI solo por `PiiService` (`createPersonWithRoles`, `withIdentity`, `identityData`), así que con `PII_STRICT_WRITES=1` no hay escritura de documentos que se salte el cifrado. La unión vacía también el DNI de la unida (texto, cifrado y los dos índices). El formulario público y el alta de interesados no escriben documentos: crean la persona por la misma función, que no toca la identidad si el dato no viene. El control de duplicados de las filas importadas sigue comparando sobre las columnas en claro, como el alta; pasa a los índices ciegos con el resto de las lecturas.
## Adenda (3 de diciembre de 2026): qué entró después del núcleo

Ya están en la rama principal las columnas cifradas de CUIT, DNI y cuentas bancarias con escritura doble y relleno, la política de lectura por rol y el enmascarado en pantallas y exportaciones. La lectura desde las columnas cifradas y los únicos de identidad se suman con PR3 (apéndice siguiente); el retiro del texto en claro va en un pedido posterior y mientras tanto el dato en claro y el cifrado conviven. No cambia ninguna decisión de este registro.

## Apéndice: PR3, lectura de lo cifrado e identidad por índice ciego

- **Lectura transparente.** La extensión de resultado `pii-read` define campos calculados `cuit` y `dni` (persona) y `cbu`, `alias` y `holder` (cuenta). Se monta como primera extensión del cliente simple, así `baseClient`, las transacciones y las relaciones incluidas o seleccionadas también descifran, y el `omit` global de las columnas `*Enc` no la tapa: sus `needs` (`id`, `tenantId`, el texto y su `*Enc`) hacen que Prisma vuelva a pedirlas. El descifrado es perezoso por propiedad y sincrónico, con las subclaves del registro sin dependencias de Nest.
- **Mientras haya filas sin cifrar.** Una fila sin cifrado (pendiente del relleno o escrita por un escritor anterior) devuelve su texto en claro: las columnas en claro siguen siendo la copia que se está rellenando y es lo que permite volver a PR2. Con el cifrado presente: sin clave, 503 `DATA_KEY_UNAVAILABLE`; si no abre (byte cambiado, otra fila, tabla, columna o inmobiliaria), 500 `DATA_INTEGRITY_ERROR` sin el valor. Nunca `null`.
- **Coincidencias por índice.** `findDniOwners`, `findCuitOwners`, `assertCuitAvailable`, `assertDniNotOfDeleted`, la restauración (`liveTwin`), la unión (`documentOwner`), `reuseByCuit` de proveedores y la búsqueda comparan contra `cuitBidx`, `dniBidx` y `cuilDniBidx`; la regla LE/LC compara `cuitBidx` contra `cuitBidx`. Ninguna consulta cruda nombra `cuit`, `dni` ni `cbu` de personas o cuentas fuera de `common/pii/` (prueba de política `test/unit/pii-raw-sql.spec.ts`). El CBU de la importación de contratos se compara en memoria.
- **Únicos parciales y marcas.** `persons_cuitBidx_unique` (`cuitBidx IS NOT NULL AND NOT identityConflict`) y `persons_dniBidx_unique` (además `NOT dniShared`), ambos por `(tenantId, índice)` e incluyendo a las eliminadas: el conflicto se resuelve al dar el alta (se ofrece restaurar), nunca al restaurar. `identityConflict` saca de los dos únicos a las fichas duplicadas de antes; `dniShared` saca del único del DNI a la segunda persona de un par con CUIT distintos. Una fila sin índice queda fuera; si al rellenarla choca, el relleno marca la más nueva de las dos.
- **Migración sobre datos ya rellenados.** Agrega las dos marcas, vacía el CUIT, el DNI y los índices de las personas unidas (los valores quedan en la auditoría de la unión), marca en cada grupo repetido todas las filas menos la más antigua (CUIT por `(tenantId, cuitBidx)`; DNI entre las no marcadas, con la regla LE/LC) y recién entonces crea los únicos: no puede fallar por datos viejos. Todo en SQL y sin la clave.
- **Escrituras.** Un P2002 de los únicos se reconoce por el nombre del índice o por sus columnas (`cuitBidx`, `dniBidx`), se vuelve a consultar quién lo tiene y se responde el mismo 409 del control previo (`PERSON_CUIT_EXISTS`, `PERSON_DNI_EXISTS` o su variante de eliminada), nunca un 500. `lockCuitIndex` toma el bloqueo de aviso por el índice del CUIT: el número no viaja en los parámetros. Confirmar una advertencia LE/LC deja la ficha nueva con `dniShared`; corregir el documento de una ficha `identityConflict` le quita la marca.
- **Sin clave.** `PII_WRITE_WITHOUT_KEY` pasa a `fail` por defecto: una ficha sin índice ciego queda fuera de los únicos, y las consultas de duplicados sin clave no pueden decidir. `pending` solo afecta a las cuentas bancarias: el CUIT y el DNI sin clave dan 503 en el control previo por índice ciego con cualquier valor, y las filas ya selladas no se leen sin clave.
- **Búsqueda exacta.** Se aplica la decisión 12: un DNI de 7 u 8 dígitos, un CUIT o CUIL de 11 o un documento con letras completo; un fragmento ya no encuentra por documento (DEF-793).
- **Unión.** La persona unida pierde CUIT, DNI e índices; un DNI que se copia a la conservada y que ya tiene otra viva se informa en `fillShared` y deja a la conservada como `identityConflict`.
- **Salud.** `/api/health` da 503 con `pii: pending` mientras el relleno del arranque no termina; después es informativo.
- **Calidad de datos.** Control nuevo `identity-conflict`; `duplicate-dni` no cuenta los pares `dniShared`.

## Apéndice: PR5, retiro del texto en claro y auditoría sellada

- **Qué cambia.** El CUIT, el DNI, el CBU, el alias y el titular dejan de guardarse en claro. `cuit`, `dni` de `persons`, las columnas bancarias deprecadas `cbu`, `bankAlias` y `bankName` de `persons` y `cbu`, `alias` y `holder` de `person_bank_accounts` quedan `@ignore` en `schema.prisma`: el cliente de Prisma no las tiene, y un `where`, un `orderBy` o un `data` que las nombre falla (`Unknown argument`). Las columnas siguen en la tabla, vacías, hasta una versión posterior que las elimina (PR8). El cliente base pasa a ser el que tiene la extensión de lectura, así que `person.cuit` sigue tipado y se lee descifrado.
- **Migración `retiro_del_texto_en_claro`.** En este orden: quita los disparadores de transición, comprueba que no falta ninguna copia cifrada válida, vacía el texto solo donde hay una copia válida, instala `realfy_pii_plaintext_null` y agrega `audit_logs.piiKeyVersion` con sus dos índices parciales. La comprobación es una guarda: si alguna persona o cuenta tiene texto sin su copia cifrada, o con una copia que no tiene la forma de un sobre (`RFYV`, al menos 67 bytes, bloques de 32), o una persona tiene datos bancarios deprecados reales (no vacíos ni de solo espacios) sin una cuenta en `person_bank_accounts`, la migración falla entera, no cambia nada y dice cuántas filas son y qué hacer (esperar al relleno, `cifrar-datos-personales --verificar` con 0 pendientes y 0 discrepancias justo antes de desplegar, reintentar; si Prisma la marcó fallida, `prisma migrate resolve --rolled-back`). Así un despliegue sobre una base sin relleno falla sin perder nada. La guarda no tiene atajos: el ensayo de migraciones trae en su semilla copias cifradas ficticias, con la forma de un sobre, y las cuentas que faltaban.
- **Auditoría sin revisar.** `piiKeyVersion IS NULL` solo es legítimo para lo que existía al aplicarse la migración (más una hora de margen para el solapamiento del despliegue). Una fila `NULL` posterior no se sella con la clave real, que la legitimaría: el relleno la informa y `GET /audit-logs` la trata como una fila sellada con un texto en claro (ilegible, con fila `audit.sealed`). Las altas nuevas escriben la versión de la clave o `0`.
- **Qué sigue en claro.** Las fichas de personas, sus cuentas y la auditoría no tienen copia en claro. Quedan en claro `comprobantes.docNro`, `receptorName` e `issuerCuit`, `arca_issuers.cuit`, los pedidos y respuestas a ARCA (`arca_request_logs`), el pedido validado de `emission_attempts.payload` y `tenants.cuit`.
- **Imagen anterior.** `realfy_pii_plaintext_null` vacía el texto de cualquier `INSERT` o `UPDATE` que traiga un cifrado, columna por columna: la versión anterior (PR3), que escribe las dos cosas, no deja texto en claro. Volver más atrás que PR3 no se puede: leería texto vacío (hace falta la copia cifrada de la base y el ensayo sobre ella).
- **Escritura.** `PiiService` deja de devolver el texto: `identityData` y `bankAccountData` solo traen el cifrado y los índices; `withIdentity` quita `cuit` y `dni` de los datos. `lockedIdentity` lee y abre los cifrados de la fila bloqueada (leer el texto vaciaba el CUIT en una edición parcial, DEF-832). El modo `PII_WRITE_WITHOUT_KEY=pending` desaparece: no hay dónde guardar un valor pendiente, y sin clave toda escritura con dato personal responde 503. La guarda de escritura es incondicional (un camino que nombre una columna en claro falla con `PiiWriteBypassError`); `PII_STRICT_WRITES=off` solo la apaga y Prisma sigue rechazando el campo.
- **Lectura.** El campo calculado devuelve `null` si no hay cifrado: el texto ya no es una fuente.
- **Relleno.** Cifra lo que quede en claro, vacía el texto (persona, cuenta y deprecadas; estas últimas solo si la persona tiene cuenta) y sella la auditoría anterior (`piiKeyVersion IS NULL`), en lotes y con las filas tomadas `SKIP LOCKED`; no frena la salud, que solo cuenta personas y cuentas. `--verificar` abre además lo sellado de la auditoría y compara los índices con lo descifrado. Sigue siendo idempotente y el comando conserva su forma (escribe por defecto, `--verificar` no escribe).
- **Auditoría sellada.** `AuditService.record` genera el id del registro, sella el cuerpo y `before`/`after` con `sealChanges` y guarda `piiKeyVersion` (la versión de la clave, o 0 si no había nada que sellar). Sin clave y con algo que sellar falla con 503: nunca queda un dato personal en la bitácora. `GET /audit-logs` primero enmascara por nombre lo que el rol no puede leer (sin descifrarlo) y recién después abre lo sellado; ninguna respuesta lleva `$sealed` ni `piiKeyVersion`. Se cumple el requisito N1: en una fila con `piiKeyVersion` no nulo, un texto o número en claro bajo una clave sensible no excluida por entidad se trata como ilegible, no se muestra y deja una fila en `sensitive_access_logs` (`audit.sealed`, `DECRYPT_FAILED`, el id del registro). Las filas anteriores al sellado no se marcan.
- **Versiones de clave en uso.** `KEY_VERSIONS_IN_USE` suma `audit_logs.piiKeyVersion > 0`.
- **Compatibilidad de pruebas.** `rawPrisma()` de los e2e traduce las escrituras con `{ cuit, dni }` o `{ cbu, alias, holder }` a las columnas cifradas y descifra las lecturas, para que las pruebas sigan sembrando datos con el mismo formato; no existe en `src/`.

