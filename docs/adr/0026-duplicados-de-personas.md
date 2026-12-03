# ADR-0026: Duplicados en el alta de personas

## Estado

Aceptado. Entran el control en el alta y en la edición de personas, el alta de proveedores y el alta de interesados
desde el embudo, la consulta de coincidencias y los avisos en la web. Quedan para pedidos posteriores el formulario
público de consultas, las importaciones y la unión (plan de personas, paso P3), y los índices únicos de identidad
(paso P4).

## Fecha

2026-11-30.

## Contexto

La revisión de la tesis observó que se pueden cargar registros duplicados de una misma persona. Hasta ahora:

- el CUIT repetido ya se rechazaba (`assertCuitAvailable`, contra los 11 dígitos y también entre lo eliminado);
- el DNI solo se rechazaba si era de una persona eliminada (para ofrecer restaurarla);
- el correo y el teléfono no se controlaban, y el alta de un interesado desde el embudo vinculaba en silencio a la
  primera persona con el mismo correo o teléfono, que podía ser un familiar.

Decisión del responsable de producto (28 de noviembre): bloquear por CUIT y DNI, advertir por correo y teléfono, y que
proveedores e interesados conserven su pantalla pero usen el mismo control.

## Decisión

**Una sola regla** (`apps/api/src/modules/persons/person-identity.ts`), que usan el alta y la edición de personas, el
alta y la edición de proveedores y el alta de interesados:

- **CUIT repetido:** 409 `PERSON_CUIT_EXISTS` (sin cambios).
- **DNI repetido:** 409 `PERSON_DNI_EXISTS` con el id de la otra persona. El DNI se compara sin puntos ni ceros a la
  izquierda y se cruza con el que trae el CUIL de una persona física (prefijos 20, 23, 24 y 27), en los dos sentidos.
  Un DNI de menos de siete dígitos (de relleno; igual que la calidad de datos, que cuenta 7 a 8) no se compara y una persona jurídica no tiene DNI. Si la otra está
  eliminada, sigue el 409 `PERSON_DNI_BELONGS_TO_DELETED` para restaurarla.
- **Mismo DNI con CUIL distintos:** si las dos personas tienen CUIL o CUIT y son distintos, la coincidencia por DNI no
  bloquea: advierte (`PERSON_POSSIBLE_DUPLICATE`, campo `dni`) y se confirma por id como el correo. Las libretas de
  enrolamiento (varones) y cívicas (mujeres) tenían series separadas, así que dos personas pueden repetir el número;
  las distingue el CUIL (20- y 27-). Con el mismo CUIL, o si a alguna le falta, sigue bloqueando. **Solo vale para quien
  lee documentos**: a quien no los lee el mismo DNI bloquea siempre (409 `PERSON_DNI_EXISTS` sin id ni nombre, «pedile a un
  Admin»). Una advertencia que se confirma por id le serviría para probar ids de a 50 y averiguar de quién es un DNI.
- **Documentos con letras:** solo un documento 100 % numérico (se ignoran el prefijo «DNI», espacios, puntos y guiones; NFKC) se compara como DNI. Uno
  con letras o guion de verificador (pasaporte, CI de otro país) se compara completo, en mayúsculas y sin espacios,
  puntos ni guiones, y nunca coincide con un DNI numérico. Un guion con un solo carácter al final (`-7`, `-K`) es el
  verificador de un documento extranjero, no un separador.
- **Quien no lee documentos y `excludeId`:** a ese rol `POST /persons/match` le ignora `excludeId` al calcular lo que
  bloquea; si no, el pedido serviría para averiguar de quién es un DNI o un CUIT.
- **Correo o teléfono repetidos:** 409 `PERSON_POSSIBLE_DUPLICATE` con las coincidencias (`personId`, nombre, dato,
  roles). Para seguir hay que mandar sus ids en `acknowledgeDuplicates`: si entre el aviso y el guardado aparece otra,
  se vuelve a preguntar, y un cliente no puede saltar el control sin haberlo visto. Las personas eliminadas o unidas no
  advierten. El teléfono se compara por sus diez dígitos nacionales, con la misma regla que la calidad de datos.
- **Edición:** solo se controla lo que cambia (el DNI o el CUIT cuyos dígitos cambian, el correo o el teléfono nuevos),
  así una ficha con un dato repetido de antes se puede seguir editando. La pantalla hace lo mismo: consulta solo los
  campos que cambiaron respecto de la ficha y la casilla dice «guardar igual».
- **Quien no lee documentos** (política de lectura) recibe el 409 por CUIT o DNI sin el id ni el nombre de la otra
  persona, como ya pasaba con el CUIT.
- **Interesados:** el alta desde el embudo ya no vincula en silencio; la pantalla elige usar a la persona existente
  (`personId`) o confirmar que es otra.
- **`POST /persons/match`** devuelve lo que bloquearía y lo que advertiría, sin escribir y sin dejar fila en la
  bitácora (`@NotAudited`): lo usa el aviso en línea del formulario.

**Índice ciego guardado y únicos parciales** (ADR-0027, PR3): las claves normalizadas se guardan como índices ciegos por inmobiliaria (`cuitBidx`, `dniBidx`, `cuilDniBidx`) y dos índices únicos parciales (`persons_cuitBidx_unique`, `persons_dniBidx_unique`) son la última palabra ante dos altas simultáneas. Se mantienen las excepciones: un mismo DNI con CUIL distintos (libreta de enrolamiento y cívica) solo advierte y la segunda persona queda `dniShared`, y un documento con letras se compara completo. (Antes: «las claves se calculan al consultar», con expresiones sobre las columnas en claro.)

### Descartado

- **Bloquear por correo.** Lo descartó el responsable de producto: hay familiares que comparten datos.
- **Advertir por nombre parecido.** Sirve para revisar después (calidad de datos), no para frenar un alta.
- **Confirmar con un `force: true`.** No vuelve a preguntar si aparece una coincidencia nueva y deja saltar el
  control sin haberlo visto.
- **Columnas de claves con disparador ya.** Duplicaría el trabajo del índice ciego del cifrado.

## Consecuencias

- Los datos cargados antes con un DNI repetido siguen como están (la edición no los bloquea si el DNI no cambia); la
  pantalla de calidad de datos los muestra para unirlos.
- Las importaciones y el formulario público usan esta regla desde el paso P3 (adenda de abajo).
- Sin índices únicos, dos altas simultáneas con el mismo DNI pueden pasar el control a la vez; lo cierra el paso P4.

## Adenda (P3): todos los caminos usan el alta única

- **Una sola escritura.** `createPersonWithRoles` (`persons/person-create.ts`) crea la persona con su identidad (CUIT y DNI en claro, cifrados y con sus índices, siempre por `PiiService`), la cuenta predeterminada del atajo bancario y los roles, en la transacción de quien llama. La usan el alta de personas, de proveedores, de interesados, de la consulta del formulario público y de las filas importadas. El interesado nuevo se crea dentro de la misma transacción que su fila de interesado: ya no queda una persona suelta si el embudo falla.
- **Formulario público** (decisión del 29 de noviembre): vincula siempre por correo normalizado a la persona viva y no unida más antigua, sin mirar el nombre; el teléfono solo nunca vincula; nunca modifica la ficha existente ni sus roles; sin coincidencia crea una persona nueva con el rol Lead. La respuesta es la misma en todos los casos (`201 { id }` con el id del interesado nuevo) y en los dos se escribe el interesado antes de responder: la respuesta no depende de si hubo coincidencia.
- **Importación por lotes:** el CUIT o DNI de una persona viva sin `externalRef` conocido da `IDENTITY_MATCH` con su id; con la opción `linkByIdentity` (apagada) se adopta a la persona sin referencia. El de una eliminada da `DUPLICATE_KEY` para restaurarla. El correo, el teléfono y el DNI con otro CUIL son avisos de la fila (`notices`) que no la cortan. **Importación por CSV:** la misma regla con `CSV_DNI_TAKEN` y `CSV_POSSIBLE_DUPLICATE`.
- **Regla 22 en los importadores:** a quien la política no deja leer documentos el choque no le dice de quién es (`hiddenCuit`, `hiddenDni`), no adopta y no puede cambiar el DNI o el CUIT que ya tiene una ficha (`DOCUMENT_READ_REQUIRED`); el DNI repetido con otro CUIL le bloquea en lugar de avisar.
- **Unión:** la unida pasa a `dni: null` (y su cifrado e índices) además de `cuit: null`; el DNI pasa a la persona que se conserva (`MERGE_FILL_FIELDS`) y los valores originales siguen en `before` de la auditoría.
- **Migración mínima:** `leads.submittedName`/`submittedPhone` (lo enviado que difiere de la ficha vinculada, que no se modifica) e `import_row_logs.notices` (avisos de la fila). Los índices únicos de identidad siguen para el paso P4.
- **Riesgo residual (aceptado):** el camino sin coincidencia hace unos pocos viajes más a la base que el vinculado; la diferencia de tiempo (milisegundos) no se iguala. Está acotada por el límite de 10 consultas por minuto por IP y cada sonda deja un interesado, un aviso al personal y una autorrespuesta al correo sondeado.
