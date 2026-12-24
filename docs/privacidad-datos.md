# Privacidad y protección de datos personales

Este documento describe cómo trata Realfy los datos personales de las personas que figuran en el sistema, a la luz de la Ley 25.326 de Protección de Datos Personales de la República Argentina y su decreto reglamentario 1558/2001. Está escrito para el piloto con una inmobiliaria real (ver `tesis/30-piloto.md`), donde por primera vez el sistema guarda datos de personas que existen.

Separa lo que el sistema hace hoy, verificado contra el código, de lo que está previsto y todavía no está construido; cada sección marca cuál es cuál. Los puntos legales marcados como pendientes de validación se confirman con un abogado antes de operar con datos reales; este documento no es un dictamen jurídico.

## Roles frente a la ley

- Titulares de los datos: inquilinos, locadores, garantes, apoderados, proveedores, interesados que consultan y los usuarios internos de la inmobiliaria.
- Responsable de la base: la inmobiliaria. Es quien decide para qué se usan los datos de su cartera.
- Encargado del tratamiento: el equipo de Realfy, que aloja y opera el sistema por cuenta de la inmobiliaria. El equipo trata los datos solo para prestar el servicio y para corregirlo.
- Autoridad de aplicación: la Agencia de Acceso a la Información Pública. La inscripción de la base y su forma se confirman con el abogado (pendiente).

## Datos personales que guarda el sistema

### Hoy

| Entidad | Datos | Fuente en el esquema |
|---|---|---|
| Persona (inquilino, locador, garante, proveedor, interesado) | Nombre y apellido, correo, dos teléfonos, CUIT o CUIL, condición fiscal, tipo de persona, documento, domicilio, estado civil, nacionalidad, forma de cobro, cuentas bancarias (banco, CBU, alias y titular), referencia del sistema anterior, notas, roles asignados y archivos adjuntos (por ejemplo documentación de una persona) | Modelo `Person`, `PersonBankAccount`, `PersonRoleAssignment`, `PersonDocument` |
| Usuario interno | Correo, nombre y apellido, rol, fecha del último ingreso y contraseña, que se guarda solo como valor derivado (hash) | Modelo `User` |
| Credencial del portal (inquilino y titular) | Correo de acceso (`loginEmail`, en minúsculas), contraseña como hash, sesiones y tokens de renovación. Los enlaces de invitación y de contraseña nueva guardan solo el hash del token y el correo de destino | `PortalCredential`, `PortalRefreshToken`, `AccessLink` |
| Interesado | La persona asociada, la propiedad de interés, presupuesto, origen, notas e interacciones. Una consulta enviada desde el portal público de la inmobiliaria crea el interesado sin intervención | `Lead`, `LeadInteraction`, `LeadVisit` |
| Contrato y garantía | Partes del contrato, montos, fechas y la garantía (tipo, emisor, número de póliza, monto) | `Contract`, `ContractPerson`, `ContractGuarantee` |
| Cobros | Liquidaciones, pagos y comprobantes fiscales, con el documento fiscal del receptor | `Liquidacion`, `Payment`, `Comprobante` |
| Auditoría | Usuario, acción, entidad, cambios, dirección de red y agente de navegador de cada operación sensible | `AuditLog` |
| Mensajería | Mensajes salientes (canal, dirección de destino, plantilla, variables del texto, estado de entrega y documento relacionado; el enlace de un solo uso de una invitación se oculta y se borra al terminar), consentimiento por canal (alta o baja, origen, fecha, dirección y quién lo registró) y mensajes de WhatsApp recibidos (número, texto y fecha) | `MessageOutbox`, `ContactConsent`, `InboundMessage` |
| Bandeja de consultas | Consultas de clientes y de interesados que escriben por WhatsApp, correo, el formulario del micrositio o teléfono: canal, dirección (teléfono o correo), nombre que dio, asunto, el texto de cada mensaje y de cada respuesta, quién la atendió, el estado y los plazos, y a qué persona, propiedad o contrato se vinculó. Lo ven Admin, Gerente, Ventas, Marketing y Soporte; el texto de los adjuntos no se guarda | `Conversation`, `ConversationMessage` |

### Lo que expone el sitio público

El micrositio público de la inmobiliaria (`/p/<slug>` o su dominio propio) se
sirve sin sesión, así que lo que devuelve es lo único del sistema que cualquier
persona puede leer. Su alcance está acotado por diseño y por pruebas:

| Dato | ¿Se expone? |
|---|---|
| Propiedades | Solo las que alguien publicó a propósito: una operación disponible con su aviso en el portal *micrositio* en *Publicado* y sin vencer. Una propiedad disponible que nadie marcó no aparece; al alquilarse, venderse o pausar el aviso, sale |
| Tipo, superficie, ambientes, antigüedad, orientación, amenidades, descripción, fotos, precio y moneda de la operación | Sí |
| Ciudad y provincia | Sí |
| Calle y altura | No, salvo que la inmobiliaria desactive *Ocultar la dirección exacta* (por defecto está activada). Piso y departamento nunca |
| Coordenadas | No, salvo que la inmobiliaria active *Mostrar un mapa*; en ese caso se devuelven redondeadas a unos 100 metros, nunca el punto exacto |
| Titulares, inquilinos, garantes, contratos, notas internas, importes de contratos | Nunca. La consulta no los selecciona |
| Datos de la inmobiliaria | Nombre, provincia, logo y colores de marca. No el CUIT ni los datos de facturación |

La descripción de una propiedad es texto libre y la carga el equipo: la regla
de uso es no escribir allí datos de contacto ni de terceros. El aviso para copiar
a otros portales quita correos, teléfonos y links de ese texto, pero el micrositio
muestra la descripción tal como está cargada.

**Consulta del formulario.** La persona que escribe en el formulario entrega su
nombre, apellido, correo o teléfono y un mensaje. Esos datos crean (o reutilizan,
si el correo o el teléfono ya existían) una persona con rol *interesado* y un
interesado de la propia inmobiliaria; no salen a ningún tercero. El formulario está
protegido con un campo señuelo contra programas automáticos y un límite de 10
consultas por minuto por conexión, y la API valida todo lo que recibe con
esquemas estrictos. El texto se muestra siempre escapado en el panel, nunca como
HTML.

**Aislamiento entre inmobiliarias.** Cada pedido público se resuelve a una sola
inmobiliaria (por `slug` o por dominio) y toda consulta lleva ese filtro: la
ficha de una propiedad de otra inmobiliaria responde 404 y el sitemap lista solo
lo propio. Las pruebas de la API lo verifican.

**Buscadores.** El sitio se publica con `sitemap.xml` y `robots.txt` para que se
indexe: lo que está publicado es público a propósito. El panel y el ingreso no se
indexan.

### Previsto

La ficha ampliada de persona (tipo, documento de identidad, domicilio, estado civil, nacionalidad, forma de cobro y varias cuentas bancarias con moneda), los apoderados y los locadores por contrato ya están construidos y figuran en la tabla de «Hoy». Queda previsto, para los garantes, registrar empleador e ingresos como parte de la evaluación de la garantía; hasta entonces esa información solo puede estar en los archivos adjuntos. Cada ampliación actualiza `tesis/03-modelo-datos.md` y este documento en el mismo PR.

El sistema no guarda datos sensibles en el sentido del artículo 2 de la ley (origen racial, opiniones políticas, salud, vida sexual, entre otros) y no tiene campos para ellos. Las notas son texto libre: la regla de uso es no cargar allí datos de ese tipo.

## Base legal y finalidad

La finalidad es administrar contratos de locación por cuenta de los locadores: calcular y cobrar alquileres, rendir a cada locador, emitir los comprobantes que correspondan, atender reclamos y mantener el historial de cada contrato.

La base legal depende del dato:

- Ejecución de la relación contractual. Los datos de las partes de un contrato de locación y de su garantía son necesarios para ejecutarlo, y la ley exceptúa el consentimiento cuando los datos surgen de una relación contractual o se necesitan para cumplirla (artículo 5, inciso 2). Es la base de la mayor parte de la cartera.
- Consentimiento informado. Para lo que excede el contrato, como las comunicaciones comerciales, el uso de datos de interesados que consultaron por una propiedad y la mensajería instantánea, se pide consentimiento expreso y se registra la baja (artículo 5, incisos 1 y 3, y artículo 6). Desde el ítem 43 el sistema lo registra y lo respeta (ver «Consentimiento y baja de los mensajes»).

### Consentimiento y baja de los mensajes

La mensajería saliente (ADR-0013) aplica estas reglas antes de mandar cada mensaje:

- La baja se respeta siempre, por cualquier canal. Una persona pide la baja de WhatsApp respondiendo BAJA o STOP; marcar un correo como spam es una baja del correo. La inmobiliaria también la registra a mano desde la ficha de la persona.
- La respuesta a quien escribió primero no necesita el alta. La autorrespuesta y las respuestas de la bandeja de consultas salen a quien inició la conversación (en WhatsApp, solo con texto libre dentro de las 24 horas de su mensaje); la baja se respeta igual: con una baja registrada no sale ninguna.
- WhatsApp necesita un alta explícita. Antes del primer mensaje alguien de la inmobiliaria registra el alta en la ficha, con una nota de dónde quedó (por ejemplo, una cláusula firmada en el contrato o un pedido por escrito). Sin alta, el mensaje queda bloqueado y no sale.
- El correo con documentos del contrato (recibos, liquidaciones, estados de cuenta) se basa en la ejecución del contrato: sale a la dirección que la persona dio mientras no haya pedido la baja.
- Historial. Cada alta o baja es un registro nuevo con la fecha, el origen, la dirección a la que aplica y quién lo cargó; vale el último. Sirve como prueba de cuándo se dio el consentimiento y cuándo se retiró. Una baja de un número que no es de ninguna persona cargada también se guarda y se respeta.
- Ningún mensaje sale sin aprobación del responsable. El ambiente decide si se envía (`MESSAGING_MODE`): `off` por defecto, `allowlist` para probar con direcciones del equipo, `live` solo cuando el dueño de la inmobiliaria lo aprueba. El ambiente `piloto` queda en `off` o `allowlist` hasta esa aprobación.
- Horario. Los mensajes a la cartera salen de 9 a 20 h de Buenos Aires (configurable en los valores por defecto).

El texto con que se le pide el alta a la persona y la cláusula del contrato se acuerdan con el abogado (pendiente).

El texto de información al titular y el mecanismo de consentimiento se deciden con el abogado y con la inmobiliaria (pendiente). La decisión de usar cifras agregadas del piloto en la tesis es independiente y también está pendiente (ver «Anonimización para la tesis»).

## Acceso por rol

Hoy el control de acceso se aplica sobre las operaciones que modifican datos; la mayoría de las lecturas está disponible para cualquier usuario autenticado de la inmobiliaria (ver `tesis/02-roles-y-casos-uso.md`). En el piloto las tres personas de la inmobiliaria ven todo el contenido, por decisión de la dirección.

Es un límite declarado, que la política de lectura por rol permite reducir sin desarrollo: restringir un dato sensible es una configuración. Cada inmobiliaria puede elegir qué roles leen cada recurso sensible; sin configurar rige el valor por defecto (todos leen todo).

### Datos sensibles y cómo restringirlos

| Recurso | Datos | Efecto de restringirlo a un rol |
|---|---|---|
| `persons.bankAccounts` | CBU, alias y banco de personas y titulares | El rol recibe 403 `READ_FORBIDDEN` al pedir las cuentas y ve `null` en fichas y contratos |
| `persons.document` | DNI y CUIT de las personas | El rol ve la persona con esos campos ocultos (`null`); no se rechaza la lectura |
| `contracts.commission` | Comisión de la inmobiliaria en cada contrato | 403 al pedirla; `null` dentro del contrato |
| `renditions` | Lo que se paga a cada locador | 403 `READ_FORBIDDEN` |
| `reports.financial` | Estados de cuenta, flujo de caja, rentabilidad | 403 `READ_FORBIDDEN` |
| `invoices` | Comprobantes emitidos | 403 `READ_FORBIDDEN` |
| `audit` | Registro de quién cambió qué | 403 `READ_FORBIDDEN` |

Para restringirlos, el Admin entra a Configuración → Permisos, destilda los roles que no deben leer el recurso y guarda; el cambio rige desde el siguiente pedido de cada usuario. Los datos ocultos se enmascaran en la respuesta de la API: no se modifican en la base. El Admin siempre conserva la lectura. Ver `tesis/02-roles-y-casos-uso.md` para la matriz completa.

| Quién | Qué ve |
|---|---|
| Usuarios internos | Los datos de su inmobiliaria, según su rol |
| Inquilino en el portal | Solo lo que pertenece a la persona dueña de su sesión: su contrato (no si está en borrador), sus liquidaciones emitidas (nunca las que están en borrador, en revisión o aprobadas sin enviar) y sus reclamos: los que abrió él y, de los cargados por el equipo, solo los vinculados a un contrato suyo que el equipo marcó como visibles (son internos por defecto); nunca los de otras personas de la misma propiedad ni las notas internas. Las respuestas del portal salen de una lista cerrada de campos: no llevan notas internas, enlaces a archivos, número de recibo, renglones con su origen ni datos de otras personas |
| Equipo de desarrollo | Acceso al ambiente `piloto` limitado a quienes operan el servicio; no hay acceso a datos reales desde el ambiente de demostración ni desde el repositorio |
| Otras inmobiliarias | Nada: el aislamiento entre inmobiliarias es una garantía del sistema (ver abajo) |

## Retención

- Hoy: el sistema no borra datos de forma automática. Las personas, las propiedades y los interesados se eliminan de forma lógica (ADR-0020): la fila queda con la fecha y el usuario que la eliminó, deja de aparecer en listados, selectores, panel y portal público, y se conservan sus contratos y comprobantes, porque borrarlas rompería el historial contable y fiscal de los contratos que las referencian. Los interesados abiertos de una persona eliminada quedan eliminados con ella; los cerrados (convertidos o perdidos) se conservan como historia. Las cuentas corrientes, los cobros y los documentos de una persona o propiedad eliminada se siguen viendo y operando, marcados, porque son obligaciones que ya existían. Lo eliminado sigue ocupando su CUIT y su referencia externa: no se vuelve a cargar a la misma persona como otra ficha. Las partes internas de un documento (renglón de una liquidación en borrador, reparto de honorario, locador, comisión y convenio de un contrato, partes de una venta, filas repetidas que descarta la unión de personas) se quitan en firme, pero cada quita deja un registro de auditoría con quién, cuándo y el contenido completo de lo quitado. Un movimiento de caja nunca se elimina: el saldo inicial puesto en cero conserva la fila con importe cero. Los registros de auditoría se conservan.
- Criterio: los datos de un contrato se conservan mientras dure y por el plazo en que la inmobiliaria debe poder acreditar lo cobrado y rendido, incluidos los plazos fiscales y de prescripción. El plazo exacto lo confirma el contador y el abogado (pendiente).
- Interesados: los datos de interesados que no llegaron a ser parte de un contrato se pueden depurar a un plazo definido por la inmobiliaria. No hay depuración automática; se hace a pedido.
- Fin del piloto: si la inmobiliaria no continúa con el sistema, se le entrega una exportación de sus datos y se eliminan la base y el almacenamiento del ambiente `piloto`, incluidas las copias de respaldo.

## Derechos de los titulares

| Derecho | Qué significa | Cómo se ejerce en el sistema |
|---|---|---|
| Acceso (artículo 14) | Saber qué datos hay sobre uno | La inmobiliaria consulta la ficha de la persona, sus contratos y el historial, y entrega la información; el plazo legal es de diez días corridos |
| Rectificación (artículo 16) | Corregir datos inexactos | La inmobiliaria edita la ficha; el cambio queda en el registro de auditoría; el plazo legal es de cinco días hábiles |
| Supresión (artículo 16) | Eliminar datos que no corresponde conservar | Eliminación lógica de la persona (deja de verse en la operación diaria y se conserva para los históricos); la supresión física es la única excepción a la eliminación lógica y se hace a pedido del titular con `ops:erase-person`, un procedimiento de operación auditado, fuera de la aplicación (`operacion-piloto.md`, «Supresión de una persona a pedido del titular»). Sin contratos, comprobantes ni otras obligaciones de conservación se borra todo; con ellos se conserva lo que sostiene la obligación fiscal, con el nombre y el documento que figuran, y se borra o vacía el resto. Los archivos cifrados se destruyen borrando su clave de datos y su objeto; las copias de seguridad conservan lo suprimido hasta que vencen (Railway 89 días, R2 12 meses, servidor 14 días) y la respuesta al titular lo informa |
| Oposición y baja de comunicaciones | No recibir mensajes | Respondiendo BAJA o STOP a un WhatsApp, marcando un correo como spam o pidiéndoselo a la inmobiliaria, que registra la baja en la ficha de la persona. Desde ese momento no sale ningún mensaje por ese canal |

Los pedidos llegan a la inmobiliaria, que es la responsable de la base, y el equipo la asiste técnicamente. Los plazos y la forma de atenderlos se confirman con el abogado (pendiente).

## Medidas de seguridad

- Aislamiento entre inmobiliarias. Cada registro lleva el identificador de su inmobiliaria y toda consulta se filtra por él; ante la duda, el acceso falla cerrado (ADR-0003 y ADR-0006). Una prueba compara la lista de modelos filtrados contra el esquema, de modo que un modelo nuevo sin filtro rompe las pruebas.
- Ambiente separado para el piloto. Datos reales solo en el ambiente `piloto`, con base y almacenamiento propios; nunca en demostración ni en el repositorio (ADR-0014).
- Autenticación. Contraseñas guardadas con hash, sesiones con token de acceso de vida corta y renovación con rotación, y límite de intentos en el ingreso de usuarios y del portal del inquilino y al definir su contraseña. El correo con el que se entra no distingue mayúsculas ni espacios al inicio o al final, y se guarda en minúsculas. Dar de baja el acceso de un inquilino (o eliminar a la persona) corta su sesión en el pedido siguiente, igual que la baja de un usuario del equipo: cada pedido vuelve a leer la credencial.
- Enlaces de un solo uso. Las invitaciones de usuarios y los enlaces de recupero de contraseña llevan un token de 256 bits aleatorios. En la base solo se guarda su hash SHA-256 (`AccessLink.tokenHash`, `PasswordResetToken.tokenHash`): el valor en claro existe una vez, en la respuesta al Admin o en el correo, y no se escribe en registros ni en la bitácora. Se consumen al usarse; la invitación vence a los 7 días y el enlace de recupero a la hora. Cambiar o recuperar la contraseña cierra las sesiones afectadas, y dar de baja a un usuario las corta de inmediato. El pedido de recupero por correo responde igual exista o no la cuenta, para no revelar quién tiene acceso. Mientras no haya correo configurado, el Admin comparte el enlace a mano: es una credencial temporal y debe enviarse solo a su destinatario.
- Permisos por rol sobre las operaciones de escritura y, en el piloto, sobre la lectura (ítem 32).
- Datos personales cifrados (ADR-0027). El CUIT, el DNI, el CBU, el alias y el titular se guardan cifrados con AES-256-GCM, atados a su inmobiliaria, tabla, columna y fila; la base solo tiene el cifrado y un índice ciego por inmobiliaria para reconocer duplicados sin descifrar. En las fichas de personas, en sus cuentas bancarias y en la auditoría no queda copia en claro: una copia de la base sin la clave maestra no los revela ahí. **Quedan en claro, y una copia de la base los muestra:** el documento y el nombre del receptor de un comprobante emitido (`comprobantes.docNro`, `receptorName`) y el CUIT del emisor (`comprobantes.issuerCuit` y la tabla de emisores de ARCA, `arca_issuers.cuit`); los pedidos y respuestas a ARCA (`arca_request_logs.requestPayload`, `responsePayload`, `issuerCuit`) y el pedido validado de los intentos de emisión (`emission_attempts.payload`), que llevan el documento del receptor; y el CUIT de la propia inmobiliaria (`tenants.cuit`, un dato de empresa). Los errores por fila de la importación por lotes no repiten documentos ni cuentas. En la auditoría esos mismos valores quedan sellados y se abren solo para quien la política de lectura deja ver documentos y cuentas.
- Auditoría. Las operaciones sensibles dejan registro con usuario, acción, entidad y cambios; lo que se quita de un documento queda completo en `before`, dentro de la misma transacción que lo borra. Contraseñas y tokens se registran como `[REDACTED]`.
- Registros del servidor sin datos personales. Lo que identifica a una persona no se escribe entero en los registros: el correo sale como `j***@d***.com`, el CUIT como `**-****5678-*`, y del DNI, el CBU y el teléfono solo quedan los últimos dígitos (`common/logger/redact.ts`). Los nombres de los archivos que sube una persona no se registran; en su lugar va el id del registro. Una prueba recorre el código y falla si una línea de registro nombra un dato personal sin enmascararlo.
- Descargas sin caché. Los documentos y exportaciones generados al vuelo responden con `Cache-Control: no-store`. La importación por archivo está limitada a 25 MB.
- Errores sin filtración. Las respuestas de error tienen forma uniforme y no exponen detalles internos (ADR-0005).
- Copias de respaldo. Copias nativas del proveedor (su cobertura en el plan contratado está por verificar) y una copia diaria de la base y de los archivos fuera del proveedor, cifrada con `age` y guardada en el servidor del equipo y en un bucket privado, con acceso restringido al equipo; desde el 2026-12-02 corren las copias diarias cifradas de la base en el servidor del equipo; el bucket privado todavía no está habilitado. La política, con su estado real, está en `politica-de-backups.md`. La restauración de la base se probó en local con los datos reales el 2026-11-02 (ver `despliegue.md`).
- Transporte. El ambiente de alojamiento publica la aplicación y la API por HTTPS; el piloto no se habilita sin certificado válido.
- Secretos. Credenciales y claves de servicios externos se configuran por variables de entorno del ambiente, no se guardan en el repositorio.

## Anonimización para la tesis

La tesis y este repositorio son públicos. Reglas:

1. Nada real en el repositorio ni en la tesis: ni nombres de personas, ni documentos, ni domicilios, ni teléfonos ni correos, ni cuentas bancarias, ni montos de contratos reales. Tampoco se nombra a la inmobiliaria ni su ciudad; se la llama «la inmobiliaria piloto».
2. Datos sintéticos. Los ejemplos, los casos de prueba, las capturas y la demostración usan datos inventados con la misma forma que los reales.
3. Las cifras agregadas del piloto (por ejemplo, la reducción del tiempo del ciclo) no se publican en este repositorio y, donde se publiquen, no permiten identificar a una persona ni a un contrato. El 7/12/2026 el titular de la inmobiliaria autorizó, de palabra, que se la nombre y que se den cifras agregadas en el informe formal de la tesis, que es un documento aparte y no está en este repositorio. En este repositorio, que es público, no se la nombra ni se publican cifras de su cartera. No hay un acuerdo escrito de tratamiento de datos.
4. Los hallazgos del registro de feedback (`tesis/31-registro-de-feedback.md`) se redactan como reglas de negocio generales, sin nombres ni cifras de la cartera.
5. Las fuentes del relevamiento y los datos reales se guardan fuera del repositorio, con acceso restringido al equipo.

## Datos que salen a servicios externos

| Servicio | Qué se envía | Estado |
|---|---|---|
| Modelo de lenguaje (módulo `ai`) | Para el panel de prioridades: un identificador opaco por ítem (`C1`, `R2`…), el tipo de ítem, su estado, importes y moneda, días de atraso o para vencer y horas fuera de plazo, si tiene responsable y la prioridad declarada. Para el resumen de cierre de contrato: métricas agregadas del contrato (tipo, fechas, cantidades de liquidaciones y pagos, puntualidad, montos y punitorios). No se envían nombres, documentos, correos, teléfonos, domicilios, identificadores internos ni títulos de propiedades: los tipos de datos del contexto que se arma para el modelo no tienen campos para ellos, y la identificación real no sale del servidor | Funciona hoy. El proveedor y el modelo se configuran por variable de entorno; con la credencial vacía el cliente queda deshabilitado y las funciones resuelven por reglas y plantillas. En el ambiente `piloto` se decide con la inmobiliaria si se habilita |
| ARCA | Para emitir un comprobante: datos del emisor, tipo de comprobante, importes y el documento fiscal del receptor (CUIT, o cero para consumidor final), con el certificado del emisor | Funciona en homologación y, por cuenta del locador, con su delegación (ítem 38, ADR-0017): el comprobante lleva el CUIT, la razón social y la condición del locador. No se guarda ningún certificado ni clave del locador: se factura con el certificado de la inmobiliaria, cifrado como hasta ahora. Qué se factura y con qué IVA requiere validación del contador |
| Resend (correo) | Dirección del destinatario y el contenido del mensaje con sus adjuntos (recibos, estados de cuenta, liquidaciones, avisos al equipo, invitaciones). Sin credencial no se envía ningún correo | Funciona a través de la bandeja de salida y respeta el modo del ambiente y la baja. Necesario en `piloto` para invitaciones y estados de cuenta; el dominio de envío está verificado en Resend desde el 3 de noviembre de 2026 (ver `despliegue.md`) |
| WhatsApp (API oficial de la plataforma de mensajería) | Número de teléfono, parámetros de plantillas de utilidad (nombre de pila, número e importe del recibo, período y saldo del estado de cuenta, título y estado de un reclamo, nombre de la inmobiliaria) y el PDF adjunto. Recibe los estados de entrega y las respuestas de la persona | Implementado en el ítem 43, sin credenciales cargadas: solo con alta explícita y respetando la baja. La cuenta de empresa, el número nuevo y las plantillas están pendientes de alta en Meta |
| BCRA e INDEC | Solo se descargan series públicas de índices; no se envía ningún dato personal | Funciona hoy |
| Almacenamiento de objetos (compatible con S3) | Fotos de propiedades, documentos de personas, adjuntos de reclamos, PDF de boletas y Libro IVA | Funciona hoy, con el almacenamiento propio de cada ambiente. Solo las fotos de propiedades se leen sin firma; los PDF de boletas se leen con enlace firmado de 10 minutos. Los documentos de personas nuevos se guardan cifrados (ADR-0024) y se descargan solo por la API con registro de accesos; el resto de los archivos no se cifra todavía en el almacenamiento y su paso al almacén cifrado está planificado (ver `despliegue.md`, «Almacenamiento de imágenes») |

La ley restringe la transferencia de datos personales a países sin un nivel de protección adecuado (artículo 12). Varios de estos proveedores procesan los datos fuera del país; el abogado confirma con qué cláusulas contractuales o excepciones se cubre esa transferencia antes de operar con datos reales (pendiente).
