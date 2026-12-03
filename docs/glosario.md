# Glosario de Realfy (español e inglés)

Cada concepto del sistema se llama de una sola manera en cada idioma, en todas las pantallas, mensajes de error y documentos. Este glosario fija ese nombre. Alcanza a la interfaz web y a los mensajes de error; los PDF, las planillas y las notificaciones que genera el servidor salen en español.

Cómo leer las tablas:

- **Español** e **Inglés** son el único término que se usa para el concepto, con su singular, su plural y, en español, el género.
- **No usar** son las variantes descartadas. Una variante descartada para un concepto puede ser el término correcto de otro: "owner" no se usa para el locador, pero es el término de "titular". La columna de notas lo aclara.
- Los rótulos de los enums (estados, tipos) se traducen; el valor interno del enum no cambia.

---

## 1. Personas y roles

| Concepto | Español | Inglés | Definición | No usar (es) | No usar (en) | Notas |
|---|---|---|---|---|---|---|
| Interesado | interesado / interesados (m.; "interesada" para una mujer concreta) | lead / leads | Persona con intención de alquilar o comprar a la que la inmobiliaria sigue en el embudo comercial. | lead, prospecto, oportunidad (como entidad), consulta (como entidad) | prospect, applicant, opportunity (as entity), enquiry | Aplica a menú, títulos, rol de persona, filtros y columnas. "Interesado / No interesado" como resultado de una visita es un adjetivo: en inglés, "Interested / Not interested". "Consulta" queda para el mensaje entrante de la bandeja. |
| Locador | locador / locadores (m.) | lessor / lessors | Parte de un contrato de locación que da en alquiler la propiedad. Es también el titular de la cuenta corriente, de las rendiciones y del estado de cuenta, y quien autoriza reparaciones o paga cargos en el alquiler. | propietario, dueño, titular (en alquiler) | owner, landlord (en alquiler) | Se usa solo en el **alquiler**: partes del contrato, cuenta corriente, rendiciones, liquidaciones, cobranza, custodia y quién paga un cargo dentro del contrato. No es un rol de persona: una persona es locador porque figura en un contrato. "Garantía propietaria" es un tipo legal de garantía y no cambia. |
| Titular | titular / titulares (m. y f.) | owner / owners | Dueño de una propiedad: titularidad registral con su porcentaje, rol de persona, quien tiene las llaves como dueño y el dueño en ventas y tasaciones. No define quién cobra el alquiler. | propietario, dueño, locador (para la titularidad) | lessor, landlord (para la titularidad) | Rol "Titular" / "Owner" y directorio "Titulares" / "Owners". La capacidad con la que firma un locador es "Titular / Usufructuario / Sublocador". El titular de la inmobiliaria es, en inglés, "the agency owner". Titular de una cuenta bancaria: "titular", en inglés "account holder". "Owner" como responsable de una tarea no vale: es "assignee". |
| Vendedor / comprador | vendedor / vendedores; comprador / compradores | seller / sellers; buyer / buyers | Partes de una operación de venta. | propietario (para el que vende) | owner (para el que vende) | |
| Inquilino | inquilino / inquilinos (m.; "inquilina" para una mujer concreta) | tenant / tenants | Quien alquila la propiedad y paga la liquidación mensual. | locatario, arrendatario | lessee, renter | "Locatario" aparece solo en el catálogo de plantillas de contrato, que es vocabulario legal. En inglés, "tenant" significa siempre inquilino, nunca la inmobiliaria. |
| Garante | garante / garantes (m. y f.) | guarantor / guarantors | Persona que garantiza el contrato del inquilino. | fiador | surety | "Garantía" es el instrumento: en inglés, "guarantee". "Garantía propietaria", un tipo legal, es "Property-backed guarantee". |
| Apoderado | apoderado / apoderados (m.) | attorney-in-fact / attorneys-in-fact | Persona con poder para firmar por otra. | | proxy | |
| Persona | persona / personas (f.) | person / people | Ficha del directorio. Puede tener uno o varios roles: titular, inquilino, garante, interesado, comprador, proveedor o apoderado. | contacto (como entidad), cliente (como entidad) | contact (as entity), customer | "Contacto" se acepta para los datos ("datos de contacto"), para el acto ("Último contacto") y para quien escribe en la bandeja. "Cliente" se acepta solo en "Ya es cliente" y "Esperando al cliente"; en inglés va "client", nunca "customer" (salvo "customer number" del ente de servicios). |
| Usuario | usuario / usuarios (m.) | user / users | Cuenta con acceso a Realfy, con rol y permisos. | | account (como sinónimo de usuario) | Se usa cuando se habla del acceso: invitar, roles, contraseña. |
| Sesión del portal | sesión del portal / sesiones del portal (f.) | portal session / portal sessions | Ingreso vigente de una persona en el portal de clientes, guardado en cookies `HttpOnly` que la web no puede leer. | | | Se cierra desde «Salir», al cambiar la contraseña, al desactivar el acceso o ante un token de renovación reutilizado. No se habla de «token» al usuario: el mensaje es «Tu sesión se cerró. Ingresá de nuevo.» |
| Equipo | equipo (m., colectivo); integrante del equipo | team; team member | Las personas de la inmobiliaria que usan el sistema o cobran comisiones. | personal, empleado, miembro | staff, employee | "Comisión del equipo" es la que cobra un integrante sobre un honorario. "Aviso al equipo" es la alerta interna. |
| Responsable | responsable / responsables (m. y f.) | assignee / assignees | Integrante del equipo asignado a un interesado, un ticket, un caso de cobranza, una consulta o un vencimiento. | encargado, asignado (como sustantivo) | owner | "Owner" queda solo para el titular. |
| Inmobiliaria | inmobiliaria / inmobiliarias (f.) | agency / agencies | La organización que usa el sistema. | agencia, empresa, organización | tenant, company, organization, realty, real estate office | El nombre interno `tenantId` nunca llega a la interfaz. |
| Proveedor | proveedor / proveedores (m.) | provider / providers | Persona u oficio que hace reparaciones o servicios: plomero, electricista, cerrajero. | prestador, técnico (como entidad) | vendor, supplier, contractor | La empresa de un servicio (EPEC, Ecogas, Aguas Cordobesas) es el "ente"; en inglés, "utility". |

---

## 2. Contrato, propiedad y operación

| Concepto | Español | Inglés | Definición | No usar (es) | No usar (en) | Notas |
|---|---|---|---|---|---|---|
| Contrato | contrato / contratos (m.) | contract / contracts | Contrato de alquiler que administra la inmobiliaria: partes, vigencia, alquiler, ajustes y reglas. | locación, arrendamiento (salvo en texto legal) | lease, agreement (como el contrato) | "Contrato de alquiler" es "rental contract". "Acuerdo" es otro concepto: el cambio de reglas o el acuerdo de pago de un contrato vigente; en inglés, "agreement". "Alta de alquiler" (honorario) es "new rental". |
| Alquiler (monto) | alquiler (m.) | rent | Importe mensual que paga el inquilino. | canon, renta | rental (como monto) | "El alquiler se ajusta…" es "Rent is adjusted…". |
| Alquiler (operación) | alquiler / alquileres (m.) | rental / rentals | La operación o el tipo de contrato: alquiler, alquiler temporario. | locación | lease | "Alquiler temporario" es "temporary rental". |
| Propiedad | propiedad / propiedades (f.) | property / properties | Inmueble de la cartera: casa, departamento, local, etc. | inmueble (fuera de texto legal), unidad (como propiedad) | unit (como propiedad), premises, real estate (como entidad) | "Inmueble" queda solo en texto legal: carta documento, escala de honorarios de venta y plantillas. "Unidad" es solo la unidad funcional dentro de un edificio, para repartir el consumo. |
| Publicación / aviso | publicación / publicaciones (f.); aviso / avisos (m.) | listing / listings | El aviso de una propiedad en un portal o en el micrositio. | | ad (salvo "ad copy") | "Publicar" es "list". |
| Tasación | tasación / tasaciones (f.); tasador (m.) | valuation / valuations; valuer | Estimación de valor de una propiedad. | valuación | appraisal, appraiser | |
| Rescisión | rescisión / rescisiones (f.); rescindir | termination / terminations; terminate | Terminar el contrato antes de plazo por decisión de las partes, con fecha efectiva y motivo. La fecha es el fin de la facturación: el último mes se liquida hasta ella. | resolución, cancelación (del contrato) | cancellation, rescission | El contrato queda "Rescindido" / "Terminated". No es la entrega: mientras las llaves no vuelven está "pendiente de entrega" / "handover pending" y la propiedad sigue ocupada; si vuelven después, los días se informan y se ofrecen como cargo (ADR-0023). |
| Fecha efectiva (de la rescisión) | fecha efectiva (f.) | effective date | Día desde el que rige la rescisión; por defecto, hoy, y nunca futura. | fecha de baja | end date (para la rescisión) | |
| Entrega de la propiedad | entrega (f.); registrar la entrega; deshacer la entrega | handover; register the handover; undo the handover | El día en que el inquilino devuelve la propiedad y las llaves. Sin rescisión cierra el contrato como Vencido; después de una rescisión libera la propiedad y no cambia la facturación. | | move-out (para la entrega) | El egreso del depósito es otra cosa ("move-out"). |
| Fin real | fin real (m.) | actual end | El último día que se liquida: la prórroga de palabra, la entrega (sin rescisión) o la rescisión lo fijan. El fin pactado no cambia. | | | El "fin efectivo" es el que rige: el fin real si existe y, si no, el pactado. |
| Llaves | llave / llaves (f.); "Llaves fuera" | key / keys; "Keys out" | Control de qué juego de llaves está afuera, quién lo tiene y desde cuándo. | | | Las "llaves" de las plantillas (`{{ }}`) son "braces" en inglés. |
| Visita | visita / visitas (f.) | visit / visits | Visita de un interesado o de un proveedor a la propiedad. | cita, turno | showing, viewing, appointment | |

---

## 3. Dinero: liquidación, cobro y cuenta del locador

| Concepto | Español | Inglés | Definición | No usar (es) | No usar (en) | Notas |
|---|---|---|---|---|---|---|
| Liquidación | liquidación / liquidaciones (f.) | settlement / settlements | Lo que debe el inquilino en un mes: alquiler, ajuste, servicios, cargos y punitorios. Tiene vencimiento y cobros. Su PDF es siempre la liquidación (con su número y su estado), nunca un recibo. | | statement, liquidation, rent bill | "Liquidación de egreso" es "move-out settlement". |
| Rendición | rendición / rendiciones (f.) | remittance / remittances | Rendición histórica por contrato de lo cobrado y transferido al locador. Hoy la reemplazan la cuenta corriente y el estado de cuenta. | | rendition, owner statement, lessor statement, payout | "Transferida" es "Transferred". "Neto al locador" es "Net to lessor". |
| Estado de cuenta del locador | estado de cuenta / estados de cuenta (m.) | lessor statement / lessor statements | Resumen mensual por locador y moneda: créditos, descuentos, pagos y saldo. Se emite o se anula. | estado de cuenta del propietario | owner statement, account statement | En el portal del inquilino, "Estado de cuenta" es "Account statement": es la cuenta del inquilino, no la del locador. |
| Cuenta corriente | cuenta corriente (f.) | account; "lessor account" cuando hace falta aclarar | Libro de movimientos del locador con la inmobiliaria. "Debe" y "Haber" son "Debit" y "Credit". | | ledger (en títulos) | |
| Pago al locador | pago al locador (m.) | payout / payouts | Transferencia o entrega de dinero al locador. | | | "Payout" queda reservado para esto. |
| Cobro | cobro / cobros (m.) | payment / payments | Dinero que entra: el pago del inquilino de una liquidación. | | collection (para un pago puntual) | "Registrar un cobro" es "Record a payment". |
| Cobranza | cobranza (f.) | collections | La gestión de la deuda vencida: avisos, carta y acuerdo de pago. | | dunning | "Acuerdo de pago" es "payment agreement". |
| Extracto de cobros | extracto de cobros (m.) | payment history | Lista de los cobros del mes o de un contrato. | | payment statement, statement | |
| Caja | caja (f.); cuenta / cuentas; custodia | cash; account / accounts; custody | Dinero de la inmobiliaria por moneda, cuentas de banco y efectivo de locadores en custodia. | | cash box (en títulos) | |
| Morosidad | morosidad (f.) | delinquency | La situación de la cartera con liquidaciones vencidas e impagas. Es el módulo y el reporte. | mora (como nombre del módulo) | arrears | |
| Mora / vencido | en mora; vencido / vencida | overdue | Estado de una liquidación impaga después del vencimiento. | | past due, arrears, late (como estado) | "Días de mora" es "days overdue". Para plazos (contrato, garantía, invitación, reserva) vencido es "expired". |
| Atraso | atraso / atrasos (m.) | delay | Cuántos días pasaron desde el vencimiento. | | arrears | |
| Deuda | deuda (f.); saldo vencido | debt; overdue balance | Importe adeudado. | | arrears | |
| Punitorio | punitorio / punitorios (m.) | late fee / late fees | Recargo por pago fuera de término que calcula la regla de punitorios. En la liquidación es el renglón de tipo `Multa`. | multa, penalidad, recargo | penalty, fine, late interest | "Condonar" es "waive". "Regla de punitorios" es "late fee rule". |
| Cargo | cargo / cargos (m.) | charge / charges | Gasto puntual que se imputa al inquilino, al locador o a la inmobiliaria: reparación, expensa extraordinaria, devolución. | | | "Centro de carga" es "Charge center". "Imputar" es "charge". |
| Depósito en garantía | depósito / depósitos (m.); depósito en garantía | security deposit; "deposit" dentro del módulo de depósitos | Dinero que deja el inquilino al empezar y se liquida al egreso. | | | "Seña" (ventas) es "deposit", siempre en contexto de venta. |
| Honorario | honorario / honorarios (m.) | fee / fees | Lo que cobra la inmobiliaria por un alta, una renovación, una venta o una tasación, con sus cuotas. | | commission (para honorarios) | "Honorarios de administración" es "administration fee". "Honorario por gestión" (de una reparación) es "management fee". |
| Comisión | comisión / comisiones (f.) | commission / commissions | (a) Porcentaje del alquiler que retiene la inmobiliaria: "comisión de administración", "management commission". (b) Parte de un honorario que cobra un integrante del equipo: "comisión del equipo", "team commission". | | fee (para comisiones) | |
| Expensas | expensas (f. pl.); ordinarias / extraordinarias | building expenses; regular / extraordinary building expenses | Gastos comunes del edificio. | | HOA fees, condo fees, building fees | Se evita "fee" para no chocar con "honorarios". |
| Ajuste e índices | ajuste / ajustes (m.); índice / índices (m.) | adjustment / adjustments; index / indexes | Actualización del alquiler según un índice o un porcentaje. | | | **IPC, ICL, UVA, CVS, CER y CCP no se traducen.** En inglés se puede aclarar una vez entre paréntesis: "IPC (consumer price index)". No se usa "CPI". |
| Servicio | servicio / servicios (m.) | service / services | Servicio asociado a una propiedad: luz, gas, agua, municipal, internet, expensas. | | | El "ente" (la empresa) es "utility" o "utility company". |
| Boleta | boleta / boletas (f.) | bill / bills | Boleta de un servicio o impuesto (EPEC, Ecogas, rentas) que se carga y se reparte. | factura (para boletas de servicio) | invoice (para boletas), receipt | **No es un comprobante fiscal** emitido por la inmobiliaria. "Boletas del mes" es "Monthly bills"; "Boletas recibidas", "Received bills". |
| Comprobante fiscal | comprobante / comprobantes (m.) | fiscal document / fiscal documents | Documento electrónico emitido ante ARCA con CAE. Término general para factura, nota de crédito y nota de débito. | | voucher, receipt | "Comprobante en PDF" es "PDF document". |
| Factura | factura / facturas (f.); Factura A/B/C | invoice / invoices; Invoice A/B/C | Comprobante fiscal de venta. | | bill | "Facturación" es "invoicing". "Nota de crédito" (NC) es "credit note" (CN); "nota de débito" (ND), "debit note" (DN). |
| Recibo | recibo / recibos (m.) | receipt / receipts | Constancia de un cobro al inquilino. No es fiscal. Cada cobro tiene el suyo, con su propia numeración; la liquidación no es un recibo. | | voucher | |
| Anular | anular / anulado | void / voided | Anulación contable que no se revierte: liquidaciones, cargos, honorarios, estados de cuenta. La nota de crédito "reverses" un comprobante. | | cancel, annulled | "Cancelar" queda para cerrar una acción o un estado de un proceso (por ejemplo, un ticket cancelado). |

---

## 4. Comercial y atención

| Concepto | Español | Inglés | Definición | No usar (es) | No usar (en) | Notas |
|---|---|---|---|---|---|---|
| Embudo | embudo / embudos (m.); etapa / etapas (f.) | pipeline / pipelines; stage / stages | Secuencia de etapas por las que pasa un interesado: alquiler y venta. | pipeline | funnel | En las direcciones web el segmento sigue siendo `/pipeline`. |
| Tablero | tablero (m.) | board | Vista en columnas del embudo, donde se arrastran tarjetas. | Kanban, tablero Kanban | Kanban board | |
| Ticket | ticket / tickets (m.) | ticket / tickets | Pedido de mantenimiento o reclamo registrado en el backoffice: se asigna, se presupuesta y se cierra. | incidencia, pedido | claim, incident, issue | Es el único anglicismo aceptado en español. "Reclamos y pedidos de mantenimiento" se acepta como descripción de lo que contiene. |
| Reclamo (portal) | reclamo / reclamos (m.) | request / requests; "maintenance request" en títulos | El mismo ticket visto desde el portal del inquilino. | ticket (en el portal) | claim, complaint, ticket (en el portal) | "Abrir un reclamo" es "Open a request". |
| Verificación de correo | correo verificado / sin verificar; verificar el correo; reenviar verificación | verified / unverified email; verify the email; resend verification | Prueba de que el dueño de un correo lo controla: abre el enlace que le llega a esa dirección. Una cuenta creada con un enlace copiado a mano no ingresa hasta verificarlo. | confirmar la cuenta, validar el mail | email validation, account activation | La marca visible es «Correo sin verificar» / "Email not verified". |
| Acceso al portal sin contrato vivo | revisión del acceso al portal; mantener acceso; quitar acceso | portal access review; keep access; remove access | Aviso de una persona que sigue con acceso al portal sin contrato vivo (inquilino) ni propiedad (titular). La inmobiliaria decide: no se corta nada solo. | cortar el acceso, bloquear | revoke automatically, block | «Mantener acceso» recuerda la decisión; «Quitar acceso» desactiva el acceso. |
| Consulta (bandeja) | consulta / consultas (f.) | inquiry / inquiries | Conversación entrante por WhatsApp, correo, micrositio o llamada. | | enquiry, message (como entidad) | Una consulta puede vincularse a un interesado. |
| Panel | panel (m.) | dashboard | Pantalla principal con indicadores. "Inicio" (sección) es "Home". | dashboard, tablero (para el panel) | panel, overview, control panel | |
| Vencimientos | vencimiento / vencimientos (m.) | expiration / expirations; follow-up / follow-ups | Agenda de contratos que terminan, con su lista de pasos. | | | Para una deuda, "vencimiento" es "due date". |
| Lista de pasos | lista de pasos (f.); paso / pasos (m.) | checklist; step / steps | Tareas de un vencimiento o de una renovación. | checklist | | |
| Correo electrónico | correo electrónico (m.) en rótulos de campo; "correo" en texto y canales | email / emails | Dirección de correo o canal de envío. | email, e-mail, mail | e-mail, mail (para el canal) | "Plantillas de correo" es "Email templates". El canal "Correo" es "Email". |
| Tutorial | tutorial / tutoriales (m.) | tour / tours | Recorrido guiado de una pantalla. | tour | tutorial | "Iniciar el tutorial de X" es "Start the X tour". |
| Reportes | reporte / reportes (m.) | report / reports | Reportes descargables. | informe (como módulo) | | |
| Eliminado | eliminado / eliminada / eliminados (adj.); eliminar (v.) | deleted (adj.); delete (v.) | Persona, propiedad, interesado o proveedor dado de baja en forma lógica: no se usa en nada nuevo, sigue en los históricos marcado «(eliminado)» y se puede restaurar. | borrado, dado de baja (como estado), archivado | removed, archived, trashed | "Activos / Eliminados" es el selector de los listados ("Active / Deleted"). Los documentos económicos no se eliminan: se anulan. Un proveedor pausado no está eliminado. |
| Restaurar | restaurar (v.); restaurado / restaurada (adj.) | restore (v.); restored (adj.) | Devolver a la vida un registro eliminado, con lo que cayó junto con él. | recuperar, reactivar (para lo eliminado), deshacer la baja | recover, undelete, reactivate (for deleted records) | "Reactivar" queda para la pausa de un proveedor o un servicio. "Restablecer" se usa para volver a lo calculado o a los valores de fábrica. |

---

## 5. Términos fiscales argentinos

| Español | Inglés | Regla |
|---|---|---|
| CUIT, CUIL, CDI | CUIT, CUIL, CDI | No se traducen. En ayudas en inglés se puede aclarar una vez: "tax ID (CUIT)". |
| DNI | DNI | No se traduce. "Documento" es "ID document". |
| CBU, CVU, alias | CBU, CVU, alias | No se traducen. |
| CAE | CAE | No se traduce. |
| ARCA | ARCA | Siempre ARCA, también en español; no se usa AFIP. "Padrón de ARCA" es "ARCA taxpayer registry". |
| IIBB (Ingresos Brutos) | IIBB (gross income tax) | La sigla no se traduce. |
| IVA | VAT | Se traduce. "Tasa IVA" es "VAT rate". |
| Condición frente al IVA | VAT status | Es el término único; no se usa "condición fiscal". |
| Responsable Inscripto, Monotributo / Monotributista, Exento, Consumidor Final | Registered VAT taxpayer, Monotributo (simplified regime) taxpayer, VAT exempt, Final consumer | Se traducen. "Monotributo" se mantiene como nombre propio. |
| Punto de venta (PdV) | point of sale (POS) | |
| Razón social | legal name | |
| Domicilio fiscal | tax address | |
| Homologación (ambiente de prueba) | testing environment | |
| Boleto (de compraventa), escritura | preliminary sale contract, deed | |
| Factura A/B/C, NC, ND | Invoice A/B/C, CN, DN | Las letras se mantienen. |

---

## 6. Reglas de estilo

### Español (rioplatense)

- **Voseo siempre.** Imperativos como "Completá", "Subí", "Elegí", "Revisá", "Hacé clic"; formas como "podés", "tenés", "querés". Nunca usted ("desea", "Ingrese", "¿Está seguro…?") ni tuteo ("puedes", "selecciona").
- **Mayúscula solo al inicio** en títulos, botones, pestañas y columnas: "Detalle del contrato", "Crear contrato", "Punto de venta". Conservan la mayúscula los nombres propios y las siglas (ARCA, IPC), los nombres oficiales ("Índice para Contratos de Locación") y los módulos citados como destino ("Se cargan desde Interesados", "en Configuración").
- **Botones:** verbo en infinitivo y objeto ("Crear interesado", "Registrar cobro").
- **Confirmaciones:** "¿Eliminar esta liquidación?" más la consecuencia ("No se puede deshacer."). No se usa "¿Estás seguro de…?".
- **Instrucciones:** "Hacé clic en «X»", con comillas angulares para el rótulo.
- **Errores:** se dice qué falló y qué hacer, sin culpar: "No se pudo guardar el titular." o "No pudimos cargar las consultas. Revisá la conexión y volvé a intentar.". En los textos nuevos se prefiere "No se pudo…" a "Error al…". Para reintentar, "Volvé a intentar.".
- **Éxito:** participio breve ("Interesado creado", "Punitorio condonado"); se evitan "exitosamente" y "correctamente".
- **Moneda:** el mensaje nunca lleva el símbolo ni el formato; usa `{amount}`, que formatea la aplicación ("$ 1.234,56", "US$"). En texto corrido se puede decir "en pesos" o "en dólares".
- **Fechas:** siempre `{date}` o `{period}`. En texto corrido, en minúscula ("1 de julio de 2026"); los rótulos sueltos de meses pueden llevar mayúscula inicial.
- **Números y porcentajes:** coma decimal, punto de miles y "5 %" con espacio.
- **Anglicismos:** el único aceptado es "ticket". Pipeline, email, mail, tour, checklist, Kanban y Garage no se usan.

### Inglés

- **Inglés estadounidense**, como el `en-US` del formateador: color, center, license, inquiry. Se mantiene "cancelled", que es la forma dominante y también válida en Estados Unidos.
- **Mayúscula solo al inicio** en títulos y botones: "Fiscal settings", "New lead", "Lessor statements".
- **Tono:** segunda persona ("you"), voz activa y frases cortas. Errores: "Could not save the owner." o "We couldn't load the inquiries. Check your connection and try again.". Confirmaciones: "Delete this settlement?" más "This cannot be undone.". Éxito: "Lead created".
- **Instrucciones:** Click “X”, con comillas tipográficas.
- **Términos argentinos:** IPC, ICL, UVA, CVS, CER, CCP, CUIT, CUIL, CBU, CVU, DNI, CAE, ARCA, IIBB y Monotributo no se traducen. Se traducen IVA (VAT), expensas (building expenses), boleto (preliminary sale contract) y escritura (deed).
- **Moneda y fechas:** igual que en español, siempre por variable. El formateador usa en-US (MM/DD/YYYY, punto decimal).
- **Nombres propios y ejemplos:** los nombres de ejemplo se mantienen (Juan, María, Av. Santa Fe, EPEC); solo se traduce el prefijo: "Ej:" es "E.g.".
- **Palabras iguales en los dos idiomas:** Total, Subtotal, Portal, Tickets, Factor, Base, Manual, Extra, Roles, Variables, Agenda y similares se escriben igual; la prueba `apps/web/test/i18n-glosario.spec.ts` lleva la lista de los textos que pueden coincidir.

### Para ambos idiomas

- Las variables (`{count}`, `{name}`, `{{variables}}`), los plurales y las etiquetas `<b>` se copian tal cual; solo se traduce el texto de cada rama.
- Toda clave de `es.json` existe en `en.json`, con las mismas variables.
- El catálogo de plantillas de contrato y la carta documento son vocabulario legal en español y no siguen estas reglas; en inglés se traduce la explicación, pero los nombres de las variables (`inquilinos`, `locadores`, `garantes.lista`) se mantienen.
