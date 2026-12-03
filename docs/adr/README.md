# Registro de decisiones de arquitectura

Índice de las decisiones de arquitectura (ADR) del proyecto. Cada decisión vive en su propio archivo de esta carpeta, con contexto, decisión y consecuencias. Una decisión aceptada no se reescribe: si cambia, se escribe una nueva que la reemplaza y la anterior pasa a «Reemplazado»; las precisiones posteriores que no la cambian se agregan como addendum fechado al final del mismo archivo.

Índice verificado el 3 de diciembre de 2026 contra los archivos de la carpeta: veintiocho decisiones, todas aceptadas. Las seis primeras son del desarrollo original de la tesis; de la 0007 a la 0019, del piloto en una inmobiliaria real (`../tesis/30-piloto.md`); la 0020, la 0021, la 0024, la 0025, la 0026, la 0027 y la 0028, de la revisión de la tesis; la 0022 y la 0023, de las revisiones y los despliegues posteriores.

## Decisiones

| Número | Título | Estado | Fecha | Origen |
|---|---|---|---|---|
| [0001](0001-monorepo-turborepo.md) | Monorepo con Turborepo | Aceptado | 2026-04-18 | Tesis |
| [0002](0002-stack-nest-next-prisma.md) | Stack NestJS, Next.js y Prisma | Aceptado | 2026-04-22 | Tesis |
| [0003](0003-multi-tenant-row-level.md) | Multi-tenancy por row-level | Aceptado | 2026-05-11 | Tesis |
| [0004](0004-sistema-de-tarjetas.md) | Sistema de tarjetas para pantallas con registros repetidos | Aceptado | 2026-08-13 | Tesis |
| [0005](0005-manejo-uniforme-de-errores.md) | Manejo uniforme de errores | Aceptado | 2026-08-18 | Tesis |
| [0006](0006-aislamiento-entre-inmobiliarias-fallando-cerrado.md) | El aislamiento entre inmobiliarias falla cerrado | Aceptado, con addendum del 2026-10-31 | 2026-08-18 | Tesis |
| [0007](0007-locadores-apoderados-y-titularidad.md) | Locadores por contrato, apoderados y titularidad de propiedades | Aceptado | 2026-10-31 | Piloto, ítem 33 |
| [0008](0008-impuestos-y-servicios-trasladables.md) | Impuestos y servicios trasladables: tres pagadores, reglas con vigencia y boletas | Aceptado | 2026-11-01 | Piloto, ítem 35 |
| [0009](0009-cuenta-corriente-y-estado-de-cuenta-del-locador.md) | Cuenta corriente y estado de cuenta del locador | Aceptado; deja la rendición por contrato como histórico de solo lectura | 2026-11-02 | Piloto, ítem 37 |
| [0010](0010-reglas-versionadas-y-valores-por-defecto.md) | Reglas versionadas del contrato y valores por defecto de la inmobiliaria | Aceptado, con dos addenda (numeración de recibos y convenciones de liquidación pactables, 2026-11-01) y precisiones del 2 y 3 de noviembre | 2026-10-31 | Piloto, ítem 34 |
| [0011](0011-ajuste-con-rezago-estimacion-y-correccion.md) | Ajuste con rezago, estimación y corrección | Aceptado, con addenda del 2026-11-03 y del 2026-11-04 | 2026-10-31 | Piloto, ítem 34 |
| [0012](0012-flujos-de-cobro-caja-y-custodia.md) | Flujos de cobro, caja y custodia | Aceptado | 2026-11-02 | Piloto, ítem 36 |
| [0013](0013-mensajeria-saliente-con-outbox-y-cobranza-escalonada.md) | Mensajería saliente con outbox y cobranza escalonada | Aceptado; cubre también la bandeja de consultas entrante. Las decisiones legales de la cobranza siguen pendientes de revisión por el abogado de la inmobiliaria | 2026-11-03 | Piloto, ítem 43 |
| [0014](0014-ambiente-piloto-con-datos-reales.md) | Ambiente piloto con datos reales | Aceptado | 2026-10-31 | Piloto, ítem 31 |
| [0015](0015-importacion-idempotente-desde-el-sistema-anterior.md) | Importación idempotente desde el sistema anterior | Aceptado | 2026-11-01 | Piloto, ítem 39 |
| [0016](0016-diagramas-como-codigo.md) | Los diagramas se escriben como código dentro del documento | Aceptado | 2026-10-30 | Piloto, ítem 31 |
| [0017](0017-facturacion-por-cuenta-del-locador-con-emisor-delegado.md) | Facturación por cuenta del locador con emisor delegado | Aceptado | 2026-11-02 | Piloto, ítem 38 |
| [0018](0018-obtencion-automatica-de-boletas.md) | Obtención automática de boletas de servicios e impuestos | Aceptado; los lectores de EPEC y Ecogas quedan a ajustar con la primera boleta real | 2026-11-03 | Piloto, uso real |
| [0019](0019-motor-de-plantillas-de-contrato-con-bloques.md) | Motor de plantillas de contrato con condicionales y listas | Aceptado | 2026-11-03 | Piloto, paso M11 |
| [0020](0020-eliminacion-logica-uniforme.md) | Eliminación lógica uniforme | Aceptado; el mecanismo entra con la lista de modelos vacía y los modelos se suman en pedidos posteriores | 2026-11-28 | Revisión de la tesis |
| [0021](0021-cifrado-de-sobre-para-archivos.md) | Cifrado de sobre para archivos con clave maestra versionada | Aceptado; la usan el almacén de archivos (0024) y el cifrado de campos (0027); los archivos del contrato se mudan en pedidos posteriores | 2026-11-29 | Revisión de la tesis |
| [0022](0022-emision-con-reserva-y-conciliacion.md) | Emisión con reserva y conciliación | Aceptado | 2026-11-29 | Segunda revisión de la facturación electrónica |
| [0023](0023-rescision-y-entrega-de-las-llaves.md) | La rescisión fija el fin de la facturación; la entrega de las llaves posterior no lo mueve | Aceptado | 2026-11-30 | Despliegue en el ambiente de demostración y su revisión |
| [0024](0024-almacen-de-archivos-cifrados.md) | Almacén de archivos cifrados con descarga autenticada | Aceptado; entra el almacén con su descarga y su registro, y cada tipo de archivo se muda en pedidos posteriores | 2026-11-30 | Revisión de la tesis |
| [0025](0025-roles-multiples-del-equipo.md) | Roles múltiples del equipo: permisos por unión | Aceptado; entran los datos y la lectura, la asignación y el retiro de `role` van en pedidos posteriores | 2026-11-30 | Revisión de la tesis |
| [0026](0026-duplicados-de-personas.md) | Duplicados en el alta de personas: el CUIT y el DNI bloquean, el correo y el teléfono advierten | Aceptado; entran personas, proveedores e interesados, y quedan el formulario público, las importaciones y los índices únicos | 2026-11-30 | Revisión de la tesis |
| [0027](0027-datos-personales-cifrados-e-identidad-por-indice-ciego.md) | Datos personales cifrados e identidad por índice ciego | Aceptado; entra el núcleo (cifrado de campos, índice ciego, normalización y auditoría sellada), la escritura doble y, con PR3, la lectura de lo cifrado y los únicos de identidad; el retiro del texto en claro se suma en pedidos posteriores | 2026-12-01 | Revisión de la tesis |
| [0028](0028-enlaces-de-acceso-y-portal-de-titulares.md) | Enlaces de acceso y portal de titulares | Aceptado; entra la invitación al portal por correo con la credencial por persona, el portal de titulares y el retiro de las invitaciones viejas se suman en pedidos posteriores | 2026-12-02 | Revisión de la tesis |

La fecha es la de aceptación que figura en cada archivo. El orden de los números no coincide con el de las fechas en el piloto porque los números se reservaron en el plan, antes de implementar, y cada decisión se aceptó en el pedido de incorporación que la implementa.

## Relaciones entre decisiones

- La 0006 endurece la 0003: el filtro por inmobiliaria falla cerrado. Su addendum agrega que todo modelo nuevo se registra en el filtro, con una prueba que compara la lista contra el esquema, y que los procesos programados corren dentro del contexto de cada inmobiliaria.
- La 0009 se apoya en la 0012: la cuenta corriente del locador lee el reparto que el cobro guardó, sin recalcularlo.
- La 0018 se apoya en la 0008 (la boleta que da de alta es la misma `ServiceBill` y sale el mismo reparto) y en la 0013 (el ingreso de boletas por mail reutiliza la firma del ingreso de mails de la bandeja de consultas); su proceso diario corre con el contexto de cada inmobiliaria que fija la 0006.
- La 0017 extiende la facturación con varios emisores de la primera versión a la emisión por cuenta del locador, con su delegación en ARCA.
- La 0025 se apoya en la 0006: la estrategia del token relee el usuario en cada pedido y ahora lee sus roles; la política de lectura de datos sensibles sigue siendo por rol y con varios roles vale la unión.
- La 0023 extiende a la rescisión las reglas del fin real de la entrega y decide que la rescisión fija el fin de la facturación aunque las llaves vuelvan después.
- La 0022 endurece la 0017: la emisión por cuenta del locador pasa por la misma reserva, la huella del pedido y la conciliación que la propia.
- La 0020 se monta junto a la 0006: la extensión de eliminación lógica va sobre el cliente base y la de inmobiliaria encima, así que también filtra con el bypass de inmobiliaria y en `baseClient`.
- La 0024 usa el cifrado de la 0021 sin cambiar su formato (suma solo la estructura del nombre cifrado), la eliminación lógica de la 0020 y el filtro de inmobiliaria de la 0006, y decide quién abre cada archivo con la política de lectura por inmobiliaria.
- La 0028 generaliza los enlaces de acceso de la 0025 (misma tabla, mismo correo transaccional) a las personas de la cartera y respeta el consentimiento de mensajes de la 0013; no cambia el modo del ambiente.
- La 0027 usa el anillo de claves de la 0021 (suma el uso `blind-index` sin cambiar los existentes) y su 503 de clave no disponible, y deja declarado que el documento del receptor de un comprobante emitido queda en claro. Con el retiro del texto en claro corrige además lo que las 0021 y 0024 decían de la ficha: el CUIT, el DNI y los datos de las cuentas ya no están en claro en la base.
- La 0021 se apoya en la 0014: lo que el cifrado no puede garantizar frente a quien administra el servicio en ejecución lo cubren las medidas organizativas del ambiente piloto. Es independiente del cifrado de los certificados de ARCA, que conserva su clave y su formato.
- La 0008, la 0011 y la 0012 se apoyan en las reglas versionadas de la 0010: las reglas de traslado, el rezago del índice y el flujo de cobro se leen a la fecha del período, y sus cambios son acuerdos fechados.

## Decisiones planificadas

No quedan decisiones planificadas. Las diez que el plan del piloto previó (0007 a 0016) están aceptadas, y la 0017, la 0018 y la 0019 se sumaron al implementar la facturación por cuenta del locador, la obtención automática de boletas y las plantillas de contrato. Una decisión nueva se escribe en el pedido que la implementa y se agrega a esta tabla con su fecha cuando se acepta.

## Formato

Cada decisión usa las secciones Estado, Fecha, Contexto, Decisión y Consecuencias. Los estados posibles son Propuesto, Aceptado, Reemplazado y Rechazado.
