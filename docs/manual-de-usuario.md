# Manual de usuario

Este manual describe cómo se opera Realfy desde la interfaz web. Está organizado
en dos partes: primero qué ve y qué puede hacer cada rol, después los recorridos
completos que una inmobiliaria repite todos los meses. El portal del inquilino y
el sitio público de la inmobiliaria se tratan al final, porque son ámbitos con
acceso propio y no forman parte de la aplicación interna.

Todo lo que se describe acá corresponde a las pantallas que hoy existen en
`apps/web/src/app`. Las rutas se escriben sin el prefijo de idioma: la
aplicación lo agrega siempre, de modo que `/dashboard` se ve en el navegador como
`/es/dashboard`.

## Los dos ámbitos de acceso

Realfy tiene dos sistemas de credenciales que no se cruzan. Los usuarios de la
inmobiliaria (el equipo) entran por `/auth/login` y trabajan sobre toda la
cartera. Los inquilinos entran por `/portal/auth/login` y solo ven lo suyo. Un
token emitido para un ámbito es rechazado en el otro, así que no hay forma de
usar la sesión del portal para entrar a la aplicación interna ni al revés.

La primera cuenta de una inmobiliaria se crea en `/auth/register`. Ese formulario
da de alta simultáneamente la inmobiliaria y su primer usuario, que queda con rol
Admin. Al registrarse llega un correo con un enlace: hasta abrirlo la cuenta no puede ingresar (si no llega, se pide el
reenvío desde la pantalla de ingreso). A partir de ahí las cuentas siguientes no se registran: se invitan desde
la aplicación, y quien recibe la invitación define su contraseña al aceptarla.

## Roles

El sistema tiene siete roles internos, definidos en un único enum
(`packages/shared/src/enums.ts` y el enum `UserRole` del esquema de Prisma). Un
usuario tiene al menos un rol y puede tener varios: en ese caso puede hacer todo
lo que permite cualquiera de ellos y ver cualquier dato sensible que alguno de
ellos pueda leer. Los permisos se suman y ningún rol resta: Lectura junto a otro
rol no lo limita. Los roles se eligen con casillas en la pantalla del equipo, al
invitar o con *Cambiar roles* (ver «Usuarios»). Un cambio de roles rige
desde el próximo pedido de esa persona, sin que tenga que volver a iniciar
sesión. Al crearse sin especificar rol, un usuario queda en Lectura, que es el
más restringido.

| Rol | Para quién es |
|---|---|
| Admin | Dueño o socio de la inmobiliaria. Único rol que configura facturación, índices y roles de otros usuarios. |
| Gerente | Responsable operativo. Alcance casi idéntico al de Admin sobre el trabajo diario. |
| Ventas | Agente comercial. Cartera, personas, contratos y embudo de interesados. |
| Liquidaciones | Administración y cobranzas. Liquidaciones, pagos, rendiciones, comprobantes y reportes. |
| Soporte | Mesa de reclamos. Tickets y proveedores. |
| Marketing | Plantillas de correo y envíos a interesados. |
| Lectura | Consulta. No modifica nada. |

Hay dos cosas que conviene entender antes de leer el detalle por rol.

La primera es que el menú muestra a cada rol solo las pantallas que puede usar,
pero el control de acceso no depende del menú: está en cada pantalla y en cada
endpoint. Un usuario de Soporte no tiene Morosidad en su menú y, si entra por la
dirección, ve el aviso de que no tiene permiso.

El menú lateral agrupa las pantallas en ocho secciones: Inicio (Panel,
Vencimientos, Notificaciones), Cartera (Propiedades, Personas, Contratos, Llaves
fuera), Comercial (Bandeja de consultas, Publicaciones, Interesados, Embudo, Ventas),
Alquileres (Ajustes del mes, Boletas del mes, Boletas recibidas, Centro de carga,
Liquidaciones), Cobros y caja (Pagos, Caja, Morosidad, Cobranza, Honorarios,
Facturación), Locadores (Locadores, Estados de cuenta, Rendiciones), Atención
(Tickets, Proveedores, Mensajería) y Administración (Reportes, Importar, Calidad de
datos, Usuarios, Permisos, Plantillas de correo, Auditoría). Cada sección se pliega y se despliega desde su título,
salvo Inicio, que queda siempre abierta; una sección sin ninguna pantalla permitida
para el rol no aparece. La barra entera se puede contraer a una columna de íconos.

**Qué pantalla abre cada rol.** El menú, la protección de cada dirección y los permisos
de la API siguen la misma tabla: lo que un rol no puede usar no se le muestra, y si
entra por la dirección ve el aviso «No tenés permiso para ver esta pantalla». Una
prueba automática compara esta tabla con los permisos de cada ruta de la API. En
Facturación el menú lo ve cualquier rol cuya política de lectura lo permita (ver
«Permisos de lectura»); las condiciones propias de la facturación se detallan en esa
sección.

| Pantalla | Ruta | Admin | Gerente | Ventas | Liquidaciones | Soporte | Marketing | Lectura |
|---|---|---|---|---|---|---|---|---|
| Panel | `/dashboard` | sí | sí | sí | sí | sí | sí | sí |
| Vencimientos | `/vencimientos` | sí | sí | sí | sí | sí | sí | sí |
| Notificaciones | `/notifications` | sí | sí | sí | sí | sí | sí | sí |
| Propiedades | `/properties` | sí | sí | sí | sí | sí | sí | sí |
| Personas | `/persons` | sí | sí | sí | sí | sí | sí | sí |
| Contratos | `/contracts` | sí | sí | sí | sí | sí | sí | sí |
| Llaves fuera | `/llaves` | sí | sí | sí | — | sí | — | sí |
| Bandeja de consultas | `/bandeja` | sí | sí | sí | — | sí | sí | — |
| Publicaciones | `/publicaciones` | sí | sí | sí | sí | sí | sí | sí |
| Interesados | `/leads` | sí | sí | sí | sí | sí | sí | sí |
| Embudo | `/pipeline` | sí | sí | sí | — | — | — | — |
| Ventas | `/ventas` | sí | sí | sí | — | — | — | sí |
| Ajustes del mes | `/ajustes` | sí | sí | — | sí | — | — | — |
| Boletas del mes | `/boletas` | sí | sí | — | sí | — | — | — |
| Boletas recibidas | `/boletas/recibidas` | sí | sí | — | sí | — | — | sí |
| Centro de carga | `/cargos` | sí | sí | — | sí | — | — | — |
| Liquidaciones | `/liquidaciones` | sí | sí | sí | sí | sí | sí | sí |
| Pagos | `/pagos` | sí | sí | — | sí | — | — | sí |
| Caja | `/caja` | sí | sí | — | sí | — | — | sí |
| Morosidad | `/delinquency` | sí | sí | — | — | — | — | — |
| Cobranza | `/cobranza` | sí | sí | — | sí | — | — | sí |
| Honorarios | `/honorarios` | sí | sí | sí | sí | sí | — | sí |
| Facturación | `/invoices` | sí | sí | sí | sí | sí | sí | sí |
| Locadores | `/locadores` | sí | sí | — | sí | — | — | sí |
| Rendiciones | `/renditions` | sí | sí | sí | sí | sí | sí | sí |
| Tickets | `/tickets` | sí | sí | sí | sí | sí | sí | sí |
| Proveedores | `/providers` | sí | sí | sí | sí | sí | sí | sí |
| Mensajería | `/mensajeria` | sí | sí | sí | sí | sí | — | sí |
| Reportes | `/reports` | sí | sí | — | sí | — | — | — |
| Importar | `/import` | sí | sí | — | — | — | — | — |
| Calidad de datos | `/calidad-de-datos` | sí | sí | — | — | — | — | — |
| Usuarios | `/configuracion/usuarios` | sí | sí | — | — | — | — | — |
| Permisos | `/configuracion/permisos` | sí | — | — | — | — | — | — |
| Plantillas de correo | `/configuracion/plantillas-de-correo` | sí | sí | — | — | — | sí | — |
| Auditoría | `/configuracion/auditoria` | sí | sí | — | — | — | — | — |
| (configuración) valores-por-defecto | `/configuracion/valores-por-defecto` | sí | sí | — | — | — | — | — |
| (configuración) indices | `/configuracion/indices` | sí | sí | — | — | — | — | — |
| (configuración) plantillas | `/configuracion/plantillas` | sí | sí | — | — | — | — | — |
| (configuración) pipeline | `/configuracion/pipeline` | sí | sí | — | — | — | — | — |
| (configuración) scoring | `/configuracion/scoring` | sí | sí | — | — | — | — | — |
| (configuración) mensajeria | `/configuracion/mensajeria` | sí | sí | — | — | — | — | — |
| (configuración) bandeja | `/configuracion/bandeja` | sí | sí | — | — | — | — | — |
| (configuración) tickets | `/configuracion/tickets` | sí | sí | — | — | — | — | — |
| (configuración) importaciones | `/configuracion/importaciones` | sí | — | — | — | — | — | — |

La segunda es que el permiso se aplica sobre las operaciones que modifican datos.
Las consultas de la mayoría de los módulos (listar propiedades, ver un contrato,
abrir una liquidación) están abiertas a cualquier usuario con sesión válida,
sea cual sea su rol. Las excepciones son los datos sensibles que el Admin puede
cerrar por rol (ver «Permisos de lectura»). Lo que está restringido por rol es crear, editar,
borrar, transicionar estados y configurar.

### Admin

Ve y puede todo. Es el único rol que carga el certificado fiscal (el certificado
de ARCA), a la carga y borrado de valores de índices, a la regla de punitorios
de la inmobiliaria, a los permisos de lectura y a la gestión del equipo: invitar,
cambiar el rol de otro usuario y desactivarlo. También es el único que puede
disparar a mano las corridas de notificaciones y de punitorios.

### Gerente

Trabaja como el Admin sobre todo el circuito operativo: propiedades, personas,
contratos, plantillas, liquidaciones, pagos, rendiciones, comprobantes, tickets,
proveedores, interesados, embudos, reportes, importación y auditoría. Condona
punitorios igual que el Admin. Ve el equipo en solo lectura: no invita usuarios,
no les cambia el rol ni los desactiva. Tampoco carga índices, ni cambia la regla
de punitorios de la inmobiliaria, ni toca el certificado fiscal.

Sobre el panel, Admin y Gerente son los únicos que ven los bloques de
priorización diaria y de analítica de cartera, junto con la tendencia de
ocupación y la rentabilidad por propiedad.

### Ventas

Trabaja sobre la cartera y el embudo. Da de alta y edita propiedades (con sus
fotos, sus operaciones de venta o alquiler y los cambios de estado),
personas con sus roles y documentos, tasaciones, proveedores y servicios. Crea,
edita y activa contratos, puede calcular un ajuste y generar el documento del
contrato a partir de una plantilla, pero no aplica el ajuste ni rescinde el
contrato: esas dos operaciones quedan en Admin y Gerente.

Es uno de los tres roles que entran al tablero del embudo (`/pipeline`), junto
con Admin y Gerente. **Interesados** (`/leads`) lista a los interesados con su etapa, la
próxima acción («Hacer el primer contacto», «Retomar el contacto», «Asignar un
responsable») y a quién están asignados, con filtros por estado, embudo, etapa (aparece al elegir un embudo), origen y responsable; salvo el embudo, todos admiten varias opciones a la vez (para ver los interesados en curso se eligen *Nuevo*, *Contactado* y *Calificado*). Si la
lista no carga, la pantalla lo dice y ofrece *Reintentar*: no la confunde con «No hay
interesados». Para elegir o cambiar el responsable el rol Ventas ve la lista de quienes
gestionan interesados (Admin, Gerente y Ventas activos); no necesita acceso a Usuarios.
Sobre interesados carga (con presupuesto y propiedad buscada por nombre o dirección),
edita, mueve de etapa, asigna, registra interacciones y visitas, convierte y descarta.
La ficha del interesado (`/leads/[id]`) trae todo eso: *Editar datos* (notas,
presupuesto, moneda, propiedad de interés y origen), *Reasignar*, *Convertir* (propone
*Comprador* en un embudo de venta e *Inquilino* en uno de alquiler) y *Marcar como
perdido*, y muestra la propiedad y las notas. Las interacciones y las visitas se cargan de
a 50, con *Ver más*. **Enviar correo** elige una de las plantillas de correo activas y
muestra la vista previa; si no hay ninguna, lo dice y lleva a *Configuración → Plantillas
de correo* a quien puede administrarlas. Si el envío está apagado en el servidor, el
mensaje aparece como «no se envió» y no se registra ninguna interacción: nunca dice
«enviado» en falso. Sobre facturación tiene acceso de
lectura y puede exportar propiedades y personas a CSV y a Excel.

### Liquidaciones

Es el rol de la administración. Genera las liquidaciones del mes, edita sus
líneas, transiciona sus estados y registra los pagos. Lleva la cuenta corriente de
los locadores: les paga, genera y emite su estado de cuenta mensual (el saldo inicial
y la anulación de un estado son de Admin y Gerente); las rendiciones por contrato
quedan como histórico de consulta. Emite facturas y notas de
crédito, administra emisores y puntos de venta. Accede a los reportes financieros
y a los indicadores de flujo de caja y morosidad del panel. No aprueba ni envía
liquidaciones en lote (eso es de Admin y Gerente) ni borra una liquidación.

### Soporte

Abre, edita y cierra tickets, comenta, adjunta archivos, transiciona estados,
asigna un proveedor y carga el costo del trabajo. Consulta el listado de
proveedores habilitados para un ticket. Tiene lectura sobre facturación. En las
pantallas de liquidaciones aparece en modo consulta.

### Marketing

Administra las plantillas de correo en *Configuración → Plantillas de correo*: las crea,
las edita, las borra y las previsualiza con valores de ejemplo, y envía un correo a un
interesado a partir de una plantilla. Fuera de eso
tiene el acceso de lectura general.

### Lectura

Consulta. Sobre pagos y facturación tiene lectura explícita, y en el resto de los
módulos ve los listados y los detalles sin ninguna acción disponible. Las
pantallas de liquidaciones lo tratan como solo lectura.

## El panel

`/dashboard` es la pantalla de entrada. Arriba hay cuatro indicadores: *Ocupación*
(cuántas propiedades de alquiler están ocupadas sobre la cartera de alquiler; no cuenta las que solo se venden), *Cobrado en* el mes en curso
(con el porcentaje sobre lo liquidado), *Saldo vencido* (de todos los períodos) y
*Tickets abiertos* (con los de prioridad alta).

Debajo, *Alquileres de la cartera* suma por mes los contratos activos y muestra la
cantidad de contratos, el alquiler promedio y *Cobranza de* el último mes cerrado:
lo cobrado sobre lo liquidado de ese mes, que no cambia mientras avanza el mes en
curso. Al lado, el gráfico *Liquidado y cobrado por mes* compara los últimos seis
meses y marca el mes actual como «en curso».

La parte que más se usa en el día a día es la *Agenda* de los próximos 90 días:
contratos por vencer, liquidaciones sin cobrar y tickets prioritarios, cada uno con
un botón que lleva al registro (*Renovar*, *Cobrar*, *Atender*). La agenda muestra
las primeras filas de cada grupo; *Ver todos (N)* cuenta todo lo que hay y abre el
listado con el mismo filtro con que se contó (contratos activos que vencen en los
próximos 90 días, liquidaciones por cobrar, tickets abiertos). Lo mismo vale para
los cuatro indicadores de arriba: cada uno lleva a su listado ya filtrado. Quien no
tiene acceso a *Morosidad* ve el saldo vencido sin enlace. *Estado de la
cobranza* separa lo cobrado y lo que falta cobrar del mes de lo vencido acumulado.
Completa el panel *Propiedades por tipo*. Admin y Gerente ven además *Prioridades
del día*, *Ocupación con contrato vigente* de los últimos doce meses e *Ingresos y
gastos por propiedad*.

**Notificaciones** (`/notifications`, y la campana de la barra superior, que muestra la cantidad de avisos sin leer) lista los
avisos del sistema agrupados por día, con dos pestañas, *Todas* y *Sin leer*; con más de cincuenta avisos, *Ver más avisos* trae el resto (sigue al último aviso visto, así que marcar avisos como leídos mientras tanto no salta ninguno), y el contador cuenta todos los no leídos, no solo los que ya se cargaron. Cada aviso lleva a su registro (ticket, liquidación, contrato, propiedad, persona, interesado, caso de cobranza, bandeja o mensajería). Cada
aviso se marca como leído por separado o todos juntos con *Marcar todas como
leídas*; los que se refieren a un registro tienen un botón *Ver* que lo abre.

## Cómo se escriben los importes

Todos los campos de importe, porcentaje y cantidad con decimales se escriben según el idioma de la pantalla. En español el punto separa los miles y la coma es el decimal: `1.500` es mil quinientos, `1.234,56` es mil doscientos treinta y cuatro con 56 y `65,5` es sesenta y cinco y medio. En inglés es al revés: `1,500`, `1,234.56` y `65.5`. Los miles solo se aceptan bien formados (grupos de tres cifras). Lo ambiguo no se adivina: `65.5` en español (o `65,5` en inglés) se rechaza con un aviso que muestra cómo escribirlo. En los campos que no son dinero (índices, consumos, tipos de cambio, porcentajes, multiplicadores) un único grupo de tres cifras como `25.123` también es ambiguo: se escribe `25,123` (veinticinco con decimales) o `25123` (veinticinco mil ciento veintitrés). En un importe, en cambio, `1.500` es mil quinientos. Podés pegar un importe copiado de la propia pantalla con su símbolo de moneda (`$ 1.500,00`, `US$ 1,500.00`) solo en un campo de dinero que conoce su moneda y solo si el símbolo es exactamente el que la pantalla muestra para esa moneda en el idioma activo (`$` para pesos y `US$` para dólares, los mismos en los dos idiomas: en inglés cambian los separadores, no la moneda): un símbolo de otra moneda se rechaza, y en un campo que no conoce su moneda se escribe solo el número. Si cambiás de idioma con el asistente de contratos abierto, o recuperás un borrador viejo, los importes que no se pueden convertir sin cambiar su valor se vacían y un aviso arriba los lista para que los vuelvas a escribir. El campo avisa al salir de él y el formulario vuelve a revisarlo al enviar; si no se entiende, no se guarda nada. Los importes llevan hasta dos decimales (el tipo de cambio y los índices admiten más) y los porcentajes, los que admite cada campo. Al editar, lo guardado se muestra en el formato del idioma y guardar sin tocarlo no cambia el valor. Lo mismo rige en el cobro y los conceptos de una liquidación, las compensaciones, el alta de cargos, la carga masiva por planilla y las diferencias de alquiler: al pegar «1.500,00» desde una hoja de cálculo en español se lee mil quinientos, y «1,500.00» en inglés; un importe que no se entiende no se manda y la celda o el campo explica por qué. Los números de cuotas, días y horas son enteros y no admiten decimales.

## El idioma de la interfaz

La interfaz está completa en español y en inglés. Se elige con el selector **ES / EN** del menú del usuario (arriba a la derecha), de la pantalla de ingreso y del portal del inquilino. La elección se guarda en la cuenta: al ingresar desde cualquier dispositivo la persona vuelve a su idioma. Sin sesión (por ejemplo en la pantalla de ingreso) rige el último idioma elegido en ese navegador y, si no hay, el idioma del navegador; si no es español ni inglés, español.

Qué cambia con el idioma: los textos, los mensajes de error (cada error de la aplicación tiene su texto en los dos idiomas), las fechas, los números y los importes. En inglés las fechas se escriben con el día antes del mes y el mes con letras (`30 Nov 2026`), para que no se confundan con otro orden; los separadores de los números siguen el inglés (`1,234.50`) pero la moneda no cambia: pesos argentinos con `$` y dólares con `US$`. Cómo se escribe un importe en un campo de carga no cambia: sigue la regla de la sección anterior. La zona horaria es siempre la de Buenos Aires.

Qué no cambia: los PDF (liquidaciones, comprobantes, estados de cuenta), las planillas Excel, los reportes descargables y las notificaciones por correo y WhatsApp se emiten siempre en español en esta versión, cualquiera sea el idioma elegido. Es una decisión del responsable del producto. La interfaz y los errores sí están completos en los dos idiomas: también los estados, roles y tipos que aparecen dentro de un mensaje de error, y los errores que la importación por CSV marca en cada celda. Los mensajes de error que traen datos (un mes, un importe, una lista de documentos) los muestran con el formato del idioma, y el motivo que informa un tercero (por ejemplo, ARCA al rechazar un comprobante) se muestra tal cual, debajo del texto traducido.

## Recorridos habituales

### Dar de alta una propiedad

Desde **Propiedades** (`/properties`), el botón *Nueva propiedad* lleva al
formulario de alta (`/properties/new`). Se cargan el título y la descripción, el
tipo de propiedad, la dirección completa con provincia y código postal, y las
características: superficie total y cubierta, ambientes y el resto de los
atributos de la propiedad.

El mismo formulario permite elegir una operación inicial (alquiler, alquiler
temporario o venta) y su estado, que solo puede ser *Borrador* o *Disponible*:
*Reservado*, *Alquilado*, *Vendido* u *Ocupado* los fija un contrato o una venta.
La propiedad y su operación se guardan juntas: si algo falla no queda una
propiedad a medias. También se cargan el código postal, la nomenclatura catastral,
las coordenadas y, si la propiedad es una unidad, el edificio al que pertenece
(se busca por nombre). Al editar, vaciar un dato lo borra, y se puede desmarcar
hasta la última comodidad.

Guardada la propiedad, el detalle (`/properties/[id]`) es donde se completa el
resto. Ahí se suben las fotos (se pueden elegir varias a la vez; JPEG, PNG o WebP),
que el servidor redimensiona a un original de 1920 píxeles de ancho y una miniatura de 400.
Las fotos son privadas: se guardan cifradas y solo las ve el personal con su sesión. Una
foto se hace pública (con una copia en claro) únicamente mientras la propiedad está
publicada, es decir, mientras tiene un aviso *Publicado* y vigente, en el micrositio o en
cualquier portal, y su operación está *Disponible*; al pausar el aviso, vencerlo, alquilar o
suspender la operación o eliminar la propiedad, la copia pública se retira (el navegador
puede seguir mostrándola hasta una hora por su memoria). La
primera foto es la portada: se cambia con *Establecer como principal* y las
fotos se reordenan arrastrándolas o con los botones *Mover antes* y *Mover
después*; si se elimina la portada, la siguiente pasa a serlo. En
el mismo detalle se agregan las operaciones (alquiler, alquiler temporario o
venta) con su precio. Cada operación tiene sus propios estados: el cambio de
estado se hace sobre la operación, no sobre la propiedad. La ficha solo ofrece los
estados que se eligen a mano. Tres los fija el sistema y no se eligen: *Alquilado* lo pone un
contrato de alquiler al activarse y lo libera al terminar; *Ocupado* hace lo mismo con un
contrato de alquiler temporario; y *Vendido* lo pone la venta al pasar a *Escriturada* (en ese
momento los avisos de la propiedad en los portales y en el sitio pasan a *Pausado* y el
sitio deja de ofrecerla). El sistema rechaza (con el motivo) archivar una operación mientras el
contrato que la ocupa esté activo, salir de Alquilado u Ocupado con ese contrato activo, pasar
a esos estados sin el contrato o a Vendido sin una venta escriturada, y cualquier cambio que la
secuencia de estados no permita; si dos personas cambian la misma operación a la vez, la
segunda recibe un aviso para actualizar la pantalla. Cada cambio de estado queda en la
auditoría con el estado de antes y el de después. Una venta escriturada es definitiva: no se
revierte, así que Vendido tampoco.

**Cómo se escriben los números.** En la interfaz en español la coma es el decimal y el punto
separa los miles: «65,5», «1.500» (mil quinientos), «150.000» y «1.500,25» son válidos. «65.5» se
rechaza con un aviso («usá coma para los decimales») porque es ambiguo, y también «1,500.25». En
inglés es al revés (`65.5`, `1,500`, `1,500.25`). Los miles solo se aceptan bien formados (grupos de
tres). Los ambientes y demás cantidades son enteros (no admiten decimales), y la superficie y el
precio tienen que ser mayores que cero (el precio y los demás importes, hasta 13 cifras enteras y 2 decimales; la importación rechaza un precio en cero igual que el formulario y una celda vacía es «sin precio»). Latitud y longitud son la excepción: el decimal es siempre
un punto (por ejemplo -34.6037), en los dos idiomas; son campos de texto común para poder escribir el signo menos en el teléfono. Un texto que no se puede interpretar marca el
campo y no se guarda nunca; solo un campo vacío borra el dato. Al editar, los valores guardados se
muestran en el formato del idioma. También se
vinculan las personas relacionadas, se consulta el historial de precios y se
cargan las tasaciones (eliminar una pide confirmación, la saca del historial y de la última
tasación y no se restaura, pero no se borra), que ofrecen comparables de la propia cartera por ciudad,
tipo y ambientes. La tendencia del historial de precios y de las tasaciones solo
compara importes de la misma moneda, y la fecha que se propone para una tasación
nueva es la de hoy en Buenos Aires. Si la ficha de una propiedad no carga por un
error del servidor, la pantalla ofrece *Reintentar* en lugar de decir que la
propiedad no existe.

**Propiedades** (`/properties`) lista la cartera. Se busca por título, dirección o
ciudad (cada palabra del texto puede estar en el título, la calle, el número o la
ciudad) y se filtra por tipo, operación y estado, que admiten varias opciones a la
vez: una propiedad entra si cumple con cualquiera de las elegidas, el filtro
resume la selección («2 elegidas») y *Limpiar* la borra. El filtro de ciudad es un texto (no distingue acentos ni mayúsculas), y *Limpiar filtros* vuelve al listado completo. Las propiedades
eliminadas no aparecen en el listado, en el panel ni en los selectores de las altas.

Eliminar una propiedad es una operación de Admin o Gerente; editarla, también de
Ventas. El registro no se borra: la propiedad deja de listarse y de usarse (no se le
pueden crear contratos, ventas, tickets, titulares ni servicios). La baja se bloquea
con un aviso si la propiedad tiene un contrato abierto (Activo, Vencido o Borrador,
y el aviso nombra los contratos) o una operación de venta abierta: hay que resolverlos
antes. Un contrato en Borrador que ya no se va a usar se saca del medio con
*Descartar borrador* en su detalle (ver «Cargar un contrato»). Cuando la baja se
completa, los servicios de la propiedad conservan su estado pero dejan de
procesarse: no se descargan ni se esperan sus boletas y no figuran en el panel ni en
la planilla del mes.

### Publicar una propiedad y copiar el aviso

El detalle de la propiedad tiene una tarjeta **Publicación** que dice, para cada
operación (alquiler, venta, temporario), en qué portales está el aviso. Los
portales son los que la inmobiliaria cargó (por defecto Zonaprop, Argenprop,
MercadoLibre y Clasificados La Voz) más el micrositio propio, que siempre
está. Cada fila muestra el estado (*No publicado*, *Publicado*, *Pausado* o
*Vencido*), la fecha de vencimiento, quién lo actualizó y, si se cargó, el enlace
al aviso.

La publicación en los portales es manual: el sistema no publica en ellos, deja
el texto listo y lleva el registro de qué está publicado y dónde.

1. **Copiar el aviso.** El botón *Copiar aviso* de un portal arma el título, la
   descripción y el orden de las fotos con los datos de la ficha, respetando los
   límites de caracteres y de fotos del portal. Cada parte tiene su botón
   *Copiar*, y hay uno para el título y la descripción juntos. El texto sale
   siempre igual para la misma ficha y no lleva datos de personas: no usa el
   título interno de la ficha, quita teléfonos, correos y links que alguien haya
   escrito en la descripción y, mientras la inmobiliaria no cambie la
   configuración, muestra solo la zona y nunca la calle ni la altura. Si algo se
   acortó o falta (fotos, precio), el diálogo lo avisa arriba.
2. **Publicar en el portal** con ese texto y esas fotos, a mano. Las fotos de una propiedad
   ya publicada tienen un enlace público que se puede copiar. Las de una propiedad que
   todavía no se publicó son privadas y no tienen enlace: el diálogo ofrece *Descargar foto*
   para subirlas al portal a mano.
3. **Registrar el aviso.** El botón *Editar* de la fila (Admin, Gerente, Ventas y
   Marketing) pasa el estado a *Publicado* y guarda la dirección del aviso o su
   código (si el portal tiene plantilla de dirección, con el código alcanza), la
   fecha de publicación y el vencimiento si el portal lo tiene. Solo se puede
   publicar una operación *Disponible* o *Reservada*.
4. **Renovar o pausar.** Pasada la fecha de vencimiento el aviso figura como
   *Vencido* aunque nadie lo haya tocado; al renovarlo en el portal se carga la
   nueva fecha.

#### Publicaciones: lo que hay que revisar

La pantalla **Publicaciones** (`/publicaciones`, en el menú) junta todo lo que
requiere una acción:

- **Publicados pero no disponibles:** avisos de unidades que ya se alquilaron, se
  vendieron o se dieron de baja. Hay que bajarlos del portal; *Pausar todos* los
  marca como pausados en el sistema.
- **Avisos vencidos** y por vencer (por defecto, dentro de 7 días).
- **Disponibles sin publicar:** unidades disponibles que no están publicadas en
  ningún portal ni en el micrositio.

*Portales y privacidad* (Admin y Gerente) permite agregar, renombrar o dar de baja
portales, cargar su plantilla de dirección (con `{code}` donde va el código del
aviso), elegir si los avisos y el micrositio ocultan la dirección exacta (por
defecto sí), si el micrositio muestra un mapa de la zona (por defecto no) y con
cuántos días de anticipación se avisa de un vencimiento.

### Cargar una persona

**Personas** (`/persons`) es el directorio único (la búsqueda encuentra un DNI o un CUIT solo si se escribe completo, con o sin puntos y guiones; una parte del número ya no encuentra por documento, sí por nombre, correo o teléfono): titulares, inquilinos,
garantes, proveedores, compradores e interesados convertidos son todos registros de
persona. El listado muestra a cada persona con sus roles y sus datos de contacto,
con accesos para llamarla o escribirle un correo. Se busca por nombre completo
(nombre y apellido en cualquier orden, sin distinguir mayúsculas), DNI, CUIT, correo o
teléfono (el DNI y el CUIT se encuentran escritos con o sin guiones, puntos o espacios, y
solo si tu rol puede ver los documentos), y se filtra por rol, que admite varios a la vez: la persona entra si tiene
cualquiera de los roles elegidos. El orden es alfabético por apellido, y las
personas eliminadas no aparecen. **Proveedores** (`/providers`) tiene un listado del
mismo tipo, con filtros por rubro, zona y *Solo activos*, y se busca por nombre o
apellido. La ficha del proveedor
permite *Editar* (datos de contacto, rubros, zonas de cobertura y notas; vaciar un
dato lo borra), *Pausar* o *Reanudar* (un proveedor pausado figura como inactivo y
no se ofrece para asignar tickets) y *Eliminar*, que pide confirmación y se
bloquea si el proveedor es parte de un contrato abierto o de una venta abierta
(el aviso enlaza los contratos). Editar y pausar son de Admin, Gerente y Ventas;
eliminar, de Admin y Gerente. La baja se bloquea si el proveedor tiene trabajos abiertos (el
aviso lista y enlaza los tickets). Si la persona solo es proveedor, es la baja normal de la persona
(con sus bloqueos por contratos y ventas abiertos). Si además tiene otros roles, solo deja de ser
proveedor: la persona sigue activa y sus contratos no lo impiden. Quitar el rol Proveedor desde la ficha
de la persona es la misma baja, con los mismos bloqueos, y toda baja queda en la auditoría; si
Proveedor es el único rol de la persona no se elimina a la persona sin avisar: el sistema explica que
para eso hay que eliminar a la persona desde su ficha o al proveedor desde Proveedores. Un rol Proveedor
suelto, sin perfil vivo (datos anteriores), simplemente se quita, con auditoría. Eliminar a una persona
que es proveedor también da de baja su perfil de proveedor, con la misma fecha y el mismo autor, y si
tenía acceso al portal su credencial queda inactiva, sus sesiones se cierran, su correo de acceso queda libre y sus invitaciones pendientes dejan de servir. Un contrato
ya cerrado (vencido con la entrega registrada, rescindido con la entrega, renovado o archivado) no impide eliminar a sus
personas: la persona eliminada sigue a la vista en el contrato. Sí lo impiden un contrato abierto (activo, en borrador,
vencido sin cerrar o rescindido pendiente de entrega), las liquidaciones impagas, el saldo de su cuenta corriente, el depósito sin devolver al inquilino y las llaves en
su poder; ninguna de las dos se
reactiva sola, y para devolverle el acceso al portal hay que volver a invitarla. La ficha de persona no
ofrece asignar Proveedor: enlaza a *Nuevo proveedor*, que crea el perfil (rubros y zonas). Un proveedor
dado de baja, sin el rol o pausado no se ofrece ni se acepta para asignarle un ticket o pedirle un
presupuesto. El alta de proveedor tiene el campo CUIT (se valida el dígito verificador): si se vuelve a dar
de alta a alguien que ya existe (mismo CUIT), se reutiliza la persona y se reactiva su perfil en lugar de
crear un duplicado, y la pantalla avisa que se reutilizó y qué datos recibidos no se cambiaron. Lo eliminado se
puede restaurar (ver *Restaurar algo eliminado*, más abajo). El alta (`/persons/new`) pide
los datos base y, en *Roles*, se marcan los que tiene desde el principio (Titular, Inquilino,
Garante, Comprador, Apoderado; se pueden marcar varios). Proveedor e interesado no están en
esa lista: se cargan desde *Nuevo proveedor* y desde el embudo. Después, los roles se agregan
o se quitan en el detalle (`/persons/[id]`).

**Quién ve el DNI y el CUIT.** Por defecto solo el Admin y el Gerente ven el DNI y el CUIT de las
personas, los proveedores y los interesados; los demás roles ven «Oculto por la política» en la
ficha y en el formulario de edición. Un rol que no los ve puede cargar el documento en una ficha que
no lo tiene, pero no puede cambiar ni borrar el que ya está cargado (la pantalla avisa que lo pida a
un Admin o a un Gerente). La exportación de personas sale sin las columnas de CUIT y de cuenta bancaria que el rol no puede leer, y cada exportación queda registrada (quién, cuándo y cuántas filas). El Admin puede
cambiarlo en *Configuración → Permisos*; una política ya guardada no se modifica sola.

**Reportes programados.** Los destinatarios de un envío programado tienen que ser usuarios activos de la inmobiliaria: una dirección externa se rechaza al guardar, y si un destinatario deja de ser usuario activo el envío se desactiva y la pantalla lo avisa.

**Duplicados.** Al cargar o editar una persona, apenas se sale del CUIT, del DNI, del correo o del
teléfono la pantalla busca si ya hay alguien con ese dato:
- con el mismo CUIT o DNI (el DNI se compara sin puntos y también contra el que trae un CUIL) no
  deja guardar y lleva a la ficha de esa persona, o a restaurarla si está eliminada; quien no puede
  ver documentos recibe el aviso sin el nombre y se lo pide a un Admin o a un Gerente;
- con el mismo DNI y un CUIL distinto (libreta de enrolamiento y cívica) avisa y, para seguir, hay que confirmar que es otra persona; un tercero con ese DNI no se deja guardar;
- con el mismo correo o teléfono solo avisa, porque puede ser un familiar: muestra a las personas
  que coinciden y, para seguir, hay que marcar *Es otra persona: crearla igual*.

El alta de un proveedor y la de un interesado hacen el mismo control. En el interesado, además de
confirmar que es otra, se puede elegir *Usar esta persona*: el interesado queda sobre la ficha que ya
existía. Antes, el interesado se vinculaba solo a la primera persona con el mismo correo o teléfono.

Una misma persona puede tener varios roles a la vez, y cada asignación puede
apuntar a una propiedad o a un contrato concreto: el mismo registro puede ser
titular de una propiedad e inquilino de otra. Quitar un rol no borra la asignación:
queda guardada con quién y cuándo, y volver a asignarle el rol la recupera. Los
contratos donde la persona ya figura no cambian; para sumarla a uno nuevo como
inquilina o garante tiene que volver a tener el rol. Eliminar una persona (o un proveedor)
es de Admin y Gerente: el registro no se borra, pero deja de listarse y de poder
usarse en contratos, ventas, tickets, titularidades, servicios e importaciones. La
baja se bloquea con un aviso si la persona es parte de un contrato Activo, Vencido o
en Borrador (el aviso nombra los contratos) o de una venta abierta; un contrato en
Borrador se descarta desde su detalle con *Descartar borrador*. En el detalle se cargan también
los datos fiscales y bancarios, que después alimentan el pago al locador, y los
documentos adjuntos.

**Documentos de la persona.** En la sección *Documentos adjuntos* de la ficha elegís el *tipo de documento* (DNI frente o
dorso, pasaporte, constancia de CUIL, comprobante de ingresos, garantía, contrato firmado u otro) y subís una foto en JPG, PNG o
WebP de hasta 10 MB. El archivo se guarda cifrado: no hay un enlace al archivo y se descarga con *Descargar*, que usa tu sesión
y deja un registro de quién lo abrió. Si tu rol puede abrir los archivos (por defecto Admin y Gerente; lo cambia el Admin en
`/configuracion/permisos`) también podés marcar *Compartir con el inquilino* o *con el propietario*; quien sube pero no puede
abrir (por ejemplo Ventas) ve el tipo, el tamaño y la fecha, sin el botón de descarga, y no decide con quién se comparte. El
tipo se cambia desde la lista. Los PDF todavía no se aceptan: subí una foto del documento. Los documentos cargados antes de
esta versión conservan su nombre y su enlace hasta que se pasen al almacén cifrado. Eliminar un documento (o una foto de una
propiedad) lo saca de la ficha y de la galería, pero no se borra del sistema: queda guardado, sin poder abrirse, y no se puede
restaurar. En una persona eliminada los documentos se
ven en la lista pero no se abren; al restaurarla vuelven a abrirse. Al unir dos personas, los documentos pasan a la persona que
se conserva. Admin y Gerente ven además la sección de puntaje del
inquilino.

La ficha se divide en cuatro pestañas: *Datos* (tipo de persona, documento,
domicilio, estado civil, nacionalidad, forma de cobro, datos fiscales, roles,
documentos y puntaje), *Cuentas bancarias*, *Poderes* y *Contratos como locador*.
Todos los datos de la parte son opcionales; vaciar uno al editar lo borra.

El formulario de alta de la persona pide, opcionalmente, un banco, un CBU y un
alias: se guardan como su cuenta en pesos predeterminada. Al editar la persona
esos datos no aparecen: las cuentas se modifican una por una en la pestaña
*Cuentas bancarias*, de modo que guardar la ficha nunca crea, duplica ni pisa una
cuenta. Los roles que piden una propiedad o un titular (por ejemplo, garante de un
titular) se eligen buscando por nombre, sin límite de cantidad. Si una ficha no
carga por un error del servidor, la pantalla ofrece *Reintentar* y no dice que la
persona no existe; si falta permiso, lo aclara.

**Cuentas bancarias.** Una persona puede tener varias cuentas, en pesos o en
dólares. Con *Agregar cuenta* se carga la moneda, el banco, el CBU (22 dígitos),
el alias y el titular. La primera cuenta de cada moneda queda como
predeterminada, y siempre tiene que haber una por moneda: para dejar otra como
predeterminada se usa *Hacer predeterminada*, y no se puede soltar ni eliminar la
predeterminada mientras haya otras de la misma moneda (el sistema avisa con el
motivo). La moneda de una cuenta no se cambia: se crea otra. Eliminar pide
confirmación. La cuenta eliminada no se borra: queda guardada con quién y cuándo, deja
de ofrecerse para cobrar y los contratos que ya la tenían la siguen mostrando con la
marca *(eliminada)*. La cuenta donde cobra un locador de un contrato abierto no se puede
eliminar: primero se le elige otra cuenta al locador en ese contrato (el aviso enlaza los
contratos).

**Poderes.** En *Poderes* se ven los poderes que la persona otorgó, que se
editan o se revocan, y los que ejerce como apoderada, que son de solo lectura.
*Otorgar poder* pide el apoderado (se busca por nombre o documento), los
alcances (cobrar, firmar, administrar), el modo de firma (indistinta: firma uno;
conjunta: firman todos los que comparten la misma clave de grupo), a qué aplica
(general, un contrato o una propiedad), la vigencia y el enlace al documento del
poder. Una persona no puede darse poder a sí misma. Un poder de cobro que un
locador usa para que cobre su apoderado no se puede revocar mientras esté en uso.
Un poder revocado no se borra: queda guardado con quién y cuándo, sale de la lista y ya
no sirve para que alguien cobre en nombre de otro.

**Contratos como locador.** Lista los contratos en los que la persona alquila y
cobra, con su porcentaje de cobro, quién cobra y la vigencia, con enlace a cada
contrato.

Desde el detalle de una persona con rol de inquilino se genera la invitación al
portal, que es la operación que le habilita el acceso a la autogestión.

### Restaurar algo eliminado

Eliminar una persona, una propiedad, un interesado o un proveedor no los borra: se
pueden restaurar. Los contratos, las liquidaciones, los cobros, los recibos, los
comprobantes y la caja no se eliminan: se anulan, y no tienen restauración.

**Dónde están.** Los listados de *Personas*, *Propiedades*, *Interesados* y
*Proveedores* tienen el selector *Activos / Eliminados*. En *Eliminados* cada fila
dice «Eliminado el {fecha} por {usuario}» y tiene el botón *Restaurar*. Lo ven Admin y
Gerente; en *Interesados*, también Ventas. La ficha de algo eliminado se abre igual
(los contratos, liquidaciones, tickets y ventas que lo nombran lo marcan con
«(eliminado)», y esa marca enlaza a la ficha): muestra el aviso de solo lectura y, a
quien puede, el botón *Restaurar*.

**Qué vuelve y qué no.** Antes de restaurar, el sistema pregunta y explica lo que
cambia. Después, la ficha queda editable sin recargar la página y muestra un resumen
de lo que volvió.

- **Persona:** vuelve con su perfil de proveedor (si se había eliminado junto con
  ella) y con los interesados que se eliminaron con ella. Lo que se había eliminado
  antes, por separado, sigue eliminado y el resumen lo dice. **El acceso al portal no
  vuelve**: su acceso sigue desactivado y las invitaciones que tenía pendientes
  vencieron; para que vuelva a ingresar hay que enviarle una invitación nueva. Una
  persona que se unió con otra (en *Calidad de datos*) no se restaura: figura como
  «Unida con {nombre}» y sus datos están en esa ficha. Si mientras tanto se cargó
  otra persona activa con el mismo CUIT, no se restaura y el aviso dice cuál es: si
  son personas distintas, corregí el CUIT que esté mal; si es la misma, quitale el
  CUIT a la otra desde su ficha, restaurá esta y uní las dos desde *Calidad de
  datos*. Un DNI repetido no impide restaurar (el DNI se puede repetir): el resumen
  avisa que otra persona tiene el mismo DNI para que revises si son la misma.
- **Propiedad:** vuelve con sus fotos, titulares, servicios y operaciones en el
  estado que tenían. **No se republica sola**: los avisos que estaban publicados (en
  el micrositio o en un portal) quedan pausados, y hay que volver a publicarlos desde
  la tarjeta de publicación cuando corresponda.
- **Interesado:** vuelve al embudo en su etapa. Si su persona está eliminada no se
  puede restaurar solo: la ficha y la fila de la vista de eliminados enlazan a la
  persona, que al restaurarse trae de vuelta a los interesados que cayeron con ella.
- **Proveedor:** vuelve con su persona, si estaba eliminada. Si estaba pausado sigue
  pausado (el resumen avisa «Quedó pausado; reactivalo si corresponde») y no recibe
  tickets hasta que alguien lo reactive. A quien había dejado de ser proveedor antes
  de que lo eliminaran no se le devuelve el perfil ni el rol: se restaura desde
  *Personas*.

**Cargar de nuevo a alguien eliminado.** Si al dar de alta una persona o un
proveedor el CUIT, el DNI o la referencia externa ya son de una persona eliminada,
el formulario no carga un duplicado: dice de quién es y ofrece *Restaurar* (a quien
no puede restaurar le indica que se lo pida a un Admin o a un Gerente), con el
enlace a su ficha. Si tu rol no puede ver los documentos de las personas, el aviso
no dice de quién es: solo que se lo pidas a un Admin o a un Gerente. Restaurada, vuelve con toda su historia y se usa en lugar de
cargarla otra vez.

Toda restauración queda en la auditoría, con quién y cuándo.

**Consultas del sitio web.** Cuando alguien escribe desde el formulario del micrositio con
el correo de una persona que ya existe, la consulta se cuelga de esa persona (la más antigua
con ese correo) y su ficha no cambia; si escribió otro nombre u otro teléfono, el interesado y la consulta de la bandeja muestran el aviso *Datos enviados distintos a la ficha* con lo que envió. Con solo el mismo teléfono se crea una persona nueva
como interesado, porque el teléfono se comparte entre familiares; *Calidad de datos* la
muestra después como posible duplicado. Quien consulta no ve nunca si la persona existía.

**Plantillas y envíos programados.** Eliminar una plantilla de contrato, una plantilla
de correo o un envío programado tampoco los borra: quedan guardados con quién y cuándo
los eliminó, pero no tienen restauración en la pantalla. Dejan de aparecer y de usarse
(una plantilla eliminada no genera documentos ni se ofrece para enviar correos; un envío
eliminado no se manda más), y el nombre de una plantilla eliminada queda libre para
crear otra. Lo que ya se generó o se envió con ellos no cambia.

**Cuando una persona pide que se borren sus datos.** Eliminar a una persona desde la
pantalla es siempre una baja lógica: la ficha deja de verse y se puede restaurar, pero
sus datos siguen guardados para los históricos. Si el titular de los datos pide por
escrito que se supriman (derecho de supresión, Ley 25.326, art. 16), la pantalla no
alcanza: la inmobiliaria registra y aprueba el pedido, y el equipo técnico aplica un
procedimiento aparte, con simulación previa, revisión de otra persona y registro en la
auditoría (`operacion-piloto.md`, «Supresión de una persona a pedido del titular»). El
procedimiento no avanza si la persona tiene un contrato vigente, saldo, depósito, llaves
o trabajos abiertos: primero se cierra la relación, o se le responde al titular con el
fundamento legal. Lo que la ley obliga a conservar (por ejemplo, los comprobantes
emitidos) queda con el nombre y el documento que figuran, y el resto se borra o se vacía;
los archivos se destruyen. Una persona suprimida no se puede restaurar. Las copias de
seguridad conservan lo suprimido hasta que vencen, y la respuesta al titular lo informa.

### Cargar un contrato

**Contratos** (`/contracts`) lista los contratos en filas, con el inquilino y el
locador, la propiedad, la vigencia, el próximo ajuste, el alquiler actual y el
estado. La vigencia se ve como una barra que avanza con los meses transcurridos
(«Mes 10 de 24») y avisa cuando el contrato está por vencer («Vence en 34 días»)
o ya terminó. Se busca por inquilino, locador, garante o dirección (sin distinguir acentos ni mayúsculas: «Gomez» encuentra «Gómez») y se filtra por
estado y por tipo de ajuste, y los dos filtros admiten varias opciones a la vez. El
total y las páginas respetan el texto y los filtros.

*Nuevo contrato* abre el formulario
(`/contracts/new`), que pide la propiedad, el tipo
de contrato (alquiler, alquiler temporario o venta), las fechas de inicio y fin,
el monto inicial, las partes con su rol en el contrato, las garantías y el
esquema de ajuste.

**Alta rápida de una persona desde el paso de partes.** Si el locador, el inquilino
o el garante todavía no está cargado, no hace falta salir del formulario: se
escribe su nombre en el buscador del rol y, al final de los resultados (o cuando
no hay ninguno), aparece *+ Nueva persona «texto»*. Abre un diálogo con lo
básico (nombre, apellido, tipo, CUIT, DNI, correo y teléfono; *Más datos*
despliega el resto) y lo escrito en el buscador ya viene puesto. La persona se
crea con el rol del botón desde el que se abrió y se suma a la parte que
corresponde; el paso, las partes y los datos del paso 1 quedan como estaban. Si
otra persona tiene el mismo CUIT o DNI, el diálogo no deja crearla; si tiene el mismo correo o
teléfono, avisa y hay que marcar *Es otra persona: crearla igual*. En los dos casos
ofrece *Usar esta persona*, que elige a la ya existente y le agrega el rol que le
falte sin crear nada nuevo. *Ver ficha* abre en otra pestaña para no perder el formulario.

El ajuste se define por tipo y por periodicidad. Los tipos disponibles son IPC,
ICL, UVA, CCP, porcentaje fijo y personalizado (el escalonado no se ofrece: necesita cargar sus escalones); la periodicidad va de
mensual a anual. Con eso el sistema arma el cronograma de ajustes del contrato.

El último paso del formulario ofrece dos salidas. *Guardar como borrador* deja el
contrato cargado pero sin efecto: un borrador no genera liquidaciones, no se le
calculan ajustes y no cambia el estado de la propiedad. *Guardar y activar* lo
crea directamente activo. Si al activarlo algo no está en regla, el sistema no
guarda nada y muestra en el mismo formulario, en una lista, qué hay que corregir;
se puede corregir y volver a intentar, o guardarlo como borrador y activarlo
después.

La propiedad y las personas se buscan por nombre en el servidor: no hay un tope de cien opciones. La propiedad elegida queda fijada hasta que se la cambia con *Cambiar*, un error de la búsqueda se avisa como tal (no como «sin resultados») y, si hay más resultados que los que entran en la lista, se avisa para que se escriba más. Lo que se cargó se conserva al ir y volver entre pasos y también si se sale a cargar una propiedad o una persona: al volver el asistente lo recupera, con *Empezar de cero* para descartarlo. Los importes se escriben con hasta dos decimales y una garantía con datos pero sin tipo se marca en lugar de descartarse. En un contrato de venta alcanza con una persona (vendedor como locador o comprador como inquilino).

Un contrato en borrador se activa desde su detalle con *Activar contrato*, que
pide confirmación antes de hacer el cambio. Activar es una operación de Admin,
Gerente y Ventas, los mismos roles que pueden cargar un contrato. Si el borrador
ya no se va a usar, *Descartar borrador* (mismos roles, con confirmación) lo pasa a
Archivado: deja de impedir la baja de sus personas y de su propiedad. Para que un
contrato se pueda activar:

- la propiedad tiene que existir y no estar dada de baja;
- tiene que tener locadores cuyos porcentajes de cobro sumen exactamente 100 % en
  cada fecha del contrato y, salvo que sea de venta, al menos un inquilino (un
  garante no reemplaza a ninguno de los dos);
- la fecha de fin tiene que ser posterior a la de inicio;
- si es un alquiler, la propiedad no puede tener otro contrato de alquiler activo
  cuyas fechas se superpongan con las de este. Que uno termine el mismo día en que
  empieza el otro no cuenta como superposición. El aviso indica las fechas del
  contrato que choca y lleva a su ficha;
- si es un alquiler y la operación de alquiler de la propiedad está archivada, hay
  que reactivarla antes.

Si falla más de una condición, el aviso las lista todas juntas y cada una lleva con *Corregir* a la sección de *Editar* que la resuelve (partes, fechas, locadores o la propiedad). Activar un
contrato de alquiler deja la operación de alquiler de la propiedad en
*Alquilado*, en el mismo paso: si la propiedad no tenía operación de alquiler, la
crea; si estaba disponible, reservada o suspendida, la lleva a alquilada
recorriendo los estados permitidos. No hace falta cambiar el estado de la
propiedad a mano. Una vez activo, el contrato entra en la generación mensual de
liquidaciones y en el cálculo de ajustes.

El estado de un contrato no se cambia a *Activo* editándolo: se activa con la
acción de activar, que es la que hace las verificaciones.

En el detalle (`/contracts/[id]`) se ven las partes, las garantías, la línea de
tiempo de ajustes y la comisión pactada. Desde ahí se calcula el próximo ajuste
(Admin, Gerente y Ventas) y se lo aplica, que es una operación de Admin o
Gerente y pide confirmación (muestra de qué alquiler a cuál pasa). La pestaña
*Ajustes* lista cada ajuste con su fecha, su índice, el alquiler anterior y el
nuevo, la variación y su estado (calculado o aplicado); *Ver cálculo* abre el
detalle (meses considerados, rezago y valores de índice usados, con los estimados
marcados) y un ajuste calculado se aplica desde su fila. La proyección del próximo
ajuste es de Admin y Gerente y solo se calcula con el contrato activo. Después de
cada acción la ficha se refresca sin recargarse, y si una lectura falla se avisa y
se puede reintentar.

**Editar un contrato** (*Editar* en el detalle, de Admin, Gerente y Ventas). En un
*borrador* se corrige todo: propiedad, tipo, fechas, alquiler, moneda, ajuste,
notas, inquilino, garantes, locadores y garantías; las fechas nuevas rehacen el
cronograma de ajustes y llevan consigo las cuotas del depósito, y la moneda nueva
la del depósito y la comisión. Cambiar la propiedad no se puede si el borrador ya
tiene reglas de cargos de los servicios de la propiedad actual (quitalas primero)
ni si ya tiene honorarios, cuotas de depósito cobradas o cargos. Con el contrato
*en curso* solo se corrige lo que no mueve liquidaciones ya emitidas: las notas, el
fin pactado, los garantes y las garantías (una garantía de un contrato en curso se
cancela, no se borra). El fin pactado no se puede adelantar antes de hoy, del último
período liquidado ni del último ajuste: para terminar antes se rescinde el contrato.
El alquiler, el inicio, la moneda, el tipo, la propiedad, el inquilino, la referencia externa y la modalidad
de ajuste se cambian por las vías formales: el ajuste, un convenio (la pantalla de
edición enlaza a cargarlo), la prórroga (también tiene su enlace) o la renovación. La prórroga de palabra la
registra solo gerencia desde el vencimiento del contrato. Rescindir es la acción *Rescindir* (solo
gerencia); desde la edición solo se puede archivar. Un contrato cerrado solo admite notas. Con honorarios cargados sobre el contrato
no se cambian el alquiler ni las fechas de un borrador (primero se corrigen los honorarios); si hay liquidaciones en
borrador posteriores al fin nuevo, hay que borrarlas antes de acortarlo. Si dos personas editan el mismo contrato a la vez, o se edita mientras
se lo activa, el sistema atiende primero a una y después a la otra. El depósito se
corrige en su propia sección.

La comisión del contrato es la que después
determina qué se le descuenta al locador en su cuenta corriente, así que conviene
cargarla junto con el contrato. En la misma comisión se puede pactar un honorario
por gestión de reparaciones (un porcentaje): cada reparación a cargo del locador
que se descuenta en su estado de cuenta suma ese honorario. Sin porcentaje no se
cobra.

El documento del contrato se genera desde el mismo detalle, eligiendo una de las
plantillas disponibles, en PDF o en Word, y, si hace falta, la fecha de firma
que va en el texto. Las plantillas se administran aparte y son de Admin y Gerente
(ver «Plantillas de contrato»); para empezar existe una carga de plantillas por
defecto.

Rescindir un contrato es de Admin o Gerente y se hace con el diálogo *Rescindir contrato*
de la ficha: pide la fecha efectiva (hoy por defecto; no puede ser futura ni anterior al
inicio) y el motivo, y antes de confirmar muestra qué pasa con cada liquidación desde el
mes de la rescisión: la del mes se recalcula prorrateada hasta la fecha (si tiene el
alquiler cargado a mano, no se toca); una ya emitida por el mes completo no se toca (si
corresponde devolver días, se registra en el egreso o se anula y se vuelve a emitir); un
borrador de un mes posterior hay que anularlo antes, y mientras exista el botón queda
deshabilitado con el enlace a esa liquidación. Tampoco se puede elegir una fecha anterior
al comienzo del último período emitido. Si una aprobación del mismo mes se cruza con la
rescisión, la rescisión no se hace y pide mirar otra vez la vista previa. La fecha es el fin
de la facturación: queda como fin real, el contrato pasa a *Rescindido* y produce el resumen
de cierre; la ficha muestra la fecha y el motivo. El diálogo pregunta además si las llaves ya
se devolvieron. Si se devolvieron, se carga la fecha de entrega (por defecto la de la
rescisión) y la propiedad queda libre: si el contrato era el último alquiler activo, la
operación de alquiler vuelve a *Disponible* (si queda otro contrato activo, o si alguien ya
había movido la operación a otro estado, no se toca). Si todavía no se devolvieron, el
contrato queda *rescindido, pendiente de entrega*: la propiedad sigue ocupada por él, no se
puede activar otro alquiler sobre ella y sus personas y la propiedad no se pueden eliminar,
hasta que se registre la entrega desde la tarjeta *Vencimiento*. Registrar la entrega de un
rescindido libera la propiedad y no cambia la facturación: si las llaves volvieron después de
la fecha de la rescisión, la pantalla informa los días de ocupación posteriores y un importe
sugerido (el alquiler vigente prorrateado), y Admin o Gerente pueden cargarlo como cargo al
inquilino, con el importe que corresponda y su motivo; el cargo lo toma el egreso del
depósito (si el egreso ya está confirmado, se cobra por fuera). Nunca se cobra solo. Deshacer
esa entrega vuelve a ocupar la propiedad, salvo que entretanto se haya activado otro alquiler.
Un contrato ocupa la propiedad todos los días que se le pueden facturar, incluido el último:
uno cerrado, hasta el día de la entrega de las llaves. Si las llaves volvieron el 30, no se
puede activar otro alquiler que empiece el 30 o antes (esos días se le cobran al inquilino
anterior); desde el día siguiente, sí. Lo mismo entre dos contratos seguidos: si uno termina
el 31/12, el siguiente empieza, como mínimo, el 1/1, y el aviso dice hasta qué día ocupa el
otro y desde cuándo puede empezar este. Un contrato activo sin fin real se sigue liquidando todos
los meses hasta que alguien decide su final (aunque su plazo no haya terminado), así que ocupa la
propiedad sin fin. Para cargar con anticipación al inquilino siguiente, al crear el contrato nuevo
ya activo (o al activarlo) la pantalla avisa «El contrato vigente de esta propiedad termina el ...
y no tiene decidido su final: confirmá que termina ese día para cargar el siguiente», con la fecha
sugerida (su fin pactado, o el día anterior al inicio del nuevo) que se puede cambiar; con la
casilla de confirmación fija ese fin y crea o activa el nuevo en el mismo paso (Admin y Gerente).
Desde el día siguiente el contrato anterior deja de liquidarse. Cuando pasa ese día y ya empezó el
contrato siguiente, el proceso diario lo pasa a *Vencido* (su final ya está decidido) y cierra sus
seguimientos abiertos; si todavía espera el índice de un ajuste de un mes que se le facturó, sigue
*Activo* hasta que el ajuste se calcula. Una prórroga de palabra que terminó sin un contrato
siguiente queda *Activa*, como siempre. Ya vencido no se puede rescindir, y en *Vencimientos* quedan
*Registrar entrega*, que propone su fin real, y *Deshacer la prórroga*, si se cargó por error. Si
las llaves volvieron antes de su fin real, la entrega prorratea el último mes, como la de un
contrato activo; si volvieron después de que empezó el contrato siguiente, se registra en ese fin
real y la fecha real queda guardada como informada. Rescindir un contrato con
el fin real ya decidido propone ese día (no hoy), y no puede dejarlo ocupando la propiedad encima
del contrato siguiente: la pantalla avisa la última fecha posible, con las llaves devueltas. Si ya tiene liquidaciones que cubren días posteriores a esa fecha, la pantalla dice
cuáles: hay que anularlas antes o elegir un fin posterior. Con el
mismo criterio, el cargo por la ocupación posterior no se crea si otro alquiler ya ocupa la
propiedad en esos días.
Un contrato rescindido antes de que la rescisión pidiera la fecha factura hasta el día de su
cierre (aunque tuviera una prórroga de palabra) y puede tener borradores de meses
posteriores: la ficha los avisa con la acción *Anular*, y no se pueden revisar, aprobar ni
enviar. Lo mismo pasa cuando un
contrato activo pasa a vencido con la entrega de la propiedad (ver *Registrar entrega* más abajo).

### Plantillas de contrato

Desde *Configuración*, *Plantillas de contrato* (Admin y Gerente) se crean, editan
y borran las plantillas con las que se genera el documento de un contrato. Una
inmobiliaria nueva ya trae las plantillas predeterminadas (alquiler, alquiler temporario y
compraventa); a una que se registró antes, o a una que eliminó todas las predeterminadas, el
botón *Cargar plantillas predeterminadas* se las agrega (no repite las que ya están). Eliminar
una plantilla pide confirmación: deja de ofrecerse para generar documentos, su nombre queda
libre y los documentos ya generados no cambian (ver *Restaurar algo eliminado*). Una
plantilla es un texto con variables entre llaves dobles, como
`{{contrato.monto}}`. Al lado del cuerpo está el catálogo de variables, con qué es
cada una; un clic en una variable la inserta donde está el cursor. Una variable sin
dato en el contrato queda escrita tal cual (`{{propiedad.catastro}}`) en el
documento: es la señal de que falta cargar ese dato.

**Qué datos hay.** Del contrato: alquiler vigente y alquiler inicial (el del
período original), depósito, fechas de inicio y fin y fecha de firma. Cada importe y
cada fecha tiene también su versión en letras (`contrato.montoEnLetras`,
`contrato.fechaInicioEnLetras`: «primero de julio de dos mil veintiséis»). De la
propiedad: dirección, descripción, nomenclatura catastral, la cuenta de Rentas y la
unidad de Aguas (salen de los servicios e impuestos cargados en la propiedad, con
el número de cuenta). De la inmobiliaria: nombre, CUIT, provincia, matrícula y
domicilio (se cargan en *Configuración*, datos de la inmobiliaria). De cada
persona: nombre, documento (`documento` tal cual y `dniConPuntos`: 6.678.901),
CUIT, teléfono, correo, domicilio, estado civil y nacionalidad.

**Varias personas.** `inquilino.*` es siempre el primer locatario. Para todos están
las listas `inquilinos`, `locadores` (con su porcentaje y capacidad), `garantes` y
`apoderados`, y las variables sueltas `inquilinos.cantidad`, `inquilinos.nombres`
(«A, B y C») y `inquilinos.lista`.

**Condicionales.** El texto entre `{{#si condición}}` y `{{/si}}` sale solo si se
cumple; con `{{#sino}}` se da la alternativa:

```
{{#si contrato.deposito}}El locatario deja un depósito de {{contrato.deposito}}.{{#sino}}El locatario no deja depósito.{{/si}}
{{#si garantes.cantidad > 1}}Los garantes{{#sino}}El garante{{/si}}
```

La condición puede ser una variable (se cumple si tiene valor distinto de vacío, 0 o
`false`), una variable negada (`{{#si no contrato.deposito}}`) o una comparación con un
número o un texto entre comillas (`>`, `>=`, `<`, `<=`, `==`, `!=`).

**Listas.** `{{#cada garantes como g}}…{{/cada}}` repite el texto por cada garante;
adentro, `{{g.nombreCompleto}}`, `{{g.dniConPuntos}}` y el resto de los datos de la
persona, más `{{g.n}}` (número de orden), `{{g.total}}`, `{{g.primero}}` y
`{{g.ultimo}}` (para poner coma o punto al final). Sin `como` el alias es `item`.

```
{{#cada garantes como g}}
Garante {{g.n}}: {{g.nombreCompleto}}, DNI {{g.dniConPuntos}}{{#si g.domicilio}}, con domicilio en {{g.domicilio}}{{/si}}.
{{/cada}}
```

Una etiqueta `{{#…}}` o `{{/…}}` sola en su renglón no deja un renglón vacío. Para
escribir llaves dobles tal cual hay que anteponer una barra invertida:
`\{{texto}}`. Los condicionales se pueden anidar hasta seis niveles.

**Errores.** Si la plantilla está mal formada (un `{{#si}}` sin su `{{/si}}`, una
condición que no se entiende, una lista que no existe), la pantalla lo marca mientras
se escribe, con la línea y la columna, y no deja guardarla.

**Formato del documento.** Cada renglón del texto es un párrafo (justificado); un
renglón que empieza con `# ` es un título centrado y `**texto**` sale en negrita, en
el PDF y en el Word. No hay más formato: tamaños, tablas ni encabezados propios no
están.

### Ver las reglas vigentes y los acuerdos de un contrato

En el detalle del contrato, *Reglas vigentes* muestra lo que rige hoy: modalidad y
período de ajuste, base del ajuste (sobre el alquiler original o sobre el vigente),
rezago del índice, día de vencimiento, quién cobra (se reparte, todo la inmobiliaria
o todo el locador) y los descuentos o el alquiler acordado, si los hay, con la fecha
desde la que rigen y cuántas versiones tuvo, las cuatro convenciones de liquidación
pactadas y, si el contrato lo pacta, qué debe el locador cuando cobra él
directamente (todo lo ajeno, o solo lo de la inmobiliaria si él paga los entes);
sin pactar rige lo que eligió la inmobiliaria en *Caja y cobros*. Se pacta al crear
el contrato o con un convenio de cambio de reglas. Debajo, *Acuerdos* lista los convenios
registrados (renegociación, rebaja, bonificación, cambio de reglas, de reparto o de
cargo) con su vigencia, sus notas y un enlace al documento. Admin y Gerente cargan
un convenio con *Cargar convenio* (tipo, desde cuándo rige, hasta cuándo, documento
y notas; los que cambian reglas llevan solo lo que cambia: lo que se deja en blanco
sigue como estaba), corrigen su fin, su documento y sus notas con *Corregir* y lo
quitan con *Quitar*, que pide confirmación y se rechaza si un convenio posterior
depende de él. Un acuerdo no pisa las reglas
anteriores: crea una versión nueva desde su fecha, y el contrato sigue mostrando la
que corresponde a cada día.

Si un contrato venció el día pactado y nadie lo cerró, sigue activo y se sigue
liquidando hasta que se registre la entrega de la propiedad, se prorrogue o se renueve (no
pasa solo a vencido); la prórroga de palabra se registra con la acción *Prórroga de palabra* de la
tarjeta *Vencimiento* (ver más abajo).

**Registrar entrega o rescindir.** Son dos cierres distintos. *Registrar entrega* (Admin y Gerente) es el cierre
normal cuando el inquilino se fue y devolvió la propiedad: se elige la fecha real de entrega (no puede ser futura ni
anterior al comienzo del último período emitido), esa fecha queda como fin real, el contrato pasa a *Vencido* con su
fecha de cierre y el resumen de cierre, los seguimientos abiertos se cierran como devueltos y la propiedad queda libre.
El último mes se liquida prorrateado hasta la fecha: si ya hay una liquidación en borrador de ese mes, la entrega la
recalcula en el momento; si hay borradores de meses posteriores, hay que borrarlos antes. Si la liquidación del mes
de la entrega ya se emitió por el mes completo, la entrega se registra igual y esa liquidación no se toca: la pantalla
lo avisa y, si corresponde devolver días, se registra el crédito en el egreso del depósito o se anula y se vuelve a
emitir esa liquidación. Si el contrato tiene un depósito por devolver, la pantalla lo recuerda con un enlace al
depósito, donde se hace el egreso. La entrega vale desde un contrato activo y también desde un *Vencido sin
decisión* (el que se importó ya vencido y sigue sin renovación ni cierre); un Vencido que ya tiene su fecha de cierre
no se entrega otra vez. Un *Vencido sin decisión* sigue ocupando la propiedad (el inquilino puede seguir adentro): para
cargar al inquilino siguiente no hace falta ir primero a su ficha. Al crear el contrato nuevo ya activo, o al activarlo,
la pantalla avisa «El contrato anterior de esta propiedad (inquilino ..., vencido el ...) no tiene registrada la
entrega», propone una fecha (su fin pactado o el día anterior al inicio del nuevo, la que sea anterior) que se puede
cambiar, y con la casilla de confirmación registra esa entrega y crea o activa el contrato nuevo en el mismo paso (Admin
y Gerente; Ventas ve el aviso y se lo pide a ellos). Al importar una cartera, un vencido sin fecha de fin ni de entrega
que tiene un contrato posterior en la misma propiedad queda entregado el día anterior a ese contrato (o en su fin
pactado, si es antes), y el resultado de la fila lo informa; uno sin contrato posterior queda sin decisión. Una entrega cargada por error se deshace con *Deshacer la entrega* (Admin y Gerente): el
contrato vuelve exactamente a como estaba (estado, fin real, cronograma de ajustes, seguimiento y propiedad
ocupada); no se puede si ya hay liquidaciones generadas después de la entrega o si otro alquiler ocupa la propiedad.
Una entrega tardía (después del fin pactado) no puede caer en el día en que empieza otro alquiler que ya ocupa la
propiedad, ni después: la pantalla lo avisa, enlaza a ese contrato y ofrece *Registrar la entrega el ... y guardar la
fecha real*, que registra la entrega el día anterior al inicio del otro y deja la fecha real que se cargó como
informada en el historial del contrato (es el caso de datos cargados antes de esta regla).
*Rescindir* es terminar antes de plazo por una decisión de las partes, con su fecha y su motivo, con las mismas reglas del último mes que la entrega (ver más arriba). Una prórroga de palabra
cargada por error se deshace con *Deshacer la prórroga* (solo si no hay liquidaciones más allá del fin anterior);
si esa prórroga había reactivado un contrato vencido, al deshacerla el contrato vuelve a *Vencido* con su fecha de
cierre, la propiedad queda libre y el seguimiento que cerró se reabre. Un contrato que pasó su fin pactado sigue
*Activo* y se sigue liquidando hasta que se registre la entrega, se prorrogue o se renueve. Cuando el contrato ya
está cerrado, el inquilino lo sigue viendo en el portal mientras tenga liquidaciones sin pagar o emitidas en los
últimos 60 días, para ver y pagar el último mes.

### Seguir los vencimientos, prorrogar de palabra y renovar un contrato

**Vencimientos.** El menú *Vencimientos* (`/vencimientos`) lista los contratos que se
acercan a su fin o ya lo pasaron. Todos los días, de madrugada, el sistema abre un
*seguimiento* por cada contrato de alquiler activo al que le faltan 60 días o menos
(los días son configurables en *Valores por defecto*); los contratos que ya vencieron
y siguen activos aparecen también, con el semáforo en *Vencido*, y lo mismo los
contratos marcados como *Vencido* que no tienen renovación ni cierre (por ejemplo, los
importados): desde ahí se regularizan con una prórroga de palabra o una renovación.
El hallazgo *Vencidos sin decisión* de calidad de datos enlaza a su seguimiento. El semáforo se
calcula con el fin efectivo (el fin real si se cargó una prórroga y si no el fin
pactado): *En plazo* (verde), *Por vencer* (amarillo, hasta los días de aviso),
*Urgente* (rojo, hasta los días del umbral rojo, 30 de fábrica) y *Vencido* (el fin
efectivo ya pasó). Se filtra por color, tipo (renovación o devolución) y estado (abierto o cerrado), los tres con varias opciones a la vez, y por *Solo los míos*. Al elegir un color el filtro de estado queda deshabilitado, porque el color solo existe en los seguimientos abiertos.

La pantalla es una agenda. Un resumen arriba cuenta los seguimientos por plazo
(*Vencidos*, *Hoy*, *7 días*, *30 días*, *Después*) y debajo aparecen agrupados en
ese orden: *Ya vencieron*, *Vencen hoy*, *En los próximos 7 días*, *En los próximos
30 días* y *Más adelante*. Cada renglón muestra la fecha de fin, la propiedad y el
inquilino, cuánto falta o hace cuánto venció, el tipo con su semáforo, el avance
de la lista de pasos y el responsable.

**Trabajar un seguimiento.** *Abrir* muestra el seguimiento: el responsable (Admin,
Gerente y Ventas lo asignan; quien no ve la lista de usuarios puede asignárselo a
sí mismo), el tipo y la *lista de pasos*. Un seguimiento nace como *Renovación*; si el
inquilino se va, se pasa a *Devolución* y la lista de pasos cambia (lo ya marcado en los
pasos que se repiten se conserva).

| Renovación | Devolución |
|---|---|
| Visita y estado de la unidad | Visita previa de inspección |
| Precio nuevo acordado | Fecha de entrega acordada |
| Regla de ajuste | Publicar la unidad con anticipación |
| Garantes y fiadores reafirmados | Libre deuda de servicios |
| Honorarios de renovación | Pintura y estado de la unidad |
| Sellos y firma de la adenda | Entrega de llaves |
| | Devolución del depósito |

Cada paso se marca con quién y cuándo. El *Resultado* cierra el seguimiento
(*Renovado*, *Devuelto* o *Prorrogado*); volver a *Pendiente* lo reabre. Un
seguimiento cerrado ya no admite marcar pasos. Los avisos por correo y el panel
también miden con el fin efectivo.

**Prórroga de palabra.** En el detalle del contrato, la tarjeta *Vencimiento* muestra
el fin pactado, el fin efectivo y el seguimiento abierto. *Prórroga de palabra*
(Admin y Gerente, contrato activo o vencido) pide hasta cuándo sigue el inquilino (una fecha
posterior al fin actual) y qué se acordó. El fin pactado no cambia: cambia el fin
real, queda un convenio *Prórroga* con la nota, el cambio se audita, el seguimiento
abierto se cierra como *Prorrogado* y, cuando el nuevo fin se acerque, se abre otro.
Una prórroga puede encadenarse con otra. En un contrato *Vencido* que en la práctica
sigue corriendo, la prórroga lo vuelve a *Activo* (y la propiedad a *Alquilado*), siempre
que el nuevo fin no pise a otro alquiler activo; es el único camino de Vencido a Activo y queda
auditado.

**Renovar.** *Renovar* (Admin y Gerente, contrato activo o vencido) no crea otro contrato:
agrega un *período de renovación* al mismo contrato. El diálogo propone empezar el
día siguiente al fin efectivo y durar 24 meses, con el alquiler de hoy; se cambia el
alquiler nuevo, la regla de ajuste (de fábrica *La misma que hasta ahora*: IPC, ICL,
UVA o porcentaje fijo y cada cuánto), los garantes que reafirman (solo los garantes
cargados en el contrato), los honorarios de renovación pactados (opcional; el diálogo
sugiere el porcentaje de renovación de *Valores por defecto* sobre el alquiler de todos los
meses del período, y se puede cambiar; el cobro se registra en la caja) y la fecha de firma si ya se firmó. Al confirmar, el contrato
queda con el fin del período nuevo (si estaba *Vencido* vuelve a *Activo*), rige el alquiler nuevo desde la fecha de inicio
(el alquiler vigente del contrato se actualiza ese día solo si la renovación ya empezó; una que empieza más adelante
liquida con el alquiler nuevo desde su fecha),
la prórroga de palabra que hubiera queda absorbida y el seguimiento abierto se cierra
como *Renovado*. La tarjeta lista las renovaciones y cada una ofrece *Adenda (PDF)*: la
adenda corta con el período, el alquiler en números y en letras, la regla de ajuste,
los garantes, los honorarios y las firmas. Una renovación no puede empezar antes del
inicio del período en curso ni cuando ya hay reglas desde esa fecha o una posterior.

### Servicios e impuestos de una propiedad

En la ficha de una propiedad (o de un edificio), *Servicios e impuestos* lista las
cuentas de luz, gas, agua, tasas e impuestos con su proveedor, número de cuenta,
importe vigente, día de vencimiento y frecuencia (mensual, bimestral, trimestral o
anual). Quien tiene permiso de gestión comercial (Admin, Gerente y Ventas) puede
agregar un servicio, editarlo y reactivarlo; dar de baja y eliminar es de Admin
y Gerente. *Dar de baja* es una pausa: el servicio deja de ofrecerse en las reglas de los
contratos nuevos, sigue en la lista con la marca *De baja* y se reactiva cuando haga falta.
*Eliminar* (con su confirmación) lo saca de la lista para siempre: no se reactiva ni vuelve
con una importación, pero no se borra, y sus boletas y reglas ya cargadas se conservan.

- **Proveedor**: si es uno de la lista (Aguas Cordobesas, Ecogas, EPEC, Municipalidad
  o Rentas de Córdoba), las boletas se obtienen solas. La cuenta se escribe tal como
  figura en la boleta: el sistema la valida y la guarda con el formato del proveedor
  (si no corresponde, avisa «El número de cuenta no tiene el formato del proveedor
  elegido»). Un proveedor solo se acepta para su tipo de servicio (por ejemplo, Ecogas
  para gas). Con otro proveedor se escribe su nombre y no hay obtención automática.
- En la ficha de una unidad se ven aparte, sin edición, los servicios activos del
  edificio; se cambian desde la ficha del edificio.

Para corregir la cuenta de un servicio que no encuentra sus boletas: *Editar*,
revisar el proveedor y el número y guardar.

### Reglas de impuestos y servicios de un contrato

En el detalle del contrato, *Quién paga cada servicio* dice, servicio por servicio,
quién paga y cómo se reparte (las reglas vigentes y, plegado, el historial de versiones;
*Agregar o cambiar regla* crea una versión nueva desde una fecha, nunca pisa la anterior, y en
un contrato en vigor registra junto el acuerdo de cambio de cargo). Los servicios se
cargan antes en la ficha de la propiedad:

- **Inquilino**: paga directo al ente; no pasa por la inmobiliaria y no aparece en
  su liquidación.
- **Inmobiliaria**: el inquilino le paga el importe a la inmobiliaria y esta paga
  al ente. Sale como un renglón *Servicio* o *Impuesto* de la liquidación del
  inquilino, a nombre del ente, y no cuenta para la comisión.
- **Locador**: el inquilino lo paga junto con el alquiler y todo pasa al
  locador (por cuenta y orden). Sale como renglón a nombre del locador, con la
  leyenda «por cuenta y orden del locador», y tampoco cuenta para la comisión.

El reparto es un porcentaje de la boleta (el que le toca al inquilino), por
consumo (la parte del consumo de la unidad sobre el total de la boleta, por
ejemplo el agua de un edificio) o un importe fijo (nunca más que la boleta). Un
servicio con opción anual (tasa municipal, impuesto inmobiliario) puede cobrarse
mensual o anual. En el plan anual se elige cómo se recupera la boleta: en
cuotas mensuales iguales (lo habitual; de 1 a 12, de fábrica 12) o de una vez en
el mes de la boleta. También se elige a quién va el descuento por pago anual: al
inquilino (se le cobra lo que efectivamente se pagó), o al locador o a la
inmobiliaria (se le cobra el importe sin descuento y la diferencia sale como un
renglón aparte a nombre de ese beneficiario, sin comisión). Y qué pasa si el contrato
termina antes de la última cuota: cobrar lo que queda en la liquidación final (se
suma a la cuota del último mes) o descartar las cuotas restantes.

Quien administra la facturación (Admin, Gerente y Liquidaciones) usa *Agregar o
cambiar regla*: elige el servicio, quién paga, el reparto, el plan y desde qué fecha
rige. Las reglas no se pisan: la nueva rige desde su fecha, la anterior queda en el
historial y los meses anteriores se siguen cobrando como se pactó. En un contrato
que ya está en vigor, el cambio necesita un acuerdo escrito: el editor registra el
acuerdo de cambio de cargo (con el enlace al documento y las notas) y crea la regla
con la misma fecha. En un borrador la regla se crea sin acuerdo. Una regla que ya se
usó en una liquidación no se corrige: se crea una versión nueva.

### Cargar las boletas del mes

**Boletas del mes** (`/boletas`, Admin, Gerente y Liquidaciones). Se elige el mes y la
pantalla muestra primero el avance: cuántas boletas del mes ya están cargadas sobre
el total y cuántas faltan, con una lista por tipo de servicio (expensas,
electricidad, gas, agua, municipal) donde cada servicio figura con su importe y su
vencimiento, o como *Falta*.

Debajo, *Cargar importes* es la planilla: una fila por servicio activo (o por boleta
ya cargada), con la propiedad, el servicio, quién paga según las reglas de los
contratos, la cuota (`MM/AAAA` si no se indica otra), el importe, el vencimiento
(propuesto con el día de vencimiento del servicio), el consumo y el estado (*Sin
cargar*, *Cargada*, *Pagada*).

La carga es como una planilla: se escribe en las celdas, con las flechas y Enter para
moverse, o se pega desde Excel o Sheets a partir de la celda activa (importe,
vencimiento y consumo en ese orden, una fila por servicio). El importe admite coma
decimal (hasta 2 decimales), el vencimiento se escribe `AAAA-MM-DD` o `D/M/AAAA`, y
cada celda con error se marca. *Guardar boletas* envía solo las filas con importe que se
tocaron, en una sola carga masiva: se informa cuántas boletas se guardaron, y las
filas rechazadas quedan listadas con el motivo, con lo escrito intacto para
corregirlas. Cargar dos veces lo mismo no duplica nada.

Lo que le toca al inquilino se calcula al guardar y entra como renglón en su
liquidación. Si la liquidación del mes ya se generó, la boleta entra en la próxima
que se genere (también las cuotas de un plan anual de meses anteriores que todavía
no se cobraron). Una boleta ya incluida en una liquidación no se puede cambiar; si
la liquidación sigue en borrador y se borra, o se quita el renglón, la boleta vuelve
a quedar pendiente. Para marcar una boleta como pagada (quién pagó, cuándo y el
comprobante) se usa `PATCH /service-bills/:id`.

### Consumo por unidad (edificios con una boleta para varias unidades)

Cuando una sola boleta (agua, municipal, rentas) cubre varias unidades de un edificio, o
cuando el servicio tiene reglas por consumo, debajo de la planilla aparece el panel
**Consumo por unidad** de esa fila: una línea por unidad del edificio, con su consumo
(el que dice la boleta; admite coma decimal y hasta 3 decimales), y la suma de las
unidades. Reglas para cargarlo:

- Una unidad vacía o sin contrato se carga con 0: ocupa su parte del reparto pero no
  paga. Una unidad sin cargar no cuenta como 0.
- Si varias unidades se reparten por consumo, hace falta el consumo de todas ellas;
  sin eso no se puede guardar y la unidad que falta queda marcada.
- Si en la columna *Consumo* se escribe el total de la boleta y es mayor a la suma, la
  diferencia (áreas comunes, unidades sin contrato) no se traslada a nadie; si es menor,
  el reparto usa la suma.
- *Ver reparto* muestra, antes de guardar, cuánto le toca a cada unidad con las reglas
  vigentes y cómo se calculó, y avisa si alguna unidad no paga o si no se puede repartir.
  Hace falta haber escrito el importe de la boleta.

Al corregir una boleta ya cargada se conservan su consumo por unidad, el importe sin
descuento y las notas.

### Boletas que se leen solas de un PDF

Además de cargarlas a mano, las boletas se pueden leer de un PDF: el cedulón de la
Municipalidad, el cedulón del Impuesto Inmobiliario de Rentas y la factura o el resumen
de cuenta de Aguas Cordobesas se reconocen y se cargan solos. Los de EPEC y Ecogas se
reconocen pero, hasta ajustar la lectura con una boleta real, quedan siempre para
revisión.

Para que una boleta se cargue sola, el servicio de la propiedad tiene que tener su
proveedor y su número de cuenta (la Unidad de Facturación del agua, el número de
cuenta de Rentas, el objeto o la identificación tributaria de la Municipalidad): se
guardan con el formato del proveedor. El sistema busca el servicio por ese número y,
si la boleta es del mes (o de los tres meses anteriores o siguientes) y los importes y
vencimientos son coherentes, da de alta la boleta como pendiente, con el mismo reparto
al inquilino que una cargada a mano.

Los PDF entran por la pantalla **Boletas recibidas** (o por la API,
`POST /bills-intake/documents`) y por correo: la casilla `boletas+<inmobiliaria>@...`
recibe la factura digital que el proveedor manda por correo y procesa el PDF adjunto.
Mandar dos veces el mismo PDF no duplica nada. Lo que el sistema no puede resolver
queda en revisión con el motivo (no encontró el servicio, la lectura es dudosa, ya
hay una boleta con otro importe, el correo no traía PDF). Una boleta ya cargada con otro
importe nunca se pisa: se corrige en la planilla del mes.

#### Boletas recibidas: subir, revisar, aceptar o rechazar

**Boletas recibidas** (`/boletas/recibidas`) está en el menú junto a *Boletas del mes*.
La ven Admin, Gerente, Liquidaciones y Lectura; suben, aceptan y rechazan Admin, Gerente
y Liquidaciones (los mismos permisos que la carga de boletas). El menú muestra un
número con las boletas en revisión, y *Boletas del mes* avisa lo mismo arriba de la
planilla, con un enlace para revisarlas.

1. **Subir.** Se arrastran uno o varios PDF a la zona punteada o se eligen con *Elegir
   archivos* (solo PDF, hasta 10 MB cada uno). Cada archivo se procesa por separado y
   muestra su resultado: el estado, cuántas boletas se cargaron, si ya estaba cargado
   (*Ya estaba cargado*) o por qué no se pudo subir (*No es un PDF*, *Pesa más de
   10 MB*). La barra indica cuántos archivos se procesaron.
2. **Lista.** A la izquierda de la zona de subida se ven los documentos; al entrar, el
   filtro de estado viene en *Requiere revisión*. Se filtra
   por estado (Recibida, Procesada, Requiere revisión, Rechazada, Duplicada) y por canal (archivo subido, correo, consulta al proveedor), y en los dos se pueden elegir varias opciones. Cada fila muestra el
   proveedor y la cuenta que se leyeron, la confianza de la lectura, el motivo por el
   que quedó en revisión, escrito en palabras (por ejemplo «Ningún servicio cargado tiene
   esa cuenta», «La lectura no es lo bastante confiable para cargarla sola») y las
   boletas que dio de alta, con enlace al documento.
3. **Revisar.** Al abrir un documento el PDF original se abre o se descarga desde el enlace de
   un lado (se guarda cifrado y solo lo abre quien tiene acceso, con su sesión) y, al otro, lo que
   se leyó: proveedor, cuenta, servicio sugerido, avisos de la lectura y cada boleta
   (período, cuota, importe y vencimiento). Los documentos en revisión ofrecen dos
   acciones.
4. **Aceptar…** abre un formulario: se elige el servicio (se busca escribiendo la
   propiedad, el proveedor, el tipo o la cuenta) y se corrigen, si hace falta, el
   período (`AAAA-MM`), la cuota, el importe y el vencimiento. Solo se mandan los datos
   que se cambiaron. Si el documento no trae ninguna boleta legible, período e importe
   son obligatorios; si trae varias (un resumen de cuenta), se aceptan tal como se
   leyeron, sin correcciones. Al aceptar, el documento queda *Procesada* (o *Duplicada*
   si la boleta ya estaba) y la boleta entra como pendiente, con el mismo reparto al
   inquilino que una cargada a mano.
5. **Rechazar…** pide un motivo (hasta 500 caracteres) y deja el documento
   *Rechazada*, sin generar ninguna boleta. El motivo queda a la vista en la lista.

Si alguien resolvió el documento antes, el sistema lo avisa («ya no está en revisión») y
hay que actualizar la pantalla. Un usuario con permiso de lectura ve todo pero no puede
aceptar ni rechazar.

La consulta directa a los sitios de los proveedores está apagada y todavía no tiene
conectores: no se consulta nada. Se prende en *Configuración*, *Valores por defecto*, en la
sección **Obtención automática de boletas**: un interruptor («Consultar a los
proveedores todos los días») y la lista de proveedores del catálogo (Aguas Cordobesas,
Ecogas, EPEC, Municipalidad de Córdoba, Rentas de Córdoba) de los que se consulta; se
guarda con su propio botón y no cambia el resto de los valores. Lo que llega por archivo
o por correo se procesa siempre, con esto prendido o no.

### Cargar los gastos del mes (centro de carga)

**Centro de carga** (`/cargos`, Admin, Gerente y Liquidaciones). Acá se cargan los gastos
que aparecen durante el mes: reparaciones, expensas extraordinarias con la unidad
vacía, devoluciones al inquilino y honorarios por la gestión de una reparación. Cada
gasto se imputa una sola vez.

- *Cargar un gasto* abre el formulario: a cargo de quién va (inquilino, locador o
  inmobiliaria), la clase, el contrato (o la propiedad, si está vacía), la descripción,
  el importe, la fecha, a favor de quién va el dinero (el locador si pagó al proveedor,
  la inmobiliaria si lo adelantó) y, si hace falta, el mes desde el que se imputa y las
  cuotas (una por mes).
- *Carga por planilla* permite escribir o pegar varias filas desde Excel o Sheets. Las
  filas guardadas salen de la planilla y las que fallan quedan, con el motivo, para
  corregirlas.
- Un gasto al inquilino entra como renglón de su próxima liquidación, sin comisión.
  Uno al locador se descuenta en su estado, no en la liquidación del inquilino. Uno
  a la inmobiliaria solo queda registrado.
- Un **crédito al inquilino** (un importe negativo) entra como bonificación en su próxima
  liquidación, fuera de la comparación del alquiler con el contrato. El camino legítimo es la
  clase *Devolución*, que siempre es un crédito. En otra clase es una **nota de crédito**: la carga
  Admin o Gerente, con el motivo del crédito (queda en las notas y en el registro); Liquidaciones
  no puede, y el formulario se lo explica.
- El detalle de cada contrato muestra sus *Cargos pendientes*.

El listado es una planilla con un renglón por gasto: mes, propiedad, concepto con su
clase, a cargo de quién, estado, importe y acciones (*Imputar*, *Ya cobrado*, *Pasar a
gasto*, *Anular* o *Liberar*, según el caso). Se filtra por estado (*Pendiente*,
*Imputado*, *Cobrado por adelantado*, *Anulado*), por a cargo de quién, por clase (en los tres se pueden elegir varias opciones) y por mes, y con *Solo los que piden anticipo*. Al pie figura la cantidad de renglones y el
total por moneda.

**Anticipo.** Si el gasto al inquilino supera el umbral de anticipo de la inmobiliaria
(por defecto, 2 comisiones mensuales del contrato), queda marcado *Pide anticipo* y no
entra solo en la liquidación. Se pide el pago por adelantado y, cuando el inquilino
paga, se marca *Cobrado por adelantado*; o se decide *Imputar en la liquidación* y
entra en la próxima. El umbral se cambia en la configuración de valores por defecto y se puede pactar distinto por contrato (al crearlo o en un convenio): un umbral propio en comisiones mensuales y la comisión con que se mide (la pactada del contrato o el porcentaje por defecto de la inmobiliaria). Rige el pactado a la fecha del gasto.

**Devoluciones.** Una devolución al inquilino (por ejemplo, un arreglo que pagó él) se
carga con su importe y se resta en su liquidación como un descuento a favor del
inquilino, sin tocar la comisión.

**Correcciones.** Un cargo pendiente se corrige o se *Anula*. Si la liquidación que lo
incluye se borra (en borrador), se anula o se quita su renglón, el cargo vuelve a
pendiente solo, igual que las boletas y las correcciones de ajuste que traía, y
entra en la próxima liquidación; queda una fila de auditoría. Un cargo imputado en
una liquidación vigente no se edita ni se anula.

**Gasto a cargo del locador o de la inmobiliaria.** Para un gasto al locador se elige
un locador (los vigentes del contrato o los titulares de la propiedad) o, sin elegir,
es de todos según su porcentaje. Un gasto a cargo de la inmobiliaria queda
registrado como pendiente hasta que se paga: *Registrar como gasto* pide la cuenta de
la inmobiliaria de la que sale el dinero (y, si hace falta, la fecha) y lo cierra como
un Gasto en la caja (ver *Caja de la inmobiliaria*). Se cierra una sola vez y, una
vez cerrado, ya no vuelve a pendiente.

### Cargar los locadores de un contrato y su porcentaje de cobro

El locador es quien alquila y cobra, y es una relación del contrato: una persona
no necesita tener un rol especial para serlo. En *Nuevo contrato*, el paso de
personas pide los locadores: se busca a cada persona y se la agrega; el
sistema reparte el 100 % en partes iguales y cada porcentaje se puede corregir
(mientras se editó alguno, agregar o quitar locadores ya no reparte solo). El
aviso debajo de la lista dice si el reparto suma 100 %. Con otra suma se puede
guardar como borrador, pero no activar: *Guardar y activar* queda deshabilitado
hasta que sumen 100 %.

En el detalle del contrato, la sección **Locadores** muestra, para cada uno, la
persona, el carácter (titular, usufructuario, sublocador, acreedor u otro),
el porcentaje de cobro, quién cobra, la cuenta y la vigencia. Admin, Gerente y
Ventas ven *Editar locadores*, que abre el conjunto completo y lo guarda de una
vez. Mientras se edita, el indicador muestra la suma de los locadores vigentes:
el botón *Guardar locadores* solo se habilita con 100,0000 % exacto en cada fecha
del contrato, y si falta o sobra, el aviso dice cuánto. Para cada locador se elige:

- el porcentaje de cobro, con hasta 4 decimales (se acepta coma);
- **quién cobra**: por defecto el propio locador, o un apoderado que tenga un poder
  de cobro vigente de ese locador (la lista solo ofrece a esos);
- la cuenta de cobro, entre las cuentas del locador;
- la vigencia (desde y hasta). Una cesión se carga cerrando a un locador con
  su fecha de fin y agregando al nuevo con esa misma fecha de inicio.

Si el sistema rechaza el reparto, el aviso lo explica y, cuando las fechas no
cierran, lista los días en que la suma no da 100 %.

**Contratos migrados.** Los contratos que tenían varios titulares se pasaron a
locadores con partes iguales y quedaron marcados *A revisar*: ese reparto es
una suposición. Hay que confirmar los porcentajes reales en *Editar locadores* y
guardar; al cambiar el porcentaje de un locador la marca se baja. Un contrato
que todavía muestra titulares sueltos con la etiqueta *A migrar* se carga
desde *Cargar locadores*, que parte de esos titulares con reparto igual.

La sección **Apoderados** del contrato lista los poderes vigentes que aplican: los
propios del contrato y los generales de cada locador, con sus alcances, el modo
de firma y un enlace a la ficha del poderdante. Se cargan desde la pestaña
*Poderes* de la persona.

### Titulares de una propiedad

En el detalle de la propiedad, la sección **Titulares** registra quién figura
como titular de la propiedad: persona, porcentaje (opcional), título y fechas. Es
informativo: no decide pagos (el reparto del cobro se define en cada contrato) y
no se exige que los porcentajes sumen 100. Si los porcentajes cargados no suman
100 %, aparece un aviso que no impide guardar. Agregar y quitar titulares es de
Admin, Gerente y Ventas; quitar pide confirmación. Quitar un titular no borra el registro: lo
saca de la ficha, de los avisos de porcentaje y de los controles de calidad, y queda anotado quién
lo quitó y cuándo. No se restaura; si hace falta, se vuelve a cargar a la persona como titular.
Si el titular no está cargado, al buscarlo aparece *+ Nueva persona «texto»*: se
crea en un diálogo sobre el de titulares, con el rol *Propietario*, queda elegida
y se sigue cargando el porcentaje y las fechas sin perder nada. El aviso de
duplicados y *Usar esta persona* funcionan igual que en el contrato.

### Ventas, señas y llaves

**Ventas** (`/ventas`) sigue cada operación de venta desde que se capta la propiedad hasta la escritura. La lista se filtra por etapa (varias a la vez), por abiertas o cerradas y por exclusividad. La ven Admin, Gerente, Ventas y Lectura; cargan y mueven las operaciones Admin,
Gerente y Ventas. La escritura no se gestiona en el sistema: se registra como estado final
y fecha.

1. **Abrir la operación.** *Nueva operación de venta* (o *Iniciar venta* en la ficha de la
   propiedad) pide la propiedad, el precio de publicación y si es exclusiva (por ahora la
   inmobiliaria no trabaja con exclusividad: se puede marcar a futuro). Una propiedad tiene una
   sola operación abierta. Se crea sola la lista de documentación de la propiedad.
2. **Partes.** En el detalle, *Editar partes* suma compradores y vendedores. Si hay más de uno de
   un lado, cada uno lleva su parte y el lado suma 100 %.
3. **Reserva.** *Agregar reserva o seña* carga la reserva con su importe, su moneda, quién guarda
   el dinero (la inmobiliaria, el vendedor o el escribano) y su vencimiento (siete días por
   defecto, se cambia en *Valores por defecto*). *Recibir* registra que el dinero entró: si lo guarda
   la inmobiliaria, entra a la caja como movimiento de seña; si lo guarda el vendedor o el escribano,
   solo se anota. Con un comprador y una reserva cargada, *Reservar* pasa la operación a reservada. Una
   reserva vence al día siguiente de su fecha; se puede prorrogar antes de recibir el dinero. Cada
   noche el sistema marca vencidas las reservas pasadas y, si no queda otra reserva o seña, libera
   la operación (vuelve a publicada).
4. **Seña.** Se carga igual que la reserva; al recibirla, *Registrar seña recibida* pasa la operación
   a ese estado.
5. **Documentación.** Se tilda a medida que llega: informes de dominio y de inhibición, certificado
   catastral, libre deuda municipal y de Rentas, título y DNI de los vendedores son obligatorios; el
   libre deuda de expensas, el estado civil y el plano final de obra son opcionales. *Pasar a boleto*
   pide la fecha de firma y exige la obligatoria; si falta alguna, se puede seguir dejando el motivo
   (queda en la auditoría).
6. **Escritura.** *Registrar escritura* pide la fecha (no puede ser futura). Las señas recibidas se
   aplican al precio y la operación se cierra; la propiedad queda libre para otra operación.
7. **Honorario.** Desde la reserva, *Pactar honorario* propone el porcentaje de la inmobiliaria según
   el tipo de inmueble (3 % por parte si es construido, 5 % si es lote) sobre el valor pactado, uno
   para el comprador y otro para el vendedor, y lo crea vinculado a la operación (solo Admin y
   Gerente). Se cobra en **Honorarios**.

**Devolver o retener una seña** (solo Admin y Gerente). El sistema registra, no decide: *Devolver*
anota la devolución al comprador (completa o parcial, nunca más de lo recibido) y, si el dinero lo
guardaba la inmobiliaria, lo saca de la misma cuenta de caja; *Retener* anota la pérdida de la seña
con su motivo y no mueve la caja. Las reglas de la pérdida de la seña y de la devolución en doble
las define la inmobiliaria con su abogado y se arreglan fuera del sistema. Mientras haya dinero
recibido sin devolver ni retener, la operación no se puede volver a publicar ni cancelar.

**Señas pendientes** (solapa de Ventas) lista lo prometido y no cobrado, y el dinero recibido que
todavía no se devolvió ni se aplicó, con el total por moneda y por quién lo guarda, y el aviso
de vencimiento (vencida, vence hoy, vence pronto).

**Llaves.** La ficha de cada propiedad tiene la sección **Llaves**: cada juego (principal, cochera,
baulera) con sus copias, el lugar donde se guarda en la oficina y quién lo tiene hoy. *Registrar
salida* anota a quién se entrega (un integrante del equipo, el titular, el inquilino o un tercero como un
escribano o un plomero), para qué y cuándo debería volver; *Registrar devolución* lo deja de nuevo en
la oficina. *Editar* cambia el nombre, las copias y el lugar donde se guarda; *Dar de baja* (con
confirmación) deja el juego inactivo sin borrarlo y solo se puede si está en la oficina, y *Reactivar* lo
vuelve a habilitar. **Llaves fuera** (`/llaves`) es un tablero con las salidas abiertas, en cuatro columnas
según quién tiene el juego: *Titulares*, *Inquilinos*, *Equipo* y *Terceros*. Cada tarjeta
muestra quién lo tiene, la propiedad y el juego, desde cuándo, para qué y cuándo vuelve, y el botón
*Registrar devolución*; las atrasadas llevan la marca con los días de atraso. Arriba figura cuántos
juegos hay fuera y cuántos atrasados, y *Solo atrasadas* deja a la vista esos. Cargan y mueven Admin, Gerente y Ventas; ven
también Soporte y Lectura.

### Depósito del contrato y liquidación de egreso

En el detalle de cada contrato está la tarjeta **Depósito en garantía**.

1. **Cargar el depósito** (Admin y Gerente). Indicá el importe y la moneda, quién lo guarda (el locador, o la inmobiliaria; si es dinero de un locador que la inmobiliaria guarda, elegí al locador y queda en su custodia), en cuántas cuotas se paga y cómo se devuelve: *pesos actualizados al último alquiler* (solo para depósitos en pesos) o *la misma moneda* (por ejemplo, un depósito en dólares se devuelve en dólares). Completá el plazo de devolución en días corridos desde el egreso y las cuotas de la devolución. Mientras no se cobre ninguna cuota podés cambiar todo; después, el importe, la moneda, las cuotas y quién lo guarda quedan fijos.
2. **Cobrar las cuotas** (Admin, Gerente y Liquidaciones). Cada cuota tiene su botón **Cobrar**, que pide el medio de pago, la cuenta (sin elegir, la de la inmobiliaria en la moneda del depósito), la fecha de cobro (de fábrica, hoy) y una nota; si algo falla, el diálogo muestra el motivo. Si el depósito lo guarda la inmobiliaria, el dinero entra a la caja o, con un locador dueño, a la custodia de ese locador; si lo guarda el locador, solo se anota.
3. **Liquidación de egreso** (botón en la tarjeta, Admin y Gerente; el seguimiento de una devolución en Vencimientos tiene un enlace directo). Elegí la fecha de egreso. El sistema trae lo que el inquilino debe a esa fecha: alquileres sin cobrar, punitorios, servicios sin facturar, cargos y reparaciones pendientes. Destildá lo que no corresponde, corregí los importes y agregá los descuentos a mano (pintura, faltantes, llaves). El alquiler del último mes (del día 1 al día de egreso, con el prorrateo del contrato) aparece solo y lo podés corregir. Abajo ves el total adeudado, el depósito disponible y lo que se devuelve o se cobra. Con **Guardar borrador** podés seguir después; **Confirmar liquidación** pide una confirmación y no se puede deshacer: aplica el depósito como pagos a las liquidaciones abiertas (quedan pagadas, con su recibo y con la cuenta corriente del locador acreditada; las liquidaciones tienen que estar enviadas), devuelve el resto del depósito, imputa los cargos, deja como cargo pendiente lo que el inquilino todavía debe y tilda el paso «Devolución del depósito» del seguimiento. Después descargá el PDF para firmar.

El importe del depósito se carga al crear el contrato y después se cambia solo en esta tarjeta, no en la edición del contrato. Si la inmobiliaria activó la conformidad del locador (Valores por defecto), los descuentos y las reparaciones no se confirman sin ella. Si un renglón está en otra moneda que el depósito, la pantalla pide el tipo de cambio.

### Generar la liquidación del mes

Las liquidaciones del mes se generan solas: todos los días a las 7:30 de
la mañana (después de leer los índices y de aplicar los ajustes del día) el sistema
revisa cada inmobiliaria y, cuando faltan diez días o menos
para el mes siguiente (los días de anticipación de *Valores por defecto*; de
fábrica, el día 20), genera las liquidaciones de ese mes. Si ya existían no las
repite.

El botón hace lo mismo a pedido: **Liquidaciones** (`/liquidaciones`) → *Generar
mes*. Elegido el período, crea las liquidaciones de los contratos que rigen ese
mes, informa cuántas generó, cuántas omitió porque ya existían y cuántos
contratos quedaron fuera por no regir (todavía no empezaron o ya terminaron)
y cuántos primeros meses quedaron sin liquidar porque el contrato los cobra al firmar o
con el mes siguiente. Si algún contrato no se pudo liquidar, el aviso queda en rojo y
lista cada uno (la propiedad, con el enlace al contrato) con el motivo: ese contrato
quedó sin liquidación del mes y hay que revisarlo.
Está disponible para Admin, Gerente y Liquidaciones.

La generación corre en segundo plano: al confirmar el período, la ventana se cierra y
arriba del listado aparece el avance («Generando liquidaciones: 12 de 110 contratos»,
con una barra). Se puede seguir usando el sistema mientras tanto. Al terminar, el aviso
de siempre con el resultado reemplaza al avance y el listado se actualiza solo. Si se
pide el mismo mes otra vez mientras corre, se sigue la misma generación en lugar de
empezar otra. Si el servidor se reinicia a mitad, la generación se retoma sola y lo ya
liquidado no se repite. Si no se pudo completar, el aviso en rojo lo dice: se vuelve a
generar y lo ya creado no se duplica.

Un borrador (o una liquidación en revisión) que no sirve se elimina con *Eliminar*, con su
confirmación (Admin y Gerente): no se borra, pero deja de verse y de contar en cualquier
listado o total, y las boletas, cargos y punitorios que traía vuelven a quedar pendientes
para la próxima. Se puede generar el mes otra vez: se arma con lo que corresponde hoy por contrato, y lo cargado a mano en el borrador eliminado no vuelve. No se recupera. Una
liquidación ya emitida no se elimina: se anula.

Antes de armar el mes, el sistema aplica los ajustes de alquiler que vencen dentro
de él: la liquidación de diciembre que se genera el 20 de noviembre ya lleva el
ajuste del 1 de diciembre, porque su índice (con el rezago del contrato) ya está
publicado. Si falta el índice y no hay estimado (o el pago a cuenta está apagado),
el ajuste queda pendiente y la liquidación sale con el alquiler anterior, marcada
*Ajuste pendiente*: no se puede aprobar hasta aplicar el ajuste. Al generar se
informa cuántas quedaron así. Cuando el ajuste se aplica (desde *Ajustes del mes*,
desde el contrato o solo, en la corrida del día siguiente si ya se publicó el
índice), las liquidaciones del contrato todavía en Borrador o En Revisión se
recalculan solas con el alquiler nuevo: se rehacen los renglones de alquiler y bonificación que
armó el sistema y nadie tocó, y los cargados o editados a mano quedan como estaban. Si el ajuste no
cambia lo que corresponde a ese período (por ejemplo, uno del día 15 con la convención de regir
desde el período siguiente), el borrador no se toca.

**El alquiler del borrador frente al contrato.** En cada borrador, el sistema compara el alquiler y
las bonificaciones que tiene con los que corresponden hoy por contrato para ese período (el
alquiler del mes, en dos tramos si el mes se parte por un ajuste, el primer mes que se cobra con
este y las bonificaciones de las reglas). Cuentan todos los renglones de alquiler, los cargados a
mano como alquiler, ajuste o bonificación y los que salieron del alquiler aunque después se les
haya cambiado el importe o el tipo; se comparan el tipo, el mes, el importe y la moneda, no la
descripción. Qué cuenta, por tipo de renglón:

| Tipo de renglón | Cuenta como | Cuándo no cuenta |
|---|---|---|
| Alquiler | Alquiler | Nunca deja de contar |
| Ajuste, Ajuste retroactivo | Diferencia de alquiler | Cuando lo trae el sistema desde otro lado: la corrección de un ajuste provisorio o la diferencia de un ajuste que llegó tarde |
| Descuento | Bonificación | Cuando lo trae el sistema desde otro lado: un crédito por un ajuste, un crédito del centro de carga (una devolución o una nota de crédito) o la diferencia de una boleta |
| Extra, Punitorio, Impuesto, Servicio, Cargo, Honorario | Cargo ajeno al alquiler | Nunca cuenta |

Un cargo ajeno al alquiler (una llave, una reparación) no cuenta. Si todo coincide no hay nada
que hacer. Si no coincide (un alquiler de más, por ejemplo una *Alquiler diferencia* que alguien
cargó para anticipar un ajuste que después se aplicó; un alquiler de menos; uno con otro importe;
una bonificación distinta), el borrador muestra «El alquiler de este borrador no coincide con el
contrato» con las dos columnas, *Lo que corresponde por contrato* y *Lo que tiene el borrador*,
marcando lo que *Sobra* y lo que *Falta*, el total actual y el que quedaría; en el encabezado y en
el listado lleva *Alquiler distinto del contrato*, y **no se puede aprobar ni enviar**: la
aprobación responde con ese motivo, también en el lote, que dice cuáles no se aprobaron y por qué.
Hay dos salidas, cada una con su confirmación y auditada:

- *Restablecer lo calculado* (Admin, Gerente y Liquidaciones): reemplaza el alquiler y las
  bonificaciones del borrador por lo que corresponde por contrato. Los demás renglones (cargos,
  servicios, punitorios) quedan como están.
- *Confirmar estos importes* (solo Admin y Gerente; quien tiene el rol Liquidaciones ve la
  diferencia y puede restablecer, pero no aceptarla): deja el borrador como está, con un motivo
  obligatorio. Queda anotado
  quién lo confirmó, cuándo y por qué, el borrador se puede aprobar y en el listado lleva *Importes
  confirmados*. La confirmación vale solo para lo que se vio: si después se agrega, edita o quita un
  renglón de alquiler o bonificación, o un ajuste cambia lo que corresponde, deja de valer sola y
  hay que restablecer o confirmar de nuevo. Agregar un cargo suelto no la cambia.

Si la liquidación salió con un **ajuste provisorio** (con un índice estimado) y después el
índice oficial lo corrigió, el borrador tampoco coincide, y el aviso lo explica. Las dos salidas
tienen consecuencias distintas y las dos son válidas: *Restablecer* cobra el importe definitivo
ahora y no habrá diferencia después; *Confirmar* deja el importe que tiene el borrador como la
decisión sobre ese mes. El diálogo de confirmación trae, desmarcada, la casilla *Cobrar la
diferencia con el definitivo (importe) en la próxima liquidación* (o *Acreditar*, si el definitivo es
menor): el importe es exactamente el definitivo menos el provisorio de ese mes. Solo si se marca, esa
diferencia queda pendiente y se cobra en la primera liquidación que se genere después de emitir esta
(si la del mes siguiente ya está generada, en la siguiente a esa); cualquier otra rebaja o recargo
confirmado en el mismo borrador se respeta. Sin marcarla, no queda nada por cobrar. La casilla no
aparece si lo que cambió el alquiler es un convenio.

El sistema lleva esa cuenta mes por mes. Cada corrección cubre los meses desde su ajuste hasta el
ajuste siguiente (o un convenio que cambie el alquiler, también desde el mismo mes); fuera de ellos no
opina. Un ajuste que se aplica tarde no le quita la corrección a un mes que ya estaba aprobado: ese
mes termina cobrando el alquiler del ajuste, en cualquier orden. Para cada mes
cubierto: lo que corresponde hoy por el definitivo menos **lo que correspondía cuando se aprobó** la
liquidación de ese mes menos lo que ya se cobró como diferencia de ese mes. Por eso un mes que salió
con el provisorio se corrige; uno restablecido o editado al definitivo no deja diferencia; y una
bonificación o una rebaja que Admin o Gerente confirmó con su motivo **no vuelve como cargo** al mes
siguiente. Las dos puntas se miden netas de las bonificaciones: con una bonificación del 10 %, la
diferencia que se cobra es la del alquiler menos ese 10 %, igual que el cargo de un ajuste que se
aplicó tarde. Con la convención de no cobrar retroactivamente un ajuste que llegó tarde, un mes que
ya estaba aprobado cuando se aplicó el provisorio tampoco se corrige por ese provisorio: si estaba en
el tramo de un provisorio anterior, sigue en ese tramo. Un convenio cargado después de
aprobar un mes no genera diferencias por esta vía. Anular un cobro no cambia la cuenta: cuenta lo
aprobado, no lo cobrado. Nada se cobra dos veces ni se pierde: si se anula la liquidación que traía
una diferencia, o se quita ese renglón, vuelve a quedar pendiente; si se cancela el cargo de la
diferencia de un mes, ese mes queda saldado (lo decide Admin o Gerente, con motivo, y queda como un
saldo que se puede deshacer: al deshacerlo, el cargo vuelve a quedar pendiente; si el mes ya tenía un
saldo, el sistema pide deshacer ese primero), y si se cobró por adelantado o en el egreso, cuenta como cobrado. Un mes **sin liquidación emitida** en el sistema (por ejemplo,
anterior a la carga del contrato) no genera diferencia: espera a que se emita, o a que Admin o Gerente
la dé por saldada, con un motivo.

Esa cuenta se ve en la ficha del contrato, pestaña *Ajustes*, en **Correcciones de ajustes
provisorios**: cada mes con lo que falta cobrar o acreditar en la próxima liquidación, los que
esperan una liquidación emitida, los que tienen su liquidación anulada después de cobrarse algo por
ellos (con lo cobrado) y los saldados (quién, cuándo y por qué). Admin o Gerente puede tocar *Dar por
saldada* en un mes, escribir el motivo y confirmar: desde entonces ese mes no genera ni consume
diferencia. Un Admin puede *Deshacer el saldo*, también con motivo; el saldo deshecho queda en el
historial del mes (quién lo saldó, quién lo deshizo, cuándo y por qué). Si el contrato **ya no tiene una
próxima liquidación** (terminó, se rescindió o se entregó), la diferencia no queda en silencio: el
aviso lo dice, aparece en la ficha del contrato cerrado, en el diálogo de rescisión y en la
liquidación de egreso, y Admin o Gerente la convierte en un **cargo al inquilino** (*Convertir en un
cargo*, con motivo: lo toma el egreso como cualquier cargo pendiente) o la da por saldada. Los demás
roles ven los meses, pero no deciden sobre ellos.

Los meses cuya liquidación se aprobó **antes de que el sistema guardara lo que correspondía al
aprobar** (los anteriores a este cambio) quedan fuera de esa cuenta: el sistema nunca cobra ni
acredita nada solo por ellos. Si un ajuste los toca, aparecen en la misma pestaña, en **A revisar a
mano**, con lo emitido, el provisorio y el definitivo, lo que el sistema generaba entonces y lo que
correspondería hoy, lo que el mecanismo anterior **probablemente ya cobró por ese mes** (el renglón de
una corrección en la liquidación que la trajo, o el cargo de un ajuste tardío que dice su mes) y una
**diferencia sugerida**, que ya lo descuenta. Lo que podría ser de ese mes sin poder saberlo se
muestra aparte y no se descuenta. Admin o Gerente revisa cada mes y elige *Convertir en un cargo* o
*Dar por saldada* (con un motivo); el mes sale de la lista y queda registrado quién lo decidió,
cuándo y por qué. Si hay algo del mecanismo anterior en ese mes, el diálogo del cargo no trae el
importe: muestra el cálculo (corresponde hoy, se emitió, probablemente ya cobrado, sugerido) y pide
escribirlo. Los meses que no tienen nada que revisar no se listan; los que sugieren 0 porque lo
anterior ya los cubrió aparecen juntos, en **Cubiertos por lo cobrado antes del cambio**, y se
saldan en 0 de a varios con un motivo común. Al aplicar ajustes en *Ajustes del mes* o al generar,
un aviso dice cuántos meses anteriores al cambio quedaron para revisar, con el enlace a cada
contrato; cuando la corrección automática de un provisorio deja meses así, Admin y Gerente reciben
una notificación con el mismo enlace. Mientras queden meses así sin resolver, el diálogo **Generar
mes** dice cuántos son y en cuántos contratos, con el enlace a la pestaña *Ajustes* de cada uno
(generar no los incluye: no se cobran solos) y cuándo se contaron (cada mañana); *Recalcular* los
cuenta en el momento. Admin y Gerente reciben una notificación por día, *Meses para revisar a mano
pendientes*, que abre ese diálogo. Ninguno se cobra por esperar, pero tampoco se cobra nunca si
nadie lo resuelve, y después del egreso ya no hay dónde cobrarlo: conviene resolverlos antes de la
última liquidación del contrato.

**Los cargos del mecanismo anterior van primero.** Un ajuste retroactivo de antes del cambio que
quedó pendiente en el centro de carga (sin mes) lo anula solo Admin o Gerente, con un motivo: la
revisión lo cuenta como «probablemente ya cobrado» en el mes que dice su descripción. Si la
inmobiliaria no lo reconoce, se anula **antes** de resolver ese mes. Si el mes ya se resolvió, el
sistema no deja anularlo (la sugerencia lo había descontado y el mes quedaría corto): primero se
deshace la resolución en la pestaña *Ajustes* (deshacer el saldo, o anular el cargo de la diferencia
de ese mes, que lo vuelve a la lista), después se anula el cargo viejo y se resuelve el mes otra vez. El mes de la entrega que ya se había emitido por el mes entero
se corrige por el mes entero: la entrega registrada después no lo prorratea. Si el contrato ya no tiene una próxima liquidación y su egreso ya se confirmó, el sistema
no crea un cargo nuevo (ni reactiva uno anulado): no habría dónde cobrarlo; si el inquilino lo pagó,
se registra el cobro por fuera y se da por saldado con ese motivo.

Los renglones que trae otro módulo (una boleta, un punitorio, un cargo del centro de carga o una
corrección) no se editan en el borrador: se quitan y se corrigen donde se originaron. En el centro
de carga no se puede cargar a mano un *ajuste retroactivo*: termina como renglón de alquiler, y
solo lo crea el sistema (la diferencia de un ajuste que se aplicó tarde).

Otros casos:

- Si el contrato **cambió de moneda** después de generar el borrador, no se puede aprobar ni
  restablecer: hay que eliminar el borrador y volver a generarlo.
- Si **no se pudo comprobar** el alquiler (por ejemplo, por una regla del contrato que no se puede
  calcular), la fila del listado lo marca *Alquiler sin comprobar* y la liquidación no se aprueba
  hasta corregir el contrato.
- Cambiar los valores por defecto de la inmobiliaria o las reglas de un contrato (vencimiento,
  bonificaciones, prorrateo) cambia lo que corresponde: los borradores ya generados que dejan de
  coincidir quedan bloqueados todos juntos hasta restablecerlos o confirmarlos. Lo mismo pasa con
  borradores cargados por una importación con renglones de alquiler o descuento propios.
- Con la convención **sin retroactivo** de los ajustes tardíos, una liquidación que se aprueba
  justo entre que se aplica un ajuste y que se recalculan los borradores queda con el alquiler
  anterior y sin diferencia: es lo que manda esa convención. Con la convención retroactiva, una
  liquidación que ya salió con el alquiler ajustado no lleva el cargo de la diferencia.
- Si al aplicarse un ajuste falla el recálculo de un borrador, los demás se recalculan igual y la
  diferencia de los meses ya emitidos se cobra igual; el que falló queda anotado para revisarlo.

Una liquidación aprobada ya no admite cambios en sus renglones, y al enviarla se comprueba que
sean los que se aprobaron. Una aprobada antes de que existiera esta comparación se compara con el
contrato al enviarse: si no coincide, no se envía hasta que Admin o Gerente confirme sus importes.
Si los importes no corresponden, se puede anular; el período queda sin liquidación (no se vuelve a
generar, porque cada contrato tiene una sola por mes) y lo que corresponda cobrar de ese mes se
resuelve aparte.

Cada liquidación se arma con las reglas de ese mes y no con las de hoy: el
alquiler es el que regía entonces, vence el día de vencimiento del contrato, y si
el contrato empieza después del día 1 o termina antes del último día del mes (con
entrega registrada), el alquiler de ese mes se prorratea por días y se aclara en la
descripción. Un contrato activo sigue liquidando aunque haya pasado su fin pactado
hasta que se registre la entrega, se prorrogue o se renueve. Las bonificaciones del contrato aparecen como un
descuento.

Cuatro detalles de ese cálculo se pactan con cada inquilino y locador, y por eso
son una regla del contrato (con un valor por defecto de la inmobiliaria):

- **Prorrateo de un mes parcial.** *Días reales del mes* (el día de inicio cuenta),
  *Mes comercial de 30 días* (el día 31 cuenta como 30) o *Mes completo, sin
  prorrateo*.
- **Ajuste a mitad de mes.** Si el alquiler nuevo rige un día 15, puede *regir desde
  el período siguiente* (de fábrica), *regir todo el mes* o *dividir el mes por días*:
  la liquidación muestra entonces dos renglones de alquiler, los días al alquiler
  viejo y los días al nuevo, con el conteo de días del prorrateo.
- **Primer mes con inicio tardío.** Si el contrato empieza después del día de
  vencimiento: *vence el día de inicio* (de fábrica), *se cobra con el mes
  siguiente* (el primer mes no se liquida solo: la liquidación del mes siguiente suma
  su alquiler prorrateado como un renglón aparte) o *se cobra al firmar* (el primer
  mes no se liquida; el sistema lo informa como «sin liquidar» al generar).
- **Descuento de monto fijo en un mes parcial.** *Se prorratea* como el alquiler (de
  fábrica) o *se descuenta completo*; nunca supera el alquiler del mes.
- **Ajuste aplicado después de emitir el mes.** Si un ajuste que ya regía se aplica
  cuando la liquidación de ese mes ya estaba aprobada o enviada: *la diferencia se
  cobra en la próxima liquidación* (de fábrica: queda un cargo *Ajuste retroactivo*
  en el centro de carga, comisionable y a favor del locador, que entra solo en la
  próxima) o *rige desde la próxima, sin diferencia*.

Cuando un ajuste de alquiler se calculó con un índice estimado (REM) y después se
publica el oficial, la primera liquidación posterior suma la diferencia de los meses
ya facturados con el alquiler provisorio como un renglón *Ajuste retroactivo*
(comisionable, a favor del locador); si el estimado se pasó, la diferencia sale como
un descuento a favor del inquilino. Cada corrección se factura una sola vez.

Se eligen al crear el contrato (paso *Precio y ajuste*, que arranca con los valores
por defecto de la inmobiliaria), se corrigen mientras el contrato no tenga acuerdos
y, después, cambian por acuerdo con fecha. Las liquidaciones ya generadas no se
tocan.

El listado es un libro por mes. Cada mes tiene su encabezado con cuatro totales
(*Emitido*, *Cobrado*, *Pendiente* y *Vencido*) por moneda y una barra que muestra qué
parte de lo emitido ya se cobró. Los totales son de todo el mes (aunque el listado
tenga varias páginas) y *Cobrado* incluye los pagos parciales: *Pendiente* y *Vencido*
son lo que falta cobrar. Una liquidación enviada cuyo vencimiento ya pasó cuenta como
vencida aunque todavía no se haya marcado; debajo, un renglón por liquidación con la propiedad y el
inquilino, el vencimiento (y cuándo se cobró o hace cuánto venció), el estado, el
importe y la descarga del PDF. Arriba se filtra por estado (varios a la vez), mes y año, y *Para
atender* lleva directo a las vencidas y a las que están sin aprobar.

Cada liquidación nace en Borrador y recorre En Revisión, Aprobada, Enviada y
Pagada; puede quedar Vencida o Anulada. En el detalle (`/liquidaciones/[id]`) se
ven los conceptos (alquiler, ajuste, extras, descuentos, punitorios) con el subtotal y
el total, los pagos con el saldo pendiente y el seguimiento (generada, enviada al
inquilino, pagada); antes de aprobar se agregan, editan o quitan los conceptos que
hagan falta. *Enviar* pide confirmación y le manda la liquidación por correo al inquilino.

**Pagada no se marca a mano.** No hay un botón para marcarla: una liquidación
queda Pagada sola cuando los cobros registrados cubren el total, con la fecha del
último cobro. Para saldarla, se registra el cobro (ver *Registrar un pago*); si el
dinero se recibió antes en otro sistema, se registra igual el cobro con su fecha
real y la referencia externa.

**Anular una liquidación con cobros.** Una liquidación enviada o vencida con cobros
vigentes no se anula: *Anular* muestra cuáles son esos cobros (fecha, importe y
recibo) y pide anular primero cada uno desde la lista de pagos (*Anular cobro*).
Sin cobros vigentes, *Anular* pide confirmación, libera lo que la liquidación había
tomado (cargos, boletas, punitorios) y queda registrado.

**Acciones en lote.** Aprobar y enviar en lote desde el listado, marcando las
liquidaciones o con *Seleccionar todas* las del mes, es una acción reservada a Admin y
Gerente. Cada botón dice a cuántas de la selección se aplica: *Aprobar* toma los
borradores (pasan por revisión y quedan aprobados en un paso) y las que están en
revisión; *Enviar*, solo las aprobadas; el resto de la selección se omite. Antes de
hacerlo se confirma cuántas son y cuántas se omiten. El resultado dice cuántas
salieron y, de las que no, cuál (con el enlace) y por qué; por ejemplo, un borrador
con un ajuste pendiente no se aprueba.

Cada renglón muestra a quién le corresponde (locador, inmobiliaria o ente o
proveedor) y si es comisionable: la comisión solo corre sobre el alquiler, sus
ajustes y los punitorios, nunca sobre reparaciones, impuestos ni servicios. Cuando
el alquiler usa un ajuste provisional, la liquidación se marca *Provisional* y sale
como *Pago a cuenta*.

Al aprobar la liquidación se le asigna un número, correlativo dentro de la inmobiliaria; no cambia al enviarla.
El PDF de la liquidación (*Descargar liquidación*) se titula siempre «Liquidación», con su número («Liquidación Nº»)
y su estado, nunca «Recibo». Trae el período, los renglones agrupados según a quién corresponden y el total con su
importe en letras. Mientras no hay cobros vigentes dice «A cobrar por cuenta y orden de» los locadores del contrato;
si hay cobros agrega «Cobros registrados» (fecha, medio, importe y número del recibo de cada cobro) y el «Saldo
pendiente», y recién cuando el saldo es cero dice «Cobrado por cuenta y orden de». Un cobro anulado no figura, y una
liquidación cerrada sin cobro lo dice y no menciona ningún cobro. El recibo es el de cada cobro, con su propia
numeración: se imprime desde la fila del cobro.

La liquidación tiene su comprobante en PDF, descargable desde el listado y desde
el detalle. Es el documento que el inquilino ve en su portal. El archivo se baja
con la sesión abierta; si la descarga falla, la pantalla muestra un aviso en lugar
de quedarse callada. Los vencimientos y las fechas de contrato se ven tal como se
cargaron, sin correrse un día.

### Registrar un pago

El pago se registra contra la liquidación, no como un movimiento suelto. En el
detalle de la liquidación, *Registrar pago* pide la fecha (de fábrica, la de hoy en la
hora de Buenos Aires), el monto (propone el saldo exacto, con sus centavos), el medio
(transferencia, efectivo, Mercado Pago o cheque), una referencia y observaciones.
El sistema imputa el monto y recalcula el saldo pendiente; si el pago es parcial,
la liquidación queda con su saldo a la vista. Mientras se envía, el botón queda
bloqueado; si la conexión se corta y se vuelve a enviar el mismo formulario, el
sistema reconoce el reintento y no registra el cobro dos veces.

**Anular un cobro.** Un cobro mal cargado o que no se acreditó (por ejemplo, un cheque
rechazado) se anula desde la lista de pagos de la liquidación con *Anular cobro*, que
pide el motivo. Nada se borra: el cobro queda a la vista, tachado, con la fecha y el
motivo de la anulación, y deja de contar para el saldo. En el mismo paso, la caja
recibe el contramovimiento (con la fecha de hoy, en la misma cuenta), la cuenta
corriente de cada locador se revierte (si su estado de cuenta ya se emitió, la
reversión entra en el próximo) y el recibo queda anulado; si la liquidación estaba
pagada, vuelve a Enviada o a Vencida según su vencimiento. Lo hacen los mismos roles
que registran cobros (Admin, Gerente y Liquidaciones). Solo se anula el último cobro
vigente de la liquidación: el reparto de cada cobro depende de los anteriores, así que para
anular uno anterior se anulan primero los posteriores (en los demás cobros, la pantalla lo
explica). Un cobro con punitorios saca además el renglón de punitorios que agregó, y esos
punitorios vuelven a quedar pendientes; las compensaciones del cobro quedan anuladas.

Si la parte del locador de ese cobro ya se le entregó (salió de su custodia, o la cobró por otra
vía: un estado de cuenta pagado, una transferencia, una entrega o un adelanto), la pantalla
muestra cuánto y a quién antes de confirmar: con *Anular y dejar al locador debiendo*, el locador
queda debiendo ese importe en su próximo estado de cuenta y, si era efectivo en custodia, la
parte entregada la pone la cuenta de la inmobiliaria en la que entró el cobro (o su caja de esa
moneda). No se anula un cobro con un comprobante vigente ni un cobro mientras se está emitiendo un
comprobante sobre él (se vuelve a intentar al terminar). Un comprobante sigue vigente mientras no
esté acreditado por completo: una factura con una nota de crédito por una parte, o una nota de débito
posterior, todavía impide anular el cobro. En ese caso la ventana de *Anular cobro* lista cada
comprobante con lo que falta acreditar y ofrece *Anular comprobante*, que emite la nota de crédito por
lo pendiente (repetirlo no emite otra); con todo acreditado se vuelve a tocar *Anular cobro*. Quien
no factura ve a quién pedírselo.

**Limitación conocida: la aplicación del depósito.** La aplicación del depósito en la liquidación
de egreso no se anula, y como solo se anula el último cobro, mientras exista tampoco se pueden
anular los cobros anteriores de esa liquidación. El recibo de un cobro anulado se
imprime como anulado y no se puede enviar.

**Cerrar sin cobro.** Una liquidación enviada o vencida sin nada que cobrar (total cero, por
ejemplo, con una bonificación del mes completo) no se salda con un cobro: *Cerrar sin cobro* la
deja pagada, sin recibo, marcada como cerrada sin cobro (no cuenta como pago puntual ni tardío) y
queda registrado quién lo hizo. Una aprobada se envía primero. Si aun con total cero le toca algo
a la inmobiliaria (por ejemplo, gastos administrativos fijos), no se cierra: hay que corregir los
renglones o la comisión, o anularla. Un cobro de $ 0 no existe.

**Descuentos mayores que el subtotal.** El total nunca es negativo: si los descuentos superan el
subtotal, el total queda en cero y el excedente se pierde (no pasa al mes siguiente ni se le
devuelve al inquilino). El borrador lo avisa y aprobarla pide confirmarlo; por eso no se aprueba
en lote: se aprueba desde su detalle.

**Reportes y caja.** Un cobro anulado deja de contar en los reportes y en el panel, también en
su mes aunque ya haya cerrado; la caja y la cuenta corriente del locador muestran la reversión
en la fecha de la anulación.

**Quién recibió el cobro.** El mismo formulario pregunta quién recibió el dinero. Sin
elegir, rige el flujo de pago del contrato (*Reglas vigentes*): *Todo al locador* lo
registra como recibido por el locador; *Repartido* y *Todo a la inmobiliaria*, como
recibido por la inmobiliaria. Cómo registrar cada caso:

- **La inmobiliaria cobra todo** (efectivo en la oficina o transferencia): *Recibió:
  la inmobiliaria*. Sin elegir cuenta, el efectivo entra en la caja de la moneda y
  los demás medios en el banco de la moneda (se crean solas la primera vez); también
  se puede elegir una cuenta. La inmobiliaria guarda la parte de cada locador hasta
  pagársela.
- **Efectivo que se guarda para el locador**: además, marcar *Guardar la parte de los
  locadores en custodia*. La parte de cada locador entra en su cuenta de custodia y a
  la caja solo va lo de la inmobiliaria y los entes. Sirve también para la moneda
  extranjera que algunos locadores dejan en la oficina.
- **El locador cobra todo**: *Recibió: el locador*. No entra nada en la caja ni se
  emite recibo de la inmobiliaria; el reparto del cobro deja anotado cuánto le debe
  el locador a la inmobiliaria (comisión, renglones de la inmobiliaria y, por
  defecto, los de entes; el contrato puede pactar otra cosa) y su cuenta corriente
  queda con ese saldo en contra. Cuando el locador paga la comisión, se carga un
  movimiento *Honorario* en la caja.
- **Repartido** (comisión a la inmobiliaria y el resto al locador): se registran dos
  cobros, uno por cada receptor; los saldos de los dos se compensan.
- **El inquilino le transfirió a otro locador** (compensación): se registra el cobro
  como recibido por el locador y después se carga la compensación (ver más abajo).

Cada cobro que recibe la inmobiliaria emite un recibo de cobro con número propio
(una serie distinta de la del recibo de la liquidación, que no cambia), y queda el
botón para imprimirlo. El cobro guarda cuánto le tocó a la inmobiliaria, a los entes
y a cada locador según su porcentaje; en los pagos parciales el reparto es
acumulado, así que los cobros que saldan la liquidación suman exactamente su total.
Una referencia externa (del sistema anterior o del banco) no se puede repetir. Cada
cobro con reparto deja además sus asientos en la cuenta corriente de cada locador
(ver *Cuenta corriente del locador*).

**Pagos** (`/pagos`, con el título *Pagos y deuda*) es el extracto de cobros de un
mes, que se cambia con las flechas (cualquier mes, aunque sea viejo). El resumen de
arriba muestra lo cobrado en el mes, el reparto por medio de pago y *Por cobrar hoy*
(deuda vencida y deuda pendiente, una por moneda: una deuda en dólares no se suma a
una en pesos), con el enlace *Ir a cobranza*. Los cobros anulados se listan tachados
y no suman. Debajo, los cobros se agrupan por día:
cada uno con la propiedad, la liquidación a la que corresponde, el inquilino, la
referencia, el medio y el importe, el total de cada día y el total del mes al pie.
Es una pantalla de consulta; el registro siempre ocurre en la liquidación.

### Caja de la inmobiliaria

**Caja** (`/caja`; la ven Admin, Gerente, Liquidaciones y Lectura) reúne el dinero que
pasa por la inmobiliaria. Arriba figura el saldo por moneda, que separa lo de la
inmobiliaria de lo que guarda en custodia; la custodia suma en el total solo si la
inmobiliaria lo eligió en los valores por defecto. Debajo hay cuatro pestañas: *Libro
de caja*, *Cuentas*, *Custodia* y *Recibos*.

- **Libro de caja**: los movimientos de la inmobiliaria con fecha, concepto, ingresos,
  egresos y, cuando se elige una cuenta, el saldo después de cada movimiento. Se filtra
  por cuenta, categoría (una o varias), contrato y fechas (con filtros de categoría, contrato o fechas
  el saldo fila por fila no se muestra). Al pie están los totales de la página y el
  saldo anterior a esos movimientos. Con una cuenta elegida aparece al costado el
  *Arqueo*: se escribe lo contado y la pantalla lo compara con el saldo del sistema
  (*Coincide*, *Sobran* o *Faltan*); la comparación no se guarda. Los cobros, la
  custodia, las compensaciones y las conversiones se escriben solos. A mano (Admin, Gerente y Liquidaciones) se cargan los pagos a
  entes y proveedores, los honorarios, los gastos, las comisiones del equipo y las
  señas, siempre en una caja o un banco. Los pagos a locadores se registran desde su
  cuenta corriente (*Registrar pago al locador*), que escribe el egreso y descuenta
  su saldo a la vez.
- **Cuentas**: cajas (efectivo), bancos y la custodia de cada locador, cada una en una
  sola moneda (pesos, dólares o euros), con su saldo. Las crean, renombran o desactivan
  Admin y Gerente; una cuenta con saldo no se desactiva.
- **Conversión de moneda**: de una cuenta a otra de distinta moneda, con el tipo de
  cambio escrito a mano. El sistema nunca convierte solo.
- **Recibos**: los recibos de cobro con número, fecha, inquilino, propiedad e importe,
  para reimprimirlos.

**Saldo inicial de una cuenta.** En *Cuentas*, el botón *Saldo inicial* de cada cuenta
activa (Admin y Gerente) carga lo que la cuenta ya tenía al arrancar con el sistema, en
la moneda de la cuenta: el arqueo de una caja, el saldo de un banco o el efectivo que se
guarda en custodia para un locador (en pesos, dólares o euros). Pide el importe, la
fecha de corte (vacía, hoy) y un motivo, que queda en la auditoría. Hay uno por
cuenta: si ya existe, se corrige, y volver a cargar lo mismo no cambia nada. Un importe
negativo (solo en caja o banco) es un descubierto y cero quita el saldo inicial. Lo
cargado aparece en el saldo de la cuenta, en los totales y en el libro como *Saldo
inicial*. Cargarlo en una custodia no toca la cuenta corriente del locador: lo que se
le debe se carga aparte en su *Saldo inicial* del estado de cuenta.

**Custodia.** La sección de custodia muestra el efectivo que la inmobiliaria guarda
para cada locador, por moneda. *Entregar* registra que el locador lo buscó o que se
depositó: todo el saldo o una parte, con la fecha. No se puede entregar más de lo que
hay, y queda una fila de auditoría. La custodia es parte del saldo del locador:
la entrega queda en su cuenta corriente como *Entrega de efectivo*.

**Compensaciones.** Cuando el inquilino de un contrato le transfiere a otro locador de
la inmobiliaria (para no mover efectivo), el cobro se registra como recibido por el
locador y, en el detalle de la liquidación, *Registrar compensación* sobre ese cobro
pide quién recibió, a qué locador del contrato le
correspondía y cuánto (sin importe, su parte en ese cobro). Si quien recibió tiene
efectivo en custodia, la compensación se puede pagar con él: sale de su custodia y
entra en la caja, donde queda para el otro locador. La suma de las compensaciones no
supera el cobro y, por defecto, puede cubrir cualquier locador de la inmobiliaria (se
puede limitar a los del mismo contrato).

**Convenciones de la caja.** En `/configuracion/valores-por-defecto` → *Caja y cobros*
se eligen: qué debe el locador que cobra directamente (todo lo ajeno o solo lo de la
inmobiliaria), cómo se reparte un pago parcial (proporcional o primero la
inmobiliaria), si la custodia suma en el total, la serie de los recibos (única, por
moneda o por cuenta), si se emite recibo cuando cobra el locador y entre quiénes se
admiten compensaciones.

Cuando una liquidación pasa su vencimiento sin pago, el cálculo de punitorios
corre por su cuenta según la configuración de la inmobiliaria. **Morosidad**
(`/delinquency`) muestra la deuda vencida total, los punitorios acumulados y la
deuda repartida en cuatro tramos de antigüedad (1 a 30 días, 31 a 60, 61 a 90 y más
de 90), con el importe y la cantidad de deudores de cada uno; cada deuda cuenta en
el tramo de su vencimiento impago más viejo. Con deudas en más de una moneda hay un
resumen por moneda: una deuda en dólares no se suma a una en pesos. Debajo, *Deudores*
lista a los inquilinos del más atrasado al menos atrasado, con los días de mora, la
propiedad, los punitorios y la deuda en su moneda. *Ir a cobranza* lleva a la gestión de cada caso. La
pantalla es de Admin y Gerente; la condonación de un punitorio, que también es de
Admin y Gerente, se hace desde la liquidación o el contrato (ver «Punitorios»).

#### Punitorios

El punitorio corre cada día sobre el saldo impago (no sobre el total) desde
el día siguiente al vencimiento, descontando los días de gracia, y tiene un tope.
La regla se elige en `/configuracion/valores-por-defecto` → *Punitorios* (la cambia
el Admin) y rige en todos los contratos que no fijan la suya. Los cálculos son:
monto fijo por día, porcentaje diario simple, porcentaje diario compuesto y
*la mayor entre la tasa activa del BNA y un porcentaje diario*: cada día se toma
la mayor entre 2 veces la tasa activa del Banco Nación (la TNA cargada en
*Índices*, dividida por 365) y el piso del 0,3 % diario. Sin tasa cargada rige el
piso, y la pantalla lo avisa. Un contrato puede tener su propia regla: en el
detalle, *Reglas vigentes* → *Cambiar la regla* la registra desde una fecha como
un acuerdo, o vuelve a la de la inmobiliaria.

**Opciones de la regla.** Además del cálculo, la regla (de la inmobiliaria o de un
contrato) fija cómo se aplican estas convenciones; el valor por defecto es el primero:
- *Pago parcial con punitorios*: primero el alquiler (el pago que cobra punitorios tiene
  que cubrir el total) o primero el punitorio (un pago parcial cobra el punitorio y deja el
  resto a cuenta; el punitorio cobrado no devenga punitorio).
- *Redondeo*: una vez sobre el total, o cada día antes de sumar.
- *Base del tope*: el saldo al empezar la mora, o el total original.
- Con la tasa del BNA: *nominal* (TNA dividida por 365) o *efectiva* (TEA convertida a
  diaria compuesta); *días del año* 365 o 360; y qué hacer en los días sin tasa
  cargada: aplicar el piso diario o no devengar esos días (la pantalla los avisa).

Se mantienen estas reglas: rige la regla vigente en la fecha de devengo para toda la
mora; un pago con fecha anterior a lo ya devengado no revierte las filas registradas; y
condonar no frena el devengo futuro sobre el alquiler que sigue impago.

**Cobro en la liquidación siguiente.** Al generar el período siguiente, los
punitorios devengados que no se cobraron ni se condonaron entran como un renglón
*Punitorio* (comisionable, para el locador). Cada punitorio se cobra una sola vez; si
se borra el borrador o se anula la liquidación, vuelven a quedar pendientes.

**Calcular el monto a pagar hoy.** En el detalle de una liquidación enviada o
vencida, *Calcular para pagar hoy* da el saldo más los punitorios devengados a la
fecha elegida, sin guardar nada: es el monto exacto para pasarle al inquilino.
*Registrar el pago con punitorios* agrega el punitorio a la liquidación y registra el
pago; tiene que cubrir el total. El recibo en PDF ya trae el renglón de punitorios.
Un pago común que salda una liquidación vencida deja fijado el devengo hasta esa
fecha, que pasa a la liquidación siguiente.

**Condonar.** En el detalle del contrato, *Punitorios* lista lo devengado; *Condonar*
(uno) o *Condonar todos* piden un motivo obligatorio y quedan auditados. Un punitorio
condonado no entra en la próxima liquidación ni se vuelve a devengar. Lo pueden hacer
Admin y Gerente; uno ya cobrado en una liquidación no se puede condonar.

### Emitir un comprobante

Antes del primer comprobante hay que dejar la facturación configurada en
`/configuracion/fiscal` (Admin, Gerente y Liquidaciones; cada rol ve solo las
pestañas que puede usar):

- **Certificado** (solo Admin). Se sube el certificado de ARCA y su clave en PEM, y
  ahí mismo se elige el ambiente: *Homologación* (pruebas, sin validez fiscal) o
  *Producción* (los comprobantes son reales y fiscalmente válidos). El sistema
  comprueba que la clave corresponda al certificado, que esté vigente y que su CUIT
  sea el del emisor propio, y muestra el vencimiento. Para cambiar de ambiente
  después, *Pasar a producción* (o *Volver a homologación*) pide una confirmación que
  explica la consecuencia y queda registrado quién lo hizo. *Reemplazar certificado*
  abre el formulario para subir el nuevo (por ejemplo, antes de que venza): conserva
  el ambiente que ya tenía (no lo vuelve a preguntar) y el anterior deja de usarse. Un
  certificado para producción tiene que llevar el CUIT de su titular y ser el de un
  emisor activo. Si la pantalla avisa que *no se puede leer la clave privada
  guardada* (certificados cargados antes de esta mejora), hay que volver a subir el
  certificado y su clave: mientras tanto no se puede facturar. El panel de inicio también lo avisa a
  quien ve facturas (con el enlace a la configuración fiscal para el Admin). Si el servidor está en modo simulado, la pantalla lo avisa:
  el cambio de ambiente queda guardado pero no tiene efecto hasta que se desactive.
- **Emisores.** Se dan de alta, propios o delegados, y se verifica su delegación. *Dar
  de baja* pide confirmación; un emisor que ya emitió comprobantes no se puede dar
  de baja, y uno dado de baja se vuelve a dar de alta cargando el mismo CUIT (vuelve con
  sus puntos de venta). La baja no borra al emisor: queda guardado con quién y cuándo.
- **Puntos de venta.** Se sincronizan desde ARCA, se agregan a mano o se dan de baja.
  Cada acción muestra su error si falla. Un punto de venta dado de baja no se usa para
  facturas nuevas, pero lo ya emitido con él conserva su número y se puede anular o
  acreditar (la nota de crédito sale en ese punto). Se recupera cargándolo otra vez a
  mano; *Sincronizar* no lo revive.
- **Eliminar el certificado** (solo Admin) deja de facturar hasta que se suba otro. Queda
  registrado quién lo eliminó y cuándo, pero no se guarda la clave privada: para volver a
  facturar hay que subir el certificado y su clave otra vez.
- **Libro IVA.** Lista los libros IVA Ventas: uno por emisor y por mes (lo que se facturó
  por cuenta de un locador va a su libro y no al de la inmobiliaria), generado solo el
  primer día del mes siguiente. *Generar libro* arma el de un mes y cada generación
  guarda una **versión nueva** (la anterior se conserva); *Descargar* baja el archivo
  de Excel de esa versión (se guarda cifrado y solo lo abren Admin, Gerente y Liquidaciones). El aviso
  del libro generado lleva a esta pantalla. El libro lista a quién se le vendió, convierte los importes
  a pesos con la cotización de cada comprobante y las notas de crédito restan. Un libro
  de pruebas (simulado u homologación) lo dice en la lista y en la hoja, y los libros
  generados antes del cambio de emisores y ambientes figuran *Anterior al cambio* y no se
  presentan. Los comprobantes externos aparecen con "(externo)" en la razón social. El Admin puede
  *Marcar presentado* un libro: desde entonces el proceso automático no lo regenera y
  generar otro a mano pide una confirmación aparte, que queda registrada. El aviso
  mensual que llega a Admin y Gerente lleva a esta pantalla.

**Facturación** (`/invoices`; la ven Admin, Gerente, Liquidaciones, Ventas, Soporte
y Lectura; Marketing no la tiene en el menú) lista los comprobantes emitidos en una
tabla: comprobante (tipo y número), emisión, receptor con su CUIT, CAE con su
vencimiento, importe y estado en ARCA, con el total de la página al pie y un filtro por tipo que admite varios a la vez. Un aviso arriba indica si se opera contra *Homologación* o en *modo
simulado*. *Pendientes por cuenta del locador* abre los cobros que todavía no tienen
su factura.

Con la configuración lista, *Nueva factura* abre el asistente (`/invoices/new`),
que va por cuatro pasos:

1. **Emisor.** El emisor, su punto de venta (los bloqueados no se ofrecen), el tipo de
   comprobante (factura, nota de débito o de crédito, de la letra que le corresponde
   al emisor: A y B si es responsable inscripto, C si es monotributista o exento), el
   concepto y la fecha. ARCA acepta fechas a no más de 5 días de hoy con productos y
   10 con servicios.
2. **Receptor.** Tipo y número de documento (el CUIT se puede consultar en el padrón
   de ARCA y trae la razón social, el domicilio y la condición), razón social y
   condición frente al IVA. Una factura A pide CUIT y un receptor responsable
   inscripto o monotributista.
3. **Ítems.** Descripción, cantidad, precio neto y alícuota de cada renglón; el
   sistema calcula neto, IVA y total en pesos y centavos exactos. *No gravado* y
   *Exento* van a sus propios importes, y una factura C no discrimina IVA. La moneda
   puede ser pesos o dólares (con la cotización).
4. **Avanzado.** Fechas del servicio y vencimiento de pago, período asociado,
   tributos y datos opcionales de ARCA. Una nota de débito o de crédito pide acá el
   comprobante al que corresponde (tipo, punto de venta y número).

*Previsualizar* muestra el número que va a asignar ARCA y el total; *Emitir* devuelve
el CAE con su vencimiento. El botón se bloquea mientras emite y un reintento con la
misma operación no emite otro comprobante: si la respuesta se perdió, el sistema
devuelve el que ya se emitió. Si ARCA no contesta (*ARCA no contestó, no se sabe si autorizó*), volvé a tocar *Emitir*:
antes de emitir de nuevo, el sistema consulta a ARCA si ya había autorizado ese número y, si es
así, lo guarda; un número solo se da por libre después de dos consultas sin resultado separadas
por unos minutos. Esto evita duplicar comprobantes, pero no garantiza que todo se resuelva solo:
si el comprobante queda *autorizado por ARCA, sin guardar* o *en curso* por un rato largo,
aparece en *Configuración fiscal > Emisiones sin resolver* (solo Admin), con su motivo y el botón
*Reintentar la conciliación*; si la causa es un dato (por ejemplo un cobro que ya no existe),
hay que corregirlo o registrar el comprobante a mano, porque ARCA ya lo autorizó. Una emisión **autorizada sin guardar** no frena la serie: la numeración respeta su número y se
puede seguir emitiendo; si no se puede guardar porque falta algo a lo que apuntaba (un cobro, una
liquidación o una cuota de honorarios borrados), el Admin usa *Guardar sin la referencia*, con un motivo
que queda registrado junto con lo que se perdió. El aviso a los administradores sale una vez por emisión
y, como mucho, un resumen por día. Una emisión **simulada** sin resolver nunca traba nada: el Admin puede
cerrarla con *Cerrar (simulado)* y un motivo. Mientras haya emisiones sin resolver del ambiente que se
abandona no se puede cambiar el ambiente ni quitar el certificado.
Si aparece *la numeración de ARCA no coincide con la del sistema*, el punto de venta se usó por
fuera: un Admin entra a *Configuración fiscal > Emisiones sin resolver > Sincronizar la
numeración con ARCA*, elige el emisor, el punto de venta y el tipo y confirma. El sistema
recupera lo que coincide con una emisión propia y registra el resto como comprobantes
**externos**: solo con los datos que devuelve ARCA (el receptor figura *Sin dato*), sin cobros
ni cuenta corriente, marcados *Externo* en el listado y en el Libro IVA. Un externo no se imprime,
no admite nota de crédito ni anulación desde el sistema y no cuenta como facturación emitida por la
plataforma en el panel ni en los informes. Si el cobro de una factura se anuló mientras ARCA la
autorizaba, la factura se guarda marcada *Requiere nota de crédito*. La fecha de un comprobante no
puede ser anterior a la del último de su serie. Cada pasada recorre
hasta 50 números; si quedan más, se repite. La emisión real (producción) solo está habilitada
cuando el servidor lo permite, después de verificar la facturación en homologación; antes,
pasar un certificado a producción responde que todavía no está habilitada.
Cada comprobante guarda a qué ambiente pertenece (simulado, homologación o producción) y
los datos del emisor tal como estaban al emitirlo: el PDF no cambia si después se edita
el emisor, y lo emitido en pruebas lleva siempre la marca de prueba. El CUIT de un emisor
con comprobantes no se cambia: se da de alta otro emisor. El PDF se descarga desde el
listado o desde el detalle.

La anulación se hace por nota de crédito, no borrando el comprobante: desde el
detalle de un comprobante, *Emitir nota de crédito* (`/invoices/[id]/nc`) abre el
formulario contra el original, con el importe que todavía se puede acreditar (el total
menos las notas de crédito anteriores); un comprobante ya acreditado por completo no
ofrece otra nota. La nota tiene que ser sobre un comprobante emitido por el sistema (con el mismo
emisor y ambiente), va al mismo receptor y con la misma letra, y no puede superar lo que
queda por acreditar ni en total ni en cada alícuota, aunque se emitan dos a la vez desde
puntos de venta distintos; la vista previa avisa lo mismo antes de emitir. *Anular* acredita lo que
todavía no se acreditó (también una nota de débito, con la nota de crédito de su letra): si ya hay
notas parciales, la nota de la anulación lleva el saldo, y repetir *Anular* devuelve la misma nota. Emitir y anular son operaciones de Admin, Gerente y Liquidaciones;
el resto de los roles tiene lectura. Quien no tiene permiso para una pantalla ve un
aviso y no la pantalla rota.

### Cuenta corriente del locador

**Locadores** (`/locadores`; la ven Admin, Gerente, Liquidaciones y Lectura) tiene dos
partes. A la izquierda, la lista de locadores con su saldo por moneda (si la
inmobiliaria le debe o él le debe), cuánto falta pagarle y su último estado emitido,
y el total que falta pagar arriba. Se busca por nombre o apellido (tampoco distingue acentos ni mayúsculas), se filtra por moneda y se ordena por nombre, por saldo o por lo que falta pagarles. Un locador sin
movimientos ni saldo igual figura, con saldo cero, y también en las otras monedas;
uno dado de baja solo figura mientras tenga saldo o movimientos. Al elegir uno, a la derecha se ve su cuenta
corriente sin salir de la pantalla: el saldo actual, el efectivo en custodia y el
saldo inicial del período, y los movimientos de una moneda, del más viejo al más
nuevo, con las columnas Debe, Haber y Saldo y el estado de cuenta en el que quedó
cada uno (o *Sin emitir*). Se filtra por fechas; el saldo anterior a la fecha *Desde*
abre la lista. *Abrir en página completa* muestra la misma cuenta sola, y desde ahí
o desde el panel se usan *Saldo inicial* y *Registrar pago al locador*.

**Cómo se lee el saldo.** Positivo: la inmobiliaria le debe al locador. Negativo: el
locador le debe a la inmobiliaria. Los movimientos se escriben solos:

- Un cobro que recibe la inmobiliaria suma la parte del locador de cada concepto
  (alquiler, punitorios, impuestos y servicios que le corresponden) y resta la
  comisión y los gastos administrativos. Con dos locadores al 50 %, un alquiler de
  100000 y comisión del 7 %, cada uno queda con +50000 −3500 = 46500 a favor.
- Si el efectivo queda en custodia, es lo mismo: es dinero del locador que
  guarda la oficina, y la pantalla muestra cuánto del saldo está en custodia.
- Si el inquilino le pagó al locador, se ven los mismos conceptos y, además,
  *Cobrado directamente* por lo que ya tiene en mano: el saldo queda en lo que le
  debe a la inmobiliaria (en el ejemplo, −3500, la comisión).
- Una compensación resta a quien cobró y suma al locador al que le correspondía.
- Una boleta que el inquilino paga con el alquiler para el locador y que pagó la
  inmobiliaria resta como *Pago a ente*.
- Los gastos al locador del centro de carga restan al generar su estado de cuenta.

**Saldo inicial.** Cada locador arranca con un saldo inicial por moneda (el del último
acumulador). *Saldo inicial* lo carga o lo corrige: pide la moneda, el importe
(negativo si el locador le debe a la inmobiliaria), la fecha y un motivo, y queda
en la auditoría con el antes y el después. Es una operación de Admin y Gerente. Un
saldo inicial que ya está en un estado emitido no se corrige: hay que anular el
estado primero.

**Pagar al locador.** *Pagar al locador* (Admin, Gerente y Liquidaciones) registra
una transferencia o una entrega de efectivo desde una caja o un banco de la
inmobiliaria: sale de la cuenta como *Pago a locador* y resta de su saldo, en una
sola operación. Puede dejar el saldo negativo (un adelanto). El efectivo que está en
custodia no se paga desde acá: se entrega desde la caja (*Custodia* →
*Entregar*), y también resta del saldo.

### Estado de cuenta mensual

**Estados de cuenta** (`/estados-de-cuenta`) reemplaza a los acumuladores: un estado
por locador, mes y moneda, con todas sus unidades y el saldo que viene del mes
anterior.
La lista se filtra por mes, por estado (varios a la vez) y por moneda.

- *Generar estados del mes* (Admin, Gerente y Liquidaciones) arma un borrador para cada
  locador con movimientos o con saldo; volver a generar recalcula los borradores. Al
  generar se descuentan los gastos al locador del centro de carga de ese mes (o
  hasta ese mes): cada uno queda *Imputado* en el estado.
- El detalle muestra el saldo anterior, el saldo inicial (si lo hay), los
  créditos, los descuentos, los pagos (transferencias, entregas y lo que
  cobró directamente) y el saldo al cierre, con los movimientos agrupados por
  unidad.
- *Emitir* cierra el mes: los movimientos quedan fijos en ese estado y el mes
  siguiente arranca de su saldo al cierre. Un estado emitido no se vuelve a generar.
- *Descargar PDF* baja el estado para imprimirlo o compartirlo a mano.
- *Enviar* (Admin, Gerente y Liquidaciones), en un estado emitido, se lo manda al
  locador por correo o por WhatsApp con el PDF adjunto (ver «Enviar recibos y
  estados de cuenta»). Pasa a *Enviado* recién cuando el mensaje sale.
- *Anular* (Admin y Gerente) pide un motivo y libera los movimientos, que vuelven a
  entrar en el próximo estado que se genere. Solo se anula el último emitido de cada
  locador y moneda. Los gastos que ya se descontaron siguen en la cuenta corriente.

Si un estado no cuadra, lo primero a revisar es la comisión del contrato y el saldo
inicial del locador.

### Facturar por cuenta del locador

El alquiler lo factura el locador, no la inmobiliaria: la inmobiliaria emite la
factura por su cuenta, con la delegación que el locador le dio en ARCA. Los
honorarios y comisiones de la inmobiliaria se siguen facturando con su emisor propio.

**Configurar la delegación** (Admin y Gerente), en la ficha del locador
(`/locadores/…`, solapa *Facturación*):

1. En ARCA, el locador delega en la inmobiliaria el servicio de facturación
   electrónica (WSFE) y habilita un punto de venta para ella.
2. En la solapa, *Crear emisor delegado*: toma el CUIT y la condición frente al IVA
   de la persona (hay que cargarlos antes en su ficha; un consumidor final no puede
   facturar).
3. *Verificar delegación* confirma en ARCA que quedó activa y *Traer puntos de
   venta* los carga. Sin un punto de venta no se puede emitir.
4. Definir qué se factura (solo el alquiler, alquiler y punitorios, o todo lo que
   es del locador), cuándo (a pedido, al registrar cada cobro o al emitir el
   estado de cuenta) y el IVA incluido. Lo que no se define sale de los valores
   de la inmobiliaria (*Configuración → Valores por defecto → Facturación por cuenta
   del locador*). De fábrica: solo el alquiler, a pedido y sin IVA discriminado.
   Estos criterios los define el contador: confirmarlos antes de activar la
   facturación automática.

**Facturar** (Admin, Gerente y Liquidaciones):

- Desde un cobro (*Pagos*, botón *Facturación*) o desde un estado de cuenta emitido,
  *Facturar por cuenta del locador* emite una factura por contrato, al inquilino, por
  la parte del locador. El tipo (A, B o C) sale de la condición del locador y la del
  inquilino. Repetir la acción no emite otra factura.
- Con la facturación automática (al pagar o al emitir el estado), el sistema pone en
  cola lo nuevo y lo emite cada 30 minutos; solo factura lo posterior a la
  activación. Con una de las dos vías automáticas, la otra no factura a mano.
- Si ARCA falla, el cobro y el estado quedan como estaban y la factura queda en
  *Facturas → Pendientes por cuenta del locador*, con el motivo. La lista se filtra por estado, con varias opciones a la vez (sin elegir ninguna, las pendientes y las fallidas). *Emitir pendientes* reintenta todo.
- Al anular un estado de cuenta, sus facturas quedan en cola para la nota de
  crédito, que se emite sola o con *Emitir pendientes*. Un alquiler en dólares todavía
  no se factura.

### Enviar recibos y estados de cuenta

Un recibo de cobro (en *Caja → Recibos*) y un estado de cuenta emitido (en su
detalle) tienen el botón **Enviar**, que abre una ventana con *Enviar por correo* y
*Enviar por WhatsApp*. El recibo va al inquilino del contrato (o a quien pagó, si
es una cuota de honorarios) y el estado de cuenta, al locador. El PDF va adjunto.

El sistema no lo manda en el momento: lo pone en la bandeja de salida y lo
despacha en el minuto siguiente. La ventana muestra el *Último envío* con su estado
y el motivo, y la lista de *Mensajes de este documento* (con *Ver en la bandeja de
salida*):

| Estado | Qué significa |
|---|---|
| Pendiente | Todavía no salió. El motivo dice por qué: el envío de mensajes está apagado en este ambiente, falta configurar el servicio de correo o de WhatsApp, o es fuera del horario permitido (sale a la mañana siguiente). |
| Enviado | El servicio de correo o de WhatsApp lo aceptó. |
| Entregado / Leído | Llegó (y, en WhatsApp, se leyó). |
| Bloqueado | No se manda: la persona pidió la baja, no dio el alta de WhatsApp o, en un ambiente de prueba, su dirección no está en la lista permitida. |
| Fallido | El servicio lo rechazó o se agotaron los reintentos. La gerencia recibe un aviso. |
| Cancelado | Alguien lo canceló antes de que saliera. |

Pedir el envío dos veces por el mismo canal no lo manda dos veces: muestra el
mismo mensaje. Si la persona no tiene correo o celular cargado, el sistema avisa y no encola
nada: corregí la ficha y volvé a intentar. Por WhatsApp solo sale si la persona dio
el alta (ver «Consentimiento de mensajes»).

La liquidación del mes le llega al inquilino por correo cuando pasa a *Enviada*,
también por la bandeja de salida.

### Mensajería: bandeja de salida

*Mensajería* (`/mensajeria`, todos los roles salvo Marketing) lista los mensajes de
la inmobiliaria, del más nuevo al más viejo, con la persona, la dirección, el canal, qué se mandó, el estado y el motivo.
Se filtra por estado y canal, con varias opciones en cada uno; desde la ficha de una persona, *Ver mensajes* abre la
bandeja filtrada por ella. Admin y Gerente pueden reintentar uno fallido,
bloqueado o cancelado (se revisan otra vez el modo, el consentimiento y el horario)
y cancelar uno pendiente o bloqueado. Un mensaje con un enlace de un solo uso
(una invitación) no se reintenta: se reenvía la invitación.

### Consentimiento de mensajes

La ficha de cada persona tiene la tarjeta **Consentimiento de mensajes**, con el
estado de cada canal (correo y WhatsApp): *Alta*, *Baja* o *Sin registrar*, de dónde
salió, la fecha, la nota y la dirección a la que aplica.

- **WhatsApp necesita un alta.** Antes del primer mensaje registrá el alta con
  *Registrar alta*, con una nota de dónde quedó (por ejemplo, «firmó la cláusula del
  contrato» o «lo pidió por escrito el 3/11»). Sin alta, los mensajes por WhatsApp
  quedan bloqueados.
- **El correo con documentos del contrato** sale mientras la persona no pida la baja.
- **La baja se respeta siempre.** Si la persona lo pide, tocá *Registrar baja*.
  También queda registrada sola cuando responde BAJA o STOP a un WhatsApp, o cuando
  marca un correo como spam; en ese caso la gerencia recibe un aviso.
- Cada cambio queda en el historial con quién lo cargó: es la prueba de cuándo la
  persona dio o retiró su consentimiento.

Registran el consentimiento Admin, Gerente, Ventas y Liquidaciones.

### Cobranza

*Cobranza* (`/cobranza`, Admin, Gerente, Liquidaciones y Lectura) sigue los
contratos con alquileres vencidos impagos. Viene apagada: se prende en
*Configuración → Valores por defecto → Cobranza* con *Activar la cobranza
escalonada*. Ahí también se elige cuántos recordatorios se mandan (de 1 a 3), el
primero a los 5 días del vencimiento y los siguientes cada 5, y el plazo de la
carta documento (10 días corridos).

Cuando está prendida, todos los días a las 10 el sistema abre un caso por
contrato con alquileres vencidos con saldo y sigue este camino:

1. **Recordatorio.** A los 5 días del vencimiento sale un aviso amable; cada 5 días
   uno más firme (hasta tres); después se repite el tercero cada 5 días hasta que el caso pasa a prejudicial (se puede apagar en *Valores por defecto*). Salen por WhatsApp si el inquilino dio el alta y por
   correo si no pidió la baja, con el importe exacto de ese día (saldo más
   punitorios) y el período adeudado. Se ven en *Mensajería* y en la línea de
   tiempo del caso, con su estado (entregado, bloqueado, etc.). Con el envío apagado
   en el ambiente quedan encolados y no sale ninguno.
2. **Prejudicial.** Al vencer el alquiler siguiente sin pagarse, el caso pasa a
   *Prejudicial* y el sistema prepara el borrador de la carta documento y avisa a
   la gerencia. No la manda.
3. **Con el abogado y judicial.** Pasados los 10 días corridos desde que se mandó la
   carta, el sistema avisa y sugiere derivar. Derivar y pasar a la vía judicial los
   decide una persona (Admin y Gerente).

La pantalla es una cola ordenada con la mora más vieja primero. Cada caso muestra la
propiedad y el inquilino, quién lo lleva, la etapa con su avance, los días de mora,
lo que se debe hoy con el saldo vencido y la próxima gestión (por ejemplo «Mandar un
recordatorio», «Esperar el pago prometido», «Confirmar el envío de la carta» o
«Pedir novedades al abogado»), con su fecha cuando está programada; *Abrir* lleva al
caso. Arriba figura la cantidad de casos y el total que se debe hoy. Se filtra por una o varias etapas (sin elegir ninguna, los casos abiertos), por mora mínima y por responsable (*Mis casos*). Si la cobranza está apagada,
un aviso lo dice y enlaza a *Valores por defecto* y a Morosidad. El detalle del
contrato muestra su caso abierto.

En el detalle de un caso (Admin, Gerente y Liquidaciones):

- **Agregar una nota** y asignarte el caso o quitar el responsable.
- **Registrar un acuerdo de pago** con la fecha prometida: los avisos se pausan hasta
  esa fecha y, si sigue la deuda, retoman al día siguiente.
- **Carta documento (borrador).** Revisá los datos, corregilos con *Editar el
  borrador* (destinatario, domicilio, períodos, importe, plazo y un texto
  adicional) y abrí el PDF, que lleva la marca de borrador. Imprimila, hacela
  revisar por un profesional si hace falta y mandala en papel por correo
  certificado; recién después tocá *Confirmar que se envió* con la fecha de envío
  (y la pieza de correo). Desde esa fecha corre el plazo.
- **Derivar a un abogado** y Pasar a la vía judicial (solo Admin y Gerente), cada
  uno con una nota, y Cerrar el caso con un motivo (por ejemplo, un arreglo fuera
  del sistema).

Un pago total cierra el caso solo en la pasada siguiente; un pago parcial lo
deja abierto y queda anotado. Si nadie tiene un correo o un WhatsApp con alta, el aviso
queda registrado «sin medio de contacto» y la gerencia recibe una notificación: hay
que avisar por otra vía y, si hace falta, registrar el alta del canal en la ficha de la
persona. Un caso cerrado no admite más acciones; una mora nueva abre otro.

### Bandeja de consultas

**Bandeja de consultas** (`/bandeja`, Admin, Gerente, Ventas, Marketing y Soporte) junta
lo que escriben los clientes: WhatsApp, correos a la casilla de consultas, el
formulario del micrositio y las llamadas que alguien anota. El número del menú son los
mensajes sin leer propios o sin responsable; se pone rojo si hay consultas con el plazo
vencido.

- **La lista** muestra cada consulta con el canal, quién escribió, el último mensaje, el
  estado, el responsable y el plazo de primera respuesta con una cuenta regresiva
  (15 minutos por defecto). Se filtra por estado (por defecto, *Abiertas*, que reemplaza a los estados sueltos), canal y responsable (*Mis consultas*, *Sin responsable*), con varias opciones en cada uno, y por *Plazo vencido*, y se busca por
  nombre, dirección o asunto.
- **El hilo** (a la derecha, o en pantalla completa en el celular) muestra los mensajes
  del cliente y las respuestas con su estado de entrega; la autorrespuesta lleva su
  etiqueta. Debajo, el cuadro para responder dice por dónde sale (WhatsApp o correo) y
  ofrece las respuestas rápidas, que completan el nombre de pila.
- **Responsable y estado.** Admin y Gerente eligen a quién asignar; el resto puede
  *Tomar* la consulta. Quien contesta una consulta sin responsable se la queda. El
  estado pasa a *Esperando al cliente* al responder y vuelve a *En curso* cuando el
  cliente contesta; *Resuelta* la cierra (si el cliente escribe de nuevo, se reabre con un
  plazo nuevo).
- **Vincular** une la consulta con una persona, una propiedad o un contrato (los
  contratos son los de la persona vinculada). Una consulta del micrositio ya llega con
  su interesado y la propiedad consultada.
- **La lista** pasa de página (50 consultas por vez) y, si falla la carga, ofrece
  *Reintentar*. El enlace *Ver interesado* del hilo abre la ficha de ese interesado.
- **Registrar llamada** anota quién llamó y qué se habló. Si ya se atendió, queda en
  curso; si quedó para devolver, se asigna a quien la anota y corre el plazo.

**La autorrespuesta** sale sola a las consultas nuevas por WhatsApp, correo y micrositio
(una vez por consulta) por la bandeja de salida: respeta la baja de la persona, el modo
de envío del ambiente y, por WhatsApp, solo sale dentro de las 24 horas del mensaje del
cliente. No detiene el plazo: ese es para una persona. Si la mensajería está apagada
en el ambiente, queda pendiente con el motivo en el hilo.

**El plazo de primera respuesta cuenta cuando el mensaje sale.** Una respuesta solo cuenta
como la primera cuando el mensaje se despacha de verdad. Mientras espera en la cola
(porque el envío está apagado en el servidor, como en producción y en el piloto; porque
porque falta configurar el proveedor, o simplemente porque todavía no pasó la vuelta del despacho) la consulta queda **retenida**: muestra «Respuesta
retenida» y no figura como vencida ni genera avisos. Cuando el mensaje sale, pasa a
respondida. Si no sale (falla, queda bloqueado, lo cancelás en Mensajería o vence sin
enviarse) la retención se libera y el plazo vuelve a correr; si lo reintentás a mano,
la consulta se retiene otra vez. Si una consulta resuelta vuelve a escribir y se reabre, la
respuesta vieja que siguiera en la cola no cuenta para el plazo nuevo.

**Mensajes viejos al encender el envío.** Un mensaje pendiente que lleva más de 24 horas (configurable) desde que
debió salir **no se manda nunca solo**, sea cual sea el motivo que lo frene (envío apagado, proveedor sin configurar,
horario o ninguno): pasa a «Vencido sin enviar», se avisa a la gerencia y queda en Mensajería para reenviarlo a mano,
de a uno, con *Reintentar* si todavía corresponde. La invitación al equipo es la única excepción.

**Si una respuesta salió y después falla.** Si el proveedor informa que una respuesta que ya había salido no llegó
(rebote, WhatsApp rechazado) y era la única respuesta del equipo, la consulta deja de figurar como respondida, su
plazo vuelve a correr y se avisa al responsable (si otra respuesta del equipo sigue en la cola, la consulta queda
retenida hasta que salga).

**WhatsApp y las 24 horas.** Meta solo permite texto libre dentro de las 24 horas del
último mensaje del cliente. Pasado ese tiempo, la respuesta sale por correo si la persona
tiene uno vinculado; si no, la pantalla avisa y hay que llamar o esperar a que escriba.
Si la persona pidió la baja, no se le puede responder desde la bandeja.

**Configuración → Bandeja de consultas** (Admin y Gerente): minutos del plazo, horario de
atención (días y horas; fuera de él el plazo corre desde que abre), ventana del hilo,
responsable por defecto, texto de la autorrespuesta por canal y las respuestas rápidas.
Los correos entrantes necesitan que el despliegue arme el reenvío de la casilla de
consultas (ver [despliegue.md](./despliegue.md)); sin eso la bandeja funciona con WhatsApp, el micrositio y
las llamadas.

### Honorarios

**Honorarios** (`/honorarios`) reúne los honorarios de cada operación (alta de un
alquiler, renovación, venta y tasación), sus cuotas y las comisiones del equipo. La
ven Admin, Gerente, Liquidaciones, Lectura, Ventas y Soporte; cargar y anular es de
Admin y Gerente, y cobrar cuotas también de Liquidaciones.

Arriba, el resumen *Honorarios del período* muestra el total de las cuotas que vencen
en los últimos meses, lo cobrado, lo que falta cobrar y, de eso, lo ya vencido, junto
a un gráfico por mes de vencimiento. Debajo hay tres pestañas con sus tablas:
*Cuotas* (vencimiento, honorario, quién paga, importe a cobrar, estado y el botón
*Cobrar*), *Honorarios* y *Comisiones del equipo*.

**Cargar un honorario.** *Nuevo honorario* pide la operación y propone los valores de
la inmobiliaria (ver *Valores por defecto*), que se pueden cambiar antes de guardar:

- **Alta de un alquiler:** se elige el contrato (también desde la sección
  *Honorarios* de la ficha del contrato, con *Cargar honorario de alta* o *Cargar
  honorario de renovación*). La base es el total del contrato: los alquileres de
  todo el plazo. Si el contrato se ajusta con un porcentaje fijo, personalizado o
  escalonado, se suman con esos ajustes; si se ajusta por un índice (IPC, ICL…), que
  no se conoce al firmar, se suma el alquiler inicial por los meses. El porcentaje de
  fábrica es el 5 %. Ejemplo: 500000 por 24 meses con IPC suman 12000000 y el
  honorario es 600000.
- **Renovación:** igual, sobre el período renovado del contrato. Si al renovar el
  contrato (*Vencimientos* → *Renovar*) se anotan los honorarios pactados, el
  honorario de renovación se carga solo, por ese importe, a cargo de quien paga
  según la inmobiliaria y con sus cuotas desde el inicio del período.
- **Venta:** sobre el valor real de la operación, 3 % por parte si es una
  propiedad construida o 5 % por parte si es un lote. Comprador y vendedor pagan
  cada uno el suyo.
- **Tasación:** USD 100 o sin cargo (con importe cero queda *Sin cargo* y no
  tiene cuotas).

**Quién paga.** El inquilino, el locador o los dos con su parte (de fábrica, la mitad
cada uno). Cuando pagan dos se crea un honorario para cada uno, con sus propias
cuotas. También se elige el IVA (no corresponde, incluido o sumado).

**Cuotas.** El honorario se cobra en una o más cuotas mensuales iguales desde la
fecha elegida; los centavos que sobran van a las primeras. Con *Cuotas con ajuste*,
una cuota que vence después de un ajuste del alquiler se cobra ajustada en la misma
proporción que el alquiler: si el alquiler pasó de 500000 a 560000, una cuota de
100000 que vence después se cobra 112000. La pestaña **Cuotas** lista las cuotas por
mes, operación, quién paga y estado, con el importe a cobrar. En **Cuotas** y en **Honorarios**, operación, estado y quién paga admiten varias opciones a la vez.

**Cobrar una cuota.** *Cobrar* (en la pestaña **Cuotas** o en el detalle del
honorario) registra el cobro de una cuota pendiente:

- **En la caja o el banco**: entra a la cuenta elegida (o a la caja o el banco de la
  moneda) como *Honorario* y se emite un recibo con la numeración de los recibos
  de cobro, que se reimprime desde *Caja* → *Recibos*.
- **Descontado de la cuenta del locador**: si el honorario lo paga un locador del
  contrato y la inmobiliaria se lo cobra de lo que le debe, no entra dinero: se
  descuenta de su cuenta corriente como *Honorario* y aparece en su próximo
  estado de cuenta.

El honorario queda *Parcial* hasta cobrar la última cuota y después *Pagado*. Una
cuota cobrada no se vuelve a cobrar. Para facturar una cuota, el comprobante puede
indicar la cuota que factura.

**Coorretaje.** Si la operación se comparte con otra inmobiliaria, se carga su parte
como porcentaje del honorario sin IVA; queda registrado en el honorario (el cobro o el
pago a la otra inmobiliaria se registra en la caja).

**Comisiones del equipo.** En cada honorario se agrega la comisión de quien
intervino (un usuario o una persona), como porcentaje de lo que le queda a la
inmobiliaria después del coorretaje (o del honorario completo, si así se configura).
Agregar o quitar un coorretaje recalcula las comisiones que faltan pagar. La pestaña
**Comisiones del equipo** (solo Admin y Gerente) lista las pendientes y las pagadas;
*Registrar pago* registra la salida desde una cuenta de la misma moneda como
*Comisión del equipo*.

**Anular.** Un honorario sin cuotas cobradas ni comisiones pagadas se anula con un
motivo; sus cuotas pendientes quedan anuladas.

### Rendiciones (histórico)

**Rendiciones** (`/renditions`) quedó como histórico. Cada rendición se ve como un
talón: a la izquierda el mes, el número y el estado (Borrador, Aprobada, Enviada o
Transferida), y a la derecha el locador, la propiedad y la cuenta de lo cobrado menos
honorarios y gastos, con el neto a transferir. La pantalla muestra y descarga en PDF
las rendiciones por contrato hechas antes de la cuenta corriente, pero ya no se
generan, no cambian de estado, no se editan ni se envían. La lista se filtra por estado
(varios a la vez), mes y año. Lo que se le liquida a cada
locador está ahora en su cuenta corriente y su estado de cuenta mensual.

### Atender un ticket

Un ticket puede entrar por dos vías: lo abre el inquilino desde su portal (allá se
llama reclamo), o lo carga la inmobiliaria desde **Tickets** (`/tickets`) → *Nuevo
ticket*, indicando título, descripción, propiedad, categoría, prioridad, el
responsable si corresponde y hasta cinco fotos (imágenes JPEG, PNG, WebP, GIF, AVIF
o TIFF de hasta 10 MB; una foto HEIC hay que convertirla antes). Si alguna foto no
se puede subir, el ticket se crea igual y la pantalla ofrece *Reintentar fotos*. Las
fotos del alta quedan con la visibilidad del ticket y no le mandan un aviso por cada
una al inquilino. El responsable tiene que ser un usuario activo de la inmobiliaria con
un rol que gestione tickets (Admin, Gerente o Soporte); al asignar un ticket
*Abierto* pasa a *Asignado* y el responsable recibe un aviso (no se avisa a quien
se asigna a sí mismo).

Las categorías se administran en **Configuración** → *Categorías de tickets*
(`/configuracion/tickets`), que es de Admin y Gerente: se crean, se editan, se dan de
baja (dejan de ofrecerse en los tickets nuevos, los que ya la tienen no cambian) y
se reactivan. Crear una categoría con el nombre de una dada de baja la reactiva con
su orden y su color; con el nombre de una activa, el sistema avisa que ya existe.
*Eliminar* una categoría (con su confirmación) la saca de la lista: no se reactiva, su
nombre queda libre para una nueva y los tickets que ya la tenían la siguen mostrando.

El listado ordena los tickets por plazo, en tres grupos: *Fuera de plazo*, *En curso*
y *Cerrados*, y el orden no cambia al pasar de página. Cada fila muestra la
prioridad, el título, la categoría y la propiedad, el estado, el plazo (o hace cuánto
está fuera de plazo) y el responsable. Se filtra por estado, prioridad, responsable y categoría, todos con varias opciones a la vez (*Abiertos* reemplaza a los estados sueltos), y por propiedad, con *Mis tickets* entre los responsables, y se busca por título o
descripción.

El circuito se sigue en el detalle (`/tickets/[id]`). El ticket recorre
Abierto, Asignado, En progreso, Proveedor asignado, Proveedor en camino, Trabajo
realizado, Resuelto y Cerrado, con Cancelado y Reabierto como salidas; el cambio
de estado se hace desde el propio detalle y solo ofrece las transiciones válidas
para el estado actual. Tres estados no se alcanzan con ese cambio: *Proveedor
asignado* exige tener un proveedor asignado, *Pendiente de autorización* exige el costo
estimado, y *Presupuestado* y *Presupuesto aprobado* se llegan cargando y aprobando el
presupuesto (también en un ticket reabierto, aunque conserve los datos de la vuelta
anterior). Si falta algo, el aviso dice qué hay que hacer primero. Un ticket con pagos al
proveedor no se cancela. Se puede reasignar a otro usuario, comentar, adjuntar
fotos, asignar un proveedor de la lista de habilitados para ese ticket y
cargar el costo del trabajo. Un ticket que carga el equipo es *interno* por
defecto: el inquilino no lo ve en su portal ni recibe avisos. Para mostrárselo se
marca *Visible para el inquilino*, al crearlo o después desde el detalle (la
lista y el detalle indican si lo ve). Al comentar se elige si es una *nota
interna* (solo la ve el equipo; es lo que está marcado por defecto) o si queda
*visible para el inquilino*, que la ve en su portal y recibe un aviso; esa opción
solo está disponible en un ticket visible, en uno interno todo comentario es nota
interna y los avisos de cambio de estado tampoco salen, y cada comentario del
historial indica cuál es. Un comentario puede llevar una foto (hasta 10 MB) que hereda
la visibilidad elegida. La pantalla muestra el vencimiento del acuerdo de
nivel de servicio y cuánto queda.

Gestionar tickets es de Admin, Gerente y Soporte. Los demás roles los ven.

### Gestionar una reparación

Cuando el ticket es una reparación que cuesta dinero, el detalle del ticket
(`/tickets/[id]`) suma el circuito completo: caso → preautorización →
presupuesto → ejecución → pago al proveedor → imputación. Arriba muestra el
avance por etapas (Abierto, Pendiente de autorización, Presupuestado, Presupuesto
aprobado, En progreso, Resuelto y Cerrado); si el ticket se cancela, el avance se
reemplaza por un aviso.

```mermaid
stateDiagram-v2
    [*] --> Abierto
    Abierto --> PendienteAutorizacion: el estimado supera el limite
    Abierto --> Presupuestado: estimado dentro del limite
    PendienteAutorizacion --> Presupuestado: el locador preautoriza
    Presupuestado --> PresupuestoAprobado: el locador aprueba un presupuesto
    PresupuestoAprobado --> ProveedorAsignado
    PresupuestoAprobado --> EnProgreso
    Abierto --> Asignado: sin presupuesto (arreglo menor)
    Asignado --> EnProgreso
    ProveedorAsignado --> EnProgreso
    EnProgreso --> Resuelto
    Resuelto --> Cerrado
    Cerrado --> Reabierto
    PendienteAutorizacion --> Cancelado
    Presupuestado --> Cancelado
    PresupuestoAprobado --> Cancelado
    EnProgreso --> Cancelado
```

El diagrama resume el recorrido principal. Los estados del proveedor (proveedor
asignado, en camino, trabajo realizado) y Asignado y Reabierto siguen como antes y
se cuentan como la etapa que les corresponde; la transición válida desde cada
estado es siempre la que ofrece el botón del detalle.

1. **Estimar y autorizar.** *Anotar el costo estimado* guarda el importe. Si supera
   el límite que la inmobiliaria resuelve sin consultar (el del contrato, si lo pactó,
   y si no el de *Valores por defecto*, «Límite sin consultar al locador»; de fábrica 0,
   es decir que siempre se consulta)
   el ticket pasa a *Pendiente de autorización*. Entonces se registra la autorización
   del locador: hasta qué importe, quién la dio (el locador o quien lo representa) y
   por qué canal (WhatsApp, teléfono, correo o presencial); queda la fecha. Con ese tope
   autorizado, un estimado menor ya no vuelve a pedir consulta. Un arreglo por debajo
   del límite sigue sin consultar.
2. **Presupuestar.** Se cargan los presupuestos de los proveedores (proveedor,
   importe, nota). Se pueden corregir, descartar o quitar mientras estén pendientes.
3. **Aprobar.** *Aprobar* abre un diálogo que pide quién aprueba y por qué
   canal; ambos son obligatorios y quedan registrados con la fecha. El proveedor y
   el importe del presupuesto aprobado pasan al ticket, los otros presupuestos se
   descartan y el ticket pasa a *Presupuesto aprobado*.
4. **Ejecutar.** Se asigna el proveedor y el ticket sigue por los estados de siempre
   hasta *Trabajo realizado* y *Resuelto*.
5. **Pagar al proveedor** (Admin, Gerente y Liquidaciones). Desde el presupuesto
   aprobado, *Registrar pago al proveedor* saca el dinero de una cuenta de la
   inmobiliaria (en la moneda del trabajo; no de la custodia de un locador) y deja un
   egreso *Pago a proveedor* en la caja. Se puede pagar en partes (un anticipo y el
   saldo), sin pasarse de lo aprobado.
6. **Imputar.** Con el trabajo terminado, *Imputar el gasto* carga lo pagado a quien
   lo soporta, una sola vez: el inquilino (entra en su próxima liquidación,
   sin comisión), el locador (se descuenta en su estado) o la inmobiliaria
   (queda como gasto propio; el egreso ya está en la caja, no se repite). El gasto se
   confirma antes de enviarse.

**Honorario por gestión.** Al imputar, la inmobiliaria puede sumar un honorario por
gestionar la reparación: un porcentaje de lo pagado (el que se deje vacío usa el de
*Valores por defecto*) o un importe fijo. Se carga como otro gasto puntual a favor
de la inmobiliaria, a cargo de quien paga la reparación; nunca es comisión y no
se cobra cuando paga la propia inmobiliaria. Es siempre opcional y no lleva IVA. El porcentaje
que se deja vacío es el del contrato (su honorario por gestión de reparaciones) y, si el contrato
no lo pacta, el de *Valores por defecto*. Cuando paga el locador y el contrato pacta el
honorario, lo descuenta el estado del locador con ese porcentaje: no se carga otro, y no se
puede pedir uno distinto.

**Reglas de dinero.** El pagador es obligatorio al imputar. Aprobar un presupuesto exige
quién y por qué canal. No se paga más de lo aprobado. Un ticket con pagos al proveedor no se
puede cancelar (el dinero ya salió de la caja). El gasto imputado al inquilino se somete al
umbral de anticipo del centro de carga, igual que cualquier otro gasto suyo.

**Límite por contrato.** Al crear el contrato (paso de convenciones), en sus reglas o con un
convenio de cambio de regla se puede pactar un límite propio, con importe y moneda; vacío usa
el de la inmobiliaria.

Cada paso queda en la bitácora: la estimación, la preautorización, la aprobación del
presupuesto (con quién y por qué canal), el pago y la imputación.

### Importar datos y sacar reportes

**Importar** (`/import`) sube un CSV de hasta 10 MB de propiedades o de personas
y lo procesa en cuatro pasos: subir el archivo, mapear las columnas del CSV a los
campos del sistema, validar fila por fila y confirmar. La validación informa
cuántas filas son válidas y detalla el error de cada fila rechazada, así que
conviene corregir el archivo y volver a subirlo antes de confirmar. Es una
operación de Admin y Gerente. La exportación de propiedades y personas a CSV y
Excel está además disponible para Ventas.

**Duplicados al importar personas.** Cada fila pasa por el mismo control que el alta
manual. Si el CUIT o el DNI (también el que trae un CUIL) ya es de otra persona, la fila
se omite y el detalle dice cuál (si tu rol no puede ver los documentos, solo que se lo
pidas a un Admin o a un Gerente); si es de una persona eliminada, el aviso pide
restaurarla en lugar de importarla otra vez. Dos filas del mismo archivo con el mismo
CUIT o DNI también chocan: la segunda se omite. Un correo o teléfono que ya tiene otra
persona no frena la fila: se importa y queda un aviso para revisar si es la misma y
unirlas desde *Calidad de datos*; el aviso queda en el detalle de la importación. Al unir dos personas, el DNI y el CUIT quedan en la que
se conserva y se liberan en la unida.

**Reportes** (`/reports`) ofrece seis reportes: estado de cuenta del locador
(desde la cuenta corriente, con las rendiciones históricas marcadas como tales),
rentabilidad por propiedad, flujo de caja mensual, resumen de comisiones, interesados por
etapa y morosidad. Al elegir uno se genera solo, salvo el estado de cuenta, que
espera a que se elija el locador. El locador, la propiedad y el contrato se buscan
por nombre en el servidor (sin tope de opciones, incluidos los dados de baja) y el
embudo se elige de una lista; al elegirlos vuelven a generar el reporte. Después
de cambiar el período se usa *Generar reporte* (mientras tanto la pantalla avisa que
los filtros cambiaron), y *Restablecer filtros* vuelve a los valores iniciales y
regenera el reporte. Los importes llevan la moneda de cada fila y nunca se suman
monedas distintas: los totales y el gráfico son uno por moneda. El resultado muestra
los totales del período, un gráfico y la tabla, y se
descarga con *Descargar Excel* o *Descargar PDF*; el archivo es siempre el del
reporte que se ve en pantalla, en el idioma de la interfaz.

*Envío programado* (Admin y Gerente) manda un reporte por correo a los destinatarios
con la frecuencia elegida. Cada tipo pide lo que necesita: el estado de cuenta del
locador exige elegir el locador, y la propiedad, el contrato o el embudo son
opcionales según el reporte. En la lista, cada envío muestra su último intento: cuándo
fue, si salió, salió solo a algunos o no salió, y el motivo (por ejemplo, falta un
dato, el envío de correos está desactivado o el correo fue rechazado). Un envío que
no llegó a nadie no se da por enviado y se reintenta en la corrida siguiente; si el ambiente tiene
el envío de correos frenado, el envío queda *retenido*: no se arma el archivo, se avanza a la
fecha siguiente y el motivo se ve en la lista. Editar un envío conserva los filtros que
no se muestran en el formulario. Un estado de cuenta falla si el locador ya no existe,
está dado de baja o dejó de ser propietario. La pantalla es de Admin, Gerente y
Liquidaciones; programar un envío periódico es de Admin y Gerente. Eliminar un envío pide
confirmación: deja de enviarse y los reportes ya enviados no cambian; para frenarlo un tiempo
sin perderlo, se lo desactiva.

## El portal del inquilino

El portal es una aplicación aparte dentro de la misma web, con su propia
navegación (Inicio, Facturas, Reclamos y Documentos) y su propio acceso.

La persona no se registra: la inmobiliaria la invita desde su ficha (ver «Acceso al portal»). Llega un correo con
un enlace a `/activar`; ahí elige su contraseña (no se le pide el nombre) y entra directo al portal. El enlace es de un
solo uso y vence a los 7 días: si expiró o ya se usó, la pantalla lo dice y hay que pedir uno nuevo. Solo sirve el último:
invitar de nuevo o reenviar deja sin efecto el anterior. Desde ahí entra por `/portal/auth/login` con el correo al que se
le mandó la invitación y su contraseña. Una sola contraseña sirve para el portal de inquilinos y el de titulares: la
persona ve las secciones que le corresponden según sus datos de hoy (si es inquilina de un contrato vigente, si es
titular de una propiedad o tiene estados de cuenta emitidos).

**Contraseña olvidada.** En el ingreso, *¿Olvidaste tu contraseña?* pide el correo y, si ese correo tiene acceso, manda un
enlace para elegir una contraseña nueva (sirve una hora y una sola vez). La pantalla responde siempre lo mismo, tenga o no
acceso ese correo. Al cambiar la contraseña se cierran las sesiones abiertas.

**Cerrar sesión y sesiones abiertas.** La sesión del portal se guarda en cookies del
navegador que la web no puede leer. El acceso dura 15 minutos y se renueva solo; la
renovación vale 7 días, pasados los cuales hay que ingresar de nuevo. *Cerrar sesión*
la termina en ese navegador. Cambiar la contraseña, desactivar el acceso o eliminar a la persona cierra
todas sus sesiones abiertas.

## El portal de titulares

Quien es titular de una propiedad, locador de un contrato en curso o tiene estados de cuenta emitidos entra con el mismo
acceso del portal. Si solo es titular, abre directo su portal; si también es inquilino, arriba elige entre *Inquilino* y
*Titular*. Tiene seis secciones, todas de solo lectura:

- **Resumen**: cuántas propiedades y contratos en curso tiene y el saldo al último estado de cuenta emitido.
- **Propiedades**: las que tiene vigentes. Si la comparte, dice *Compartida (tu parte: 60 %)*; nunca nombra a los otros titulares.
- **Contratos**: los contratos en curso en los que cobra: alquiler, ajuste y próxima fecha, su porcentaje de cobro y el nombre
  del inquilino (sin datos de contacto).
- **Cuenta corriente**: sus movimientos hasta el cierre del último estado de cuenta emitido; lo posterior todavía no se muestra.
  Con estados en más de una moneda, la elige arriba.
- **Estados de cuenta**: los emitidos, con su PDF. Un borrador o uno anulado no aparece.
- **Rendiciones**: las anteriores a los estados de cuenta, con su PDF.

Los cambios de datos personales o bancarios se piden a la inmobiliaria.

### Acceso al portal (desde la ficha de la persona, Admin y Gerente)

La ficha de persona tiene el panel *Acceso al portal*. Dice si la persona tiene acceso, con qué correo entra, cuándo
ingresó por última vez y a qué portales accede (el de inquilinos, el de titulares o los dos). Para invitar hacen falta tres
cosas: un correo cargado en la ficha, que la persona sea inquilina de un contrato que no esté en borrador o titular de algo
vigente, y que no tenga ya un acceso activo (si lo tiene y olvidó la contraseña, la pide ella desde el ingreso). Si falta
algo, el panel lo dice.

- **Invitar al portal** manda el enlace por correo a la dirección de la ficha. El mail sale aunque el envío de mensajes del
  ambiente esté apagado, porque sin él la persona no puede entrar. Si el correo no puede salir (no hay servicio de correo o
  la persona pidió no recibir correos), el panel muestra el enlace una sola vez para que se lo mandes por WhatsApp.
- El panel muestra cómo va el correo: *Enviando…*, *Enviada*, *Entregada*, *El correo rebotó* (corregí el correo de la ficha
  y reenviá), *El correo no salió*, *La plataforma no manda correos*, *Pidió no recibir correos* o *La invitación venció*.
- **Reenviar invitación** rota el enlace: el anterior deja de servir. Cada invitación admite hasta 5 envíos y cada
  inmobiliaria un tope diario; pasados esos topes, el panel avisa y se usa *Copiar enlace*.
- **Copiar enlace** genera un enlace nuevo sin mandar ningún correo y lo muestra una sola vez; el que ya salió por correo
  deja de servir. Queda registrado en la auditoría, sin el enlace.
- **Revocar invitación** deja sin efecto el enlace pendiente.
- **Correo sin verificar.** Si el acceso se creó con un enlace copiado a mano (no salió por correo a la persona), queda la marca
  *Correo sin verificar*: la persona eligió su contraseña pero no puede ingresar hasta que abra el enlace que le llega a su
  correo y pruebe que es suyo. **Reenviar verificación** manda ese correo de nuevo (hasta 3 por día; el enlace nunca se muestra
  en pantalla). Si la invitación salió por correo, abrirla ya prueba el correo y no hay nada que verificar.
- **Acceso sin contrato vivo.** Cuando un inquilino ya no tiene ningún contrato vigente (o un titular ya no tiene propiedades) y
  sigue con acceso, el panel lo avisa y el equipo recibe una notificación: nada se corta solo. **Mantener acceso** lo deja como
  está (no se vuelve a avisar mientras siga igual) y **Quitar acceso** lo desactiva. Las personas por revisar también aparecen
  en *Notificaciones*.
- **Desactivar acceso** corta el ingreso y cierra las sesiones abiertas (no se borra nada); **Reactivar acceso** lo devuelve con
  la misma contraseña. Eliminar a la persona también deja sin efecto su acceso y sus invitaciones.

Dos accesos no pueden usar el mismo correo: si otra persona de la inmobiliaria ya entra con ese correo, el panel dice con
quién. El correo con el que entra queda fijo aunque después se corrija el de la ficha.

En el listado de personas, el filtro *Con acceso al portal* muestra solo a quienes tienen el acceso activo.

**Inicio** (`/portal`) muestra el estado de su cuenta, el próximo vencimiento y
la cantidad de reclamos abiertos, las últimas facturas, los últimos reclamos y el
resumen de su contrato. Desde acá también puede abrir un reclamo nuevo.

**Facturas** (`/portal/liquidaciones`) lista todas sus liquidaciones con su
estado (a pagar, pagada, vencida, en preparación o anulada), el aviso del saldo
pendiente si lo hay, y el PDF de cada una.

**Reclamos** (`/portal/tickets`) lista sus reclamos abiertos y cerrados. Cada uno
muestra su estado, la categoría, hace cuántos días está abierto y, mientras siga
abierto, qué va a pasar ahora (por ejemplo «El proveedor está en camino»). *Abrir un
reclamo* pide la propiedad y el título, y permite sumar una categoría y una descripción (opcionales). Solo
se listan los que abrió él y los de su contrato que el equipo marcó como visibles
para el inquilino; los tickets internos, y los comentarios que el equipo dejó como
nota interna, nunca le llegan. El reclamo que abre desde acá entra como un ticket
visible en el listado de la inmobiliaria.

**Documentos** (`/portal/documentos`) lista los documentos de su ficha que la inmobiliaria marcó como compartidos con el
inquilino (por ejemplo, el DNI o un comprobante): el tipo, la fecha de carga y el tamaño, con un botón *Descargar*. El
archivo se baja con su sesión; un PDF siempre se descarga y no se abre en el navegador. Si la inmobiliaria deja de
compartirlo o lo elimina, desaparece de la lista. Nunca ve documentos de otra persona, ni siquiera de quien comparte su
contrato. Cada descarga queda registrada.

El inquilino no tiene rol: su acceso no pasa por el sistema de permisos de los
usuarios internos. Las consultas del portal se acotan a la persona
autenticada, de modo que solo llega a sus contratos, sus liquidaciones y sus
reclamos. Quien no es inquilino (por ejemplo, una persona que solo es titular) no ve estas secciones: el menú no las ofrece
y el servidor las rechaza.

## El sitio público de la inmobiliaria

Cada inmobiliaria tiene un micrositio público, sin necesidad de ninguna sesión. El
identificador (`slug`) lo asigna el registro y se cambia en *Configuración* (ver
«Configuración»). Se entra por `/es/p/[slug]`, en el ambiente piloto también por el subdominio
`<slug>.sitios.realfy.app` y, si la inmobiliaria tiene un dominio propio (por
ejemplo `www.inmobiliariademo.com.ar`), directamente por ese dominio (ver
[despliegue.md](./despliegue.md)). Muestra el nombre y la provincia de la
inmobiliaria con sus colores y su logo, y una grilla filtrable por operación,
tipo, zona o ciudad y rango de precio. Cada propiedad tiene su ficha con la
galería, el precio, las características, las amenidades y la ficha técnica.

**Qué aparece.** Solo lo que alguien publicó a propósito: una operación
*Disponible* cuyo aviso en el portal *Micrositio* está *Publicado* y no venció
(tarjeta **Publicación** de la ficha, fila *Micrositio*). Una propiedad disponible
que nadie marcó no se ve. Al alquilarse o venderse la operación, pausar el aviso
o pasar su vencimiento, sale del sitio.

**Qué no aparece nunca:** titulares, inquilinos, notas internas, datos
personales ni la altura. La calle solo se muestra si la inmobiliaria desactivó
*Ocultar la dirección exacta*, y el mapa solo si activó *Mostrar un mapa*, con la
ubicación redondeada a unos 100 metros.

Tanto la portada como la ficha tienen un formulario de consulta. Una consulta
enviada desde ahí entra como interesado (origen *Consulta web*) al embudo
comercial de la inmobiliaria, ligada a la propiedad cuando viene de una ficha.
El formulario tiene un campo señuelo
invisible contra programas automáticos y un límite de 10 consultas por minuto por
conexión.

Las páginas llevan título, descripción, dirección canónica y vista previa para
redes (OpenGraph), y el sitio publica su `sitemap.xml` y su `robots.txt` para los
buscadores.

## Configuración

`/configuracion` reúne los datos de la inmobiliaria: nombre, CUIT, provincia,
matrícula y domicilio (que salen en los contratos generados desde una plantilla),
el identificador del micrositio, los colores de marca y el logo, que son los que usa el
micrositio público. Editar es de Admin y Gerente; los demás la ven en modo lectura. Si
la carga falla, la pantalla lo dice y ofrece *Reintentar*.

- **CUIT.** Una inmobiliaria que se registra desde la aplicación empieza **sin CUIT**: el
  sistema no inventa uno. Se carga en esta pantalla, con o sin guiones; se valida el
  dígito verificador y se guarda como `XX-XXXXXXXX-X`. Los CUIT provisorios que dejaba el
  registro anterior (`00-NNNNNNNN-0`) se borraron; un CUIT ya cargado que no pasa la
  validación se marca para corregirlo y no impide guardar el resto de los datos. Mientras
  falte o no sea válido, generar un contrato (o cualquier documento cuya plantilla imprime
  el CUIT de la inmobiliaria) avisa «Falta el CUIT de la inmobiliaria, o no es válido:
  cargalo en Configuración» en lugar de imprimir uno falso. Los demás documentos que
  lo muestran como dato opcional (recibos, cartas de cobranza, devolución de depósito,
  adenda de renovación, liquidaciones, rendiciones y estado de cuenta del locador) usan
  el mismo criterio: con un CUIT válido lo imprimen y, si falta o no es válido, **omiten
  la línea**. El comprobante fiscal de respaldo usa el CUIT del emisor del comprobante
  (el de la inmobiliaria si no tiene otro) y, si no hay uno válido, no se genera: avisa
  que hay que cargarlo. Configuración marca el CUIT cargado si no es válido.
- **Micrositio.** El registro asigna un identificador con un sufijo al azar (por ejemplo
  `mi-inmobiliaria-k7x2m`), para que no se pueda adivinar. Acá se ve y se cambia
  (minúsculas, números y guiones) y se muestra la dirección pública resultante, con un
  enlace para abrirla. Un identificador que otra inmobiliaria usa, o que alguna vez usó,
  no se puede tomar (el sistema lo avisa); la inmobiliaria sí puede volver a uno suyo.
  Los nombres de la plataforma (`www`, `app`, `api`, `demo`, `admin`, `sitios`, `soporte`,
  `realfy` y similares) están reservados; se puede cambiar una vez cada 24 horas y cada
  inmobiliaria conserva hasta 5 identificadores anteriores.
  Cambiar el identificador cambia la dirección pública, así que el sistema pide
  confirmar; los enlaces con el identificador anterior siguen llegando a esta
  inmobiliaria y redirigen de forma permanente al vigente, conservando la ruta y los parámetros, y el correo a `consultas+<anterior>@` y
  `boletas+<anterior>@` sigue entrando. El micrositio usa el nombre, los colores y el logo de la sección de
  marca; el logo se quita dejando el campo vacío.

Desde ahí se llega a las pantallas de configuración específicas:

| Pantalla | Ruta |
|---|---|
| Configuración fiscal | `/configuracion/fiscal` |
| Etapas del embudo | `/configuracion/pipeline` |
| Pesos del puntaje de inquilinos | `/configuracion/scoring` |
| Categorías de tickets | `/configuracion/tickets` |
| Índices de ajuste | `/configuracion/indices` |
| Valores por defecto | `/configuracion/valores-por-defecto` |
| Plantillas de contrato | `/configuracion/plantillas` |
| Plantillas de correo | `/configuracion/plantillas-de-correo` |
| Auditoría | `/configuracion/auditoria` |
| Bandeja de consultas | `/configuracion/bandeja` |
| Mensajería | `/configuracion/mensajeria` |
| Usuarios | `/configuracion/usuarios` |
| Permisos de lectura | `/configuracion/permisos` |
| Importaciones desde el sistema anterior | `/configuracion/importaciones` |

### Plantillas de correo

`/configuracion/plantillas-de-correo` (Admin, Gerente y Marketing) administra las
plantillas con las que se escribe a un interesado desde su ficha (*Enviar correo*). Cada
plantilla tiene nombre, asunto y cuerpo en HTML, con variables entre llaves dobles
(`{{nombre}}`, `{{nombreCompleto}}`, `{{propiedad}}`, `{{direccion}}`, `{{precio}}`,
`{{etapa}}`, `{{agente}}`…) que se completan con los datos del interesado al enviar. El
formulario detecta las variables, deja probar la vista previa con valores de ejemplo (el
cuerpo se muestra en un marco aislado, sin scripts) y avisa de una variable que no es
conocida. Se pueden dejar inactivas: el rol Ventas ve y usa solo las activas, y no puede
crear ni cambiar plantillas. Eliminar pide confirmación: la plantilla deja de ofrecerse para
enviar y su nombre queda libre para otra.

Con el envío apagado en el servidor (`MESSAGING_MODE=off`, como en producción y en el piloto),
*Enviar correo* responde que el mensaje **no se envió** y no deja registrada una
interacción.

### Auditoría

`/configuracion/auditoria` (Admin y Gerente, si la política de lectura de la inmobiliaria
deja leer la auditoría a su rol) muestra el registro de cambios, de solo lectura: quién,
cuándo, qué acción (creación, actualización o eliminación) y sobre qué entidad. La lista
se pagina en el servidor y se filtra por entidad, acción y persona (una o varias de cada una) y por rango de fechas (la
fecha sola abarca el día completo). *Ver detalles* muestra qué campos cambiaron, con el
valor de antes y el de después; los datos sensibles (documento, cuentas bancarias, comisión
del contrato) salen vacíos para los roles a los que la política de lectura no los deja ver.

### Etapas del embudo

`/configuracion/pipeline` (Admin y Gerente) permite agregar, renombrar, reordenar y
eliminar las etapas del embudo de alquiler y del de venta. Eliminar una etapa nunca
elimina interesados. Si la etapa tiene interesados, el diálogo dice cuántos son y pide
elegir a qué otra etapa pasan: no se puede confirmar sin elegir una. Los interesados
se mueven con sus interacciones y visitas, la operación queda en la bitácora y las
etapas que quedan se renumeran. Si no tiene interesados se elimina directamente. Un
embudo que todavía tiene interesados sin eliminar no se puede eliminar: el aviso dice que,
si ya no se usa, se puede desactivar. Las etapas y los embudos eliminados no se borran:
quedan guardados con quién y cuándo, pero no tienen restauración en la pantalla. Un
interesado eliminado que quedó en un embudo eliminado ya no se puede restaurar.

### Valores por defecto

`/configuracion/valores-por-defecto` (Admin y Gerente) reúne los valores con los que
arranca cada contrato nuevo y cada cálculo de la inmobiliaria: el día de
vencimiento (de fábrica el 10), los días de anticipación con que se genera la
liquidación (10, es decir el día 20), el rezago del IPC (2 meses), la comisión de
administración (7 %), los honorarios por alta, renovación y venta (5 %, 5 %, 3 % si
es construido y 5 % si es lote), la tasación (USD 100), el umbral de anticipo (2
honorarios), la cadencia de cobranza (primer recordatorio a los 5 días y después
cada 5; la cobranza escalonada viene apagada y se prende ahí), el semáforo de vencimientos de contratos (rojo a los 30 días, amarillo a
los 60) y las convenciones de liquidación (prorrateo de un mes parcial, ajuste a
mitad de mes, primer mes con inicio tardío, descuento de monto fijo y ajuste aplicado
después de emitir el mes; de fábrica, días reales, desde el período siguiente, vence
el día de inicio, proporcional y la diferencia se cobra en la próxima), el límite de
reparaciones sin consultar al locador (de fábrica 0: siempre se consulta) y el porcentaje
del honorario por gestión de una reparación (0: no se propone). La sección
*Cuenta corriente del locador* fija el día de cierre del estado (vacío = fin de
mes; con un día, lo posterior va al estado del mes siguiente) y cuándo se descuentan
los gastos al locador (al generar el estado, de fábrica, o recién al emitirlo; en
ese caso el borrador los muestra como previstos). La sección de honorarios suma, para
cargar un honorario: en cuántas cuotas (1), si las cuotas siguen los ajustes
del alquiler (sí), quién paga (el inquilino; o el locador, o los dos con la
parte del locador, 50 %), qué se suma como total del contrato (los alquileres
con los ajustes que se conocen al firmar, o el alquiler inicial por los meses), el
IVA (no corresponde; 21 % si se incluye o se suma) y la comisión del equipo
(0 %, sobre lo que le queda a la inmobiliaria después del coorretaje o sobre el
honorario completo). Cada campo muestra debajo el valor de fábrica. Cambiá lo que necesites y
tocá *Guardar valores*; *Volver a los valores de fábrica* los restaura en el
formulario (hay que guardar para aplicarlo).

La sección **Ventas** fija los días de vigencia de una reserva (7), quién guarda el dinero de una reserva o seña cuando no se indica (la inmobiliaria) y si el boleto exige la documentación obligatoria (sí). Son convenciones conservadoras: el sistema registra las señas pero nunca devuelve ni retiene una por su cuenta.

Cambiar un valor por defecto no toca los contratos que ya existen: rige para los
que se carguen desde ese momento, y cada contrato o acuerdo puede después fijar
el suyo.

La sección *Mensajería* fija el horario permitido para los mensajes a la cartera
(de fábrica, de 9 a 20, hora de Buenos Aires): fuera de ese horario quedan
pendientes y salen cuando abre. Los avisos al equipo y las invitaciones salen a
cualquier hora.

### Mensajería

`/configuracion/mensajeria` (Admin y Gerente) muestra cómo está configurado el envío
de mensajes en este ambiente. No se cambia desde la pantalla: lo fija quien despliega
el sistema.

- **Modo de envío.** *Apagado* (no sale nada; los mensajes quedan en la bandeja con
  el motivo), *Solo la lista de prueba* (solo salen a las direcciones de prueba del
  equipo; se ve cuántas son) o *Activo* (salen a quien corresponda, respetando el
  consentimiento). El ambiente de la inmobiliaria piloto queda apagado o en lista
  permitida hasta que el dueño apruebe el envío a sus clientes.
- **Proveedores.** Si el correo (Resend, con el remitente) y WhatsApp (Cloud API) están
  configurados, y si reciben los avisos de entrega (webhook).
- **Horario de envío**, con el enlace a *Valores por defecto* para cambiarlo.
- **Plantillas.** Qué mensajes existen, por qué canal salen, a quién van y, para
  WhatsApp, el nombre y el texto de la plantilla que hay que aprobar en Meta.

### Importaciones desde el sistema anterior

`/configuracion/importaciones` (solo Admin) muestra los lotes que los scripts de migración enviaron a la API: cada uno con su fecha, su origen, el modo (*Ensayo*, *Ejecución* o *Todo o nada*), su estado y la cantidad de filas y de errores. Al abrir un lote se ve el resumen por entidad (personas, propiedades y contratos, con cuántas filas fueron creadas, actualizadas, sin cambios o con error) y el registro de cada fila, con el código y el mensaje de cada error. El filtro *Mostrar filas* admite varias acciones a la vez (por ejemplo, solo las que tuvieron error) y *Descargar errores (CSV)* baja ese listado para corregir el origen. Un ensayo no escribe nada; un lote *Todo o nada* que quedó *Fallido* tampoco: no se cargó ninguna fila. El procedimiento completo está en [la guía de migración](./tesis/32-migracion.md).

### Calidad de datos

`/calidad-de-datos` lo ven Admin y Gerente. Junta lo que conviene revisar después de una migración o de una carga manual, agrupado por tipo de problema. Arriba hay una tarjeta por control con la cantidad de hallazgos (en verde si es cero); al tocar una se listan sus hallazgos debajo, con el dato involucrado y un enlace *Abrir* a la ficha donde se corrige. *Corregir* marca lo que rompe una liquidación o un cobro; *Revisar* marca lo que puede ser legítimo (por ejemplo, una familia que comparte teléfono).

Los controles son:

- *Personas repetidas*: mismo CUIT o CUIL, DNI (también el que lleva el CUIL), CBU, teléfono, correo o nombre. Se comparan sin importar guiones, puntos, mayúsculas, tildes, el +54, el 9, el 0 ni el 15 del teléfono. Dos personas con el mismo nombre pero documentos distintos no se marcan.
- *Conflicto de identidad*: fichas que repiten el CUIT o el DNI de otra persona de antes de que esos datos fueran únicos. Quedan fuera del control de duplicados hasta resolverlas: el hallazgo muestra la ficha marcada junto con la persona que comparte su documento y se resuelven con *Unir* (o corrigiendo el documento que esté mal en la ficha; al corregirlo la marca se quita; al unirlas, la ficha que se conserva la pierde si nadie más tiene su documento). Un mismo DNI con CUIL distintos (libreta de enrolamiento y cívica) es legítimo: se confirma al cargar la segunda persona y no aparece como repetido.
- *Locadores que no suman 100 %*: contratos activos cuyos locadores vigentes no reparten el cobro completo. Se corrige en la pestaña de locadores del contrato.
- *Titulares que no suman 100 %*, *Propiedades sin titular*, *Cobran por transferencia sin cuenta* y *Locadores sin CUIT ni DNI*: titularidades incompletas.
- *Vencidos sin decisión*: contratos vencidos cuyo fin (el real, si hay prórroga, o el pactado) ya pasó y que no tienen renovación ni cierre. Se resuelven renovando o cerrando el contrato.
- *Contratos activos incompletos*: sin inquilino, sin alquiler o sin el porcentaje de ajuste que su tipo pide. El contrato no guarda un día de vencimiento propio (lo definen las reglas de cargos), así que no se controla acá.

El panel no cambia nada por sí solo. Los hallazgos desaparecen cuando se corrige el dato: no hay que marcarlos como resueltos. No hay una opción de ignorar un hallazgo; un caso legítimo (una familia con un teléfono compartido) queda en la lista y se distingue por el tipo de control.

#### Unir personas repetidas

En un hallazgo de personas repetidas, el Admin tiene el botón *Unir*. Se elige a la persona que se conserva y la pantalla pide a la API la vista previa: lista, por tipo de dato, lo que va a pasar a la persona que se conserva (contratos, locadores, titularidades, cuentas, roles, poderes, reclamos, rendiciones...) y lo que se descarta porque ya existe en ella (un rol repetido, una cuenta con el mismo CBU). Al confirmar:

- todo lo que apuntaba a las otras personas pasa a la conservada, en una sola operación: o se hace todo o no se hace nada;
- los datos que la conservada tenía vacíos (correo, teléfonos, CUIT, DNI, domicilio, forma de cobro...) se completan con los de las otras;
- las otras quedan dadas de baja, sin CUIT ni DNI (ya no conservan ningún documento: el valor queda en la auditoría de la unión y el DNI liberado se puede cargar en la que se conserva), con una nota que dice con quién se unieron; no se borran, y siguen consultables entre las personas inactivas;
- queda una fila de auditoría con el antes y el después de cada persona.

La unión se rechaza con un aviso, sin cambiar nada, si hay datos que no se pueden combinar: las dos personas tienen perfil de proveedor, acceso al portal, puntaje de inquilino, una rendición del mismo contrato y período, un movimiento de cuenta corriente del mismo origen (por ejemplo, las dos tienen saldo inicial en la misma moneda), un estado de cuenta del mismo mes y moneda o una custodia en la misma moneda, o hay un poder entre ellas. Hay que resolver eso primero (por ejemplo, dar de baja el perfil que sobra). Si las dos tienen acceso al portal de inquilinos, el aviso lo dice: se desactiva el acceso de la que no se conserva (en su ficha, sección *Acceso al portal de inquilinos*, *Desactivar acceso*; Admin y Gerente) y se vuelve a unir; el acceso desactivado queda con la persona unida. Si la conservada tiene el acceso desactivado y la unida el único activo, no hace falta nada: el activo pasa a la conservada. La unión no se deshace sola: si hubo un error, se corrige a mano con la auditoría a la vista.

### Permisos de lectura

`/configuracion/permisos` (solo Admin) decide qué roles pueden leer los datos sensibles: cuentas bancarias, documento (DNI y CUIT), archivos de documentos de personas (abrir los archivos guardados en el almacén cifrado y ver su nombre), comisión de los contratos, rendiciones, reportes financieros, facturas y auditoría. La tabla tiene un recurso por fila y un rol por columna; la casilla del Admin está fija porque siempre lee todo. Marcá o desmarcá, tocá *Guardar cambios* y confirmá: rige desde el próximo pedido de cada persona del equipo. *Valores por defecto* vuelve a la configuración de fábrica (y hay que guardar para aplicarlo). Mientras no se cambie nada, todos los roles leen todo, salvo el DNI, el CUIT y los archivos de documentos de personas, que ven solo el Admin y el Gerente, y las cuentas bancarias, que ven además Liquidaciones. Un rol que no ve las cuentas de una ficha ve «Oculto por la política» en esa pestaña y tampoco puede agregarlas, cambiarlas ni quitarlas. **Ese permiso rige para los documentos de persona nuevos (que se guardan en el almacén cifrado); los cargados antes de esta versión se siguen viendo en la ficha, con su enlace, solo para los roles que lo tienen, hasta que se pasen.** Un PDF protegido con contraseña, con acciones (JavaScript, abrir programas, enviar formularios, enlaces que no son a una página web, como `mailto:` o a un archivo), con archivos adjuntos o un formulario XFA no se acepta: el mensaje dice cuál es el problema y alcanza con quitarle la protección o imprimirlo de nuevo como PDF. Un documento de persona puede pesar hasta 10 MB y uno del contrato hasta 15 MB. Un rol sin acceso ve un aviso de *Sin acceso* en esas pantallas, los documentos y cuentas ocultos en las fichas, y no ve esas opciones en el menú.

### Usuarios: alta del equipo y contraseñas

`/configuracion/usuarios` lista a las personas de la inmobiliaria con su estado:
*Invitado* (todavía no aceptó), *Activo* o *Desactivado*. El Admin gestiona el
equipo; el Gerente lo ve en solo lectura y los demás roles no tienen la pantalla.
Se llega desde *Usuarios* en el menú o desde la tarjeta en `/configuracion`.

**Invitar a alguien.** *Invitar usuario*, correo y roles (Ventas viene marcado; se
puede elegir uno o varios). Al crear la invitación se
abre una ventana con el enlace para compartir. Si el servicio de correo está
configurado, la invitación además queda en la bandeja de salida y sale por correo
según el modo de envío del ambiente (se ve en *Mensajería*). Si no, es el Admin
quien lo manda a mano, por WhatsApp o el medio que prefiera, con *Copiar enlace*. Una invitación que llegó por correo prueba
que la persona controla ese correo y entra de inmediato; con un enlace copiado a mano la persona elige su contraseña pero la
cuenta queda con la marca *Correo sin verificar* hasta que abra el enlace de confirmación que le llega a su correo (*Reenviar
verificación* en la fila lo manda de nuevo). Mientras tanto el ingreso responde que falta confirmar el correo.
El enlace sirve una sola vez, vence a los 7 días y se muestra en esa ventana una única vez: no queda guardado en claro, así
que si se pierde hay que usar *Reenviar invitación* en la fila, que genera uno
nuevo e invalida el anterior. Cuando la persona acepta una invitación, las demás
invitaciones pendientes a ese correo (también las de otra inmobiliaria) dejan de servir. La persona abre el enlace, escribe nombre, apellido
y una contraseña de al menos 8 caracteres, y entra directamente con los roles que
se le asignaron.

**Cambiar los roles, desactivar y reactivar.** La columna *Roles* muestra un
distintivo por cada rol de la persona. Cada fila tiene *Cambiar roles*,
*Desactivar* o *Activar*. *Cambiar roles* abre las siete casillas, cada una con lo
que habilita ese rol, y debajo un resumen de a qué áreas restringidas va a entrar
con la suma de los marcados (con Solo lectura junto a otro rol, avisa que no lo
limita). Hace falta al menos un rol, y el cambio queda en la auditoría con los
roles de antes y los de después. Desactivar pide confirmación y corta las sesiones
abiertas de esa persona de inmediato; se puede revertir con *Activar*. La
plataforma no deja desactivar la propia cuenta ni dejar a la inmobiliaria sin un
Admin activo: en ese caso avisa el motivo.

**Recuperar una contraseña.** Quien la olvidó entra a *¿Olvidaste tu contraseña?*
en la pantalla de ingreso, escribe su correo y recibe siempre el mismo mensaje,
tenga o no cuenta. Mientras no haya correo configurado no le va a llegar nada: en
ese caso el Admin usa *Enlace para cambiar contraseña* en la fila de la persona,
copia el enlace y se lo comparte. Ese enlace sirve una sola vez y vence a la
hora; al usarlo, la persona elige una contraseña nueva y se cierran todas sus
sesiones.

**Cambiar la propia contraseña.** En `/perfil`, *Contraseña*: se escribe la
actual y la nueva dos veces. Las sesiones abiertas en otros dispositivos se
cierran; la actual sigue.

**Cerrar las demás sesiones.** En `/perfil`, *Sesiones*, *Cerrar las demás sesiones*:
la sesión que estás usando sigue abierta y las de otros dispositivos se cierran.
La pantalla dice cuántas se cerraron.

**Cambiar el propio correo.** En `/perfil`, *Correo de ingreso*: se escribe el correo
nuevo y la contraseña actual. Te mandamos un enlace a la dirección nueva y un aviso
(sin enlace) a la actual. Hasta abrir el enlace, que vence a las 24 horas, seguís
entrando con el correo de siempre. Al abrirlo se confirma el correo nuevo, se cierran
todas tus sesiones y tenés que ingresar de nuevo con el correo nuevo. Si el correo
nuevo ya tiene una cuenta, la pantalla lo dice y el enlace queda gastado. Si el
servicio de correo no está disponible, el cambio no se puede pedir. Se pueden pedir hasta
3 cambios por día. Si no lo pediste vos, cambiá tu contraseña (eso cancela el pedido) o
usá *Cancelar un cambio pendiente* en la misma pantalla.

**Editar a otra persona del equipo (Admin).** En *Usuarios*, *Editar* abre un cuadro con
tres cosas. *Nombre*: se corrige y queda en la auditoría con el valor anterior.
*Correo de ingreso*: se escribe el correo nuevo y *Enviar enlace de confirmación*; la
persona confirma desde esa casilla y hasta entonces sigue entrando con el correo
viejo (la fila muestra *Pendiente* y se puede *Cancelar cambio*). Si la persona es
Admin, el cuadro pide tu contraseña actual. Si el correo no
puede salir, el cuadro muestra el enlace una sola vez para compartirlo. *Sesiones*:
*Cerrar sesiones de este usuario* obliga a la persona a volver a ingresar.

### Ajustes del mes

`/ajustes` junta los ajustes de alquiler que vencen en un mes, para aplicarlos
todos de una vez en lugar de cargarlos contrato por contrato. La ven Admin,
Gerente y Liquidaciones.

Se elige el mes y la pantalla calcula, para cada contrato activo con un ajuste
pendiente hasta fin de ese mes, el alquiler actual, el nuevo, la variación y los
meses de índice que usó. Un ajuste que venía atrasado de un mes anterior aparece
marcado como *Atrasado*. Los índices que entran no son los del mes del ajuste sino
los de dos meses antes (el rezago de la inmobiliaria, que cada contrato puede
cambiar): el ajuste de abril usa el IPC publicado hasta febrero.

Cada fila tiene un estado:

- **Listo**: se calculó con valores oficiales.
- **A cuenta**: el INDEC todavía no publicó algún mes y se usó el valor estimado
  (por ejemplo el del REM). Se aplica igual, y cuando se publique el oficial el
  sistema lo corrige solo. La fila lo avisa.
- **Sin cambio (meses fijos)**: el contrato está dentro de sus meses iniciales sin
  ajuste.
- **Faltan datos**: falta el índice de uno o más meses y no hay estimado (o el
  pago a cuenta está apagado). La fila dice qué índice y qué meses faltan, no se
  puede elegir y enlaza a la carga de índices. Cargados los valores, *Actualizar*.
- **No se puede calcular**: falta el porcentaje o los escalones del contrato.

La columna *Variación del índice* es la del índice del período; *Variación del alquiler*
es lo que de verdad cambia el alquiler vigente, y puede ser distinta (por ejemplo
cuando el contrato ajusta sobre el alquiler original). Si el alquiler nuevo es
menor que el vigente, la fila lo advierte («El alquiler baja…»), *Elegir todos*
no la toma y el proceso diario tampoco la aplica: queda pendiente hasta que alguien
la revise, la elija a mano y confirme al aplicar. Una liquidación del mes con un
ajuste así sin aplicar lleva la advertencia que impide aprobarla.

Se marcan las filas que se quieren aplicar (*Elegir todos* toma las aplicables),
*Aplicar* pide confirmación y muestra cuántas van a cuenta, y al terminar cada fila
muestra su resultado. Lo que no se pudo aplicar queda pendiente. Cada ajuste queda
en el registro de auditoría con la persona que lo aplicó.

**Pago a cuenta y corrección.** Cuando un ajuste se aplicó con un valor estimado y
el INDEC publica el oficial, el sistema recalcula el ajuste, deja el alquiler en el
valor oficial y guarda la diferencia de los meses ya facturados para incluirla en
una liquidación. Si el estimado se pasó, la diferencia es a favor del inquilino. Un
Admin o Gerente puede apagar el pago a cuenta en *Valores por defecto*: entonces un
ajuste sin índice oficial queda pendiente hasta que se publique. El proceso que
aplica los ajustes vencidos corre solo todos los días a las 7, después de la lectura
de índices de las 6; esta pantalla es para hacerlo a mano y a la vista.

### Índices de ajuste

`/configuracion/indices` muestra el último valor de cada índice (IPC, ICL, UVA,
CVS y CER) con su período y de dónde salió: INDEC, BCRA o carga manual. Si el
último dato es más viejo de lo normal (un índice mensual sin el mes de hace dos
meses, o uno diario con más de una semana), la tarjeta lo marca como
desactualizado. Debajo está el historial de cada índice, de a 24 valores por
página. La pantalla la ven Admin y Gerente; cargar, corregir y borrar es solo
del Admin.

El sistema trae solo, todos los días a las 6, el IPC, el ICL y la UVA. El IPC
sale del archivo que publica el INDEC en datos.gob.ar; en los días entre que el
INDEC anuncia el dato y actualiza ese archivo, se completa con la inflación
mensual que publica el BCRA, redondeada a un decimal, y se reemplaza por el
valor completo del INDEC en cuanto aparece. *Actualizar ahora* fuerza esa
descarga sin esperar a la mañana siguiente. El CVS y el CER no se descargan: se
cargan a mano.

Para cargar o corregir un valor, *Cargar valor* (o el lápiz en una fila del
historial). El IPC, el CVS y el CER se cargan como variación mensual en
porcentaje (1,9 para una suba de 1,9 % en el mes), por mes; el ICL y la UVA,
como el valor del índice publicado ese día. Para cargar varios meses de una
vez, *Pegar varios* (todo o nada: si una línea falla no se guarda ninguna): una línea por período, con el período, una coma, punto y
coma o tabulación, y el valor (`2026-09, 1,9`). Se puede copiar directo de una
planilla. La pantalla marca las líneas que no entiende y no guarda nada hasta
que todas estén bien.

Un valor cargado a mano tiene prioridad sobre el del sistema para el mismo
índice y período, y vale solo para la inmobiliaria que lo cargó. Si después se
lo elimina, el ajuste vuelve a usar el valor del sistema; los ajustes ya aplicados no
cambian. El valor eliminado no se borra: queda guardado con quién y cuándo, y cargar otra
vez ese índice y período lo reemplaza con el valor nuevo.

### Perfil

`/perfil` es la pantalla propia de cada usuario, donde edita su nombre y apellido,
cambia su contraseña y consulta su rol. Quien tiene varios roles los ve todos bajo
*Roles*, del más amplio al más acotado. El menú, las pantallas y los botones suman
lo que permite cada uno de sus roles. Si el Admin le cambia los roles, la web lo
nota sola: al volver a la pestaña (como mucho una vez cada medio minuto) o apenas
la API rechaza algo por falta de permiso, sin tener que volver a ingresar.
